import { createHash, randomBytes } from "node:crypto"
import { type Db, paymentAttempt, saleOrderLine, store, storeLink } from "@gestoria/db"
import { and, asc, eq, inArray, sql } from "drizzle-orm"
import { balanceIn } from "./balance.js"
import {
  advanceDue,
  type LinkDeps,
  linkNotificationURL,
  lockOrder,
  withLinkToken,
} from "./orders.js"
import { chargesOrders, linkStateIn, linkTokenIn } from "./payment-gateway.js"
import { openSecret, sealSecret } from "./secrets.js"
import { StoreError } from "./stores.js"

const missing = () => new StoreError(404, "NOT_FOUND", "No encontramos ese pedido.")
const hashOf = (token: string) => createHash("sha256").update(token).digest("hex")

async function orderLinkParts(tx: Db, storeId: string, orderId: string) {
  const [link] = await tx.execute<{ name: string; token_enc: string | null }>(sql`
    select l.name, k.token_enc from store_link l
    left join storefront_order_link k on k.store_id = l.store_id and k.order_id = ${orderId}
    where l.store_id = ${storeId} and l.current
  `)
  return link
}

/** Si la tienda tiene web (su link vigente de Tu marca). */
export async function hasStoreLinkIn(tx: Db, storeId: string) {
  return Boolean(await orderLinkParts(tx, storeId, "00000000-0000-0000-0000-000000000000"))
}

const orderUrl = (name: string, token: string) => `https://${name}.gestoria24.com/order/${token}`
const contextOf = (storeId: string, orderId: string) => `storefront:${storeId}:${orderId}`

export async function existingOrderUrl(tx: Db, storeId: string, orderId: string, key: Buffer) {
  const link = await orderLinkParts(tx, storeId, orderId)
  return link?.token_enc ? orderUrl(link.name, openSecret(key, contextOf(storeId, orderId), link.token_enc)) : null
}

/** Bajo el bloqueo del pedido, dentro de la transacción autorizada del equipo o de Sofi. */
export async function storefrontOrderUrl(tx: Db, storeId: string, orderId: string, key: Buffer, rotate = false) {
  const link = await orderLinkParts(tx, storeId, orderId)
  if (!link) throw new StoreError(409, "NO_STORE_LINK", "Guarda primero el enlace público de la tienda en Tu marca.")
  const context = contextOf(storeId, orderId)
  if (link.token_enc && !rotate) return orderUrl(link.name, openSecret(key, context, link.token_enc))
  const token = randomBytes(16).toString("base64url")
  if (link.token_enc) {
    await tx.execute(sql`update storefront_order_link set token_hash = ${hashOf(token)}, token_enc = ${sealSecret(key, context, token)}
      where store_id = ${storeId} and order_id = ${orderId}`)
  } else await tx.execute(sql`
    insert into storefront_order_link (store_id, order_id, token_hash, token_enc)
    values (${storeId}, ${orderId}, ${hashOf(token)}, ${sealSecret(key, context, token)})
  `)
  return orderUrl(link.name, token)
}

/**
 * La tienda y el pedido del enlace de su página, sin tomar el pedido; null si no existe, se cambió o
 * es de prueba. Lo usa la captura que sube la clienta (`page-payments.ts`).
 */
export async function publicOrderRef(
  db: Db,
  link: string,
  token: string,
): Promise<{ storeId: string; orderId: string } | null> {
  if (!/^[A-Za-z0-9_-]{22}$/.test(token)) return null
  const [row] = await db.execute<{ store_id: string; order_id: string }>(sql`
    select k.store_id, k.order_id from storefront_order_link k
    join store_link l on l.store_id = k.store_id and l.current
    join sale_order o on o.id = k.order_id and o.test = false
    where l.name = ${link} and k.token_hash = ${hashOf(token)}
  `)
  return row ? { storeId: row.store_id, orderId: row.order_id } : null
}

async function findOrder(tx: Db, link: string, token: string) {
  if (!/^[A-Za-z0-9_-]{22}$/.test(token)) throw missing()
  const [row] = await tx.execute<{ store_id: string; order_id: string }>(sql`
    select k.store_id, k.order_id from storefront_order_link k
    join store_link l on l.store_id = k.store_id and l.current
    where l.name = ${link} and k.token_hash = ${hashOf(token)}
  `)
  if (!row) throw missing()
  const order = await lockOrder(tx, row.store_id, row.order_id)
  if (order.test) throw missing()
  return order
}

export async function publicOrder(db: Db, link: string, token: string) {
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Db
    const order = await findOrder(tx, link, token)
    const [shop] = await tx
      .select({
        name: sql<string>`coalesce(${store.publicName}, ${store.name})`,
        currency: store.currency,
        color: store.brandColor,
      })
      .from(store)
      .where(eq(store.id, order.storeId))
    const lines = await tx
      .select({
        name: saleOrderLine.productName,
        variant: saleOrderLine.variantName,
        quantity: saleOrderLine.quantity,
        unitCents: saleOrderLine.unitCents,
      })
      .from(saleOrderLine)
      .where(and(eq(saleOrderLine.storeId, order.storeId), eq(saleOrderLine.orderId, order.id)))
      .orderBy(asc(saleOrderLine.position))
    const balance = await balanceIn(tx, order)
    return {
      shop,
      code: order.code,
      state: order.state,
      name: order.customerName.split(/\s+/)[0],
      lines,
      totalCents: order.totalCents,
      deliveryCents: order.deliveryCents,
      // Cómo y cuándo llega, sin la dirección: el método, la zona y el día.
      delivery: { name: order.deliveryName, zone: order.deliveryZone, on: order.deliverOn },
      heldUntil: order.heldUntil,
      paid: balance.paid && order.state !== "cancelled",
      dueCents: balance.dueCents,
      // Lo que cobra «Pagar ahora»: el total o, si paga al recibir con adelanto, solo el adelanto.
      payNowCents: advanceDue(order),
    }
  })
}

/** Reserva el intento antes de llamar a Mercado Pago. Un corte de red deja el intento incierto. */
export async function startPublicPayment(db: Db, link: string, token: string, deps: LinkDeps) {
  const key = deps.secretsKey
  if (!key) throw new StoreError(409, "LINK_NOT_CONNECTED", "El pago en línea está desactivado.")
  const prepared = await db.transaction(async (raw) => {
    const tx = raw as unknown as Db
    const order = await findOrder(tx, link, token)
    const now = new Date()
    if (
      order.state !== "to_pay" ||
      (order.heldUntil && order.heldUntil <= now) ||
      (order.priceExpiresAt && order.priceExpiresAt <= now)
    ) {
      throw new StoreError(
        409,
        "ORDER_NOT_PAYABLE",
        "Este pedido ya no está disponible para pagar.",
      )
    }
    const balance = await balanceIn(tx, order)
    const amount = advanceDue(order)
    if (balance.pendingCents || balance.confirmedCents || amount <= 0 || amount > balance.dueCents)
      throw new StoreError(
        409,
        "ORDER_NOT_PAYABLE",
        "El saldo del pedido cambió. Vuelve a mirarlo.",
      )
    const gateway = await linkStateIn(tx, order.storeId)
    if (!gateway || !chargesOrders(gateway))
      throw new StoreError(409, "LINK_NOT_CONNECTED", "El pago en línea está desactivado.")
    const [shop] = await tx
      .select({ name: store.name, currency: store.currency })
      .from(store)
      .where(eq(store.id, order.storeId))
    const [previous] = await tx
      .select()
      .from(paymentAttempt)
      .where(
        and(
          eq(paymentAttempt.orderId, order.id),
          eq(paymentAttempt.storeId, order.storeId),
          inArray(paymentAttempt.status, ["open", "unknown"]),
        ),
      )
    // Uno solo abierto o en duda por pedido. Seguir el mismo si sirve; si venció o el pedido cambió
    // de monto, deja de valer (como el link de antes al «Cambiar»): un pago tardío de ese llega con
    // su intento y se anota como no coincide, nunca como pagado.
    const sameAmount =
      previous && previous.amountCents === amount && previous.currency === shop!.currency
    const alive = previous && (!previous.expiresAt || previous.expiresAt > now)
    if (previous && alive && sameAmount && previous.status === "open" && previous.checkoutUrl)
      return { url: previous.checkoutUrl }
    const same = alive && sameAmount && previous.provider === gateway.row.provider
    if (previous && !same)
      await tx
        .update(paymentAttempt)
        .set({ status: alive ? "cancelled" : "expired", updatedAt: now })
        .where(eq(paymentAttempt.id, previous.id))
    // Las preferencias emitidas antes de esta vitrina siguen siendo cobrables.
    if (order.linkUrl && (!order.linkExpiresAt || order.linkExpiresAt > now)) {
      if (order.linkCents === amount) return { url: order.linkUrl }
      throw new StoreError(409, "PAYMENT_PENDING", "La tienda está revisando el pago anterior.")
    }
    const sealed = await linkTokenIn(tx, order.storeId)
    // Uno en duda del mismo monto (se cortó al crearlo): se vuelve a pedir con la misma clave, y
    // Mercado Pago devuelve el mismo, sin crear otro.
    const retry = previous && same
    const expiresAt = retry ? previous.expiresAt : (order.heldUntil ?? order.priceExpiresAt)
    const [attempt] = retry
      ? [{ id: previous.id }]
      : await tx
          .insert(paymentAttempt)
          .values({
            storeId: order.storeId,
            orderId: order.id,
            amountCents: amount,
            currency: shop!.currency,
            provider: gateway.row.provider,
            status: "unknown",
            expiresAt,
          })
          .returning({ id: paymentAttempt.id })
    return {
      id: attempt!.id,
      provider: gateway.row.provider,
      order,
      sealed,
      amount,
      shop: shop!,
      expiresAt,
    }
  })
  if ("url" in prepared) return { url: prepared.url! }
  const { order, sealed } = prepared
  const created = await withLinkToken(deps, order.storeId, sealed, () =>
    deps.adapters[prepared.provider].create(openSecret(key, order.storeId, sealed), {
      id: order.id,
      number: order.code,
      storeName: prepared.shop.name,
      totalCents: prepared.amount,
      currency: prepared.shop.currency,
      expiresAt: prepared.expiresAt,
      reference: `attempt:${prepared.id}`,
      idempotencyKey: prepared.id,
      notificationURL: linkNotificationURL(deps, order.storeId),
    }),
  )
  const usable = await db.transaction(async (raw) => {
    const tx = raw as unknown as Db
    const current = await lockOrder(tx, order.storeId, order.id)
    const [changed] = await tx
      .update(paymentAttempt)
      .set({
        providerRef: created.ref,
        checkoutUrl: created.url,
        status: "open",
        updatedAt: new Date(),
      })
      .where(and(eq(paymentAttempt.id, prepared.id), eq(paymentAttempt.status, "unknown")))
      .returning({ id: paymentAttempt.id })
    return (
      changed &&
      current.state === "to_pay" &&
      advanceDue(current) === prepared.amount &&
      (!current.heldUntil || current.heldUntil > new Date())
    )
  })
  if (!usable)
    throw new StoreError(409, "ORDER_CHANGED", "El pedido cambió. Vuelve a mirar su estado.")
  return { url: created.url }
}
