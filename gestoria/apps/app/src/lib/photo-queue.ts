import { useSyncExternalStore } from "react"
import { ApiError } from "./api"
import { isImageFile, MEDIA_OFF, preparePhoto } from "./media"

/*
 * Las fotos que suben, una por una (lienzo «La ficha del producto y la vitrina», tablero 03). Cada
 * foto dice lo suyo: «En cola», «Subiendo…», «Reintentando…» o, si no subió, por qué y su única
 * acción. Una regla, igual en la ficha, en «Nuevo producto» y en «Cargar muchos»: si una foto no
 * sube, se reintenta sola una vez; si vuelve a fallar, queda en rojo con «Reintentar».
 *
 * Lo pendiente se guarda en este navegador (IndexedDB) ya achicado: si se cierra la pantalla o se
 * corta la señal, lo subido queda y lo pendiente sigue al volver, sin elegir las fotos otra vez.
 * Sin señal, la foto espera «En cola» y sigue sola cuando vuelve.
 */

export type QueuedState =
  | "waiting"
  | "uploading"
  | "retrying"
  | "failed"
  | "too_heavy"
  | "not_photo"

export interface QueuedPhoto {
  key: string
  /** A dónde va: la ficha de un producto o una carga. */
  target: string
  /** El color al que se sube (o el grupo de la carga). */
  group: string | null
  /** El nombre del archivo: la carga lo usa para el nombre del producto. */
  name: string
  state: QueuedState
  /** La foto ya achicada, para mostrarla y subirla. */
  blob: Blob | null
  preview: string | null
  /** Cuánto va subido, de 0 a 1 (lienzo «La ficha que vende», tablero 01): el avance de verdad. */
  progress: number
}

/**
 * Cómo se sube a un destino: la ficha, «Nuevo producto» o «Cargar muchos». `onProgress` recibe
 * cuánto va subido (de 0 a 1), si el destino lo cuenta.
 */
export type Send = (
  blob: Blob,
  group: string | null,
  name: string,
  onProgress: (part: number) => void,
) => Promise<void>

export const STATE_LABEL: Record<QueuedState, string> = {
  waiting: "En cola",
  uploading: "Subiendo…",
  retrying: "Reintentando…",
  failed: "No subió",
  too_heavy: "Pesa demasiado",
  not_photo: "No es una foto",
}

/** Lo que dice la foto que no subió y su única acción. */
export const FAILED_ACTION: Partial<Record<QueuedState, "retry" | "replace" | "remove">> = {
  failed: "retry",
  too_heavy: "replace",
  not_photo: "remove",
}

/** Sin señal: el navegador lo dice (`navigator.onLine` falso). */
const offline = () => typeof navigator !== "undefined" && navigator.onLine === false

const isPending = (s: QueuedState) => s === "waiting" || s === "uploading" || s === "retrying"

/**
 * «1 lista · 1 subiendo · 1 en cola · 1 reintentando»: solo lo pendiente o lo que no subió; nada si
 * todo está. `done`: las que ya subieron de esta tanda.
 */
export function queueSummary(items: readonly QueuedPhoto[], done = 0): string {
  const count = (states: QueuedState[]) => items.filter((i) => states.includes(i.state)).length
  const parts: string[] = []
  const uploading = count(["uploading"])
  const waiting = count(["waiting"])
  const retrying = count(["retrying"])
  const failed = count(["failed", "too_heavy", "not_photo"])
  if (done && (uploading || waiting || retrying))
    parts.push(done === 1 ? "1 lista" : `${done} listas`)
  if (uploading) parts.push(`${uploading} subiendo`)
  if (waiting) parts.push(`${waiting} en cola`)
  if (retrying) parts.push(`${retrying} reintentando`)
  if (failed) parts.push(failed === 1 ? "1 no subió" : `${failed} no subieron`)
  return parts.join(" · ")
}

/* ------------------------------------------------------------------ lo guardado en el navegador */

const DB = "gestoria-fotos"
const STORE = "pendientes"

interface Saved {
  key: string
  target: string
  group: string | null
  name: string
  blob: Blob
  failed: boolean
}

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === "undefined") return Promise.resolve(null)
  return new Promise((resolve) => {
    const req = indexedDB.open(DB, 1)
    req.onupgradeneeded = () => req.result.createObjectStore(STORE, { keyPath: "key" })
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => resolve(null)
  })
}

async function withStore<T>(
  mode: IDBTransactionMode,
  run: (store: IDBObjectStore) => IDBRequest<T>,
): Promise<T | null> {
  const db = await openDb()
  if (!db) return null
  return new Promise((resolve) => {
    const tx = db.transaction(STORE, mode)
    const req = run(tx.objectStore(STORE))
    req.onsuccess = () => resolve(req.result)
    req.onerror = () => resolve(null)
    tx.oncomplete = () => db.close()
  })
}

const save = (item: Saved) => withStore("readwrite", (s) => s.put(item))
const forget = (key: string) => withStore("readwrite", (s) => s.delete(key))
const savedFor = async (target: string) =>
  ((await withStore("readonly", (s) => s.getAll())) as Saved[] | null)?.filter(
    (i) => i.target === target,
  ) ?? []

/* ----------------------------------------------------------------------------- la cola */

type Listener = () => void

/**
 * Una cola por destino. Vive fuera de la pantalla: si la persona va a otra pantalla y vuelve, las
 * fotos siguen subiendo; si cierra la pestaña, siguen al volver.
 */
class PhotoQueue {
  items: QueuedPhoto[] = []
  private listeners = new Set<Listener>()
  private running = false
  private restored = false
  send: Send | null = null
  /** Las que ya subieron de esta tanda: vuelve a cero cuando no queda nada por subir. */
  done = 0
  onUploaded: (() => void) | null = null
  onOff: (() => void) | null = null

  constructor(readonly target: string) {}

  subscribe = (listener: Listener) => {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  snapshot = () => this.items

  private set(key: string, patch: Partial<QueuedPhoto>) {
    this.items = this.items.map((i) => (i.key === key ? { ...i, ...patch } : i))
    for (const l of this.listeners) l()
  }

  private drop(key: string) {
    const item = this.items.find((i) => i.key === key)
    if (item?.preview) URL.revokeObjectURL(item.preview)
    this.items = this.items.filter((i) => i.key !== key)
    for (const l of this.listeners) l()
  }

  /** Lo que quedó pendiente de otra visita sigue subiendo. */
  async restore() {
    if (this.restored) return
    this.restored = true
    const saved = await savedFor(this.target)
    if (!saved.length) return
    this.items = [
      ...this.items,
      ...saved.map((s) => ({
        key: s.key,
        target: s.target,
        group: s.group,
        name: s.name ?? "Foto",
        blob: s.blob,
        preview: URL.createObjectURL(s.blob),
        progress: 0,
        state: (s.failed ? "failed" : "waiting") as QueuedState,
      })),
    ]
    for (const l of this.listeners) l()
    void this.run()
  }

  /** Suma fotos a la cola. Lo que no es una foto queda marcado, con «Quitar». */
  async add(files: File[], group: string | null) {
    if (!this.items.some((i) => isPending(i.state))) this.done = 0
    const fresh = files.map((file) => ({
      file,
      item: {
        key: crypto.randomUUID(),
        target: this.target,
        group,
        name: file.name || "Foto",
        blob: null,
        preview: null,
        progress: 0,
        state: (isImageFile(file) ? "waiting" : "not_photo") as QueuedState,
      },
    }))
    this.items = [...this.items, ...fresh.map((f) => f.item)]
    for (const l of this.listeners) l()
    for (const { file, item } of fresh) {
      if (item.state !== "waiting") continue
      try {
        const blob = await preparePhoto(file)
        this.set(item.key, { blob, preview: URL.createObjectURL(blob) })
        await save({
          key: item.key,
          target: this.target,
          group,
          name: item.name,
          blob,
          failed: false,
        })
      } catch {
        this.set(item.key, { state: "not_photo" })
      }
    }
    void this.run()
  }

  retry(key: string) {
    this.set(key, { state: "waiting" })
    void this.run()
  }

  remove(key: string) {
    void forget(key)
    this.drop(key)
  }

  /** Sube de a una, en orden. Sin señal, espera «En cola» y sigue sola cuando vuelve. */
  private async run() {
    if (this.running || !this.send) return
    this.running = true
    try {
      for (;;) {
        const next = this.items.find((i) => i.state === "waiting" && i.blob)
        if (!next) break
        if (offline()) {
          globalThis.addEventListener?.("online", () => void this.run(), { once: true })
          break
        }
        const outcome = await this.upload(next)
        if (outcome === "off") break
      }
    } finally {
      this.running = false
    }
  }

  private async upload(item: QueuedPhoto): Promise<"ok" | "failed" | "off"> {
    for (let attempt = 0; attempt < 2; attempt++) {
      this.set(item.key, { state: attempt ? "retrying" : "uploading", progress: 0 })
      try {
        await this.send?.(item.blob as Blob, item.group, item.name, (part) => {
          // Al por ciento: la pantalla no se vuelve a pintar por cada paquete.
          const now = Math.min(1, Math.max(0, Math.floor(part * 100) / 100))
          if (now !== this.items.find((i) => i.key === item.key)?.progress)
            this.set(item.key, { progress: now })
        })
        await forget(item.key)
        this.done++
        this.drop(item.key)
        this.onUploaded?.()
        return "ok"
      } catch (error) {
        if (error instanceof ApiError) {
          if (error.code === MEDIA_OFF) {
            this.set(item.key, { state: "waiting" })
            this.onOff?.()
            return "off"
          }
          if (error.code === "PHOTO_TOO_LARGE") {
            this.set(item.key, { state: "too_heavy" })
            return "failed"
          }
          if (error.code === "PHOTO_TYPE") {
            this.set(item.key, { state: "not_photo" })
            return "failed"
          }
        }
        // Sin señal a mitad: no cuenta como intento, espera en cola.
        if (offline()) {
          this.set(item.key, { state: "waiting" })
          return "failed"
        }
        if (attempt === 0) await new Promise((r) => setTimeout(r, 1500))
      }
    }
    this.set(item.key, { state: "failed" })
    if (item.blob)
      void save({
        key: item.key,
        target: this.target,
        group: item.group,
        name: item.name,
        blob: item.blob,
        failed: true,
      })
    return "failed"
  }

  /** Lo pendiente (para el tope de fotos): lo que todavía puede llegar al producto. */
  pendingCount() {
    return this.items.filter((i) => isPending(i.state) || i.state === "failed").length
  }

  resume() {
    void this.run()
  }
}

const queues = new Map<string, PhotoQueue>()

export function photoQueue(target: string): PhotoQueue {
  let queue = queues.get(target)
  if (!queue) {
    queue = new PhotoQueue(target)
    queues.set(target, queue)
  }
  return queue
}

/**
 * La cola de un destino en la pantalla. `send` sube una foto; `onUploaded` pone al día la pantalla
 * después de cada una; `onOff`, si no hay dónde guardar fotos.
 */
export function usePhotoQueue(
  target: string,
  send: Send,
  hooks: { onUploaded?: () => void; onOff?: () => void } = {},
) {
  const queue = photoQueue(target)
  queue.send = send
  queue.onUploaded = hooks.onUploaded ?? null
  queue.onOff = hooks.onOff ?? null
  const items = useSyncExternalStore(queue.subscribe, queue.snapshot, queue.snapshot)
  return {
    items,
    summary: queueSummary(items, queue.done),
    busy: items.some((i) => isPending(i.state)),
    /** Las que ya subieron de esta tanda. */
    done: queue.done,
    pending: queue.pendingCount(),
    add: (files: File[], group: string | null = null) => queue.add(files, group),
    retry: (key: string) => queue.retry(key),
    remove: (key: string) => queue.remove(key),
    restore: () => queue.restore(),
    resume: () => queue.resume(),
  }
}
