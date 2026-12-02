import type { Db } from "@gestoria/db"
import { sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { can, type StoreSeat } from "./permissions.js"
import { allocateCoveredShipping } from "./promotion-profit.js"
import { lastEntryCost } from "./stock.js"
import { inStore, StoreError } from "./stores.js"

/**
 * Lo que dejó cada promoción (lienzo «Crear productos y promociones», tableros 05 y 10; decisiones
 * D25, D26 y D27). Todo en céntimos enteros y en el servidor; la pantalla solo muestra.
 *
 * - Vendido: las líneas pagadas que llevan la `promotion_id` de la promoción. Un pedido está
 *   pagado cuando lo confirmado cubre su total (`order_balance`); los de prueba, los anulados y los
 *   cambios no cuentan, como en Reportes y Caja. Lo vendido de un pedido nunca pasa de lo que se
 *   cobró de él (menos lo devuelto), así que la suma de las promociones no pasa de lo cobrado.
 * - Costo: lo que el pedido copió de cada línea (`unit_cost_cents`, D26). Las líneas de antes de la
 *   copia usan el costo de hoy y se cuentan aparte («costo de hoy»). Si no hay costo, el producto se
 *   dice y «Te quedó» se calcula con lo que sí lo tiene: nunca se inventa.
 * - «Te quedó» = vendido (con costo) − costo − gasto del anuncio (solo si Meta lo da en la moneda de
 *   la tienda) − el envío que cubrió la tienda (la tarifa que no pagó la clienta, del total de la
 *   promoción y no de cada producto). Sin la comisión del cobro: gestorIA todavía no la guarda (D27).
 * - Devuelto, aparte: un pedido devuelto entero sale de lo vendido y de lo que costó; uno devuelto
 *   en parte resta de lo vendido lo que se devolvió, en proporción de sus líneas.
 *
 * Lo vendido es de `reports.view`; el costo y todo lo que deja verlo, de `costs.view`: a quien no lo
 * tiene la API no se lo devuelve.
 */

const n = (value: unknown) => Number(value ?? 0)
const HOUR = 3_600_000
/** Lo que no es de ninguna promoción dentro de un pedido, para repartir lo devuelto en proporción. */
const OTHER = "~other"

type LineRow = {
  promotion_id: string
  order_id: string
  product_id: string
  product_name: string
  quantity: number
  list_unit_cents: number
  unit_cents: number
  unit_cost_cents: number | null
  cost_captured: boolean
  total_cents: number
  delivery_list_cents: number
  delivery_cents: number
  confirmed_cents: number
  refunded_cents: number
  all_cents: string
}

export type PromotionProfit = Awaited<ReturnType<typeof promotionProfitsIn>>[number]

type Cost = { cents: number; today: boolean } | null

/** Lo que costó una línea: lo copiado al pedir, o el costo de hoy si el pedido es de antes. */
async function costOf(
  tx: Db,
  line: { product_id: string; unit_cost_cents: number | null; cost_captured: boolean },
  today: Map<string, number | null>,
): Promise<Cost> {
  if (line.cost_captured)
    return line.unit_cost_cents === null ? null : { cents: line.unit_cost_cents, today: false }
  if (!today.has(line.product_id))
    today.set(line.product_id, await lastEntryCost(tx, line.product_id))
  const now = today.get(line.product_id) ?? null
  return now === null ? null : { cents: now, today: true }
}

/**
 * Lo que dejó cada promoción de la tienda (o las pedidas), con el costo solo si `withCosts`.
 * `tx` ya está dentro de la tienda (`inStore`).
 */
export async function promotionProfitsIn(
  tx: Db,
  storeId: string,
  options: { withCosts: boolean; only?: string[]; now?: Date },
) {
  const [shop] = await tx.execute<{ currency: string }>(
    sql`select currency from store where id = ${storeId}`,
  )
  const currency = shop?.currency ?? "PEN"
  const promotions = await tx.execute<{
    id: string
    name: string
    starts_at: string | Date
    ends_at: string | Date
    ended_at: string | Date | null
  }>(sql`
    select id, name, starts_at, ends_at, ended_at from promotion
    where store_id = ${storeId} order by starts_at desc, id`)
  const lines = await tx.execute<LineRow>(sql`
    select l.promotion_id, l.order_id, l.product_id, l.product_name, l.quantity, l.list_unit_cents,
      l.unit_cents, l.unit_cost_cents, l.cost_captured, o.total_cents, o.delivery_list_cents,
      o.delivery_cents, b.confirmed_cents, b.refunded_cents,
      (select coalesce(sum(a.unit_cents * a.quantity), 0) from sale_order_line a
        where a.order_id = o.id and a.store_id = o.store_id) as all_cents
    from sale_order_line l
    join sale_order o on o.id = l.order_id and o.store_id = l.store_id
    join order_balance b on b.order_id = o.id
    where l.store_id = ${storeId} and l.promotion_id is not null and o.test = false
      and o.state <> 'cancelled' and o.exchange_of_id is null
      and b.confirmed_cents > 0 and b.confirmed_cents >= o.total_cents
    order by o.created_at, l.order_id, l.position`)
  const ads = await tx.execute<{
    promotion_id: string
    spend_cents: number | null
    spend_currency: string | null
  }>(sql`
    select promotion_id, spend_cents, spend_currency from promotion_ad
    where store_id = ${storeId} and spend_cents is not null`)

  const today = new Map<string, number | null>()
  const byOrder = Map.groupBy(lines, (line) => line.order_id)

  type Acc = {
    orders: Set<string>
    units: number
    lineCents: number
    refundCents: number
    cutCents: number
    leftUncollected: number
    returnedOrders: Set<string>
    returnedUnits: number
    returnedCents: number
    costCents: number
    costedSoldCents: number
    costToday: { lines: number; units: number }
    missing: Map<string, string>
    missingUnits: number
    shipping: number
    products: Map<
      string,
      { name: string; units: number; sold: number; cost: number; costed: boolean; missing: boolean }
    >
  }
  const acc = new Map<string, Acc>()
  const of = (id: string): Acc => {
    let one = acc.get(id)
    if (!one) {
      one = {
        orders: new Set(),
        units: 0,
        lineCents: 0,
        refundCents: 0,
        cutCents: 0,
        leftUncollected: 0,
        returnedOrders: new Set(),
        returnedUnits: 0,
        returnedCents: 0,
        costCents: 0,
        costedSoldCents: 0,
        costToday: { lines: 0, units: 0 },
        missing: new Map(),
        missingUnits: 0,
        shipping: 0,
        products: new Map(),
      }
      acc.set(id, one)
    }
    return one
  }

  for (const [orderId, rows] of byOrder) {
    const first = rows[0]!
    const amount = (row: LineRow) => row.unit_cents * row.quantity
    const perPromotion = new Map<string, number>()
    for (const row of rows)
      perPromotion.set(row.promotion_id, (perPromotion.get(row.promotion_id) ?? 0) + amount(row))
    const refunded = first.refunded_cents
    const wholeReturn = refunded > 0 && refunded >= first.total_cents
    if (wholeReturn) {
      const shares = allocateCoveredShipping(refunded, perPromotion)
      for (const promotionId of perPromotion.keys()) {
        const one = of(promotionId)
        one.returnedOrders.add(orderId)
        one.returnedCents += shares.get(promotionId) ?? 0
        one.returnedUnits += rows
          .filter((row) => row.promotion_id === promotionId)
          .reduce((total, row) => total + row.quantity, 0)
      }
      continue
    }
    // Lo devuelto en parte resta en proporción de las líneas del pedido; lo vendido no pasa de lo
    // que quedó cobrado de él.
    const shareMap = new Map(perPromotion)
    const others = n(first.all_cents) - [...perPromotion.values()].reduce((a, b) => a + b, 0)
    if (others > 0) shareMap.set(OTHER, others)
    const refundShares = refunded > 0 ? allocateCoveredShipping(refunded, shareMap) : new Map()
    const net = new Map<string, number>()
    for (const [promotionId, cents] of perPromotion)
      net.set(promotionId, cents - (refundShares.get(promotionId) ?? 0))
    const netPaid = first.confirmed_cents - refunded
    const netSum = [...net.values()].reduce((a, b) => a + b, 0)
    const cut = netSum > netPaid ? allocateCoveredShipping(netSum - netPaid, net) : new Map()
    const kept = new Map<string, number>()
    for (const [promotionId, cents] of net) {
      kept.set(promotionId, cents - (cut.get(promotionId) ?? 0))
      const one = of(promotionId)
      one.refundCents += refundShares.get(promotionId) ?? 0
      one.cutCents += cut.get(promotionId) ?? 0
      one.returnedCents += refundShares.get(promotionId) ?? 0
    }
    // La tarifa del envío que no pagó la clienta, una sola vez entre las promociones del pedido.
    const covered = Math.max(0, first.delivery_list_cents - first.delivery_cents)
    if (covered > 0 && options.withCosts)
      for (const [promotionId, cents] of allocateCoveredShipping(covered, kept))
        of(promotionId).shipping += cents
    for (const row of rows) {
      const one = of(row.promotion_id)
      one.orders.add(orderId)
      one.units += row.quantity
      one.lineCents += amount(row)
      one.leftUncollected += (row.list_unit_cents - row.unit_cents) * row.quantity
      const product = one.products.get(row.product_id) ?? {
        name: row.product_name,
        units: 0,
        sold: 0,
        cost: 0,
        costed: false,
        missing: false,
      }
      product.units += row.quantity
      product.sold += amount(row)
      if (options.withCosts) {
        const cost = await costOf(tx, row, today)
        if (cost) {
          one.costCents += cost.cents * row.quantity
          one.costedSoldCents += amount(row)
          product.cost += cost.cents * row.quantity
          product.costed = true
          if (cost.today) {
            one.costToday.lines += 1
            one.costToday.units += row.quantity
          }
        } else {
          one.missing.set(row.product_id, row.product_name)
          one.missingUnits += row.quantity
          product.missing = true
        }
      }
      one.products.set(row.product_id, product)
    }
  }

  const adsBy = Map.groupBy(ads, (ad) => ad.promotion_id)
  const result = []
  for (const promo of promotions) {
    if (options.only && !options.only.includes(promo.id)) continue
    const one = acc.get(promo.id)
    const soldCents = one ? one.lineCents - one.refundCents - one.cutCents : 0
    const base = {
      promotionId: promo.id,
      name: promo.name,
      startsAt: new Date(promo.starts_at),
      endsAt: new Date(promo.ends_at),
      endedAt: promo.ended_at ? new Date(promo.ended_at) : null,
      sold: { orders: one?.orders.size ?? 0, units: one?.units ?? 0, cents: soldCents },
      /** Σ (precio de lista − precio cobrado) × cantidad: ya está dentro de lo vendido. */
      leftUncollectedCents: one?.leftUncollected ?? 0,
      /** Lo devuelto: aparte, ya restado de lo vendido. */
      returned: {
        orders: one?.returnedOrders.size ?? 0,
        units: one?.returnedUnits ?? 0,
        cents: one?.returnedCents ?? 0,
      },
    }
    if (!options.withCosts) {
      result.push({
        ...base,
        products: [...(one?.products ?? [])].map(([productId, p]) => ({
          productId,
          name: p.name,
          units: p.units,
          soldCents: p.sold,
        })),
        costs: null,
      })
      continue
    }
    const adRows = adsBy.get(promo.id) ?? []
    const spendCents = adRows
      .filter((ad) => ad.spend_currency === currency)
      .reduce((total, ad) => total + n(ad.spend_cents), 0)
    const otherCurrency = [...new Set(adRows.map((ad) => ad.spend_currency))].filter(
      (code): code is string => code !== null && code !== currency,
    )
    const hasCosted = (one?.costedSoldCents ?? 0) > 0 || (one && one.costCents > 0)
    const keptCents = hasCosted
      ? Math.min(one!.costedSoldCents, soldCents) - one!.costCents - spendCents - one!.shipping
      : null
    result.push({
      ...base,
      products: [...(one?.products ?? [])].map(([productId, p]) => ({
        productId,
        name: p.name,
        units: p.units,
        soldCents: p.sold,
        costCents: p.costed ? p.cost : null,
        keptCents: p.costed && !p.missing ? p.sold - p.cost : null,
        /** Lo que queda por unidad, redondeado al céntimo: negativo, está bajo el costo. */
        keptPerUnitCents: p.costed && !p.missing ? Math.round((p.sold - p.cost) / p.units) : null,
        missingCost: p.missing,
      })),
      costs: {
        costCents: one?.costCents ?? 0,
        /** Líneas de pedidos de antes de la copia del costo: usan el costo de hoy. */
        costOfToday: one?.costToday ?? { lines: 0, units: 0 },
        /** Los productos sin costo: no se inventa, y «Te quedó» no los cuenta. */
        missingCost: {
          products: [...(one?.missing ?? [])].map(([productId, name]) => ({ productId, name })),
          units: one?.missingUnits ?? 0,
        },
        adSpend: { cents: spendCents, otherCurrencies: otherCurrency, currency },
        /** «Envío que cubriste (tarifa)»: del total de la promoción, no de cada producto. */
        coveredShippingCents: one?.shipping ?? 0,
        /** gestorIA todavía no guarda lo que cobra la pasarela por cada pago (D27). */
        collectionFeeCents: null as number | null,
        keptCents,
        previousWeek: await previousWeekIn(
          tx,
          storeId,
          promo.id,
          new Date(promo.starts_at),
          comparisonHours(
            new Date(promo.starts_at),
            promo.ended_at ? new Date(promo.ended_at) : new Date(promo.ends_at),
            options.now ?? new Date(),
          ),
          today,
          keptCents,
        ),
      },
    })
  }
  return result
}

/**
 * El largo con que se compara: lo que duró la promoción (o lleva, si sigue), en horas enteras; si pasa
 * de dos días, en días enteros. Una de 1 hora se compara con la hora de antes, no con 7 días.
 */
export function comparisonHours(startsAt: Date, endsAt: Date, now: Date) {
  const upTo =
    now.getTime() > startsAt.getTime()
      ? Math.min(now.getTime(), endsAt.getTime())
      : endsAt.getTime()
  const hours = Math.max(1, Math.ceil((upTo - startsAt.getTime()) / HOUR))
  return hours > 48 ? Math.ceil(hours / 24) * 24 : hours
}

/**
 * Lo de antes sin promoción (tablero 05): los mismos productos, el mismo largo que duró o lleva la
 * promoción justo antes del inicio, con la misma cuenta y al precio que se cobró; sin anuncio ni
 * envío cubierto.
 */
async function previousWeekIn(
  tx: Db,
  storeId: string,
  promotionId: string,
  startsAt: Date,
  hours: number,
  today: Map<string, number | null>,
  keptCents: number | null,
) {
  const from = new Date(startsAt.getTime() - hours * HOUR)
  // Sin promoción de ninguna: las líneas que se vendieron a su precio, no las de otra promoción.
  const rows = await tx.execute<LineRow>(sql`
    select l.promotion_id, l.order_id, l.product_id, l.product_name, l.quantity, l.list_unit_cents,
      l.unit_cents, l.unit_cost_cents, l.cost_captured, o.total_cents, o.delivery_list_cents,
      o.delivery_cents, b.confirmed_cents, b.refunded_cents,
      (select coalesce(sum(a.unit_cents * a.quantity), 0) from sale_order_line a
        where a.order_id = o.id and a.store_id = o.store_id) as all_cents
    from sale_order_line l
    join sale_order o on o.id = l.order_id and o.store_id = l.store_id
    join order_balance b on b.order_id = o.id
    where l.store_id = ${storeId} and o.test = false and o.state <> 'cancelled'
      and o.exchange_of_id is null and b.confirmed_cents > 0 and b.confirmed_cents >= o.total_cents
      and not (b.refunded_cents > 0 and b.refunded_cents >= o.total_cents)
      and l.promotion_id is null
      and o.created_at >= ${from.toISOString()} and o.created_at < ${startsAt.toISOString()}
      and l.product_id in (select product_id from promotion_item where promotion_id = ${promotionId})
    order by o.created_at, l.order_id, l.position`)
  let units = 0
  let soldCents = 0
  let costCents = 0
  let costedSold = 0
  // Lo devuelto en parte resta en proporción de las líneas del pedido, como en lo vendido.
  for (const orderRows of Map.groupBy(rows, (row) => row.order_id).values()) {
    const first = orderRows[0]!
    const refunded = first.refunded_cents
    const own = new Map(orderRows.map((row, i) => [String(i), row.unit_cents * row.quantity]))
    const others = n(first.all_cents) - [...own.values()].reduce((a, b) => a + b, 0)
    const shareMap = new Map(own)
    if (others > 0) shareMap.set(OTHER, others)
    const refundShares = refunded > 0 ? allocateCoveredShipping(refunded, shareMap) : new Map()
    for (const [i, row] of orderRows.entries()) {
      const amount = row.unit_cents * row.quantity
      const net = amount - (refundShares.get(String(i)) ?? 0)
      units += row.quantity
      soldCents += net
      const cost = await costOf(tx, row, today)
      if (cost) {
        costCents += cost.cents * row.quantity
        costedSold += net
      }
    }
  }
  const previous = costedSold > 0 ? costedSold - costCents : null
  return {
    from: from,
    to: startsAt,
    /** Cuántas horas antes del inicio se comparan (las que duró o lleva la promoción). */
    hours,
    units,
    soldCents,
    keptCents: previous,
    /** Cuánto más (o menos) dejó la promoción que la semana anterior; null si falta una de las dos. */
    differenceCents: previous !== null && keptCents !== null ? keptCents - previous : null,
  }
}

/** La lista de promociones con lo que dejó cada una (Reportes › Promociones). */
export async function promotionProfits(appDb: Db, person: Person, storeId: string) {
  return inStore(appDb, person, storeId, "reports.view", async (tx, role) => ({
    promotions: await promotionProfitsIn(tx, storeId, { withCosts: can(role, "costs.view") }),
  }))
}

/** Lo que dejó una promoción, con su detalle por producto. */
export async function promotionProfit(
  appDb: Db,
  person: Person,
  storeId: string,
  promotionId: string,
) {
  if (!z.uuid().safeParse(promotionId).success)
    throw new StoreError(404, "NOT_FOUND", "No encontramos esa promoción")
  return inStore(appDb, person, storeId, "reports.view", async (tx, role: StoreSeat) => {
    const [found] = await promotionProfitsIn(tx, storeId, {
      withCosts: can(role, "costs.view"),
      only: [promotionId],
    })
    if (!found) throw new StoreError(404, "NOT_FOUND", "No encontramos esa promoción")
    return { promotion: found }
  })
}
