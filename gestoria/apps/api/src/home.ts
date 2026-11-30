import {
  conversation,
  type Db,
  type DeliveryType,
  orderBalance,
  orderPayment,
  product,
  productVariant,
  saleOrder,
  stockRequest,
} from "@gestoria/db"
import { and, asc, count, eq, isNull, ne, sql } from "drizzle-orm"
import type { Person } from "./account.js"
import { type ArgosToDo, argosToDoIn } from "./argos-view.js"
import { cashToReceiveIn } from "./cash.js"
import { holidaysIn, openDayFrom } from "./courier-availability.js"
import { slotLabel } from "./couriers.js"
import { similarIn } from "./customers.js"
import { dueOn } from "./dispatch.js"
import { invoicesDueIn } from "./invoices.js"
import { setupIn } from "./onboarding.js"
import { backSql, missedSql, preparedKeySql, stepSql } from "./order-steps.js"
import { EXPIRED_REASON, paidWithoutStockIn, slotOf } from "./orders.js"
import { can, type StoreSeat } from "./permissions.js"
import { type QuestionLine, questionLinesIn } from "./questions.js"
import { type ReturnToDo, returnToDoIn } from "./return-cases.js"
import { collectedSinceIn, pendingNowIn } from "./sofi/reports.js"
import { inStore } from "./stores.js"
import { addDays, startOfDay, storeClockIn } from "./time.js"
import { type TopicToDo, topicsToDoIn } from "./topics.js"

/**
 * Inicio (lienzo «gestorIA como odentIA», tablero 5; ADR 0227): abro y sé qué me toca. Lo ve todo
 * el equipo que atiende, cada rol con lo suyo (`permissions.ts`):
 *
 * - Cuatro cifras en la hora de la tienda: «Cobrado hoy», «Por confirmar», «Falta cobrar» (sin lo
 *   que está por confirmar) y «Sale hoy» (con lo que no se entregó). Salen de la misma cuenta que
 *   Reportes (`collectedSinceIn`, `pendingNowIn`), del saldo único: aquí no se recalcula nada. Los
 *   totales de dinero son de quien ve Reportes (`reports.view`); Ventas ve cuántos, sin montos.
 * - «Te toca»: ahora, hoy y sin apuro, cada línea con lo que hace falta para su único botón, y
 *   solo para quien puede resolverla. Es lo que antes estaba en Reportes, de Argos: cálculos fijos.
 * - Los primeros pasos de una tienda nueva (`onboarding.ts`), para quien la configura.
 *
 * Los pedidos de prueba no cuentan, como en Reportes y Argos.
 */

export type ToDoWhen = "now" | "today" | "no_rush"

/**
 * Cuánto espera una captura antes de que gestorIA se la recuerde a quien confirma pagos (lienzo de
 * pasarelas, tablero 15): 30 minutos. La línea de «Te toca» se destaca desde entonces.
 */
export const PROOF_WAIT_MS = 30 * 60_000

export type ToDoItem =
  /** Un pago que espera a una persona: «Ver y confirmar» abre el pedido con su captura. */
  | {
      kind: "payment"
      when: "now"
      orderId: string
      number: string
      customer: string
      amountCents: number
      method: string
      /** Llegó por el link y no coincide con el pedido. */
      byLink: boolean
      at: Date
      /** El pago que se confirma: dos capturas del mismo pedido son dos líneas. */
      paymentId: string
      /** El total del pedido y lo ya confirmado: «la captura dice S/ 74 y el pedido es S/ 101». */
      totalCents: number
      confirmedCents: number
      /**
       * El repartidor que la mandó desde la puerta (gestorIA Reparto): espera esta confirmación
       * para entregar. Null: la mandó la clienta o alguien de la tienda.
       */
      atDoor: string | null
      /**
       * Espera hace más de 30 minutos (lienzo de pasarelas, tablero 15): la línea se destaca y
       * gestorIA se lo recordó a quien confirma pagos. Nunca se anula sola.
       */
      late: boolean
      /**
       * Llegó cuando el pedido de una relámpago ya había vencido y se anuló (D15): una persona
       * decide, aceptarlo a ese precio o devolver.
       */
      expired: boolean
    }
  /**
   * Lo pagado que falta devolver (lienzo de pasarelas, tablero 16; dinero): un pago doble o de más,
   * o lo pagado de un pedido anulado que la tienda no se queda. «Anotar la devolución» abre el
   * pedido; gestorIA nunca lo deja como saldo a favor sin que una persona lo decida.
   */
  /**
   * «Falta facturar» (lienzo de pasarelas, tablero 14): pagado, pidió factura y nadie la emitió.
   * «Facturar» abre el pedido con sus datos para copiar y subir el PDF.
   */
  | {
      kind: "invoice"
      when: "today"
      orderId: string
      number: string
      customer: string
      totalCents: number
    }
  | {
      kind: "refund_due"
      when: "today"
      orderId: string
      number: string
      customer: string
      cents: number
      cancelled: boolean
    }
  /** Volvió sin entregar y todavía no sale otra vez: «Pasar a…». */
  | {
      kind: "not_delivered"
      when: "now"
      orderId: string
      number: string
      customer: string
      reason: string
      missedAt: Date
      deliverOn: string | null
    }
  /** Dos fichas que quizá son la misma clienta: «Comparar». */
  | {
      kind: "same"
      when: "today"
      reason: "telefono" | "nombre"
      a: { id: string; name: string }
      b: { id: string; name: string }
      /** Cuántas parejas más hay por mirar. */
      more: number
    }
  /**
   * El efectivo cobrado en la puerta que nadie recibió todavía, de quien lo trae (`courier` null:
   * cobrado en la tienda), y lo que trae de vuelta (no lo quiso o no pagó): «Ir a Caja», donde se
   * recibe con «Recibí». Solo para quien ve Caja.
   */
  | {
      kind: "cash"
      when: "today"
      courierId: string | null
      courier: string | null
      cents: number
      payments: number
      /** Cuántos pedidos trae de vuelta a la tienda. */
      returns: number
    }
  /** Pagado, pero no alcanza el stock de lo que lleva: «Ver pedido». */
  | { kind: "stock"; when: "today"; orderId: string; number: string; customer: string }
  /**
   * «Empacar» (lienzo de Pedidos, tablero 6): está «Preparando», sale hoy (o ya debía salir) y se
   * sabe con quién: el repartidor, la agencia o que lo recogen. Se confirma en el cajón del pedido.
   */
  | {
      kind: "pack"
      when: "today"
      orderId: string
      number: string
      customer: string
      deliveryType: DeliveryType
      courier: string | null
      agency: string | null
      slot: string | null
      deliverOn: string | null
    }
  /**
   * «Anotar el N.º de la agencia»: ya está empacado para la agencia y falta dejarlo ahí y anotar su
   * número de envío, con lo que pasa a «En camino» (lo hace una persona: gestorIA no lo sabe).
   */
  | {
      kind: "shipping"
      when: "today"
      orderId: string
      number: string
      customer: string
      agency: string | null
      deliverOn: string | null
    }
  /**
   * «Elegir repartidor»: sale hoy en reparto propio y gestorIA no encontró a nadie (decisión 24:
   * solo va a «Te toca» si no hay nadie libre). Lo que gestorIA asigna sola no llega aquí.
   */
  | {
      kind: "courier"
      when: "today"
      orderId: string
      number: string
      customer: string
      zone: string | null
      slot: string | null
      deliverOn: string | null
    }
  /**
   * «Quedó en un feriado» (lienzo de Despachos, decisión 21): sale un día que la tienda marcó como
   * feriado (se anotó antes de marcarlo). «Pasar a otro día» abre «Pasar a…» con el primer día
   * siguiente que no es feriado ya puesto (`openDay`). Sofi no ofrece ese día.
   */
  | {
      kind: "holiday"
      when: "today"
      orderId: string
      number: string
      customer: string
      holiday: string
      deliverOn: string
      openDay: string
    }
  /**
   * Lo que Sofi no supo de un producto y una clienta espera (tablero 12): «Responder». Varias
   * iguales del mismo producto son una línea («3 clientas»). Lo que Ventas propuso guardar, para
   * quien cambia la ficha: «Revisar y guardar».
   */
  | ({ kind: "question"; when: "today" } & QuestionLine)
  /** Se acabó y alguien lo pidió: cuando entre, Sofi le avisa sola. «Registrar una entrada». */
  | {
      kind: "restock"
      when: "no_rush"
      productId: string
      product: string
      variant: string
      people: number
    }
  /**
   * Un cambio o una devolución que le toca a quien mira (aprobar, decidir, «Ya llegó», revisar,
   * devolver el dinero; `returnToDoIn` de `return-cases.ts`): se hace en el cajón del pedido entregado.
   */
  | ReturnToDo
  /** Un reclamo que Sofi pasó como un tema: se ve y se cierra en su cajón (`topics.ts`). */
  | TopicToDo

/**
 * Lo que viene de otras pantallas.
 * - `chats`: las conversaciones que esperan a una persona («Abrir Bandeja»); la Bandeja todavía no
 *   existe, así que no se dibuja hasta que llegue.
 * - `argos`: «N campañas esperan tu sí» («Abrir
 *   Argos»), solo para quien decide (`argos.decide`); null para los demás.
 */
export interface WaitingElsewhere {
  chats: { conversationId: string; customer: string | null; reason: string | null; at: Date }[]
  argos: ArgosToDo | null
}

interface PackRow extends Record<string, unknown> {
  id: string
  code: string
  customer_name: string
  delivery_type: DeliveryType
  delivery_zone: string | null
  courier: string | null
  agency: string | null
  slot_start: number | null
  slot_end: number | null
  deliver_on: string | null
  looked: boolean
  packed: boolean
}

/**
 * Lo que está «Preparando» y le toca a una persona: empacarlo (si se sabe con quién sale) o elegir
 * quién lo lleva (si es reparto propio y gestorIA, a su hora, no encontró a nadie). Con `orderId`,
 * solo ese pedido.
 */
async function preparingToDo(
  tx: Db,
  storeId: string,
  today: string,
  orderId?: string,
): Promise<ToDoItem[]> {
  const rows = (await tx.execute<PackRow>(sql`
    select o.id, o.code, o.customer_name, o.delivery_type, o.delivery_zone,
      coalesce(case when c.linked_at is null then a.name end, c.name) as courier, o.agency,
      o.slot_start, o.slot_end,
      o.deliver_on::text as deliver_on, o.packed_at is not null as packed,
      exists (select 1 from order_event e where e.order_id = o.id
        and e.auto_key = ${preparedKeySql("o")}) as looked
    from sale_order o
    left join store_courier c on c.id = o.courier_id
    left join account_copy a on a.user_id = c.user_id
    where o.store_id = ${storeId} and o.test = false
      and o.state = 'to_ship' and (
        (o.packed_at is null and ${stepSql("o", today)} = 'preparing')
        -- Empacado para la agencia: anotar su número es de hoy (lo de hoy, lo atrasado y lo que no
        -- tiene día, como Despachos), no de un día que viene.
        or (o.packed_at is not null and o.delivery_type = 'ParcelService'
          and ${dueOn(sql`${today}::date`, today)}))
      ${orderId ? sql`and o.id = ${orderId}` : sql``}
    order by o.deliver_on, o.slot_start nulls last, o.number`)) as PackRow[]
  const items: ToDoItem[] = []
  for (const o of rows) {
    if (o.packed) {
      items.push({
        kind: "shipping",
        when: "today",
        orderId: o.id,
        number: o.code,
        customer: o.customer_name,
        agency: o.agency,
        deliverOn: o.deliver_on,
      })
      continue
    }
    const slot = slotOf({ slotStart: o.slot_start, slotEnd: o.slot_end })
    const base = {
      orderId: o.id,
      number: o.code,
      customer: o.customer_name,
      slot: slot ? slotLabel(slot) : null,
    }
    if (o.delivery_type === "DeliveryModeOwnFleet" && !o.courier) {
      // Antes de su hora gestorIA todavía lo puede asignar: no le toca a nadie todavía.
      if (o.looked)
        items.push({
          kind: "courier",
          when: "today",
          ...base,
          zone: o.delivery_zone,
          deliverOn: o.deliver_on,
        })
      continue
    }
    items.push({
      kind: "pack",
      when: "today",
      ...base,
      deliveryType: o.delivery_type,
      courier: o.courier,
      agency: o.agency,
      deliverOn: o.deliver_on,
    })
  }
  return items
}

/**
 * Lo que todavía no salió y sale un día que la tienda marcó como feriado (hoy, si ya debía salir o
 * no tiene día). Con `orderId`, solo ese pedido.
 */
async function onHolidays(
  tx: Db,
  storeId: string,
  today: string,
  orderId?: string,
): Promise<ToDoItem[]> {
  const rows = (await tx.execute<{
    id: string
    code: string
    customer_name: string
    day: string
    name: string
  }>(sql`
    select o.id, o.code, o.customer_name, h.day::text as day, h.name
    from sale_order o
    join store_holiday h on h.store_id = o.store_id and h.day = (case
      when o.deliver_on is null or o.deliver_on < ${today}::date then ${today}::date
      else o.deliver_on end)
    where o.store_id = ${storeId} and o.test = false and o.packed_at is null
      and (o.state = 'to_ship'
        or (o.state in ('to_pay', 'to_confirm') and o.deliver_on is not null))
      -- Lo que vuelve a la tienda espera a una persona en su propia línea, no en la del feriado.
      and ${backSql("o")} is null
      ${orderId ? sql`and o.id = ${orderId}` : sql``}
    order by h.day, o.slot_start nulls last, o.number`)) as {
    id: string
    code: string
    customer_name: string
    day: string
    name: string
  }[]
  if (rows.length === 0) return []
  const last = rows.reduce((max, row) => (row.day > max ? row.day : max), today)
  const holidays = await holidaysIn(tx, storeId, today, addDays(last, 32))
  return rows.map((o) => ({
    kind: "holiday",
    when: "today",
    orderId: o.id,
    number: o.code,
    customer: o.customer_name,
    holiday: o.name,
    deliverOn: o.day,
    openDay: openDayFrom(addDays(o.day, 1), holidays),
  }))
}

async function paymentsToConfirm(tx: Db, storeId: string, orderId?: string): Promise<ToDoItem[]> {
  const rows = await tx
    .select({
      orderId: saleOrder.id,
      paymentId: orderPayment.id,
      number: saleOrder.code,
      customer: saleOrder.customerName,
      amount: orderPayment.amountCents,
      kind: orderPayment.kind,
      method: orderPayment.methodName,
      at: orderPayment.createdAt,
      totalCents: saleOrder.totalCents,
      confirmedCents: orderBalance.confirmedCents,
      // La captura que subió el repartidor en la puerta (gestorIA Reparto): lo dice su línea.
      courier: sql<string | null>`(select e.detail->>'atDoor' from order_event e
        where e.order_id = ${saleOrder.id} and e.action = 'proof'
          and e.detail->>'paymentId' = ${orderPayment.id}::text limit 1)`,
      expired: sql<boolean>`(${saleOrder.state} = 'cancelled' and ${saleOrder.cancelReason} = ${EXPIRED_REASON} and exists (
        select 1 from sale_order_line l join promotion p on p.id = l.promotion_id
        where l.order_id = ${saleOrder.id} and p.flash))`,
    })
    .from(orderPayment)
    .innerJoin(saleOrder, eq(saleOrder.id, orderPayment.orderId))
    .innerJoin(orderBalance, eq(orderBalance.orderId, saleOrder.id))
    .where(
      and(
        eq(orderPayment.storeId, storeId),
        eq(orderPayment.status, "to_confirm"),
        eq(saleOrder.test, false),
        orderId ? eq(saleOrder.id, orderId) : undefined,
      ),
    )
    .orderBy(asc(orderPayment.createdAt))
  const late = Date.now() - PROOF_WAIT_MS
  return rows.map((p) => ({
    kind: "payment",
    when: "now",
    orderId: p.orderId,
    paymentId: p.paymentId,
    number: p.number,
    customer: p.customer,
    amountCents: p.amount,
    method: p.method,
    byLink: p.kind === "link",
    at: p.at,
    totalCents: p.totalCents,
    confirmedCents: p.confirmedCents,
    atDoor: p.courier,
    late: p.at.getTime() <= late,
    expired: Boolean(p.expired),
  }))
}

/**
 * Lo pagado que falta devolver (dinero): lo que sobra en el saldo único y no se está devolviendo
 * por la pasarela, sin lo de un cambio o una devolución abiertos (se devuelve en su caso). Lo de
 * prueba no.
 */
export async function refundsDueIn(tx: Db, storeId: string, orderId?: string): Promise<ToDoItem[]> {
  const rows = await tx.execute<{
    id: string
    code: string
    customer_name: string
    over_cents: number
    state: string
  }>(sql`
    select o.id, o.code, o.customer_name, b.over_cents, o.state
    from sale_order o join order_balance b on b.order_id = o.id
    where o.store_id = ${storeId} and o.test = false and b.over_cents > 0
      and b.refunding_cents = 0
      ${orderId ? sql`and o.id = ${orderId}::uuid` : sql``}
      and not exists (select 1 from return_case c where c.exchange_order_id = o.id
        and c.state not in ('closed', 'rejected'))
    order by o.number`)
  return [...rows].map((o) => ({
    kind: "refund_due",
    when: "today",
    orderId: o.id,
    number: o.code,
    customer: o.customer_name,
    cents: Number(o.over_cents),
    cancelled: o.state === "cancelled",
  }))
}

/**
 * Lo que volvió sin entregarse y todavía no sale otra vez: «Pasar a…». Lo que vuelve a la tienda
 * porque no lo quiso o no pagó, si Sofi ya le preguntó si lo quiere otro día (su aviso salió), espera
 * su respuesta: no le toca a nadie hasta que ella diga (como el prototipo, «Sigue solo»). Un aviso que
 * quedó escrito sin enviar (WhatsApp sin conectar) no le preguntó nada: le toca a una persona.
 */
async function missedOrders(tx: Db, storeId: string, orderId?: string): Promise<ToDoItem[]> {
  const rows = await tx.execute<{
    id: string
    code: string
    customer_name: string
    deliver_on: string | null
    reason: string | null
    missed_at: string
  }>(sql`
    select o.id, o.code, o.customer_name, o.deliver_on::text as deliver_on,
      e.detail->>'reason' as reason, e.created_at as missed_at
    from sale_order o
    join lateral (
      select seq, detail, created_at from order_event
      where order_id = o.id and action = 'not_delivered'
      order by seq desc limit 1) e on true
    where o.store_id = ${storeId} and o.test = false and ${missedSql("o")}
      and not (${backSql("o")} is not null and exists (
        select 1 from order_event a
        where a.order_id = o.id and a.action = 'notice' and a.detail->>'kind' = 'not_delivered'
          and a.detail->>'sent' = 'true' and a.seq > e.seq))
      ${orderId ? sql`and o.id = ${orderId}` : sql``}
    order by o.deliver_on nulls first, o.number`)
  return [...rows].map((o) => ({
    kind: "not_delivered",
    when: "now",
    orderId: o.id,
    number: o.code,
    customer: o.customer_name,
    reason: o.reason ?? "",
    missedAt: new Date(o.missed_at),
    deliverOn: o.deliver_on,
  }))
}

async function toRestock(tx: Db, storeId: string): Promise<ToDoItem[]> {
  const rows = await tx
    .select({
      productId: product.id,
      productName: product.name,
      values: productVariant.optionValues,
      people: count(stockRequest.id),
    })
    .from(stockRequest)
    .innerJoin(productVariant, eq(productVariant.id, stockRequest.variantId))
    .innerJoin(product, eq(product.id, productVariant.productId))
    .innerJoin(conversation, eq(conversation.id, stockRequest.conversationId))
    .where(
      and(
        eq(stockRequest.storeId, storeId),
        isNull(stockRequest.notifiedAt),
        eq(productVariant.stock, 0),
        isNull(productVariant.removedAt),
        ne(conversation.channel, "test"),
      ),
    )
    .groupBy(productVariant.id, product.id, product.name, productVariant.optionValues)
    .orderBy(asc(product.name))
  return rows.map((r) => ({
    kind: "restock",
    when: "no_rush",
    productId: r.productId,
    product: r.productName,
    variant: r.values.join(" · "),
    people: Number(r.people),
  }))
}

async function waitingChats(tx: Db, storeId: string): Promise<WaitingElsewhere["chats"]> {
  const rows = await tx
    .select({
      conversationId: conversation.id,
      customer: conversation.customerName,
      reason: conversation.waitingReason,
      at: conversation.updatedAt,
    })
    .from(conversation)
    .where(
      and(
        eq(conversation.storeId, storeId),
        eq(conversation.handler, "person"),
        ne(conversation.channel, "test"),
      ),
    )
    .orderBy(asc(conversation.updatedAt))
  return rows
}

/**
 * «Te toca»: lo que puede resolver quien lo ve, en el orden de ahora, hoy y sin apuro. Solo lo que
 * necesita a una persona (confirmar una captura, empacar, elegir repartidor si nadie está libre y
 * los casos raros): lo que gestorIA o Sofi hacen solas no entra.
 */
export async function toDoIn(
  tx: Db,
  storeId: string,
  seat: StoreSeat,
  today: string,
  /** Solo lo de los pedidos («Te toca · N» de Pedidos): sin Caja, clientas ni reponer. */
  only: "pedidos" | null = null,
): Promise<ToDoItem[]> {
  const items: ToDoItem[] = []
  if (can(seat, "payments.confirm")) {
    // Lo que espera un repartidor en la puerta va primero: no puede entregar sin el sí.
    const payments = await paymentsToConfirm(tx, storeId)
    items.push(
      ...payments.filter((p) => p.kind === "payment" && p.atDoor),
      ...payments.filter((p) => !(p.kind === "payment" && p.atDoor)),
    )
  }
  if (can(seat, "payments.confirm")) items.push(...(await refundsDueIn(tx, storeId)))
  if (can(seat, "sales.handle")) items.push(...(await invoicesDueIn(tx, storeId)))
  if (can(seat, "deliveries")) {
    // Lo que quedó en un feriado se pasa a otro día: es su única línea (no se empaca ese día).
    const holidays = await onHolidays(tx, storeId, today)
    const moved = new Set(holidays.map((item) => ("orderId" in item ? item.orderId : "")))
    items.push(...holidays)
    // Lo que volvió sin entregar y ya llegó su nuevo día se empaca otra vez: una sola línea por
    // pedido, la de empacar (o elegir repartidor); «Pasar a…» sigue en su ⋯.
    const preparing = (await preparingToDo(tx, storeId, today)).filter(
      (item) => !("orderId" in item && moved.has(item.orderId)),
    )
    const again = new Set(preparing.map((item) => ("orderId" in item ? item.orderId : "")))
    items.push(
      ...(await missedOrders(tx, storeId)).filter(
        (item) => !("orderId" in item && (again.has(item.orderId) || moved.has(item.orderId))),
      ),
    )
    items.push(...preparing)
  }
  if (can(seat, "cash") && only === null)
    for (const group of await cashToReceiveIn(tx, storeId))
      items.push({
        kind: "cash",
        when: "today",
        courierId: group.courierId,
        courier: group.name,
        cents: group.cents,
        payments: group.payments.length,
        returns: group.returning.length,
      })
  if (can(seat, "sales.handle")) {
    const similar = only === null ? await similarIn(tx, storeId) : { first: null, count: 0 }
    if (similar.first)
      items.push({ kind: "same", when: "today", ...similar.first, more: similar.count - 1 })
    for (const o of await paidWithoutStockIn(tx, storeId))
      items.push({ kind: "stock", when: "today", ...o })
    for (const line of await questionLinesIn(tx, storeId, can(seat, "settings")))
      items.push({ kind: "question", when: "today", ...line })
  }
  // Los cambios y devoluciones (cada paso con su permiso) y los reclamos que pasó Sofi.
  items.push(...(await returnToDoIn(tx, storeId, seat)))
  items.push(...(await topicsToDoIn(tx, storeId, seat)))
  if (can(seat, "settings") && only === null) items.push(...(await toRestock(tx, storeId)))
  return items
}

/**
 * Lo que le toca a quien mira un pedido: el botón principal de su página (decisión 27), con las
 * mismas fuentes que «Te toca», solo de ese pedido. Null si no le toca nada a esa persona (lo que
 * avanza solo, o lo que su rol no resuelve). Lo pide el detalle del pedido con el rol de quien lo
 * abre, el día de la tienda y si le falta stock (ya los tiene).
 */
export async function orderToDoIn(
  tx: Db,
  storeId: string,
  orderId: string,
  role: StoreSeat,
  today: string,
  stockShort: boolean,
  /** Si tiene un cambio o una devolución abierta (el detalle ya lo sabe): si no, no se busca. */
  openCase = true,
): Promise<ToDoItem | null> {
  if (can(role, "payments.confirm")) {
    const [pay] = await paymentsToConfirm(tx, storeId, orderId)
    if (pay) return pay
    const [refund] = await refundsDueIn(tx, storeId, orderId)
    if (refund) return refund
  }
  if (can(role, "deliveries")) {
    const [holiday] = await onHolidays(tx, storeId, today, orderId)
    if (holiday) return holiday
    const [prepare] = await preparingToDo(tx, storeId, today, orderId)
    if (prepare) return prepare
    const [missed] = await missedOrders(tx, storeId, orderId)
    if (missed) return missed
  }
  if (can(role, "sales.handle")) {
    const [invoice] = await invoicesDueIn(tx, storeId, orderId)
    if (invoice) return invoice
  }
  if (stockShort && can(role, "sales.handle")) {
    const short = (await paidWithoutStockIn(tx, storeId)).find((o) => o.orderId === orderId)
    if (short) return { kind: "stock", when: "today", ...short }
  }
  // Su cambio o su devolución (en el entregado o en el pedido del cambio), y después su reclamo.
  const [kase] = openCase ? await returnToDoIn(tx, storeId, role, new Date(), orderId) : []
  if (kase) return kase
  const [topic] = await topicsToDoIn(tx, storeId, role, orderId)
  return topic ?? null
}

/**
 * Lo que sale hoy: lo mismo que muestra Despachos hoy (`dueOn`: lo de hoy, lo atrasado y lo que no
 * tiene día), sin lo que volvió sin entregar, que se cuenta aparte.
 */
async function leavesTodayIn(tx: Db, storeId: string, today: string) {
  const [row] = await tx.execute<{ orders: string; missed: string }>(sql`
    select count(*) filter (where not ${missedSql("o")}) as orders,
      count(*) filter (where ${missedSql("o")}) as missed
    from sale_order o
    where o.store_id = ${storeId} and o.test = false and ${dueOn(sql`${today}::date`, today)}`)
  return { orders: Number(row?.orders ?? 0), missed: Number(row?.missed ?? 0) }
}

/** Inicio de la tienda para quien lo abre. */
export async function storeHome(appDb: Db, person: Person, storeId: string, now = new Date()) {
  return inStore(appDb, person, storeId, "sales.handle", async (tx, seat) => {
    const { timeZone, today } = await storeClockIn(tx, storeId, now)
    const totals = can(seat, "reports.view")
    const collected = totals
      ? await collectedSinceIn(tx, storeId, startOfDay(timeZone, today))
      : null
    const pending = await pendingNowIn(tx, storeId, now)
    const waiting: WaitingElsewhere = {
      chats: await waitingChats(tx, storeId),
      argos: await argosToDoIn(tx, storeId, seat, now),
    }
    return {
      /** El día de hoy en la tienda: con él se dice «hoy», «mañana» o «ayer». */
      today,
      figures: {
        /** Cobrado hoy: solo con los totales del día. */
        collected: collected ? { cents: collected.cents, payments: collected.payments } : null,
        /** Por confirmar: cuántos pagos; el monto, solo con los totales del día. */
        toConfirm: {
          payments: pending.toConfirm.payments,
          cents: totals ? pending.toConfirm.cents : null,
        },
        /** Falta cobrar, sin lo que está por confirmar: solo con los totales del día. */
        due: totals ? pending.due : null,
        leaves: await leavesTodayIn(tx, storeId, today),
      },
      toDo: await toDoIn(tx, storeId, seat, today),
      waiting,
      setup: can(seat, "settings") ? await setupIn(tx, storeId, now) : null,
    }
  })
}
