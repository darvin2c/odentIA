import type { IntegrationState } from "./integrations"
import { LOST_WORDS } from "./whatsapp-signup"

/**
 * Los tres chats de Meta (lienzo «Conectar WhatsApp, Instagram y Messenger»): lo que la pantalla
 * decide con lo que dice la API, sin React para poder probarlo. Los motivos y los códigos son los
 * del contrato con el servidor; los textos los pone la pantalla, en palabras de tienda y sin códigos
 * de Meta.
 */

export type MetaChannel = "whatsapp" | "instagram" | "messenger"
export type SocialChannel = "instagram" | "messenger"

export const CHANNEL_NAMES: Record<MetaChannel, string> = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  messenger: "Messenger",
}

/** Lo que cada chat hace, en la fila de Integraciones y arriba de su página. */
export const CHANNEL_PURPOSE: Record<MetaChannel, string> = {
  whatsapp: "Los mensajes a tu número llegan a la Bandeja.",
  instagram: "Los mensajes directos de tu cuenta. No necesitas página de Facebook.",
  messenger: "Los mensajes de tu página de Facebook.",
}

export const SUPPORT_EMAIL = "soporte@gestoria24.com"

export type SocialLostReason =
  | "token"
  | "password_changed"
  | "permission_removed"
  | "not_admin"
  | "restricted"
  | "checkpoint"
  | "app_removed"

export interface MetaPermissions {
  facebookPublish: boolean
  instagramPublish: boolean
  facebookInsights: boolean
  instagramInsights: boolean
  ads: boolean
  adAccountId: string | null
}

export interface SocialLine {
  channel: SocialChannel
  /** @usuario o el nombre de la página. */
  name: string
  accountId: string
  via: "instagram" | "facebook" | "unified"
  connectedWith: "button" | "own_app"
  connectedAt: string
  connectedByName: string | null
  verified: boolean
  lost: { at: string; reason: SocialLostReason } | null
  permissions: MetaPermissions
}

export interface SocialChannels {
  /** El servidor tiene la configuración de cada botón; sin ella no se ofrece. */
  buttons: { instagram: boolean; messenger: boolean; messengerPublish?: boolean }
  lines: SocialLine[]
}

export const SOCIAL_KEY = (storeId: string) => ["social-channels", storeId]
export const META_APP_KEY = (storeId: string) => ["meta-app", storeId]

export interface MetaApp {
  state: "none" | "pending" | "verified"
  appId: string | null
  webhookUrl: string | null
  verifyToken: string | null
}

/** Por qué se cayó un chat de Instagram o Messenger, en palabras de tienda. */
export const SOCIAL_LOST_WORDS: Record<SocialLostReason, string> = {
  password_changed: "Facebook pidió que vuelvas a entrar. Pasa cuando cambias tu contraseña.",
  token: "La conexión venció. Vuelve a conectar.",
  permission_removed: "Quitaste el acceso de gestorIA en tu cuenta de Meta.",
  app_removed: "Quitaste el acceso de gestorIA en tu cuenta de Meta.",
  not_admin: "Ya no eres administradora de la página. Pide a quien la administra que la conecte.",
  restricted: "Meta restringió tu cuenta. Revisa el aviso en tu cuenta de Meta.",
  checkpoint: "Facebook te pide revisar un aviso en facebook.com antes de seguir.",
}

/** Lo que lee la persona de una caída; un motivo que no conocemos no se inventa. */
export function lostWords(channel: MetaChannel, reason: string | null | undefined): string {
  if (channel === "whatsapp") return LOST_WORDS[reason ?? "unknown"] ?? LOST_WORDS.unknown ?? ""
  return SOCIAL_LOST_WORDS[reason as SocialLostReason] ?? "Meta avisó que se cortó la conexión."
}

/** Con `not_admin` volver a conectar no sirve: lo conecta quien administra la página. */
export function canReconnect(reason: string | null | undefined): boolean {
  return reason !== "not_admin"
}

/** Lo que dice la fila de Integraciones de un chat de Meta. */
export interface ChatRowView {
  state: IntegrationState
  /** Una línea: la cuenta, «Con tu app» o, si se cayó, el motivo. */
  detail: string
  lost: boolean
  action: "Conectar" | "Ver" | "Volver a conectar"
}

export function socialRowView(line: SocialLine | undefined, channel: SocialChannel): ChatRowView {
  if (!line)
    return {
      state: "Sin conectar",
      detail: CHANNEL_PURPOSE[channel],
      lost: false,
      action: "Conectar",
    }
  if (line.lost)
    return {
      state: "Se cayó",
      detail: lostWords(channel, line.lost.reason),
      lost: true,
      action: canReconnect(line.lost.reason) ? "Volver a conectar" : "Ver",
    }
  return {
    state: line.verified ? "Conectado" : "Revisar conexión",
    detail: [line.name, line.connectedWith === "own_app" ? "Con tu app" : null]
      .filter(Boolean)
      .join(" · "),
    lost: false,
    action: "Ver",
  }
}

export function whatsappRowView(wa: {
  connected: { displayNumber: string; verifiedName: string | null; connectedWith?: string } | null
  lost?: { at: string; reason: string | null } | null
  revoked?: boolean
}): ChatRowView {
  if (wa.connected && !wa.lost)
    return {
      state: "Conectado",
      detail: [
        wa.connected.displayNumber,
        wa.connected.verifiedName,
        wa.connected.connectedWith === "keys" ? "Con tu app" : null,
      ]
        .filter(Boolean)
        .join(" · "),
      lost: false,
      action: "Ver",
    }
  if (wa.lost || wa.revoked)
    return {
      state: "Se cayó",
      detail: lostWords("whatsapp", wa.lost?.reason),
      lost: true,
      action: "Volver a conectar",
    }
  return {
    state: "Sin conectar",
    detail: CHANNEL_PURPOSE.whatsapp,
    lost: false,
    action: "Conectar",
  }
}

/** Los códigos con que el servidor devuelve la vuelta de Instagram y de Facebook (`?error=`). */
export type LoginError =
  | "cancelled"
  | "personal_account"
  | "taken"
  | "no_pages"
  | "not_admin"
  | "missing_permission"
  | "not_enabled"
  | "meta_down"
  | "expired"
  | "failed"

const NOTHING = "No se conectó nada."

export function loginErrorWords(rawCode: string, channel: SocialChannel): string {
  // `?error=` trae el código en minúsculas y `login/finish`, en mayúsculas: se leen igual.
  const code = rawCode.toLowerCase()
  switch (code) {
    case "cancelled":
      return channel === "instagram"
        ? `${NOTHING} Tocaste «Cancelar» en Instagram. Puedes volver a intentarlo cuando quieras.`
        : `${NOTHING} Saliste antes de terminar. Puedes volver a intentarlo cuando quieras.`
    case "personal_account":
      return "Tu cuenta es personal. Cámbiala a profesional en tu Instagram (es gratis y no pierdes nada) y vuelve a tocar «Conectar con Instagram»."
    case "taken":
      return channel === "instagram"
        ? "Esa cuenta de Instagram ya está conectada en otra tienda de gestorIA."
        : "Esa página ya está conectada en otra tienda de gestorIA."
    case "no_pages":
      return "Facebook no te mostró ninguna página. Vuelve a intentarlo y marca la de tu tienda en la ventana."
    case "not_admin":
      return "Para conectar la página tienes que ser su administradora. Pide a quien la administra que la conecte."
    case "missing_permission":
      return `${channel === "instagram" ? "Instagram" : "Facebook"} no conectó nada porque quitaste un permiso. Acepta todos.`
    case "not_yours":
      return "Este enlace lo empezó otra persona. Vuelve a conectar desde aquí."
    case "not_enabled":
      return "Meta todavía no habilita este botón para tu cuenta. Mientras tanto, conéctalo con tu propia app de Meta: Soporte te ayuda."
    case "meta_down":
      return "Meta no respondió. Espera unos minutos y vuelve a intentarlo."
    case "expired":
      return "Pasó mucho tiempo y la conexión venció. Vuelve a intentarlo."
    default:
      return `${NOTHING} Vuelve a intentarlo; si sigue igual, pide ayuda a Soporte.`
  }
}

/** Qué se recuerda al volver con un error: «Con tu propia app» en vez de «Volver a intentar». */
export function loginErrorNeedsOwnApp(code: string): boolean {
  return code.toLowerCase() === "not_enabled"
}

/** Lo que pasa mientras un chat está caído, igual en los tres canales. */
export const LOST_STILL =
  "Mientras esté caído, no salen mensajes ni avisos. Al volver a conectar, revisa la Bandeja: lo que escribiste mientras tanto no se envió."

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/** Un identificador de la dirección (`finish`, `choose`) solo vale si es un uuid. */
export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID.test(value)
}

/** La vuelta de Meta: lo que trae la dirección tras `?` (`connected`, `choose`, `error`). */
export function readLoginReturn(search: Record<string, unknown>): {
  connected: boolean
  /** La elección de página (uuid), si la hay. */
  choose: string | null
  /** El inicio de sesión que la pantalla termina con `login/finish` (uuid). */
  finish: string | null
  error: string | null
} {
  const code = typeof search.error === "string" && /^[A-Za-z_]{1,40}$/.test(search.error)
  return {
    connected: search.connected === "1" || search.connected === 1 || search.connected === true,
    choose: isUuid(search.choose) ? search.choose : null,
    finish: isUuid(search.finish) ? search.finish : null,
    error: code ? (search.error as string) : null,
  }
}

/** Lo que se le manda a `FB.login` en `extras`: Embedded Signup v5. */
export type SignupNumber = "phone_app" | "new"

export function signupExtras(number: SignupNumber): Record<string, unknown> {
  // En v5 el WhatsApp Business del celular (coexistencia) viene encendido de fábrica; para un
  // número nuevo se apaga con `features`. Los productos salen de la configuración de inicio de
  // sesión, no de `extras`. https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/versions/
  return number === "new"
    ? { version: "v5", features: [{ name: "whatsapp_business_app_onboarding", enabled: false }] }
    : { version: "v5" }
}

/** Los pasos de «Con tu propia app»: el último que falta es el que se abre. */
export type OwnAppStep = 1 | 2 | 3 | 4

export function ownAppProgress(app: Pick<MetaApp, "state"> | undefined, connected: boolean) {
  const created = Boolean(app && app.state !== "none")
  const verified = app?.state === "verified"
  const done: Record<OwnAppStep, boolean> = {
    1: created,
    2: created,
    3: verified,
    4: connected,
  }
  const open: OwnAppStep = !created ? 1 : !verified ? 3 : 4
  return { done, open }
}

const MONTHS = [
  "enero",
  "febrero",
  "marzo",
  "abril",
  "mayo",
  "junio",
  "julio",
  "agosto",
  "septiembre",
  "octubre",
  "noviembre",
  "diciembre",
]

/** «Esta clave vence el 2 de febrero»: la fecha en palabras, sin zona horaria que la corra. */
export function tokenExpiresWords(expiresAt: string | null | undefined): string {
  const date = expiresAt ? new Date(expiresAt) : null
  const when =
    date && !Number.isNaN(date.getTime())
      ? ` el ${date.getUTCDate()} de ${MONTHS[date.getUTCMonth()]}`
      : " pronto"
  return `Esta clave vence${when}. Genera otra con «Nunca» y pégala de nuevo.`
}

/** Una página de la lista de Facebook: se puede elegir, o se dice por qué no. */
export interface PickPage {
  id: string
  name: string
  instagram: { id: string; username: string | null } | null
  takenByOtherStore: boolean
  current: boolean
}

/** El Instagram unido se ofrece (y viene marcado) solo si la tienda aún no tiene el suyo. */
export function offerInstagram(page: PickPage | undefined, storeHasInstagram: boolean): boolean {
  return Boolean(page?.instagram) && !storeHasInstagram
}

/** La página que se marca al abrir la lista: la actual y, si no, la única que se puede elegir. */
export function defaultPage(pages: PickPage[]): string {
  const free = pages.filter((page) => !page.takenByOtherStore)
  return (free.find((page) => page.current) ?? (free.length === 1 ? free[0] : undefined))?.id ?? ""
}

/** El @usuario como se ve. */
export function handle(username: string | null | undefined): string {
  return username ? `@${username.replace(/^@/, "")}` : "su Instagram"
}
