import { accountCopy, cashHandover, cashHandoverPayment, type Db, orderEvent } from "@gestoria/db"
import { and, eq, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { courierNamesIn } from "./couriers.js"
import { dueOn, onBoard } from "./dispatch.js"
import { formatMoney } from "./money.js"
import { backSql } from "./order-steps.js"
import { MISSED_WORDS, type MissedMotive } from "./orders.js"
import { creditsBetweenIn } from "./store-credit.js"
import { inStore, StoreError } from "./stores.js"
import { addDays, startOfDay, storeClockIn } from "./time.js"

/**
 * Caja (entrega 3 del lienzo «gestorIA como odentIA», tableros 4, 6 y 23): la caja del día, sin
 * turnos ni cierres. Lo cobrado por medio, lo que falta cobrar en las entregas del día y el efectivo
 * que trae cada repartidor, que una persona de la tienda recibe con «Recibí». Solo Dueño y
 * Administrador (`caja`), como Reportes: son los totales de dinero de la tienda.
 *
 * Las cifras son las mismas de todo lo demás: lo cobrado es lo confirmado de cada pago (la misma
 * cuenta de Reportes, `collectedBetween`), lo que falta cobrar es el saldo único de cada pedido
 * (`order_balance`) y las entregas del día son las de Despachos. Los pedidos de prueba no cuentan.
 *
 * El efectivo cobrado en la puerta queda a nombre de quien llevaba el pedido (`courier_id` del
 * pago), no de quien tocó el botón; mientras nadie lo recibe, sigue por recibir, aunque sea de otro
 * día. Cada pago entra en un solo «Recibí» (la base lo cuida), con lo que cuadra o la diferencia
 * escrita.
 *
 * El cierre del repartidor (lienzo de Pedidos, tablero 12; decisión 9; dinero): «Recibí S/ … de
 * Jhon» dice lo que cobró en efectivo (lo que tendría que entregar), con POS y con Yape o Plin (que
 * van a la cuenta), lo que le queda por entregar y lo que trae de vuelta (lo que no quiso o no pagó).
 * Si lo que entrega no cuadra, la diferencia (falta o sobra) queda en Caja a su nombre con su motivo
 * escrito, y lo que trae de vuelta pasa a «De vuelta en la tienda». Caja y Despachos leen la misma
 * función (`cashToReceiveIn`) y hacen la misma operación (`receiveCash`).
 */

/** El efectivo: el tipo 10 de UN/CEFACT 4461, cobrado en la puerta. */
export const CASH = sql`p.kind = 'on_delivery' and p.method_type = '10' and p.status = 'confirmed'`

/**
 * Lo cobrado entre dos momentos (sin `to`, hasta ahora): los pagos confirmados, por la hora en que
 * se confirmaron. Es la cifra de «Cobrado hoy» de Inicio y «Cobrado» de Caja, y la de «Vendido y
 * cobrado» de Reportes, que además resta lo que la tienda devolvió (`order_refund`).
 */
export async function collectedBetween(tx: Db, storeId: string, from: Date, to: Date | null) {
  // postgres.js no recibe fechas dentro de `sql`: van como texto ISO.
  const until = to ? sql`and p.reviewed_at < ${to.toISOString()}` : sql``
  const rows = await tx.execute<{
    method: string
    type: string
    cents: string
    orders: string
  }>(sql`
    select p.method_name as method, p.method_type as type,
      coalesce(sum(p.amount_cents), 0) as cents, count(distinct p.order_id) as orders
    from order_payment p join sale_order o on o.id = p.order_id
    where p.store_id = ${storeId} and p.status = 'confirmed' and o.test = false
      and p.reviewed_at >= ${from.toISOString()} ${until}
    group by p.method_name, p.method_type
    order by 3 desc, 1`)
  const byMethod = [...rows].map((row) => ({
    name: row.method,
    typeCode: row.type,
    cents: Number(row.cents),
    orders: Number(row.orders),
  }))
  // Lo que se cobra de un cambio suma, pero el cambio no es otro pedido (tablero 17).
  const [all] = await tx.execute<{ orders: string; payments: string }>(sql`
    select count(distinct p.order_id) filter (where o.exchange_of_id is null) as orders,
      count(*) as payments
    from order_payment p join sale_order o on o.id = p.order_id
    where p.store_id = ${storeId} and p.status = 'confirmed' and o.test = false
      and p.reviewed_at >= ${from.toISOString()} ${until}`)
  return {
    cents: byMethod.reduce((total, one) => total + one.cents, 0),
    orders: Number(all?.orders ?? 0),
    payments: Number(all?.payments ?? 0),
    byMethod,
  }
}

/**
 * Lo que trae cada repartidor (y «En la tienda», sin repartidor: `courierId` null) y nadie recibió
 * todavía: el efectivo cobrado en la puerta, de cualquier día, pago por pago, y lo que vuelve a la
 * tienda porque no lo quiso o no pagó. Con `day` (el día de la tienda que se mira), también lo que
 * cobró ese día con POS y con Yape o Plin, y cuántas entregas le quedan ese día. Es lo que muestran
 * Caja y Despachos con su «Recibí», y la línea de «Te toca».
 */
export async function cashToReceiveIn(
  tx: Db,
  storeId: string,
  day?: { day: string; today: string; timeZone: string },
) {
  const pending = await tx.execute<{
    id: string
    courier_id: string | null
    order_id: string
    code: string
    customer_name: string
    amount_cents: number
    at: string
  }>(sql`
    select p.id, p.courier_id, p.order_id, o.code, o.customer_name, p.amount_cents,
      to_json(p.reviewed_at) #>> '{}' as at
    from order_payment p join sale_order o on o.id = p.order_id
    where p.store_id = ${storeId} and o.test = false and ${CASH}
      and not exists (select 1 from cash_handover_payment h where h.payment_id = p.id)
    order by p.reviewed_at`)
  // Lo que vuelve con quien lo llevaba: no lo quiso o no pagó y todavía no está en la tienda.
  const back = await tx.execute<{
    id: string
    courier_id: string | null
    code: string
    customer_name: string
    reason: string | null
  }>(sql`
    select o.id, o.courier_id, o.code, o.customer_name,
      (select e.detail->>'key' from order_event e where e.order_id = o.id
        and e.action = 'not_delivered' order by e.seq desc limit 1) as reason
    from sale_order o
    where o.store_id = ${storeId} and o.test = false and ${backSql("o")} = 'returning'
    order by o.number`)
  const names = await courierNamesIn(tx, storeId)
  const byCourier = Map.groupBy([...pending], (row) => row.courier_id ?? "")
  // Lo que vuelve sin quien lo llevaba (lo sacaron después): se recibe en «En la tienda».
  const backBy = Map.groupBy([...back], (row) => row.courier_id ?? "")
  const keys = [...new Set([...byCourier.keys(), ...backBy.keys()])]
  const other = day ? await doorTodayIn(tx, storeId, day) : null
  return keys.map((courierId) => {
    const rows = byCourier.get(courierId) ?? []
    const others = other?.get(courierId || null)
    return {
      courierId: courierId || null,
      name: courierId ? (names.get(courierId) ?? "Repartidor") : null,
      /** El efectivo que tendría que entregar: lo cobrado en la puerta y no recibido. */
      cents: rows.reduce((total, row) => total + row.amount_cents, 0),
      payments: rows.map((row) => ({
        id: row.id,
        orderId: row.order_id,
        number: row.code,
        customerName: row.customer_name,
        amountCents: row.amount_cents,
        at: row.at,
      })),
      /** Lo que trae de vuelta: no lo quiso o no pagó. Al recibirlo, queda en la tienda. */
      returning: (backBy.get(courierId) ?? []).map((row) => ({
        orderId: row.id,
        number: row.code,
        customerName: row.customer_name,
        reason: MISSED_WORDS[row.reason as MissedMotive] ?? "No se entregó",
      })),
      /** Lo que cobró ese día con POS y con Yape o Plin (va a la cuenta, no a la caja). */
      posCents: others?.pos ?? 0,
      /** Cuántos cobros con POS de ese día quedaron marcados «Sin foto del voucher». */
      posMissingVoucherCount: others?.posMissingVoucher ?? 0,
      walletCents: others?.wallet ?? 0,
      /** Las entregas que le quedan ese día. */
      left: others?.left ?? 0,
    }
  })
}

/**
 * Lo que cada repartidor cobró un día de la tienda con POS y con Yape o Plin (en la puerta, o la
 * captura que mandó con su cuenta) desde su último «Recibí» de ese día, y lo que le queda por
 * entregar ese día (las filas de Despachos). Así cada cierre dice lo suyo, también el segundo.
 */
async function doorTodayIn(
  tx: Db,
  storeId: string,
  { day, today, timeZone }: { day: string; today: string; timeZone: string },
) {
  const from = startOfDay(timeZone, day).toISOString()
  const to = startOfDay(timeZone, addDays(day, 1)).toISOString()
  const paid = await tx.execute<{
    courier_id: string | null
    pos: string
    pos_missing_voucher: string
    wallet: string
  }>(sql`
    with pays as (
      select coalesce(p.courier_id, c.id) as courier_id, p.amount_cents, p.method_type,
        p.missing_voucher_photo, p.reviewed_at
      from order_payment p join sale_order o on o.id = p.order_id
      left join store_courier c on c.store_id = p.store_id and c.user_id = p.created_by
        and p.kind = 'proof' and o.courier_id = c.id
      where p.store_id = ${storeId} and o.test = false and p.status = 'confirmed'
        and (p.kind = 'on_delivery' or c.id is not null)
        and p.reviewed_at >= ${from} and p.reviewed_at < ${to}
    ), closes as (
      select h.courier_id, max(h.received_at) as at from cash_handover h
      where h.store_id = ${storeId} and h.received_at >= ${from} and h.received_at < ${to}
      group by 1
    )
    select pays.courier_id,
      -- Con POS, el tipo 48 de UN/CEFACT 4461; con Yape o Plin, el 68.
      coalesce(sum(pays.amount_cents) filter (where pays.method_type = '48'), 0) as pos,
      count(*) filter (where pays.method_type = '48' and pays.missing_voucher_photo) as pos_missing_voucher,
      coalesce(sum(pays.amount_cents) filter (where pays.method_type = '68'), 0) as wallet
    from pays left join closes on closes.courier_id is not distinct from pays.courier_id
    where closes.at is null or pays.reviewed_at > closes.at
    group by 1`)
  const left = await tx.execute<{ courier_id: string | null; n: string }>(sql`
    select o.courier_id, count(*) as n from sale_order o
    where o.store_id = ${storeId} and o.test = false and ${dueOn(sql`${day}::date`, today)}
    group by 1`)
  const out = new Map<
    string | null,
    { pos: number; posMissingVoucher: number; wallet: number; left: number }
  >()
  const at = (id: string | null) => {
    const one = out.get(id) ?? { pos: 0, posMissingVoucher: 0, wallet: 0, left: 0 }
    out.set(id, one)
    return one
  }
  for (const row of paid) {
    const one = at(row.courier_id)
    one.pos += Number(row.pos)
    one.posMissingVoucher += Number(row.pos_missing_voucher)
    one.wallet += Number(row.wallet)
  }
  for (const row of left) at(row.courier_id).left += Number(row.n)
  return out
}

export const cashDay = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/, "Elige un día")
  .optional()

export async function cashBox(
  appDb: Db,
  person: Person,
  storeId: string,
  day?: string,
  now = new Date(),
) {
  return inStore(appDb, person, storeId, "cash", async (tx) => {
    const { timeZone, today } = await storeClockIn(tx, storeId, now)
    const chosen = day ?? today
    const from = startOfDay(timeZone, chosen)
    const to = startOfDay(timeZone, addDays(chosen, 1))
    const collected = await collectedBetween(tx, storeId, from, to)
    // Lo que falta cobrar en las entregas del día: las mismas filas de Despachos (`onBoard`), con
    // su saldo. Lo entregado ya no debe nada.
    const [due] = await tx.execute<{ orders: string; cents: string }>(sql`
      select count(*) filter (where b.due_cents > 0) as orders, coalesce(sum(b.due_cents), 0) as cents
      from sale_order o join order_balance b on b.order_id = o.id
      where ${onBoard(storeId, chosen, today, timeZone)} and o.state in ('to_ship', 'on_the_way')`)
    const toReceive = await cashToReceiveIn(tx, storeId, { day: chosen, today, timeZone })
    const names = await courierNamesIn(tx, storeId)
    const received = await tx
      .select({
        id: cashHandover.id,
        courierId: cashHandover.courierId,
        expectedCents: cashHandover.expectedCents,
        receivedCents: cashHandover.receivedCents,
        posCents: cashHandover.posCents,
        walletCents: cashHandover.walletCents,
        note: cashHandover.note,
        receivedByName: accountCopy.name,
        receivedAt: cashHandover.receivedAt,
      })
      .from(cashHandover)
      .leftJoin(accountCopy, eq(accountCopy.userId, cashHandover.receivedBy))
      .where(
        and(
          eq(cashHandover.storeId, storeId),
          sql`${cashHandover.receivedAt} >= ${from.toISOString()} and ${cashHandover.receivedAt} < ${to.toISOString()}`,
        ),
      )
      .orderBy(cashHandover.receivedAt)
    const missingVouchersRows = await tx.execute<{
      id: string
      order_id: string
      code: string
      customer_name: string
      amount_cents: number
      courier_id: string | null
      at: string
    }>(sql`
      select p.id, p.order_id, o.code, o.customer_name, p.amount_cents, p.courier_id,
        to_json(p.reviewed_at) #>> '{}' as at
      from order_payment p join sale_order o on o.id = p.order_id
      where p.store_id = ${storeId} and o.test = false and p.status = 'confirmed'
        and p.missing_voucher_photo = true
        and p.reviewed_at >= ${from.toISOString()} and p.reviewed_at < ${to.toISOString()}
      order by p.reviewed_at desc`)
    return {
      today,
      day: chosen,
      /** Lo cobrado ese día, por medio (lo confirmado, como en Reportes). */
      collected,
      /** Lo que falta cobrar en las entregas de ese día (el saldo de cada pedido). */
      due: { orders: Number(due?.orders ?? 0), cents: Number(due?.cents ?? 0) },
      /**
       * Cobros con el POS de la tienda entregados ese día sin foto del voucher, para revisarlos
       * con el POS (lienzo «Cobros en tres formas»).
       */
      missingVouchers: [...missingVouchersRows].map((row) => ({
        id: row.id,
        orderId: row.order_id,
        number: row.code,
        customerName: row.customer_name,
        amountCents: row.amount_cents,
        courierId: row.courier_id,
        courierName: row.courier_id ? (names.get(row.courier_id) ?? "Repartidor") : null,
        at: row.at,
      })),
      /**
       * Lo que trae cada repartidor y nadie recibió: su efectivo, lo que cobró ese día con POS y con
       * Yape o Plin, lo que le queda y lo que vuelve; «En la tienda» es lo cobrado sin repartidor.
       */
      toReceive,
      /**
       * Lo recibido ese día, con lo que cuadró o la diferencia anotada a su nombre (falta, menos de
       * 0; sobra, más de 0) y lo que trajo de vuelta.
       */
      received: await withReturnedIn(tx, storeId, received, (row) => ({
        ...row,
        courierName: row.courierId ? (names.get(row.courierId) ?? "Repartidor") : null,
        differenceCents: row.receivedCents - row.expectedCents,
      })),
      /**
       * El saldo a favor de tus clientas (dinero de ellas, no de la caja): lo que tienen vigente y lo
       * que se dejó y se usó ese día. No suma ni resta a lo cobrado.
       */
      credits: await creditsBetweenIn(tx, storeId, from, to, now),
    }
  })
}

const cents = z.number().int("Escribe un monto válido").min(0).max(100_000_000)

/**
 * «Recibí» (el cierre del repartidor): los pagos en efectivo y lo que trae de vuelta que se ven en
 * Caja o en Despachos (los que mostró la pantalla, para no recibir lo que no se vio), lo que se
 * recibió y, si no cuadra, por qué, escrito.
 */
export const receiveInput = z
  .object({
    courierId: z.uuid().nullable(),
    paymentIds: z.array(z.uuid()).max(300).default([]),
    /** Lo que trae de vuelta (no lo quiso o no pagó): queda «De vuelta en la tienda». */
    returnIds: z.array(z.uuid()).max(100).default([]),
    /** El día de la caja que se mira: lo cobrado con POS y con Yape o Plin es el de ese día. */
    day: z.iso.date().optional(),
    receivedCents: cents,
    note: z
      .string()
      .trim()
      .max(300, "Máximo 300 caracteres")
      .default("")
      .transform((value) => value || null),
  })
  .refine((input) => input.paymentIds.length + input.returnIds.length > 0, {
    message: "No hay nada por recibir",
    path: ["paymentIds"],
  })

export async function receiveCash(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof receiveInput>,
) {
  return inStore(appDb, person, storeId, "cash", async (tx) => {
    const ids = [...new Set(input.paymentIds)]
    const backIds = [...new Set(input.returnIds)]
    // Se bloquean sus pedidos, no los pagos: la regla de la base solo deja tocar (y bloquear) un
    // pago que espera revisión, y estos ya están confirmados. Si dos personas reciben el mismo
    // efectivo a la vez, la clave de `cash_handover_payment` deja pasar a una (409 a la otra).
    const rows = await tx.execute<{
      id: string
      courier_id: string | null
      amount_cents: number
      taken: boolean
    }>(sql`
      select p.id, p.courier_id, p.amount_cents,
        exists (select 1 from cash_handover_payment h where h.payment_id = p.id) as taken
      from order_payment p join sale_order o on o.id = p.order_id
      where p.store_id = ${storeId} and o.test = false and ${CASH}
        and p.id in (${sql.join(
          ids.length ? ids.map((id) => sql`${id}::uuid`) : [sql`null`],
          sql`, `,
        )})
      for update of o`)
    const found = [...rows]
    if (
      found.length !== ids.length ||
      found.some((row) => row.taken || (row.courier_id ?? null) !== input.courierId)
    )
      throw new StoreError(409, "CASH_CHANGED", "Ese efectivo ya cambió. Recarga para verlo.")
    // Lo que trae de vuelta: se toman sus pedidos y, ya tomados, se mira otra vez que sigan
    // volviendo con él (dos «Recibí» a la vez no lo pasan dos veces a la tienda).
    if (backIds.length > 0) {
      await tx.execute(sql`select o.id from sale_order o
        where o.store_id = ${storeId} and o.id in (${sql.join(
          backIds.map((id) => sql`${id}::uuid`),
          sql`, `,
        )}) for update`)
      const still = await tx.execute<{ id: string }>(sql`
        select o.id from sale_order o
        where o.store_id = ${storeId} and o.test = false
          and o.courier_id is not distinct from ${input.courierId}::uuid
          and ${backSql("o")} = 'returning'
          and o.id in (${sql.join(
            backIds.map((id) => sql`${id}::uuid`),
            sql`, `,
          )})`)
      if ([...still].length !== backIds.length)
        throw new StoreError(
          409,
          "RETURNS_CHANGED",
          "Lo que trae de vuelta ya cambió. Recarga para verlo.",
        )
    }
    const expected = found.reduce((total, row) => total + row.amount_cents, 0)
    const { currency } = (
      await tx.execute<{ currency: string }>(sql`select currency from store where id = ${storeId}`)
    )[0] as { currency: string }
    if (input.receivedCents !== expected && !input.note)
      throw new StoreError(
        400,
        "VALIDATION_ERROR",
        `No cuadra: debía entregar ${formatMoney(expected, currency)}. Escribe qué pasó.`,
        { note: "Escribe por qué no cuadra" },
      )
    if (input.note && input.note.length < 3)
      throw new StoreError(400, "VALIDATION_ERROR", "Escribe por qué no cuadra", {
        note: "Escribe por qué no cuadra",
      })
    // Lo que cobró con POS y con Yape o Plin desde su último «Recibí» de hoy queda con este cierre.
    const { today, timeZone } = await storeClockIn(tx, storeId)
    const day = input.day && input.day < today ? input.day : today
    const other = (await doorTodayIn(tx, storeId, { day, today, timeZone })).get(input.courierId)
    const [handover] = await tx
      .insert(cashHandover)
      .values({
        storeId,
        courierId: input.courierId,
        expectedCents: expected,
        receivedCents: input.receivedCents,
        posCents: other?.pos ?? 0,
        walletCents: other?.wallet ?? 0,
        note: input.receivedCents === expected ? null : input.note,
        receivedBy: person.userId,
      })
      .returning({ id: cashHandover.id })
    if (ids.length > 0)
      await tx
        .insert(cashHandoverPayment)
        .values(ids.map((paymentId) => ({ storeId, handoverId: handover!.id, paymentId })))
    // Lo que trajo de vuelta ya está en la tienda: su historia lo dice, con quién lo trajo.
    const name = input.courierId
      ? ((await courierNamesIn(tx, storeId)).get(input.courierId) ?? "Repartidor")
      : null
    if (backIds.length > 0)
      await tx.insert(orderEvent).values(
        backIds.map((orderId) => ({
          storeId,
          orderId,
          actorUserId: person.userId,
          action: "back_at_store" as const,
          detail: { handoverId: handover!.id, ...(name ? { courier: name } : {}) },
        })),
      )
    return {
      handover: {
        id: handover!.id,
        expectedCents: expected,
        receivedCents: input.receivedCents,
        differenceCents: input.receivedCents - expected,
        posCents: other?.pos ?? 0,
        walletCents: other?.wallet ?? 0,
        returned: backIds.length,
      },
    }
  })
}

/** Cada «Recibí» con lo que volvió a la tienda con él: los pedidos, con su número y su clienta. */
async function withReturnedIn<T extends { id: string }, U>(
  tx: Db,
  storeId: string,
  rows: T[],
  shape: (row: T) => U,
) {
  const back = rows.length
    ? await tx.execute<{ handover: string; id: string; code: string; customer_name: string }>(sql`
      select e.detail->>'handoverId' as handover, o.id, o.code, o.customer_name
      from order_event e join sale_order o on o.id = e.order_id
      where e.store_id = ${storeId} and e.action = 'back_at_store'
        and e.detail->>'handoverId' in (${sql.join(
          rows.map((row) => sql`${row.id}`),
          sql`, `,
        )})
      order by o.number`)
    : []
  const by = Map.groupBy([...back], (row) => row.handover)
  return rows.map((row) => ({
    ...shape(row),
    returned: (by.get(row.id) ?? []).map((one) => ({
      orderId: one.id,
      number: one.code,
      customerName: one.customer_name,
    })),
  }))
}
