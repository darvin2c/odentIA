import { randomBytes } from "node:crypto"
import { type Db, type GatewayMethod, paymentAttempt, storePaymentLink } from "@gestoria/db"
import { and, asc, eq, isNotNull, sql } from "drizzle-orm"
import { z } from "zod"
import { type IzipayWindow, izipayCredentialsIn, izipayPayMethod } from "./izipay-gateway.js"
import { type LinkDeps, recordGatewayPaymentIn, withLinkToken } from "./orders.js"
import { IZIPAY_SDK, izipayAmount, izipaySignatureOk } from "./payment-izipay.js"
import { StoreError } from "./stores.js"

/**
 * Izipay en la página del pedido (lienzo de pasarelas, tablero 04): «Pagar ahora» abre su ventana
 * dentro de nuestra página con las formas encendidas; gestorIA pide su permiso de un solo uso y, al
 * volver la clienta, con su aviso firmado o en la vuelta de cada 5 minutos, le pregunta a Izipay por la
 * orden. Solo «Autorizado», por el monto, la moneda y el número del intento, deja el pedido pagado, con
 * la misma operación de siempre (`recordGatewayPaymentIn`).
 *
 * Cada apertura de la ventana lleva su número de pedido (Izipay los quiere de 5 a 15 caracteres): los
 * primeros 9 son del intento, así cualquier número reconoce su intento aunque ya se haya abierto otro.
 */

/**
 * Las encendidas que valen para el monto, según los límites que publica Izipay: Yape hasta S/ 2 000;
 * Plin hasta S/ 5 000 (o US$ 1 500); QR y Plin solo en la web.
 */
export function izipayMethodsFor(
  enabled: readonly GatewayMethod[],
  amountCents: number,
  currency: string,
): GatewayMethod[] {
  const soles = currency === "PEN"
  return enabled.filter((method) => {
    if (method === "card" || method === "apple_pay") return true
    if (method === "yape") return soles && amountCents <= 200_000
    if (method === "plin") return soles ? amountCents <= 500_000 : amountCents <= 150_000
    if (method === "wallet") return true
    return false
  })
}

/** Los primeros 9 caracteres del número: los del intento. */
const prefixOf = (attemptId: string) => attemptId.replaceAll("-", "").slice(0, 9).toUpperCase()

export function izipayNumberFor(attemptId: string): string {
  return `${prefixOf(attemptId)}${randomBytes(4).toString("hex").slice(0, 6).toUpperCase()}`
}

/**
 * Abre la ventana del intento: el permiso de Izipay (fuera de toda transacción) y su número, que queda
 * en el intento para consultarlo. Antes, si el número anterior ya se pagó, se anota y no se abre otra.
 */
export async function openIzipayWindow(
  db: Db,
  input: {
    storeId: string
    attemptId: string
    amountCents: number
    currency: string
    methods: GatewayMethod[]
    previousNumber: string | null
  },
  deps: LinkDeps,
): Promise<{ paid: true } | { window: IzipayWindow }> {
  const key = deps.secretsKey
  const adapter = deps.adapters.izipay
  if (!key || !adapter)
    throw new StoreError(409, "LINK_NOT_CONNECTED", "El pago en línea está desactivado.")
  if (
    input.previousNumber &&
    (await confirmIzipayNumber(db, input.storeId, input.attemptId, input.previousNumber, deps)) ===
      "paid"
  )
    return { paid: true }
  const izi = await izipayCredentialsIn(db, input.storeId, key)
  if (!izi) throw new StoreError(409, "LINK_NOT_CONNECTED", "El pago en línea está desactivado.")
  const orderNumber = izipayNumberFor(input.attemptId)
  const permit = await withLinkToken(deps, input.storeId, izi.sealedApiKey, () =>
    adapter.token(izi.credentials, {
      transactionId: orderNumber,
      orderNumber,
      amountCents: input.amountCents,
    }),
  )
  if (permit.kind === "sin_permiso") await deps.revoke?.(input.storeId, izi.sealedApiKey)
  if (permit.kind !== "ok")
    throw new StoreError(409, "LINK_NOT_CONNECTED", "El pago en línea no está disponible ahora.")
  const [linked] = await db
    .update(paymentAttempt)
    .set({
      providerRef: orderNumber,
      // El número anterior se sigue consultando: la clienta pudo pagar en una ventana vieja (se
      // guardan los últimos 9).
      previousRefs: sql`(case when ${paymentAttempt.providerRef} is null then ${paymentAttempt.previousRefs} else (${paymentAttempt.previousRefs} || ${paymentAttempt.providerRef})[greatest(1, cardinality(${paymentAttempt.previousRefs}) - 7):] end)`,
      updatedAt: new Date(),
    })
    .where(and(eq(paymentAttempt.id, input.attemptId), eq(paymentAttempt.status, "open")))
    .returning({ id: paymentAttempt.id })
  if (!linked)
    throw new StoreError(409, "ORDER_CHANGED", "El pedido cambió. Vuelve a mirar su estado.")
  return {
    window: {
      provider: "izipay",
      sdkURL: IZIPAY_SDK[izi.credentials.mode],
      token: permit.token,
      keyRSA: izi.keyRSA,
      merchantCode: izi.credentials.merchantCode,
      transactionId: orderNumber,
      orderNumber,
      amount: izipayAmount(input.amountCents),
      currency: input.currency,
      payMethod: izipayPayMethod(input.methods),
      urlIPN: new URL(`/webhooks/payments/izipay/${input.storeId}`, deps.apiURL).toString(),
    },
  }
}

/**
 * Le pregunta a Izipay por un número de un intento (dinero). «Autorizado» por lo que se pidió → se
 * anota con la misma operación de siempre; si el monto o la moneda no coinciden, queda por confirmar
 * para una persona (`recordGatewayPaymentIn`). Lo demás sigue esperando.
 */
export async function confirmIzipayNumber(
  db: Db,
  storeId: string,
  attemptId: string,
  orderNumber: string,
  deps: LinkDeps,
): Promise<"paid" | "pending"> {
  const key = deps.secretsKey
  const adapter = deps.adapters.izipay
  if (!key || !adapter || !orderNumber.startsWith(prefixOf(attemptId))) return "pending"
  const izi = await izipayCredentialsIn(db, storeId, key)
  if (!izi) return "pending"
  const read = await withLinkToken(deps, storeId, izi.sealedApiKey, () =>
    adapter.order(izi.credentials, orderNumber),
  )
  if (!read || read.state !== "Autorizado") return "pending"
  await db.transaction(async (raw) => {
    await recordGatewayPaymentIn(
      raw as unknown as Db,
      storeId,
      "izipay",
      // El número de pedido es único por pago: con él, el mismo pago no se anota dos veces.
      { ref: orderNumber, amountCents: read.amountCents, currency: read.currency },
      { attemptId, orderId: null },
    )
  })
  return "paid"
}

/** Busca el intento de un número de Izipay, dentro de la tienda. */
async function attemptOfNumber(db: Db, storeId: string, orderNumber: string) {
  const prefix = orderNumber.slice(0, 9).toLowerCase()
  if (!/^[0-9a-f]{9}$/.test(prefix)) return null
  const [attempt] = await db
    .select({ id: paymentAttempt.id })
    .from(paymentAttempt)
    .where(
      and(
        eq(paymentAttempt.storeId, storeId),
        eq(paymentAttempt.provider, "izipay"),
        sql`replace(${paymentAttempt.id}::text, '-', '') like ${`${prefix}%`}`,
      ),
    )
    .limit(2)
  return attempt ?? null
}

/**
 * El aviso de Izipay (`/webhooks/payments/izipay/:storeId`): se comprueba su firma con la Clave Hash
 * de la tienda y, aun firmado, solo dice qué número mirar: se le pregunta a Izipay. Siempre responde lo
 * mismo, para no contar qué tiendas ni pedidos existen.
 */
export async function receiveIzipayNotice(db: Db, storeId: string, raw: string, deps: LinkDeps) {
  if (!z.uuid().safeParse(storeId).success || !deps.secretsKey || !deps.adapters.izipay) return
  let body: { payloadHttp?: unknown; signature?: unknown }
  try {
    body = JSON.parse(raw)
  } catch {
    return
  }
  if (typeof body.payloadHttp !== "string" || typeof body.signature !== "string") return
  const izi = await izipayCredentialsIn(db, storeId, deps.secretsKey)
  if (!izi || !izipaySignatureOk(izi.hashKey, body.payloadHttp, body.signature)) return
  // Solo de lo firmado: lo de afuera de `payloadHttp` no lo cubre la firma.
  const orderNumber = /"orderNumber"\s*:\s*"([A-Za-z0-9]{5,15})"/.exec(body.payloadHttp)?.[1]
  if (!orderNumber || !/^[A-Za-z0-9]{5,15}$/.test(orderNumber)) return
  const attempt = await attemptOfNumber(db, storeId, orderNumber)
  if (!attempt) return
  await confirmIzipayNumber(db, storeId, attempt.id, orderNumber, deps).catch(() => undefined)
}

/**
 * La vuelta (cada 5 minutos): si el aviso de Izipay no llega, gestorIA pregunta por el último número
 * de cada intento abierto. Primero los que hace más tiempo no se miran.
 */
export async function checkOpenIzipayAttempts(db: Db, deps: LinkDeps) {
  if (!deps.secretsKey || !deps.adapters.izipay) return { checked: 0, paid: 0 }
  const open = await db
    .select({
      id: paymentAttempt.id,
      storeId: paymentAttempt.storeId,
      ref: paymentAttempt.providerRef,
      previous: paymentAttempt.previousRefs,
    })
    .from(paymentAttempt)
    .where(
      and(
        eq(paymentAttempt.provider, "izipay"),
        eq(paymentAttempt.status, "open"),
        isNotNull(paymentAttempt.providerRef),
        // Un día después de vencer ya no se pregunta (la ventana de Izipay dura 15 minutos).
        sql`(${paymentAttempt.expiresAt} is null or ${paymentAttempt.expiresAt} > now() - interval '1 day')`,
        sql`${paymentAttempt.createdAt} > now() - interval '7 days'`,
      ),
    )
    .orderBy(asc(paymentAttempt.updatedAt))
    .limit(200)
  let paid = 0
  for (const attempt of open) {
    const state = await confirmIzipayNumbers(
      db,
      attempt.storeId,
      attempt.id,
      [attempt.ref!, ...attempt.previous],
      deps,
    )
    if (state === "paid") paid++
    else
      await db
        .update(paymentAttempt)
        .set({ updatedAt: new Date() })
        .where(and(eq(paymentAttempt.id, attempt.id), eq(paymentAttempt.status, "open")))
  }
  return { checked: open.length, paid }
}

/** Para leer qué formas tiene encendidas Izipay en una tienda. */
export async function izipayMethodsIn(db: Db, storeId: string): Promise<GatewayMethod[]> {
  const [row] = await db
    .select({ methods: storePaymentLink.methods })
    .from(storePaymentLink)
    .where(and(eq(storePaymentLink.storeId, storeId), eq(storePaymentLink.provider, "izipay")))
  return row?.methods ?? []
}

/** Todos los números de un intento, del más nuevo al más viejo; para en el primero pagado. */
export async function confirmIzipayNumbers(
  db: Db,
  storeId: string,
  attemptId: string,
  numbers: string[],
  deps: LinkDeps,
): Promise<"paid" | "pending"> {
  for (const number of [...new Set(numbers)].slice(0, 10)) {
    const state = await confirmIzipayNumber(db, storeId, attemptId, number, deps).catch(
      () => "pending" as const,
    )
    if (state === "paid") return "paid"
  }
  return "pending"
}
