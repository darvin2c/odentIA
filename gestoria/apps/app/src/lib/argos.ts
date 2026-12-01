import { plural } from "./customers"

/**
 * La pantalla de Argos (ADR 0240): lo que hizo, lo que hará, sus campañas y sus reglas. El contrato
 * es el de `apps/api/src/argos-view.ts` (`GET /api/stores/:id/argos`, `reports.view`); lo que
 * se decide pide `argos.decide`. Aquí solo se dice en palabras: ninguna cuenta de Argos se rehace.
 * Sin canal, lo escrito queda «en cola»: nada dice «enviado».
 */

export const ARGOS_KEY = (storeId: string) => ["argos", storeId]

export const ARGOS_ACTIONS = [
  "cart",
  "pairs_with",
  "repurchase",
  "birthday",
  "vip",
  "win_back",
  "wake_up",
  "new",
  "clearance",
] as const
export type ArgosAction = (typeof ARGOS_ACTIONS)[number]

export const ARGOS_MODES = ["auto", "permission", "paused"] as const
export type ArgosMode = (typeof ARGOS_MODES)[number]

export type ArgosSendState = "queued" | "sent" | "delivered" | "read" | "failed"

export type BriefResult =
  | "bought"
  | "replied"
  | "no_reply"
  | "unsubscribed"
  | "queued"
  | "unsent"
  | "planned"
  | "waiting"
  | "discarded"

export interface ArgosDidItem {
  briefId: string
  action: ArgosAction
  title: string
  customerId: string
  customerName: string
  conversationId: string | null
  reason: string
  offer: string
  writtenAt: string | null
  sendState: ArgosSendState | null
  sentAt: string | null
  result: BriefResult
  sale: { orderId: string; number: string; totalCents: number } | null
}

export type PlanState = "send" | "waiting_permission" | "paused"

export interface ArgosPlanRecipient {
  briefId: string | null
  customerId: string
  customerName: string
  reason: string
  offer: string
  text: string
  template: string | null
  state: PlanState
  writeOn: string
  deadlineAt: string
  dont: string[]
}

export interface ArgosPlanCampaign {
  action: ArgosAction
  title: string
  who: string
  mode: ArgosMode
  count: number
  sample: string | null
  estimatedCents: number | null
  recipients: ArgosPlanRecipient[]
  out: { customerId: string; customerName: string; why: string }[]
}

export interface ArgosWaiting {
  briefId: string
  action: ArgosAction
  title: string
  customerId: string
  customerName: string
  reason: string
  state: "waiting_permission"
}

export interface CampaignFigures {
  received: number
  queued: number
  responded: number
  conversed: number
  bought: number
  soldCents: number
  optOuts: number
}

export interface ArgosCampaignDetail {
  briefId: string
  customerId: string
  customerName: string
  reason: string
  writtenAt: string | null
  sentAt: string | null
  result: BriefResult
  orderNumber: string | null
  soldCents: number
}

export interface ArgosCampaignStats {
  action: ArgosAction
  title: string
  figures: CampaignFigures
  detail: ArgosCampaignDetail[]
}

export interface ArgosRules {
  modes: Record<ArgosAction, ArgosMode>
  weekCap: number
  monthCap: number
  hours: { fromHour: number; untilHour: number; days: number[] }
  saved: boolean
}

export interface ArgosView {
  currency: string
  today: string
  weekOf: string
  inHours: boolean
  canDecide: boolean
  did: ArgosDidItem[]
  waiting: ArgosWaiting[]
  plan: ArgosPlanCampaign[]
  campaigns: ArgosCampaignStats[]
  rules: ArgosRules
  /** «Qué le encarga a Sofi después de una venta»: lo que no es una campaña, y si Sofi está encendida. */
  sofiTasks: { sofiOn: boolean; thanks: boolean; restock: boolean; canChange: boolean }
}

/** Las pestañas, con su dirección (`?view=`): «Lo que hizo» es la de entrada. */
export const ARGOS_TABS = [
  { value: "done", label: "Lo que hizo" },
  { value: "planned", label: "Lo que hará" },
  { value: "campaigns", label: "Campañas" },
  { value: "rules", label: "Reglas" },
] as const
export type ArgosTab = (typeof ARGOS_TABS)[number]["value"]

export function argosTabOf(value: unknown): ArgosTab {
  return ARGOS_TABS.some((tab) => tab.value === value) ? (value as ArgosTab) : "done"
}

/** Cómo sale cada campaña, con las palabras del botón. */
export const MODE_LABELS: Record<ArgosMode, string> = {
  auto: "Sale solo",
  permission: "Pedirme permiso",
  paused: "Pausar",
}

/** Lo que dice la campaña de sí misma, en su tarjeta. */
export const MODE_STATE: Record<
  ArgosMode,
  { label: string; variant: "success" | "warning" | "secondary" }
> = {
  auto: { label: "Sale solo", variant: "success" },
  permission: { label: "Te pide permiso", variant: "warning" },
  paused: { label: "En pausa", variant: "secondary" },
}

type BadgeVariant = "success" | "warning" | "destructive" | "secondary" | "outline" | "soft"

/** Cómo terminó un encargo. Lo que no salió nunca se dice «enviado». */
export const RESULT_LABELS: Record<BriefResult, { label: string; variant: BadgeVariant }> = {
  bought: { label: "Compró", variant: "success" },
  replied: { label: "Respondió", variant: "secondary" },
  no_reply: { label: "Sin respuesta", variant: "outline" },
  unsubscribed: { label: "Pidió la baja", variant: "destructive" },
  queued: { label: "Escrito, en cola", variant: "outline" },
  unsent: { label: "No salió", variant: "outline" },
  planned: { label: "Sofi le escribe pronto", variant: "soft" },
  waiting: { label: "Espera tu sí", variant: "warning" },
  discarded: { label: "La quitaste", variant: "outline" },
}

/** Dónde está una clienta del plan de hoy. */
export const PLAN_STATE_LABELS: Record<PlanState, { label: string; variant: BadgeVariant }> = {
  send: { label: "Sale hoy", variant: "soft" },
  waiting_permission: { label: "Espera tu permiso", variant: "warning" },
  paused: { label: "En pausa", variant: "secondary" },
}

/** «10:00». */
export function hourText(hour: number): string {
  return `${String(hour).padStart(2, "0")}:00`
}

/** Los días de la semana, del lunes (1) al domingo (7), como ISO 8601. */
export const WEEK_DAYS = [
  { day: 1, short: "L", name: "lunes" },
  { day: 2, short: "M", name: "martes" },
  { day: 3, short: "X", name: "miércoles" },
  { day: 4, short: "J", name: "jueves" },
  { day: 5, short: "V", name: "viernes" },
  { day: 6, short: "S", name: "sábado" },
  { day: 7, short: "D", name: "domingo" },
] as const

/** «de lunes a sábado», «lunes, miércoles y viernes», «todos los días». */
export function daysText(days: number[]): string {
  const sorted = [...new Set(days)].filter((d) => d >= 1 && d <= 7).sort((a, b) => a - b)
  if (sorted.length === 0) return "ningún día"
  if (sorted.length === 7) return "todos los días"
  const names = sorted.map((d) => WEEK_DAYS[d - 1]?.name ?? "")
  const first = sorted[0] ?? 0
  const last = sorted.at(-1) ?? 0
  if (sorted.length >= 3 && last - first === sorted.length - 1)
    return `de ${names[0]} a ${names.at(-1)}`
  if (names.length === 1) return names[0] ?? ""
  return `${names.slice(0, -1).join(", ")} y ${names.at(-1)}`
}

/** «De lunes a sábado, de 10:00 a 19:00». */
export function scheduleText(hours: ArgosRules["hours"]): string {
  const days = daysText(hours.days)
  return `${days[0]?.toUpperCase()}${days.slice(1)}, de ${hourText(hours.fromHour)} a ${hourText(hours.untilHour)}`
}

/** Lo de la semana que viene en el plan de hoy: a quiénes sale y lo que espera. */
export function planTotals(plan: ArgosPlanCampaign[]) {
  let going = 0
  let estimatedCents = 0
  let estimated = false
  const people = new Set<string>()
  for (const campaign of plan) {
    if (campaign.estimatedCents !== null) {
      estimatedCents += campaign.estimatedCents
      estimated = true
    }
    for (const r of campaign.recipients)
      if (r.state === "send") {
        going++
        people.add(r.customerId)
      }
  }
  return {
    going,
    people: people.size,
    estimatedCents: estimated ? estimatedCents : null,
  }
}

/** Lo de las últimas 4 semanas de todas las campañas. */
export function campaignTotals(campaigns: ArgosCampaignStats[]) {
  const t = campaigns.reduce(
    (sum, c) => ({
      received: sum.received + c.figures.received,
      queued: sum.queued + c.figures.queued,
      responded: sum.responded + c.figures.responded,
      conversed: sum.conversed + c.figures.conversed,
      bought: sum.bought + c.figures.bought,
      soldCents: sum.soldCents + c.figures.soldCents,
      optOuts: sum.optOuts + c.figures.optOuts,
    }),
    {
      received: 0,
      queued: 0,
      responded: 0,
      conversed: 0,
      bought: 0,
      soldCents: 0,
      optOuts: 0,
    },
  )
  return t
}

/** Un porcentaje entero; «—» si no hay de dónde. */
export function percentText(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part / whole) * 100)} %` : "—"
}

/** Lo que espera el permiso de la tienda. */
export function waitingText(waiting: ArgosWaiting[]): string {
  return `${plural(waiting.length, "encargo espera", "encargos esperan")} tu permiso.`
}
