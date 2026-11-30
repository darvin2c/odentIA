import {
  type Db,
  orderEvent,
  orderPayment,
  promotion,
  promotionAd,
  promotionPost,
  saleOrder,
} from "@gestoria/db"
import { readMetaAdStatus, setMetaAdStatus } from "@odentia/channels"
import { and, eq, gte, inArray, isNotNull, isNull, lt, lte, or, sql } from "drizzle-orm"
import { GESTORIA_ACTOR, SOFI_ACTOR } from "./agent.js"
import { balanceIn } from "./balance.js"
import { holidaysIn, placesIn } from "./courier-availability.js"
import { slotWords } from "./delivery.js"
import { PROOF_WAIT_MS } from "./home.js"
import { formatMoney } from "./money.js"
import { changeOf } from "./on-delivery.js"
import {
  backSql,
  FRESH_LINK_MS,
  firstName,
  prepareAt,
  preparedKeySql,
  REMIND_BEFORE_MS,
} from "./order-steps.js"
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
  trySale,
  withLinkToken,
} from "./orders.js"
import { createsLinks, linkAdapterOf, linkStateIn, linkTokenIn } from "./payment-gateway.js"
import { readAdNumbers, stateFromMeta, stopReason } from "./promotion-ads.js"
import {
  connectionOf,
  featuresIn,
  isOver,
  type MetaDeps,
  readPostNumbers,
  STUCK_SENDING_MS,
  sendPost,
} from "./promotion-meta.js"
import { openAgentExchangesIn } from "./return-cases.js"
import { openSecret } from "./secrets.js"
import { dayIn, momentWords, storeClockIn, zoneOr } from "./time.js"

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
 * - Cuando una persona confirma una captura que no alcanza para el pedido (anotada por lo que dice
 *   o confirmada por menos) y lo que falta no se cobra al recibir, Sofi se lo cobra a la clienta
 *   (decisión 25): su link por el resto si la tienda cobra por link, o se lo pide por el mismo
 *   medio. Una vez por confirmación (`collectRestIn`).
 * - El día de la entrega, desde las 8 a. m., Sofi le recuerda lo que paga al recibir y le ofrece su
 *   link para pagar ya, así no espera el vuelto (decisión 6 del lienzo de Pedidos, `remindPayBeforeIn`).
 *   Una vez por día de entrega.
 */

/**
 * Cuánto espera gestorIA, después de que vence lo separado, para anular el pedido (dinero): un pago
 * o una captura que llega en ese mismo momento (el aviso de la pasarela puede tardar unos
 * segundos o minutos) encuentra el pedido abierto y no se pierde. Lo separado ya se liberó al vencer.
 */
export const CANCEL_GRACE_MS = 10 * 60_000

/** Lo que dice un pedido que gestorIA anuló porque lo separado venció. */
export const EXPIRED_REASON = "Venció lo separado sin pago: se liberó lo que llevaba"

/** A cuántos días mira gestorIA para saber quién es el repartidor de siempre de una zona. */
const USUAL_DAYS = 60

type Raw = Parameters<Parameters<Db["transaction"]>[0]>[0]
const asDb = (tx: Raw) => tx as unknown as Db

/**
 * Lo de un pedido, en su transacción: si falla (un pedido que ya no se puede anular, otro que se
 * cruzó), queda en el registro y los demás de la tienda siguen. La vuelta siguiente lo intenta otra
 * vez si todavía le toca.
 */
async function eachOrder(
  ownerDb: Db,
  what: string,
  ids: string[],
  fn: (tx: Db, orderId: string) => Promise<boolean>,
): Promise<number> {
  let done = 0
  for (const id of ids)
    try {
      if (await ownerDb.transaction((raw) => fn(asDb(raw), id))) done++
    } catch (error) {
      console.error(`gestoria-api: ${what} falló en el pedido ${id}`, error)
    }
  return done
}

/* ------------------------------------------------------------- el repartidor de siempre */

export interface UsualCourier {
  id: string
  name: string
  /** Por qué él: «es el único repartidor de la tienda», «el de siempre en Surco». */
  why: string
}

/**
 * A quién le asigna gestorIA un pedido de reparto propio (decisión 24 del lienzo de Pedidos): si
 * la tienda tiene un solo repartidor activo, ese; si no, el que más pedidos llevó a esa misma zona
 * en los últimos 60 días; si no hay ninguno, nadie (y una persona lo elige desde «Te toca»).
 *
 * Solo entre los que pueden ese día (decisiones 20 y 21 del lienzo de Despachos): un feriado nadie
 * reparte; quien no viene ese día no cuenta; ni quien ya tiene su cupo en la franja del pedido
 * (sin cupo, nunca está lleno). `unavailable` suma otros que no van, y `extra` lo que ya se le dio
 * a cada uno en esa vuelta («día/repartidor/franja» → cuántas), para «Kevin no viene hoy».
 * `freest`: si nadie es el de siempre, el que menos lleva en esa franja (lo que propone «No viene
 * hoy»; la vuelta de las 8 no lo usa: ahí una persona elige).
 */
export async function usualCourierIn(
  tx: Db,
  storeId: string,
  order: Pick<OrderRow, "id" | "deliveryZone" | "deliverOn" | "slotStart" | "slotEnd">,
  now: Date,
  options: {
    day?: string
    unavailable?: ReadonlySet<string>
    extra?: ReadonlyMap<string, number>
    freest?: boolean
  } = {},
): Promise<UsualCourier | null> {
  const { today } = await storeClockIn(tx, storeId, now)
  const day = options.day ?? (order.deliverOn && order.deliverOn > today ? order.deliverOn : today)
  if ((await holidaysIn(tx, storeId, day, day)).has(day)) return null
  const slot =
    order.slotStart === null || order.slotEnd === null
      ? null
      : { start: order.slotStart, end: order.slotEnd }
  const places = await placesIn(tx, storeId, day, slot, today, {
    except: order.id,
    extra: options.extra,
  })
  const pool = places.filter((c) => !c.absent && !c.full && !options.unavailable?.has(c.id))
  const only = places.length === 1 ? pool[0] : undefined
  if (only) return { id: only.id, name: only.name, why: "es el único repartidor de la tienda" }
  if (pool.length === 0) return null
  const since = new Date(now.getTime() - USUAL_DAYS * 86_400_000)
  const [best] = order.deliveryZone
    ? ((await tx.execute<{ id: string }>(sql`
    select o.courier_id as id from sale_order o
    where o.store_id = ${storeId} and o.test = false and o.id <> ${order.id}
      and o.state in ('on_the_way', 'delivered') and o.delivery_zone = ${order.deliveryZone}
      and o.created_at >= ${since.toISOString()}::timestamptz
      and o.courier_id in (${sql.join(
        pool.map((c) => sql`${c.id}::uuid`),
        sql`, `,
      )})
    group by o.courier_id
    order by count(*) desc, max(o.created_at) desc
    limit 1`)) as { id: string }[])
    : []
  const chosen = best ? pool.find((c) => c.id === best.id) : undefined
  if (chosen)
    return { id: chosen.id, name: chosen.name, why: `el de siempre en ${order.deliveryZone}` }
  if (!options.freest) return null
  const freest = [...pool].sort((a, b) => a.load - b.load || a.name.localeCompare(b.name, "es"))[0]
  return freest
    ? { id: freest.id, name: freest.name, why: "el que menos lleva en esa franja" }
    : null
}

/* --------------------------------------------------------------------- «Preparando» */

/**
 * El día de la entrega, desde las 8 a. m. de la tienda: cada pedido que sale ese día (o ya debía
 * salir) y nadie empacó anota «Preparando» una vez por día de entrega y, si va en reparto propio
 * sin repartidor, gestorIA le asigna al de siempre. El paso ya se ve desde que llegó su día
 * (`order-steps.ts`); esto deja dicho quién lo movió y con quién sale.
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
  // Un feriado la tienda no reparte: lo que quedó ese día lo pasa una persona («Te toca»).
  if ((await holidaysIn(ownerDb, storeId, today, today)).has(today)) return done
  // Sin día sale apenas esté: se prepara una vez (su clave es `preparing:no-day`).
  const due = (await ownerDb.execute<{ id: string }>(sql`
    select o.id from sale_order o
    where o.store_id = ${storeId} and o.test = false and o.state = 'to_ship'
      and o.packed_at is null and (o.deliver_on is null or o.deliver_on <= ${today}::date)
      and ${backSql("o")} is null
      and not exists (select 1 from order_event e where e.order_id = o.id
        and e.auto_key = ${preparedKeySql("o")})
    order by o.number`)) as { id: string }[]
  done.prepared = await eachOrder(
    ownerDb,
    "pasar a «Preparando»",
    due.map((row) => row.id),
    async (tx, id) => {
      const order = await lockOrder(tx, storeId, id)
      if (order.state !== "to_ship" || order.packedAt) return false
      if (order.deliverOn && order.deliverOn > today) return false
      const needs = order.deliveryType === "DeliveryModeOwnFleet" && !order.courierId
      const courier = needs ? await usualCourierIn(tx, storeId, order, now) : null
      const noted = await logOnce(
        tx,
        storeId,
        id,
        GESTORIA_ACTOR,
        "preparing",
        `preparing:${order.deliverOn ?? "no-day"}`,
        {
          ...(order.deliverOn ? { day: dayText(order.deliverOn) } : {}),
          ...(needs && !courier ? { noCourier: true } : {}),
        },
      )
      if (!noted) return false
      if (!courier) return true
      await tx
        .update(saleOrder)
        .set({ courierId: courier.id, updatedAt: new Date() })
        .where(eq(saleOrder.id, id))
      await logEvent(tx, storeId, id, GESTORIA_ACTOR, "courier", {
        courier: courier.name,
        why: courier.why,
        auto: true,
      })
      done.assigned++
      return true
    },
  )
  return done
}

/* ------------------------------------------------------- lo separado que venció */

/**
 * Lo separado que venció sin pago (tablero 5): el pedido se anula solo, como gestorIA, y lo que
 * tenía separado vuelve a venderse. No si espera que una persona confirme una captura (ese no está
 * «por pagar»), ni uno de prueba.
 */
export async function cancelExpiredIn(ownerDb: Db, storeId: string, now: Date): Promise<number> {
  // Lo separado se libera al vencer; el pedido se anula pasados unos minutos más (dinero).
  const limit = new Date(now.getTime() - CANCEL_GRACE_MS)
  const expired = (await ownerDb.execute<{ id: string }>(sql`
    select o.id from sale_order o
    where o.store_id = ${storeId} and o.test = false and o.state = 'to_pay'
      and o.held_until is not null and o.held_until <= ${limit.toISOString()}::timestamptz
    order by o.number`)) as { id: string }[]
  return eachOrder(
    ownerDb,
    "anular lo separado que venció",
    expired.map((row) => row.id),
    async (tx, id) => {
      // Con el pedido tomado: lo que entró mientras tanto (una captura, un pago por el link) ya
      // lo cambió, y aquí se ve.
      const order = await lockOrder(tx, storeId, id)
      if (order.state !== "to_pay" || !order.heldUntil || order.heldUntil > limit) return false
      const [paid] = (await tx.execute<{ n: number }>(sql`
        select count(*)::int as n from order_payment
        where order_id = ${id} and status in ('to_confirm', 'confirmed')`)) as { n: number }[]
      if (Number(paid?.n ?? 0) > 0) return false
      await cancelOrderIn(tx, storeId, GESTORIA_ACTOR, id, EXPIRED_REASON, {
        mayCancelPaid: false,
        notify: false,
        auto: true,
      })
      return true
    },
  )
}

/* ------------------------------------------------- la captura que nadie revisó */

/**
 * La captura que espera hace 30 minutos (lienzo de pasarelas, tablero 15): gestorIA lo anota una vez
 * por pago en la historia (`proof_waiting`, con su clave) y el aviso al celular se lo recuerda a
 * quien confirma pagos (Dueño, Administrador o Ventas). Nunca se anula ni se confirma sola: confirmar
 * es de una persona. Lo de prueba no.
 */
export async function remindProofsIn(ownerDb: Db, storeId: string, now: Date): Promise<number> {
  const since = new Date(now.getTime() - PROOF_WAIT_MS)
  const due = (await ownerDb.execute<{ order_id: string; id: string }>(sql`
    select p.order_id, p.id from order_payment p join sale_order o on o.id = p.order_id
    where p.store_id = ${storeId} and o.test = false and p.status = 'to_confirm'
      and p.created_at <= ${since.toISOString()}::timestamptz
      -- Solo lo de hoy y de un pedido que sigue abierto: lo viejo no se recuerda de golpe.
      and p.created_at > ${new Date(now.getTime() - 86_400_000).toISOString()}::timestamptz
      and o.state not in ('cancelled', 'delivered')
      and not exists (select 1 from order_event e where e.order_id = p.order_id
        and e.auto_key = 'proof_waiting:' || p.id::text)
    order by p.created_at`)) as { order_id: string; id: string }[]
  let done = 0
  for (const row of due)
    done += await eachOrder(ownerDb, "recordar la captura", [row.order_id], async (tx, id) => {
      const [payment] = await tx
        .select()
        .from(orderPayment)
        .where(and(eq(orderPayment.id, row.id), eq(orderPayment.orderId, id)))
      if (!payment || payment.status !== "to_confirm") return false
      return logOnce(tx, storeId, id, GESTORIA_ACTOR, "proof_waiting", `proof_waiting:${row.id}`, {
        paymentId: row.id,
        amountCents: payment.amountCents,
        methodName: payment.methodName,
      })
    })
  return done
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
    where o.store_id = ${storeId} and o.test = false and o.state = 'to_pay'
      and o.link_url is not null and o.link_ref is not null
      and o.link_expires_at > ${now.toISOString()}::timestamptz
      -- Con la pasarela desconectada, vencida o sin permiso, el link ya no se cobra: no se recuerda.
      and exists (select 1 from store_payment_link l where l.store_id = o.store_id
        and l.revoked_at is null
        and (l.expires_at is null or l.expires_at > ${now.toISOString()}::timestamptz))
      and o.link_expires_at <= ${soon.toISOString()}::timestamptz
      and coalesce((select max(e.created_at) from order_event e
        where e.order_id = o.id and e.action = 'link'), o.created_at) <= ${fresh.toISOString()}::timestamptz
      and not exists (select 1 from order_event e where e.order_id = o.id
        and e.auto_key = 'reminder:' || o.link_ref)
    order by o.number`)) as { id: string }[]
  return eachOrder(
    ownerDb,
    "recordar el link",
    due.map((row) => row.id),
    async (tx, id) => {
      const order = await lockOrder(tx, storeId, id)
      if (order.state !== "to_pay" || !order.linkUrl || !order.linkRef || !order.linkExpiresAt)
        return false
      if (order.linkExpiresAt <= now) return false
      const { currency } = await storeRow(tx, storeId)
      const sent = await notifyCustomer(tx, order, SOFI_ACTOR, currency, "reminder", {
        url: order.linkUrl,
        linkCents: order.linkCents,
        name: firstName(order.customerName),
        until: momentWords(timeZone, order.linkExpiresAt, now),
        autoKey: `reminder:${order.linkRef}`,
      })
      return sent !== null
    },
  )
}

/* ------------------------------------------------------------- cobrar lo que falta */

export type RestResult = "link" | "mismo_medio" | null

/** Lo que identifica una confirmación que no alcanzó: el pago y la confirmación (su id, del evento). */
export interface RestAsk {
  storeId: string
  orderId: string
  paymentId: string
  confirmationId: string
}

/** Si quedó a medias (la API se cortó con el proveedor), se termina pasado este tiempo. */
const UNFINISHED_MS = 10 * 60_000

/** El aviso de Sofi con lo que falta: una vez por confirmación (`rest_notice:<confirmación>`). */
async function askRest(
  tx: Db,
  order: OrderRow,
  currency: string,
  confirmationId: string,
  amounts: { paidCents: number; dueCents: number; method: string },
  url: string | null,
) {
  return notifyCustomer(tx, order, SOFI_ACTOR, currency, "rest", {
    paidCents: amounts.paidCents,
    dueCents: amounts.dueCents,
    ...(url ? { url } : { method: amounts.method }),
    autoKey: `rest_notice:${confirmationId}`,
  })
}

/**
 * Sofi cobra lo que falta de un Yape que no alcanzó (decisión 25, dinero): una persona confirmó una
 * captura que no alcanza para el pedido (`reviewPayment`, que deja `cobrarResto` en su historia), el
 * pedido no se paga al recibir y todavía debe. Con la pasarela cobrando de verdad, Sofi le deja a la clienta su link por
 * el resto; si no, se lo pide por el mismo medio. Queda en el saldo y en el seguimiento.
 *
 * Una vez por confirmación: la clave `balance_request:<confirmación>` se anota antes de llamar al
 * proveedor, en su propia transacción, y el aviso lleva la suya (`rest_notice:<confirmación>`).
 * Crear el link va fuera de la transacción; si el proveedor falla o no se sabe si lo creó, no se
 * reintenta a ciegas: Sofi le pide el resto por el mismo medio. Si la API se corta entre medio, la
 * vuelta lo termina así (`finishUnfinishedRests`).
 */
export async function collectRestIn(
  ownerDb: Db,
  link: LinkDeps | null | undefined,
  ask: RestAsk,
): Promise<RestResult> {
  const { storeId, orderId } = ask
  const prepared = await ownerDb.transaction(async (raw) => {
    const tx = asDb(raw)
    const order = await lockOrder(tx, storeId, orderId)
    if (order.test || order.paymentCollection === "on_delivery") return null
    if (order.state !== "to_ship" && order.state !== "on_the_way") return null
    const balance = await balanceIn(tx, order)
    if (balance.dueCents <= 0 || balance.pendingCents > 0) return null
    const [payment] = await tx
      .select({
        amountCents: orderPayment.amountCents,
        methodName: orderPayment.methodName,
        status: orderPayment.status,
      })
      .from(orderPayment)
      .where(and(eq(orderPayment.id, ask.paymentId), eq(orderPayment.orderId, orderId)))
    if (payment?.status !== "confirmed") return null
    const claimed = await logOnce(
      tx,
      storeId,
      orderId,
      SOFI_ACTOR,
      "balance_request",
      `balance_request:${ask.confirmationId}`,
      { amountCents: balance.dueCents, methodName: payment.methodName },
    )
    if (!claimed) return null
    const { name, currency } = await storeRow(tx, storeId)
    const amounts = {
      paidCents: payment.amountCents,
      dueCents: balance.dueCents,
      method: payment.methodName,
    }
    const state = await linkStateIn(tx, storeId)
    if (!link?.secretsKey || !state || !createsLinks(state)) {
      await askRest(tx, order, currency, ask.confirmationId, amounts, null)
      return { kind: "mismo_medio" as const }
    }
    return {
      kind: "link" as const,
      order,
      currency,
      amounts,
      storeName: name,
      provider: state.row.provider,
      sealed: await linkTokenIn(tx, storeId),
    }
  })
  if (!prepared) return null
  if (prepared.kind === "mismo_medio") return "mismo_medio"
  let created: { url: string; ref: string } | null = null
  try {
    const token = openSecret(link!.secretsKey!, storeId, prepared.sealed)
    // Si Mercado Pago ya no reconoce el token, la pasarela queda «sin permiso» (`withLinkToken`).
    created = await withLinkToken(link!, storeId, prepared.sealed, () =>
      linkAdapterOf(link!.adapters, prepared.provider).create(token, {
        id: orderId,
        number: prepared.order.code,
        storeName: prepared.storeName,
        totalCents: prepared.amounts.dueCents,
        currency: prepared.currency,
        expiresAt: null,
        notificationURL: linkNotificationURL(link!, storeId),
        title: `Pedido ${prepared.order.code} · ${prepared.storeName} · lo que falta`,
        idempotencyKey: `gestoria-${orderId}-resto-${ask.confirmationId}`,
      }),
    )
  } catch (error) {
    // No se sabe si el proveedor lo creó: no se pide otro. Sofi le pide el resto por el mismo medio.
    console.warn(
      `gestoria-api: no se pudo crear el link por lo que falta del pedido ${orderId}`,
      error,
    )
  }
  return ownerDb.transaction(async (raw) => {
    const tx = asDb(raw)
    const order = await lockOrder(tx, storeId, orderId)
    const balance = await balanceIn(tx, order)
    // Pagó entre medio (o se anuló): el link nuevo no se guarda ni se le manda.
    if (balance.dueCents !== prepared.amounts.dueCents || order.state === "cancelled") return null
    if (!created) {
      await askRest(tx, order, prepared.currency, ask.confirmationId, prepared.amounts, null)
      return "mismo_medio"
    }
    const sent = await askRest(
      tx,
      order,
      prepared.currency,
      ask.confirmationId,
      prepared.amounts,
      created.url,
    )
    // Si el aviso ya salió por el mismo medio (la vuelta lo terminó), el link no se guarda.
    if (!sent) return null
    await tx
      .update(saleOrder)
      .set({
        linkUrl: created.url,
        linkRef: created.ref,
        linkExpiresAt: null,
        linkCents: prepared.amounts.dueCents,
        updatedAt: new Date(),
      })
      .where(eq(saleOrder.id, orderId))
    await logEvent(tx, storeId, orderId, SOFI_ACTOR, "link", {
      provider: prepared.provider,
      amountCents: prepared.amounts.dueCents,
      rest: true,
    })
    return "link"
  })
}

/**
 * Lo que falta cobrar y Sofi todavía no pidió: de cada pedido que ya sale, su última confirmación
 * que dejó `cobrarResto`, si no tiene su clave. Sin ventana de horas: si la vuelta tarda, no se
 * pierde; con la clave, no se repite. Con `only`, solo la de ese pedido (lo llama la confirmación
 * misma, recién guardada); sin él, las de todas las tiendas (la vuelta, por si la API se cortó
 * entre medio).
 */
export async function collectPendingRests(
  ownerDb: Db,
  link: LinkDeps | null | undefined,
  now: Date,
  only?: { storeId: string; orderId: string },
): Promise<number> {
  // Sin ventana de horas (dinero): si la vuelta tarda, lo que falta no se pierde. De cada pedido
  // abierto, solo su última confirmación que dejó algo por cobrar: una anterior ya no se pide.
  const pending = (await ownerDb.execute<{
    store_id: string
    order_id: string
    payment_id: string
    confirmation_id: string
  }>(sql`
    select last.store_id, last.order_id, last.payment_id, last.confirmation_id
    from (
      select distinct on (e.order_id) e.store_id, e.order_id, e.detail->>'paymentId' as payment_id,
        e.detail->>'collectRest' as confirmation_id, e.created_at
      from sale_order o join order_event e on e.order_id = o.id
      where o.state in ('to_ship', 'on_the_way')
        and e.action = 'payment_confirmed' and e.detail ? 'collectRest' and e.detail ? 'paymentId'
        ${only ? sql`and e.store_id = ${only.storeId} and e.order_id = ${only.orderId}` : sql``}
      order by e.order_id, e.created_at desc, e.seq desc
    ) last
    where not exists (select 1 from order_event c where c.order_id = last.order_id
      and c.auto_key = 'balance_request:' || last.confirmation_id)
    order by last.created_at`)) as {
    store_id: string
    order_id: string
    payment_id: string
    confirmation_id: string
  }[]
  let asked = 0
  for (const row of pending) {
    try {
      const done = await collectRestIn(ownerDb, link, {
        storeId: row.store_id,
        orderId: row.order_id,
        paymentId: row.payment_id,
        confirmationId: row.confirmation_id,
      })
      if (done) asked++
    } catch (error) {
      console.error(
        `gestoria-api: Sofi no pudo cobrar lo que falta del pedido ${row.order_id}`,
        error,
      )
    }
  }
  return asked
}

/**
 * Lo que quedó a medias: Sofi anotó que cobra lo que falta, la API se cortó con el proveedor y el
 * aviso no salió. Pasados 10 minutos no se vuelve a pedir el link (no se sabe si se creó): Sofi le
 * pide el resto por el mismo medio, si todavía lo debe.
 */
export async function finishUnfinishedRests(ownerDb: Db, now: Date): Promise<number> {
  // Sin ventana de horas, como `collectPendingRests`: lo que quedó a medias se termina aunque la
  // vuelta tarde.
  const before = new Date(now.getTime() - UNFINISHED_MS)
  const open = (await ownerDb.execute<{
    store_id: string
    order_id: string
    confirmation_id: string
  }>(sql`
    select c.store_id, c.order_id, substr(c.auto_key, length('balance_request:') + 1) as confirmation_id
    from sale_order o join order_event c on c.order_id = o.id
    where o.state in ('to_ship', 'on_the_way')
      and c.action = 'balance_request' and c.auto_key like 'balance_request:%'
      and c.created_at <= ${before.toISOString()}::timestamptz
      and not exists (select 1 from order_event a where a.order_id = c.order_id
        and a.auto_key = 'rest_notice:' || substr(c.auto_key, length('balance_request:') + 1))`)) as {
    store_id: string
    order_id: string
    confirmation_id: string
  }[]
  let finished = 0
  for (const row of open)
    finished += await eachOrder(
      ownerDb,
      "terminar el cobro de lo que falta",
      [row.order_id],
      async (tx, id) => {
        const order = await lockOrder(tx, row.store_id, id)
        const balance = await balanceIn(tx, order)
        if (order.state === "cancelled" || balance.dueCents <= 0 || balance.pendingCents > 0)
          return false
        const [claim] = (await tx.execute<{ medio: string | null }>(sql`
        select detail->>'methodName' as medio from order_event
        where order_id = ${id} and auto_key = ${`balance_request:${row.confirmation_id}`}`)) as {
          medio: string | null
        }[]
        const { currency } = await storeRow(tx, row.store_id)
        const sent = await askRest(
          tx,
          order,
          currency,
          row.confirmation_id,
          {
            paidCents: balance.confirmedCents - balance.refundedCents,
            dueCents: balance.dueCents,
            method: claim?.medio ?? "el mismo medio",
          },
          null,
        )
        return sent !== null
      },
    )
  return finished
}

/* ------------------------------------------------------------------ pagar antes */

/**
 * Pagar antes (decisión 6 del lienzo de Pedidos): el día de la entrega, desde las 8 a. m. de la
 * tienda, Sofi le recuerda a la clienta que paga al recibir (o a la que debe algo que se cobra en la
 * puerta, como el viaje de otro día) cuánto es, con su vuelto si dijo con cuánto paga, y le ofrece
 * su link para pagar ya y no esperar el vuelto. Una vez por día de entrega: la clave
 * `antes:<día>` se anota antes de llamar al proveedor, y el aviso lleva la suya (`before_notice:<día>`).
 * Si la API se corta entre medio, pasados 10 minutos el aviso sale sin link (no se sabe si se creó).
 * Si paga con ese link, ya no debe nada y quien entrega no cobra en la puerta (el link es por lo que
 * falta, como el de `collectRestIn`).
 *
 * El link se crea fuera de la transacción y no se reintenta: si el proveedor falla, el aviso sale
 * sin link. Sin la pasarela cobrando de verdad, el aviso solo le recuerda el monto. Solo en reparto
 * propio, y no lo que vuelve a la tienda.
 */
export async function remindPayBeforeIn(
  ownerDb: Db,
  link: LinkDeps | null | undefined,
  storeId: string,
  timeZone: string,
  now: Date,
): Promise<number> {
  const today = dayIn(timeZone, now)
  if (now < prepareAt(timeZone, today)) return 0
  const key = `before_notice:${today}`
  const due = (await ownerDb.execute<{ id: string }>(sql`
    select o.id from sale_order o join order_balance b on b.order_id = o.id
    where o.store_id = ${storeId} and o.test = false and o.state = 'to_ship'
      and o.delivery_type = 'DeliveryModeOwnFleet' and o.deliver_on = ${today}::date
      and b.due_cents > 0 and b.pending_cents = 0
      and ${backSql("o")} is null
      and not exists (select 1 from order_event e where e.order_id = o.id and e.auto_key = ${key})
    order by o.number`)) as { id: string }[]
  let reminded = 0
  for (const { id } of due)
    try {
      if (await remindPayBefore(ownerDb, link, storeId, id, today, now)) reminded++
    } catch (error) {
      console.error(`gestoria-api: Sofi no pudo recordar el pago del pedido ${id}`, error)
    }
  return reminded
}

/** El recordatorio de un pedido: la clave, el link (fuera de la transacción) y el aviso. */
async function remindPayBefore(
  ownerDb: Db,
  link: LinkDeps | null | undefined,
  storeId: string,
  orderId: string,
  today: string,
  now: Date,
): Promise<boolean> {
  const prepared = await ownerDb.transaction(async (raw) => {
    const tx = asDb(raw)
    const order = await lockOrder(tx, storeId, orderId)
    if (order.state !== "to_ship" || order.deliverOn !== today) return null
    const balance = await balanceIn(tx, order)
    if (balance.dueCents <= 0 || balance.pendingCents > 0) return null
    const claimed = await logOnce(
      tx,
      storeId,
      orderId,
      SOFI_ACTOR,
      "payment_reminder",
      `before_delivery:${today}`,
      {
        amountCents: balance.dueCents,
      },
    )
    const { name, currency } = await storeRow(tx, storeId)
    if (!claimed) {
      // Quedó a medias: la API se cortó con el proveedor. Pasado un rato, el aviso sale sin link.
      const [claim] = await tx
        .select({ at: orderEvent.createdAt })
        .from(orderEvent)
        .where(
          and(eq(orderEvent.orderId, orderId), eq(orderEvent.autoKey, `before_delivery:${today}`)),
        )
      if (!claim || claim.at.getTime() > now.getTime() - UNFINISHED_MS) return null
      await askPayBefore(tx, order, currency, today, balance.dueCents, null)
      return { kind: "listo" as const }
    }
    const state = await linkStateIn(tx, storeId)
    // El link que ya tiene por lo mismo (el del resto, o uno de antes) sirve igual.
    const current =
      order.linkUrl && order.linkCents === balance.dueCents && !order.linkExpiresAt
        ? order.linkUrl
        : null
    if (current || !link?.secretsKey || !state || !createsLinks(state)) {
      await askPayBefore(tx, order, currency, today, balance.dueCents, current)
      return { kind: "listo" as const }
    }
    return {
      kind: "link" as const,
      order,
      currency,
      dueCents: balance.dueCents,
      storeName: name,
      provider: state.row.provider,
      sealed: await linkTokenIn(tx, storeId),
    }
  })
  if (!prepared) return false
  if (prepared.kind === "listo") return true
  let created: { url: string; ref: string } | null = null
  try {
    const token = openSecret(link!.secretsKey!, storeId, prepared.sealed)
    created = await withLinkToken(link!, storeId, prepared.sealed, () =>
      linkAdapterOf(link!.adapters, prepared.provider).create(token, {
        id: orderId,
        number: prepared.order.code,
        storeName: prepared.storeName,
        totalCents: prepared.dueCents,
        currency: prepared.currency,
        expiresAt: null,
        notificationURL: linkNotificationURL(link!, storeId),
        title: `Pedido ${prepared.order.code} · ${prepared.storeName}`,
        idempotencyKey: `gestoria-${orderId}-antes-${today}`,
      }),
    )
  } catch (error) {
    // No se sabe si el proveedor lo creó: no se pide otro. El aviso sale sin link.
    console.warn(
      `gestoria-api: no se pudo crear el link para pagar antes del pedido ${orderId}`,
      error,
    )
  }
  return ownerDb.transaction(async (raw) => {
    const tx = asDb(raw)
    const order = await lockOrder(tx, storeId, orderId)
    const balance = await balanceIn(tx, order)
    // Pagó entre medio, cambió lo que debe o ya no sale hoy: el link nuevo no se guarda.
    if (balance.dueCents !== prepared.dueCents || order.state !== "to_ship") return false
    if (created) {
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
        provider: prepared.provider,
        amountCents: prepared.dueCents,
        prepaid: true,
      })
    }
    const sent = await askPayBefore(
      tx,
      order,
      prepared.currency,
      today,
      prepared.dueCents,
      created?.url ?? null,
    )
    return sent !== null
  })
}

/** El aviso del día: cuánto paga al recibir, con su vuelto si lo dijo, y su link si lo hay. */
function askPayBefore(
  tx: Db,
  order: OrderRow,
  currency: string,
  today: string,
  dueCents: number,
  url: string | null,
) {
  const money = (cents: number) => formatMoney(cents, currency)
  const slot =
    order.slotStart !== null && order.slotEnd !== null
      ? ` ${slotWords({ start: order.slotStart, end: order.slotEnd })}`
      : ""
  const change = changeOf(order.paysWithCents, dueCents)
  const back = change?.changeCents
    ? ` (pagas con ${money(change.paysWithCents)}: el repartidor lleva tu vuelto de ${money(change.changeCents)})`
    : ""
  const text = `Hola ${firstName(order.customerName)}, hoy llega tu pedido ${order.code}${slot}. Son ${money(dueCents)} al recibir${back}.${url ? ` Si prefieres, paga ya con tu link y así no esperas el vuelto: ${url}` : ""}`
  return notifyCustomer(tx, order, SOFI_ACTOR, currency, "before_delivery", {
    text,
    autoKey: `before_notice:${today}`,
  })
}

/* ------------------------------------------------- lo pagado con su saldo a favor */

/**
 * Un pedido que armó Sofi y su saldo a favor pagó entero (dinero): la base no deja que Sofi lo dé
 * por pagado, así que queda por pagar sin nada que pagar. gestorIA lo pasa a «por salir» y saca lo
 * suyo del stock, como al confirmar un pago, una vez.
 */
export async function settleCreditPaidIn(ownerDb: Db, now: Date): Promise<number> {
  const due = (await ownerDb.execute<{ id: string; store_id: string }>(sql`
    select o.id, o.store_id from sale_order o
    where o.credit_id is not null and o.state = 'to_pay' and o.test = false and o.total_cents = 0
    order by o.created_at`)) as { id: string; store_id: string }[]
  const stores = new Map(due.map((row) => [row.id, row.store_id]))
  return eachOrder(
    ownerDb,
    "pasar lo pagado con su saldo a favor",
    due.map((row) => row.id),
    async (tx, id) => {
      const storeId = stores.get(id)!
      const order = await lockOrder(tx, storeId, id)
      if (order.state !== "to_pay" || order.totalCents !== 0 || order.creditCents === 0)
        return false
      await tx
        .update(saleOrder)
        .set({ state: "to_ship", heldUntil: null, updatedAt: now })
        .where(eq(saleOrder.id, id))
      const stockOk = await trySale(tx, { ...order, state: "to_ship" }, GESTORIA_ACTOR)
      await logEvent(tx, storeId, id, GESTORIA_ACTOR, "payment_confirmed", {
        storeCredit: order.creditCents,
        ...(stockOk ? {} : { stockPending: true }),
      })
      return true
    },
  )
}

/* ---------------------------------------------------------------------- la vuelta */

export interface OrderRound {
  prepared: number
  assigned: number
  cancelled: number
  reminded: number
  collected: number
  exchanges: number
  /** Los recordatorios del día a quien paga al recibir (pagar antes). */
  payBefore: number
  /** Las capturas que esperan 30 minutos, recordadas a quien confirma pagos. */
  proofs: number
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
  const run: OrderRound = {
    prepared: 0,
    assigned: 0,
    cancelled: 0,
    reminded: 0,
    collected: 0,
    exchanges: 0,
    payBefore: 0,
    proofs: 0,
  }
  const stores = (await ownerDb.execute<{ id: string; time_zone: string | null }>(sql`
    select s.id, s.time_zone from store s
    where exists (select 1 from sale_order o where o.store_id = s.id and o.test = false
      and o.state in ('to_pay', 'to_confirm', 'to_ship', 'on_the_way'))`)) as {
    id: string
    time_zone: string | null
  }[]
  for (const store of stores) {
    const timeZone = zoneOr(store.time_zone)
    try {
      const prepared = await prepareDueIn(ownerDb, store.id, timeZone, now)
      run.prepared += prepared.prepared
      run.assigned += prepared.assigned
      run.cancelled += await cancelExpiredIn(ownerDb, store.id, now)
      run.reminded += await remindLinksIn(ownerDb, store.id, timeZone, now)
      run.payBefore += await remindPayBeforeIn(ownerDb, link, store.id, timeZone, now)
      run.proofs += await remindProofsIn(ownerDb, store.id, now)
    } catch (error) {
      console.error(`gestoria-api: la vuelta de pedidos falló en la tienda ${store.id}`, error)
    }
  }
  run.collected = await collectPendingRests(ownerDb, link, now)
  run.collected += await finishUnfinishedRests(ownerDb, now)
  // Los cambios que Sofi aprobó sola (con la casilla de Configuración › Sofi desmarcada): gestorIA
  // arma su pedido, una vez por caso (`return-cases.ts`).
  run.exchanges = await openAgentExchangesIn(ownerDb, now)
  // Lo que Sofi armó y pagó entero el saldo a favor de la clienta.
  run.collected += await settleCreditPaidIn(ownerDb, now)
  return run
}

/* ------------------------------------------------- publicar y anunciar en Meta (tablero 07) */

export interface MetaRound {
  /** Lo programado que salió ahora. */
  published: number
  /** Publicaciones cuyos números se leyeron. */
  insights: number
  /** Anuncios que se pausaron solos porque su promoción terminó o se quedó sin unidades. */
  paused: number
  /** Anuncios cuyo estado y gasto se leyeron. */
  readAds: number
  /** Envíos que se quedaron sin respuesta y ahora esperan que una persona diga si salieron. */
  unknown: number
}

/** Cada cuánto se vuelven a leer los números de una publicación o un anuncio. */
const META_READ_MS = 60 * 60_000
const AD_READ_MS = 15 * 60_000
const POST_READ_DAYS = 30

/**
 * La vuelta de Meta (cada 5 minutos, en un solo servidor): publica lo programado, lee los números
 * de las publicaciones y los anuncios, y pausa un anuncio cuando su promoción termina o se queda sin
 * unidades (D24), anotando por qué en `paused_reason`.
 *
 * Nada de lo ambiguo se repite solo: un envío que se quedó sin respuesta (o que el servidor dejó a
 * medias) pasa a `unknown` y espera a una persona. Pausar sí se reintenta cada vuelta: pausar dos
 * veces es lo mismo que pausar una, y lo que sigue gastando es dinero de la tienda. La publicación
 * de una promoción que terminó no se toca (D18): solo se deja de anunciar.
 */
export async function runPromotionMetaRound(
  ownerDb: Db,
  deps: MetaDeps,
  now = new Date(),
): Promise<MetaRound> {
  const run: MetaRound = { published: 0, insights: 0, paused: 0, readAds: 0, unknown: 0 }
  // Lo reservado hace rato que nadie terminó: no se sabe si salió.
  const stuck = new Date(now.getTime() - STUCK_SENDING_MS)
  run.unknown += (
    await ownerDb
      .update(promotionPost)
      .set({
        state: "unknown",
        error: "No supimos si se publicó. No lo intentamos de nuevo: mira tu página y dinos.",
        updatedAt: now,
      })
      .where(and(eq(promotionPost.state, "sending"), lt(promotionPost.updatedAt, stuck)))
      .returning({ id: promotionPost.id })
  ).length
  run.unknown += (
    await ownerDb
      .update(promotionAd)
      .set({
        state: "unknown",
        error:
          "No supimos si Meta lo creó. No lo enviamos de nuevo solo: míralo en tu cuenta de anuncios y dinos.",
        updatedAt: now,
      })
      .where(
        and(
          eq(promotionAd.state, "in_review"),
          isNull(promotionAd.adId),
          lt(promotionAd.updatedAt, stuck),
        ),
      )
      .returning({ id: promotionAd.id })
  ).length

  // 1. Lo programado que ya toca. Una promoción que terminó antes de la hora no publica.
  const due = await ownerDb
    .select({
      id: promotionPost.id,
      storeId: promotionPost.storeId,
      endsAt: promotion.endsAt,
      endedAt: promotion.endedAt,
    })
    .from(promotionPost)
    .innerJoin(promotion, eq(promotion.id, promotionPost.promotionId))
    .where(and(eq(promotionPost.state, "scheduled"), lte(promotionPost.scheduledAt, now)))
  for (const post of due)
    try {
      if (isOver(post, now)) {
        await ownerDb
          .update(promotionPost)
          .set({
            state: "failed",
            error: "La promoción terminó antes de la hora programada: no se publicó.",
            updatedAt: now,
          })
          .where(and(eq(promotionPost.id, post.id), eq(promotionPost.state, "scheduled")))
        continue
      }
      // Reservar con el estado: dos servidores a la vez no la publican dos veces.
      const [claimed] = await ownerDb
        .update(promotionPost)
        .set({ state: "sending", error: null, updatedAt: now })
        .where(and(eq(promotionPost.id, post.id), eq(promotionPost.state, "scheduled")))
        .returning({ id: promotionPost.id })
      if (!claimed) continue
      await sendPost(ownerDb, deps, post.storeId, post.id)
      run.published++
    } catch (error) {
      console.error(`gestoria-api: publicar lo programado falló en ${post.id}`, error)
    }

  // 2. Los números de lo ya publicado (Meta tarda hasta 48 horas en ponerlos al día).
  const stale = new Date(now.getTime() - META_READ_MS)
  const since = new Date(now.getTime() - POST_READ_DAYS * 86_400_000)
  const published = await ownerDb
    .select({ id: promotionPost.id, storeId: promotionPost.storeId })
    .from(promotionPost)
    .where(
      and(
        eq(promotionPost.state, "published"),
        isNotNull(promotionPost.externalId),
        gte(promotionPost.publishedAt, since),
        or(isNull(promotionPost.insightsAt), lt(promotionPost.insightsAt, stale)),
      ),
    )
  for (const post of published)
    try {
      if (await readPostNumbers(ownerDb, deps, post.storeId, post.id)) run.insights++
    } catch (error) {
      console.error(`gestoria-api: leer los números de ${post.id} falló`, error)
    }

  // 3. Los anuncios: primero pausar lo que ya no debe gastar, después leer.
  const ads = await ownerDb
    .select({ ad: promotionAd, promo: promotion })
    .from(promotionAd)
    .innerJoin(promotion, eq(promotion.id, promotionAd.promotionId))
    .where(
      or(
        and(
          inArray(promotionAd.state, ["in_review", "active", "paused"]),
          isNotNull(promotionAd.adId),
        ),
        // Uno en duda puede estar gastando en Meta aunque no sepamos su estado: también se pausa.
        and(
          eq(promotionAd.state, "unknown"),
          or(isNotNull(promotionAd.campaignId), isNotNull(promotionAd.adId)),
        ),
      ),
    )
  for (const { ad, promo } of ads)
    try {
      const { pick } = await featuresIn(ownerDb, ad.storeId)
      if (!pick.ads) continue
      const { connection } = connectionOf(pick.ads, deps)
      const account = { id: ad.adAccountId, currency: ad.currency }
      let current = ad
      const reason = await stopReason(ownerDb, ad.storeId, promo, now)
      if (ad.state === "unknown") {
        // En duda: se pausa lo que ya existe en Meta (pausar dos veces es lo mismo que una), sin
        // cambiar su estado: sigue esperando a que una persona diga si existe.
        if (reason && !ad.pausedReason && ad.campaignId) {
          const result = await setMetaAdStatus(
            connection,
            account,
            ad.campaignId,
            "PAUSED",
            `ad:${ad.id}:stop:${now.getTime()}`,
          ).catch(() => null)
          if (result?.state === "accepted") {
            await ownerDb
              .update(promotionAd)
              .set({ pausedReason: reason, updatedAt: now })
              .where(eq(promotionAd.id, ad.id))
            run.paused++
          } else
            console.error(
              `gestoria-api: no se pudo pausar el anuncio en duda ${ad.id}; se intenta en la próxima vuelta`,
            )
        }
        continue
      }
      if (reason && ["in_review", "active"].includes(ad.state) && ad.campaignId) {
        const result = await setMetaAdStatus(
          connection,
          account,
          ad.campaignId,
          "PAUSED",
          `ad:${ad.id}:stop:${now.getTime()}`,
        ).catch(() => null)
        if (result?.state === "accepted") {
          const [row] = await ownerDb
            .update(promotionAd)
            .set({ state: "paused", pausedReason: reason, updatedAt: now })
            .where(eq(promotionAd.id, ad.id))
            .returning()
          current = row!
          run.paused++
        } else
          console.error(
            `gestoria-api: no se pudo pausar el anuncio ${ad.id}; se intenta en la próxima vuelta`,
          )
      }
      if (
        current.readAt &&
        current.readAt > new Date(now.getTime() - AD_READ_MS) &&
        !(current.endsAt <= now)
      )
        continue
      const meta = await readMetaAdStatus(connection, current.adId!)
      await readAdNumbers(ownerDb, ad.storeId, current, connection, now)
      const next = current.endsAt <= now ? "ended" : stateFromMeta(meta.effective, current.state)
      if (next !== current.state)
        await ownerDb
          .update(promotionAd)
          .set({
            state: next,
            ...(next === "rejected" && {
              error:
                "Meta no aprobó el anuncio. Revisa el motivo en tu cuenta de anuncios y corrígelo.",
            }),
            updatedAt: now,
          })
          .where(eq(promotionAd.id, ad.id))
      run.readAds++
    } catch (error) {
      console.error(`gestoria-api: la vuelta de Meta falló en el anuncio ${ad.id}`, error)
    }
  return run
}
