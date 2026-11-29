import { customerCredit, type Db, orderRefund, saleOrder } from "@gestoria/db"
import { and, asc, eq, gte, inArray, isNotNull, ne, type SQL, sql } from "drizzle-orm"
import { balanceIn } from "./balance.js"
import { familyIn } from "./customer-profile.js"
import { shownCustomerId } from "./customers.js"
import { formatMoney } from "./money.js"
import { pad } from "./orders.js"

/**
 * El saldo a favor de una clienta (lienzo de Pedidos, tablero 10; dinero). Es dinero de ella: lo que
 * le sobró de un cambio que costó menos o de una devolución, si lo eligió (o lo dice la política).
 *
 * - Se deja al revisar lo que volvió (`leaveCreditIn`): queda en su ficha y, en el pedido del cambio,
 *   como lo devuelto («Saldo a favor»), así el saldo único dice que ya no sobra nada.
 * - Se usa solo en su próxima compra (`creditForOrderIn`, en `createOrderIn`): se descuenta del
 *   total, como lo que vuelve de un cambio. La base no deja usar más de lo que queda, ni uno vencido
 *   ni de otra clienta (`0092_reglas_cambios_y_devoluciones.sql`).
 * - Si la política dice que vence, vence: lo que quedaba deja de usarse. Lo usado en un pedido
 *   anulado vuelve a ser de ella.
 *
 * No es dinero que entra ni que sale de la caja: Caja y Reportes cuentan solo el dinero (lo cobrado y
 * lo devuelto por un medio); el saldo a favor va aparte, con sus movimientos.
 */

/** El nombre con que queda lo devuelto como saldo a favor: «Devuelto · Saldo a favor». */
const CREDIT_METHOD = "Saldo a favor"

export interface CreditRow {
  id: string
  amountCents: number
  /** Lo que queda: el monto menos lo usado en pedidos que no se anularon (0 si venció). */
  leftCents: number
  usedCents: number
  expiresAt: Date | null
  expired: boolean
  createdAt: Date
  /** El pedido del cambio o de la devolución del que salió. */
  fromOrder: { id: string; number: string }
}

/** Lo usado de un saldo (`c`, el alias de `customer_credit`): en pedidos que no se anularon. */
const usedSql = (c: SQL | string) =>
  sql`coalesce((select sum(o.credit_cents) from sale_order o
    where o.credit_id = ${typeof c === "string" ? sql.raw(c) : c} and o.state <> 'cancelled'), 0)`

/**
 * Los saldos a favor de una clienta (de su ficha y de las fichas unidas a ella). Con `family`, las
 * fichas que ya se tienen (la ficha de la clienta las carga); si no, se buscan.
 */
export async function creditsOfIn(
  tx: Db,
  storeId: string,
  customerId: string,
  now = new Date(),
  family?: string[],
): Promise<CreditRow[]> {
  if (!family) {
    const root = await shownCustomerId(tx, customerId)
    if (!root) return []
    family = await familyIn(tx, storeId, root)
  }
  const rows = await tx
    .select({
      id: customerCredit.id,
      amountCents: customerCredit.amountCents,
      expiresAt: customerCredit.expiresAt,
      createdAt: customerCredit.createdAt,
      orderId: customerCredit.orderId,
      number: saleOrder.number,
      used: sql<number>`${usedSql(sql`${customerCredit.id}`)}::int`,
    })
    .from(customerCredit)
    .innerJoin(saleOrder, eq(saleOrder.id, customerCredit.orderId))
    .where(and(eq(customerCredit.storeId, storeId), inArray(customerCredit.customerId, family)))
    .orderBy(asc(customerCredit.createdAt))
  return rows.map((row) => {
    const expired = row.expiresAt !== null && row.expiresAt.getTime() <= now.getTime()
    const used = Number(row.used)
    return {
      id: row.id,
      amountCents: row.amountCents,
      usedCents: used,
      leftCents: expired ? 0 : Math.max(row.amountCents - used, 0),
      expiresAt: row.expiresAt,
      expired,
      createdAt: row.createdAt,
      fromOrder: { id: row.orderId, number: pad(row.number) },
    }
  })
}

/** Lo que tiene a favor ahora, sumado: lo que sale en su ficha. */
export function creditLeft(credits: CreditRow[]): number {
  return credits.reduce((total, c) => total + c.leftCents, 0)
}

/**
 * El saldo a favor que usa su próxima compra: el que vence primero (y, si no vencen, el más viejo),
 * con lo que le queda. Un pedido usa uno solo; lo que no alcanza queda para la siguiente. Null si no
 * tiene nada vigente.
 */
export async function creditForOrderIn(
  tx: Db,
  storeId: string,
  customerId: string,
  now = new Date(),
): Promise<{ id: string; leftCents: number } | null> {
  const root = await shownCustomerId(tx, customerId)
  if (!root) return null
  // Un pedido a la vez por clienta: el segundo espera y lee lo que el primero ya usó (la base igual
  // no deja usar más de lo que queda).
  await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`saldo:${root}`}, 0))`)
  const family = await familyIn(tx, storeId, root)
  const usable = (await creditsOfIn(tx, storeId, root, now, family)).filter((c) => c.leftCents > 0)
  usable.sort(
    (a, b) =>
      (a.expiresAt?.getTime() ?? Number.POSITIVE_INFINITY) -
        (b.expiresAt?.getTime() ?? Number.POSITIVE_INFINITY) ||
      a.createdAt.getTime() - b.createdAt.getTime(),
  )
  const first = usable[0]
  return first ? { id: first.id, leftCents: first.leftCents } : null
}

/**
 * Deja lo que sobra del pedido de un cambio o de una devolución como saldo a favor de la clienta
 * (dinero): lo que dice el saldo único (`order_balance`, lo que sobra), con su vencimiento según la
 * política. Queda en su ficha y, en el pedido del cambio, como lo devuelto. Una vez por caso (la base
 * no deja un segundo). Devuelve lo que dejó (0 si no sobraba nada o no tiene ficha) y hasta cuándo vale.
 */
export async function leaveCreditIn(
  tx: Db,
  storeId: string,
  actor: string,
  input: {
    caseId: string
    exchange: { id: string; totalCents: number }
    customerId: string | null
    months: number | null
  },
  now = new Date(),
): Promise<{ cents: number; expiresAt: Date | null }> {
  const none = { cents: 0, expiresAt: null }
  if (!input.customerId) return none
  const root = await shownCustomerId(tx, input.customerId)
  if (!root) return none
  const { overCents } = await balanceIn(tx, input.exchange)
  if (overCents <= 0) return none
  const expiresAt = creditExpiry(now, input.months)
  const [credit] = await tx
    .insert(customerCredit)
    .values({
      storeId,
      customerId: root,
      caseId: input.caseId,
      orderId: input.exchange.id,
      amountCents: overCents,
      expiresAt,
      createdBy: actor,
    })
    .returning({ id: customerCredit.id })
  await tx.insert(orderRefund).values({
    storeId,
    orderId: input.exchange.id,
    amountCents: overCents,
    methodName: CREDIT_METHOD,
    methodType: "1",
    creditId: credit!.id,
    createdBy: actor,
  })
  return { cents: overCents, expiresAt }
}

/** Hasta cuándo vale un saldo a favor que se deja ahora (null: no vence). */
export const creditExpiry = (now: Date, months: number | null) =>
  months ? addMonths(now, months) : null

/** El mismo día del mes, tantos meses después (el último del mes si ese día no existe). */
function addMonths(at: Date, months: number): Date {
  const next = new Date(at)
  const day = next.getUTCDate()
  next.setUTCDate(1)
  next.setUTCMonth(next.getUTCMonth() + months)
  const last = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate()
  next.setUTCDate(Math.min(day, last))
  return next
}

/**
 * El saldo a favor de las clientas en Caja: lo que tienen vigente y lo que pasó entre dos momentos
 * (lo que se dejó y lo que se usó). No es dinero de la caja: va aparte de lo cobrado.
 */
export async function creditsBetweenIn(
  tx: Db,
  storeId: string,
  from: Date,
  to: Date | null,
  now = new Date(),
) {
  const until = (column: typeof customerCredit.createdAt | typeof saleOrder.createdAt) =>
    to ? sql`${column} < ${to.toISOString()}` : sql`true`
  // Tres lecturas que no dependen una de otra: van juntas.
  const [left, given, used] = await Promise.all([
    tx.execute<{ cents: string }>(sql`
      select coalesce(sum(greatest(c.amount_cents - ${usedSql("c.id")}, 0)), 0) as cents
      from customer_credit c
      where c.store_id = ${storeId} and (c.expires_at is null or c.expires_at > ${now.toISOString()})`),
    tx
      .select({
        cents: customerCredit.amountCents,
        at: customerCredit.createdAt,
        number: saleOrder.number,
        customer: saleOrder.customerName,
      })
      .from(customerCredit)
      .innerJoin(saleOrder, eq(saleOrder.id, customerCredit.orderId))
      .where(
        and(
          eq(customerCredit.storeId, storeId),
          gte(customerCredit.createdAt, from),
          until(customerCredit.createdAt),
        ),
      )
      .orderBy(asc(customerCredit.createdAt)),
    tx
      .select({
        cents: saleOrder.creditCents,
        at: saleOrder.createdAt,
        number: saleOrder.number,
        customer: saleOrder.customerName,
      })
      .from(saleOrder)
      .where(
        and(
          eq(saleOrder.storeId, storeId),
          // Con su saldo (el índice parcial de `credit_id`): lo que pagó con saldo a favor.
          isNotNull(saleOrder.creditId),
          ne(saleOrder.state, "cancelled"),
          gte(saleOrder.createdAt, from),
          until(saleOrder.createdAt),
        ),
      )
      .orderBy(asc(saleOrder.createdAt)),
  ])
  const left_ = [...left][0]
  return {
    /** Lo que tienen a favor tus clientas ahora, sin lo vencido. */
    leftCents: Number(left_?.cents ?? 0),
    movements: [
      ...given.map((g) => ({
        kind: "dejado" as const,
        cents: g.cents,
        at: g.at,
        number: pad(g.number),
        customer: g.customer,
      })),
      ...used.map((u) => ({
        kind: "usado" as const,
        cents: u.cents,
        at: u.at,
        number: pad(u.number),
        customer: u.customer,
      })),
    ].sort((a, b) => a.at.getTime() - b.at.getTime()),
  }
}

/** «Tienes S/ 30 a favor: se descuenta solo en tu próxima compra (vale hasta el 28 de mayo).» */
export function creditWords(
  cents: number,
  expiresAt: Date | null,
  currency: string,
  timeZone: string,
) {
  const until = expiresAt
    ? ` (vale hasta el ${new Intl.DateTimeFormat("es-PE", { timeZone, day: "numeric", month: "long" }).format(expiresAt)})`
    : ""
  return `Tienes ${formatMoney(cents, currency)} a favor: se descuenta solo en tu próxima compra${until}.`
}
