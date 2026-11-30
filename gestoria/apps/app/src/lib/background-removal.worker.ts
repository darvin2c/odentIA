import type { InferenceSession } from "onnxruntime-web"
import {
  type CutoutReply,
  type CutoutRequest,
  type Engine,
  loadModel,
  ModelDownloadError,
  ORT_WASM,
  SIDE,
} from "./background-removal-model"

/**
 * El modelo corre aquí, fuera del hilo de la pantalla: con el procesador tarda varios segundos o
 * más, y la app sigue respondiendo. Recibe la foto ya a 512 × 512 y devuelve la máscara; la foto
 * no sale del equipo. De fuera solo se bajan el motor y el modelo, de versión fija.
 */

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<CutoutRequest>) => void) | null
  postMessage: (reply: CutoutReply, transfer?: Transferable[]) => void
}
const post = (reply: CutoutReply, transfer: Transferable[] = []) =>
  scope.postMessage(reply, transfer)

type Runtime = typeof import("onnxruntime-web/wasm")
let opened: { ort: Runtime; session: InferenceSession } | null = null

async function open(engine: Engine, held: ArrayBuffer | null) {
  // Para el procesador va el motor chico (15 MB); el de la placa de video pesa 29 MB.
  const ort: Runtime =
    engine === "gpu" ? await import("onnxruntime-web/webgpu") : await import("onnxruntime-web/wasm")
  ort.env.wasm.wasmPaths = ORT_WASM
  ort.env.logLevel = "error"
  let bytes = held
  if (!bytes) {
    const loaded = await loadModel((part) => post({ type: "downloading", part }))
    bytes = loaded.bytes
    if (!loaded.saved) post({ type: "unsaved", model: bytes })
  }
  post({ type: "looking" })
  const session = await ort.InferenceSession.create(new Uint8Array(bytes), {
    executionProviders: [engine === "gpu" ? "webgpu" : "wasm"],
    graphOptimizationLevel: "all",
    logSeverityLevel: 3,
  })
  return { ort, session }
}

/** Si lo que falló fue bajar algo (también el motor), la persona puede reintentar. */
const downloadFailed = (error: unknown) =>
  error instanceof ModelDownloadError ||
  /failed to fetch|dynamically imported module|importing a module|networkerror|load failed/i.test(
    String(error),
  )

scope.onmessage = async ({ data }) => {
  try {
    opened ??= await open(data.engine, data.model)
    post({ type: "looking" })
    const { ort, session } = opened
    const [inputName = "input_image"] = session.inputNames
    const [outputName = "output_image"] = session.outputNames
    const output = await session.run({
      [inputName]: new ort.Tensor("float32", data.input, [1, 3, SIDE, SIDE]),
    })
    const logits = output[outputName]?.data
    // Una placa que no puede con la media precisión devuelve números que no son números.
    if (!(logits instanceof Float32Array) || logits.some(Number.isNaN))
      throw new Error("la máscara salió mal")
    const copy = logits.slice()
    post({ type: "done", logits: copy }, [copy.buffer])
  } catch (error) {
    post({
      type: "failed",
      reason: downloadFailed(error) ? "download" : "engine",
      detail: String(error).slice(0, 500),
    })
  }
}
