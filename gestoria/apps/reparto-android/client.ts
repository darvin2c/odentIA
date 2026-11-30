import { accessOutcome, type MailLink, type MailOutcome, verifyOutcome } from "./mail-link"
import { API, ACCOUNT } from "./update"

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly code?: string,
  ) {
    super(message)
  }
}

let cached: { token: string; until: number } | null = null
let generation = 0
export function clearIdentity() {
  generation++
  cached = null
}

/** Android no corta solo una consulta sin respuesta: sin límite, la app se quedaba esperando. */
export const WAIT_MS = 20_000
/** Una foto con poca señal tarda más. */
export const UPLOAD_WAIT_MS = 90_000

const pending = new Set<AbortController>()

/** «Volver a intentar»: corta lo que sigue esperando para pedirlo de nuevo. */
export function cancelPending() {
  for (const abort of pending) abort.abort()
  pending.clear()
}

async function send(url: string, init: RequestInit) {
  // Quien trae su propia señal (la cola) decide cuánto esperar.
  const abort = init.signal ? null : new AbortController()
  const upload = typeof FormData !== "undefined" && init.body instanceof FormData
  const timer = abort ? setTimeout(() => abort.abort(), upload ? UPLOAD_WAIT_MS : WAIT_MS) : null
  if (abort) pending.add(abort)
  try {
    return await fetch(url, abort ? { ...init, signal: abort.signal } : init)
  } catch {
    throw new HttpError(0, "No hay conexión. Vuelve a intentarlo cuando tengas señal.")
  } finally {
    if (timer) clearTimeout(timer)
    if (abort) pending.delete(abort)
  }
}

/**
 * La app abre con la cuenta de la última vez y la comprueba por detrás: hasta que la cuenta
 * responda, no se pide ningún permiso de gestorIA. Si no responde, se vuelve a comprobar con el
 * siguiente pedido.
 */
let check: (() => Promise<void>) | null = null
let checking: Promise<void> | null = null

export function requireCheck(next: (() => Promise<void>) | null) {
  check = next
  checking = null
}

async function checked() {
  const pending = check
  if (!pending) return
  checking ??= pending()
    .then(() => {
      if (check === pending) check = null
    })
    .finally(() => {
      checking = null
    })
  await checking
}

export const BLOCKED = "Tu cuenta está bloqueada. Escribe a soporte@gestoria24.com."

async function read<T>(response: Response): Promise<T> {
  if (response.status === 204) return undefined as T
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    const code = data?.code ?? data?.error?.code
    const messages: Record<string, string> = {
      INVALID_EMAIL_OR_PASSWORD: "El correo o la contraseña no coinciden.",
      EMAIL_NOT_VERIFIED: "Confirma tu correo antes de entrar.",
      USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL:
        "Ya tienes cuenta con este correo. Entra o recupera tu contraseña.",
      PASSWORD_TOO_SHORT: "Elige una contraseña más larga.",
      INVALID_TWO_FACTOR_CODE: "El código no coincide.",
      PASSWORD_COMPROMISED: "Elige otra contraseña.",
      ACCOUNT_BLOCKED: BLOCKED,
      ACCESS_LINK_TOO_MANY: "Ya te enviamos varios enlaces. Espera unos minutos.",
      ACCESS_LINK_REQUIRED: "Pide otro correo para elegir tu contraseña.",
    }
    throw new HttpError(
      response.status,
      messages[code] ??
        (response.status === 429 ? "Ya lo pediste varias veces. Espera unos minutos." : null) ??
        data?.error?.message ??
        "No pudimos completar la operación. Revisa los datos e inténtalo otra vez.",
      code,
    )
  }
  return data as T
}

/**
 * Android conserva la cookie HttpOnly de la cuenta. Solo el token firmado viaja a gestorIA. Con
 * `courier`, el correo que se pide trae el botón que abre la app (ADR 0252).
 */
export async function account<T>(path: string, data?: object, courier = false): Promise<T> {
  return read<T>(
    await send(ACCOUNT + "/api/auth" + path, {
      method: data ? "POST" : "GET",
      credentials: "include",
      headers: {
        Origin: ACCOUNT,
        ...(data && { "Content-Type": "application/json" }),
        ...(courier && { "x-courier-app": "1" }),
      },
      ...(data && { body: JSON.stringify(data) }),
    }),
  )
}

export type Session = { user: { id: string; email: string; name?: string } } | null

export const getSession = () => account<Session>("/get-session")

/**
 * Canjea el enlace del correo en la cuenta, la misma que configura la app y nunca otra: confirmar
 * (`/verify-email`) o elegir contraseña (`/access-link/verify`). El token no se guarda ni se anota.
 */
export async function redeemMailLink(link: MailLink): Promise<MailOutcome> {
  const token = encodeURIComponent(link.token)
  let outcome: MailOutcome
  if (link.kind === "verify") {
    const res = await send(`${ACCOUNT}/api/auth/verify-email?token=${token}`, {
      credentials: "include",
      headers: { Origin: ACCOUNT },
    })
    outcome = verifyOutcome(res.status, await res.json().catch(() => null))
  } else {
    const res = await send(`${ACCOUNT}/api/auth/access-link/verify?token=${token}`, {
      credentials: "include",
      headers: { Origin: ACCOUNT },
    })
    outcome = accessOutcome(res.url || null, res.status)
  }
  if (outcome === "factor") clearIdentity()
  if (outcome !== "signed_in") return outcome
  clearIdentity()
  const session = await getSession()
  if (!session?.user) return "expired"
  if (link.kind === "password" && !(await account<{ pending: boolean }>("/access-link/status")).pending)
    return "expired"
  return "signed_in"
}

export async function authHeaders(refresh = false) {
  const asked = generation
  await checked()
  // La comprobación encontró otra cuenta (o ninguna): lo pedido antes no sale.
  if (asked !== generation) throw new HttpError(401, "La cuenta ha cambiado.")
  if (!cached || refresh || cached.until < Date.now()) {
    const owner = generation
    const result = await account<{ token: string }>("/token")
    if (owner !== generation || !result?.token) throw new HttpError(401, "Entra con tu cuenta.")
    cached = { token: result.token, until: Date.now() + 60000 }
  }
  return { Authorization: "Bearer " + cached.token }
}

export async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  if (!path.startsWith("/api/courier/")) throw new Error("La ruta no pertenece a Reparto.")
  const owner = generation
  for (const refresh of [false, true]) {
    if (owner !== generation) throw new HttpError(401, "La cuenta ha cambiado.")
    const headers = new Headers(init.headers)
    headers.set("Authorization", (await authHeaders(refresh)).Authorization)
    if (typeof init.body === "string" && !headers.has("Content-Type"))
      headers.set("Content-Type", "application/json")
    const res = await send(API + path, { ...init, headers, credentials: "omit" })
    if (owner !== generation) throw new HttpError(401, "La cuenta ha cambiado.")
    if (res.status !== 401 || refresh) return read<T>(res)
  }
  throw new HttpError(401, "Entra de nuevo.")
}
