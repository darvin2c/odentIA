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

async function send(url: string, init: RequestInit) {
  try {
    return await fetch(url, init)
  } catch {
    throw new HttpError(0, "No hay conexión. Vuelve a intentarlo cuando tengas señal.")
  }
}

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
    }
    throw new HttpError(
      response.status,
      messages[code] ??
        data?.error?.message ??
        "No pudimos completar la operación. Revisa los datos e inténtalo otra vez.",
      code,
    )
  }
  return data as T
}

/** Android conserva la cookie HttpOnly de la cuenta. Solo el token firmado viaja a gestorIA. */
export async function account<T>(path: string, data?: object): Promise<T> {
  return read<T>(
    await send(ACCOUNT + "/api/auth" + path, {
      method: data ? "POST" : "GET",
      credentials: "include",
      headers: { Origin: ACCOUNT, ...(data && { "Content-Type": "application/json" }) },
      ...(data && { body: JSON.stringify(data) }),
    }),
  )
}

/** La persona copia el enlace de su propio correo. La app consulta exclusivamente a la cuenta. */
export async function verifyMailLink(value: string, recovery: boolean) {
  const path = recovery ? "/api/auth/access-link/verify" : "/api/auth/verify-email"
  let token: string | null = null
  try {
    const url = new URL(value.trim())
    if (url.origin === ACCOUNT && url.pathname === path) token = url.searchParams.get("token")
  } catch {}
  if (!token || token.length > 4096)
    throw new Error("Copia el enlace completo del último correo de gestorIA.")
  const res = await send(ACCOUNT + path + "?token=" + encodeURIComponent(token), {
    credentials: "include",
  })
  if (res.url && new URL(res.url).pathname === "/two-factor") return "factor"
  const session = await account<{ user?: { id: string } } | null>("/get-session")
  if (!session?.user) throw new Error("El enlace venció o ya se usó. Pide otro correo.")
  if (recovery && !(await account<{ pending: boolean }>("/access-link/status")).pending)
    throw new Error("Pide otro enlace para elegir tu contraseña.")
  clearIdentity()
  return recovery ? "password" : "verified"
}

export async function authHeaders(refresh = false) {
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
