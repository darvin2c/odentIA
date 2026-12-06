import { AccountUnavailable, accountToken } from "./account"

/**
 * El cliente del servidor de gestorIA (ADR 0203) para la app de la tienda (`apps/app`). Llama con
 * el token firmado de la cuenta y dice los errores con el mensaje para la persona.
 */

/** El servidor de gestorIA (`https://api.gestoria24.com`). */
export const API_URL = (import.meta.env.VITE_API_URL as string | undefined) ?? ""

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly fields: Record<string, string> = {},
  ) {
    super(message)
  }

  /** Lo que leen los formularios comunes (`submitErrorOf` de `@odentia/ui-patterns`). */
  get shape(): { code: string; message: string; fields: Record<string, string> } {
    return { code: this.code, message: this.message, fields: this.fields }
  }
}

/** Sin sesión de la cuenta: la pantalla manda a entrar. */
export class SignedOut extends Error {}

/**
 * Llama al servidor de gestorIA con el token de la cuenta. Si el token venció entre medio,
 * pide otro una vez. Los errores llegan como `ApiError`, con el mensaje para la persona.
 */
export async function api<T>(
  path: string,
  init: {
    method?: string
    body?: unknown
    /** Un cuerpo que no es JSON: una foto o una hoja. */
    raw?: { type: string; data: Blob | string }
    /** Un formulario con archivo (la captura de un pago): el navegador pone su tipo. */
    form?: FormData
    /** La respuesta como archivo (una foto, la hoja de ejemplo). */
    as?: "blob"
    /** Que salga aunque la página se cierre (descartar lo que quedó a medias). */
    keepalive?: boolean
    /**
     * Cuánto va subido de un cuerpo `raw` (una foto): la foto dice su avance de verdad. Con él se
     * sube por `XMLHttpRequest`, porque `fetch` no cuenta lo que manda.
     */
    onUploadProgress?: (sent: number, total: number) => void
    /** Cortar el pedido («Detener»): llega como `ApiError` con el código `STOPPED`. */
    signal?: AbortSignal
  } = {},
): Promise<T> {
  for (const force of [false, true]) {
    let token: string | null
    try {
      // eslint-disable-next-line no-await-in-loop
      token = await accountToken(force)
    } catch (error) {
      // La cuenta no respondió: se dice y se reintenta, sin mandar a entrar.
      if (error instanceof AccountUnavailable)
        throw new ApiError(503, "ACCOUNT_UNAVAILABLE", error.message)
      throw error
    }
    if (!token) throw new SignedOut("Entra con tu cuenta para seguir.")
    let response: Response
    try {
      // eslint-disable-next-line no-await-in-loop
      response =
        init.raw && init.onUploadProgress
          ? await sendWithProgress(`${API_URL}${path}`, init.method ?? "POST", token, {
              raw: init.raw,
              onProgress: init.onUploadProgress,
            })
          : await fetch(`${API_URL}${path}`, {
              method: init.method ?? "GET",
              ...(init.keepalive ? { keepalive: true } : {}),
              ...(init.signal ? { signal: init.signal } : {}),
              headers: {
                authorization: `Bearer ${token}`,
                ...(init.form
                  ? {}
                  : init.raw
                    ? { "content-type": init.raw.type }
                    : init.body === undefined
                      ? {}
                      : { "content-type": "application/json" }),
              },
              ...(init.form
                ? { body: init.form }
                : init.raw
                  ? { body: init.raw.data }
                  : init.body === undefined
                    ? {}
                    : { body: JSON.stringify(init.body) }),
            })
    } catch {
      if (init.signal?.aborted) throw new ApiError(0, "STOPPED", "Lo detuviste.")
      throw new ApiError(
        0,
        "NETWORK",
        "No hay conexión con gestorIA. Revisa tu internet e inténtalo de nuevo.",
      )
    }
    if (response.status === 401 && !force) continue
    if (response.status === 204) return undefined as T
    // eslint-disable-next-line no-await-in-loop
    if (response.ok && init.as === "blob") return (await response.blob()) as T
    // eslint-disable-next-line no-await-in-loop
    const body = (await response.json().catch(() => ({}))) as {
      error?: { code?: string; message?: string; fields?: Record<string, string> }
    }
    // Cortado mientras llegaba la respuesta: no es una respuesta vacía.
    if (init.signal?.aborted) throw new ApiError(0, "STOPPED", "Lo detuviste.")
    if (response.ok) return body as T
    // Con sesión en la cuenta y un token recién pedido, un rechazo no se arregla entrando otra
    // vez (volvería aquí): se dice, sin mandar a entrar.
    if (response.status === 401)
      throw new ApiError(
        401,
        "TOKEN_REJECTED",
        "No pudimos confirmar tu sesión con gestorIA. Recarga la página; si sigue, sal y vuelve a entrar.",
      )
    throw new ApiError(
      response.status,
      body.error?.code ?? "ERROR",
      body.error?.message ?? "Algo falló. Inténtalo de nuevo.",
      body.error?.fields ?? {},
    )
  }
  throw new SignedOut("Entra con tu cuenta para seguir.")
}

/**
 * Sube un cuerpo con `XMLHttpRequest` para contar lo que va subido, y devuelve lo que respondió
 * como un `Response`, para leerlo igual que con `fetch`. Sin conexión, falla como `fetch`.
 */
function sendWithProgress(
  url: string,
  method: string,
  token: string,
  init: {
    raw: { type: string; data: Blob | string }
    onProgress: (sent: number, total: number) => void
  },
): Promise<Response> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open(method, url)
    xhr.setRequestHeader("authorization", `Bearer ${token}`)
    xhr.setRequestHeader("content-type", init.raw.type)
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) init.onProgress(e.loaded, e.total)
    }
    xhr.onload = () => {
      // `Response` no acepta un estado fuera de 200 a 599: eso es que no llegó respuesta.
      if (xhr.status < 200 || xhr.status > 599) return reject(new TypeError("Sin conexión"))
      const empty = xhr.status === 204 || xhr.status === 205 || xhr.status === 304
      resolve(
        new Response(empty ? null : xhr.responseText, {
          status: xhr.status,
          headers: { "content-type": xhr.getResponseHeader("content-type") ?? "" },
        }),
      )
    }
    xhr.onerror = () => reject(new TypeError("Sin conexión"))
    xhr.onabort = () => reject(new TypeError("Se canceló"))
    xhr.ontimeout = () => reject(new TypeError("Tardó demasiado"))
    xhr.send(init.raw.data)
  })
}
