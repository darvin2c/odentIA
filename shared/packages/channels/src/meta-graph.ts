import type { ConnectionRejectedPart, MediaDownloadLimits } from "./protocol.js"

/**
 * Una sola versión del Graph API de Meta para todo el producto: el botón de
 * Facebook, WhatsApp, Messenger e Instagram (`META_GRAPH_VERSION`). La API y el
 * worker la fijan al arrancar con su configuración; sin fijar vale la de por
 * defecto, la misma que declaran sus variables de entorno.
 */
export const DEFAULT_META_GRAPH_VERSION = "v25.0"

let version = DEFAULT_META_GRAPH_VERSION

export function configureMetaGraphVersion(value: string | null | undefined): void {
  const clean = value?.trim()
  if (clean && !/^v\d+\.\d+$/.test(clean)) throw new Error(`Versión del Graph API inválida: ${clean} (se espera la forma v25.0)`)
  version = clean || DEFAULT_META_GRAPH_VERSION
}

export function metaGraphVersion(): string {
  return version
}

/**
 * Qué dato de una conexión rechazó el Graph API, por su código de error: 190
 * es la clave (no sirve o venció); 100 y 803, un identificador que no existe o
 * que esa clave no puede ver. Otro código no dice cuál.
 * https://developers.facebook.com/docs/graph-api/guides/error-handling
 */
export function graphRejectedPart(json: unknown): ConnectionRejectedPart | null {
  const error = json && typeof json === "object" && "error" in json ? json.error : null
  const code = error && typeof error === "object" && "code" in error ? error.code : null
  if (code === 190) return "token"
  if (code === 100 || code === 803) return "id"
  return null
}

/**
 * Cuánto se espera la respuesta del Graph en una llamada (los archivos tienen su
 * propio tope). Es holgado porque un envío con archivo hace que Meta baje la
 * URL antes de responder: cortar antes dejaría en duda envíos que sí salieron.
 */
export const GRAPH_TIMEOUT_MS = 30_000

/**
 * Una llamada al Graph con tiempo límite. Si no responde a tiempo se lanza un
 * `Error` común (no un rechazo): en un envío es un efecto ambiguo, que pudo
 * salir o no, y quien lo recibe no lo reintenta como si fuera seguro.
 */
export async function fetchGraph(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  what: string,
): Promise<Response> {
  try {
    return await fetchFn(url, { ...init, signal: AbortSignal.timeout(GRAPH_TIMEOUT_MS) })
  } catch (error) {
    if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
      throw new Error(`${what} no respondió a tiempo (${GRAPH_TIMEOUT_MS / 1000} s): no se sabe si llegó a hacerse`)
    }
    throw error
  }
}

/**
 * Códigos de error del Graph por límite de ritmo: de la app (4), de quien usa la
 * app (17), de la página (32), del método (613) y por caso de uso de WhatsApp,
 * páginas, Instagram y Messenger (80001, 80002, 80004, 80006, 80007). Meta no
 * hizo nada: se puede intentar de nuevo más tarde sin duplicar.
 * https://developers.facebook.com/docs/graph-api/overview/rate-limiting
 */
export const GRAPH_THROTTLE_CODES: ReadonlySet<number> = new Set([4, 17, 32, 613, 80001, 80002, 80004, 80006, 80007])

/** Corta a `max` caracteres con «…» al final si se pasa (los límites de WhatsApp son por caracteres). */
export const cutText = (value: string, max: number): string =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value

/**
 * El tipo con que WhatsApp recibe un archivo: imagen solo jpeg y png; audio
 * aac, mp4, mpeg, amr y ogg; video mp4 y 3gpp. Todo lo demás (webp, gif, wav,
 * webm…) va como documento: de otro modo Meta rechaza el envío.
 * https://developers.facebook.com/docs/whatsapp/cloud-api/reference/media
 */
export function whatsappMediaType(mimeType: string): "image" | "audio" | "video" | "document" {
  const mime = mimeType.split(";")[0]?.trim().toLowerCase() ?? ""
  if (mime === "image/jpeg" || mime === "image/png") return "image"
  if (["audio/aac", "audio/mp4", "audio/mpeg", "audio/amr", "audio/ogg"].includes(mime)) return "audio"
  if (mime === "video/mp4" || mime === "video/3gpp") return "video"
  return "document"
}

/** A quién va un mensaje de WhatsApp: el número en `to` o, si la persona lo oculta, su BSUID en `recipient` (ADR 0110). */
export function whatsappRecipientOf(to: string): { to: string } | { recipient: string } {
  return /^\d+$/.test(to) ? { to } : { recipient: to }
}

/** Lo que se pasa a `fetch` para respetar el tiempo límite (nada si no hay topes). */
export function mediaSignal(limits: MediaDownloadLimits | undefined): { signal?: AbortSignal } {
  return limits ? { signal: AbortSignal.timeout(limits.timeoutMs) } : {}
}

/**
 * Lee el cuerpo de una descarga. Con tope, rechaza antes de leer lo que dice
 * pesar más (`content-length`) y lee a trozos, cortando apenas lo pasa: un
 * servidor que miente sobre el tamaño tampoco llena la memoria.
 */
export async function readMediaBody(
  res: Response,
  label: string,
  limits: MediaDownloadLimits | undefined,
): Promise<Uint8Array> {
  if (!limits) return new Uint8Array(await res.arrayBuffer())
  const tooBig = () => new Error(`${label}: el archivo pesa más de ${limits.maxBytes} bytes`)
  const declared = Number(res.headers.get("content-length"))
  if (Number.isFinite(declared) && declared > limits.maxBytes) {
    await res.body?.cancel().catch(() => {})
    throw tooBig()
  }
  if (!res.body) return new Uint8Array(0)
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let total = 0
  for (;;) {
    const { done, value } = await reader.read()
    if (done) break
    total += value.byteLength
    if (total > limits.maxBytes) {
      await reader.cancel().catch(() => {})
      throw tooBig()
    }
    chunks.push(value)
  }
  const bytes = new Uint8Array(total)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}
