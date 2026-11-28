import { accountCopy, type Db, orderPayment, saleOrder, storeCourier } from "@gestoria/db"
import { and, eq, sql } from "drizzle-orm"
import { GESTORIA_ACTOR, SOFI_ACTOR } from "./agente.js"
import { DEFAULT_TIME_ZONE, dayIn, isTimeZone, momentWords } from "./hora.js"
import { chargesOrders, linkStateIn, linkTokenIn } from "./pasarela.js"
import { prepareAt, REMIND_BEFORE_MS } from "./pasos.js"
import {
  cancelOrderIn,
  dayText,
  type LinkDeps,
  linkNotificationURL,
  lockOrder,
  logEvent,
  logOnce,
  notifyCustomer,
  type OrderRow,
  pad,
  storeRow,
} from "./pedidos.js"
import { balanceIn } from "./saldo.js"
import { openSecret } from "./secretos.js"

/**
 * Lo que un pedido hace solo (lienzo de Pedidos, tableros 5 y 14; ADR 0241). gestorIA no tiene
 * worker: la API da una vuelta cada pocos minutos (`index.ts`, en un solo servidor a la vez) y cada
 * cosa es una función de aquí, probada por separado. Corre con el dueño de la base, como lo demás
 * que hace el sistema por su cuenta, pero siempre dentro de la tienda de cada pedido, y anota en la
 * historia quién lo hizo: gestorIA (`GESTORIA_ACTOR`) o Sofi (`SOFI_ACTOR`). Cada cosa lleva su
 * clave (`logOnce`) o mira el estado con el pedido tomado: dar la vuelta otra vez no la repite.
 *
 * - El día de la entrega, desde las 8 a. m. de la tienda, anota «Preparando» y, si va en reparto
 *   propio sin repartidor, asigna al de siempre (`usualCourierIn`). Si no hay nadie, queda «Elegir
 *   repartidor» en «Te toca» (decisión 24). Sofi nunca asigna: lo hace gestorIA.
 * - Lo separado que vence sin pago se libera y el pedido se anula solo, como gestorIA; nunca si
 *   espera que una persona confirme una captura.
 * - Sofi recuerda el link una sola vez, 3 horas antes de que venza (decisión 34), con un texto
 *   fijo: nada lo escribe el modelo. Queda como aviso en la historia (WhatsApp llega con B2).
 * - Cuando una persona confirma lo que llegó de una captura y queda algo por cobrar, Sofi se lo
 *   cobra a la clienta (decisión 25): su link por el resto si la tienda cobra por link, o se lo
 *   pide por el mismo medio. Una vez por confirmación (`collectRestIn`).
 */

/** Lo que dice un pedido que gestorIA anuló porque lo separado venció. */
export const EXPIRED_REASON = "Pasaron 24 horas sin pago: se liberó lo separado"

/** Un link recién creado no se recuerda: la clienta lo acaba de recibir. */
const FRESH_LINK_MS = 3_600_000
/** A cuántos días mira gestorIA para saber quién es el repartidor de siempre de una zona. */
const USUAL_DAYS = 60

type Raw = Parameters<Parameters<Db["transaction"]>[0]>[0]
const asDb = (tx: Raw) => tx as unknown as Db

/** La hora de una tienda (su zona de IANA, o la de Lima si la guardada no vale). */
function zoneOf(timeZone: string | null): string {
  return timeZone && isTimeZone(timeZone) ? timeZone : DEFAULT_TIME_ZONE
}

const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name

/* ------------------------------------------------------------- el repartidor de siempre */

export interface UsualCourier {
  id: string
  name: string
  /** Por qué él: «es el único repartidor de la tienda», «el de siempre en Surco». */
  why: string
}

/**
 * A quién le asigna gestorIA un pedido de reparto propio (decisión 24): si la tienda tiene un solo
 * repartidor activo, ese; si no, el que más pedidos llevó a esa misma zona en los últimos 60 días;
 * si no hay ninguno, nadie (y una persona lo elige desde «Te toca»).
 *
 * `unavailable` son los que no pueden ese día: aquí se sumarán el cupo por franja, el feriado y «No
 * viene hoy» de Despachos, sin cambiar a quien llama.
 */
export async function usualCourierIn(
  tx: Db,
  storeId: string,
  order: Pick<OrderRow, "id" | "deliveryZone">,
  now: Date,
  options: { unavailable?: ReadonlySet<string> } = {},
): Promise<UsualCourier | null> {
  const active = await tx
    .select({ id: storeCourier.id, name: storeCourier.name, account: accountCopy.name })
    .from(storeCourier)
    .leftJoin(accountCopy, eq(accountCopy.userId, storeCourier.userId))
    .where(and(eq(storeCourier.storeId, storeId), eq(storeCourier.isActive, true)))
  const pool = active.filter((c) => !options.unavailable?.has(c.id))
  const nameOf = (c: (typeof active)[number]) => c.account ?? c.name
  const only = active.length === 1 ? pool[0] : undefined
  if (only) return { id: only.id, name: nameOf(only), why: "es el único repartidor de la tienda" }
  if (pool.length === 0 || !order.deliveryZone) return null
  const since = new Date(now.getTime() - USUAL_DAYS * 86_400_000)
  const [best] = (await tx.execute<{ id: string }>(sql`
    select o.courier_id as id from sale_order o
    where o.store_id = ${storeId} and o.test = false and o.id <> ${order.id}
      and o.state in ('en_camino', 'entregado') and o.delivery_zone = ${order.deliveryZone}
      and o.created_at >= ${since.toISOString()}::timestamptz
      and o.courier_id in (${sql.join(
        pool.map((c) => sql`${c.id}::uuid`),
        sql`, `,
      )})
    group by o.courier_id
    order by count(*) desc, max(o.created_at) desc
    limit 1`)) as { id: string }[]
  const chosen = best ? pool.find((c) => c.id === best.id) : undefined
  return chosen
    ? { id: chosen.id, name: nameOf(chosen), why: `el de siempre en ${order.deliveryZone}` }
    : null
}

/* --------------------------------------------------------------------- «Preparando» */

/**
 * El día de la entrega, desde las 8 a. m. de la tienda: cada pedido que sale ese día (o ya debía
 * salir) y nadie empacó anota «Preparando» una vez por día de entrega y, si va en reparto propio
 * sin repartidor, gestorIA le asigna al de siempre. El paso ya se ve desde que llegó su día
 * (`pasos.ts`); esto deja dicho quién lo movió y con quién sale.
 */
export async function prepareDueIn(
  ownerDb: Db,
  storeId: string,
  timeZone: string,
  now: Date,
): Promise<{ prepared: number; assigned: number }> {
  const today = dayIn(timeZone, now)
  const done = { prepared: 0, assigned: 0 }
  if (now < prepareAt(timeZone, today)) return done
  const due = (await ownerDb.execute<{ id: string }>(sql`
    select o.id from sale_order o
    where o.store_id = ${storeId} and o.test = false and o.state = 'por_salir'
      and o.packed_at is null and o.deliver_on <= ${today}::date
      and not exists (select 1 from order_event e where e.order_id = o.id
        and e.auto_key = 'preparando:' || o.deliver_on::text)
    order by o.number`)) as { id: string }[]
  for (const { id } of due)
    await ownerDb.transaction(async (raw) => {
      const tx = asDb(raw)
      const order = await lockOrder(tx, storeId, id)
      if (order.state !== "por_salir" || order.packedAt || !order.deliverOn) return
      if (order.deliverOn > today) return
      const needs = order.deliveryType === "DeliveryModeOwnFleet" && !order.courierId
      const courier = needs ? await usualCourierIn(tx, storeId, order, now) : null
      const noted = await logOnce(
        tx,
        storeId,
        id,
        GESTORIA_ACTOR,
        "preparando",
        `preparando:${order.deliverOn}`,
        {
          dia: dayText(order.deliverOn),
          ...(courier ? { repartidor: courier.name, porque: courier.why } : {}),
          ...(needs && !courier ? { sinRepartidor: true } : {}),
        },
      )
      if (!noted) return
      done.prepared++
      if (!courier) return
      await tx
        .update(saleOrder)
        .set({ courierId: courier.id, updatedAt: new Date() })
        .where(eq(saleOrder.id, id))
      await logEvent(tx, storeId, id, GESTORIA_ACTOR, "repartidor", {
        repartidor: courier.name,
        porque: courier.why,
        solo: true,
      })
      done.assigned++
    })
  return done
}

/* ------------------------------------------------------- lo separado que venció */

/**
 * Lo separado que venció sin pago (tablero 5): el pedido se anula solo, como gestorIA, y lo que
 * tenía separado vuelve a venderse. No si espera que una persona confirme una captura (ese no está
 * «por pagar»), ni uno de prueba.
 */
export async function cancelExpiredIn(ownerDb: Db, storeId: string, now: Date): Promise<number> {
  const expired = (await ownerDb.execute<{ id: string }>(sql`
    select o.id from sale_order o
    where o.store_id = ${storeId} and o.test = false and o.state = 'por_pagar'
      and o.held_until is not null and o.held_until <= ${now.toISOString()}::timestamptz
    order by o.number`)) as { id: string }[]
  let cancelled = 0
  for (const { id } of expired)
    await ownerDb.transaction(async (raw) => {
      const tx = asDb(raw)
      const order = await lockOrder(tx, storeId, id)
      if (order.state !== "por_pagar" || !order.heldUntil || order.heldUntil > now) return
      const [waiting] = (await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from order_payment
        where order_id = ${id} and status = 'por_confirmar'`)) as { n: number }[]
      if (Number(waiting?.n ?? 0) > 0) return
      await cancelOrderIn(tx, storeId, GESTORIA_ACTOR, id, EXPIRED_REASON, {
        mayCancelPaid: false,
        notify: false,
        auto: true,
      })
      cancelled++
    })
  return cancelled
}

/* ------------------------------------------------------- el recordatorio del link */

/**
 * Sofi recuerda el link una sola vez, 3 horas antes de que venza (decisión 34): un aviso con texto
 * fijo, en la historia del pedido, que se ve en «Lo que falta». Uno recién creado no se recuerda.
 */
export async function remindLinksIn(
  ownerDb: Db,
  storeId: string,
  timeZone: string,
  now: Date,
): Promise<number> {
  const soon = new Date(now.getTime() + REMIND_BEFORE_MS)
  const fresh = new Date(now.getTime() - FRESH_LINK_MS)
  const due = (await ownerDb.execute<{ id: string }>(sql`
    select o.id from sale_order o
    where o.store_id = ${storeId} and o.test = false and o.state = 'por_pagar'
      and o.link_url is not null and o.link_ref is not null
      and o.link_expires_at > ${now.toISOString()}::timestamptz
      and o.link_expires_at <= ${soon.toISOString()}::timestamptz
      and coalesce((select max(e.created_at) from order_event e
        where e.order_id = o.id and e.action = 'link'), o.created_at) <= ${fresh.toISOString()}::timestamptz
      and not exists (select 1 from order_event e where e.order_id = o.id
        and e.auto_key = 'recordatorio:' || o.link_ref)
    order by o.number`)) as { id: string }[]
  let reminded = 0
  for (const { id } of due)
    await ownerDb.transaction(async (raw) => {
      const tx = asDb(raw)
      const order = await lockOrder(tx, storeId, id)
      if (order.state !== "por_pagar" || !order.linkUrl || !order.linkRef || !order.linkExpiresAt)
        return
      if (order.linkExpiresAt <= now) return
      const { currency } = await storeRow(tx, storeId)
      const sent = await notifyCustomer(tx, order, SOFI_ACTOR, currency, "recordatorio", {
        url: order.linkUrl,
        name: firstName(order.customerName),
        until: momentWords(timeZone, order.linkExpiresAt, now),
        autoKey: `recordatorio:${order.linkRef}`,
      })
      if (sent) reminded++
    })
  return reminded
}

/* ------------------------------------------------------------- cobrar lo que falta */

export type RestResult = "link" | "mismo_medio" | null

/**
 * Sofi cobra lo que falta de un pago que no alcanzó (decisión 25, dinero): una persona confirmó lo
 * que llegó de una captura (`reviewPayment`, que deja `cobrarResto` en su historia) y el pedido
 * todavía debe. Con la pasarela cobrando de verdad, Sofi le deja a la clienta su link por el resto;
 * si no, se lo pide por el mismo medio. Queda en el saldo y en el seguimiento.
 *
 * Una vez por confirmación: la clave `cobro_resto:<pago>` se anota antes de llamar al proveedor, en
 * su propia transacción. Crear el link va fuera de la transacción; si el proveedor falla o no se
 * sabe si lo creó, no se reintenta a ciegas: Sofi le pide el resto por el mismo medio.
 */
export async function collectRestIn(
  ownerDb: Db,
  link: LinkDeps | null | undefined,
  storeId: string,
  orderId: string,
  paymentId: string,
): Promise<RestResult> {
  const prepared = await ownerDb.transaction(async (raw) => {
    const tx = asDb(raw)
    const order = await lockOrder(tx, storeId, orderId)
    if (order.test || order.paymentCollection === "al_recibir") return null
    if (order.state !== "por_salir" && order.state !== "en_camino") return null
    const balance = await balanceIn(tx, order)
    if (balance.dueCents <= 0 || balance.pendingCents > 0) return null
    const [payment] = await tx
      .select({
        amountCents: orderPayment.amountCents,
        methodName: orderPayment.methodName,
        status: orderPayment.status,
      })
      .from(orderPayment)
      .where(and(eq(orderPayment.id, paymentId), eq(orderPayment.orderId, orderId)))
    if (payment?.status !== "confirmado") return null
    const state = await linkStateIn(tx, storeId)
    const byLink = Boolean(link?.secretsKey) && chargesOrders(state) && state !== null
    const claimed = await logOnce(
      tx,
      storeId,
      orderId,
      SOFI_ACTOR,
      "cobro_resto",
      `cobro_resto:${paymentId}`,
      {
        monto: balance.dueCents,
        por: byLink ? "link" : "mismo_medio",
        medio: payment.methodName,
      },
    )
    if (!claimed) return null
    const { name, currency } = await storeRow(tx, storeId)
    const ask = { order, paidCents: payment.amountCents, dueCents: balance.dueCents, currency }
    if (!byLink || !state || !link?.secretsKey) {
      await notifyCustomer(tx, order, SOFI_ACTOR, currency, "resto", {
        paidCents: payment.amountCents,
        dueCents: balance.dueCents,
        method: payment.methodName,
      })
      return { kind: "mismo_medio" as const }
    }
    return {
      kind: "link" as const,
      ...ask,
      method: payment.methodName,
      storeName: name,
      provider: state.row.provider,
      token: openSecret(link.secretsKey, storeId, await linkTokenIn(tx, storeId)),
    }
  })
  if (!prepared) return null
  if (prepared.kind === "mismo_medio") return "mismo_medio"
  let created: { url: string; ref: string } | null = null
  try {
    created = await link!.adapters[prepared.provider].create(prepared.token, {
      id: orderId,
      number: pad(prepared.order.number),
      storeName: prepared.storeName,
      totalCents: prepared.dueCents,
      currency: prepared.currency,
      expiresAt: null,
      notificationURL: linkNotificationURL(link!, storeId),
      title: `Pedido ${pad(prepared.order.number)} · ${prepared.storeName} · lo que falta`,
      idempotencyKey: `gestoria-${orderId}-resto-${paymentId}`,
    })
  } catch (error) {
    // No se sabe si el proveedor lo creó: no se pide otro. Sofi le pide el resto por el mismo medio.
    console.warn(`gestoria-api: no se pudo crear el link por lo que falta del pedido ${orderId}`, error)
  }
  return ownerDb.transaction(async (raw) => {
    const tx = asDb(raw)
    const order = await lockOrder(tx, storeId, orderId)
    const balance = await balanceIn(tx, order)
    // Pagó entre medio (o se anuló): el link nuevo no se guarda ni se le manda.
    if (balance.dueCents !== prepared.dueCents || order.state === "anulado") return null
    if (!created) {
      await notifyCustomer(tx, order, SOFI_ACTOR, prepared.currency, "resto", {
        paidCents: prepared.paidCents,
        dueCents: prepared.dueCents,
        method: prepared.method,
      })
      return "mismo_medio"
    }
    await tx
      .update(saleOrder)
      .set({
        linkUrl: created.url,
        linkRef: created.ref,
        linkExpiresAt: null,
        linkCents: prepared.dueCents,
        updatedAt: new Date(),
      })
      .where(eq(saleOrder.id, orderId))
    await logEvent(tx, storeId, orderId, SOFI_ACTOR, "link", {
      proveedor: prepared.provider,
      monto: prepared.dueCents,
      resto: true,
    })
    await notifyCustomer(tx, order, SOFI_ACTOR, prepared.currency, "resto", {
      url: created.url,
      paidCents: prepared.paidCents,
      dueCents: prepared.dueCents,
    })
    return "link"
  })
}

/**
 * Lo que falta cobrar y Sofi todavía no pidió: las confirmaciones de las últimas 24 horas que dejaron
 * `cobrarResto` y no tienen su clave. Con `orderId`, solo las de ese pedido (lo llama la confirmación
 * misma, recién guardada); sin él, las de todas las tiendas (la vuelta, por si la API se cortó entre
 * medio).
 */
export async function collectPendingRests(
  ownerDb: Db,
  link: LinkDeps | null | undefined,
  now: Date,
  only?: { storeId: string; orderId: string },
): Promise<number> {
  const since = new Date(now.getTime() - 86_400_000)
  const pending = (await ownerDb.execute<{ store_id: string; order_id: string; payment_id: string }>(sql`
    select e.store_id, e.order_id, e.detail->>'cobrarResto' as payment_id
    from order_event e
    where e.action = 'pago_confirmado' and e.detail ? 'cobrarResto'
      and e.created_at >= ${since.toISOString()}::timestamptz
      ${only ? sql`and e.store_id = ${only.storeId} and e.order_id = ${only.orderId}` : sql``}
      and not exists (select 1 from order_event c where c.order_id = e.order_id
        and c.auto_key = 'cobro_resto:' || (e.detail->>'cobrarResto'))
    order by e.created_at`)) as { store_id: string; order_id: string; payment_id: string }[]
  let asked = 0
  for (const row of pending) {
    try {
      if (await collectRestIn(ownerDb, link, row.store_id, row.order_id, row.payment_id)) asked++
    } catch (error) {
      console.error(`gestoria-api: Sofi no pudo cobrar lo que falta del pedido ${row.order_id}`, error)
    }
  }
  return asked
}

/* ---------------------------------------------------------------------- la vuelta */

export interface OrderRound {
  prepared: number
  assigned: number
  cancelled: number
  reminded: number
  collected: number
}

/**
 * Una vuelta por las tiendas con pedidos abiertos: cada una con su hora. Lo que falla en una tienda
 * no frena a las demás: queda en el registro y se intenta en la vuelta siguiente.
 */
export async function runOrderRound(
  ownerDb: Db,
  link: LinkDeps | null | undefined,
  now = new Date(),
): Promise<OrderRound> {
  const run: OrderRound = { prepared: 0, assigned: 0, cancelled: 0, reminded: 0, collected: 0 }
  const stores = (await ownerDb.execute<{ id: string; time_zone: string | null }>(sql`
    select s.id, s.time_zone from store s
    where exists (select 1 from sale_order o where o.store_id = s.id and o.test = false
      and o.state in ('por_pagar', 'por_confirmar', 'por_salir'))`)) as {
    id: string
    time_zone: string | null
  }[]
  for (const store of stores) {
    const timeZone = zoneOf(store.time_zone)
    try {
      const prepared = await prepareDueIn(ownerDb, store.id, timeZone, now)
      run.prepared += prepared.prepared
      run.assigned += prepared.assigned
      run.cancelled += await cancelExpiredIn(ownerDb, store.id, now)
      run.reminded += await remindLinksIn(ownerDb, store.id, timeZone, now)
    } catch (error) {
      console.error(`gestoria-api: la vuelta de pedidos falló en la tienda ${store.id}`, error)
    }
  }
  run.collected = await collectPendingRests(ownerDb, link, now)
  return run
}
