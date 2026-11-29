import { randomUUID } from "expo-crypto"
import { Directory, File, Paths } from "expo-file-system"
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react"
import { AppState } from "react-native"
import { HttpError, request } from "./client"

/**
 * La cola de gestorIA Reparto (tablero 23: «funciona con poca señal»). Lo que el repartidor marca
 * (salí, entregado, la captura del Yape, la agencia) y sus fotos se guardan primero en el celular y
 * se envían al servidor; sin señal, se envían al volver. Cada acción lleva su clave (un UUID) desde
 * que se marca, y el servidor la anota con la operación: si la respuesta se pierde y se envía otra
 * vez, no se hace dos veces (ADR 0247). Un rechazo del servidor (la regla dice que no) no se
 * reintenta: se dice.
 *
 * Mientras no se envía, se puede deshacer: por eso espera unos segundos antes del primer envío.
 * Solo guarda lo marcado y sus fotos, nunca la lista del día (direcciones, teléfonos).
 */

export type ActionKind =
  | "shipped"
  | "delivered"
  | "proof"
  | "agency"
  | "picked_up"
  | "not_delivered"

/** La ruta de cada acción y el campo de su foto. */
export const ACTION_ROUTES: Record<
  ActionKind,
  {
    path: "shipped" | "delivered" | "receipt" | "agency" | "picked-up" | "not-delivered"
    field: string | null
  }
> = {
  shipped: { path: "shipped", field: null },
  delivered: { path: "delivered", field: "voucher" },
  proof: { path: "receipt", field: "captura" },
  agency: { path: "agency", field: "proof" },
  picked_up: { path: "picked-up", field: "recojo" },
  not_delivered: { path: "not-delivered", field: null },
}

/** Lo que marca una pantalla; la cola le pone la clave, la cuenta y la hora. */
export interface NewAction {
  kind: ActionKind
  storeId: string
  orderId: string
  data?: Record<string, unknown>
  /** La dirección (`file://`) de la foto en el celular. */
  photo?: string | null
  /** Lo que dice la lista al marcarlo: «Entregó el pedido de Rocío». */
  label: string
}

export interface Pending {
  key: string
  kind: ActionKind
  /** La cuenta que la marcó: con otra cuenta en el mismo celular no se envía. */
  who: string
  storeId: string
  orderId: string
  data: Record<string, unknown>
  photo: string | null
  /** Cuándo se marcó: el primer envío espera `UNDO_MS` (mientras, «Deshacer»). */
  at: number
  label: string
  /** Intentos sin respuesta (sin señal, el servidor no respondió). */
  tries: number
  /** Lo que dijo el servidor al rechazarla; null mientras espera. */
  rejected: string | null
}

/** Cuánto espera antes del primer envío: lo que dura «Deshacer». */
export const UNDO_MS = 5000

/**
 * Cuántas veces se reintenta lo que el servidor recibió y no pudo guardar (un error suyo, no la
 * señal): después se dice, para que no frene lo demás ni se reintente para siempre.
 */
export const MAX_SERVER_TRIES = 5

/** Con la app abierta se vuelve a mirar cada tanto: la señal vuelve sin avisar. */
const RETRY_MS = 20_000
/** Un envío que no responde no puede detener la cola: se corta y se repite con la misma clave. */
const SEND_TIMEOUT_MS = 60_000
/** Lo más que se espera a que la lista se ponga al día antes de quitar lo enviado. */
const REFRESH_WAIT_MS = 8000

/** Dónde se guarda la cola (el celular; en las pruebas, la memoria). */
export interface QueueStore {
  all(): Promise<Pending[]>
  put(item: Pending): Promise<void>
  remove(key: string): Promise<void>
}

export type Send = (item: Pending) => Promise<unknown>

/**
 * Qué hacer cuando un envío falla: sin señal (no llegó nada: todo espera), esperar y reintentar
 * con la misma clave (el servidor no pudo, o hay que entrar otra vez) o darlo por rechazado (el
 * servidor dijo que no, con su motivo).
 */
export function outcomeOf(error: unknown): "sin_senal" | "esperar" | { rejected: string } {
  if (error instanceof HttpError) {
    if (error.status === 0) return "sin_senal"
    if (error.status === 401 || error.status === 408 || error.status === 429 || error.status >= 500)
      return "esperar"
    return { rejected: error.message }
  }
  return "sin_senal"
}

/** Lo que pasó en un envío: lo que salió, lo rechazado y si quedó algo esperando señal. */
export interface FlushResult {
  sent: Pending[]
  rejected: Pending[]
  waiting: boolean
}

/**
 * Envía lo que toca, en el orden en que se marcó. Sin señal, todo espera. Si el servidor no pudo con
 * una, espera lo que sigue de ese mismo pedido (salir va antes que entregar), no lo de los demás; y
 * después de `MAX_SERVER_TRIES` se dice. Lo que todavía se puede deshacer, espera. `active` deja de
 * ser cierto al cambiar de cuenta: lo que falta no se envía con otra.
 */
export async function flush(
  store: QueueStore,
  send: Send,
  who: string,
  now = Date.now(),
  active: () => boolean = () => true,
): Promise<FlushResult> {
  const result: FlushResult = { sent: [], rejected: [], waiting: false }
  const items = (await store.all())
    .filter((item) => item.who === who && item.rejected === null)
    .sort((a, b) => a.at - b.at)
  // Los pedidos con algo esperando: lo que sigue de ellos espera también.
  const held = new Set<string>()
  for (const item of items) {
    if (!active()) break
    if (held.has(item.orderId)) continue
    if (now - item.at < UNDO_MS) {
      result.waiting = true
      held.add(item.orderId)
      continue
    }
    try {
      await send(item)
      await store.remove(item.key)
      result.sent.push(item)
    } catch (error) {
      // Se cambió de cuenta a mitad del envío: no cuenta como intento.
      if (!active()) break
      const outcome = outcomeOf(error)
      if (outcome === "sin_senal") {
        await store.put({ ...item, tries: item.tries + 1 })
        result.waiting = true
        break
      }
      if (outcome === "esperar" && item.tries + 1 < MAX_SERVER_TRIES) {
        await store.put({ ...item, tries: item.tries + 1 })
        result.waiting = true
        held.add(item.orderId)
        continue
      }
      const rejected = {
        ...item,
        rejected:
          outcome === "esperar"
            ? "gestorIA no pudo guardarlo. Avísale a la tienda para que lo marque ella."
            : outcome.rejected,
      }
      await store.put(rejected)
      result.rejected.push(rejected)
      // Lo que sigue de ese pedido depende de esto: espera a que lo resuelva la tienda.
      held.add(item.orderId)
    }
  }
  return result
}

/** La cola en la memoria: para las pruebas y para cuando el celular no deja guardar. */
export function memoryQueue(): QueueStore {
  const items = new Map<string, Pending>()
  return {
    all: async () => [...items.values()],
    put: async (item) => void items.set(item.key, item),
    remove: async (key) => void items.delete(key),
  }
}

/* ------------------------------------------------------------------ en el celular */

/** La carpeta propia de la app (no la caché: Android no la borra para hacer sitio). */
function folder(): Directory {
  const directory = new Directory(Paths.document, "reparto-queue")
  if (!directory.exists) directory.create({ intermediates: true, idempotent: true })
  return directory
}

const fileOf = (name: string) => new File(folder(), name)

function deleteFile(name: string): void {
  const file = fileOf(name)
  if (file.exists) file.delete()
}

function readItem(file: File): Pending | null {
  try {
    const item = JSON.parse(file.textSync()) as Pending
    return typeof item.key === "string" && typeof item.who === "string" ? item : null
  } catch {
    // A medio escribir: vale su otra copia.
    return null
  }
}

/**
 * Un archivo por acción. Se escribe aparte (`.tmp`) y recién entonces reemplaza al anterior: si la
 * app se cierra a la mitad, queda una de las dos copias completa.
 */
function fileQueue(): QueueStore {
  return {
    all: async () => {
      const found = new Map<string, Pending>()
      const files = folder()
        .list()
        .filter((entry): entry is File => entry instanceof File)
      // Primero los `.tmp`: si también está el definitivo, ese manda.
      for (const ending of [".tmp", ".json"])
        for (const file of files) {
          if (!file.uri.endsWith(ending)) continue
          const item = readItem(file)
          if (item) found.set(item.key, item)
        }
      return [...found.values()]
    },
    put: async (item) => {
      const old = fileOf(`${item.key}.tmp`)
      if (old.exists) {
        // Sin el definitivo, el `.tmp` de antes es la única copia: se conserva antes de escribir.
        if (fileOf(`${item.key}.json`).exists) old.delete()
        else old.move(fileOf(`${item.key}.json`))
      }
      const draft = fileOf(`${item.key}.tmp`)
      draft.create()
      draft.write(JSON.stringify(item))
      deleteFile(`${item.key}.json`)
      draft.move(fileOf(`${item.key}.json`))
    },
    remove: async (key) => {
      deleteFile(`${key}.tmp`)
      deleteFile(`${key}.json`)
      try {
        deleteFile(`${key}.jpg`)
      } catch {
        // La acción ya no está: una foto que sobra no la vuelve a enviar.
      }
    },
  }
}

/** La cola en el celular. Si no deja escribir, lo marcado queda en la memoria mientras está abierta. */
export function deviceQueue(): QueueStore {
  const disk = fileQueue()
  const memory = memoryQueue()
  return {
    all: async () => {
      const found = new Map<string, Pending>()
      for (const item of await disk.all().catch(() => [])) found.set(item.key, item)
      for (const item of await memory.all()) found.set(item.key, item)
      return [...found.values()]
    },
    put: async (item) => {
      try {
        await disk.put(item)
        await memory.remove(item.key)
      } catch {
        await memory.put(item)
      }
    },
    remove: async (key) => {
      await disk.remove(key)
      await memory.remove(key)
    },
  }
}

/** La foto sale de la caché de la cámara a la carpeta de la cola, hasta que se envía. */
function keepPhoto(key: string, uri: string): string {
  try {
    const target = fileOf(`${key}.jpg`)
    new File(uri).copy(target)
    return target.uri
  } catch {
    throw new Error("No pudimos guardar la foto en el celular. Libera espacio y vuelve a intentar.")
  }
}

/** Envía una acción con su clave y, si lleva, su foto. */
export async function sendAction(item: Pending): Promise<unknown> {
  const route = ACTION_ROUTES[item.kind]
  const body = { ...item.data, key: item.key }
  let payload: string | FormData = JSON.stringify(body)
  if (item.photo && route.field) {
    if (!new File(item.photo).exists)
      throw new HttpError(410, "La foto ya no está en este celular. Avísale a la tienda.")
    const form = new FormData()
    form.append("datos", JSON.stringify(body))
    // React Native sube un archivo con su dirección, no con un `Blob`.
    form.append(route.field, {
      uri: item.photo,
      name: "foto.jpg",
      type: "image/jpeg",
    } as unknown as Blob)
    payload = form
  }
  const abort = new AbortController()
  let timeout: ReturnType<typeof setTimeout> | undefined
  // También corta si lo que no responde es el permiso de la cuenta, antes del envío.
  const late = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => {
      abort.abort()
      reject(new HttpError(0, "El servidor no respondió."))
    }, SEND_TIMEOUT_MS)
  })
  const url = `/api/courier/stores/${item.storeId}/orders/${item.orderId}/${route.path}`
  try {
    return await Promise.race([
      request(url, { method: "POST", body: payload, signal: abort.signal }),
      late,
    ])
  } finally {
    clearTimeout(timeout)
  }
}

/* ------------------------------------------------------------------ para la app */

/** Lo que las pantallas miran de la cola: lo que espera o se rechazó, y cómo quitarlo. */
export interface QueueView {
  pending: Pending[]
  /** «Deshacer» lo que todavía no salió, y «Entendido» de lo rechazado. */
  undo: (keys: string[]) => Promise<void>
}

const NO_QUEUE: QueueView = { pending: [], undo: async () => undefined }
let view = NO_QUEUE
const watchers = new Set<() => void>()

function publish(next: QueueView): void {
  view = next
  for (const watcher of watchers) watcher()
}

function subscribe(watcher: () => void): () => void {
  watchers.add(watcher)
  return () => void watchers.delete(watcher)
}

/** La cola abierta con `useQueue`, para quien la muestra sin recibirla por sus propiedades. */
export function useQueueView(): QueueView {
  return useSyncExternalStore(subscribe, () => view)
}

let shared: QueueStore | null = null
/** Un solo envío a la vez en todo el celular, aunque la pantalla se vuelva a montar. */
let sending = false

/**
 * La cola de una cuenta: guarda, envía a los pocos segundos (mientras, «Deshacer»), al volver a la
 * app y cada 20 segundos. `afterSend` corre cuando algo salió o se rechazó. Sin cuenta (`who`
 * vacío) no envía nada.
 */
export function useQueue(who: string, afterSend: () => void) {
  shared ??= deviceQueue()
  const store = shared
  const [items, setItems] = useState<Pending[]>([])
  const after = useRef(afterSend)
  after.current = afterSend
  /** Lo pone el efecto: vuelve a leer la cola y programa el siguiente envío. */
  const wake = useRef<() => Promise<void>>(async () => undefined)

  useEffect(() => {
    let alive = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const mine = async () => (await store.all()).filter((item) => item.who === who)

    const refresh = async () => {
      const found = (await mine()).sort((a, b) => a.at - b.at)
      if (!alive) return
      setItems(found)
      // Lo que todavía se puede deshacer sale cuando vence su espera.
      const waits = found
        .filter((item) => item.rejected === null)
        .map((item) => item.at + UNDO_MS - Date.now())
        .filter((wait) => wait > 0)
      clearTimeout(timer)
      if (waits.length > 0) timer = setTimeout(() => void run(), Math.min(...waits) + 50)
    }

    const run = async () => {
      if (!alive || !who || sending) return
      sending = true
      try {
        const result = await flush(store, sendAction, who, Date.now(), () => alive)
        if (alive && result.sent.length + result.rejected.length > 0) {
          // Si la lista tarda o falla, la cola sigue.
          let limit: ReturnType<typeof setTimeout> | undefined
          await Promise.race([
            Promise.resolve(after.current()),
            new Promise<void>((resolve) => {
              limit = setTimeout(resolve, REFRESH_WAIT_MS)
            }),
          ]).catch(() => undefined)
          clearTimeout(limit)
        }
      } catch {
        // El celular no dejó leer o escribir: lo marcado sigue y se repite en la próxima vuelta.
      } finally {
        sending = false
        await refresh()
      }
    }

    wake.current = refresh
    void refresh().then(run)
    const state = AppState.addEventListener("change", (next) => {
      if (next === "active") void run()
    })
    const every = setInterval(() => void run(), RETRY_MS)
    return () => {
      alive = false
      wake.current = async () => undefined
      state.remove()
      clearInterval(every)
      clearTimeout(timer)
    }
  }, [store, who])

  const enqueue = useCallback(
    async (action: NewAction): Promise<Pending> => {
      if (!who) throw new Error("Entra con tu cuenta para marcar tus entregas.")
      const key = randomUUID()
      const item: Pending = {
        key,
        kind: action.kind,
        who,
        storeId: action.storeId,
        orderId: action.orderId,
        data: action.data ?? {},
        photo: action.photo ? keepPhoto(key, action.photo) : null,
        at: Date.now(),
        label: action.label,
        tries: 0,
        rejected: null,
      }
      await store.put(item)
      await wake.current()
      return item
    },
    [store, who],
  )

  const undo = useCallback(
    async (keys: string[]) => {
      // Solo lo que no se envió todavía (o lo ya rechazado): lo enviado ya está en la tienda.
      const now = Date.now()
      for (const item of await store.all())
        if (
          item.who === who &&
          keys.includes(item.key) &&
          (item.rejected !== null || now - item.at < UNDO_MS)
        )
          await store.remove(item.key)
      await wake.current()
    },
    [store, who],
  )

  // Al cambiar de cuenta, lo de la anterior no se muestra ni un momento.
  const pending = useMemo(() => items.filter((item) => item.who === who), [items, who])

  useEffect(() => {
    publish({ pending, undo })
    return () => publish(NO_QUEUE)
  }, [pending, undo])

  return { pending, enqueue, undo }
}
