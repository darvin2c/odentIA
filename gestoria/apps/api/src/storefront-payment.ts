import { createHash, randomBytes } from "node:crypto"
import {
  type Db,
  paymentAttempt,
  saleOrderLine,
  store,
  storeLink,
  storePaymentLink,
} from "@gestoria/db"
import { and, asc, eq, inArray, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { balanceIn } from "./balance.js"
import {
  advanceDue,
  type LinkDeps,
  linkNotificationURL,
  lockOrder,
  logEvent,
  recordGatewayPaymentIn,
  withLinkToken,
} from "./orders.js"
import { CULQI_REVOKED } from "./payment-culqi.js"
import { chargesOrders, linkAdapterOf, linkStateIn, linkTokenIn } from "./payment-gateway.js"
import { openSecret, sealSecret } from "./secrets.js"
import { inStore, StoreError } from "./stores.js"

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
  return link?.token_enc
    ? orderUrl(link.name, openSecret(key, contextOf(storeId, orderId), link.token_enc))
    : null
}

/** Bajo el bloqueo del pedido, dentro de la transacción autorizada del equipo o de Sofi. */
export async function storefrontOrderUrl(
  tx: Db,
  storeId: string,
  orderId: string,
  key: Buffer,
  rotate = false,
) {
  const link = await orderLinkParts(tx, storeId, orderId)
  if (!link)
    throw new StoreError(
      409,
      "NO_STORE_LINK",
      "Guarda primero el enlace público de la tienda en Tu marca.",
    )
  const context = contextOf(storeId, orderId)
  if (link.token_enc && !rotate)
    return orderUrl(link.name, openSecret(key, context, link.token_enc))
  const token = randomBytes(16).toString("base64url")
  if (link.token_enc) {
    await tx.execute(sql`update storefront_order_link set token_hash = ${hashOf(token)}, token_enc = ${sealSecret(key, context, token)}
      where store_id = ${storeId} and order_id = ${orderId}`)
  } else
    await tx.execute(sql`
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
    // Un cobro de Culqi que no se sabe si entró (tablero 09): no se abre otro pago, con ninguna
    // pasarela, hasta que la tienda lo revise.
    if (previous?.provider === "culqi" && previous.status === "unknown") throw culqiPending()
    // Culqi (tablero 05): no hay link; la página abre su ventana con la llave pública y gestorIA
    // cobra con el código de la tarjeta (`chargePublicCulqi`). El intento queda abierto hasta ahí.
    if (gateway.row.provider === "culqi") {
      const reuse =
        previous &&
        alive &&
        sameAmount &&
        previous.provider === "culqi" &&
        previous.status === "open"
      if (previous && !reuse)
        await tx
          .update(paymentAttempt)
          .set({ status: alive ? "cancelled" : "expired", updatedAt: now })
          .where(eq(paymentAttempt.id, previous.id))
      const [row] = await tx
        .select({ publicKeyEnc: storePaymentLink.publicKeyEnc })
        .from(storePaymentLink)
        .where(
          and(eq(storePaymentLink.storeId, order.storeId), eq(storePaymentLink.provider, "culqi")),
        )
      const [attempt] = reuse
        ? [{ id: previous.id }]
        : await tx
            .insert(paymentAttempt)
            .values({
              storeId: order.storeId,
              orderId: order.id,
              amountCents: amount,
              currency: shop!.currency,
              provider: "culqi",
              status: "open",
              expiresAt: order.heldUntil ?? order.priceExpiresAt,
            })
            .returning({ id: paymentAttempt.id })
      return {
        checkout: {
          provider: "culqi" as const,
          attemptId: attempt!.id,
          publicKey: openSecret(key, order.storeId, publicKeyOf(row)),
          amountCents: amount,
          currency: shop!.currency,
          title: `Pedido ${order.code} · ${shop!.name}`.slice(0, 80),
        },
      }
    }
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
  if ("checkout" in prepared) return { checkout: prepared.checkout }
  const { order, sealed } = prepared
  const created = await withLinkToken(deps, order.storeId, sealed, () =>
    linkAdapterOf(deps.adapters, prepared.provider).create(openSecret(key, order.storeId, sealed), {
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

function publicKeyOf(row: { publicKeyEnc: string | null } | undefined): string {
  if (!row?.publicKeyEnc)
    throw new StoreError(409, "LINK_NOT_CONNECTED", "El pago con tarjeta no está disponible ahora.")
  return row.publicKeyEnc
}

function culqiPending() {
  return new StoreError(
    409,
    "PAYMENT_PENDING",
    "Tienes un pago empezado y no sabemos si entró. La tienda lo está revisando: no vuelvas a pagar.",
  )
}

export const culqiPayInput = z.object({
  /** El código de la tarjeta que entrega la ventana de Culqi (sirve una vez). */
  sourceId: z
    .string()
    .trim()
    .regex(/^tkn_(test|live)_[A-Za-z0-9]{1,80}$/),
  /** El correo que la clienta escribió en la ventana: Culqi lo pide para cobrar. */
  email: z.email().max(120),
})

/**
 * Cobra con Culqi el intento abierto de la página del pedido (dinero). El intento pasa a «en duda»
 * antes de llamar a Culqi: un segundo toque, otra pestaña o un reintento no cobran dos veces. La
 * respuesta del cargo es la comprobación: entró → se anota con la misma operación que el aviso de
 * Mercado Pago (`recordGatewayPaymentIn`, con monto, moneda y tienda); no entró → el intento vuelve a
 * abrirse para probar otra tarjeta; no se sabe → queda en duda, sin otro cargo, y lo revisa la tienda.
 */
export async function chargePublicCulqi(
  db: Db,
  link: string,
  token: string,
  attemptId: string,
  input: z.infer<typeof culqiPayInput>,
  deps: LinkDeps,
) {
  const key = deps.secretsKey
  const adapter = deps.adapters.culqi
  if (!key || !adapter)
    throw new StoreError(409, "LINK_NOT_CONNECTED", "El pago en línea está desactivado.")
  if (!z.uuid().safeParse(attemptId).success) throw missing()
  const prepared = await db.transaction(async (raw) => {
    const tx = raw as unknown as Db
    const order = await findOrder(tx, link, token)
    const [attempt] = await tx
      .select()
      .from(paymentAttempt)
      .where(
        and(
          eq(paymentAttempt.id, attemptId),
          eq(paymentAttempt.storeId, order.storeId),
          eq(paymentAttempt.orderId, order.id),
          eq(paymentAttempt.provider, "culqi"),
        ),
      )
      .for("update")
    if (!attempt) throw missing()
    if (attempt.status === "paid") return { paid: true as const }
    if (attempt.status === "unknown") throw culqiPending()
    const now = new Date()
    const notPayable = () =>
      new StoreError(409, "ORDER_NOT_PAYABLE", "Este pedido ya no está disponible para pagar.")
    if (attempt.status !== "open") throw notPayable()
    if (attempt.expiresAt && attempt.expiresAt <= now) {
      await tx
        .update(paymentAttempt)
        .set({ status: "expired", updatedAt: now })
        .where(eq(paymentAttempt.id, attempt.id))
      throw notPayable()
    }
    const balance = await balanceIn(tx, order)
    if (
      order.state !== "to_pay" ||
      (order.heldUntil && order.heldUntil <= now) ||
      (order.priceExpiresAt && order.priceExpiresAt <= now) ||
      advanceDue(order) !== attempt.amountCents ||
      balance.pendingCents ||
      balance.confirmedCents
    )
      throw new StoreError(409, "ORDER_CHANGED", "El pedido cambió. Vuelve a mirar su estado.")
    const gateway = await linkStateIn(tx, order.storeId, now, "culqi")
    if (!gateway?.usable || gateway.mode !== "live")
      throw new StoreError(
        409,
        "LINK_NOT_CONNECTED",
        "El pago con tarjeta no está disponible ahora.",
      )
    const [shop] = await tx
      .select({ name: store.name })
      .from(store)
      .where(eq(store.id, order.storeId))
    // Reservado: desde aquí, otro cobro de este intento no sale.
    await tx
      .update(paymentAttempt)
      .set({ status: "unknown", updatedAt: now })
      .where(eq(paymentAttempt.id, attempt.id))
    return {
      order,
      attempt,
      shopName: shop!.name,
      sealed: await linkTokenIn(tx, order.storeId, "culqi"),
    }
  })
  if ("paid" in prepared) return { kind: "paid" as const }
  const { order, attempt, sealed } = prepared
  const settle = (status: "open" | "cancelled") =>
    db
      .update(paymentAttempt)
      .set({ status, updatedAt: new Date() })
      .where(and(eq(paymentAttempt.id, attempt.id), eq(paymentAttempt.status, "unknown")))
  let result: Awaited<ReturnType<typeof adapter.charge>>
  try {
    result = await withLinkToken(deps, order.storeId, sealed, () =>
      adapter.charge(openSecret(key, order.storeId, sealed), {
        amountCents: attempt.amountCents,
        currency: attempt.currency,
        email: input.email,
        sourceId: input.sourceId,
        description: `Pedido ${order.code} · ${prepared.shopName}`,
        metadata: { gestoria_attempt: attempt.id, gestoria_order: order.code },
      }),
    )
  } catch (error) {
    // Culqi rechazó la llave (401): no cobró. La pasarela ya quedó «se cayó».
    if (error instanceof StoreError && error.code === CULQI_REVOKED) {
      await settle("cancelled")
      throw new StoreError(
        409,
        "LINK_NOT_CONNECTED",
        "El pago con tarjeta no está disponible ahora.",
      )
    }
    // Cualquier otra cosa después de reservar: no se sabe si Culqi cobró.
    result = { kind: "in_doubt", message: "Falló el cobro antes de saber la respuesta de Culqi." }
  }
  if (result.kind === "declined") {
    await settle("open")
    return { kind: "declined" as const, message: result.message }
  }
  if (result.kind === "in_doubt") return inDoubt(db, order, attempt, null)
  const paid = result
  try {
    await db.transaction(async (raw) => {
      const tx = raw as unknown as Db
      await tx
        .update(paymentAttempt)
        .set({ providerRef: paid.ref, updatedAt: new Date() })
        .where(eq(paymentAttempt.id, attempt.id))
      await recordGatewayPaymentIn(
        tx,
        order.storeId,
        "culqi",
        { ref: paid.ref, amountCents: paid.amountCents, currency: paid.currency },
        { attemptId: attempt.id, orderId: null },
      )
    })
  } catch {
    // Culqi cobró y no se pudo anotar: queda en duda con su número, para que la tienda lo anote.
    return inDoubt(db, order, attempt, paid.ref)
  }
  return { kind: "paid" as const }
}

/**
 * Un cobro de Culqi del que no se sabe si entró, o que entró sin poder anotarse: queda en duda (no se
 * abre otro pago) y la tienda lo ve en el seguimiento, con el número del cargo si Culqi lo dio. Lo
 * resuelve una persona con «Revisé el pago con tarjeta» (`settleCulqiAttempt`).
 */
async function inDoubt(
  db: Db,
  order: { storeId: string; id: string },
  attempt: { id: string; amountCents: number },
  chargeRef: string | null,
) {
  await db
    .transaction(async (raw) => {
      await logEvent(raw as unknown as Db, order.storeId, order.id, null, "payment_link", {
        provider: "culqi",
        amountCents: attempt.amountCents,
        attemptId: attempt.id,
        ...(chargeRef ? { chargeRef } : {}),
        reviewNote: chargeRef
          ? `Culqi cobró (cargo ${chargeRef}) y no se pudo anotar: revísalo en CulqiPanel y anótalo.`
          : "Culqi no respondió si el pago entró: revísalo en CulqiPanel antes de cobrar otra vez.",
      })
    })
    .catch(() => undefined)
  return {
    kind: "in_doubt" as const,
    message: "No sabemos si tu pago entró. La tienda lo está revisando y te escribe.",
  }
}

export const settleInput = z.object({
  /** Lo que vio la persona en CulqiPanel. */
  outcome: z.enum(["not_charged", "charged"]),
  /** El número del cargo en CulqiPanel, si entró. */
  chargeRef: z
    .string()
    .trim()
    .regex(/^chr_(test|live)_[A-Za-z0-9]{1,80}$/)
    .optional(),
  /** Motivo escrito, siempre. */
  reason: z.string().trim().min(3).max(300),
})

/**
 * «Revisé el pago con tarjeta» (dinero): quien confirma pagos dice lo que vio en CulqiPanel de un
 * cobro en duda. «No entró» libera el pedido para pagar otra vez; «Entró» lo anota con el número del
 * cargo, como un pago confirmado por una persona. Con su motivo escrito y su nombre en la historia.
 */
export async function settleCulqiAttempt(
  appDb: Db,
  ownerDb: Db,
  person: Person,
  storeId: string,
  orderId: string,
  attemptId: string,
  input: z.infer<typeof settleInput>,
) {
  if (!z.uuid().safeParse(orderId).success || !z.uuid().safeParse(attemptId).success)
    throw missing()
  if (input.outcome === "charged" && !input.chargeRef)
    throw new StoreError(400, "BAD_INPUT", "Escribe el número del cargo que ves en CulqiPanel.", {
      chargeRef: "Escribe el número del cargo que ves en CulqiPanel (empieza con chr_).",
    })
  // El permiso y la tienda, con la persona; lo escribe el sistema, como el aviso del proveedor.
  await inStore(appDb, person, storeId, "payments.confirm", async () => {})
  return ownerDb.transaction(async (raw) => {
    const tx = raw as unknown as Db
    await lockOrder(tx, storeId, orderId)
    const [attempt] = await tx
      .select()
      .from(paymentAttempt)
      .where(
        and(
          eq(paymentAttempt.id, attemptId),
          eq(paymentAttempt.storeId, storeId),
          eq(paymentAttempt.orderId, orderId),
          eq(paymentAttempt.provider, "culqi"),
        ),
      )
      .for("update")
    if (!attempt) throw missing()
    if (attempt.status !== "unknown")
      throw new StoreError(409, "NOT_IN_DOUBT", "Ese pago ya no está en duda.")
    if (input.outcome === "not_charged") {
      await tx
        .update(paymentAttempt)
        .set({ status: "cancelled", updatedAt: new Date() })
        .where(eq(paymentAttempt.id, attempt.id))
    } else {
      await tx
        .update(paymentAttempt)
        .set({ providerRef: input.chargeRef!, updatedAt: new Date() })
        .where(eq(paymentAttempt.id, attempt.id))
      await recordGatewayPaymentIn(
        tx,
        storeId,
        "culqi",
        { ref: input.chargeRef!, amountCents: attempt.amountCents, currency: attempt.currency },
        { attemptId: attempt.id, orderId: null },
      )
    }
    await logEvent(tx, storeId, orderId, person.userId, "payment_link", {
      provider: "culqi",
      attemptId: attempt.id,
      settled: input.outcome,
      ...(input.chargeRef ? { chargeRef: input.chargeRef } : {}),
      reason: input.reason,
    })
    return { outcome: input.outcome }
  })
}
