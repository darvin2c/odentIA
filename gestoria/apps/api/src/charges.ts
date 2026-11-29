import {
  accountCopy,
  type Db,
  type FailedTrip,
  orderCharge,
  orderChargeWaiver,
  orderEvent,
  store,
} from "@gestoria/db"
import { and, asc, eq, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"

/**
 * El cargo del viaje que no se entregó (lienzo de Pedidos, tablero 12; decisión 8; dinero). Si la
 * regla de la tienda (`store.failed_trip`, la de Entregas y de Configuración › Cobros) dice que el
 * viaje lo paga la clienta, «No se entregó» deja un cargo en el pedido (`order_charge`): el precio
 * del envío de ese viaje, sin lo que se le haya rebajado. Entra al saldo único (`order_balance`):
 * falta cobrarlo y se cobra si lo quiere otro día, en la puerta o con su link. Si el pedido se anula,
 * no se cobra.
 *
 * No es venta: no va en el total del pedido (el 1 % sale del total de cada venta completada), ni en
 * «Vendido y cobrado» de Reportes (`tripChargesCollectedIn`). Sí es dinero que entra: Caja e Inicio
 * lo cuentan como cobrado.
 *
 * Solo en reparto propio (por agencia el envío es otro, y en un recojo no hay viaje), y no en el
 * pedido de un cambio o una devolución, cuyo envío dice su política.
 *
 * Quien confirma pagos puede perdonarlo con su motivo escrito («Perdonar el cargo», `waiveCharge` de
 * `pedidos.ts`): el cargo queda y su anulación también (`order_charge_waiver`); el saldo único deja de
 * sumarlo.
 */
export async function tripChargeOf(
  tx: Db,
  order: {
    id: string
    storeId: string
    deliveryType: string
    deliveryListCents: number
    exchangeOfId: string | null
  },
): Promise<number> {
  if (
    order.deliveryType !== "DeliveryModeOwnFleet" ||
    order.exchangeOfId !== null ||
    order.deliveryListCents <= 0
  )
    return 0
  const [shop] = await tx
    .select({ failedTrip: store.failedTrip })
    .from(store)
    .where(eq(store.id, order.storeId))
  const rule = shop?.failedTrip ?? "primera_tienda"
  if (rule === "tienda") return 0
  if (rule === "primera_tienda") {
    // La primera vez que este pedido no se entrega, el viaje lo asume la tienda. El mismo viaje
    // anotado otra vez (`repite`) no cuenta.
    const [before] = await tx
      .select({ n: sql<number>`count(*)::int` })
      .from(orderEvent)
      .where(
        and(
          eq(orderEvent.orderId, order.id),
          eq(orderEvent.action, "no_entregado"),
          sql`not (${orderEvent.detail} ? 'repite')`,
        ),
      )
    if (Number(before?.n ?? 0) === 0) return 0
  }
  return order.deliveryListCents
}

/**
 * Lo que dice «No se entregó» antes de confirmar sobre el viaje: la regla de la tienda y si es la
 * primera vez que este pedido no se entrega (cuenta como `tripChargeOf`: el mismo viaje anotado otra
 * vez no es otro).
 */
export async function tripNoteIn(tx: Db, order: { id: string; storeId: string }) {
  const [shop] = await tx
    .select({ failedTrip: store.failedTrip })
    .from(store)
    .where(eq(store.id, order.storeId))
  const [before] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(orderEvent)
    .where(
      and(
        eq(orderEvent.orderId, order.id),
        eq(orderEvent.action, "no_entregado"),
        sql`not (${orderEvent.detail} ? 'repite')`,
      ),
    )
  const n = Number(before?.n ?? 0)
  const times =
    n === 0
      ? "Es la primera vez que este pedido no se entrega."
      : `Este pedido ya no se entregó ${n === 1 ? "1 vez" : `${n} veces`}.`
  return `${times} ${FAILED_TRIP_NOTE[shop?.failedTrip ?? "primera_tienda"]}`
}

/** La regla de la tienda si la clienta no está, dicha a quien anota «No se entregó». */
const FAILED_TRIP_NOTE: Record<FailedTrip, string> = {
  primera_tienda:
    "La regla de la tienda: la primera vez la tienda asume el viaje; el siguiente lo paga la clienta.",
  clienta: "La regla de la tienda: cada viaje que se repite lo paga la clienta.",
  tienda: "La regla de la tienda: la tienda asume siempre el viaje que se repite.",
}

/** Deja el cargo del viaje con su «No se entregó», a nombre de quien lo anota. */
export async function addTripChargeIn(
  tx: Db,
  order: { id: string; storeId: string },
  eventId: string,
  amountCents: number,
  actorUserId: string,
) {
  if (amountCents <= 0) return
  await tx.insert(orderCharge).values({
    storeId: order.storeId,
    orderId: order.id,
    kind: "viaje",
    amountCents,
    eventId,
    createdBy: actorUserId,
  })
}

/**
 * Los cargos de un pedido, con quién los dejó: «El viaje que no se entregó · S/ 10». Uno perdonado
 * trae su anulación: quién, cuándo y por qué.
 */
export async function chargesOfIn(tx: Db, orderId: string) {
  const waivedBy = alias(accountCopy, "waived_by")
  const rows = await tx
    .select({
      id: orderCharge.id,
      eventId: orderCharge.eventId,
      kind: orderCharge.kind,
      amountCents: orderCharge.amountCents,
      createdAt: orderCharge.createdAt,
      createdByName: accountCopy.name,
      waivedAt: orderChargeWaiver.createdAt,
      waivedReason: orderChargeWaiver.reason,
      waivedByName: waivedBy.name,
    })
    .from(orderCharge)
    .leftJoin(accountCopy, eq(accountCopy.userId, orderCharge.createdBy))
    .leftJoin(orderChargeWaiver, eq(orderChargeWaiver.chargeId, orderCharge.id))
    .leftJoin(waivedBy, eq(waivedBy.userId, orderChargeWaiver.createdBy))
    .where(eq(orderCharge.orderId, orderId))
    .orderBy(asc(orderCharge.createdAt))
  return rows.map(({ waivedAt, waivedReason, waivedByName, ...charge }) => ({
    /** El «No se entregó» que lo dejó (`eventId`), para decir el cargo de ese viaje. */
    ...charge,
    /** Perdonado: ya no se cobra (el cargo queda en el pedido). */
    waived: waivedAt
      ? { at: waivedAt, reason: waivedReason ?? "", byName: waivedByName ?? null }
      : null,
  }))
}

/**
 * Cuáles cargos ya están pagados, todo o en parte (dinero): lo confirmado que pasa del total del
 * pedido cubre sus cargos vigentes en el orden en que se dejaron. Uno pagado no se perdona: eso es
 * devolver lo pagado.
 */
export function paidChargesOf<T extends { amountCents: number; waived: unknown }>(
  charges: T[],
  balance: { confirmedCents: number; refundedCents: number },
  totalCents: number,
): (T & { paid: boolean })[] {
  let left = Math.max(0, balance.confirmedCents - balance.refundedCents - totalCents)
  return charges.map((charge) => {
    if (charge.waived) return { ...charge, paid: false }
    const paid = left > 0
    left = Math.max(0, left - charge.amountCents)
    return { ...charge, paid }
  })
}

/**
 * «Perdonar el cargo» (dinero): su anulación con el motivo escrito, a nombre de quien perdona, y su
 * línea «cargo_perdonado» en la historia. El cargo no se toca.
 */
export async function waiveChargeIn(
  tx: Db,
  order: { id: string; storeId: string },
  charge: { id: string; amountCents: number },
  reason: string,
  actorUserId: string,
) {
  const [event] = await tx
    .insert(orderEvent)
    .values({
      storeId: order.storeId,
      orderId: order.id,
      actorUserId,
      action: "cargo_perdonado",
      detail: { cargo: charge.amountCents, motivo: reason },
    })
    .returning({ id: orderEvent.id })
  await tx.insert(orderChargeWaiver).values({
    chargeId: charge.id,
    storeId: order.storeId,
    orderId: order.id,
    reason,
    eventId: event!.id,
    createdBy: actorUserId,
  })
}

/**
 * Lo cobrado por viajes que no se entregaron entre dos momentos (sin `to`, hasta ahora): de lo que
 * se pagó de un pedido con cargos, la parte que pasa de su total y llega hasta sus cargos, pago por
 * pago en el orden en que se confirmaron. Es dinero que entró, pero no venta: Reportes lo resta de
 * «Vendido y cobrado». Los cargos son los del saldo único (`order_balance.charges_cents`: sin los
 * perdonados, y 0 en un anulado); los de prueba no cuentan.
 */
export async function tripChargesCollectedIn(
  tx: Db,
  storeId: string,
  from: Date,
  to: Date | null,
): Promise<number> {
  const until = to ? sql`and x.reviewed_at < ${to.toISOString()}` : sql``
  const [row] = (await tx.execute<{ cents: string }>(sql`
    select coalesce(sum(greatest(0,
      least(x.cum, x.total + x.charges) - greatest(x.cum - x.amount, x.total))), 0) as cents
    from (
      select p.amount_cents as amount, p.reviewed_at, o.total_cents as total,
        b.charges_cents as charges,
        sum(p.amount_cents) over (partition by p.order_id order by p.reviewed_at, p.id) as cum
      from order_payment p join sale_order o on o.id = p.order_id
        join order_balance b on b.order_id = o.id
      where p.store_id = ${storeId} and p.status = 'confirmado' and o.test = false
        and b.charges_cents > 0
    ) x
    where x.reviewed_at >= ${from.toISOString()} ${until}`)) as { cents: string }[]
  return Number(row?.cents ?? 0)
}
