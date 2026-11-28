import { ApiError, SignedOut } from "@gestoria/entrada/api"

/**
 * La cola de gestorIA Reparto (tablero 23: «funciona con poca señal»). Lo que el repartidor marca
 * (salí, entregado, la captura del Yape, la agencia) y sus fotos se guardan primero en el celular y
 * se envían al servidor; sin señal, se envían al volver. Cada acción lleva su clave (un UUID) desde
 * que se marca, y el servidor la anota con la operación: si la respuesta se pierde y se envía otra
 * vez, no se hace dos veces (ADR 0260). Un rechazo del servidor (la regla dice que no) no se
 * reintenta: se dice.
 *
 * Mientras no se envía, se puede deshacer: por eso espera unos segundos antes del primer envío.
 * Solo guarda lo marcado y sus fotos, nunca la lista del día (direcciones, teléfonos): esa vive en la
 * memoria de la app mientras está abierta.
 */

export type ActionKind = "salio" | "entregado" | "captura" | "agencia"

/** La ruta de cada acción y el campo de su foto. */
export const ACTION_ROUTES: Record<
  ActionKind,
  { path: "shipped" | "delivered" | "receipt" | "agency"; field: string | null }
> = {
  salio: { path: "shipped", field: null },
  entregado: { path: "delivered", field: "voucher" },
  captura: { path: "receipt", field: "captura" },
  agencia: { path: "agency", field: "comprobante" },
}

export interface Pending {
  key: string
  kind: ActionKind
  /** La cuenta que la marcó: con otra cuenta en el mismo celular no se envía. */
  who: string
  storeId: string
  orderId: string
  data: Record<string, unknown>
  photo: Blob | null
  /** Cuándo se marcó: el primer envío espera `UNDO_MS` (mientras, «Deshacer»). */
  at: number
  /** Lo que dice la lista al marcarlo: «Listo: entregaste el pedido de Rocío». */
  label: string
  /** Intentos sin respuesta (sin señal, el servidor no respondió). */
  tries: number
  /** Lo que dijo el servidor al rechazarla; null mientras espera. */
  rejected: string | null
}

/** Cuánto espera antes del primer envío: lo que dura «Deshacer». */
export const UNDO_MS = 5000

/** Dónde se guarda la cola (el celular; en las pruebas, la memoria). */
export interface QueueStore {
  all(): Promise<Pending[]>
  put(item: Pending): Promise<void>
  remove(key: string): Promise<void>
}

export type Send = (item: Pending) => Promise<unknown>

/**
 * Qué hacer cuando un envío falla: esperar y reintentar con la misma clave (no hubo respuesta, o
 * hay que entrar otra vez) o darlo por rechazado (el servidor dijo que no, con su motivo).
 */
export function outcomeOf(error: unknown): "esperar" | { rejected: string } {
  if (error instanceof SignedOut) return "esperar"
  if (error instanceof ApiError) {
    if (
      error.status === 0 ||
      error.status === 401 ||
      error.status === 408 ||
      error.status === 429 ||
      error.status >= 500
    )
      return "esperar"
    return { rejected: error.message }
  }
  return "esperar"
}

/** Lo que pasó en un envío: lo que salió, lo rechazado y si quedó algo esperando señal. */
export interface FlushResult {
  sent: Pending[]
  rejected: Pending[]
  waiting: boolean
}

/**
 * Envía lo que toca, en el orden en que se marcó: si una no sale por falta de señal, las que
 * siguen esperan (salir va antes que entregar). Lo que todavía se puede deshacer, espera.
 */
export async function flush(
  store: QueueStore,
  send: Send,
  who: string,
  now = Date.now(),
): Promise<FlushResult> {
  const result: FlushResult = { sent: [], rejected: [], waiting: false }
  const items = (await store.all())
    .filter((item) => item.who === who && item.rejected === null)
    .sort((a, b) => a.at - b.at)
  for (const item of items) {
    if (now - item.at < UNDO_MS) {
      result.waiting = true
      break
    }
    try {
      await send(item)
      await store.remove(item.key)
      result.sent.push(item)
    } catch (error) {
      const outcome = outcomeOf(error)
      if (outcome === "esperar") {
        await store.put({ ...item, tries: item.tries + 1 })
        result.waiting = true
        break
      }
      const rejected = { ...item, rejected: outcome.rejected }
      await store.put(rejected)
      result.rejected.push(rejected)
    }
  }
  return result
}

/** La cola en la memoria: para las pruebas y para un navegador que no deja guardar. */
export function memoryQueue(): QueueStore {
  const items = new Map<string, Pending>()
  return {
    all: async () => [...items.values()],
    put: async (item) => void items.set(item.key, item),
    remove: async (key) => void items.delete(key),
  }
}

/** La cola en el celular (IndexedDB: guarda también las fotos). Sin ella, en la memoria. */
export function deviceQueue(): QueueStore {
  if (typeof indexedDB === "undefined") return memoryQueue()
  const fallback = memoryQueue()
  let opened: Promise<IDBDatabase | null> | null = null
  const open = () => {
    opened ??= new Promise((resolve) => {
      try {
        const request = indexedDB.open("gestoria-reparto", 1)
        request.onupgradeneeded = () => request.result.createObjectStore("cola", { keyPath: "key" })
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => resolve(null)
      } catch {
        resolve(null)
      }
    })
    return opened
  }
  const run = async <T>(
    mode: IDBTransactionMode,
    fn: (store: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> => {
    const db = await open()
    if (!db) throw new Error("sin almacenamiento")
    return new Promise<T>((resolve, reject) => {
      const request = fn(db.transaction("cola", mode).objectStore("cola"))
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => reject(request.error)
    })
  }
  return {
    all: async () => {
      try {
        return (await run("readonly", (s) => s.getAll())) as Pending[]
      } catch {
        return fallback.all()
      }
    },
    put: async (item) => {
      try {
        await run("readwrite", (s) => s.put(item))
      } catch {
        await fallback.put(item)
      }
    },
    remove: async (key) => {
      try {
        await run("readwrite", (s) => s.delete(key))
      } catch {
        await fallback.remove(key)
      }
    },
  }
}

/** Una clave nueva para una acción (la repite al reenviarla). */
export function newKey(): string {
  return crypto.randomUUID()
}
