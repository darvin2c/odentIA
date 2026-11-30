// Lo que la web pública le pregunta al servidor de gestorIA para el reparto (ADR 0249): si ya hay
// una versión de la app de Android y cómo va una entrega. Sin cuenta ni cookies; sin DOM, así se
// prueba aparte.

export type Release =
  | { state: "available"; url: string }
  /** El servidor respondió: todavía no hay una versión publicada. No se ofrece descargar. */
  | { state: "unavailable" }
  | { state: "error" }

export type Tracking =
  | {
      state: "on_the_way"
      /** El primer nombre de quien reparte. */
      name: string
      near: boolean
      store: { name: string; color: string | null; logo: string | null }
    }
  /** La clave no sirve o ese pedido ya no va en camino. */
  | { state: "ended" }
  /** No se pudo preguntar: lo que se sabía puede haber cambiado. */
  | { state: "error" }

type Fetch = typeof fetch

const WAIT_MS = 15_000

/** Cuánto se espera una respuesta. Sin `AbortSignal.timeout` (iPhone con iOS 15), a mano. */
function deadline(ms: number): AbortSignal {
  if (typeof AbortSignal.timeout === "function") return AbortSignal.timeout(ms)
  const controller = new AbortController()
  setTimeout(() => controller.abort(), ms)
  return controller.signal
}

/** La clave de una salida, de lo que va después de `#`; null si no tiene su forma. */
export function trackingKey(hash: string): string | null {
  const key = hash.replace(/^#/, "")
  return /^[a-f0-9]{64}$/.test(key) ? key : null
}

/** Solo una dirección web se ofrece como enlace o como imagen. */
function webURL(value: unknown): string | null {
  return typeof value === "string" && /^https?:\/\//.test(value) ? value : null
}

export async function readRelease(apiURL: string, send: Fetch = fetch): Promise<Release> {
  try {
    const res = await send(`${apiURL}/api/courier/app-version`, {
      credentials: "omit",
      cache: "no-store",
      signal: deadline(WAIT_MS),
    })
    if (!res.ok) return { state: "error" }
    const body = (await res.json()) as { url?: unknown }
    const url = webURL(body.url)
    return url ? { state: "available", url } : { state: "unavailable" }
  } catch {
    return { state: "error" }
  }
}

export async function readTracking(
  apiURL: string,
  key: string | null,
  send: Fetch = fetch,
): Promise<Tracking> {
  if (!key) return { state: "ended" }
  try {
    const res = await send(`${apiURL}/api/courier/delivery-status`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ key }),
      credentials: "omit",
      cache: "no-store",
      referrerPolicy: "no-referrer",
      signal: deadline(WAIT_MS),
    })
    if (res.status === 404) return { state: "ended" }
    if (!res.ok) return { state: "error" }
    const body = (await res.json()) as {
      name?: unknown
      near?: unknown
      store?: { name?: unknown; color?: unknown; logo?: unknown }
    }
    if (typeof body.name !== "string" || typeof body.store?.name !== "string")
      return { state: "error" }
    return {
      state: "on_the_way",
      name: body.name,
      near: body.near === true,
      store: {
        name: body.store.name,
        color: typeof body.store.color === "string" ? body.store.color : null,
        logo: webURL(body.store.logo),
      },
    }
  } catch {
    return { state: "error" }
  }
}
