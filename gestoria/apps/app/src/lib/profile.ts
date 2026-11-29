import { storeToday } from "./orders"
import { fractionDigits, money } from "./store"

/**
 * El perfil de la clienta (ADR 0240): lo que Argos sabe de ella, cada dato con su fuente, y
 * cuándo se le puede escribir. Los tipos son los del servidor (`GET /api/stores/:id/customers/:id`
 * devuelve `customer.profile`); aquí solo se dicen. Lo que corrige una persona queda suyo: Argos
 * no lo vuelve a pisar.
 */

export type CustomerFactKey =
  | "measure"
  | "district"
  | "birthday"
  | "channel"
  | "instagram"
  | "tastes"
export type FactSource = "chat" | "order" | "reply" | "store"
export type ProfileChannel = "whatsapp" | "instagram" | "messenger"
export type ConsentState = "yes" | "no" | "unsubscribed" | "not_asked"

export interface FactStep {
  value: string
  source: FactSource
  quote: string | null
  orderNumber: string | null
  /** null: lo anotó Argos. */
  byName: string | null
  at: string
}

export interface ProfileFact {
  key: CustomerFactKey
  label: string
  /** Como se lee («14 de marzo»). */
  value: string
  /** Como se guarda y se corrige («--03-14»). */
  raw: string
  source: FactSource
  quote: string | null
  orderNumber: string | null
  at: string
  byName: string | null
  /** Otros valores que también dijo: está «Por confirmar» hasta que una persona elige. */
  /** Las otras posibilidades: como se leen y como se guardan (lo que se envía al elegir una). */
  alternatives: { value: string; raw: string }[]
  history: FactStep[]
}

export interface CustomerProfile {
  /** «Talla de calzado», «Talla», «Tono»…: lo que mide la tienda. */
  measureLabel: string
  facts: Partial<Record<CustomerFactKey, ProfileFact>>
  consent: {
    state: ConsentState
    quote: string | null
    at: string | null
    channel: ProfileChannel | null
  }
  channels: ProfileChannel[]
  /** Soporte mira sin corregir. */
  canCorrect: boolean
}

/** Las dos columnas de «Lo que Argos sabe de ella», en su orden, con lo que se dice sin el dato. */
export const FACT_COLUMNS: { key: CustomerFactKey; label: string | null; empty: string }[][] = [
  [
    { key: "measure", label: null, empty: "Todavía no lo dijo" },
    { key: "district", label: "Distrito", empty: "Argos lo anota de su dirección o del chat" },
    { key: "birthday", label: "Cumpleaños", empty: "Solo si ella lo dice" },
  ],
  [
    { key: "channel", label: "Canal preferido", empty: "Argos lo anota cuando lo diga" },
    { key: "instagram", label: "Instagram", empty: "No escribió por Instagram" },
    { key: "tastes", label: "Lo que le gusta", empty: "Argos lo anota cuando lo diga" },
  ],
]

export const PROFILE_CHANNELS: Record<ProfileChannel, string> = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  messenger: "Messenger",
}

/** «26 set», con el día de la tienda; con el año si no es el de hoy. */
export function shortDate(iso: string, timeZone: string, today = storeToday(timeZone)): string {
  const date = new Date(iso)
  const sameYear = storeToday(timeZone, date).slice(0, 4) === today.slice(0, 4)
  let text: string
  try {
    text = new Intl.DateTimeFormat("es-PE", {
      day: "numeric",
      month: "short",
      ...(sameYear ? {} : { year: "numeric" }),
      timeZone,
    }).format(date)
  } catch {
    text = new Intl.DateTimeFormat("es-PE", { day: "numeric", month: "short" }).format(date)
  }
  return text.replace(/\./g, "").replace(/ de /g, " ")
}

/** «09:48», con la hora de la tienda. */
export function clockOf(iso: string, timeZone: string): string {
  const options: Intl.DateTimeFormatOptions = {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }
  try {
    return new Intl.DateTimeFormat("es-PE", { ...options, timeZone }).format(new Date(iso))
  } catch {
    return new Intl.DateTimeFormat("es-PE", options).format(new Date(iso))
  }
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name

/**
 * De dónde salió el dato, en una línea: lo que anotó Argos («Argos lo anotó de sus pedidos · 26
 * set») o lo que corrigió una persona, que Argos no vuelve a pisar.
 */
export function factOrigin(
  fact: Pick<ProfileFact, "source" | "quote" | "at" | "byName">,
  timeZone: string,
  today = storeToday(timeZone),
): { byStore: boolean; text: string } {
  const day = shortDate(fact.at, timeZone, today)
  if (fact.source === "store" || fact.byName)
    return {
      byStore: true,
      text: `${fact.byName ? firstName(fact.byName) : "Alguien del equipo"} lo corrigió el ${day}. Argos no lo vuelve a pisar.`,
    }
  if (fact.source === "chat")
    return {
      byStore: false,
      text: fact.quote
        ? `Argos lo anotó del chat del ${day}: «${fact.quote}»`
        : `Argos lo anotó del chat · ${day}`,
    }
  return {
    byStore: false,
    text: `Argos lo anotó ${fact.source === "order" ? "de sus pedidos" : "de cómo responde"} · ${day}`,
  }
}

/** Un paso del historial: cuándo, quién y de dónde («26 set · Argos · del pedido 0147»). */
export function stepText(step: FactStep, timeZone: string, today = storeToday(timeZone)): string {
  const where =
    step.source === "store"
      ? "lo corrigió a mano"
      : step.source === "chat"
        ? step.quote
          ? `del chat: «${step.quote}»`
          : "del chat"
        : step.source === "order"
          ? step.orderNumber
            ? `del pedido ${step.orderNumber}`
            : "de sus pedidos"
          : "de cómo responde"
  return [shortDate(step.at, timeZone, today), step.byName ?? "Argos", where].join(" · ")
}

/** La insignia de «Promociones». */
export function consentBadge(state: ConsentState): {
  label: string
  variant: "success" | "destructive" | "outline"
} {
  switch (state) {
    case "yes":
      return { label: "Acepta", variant: "success" }
    case "unsubscribed":
      return { label: "Pidió que no le escriban", variant: "destructive" }
    case "no":
      return { label: "Dijo que no", variant: "outline" }
    default:
      return { label: "Sin permiso todavía", variant: "outline" }
  }
}

/** De dónde sale el permiso: siempre de un mensaje de ella, con lo que dijo. */
export function consentOrigin(
  consent: CustomerProfile["consent"],
  timeZone: string,
  today = storeToday(timeZone),
): string | null {
  if (consent.state === "not_asked") return null
  const verb =
    consent.state === "yes"
      ? "Aceptó"
      : consent.state === "unsubscribed"
        ? "Pidió la baja"
        : "Dijo que no"
  const where = consent.at
    ? `en el chat del ${shortDate(consent.at, timeZone, today)}`
    : "en el chat"
  return `${verb} ${where}${consent.quote ? `: «${consent.quote}»` : ""}`
}

/**
 * «Por dónde»: Meta deja escribir primero solo por WhatsApp. Sin ningún chat todavía, nada.
 */
export function channelsWhere(channels: ProfileChannel[]): string | null {
  if (channels.includes("whatsapp")) return "WhatsApp"
  if (channels.length === 0) return null
  const names = channels.map((c) => PROFILE_CHANNELS[c])
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} y ${names.at(-1)}` : names[0]
  return `Solo ${list}: ahí no se le puede escribir primero`
}

export const MONTHS = [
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
] as const

/** Días de cada mes, contando el 29 de febrero: el cumpleaños no tiene año. */
const MONTH_DAYS = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]

/** «--03-14» (ISO 8601, día y mes sin año) → { day: "14", month: "3" }; vacío si no se lee. */
export function birthdayParts(raw: string): { day: string; month: string } {
  const match = /^--(\d{2})-(\d{2})$/.exec(raw.trim())
  if (!match) return { day: "", month: "" }
  return { day: String(Number(match[2])), month: String(Number(match[1])) }
}

/** El problema del cumpleaños elegido, o null si se puede guardar. */
export function birthdayProblem(day: string, month: string): string | null {
  if (!day || !month) return "Elige el día y el mes."
  const max = MONTH_DAYS[Number(month) - 1] ?? 0
  if (Number(day) > max) return `${MONTHS[Number(month) - 1]} tiene ${max} días.`
  return null
}

/** Día y mes → «--MM-DD», como se envía. */
export function birthdayValue(day: string, month: string): string {
  return `--${month.padStart(2, "0")}-${day.padStart(2, "0")}`
}

/**
 * Una nota del hilo cuando Sofi anota el permiso o la baja (`ConversationView.consentNotes`): lo
 * que quedó en su ficha, con la hora de la tienda.
 */
export interface ConsentNote {
  id: string
  state: "yes" | "no" | "unsubscribed"
  createdAt: string
  /** El mensaje de ella que la causó (`customer_consent.message_id`). */
  messageId?: string | null
}

export function consentNoteText(
  note: ConsentNote,
  timeZone: string,
  today = storeToday(timeZone),
): string {
  const day =
    storeToday(timeZone, new Date(note.createdAt)) === today
      ? "hoy"
      : `el ${shortDate(note.createdAt, timeZone, today)}`
  const since = `Desde ${day}, ${clockOf(note.createdAt, timeZone)}`
  switch (note.state) {
    case "unsubscribed":
      return `Sofi le confirmó y anotó la baja en su ficha. ${since}, no recibe promociones.`
    case "yes":
      return `Sofi anotó en su ficha que acepta promociones. ${since}, puede recibirlas.`
    default:
      return "Sofi anotó en su ficha que no quiere promociones."
  }
}

/**
 * El hilo en orden: cada nota va después de lo que Sofi le respondió al mensaje de ella que la
 * causó (`messageId`), como en el chat: ella pide, Sofi confirma y queda anotado. Sin ese mensaje
 * a la vista, va en su hora.
 */
export function threadOf<M extends { id: string; author: string; createdAt: string }>(
  messages: M[],
  notes: ConsentNote[] = [],
): ({ kind: "mensaje"; message: M } | { kind: "nota"; note: ConsentNote })[] {
  const time = (iso: string) => new Date(iso).getTime()
  const ids = new Set(messages.map((m) => m.id))
  const byMessage = new Map<string, ConsentNote[]>()
  const byTime: ConsentNote[] = []
  for (const note of [...notes].sort((a, b) => time(a.createdAt) - time(b.createdAt))) {
    if (note.messageId && ids.has(note.messageId))
      byMessage.set(note.messageId, [...(byMessage.get(note.messageId) ?? []), note])
    else byTime.push(note)
  }
  type Item = { kind: "mensaje"; message: M } | { kind: "nota"; note: ConsentNote }
  const out: Item[] = []
  let waiting: ConsentNote[] = []
  const flush = () => {
    for (const note of waiting) out.push({ kind: "nota", note })
    waiting = []
  }
  for (const message of messages) {
    // Lo que le respondieron termina cuando ella vuelve a escribir.
    if (message.author === "customer") flush()
    while (byTime[0] && time(byTime[0].createdAt) < time(message.createdAt))
      out.push({ kind: "nota", note: byTime.shift() as ConsentNote })
    out.push({ kind: "mensaje", message })
    waiting.push(...(byMessage.get(message.id) ?? []))
  }
  flush()
  for (const note of byTime) out.push({ kind: "nota", note })
  return out
}

/* ------------------------------------------------------------ las campañas de Argos */

/**
 * Lo que Argos le encargó a Sofi para ella y cómo terminó (ADR 0240, «Argos hace el marketing
 * solo»), como lo dice `customerDetail.campaigns` (`CustomerCampaigns` de
 * `apps/api/src/argos-view.ts`). Quien atiende lo ve sin costos ni presupuesto; lo que costaría
 * escribirle hoy llega solo para quien ve Reportes. Hoy no hay canal: nada se dice «enviado».
 */
export type CampaignAction =
  | "cart"
  | "pairs_with"
  | "repurchase"
  | "birthday"
  | "vip"
  | "win_back"
  | "wake_up"
  | "new"
  | "clearance"

/** Cómo terminó un encargo (`BriefResult` de `campaigns-money.ts`). */
export type CampaignResult =
  | "compro"
  | "respondio"
  | "sin_respuesta"
  | "baja"
  | "en_cola"
  | "sin_enviar"
  | "planeado"
  | "espera"
  | "descartado"

export type CampaignSendState = "queued" | "sent" | "delivered" | "read" | "failed"

export interface CampaignItem {
  briefId: string
  action: CampaignAction
  title: string
  reason: string
  offer: string
  at: string
  sendState: CampaignSendState | null
  result: CampaignResult
  orderNumber: string | null
  /** Lo que sigue la pantalla lo dice solo si el servidor lo manda. */
  deadlineAt?: string | null
  dont?: string[]
  saleCents?: number | null
}

export interface CustomerCampaigns {
  items: CampaignItem[]
  /** «Esta semana: N de tope». */
  week: { written: number; cap: number }
  /** Lo que cobraría Meta por escribirle hoy: solo para quien ve Reportes; null si no. */
  costToday: { costMicros: number | null; withinDay: boolean } | null
  /** Por qué esta semana no le toca ninguna, si el servidor lo dice. */
  none?: string | null
}

/** Lo que ve el equipo arriba del chat (`BriefLine` de `apps/api/src/sofi/assignment.ts`). */
export interface BriefLine {
  action: CampaignAction
  title: string
  reason: string
  offer: string
  deadlineAt: string
  state: "planned" | "waiting_permission" | "waiting_budget" | "written" | "closed" | "discarded"
  dont?: string[]
}

const CURRENT: CampaignResult[] = ["planeado", "espera", "en_cola"]

/** Lo que sigue abierto (lo que hará, lo que espera el sí, lo escrito sin canal) y lo ya hecho. */
export function campaignsSplit(items: CampaignItem[]): {
  current: CampaignItem[]
  done: CampaignItem[]
} {
  const shown = items.filter((item) => item.result !== "descartado")
  return {
    current: shown.filter((item) => CURRENT.includes(item.result)),
    done: shown.filter((item) => !CURRENT.includes(item.result)),
  }
}

export type CampaignTone = "soft" | "warning" | "success" | "secondary" | "outline" | "destructive"

/**
 * El estado del encargo abierto: lo que hará, lo que espera el sí o lo escrito que sale cuando haya
 * canal. Nunca «enviado» sin el aviso del canal.
 */
export function currentState(
  item: Pick<CampaignItem, "result" | "sendState">,
  canDecide: boolean,
): { label: string; variant: CampaignTone } {
  if (item.result === "espera")
    return { label: canDecide ? "Espera tu sí" : "Espera el sí del dueño", variant: "warning" }
  if (item.result === "en_cola")
    return item.sendState === "failed"
      ? { label: "No salió: el canal no lo aceptó", variant: "destructive" }
      : { label: "Escrito: sale cuando se conecte WhatsApp", variant: "warning" }
  return { label: "Sofi le escribe dentro del horario", variant: "soft" }
}

/** Cómo terminó una campaña ya escrita, con lo que vendió si el servidor lo dice. */
export function resultBadge(
  item: Pick<CampaignItem, "result" | "saleCents">,
  currency: string,
): { label: string; variant: CampaignTone } {
  switch (item.result) {
    case "compro":
      return {
        label:
          typeof item.saleCents === "number"
            ? `Compró ${money(item.saleCents, currency)}`
            : "Compró",
        variant: "success",
      }
    case "respondio":
      return { label: "Respondió", variant: "secondary" }
    case "baja":
      return { label: "Pidió que no le escriban", variant: "destructive" }
    case "sin_enviar":
      return { label: "Cerró sin enviarse", variant: "outline" }
    case "sin_respuesta":
      return { label: "Sin respuesta", variant: "outline" }
    default:
      return currentState({ result: item.result, sendState: null }, false)
  }
}

/** «1 de 1 mensaje (el tope de la tienda)». */
export function weekText(week: CustomerCampaigns["week"]): string {
  return `${week.written} de ${week.cap} ${week.cap === 1 ? "mensaje" : "mensajes"} (el tope de la tienda)`
}

/**
 * «Si le escribe hoy, Meta cobra»: nada dentro de las 24 horas de su último mensaje; si no, la
 * tarifa de marketing con plantilla. Sin permiso o sin WhatsApp, no se le escribe.
 */
export function costTodayText(
  cost: NonNullable<CustomerCampaigns["costToday"]>,
  currency: string,
  canWrite: boolean,
): string {
  if (!canWrite) return "No se le escribe"
  if (cost.withinDay) return "Nada: escribió hace menos de 24 horas"
  if (cost.costMicros === null) return "No se sabe: falta la tarifa de Meta de su país"
  const cents = Math.round(cost.costMicros / 10 ** (6 - fractionDigits(currency)))
  return `${money(cents, currency)}, con plantilla`
}

const SENT: CampaignResult[] = ["compro", "respondio", "sin_respuesta", "baja"]

/** «Cómo responde a Sofi», con las campañas que sí le llegaron; null sin ninguna campaña. */
export function respondsText(items: CampaignItem[]): { value: string; hint: string } | null {
  const shown = items.filter((item) => item.result !== "descartado")
  if (shown.length === 0) return null
  const sent = shown.filter((item) => SENT.includes(item.result))
  if (sent.length === 0)
    return { value: "Aún no le escribió", hint: "ninguna campaña le llegó todavía" }
  const replied = sent.filter((item) => item.result !== "sin_respuesta").length
  const bought = sent.filter((item) => item.result === "compro").length
  return {
    value: `Respondió ${replied} de ${sent.length}`,
    hint: bought
      ? `compró ${bought} ${bought === 1 ? "vez" : "veces"}`
      : "todavía no compró por una campaña",
  }
}

/** «Cierra el 29 nov a las 23:59.», con la hora de la tienda. */
export function deadlineText(iso: string, timeZone: string, today = storeToday(timeZone)): string {
  return `Cierra el ${shortDate(iso, timeZone, today)} a las ${clockOf(iso, timeZone)}.`
}

/** «Por qué salió», como frase: con mayúscula y su punto. */
export function sentence(text: string): string {
  const trimmed = text.trim()
  if (!trimmed) return ""
  const upper = `${trimmed.charAt(0).toUpperCase()}${trimmed.slice(1)}`
  return /[.!?…]$/.test(upper) ? upper : `${upper}.`
}

/**
 * El primer mensaje de la campaña en el hilo: el último que Sofi escribió por ella (su `followUp`
 * es la campaña). null si no está a la vista.
 */
export function campaignMessageId(
  messages: { id: string; author: string; followUp: string | null }[],
  brief: Pick<BriefLine, "action"> | null | undefined,
): string | null {
  if (!brief) return null
  for (let i = messages.length - 1; i >= 0; i--) {
    const m = messages[i]
    if (m && m.author === "sofi" && m.followUp === brief.action) return m.id
  }
  return null
}

/** Lo que dice el primer mensaje de la campaña mientras no hay canal: queda escrito, no enviado. */
export function campaignMessageNote(message: {
  delivery: string | null
  needsTemplate: boolean
}): string | null {
  if (message.delivery !== "unsent") return null
  return message.needsTemplate
    ? "Escrito: sale con plantilla cuando se conecte WhatsApp"
    : "Escrito: sale cuando se conecte WhatsApp"
}
