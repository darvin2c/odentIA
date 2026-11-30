/**
 * Lo que comparten la pantalla y el worker de «Quitar el fondo»: las versiones fijas, el modelo
 * guardado en el navegador y lo que se dicen entre los dos. No importa ONNX Runtime.
 */

/** La versión de `onnxruntime-web` de `package.json`: el motor se baja de la misma. */
const ORT_VERSION = "1.31.1"
export const ORT_WASM = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`
/** El modelo, en una revisión fija del repositorio (no cambia aunque lo actualicen). */
export const MODEL_URL =
  "https://huggingface.co/studioludens/birefnet-lite-512/resolve/962e67969ec6acec9c19fab76acee4f5e22e990c/onnx/model_fp16.onnx"
/** Lo que pesa el modelo: para decir cuánto falta y descartar uno cortado. */
export const MODEL_BYTES = 98_484_532
export const MODEL_CACHE = "gestoria-sin-fondo-v1"
/** El modelo mira la foto a 512 × 512 y devuelve la máscara del mismo tamaño. */
export const SIDE = 512

/** Con qué corre: la placa de video (WebGPU) o el procesador (WebAssembly). */
export type Engine = "gpu" | "cpu"

/** Lo que la pantalla le pide al worker. `model`, solo si el navegador no pudo guardarlo. */
export interface CutoutRequest {
  engine: Engine
  input: Float32Array
  model: ArrayBuffer | null
}

/** Lo que el worker le contesta. */
export type CutoutReply =
  | { type: "downloading"; part: number }
  | { type: "looking" }
  /** El modelo bajado que no se pudo guardar: la pantalla lo retiene para no bajarlo otra vez. */
  | { type: "unsaved"; model: ArrayBuffer }
  | { type: "done"; logits: Float32Array }
  | { type: "failed"; reason: "download" | "engine"; detail: string }

/** No se pudo bajar el modelo (sin red, cortado o el sitio no responde): se puede reintentar. */
export class ModelDownloadError extends Error {}

async function openCache(): Promise<Cache | null> {
  // Fuera de https no existe `caches`, y en algunos modos privados abrirlo falla.
  try {
    return typeof caches === "undefined" ? null : await caches.open(MODEL_CACHE)
  } catch {
    return null
  }
}

async function savedBytes(cache: Cache, size: number): Promise<ArrayBuffer | null> {
  try {
    const saved = await cache.match(MODEL_URL)
    if (!saved) return null
    const bytes = await saved.arrayBuffer()
    if (bytes.byteLength === size) return bytes
    await cache.delete(MODEL_URL)
  } catch {}
  return null
}

/** Si el modelo ya está guardado en este navegador. */
export async function modelCached(): Promise<boolean> {
  try {
    return Boolean(await (await openCache())?.match(MODEL_URL))
  } catch {
    return false
  }
}

async function download(size: number, onProgress: (part: number) => void): Promise<ArrayBuffer> {
  const response = await fetch(MODEL_URL)
  if (!response.ok) throw new ModelDownloadError(`respuesta ${response.status}`)
  const reader = response.body?.getReader()
  if (!reader) {
    const whole = await response.arrayBuffer()
    if (whole.byteLength !== size) throw new ModelDownloadError("llegó incompleto")
    return whole
  }
  // Un solo bloque desde el inicio: en un equipo con poca memoria no se junta dos veces.
  const bytes = new Uint8Array(size)
  let got = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    if (got + value.length > size) throw new ModelDownloadError("llegó de otro tamaño")
    bytes.set(value, got)
    got += value.length
    onProgress(got / size)
  }
  if (got !== size) throw new ModelDownloadError("llegó incompleto")
  return bytes.buffer
}

/**
 * El modelo: el guardado en el navegador o, la primera vez, bajado con su avance y guardado.
 * `saved: false` si el navegador no lo pudo guardar (sin `caches` o sin espacio): igual sirve.
 */
export async function loadModel(
  onProgress: (part: number) => void,
  size = MODEL_BYTES,
): Promise<{ bytes: ArrayBuffer; saved: boolean }> {
  const cache = await openCache()
  const kept = cache ? await savedBytes(cache, size) : null
  if (kept) return { bytes: kept, saved: true }
  const bytes = await download(size, onProgress).catch((error) => {
    if (error instanceof ModelDownloadError) throw error
    throw new ModelDownloadError(String(error))
  })
  if (!cache) return { bytes, saved: false }
  try {
    await cache.put(
      MODEL_URL,
      new Response(bytes, { headers: { "content-type": "application/octet-stream" } }),
    )
    return { bytes, saved: true }
  } catch {
    return { bytes, saved: false }
  }
}
