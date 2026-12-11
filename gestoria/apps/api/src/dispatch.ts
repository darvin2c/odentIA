import {
  courierAbsence,
  type Db,
  type DeliveryType,
  type OrderState,
  orderEvent,
  orderPayment,
  type PaymentCollection,
  returnCase,
  saleOrderLine,
  saleOrderReturn,
} from "@gestoria/db"
import { and, asc, eq, inArray, type SQL, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { usualCourierIn } from "./automations.js"
import { balancesIn, unpaidBalance } from "./balance.js"
import { cashToReceiveIn } from "./cash.js"
import {
  absentIn,
  activeCouriersIn,
  holidaysIn,
  loadSql,
  openDayFrom,
  placesIn,
  type SlotRange,
  slotKey,
} from "./courier-availability.js"
import { courierNamesIn, slotLabel, storeSlotsIn } from "./couriers.js"
import { type ToDoItem, toDoIn } from "./home.js"
import { changeOf, doorCentsOf } from "./on-delivery.js"
import {
  backSql,
  CHARGE_OPTIONS,
  type ChargeOption,
  chargeSql,
  courierSql,
  missedSql,
  missingOf,
  ORDER_STEPS,
  type OrderStep,
  type StepNext,
  searchSql,
  stepSql,
  zoneSql,
} from "./order-steps.js"
import {
  dayText,
  firstPhotosIn,
  lineName,
  NOT_SHIPPED,
  noticeText,
  rescheduleIn,
  slotOf,
  storeRow,
} from "./orders.js"
import { can } from "./permissions.js"
import { inStore, StoreError } from "./stores.js"
import { addDays, storeClockIn, weekdayOf } from "./time.js"

/**
 * Despachos (lienzo de Despachos, «hecho para el dedo»; antes, la entrega 3 del lienzo «gestorIA
 * como odentIA»): qué sale cada día de la semana, en qué etapa va y quién lo lleva. Es una vista:
 * lo que se hace con cada entrega son las operaciones del pedido (`orders.ts`), en el cajón común
 * de la pantalla, las mismas de Pedidos.
 *
 * - Los días son los de la tienda (`time.ts`). Hoy trae también lo atrasado y lo que no tiene día:
 *   nada que todavía no salió se pierde de vista. Lo que espera su pago sale en su día, con su
 *   etapa, para verlo venir.
 * - La etapa es el paso de Pedidos (`stepSql`) y los filtros (Repartidor, Cobro y Zona, y la etapa
 *   como tira) son las mismas definiciones de `order-steps.ts`, contadas aquí con lo demás puesto.
 * - Lo que toca a quien mira es «Te toca» (`toDoIn`, de Inicio); lo que sigue solo, «Lo que falta»
 *   del pedido (`missingOf`). La pantalla no lo calcula.
 * - «Cobrar» es el saldo único del pedido (`order_balance`). Los pedidos de prueba no salen.
 * - El feriado, el cupo de cada repartidor y quién no viene salen de `courier-availability.ts`, los mismos que
 *   mira la asignación sola de gestorIA.
 */

/** Un día que existe («2026-02-30» no): si no, Postgres no lo lee y sería un 500. */
const dateOnly = z.iso.date("Elige un día")

/** Lo que pide la pantalla: el día (o su semana) y los filtros, como en la dirección. */
export const boardQuery = z.object({
  day: dateOnly.optional(),
  view: z.enum(["day", "week"]).optional(),
  /** Un repartidor (su id), «agencia» o «sin». */
  courier: z.union([z.uuid(), z.enum(["agency", "none"])]).optional(),
  charge: z.enum(CHARGE_OPTIONS).optional(),
  /** La zona del reparto, por su nombre. */
  zone: z.string().trim().min(1).max(80).optional(),
  /** La etapa: la tira de arriba del día. */
  step: z.enum(ORDER_STEPS).optional(),
  /** El número, el nombre o el teléfono de la clienta. */
  q: z.string().trim().max(60).optional(),
})
export type BoardQuery = z.infer<typeof boardQuery>

/** El lunes de la semana de un día (ISO 8601: la semana empieza el lunes). */
export const mondayOf = (day: string) => addDays(day, -weekdayOf(day))

/**
 * Lo que todavía sale ese día: el suyo y, hoy, también lo atrasado y lo que no tiene día. «Sale
 * hoy» de Inicio cuenta con este mismo filtro lo que Despachos muestra hoy. Lo que no quiso o no
 * pagó y vuelve a la tienda no sale: se ve el día en que no se entregó, y después espera que una
 * persona lo pase a otro día (`backSql`).
 */
export const dueOn = (day: SQL, today: string) => sql`(o.state in ('to_ship', 'on_the_way') and (
  o.deliver_on = ${day}
  or (${day} = ${today}::date and (o.deliver_on < ${day} or o.deliver_on is null)))
  and ${backSql("o")} is null)`

/** Pasó ese día, en la hora de la tienda (la novedad `action` de la historia del pedido). */
const happenedOn = (action: string, day: SQL, timeZone: string) => sql`exists (
  select 1 from order_event e where e.order_id = o.id and e.action = ${action}
    and e.created_at >= (${day})::timestamp at time zone ${timeZone}
    and e.created_at < ((${day}) + 1)::timestamp at time zone ${timeZone})`

/**
 * Las entregas de un día (`day`, una expresión de fecha): lo que todavía sale ese día, lo que
 * espera su pago para salir ese día (o ya debía salir, mirando hoy), lo entregado ese día y lo que
 * ese día no se entregó (menos lo que después se anuló).
 */
export const onBoardAt = (storeId: string, day: SQL, today: string, timeZone: string) => sql`(
  o.store_id = ${storeId} and o.test = false and o.state <> 'cancelled' and (
    ${dueOn(day, today)}
    or (o.state in ('to_pay', 'to_confirm') and ${day} >= ${today}::date and (
      o.deliver_on = ${day} or (${day} = ${today}::date and o.deliver_on < ${today}::date)))
    or (o.state = 'delivered' and ${happenedOn("delivered", day, timeZone)})
    or ${happenedOn("not_delivered", day, timeZone)}))`

/**
 * Lo que puede salir en el tablero de esos días (`cand`, el alias de una consulta `with`): lo que
 * todavía no se entrega y lo que se entregó o no se entregó en el rango. Solo acota las filas que
 * se miran, una vez: quién sale cada día lo sigue diciendo `onBoardAt`.
 */
function candidatesSql(storeId: string, from: string, to: string, timeZone: string): SQL {
  return sql`cand as materialized (
    select o.* from sale_order o
    where o.store_id = ${storeId} and o.test = false and o.state <> 'cancelled' and (
      o.state in ('to_pay', 'to_confirm', 'to_ship', 'on_the_way')
      or exists (select 1 from order_event e where e.order_id = o.id
        and e.action in ('delivered', 'not_delivered')
        and e.created_at >= (${from}::date)::timestamp at time zone ${timeZone}
        and e.created_at < (${to}::date + 1)::timestamp at time zone ${timeZone})))`
}

/**
 * Las entregas que salen en el tablero de un día. Caja suma «Cobrar» con este mismo filtro (solo
 * lo que sale o va en camino): las dos dicen lo mismo.
 */
export const onBoard = (storeId: string, day: string, today: string, timeZone: string) =>
  onBoardAt(storeId, sql`${day}::date`, today, timeZone)

/** Los filtros que se cuentan por opción, cada uno con su expresión sobre `o`. */
type Facet = "courier" | "charge" | "zone" | "step"
const FACETS: Facet[] = ["courier", "charge", "zone", "step"]

function facetSql(facet: Facet, today: string): SQL {
  switch (facet) {
    case "courier":
      return courierSql("o")
    case "charge":
      return chargeSql("o")
    case "zone":
      return zoneSql("o")
    case "step":
      return stepSql("o", today)
  }
}

interface Row extends Record<string, unknown> {
  board_day: string
  id: string
  number: number
  code: string
  state: OrderState
  step: OrderStep
  customer_name: string
  delivery_name: string
  delivery_type: DeliveryType
  delivery_zone: string | null
  deliver_on: string | null
  slot_start: number | null
  slot_end: number | null
  courier_id: string | null
  agency: string | null
  tracking: string | null
  total_cents: number
  payment_collection: PaymentCollection
  charge: ChargeOption | null
  created_at: string
  held_until: string | null
  link_url: string | null
  link_expires_at: string | null
  packed_at: string | null
  pays_with_cents: number | null
  advance_cents: number
  exchange_of_id: string | null
  trip_cents: number
  last_action: string | null
  missed_detail: Record<string, unknown> | null
  missed_at: string | null
  missed_day: string | null
}

export async function dispatchBoard(
  appDb: Db,
  person: Person,
  storeId: string,
  query: BoardQuery = {},
  now = new Date(),
) {
  return inStore(appDb, person, storeId, "deliveries", async (tx, seat) => {
    const { timeZone, today } = await storeClockIn(tx, storeId, now)
    const day = query.day ?? today
    const view = query.view ?? "day"
    const monday = mondayOf(day)
    const from = view === "week" ? monday : day
    const to = view === "week" ? addDays(monday, 6) : day
    const search = searchSql("o", query.q)
    // Todo lo pedido, menos el filtro que se está contando (así cada opción dice cuántos verías).
    const where = (skip?: Facet) =>
      sql.join(
        [
          search,
          ...FACETS.filter((facet) => facet !== skip && query[facet] !== undefined).map(
            (facet) => sql`${facetSql(facet, today)} = ${query[facet]}`,
          ),
        ],
        sql` and `,
      )
    const range = sql`generate_series(${from}::date, ${to}::date, interval '1 day') as d(day)`
    const board = onBoardAt(storeId, sql`d.day::date`, today, timeZone)
    const cand = candidatesSql(storeId, from, to, timeZone)

    const rows = (await tx.execute<Row>(sql`
      with ${cand}
      select d.day::date::text as board_day, o.id, o.number, o.code, o.state, ${stepSql("o", today)} as step,
        o.customer_name, o.delivery_name, o.delivery_type, o.delivery_zone,
        o.deliver_on::text as deliver_on, o.slot_start, o.slot_end, o.courier_id, o.agency,
        o.tracking, o.total_cents, o.payment_collection, ${chargeSql("o")} as charge,
        to_json(o.created_at) #>> '{}' as created_at, to_json(o.held_until) #>> '{}' as held_until,
        o.link_url, to_json(o.link_expires_at) #>> '{}' as link_expires_at,
        to_json(o.packed_at) #>> '{}' as packed_at,
        o.pays_with_cents, o.advance_cents, o.exchange_of_id,
        -- El viaje que no se entregó y va a su saldo (sin los perdonados): lo dice lo que vuelve.
        (select coalesce(sum(c.amount_cents), 0)::int from order_charge c where c.order_id = o.id
          and not exists (select 1 from order_charge_waiver w where w.charge_id = c.id)) as trip_cents,
        last.action as last_action,
        missed.detail as missed_detail, missed.at as missed_at, missed.day as missed_day
      from ${range}
      join cand o on ${board}
      left join lateral (
        select e.action from order_event e
        where e.order_id = o.id and e.action in ('shipped', 'not_delivered', 'delivered')
        order by e.seq desc limit 1) last on true
      left join lateral (
        select e.detail, to_json(e.created_at) #>> '{}' as at,
          (e.created_at at time zone ${timeZone})::date::text as day
        from order_event e
        where e.order_id = o.id and e.action = 'not_delivered'
        -- La de ese día, si no se entregó ese día; si no, la última.
        order by ((e.created_at at time zone ${timeZone})::date = d.day::date) desc, e.seq desc
        limit 1) missed on true
      where ${where()}
      order by d.day, ${missedSql("o")} desc, o.slot_start nulls last, o.slot_end nulls last,
        o.delivery_zone nulls last, o.number
      limit 600`)) as Row[]

    // Cuántas hay en cada etapa (la tira) y en cada opción de cada filtro, con lo demás puesto.
    const counted = async (facet: Facet) =>
      (await tx.execute<{ value: string | null; n: number }>(sql`
        with ${cand}
        select ${facetSql(facet, today)} as value, count(*)::int as n
        from ${range} join cand o on ${board}
        where ${where(facet)} group by 1`)) as { value: string | null; n: number }[]
    const names = await courierNamesIn(tx, storeId)
    const counts = Object.fromEntries(
      await Promise.all(FACETS.map(async (facet) => [facet, await counted(facet)] as const)),
    ) as Record<Facet, { value: string | null; n: number }[]>
    const countOf = (facet: Facet) => new Map(counts[facet].map((r) => [r.value, Number(r.n)]))
    const reps = countOf("courier")
    const facets = {
      courier: [
        // Cada repartidor que lleva algo de lo que se mira, por agencia y sin repartidor.
        ...counts.courier
          .filter((r) => r.value && r.value !== "agency" && r.value !== "none")
          .map((r) => ({
            value: r.value!,
            label: names.get(r.value!) ?? "Repartidor",
            count: Number(r.n),
          }))
          .sort((a, b) => a.label.localeCompare(b.label, "es")),
        { value: "agency", count: reps.get("agency") ?? 0 },
        { value: "none", count: reps.get("none") ?? 0 },
      ],
      charge: CHARGE_OPTIONS.map((value) => ({ value, count: countOf("charge").get(value) ?? 0 })),
      zone: counts.zone
        .filter((r): r is { value: string; n: number } => Boolean(r.value))
        .map((r) => ({ value: r.value, count: Number(r.n) }))
        .sort((a, b) => a.value.localeCompare(b.value, "es")),
    }
    const steps = Object.fromEntries(counts.step.map((r) => [r.value, Number(r.n)])) as Partial<
      Record<OrderStep, number>
    >

    // La tira de días: tres semanas (la de al lado se ve al deslizar), sin filtros.
    const stripFrom = addDays(monday, -7)
    const stripTo = addDays(monday, 13)
    const counts21 = (await tx.execute<{ day: string; n: number }>(sql`
      with ${candidatesSql(storeId, stripFrom, stripTo, timeZone)}
      select d.day::date::text as day, count(o.id)::int as n
      from generate_series(${stripFrom}::date, ${stripTo}::date, interval '1 day') as d(day)
      left join cand o on ${onBoardAt(storeId, sql`d.day::date`, today, timeZone)}
      group by 1 order by 1`)) as { day: string; n: number }[]
    // Lo que no se entregó cada día (el punto rojo), en una pasada por la historia de esas semanas.
    const missedBy = new Map(
      (
        (await tx.execute<{ day: string; n: number }>(sql`
          select (e.created_at at time zone ${timeZone})::date::text as day,
            count(distinct e.order_id)::int as n
          from order_event e join sale_order o on o.id = e.order_id
          where o.store_id = ${storeId} and o.test = false and o.state <> 'cancelled'
            and e.action = 'not_delivered'
            and e.created_at >= (${stripFrom}::date)::timestamp at time zone ${timeZone}
            and e.created_at < (${stripTo}::date + 1)::timestamp at time zone ${timeZone}
          group by 1`)) as { day: string; n: number }[]
      ).map((row) => [row.day, Number(row.n)]),
    )
    const days = counts21.map((d) => ({ day: d.day, n: d.n, missed: missedBy.get(d.day) ?? 0 }))
    const holidays = await holidaysIn(tx, storeId, stripFrom, stripTo)

    // Lo que toca a quien mira, de «Te toca» (Inicio): un botón por pedido.
    const toDo = (await toDoIn(tx, storeId, seat, today, "pedidos")).filter(
      (item): item is OrderToDo => "orderId" in item,
    )
    const toDoBy = new Map<string, OrderToDo>()
    for (const item of toDo) if (!toDoBy.has(item.orderId)) toDoBy.set(item.orderId, item)

    const ids = [...new Set(rows.map((row) => row.id))]
    const balances = await balancesIn(tx, ids)
    const lines = ids.length
      ? await tx
          .select({
            orderId: saleOrderLine.orderId,
            productId: saleOrderLine.productId,
            productName: saleOrderLine.productName,
            variantName: saleOrderLine.variantName,
            quantity: saleOrderLine.quantity,
            gift: saleOrderLine.gift,
          })
          .from(saleOrderLine)
          .where(inArray(saleOrderLine.orderId, ids))
          .orderBy(asc(saleOrderLine.position))
      : []
    const linesBy = Map.groupBy(lines, (line) => line.orderId)
    // Un recojo lo hace quien reparte (no la agencia ni la clienta en la tienda).
    const pickups = await pickupsIn(tx, [
      ...new Set(
        rows
          .filter((row) => row.exchange_of_id && row.delivery_type === "DeliveryModeOwnFleet")
          .map((row) => row.id),
      ),
    ])
    // La foto de lo que lleva y, si solo recoge (una devolución), la de lo que recoge.
    const photoBy = await firstPhotosIn(tx, storeId, [
      ...new Set([
        ...lines.map((line) => line.productId),
        ...[...pickups.values()].map((p) => p.productId),
      ]),
    ])
    const missing = await boardMissingIn(tx, storeId, rows, balances, names, {
      today,
      timeZone,
      now,
      holidays,
    })
    const couriers = await activeCouriersIn(tx, storeId)
    const absences = await tx
      .select({ courierId: courierAbsence.courierId, day: courierAbsence.day })
      .from(courierAbsence)
      .where(
        and(
          eq(courierAbsence.storeId, storeId),
          sql`${courierAbsence.day} between ${from}::date and ${to}::date`,
        ),
      )
    const slots = await storeSlotsIn(tx, storeId)
    const places = await slotPlacesIn(tx, storeId, { from, to, today, slots, couriers, absences })

    const deliveries = rows.map((row) => {
      const balance = balances.get(row.id) ?? unpaidBalance(row.total_cents)
      const slot =
        row.slot_start === null || row.slot_end === null
          ? null
          : { start: row.slot_start, end: row.slot_end }
      // Volvió sin entregar y no salió otra vez; o, mirando el día en que no se entregó, lo que pasó.
      const back = row.state === "to_ship" && row.last_action === "not_delivered"
      const missedThatDay = row.missed_day === row.board_day
      const own = linesBy.get(row.id) ?? []
      const first = own.find((line) => !line.gift) ?? own[0]
      const goes = NOT_SHIPPED.includes(row.state)
      // Lo que ya volvió y todavía no sale (un cambio) no es un recojo: ya no hay nada que recoger.
      const found = pickups.get(row.id)
      const pickup = found && !(found.returned && row.state !== "delivered") ? found : undefined
      // Lo que cobra en la puerta: lo que falta, menos el adelanto que paga antes con su link.
      const door = doorCentsOf(
        { state: row.state, advanceCents: row.advance_cents },
        balance.dueCents,
      )
      return {
        id: row.id,
        /** El día del tablero en que sale (en la semana, una entrega puede salir en dos días). */
        day: row.board_day,
        number: row.code,
        state: row.state,
        /** El paso que se ve (`order-steps.ts`): el mismo de Pedidos. */
        step: row.step,
        customerName: row.customer_name,
        deliveryName: row.delivery_name,
        deliveryType: row.delivery_type,
        deliveryZone: row.delivery_zone,
        deliverOn: row.deliver_on,
        /** Salía otro día que ya pasó y todavía no se entrega. */
        late:
          row.deliver_on !== null &&
          row.deliver_on < today &&
          (row.state === "to_ship" || row.state === "on_the_way"),
        slot: slot ? { ...slot, label: slotLabel(slot) } : null,
        courierId: row.courier_id,
        courierName: row.courier_id ? (names.get(row.courier_id) ?? null) : null,
        agency: row.agency,
        tracking: row.tracking,
        totalCents: row.total_cents,
        paymentCollection: row.payment_collection,
        /** El saldo único del pedido. */
        balance,
        /** Lo que cobra en la puerta quien la lleva (si se paga al recibir). */
        doorCents: row.payment_collection === "on_delivery" ? door : 0,
        /** El vuelto que lleva: con cuánto dijo que paga y el vuelto (no, si vuelve a la tienda). */
        change:
          row.step === "returning" || row.step === "at_store"
            ? null
            : changeOf(row.pays_with_cents, door),
        /** Lo que no quiso o no pagó: el viaje que va a su saldo (0 si no se cobra). */
        tripCents: row.trip_cents,
        /** Un recojo (cambio o devolución): qué se recoge y por qué; null si no recoge nada. */
        pickup: pickup ? { kind: pickup.kind, back: pickup.back, reason: pickup.reason } : null,
        /** El cobro, del saldo único: «al_recibir», «pagado» o «falta». */
        charge: row.charge,
        /** Empacado: «Se lo di a…». */
        packed: row.packed_at !== null,
        /** Lo que lleva: el primer producto y cuántos más. */
        item: first
          ? {
              productName: first.productName,
              variantName: first.variantName,
              quantity: first.quantity,
              more: own.filter((line) => !line.gift).length - 1,
            }
          : null,
        photoId: photoBy.get(first?.productId ?? pickup?.productId ?? "") ?? null,
        /** Todavía no salió: se puede pasar a otro día (y arrastrar). */
        movable: goes,
        /** El feriado de su día, si todavía no salió: «Quedó en un feriado». */
        holiday: goes ? (holidays.get(row.board_day) ?? null) : null,
        /** «No se entregó»: su motivo y cuándo volvió, si sigue sin salir otra vez. */
        missed:
          (back || missedThatDay) && row.missed_detail
            ? {
                reason: String(row.missed_detail.reason ?? ""),
                at: row.missed_at,
                /** Ya volvió a salir o se entregó después. */
                resolved: !back,
              }
            : null,
        /** Lo que le toca a quien mira (el botón de su tarjeta), o null: sigue solo. */
        toDo: toDoBy.get(row.id) ?? null,
        /** Lo primero de «Lo que falta»: quién lo mueve y cuándo («Sigue solo: …»). */
        next: missing.get(row.id) ?? null,
      }
    })

    // «La ruta de Kevin»: con un repartidor elegido, mirando un día.
    const courierId =
      query.courier && z.uuid().safeParse(query.courier).success ? query.courier : null
    // Lo que todavía sale: sin lo entregado, lo que ya salió otra vez ni lo que vuelve a la tienda.
    const goingOut = deliveries.filter(
      (d) =>
        d.state !== "delivered" &&
        !d.missed?.resolved &&
        d.step !== "returning" &&
        d.step !== "at_store",
    )
    const route =
      courierId && view === "day"
        ? {
            courierId,
            name: names.get(courierId) ?? "Repartidor",
            stops: deliveries.length,
            /** Lo que cobra en la puerta: lo que falta de lo que se paga al recibir. */
            doorCents: goingOut.reduce((sum, d) => sum + d.doorCents, 0),
            /** Con cuánto sencillo sale: la suma de los vueltos que lleva. */
            changeCents: goingOut.reduce((sum, d) => sum + (d.change?.changeCents ?? 0), 0),
          }
        : null
    const inRange = (d: string) => d >= from && d <= to
    const absentBy = Map.groupBy(absences, (a) => a.courierId)
    const shown = new Set(deliveries.map((d) => d.courierId).filter(Boolean) as string[])
    return {
      /** Qué día es en la tienda, cuál se mira y si se mira el día o su semana. */
      today,
      day,
      view,
      from,
      to,
      days: days.map((d) => ({
        day: d.day,
        count: Number(d.n),
        missed: Number(d.missed),
        holiday: holidays.get(d.day) ?? null,
      })),
      /** Las franjas de la tienda, con sus lugares en cada día que se mira (`day/franja`). */
      slots: slots.map((slot) => ({ ...slot, label: slotLabel(slot) })),
      places: Object.fromEntries(places),
      /**
       * Los repartidores activos (y los que llevan algo de lo que se mira), con su cupo, los días
       * en que no vienen y lo que cobran en la puerta ese día.
       */
      couriers: [
        ...couriers,
        ...[...shown]
          .filter((id) => !couriers.some((c) => c.id === id))
          .map((id) => ({ id, name: names.get(id) ?? "Repartidor", perSlot: null })),
      ].map((c) => ({
        ...c,
        absent: (absentBy.get(c.id) ?? []).map((a) => a.day).filter(inRange),
        doorCents: goingOut
          .filter((d) => d.courierId === c.id)
          .reduce((sum, d) => sum + d.doorCents, 0),
      })),
      deliveries,
      /** Cuántas hay en cada etapa con los demás filtros puestos: la tira. */
      steps,
      /** Cada opción de cada filtro con cuántas verías al elegirla (con lo demás puesto). */
      facets,
      route,
      /**
       * El cierre de cada repartidor («Recibí S/ … de Jhon»), el del día que se mira: lo mismo que
       * Caja, con la misma operación. Son totales de dinero: solo para quien ve Caja (null para
       * Ventas) y solo mirando un día.
       */
      toReceive:
        view === "day" && can(seat, "cash")
          ? await cashToReceiveIn(tx, storeId, { day, today, timeZone })
          : null,
    }
  })
}

/** Lo que toca con un pedido: una línea de «Te toca». */
type OrderToDo = Extract<ToDoItem, { orderId: string }>

/**
 * Los recojos del tablero (decisión 17 del lienzo de Despachos): de cada pedido de cambio o
 * devolución, lo que vuelve («Zapatilla de lona negra 39»), por qué y si es una devolución (el viaje
 * solo recoge) o un cambio (lleva uno y recoge otro en el mismo viaje).
 */
async function pickupsIn(tx: Db, orderIds: string[]) {
  const out = new Map<
    string,
    {
      kind: "exchange" | "return"
      back: string
      reason: string | null
      productId: string
      /** Ya volvió a la tienda todo lo que se recoge. */
      returned: boolean
    }
  >()
  if (orderIds.length === 0) return out
  const back = await tx
    .select({
      orderId: saleOrderReturn.orderId,
      returnedAt: saleOrderReturn.returnedAt,
      productId: saleOrderReturn.productId,
      productName: saleOrderReturn.productName,
      variantName: saleOrderReturn.variantName,
      quantity: saleOrderReturn.quantity,
      reason: saleOrderReturn.reason,
    })
    .from(saleOrderReturn)
    .where(inArray(saleOrderReturn.orderId, orderIds))
    .orderBy(asc(saleOrderReturn.position))
  const cases = await tx
    .select({
      orderId: returnCase.exchangeOrderId,
      kind: returnCase.kind,
      way: returnCase.way,
      said: returnCase.said,
    })
    .from(returnCase)
    .where(inArray(returnCase.exchangeOrderId, orderIds))
  const caseBy = new Map(cases.map((c) => [c.orderId, c]))
  for (const [orderId, own] of Map.groupBy(back, (line) => line.orderId)) {
    const kase = caseBy.get(orderId)
    // Lo trae la clienta o va por agencia: no es una parada que recoge.
    if (kase && kase.way !== "pickup") continue
    out.set(orderId, {
      kind: kase?.kind ?? "exchange",
      back: own.map(lineName).join(", "),
      reason: kase?.said ?? own[0]?.reason ?? null,
      productId: own[0]?.productId ?? "",
      returned: own.every((line) => line.returnedAt !== null),
    })
  }
  return out
}

/**
 * Los lugares de cada franja en cada día de `from` a `to`: lo que lleva cada repartidor que sale
 * ese día frente a su cupo. Con alguno sin cupo, no se dice cuántos quedan ni que está llena.
 */
async function slotPlacesIn(
  tx: Db,
  storeId: string,
  board: {
    from: string
    to: string
    today: string
    slots: SlotRange[]
    couriers: { id: string; perSlot: number | null }[]
    absences: { courierId: string; day: string }[]
  },
): Promise<Map<string, { free: number | null; full: boolean }>> {
  const { from, to, today, slots, couriers } = board
  const out = new Map<string, { free: number | null; full: boolean }>()
  if (slots.length === 0) return out
  const away = board.absences
  const absent = new Set(away.map((a) => `${a.day}/${a.courierId}`))
  const loads = (await tx.execute<{ day: string; key: string; n: number }>(sql`
    select d.day::date::text as day,
      (o.courier_id::text || '/' || o.slot_start::text || '-' || o.slot_end::text) as key,
      count(*)::int as n
    from generate_series(${from}::date, ${to}::date, interval '1 day') as d(day)
    join sale_order o on o.store_id = ${storeId} and o.test = false
      and o.courier_id is not null and o.slot_start is not null
      and ${loadSql(sql`d.day::date`, today)}
    group by 1, 2`)) as { day: string; key: string; n: number }[]
  const load = new Map(loads.map((row) => [`${row.day}/${row.key}`, Number(row.n)]))
  for (let day = from; day <= to; day = addDays(day, 1))
    for (const slot of slots) {
      const going = couriers
        .filter((c) => !absent.has(`${day}/${c.id}`))
        .map((c) => ({ ...c, load: load.get(`${day}/${c.id}/${slotKey(slot)}`) ?? 0 }))
      const counted = going.length > 0 && going.every((c) => c.perSlot !== null)
      out.set(`${day}/${slotKey(slot)}`, {
        free: counted
          ? going.reduce((sum, c) => sum + Math.max(0, (c.perSlot ?? 0) - c.load), 0)
          : null,
        full: counted && going.every((c) => c.load >= (c.perSlot ?? 0)),
      })
    }
  return out
}

/**
 * Lo primero de «Lo que falta» de cada entrega (`missingOf`, la misma del pedido): quién la mueve
 * y cuándo. Se arma con lo que la historia dice del link, sus recordatorios y el cobro del resto.
 */
async function boardMissingIn(
  tx: Db,
  storeId: string,
  rows: Row[],
  balances: Map<string, ReturnType<typeof unpaidBalance>>,
  names: Map<string, string>,
  clock: { today: string; timeZone: string; now: Date; holidays: Map<string, string> },
): Promise<Map<string, StepNext>> {
  const ids = [...new Set(rows.map((row) => row.id))]
  const out = new Map<string, StepNext>()
  if (ids.length === 0) return out
  const events = await tx
    .select({
      orderId: orderEvent.orderId,
      action: orderEvent.action,
      detail: orderEvent.detail,
      createdAt: orderEvent.createdAt,
      actorUserId: orderEvent.actorUserId,
    })
    .from(orderEvent)
    .where(
      and(
        inArray(orderEvent.orderId, ids),
        inArray(orderEvent.action, ["link", "notice", "balance_request"]),
      ),
    )
    .orderBy(asc(orderEvent.seq))
  const payments = await tx
    .select({ orderId: orderPayment.orderId, kind: orderPayment.kind, status: orderPayment.status })
    .from(orderPayment)
    .where(inArray(orderPayment.orderId, ids))
  const eventsBy = Map.groupBy(events, (e) => e.orderId)
  const paymentsBy = Map.groupBy(payments, (p) => p.orderId)
  const { currency } = await storeRow(tx, storeId)
  for (const row of rows) {
    if (out.has(row.id)) continue
    const balance = balances.get(row.id) ?? unpaidBalance(row.total_cents)
    const own = paymentsBy.get(row.id) ?? []
    const slot = slotOf({ slotStart: row.slot_start, slotEnd: row.slot_end })
    const expires = row.link_expires_at ? new Date(row.link_expires_at) : null
    const [next] = missingOf({
      step: row.step,
      number: row.code,
      customerName: row.customer_name,
      createdAt: new Date(row.created_at),
      deliverOn: row.deliver_on,
      deliveryType: row.delivery_type,
      deliveryZone: row.delivery_zone,
      slotLabel: slot ? slotLabel(slot) : null,
      courierName: row.courier_id ? (names.get(row.courier_id) ?? null) : null,
      agency: row.agency,
      paymentCollection: row.payment_collection,
      advanceCents: row.advance_cents,
      heldUntil: row.held_until ? new Date(row.held_until) : null,
      linkUrl: expires && expires.getTime() <= clock.now.getTime() ? null : row.link_url,
      linkExpiresAt: expires,
      dueCents: balance.dueCents,
      pendingCents: balance.pendingCents,
      confirmedCents: balance.confirmedCents,
      paid: balance.paid,
      currency,
      hadReceipt: own.some(
        (p) => p.kind === "proof" || (p.kind === "link" && p.status !== "confirmed"),
      ),
      anyPayment: own.length > 0,
      events: (eventsBy.get(row.id) ?? []).map((e) => ({ ...e, actorName: null })),
      today: clock.today,
      timeZone: clock.timeZone,
      now: clock.now,
      holiday: row.deliver_on ? (clock.holidays.get(row.deliver_on) ?? null) : null,
    })
    if (next) out.set(row.id, next)
  }
  return out
}

/**
 * Lo que el menú cuenta en Despachos: lo que volvió sin entregar y todavía no sale otra vez. Lo que
 * vuelve a la tienda porque no lo quiso o no pagó ya no es de Despachos: espera a una persona en «Te
 * toca».
 */
export async function dispatchCount(appDb: Db, person: Person, storeId: string) {
  return inStore(appDb, person, storeId, "deliveries", async (tx) => {
    const [row] = (await tx.execute<{ n: string }>(sql`
      select count(*) as n from sale_order o
      where o.store_id = ${storeId} and o.test = false and o.state = 'to_ship'
        and (select e.action from order_event e
          where e.order_id = o.id and e.action in ('shipped', 'not_delivered', 'delivered')
          order by e.seq desc limit 1) = 'not_delivered'
        and ${backSql("o")} is null`)) as { n: string }[]
    return { missed: Number(row?.n ?? 0) }
  })
}

/* -------------------------------------------------------- «Pasar a…»: ¿cabe ese día? */

export const placeQuery = z.object({
  day: dateOnly,
  /** La franja, «840-1080»; sin ella, sin franja. */
  slot: z
    .string()
    .regex(/^\d{1,4}-\d{1,4}$/)
    .optional(),
  /** El pedido que se mueve: no cuenta en lo que ya lleva cada uno. */
  order: z.uuid().optional(),
})

/**
 * Lo que «Pasar a…» dice antes de confirmar (decisión 21): si el día es feriado, quién no viene
 * ese día y cuánto lleva cada uno en esa franja frente a su cupo. Solo avisa: nada se prohíbe.
 * `dayLoad` es lo que lleva cada uno en todo ese día, con o sin franja: lo que dice «Elegir
 * repartidor» en el pedido del chat (Bandeja) junto a cada nombre.
 */
export async function dispatchPlace(
  appDb: Db,
  person: Person,
  storeId: string,
  query: z.infer<typeof placeQuery>,
  now = new Date(),
) {
  return inStore(appDb, person, storeId, "deliveries", async (tx) => {
    const { today } = await storeClockIn(tx, storeId, now)
    const [start, end] = query.slot ? query.slot.split("-").map(Number) : []
    const slot: SlotRange | null = start !== undefined && end !== undefined ? { start, end } : null
    const holidays = await holidaysIn(tx, storeId, query.day, addDays(query.day, 31))
    const places = await placesIn(tx, storeId, query.day, slot, today, { except: query.order })
    // Lo de todo el día, con la misma definición que el cupo (`loadSql`), sin el que se mueve.
    const days = (await tx.execute<{ courier_id: string; n: number }>(sql`
      select o.courier_id, count(*)::int as n from sale_order o
      where o.store_id = ${storeId} and o.test = false and o.courier_id is not null
        and ${loadSql(sql`${query.day}::date`, today)}
        ${query.order ? sql`and o.id <> ${query.order}` : sql``}
      group by 1`)) as { courier_id: string; n: number }[]
    const dayLoads = new Map(days.map((row) => [row.courier_id, Number(row.n)]))
    return {
      day: query.day,
      holiday: holidays.get(query.day) ?? null,
      couriers: places.map((c) => ({ ...c, dayLoad: dayLoads.get(c.id) ?? 0 })),
    }
  })
}

/* --------------------------------------------------------- «Kevin no viene hoy» */

/** Una entrega del que no viene y adónde la lleva gestorIA. */
export interface AbsenceMove {
  orderId: string
  number: string
  customerName: string
  zone: string | null
  slot: { start: number; end: number; label: string } | null
  photoId: string | null
  to: { day: string; courierId: string | null; courierName: string | null }
}

/** Lo suyo de hoy que todavía no sale: lo que hay que repartir si no viene. */
async function absentLoadIn(
  tx: Db,
  storeId: string,
  courierId: string,
  today: string,
  /** Al confirmar se toman sus pedidos: nadie los mueve mientras tanto. */
  lock = false,
) {
  return (await tx.execute<{
    id: string
    code: string
    customer_name: string
    delivery_zone: string | null
    deliver_on: string | null
    slot_start: number | null
    slot_end: number | null
  }>(sql`
    select o.id, o.code, o.customer_name, o.delivery_zone, o.deliver_on::text as deliver_on,
      o.slot_start, o.slot_end
    from sale_order o
    where o.store_id = ${storeId} and o.test = false and o.courier_id = ${courierId}
      and o.state <> 'on_the_way' and ${loadSql(sql`${today}::date`, today)}
    order by o.slot_start nulls last, o.number
    ${lock ? sql`for update of o` : sql``}`)) as {
    id: string
    code: string
    customer_name: string
    delivery_zone: string | null
    deliver_on: string | null
    slot_start: number | null
    slot_end: number | null
  }[]
}

/**
 * Lo que propone gestorIA si un repartidor no viene hoy (decisión 20): cada entrega suya que
 * todavía no salió, a otro que tiene lugar hoy en la misma franja (el de siempre en esa zona o, si
 * no hay, el que menos lleva) y, si nadie cabe, al día siguiente que no es feriado, en la misma
 * franja. No mueve nada: una persona lo revisa y confirma «Hacerlo así».
 */
export async function absencePlanIn(
  tx: Db,
  storeId: string,
  courierId: string,
  now: Date,
): Promise<{ day: string; nextDay: string; moves: AbsenceMove[]; notice: string | null }> {
  const { today } = await storeClockIn(tx, storeId, now)
  const holidays = await holidaysIn(tx, storeId, today, addDays(today, 32))
  const nextDay = openDayFrom(addDays(today, 1), holidays)
  const orders = await absentLoadIn(tx, storeId, courierId, today)
  const names = await courierNamesIn(tx, storeId)
  const photos = await firstPhotosOf(
    tx,
    storeId,
    orders.map((o) => o.id),
  )
  // Lo que ya se le dio a cada uno en este reparto: cuenta para su cupo.
  const extra = new Map<string, number>()
  const away = new Set([courierId])
  const moves: AbsenceMove[] = []
  for (const o of orders) {
    const slot = slotOf({ slotStart: o.slot_start, slotEnd: o.slot_end })
    const order = {
      id: o.id,
      deliveryZone: o.delivery_zone,
      deliverOn: o.deliver_on,
      slotStart: o.slot_start,
      slotEnd: o.slot_end,
    }
    const hoy = await usualCourierIn(tx, storeId, order, now, {
      day: today,
      unavailable: away,
      extra,
      freest: true,
    })
    const day = hoy ? today : nextDay
    const who = hoy ?? (await usualCourierIn(tx, storeId, order, now, { day, extra, freest: true }))
    if (who) {
      const key = `${day}/${who.id}/${slotKey(slot)}`
      extra.set(key, (extra.get(key) ?? 0) + 1)
    }
    moves.push({
      orderId: o.id,
      number: o.code,
      customerName: o.customer_name,
      zone: o.delivery_zone,
      slot: slot ? { ...slot, label: slotLabel(slot) } : null,
      photoId: photos.get(o.id) ?? null,
      to: {
        day,
        courierId: who?.id ?? null,
        courierName: who ? (names.get(who.id) ?? who.name) : null,
      },
    })
  }
  // El aviso que dejaría Sofi a una de las que pasan a otro día, para verlo antes de confirmar.
  const example = moves.find((m) => m.to.day !== today)
  const exampleOrder = example ? orders.find((o) => o.id === example.orderId) : undefined
  const notice =
    example && exampleOrder
      ? noticeText(
          { code: exampleOrder.code, totalCents: 0 },
          (await storeRow(tx, storeId)).currency,
          "rescheduled",
          { day: dayText(example.to.day), slot: example.slot?.label ?? null },
        )
      : null
  return { day: today, nextDay, moves, notice }
}

async function firstPhotosOf(tx: Db, storeId: string, orderIds: string[]) {
  if (orderIds.length === 0) return new Map<string, string | null>()
  const lines = await tx
    .select({ orderId: saleOrderLine.orderId, productId: saleOrderLine.productId })
    .from(saleOrderLine)
    .where(inArray(saleOrderLine.orderId, orderIds))
    .orderBy(asc(saleOrderLine.position))
  const first = new Map<string, string>()
  for (const line of lines) if (!first.has(line.orderId)) first.set(line.orderId, line.productId)
  const photos = await firstPhotosIn(tx, storeId, [...new Set(first.values())])
  return new Map([...first].map(([orderId, productId]) => [orderId, photos.get(productId) ?? null]))
}

/** El repartidor de la tienda, con su nombre; si no está, «ya no está». */
async function courierNamed(tx: Db, storeId: string, courierId: string) {
  const name = (await courierNamesIn(tx, storeId)).get(courierId)
  if (!name) throw new StoreError(404, "NOT_FOUND", "Ese repartidor ya no está")
  return name
}

export async function absencePlan(
  appDb: Db,
  person: Person,
  storeId: string,
  courierId: string,
  now = new Date(),
) {
  return inStore(appDb, person, storeId, "deliveries", async (tx) => {
    if (!z.uuid().safeParse(courierId).success)
      throw new StoreError(404, "NOT_FOUND", "Ese repartidor ya no está")
    const name = await courierNamed(tx, storeId, courierId)
    const absent = (await absentIn(tx, storeId, (await storeClockIn(tx, storeId, now)).today)).has(
      courierId,
    )
    return {
      courier: { id: courierId, name },
      absent,
      ...(await absencePlanIn(tx, storeId, courierId, now)),
    }
  })
}

export const absenceInput = z.object({
  courierId: z.uuid(),
  /** «Que Sofi le avise» a las que pasan a otro día: viene marcada. */
  notify: z.boolean().default(true),
  /** Lo que la persona vio y confirma: cada entrega, su día y quién la lleva. */
  moves: z
    .array(
      z.object({
        orderId: z.uuid(),
        deliverOn: dateOnly,
        courierId: z.uuid().nullable(),
      }),
    )
    .max(200),
})

/**
 * «Hacerlo así»: anota que no viene hoy y mueve cada entrega como se vio, con «Pasar a…» (la misma
 * operación del pedido), diciendo por qué en su historia. Si algo cambió desde que se abrió (otra
 * entrega suya, una que ya salió), no mueve nada y lo dice. Nada pasa a un feriado ni a quien
 * tampoco viene ese día.
 */
export async function markAbsent(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof absenceInput>,
  now = new Date(),
) {
  return inStore(appDb, person, storeId, "deliveries", async (tx) => {
    const name = await courierNamed(tx, storeId, input.courierId)
    const { today } = await storeClockIn(tx, storeId, now)
    if ((await absentIn(tx, storeId, today)).has(input.courierId))
      throw new StoreError(409, "ALREADY", `Ya está anotado que ${name} no viene hoy`)
    const current = new Set(
      (await absentLoadIn(tx, storeId, input.courierId, today, true)).map((o) => o.id),
    )
    const seen = new Set(input.moves.map((m) => m.orderId))
    if (current.size !== seen.size || [...current].some((id) => !seen.has(id)))
      throw new StoreError(
        409,
        "STALE",
        "Cambió algo desde que lo abriste: vuelve a abrirlo para ver cómo quedan sus entregas",
      )
    const last = input.moves.reduce((max, m) => (m.deliverOn > max ? m.deliverOn : max), today)
    const holidays = await holidaysIn(tx, storeId, today, last)
    for (const move of input.moves) {
      if (move.deliverOn < today)
        throw new StoreError(400, "VALIDATION_ERROR", "Elige hoy o un día que viene")
      if (holidays.has(move.deliverOn))
        throw new StoreError(
          409,
          "HOLIDAY",
          `El ${dayText(move.deliverOn)} es feriado (${holidays.get(move.deliverOn)}): elige otro día`,
        )
      if (move.courierId === input.courierId && move.deliverOn === today)
        throw new StoreError(409, "ABSENT", `${name} no viene hoy: elige a otro`)
      if (move.courierId && (await absentIn(tx, storeId, move.deliverOn)).has(move.courierId))
        throw new StoreError(409, "ABSENT", "Quien elegiste tampoco viene ese día: elige a otro")
    }
    // Dos que confirman a la vez sin nada que mover: el segundo se entera, no recibe un error.
    const [saved] = await tx
      .insert(courierAbsence)
      .values({ storeId, courierId: input.courierId, day: today, createdBy: person.userId })
      .onConflictDoNothing()
      .returning({ day: courierAbsence.day })
    if (!saved) throw new StoreError(409, "ALREADY", `Ya está anotado que ${name} no viene hoy`)
    for (const move of input.moves)
      await rescheduleIn(tx, storeId, move.orderId, person.userId, {
        deliverOn: move.deliverOn,
        courier: move.courierId ? { courierId: move.courierId } : null,
        // El aviso es del día nuevo: a quien sale hoy igual no se le escribe por cambiar de repartidor.
        notify: input.notify && move.deliverOn !== today,
        why: `${name} no viene hoy`,
      })
    return {
      moved: input.moves.length,
      otherDay: input.moves.filter((m) => m.deliverOn !== today).length,
    }
  })
}

/**
 * «Sí vino»: quita que no viene hoy. Lo que ya se repartió queda donde está (se cambia con «Pasar
 * a…»); desde ahora gestorIA puede volver a darle entregas hoy.
 */
export async function cancelAbsence(
  appDb: Db,
  person: Person,
  storeId: string,
  courierId: string,
  now = new Date(),
) {
  return inStore(appDb, person, storeId, "deliveries", async (tx) => {
    if (!z.uuid().safeParse(courierId).success)
      throw new StoreError(404, "NOT_FOUND", "Ese repartidor ya no está")
    const { today } = await storeClockIn(tx, storeId, now)
    const gone = await tx
      .delete(courierAbsence)
      .where(
        and(
          eq(courierAbsence.storeId, storeId),
          eq(courierAbsence.courierId, courierId),
          eq(courierAbsence.day, today),
        ),
      )
      .returning({ day: courierAbsence.day })
    return { removed: gone.length > 0 }
  })
}
