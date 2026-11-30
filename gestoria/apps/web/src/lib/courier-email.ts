// La página a la que llevan los correos de gestorIA Reparto (ADR 0252):
// `gestoria24.com/courier/email#verify=<token>` o `#password=<token>`. Aquí se decide qué mostrar y
// con qué enlace se abre la app; sin DOM ni red, así se prueba aparte. El token no se manda a ningún
// servidor: lo canjea la app.
import { SITE_URL } from "./site"

/** El paquete de la app de Android: el mismo de `public/.well-known/assetlinks.json`. */
export const COURIER_PACKAGE = "com.gestoria24.reparto"

export type EmailLink = { kind: "verify" | "password"; token: string }

/** La forma de cada token: el de confirmar es un JWT; el de la contraseña, 32 letras y números. */
const SHAPES: Record<EmailLink["kind"], RegExp> = {
  verify: /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/,
  password: /^[A-Za-z0-9]{32}$/,
}

/** El enlace que viene después de `#`; null si no hay uno entero y con su forma. */
export function emailLink(hash: string): EmailLink | null {
  const [, kind, token] = /^#(verify|password)=(.{1,2048})$/.exec(hash) ?? []
  if (!kind || !token) return null
  const known = kind as EmailLink["kind"]
  return SHAPES[known].test(token) ? { kind: known, token } : null
}

export type Device = "android" | "ios" | "computer"

export function deviceOf(userAgent: string, touchPoints = 0): Device {
  if (/Android/i.test(userAgent)) return "android"
  // El iPad pide las páginas como una Mac: se reconoce porque se toca.
  if (/iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && touchPoints > 1))
    return "ios"
  return "computer"
}

/**
 * El enlace que abre la app desde un navegador de Android. Va el token en la consulta porque `#` lo
 * usa el propio enlace; lo resuelve el celular, sin pedir nada a la web. Sin la app, lleva a la
 * descarga, sin el token.
 */
export function intentURL(link: EmailLink, site: string = SITE_URL): string {
  const { host } = new URL(site)
  const fallback = encodeURIComponent(new URL("/android", site).toString())
  return (
    `intent://${host}/courier/email?${link.kind}=${link.token}` +
    `#Intent;scheme=https;package=${COURIER_PACKAGE};S.browser_fallback_url=${fallback};end`
  )
}

export type EmailView =
  /** Sin token, o con uno cortado o cambiado. */
  { view: "invalid" } | { view: "computer" } | { view: "ios" } | { view: "android"; open: string }

export function emailView(hash: string, userAgent: string, touchPoints = 0): EmailView {
  const link = emailLink(hash)
  if (!link) return { view: "invalid" }
  const device = deviceOf(userAgent, touchPoints)
  return device === "android" ? { view: "android", open: intentURL(link) } : { view: device }
}
