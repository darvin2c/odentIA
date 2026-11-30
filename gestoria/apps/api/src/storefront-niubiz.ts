import { type Db, paymentAttempt } from "@gestoria/db"
import { and, eq, sql } from "drizzle-orm"
import { z } from "zod"
import { balanceIn } from "./balance.js"
import {
  type NiubizWindow,
  niubizCredentialsIn,
  niubizIp,
  niubizPurchaseNumber,
} from "./niubiz-gateway.js"
import { advanceDue, type LinkDeps, logEvent, recordGatewayPaymentIn } from "./orders.js"
import { linkStateIn } from "./payment-gateway.js"
import {
  NIUBIZ_PURCHASE_NUMBER,
  NIUBIZ_SDK,
  NIUBIZ_TRANSACTION_TOKEN,
  niubizAmount,
} from "./payment-niubiz.js"
import { findOrder } from "./storefront-payment.js"
import { StoreError } from "./stores.js"

/**
 * Niubiz en la página del pedido: «Pagar ahora» abre su ventana (`checkout.js`) dentro de nuestra
 * página, con una sesión por el monto exacto. Al terminar, Niubiz envía a la clienta de vuelta a
 * nuestra página con el código del pago (`transactionToken`) y gestorIA lo autoriza UNA vez
 * (`payPublicNiubiz`). La respuesta de la autorización es la comprobación: «Authorized» por el monto
 * y la moneda del intento → se anota con la operación de siempre (`recordGatewayPaymentIn`).
 *
 * Niubiz no publica cómo consultar una venta: si la autorización no responde, el intento queda en
 * duda, no se abre otro pago y una persona lo revisa en su portal («Revisé el pago con tarjeta»).
 * PagoEfectivo (un código CIP que se paga después) no se puede comprobar con Niubiz: no se da por
 * pagado y la página le pide a la clienta pagar de otra forma.
 */

function missing() {
  return new StoreError(404, "NOT_FOUND", "Este pago ya no está.")
}

export function niubizPending() {
  return new StoreError(
    409,
    "PAYMENT_PENDING",
    "Tienes un pago empezado y no sabemos si entró. La tienda lo está revisando: no vuelvas a pagar.",
  )
}

/**
 * Abre la ventana del intento: el permiso y la sesión de Niubiz (fuera de toda transacción) y su
 * número de compra, que queda en el intento. Los números de ventanas anteriores se guardan: la
 * clienta pudo terminar en una ventana vieja.
 */
export async function openNiubizWindow(
  db: Db,
  input: {
    storeId: string
    attemptId: string
    amountCents: number
    currency: string
    clientIp: string
  },
  deps: LinkDeps,
): Promise<NiubizWindow> {
  const key = deps.secretsKey
  const adapter = deps.adapters.niubiz
  const off = () =>
    new StoreError(409, "LINK_NOT_CONNECTED", "El pago en línea no está disponible ahora.")
  if (!key || !adapter) throw off()
  const niu = await niubizCredentialsIn(db, input.storeId, key)
  if (!niu) throw off()
  const permit = await adapter.accessToken(niu.credentials)
  if (permit.kind === "sin_permiso") await deps.revoke?.(input.storeId, niu.sealed)
  if (permit.kind !== "ok") throw off()
  const session = await adapter.session(niu.credentials, permit.token, {
    amountCents: input.amountCents,
    clientIp: niubizIp(input.clientIp),
  })
  if (session.kind === "sin_permiso") await deps.revoke?.(input.storeId, niu.sealed)
  if (session.kind !== "ok") throw off()
  const purchaseNumber = niubizPurchaseNumber()
  const [linked] = await db
    .update(paymentAttempt)
    .set({
      providerRef: purchaseNumber,
      previousRefs: sql`(case when ${paymentAttempt.providerRef} is null then ${paymentAttempt.previousRefs} else (${paymentAttempt.previousRefs} || ${paymentAttempt.providerRef})[greatest(1, cardinality(${paymentAttempt.previousRefs}) - 7):] end)`,
      updatedAt: new Date(),
    })
    .where(and(eq(paymentAttempt.id, input.attemptId), eq(paymentAttempt.status, "open")))
    .returning({ id: paymentAttempt.id })
  if (!linked)
    throw new StoreError(409, "ORDER_CHANGED", "El pedido cambió. Vuelve a mirar su estado.")
  return {
    provider: "niubiz",
    sdkURL: NIUBIZ_SDK[niu.credentials.mode],
    sessionToken: session.sessionKey,
    merchantId: niu.credentials.merchantId,
    purchaseNumber,
    amount: niubizAmount(input.amountCents),
    currency: input.currency,
  }
}

export const niubizPayInput = z.object({
  /** El código que devuelve la ventana (o, con PagoEfectivo, el código CIP). */
  transactionToken: z.string().trim().regex(NIUBIZ_TRANSACTION_TOKEN),
  /** El número de compra con el que se abrió esa ventana (va en la dirección de vuelta). */
  purchaseNumber: z.string().trim().regex(NIUBIZ_PURCHASE_NUMBER),
  /** «web» (tarjeta, Yape, QR…) o «pagoefectivo». */
  channel: z.string().trim().max(30).default("web"),
})

/**
 * Autoriza con Niubiz lo que la clienta pagó en su ventana (dinero). El intento pasa a «en duda»
 * antes de llamar a Niubiz: un segundo envío, otra pestaña o un reintento no autorizan dos veces.
 * Autorizado → se anota (monto, moneda y tienda los compara `recordGatewayPaymentIn`); rechazado → el
 * intento vuelve a abrirse para probar otra forma; no se sabe → queda en duda, sin otra autorización.
 */
export async function payPublicNiubiz(
  db: Db,
  link: string,
  token: string,
  attemptId: string,
  input: z.infer<typeof niubizPayInput>,
  deps: LinkDeps,
) {
  const key = deps.secretsKey
  const adapter = deps.adapters.niubiz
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
          eq(paymentAttempt.provider, "niubiz"),
        ),
      )
      .for("update")
    if (!attempt) throw missing()
    if (attempt.status === "paid") return { paid: true as const }
    if (attempt.status === "unknown") throw niubizPending()
    const known =
      attempt.providerRef === input.purchaseNumber ||
      attempt.previousRefs.includes(input.purchaseNumber)
    if (!known) throw missing()
    // PagoEfectivo: Niubiz avisa su pago sin firma y no deja consultarlo. No se anota nada como
    // pagado; queda escrito en el pedido para que la tienda lo sepa.
    if (input.channel.toLowerCase() === "pagoefectivo") {
      await logEvent(tx, order.storeId, order.id, null, "payment_link", {
        provider: "niubiz",
        attemptId: attempt.id,
        amountCents: attempt.amountCents,
        reviewNote:
          "La clienta eligió PagoEfectivo en la ventana de Niubiz. gestorIA no puede comprobar ese pago: se le pidió pagar de otra forma. Si igual lo paga, míralo en el portal de Niubiz.",
      })
      return { blocked: true as const }
    }
    const now = new Date()
    const notPayable = () =>
      new StoreError(409, "ORDER_NOT_PAYABLE", "Este pedido ya no está disponible para pagar.")
    if (attempt.status !== "open") throw notPayable()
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
    const gateway = await linkStateIn(tx, order.storeId, now, "niubiz")
    if (!gateway?.usable || gateway.mode !== "live")
      throw new StoreError(409, "LINK_NOT_CONNECTED", "El pago en línea no está disponible ahora.")
    // Reservado: desde aquí, otra autorización de este intento no sale.
    await tx
      .update(paymentAttempt)
      .set({ status: "unknown", updatedAt: now })
      .where(eq(paymentAttempt.id, attempt.id))
    return { order, attempt }
  })
  if ("paid" in prepared) return { kind: "paid" as const }
  if ("blocked" in prepared)
    return {
      kind: "blocked" as const,
      message:
        "Ese código de PagoEfectivo no lo podemos confirmar. No lo pagues: elige otra forma de pago.",
    }
  const { order, attempt } = prepared
  const reopen = () =>
    db
      .update(paymentAttempt)
      .set({ status: "open", updatedAt: new Date() })
      .where(and(eq(paymentAttempt.id, attempt.id), eq(paymentAttempt.status, "unknown")))
  const niu = await niubizCredentialsIn(db, order.storeId, key).catch(() => null)
  if (!niu) {
    await reopen()
    throw new StoreError(409, "LINK_NOT_CONNECTED", "El pago en línea no está disponible ahora.")
  }
  let permit: Awaited<ReturnType<typeof adapter.accessToken>>
  try {
    permit = await adapter.accessToken(niu.credentials)
  } catch {
    // Todavía no se autorizó nada: se puede volver a intentar.
    await reopen()
    throw new StoreError(
      409,
      "LINK_PROVIDER",
      "Niubiz no respondió. Inténtalo de nuevo en un momento.",
    )
  }
  if (permit.kind !== "ok") {
    await reopen()
    await deps.revoke?.(order.storeId, niu.sealed)
    throw new StoreError(409, "LINK_NOT_CONNECTED", "El pago en línea no está disponible ahora.")
  }
  let result: Awaited<ReturnType<typeof adapter.authorize>>
  try {
    result = await adapter.authorize(niu.credentials, permit.token, {
      transactionToken: input.transactionToken,
      purchaseNumber: input.purchaseNumber,
      amountCents: attempt.amountCents,
      currency: attempt.currency,
    })
  } catch {
    result = {
      kind: "in_doubt",
      message: "Falló la autorización antes de saber la respuesta de Niubiz.",
    }
  }
  if (result.kind === "declined") {
    await reopen()
    return { kind: "declined" as const, message: result.message }
  }
  if (result.kind === "in_doubt") return inDoubt(db, order, attempt, null, input.purchaseNumber)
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
        "niubiz",
        { ref: paid.ref, amountCents: paid.amountCents, currency: paid.currency },
        { attemptId: attempt.id, orderId: null },
      )
    })
  } catch {
    // Niubiz autorizó y no se pudo anotar: queda en duda con su número, para que la tienda lo anote.
    return inDoubt(db, order, attempt, paid.ref, input.purchaseNumber)
  }
  return { kind: "paid" as const }
}

/**
 * Una autorización de Niubiz de la que no se sabe si entró, o que entró sin poder anotarse: queda en
 * duda (no se abre otro pago) y la tienda lo ve en el pedido con el número de compra para buscarlo en
 * el portal de Niubiz. Lo resuelve una persona con «Revisé el pago con tarjeta».
 */
async function inDoubt(
  db: Db,
  order: { storeId: string; id: string },
  attempt: { id: string; amountCents: number },
  transactionRef: string | null,
  purchaseNumber: string,
) {
  await db
    .transaction(async (raw) => {
      await logEvent(raw as unknown as Db, order.storeId, order.id, null, "payment_link", {
        provider: "niubiz",
        amountCents: attempt.amountCents,
        attemptId: attempt.id,
        purchaseNumber,
        ...(transactionRef ? { chargeRef: transactionRef } : {}),
        reviewNote: transactionRef
          ? `Niubiz autorizó (transacción ${transactionRef}) y no se pudo anotar: revísalo en el portal de Niubiz y anótalo.`
          : `Niubiz no respondió si el pago entró (compra ${purchaseNumber}): revísalo en el portal de Niubiz antes de cobrar otra vez.`,
      })
    })
    .catch(() => undefined)
  return {
    kind: "in_doubt" as const,
    message: "No sabemos si tu pago entró. La tienda lo está revisando y te escribe.",
  }
}
