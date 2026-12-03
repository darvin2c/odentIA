import { createHmac, timingSafeEqual } from "node:crypto"
import { cutText, fetchGraph, graphRejectedPart, mediaSignal, metaGraphVersion, readMediaBody, whatsappMediaType, whatsappRecipientOf } from "./meta-graph.js"
import type {
  AccountRemovalReason,
  ChannelAdapter,
  ChannelAdapterDeps,
  NormalizedAccountEvent,
  NormalizedAppContact,
  NormalizedInbound,
  NormalizedStatus,
  NormalizedTemplateCategory,
  NormalizedTemplateStatus,
  OutboundMessage,
  ProviderAccount,
  ProviderHealth,
  ProviderTemplate,
  TemplateCategory,
  TemplateStatus,
  TemplateUnsupported,
  WebhookParseResult,
} from "./protocol.js"
import {
  ConnectionRejectedError,
  ProviderRejectedError,
  ProviderThrottledError,
} from "./protocol.js"

export interface WhatsAppTemplateRef {
  name: string
  language: string
}

export interface WhatsAppCloudConfig {
  phoneNumberId: string
  wabaId: string
  accessToken: string
  /**
   * Clave secreta de la app de Meta de la clínica: firma los avisos que llegan a
   * la dirección de la conexión. Una conexión hecha con «Conectar con Facebook»
   * no la tiene: sus avisos llegan a la dirección de la app de odentIA, firmados
   * con la clave de esa app.
   */
  appSecret?: string
  /**
   * Solo para entornos sin proveedor (pruebas y desarrollo): las plantillas se
   * leen de la cuenta con `listTemplates`, no se escriben a mano.
   */
  templates: WhatsAppTemplateRef[]
}

function getConfig(config: Record<string, unknown>): WhatsAppCloudConfig {
  const pick = (k: string): string => {
    const v = config[k]
    if (typeof v !== "string" || v.length === 0) {
      throw new Error(`WhatsApp: falta ${k} en la configuración de la conexión`)
    }
    return v
  }
  const rawTemplates = config["templates"]
  const templates: WhatsAppTemplateRef[] = []
  if (Array.isArray(rawTemplates)) {
    for (const t of rawTemplates) {
      if (
        t &&
        typeof t === "object" &&
        "name" in t &&
        typeof t.name === "string" &&
        "language" in t &&
        typeof t.language === "string"
      ) {
        templates.push({ name: t.name, language: t.language })
      }
    }
  }
  const appSecret = config["appSecret"]
  return {
    phoneNumberId: pick("phoneNumberId"),
    wabaId: pick("wabaId"),
    accessToken: pick("accessToken"),
    // Solo hace falta para verificar avisos (`verifyWebhook`); enviar y leer la cuenta no la usan.
    ...(typeof appSecret === "string" && appSecret.length > 0 ? { appSecret } : {}),
    templates,
  }
}

function header(headers: Record<string, string>, name: string): string | undefined {
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === name) return v
  }
  return undefined
}

interface WaMedia {
  id: string
  mime_type?: string
  caption?: string
}

interface WaMessage {
  id: string
  /** Teléfono de quien escribe. Meta lo omite si usa nombre de usuario y no hubo trato en 30 días. */
  from?: string
  /** Su BSUID: el id que Meta le da para esta empresa. Siempre llega. */
  from_user_id?: string
  timestamp: string
  type: string
  text?: { body?: string }
  image?: WaMedia
  document?: WaMedia
  audio?: WaMedia
  video?: WaMedia
  /** Respuesta rápida de una plantilla. */
  button?: { payload?: string; text?: string }
  /** Botón o fila de lista de un mensaje interactivo enviado dentro de la ventana. */
  interactive?: {
    type?: string
    button_reply?: { id?: string; title?: string }
    list_reply?: { id?: string; title?: string; description?: string }
    /** Respuesta a un formulario (Flow) de WhatsApp. */
    nfm_reply?: { name?: string }
  }
  /** Mensaje que la persona citó al responder (el `wamid`) y si lo reenvió. */
  context?: { id?: string; from?: string; forwarded?: boolean; frequently_forwarded?: boolean }
  /** Reacción a un mensaje: `emoji` vacío es que la quitó. */
  reaction?: { message_id?: string; emoji?: string }
  location?: { latitude?: number; longitude?: number; name?: string; address?: string }
  /** Contactos que la persona compartió (`type: "contacts"`). */
  contacts?: { name?: { formatted_name?: string; first_name?: string } }[]
  /** El carrito que la persona envió desde el catálogo de la empresa (`type: "order"`). */
  order?: {
    catalog_id?: string
    text?: string
    product_items?: {
      product_retailer_id?: string
      quantity?: number | string
      item_price?: number | string
      currency?: string
    }[]
  }
}

/** Error de un envío, en la respuesta o en el aviso de estado `failed`. */
interface WaError {
  code?: number
  title?: string
  message?: string
  error_data?: { details?: string }
}

interface WaStatus {
  id: string
  status: string
  timestamp: string
  errors?: WaError[]
}

interface WaValue {
  messaging_product?: string
  /** Número de la empresa al que pertenece el aviso. */
  metadata?: { display_phone_number?: string; phone_number_id?: string }
  /** `wa_id` es el teléfono (puede faltar, como `from`); `user_id`, el BSUID. */
  contacts?: { profile?: { name?: string }; wa_id?: string; user_id?: string }[]
  messages?: WaMessage[]
  statuses?: WaStatus[]
  /**
   * `smb_message_echoes`: lo que el equipo envió desde la app del celular
   * (`from` es la empresa, `to` la persona; sin su teléfono, `to_user_id`).
   */
  message_echoes?: (WaMessage & { to?: string; to_user_id?: string })[]
  /** `history`: el historial del celular, por partes; o el error si la clínica no quiso compartirlo. */
  history?: {
    errors?: WaError[]
    threads?: {
      /** La persona del hilo (`wa_id`); sin su teléfono, su BSUID va en `context.user_id`. */
      id?: string
      context?: { user_id?: string }
      messages?: (WaMessage & { history_context?: { status?: string } })[]
    }[]
  }[]
  /** `smb_app_state_sync`: cambios de la agenda de contactos del celular. */
  state_sync?: {
    type?: string
    action?: string
    contact?: { full_name?: string; first_name?: string; phone_number?: string }
  }[]
}

/**
 * Coexistencia: el número sigue en la app WhatsApp Business del celular y, con
 * la Cloud API, Meta avisa lo que el equipo escribe desde ahí
 * (`smb_message_echoes`), el historial al conectar (`history`) y la agenda de
 * contactos (`smb_app_state_sync`). Formas de la guía, leída el 2026-10-28;
 * sin probar contra Meta:
 * https://developers.facebook.com/docs/whatsapp/embedded-signup/custom-flows/onboarding-business-app-users
 */
const HISTORY_DECLINED_CODE = 2593109

/** El número de un hilo o un contacto, solo dígitos (`+51 999…` → `51999…`). */
function waDigits(value: unknown): string | null {
  if (typeof value !== "string") return null
  const digits = value.replace(/\D/g, "")
  return digits || null
}

/**
 * El BSUID de una persona (`PE.1349…`): el id que Meta le da para esta empresa.
 * Lleva el país y un punto, así que nunca se confunde con un número.
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids
 */
function waUserId(value: unknown): string | null {
  const id = typeof value === "string" ? value.trim() : ""
  return id && !/\s/.test(id) && /\D/.test(id) ? id : null
}

/**
 * La dirección de la persona: su número (`wa:51999…`) o, si Meta lo oculta, su
 * BSUID (`wa:PE.1349…`), con el que también se le responde (ADR 0110).
 */
function waAddress(phone: unknown, userId: unknown): string | null {
  const digits = waDigits(phone)
  if (digits) return `wa:${digits}`
  const id = waUserId(userId)
  return id ? whatsappHiddenAddress(id) : null
}

/** La dirección de quien ocultó su número: su BSUID (ADR 0110). */
export function whatsappHiddenAddress(userId: string): string {
  return `wa:${userId}`
}

/** La persona de un mensaje: a dónde se le responde y su BSUID, si llegó. */
interface WaPerson {
  address: string
  userId: string | null
}

function personOf(phone: unknown, userId: unknown): WaPerson | null {
  const address = waAddress(phone, userId)
  return address ? { address, userId: waUserId(userId) } : null
}

/** Un mensaje que salió de la empresa: hilo y remitente son los de la persona a quien se escribió. */
function fromBusiness(n: NormalizedInbound, customer: WaPerson): NormalizedInbound {
  const { senderDisplayName: _name, senderUserId: _business, ...rest } = n
  return {
    ...rest,
    externalThreadId: customer.address,
    senderExternalId: customer.address,
    ...(customer.userId ? { senderUserId: customer.userId } : {}),
    fromBusinessApp: true,
  }
}

/** Lo que trae un cambio de coexistencia, ya normalizado. */
function coexistenceOf(value: WaValue): {
  messages: NormalizedInbound[]
  appContacts: NormalizedAppContact[]
  historyDeclined: boolean
} {
  const messages: NormalizedInbound[] = []
  for (const echo of value.message_echoes ?? []) {
    const customer = personOf(echo.to, echo.to_user_id)
    // Una reacción del equipo no es un mensaje que la Bandeja sepa mostrar.
    if (!customer || echo.type === "reaction") continue
    const n = messageToNormalized(echo, undefined, customer)
    if (n) messages.push(fromBusiness(n, customer))
  }
  let historyDeclined = false
  for (const chunk of value.history ?? []) {
    if (chunk.errors?.some((error) => error.code === HISTORY_DECLINED_CODE)) historyDeclined = true
    for (const thread of chunk.threads ?? []) {
      const customer = personOf(thread.id, thread.context?.user_id)
      if (!customer) continue
      const customerPhone = waDigits(thread.id)
      for (const m of thread.messages ?? []) {
        if (m.type === "reaction") continue
        const n = messageToNormalized(m, displayNameOf(value, m), customer)
        if (!n) continue
        const status = m.history_context?.status?.toLowerCase()
        const historyStatus =
          status === "read" || status === "played"
            ? "read"
            : status === "delivered"
              ? "delivered"
              : "sent"
        // Lo de la empresa trae su número; lo de la persona, el suyo o su BSUID.
        const fromPerson =
          (customer.userId !== null && waUserId(m.from_user_id) === customer.userId) ||
          waDigits(m.from) === null ||
          waDigits(m.from) === customerPhone
        messages.push(
          fromPerson
            ? { ...n, history: true }
            : { ...fromBusiness(n, customer), history: true, historyStatus },
        )
      }
    }
  }
  const appContacts: NormalizedAppContact[] = []
  for (const sync of value.state_sync ?? []) {
    if (sync.type !== "contact") continue
    const number = waDigits(sync.contact?.phone_number)
    if (!number) continue
    const name = sync.contact?.full_name?.trim() || sync.contact?.first_name?.trim() || null
    appContacts.push({ externalUserId: `wa:${number}`, name, removed: sync.action === "remove" })
  }
  return { messages, appContacts, historyDeclined }
}

/** El nombre de perfil de quien escribió: su contacto por teléfono o, sin él, por BSUID. */
function displayNameOf(value: WaValue, m: WaMessage): string | undefined {
  const contact = value.contacts?.find(
    (c) =>
      (m.from !== undefined && c.wa_id === m.from) ||
      (m.from_user_id !== undefined && c.user_id === m.from_user_id),
  )
  return contact?.profile?.name
}

/**
 * `person` es la persona del hilo cuando el mensaje no la dice (el historial);
 * sin teléfono ni BSUID no hay a quién responderle y el mensaje no entra.
 */
function messageToNormalized(
  m: WaMessage,
  displayName: string | undefined,
  person: WaPerson | null = personOf(m.from, m.from_user_id),
): NormalizedInbound | null {
  if (!person) return null
  const base = {
    externalEventId: m.id,
    externalMessageId: m.id,
    externalThreadId: person.address,
    senderExternalId: person.address,
    ...(person.userId ? { senderUserId: person.userId } : {}),
    sentAt: new Date(Number(m.timestamp) * 1000).toISOString(),
  }
  const withName = {
    ...(displayName ? { senderDisplayName: displayName } : {}),
    ...(typeof m.context?.id === "string" && m.context.id
      ? { replyToExternalId: m.context.id }
      : {}),
    // Reenviado (o reenviado muchas veces): no lo escribió la persona.
    ...(m.context?.forwarded === true || m.context?.frequently_forwarded === true
      ? { forwarded: true }
      : {}),
  }
  // Una reacción no es un mensaje: se pega al reaccionado. Sin emoji, la quitó.
  if (
    m.type === "reaction" &&
    typeof m.reaction?.message_id === "string" &&
    m.reaction.message_id
  ) {
    const emoji = typeof m.reaction.emoji === "string" && m.reaction.emoji ? m.reaction.emoji : null
    return {
      ...base,
      ...withName,
      content: { type: "reaction", targetExternalMessageId: m.reaction.message_id, emoji },
    }
  }
  if (
    m.type === "location" &&
    typeof m.location?.latitude === "number" &&
    typeof m.location.longitude === "number"
  ) {
    return {
      ...base,
      ...withName,
      content: {
        type: "location",
        latitude: m.location.latitude,
        longitude: m.location.longitude,
        ...(typeof m.location.name === "string" && m.location.name
          ? { name: m.location.name }
          : {}),
        ...(typeof m.location.address === "string" && m.location.address
          ? { address: m.location.address }
          : {}),
      },
    }
  }
  if (m.type === "text" && typeof m.text?.body === "string") {
    return { ...base, ...withName, content: { type: "text", text: m.text.body } }
  }
  // Un botón llega como texto (lo que la persona ve que respondió) con el
  // identificador que se le puso al enviarlo.
  if (m.type === "button" && typeof m.button?.text === "string") {
    const replyId = typeof m.button.payload === "string" ? { replyId: m.button.payload } : {}
    return { ...base, ...withName, content: { type: "text", text: m.button.text, ...replyId } }
  }
  // Lo que eligió de una lista llega igual que un botón: el texto que ve y su identificador.
  const reply =
    m.type === "interactive"
      ? (m.interactive?.button_reply ?? m.interactive?.list_reply)
      : undefined
  if (reply && typeof reply.title === "string") {
    const replyId = typeof reply.id === "string" ? { replyId: reply.id } : {}
    return { ...base, ...withName, content: { type: "text", text: reply.title, ...replyId } }
  }
  const media: WaMedia | undefined =
    m.type === "image"
      ? m.image
      : m.type === "document"
        ? m.document
        : m.type === "audio"
          ? m.audio
          : m.type === "video"
            ? m.video
            : undefined
  if (media) {
    const withCaption = typeof media.caption === "string" ? { caption: media.caption } : {}
    return {
      ...base,
      ...withName,
      content: {
        type: "media",
        mediaExternalId: media.id,
        mimeType: media.mime_type ?? "application/octet-stream",
        ...withCaption,
      },
    }
  }
  // Lo que la Bandeja no sabe mostrar entra como una línea que dice qué llegó:
  // así se ve, el equipo puede abrir el celular y la persona abre la ventana de
  // 24 h al escribir. Queda fuera `system` (aviso de que la persona cambió de
  // número): no lo escribió ella ni es un mensaje.
  const placeholder = placeholderOf(m)
  if (placeholder) return { ...base, ...withName, content: { type: "text", text: placeholder } }
  return null
}

function placeholderOf(m: WaMessage): string | null {
  if (m.type === "sticker") return "[Envió un sticker]"
  if (m.type === "contacts") {
    const names = (m.contacts ?? [])
      .map((c) => c?.name?.formatted_name?.trim() || c?.name?.first_name?.trim())
      .filter((name): name is string => !!name)
    return names.length > 0 ? `[Envió un contacto: ${names.join(", ")}]` : "[Envió un contacto]"
  }
  if (m.type === "interactive" && m.interactive?.type === "nfm_reply") return "[Respondió un formulario de WhatsApp]"
  if (m.type === "unsupported" || m.type === "unknown") return "[Mensaje que WhatsApp no muestra aquí]"
  return null
}

function statusToNormalized(s: WaStatus): NormalizedStatus | null {
  const map: Record<string, NormalizedStatus["status"]> = {
    delivered: "delivered",
    read: "read",
    failed: "failed",
  }
  const status = map[s.status]
  // 'sent' y otros no tienen equivalente local.
  if (!status) return null
  const error = status === "failed" ? sendFailureText(s.errors?.[0]) : null
  const notOnWhatsApp = status === "failed" && s.errors?.[0]?.code === NOT_ON_WHATSAPP_CODE
  return {
    externalMessageId: s.id,
    status,
    ...(error ? { error } : {}),
    ...(notOnWhatsApp ? { notOnWhatsApp } : {}),
  }
}

/**
 * Envíos que Meta rechaza por algo que la clínica resuelve en su cuenta, dichos
 * en palabras: el motivo de Meta llega en inglés y no dice qué hacer. Un código
 * que no está aquí se entrega tal como lo dice Meta, con su número.
 * El error llega en la respuesta del envío o después, en el aviso de estado.
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes
 */
/**
 * «Message undeliverable»: Meta no pudo entregarlo, sobre todo porque el número
 * no tiene WhatsApp. La ficha dice «Este número no tiene WhatsApp» (decisión 23).
 */
const NOT_ON_WHATSAPP_CODE = 131026

const ACCOUNT_THROTTLE_WORDS =
  "WhatsApp frenó el envío porque la clínica mandó demasiados mensajes en poco tiempo. Envíalo de nuevo en unos minutos."

/** «Error validating access token»: Meta ya no acepta la clave con que se envió. */
export const WHATSAPP_TOKEN_REJECTED_CODE = 190

const WHATSAPP_SEND_ERROR_WORDS: Record<number, string> = {
  [NOT_ON_WHATSAPP_CODE]:
    "WhatsApp no pudo entregarlo: lo más probable es que este número no tenga WhatsApp.",
  // «Business eligibility payment issue»: la cuenta de WhatsApp Business no
  // tiene una forma de pago válida (o su línea de crédito no está activa).
  131042:
    "WhatsApp no envió el mensaje porque la cuenta de WhatsApp de la clínica no tiene una forma de pago. Agrégala en Meta (Configuración de pagos de WhatsApp Business) y vuelve a intentarlo.",
  // «Error validating access token»: la clave que dio Meta al conectar con
  // Facebook venció (dura 60 días) o la retiraron (darvin2c/odentIA#121).
  190: "WhatsApp no envió el mensaje porque la conexión con Meta venció o fue retirada. Vuelve a conectar con Facebook en Configuración › Integraciones › WhatsApp.",
  // «Re-engagement message»: pasaron más de 24 horas desde el último mensaje de la persona.
  131047:
    "WhatsApp no envió el mensaje: pasaron más de 24 horas desde su último mensaje, y solo se puede escribir con una plantilla aprobada.",
  // Límites de ritmo de la app (4), de la cuenta (80007) y de envío del número (130429).
  4: ACCOUNT_THROTTLE_WORDS,
  80007: ACCOUNT_THROTTLE_WORDS,
  130429: ACCOUNT_THROTTLE_WORDS,
  // «Pair rate limit»: demasiados mensajes seguidos a la misma persona.
  131056:
    "WhatsApp frenó el envío porque se le mandaron demasiados mensajes seguidos a esta persona. Envíalo de nuevo en unos minutos.",
  // Lo que WhatsApp aún no deja enviar a quien oculta su número (ADR 0110).
  131062: "WhatsApp no deja enviar este tipo de mensaje a quien oculta su número.",
}

/**
 * Límites de ritmo: Meta no lo aceptó por ahora y pide volver a intentarlo más
 * tarde, así que el envío se reintenta sin riesgo de duplicarlo. 131048 (por la
 * calidad del número) y 131049 (no antes de 24 horas) no se arreglan esperando
 * unos minutos.
 */
const THROTTLE_CODES = new Set([4, 80007, 130429, 131056])

const SEND_FAILURE_WORDS = new Set(Object.values(WHATSAPP_SEND_ERROR_WORDS))

/**
 * Rechazos que son de la cuenta de la clínica (pago, clave), no de la persona.
 * El de ritmo no: no hay nada que arreglar en la conexión, y a quien no le llegó
 * su aviso hay que llamarle.
 */
const ACCOUNT_FAILURE_WORDS = new Set([
  WHATSAPP_SEND_ERROR_WORDS[131042],
  WHATSAPP_SEND_ERROR_WORDS[190],
])

/**
 * El envío no salió por la cuenta de WhatsApp de la clínica: se arregla una vez
 * en la conexión, no persona por persona.
 */
export function isWhatsAppAccountFailure(error: string | null | undefined): boolean {
  return !!error && ACCOUNT_FAILURE_WORDS.has(error)
}

/**
 * El motivo guardado de un envío que no salió, si es uno de los que se dicen en
 * palabras; nulo si es el motivo de Meta tal cual, que no es para la clínica.
 */
export function whatsappFailureWords(error: string | null | undefined): string | null {
  return error && SEND_FAILURE_WORDS.has(error) ? error : null
}

/** Por qué no salió un envío: en palabras si es un caso conocido; si no, `código: motivo de Meta`. */
function sendFailureText(error: WaError | undefined): string | null {
  if (!error) return null
  const code = typeof error.code === "number" ? error.code : null
  if (code !== null && WHATSAPP_SEND_ERROR_WORDS[code]) return WHATSAPP_SEND_ERROR_WORDS[code]
  const said = text(error.error_data?.details) ?? text(error.title) ?? text(error.message)
  if (!said) return code !== null ? String(code) : null
  return code !== null ? `${code}: ${said}` : said
}

/** El `error` de una respuesta del Graph API, si lo trae. */
function graphErrorOf(json: unknown): WaError | undefined {
  if (!json || typeof json !== "object" || !("error" in json)) return undefined
  return json.error && typeof json.error === "object" ? (json.error as WaError) : undefined
}

async function graphFetch(
  cfg: WhatsAppCloudConfig,
  path: string,
  init: { method?: string; body?: unknown },
  deps: ChannelAdapterDeps,
): Promise<{ status: number; json: unknown }> {
  const res = await fetchGraph(
    deps.fetch,
    `https://graph.facebook.com/${metaGraphVersion()}/${path}`,
    {
      method: init.method ?? "GET",
      headers: {
        Authorization: `Bearer ${cfg.accessToken}`,
        ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
      },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    },
    "WhatsApp",
  )
  const json: unknown = await res.json().catch(() => null)
  return { status: res.status, json }
}

function graphError(status: number, json: unknown): string {
  if (
    json &&
    typeof json === "object" &&
    "error" in json &&
    json.error &&
    typeof json.error === "object"
  ) {
    const err = json.error
    const message = "message" in err && typeof err.message === "string" ? err.message : null
    if (message) return message
  }
  return `HTTP ${status}`
}

/** La explicación de Meta pensada para la persona, si la manda. */
function graphUserMessage(json: unknown): string | null {
  const err = graphErrorOf(json) as { error_user_msg?: unknown } | undefined
  return typeof err?.error_user_msg === "string" && err.error_user_msg.trim()
    ? err.error_user_msg.trim()
    : null
}

function sentMessageId(json: unknown): string | null {
  if (!json || typeof json !== "object" || !("messages" in json) || !Array.isArray(json.messages))
    return null
  const first = json.messages[0]
  if (!first || typeof first !== "object" || !("id" in first)) return null
  return typeof first.id === "string" ? first.id : null
}

function mediaInfo(json: unknown): { url: string; mimeType: string } | null {
  if (!json || typeof json !== "object" || !("url" in json) || typeof json.url !== "string")
    return null
  const mimeType =
    "mime_type" in json && typeof json.mime_type === "string"
      ? json.mime_type
      : "application/octet-stream"
  return { url: json.url, mimeType }
}

/** WhatsApp admite hasta tres botones de respuesta de 20 caracteres. */
const MAX_REPLY_BUTTONS = 3
const MAX_REPLY_TITLE = 20
const MAX_REPLY_BODY = 1024

/**
 * Los botones de respuesta con título de hasta 20 caracteres. Meta rechaza dos
 * botones con el mismo título: si al cortar quedan iguales, el repetido lleva
 * un número («Confirmar mi cit… 2»).
 */
function replyButtons(buttons: { id: string; title: string }[]) {
  const used = new Set<string>()
  return buttons.map((button) => {
    let title = cutText(button.title, MAX_REPLY_TITLE)
    for (let n = 2; used.has(title.toLowerCase()); n++) {
      const suffix = ` ${n}`
      title = `${cutText(button.title, MAX_REPLY_TITLE - suffix.length)}${suffix}`
    }
    used.add(title.toLowerCase())
    return { type: "reply", reply: { id: button.id, title } }
  })
}

/** Cuerpo del envío; con `replyTo`, sale como respuesta citada (`context.message_id`). */
export function buildBody(
  to: string,
  kind: OutboundMessage["kind"],
  replyTo?: string,
): Record<string, unknown> {
  const body = bodyOf(to, kind)
  return replyTo ? { ...body, context: { message_id: replyTo } } : body
}

/**
 * A quién va: el número en `to` o, si la persona lo oculta, su BSUID en
 * `recipient` (ADR 0110). Meta usa `to` si llegan los dos.
 */
const recipientOf = whatsappRecipientOf

function bodyOf(to: string, kind: OutboundMessage["kind"]): Record<string, unknown> {
  const recipient = recipientOf(to)
  if (kind.type === "text") {
    const buttons = (kind.buttons ?? []).slice(0, MAX_REPLY_BUTTONS)
    if (buttons.length > 0) {
      return {
        messaging_product: "whatsapp",
        ...recipient,
        type: "interactive",
        interactive: {
          type: "button",
          // Meta rechaza un cuerpo de más de 1024 caracteres con botones.
          body: { text: cutText(kind.text, MAX_REPLY_BODY) },
          action: { buttons: replyButtons(buttons) },
        },
      }
    }
    return {
      messaging_product: "whatsapp",
      ...recipient,
      type: "text",
      text: { body: kind.text, preview_url: false },
    }
  }
  if (kind.type === "template") {
    return {
      messaging_product: "whatsapp",
      ...recipient,
      type: "template",
      template: {
        name: kind.name,
        language: { code: kind.language },
        components: [
          // El documento va en el encabezado: Meta lo descarga de la URL firmada al enviar.
          ...(kind.document
            ? [
                {
                  type: "header",
                  parameters: [
                    {
                      type: "document",
                      document: { link: kind.document.url, filename: kind.document.filename },
                    },
                  ],
                },
              ]
            : []),
          // Sin variables no se envía el componente: Meta rechaza uno vacío.
          ...(kind.params.length > 0
            ? [{ type: "body", parameters: kind.params.map((text) => ({ type: "text", text })) }]
            : []),
          // El botón que abre un enlace va primero: su dato es lo que completa la dirección.
          ...(kind.link
            ? [
                {
                  type: "button",
                  sub_type: "url",
                  index: "0",
                  parameters: [{ type: "text", text: kind.link }],
                },
              ]
            : []),
          ...(kind.buttons ?? []).map((button, index) => ({
            type: "button",
            sub_type: "quick_reply",
            index: String(index + (kind.link ? 1 : 0)),
            parameters: [{ type: "payload", payload: button.id }],
          })),
        ],
      },
    }
  }
  const { media } = kind
  // Solo los tipos que WhatsApp admite salen como imagen, audio o video; lo demás, como documento.
  const waType = whatsappMediaType(media.mimeType)
  // WhatsApp no admite caption en audio; filename solo en document.
  return {
    messaging_product: "whatsapp",
    ...recipient,
    type: waType,
    [waType]: {
      link: media.url,
      ...(media.caption && waType !== "audio" ? { caption: media.caption } : {}),
      ...(waType === "document" ? { filename: media.filename } : {}),
    },
  }
}

/**
 * El id de la app de Meta que sube la muestra: el de odentIA en una conexión
 * hecha con «Conectar con Facebook» (`deps.metaAppId`) o, con la app propia de
 * la clínica, el que Meta dice de su clave (`GET /app`). Supuesto sin probar con
 * Meta: si no responde, la solicitud no se hace y se dice por qué.
 */
async function sampleAppId(cfg: WhatsAppCloudConfig, deps: ChannelAdapterDeps): Promise<string> {
  const given = deps.metaAppId?.trim()
  if (given) return given
  const { status, json } = await graphFetch(cfg, "app?fields=id", {}, deps)
  const id = json && typeof json === "object" && "id" in json ? text(json.id) : null
  if (status >= 400 || !id) {
    const error = new Error(
      "WhatsApp no aceptó la solicitud de plantilla: no se pudo saber la app de Meta de la conexión para subir el PDF de muestra",
    ) as Error & { providerStatus?: number }
    error.providerStatus = status >= 400 ? status : 400
    throw error
  }
  return id
}

/**
 * Sube el PDF de muestra con la carga reanudable de Meta y devuelve su
 * `header_handle`: primero se abre la sesión de carga en la app
 * (`POST /{app-id}/uploads`) y luego se manda el archivo entero
 * (`POST /{upload-session-id}`, `file_offset: 0`).
 * https://developers.facebook.com/docs/graph-api/guides/upload
 */
export async function uploadTemplateSample(
  cfg: Pick<WhatsAppCloudConfig, "accessToken"> & Partial<WhatsAppCloudConfig>,
  file: { bytes: Uint8Array; filename: string },
  deps: ChannelAdapterDeps,
): Promise<string> {
  const appId = await sampleAppId(cfg as WhatsAppCloudConfig, deps)
  const base = `https://graph.facebook.com/${metaGraphVersion()}`
  const query = new URLSearchParams({
    file_name: file.filename,
    file_length: String(file.bytes.byteLength),
    file_type: "application/pdf",
  })
  const fail = (step: string, status: number, json: unknown): never => {
    const error = new Error(
      `WhatsApp no aceptó la solicitud de plantilla: no se pudo subir el PDF de muestra (${step}: ${graphUserMessage(json) ?? graphError(status, json)})`,
    ) as Error & { providerStatus?: number }
    error.providerStatus = status
    throw error
  }
  const opened = await deps.fetch(`${base}/${encodeURIComponent(appId)}/uploads?${query}`, {
    method: "POST",
    headers: { Authorization: `OAuth ${cfg.accessToken}` },
  })
  const session: unknown = await opened.json().catch(() => null)
  const sessionId =
    session && typeof session === "object" && "id" in session ? text(session.id) : null
  if (!opened.ok || !sessionId) return fail("sesión", opened.status, session)
  const sent = await deps.fetch(`${base}/${sessionId}`, {
    method: "POST",
    headers: { Authorization: `OAuth ${cfg.accessToken}`, file_offset: "0" },
    body: new Blob([new Uint8Array(file.bytes)], { type: "application/pdf" }),
  })
  const uploaded: unknown = await sent.json().catch(() => null)
  const handle =
    uploaded && typeof uploaded === "object" && "h" in uploaded ? text(uploaded.h) : null
  if (!sent.ok || !handle) return fail("archivo", sent.status, uploaded)
  return handle
}

function connectionInfo(json: unknown): {
  id?: string
  displayName?: string
  account: ProviderAccount
} {
  if (!json || typeof json !== "object") return { account: { name: null, number: null } }
  const id = "id" in json && typeof json.id === "string" ? json.id : undefined
  const verified =
    "verified_name" in json && typeof json.verified_name === "string"
      ? json.verified_name
      : undefined
  const phone =
    "display_phone_number" in json && typeof json.display_phone_number === "string"
      ? json.display_phone_number
      : undefined
  return {
    ...(id ? { id } : {}),
    ...((verified ?? phone) ? { displayName: verified ?? phone } : {}),
    account: { name: verified ?? null, number: phone ?? null },
  }
}

/** Calidad del número en palabras; lo que Meta no califica (`NA`, `UNKNOWN`) queda sin dato. */
const META_QUALITY: Record<string, ProviderHealth["quality"]> = {
  GREEN: "alta",
  YELLOW: "media",
  RED: "baja",
}

/**
 * Tope diario de conversaciones que inicia la empresa: `TIER_250`, `TIER_2K`,
 * `TIER_10K`, `TIER_100K` o `TIER_UNLIMITED`. Un valor que no tenga esa forma
 * (`TIER_NOT_SET`, uno nuevo) queda sin dato: no se supone un número.
 */
function messagingLimit(value: unknown): Pick<ProviderHealth, "dailyLimit" | "unlimited"> {
  const tier = typeof value === "string" ? value.toUpperCase() : ""
  if (tier === "TIER_UNLIMITED") return { dailyLimit: null, unlimited: true }
  const match = /^TIER_(\d+)(K?)$/.exec(tier)
  if (!match) return { dailyLimit: null, unlimited: false }
  return { dailyLimit: Number(match[1]) * (match[2] ? 1000 : 1), unlimited: false }
}

const META_TEMPLATE_STATUS: Record<string, TemplateStatus> = {
  APPROVED: "aprobada",
  // Dejó de estar marcada o deshabilitada: vuelve a servir para enviar.
  REINSTATED: "aprobada",
  PENDING: "en_revision",
  IN_APPEAL: "en_revision",
  REJECTED: "rechazada",
  PAUSED: "pausada",
  FLAGGED: "pausada",
}

/**
 * Avisos que no dicen en qué estado quedó la plantilla (`LOCKED`: no se puede
 * editar; `UNARCHIVED`: volvió al estado que tenía). No cambian el catálogo; lo
 * que corresponda llega con la siguiente lectura de la cuenta.
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/message_template_status_update
 */
const META_TEMPLATE_EVENTS_WITHOUT_STATUS = new Set(["LOCKED", "UNARCHIVED"])

/** Lo que Meta no declara aprobado, en revisión, rechazado o pausado ya no sirve para enviar. */
function templateStatus(value: unknown): TemplateStatus {
  return (typeof value === "string" && META_TEMPLATE_STATUS[value.toUpperCase()]) || "deshabilitada"
}

function templateCategory(value: unknown): TemplateCategory {
  const category = typeof value === "string" ? value.toLowerCase() : ""
  return category === "marketing" || category === "authentication" ? category : "utility"
}

function text(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null
}

/** Motivo legible: Meta usa `NONE` cuando no hay ninguno. */
function templateReason(value: unknown): string | null {
  const reason = text(value)
  return reason && reason.toUpperCase() !== "NONE" ? reason : null
}

function toProviderTemplate(raw: unknown): ProviderTemplate | null {
  if (!raw || typeof raw !== "object") return null
  const name = "name" in raw ? text(raw.name) : null
  const language = "language" in raw ? text(raw.language) : null
  if (!name || !language) return null
  let body = ""
  const buttons: string[] = []
  let link: { title: string; url: string } | null = null
  // odentIA envía el cuerpo por posición: un encabezado con datos, una imagen o
  // un video pide un parámetro que no se manda. El de documento sí lo sabe
  // enviar, pero solo con el documento de cada envío.
  let header = false
  let documentHeader = false
  const components = "components" in raw && Array.isArray(raw.components) ? raw.components : []
  for (const component of components) {
    if (!component || typeof component !== "object" || !("type" in component)) continue
    const type = typeof component.type === "string" ? component.type.toUpperCase() : ""
    if (type === "BODY" && "text" in component && typeof component.text === "string")
      body = component.text
    if (type === "HEADER") {
      const format =
        "format" in component && typeof component.format === "string"
          ? component.format.toUpperCase()
          : "TEXT"
      const headerText =
        "text" in component && typeof component.text === "string" ? component.text : ""
      if (format === "DOCUMENT") documentHeader = true
      else if (format !== "TEXT" || /\{\{[^{}]+\}\}/.test(headerText)) header = true
    }
    if (type === "BUTTONS" && "buttons" in component && Array.isArray(component.buttons)) {
      for (const button of component.buttons) {
        if (!button || typeof button !== "object") continue
        const kind =
          "type" in button && typeof button.type === "string" ? button.type.toUpperCase() : ""
        if (kind === "QUICK_REPLY" && "text" in button && typeof button.text === "string")
          buttons.push(button.text)
        if (
          kind === "URL" &&
          !link &&
          "text" in button &&
          typeof button.text === "string" &&
          "url" in button &&
          typeof button.url === "string"
        )
          link = { title: button.text, url: button.url }
      }
    }
  }
  const positions = [...body.matchAll(/\{\{(\d+)\}\}/g)].map((match) => Number(match[1]))
  // Datos por nombre (`{{nombre}}`, `parameter_format: NAMED`): odentIA los manda por posición.
  const named =
    ("parameter_format" in raw &&
      typeof raw.parameter_format === "string" &&
      raw.parameter_format.toUpperCase() === "NAMED") ||
    /\{\{\s*[^{}\d\s][^{}]*\}\}/.test(body)
  const unsupported: TemplateUnsupported | null = header
    ? "encabezado"
    : named
      ? "datos_por_nombre"
      : documentHeader
        ? "encabezado_documento"
        : null
  return {
    externalId: "id" in raw ? text(raw.id) : null,
    name,
    language,
    category: templateCategory("category" in raw ? raw.category : null),
    status: templateStatus("status" in raw ? raw.status : null),
    reason: templateReason("rejected_reason" in raw ? raw.rejected_reason : null),
    body,
    variables: positions.length > 0 ? Math.max(...positions) : 0,
    buttons,
    link,
    unsupported,
  }
}

/**
 * Aviso de cambio de categoría (`template_category_update`). La categoría
 * nueva llega en `new_category`; el aviso previo a un cambio programado la trae
 * en `correct_category`.
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/template_category_update
 */
function toTemplateCategory(value: unknown): NormalizedTemplateCategory | null {
  if (!value || typeof value !== "object") return null
  const name = "message_template_name" in value ? text(value.message_template_name) : null
  const language =
    "message_template_language" in value ? text(value.message_template_language) : null
  const next =
    "new_category" in value && typeof value.new_category === "string"
      ? value.new_category
      : "correct_category" in value && typeof value.correct_category === "string"
        ? value.correct_category
        : null
  if (!name || !language || !next) return null
  const id = "message_template_id" in value ? value.message_template_id : null
  const previous =
    "previous_category" in value && typeof value.previous_category === "string"
      ? value.previous_category
      : null
  return {
    externalId: typeof id === "string" || typeof id === "number" ? String(id) : null,
    name,
    language,
    category: templateCategory(next),
    previous: previous ? templateCategory(previous) : null,
  }
}

function toTemplateStatus(value: unknown): NormalizedTemplateStatus | null {
  if (!value || typeof value !== "object") return null
  const name = "message_template_name" in value ? text(value.message_template_name) : null
  const language =
    "message_template_language" in value ? text(value.message_template_language) : null
  if (!name || !language) return null
  const id = "message_template_id" in value ? value.message_template_id : null
  const event = "event" in value && typeof value.event === "string" ? value.event.toUpperCase() : ""
  if (META_TEMPLATE_EVENTS_WITHOUT_STATUS.has(event)) return null
  return {
    externalId: typeof id === "string" || typeof id === "number" ? String(id) : null,
    name,
    language,
    status: templateStatus("event" in value ? value.event : null),
    reason: templateReason("reason" in value ? value.reason : null),
  }
}

/** Motivos de `disconnection_info.reason`; uno que no está aquí queda sin motivo. */
const META_REMOVAL_REASONS: Record<string, AccountRemovalReason> = {
  ACCOUNT_DISCONNECTED: "disconnected_in_app",
  PRIMARY_INACTIVITY: "primary_inactivity",
  COMPANION_INACTIVITY: "companion_inactivity",
  BUSINESS_DOWNGRADE: "business_downgrade",
  CHANGE_NUMBER: "number_changed",
  USER_RE_REGISTERED: "re_registered",
}

/**
 * Aviso de la cuenta (`account_update`) que corta o rehace su conexión con la
 * app: `PARTNER_REMOVED` (quitaron el acceso o, en coexistencia, se desconectó
 * por el motivo de `disconnection_info`), `ACCOUNT_OFFBOARDED` (el número salió
 * de la coexistencia al cambiar de celular o volver a registrarse) y
 * `ACCOUNT_RECONNECTED`. Los demás eventos de la cuenta no cambian la conexión.
 * `at` es `entry[].time`, en segundos.
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/account_update
 */
function toAccountEvent(value: unknown, time: unknown): NormalizedAccountEvent | null {
  if (!value || typeof value !== "object" || !("event" in value) || typeof value.event !== "string")
    return null
  const event = value.event.toUpperCase()
  const at =
    typeof time === "number" && Number.isFinite(time) ? new Date(time * 1000).toISOString() : null
  if (event === "ACCOUNT_RECONNECTED")
    return { kind: "reconnected", reason: null, initiatedBy: null, at }
  if (event === "ACCOUNT_OFFBOARDED")
    return { kind: "removed", reason: "re_registered", initiatedBy: null, at }
  if (event !== "PARTNER_REMOVED") return null
  const info =
    "disconnection_info" in value &&
    value.disconnection_info &&
    typeof value.disconnection_info === "object"
      ? value.disconnection_info
      : null
  if (!info) return { kind: "removed", reason: "access_removed", initiatedBy: null, at }
  const reason =
    "reason" in info && typeof info.reason === "string"
      ? (META_REMOVAL_REASONS[info.reason.toUpperCase()] ?? null)
      : null
  const by =
    "initiated_by" in info && typeof info.initiated_by === "string"
      ? info.initiated_by.toUpperCase()
      : ""
  return {
    kind: "removed",
    reason,
    initiatedBy: by === "USER" ? "user" : by === "SYSTEM" ? "system" : null,
    at,
  }
}

const EXT_BY_MIME: Record<string, string> = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp",
  "application/pdf": "pdf",
  "image/gif": "gif",
  "audio/ogg": "ogg",
  "audio/mpeg": "mp3",
  "audio/mp4": "m4a",
  "audio/aac": "aac",
  "audio/amr": "amr",
  "video/mp4": "mp4",
  "video/3gpp": "3gp",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document": "docx",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet": "xlsx",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation": "pptx",
  "application/msword": "doc",
  "application/vnd.ms-excel": "xls",
  "text/plain": "txt",
}

/** El tipo sin sus parámetros y en minúsculas: `audio/ogg; codecs=opus` → `audio/ogg`. */
function mimeBase(mime: string): string {
  return mime.split(";")[0]?.trim().toLowerCase() ?? ""
}

/** Un cambio de un aviso de WhatsApp, ya normalizado, con a quién pertenece. */
interface WaChange {
  /** Cuenta de WhatsApp Business (`entry[].id`). */
  accountId: string | null
  /** Número de la empresa (`value.metadata.phone_number_id`); los cambios de plantilla no lo traen. */
  phoneNumberId: string | null
  messages: NormalizedInbound[]
  statuses: NormalizedStatus[]
  templateStatus: NormalizedTemplateStatus | null
  templateCategory: NormalizedTemplateCategory | null
  /** La conexión de la cuenta con la app se cortó o se volvió a hacer (`account_update`). */
  accountEvent?: NormalizedAccountEvent
  /** Coexistencia: la agenda del celular y si la clínica no compartió el historial. */
  appContacts?: NormalizedAppContact[]
  historyDeclined?: boolean
  /** Los carritos que llegaron desde el catálogo de WhatsApp. */
  orders?: WhatsAppOrder[]
}

/**
 * Un carrito que la persona envió desde el catálogo de la empresa en WhatsApp
 * (`messages[].type = "order"`). No es un pedido: es lo que eligió, con el
 * precio que vio en el catálogo. Quien lo recibe decide qué hace con él.
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/order
 * (forma publicada por Meta; sin probar contra un catálogo real)
 */
export interface WhatsAppOrder {
  externalMessageId: string
  externalThreadId: string
  senderUserId?: string
  senderDisplayName?: string
  /** ISO-8601 del instante de envío según el proveedor. */
  sentAt: string
  catalogId: string | null
  /** Lo que escribió junto al carrito, si escribió algo. */
  text: string | null
  items: {
    retailerId: string
    quantity: number
    itemPrice: number | null
    currency: string | null
  }[]
}

/** El carrito de un mensaje `order`, o nulo si no trae a quién responder ni productos. */
function orderOf(m: WaMessage, displayName: string | undefined): WhatsAppOrder | null {
  if (m.type !== "order" || !m.order) return null
  const person = personOf(m.from, m.from_user_id)
  if (!person) return null
  const items: WhatsAppOrder["items"] = []
  for (const item of m.order.product_items ?? []) {
    const retailerId = text(item?.product_retailer_id)
    const quantity = Number(item?.quantity)
    if (!retailerId || !Number.isInteger(quantity) || quantity < 1) continue
    const price = Number(item?.item_price)
    items.push({
      retailerId: retailerId.slice(0, 200),
      quantity: Math.min(quantity, 999),
      itemPrice: Number.isFinite(price) && price >= 0 ? price : null,
      currency: text(item?.currency),
    })
  }
  if (items.length === 0) return null
  return {
    externalMessageId: m.id,
    externalThreadId: person.address,
    ...(person.userId ? { senderUserId: person.userId } : {}),
    ...(displayName ? { senderDisplayName: displayName } : {}),
    sentAt: new Date(Number(m.timestamp) * 1000).toISOString(),
    catalogId: text(m.order.catalog_id),
    text: text(m.order.text),
    items: items.slice(0, 100),
  }
}

/** Recorre `entry[].changes[]` de un aviso y normaliza cada cambio por separado. */
function readChanges(rawBody: string): WaChange[] {
  let body: unknown
  try {
    body = JSON.parse(rawBody) as unknown
  } catch {
    return []
  }
  if (!body || typeof body !== "object" || !("entry" in body) || !Array.isArray(body.entry))
    return []
  const found: WaChange[] = []
  for (const entry of body.entry) {
    if (
      !entry ||
      typeof entry !== "object" ||
      !("changes" in entry) ||
      !Array.isArray(entry.changes)
    )
      continue
    const accountId = "id" in entry ? text(entry.id) : null
    for (const change of entry.changes) {
      if (!change || typeof change !== "object" || !("value" in change)) continue
      if ("field" in change && change.field === "message_template_status_update") {
        const update = toTemplateStatus(change.value)
        if (update) {
          found.push({
            accountId,
            phoneNumberId: null,
            messages: [],
            statuses: [],
            templateStatus: update,
            templateCategory: null,
          })
        }
        continue
      }
      if ("field" in change && change.field === "template_category_update") {
        const update = toTemplateCategory(change.value)
        if (update) {
          found.push({
            accountId,
            phoneNumberId: null,
            messages: [],
            statuses: [],
            templateStatus: null,
            templateCategory: update,
          })
        }
        continue
      }
      if ("field" in change && change.field === "account_update") {
        const accountEvent = toAccountEvent(change.value, "time" in entry ? entry.time : null)
        if (accountEvent) {
          found.push({
            accountId,
            phoneNumberId: null,
            messages: [],
            statuses: [],
            templateStatus: null,
            templateCategory: null,
            accountEvent,
          })
        }
        continue
      }
      const value = change.value as WaValue
      if (!value || typeof value !== "object") continue
      const messages: NormalizedInbound[] = []
      const statuses: NormalizedStatus[] = []
      const orders: WhatsAppOrder[] = []
      for (const m of value.messages ?? []) {
        const order = orderOf(m, displayNameOf(value, m))
        if (order) {
          orders.push(order)
          continue
        }
        const n = messageToNormalized(m, displayNameOf(value, m))
        if (n) messages.push(n)
      }
      for (const s of value.statuses ?? []) {
        const n = statusToNormalized(s)
        if (n) statuses.push(n)
      }
      const coexistence = coexistenceOf(value)
      messages.push(...coexistence.messages)
      found.push({
        accountId,
        phoneNumberId: text(value.metadata?.phone_number_id),
        messages,
        statuses,
        templateStatus: null,
        templateCategory: null,
        ...(coexistence.appContacts.length > 0 ? { appContacts: coexistence.appContacts } : {}),
        ...(coexistence.historyDeclined ? { historyDeclined: true } : {}),
        ...(orders.length > 0 ? { orders } : {}),
      })
    }
  }
  return found
}

/** Lo que un aviso trae para un número: sus mensajes y los estados de lo que envió. */
export interface WhatsAppNumberDelivery {
  kind: "number"
  phoneNumberId: string
  accountId: string | null
  messages: NormalizedInbound[]
  statuses: NormalizedStatus[]
  /** Coexistencia: la agenda de contactos del celular. */
  appContacts: NormalizedAppContact[]
  /** Coexistencia: la clínica no compartió el historial del celular. */
  historyDeclined: boolean
  /** Los carritos enviados desde el catálogo de WhatsApp (`order`). Solo los lee quien los usa. */
  orders: WhatsAppOrder[]
}

/**
 * Lo que un aviso trae para una cuenta: los cambios de estado y de categoría de
 * sus plantillas, y si su conexión con la app se cortó o se volvió a hacer.
 */
export interface WhatsAppAccountDelivery {
  kind: "account"
  accountId: string
  templateStatuses: NormalizedTemplateStatus[]
  templateCategories: NormalizedTemplateCategory[]
  accountEvents: NormalizedAccountEvent[]
}

export type WhatsAppDelivery = WhatsAppNumberDelivery | WhatsAppAccountDelivery

/**
 * Reparte un aviso que llega a la dirección de una app (una sola para todas las
 * cuentas suscritas, y puede traer cambios de varias en el mismo envío): los
 * mensajes y estados van al número que los recibió
 * (`value.metadata.phone_number_id`); los cambios de plantilla y los de la
 * conexión de la cuenta, que no traen número, a su cuenta (`entry[].id`). Lo
 * que no dice de quién es se omite.
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/solution-providers/manage-webhooks
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/message_template_status_update
 */
export function splitWhatsAppWebhook(rawBody: string): WhatsAppDelivery[] {
  const numbers = new Map<string, WhatsAppNumberDelivery>()
  const accounts = new Map<string, WhatsAppAccountDelivery>()
  for (const change of readChanges(rawBody)) {
    if (change.templateStatus || change.templateCategory || change.accountEvent) {
      if (!change.accountId) continue
      const account = accounts.get(change.accountId) ?? {
        kind: "account",
        accountId: change.accountId,
        templateStatuses: [],
        templateCategories: [],
        accountEvents: [],
      }
      if (change.templateStatus) account.templateStatuses.push(change.templateStatus)
      if (change.templateCategory) account.templateCategories.push(change.templateCategory)
      if (change.accountEvent) account.accountEvents.push(change.accountEvent)
      accounts.set(change.accountId, account)
      continue
    }
    const empty =
      change.messages.length === 0 &&
      change.statuses.length === 0 &&
      !change.appContacts?.length &&
      !change.historyDeclined &&
      !change.orders?.length
    if (!change.phoneNumberId || empty) continue
    const number = numbers.get(change.phoneNumberId) ?? {
      kind: "number",
      phoneNumberId: change.phoneNumberId,
      accountId: change.accountId,
      messages: [],
      statuses: [],
      appContacts: [],
      historyDeclined: false,
      orders: [],
    }
    number.messages.push(...change.messages)
    number.orders.push(...(change.orders ?? []))
    number.statuses.push(...change.statuses)
    number.appContacts.push(...(change.appContacts ?? []))
    if (change.historyDeclined) number.historyDeclined = true
    numbers.set(change.phoneNumberId, number)
  }
  return [...numbers.values(), ...accounts.values()]
}

/**
 * Pide a Meta un envío ya armado (`POST /<PHONE_NUMBER_ID>/messages`). Meta
 * contestó con su error: no lo aceptó (`ProviderRejectedError`). Un 5xx o una
 * respuesta sin id no dicen si salió y se lanzan como error común: ambiguo.
 */
export async function postWhatsAppMessage(
  config: Record<string, unknown> | WhatsAppCloudConfig,
  body: Record<string, unknown>,
  deps: ChannelAdapterDeps,
): Promise<{ externalId: string }> {
  const cfg = getConfig(config as Record<string, unknown>)
  const { status, json } = await graphFetch(
    cfg,
    `${cfg.phoneNumberId}/messages`,
    { method: "POST", body },
    deps,
  )
  const id = sentMessageId(json)
  if (status >= 400 || !id) {
    const error = graphErrorOf(json)
    const words =
      typeof error?.code === "number" ? WHATSAPP_SEND_ERROR_WORDS[error.code] : undefined
    // Su `details` dice qué dato rechazó: sin él, un #131009 no dice nada.
    const details = text(error?.error_data?.details)
    const detail =
      words ??
      `WhatsApp send falló: ${status} ${graphError(status, json)}${details ? `: ${details}` : ""}`
    if (status >= 400 && status < 500 && error) {
      if (typeof error.code === "number" && THROTTLE_CODES.has(error.code))
        throw new ProviderThrottledError(detail)
      throw new ProviderRejectedError(detail, typeof error.code === "number" ? error.code : null)
    }
    throw new Error(detail)
  }
  return { externalId: id }
}

/**
 * Una llamada al Graph API con la clave de la conexión, para lo que no es un
 * envío (marcar leído, el perfil del número, las frases para empezar).
 */
export async function whatsappGraph(
  config: Record<string, unknown>,
  path: (cfg: WhatsAppCloudConfig) => string,
  init: { method?: string; body?: unknown },
  deps: ChannelAdapterDeps,
): Promise<{ status: number; json: unknown; error: string | null }> {
  const cfg = getConfig(config)
  const { status, json } = await graphFetch(cfg, path(cfg), init, deps)
  const failed = status >= 400 || Boolean(graphErrorOf(json))
  return {
    status,
    json,
    error: failed ? (graphUserMessage(json) ?? graphError(status, json)) : null,
  }
}

import { sendPrivateMetaFile } from "./meta-private-files.js"
export const whatsappCloudApiAdapter: ChannelAdapter = {
  async sendFile(config, to, file, deps) {
    const cfg = getConfig(config)
    return sendPrivateMetaFile(
      {
        channel: "whatsapp",
        host: "graph.facebook.com",
        account: cfg.phoneNumberId,
        token: cfg.accessToken,
        recipient: to.replace(/^wa:/, ""),
      },
      file,
      deps,
    )
  },
  provider: "whatsapp_cloud_api",
  capabilities: {
    templates: true,
    media: true,
    interactive: true,
    readReceipts: true,
    edit: false,
  },

  verifyWebhook({ headers, rawBody, config }) {
    const appSecret = config["appSecret"]
    if (typeof appSecret !== "string" || appSecret.length === 0) return false
    const given = header(headers, "x-hub-signature-256")
    if (!given || !given.startsWith("sha256=")) return false
    const expected = `sha256=${createHmac("sha256", appSecret).update(rawBody, "utf8").digest("hex")}`
    if (expected.length !== given.length) return false
    return timingSafeEqual(Buffer.from(expected, "utf8"), Buffer.from(given, "utf8"))
  },

  parseWebhook({ rawBody, config }): WebhookParseResult {
    // El aviso de esta conexión es de su número: lo de otro número (si la
    // dirección llegara a repartir de más) no se mezcla en su Bandeja. Sin
    // `phoneNumberId` en la configuración (quien solo lee estados) no se filtra.
    const ownNumber = text(config["phoneNumberId"])
    const messages: NormalizedInbound[] = []
    const statuses: NormalizedStatus[] = []
    const templateStatuses: NormalizedTemplateStatus[] = []
    const templateCategories: NormalizedTemplateCategory[] = []
    const appContacts: NormalizedAppContact[] = []
    // Con la app propia el aviso de la cuenta llega a la dirección de la conexión, si la clínica lo activó.
    const accountEvents: NormalizedAccountEvent[] = []
    let historyDeclined = false
    for (const change of readChanges(rawBody)) {
      // Los cambios de plantilla y de la cuenta no traen número: pasan.
      if (ownNumber && change.phoneNumberId && change.phoneNumberId !== ownNumber) {
        // Si el número guardado quedó viejo, esto es lo que se vería: no se pierde en silencio.
        console.warn(`[whatsapp] aviso descartado: es del número ${change.phoneNumberId} y la conexión tiene ${ownNumber}`)
        continue
      }
      messages.push(...change.messages)
      statuses.push(...change.statuses)
      if (change.templateStatus) templateStatuses.push(change.templateStatus)
      if (change.templateCategory) templateCategories.push(change.templateCategory)
      if (change.accountEvent) accountEvents.push(change.accountEvent)
      appContacts.push(...(change.appContacts ?? []))
      if (change.historyDeclined) historyDeclined = true
    }
    return {
      messages,
      statuses,
      ...(appContacts.length > 0 ? { appContacts } : {}),
      ...(historyDeclined ? { historyDeclined } : {}),
      ...(accountEvents.length > 0 ? { accountEvents } : {}),
      ...(templateStatuses.length > 0 ? { templateStatuses } : {}),
      ...(templateCategories.length > 0 ? { templateCategories } : {}),
    }
  },

  async sendMessage(config, msg: OutboundMessage, deps) {
    const cfg = getConfig(config)
    // `to` es el externalThreadId del parse (`wa:<phone>`).
    const to = msg.to.startsWith("wa:") ? msg.to.slice("wa:".length) : msg.to
    const body = {
      ...buildBody(to, msg.kind, msg.replyToExternalId),
      // Vuelve en los estados de ese envío; Meta lo limita a 512 caracteres.
      ...(msg.callbackData ? { biz_opaque_callback_data: msg.callbackData.slice(0, 512) } : {}),
    }
    return postWhatsAppMessage(cfg, body, deps)
  },

  async fetchMedia(config, mediaExternalId, deps) {
    const cfg = getConfig(config)
    const { status, json } = await graphFetch(cfg, mediaExternalId, {}, deps)
    const info = mediaInfo(json)
    if (status >= 400 || !info) {
      throw new Error(`WhatsApp media lookup falló: ${status}`)
    }
    const dl = await deps.fetch(info.url, {
      headers: { Authorization: `Bearer ${cfg.accessToken}` },
      ...mediaSignal(deps.media),
    })
    if (!dl.ok) throw new Error(`WhatsApp descarga de media falló: ${dl.status}`)
    const bytes = await readMediaBody(dl, "WhatsApp", deps.media)
    const ext = EXT_BY_MIME[mimeBase(info.mimeType)] ?? "bin"
    return { bytes, mimeType: info.mimeType, filename: `${mediaExternalId}.${ext}` }
  },

  async listTemplates(config, deps) {
    const cfg = getConfig(config)
    const found: ProviderTemplate[] = []
    let path: string | null =
      `${cfg.wabaId}/message_templates?fields=id,name,language,status,category,components,rejected_reason,parameter_format&limit=100`
    // Tope de páginas: una cuenta no tiene miles de plantillas y el cursor no debe colgar la lectura.
    for (let page = 0; path && page < 10; page++) {
      const { status, json }: { status: number; json: unknown } = await graphFetch(
        cfg,
        path,
        {},
        deps,
      )
      if (status >= 400) throw new Error(`WhatsApp plantillas falló: ${graphError(status, json)}`)
      const data =
        json && typeof json === "object" && "data" in json && Array.isArray(json.data)
          ? json.data
          : []
      for (const raw of data) {
        const template = toProviderTemplate(raw)
        if (template) found.push(template)
      }
      const paging = json && typeof json === "object" && "paging" in json ? json.paging : null
      const cursors =
        paging && typeof paging === "object" && "cursors" in paging ? paging.cursors : null
      const after =
        cursors && typeof cursors === "object" && "after" in cursors ? text(cursors.after) : null
      const more =
        paging && typeof paging === "object" && "next" in paging && typeof paging.next === "string"
      path =
        more && after
          ? `${cfg.wabaId}/message_templates?fields=id,name,language,status,category,components,rejected_reason,parameter_format&limit=100&after=${encodeURIComponent(after)}`
          : null
    }
    return found
  },

  async requestTemplate(config, request, deps) {
    const cfg = getConfig(config)
    // Una plantilla con documento se aprueba con un PDF de muestra ya subido (`header_handle`).
    const headerHandle = request.header
      ? await uploadTemplateSample(cfg, request.header.example, deps)
      : null
    const { status, json } = await graphFetch(
      cfg,
      `${cfg.wabaId}/message_templates`,
      {
        method: "POST",
        body: {
          name: request.name,
          language: request.language,
          category: request.category.toUpperCase(),
          components: [
            ...(headerHandle
              ? [{ type: "HEADER", format: "DOCUMENT", example: { header_handle: [headerHandle] } }]
              : []),
            {
              type: "BODY",
              text: request.body,
              // Meta exige un valor de ejemplo por cada variable del cuerpo.
              ...(request.examples.length > 0
                ? { example: { body_text: [request.examples] } }
                : {}),
            },
            ...(request.buttons.length > 0 || request.link
              ? [
                  {
                    type: "BUTTONS",
                    buttons: [
                      // Meta pide la dirección con su dato al final y un ejemplo completo.
                      ...(request.link
                        ? [
                            {
                              type: "URL",
                              text: request.link.title,
                              url: request.link.url,
                              example: [request.link.example],
                            },
                          ]
                        : []),
                      ...request.buttons.map((title) => ({ type: "QUICK_REPLY", text: title })),
                    ],
                  },
                ]
              : []),
          ],
        },
      },
      deps,
    )
    if (status >= 400 || !json || typeof json !== "object") {
      // Meta explica el rechazo para la persona en `error_user_msg` («Las variables no pueden
      // estar al principio ni al final…»); `message` solo dice «Invalid parameter».
      const error = new Error(
        `WhatsApp no aceptó la solicitud de plantilla: ${graphUserMessage(json) ?? graphError(status, json)}`,
      ) as Error & { providerStatus?: number }
      error.providerStatus = status
      throw error
    }
    return {
      externalId: "id" in json ? text(json.id) : null,
      status: templateStatus("status" in json ? json.status : "PENDING"),
      category: templateCategory("category" in json ? json.category : request.category),
    }
  },

  /**
   * Meta elimina por nombre todas las plantillas que lo llevan, en cualquier
   * idioma, y no deja eliminar una deshabilitada ni reutilizar durante 30 días
   * el nombre de una aprobada.
   * https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-management
   */
  async deleteTemplate(config, template, deps) {
    const cfg = getConfig(config)
    const { status, json } = await graphFetch(
      cfg,
      `${cfg.wabaId}/message_templates?name=${encodeURIComponent(template.name)}`,
      { method: "DELETE" },
      deps,
    )
    if (status >= 400) {
      throw new Error(`WhatsApp no eliminó la plantilla: ${graphError(status, json)}`)
    }
  },

  /**
   * Bloquear y desbloquear números (Block Users API): POST o DELETE en
   * `block_users`, que responde por número. El número viaja sin el prefijo
   * `wa:` del hilo; quien oculta su número va por su BSUID en `user_id`, y la
   * respuesta lo devuelve igual en `input` (ADR 0110). Meta solo bloquea a quien
   * escribió en las últimas 24 horas.
   * https://developers.facebook.com/docs/whatsapp/cloud-api/block-users
   */
  async setBlocked(config, input, deps) {
    const cfg = getConfig(config)
    const plain = (user: string) => (user.startsWith("wa:") ? user.slice("wa:".length) : user)
    const users = input.users.map(plain)
    const { status, json } = await graphFetch(
      cfg,
      `${cfg.phoneNumberId}/block_users`,
      {
        method: input.blocked ? "POST" : "DELETE",
        body: {
          messaging_product: "whatsapp",
          block_users: users.map((user) => (/^\d+$/.test(user) ? { user } : { user_id: user })),
        },
      },
      deps,
    )
    const result =
      json && typeof json === "object" && "block_users" in json
        ? (json.block_users as Record<string, unknown>)
        : null
    const inputsOf = (key: string): string[] => {
      const list = result?.[key]
      if (!Array.isArray(list)) return []
      return list
        .map((item) =>
          item && typeof item === "object" && "input" in item && typeof item.input === "string"
            ? item.input
            : null,
        )
        .filter((value): value is string => value !== null)
    }
    const confirmed = new Set(inputsOf(input.blocked ? "added_users" : "removed_users"))
    if (status >= 400 && confirmed.size === 0) {
      throw new Error(
        `WhatsApp no ${input.blocked ? "bloqueó" : "desbloqueó"} el número: ${graphError(status, json)}`,
      )
    }
    const done = input.users.filter((user) => confirmed.has(plain(user)))
    const failed = input.users.filter((user) => !confirmed.has(plain(user)))
    return { done, failed }
  },

  async validateConnection(config, deps) {
    const cfg = getConfig(config)
    const { status, json } = await graphFetch(
      cfg,
      `${cfg.phoneNumberId}?fields=display_phone_number,verified_name`,
      {},
      deps,
    )
    if (status >= 500)
      throw new Error(`WhatsApp no respondió al comprobar el número: ${graphError(status, json)}`)
    if (status >= 400) {
      throw new ConnectionRejectedError(
        "WhatsApp validate falló: token o phone_number_id inválido",
        graphRejectedPart(json),
      )
    }
    const info = connectionInfo(json)
    return {
      externalId: info.id ?? cfg.phoneNumberId,
      displayName: info.displayName ?? cfg.phoneNumberId,
      account: info.account,
    }
  },

  /**
   * Calidad del número y tope diario. El tope se lee de
   * `whatsapp_business_manager_messaging_limit`: `messaging_limit_tier` está en
   * desuso. Es del portafolio de la empresa, aunque Meta lo informe por número.
   * https://developers.facebook.com/documentation/business-messaging/whatsapp/messaging-limits
   * https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/phone-numbers
   */
  async readHealth(config, deps) {
    const cfg = getConfig(config)
    const { status, json } = await graphFetch(
      cfg,
      `${cfg.phoneNumberId}?fields=quality_rating,whatsapp_business_manager_messaging_limit`,
      {},
      deps,
    )
    if (status >= 400 || !json || typeof json !== "object") {
      throw new Error(`WhatsApp no entregó la salud del número: ${graphError(status, json)}`)
    }
    const rating =
      "quality_rating" in json && typeof json.quality_rating === "string" ? json.quality_rating : ""
    return {
      quality: META_QUALITY[rating.toUpperCase()] ?? null,
      ...messagingLimit(
        "whatsapp_business_manager_messaging_limit" in json
          ? json.whatsapp_business_manager_messaging_limit
          : null,
      ),
    }
  },
}
