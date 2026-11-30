import {
  type CutoutReply,
  type CutoutRequest,
  type Engine,
  modelCached,
  SIDE,
} from "./background-removal-model"

/**
 * «Quitar el fondo» de una foto (decisión del dueño del 28 nov): solo cuando la persona lo pide, y
 * en su celular o su computadora. La foto no sale a ningún servicio: lo que se sube después es la
 * propuesta ya hecha (`POST photos/:id/remove-background`), que la persona usa o deja; la original se
 * guarda siempre.
 *
 * Corre con ONNX Runtime Web (Microsoft, MIT) y el modelo BiRefNet lite (MIT) exportado a
 * 512 × 512 en media precisión: el de 1024 × 1024 no cabe en la memoria del navegador (ADR 0242).
 * Usa la placa de video (WebGPU) y, sin ella o si falla, el procesador (WebAssembly), que tarda
 * más y se avisa antes de empezar. Nada de eso viaja con la app: el motor y el modelo se descargan
 * solo al pedirlo, de una versión fija, y el modelo queda guardado en el navegador para la próxima
 * vez. El motor no va con la app porque su archivo puede pasar el tope de 25 MiB por archivo del
 * hosting (`wrangler.jsonc`). El modelo corre en un worker (`background-removal.worker.ts`).
 */

export type { Engine }

/** Lo que se baja la primera vez (el motor y el modelo), en MB: lo que se le dice a la persona. */
export const FIRST_DOWNLOAD_MB: Record<Engine, number> = { gpu: 130, cpu: 115 }
/** Lo más que acepta el servidor por foto. */
export const MAX_CUTOUT_BYTES = 8 * 1024 * 1024
const MEAN = [0.485, 0.456, 0.406] as const
const STD = [0.229, 0.224, 0.225] as const

/** No se pudo quitar el fondo: el texto se muestra tal cual. La foto queda como estaba. */
export class CutoutError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "CutoutError"
  }
}

const unsupported = () =>
  new CutoutError(
    "Este navegador no puede quitar el fondo. Prueba con Chrome, Edge, Firefox o Safari al día. Tu foto sigue como estaba.",
  )
const noDownload = () =>
  new CutoutError("No se pudo bajar la herramienta. Revisa tu conexión y vuelve a intentarlo.")
const noRun = () =>
  new CutoutError(
    "No se pudo quitar el fondo en este equipo; puede faltarle memoria. Cierra otras pestañas y vuelve a intentarlo, o hazlo desde una computadora. Tu foto sigue como estaba.",
  )

/**
 * En qué va: bajando lo necesario (con cuánto), mirando la foto, o pasando al procesador porque la
 * placa de video no pudo (se dice antes de empezar esa vuelta).
 */
export type CutoutStep =
  | { step: "downloading"; part: number; engine: Engine }
  | { step: "looking"; engine: Engine }
  | { step: "slower" }

interface GpuAdapter {
  features: { has: (name: string) => boolean }
  isFallbackAdapter?: boolean
  info?: { isFallbackAdapter?: boolean }
}
interface GpuNavigator {
  gpu?: { requestAdapter: () => Promise<GpuAdapter | null> }
}

/** La placa de video falló en esta visita: no se vuelve a intentar con ella. */
let gpuFailed = false

/**
 * Con qué puede quitar el fondo este equipo; null si no puede. No baja nada. La placa de video
 * sirve si hace cuentas de media precisión (`shader-f16`, las del modelo) y no es una simulada
 * por software, que es más lenta que el procesador.
 */
export async function cutoutEngine(): Promise<Engine | null> {
  if (typeof Worker === "undefined" || typeof WebAssembly === "undefined") return null
  const gpu =
    typeof navigator === "undefined" ? undefined : (navigator as unknown as GpuNavigator).gpu
  if (!gpu || gpuFailed) return "cpu"
  try {
    const adapter = await gpu.requestAdapter()
    const software = adapter?.isFallbackAdapter || adapter?.info?.isFallbackAdapter
    return adapter?.features.has("shader-f16") && !software ? "gpu" : "cpu"
  } catch {
    return "cpu"
  }
}

/** El modelo que el navegador no pudo guardar: se retiene mientras la página siga abierta. */
let held: ArrayBuffer | null = null

/** Si ya no hay que bajar el modelo (guardado en el navegador o retenido en esta visita). */
export async function modelSaved(): Promise<boolean> {
  return held !== null || modelCached()
}

let worker: { engine: Engine; thread: Worker } | null = null

function stopWorker() {
  worker?.thread.terminate()
  worker = null
}

class EngineFailed extends Error {}

/** Una vuelta del modelo en el worker. Si falla, el worker se cierra y la siguiente empieza limpia. */
function infer(
  engine: Engine,
  input: Float32Array,
  onStep: (s: CutoutStep) => void,
): Promise<Float32Array> {
  if (worker && worker.engine !== engine) stopWorker()
  return new Promise((resolve, reject) => {
    const fail = (error: Error) => {
      stopWorker()
      reject(error)
    }
    try {
      worker ??= {
        engine,
        thread: new Worker(new URL("./background-removal.worker.ts", import.meta.url), {
          type: "module",
        }),
      }
    } catch (error) {
      console.warn("sin-fondo: no se pudo abrir el worker", error)
      reject(unsupported())
      return
    }
    const { thread } = worker
    let answered = false
    thread.onmessage = ({ data }: MessageEvent<CutoutReply>) => {
      answered = true
      if (data.type === "downloading")
        onStep({ step: "downloading", part: Math.min(1, data.part), engine })
      else if (data.type === "looking") onStep({ step: "looking", engine })
      else if (data.type === "unsaved") held = data.model
      else if (data.type === "done") resolve(data.logits)
      else {
        console.warn(`sin-fondo: falló con ${engine}: ${data.detail}`)
        fail(data.reason === "download" ? noDownload() : new EngineFailed(data.detail))
      }
    }
    thread.onerror = (event) => {
      console.warn(`sin-fondo: se cayó el worker (${engine})`, event.message)
      // Sin haber contestado nunca, el worker ni arrancó (p. ej. un navegador que no abre workers de
      // módulo: Safari < 15, Firefox < 114): no es la red, es que este equipo no puede. Las
      // fallas reales de descarga las avisa el worker con su propio mensaje.
      fail(answered ? new EngineFailed(event.message) : unsupported())
    }
    thread.postMessage({ engine, input, model: held } satisfies CutoutRequest)
  })
}

type AnyCanvas = OffscreenCanvas | HTMLCanvasElement
type AnyContext = OffscreenCanvasRenderingContext2D | CanvasRenderingContext2D

/** Un lienzo fuera de la pantalla; donde no hay `OffscreenCanvas` o no dibuja, uno común. */
function createCanvas(width: number, height: number): { canvas: AnyCanvas; ctx: AnyContext } {
  if (typeof OffscreenCanvas !== "undefined") {
    try {
      const canvas = new OffscreenCanvas(width, height)
      const ctx = canvas.getContext("2d")
      if (ctx) return { canvas, ctx }
    } catch {}
  }
  if (typeof document === "undefined") throw unsupported()
  const canvas = document.createElement("canvas")
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext("2d")
  if (!ctx) throw unsupported()
  return { canvas, ctx }
}

function encode(canvas: AnyCanvas, type: string): Promise<Blob | null> {
  if ("convertToBlob" in canvas) return canvas.convertToBlob({ type, quality: 0.92 })
  return new Promise((resolve) => canvas.toBlob(resolve, type, 0.92))
}

/** Lo que mira el modelo: la foto a 512 × 512, normalizada como la entrenaron (ImageNet). */
function inputOf(bitmap: ImageBitmap): Float32Array {
  const { ctx } = createCanvas(SIDE, SIDE)
  ctx.drawImage(bitmap, 0, 0, SIDE, SIDE)
  const { data } = ctx.getImageData(0, 0, SIDE, SIDE)
  const plane = SIDE * SIDE
  const input = new Float32Array(3 * plane)
  for (let i = 0; i < plane; i++)
    for (let c = 0; c < 3; c++)
      input[c * plane + i] = ((data[i * 4 + c] ?? 0) / 255 - (MEAN[c] ?? 0)) / (STD[c] ?? 1)
  return input
}

/**
 * La foto recortada con la máscara (logits): en WebP si el navegador lo escribe con transparencia;
 * si no, en PNG, achicada si pasa lo que acepta el servidor.
 */
async function cutOut(bitmap: ImageBitmap, logits: Float32Array): Promise<Blob> {
  const mask = createCanvas(SIDE, SIDE)
  const image = mask.ctx.createImageData(SIDE, SIDE)
  for (let i = 0; i < logits.length; i++)
    image.data[i * 4 + 3] = Math.round(255 / (1 + Math.exp(-(logits[i] ?? 0))))
  mask.ctx.putImageData(image, 0, 0)
  for (let scale = 1; scale > 0.3; scale *= 0.75) {
    const width = Math.max(1, Math.round(bitmap.width * scale))
    const height = Math.max(1, Math.round(bitmap.height * scale))
    const { canvas, ctx } = createCanvas(width, height)
    ctx.drawImage(bitmap, 0, 0, width, height)
    // Lo dibuja el navegador, sin recorrer aquí punto por punto la foto entera.
    ctx.globalCompositeOperation = "destination-in"
    ctx.drawImage(mask.canvas, 0, 0, width, height)
    const webp = await encode(canvas, "image/webp")
    const blob = webp?.type === "image/webp" ? webp : await encode(canvas, "image/png")
    if (!blob) break
    if (blob.size <= MAX_CUTOUT_BYTES) return blob
  }
  throw noRun()
}

async function run(photo: Blob, onStep: (s: CutoutStep) => void): Promise<Blob> {
  let engine = await cutoutEngine()
  if (!engine || typeof createImageBitmap === "undefined") throw unsupported()
  const bitmap = await createImageBitmap(photo).catch(() => {
    throw new CutoutError("No se pudo abrir esa foto. Tu foto sigue como estaba.")
  })
  try {
    const input = inputOf(bitmap)
    let logits: Float32Array
    try {
      logits = await infer(engine, input, onStep)
    } catch (error) {
      if (!(error instanceof EngineFailed) || engine !== "gpu") throw error
      gpuFailed = true
      engine = "cpu"
      onStep({ step: "slower" })
      logits = await infer(engine, input, onStep)
    }
    return await cutOut(bitmap, logits)
  } catch (error) {
    if (error instanceof EngineFailed) throw noRun()
    throw error
  } finally {
    bitmap.close()
    // El procesador deja tomados unos 2 GB: se sueltan al terminar. La placa de video queda lista.
    if (worker?.engine === "cpu") stopWorker()
  }
}

let queue: Promise<unknown> = Promise.resolve()

/**
 * Quita el fondo de `photo` en este equipo y devuelve la foto con el fondo transparente. `photo` no
 * se cambia. Una a la vez: la siguiente espera. Lo que falla llega como `CutoutError`.
 */
export function removeBackground(
  photo: Blob,
  onStep: (s: CutoutStep) => void = () => {},
): Promise<Blob> {
  const result = queue.then(() => run(photo, onStep))
  queue = result.catch(() => {})
  return result
}
