import { plural } from "./clientes"
import { fractionDigits, money } from "./tienda"

/**
 * La pantalla de Argos (ADR 0240): lo que hizo, lo que hará, sus campañas y sus reglas. El contrato
 * es el de `apps/api/src/argos-vista.ts` (`GET /api/tiendas/:id/argos`, `reportes.ver`); lo que
 * se decide pide `argos.decidir`. Aquí solo se dice en palabras: ninguna cuenta de Argos se rehace.
 * Sin canal, lo escrito queda «en cola»: nada dice «enviado».
 */

export const ARGOS_KEY = (storeId: string) => ["argos", storeId]

export const ARGOS_ACTIONS = [
  "carrito",
  "combina",
  "recompra",
  "cumpleanos",
  "vip",
  "recuperar",
  "despertar",
  "nuevo",
  "liquidacion",
] as const
export type ArgosAction = (typeof ARGOS_ACTIONS)[number]

export const ARGOS_MODES = ["solo", "permiso", "pausa"] as const
export type ArgosMode = (typeof ARGOS_MODES)[number]

export type ArgosSendState = "en_cola" | "enviado" | "entregado" | "leido" | "fallido"

export type BriefResult =
  | "compro"
  | "respondio"
  | "sin_respuesta"
  | "baja"
  | "en_cola"
  | "sin_enviar"
  | "planeado"
  | "espera"
  | "descartado"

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
  costMicros: number
}

export type PlanState = "sale" | "espera_permiso" | "espera_presupuesto" | "pausa"

export interface ArgosPlanRecipient {
  briefId: string | null
  customerId: string
  customerName: string
  reason: string
  offer: string
  text: string
  template: string | null
  costMicros: number | null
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
  costMicros: number
  unknownCost: number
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
  state: "espera_permiso" | "espera_presupuesto"
  costMicros: number | null
}

export interface CampaignFigures {
  received: number
  queued: number
  responded: number
  conversed: number
  bought: number
  soldCents: number
  costMicros: number
  returnRatio: number | null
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
  budget: {
    month: string
    baseCents: number
    extraCents: number
    totalCents: number
    /** Lo usado: lo que salió más lo reservado. */
    usedMicros: number
    /** Lo que salió este mes. */
    spentMicros: number
    /** Lo escrito que espera salir y no venció; si vence sin salir, se libera. */
    reservedMicros: number
    /** Lo que salió o está reservado sin tarifa: no suma porque no se sabe. */
    unknownCost: number
    plannedMicros: number
  }
  hours: { fromHour: number; untilHour: number; days: number[] }
  rateMicros: number | null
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
}

/** Las pestañas, con su dirección (`?vista=`): «Lo que hizo» es la de entrada. */
export const ARGOS_TABS = [
  { value: "hizo", label: "Lo que hizo" },
  { value: "hara", label: "Lo que hará" },
  { value: "campanas", label: "Campañas" },
  { value: "reglas", label: "Reglas" },
] as const
export type ArgosTab = (typeof ARGOS_TABS)[number]["value"]

export function argosTabOf(value: unknown): ArgosTab {
  return ARGOS_TABS.some((tab) => tab.value === value) ? (value as ArgosTab) : "hizo"
}

/** Cómo sale cada campaña, con las palabras del botón. */
export const MODE_LABELS: Record<ArgosMode, string> = {
  solo: "Sale solo",
  permiso: "Pedirme permiso",
  pausa: "Pausar",
}

/** Lo que dice la campaña de sí misma, en su tarjeta. */
export const MODE_STATE: Record<
  ArgosMode,
  { label: string; variant: "success" | "warning" | "secondary" }
> = {
  solo: { label: "Sale solo", variant: "success" },
  permiso: { label: "Te pide permiso", variant: "warning" },
  pausa: { label: "En pausa", variant: "secondary" },
}

type BadgeVariant = "success" | "warning" | "destructive" | "secondary" | "outline" | "soft"

/** Cómo terminó un encargo. Lo que no salió nunca se dice «enviado». */
export const RESULT_LABELS: Record<BriefResult, { label: string; variant: BadgeVariant }> = {
  compro: { label: "Compró", variant: "success" },
  respondio: { label: "Respondió", variant: "secondary" },
  sin_respuesta: { label: "Sin respuesta", variant: "outline" },
  baja: { label: "Pidió la baja", variant: "destructive" },
  en_cola: { label: "Escrito, en cola", variant: "outline" },
  sin_enviar: { label: "No salió", variant: "outline" },
  planeado: { label: "Sofi le escribe pronto", variant: "soft" },
  espera: { label: "Espera tu sí", variant: "warning" },
  descartado: { label: "La quitaste", variant: "outline" },
}

/** Dónde está una clienta del plan de hoy. */
export const PLAN_STATE_LABELS: Record<PlanState, { label: string; variant: BadgeVariant }> = {
  sale: { label: "Sale hoy", variant: "soft" },
  espera_permiso: { label: "Espera tu permiso", variant: "warning" },
  espera_presupuesto: { label: "Espera tu sí: pasa el presupuesto", variant: "warning" },
  pausa: { label: "En pausa", variant: "secondary" },
}

/** Los costos de Meta llegan en millonésimas de la moneda: aquí, en sus centavos (o su unidad). */
export function microsToMinor(micros: number, currency: string): number {
  return (micros / 1_000_000) * 10 ** fractionDigits(currency)
}

/** «S/ 1.40»; lo que no llega a un céntimo, «menos de S/ 0.01» (nunca «S/ 0» de algo que cuesta). */
export function moneyMicros(micros: number, currency: string): string {
  if (micros <= 0) return money(0, currency)
  const minor = Math.round(microsToMinor(micros, currency))
  return minor === 0 ? `menos de ${money(1, currency)}` : money(minor, currency)
}

/** Lo que cobra Meta por lo que sale, en una palabra si no cuesta. */
export function metaCostText(micros: number, currency: string): string {
  return micros > 0 ? moneyMicros(micros, currency) : "sin costo"
}

/** «175 a 1» por cada unidad en Meta; sin costo, lo dice. */
export function returnText(ratio: number | null): string {
  if (ratio === null) return "Sin costo"
  return `${ratio.toLocaleString("es-PE", { maximumFractionDigits: ratio < 10 ? 1 : 0 })} a 1`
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

/** Lo de la semana que viene en el plan de hoy: a quiénes sale, cuánto cuesta y lo que espera. */
export function planTotals(plan: ArgosPlanCampaign[]) {
  let going = 0
  let costMicros = 0
  let estimatedCents = 0
  let estimated = false
  const people = new Set<string>()
  for (const campaign of plan) {
    costMicros += campaign.costMicros
    if (campaign.estimatedCents !== null) {
      estimatedCents += campaign.estimatedCents
      estimated = true
    }
    for (const r of campaign.recipients)
      if (r.state === "sale") {
        going++
        people.add(r.customerId)
      }
  }
  return {
    going,
    people: people.size,
    costMicros,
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
      costMicros: sum.costMicros + c.figures.costMicros,
      optOuts: sum.optOuts + c.figures.optOuts,
    }),
    {
      received: 0,
      queued: 0,
      responded: 0,
      conversed: 0,
      bought: 0,
      soldCents: 0,
      costMicros: 0,
      optOuts: 0,
    },
  )
  return t
}

/** Un porcentaje entero; «—» si no hay de dónde. */
export function percentText(part: number, whole: number): string {
  return whole > 0 ? `${Math.round((part / whole) * 100)} %` : "—"
}

/**
 * Cuánto falta para que salga lo que espera por el presupuesto (en la unidad menor de la moneda,
 * redondeado hacia arriba): lo usado, lo que ya sale hoy y lo que espera, menos el total del mes.
 * Lo que no tiene tarifa no se puede pagar con presupuesto: espera el sí.
 */
export function budgetShortMinor(view: Pick<ArgosView, "currency" | "waiting" | "rules">): number {
  const { budget } = view.rules
  const waitingMicros = view.waiting
    .filter((w) => w.state === "espera_presupuesto" && w.costMicros !== null)
    .reduce((sum, w) => sum + (w.costMicros ?? 0), 0)
  if (waitingMicros === 0) return 0
  const needed = microsToMinor(
    budget.usedMicros + budget.plannedMicros + waitingMicros,
    view.currency,
  )
  return Math.max(1, Math.ceil(needed - budget.totalCents))
}

/** Lo que espera el sí, en una frase para el aviso de arriba. */
export function waitingText(waiting: ArgosWaiting[]): string {
  const budget = waiting.filter((w) => w.state === "espera_presupuesto").length
  const permission = waiting.length - budget
  const parts = [
    permission > 0
      ? `${plural(permission, "encargo espera", "encargos esperan")} tu permiso`
      : null,
    budget > 0
      ? `${plural(budget, "encargo pasa", "encargos pasan")} el presupuesto de Meta del mes`
      : null,
  ].filter(Boolean)
  return `${parts.join(" y ")}. Argos no los encarga sin tu sí; lo demás sale solo.`
}
