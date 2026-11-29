import type { InferenceSession } from "onnxruntime-web"

/**
 * «Quitar el fondo» de una foto (decisión del dueño del 28 nov): solo cuando la persona lo pide, y
 * en su celular o su computadora. La foto no sale a ningún servicio: lo que se sube después es la
 * propuesta ya hecha (`POST photos/:id/remove-background`), que la persona usa o deja; la original se
 * guarda siempre.
 *
 * Corre con ONNX Runtime Web (Microsoft, MIT) sobre la placa de video del equipo (WebGPU) y el
 * modelo BiRefNet lite (MIT) exportado a 512 × 512 en media precisión: el de 1024 × 1024 no cabe
 * en la memoria del navegador (ADR 0242). Nada de eso viaja con la app: el motor y el modelo se
 * descargan solo al pedirlo, de una versión fija, y el modelo queda guardado en el navegador para
 * la próxima vez. El motor no va con la app porque su archivo pasa el tope de 25 MiB por archivo
 * del hosting (`wrangler.jsonc`). Sin WebGPU no se intenta, y la persona lo sabe antes de esperar.
 */

/** La versión de `onnxruntime-web` de `package.json`: el motor se baja de la misma. */
const ORT_VERSION = "1.31.1"
const ORT_WASM = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_VERSION}/dist/`
/** El modelo, en una revisión fija del repositorio (no cambia aunque lo actualicen). */
const MODEL_URL =
  "https://huggingface.co/studioludens/birefnet-lite-512/resolve/962e67969ec6acec9c19fab76acee4f5e22e990c/onnx/model_fp16.onnx"
/** Lo que pesa el modelo (para decir cuánto falta mientras baja). */
export const MODEL_BYTES = 98_484_532
/** Lo que se baja la primera vez, el motor (29 MB) y el modelo, en MB: lo que se le dice a la persona. */
export const FIRST_DOWNLOAD_MB = 130
const MODEL_CACHE = "gestoria-sin-fondo-v1"
/** El modelo mira la foto a 512 × 512 y devuelve la máscara del mismo tamaño. */
const SIDE = 512
const MEAN = [0.485, 0.456, 0.406] as const
const STD = [0.229, 0.224, 0.225] as const

/** El equipo no puede quitar el fondo: el texto se muestra tal cual. */
export class CutoutUnsupported extends Error {
  constructor() {
    super(
      "Este equipo no puede quitar el fondo: le falta una función del navegador (WebGPU). Prueba desde una computadora con Chrome o Edge al día.",
    )
    this.name = "CutoutUnsupported"
  }
}

/** En qué va: bajando lo necesario (con cuánto) o mirando la foto. */
export type CutoutStep = { step: "bajando"; part: number } | { step: "mirando" }

interface GpuNavigator {
  gpu?: { requestAdapter: () => Promise<unknown | null> }
}

/** Si el navegador tiene WebGPU con una placa que la sirva. No baja nada. */
export async function canRemoveBackground(): Promise<boolean> {
  if (typeof navigator === "undefined" || typeof OffscreenCanvas === "undefined") return false
  const gpu = (navigator as Navigator & GpuNavigator).gpu
  if (!gpu) return false
  try {
    return Boolean(await gpu.requestAdapter())
  } catch {
    return false
  }
}

/** Si el modelo ya está guardado en este navegador (la primera vez se baja). */
export async function modelSaved(): Promise<boolean> {
  try {
    const cache = await caches.open(MODEL_CACHE)
    return Boolean(await cache.match(MODEL_URL))
  } catch {
    return false
  }
}

/** Baja el modelo una vez, con su avance, y lo deja guardado; si no se puede guardar, igual sirve. */
async function modelBytes(onStep: (s: CutoutStep) => void): Promise<ArrayBuffer> {
  let cache: Cache | null = null
  try {
    cache = await caches.open(MODEL_CACHE)
    const saved = await cache.match(MODEL_URL)
    if (saved) return await saved.arrayBuffer()
  } catch {
    cache = null
  }
  const response = await fetch(MODEL_URL)
  if (!response.ok || !response.body) throw new Error("No se pudo bajar la herramienta")
  const reader = response.body.getReader()
  const parts: Uint8Array[] = []
  let got = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    parts.push(value)
    got += value.length
    onStep({ step: "bajando", part: Math.min(1, got / MODEL_BYTES) })
  }
  const bytes = new Uint8Array(got)
  let at = 0
  for (const part of parts) {
    bytes.set(part, at)
    at += part.length
  }
  try {
    await cache?.put(
      MODEL_URL,
      new Response(bytes, { headers: { "content-type": "application/octet-stream" } }),
    )
  } catch {}
  return bytes.buffer
}

let session: Promise<InferenceSession> | null = null

async function openSession(onStep: (s: CutoutStep) => void) {
  const ort = await import("onnxruntime-web/webgpu")
  ort.env.wasm.wasmPaths = ORT_WASM
  ort.env.logLevel = "error"
  const bytes = await modelBytes(onStep)
  return ort.InferenceSession.create(new Uint8Array(bytes), {
    executionProviders: ["webgpu"],
    graphOptimizationLevel: "all",
  })
}

/** La foto en un lienzo, del tamaño que tiene. */
async function bitmapOf(photo: Blob) {
  const bitmap = await createImageBitmap(photo)
  const canvas = new OffscreenCanvas(bitmap.width, bitmap.height)
  const ctx = canvas.getContext("2d")
  if (!ctx) throw new CutoutUnsupported()
  ctx.drawImage(bitmap, 0, 0)
  return { bitmap, canvas, ctx }
}

/** Lo que mira el modelo: la foto a 512 × 512, normalizada como la entrenaron (ImageNet). */
function inputOf(bitmap: ImageBitmap) {
  const small = new OffscreenCanvas(SIDE, SIDE)
  const ctx = small.getContext("2d")
  if (!ctx) throw new CutoutUnsupported()
  ctx.drawImage(bitmap, 0, 0, SIDE, SIDE)
  const { data } = ctx.getImageData(0, 0, SIDE, SIDE)
  const plane = SIDE * SIDE
  const input = new Float32Array(3 * plane)
  for (let i = 0; i < plane; i++)
    for (let c = 0; c < 3; c++)
      input[c * plane + i] = ((data[i * 4 + c] ?? 0) / 255 - (MEAN[c] ?? 0)) / (STD[c] ?? 1)
  return input
}

/** Números de media precisión (IEEE 754 binary16) a números comunes. */
function halfToFloat(half: Uint16Array): Float32Array {
  const out = new Float32Array(half.length)
  for (let i = 0; i < half.length; i++) {
    const h = half[i] ?? 0
    const sign = h & 0x8000 ? -1 : 1
    const exp = (h >> 10) & 0x1f
    const frac = h & 0x3ff
    out[i] =
      exp === 0
        ? sign * 2 ** -14 * (frac / 1024)
        : exp === 31
          ? frac
            ? Number.NaN
            : sign * Number.POSITIVE_INFINITY
          : sign * 2 ** (exp - 15) * (1 + frac / 1024)
  }
  return out
}

/** La máscara (logits) a 0–255, del tamaño de la foto. */
function maskOf(logits: ArrayLike<number>, width: number, height: number) {
  const mask = new OffscreenCanvas(SIDE, SIDE)
  const ctx = mask.getContext("2d")
  if (!ctx) throw new CutoutUnsupported()
  const image = ctx.createImageData(SIDE, SIDE)
  for (let i = 0; i < logits.length; i++) {
    const alpha = Math.round(255 / (1 + Math.exp(-(logits[i] ?? 0))))
    image.data[i * 4 + 3] = alpha
  }
  ctx.putImageData(image, 0, 0)
  const big = new OffscreenCanvas(width, height)
  const bigCtx = big.getContext("2d")
  if (!bigCtx) throw new CutoutUnsupported()
  bigCtx.drawImage(mask, 0, 0, width, height)
  return bigCtx.getImageData(0, 0, width, height).data
}

/**
 * Quita el fondo de `photo` en este equipo y devuelve la foto con el fondo transparente (WebP si el
 * navegador lo escribe con transparencia; si no, PNG). Sin WebGPU falla con `CutoutUnsupported`
 * antes de bajar nada.
 */
export async function removeBackground(
  photo: Blob,
  onStep: (s: CutoutStep) => void = () => {},
): Promise<Blob> {
  if (!(await canRemoveBackground())) throw new CutoutUnsupported()
  session ??= openSession(onStep).catch((error) => {
    session = null
    throw error
  })
  let model: InferenceSession
  try {
    model = await session
  } catch (error) {
    console.warn("sin-fondo: no se abrió el modelo", error)
    if (error instanceof CutoutUnsupported) throw error
    // Sin red al bajarla es un error que se reintenta; lo demás es que el equipo no puede.
    if (error instanceof TypeError || (error as Error).message?.includes("bajar")) throw error
    throw new CutoutUnsupported()
  }
  onStep({ step: "mirando" })
  const { bitmap, canvas, ctx } = await bitmapOf(photo)
  const ort = await import("onnxruntime-web/webgpu")
  let logits: ArrayLike<number>
  try {
    const input = new ort.Tensor("float32", inputOf(bitmap), [1, 3, SIDE, SIDE])
    const [inputName = "input_image"] = model.inputNames
    const [outputName = "output_image"] = model.outputNames
    const output = await model.run({ [inputName]: input })
    const mask = output[outputName]
    if (!mask) throw new CutoutUnsupported()
    // La media precisión puede volver como `Uint16Array` donde el navegador no tiene `Float16Array`.
    logits =
      mask.type === "float16" && mask.data instanceof Uint16Array
        ? halfToFloat(mask.data)
        : (mask.data as ArrayLike<number>)
  } catch (error) {
    console.warn("sin-fondo: el modelo no corrió", error)
    throw new CutoutUnsupported()
  }
  const alpha = maskOf(logits, bitmap.width, bitmap.height)
  const pixels = ctx.getImageData(0, 0, bitmap.width, bitmap.height)
  for (let i = 0; i < alpha.length; i += 4) pixels.data[i + 3] = alpha[i + 3] ?? 0
  ctx.putImageData(pixels, 0, 0)
  bitmap.close()
  const webp = await canvas.convertToBlob({ type: "image/webp", quality: 0.92 })
  return webp.type === "image/webp" ? webp : canvas.convertToBlob({ type: "image/png" })
}
