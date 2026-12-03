/**
 * Lo que la ventana de Meta de «Conectar con Facebook» le avisa a la página que la abrió, leído sin
 * React para poder probarlo. Es la misma lectura que usan las clínicas
 * (`apps/panel/src/lib/whatsapp-signup-events.ts`), copiada porque gestorIA no importa nada de las
 * clínicas (pendiente: moverla a `shared/` en su propio cambio).
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/embedded-signup/implementation
 *
 * Las formas son las que publica Meta para Embedded Signup v5 (los avisos son los mismos que en v4,
 * con la sesión fija); la ventana real no se ha visto todavía.
 */

/** Solo se escucha a Meta: `facebook.com` o uno de sus subdominios, por https. */
export function fromFacebook(origin: string): boolean {
  try {
    const url = new URL(origin)
    return (
      url.protocol === "https:" &&
      (url.hostname === "facebook.com" || url.hostname.endsWith(".facebook.com"))
    )
  } catch {
    return false
  }
}

export type SessionEvent =
  /** `businessApp`: el número sigue en la app WhatsApp Business del celular (coexistencia). */
  | { kind: "finished"; wabaId: string; phoneNumberId: string | null; businessApp: boolean }
  | { kind: "no-number" }
  /** `step`: el paso de la ventana donde quedó (`current_step`), si Meta lo dijo. */
  | { kind: "cancelled"; step: string | null }
  | { kind: "error"; message: string | null }

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value.trim() : null

const id = (value: unknown): string | null =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0
    ? String(value)
    : text(value)

/** `{ type: "WA_EMBEDDED_SIGNUP", event, data }`, o nulo si no es un aviso de la ventana. */
export function readSessionEvent(raw: unknown): SessionEvent | null {
  let parsed: unknown = raw
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw)
    } catch {
      return null
    }
  }
  if (!parsed || typeof parsed !== "object") return null
  const message = parsed as { type?: unknown; event?: unknown; data?: unknown }
  if (message.type !== "WA_EMBEDDED_SIGNUP") return null
  const event = text(message.event)?.toUpperCase() ?? ""
  const data = (message.data && typeof message.data === "object" ? message.data : {}) as Record<
    string,
    unknown
  >
  if (event === "CANCEL") {
    const reported = text(data.error_message)
    return reported
      ? { kind: "error", message: reported }
      : { kind: "cancelled", step: text(data.current_step) }
  }
  if (event === "ERROR") return { kind: "error", message: text(data.error_message) }
  if (event === "FINISH_ONLY_WABA") return { kind: "no-number" }
  if (event.startsWith("FINISH")) {
    const wabaId = id(data.waba_id)
    const phoneNumberId = id(data.phone_number_id)
    const businessApp = event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING"
    if (!wabaId || (!phoneNumberId && !businessApp)) return { kind: "no-number" }
    return { kind: "finished", wabaId, phoneNumberId, businessApp }
  }
  return null
}

/** Dónde dejó la ventana, en palabras; solo de los pasos que Meta documenta. */
export function stepWords(step: string | null): string {
  return step === "PHONE_NUMBER_SETUP"
    ? "Saliste de la ventana de Meta cuando elegías tu número."
    : "Saliste de la ventana de Meta antes de terminar."
}

/** Por qué se cayó, en palabras de la tienda (`store_whatsapp.lost_reason`). */
export const LOST_WORDS: Record<string, string> = {
  access_removed: "Se quitó el permiso de gestorIA en Facebook.",
  disconnected_in_app: "Se desconectó desde la app WhatsApp Business del celular.",
  primary_inactivity:
    "Tu WhatsApp se desconectó porque no abriste la app del celular en dos semanas.",
  companion_inactivity: "Un equipo vinculado al número no se usó en mucho tiempo.",
  business_downgrade: "El número dejó de estar en WhatsApp Business.",
  number_changed: "Se cambió el número en la app del celular.",
  re_registered: "El número se registró de nuevo o pasó a otro celular.",
  token: "Meta ya no acepta el permiso que diste a gestorIA.",
  not_registered:
    "Meta todavía no terminó de registrar tu número nuevo. gestorIA lo vuelve a intentar sola cada hora; mientras tanto no salen mensajes.",
  unknown: "Meta avisó que se cortó la conexión.",
}
