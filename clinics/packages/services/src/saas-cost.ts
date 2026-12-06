import { ACCOUNT_APP_INFO } from "@clinics/auth/apps"
import type { Db } from "@clinics/db"
import {
  appAiUsage,
  SAAS_ACCOUNT_EXTERNAL_APPS,
  type SaasAccountExternalApp,
} from "@clinics/db/schema/admin-accounts"
import { type AiUsageOrigin, aiUsage } from "@clinics/db/schema/agent"
import { organization } from "@clinics/db/schema/auth"
import { conversation } from "@clinics/db/schema/crm"
import { reportQuestion } from "@clinics/db/schema/reports"
import {
  type SaasActionTier,
  saasPlan,
  saasSeller,
  saasSubscription,
  storageUsageDay,
} from "@clinics/db/schema/saas-billing"
import { and, asc, desc, eq, gte, inArray, lt, ne, notInArray, sql } from "drizzle-orm"
import { AGENT_TEST_ORIGINS } from "./ai-usage.js"
import { previousSaasPeriod } from "./saas-action-review.js"
import {
  attendedMessagesByWindow,
  currentSaasPeriod,
  getActionPricing,
  listPeriodActions,
  microsToCents,
  netMicros,
  type SaasActionRow,
  type SaasPeriod,
  STORAGE_GB_BYTES,
} from "./saas-actions.js"
import { clinicCommissionCutoff } from "./saas-billing.js"
import { FREE_OUTCOMES } from "./saas-included.js"
import { saasTermsAt } from "./saas-commercial-terms.js"

/**
 * Costo y margen de cada clínica (ADR 0085, tableros O2 y O3): lo cobrado sin
 * impuesto frente a lo que nos costó, por agente y tipo. Solo lo ve odentIA.
 *
 * - La IA es lo que reportó cada proveedor en cada llamada (`ai_usage`),
 *   unido a su acción: el dictado por su atención, Sofi por la persona y la
 *   ventana de su conversación. Lo que no tiene acción (las pruebas, Jev, lo
 *   que pasó al equipo) va en su fila, como lo que regalamos.
 * - El espacio es lo guardado al precio del proveedor.
 * - El servidor y los gastos fijos son un estimado repartido por clínica.
 * - La Ayuda de una app que es otro sistema (gestorIA) no es de ninguna clínica:
 *   va aparte, por app y en el mes de Lima (`app_ai_usage`), como lo que regalamos,
 *   y suma en lo que nos costó del resumen de todas.
 */

/** Lo que nos cuesta guardar un GB un mes en el proveedor (Cloudflare R2, estudio del 2026-10-23). */
export const SAAS_STORAGE_COST_MICROS_PER_GB = 15_000
/**
 * Parte del servidor y los gastos fijos de una clínica al mes, estimada en el
 * estudio (unos USD 132 para 24 clínicas). Se ajusta cuando cambie la
 * infraestructura o el número de clínicas.
 */
export const SAAS_FIXED_COST_MICROS = 5_500_000
/** La alarma interna: la IA de una clínica pasa de esta parte de lo que paga… */
export const SAAS_AI_ALARM_SHARE_BPS = 2000
/** …o de este monto al mes. Nunca corta nada: es para revisar un error o un abuso. */
export const SAAS_AI_ALARM_MICROS = 30_000_000
/** Una clínica con condiciones garantizadas sin encender ningún agente en estos días: conviene escribirle. */
export const SAAS_GUARANTEED_IDLE_DAYS = 60

export type CostGroup = "sofi" | "clio" | "argos" | "regalo" | "no_ia"

export interface CostLine {
  key: string
  group: CostGroup
  label: string
  /** Cuántas acciones, preguntas o llamadas; null si no se cuenta (el servidor). */
  count: number | null
  chargedCents: number
  costMicros: number
  /** null si no se cobra. */
  marginPct: number | null
  /** «Lo regalamos», «estimado»: lo que dice al lado. */
  note: string | null
  /** Las atenciones o conversaciones de ese tipo, la más cara primero (hasta 20). */
  detail: Array<{
    occurredAt: Date
    personName: string | null
    what: string
    calls: number
    chargedCents: number
    costMicros: number
  }>
}

export interface ClinicCostMargin {
  organizationId: string
  organizationName: string
  period: { start: Date; end: Date; credit: "prueba" | "mes" }
  currency: string
  planName: string | null
  guaranteed: boolean
  /** Una demo para presentar (ADR 0096): nunca se cobra. */
  demo: boolean
  chargedCents: number
  aiMicros: number
  storageMicros: number
  fixedMicros: number
  costMicros: number
  marginPct: number | null
  commissionCents: number
  marginAfterCommissionPct: number | null
  /** La IA sobre lo cobrado, en puntos básicos; null si no se cobró nada. */
  aiShareBps: number | null
  alarm: boolean
  /** Con condiciones garantizadas y sin encender ningún agente en `SAAS_GUARANTEED_IDLE_DAYS`. */
  idle: boolean
  sellerName: string | null
  /** Llamadas sin costo conocido (modelo sin precio o uso no reportado): no están en el total. */
  unpricedCalls: number
  lines: CostLine[]
  /**
   * Informa por bloques de mensajes de la persona (ADR 0105), en sombra: lo
   * que se contaría con el tope del plan, sin cobrarlo. Null si el plan no
   * tiene tope.
   */
  informBlocks: InformBlocksShadow | null
}

export interface InformBlocksShadow {
  /** Mensajes de la persona que cubre cada Informa, del plan. */
  messageLimit: number
  /** Conversaciones Informa del tramo. */
  windows: number
  /** Cuántas pasaron el tope. */
  over: number
  /** Informa de más que se contarían. */
  extraInforma: number
  /** Lo que se cobraría por ellas, sin impuesto. */
  extraCents: number
  /** La conversación con más mensajes de la persona. */
  maxMessages: number
}

const pct = (charged: number, cost: number): number | null =>
  charged > 0 ? Math.round((1 - cost / charged) * 100) : null

const SOFI_TIERS: SaasActionTier[] = ["informa", "gestiona", "agenda"]
const CLIO_TIERS: SaasActionTier[] = ["simple", "estandar", "completa"]
const TIER_LABEL: Record<SaasActionTier, string> = {
  informa: "Informa",
  gestiona: "Gestiona",
  agenda: "Agenda (subidas)",
  simple: "Simple",
  estandar: "Estándar",
  completa: "Completa",
}
/** Lo que Argos hace sin cobrar: los pedidos al Administrador y el «¿ya avisó algo?» antes de un seguimiento. */
const ARGOS_ORIGINS: AiUsageOrigin[] = ["administrador", "ya_aviso"]

/** Un gasto de IA del tramo, con la persona de su conversación. */
export interface CostUsageRow {
  id: string
  origin: string
  provider: string
  model: string
  calls: number
  inputTokens: number | null
  outputTokens: number | null
  costMicros: number | null
  createdAt: Date
  conversationId: string | null
  encounterId: string | null
  reportQuestionId: string | null
  contactId: string | null
}

/** Adónde va cada gasto: a una acción del cobro o a un cubo de lo que no se cobra. */
export type CostTarget = { action: string } | { bucket: string }

/**
 * Lo que comparten el resumen (tablero O2) y la lista de cada acción: el
 * tramo, la suscripción, las acciones y cada gasto de IA unido a su acción.
 * El dictado va por su atención y Sofi por la persona y la ventana de su
 * conversación; lo que no tiene acción va a su cubo.
 */
export async function loadClinicCostContext(
  tx: Db,
  orgId: string,
  input: { which?: "actual" | "anterior"; now?: Date } = {},
) {
  const now = input.now ?? new Date()
  const current = await currentSaasPeriod(tx, orgId, now)
  const previous = input.which === "anterior" ? await previousSaasPeriod(tx, orgId, current) : null
  const period: SaasPeriod & { creditCents: number } = previous
    ? {
        start: previous.start,
        end: previous.end,
        credit: "mes",
        creditCents: previous.creditCents ?? current.creditCents,
      }
    : current
  const [sub] = await tx
    .select({
      name: organization.name,
      planId: saasSubscription.planId,
      guaranteedUntil: saasSubscription.guaranteedUntil,
      activatedAt: saasSubscription.activatedAt,
      sellerName: saasSeller.displayName,
      // La comisión con la atribución congelada de la suscripción, como la que se paga (D5).
      sellerId: saasSubscription.sellerId,
      sellerRateBps: saasSubscription.sellerRateBps,
      sellerEndedAt: saasSubscription.sellerEndedAt,
      isDemo: saasSubscription.isDemo,
      trialStartedAt: saasSubscription.trialStartedAt,
      subscriptionCreatedAt: saasSubscription.createdAt,
    })
    .from(organization)
    .leftJoin(saasSubscription, eq(saasSubscription.organizationId, organization.id))
    .leftJoin(saasSeller, eq(saasSeller.id, saasSubscription.sellerId))
    .where(eq(organization.id, orgId))
    .limit(1)
  const [plan] = sub?.planId
    ? await tx.select().from(saasPlan).where(eq(saasPlan.id, sub.planId)).limit(1)
    : []

  const all = await listPeriodActions(tx, orgId, period)
  const actions = all.filter(
    (row) => row.state !== "anulada" && row.state !== "dentro_de_cita" && row.state !== "devuelta",
  )

  const usage = (await tx
    .select({
      id: aiUsage.id,
      origin: aiUsage.origin,
      provider: aiUsage.provider,
      model: aiUsage.model,
      calls: aiUsage.calls,
      inputTokens: aiUsage.inputTokens,
      outputTokens: aiUsage.outputTokens,
      costMicros: aiUsage.costMicros,
      createdAt: aiUsage.createdAt,
      conversationId: aiUsage.conversationId,
      encounterId: aiUsage.encounterId,
      reportQuestionId: aiUsage.reportQuestionId,
      contactId: conversation.contactId,
    })
    .from(aiUsage)
    .leftJoin(
      conversation,
      and(
        eq(conversation.id, aiUsage.conversationId),
        eq(conversation.organizationId, aiUsage.organizationId),
      ),
    )
    .where(
      and(
        eq(aiUsage.organizationId, orgId),
        gte(aiUsage.createdAt, period.start),
        lt(aiUsage.createdAt, period.end),
      ),
    )
    .orderBy(asc(aiUsage.createdAt), asc(aiUsage.id))) as CostUsageRow[]

  const windowMs = (await saasTermsAt(tx, period.start)).conversationWindowHours * 3_600_000
  /** Lo que costó cada acción, y lo que no tiene acción por cubo. */
  const actionCost = new Map<string, { micros: number; calls: number }>()
  const bucket = new Map<string, { micros: number; calls: number }>()
  /** Cada gasto, con su acción o su cubo: lo usa el detalle de cada acción. */
  const targets = new Map<string, CostTarget>()
  const add = (map: Map<string, { micros: number; calls: number }>, key: string, row: CostUsageRow) => {
    const item = map.get(key) ?? { micros: 0, calls: 0 }
    item.micros += row.costMicros ?? 0
    item.calls += row.calls
    map.set(key, item)
    targets.set(row.id, map === actionCost ? { action: key } : { bucket: key })
  }
  const byEncounter = new Map(
    actions
      .filter((row) => row.kind === "consulta" && row.encounterId)
      .map((row) => [row.encounterId as string, row]),
  )
  const conversations = actions.filter(
    (row) => row.kind === "conversacion" && row.tier !== "agenda",
  )
  const citas = actions.filter((row) => row.kind === "cita")
  for (const row of usage) {
    // La Ayuda es de odentIA (ADR 0146): va en lo que regalamos, aparte de lo que Jev decide en los mensajes.
    if (row.origin === "ayuda") add(bucket, "ayuda", row)
    else if (row.provider === "jev") add(bucket, "jev", row)
    else if ((AGENT_TEST_ORIGINS as readonly string[]).includes(row.origin))
      add(bucket, "pruebas", row)
    else if (row.origin === "dictado") {
      const action = row.encounterId ? byEncounter.get(row.encounterId) : undefined
      if (action) add(actionCost, action.id, row)
      else add(bucket, "clio_sin_cobro", row)
    } else if (row.origin === "recepcion") {
      const action = sofiActionOf(conversations, citas, row, windowMs)
      if (action) add(actionCost, action.id, row)
      else add(bucket, "sofi_sin_cobro", row)
    } else if (row.origin === "reportes") add(bucket, "preguntas", row)
    else if ((ARGOS_ORIGINS as string[]).includes(row.origin)) add(bucket, "argos_mensajes", row)
    else add(bucket, "soporte", row)
  }
  return { now, period, sub, plan, all, actions, usage, windowMs, actionCost, bucket, targets }
}

/**
 * La acción de Sofi a la que pertenece un gasto: la conversación de esa
 * persona cuya ventana lo contiene o, si no, la cita recuperada que vino
 * después. La misma regla para el costo y para el detalle de cada acción.
 */
export function sofiActionOf(
  conversations: SaasActionRow[],
  citas: SaasActionRow[],
  row: { contactId: string | null; createdAt: Date },
  windowMs: number,
): SaasActionRow | undefined {
  const at = row.createdAt.getTime()
  return (
    conversations.find(
      (item) =>
        item.contactId === row.contactId &&
        item.occurredAt.getTime() <= at &&
        at < item.occurredAt.getTime() + windowMs,
    ) ?? citas.find((item) => item.contactId === row.contactId && item.occurredAt.getTime() >= at)
  )
}

/**
 * Costo y margen de una clínica en su tramo de hoy o en el anterior (tablero
 * O2). Con owner: lo llama la administración.
 */
export async function getClinicCostMargin(
  tx: Db,
  orgId: string,
  input: { which?: "actual" | "anterior"; now?: Date } = {},
): Promise<ClinicCostMargin> {
  const { now, period, sub, plan, actions, usage, windowMs, actionCost, bucket } = await loadClinicCostContext(tx, orgId, input)
  const subtotalMicros = actions.reduce((sum, row) => sum + netMicros(row), 0)
  // Lo cobrado: la cuota y lo que pasó del crédito, sin impuesto. La prueba es de
  // regalo, y una demo nunca se factura (ADR 0096).
  const chargedCents =
    period.credit === "prueba" || sub?.isDemo
      ? 0
      : (plan?.priceCents ?? 0) + Math.max(0, microsToCents(subtotalMicros) - period.creditCents)

  const lineOf = (
    key: string,
    group: CostGroup,
    label: string,
    rows: SaasActionRow[],
    withDetail = false,
  ): CostLine => {
    const chargedCents = microsToCents(rows.reduce((sum, row) => sum + netMicros(row), 0))
    const costMicros = rows.reduce((sum, row) => sum + (actionCost.get(row.id)?.micros ?? 0), 0)
    return {
      key,
      group,
      label,
      count: rows.length,
      chargedCents,
      costMicros,
      marginPct: pct(chargedCents * 10_000, costMicros),
      note: null,
      detail: withDetail
        ? rows
            .map((row) => ({
              occurredAt: row.occurredAt,
              personName: row.personName,
              what: row.detail,
              calls: actionCost.get(row.id)?.calls ?? 0,
              chargedCents: microsToCents(netMicros(row)),
              costMicros: actionCost.get(row.id)?.micros ?? 0,
            }))
            .sort((a, b) => b.costMicros - a.costMicros)
            .slice(0, 20)
        : [],
    }
  }
  const free = (
    key: string,
    label: string,
    count: number | null,
    costMicros: number,
    note = "Lo regalamos",
  ): CostLine => ({
    key,
    group: "regalo",
    label,
    count,
    chargedCents: 0,
    costMicros,
    marginPct: null,
    note,
    detail: [],
  })
  const of = (kind: string, tier?: SaasActionTier) =>
    actions.filter((row) => row.kind === kind && (tier === undefined || row.tier === tier))

  const [questions] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(reportQuestion)
    .where(
      and(
        eq(reportQuestion.organizationId, orgId),
        eq(reportQuestion.usedModel, true),
        notInArray(reportQuestion.outcome, FREE_OUTCOMES),
        gte(reportQuestion.createdAt, period.start),
        lt(reportQuestion.createdAt, period.end),
      ),
    )
  const [stored] = await tx
    .select({ bytes: storageUsageDay.bytes })
    .from(storageUsageDay)
    .where(
      and(
        eq(storageUsageDay.organizationId, orgId),
        lt(storageUsageDay.day, period.end.toISOString().slice(0, 10)),
      ),
    )
    .orderBy(desc(storageUsageDay.day))
    .limit(1)
  const gb = (stored?.bytes ?? 0) / STORAGE_GB_BYTES
  const storageMicros = Math.round(gb * SAAS_STORAGE_COST_MICROS_PER_GB)
  const usageOf = (key: string) => bucket.get(key) ?? { micros: 0, calls: 0 }
  // Las preguntas que pasan de las incluidas se pagaron con paquetes: su parte del costo va en esa fila.
  const asked = questions?.n ?? 0
  const included = plan && plan.argosPackMicros !== null ? Math.min(asked, plan.argosIncludedQuestions) : asked
  const questionMicros = usageOf("preguntas").micros
  const includedMicros = asked > 0 ? Math.round((questionMicros * included) / asked) : questionMicros
  const packs = lineOf("argos:paquetes", "argos", "Paquetes de preguntas", of("preguntas"))
  packs.costMicros = questionMicros - includedMicros
  packs.marginPct = pct(packs.chargedCents * 10_000, packs.costMicros)

  const lines: CostLine[] = [
    ...SOFI_TIERS.map((tier) =>
      lineOf(`sofi:${tier}`, "sofi", TIER_LABEL[tier], of("conversacion", tier)),
    ),
    ...CLIO_TIERS.map((tier) =>
      lineOf(`clio:${tier}`, "clio", TIER_LABEL[tier], of("consulta", tier), true),
    ),
    lineOf("argos:cita", "argos", "Citas recuperadas", of("cita")),
    packs,
    free("argos:preguntas", "Argos · Preguntas", included, includedMicros, "Incluidas en el plan"),
    free(
      "argos:mensajes",
      "Argos · Pedidos, recordatorios y mensajes para recuperar",
      usageOf("argos_mensajes").calls,
      usageOf("argos_mensajes").micros,
    ),
    free(
      "sofi:sin_cobro",
      "Sofi · Lo que pasó al equipo, lo ajeno y el spam",
      usageOf("sofi_sin_cobro").calls,
      usageOf("sofi_sin_cobro").micros,
    ),
    free(
      "clio:sin_cobro",
      "Clío · Borradores descartados",
      usageOf("clio_sin_cobro").calls,
      usageOf("clio_sin_cobro").micros,
    ),
    free("jev", "Jev · decide cada mensaje", usageOf("jev").calls, usageOf("jev").micros),
    free("ayuda", "Ariadna · elige la respuesta de la Ayuda", usageOf("ayuda").calls, usageOf("ayuda").micros),
    free(
      "pruebas",
      "Pruebas (Probar, simulación, práctica)",
      usageOf("pruebas").calls,
      usageOf("pruebas").micros,
    ),
    free(
      "soporte",
      "Vectores, audio y comprobación del modelo",
      usageOf("soporte").calls,
      usageOf("soporte").micros,
    ),
    {
      key: "no_ia:almacenamiento",
      group: "no_ia",
      label: `Almacenamiento · ${gb.toLocaleString("es", { maximumFractionDigits: 1 })} GB`,
      count: null,
      chargedCents: microsToCents(
        of("almacenamiento").reduce((sum, row) => sum + netMicros(row), 0),
      ),
      costMicros: storageMicros,
      marginPct: null,
      note: null,
      detail: [],
    },
    {
      key: "no_ia:servidor",
      group: "no_ia",
      label: "Parte del servidor y gastos fijos",
      count: null,
      chargedCents: 0,
      costMicros: SAAS_FIXED_COST_MICROS,
      marginPct: null,
      note: "Estimado",
      detail: [],
    },
  ]
  const aiMicros = usage.reduce((sum, row) => sum + (row.costMicros ?? 0), 0)
  const costMicros = aiMicros + storageMicros + SAAS_FIXED_COST_MICROS
  const chargedMicros = chargedCents * 10_000
  // La comisión del vendedor se calcula sobre lo que paga la clínica, sin impuesto, con la misma
  // regla que la que se paga: el % congelado en la suscripción, la atribución abierta y solo los
  // primeros meses de la clínica (`clinicCommissionCutoff`).
  const commissionable =
    !!sub?.sellerId &&
    sub.sellerRateBps !== null &&
    !sub.sellerEndedAt &&
    !sub.isDemo &&
    sub.subscriptionCreatedAt !== null &&
    period.end <= (await clinicCommissionCutoff(tx, { trialStartedAt: sub.trialStartedAt, createdAt: sub.subscriptionCreatedAt }))
  const commissionCents = commissionable ? Math.floor((chargedCents * (sub?.sellerRateBps ?? 0)) / 10_000) : 0
  const aiShareBps = chargedMicros > 0 ? Math.round((aiMicros / chargedMicros) * 10_000) : null
  // Con condiciones garantizadas (un plan especial, como el de Fundadores).
  const guaranteedPlan = plan?.guaranteeMonths !== null && plan?.guaranteeMonths !== undefined
  return {
    organizationId: orgId,
    organizationName: sub?.name ?? orgId,
    period: { start: period.start, end: period.end, credit: period.credit },
    currency: plan?.currency ?? "USD",
    planName: plan?.name ?? null,
    guaranteed: guaranteedPlan || sub?.guaranteedUntil != null,
    demo: sub?.isDemo ?? false,
    chargedCents,
    aiMicros,
    storageMicros,
    fixedMicros: SAAS_FIXED_COST_MICROS,
    costMicros,
    marginPct: pct(chargedMicros, costMicros),
    commissionCents,
    marginAfterCommissionPct: pct(chargedMicros, costMicros + commissionCents * 10_000),
    aiShareBps,
    alarm:
      aiMicros > SAAS_AI_ALARM_MICROS ||
      (aiShareBps !== null && aiShareBps > SAAS_AI_ALARM_SHARE_BPS),
    idle:
      (guaranteedPlan || sub?.guaranteedUntil != null) &&
      (await idleSince(tx, orgId, sub?.activatedAt ?? null, now)),
    sellerName: sub?.sellerName ?? null,
    unpricedCalls: usage
      .filter((row) => row.costMicros === null)
      .reduce((sum, row) => sum + row.calls, 0),
    lines,
    // El tope sale del mismo plan que el precio: el de la clínica o, si aún no eligió, el de su producto.
    informBlocks: await informBlocksShadow(
      tx,
      orgId,
      of("conversacion", "informa"),
      windowMs,
      plan ? plan.informMessageLimit : (await getActionPricing(tx, orgId, now)).informMessageLimit,
    ),
  }
}

/**
 * Lo que se contaría si cada Informa cubriera hasta el tope de mensajes de la
 * persona de su plan (ADR 0105): pasado el tope, otro Informa a su mismo
 * precio. Es una sombra: nadie lo paga.
 */
async function informBlocksShadow(
  tx: Db,
  orgId: string,
  rows: SaasActionRow[],
  windowMs: number,
  limit: number | null,
): Promise<InformBlocksShadow | null> {
  if (!limit) return null
  const messages = await attendedMessagesByWindow(tx, orgId, rows, windowMs)
  const shadow: InformBlocksShadow = { messageLimit: limit, windows: rows.length, over: 0, extraInforma: 0, extraCents: 0, maxMessages: 0 }
  let extraMicros = 0
  for (const row of rows) {
    const count = messages.get(row.id) ?? 0
    shadow.maxMessages = Math.max(shadow.maxMessages, count)
    const extra = Math.max(0, Math.ceil(count / limit) - 1)
    if (!extra) continue
    shadow.over += 1
    shadow.extraInforma += extra
    extraMicros += extra * (row.priceMicros ?? 0)
  }
  shadow.extraCents = microsToCents(extraMicros)
  return shadow
}

/**
 * Activa hace más de `SAAS_GUARANTEED_IDLE_DAYS` días y sin ningún gasto de IA de
 * sus agentes en ese tiempo. Preguntarle a la Ayuda no es usar los agentes
 * (ADR 0146): no cuenta.
 */
async function idleSince(
  tx: Db,
  orgId: string,
  activatedAt: Date | null,
  now: Date,
): Promise<boolean> {
  const since = new Date(now.getTime() - SAAS_GUARANTEED_IDLE_DAYS * 86_400_000)
  if (!activatedAt || activatedAt > since) return false
  const [used] = await tx
    .select({ id: aiUsage.id })
    .from(aiUsage)
    .where(and(eq(aiUsage.organizationId, orgId), gte(aiUsage.createdAt, since), ne(aiUsage.origin, "ayuda")))
    .limit(1)
  return !used
}

/**
 * Lo que regala odentIA por la Ayuda de una app que es otro sistema (`app_ai_usage`, origen
 * `ayuda`): la pregunta no dice de qué cuenta es, así que va por app y no en una clínica.
 */
export interface AppHelpCost {
  app: SaasAccountExternalApp
  /** «Ayuda de gestorIA». */
  label: string
  /** El mes en curso de la administración, en la hora de Lima. */
  period: { start: Date; end: Date }
  calls: number
  costMicros: number
  /** Llamadas sin costo conocido: no están en el total. */
  unpricedCalls: number
}

export interface CostMarginOverview {
  clinics: ClinicCostMargin[]
  /** La Ayuda de cada app que es otro sistema, con uso en el mes: su costo entra en los totales. */
  apps: AppHelpCost[]
  guaranteedCount: number
  chargedCents: number
  costMicros: number
  aiMicros: number
  storageMicros: number
  fixedMicros: number
  marginPct: number | null
  marginAfterCommissionPct: number | null
}

/** Perú no cambia de hora: el mes de Lima empieza a las 05:00 UTC de su primer día. */
const LIMA_OFFSET_MS = 5 * 3_600_000

/** El mes en curso en Lima: el de la administración, que no tiene el tramo de una suscripción. */
function limaMonth(now: Date): { start: Date; end: Date } {
  const lima = new Date(now.getTime() - LIMA_OFFSET_MS)
  const at = (month: number) => new Date(Date.UTC(lima.getUTCFullYear(), month, 1) + LIMA_OFFSET_MS)
  return { start: at(lima.getUTCMonth()), end: at(lima.getUTCMonth() + 1) }
}

/** Lo que costó en el mes la Ayuda de cada app que es otro sistema (solo las que la usaron). */
export async function getAppHelpCosts(tx: Db, now = new Date()): Promise<AppHelpCost[]> {
  const period = limaMonth(now)
  const rows = await tx
    .select({
      app: appAiUsage.app,
      calls: sql<number>`coalesce(sum(${appAiUsage.calls}), 0)::int`,
      costMicros: sql<number>`coalesce(sum(${appAiUsage.costMicros}), 0)::bigint`,
      unpricedCalls: sql<number>`coalesce(sum(${appAiUsage.calls}) filter (where ${appAiUsage.costMicros} is null), 0)::int`,
    })
    .from(appAiUsage)
    .where(
      and(
        eq(appAiUsage.origin, "ayuda"),
        gte(appAiUsage.createdAt, period.start),
        lt(appAiUsage.createdAt, period.end),
      ),
    )
    .groupBy(appAiUsage.app)
  return SAAS_ACCOUNT_EXTERNAL_APPS.flatMap((app) => {
    const row = rows.find((item) => item.app === app)
    if (!row || Number(row.calls) === 0) return []
    return [
      {
        app,
        label: `Ayuda de ${ACCOUNT_APP_INFO[app].name}`,
        period,
        calls: Number(row.calls),
        costMicros: Number(row.costMicros),
        unpricedCalls: Number(row.unpricedCalls),
      },
    ]
  })
}

/**
 * Todas las clínicas activas en lo que va del mes de cada una (tablero O3), con «Para revisar»
 * arriba, y lo que regalamos por la Ayuda de cada app en el mes de Lima: su costo es IA y entra
 * en lo que nos costó, sin nada cobrado.
 */
export async function getCostMarginOverview(tx: Db, now = new Date()): Promise<CostMarginOverview> {
  const subs = await tx
    .select({ orgId: saasSubscription.organizationId })
    .from(saasSubscription)
    .where(
      and(
        inArray(saasSubscription.status, ["activa", "gracia"]),
        eq(saasSubscription.isDemo, false),
      ),
    )
  const clinics: ClinicCostMargin[] = []
  for (const sub of subs) clinics.push(await getClinicCostMargin(tx, sub.orgId, { now }))
  const apps = await getAppHelpCosts(tx, now)
  const appMicros = apps.reduce((sum, item) => sum + item.costMicros, 0)
  const charged = clinics.reduce((sum, item) => sum + item.chargedCents, 0)
  const cost = clinics.reduce((sum, item) => sum + item.costMicros, 0) + appMicros
  const commission = clinics.reduce((sum, item) => sum + item.commissionCents, 0)
  return {
    clinics: clinics.sort(
      (a, b) =>
        Number(b.alarm || b.idle) - Number(a.alarm || a.idle) ||
        (a.marginPct ?? -1) - (b.marginPct ?? -1),
    ),
    apps,
    guaranteedCount: clinics.filter((item) => item.guaranteed).length,
    chargedCents: charged,
    costMicros: cost,
    aiMicros: clinics.reduce((sum, item) => sum + item.aiMicros, 0) + appMicros,
    storageMicros: clinics.reduce((sum, item) => sum + item.storageMicros, 0),
    fixedMicros: clinics.reduce((sum, item) => sum + item.fixedMicros, 0),
    marginPct: pct(charged * 10_000, cost),
    marginAfterCommissionPct: pct(charged * 10_000, cost + commission * 10_000),
  }
}
