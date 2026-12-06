import { returnPolicyIn } from "./return-cases.js"
import { customerPolicy, customerWarranty } from "./return-policy.js"
import { createHash, randomBytes } from "node:crypto"
import {
  type Db,
  GATEWAY_METHODS,
  type GatewayMethod,
  paymentAttempt,
  product,
  saleOrderLine,
  store,
  storeDeliveryMethod,
  storeImage,
  storeLink,
  storePaymentLink,
  storePaymentMethod,
} from "@gestoria/db"
import { and, asc, eq, inArray, isNotNull, isNull, like, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { balanceIn } from "./balance.js"
import { pageInvoiceIn } from "./invoices.js"
import {
  advanceDue,
  type LinkDeps,
  linkNotificationURL,
  lockOrder,
  logEvent,
  recordGatewayPaymentIn,
  withLinkToken,
} from "./orders.js"
import { pageProofsIn } from "./page-payments.js"
import {
  CULQI_ORDER_ID,
  CULQI_ORDER_MAX,
  CULQI_ORDER_MIN,
  CULQI_REVOKED,
  type CulqiAdapter,
} from "./payment-culqi.js"
import { chargesOrders, linkAdapterOf, linkStateIn, linkTokenIn } from "./payment-gateway.js"
import { openSecret, sealSecret } from "./secrets.js"
import { contactLinks } from "./store-rules.js"
import { friendlySlot } from "./storefront-cart.js"
import {
  confirmIzipayNumbers,
  izipayMethodsFor,
  izipayMethodsIn,
  openIzipayWindow,
} from "./storefront-izipay.js"
import { openNiubizWindow } from "./storefront-niubiz.js"
import { inStore, StoreError } from "./stores.js"
import { salePdfKey, saleTaxInProgress } from "./tax/service.js"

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

export async function findOrder(tx: Db, link: string, token: string) {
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
        issuesInvoices: store.issuesInvoices,
        contactWhatsapp: store.contactWhatsapp,
        contactEmail: store.contactEmail,
        socialInstagram: store.socialInstagram,
        socialTiktok: store.socialTiktok,
        socialFacebook: store.socialFacebook,
      })
      .from(store)
      .where(eq(store.id, order.storeId))
    const [logo] = await tx
      .select({ kind: storeImage.kind })
      .from(storeImage)
      .where(and(eq(storeImage.storeId, order.storeId), eq(storeImage.kind, "logo")))
    const paymentRows = await tx
      .select({
        id: storePaymentMethod.id,
        name: storePaymentMethod.name,
        kind: storePaymentMethod.kind,
        collection: storePaymentMethod.collection,
        phone: storePaymentMethod.phone,
        alias: storePaymentMethod.alias,
        holder: storePaymentMethod.holder,
        cci: storePaymentMethod.cci,
        accountNumber: storePaymentMethod.accountNumber,
        details: storePaymentMethod.details,
      })
      .from(storePaymentMethod)
      .where(
        and(eq(storePaymentMethod.storeId, order.storeId), eq(storePaymentMethod.isActive, true)),
      )
      .orderBy(asc(storePaymentMethod.createdAt))
    const lines = await tx
      .select({
        name: saleOrderLine.productName,
        variant: saleOrderLine.variantName,
        quantity: saleOrderLine.quantity,
        unitCents: saleOrderLine.unitCents,
        warranty: saleOrderLine.warranty,
        slug: sql<
          string | null
        >`case when ${product.webVisible} then coalesce(${product.webSlug}, ${product.id}::text) else null end`,
      })
      .from(saleOrderLine)
      .leftJoin(
        product,
        and(eq(product.storeId, saleOrderLine.storeId), eq(product.id, saleOrderLine.productId)),
      )
      .where(and(eq(saleOrderLine.storeId, order.storeId), eq(saleOrderLine.orderId, order.id)))
      .orderBy(asc(saleOrderLine.position))
    const categoryRows = await tx
      .select({ category: product.category })
      .from(product)
      .where(
        and(
          eq(product.storeId, order.storeId),
          eq(product.webVisible, true),
          isNotNull(product.category),
          sql`${product.status} is distinct from 'discontinued'`,
        ),
      )
    const seenCat = new Map<string, string>()
    for (const { category } of categoryRows) {
      if (!category) continue
      const key = category.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("es").trim()
      if (key && !seenCat.has(key)) seenCat.set(key, category)
    }
    const deliveryRows = await tx
      .select({
        id: storeDeliveryMethod.id,
        name: storeDeliveryMethod.name,
        type: storeDeliveryMethod.type,
        details: storeDeliveryMethod.details,
        openingHours: storeDeliveryMethod.openingHours,
        eta: storeDeliveryMethod.eta,
        cost: storeDeliveryMethod.cost,
        priceCents: storeDeliveryMethod.priceCents,
        zones: storeDeliveryMethod.zones,
        freeFromCents: storeDeliveryMethod.freeFromCents,
      })
      .from(storeDeliveryMethod)
      .where(
        and(eq(storeDeliveryMethod.storeId, order.storeId), eq(storeDeliveryMethod.isActive, true)),
      )
      .orderBy(asc(storeDeliveryMethod.createdAt))
    const balance = await balanceIn(tx, order)
    const invoice = await pageInvoiceIn(tx, order.storeId, order.id)
    const electronic = await salePdfKey(tx, order.storeId, order.id)
    const note = await salePdfKey(tx, order.storeId, order.id, true)
    const processing = await saleTaxInProgress(tx, order.storeId, order.id)
    const proofs = await pageProofsIn(tx, order.storeId, order.id)
    // Cambios y devoluciones, completa y, como ya se sabe su envío, con su número (tablero 06, 3).
    const policy = await returnPolicyIn(tx, order.storeId)
    const known = {
      currency: shop!.currency,
      tripCents: order.deliveryListCents > 0 ? order.deliveryListCents : null,
    }
    // La garantía de lo que compró, producto por producto: la copiada al vender (tablero 04). Un
    // pedido de antes de la garantía única no la trae y lee la de la tienda; si ninguna línea la trae,
    // queda la línea de la tienda.
    const storeWarranty = {
      kind: "store" as const,
      duration: policy.policy.warranty === "custom" ? policy.policy.warrantyDuration : null,
      covers: policy.policy.warrantyCovers,
    }
    const warranties = lines.some((l) => l.warranty)
      ? [
          ...new Map(
            lines.flatMap((l) => {
              const w = customerWarranty(policy.policy, l.name, l.warranty ?? storeWarranty, known)
              return w ? [[l.name, w] as const] : []
            }),
          ).values(),
        ]
      : null
    const returns = policy.adopted
      ? customerPolicy(policy.policy, policy.rules, known, warranties)
      : null
    return {
      shop: {
        name: shop!.name,
        currency: shop!.currency,
        color: shop!.color,
        issuesInvoices: shop!.issuesInvoices,
        link,
        hasLogo: Boolean(logo),
        categories: [...seenCat.values()].sort((a, b) => a.localeCompare(b, "es")),
        contact: contactLinks(shop!),
        deliveries: deliveryRows.map((d) => ({
          id: d.id,
          name: d.name,
          type: d.type,
          details: d.details,
          openingHours: d.openingHours,
          eta: d.eta,
          cost: d.cost,
          priceCents: d.cost === "fixed" ? (d.priceCents ?? 0) : null,
          zones:
            d.cost === "by_zone"
              ? d.zones.map((z) => ({ name: z.name, priceCents: z.priceCents }))
              : [],
          freeFromCents: d.freeFromCents,
        })),
        payments: paymentRows.map((p) => p.name),
        hasOnDelivery: paymentRows.some((p) => p.collection === "on_delivery"),
      },
      code: order.code,
      state: order.state,
      name: order.customerName.split(/\s+/)[0],
      lines: lines.map(({ warranty: _warranty, ...line }) => line),
      subtotalCents: order.subtotalCents,
      discountCents: order.discountCents,
      totalCents: order.totalCents,
      deliveryCents: order.deliveryCents,
      /** En el pedido de un cambio: el monto fijo por cambio. */
      exchangeFeeCents: order.exchangeFeeCents,
      /** En el pedido de un cambio: lo que devuelve, que se descuenta; y el saldo a favor usado. */
      returnCreditCents: order.returnCreditCents,
      creditCents: order.creditCents,
      returns,
      // Cómo y cuándo llega, sin la dirección: el método, la zona, el día y la franja.
      delivery: {
        name: order.deliveryName,
        type: order.deliveryType,
        zone: order.deliveryZone,
        on: order.deliverOn,
        slot:
          order.slotStart !== null && order.slotEnd !== null
            ? friendlySlot({ start: order.slotStart, end: order.slotEnd })
            : null,
      },
      paymentName: order.paymentName,
      paymentCollection: order.paymentCollection,
      heldUntil: order.heldUntil,
      paid: balance.paid && order.state !== "cancelled",
      confirmedCents: balance.confirmedCents,
      pendingCents: balance.pendingCents,
      dueCents: balance.dueCents,
      // Lo que cobra «Pagar ahora»: el total o, si paga al recibir con adelanto, solo el adelanto.
      payNowCents: advanceDue(order),
      invoice: {
        ...invoice,
        receiptPdf: electronic?.kind === "receipt",
        creditNotePdf: Boolean(note),
        voided: electronic?.state === "voided",
        processing,
        number: electronic?.number ?? null,
      },
      proofs,
      manualMethods: paymentRows
        .filter((p) => p.collection === "proof")
        .map((p) => ({
          id: p.id,
          name: p.name,
          kind: p.kind,
          phone: p.phone,
          alias: p.alias,
          holder: p.holder,
          cci: p.cci,
          accountNumber: p.accountNumber,
          details: p.details,
        })),
    }
  })
}

/** Reserva el intento antes de llamar a Mercado Pago. Un corte de red deja el intento incierto. */
export async function startPublicPayment(
  db: Db,
  link: string,
  token: string,
  deps: LinkDeps,
  /** La IP de la clienta: Niubiz la pide para su revisión antifraude. */
  clientIp = "local",
) {
  // Una orden de Culqi abierta de antes (otro monto, o vencida): se mira y se anula antes de abrir otro
  // pago. Si ya se pagó, se anota; si no se puede anular, no se abre otro (tablero 09).
  await settleStaleCulqiOrder(db, link, token, deps)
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
    // Un cobro de Culqi o Niubiz que no se sabe si entró (tablero 09): no se abre otro pago, con
    // ninguna pasarela, hasta que la tienda lo revise.
    if (
      (previous?.provider === "culqi" || previous?.provider === "niubiz") &&
      previous.status === "unknown"
    )
      throw culqiPending()
    // Niubiz: su ventana se abre en nuestra página con una sesión por el monto; el permiso y la sesión
    // se piden fuera de esta transacción (`openNiubizWindow`). Sus formas de pago las decide su
    // contrato: no hay nada que filtrar aquí.
    if (gateway.row.provider === "niubiz") {
      const reuse =
        previous &&
        alive &&
        sameAmount &&
        previous.provider === "niubiz" &&
        previous.status === "open"
      if (previous && !reuse)
        await tx
          .update(paymentAttempt)
          .set({ status: alive ? "cancelled" : "expired", updatedAt: now })
          .where(eq(paymentAttempt.id, previous.id))
      const [attempt] = reuse
        ? [{ id: previous.id }]
        : await tx
            .insert(paymentAttempt)
            .values({
              storeId: order.storeId,
              orderId: order.id,
              amountCents: amount,
              currency: shop!.currency,
              provider: "niubiz",
              status: "open",
              expiresAt: order.heldUntil ?? order.priceExpiresAt,
            })
            .returning({ id: paymentAttempt.id })
      return {
        niubiz: {
          storeId: order.storeId,
          attemptId: attempt!.id,
          amountCents: amount,
          currency: shop!.currency,
          clientIp,
        },
      }
    }
    // Culqi (tablero 05): no hay link; la página abre su ventana con la llave pública y gestorIA
    // cobra con el código de la tarjeta (`chargePublicCulqi`). El intento queda abierto hasta ahí.
    // Izipay (tablero 04): su ventana se abre en nuestra página; el permiso se pide fuera de esta
    // transacción (`openIzipayWindow`). El intento queda abierto con su número.
    if (gateway.row.provider === "izipay") {
      const reuse =
        previous &&
        alive &&
        sameAmount &&
        previous.provider === "izipay" &&
        previous.status === "open"
      if (previous && !reuse)
        await tx
          .update(paymentAttempt)
          .set({ status: alive ? "cancelled" : "expired", updatedAt: now })
          .where(eq(paymentAttempt.id, previous.id))
      const methods = izipayMethodsFor(
        await izipayMethodsIn(tx, order.storeId),
        amount,
        shop!.currency,
      )
      if (methods.length === 0)
        throw new StoreError(
          409,
          "LINK_NOT_CONNECTED",
          "El pago en línea no está disponible para este monto. Usa otra forma de pagar.",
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
              provider: "izipay",
              status: "open",
              expiresAt: order.heldUntil ?? order.priceExpiresAt,
            })
            .returning({ id: paymentAttempt.id })
      return {
        izipay: {
          storeId: order.storeId,
          attemptId: attempt!.id,
          amountCents: amount,
          currency: shop!.currency,
          methods,
          previousNumber: reuse ? previous.providerRef : null,
        },
      }
    }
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
        .select({ publicKeyEnc: storePaymentLink.publicKeyEnc, methods: storePaymentLink.methods })
        .from(storePaymentLink)
        .where(
          and(eq(storePaymentLink.storeId, order.storeId), eq(storePaymentLink.provider, "culqi")),
        )
      const methods = culqiMethodsFor(row?.methods ?? ["card"], amount, shop!.currency)
      if (methods.length === 0)
        throw new StoreError(
          409,
          "LINK_NOT_CONNECTED",
          "El pago en línea no está disponible para este monto. Usa otra forma de pagar.",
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
          /** Las formas de pago encendidas que valen para este monto. */
          methods,
          /** La orden de Culqi del intento, si ya se creó (billeteras, banca móvil, agentes y cuotas). */
          orderId:
            reuse && previous.providerRef && CULQI_ORDER_ID.test(previous.providerRef)
              ? previous.providerRef
              : null,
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
  if ("niubiz" in prepared && prepared.niubiz) {
    const niu = prepared.niubiz
    const window = await openNiubizWindow(db, niu, deps)
    return { checkout: { ...window, attemptId: niu.attemptId } }
  }
  if ("izipay" in prepared && prepared.izipay) {
    const izi = prepared.izipay
    const opened = await openIzipayWindow(db, izi, deps)
    if ("paid" in opened)
      throw new StoreError(409, "ORDER_NOT_PAYABLE", "Este pedido ya está pagado.")
    return { checkout: { ...opened.window, attemptId: izi.attemptId } }
  }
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
    // El de la tarjeta (`tkn_…`) o el de Yape (`ype_…`): los dos se cobran con un cargo.
    .regex(/^(tkn|ype)_(test|live)_[A-Za-z0-9]{1,80}$/),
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
  // Si el intento ya abrió una orden de Culqi (billeteras, agentes…), primero se mira y se anula:
  // pagada, ya no se cobra otra vez; sin anular, no se cobra con tarjeta (nunca dos pagos abiertos).
  if ((await closeAttemptOrder(db, link, token, attemptId, deps)) === "paid")
    return { kind: "paid" as const }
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
    // Solo con lo que la tienda tiene encendido y vale para el monto (tarjeta o Yape).
    const [methods] = await tx
      .select({ methods: storePaymentLink.methods })
      .from(storePaymentLink)
      .where(
        and(eq(storePaymentLink.storeId, order.storeId), eq(storePaymentLink.provider, "culqi")),
      )
    const wanted: GatewayMethod = input.sourceId.startsWith("ype_") ? "yape" : "card"
    if (
      !culqiMethodsFor(methods?.methods ?? [], attempt.amountCents, attempt.currency).includes(
        wanted,
      )
    )
      throw new StoreError(
        409,
        "LINK_NOT_CONNECTED",
        wanted === "yape"
          ? "El pago con Yape no está disponible para este pedido."
          : "El pago con tarjeta no está disponible para este pedido.",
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

/** El número del cargo de Culqi (`chr_…`) y el de la transacción de Niubiz. */
const CULQI_CHARGE_REF = /^chr_(test|live)_[A-Za-z0-9]{1,80}$/
const NIUBIZ_TRANSACTION_REF = /^[A-Za-z0-9-]{4,40}$/

export const settleInput = z.object({
  /** Lo que vio la persona en el panel de la pasarela (CulqiPanel o el portal de Niubiz). */
  outcome: z.enum(["not_charged", "charged"]),
  /** El número del cargo (Culqi) o de la transacción (Niubiz), si entró. */
  chargeRef: z
    .string()
    .trim()
    .regex(/^[A-Za-z0-9_-]{4,100}$/)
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
    throw new StoreError(400, "BAD_INPUT", "Escribe el número del pago que ves en el panel.", {
      chargeRef: "Escribe el número del pago que ves en el panel de la pasarela.",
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
          inArray(paymentAttempt.provider, ["culqi", "niubiz"]),
        ),
      )
      .for("update")
    if (!attempt) throw missing()
    const provider = attempt.provider as "culqi" | "niubiz"
    if (
      input.chargeRef &&
      !(provider === "culqi" ? CULQI_CHARGE_REF : NIUBIZ_TRANSACTION_REF).test(input.chargeRef)
    )
      throw new StoreError(
        400,
        "BAD_INPUT",
        provider === "culqi"
          ? "El número del cargo de Culqi empieza con chr_."
          : "Escribe el número de la transacción como lo ves en el portal de Niubiz.",
        {
          chargeRef: provider === "culqi" ? "Empieza con chr_." : "Solo letras, números y guiones.",
        },
      )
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
        provider,
        { ref: input.chargeRef!, amountCents: attempt.amountCents, currency: attempt.currency },
        { attemptId: attempt.id, orderId: null },
      )
    }
    await logEvent(tx, storeId, orderId, person.userId, "payment_link", {
      provider,
      attemptId: attempt.id,
      settled: input.outcome,
      ...(input.chargeRef ? { chargeRef: input.chargeRef } : {}),
      reason: input.reason,
    })
    return { outcome: input.outcome }
  })
}

/**
 * La orden de Culqi de un intento, antes de cobrarlo con tarjeta o Yape: pagada → «paid»; abierta →
 * se anula y se suelta del intento; si Culqi no la anula, no se cobra (`PAYMENT_PENDING`).
 */
async function closeAttemptOrder(
  db: Db,
  link: string,
  token: string,
  attemptId: string,
  deps: LinkDeps,
): Promise<"paid" | "none"> {
  const found = await db.transaction(async (raw) => {
    const tx = raw as unknown as Db
    const order = await findOrder(tx, link, token)
    const [attempt] = await tx
      .select({
        id: paymentAttempt.id,
        ref: paymentAttempt.providerRef,
        status: paymentAttempt.status,
      })
      .from(paymentAttempt)
      .where(and(eq(paymentAttempt.id, attemptId), eq(paymentAttempt.orderId, order.id)))
    return attempt?.ref && CULQI_ORDER_ID.test(attempt.ref) && attempt.status === "open"
      ? { storeId: order.storeId, ref: attempt.ref }
      : null
  })
  if (!found) return "none"
  const state = await checkCulqiAttempt(db, found.storeId, attemptId, deps)
  if (state === "paid") return "paid"
  if (state === "expired") return "none"
  const adapter = culqiOf(deps)
  const [connection] = await db
    .select({ sealed: storePaymentLink.accessTokenEnc })
    .from(storePaymentLink)
    .where(and(eq(storePaymentLink.storeId, found.storeId), eq(storePaymentLink.provider, "culqi")))
  const deleted = connection
    ? await adapter.deleteOrder(
        openSecret(deps.secretsKey!, found.storeId, connection.sealed),
        found.ref,
      )
    : false
  if (!deleted) throw culqiPending()
  await db
    .update(paymentAttempt)
    .set({ providerRef: null, updatedAt: new Date() })
    .where(and(eq(paymentAttempt.id, attemptId), eq(paymentAttempt.providerRef, found.ref)))
  return "none"
}

/* ------------------------------------------- Culqi: billeteras, banca móvil, agentes y cuotas */

/** Las que se pagan con una orden de Culqi (la clienta paga en su app o en un agente). */
const ORDER_METHODS: readonly GatewayMethod[] = [
  "wallet",
  "mobile_banking",
  "agent",
  "installments",
]

/**
 * Las formas encendidas que valen para este monto, según los límites que publica Culqi: la orden,
 * de S/ 6 a S/ 7 000; billeteras hasta S/ 500 y Yape hasta S/ 2 000, en soles; Cuotéalo desde S/ 100.
 * Lo que no vale se esconde de la ventana, sin trabar las demás.
 */
export function culqiMethodsFor(
  enabled: readonly GatewayMethod[],
  amountCents: number,
  currency: string,
): GatewayMethod[] {
  const soles = currency === "PEN"
  const order = amountCents >= CULQI_ORDER_MIN && amountCents <= CULQI_ORDER_MAX
  return GATEWAY_METHODS.filter((method) => {
    if (!enabled.includes(method)) return false
    if (method === "card") return true
    if (method === "yape") return soles && amountCents <= 200_000
    if (!order) return false
    if (method === "wallet") return soles && amountCents <= 50_000
    if (method === "installments") return soles && amountCents >= 10_000
    return true
  })
}

const culqiOf = (deps: LinkDeps): Required<CulqiAdapter> => {
  const adapter = deps.adapters.culqi
  if (!deps.secretsKey || !adapter?.createOrder || !adapter.order || !adapter.deleteOrder)
    throw new StoreError(409, "LINK_NOT_CONNECTED", "El pago en línea está desactivado.")
  return adapter as Required<CulqiAdapter>
}

export const culqiOrderInput = z.object({
  /** Culqi pide un correo para la orden; la clienta lo escribe en la página. */
  email: z.email().max(120),
})

/**
 * Abre la orden de Culqi del intento (dinero): con su número = el id del intento (único en la cuenta
 * de Culqi), el monto y la moneda del intento y su mismo vencimiento. Pedirla otra vez devuelve la
 * misma. La ventana de Culqi muestra entonces billeteras, banca móvil, agentes y cuotas.
 */
export async function openCulqiOrder(
  db: Db,
  link: string,
  token: string,
  attemptId: string,
  input: z.infer<typeof culqiOrderInput>,
  deps: LinkDeps,
) {
  const adapter = culqiOf(deps)
  const key = deps.secretsKey!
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
    if (attempt.status !== "open")
      throw new StoreError(409, "ORDER_CHANGED", "El pedido cambió. Vuelve a mirar su estado.")
    if (attempt.providerRef && CULQI_ORDER_ID.test(attempt.providerRef))
      return { orderId: attempt.providerRef }
    const [row] = await tx
      .select({ methods: storePaymentLink.methods })
      .from(storePaymentLink)
      .where(
        and(eq(storePaymentLink.storeId, order.storeId), eq(storePaymentLink.provider, "culqi")),
      )
    const methods = culqiMethodsFor(row?.methods ?? [], attempt.amountCents, attempt.currency)
    if (!methods.some((method) => ORDER_METHODS.includes(method)))
      throw new StoreError(409, "ORDER_CHANGED", "Este pedido se paga con tarjeta.")
    const [shop] = await tx
      .select({ name: store.name })
      .from(store)
      .where(eq(store.id, order.storeId))
    return {
      order,
      attempt,
      shopName: shop!.name,
      sealed: await linkTokenIn(tx, order.storeId, "culqi"),
    }
  })
  if ("orderId" in prepared) return { orderId: prepared.orderId }
  const { order, attempt, sealed } = prepared
  const [firstName, ...rest] = order.customerName.trim().split(/\s+/)
  const soon = Date.now() + 10 * 60_000
  const expiresAt = new Date(
    Math.max(attempt.expiresAt?.getTime() ?? Date.now() + 86_400_000, soon),
  )
  const created = await withLinkToken(deps, order.storeId, sealed, () =>
    adapter.createOrder(openSecret(key, order.storeId, sealed), {
      amountCents: attempt.amountCents,
      currency: attempt.currency,
      description: `Pedido ${order.code} · ${prepared.shopName}`,
      // Único en la cuenta de Culqi: el intento sin guiones y un sufijo, así se puede abrir otra
      // orden del mismo intento si la anterior se anuló (36 caracteres, lo que acepta Culqi).
      orderNumber: `${attempt.id.replaceAll("-", "")}-${randomBytes(2).toString("hex").slice(0, 3)}`,
      expiresAt,
      client: {
        firstName: firstName || "Clienta",
        lastName: rest.join(" ") || firstName || "Clienta",
        email: input.email,
        phone: (order.customerPhone ?? "").replace(/\D/g, "").slice(-15) || "000000000",
      },
      metadata: { gestoria_attempt: attempt.id, gestoria_order: order.code },
    }),
  )
  if (created.kind === "rejected") return { kind: "rejected" as const, message: created.message }
  // Solo si el intento sigue abierto y sin orden: si otra pestaña cobró o abrió otra entre medio, esta
  // orden se anula (nunca una orden que se puede pagar y nadie vigila).
  const [linked] = await db
    .update(paymentAttempt)
    .set({ providerRef: created.id, updatedAt: new Date() })
    .where(
      and(
        eq(paymentAttempt.id, attempt.id),
        eq(paymentAttempt.status, "open"),
        isNull(paymentAttempt.providerRef),
      ),
    )
    .returning({ id: paymentAttempt.id })
  if (!linked) {
    await adapter.deleteOrder(openSecret(key, order.storeId, sealed), created.id)
    throw new StoreError(409, "ORDER_CHANGED", "El pago cambió. Vuelve a tocar «Pagar ahora».")
  }
  return { orderId: created.id }
}

/**
 * Mira en Culqi la orden de un intento y hace lo que dice (dinero): pagada por lo que se pidió, en su
 * moneda y con el número de este intento → se anota con la misma operación que los demás pagos
 * (`recordGatewayPaymentIn`); vencida o anulada → el intento deja de valer. Lo demás sigue esperando.
 * Lo llaman la página al volver de Culqi, el aviso de Culqi y la vuelta de cada 5 minutos.
 */
export async function checkCulqiAttempt(
  db: Db,
  storeId: string,
  attemptId: string,
  deps: LinkDeps,
): Promise<"paid" | "pending" | "expired"> {
  const adapter = culqiOf(deps)
  const key = deps.secretsKey!
  const [attempt] = await db
    .select()
    .from(paymentAttempt)
    .where(
      and(
        eq(paymentAttempt.id, attemptId),
        eq(paymentAttempt.storeId, storeId),
        eq(paymentAttempt.provider, "culqi"),
      ),
    )
  if (!attempt?.providerRef || !CULQI_ORDER_ID.test(attempt.providerRef)) return "pending"
  if (attempt.status === "paid") return "paid"
  if (attempt.status !== "open") return "expired"
  const orderRef = attempt.providerRef
  const [connection] = await db
    .select({ sealed: storePaymentLink.accessTokenEnc })
    .from(storePaymentLink)
    .where(and(eq(storePaymentLink.storeId, storeId), eq(storePaymentLink.provider, "culqi")))
  if (!connection) return "pending"
  const read = await withLinkToken(deps, storeId, connection.sealed, () =>
    adapter.order(openSecret(key, storeId, connection.sealed), orderRef),
  )
  if (!read || !read.orderNumber.startsWith(attempt.id.replaceAll("-", ""))) {
    // Culqi ya no conoce esa orden (otra cuenta, o la borró): se suelta del intento, que sigue.
    await db
      .update(paymentAttempt)
      .set({ providerRef: null, updatedAt: new Date() })
      .where(and(eq(paymentAttempt.id, attempt.id), eq(paymentAttempt.providerRef, orderRef)))
    return "expired"
  }
  if (read.state === "paid") {
    await db.transaction(async (raw) => {
      await recordGatewayPaymentIn(
        raw as unknown as Db,
        storeId,
        "culqi",
        { ref: read.id, amountCents: read.amountCents, currency: read.currency },
        { attemptId: attempt.id, orderId: null },
      )
    })
    return "paid"
  }
  if (read.state === "expired" || read.state === "deleted") {
    await db
      .update(paymentAttempt)
      .set({ status: read.state === "expired" ? "expired" : "cancelled", updatedAt: new Date() })
      .where(and(eq(paymentAttempt.id, attempt.id), eq(paymentAttempt.status, "open")))
    return "expired"
  }
  // Sin novedad: queda mirada (la vuelta empieza por las que hace más tiempo no se miran).
  await db
    .update(paymentAttempt)
    .set({ updatedAt: new Date() })
    .where(and(eq(paymentAttempt.id, attempt.id), eq(paymentAttempt.status, "open")))
  return "pending"
}

/** «Ya pagué» desde la página: la clienta vuelve de su app y gestorIA le pregunta a Culqi. */
export async function checkPublicCulqiOrder(
  db: Db,
  link: string,
  token: string,
  attemptId: string,
  deps: LinkDeps,
) {
  if (!z.uuid().safeParse(attemptId).success) throw missing()
  const storeId = await db.transaction(async (raw) => {
    const tx = raw as unknown as Db
    const order = await findOrder(tx, link, token)
    const [attempt] = await tx
      .select({ id: paymentAttempt.id })
      .from(paymentAttempt)
      .where(and(eq(paymentAttempt.id, attemptId), eq(paymentAttempt.orderId, order.id)))
    if (!attempt) throw missing()
    return order.storeId
  })
  return { state: await checkCulqiAttempt(db, storeId, attemptId, deps) }
}

/**
 * Antes de abrir otro pago: una orden de Culqi abierta que ya no sirve (el pedido cambió de monto o
 * venció) se mira en Culqi. Pagada → se anota y el pedido ya no se cobra otra vez; sin pagar → se
 * anula; si Culqi no la anula, no se abre otro pago (nunca dos pagos abiertos para un pedido).
 */
async function settleStaleCulqiOrder(db: Db, link: string, token: string, deps: LinkDeps) {
  const deleteOrder = deps.adapters.culqi?.deleteOrder
  if (!deps.secretsKey || !deleteOrder) return
  const key = deps.secretsKey
  const stale = await db.transaction(async (raw) => {
    const tx = raw as unknown as Db
    const order = await findOrder(tx, link, token)
    const [attempt] = await tx
      .select()
      .from(paymentAttempt)
      .where(
        and(
          eq(paymentAttempt.orderId, order.id),
          eq(paymentAttempt.storeId, order.storeId),
          eq(paymentAttempt.provider, "culqi"),
          eq(paymentAttempt.status, "open"),
        ),
      )
    if (!attempt?.providerRef || !CULQI_ORDER_ID.test(attempt.providerRef)) return null
    const now = new Date()
    const [shop] = await tx
      .select({ provider: store.paymentProvider })
      .from(store)
      .where(eq(store.id, order.storeId))
    // Sigue valiendo si el pedido no cambió, no venció y Culqi sigue cobrando el link.
    const still =
      order.state === "to_pay" &&
      advanceDue(order) === attempt.amountCents &&
      (!attempt.expiresAt || attempt.expiresAt > now) &&
      shop?.provider === "culqi"
    return still ? null : { storeId: order.storeId, id: attempt.id, ref: attempt.providerRef }
  })
  if (!stale) return
  const state = await checkCulqiAttempt(db, stale.storeId, stale.id, deps)
  if (state !== "pending") return
  const [connection] = await db
    .select({ sealed: storePaymentLink.accessTokenEnc })
    .from(storePaymentLink)
    .where(and(eq(storePaymentLink.storeId, stale.storeId), eq(storePaymentLink.provider, "culqi")))
  const deleted = connection
    ? await deleteOrder.call(
        deps.adapters.culqi,
        openSecret(key, stale.storeId, connection.sealed),
        stale.ref,
      )
    : false
  if (!deleted) throw culqiPending()
  await db
    .update(paymentAttempt)
    .set({ status: "cancelled", updatedAt: new Date() })
    .where(and(eq(paymentAttempt.id, stale.id), eq(paymentAttempt.status, "open")))
}

/**
 * El aviso de Culqi (`/webhooks/payments/culqi/:storeId`): no se cree por lo que trae, solo dice
 * qué orden mirar. Se buscan sus órdenes de esta tienda y se le pregunta a Culqi por cada una. Siempre
 * responde lo mismo: el aviso no cuenta qué tiendas ni pedidos existen.
 */
export async function receiveCulqiNotice(db: Db, storeId: string, body: string, deps: LinkDeps) {
  if (!z.uuid().safeParse(storeId).success || !deps.secretsKey || !deps.adapters.culqi?.order)
    return
  const ids = [...new Set(body.match(/ord_(?:test|live)_[A-Za-z0-9]{1,80}/g) ?? [])].slice(0, 5)
  if (ids.length === 0) return
  const attempts = await db
    .select({ id: paymentAttempt.id })
    .from(paymentAttempt)
    .where(
      and(
        eq(paymentAttempt.storeId, storeId),
        eq(paymentAttempt.provider, "culqi"),
        inArray(paymentAttempt.providerRef, ids),
      ),
    )
  for (const attempt of attempts)
    await checkCulqiAttempt(db, storeId, attempt.id, deps).catch(() => undefined)
}

/**
 * La vuelta (cada 5 minutos): si el aviso de Culqi no llega, gestorIA pregunta por cada orden abierta
 * (tablero 09). Una que no responde se mira en la vuelta siguiente.
 */
export async function checkOpenCulqiOrders(db: Db, deps: LinkDeps) {
  if (!deps.secretsKey || !deps.adapters.culqi?.order) return { checked: 0, paid: 0 }
  const open = await db
    .select({ id: paymentAttempt.id, storeId: paymentAttempt.storeId })
    .from(paymentAttempt)
    .where(
      and(
        eq(paymentAttempt.provider, "culqi"),
        eq(paymentAttempt.status, "open"),
        like(paymentAttempt.providerRef, "ord%"),
      ),
    )
    // Las que hace más tiempo no se miran, primero: con muchas, ninguna se queda sin mirar.
    .orderBy(asc(paymentAttempt.updatedAt))
    .limit(200)
  let paid = 0
  for (const attempt of open) {
    const state = await checkCulqiAttempt(db, attempt.storeId, attempt.id, deps).catch(
      () => "pending" as const,
    )
    if (state === "paid") paid++
  }
  return { checked: open.length, paid }
}

/** «Ya pagué» con Izipay: la clienta vuelve de su ventana y gestorIA le pregunta a Izipay. */
export async function checkPublicIzipay(
  db: Db,
  link: string,
  token: string,
  attemptId: string,
  deps: LinkDeps,
) {
  if (!z.uuid().safeParse(attemptId).success) throw missing()
  const found = await db.transaction(async (raw) => {
    const tx = raw as unknown as Db
    const order = await findOrder(tx, link, token)
    const [attempt] = await tx
      .select({
        id: paymentAttempt.id,
        ref: paymentAttempt.providerRef,
        previous: paymentAttempt.previousRefs,
        status: paymentAttempt.status,
      })
      .from(paymentAttempt)
      .where(
        and(
          eq(paymentAttempt.id, attemptId),
          eq(paymentAttempt.orderId, order.id),
          eq(paymentAttempt.provider, "izipay"),
        ),
      )
    if (!attempt) throw missing()
    return { storeId: order.storeId, attempt }
  })
  if (found.attempt.status === "paid") return { state: "paid" as const }
  if (!found.attempt.ref) return { state: "pending" as const }
  return {
    state: await confirmIzipayNumbers(
      db,
      found.storeId,
      attemptId,
      [found.attempt.ref, ...found.attempt.previous],
      deps,
    ),
  }
}
