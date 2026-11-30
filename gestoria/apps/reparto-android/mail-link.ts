/**
 * El correo que abre la app (ADR 0252): `https://gestoria24.com/courier/email#verify=…` o
 * `#password=…`. La página «Abrir la app» lo pasa con `?` (un intent de Android). Aquí, sin nada del
 * celular, se lee el enlace y se entiende lo que respondió la cuenta. El token nunca se escribe en
 * registros ni se guarda: solo vive mientras se canjea.
 */

export type MailKind = "verify" | "password"
export interface MailLink {
  kind: MailKind
  token: string
}

/** La forma de cada token: el de confirmar es un JWT; el de la contraseña, 32 letras y números. */
const SHAPES: Record<MailKind, RegExp> = {
  verify: /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/,
  password: /^[A-Za-z0-9]{32}$/,
}

export const MAIL_PATH = "/courier/email"

/**
 * El enlace del correo, si es de la página de Reparto en el sitio esperado (`site`, su origen) y
 * trae un token entero; null si no. El tipo sale del enlace, nunca de lo que la app recuerda.
 */
export function readMailLink(url: string, site: string | null): MailLink | null {
  if (!site) return null
  let parsed: URL
  let expected: URL
  try {
    parsed = new URL(url)
    expected = new URL(site)
  } catch {
    return null
  }
  if (parsed.protocol !== "https:" || parsed.host !== expected.host) return null
  if (parsed.pathname.replace(/\/$/, "") !== MAIL_PATH) return null
  for (const part of [parsed.hash.replace(/^#/, ""), parsed.search.replace(/^\?/, "")]) {
    const params = new URLSearchParams(part)
    const found = (["verify", "password"] as const)
      .map((kind) => ({ kind, token: params.get(kind) }))
      .filter((one): one is MailLink => Boolean(one.token))
    // Uno solo, y con su forma: un enlace con dos tipos o cortado no se usa.
    if (found.length === 1 && found[0]!.token.length <= 2048 && SHAPES[found[0]!.kind].test(found[0]!.token))
      return found[0]!
  }
  return null
}

export type MailOutcome =
  /** La cuenta quedó con sesión en este celular. */
  | "signed_in"
  /** La cuenta tiene dos pasos: falta el código. */
  | "factor"
  /** El correo ya estaba confirmado: no abre sesión. */
  | "already"
  | "expired"
  | "blocked"
  /** La cuenta no pudo responder (muchos intentos o una falla suya): se puede volver a intentar. */
  | "unavailable"

/** Demasiados intentos o una falla del servidor: el enlace no se juzgó, sigue sirviendo. */
const busy = (status: number) => status === 429 || status >= 500

/**
 * Lo que respondió `/verify-email` sin `callbackURL` (Better Auth): 200 con la persona al confirmar,
 * 200 sin persona si ya estaba confirmado, 401 si venció o no sirve, 403 si la cuenta está bloqueada.
 */
export function verifyOutcome(status: number, body: unknown): MailOutcome {
  const data = (body ?? {}) as { user?: unknown; code?: string; error?: { code?: string } }
  const code = data.code ?? data.error?.code
  if (status === 403 || code === "ACCOUNT_BLOCKED") return "blocked"
  if (status >= 200 && status < 300) return data.user ? "signed_in" : "already"
  if (busy(status)) return "unavailable"
  return "expired"
}

/**
 * Lo que respondió `/access-link/verify`: siempre lleva a otra página (`packages/auth`,
 * `access-link.ts`), y esa página dice qué pasó. Si se quedó en la misma ruta con un 429 o un 5xx,
 * la cuenta no lo atendió.
 */
export function accessOutcome(finalURL: string | null, status = 200): MailOutcome {
  let url: URL
  try {
    url = new URL(finalURL ?? "")
  } catch {
    return busy(status) ? "unavailable" : "signed_in"
  }
  if (busy(status) && url.pathname.endsWith("/access-link/verify")) return "unavailable"
  if (url.pathname.endsWith("/two-factor")) return "factor"
  if (url.searchParams.has("bloqueada")) return "blocked"
  if (url.searchParams.has("vencido")) return "expired"
  return "signed_in"
}

/** El correo que pidió esta app (se guarda en el celular, sin el token). */
export interface AskedMail {
  email: string
  kind: MailKind
}

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase()

/**
 * Un enlace que llega de fuera no deja al repartidor en una cuenta ajena sin preguntar: si la app no
 * pidió ese correo, o lo pidió para otro correo u otra cosa, se muestra qué cuenta quedó y se
 * confirma antes de seguir.
 */
export function mustConfirm(asked: AskedMail | null, kind: MailKind, email: string): boolean {
  return !asked || asked.kind !== kind || !same(asked.email, email)
}

/**
 * Lo que hacer con un enlace cuando ya hay una sesión en el celular: nunca cambiarla en silencio.
 * Si el enlace de confirmar es de la misma cuenta, no hace falta usarlo.
 */
export function withSession(link: MailLink, sessionEmail: string): "ask" | "same" {
  return link.kind === "verify" && same(emailInToken(link.token) ?? "", sessionEmail) ? "same" : "ask"
}

/** El correo que dice el token de confirmar (sin comprobar la firma: solo para comparar). */
export function emailInToken(token: string): string | null {
  const part = token.split(".")[1]
  if (!part) return null
  try {
    const text = decodeBase64URL(part)
    const email = (JSON.parse(text) as { email?: unknown }).email
    return typeof email === "string" ? email : null
  } catch {
    return null
  }
}

function decodeBase64URL(value: string): string {
  const base = value.replace(/-/g, "+").replace(/_/g, "/")
  const padded = base + "=".repeat((4 - (base.length % 4)) % 4)
  const binary = atob(padded)
  // UTF-8 sin `TextDecoder` (Hermes no siempre lo trae).
  return decodeURIComponent(
    Array.from(binary, (c) => "%" + c.charCodeAt(0).toString(16).padStart(2, "0")).join(""),
  )
}
