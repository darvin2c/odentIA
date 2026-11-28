import {
  type ArgosAction,
  type ArgosBriefState,
  type ArgosSendState,
  type Db,
  metaRate,
} from "@gestoria/db"
import { and, desc, eq, lte, sql } from "drizzle-orm"
import { fractionDigits } from "../dinero.js"
import { startOfDay } from "../hora.js"

/**
 * El dinero de las campañas de Argos (lienzo «Clientas bien perfiladas y Argos que hace el marketing
 * solo», decisiones 9, 11 y 13): lo que cobraría Meta por cada mensaje, el presupuesto del mes y la
 * venta de cada campaña. Todo son cuentas fijas.
 *
 * - El costo de un mensaje: 0 si ella escribió en las últimas 24 horas (sale como respuesta, sin
 *   plantilla); si no, la tarifa de marketing de Meta (`meta_rate`) del país y la moneda de la
 *   tienda vigente ese día, en millonésimas de la moneda. Sin tarifa, el costo no se sabe y no sale
 *   sin el sí de una persona.
 * - El presupuesto del mes, en la hora de la tienda: lo usado es la suma de `cost_micros` de los
 *   encargos escritos ese mes; lo que lo pasa espera el sí. `budget_extra_cents` (lo que una persona
 *   dejó pasar en `budget_month`) lo amplía solo ese mes.
 * - La venta de una campaña: un pedido de esa clienta (su familia de fichas), pagado según el saldo
 *   único (`order_balance`) dentro de los 7 días desde `sent_at` del encargo. El pedido que Sofi
 *   armó con el encargo lo lleva (`sale_order.argos_brief_id`); uno sin encargo de esa clienta que
 *   se paga dentro de los 7 días de un encargo enviado también cuenta, con el más reciente. Es SOLO
 *   para medir y para Reportes: el cobro de gestorIA no depende de dónde vino el pedido.
 * - Hoy no hay canal: ningún encargo tiene `sent_at`, así que nada se cuenta como recibido ni
 *   vendido por una campaña. Lo escrito y en cola va aparte.
 */

const HOUR_MS = 3_600_000
/** Pasadas 24 horas de su último mensaje, Meta solo deja salir una plantilla aprobada (y la cobra). */
export const SERVICE_WINDOW_MS = 24 * HOUR_MS
/** Lo que se le atribuye a una campaña: lo pagado en los 7 días después del mensaje. */
export const ATTRIBUTION_DAYS = 7
/** «Campañas» mira las últimas 4 semanas. */
export const STATS_DAYS = 28

/* ------------------------------------------------------------------ el costo */

/** Cuántas millonésimas tiene la unidad menor de la moneda (un céntimo de sol son 10 000). */
export function microsPerMinor(currency: string): number {
  return 10 ** Math.max(0, 6 - fractionDigits(currency))
}

export const minorToMicros = (cents: number, currency: string) => cents * microsPerMinor(currency)

/** De millonésimas a la unidad menor, redondeado hacia arriba: lo que se muestra nunca es menos. */
export const microsToMinor = (micros: number, currency: string) =>
  Math.ceil(micros / microsPerMinor(currency))

/**
 * Lo que cobraría Meta por un mensaje ahora: 0 si ella escribió en las últimas 24 horas; si no, la
 * tarifa; null si no hay tarifa (no se sabe).
 */
export function messageCostMicros(
  lastCustomerAt: Date | null,
  now: Date,
  rateMicros: number | null,
): number | null {
  if (lastCustomerAt && now.getTime() - lastCustomerAt.getTime() <= SERVICE_WINDOW_MS) return 0
  return rateMicros
}

/** La tarifa de marketing vigente ese día para el país y la moneda de la tienda; null sin tarifa. */
export async function marketingRateIn(
  tx: Db,
  country: string | null,
  currency: string,
  today: string,
): Promise<number | null> {
  if (!country) return null
  const [row] = await tx
    .select({ rateMicros: metaRate.rateMicros })
    .from(metaRate)
    .where(
      and(
        eq(metaRate.country, country),
        eq(metaRate.currency, currency),
        eq(metaRate.category, "marketing"),
        lte(metaRate.validFrom, today),
      ),
    )
    .orderBy(desc(metaRate.validFrom))
    .limit(1)
  return row ? Number(row.rateMicros) : null
}

/* -------------------------------------------------------------- el presupuesto */

/** El primer día del mes de `day`: «2026-11-01». */
export const monthOf = (day: string) => `${day.slice(0, 7)}-01`

/** El presupuesto de este mes en céntimos: el de la tienda, más lo que se dejó pasar este mes. */
export function monthBudgetCents(
  settings: { metaBudgetCents: number; budgetExtraCents: number; budgetMonth: string | null },
  today: string,
): number {
  const extra = settings.budgetMonth === monthOf(today) ? settings.budgetExtraCents : 0
  return settings.metaBudgetCents + extra
}

/** Lo usado este mes: lo que cobraría Meta por los encargos escritos desde el 1 del mes, en su hora. */
export async function monthUsedMicrosIn(
  tx: Db,
  storeId: string,
  clock: { timeZone: string; today: string },
): Promise<number> {
  const from = startOfDay(clock.timeZone, monthOf(clock.today))
  const [row] = await tx.execute<{ used: string | number | null }>(sql`
    select coalesce(sum(b.cost_micros), 0) as used
    from argos_brief b join conversation_message m on m.id = b.message_id
    where b.store_id = ${storeId} and b.state in ('escrito', 'cerrado')
      and m.created_at >= ${from.toISOString()}`)
  return Number(row?.used ?? 0)
}

/* -------------------------------------------------------------- la atribución */

export interface CampaignSale {
  orderId: string
  number: number
  totalCents: number
  paidAt: Date
  briefId: string
  action: ArgosAction
  reason: string
}

/**
 * Las ventas de las campañas: cada pedido pagado de una clienta dentro de los 7 días de un encargo
 * enviado, con su encargo (el suyo, o el más reciente). `briefIds` u `orderIds` lo acotan.
 */
export async function campaignSalesIn(
  tx: Db,
  storeId: string,
  filter: { briefIds?: string[]; orderIds?: string[]; sentSince?: Date } = {},
): Promise<CampaignSale[]> {
  if (filter.briefIds?.length === 0 || filter.orderIds?.length === 0) return []
  const uuids = (ids: string[]) =>
    sql.join(
      ids.map((id) => sql`${id}::uuid`),
      sql`, `,
    )
  const briefs = filter.briefIds ? sql`and b.id in (${uuids(filter.briefIds)})` : sql``
  const since = filter.sentSince ? sql`and b.sent_at >= ${filter.sentSince.toISOString()}` : sql``
  const orders = filter.orderIds ? sql`and o.id in (${uuids(filter.orderIds)})` : sql``
  const rows = await tx.execute<{
    order_id: string
    number: number
    total_cents: number
    paid_at: Date | string
    brief_id: string
    action: ArgosAction
    reason: string
  }>(sql`
    with sent as (
      select b.id, b.action, b.reason, b.ref, b.sent_at, coalesce(bc.merged_into, bc.id) as root
      from argos_brief b join customer bc on bc.id = b.customer_id
      where b.store_id = ${storeId} and b.sent_at is not null ${briefs} ${since}
    ), paid as (
      select o.id, o.number, o.total_cents, o.created_at, o.argos_brief_id,
        coalesce(oc.merged_into, oc.id) as root,
        (select max(p.reviewed_at) from order_payment p
          where p.order_id = o.id and p.status = 'confirmado') as paid_at
      from sale_order o
      join customer oc on oc.id = o.customer_id
      join order_balance ob on ob.order_id = o.id
      where o.store_id = ${storeId} and o.test = false and o.state <> 'anulado'
        and o.exchange_of_id is null and ob.paid ${orders}
    )
    select distinct on (paid.id) paid.id as order_id, paid.number, paid.total_cents, paid.paid_at,
      sent.id as brief_id, sent.action, sent.reason
    from paid join sent on sent.root = paid.root
    where paid.paid_at is not null
      and paid.paid_at >= sent.sent_at
      and paid.paid_at <= sent.sent_at + make_interval(days => ${ATTRIBUTION_DAYS})
      and (paid.argos_brief_id = sent.id
        or (paid.argos_brief_id is null and (paid.created_at >= sent.sent_at
          or (sent.action = 'carrito' and sent.ref = paid.id::text))))
    order by paid.id, (paid.argos_brief_id is not distinct from sent.id) desc, sent.sent_at desc`)
  return [...rows].map((r) => ({
    orderId: r.order_id,
    number: Number(r.number),
    totalCents: Number(r.total_cents),
    paidAt: new Date(r.paid_at),
    briefId: r.brief_id,
    action: r.action,
    reason: r.reason,
  }))
}

/* -------------------------------------------------------------- cómo terminó */

/**
 * Cómo terminó cada encargo: compró, respondió (ella escribió después del mensaje, antes del
 * plazo), sin respuesta, pidió la baja (dentro de los 7 días del mensaje), escrito y en cola (hoy:
 * no hay canal), cerrado sin enviarse, planeado, esperando el sí o descartado.
 */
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

export interface BriefOutcome {
  id: string
  customerId: string
  customerName: string
  conversationId: string | null
  action: ArgosAction
  ref: string
  reason: string
  state: ArgosBriefState
  sendState: ArgosSendState | null
  sentAt: Date | null
  /** Cuándo quedó escrito el primer mensaje; null si todavía no. */
  writtenAt: Date | null
  deadlineAt: Date
  createdAt: Date
  costMicros: number
  decidedBy: string | null
  /** Los mensajes de ella después del mensaje y antes del plazo (null si no se envió). */
  replies: number | null
  /** Pidió la baja dentro de los 7 días del mensaje. */
  optedOut: boolean
  sale: CampaignSale | null
  result: BriefResult
}

/** Los encargos de la tienda (acotados), con cómo terminó cada uno. */
export async function briefOutcomesIn(
  tx: Db,
  storeId: string,
  filter: { since?: Date; briefIds?: string[]; family?: string[]; limit?: number } = {},
): Promise<BriefOutcome[]> {
  if (filter.briefIds?.length === 0 || filter.family?.length === 0) return []
  const uuids = (ids: string[]) =>
    sql.join(
      ids.map((id) => sql`${id}::uuid`),
      sql`, `,
    )
  const rows = await tx.execute<{
    id: string
    customer_id: string
    customer_name: string
    conversation_id: string | null
    action: ArgosAction
    ref: string
    reason: string
    state: ArgosBriefState
    send_state: ArgosSendState | null
    sent_at: Date | string | null
    written_at: Date | string | null
    deadline_at: Date | string
    created_at: Date | string
    cost_micros: number | string
    decided_by: string | null
    replies: number | string | null
    opted_out: boolean
  }>(sql`
    select b.id, b.customer_id, c.name as customer_name, b.conversation_id, b.action, b.ref,
      b.reason, b.state, b.send_state, b.sent_at, m.created_at as written_at, b.deadline_at,
      b.created_at, b.cost_micros, b.decided_by,
      case when b.sent_at is null then null else (
        select count(*) from conversation_message x
        where x.store_id = b.store_id and x.conversation_id = b.conversation_id
          and x.author = 'cliente' and x.created_at > b.sent_at and x.created_at < b.deadline_at)
      end as replies,
      (b.sent_at is not null and exists (
        select 1 from customer_consent k
        where k.store_id = b.store_id and k.state = 'baja' and k.channel <> 'prueba'
          and (k.conversation_id = b.conversation_id or k.customer_id in (
            select f.id from customer f
            where f.store_id = b.store_id
              and coalesce(f.merged_into, f.id) = coalesce(c.merged_into, c.id)))
          and k.created_at > b.sent_at
          and k.created_at <= b.sent_at + make_interval(days => ${ATTRIBUTION_DAYS}))) as opted_out
    from argos_brief b
    join customer c on c.id = b.customer_id
    left join conversation_message m on m.id = b.message_id
    where b.store_id = ${storeId}
      ${filter.since ? sql`and coalesce(b.sent_at, m.created_at, b.created_at) >= ${filter.since.toISOString()}` : sql``}
      ${filter.briefIds ? sql`and b.id in (${uuids(filter.briefIds)})` : sql``}
      ${filter.family ? sql`and b.customer_id in (${uuids(filter.family)})` : sql``}
    order by coalesce(b.sent_at, m.created_at, b.created_at) desc, b.id
    ${filter.limit ? sql`limit ${filter.limit}` : sql``}`)
  const list = [...rows]
  const sales = await campaignSalesIn(tx, storeId, {
    briefIds: list.filter((r) => r.sent_at).map((r) => r.id),
  })
  // Una venta va con un solo encargo; el encargo puede tener varias, se muestra la primera.
  const saleOf = new Map<string, CampaignSale>()
  for (const sale of sales) if (!saleOf.has(sale.briefId)) saleOf.set(sale.briefId, sale)
  return list.map((r) => {
    const sentAt = r.sent_at ? new Date(r.sent_at) : null
    const replies = r.replies === null ? null : Number(r.replies)
    const sale = saleOf.get(r.id) ?? null
    let result: BriefResult
    if (r.state === "descartado") result = "descartado"
    else if (r.state === "planeado") result = "planeado"
    else if (r.state === "espera_permiso" || r.state === "espera_presupuesto") result = "espera"
    else if (!sentAt) result = r.state === "cerrado" ? "sin_enviar" : "en_cola"
    else if (sale) result = "compro"
    else if (r.opted_out) result = "baja"
    else if ((replies ?? 0) > 0) result = "respondio"
    else result = "sin_respuesta"
    return {
      id: r.id,
      customerId: r.customer_id,
      customerName: r.customer_name,
      conversationId: r.conversation_id,
      action: r.action,
      ref: r.ref,
      reason: r.reason,
      state: r.state,
      sendState: r.send_state,
      sentAt,
      writtenAt: r.written_at ? new Date(r.written_at) : null,
      deadlineAt: new Date(r.deadline_at),
      createdAt: new Date(r.created_at),
      costMicros: Number(r.cost_micros),
      decidedBy: r.decided_by,
      replies,
      optedOut: Boolean(r.opted_out),
      sale,
      result,
    }
  })
}

/* --------------------------------------------------------------- las cifras */

export interface CampaignFigures {
  /** Les llegó el mensaje (enviado). Hoy, sin canal, 0. */
  received: number
  /** Escritos y en cola, esperando la conexión de WhatsApp. */
  queued: number
  responded: number
  /** Conversaron con Sofi: 2 o más mensajes de ella. */
  conversed: number
  /** Clientas que compraron. */
  bought: number
  soldCents: number
  /** Lo que cobra Meta por lo enviado, en millonésimas. */
  costMicros: number
  /** Vendido / costo; null sin costo. */
  returnRatio: number | null
  /** Pidieron la baja dentro de los 7 días del mensaje. */
  optOuts: number
}

/** Las cifras de un grupo de encargos (los de una campaña en las últimas 4 semanas). */
export function figuresOf(outcomes: BriefOutcome[], currency: string): CampaignFigures {
  const sent = outcomes.filter((o) => o.sentAt)
  const buyers = new Set<string>()
  const orders = new Map<string, number>()
  for (const o of sent)
    if (o.sale) {
      buyers.add(o.customerId)
      orders.set(o.sale.orderId, o.sale.totalCents)
    }
  const soldCents = [...orders.values()].reduce((sum, cents) => sum + cents, 0)
  const costMicros = sent.reduce((sum, o) => sum + o.costMicros, 0)
  return {
    received: sent.length,
    queued: outcomes.filter((o) => o.state === "escrito" && !o.sentAt).length,
    responded: sent.filter((o) => (o.replies ?? 0) > 0).length,
    conversed: sent.filter((o) => (o.replies ?? 0) >= 2).length,
    bought: buyers.size,
    soldCents,
    costMicros,
    returnRatio:
      costMicros > 0
        ? Math.round((minorToMicros(soldCents, currency) / costMicros) * 10) / 10
        : null,
    optOuts: sent.filter((o) => o.optedOut).length,
  }
}

/** «Venta de la campaña «…»» de un pedido, con su motivo; null si no salió de una campaña. */
export async function orderCampaignIn(
  tx: Db,
  storeId: string,
  orderId: string,
): Promise<CampaignSale | null> {
  const [sale] = await campaignSalesIn(tx, storeId, { orderIds: [orderId] })
  return sale ?? null
}
