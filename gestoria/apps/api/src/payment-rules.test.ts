/**
 * Las reglas de dinero de los pagos (lienzo de pasarelas, tableros 14 a 16), contra una base real y
 * un token firmado como el de la cuenta: el pedido pagado y anulado pregunta cómo se devuelve y
 * cuadra; lo que sobra va a «Te toca» y nunca queda como saldo a favor; el adelanto en porcentaje y
 * qué pasa con él si no lo recibe; el pedido al recibir separa lo suyo; por agencia no sale sin el
 * total; «Cambiar» no alarga lo separado ni cambia a una talla que no está libre; la captura que nadie
 * revisó se recuerda; la captura de la página (foto o PDF) y la repetida; y la factura.
 *
 * Sin pasarela ni almacenamiento reales: los archivos van a un bucket en memoria.
 */
import { randomBytes, randomUUID } from "node:crypto"
import {
  type Db,
  orderEvent,
  orderInvoice,
  saleOrder,
  store,
  storeLink,
  storeMember,
  taxConnection,
  taxDocument,
  withPerson,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { eq, sql } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { SOFI_ACTOR, withAgent } from "./agent.js"
import { createApp } from "./app.js"
import { remindProofsIn } from "./automations.js"
import type { Storage } from "./files.js"
import { PROOF_WAIT_MS } from "./home.js"
import { maskedInvoiceOf } from "./invoices.js"
import { orderPush } from "./notices.js"
import { advanceOf, keptOnCancelOf } from "./on-delivery.js"
import { addPageProof, pageProofsIn, receiptTypeOf } from "./page-payments.js"
import { sealSecret } from "./secrets.js"
import { heldIn } from "./stock-holds.js"
import { storefrontOrderUrl } from "./storefront-payment.js"
import { queueCorrection, queuePaidSales, queueSale, runTaxDocuments } from "./tax/service.js"
import { runTaxResets, type TaxDeps } from "./tax/settings.js"
import { dayIn } from "./time.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const SERVER = "https://servidor.gestoria.test"
const ZONE = "America/Lima"
const MIRAFLORES = "150122"

let db: TestDb
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"]
let app: ReturnType<typeof createApp>

const people = {
  rosa: { id: "u-rosa", email: "rosa@calzados.test", name: "Rosa Quispe" },
  lucia: { id: "u-lucia", email: "lucia@calzados.test", name: "Lucía Torres" },
  ana: { id: "u-ana", email: "ana@hoja.test", name: "Ana Hoja" },
}
type Who = keyof typeof people
const storeId = randomUUID()
const otherStore = randomUUID()
const base = `/api/stores/${storeId}`
const today = dayIn(ZONE)

/** El bucket de las clientas, en memoria. */
const bucket = new Map<string, Uint8Array>()
const files: Storage = {
  put: async (key, bytes) => {
    bucket.set(key, bytes)
  },
  get: async (key) => bucket.get(key) ?? null,
  signedUrl: async (key) => `https://bucket.test/${key}`,
  remove: async (key) => {
    for (const k of [...bucket.keys()]) if (k === key || k.startsWith(`${key}/`)) bucket.delete(k)
  },
} as Storage

/** El enlace de la página del pedido: lo resuelve la vitrina; aquí, un mapa. */
const pageLinks = new Map<string, { storeId: string; orderId: string }>()

const PNG = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3, 4])
const PDF = new Uint8Array([...Buffer.from("%PDF-1.7\n"), ...randomBytes(32)])

async function tokenFor(who: Who) {
  const p = people[who]
  const iat = Math.floor(Date.now() / 1000)
  return new SignJWT({ email: p.email, emailVerified: true, name: p.name, image: null })
    .setProtectedHeader({ alg: "EdDSA", kid: "k1" })
    .setSubject(p.id)
    .setIssuer(ACCOUNT)
    .setAudience("gestoria")
    .setIssuedAt(iat)
    .setExpirationTime(iat + 900)
    .sign(privateKey)
}

// biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
type Json = Record<string, any>

async function call(who: Who, method: string, path: string, body?: unknown) {
  const response = await app.request(`${SERVER}${path}`, {
    method,
    headers: {
      origin: WEB,
      authorization: `Bearer ${await tokenFor(who)}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  return { status: response.status, json: (text ? JSON.parse(text) : {}) as Json }
}

async function form(who: Who, path: string, data: Record<string, string | Blob>) {
  const body = new FormData()
  for (const [key, value] of Object.entries(data)) body.set(key, value)
  const response = await app.request(`${SERVER}${path}`, {
    method: "POST",
    headers: { origin: WEB, authorization: `Bearer ${await tokenFor(who)}` },
    body,
  })
  const text = await response.text()
  return { status: response.status, json: (text ? JSON.parse(text) : {}) as Json }
}

const ids = { yape: "", efectivo: "", reparto: "", agencia: "", t38: "", t39: "", t40: "" }

/** Lorena en Miraflores, zapatilla de S/ 129 + S/ 10 de envío, con Yape. */
const order = (over: Json = {}) => ({
  customerName: "Lorena Paz",
  customerPhone: "+51 912 345 155",
  channel: "whatsapp",
  address: "Av. Larco 1200, Miraflores",
  lines: [{ variantId: ids.t38, quantity: 1 }],
  deliveryMethodId: ids.reparto,
  district: MIRAFLORES,
  paymentMethodId: ids.yape,
  deliverOn: today,
  ...over,
})
const create = async (over: Json = {}) => {
  const made = await call("lucia", "POST", `${base}/orders`, order(over))
  expect(made.status, made.json.error?.message).toBe(201)
  return made.json.order as Json
}
const detail = async (id: string, who: Who = "lucia") =>
  (await call(who, "GET", `${base}/orders/${id}`)).json.order as Json
const receipt = (id: string, amountCents: number, operation = "") =>
  form("lucia", `${base}/orders/${id}/receipt`, {
    amountCents: String(amountCents),
    operation,
    // Cada captura con su propia imagen: la misma huella sería una captura repetida.
    captura: new Blob([PNG, randomBytes(16)], { type: "image/png" }),
  })
const confirmAll = async (id: string, extra: Json = {}) => {
  for (const p of (await detail(id)).payments as Json[])
    if (p.status === "to_confirm")
      await call("lucia", "POST", `${base}/orders/${id}/payments/${p.id}/review`, {
        decision: "confirm",
        ...extra,
      })
}
const toDo = async (who: Who = "lucia") =>
  (await call(who, "GET", `${base}/home`)).json.toDo as Json[]
const policy = (over: Json = {}) =>
  call("rosa", "PUT", `${base}/on-delivery-policy`, {
    enabled: true,
    maxCents: null,
    advance: "none",
    onlyReturning: false,
    ...over,
  })

beforeAll(async () => {
  db = await startTestDb()
  const pair = await generateKeyPair("EdDSA", { crv: "Ed25519" })
  privateKey = pair.privateKey
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), alg: "EdDSA", kid: "k1" }
  app = createApp({
    appDb: db.appDb,
    ownerDb: db.ownerDb,
    account: { url: ACCOUNT, eventsSecret: "", keys: createLocalJWKSet({ keys: [jwk] }) },
    webURL: WEB,
    attachments: files,
    publicOrders: async (_link, token) => pageLinks.get(token) ?? null,
  })
  for (const who of Object.keys(people) as Who[]) await call(who, "GET", "/api/yo")
  await db.ownerDb.insert(store).values([
    { id: storeId, name: "Calzados Rosa", currency: "PEN", country: "PE", createdBy: "u-rosa" },
    { id: otherStore, name: "Hoja", currency: "PEN", country: "PE", createdBy: "u-ana" },
  ])
  await db.ownerDb.insert(storeMember).values([
    { storeId, userId: "u-rosa", role: "owner" },
    { storeId, userId: "u-lucia", role: "sales", addedBy: "u-rosa" },
    { storeId: otherStore, userId: "u-ana", role: "owner" },
  ])
  const pay = async (body: Json) =>
    (await call("rosa", "POST", `${base}/payment-methods`, body)).json.method.id as string
  ids.yape = await pay({ name: "Yape", typeCode: "68", collection: "proof" })
  ids.efectivo = await pay({
    name: "Efectivo al recibir",
    typeCode: "10",
    collection: "on_delivery",
  })
  const deliver = async (body: Json) => {
    const made = await call("rosa", "POST", `${base}/delivery-methods`, body)
    expect(made.status).toBe(201)
    return made.json.method.id as string
  }
  ids.reparto = await deliver({
    name: "Reparto en Lima",
    type: "DeliveryModeOwnFleet",
    cost: "by_zone",
    zones: [
      { name: "Lima Moderna", priceCents: 1000, districts: [MIRAFLORES], payOnDelivery: true },
    ],
    acceptsPayOnDelivery: true,
  })
  ids.agencia = await deliver({
    name: "Envío a provincia",
    type: "ParcelService",
    cost: "free",
    acceptsPayOnDelivery: false,
  })
  const zapatilla = await call("rosa", "POST", `${base}/products`, {
    name: "Zapatilla urbana",
    listPriceCents: 12900,
    options: [{ name: "Talla", values: ["38", "39", "40"] }],
  })
  const variants = (await call("rosa", "GET", `${base}/products/${zapatilla.json.product.id}`)).json
    .product.variants as Json[]
  ids.t38 = variants[0]!.id
  ids.t39 = variants[1]!.id
  ids.t40 = variants[2]!.id
  await call("rosa", "POST", `${base}/variants/${ids.t38}/movements`, {
    kind: "entry",
    quantity: 60,
  })
  // De la 39 hay una sola; de la 40, ninguna.
  await call("rosa", "POST", `${base}/variants/${ids.t39}/movements`, {
    kind: "entry",
    quantity: 1,
  })
}, 180_000)

afterAll(async () => {
  await db?.stop()
})

/* ------------------------------------------------------------------- las cuentas, sin base */

describe("las cuentas del adelanto", () => {
  it("el porcentaje se redondea hacia arriba a la unidad, como la mitad", () => {
    expect(advanceOf("percent", { totalCents: 18900, deliveryCents: 1000 }, "PEN", 20)).toBe(3800)
    expect(advanceOf("half", { totalCents: 18900, deliveryCents: 1000 }, "PEN")).toBe(9500)
    expect(advanceOf("percent", { totalCents: 18900, deliveryCents: 1000 }, "PEN", null)).toBe(0)
  })

  it("lo que se queda la tienda al anular sigue su regla, solo si no lo recibió o no pagó", () => {
    const failed = { failed: true, paidCents: 3800, advanceCents: 3800, tripCents: 1000 }
    expect(keptOnCancelOf({ rule: "cover_trip", ...failed })).toBe(1000)
    expect(keptOnCancelOf({ rule: "keep", ...failed })).toBe(3800)
    expect(keptOnCancelOf({ rule: "refund_all", ...failed })).toBe(0)
    expect(keptOnCancelOf({ rule: "keep", ...failed, refundAll: true })).toBe(0)
    // Sin cargo del viaje (lo pone la tienda), cubrir el viaje es devolver todo.
    expect(keptOnCancelOf({ rule: "cover_trip", ...failed, tripCents: 0 })).toBe(0)
    // Anulado por otra cosa: se devuelve todo.
    expect(keptOnCancelOf({ rule: "keep", ...failed, failed: false })).toBe(0)
  })

  it("la captura es una foto o un PDF, por sus primeros bytes", () => {
    expect(receiptTypeOf(PNG)).toBe("image/png")
    expect(receiptTypeOf(PDF)).toBe("application/pdf")
    expect(receiptTypeOf(new Uint8Array([1, 2, 3, 4, 5, 6]))).toBeNull()
  })

  it("la página ve los datos de la factura tapados, nunca enteros", () => {
    expect(
      maskedInvoiceOf({
        taxId: "20123456786",
        legalName: "Comercial Ejemplo SAC",
        taxAddress: "Av. Ejemplo 123, Surco",
        email: "julia@ejemplo.pe",
      }),
    ).toEqual({
      taxId: "20•••••••86",
      legalName: "Come•••••••••••••••••",
      taxAddress: "Av. Ej••••••••••••••••",
      email: "j••••@ejemplo.pe",
    })
  })
})

/* ------------------------------------------------------------- pagado y anulado (dinero) */

describe("pedido pagado y anulado", () => {
  it("pregunta cómo se devuelve, lo anota, cuadra y le deja el aviso a la clienta", async () => {
    const made = await create({ customerName: "Julia Ramos" })
    await receipt(made.id, made.totalCents)
    await confirmAll(made.id)
    const preview = await call("rosa", "POST", `${base}/orders/${made.id}/cancel/preview`, {
      methodName: "Yape",
    })
    expect(preview.json).toMatchObject({
      paidCents: 13900,
      keptCents: 0,
      refundCents: 13900,
      refundingCents: 0,
    })
    expect(preview.json.notice).toMatch(/Te devolvimos S\/\s139 por Yape/)
    const cancelled = await call("rosa", "POST", `${base}/orders/${made.id}/cancel`, {
      reason: "Ya no lo quiere",
      refund: { methodId: ids.yape },
    })
    expect(cancelled.status).toBe(200)
    const o = cancelled.json.order
    expect(o.state).toBe("cancelled")
    expect(o.balance).toMatchObject({ overCents: 0, refundedCents: 13900, dueCents: 0 })
    const notice = (o.events as Json[]).findLast(
      (e) => e.action === "notice" && e.detail.kind === "cancelled",
    )!
    expect(notice.detail.text).toMatch(/fue anulado\. .*Te devolvimos S\/\s139 por Yape\./)
    expect(notice.detail.sent).toBe(false)
    expect((await toDo("rosa")).some((t) => t.orderId === made.id)).toBe(false)
  })

  it("si lo devuelve después, queda «Falta devolver» en «Te toca» y se anota en el anulado", async () => {
    const made = await create({ customerName: "Rocío Díaz" })
    await receipt(made.id, made.totalCents)
    await confirmAll(made.id)
    await call("rosa", "POST", `${base}/orders/${made.id}/cancel`, { reason: "Se equivocó" })
    const o = await detail(made.id, "rosa")
    expect(o.balance.overCents).toBe(13900)
    const line = (await toDo("rosa")).find((t) => t.orderId === made.id)
    expect(line).toMatchObject({ kind: "refund_due", cents: 13900, cancelled: true })
    // Ventas también confirma pagos: lo ve. Lo anota con su medio.
    const refunded = await call("lucia", "POST", `${base}/orders/${made.id}/return`, {
      amountCents: 13900,
      methodId: ids.yape,
      notify: true,
    })
    expect(refunded.status).toBe(200)
    expect(refunded.json.order.balance.overCents).toBe(0)
    expect((await toDo("rosa")).some((t) => t.orderId === made.id)).toBe(false)
    // Reportes: lo cobrado y lo devuelto se anulan entre sí.
    const report = (await call("rosa", "GET", `${base}/reports`)).json
    expect(report.sold.refundedCents).toBeGreaterThanOrEqual(13900)
  })

  it("no se devuelve más de lo que se pagó", async () => {
    const made = await create({ customerName: "Inés Paz" })
    await receipt(made.id, made.totalCents)
    await confirmAll(made.id)
    // Ventas confirma pagos: anula lo pagado. Lo que no puede es devolver más de lo que sobra.
    const over = await call("lucia", "POST", `${base}/orders/${made.id}/cancel`, {
      reason: "Pidió anular",
    })
    expect(over.status).toBe(200)
    const tooMuch = await call("lucia", "POST", `${base}/orders/${made.id}/return`, {
      amountCents: 20000,
      methodId: ids.yape,
    })
    expect(tooMuch.status).toBe(400)
  })
})

/* -------------------------------------------------------------- lo que sobra (dinero) */

describe("pago doble o de más", () => {
  it("va a «Te toca» para devolver y nunca queda como saldo a favor", async () => {
    const made = await create({ customerName: "Paola Lino" })
    await receipt(made.id, 5000, "op-1")
    await confirmAll(made.id)
    await receipt(made.id, 8900, "op-2")
    // Un segundo Yape por todo (ya no se puede: falta solo lo que queda). Se anota a mano el doble.
    await confirmAll(made.id)
    await db.ownerDb.execute(sql`
      insert into order_payment (store_id, order_id, kind, status, amount_cents, method_name,
        method_type, created_by, reviewed_by, reviewed_at)
      values (${storeId}, ${made.id}, 'proof', 'confirmed', 13900, 'Yape', '68', 'u-lucia',
        'u-lucia', now())`)
    const o = await detail(made.id, "rosa")
    expect(o.balance.overCents).toBe(13900)
    expect((await toDo("rosa")).find((t) => t.orderId === made.id)).toMatchObject({
      kind: "refund_due",
      cents: 13900,
      cancelled: false,
    })
    const credits = await db.ownerDb.execute(
      sql`select count(*)::int as n from customer_credit where order_id = ${made.id}`,
    )
    expect(Number((credits[0] as Json).n)).toBe(0)
  })
})

/* ------------------------------------------------------------------- el adelanto */

describe("el adelanto", () => {
  it("un porcentaje se pide al anotar, y la regla de qué pasa con él se guarda", async () => {
    const saved = await policy({ advance: "percent", advancePercent: 20, advanceOnFailure: "keep" })
    expect(saved.status).toBe(200)
    expect(saved.json.policy).toMatchObject({ advance: "percent", advancePercent: 20 })
    const missing = await policy({ advance: "percent", advancePercent: null })
    expect(missing.status).toBe(400)
    await policy({ advance: "percent", advancePercent: 20, advanceOnFailure: "keep" })
    const made = await create({ customerName: "Mia Soto", paymentMethodId: ids.efectivo })
    expect(made).toMatchObject({ state: "to_pay", advanceCents: 2800 })
  })

  it("si no lo quiso y se anula: con «quedárselo» la tienda se queda el adelanto y devuelve el resto", async () => {
    await policy({ advance: "percent", advancePercent: 20, advanceOnFailure: "keep" })
    const made = await create({ customerName: "Vera Gil", paymentMethodId: ids.efectivo })
    await receipt(made.id, made.advanceCents)
    await confirmAll(made.id)
    await call("lucia", "POST", `${base}/orders/${made.id}/courier`, { courier: { name: "Jhon" } })
    expect((await call("lucia", "POST", `${base}/orders/${made.id}/shipped`, {})).status).toBe(200)
    await call("lucia", "POST", `${base}/orders/${made.id}/not-delivered`, { motive: "no_quiso" })
    const preview = (await call("rosa", "POST", `${base}/orders/${made.id}/cancel/preview`, {}))
      .json
    expect(preview).toMatchObject({
      paidCents: 2800,
      keptCents: 2800,
      ruleKeptCents: 2800,
      refundCents: 0,
      rule: "keep",
    })
    // «Devolverle todo esta vez».
    const all = (
      await call("rosa", "POST", `${base}/orders/${made.id}/cancel/preview`, { refundAll: true })
    ).json
    expect(all).toMatchObject({ keptCents: 0, refundCents: 2800 })
    const done = await call("rosa", "POST", `${base}/orders/${made.id}/cancel`, {
      reason: "No lo quiso recibir",
    })
    expect(done.json.order).toMatchObject({ state: "cancelled", keptCents: 2800 })
    expect(done.json.order.balance.overCents).toBe(0)
  })

  it("con «cubrir el viaje» se queda el cargo del viaje y falta devolver el resto", async () => {
    // Quién paga el viaje es de Entregas: la clienta.
    await db.ownerDb.update(store).set({ failedTrip: "customer" }).where(eq(store.id, storeId))
    await call("rosa", "PUT", `${base}/on-delivery-policy`, {
      enabled: true,
      maxCents: null,
      advance: "percent",
      advancePercent: 20,
      advanceOnFailure: "cover_trip",
      onlyReturning: false,
    })
    const made = await create({ customerName: "Noa Paz", paymentMethodId: ids.efectivo })
    await receipt(made.id, made.advanceCents)
    await confirmAll(made.id)
    await call("lucia", "POST", `${base}/orders/${made.id}/courier`, { courier: { name: "Jhon" } })
    await call("lucia", "POST", `${base}/orders/${made.id}/shipped`, {})
    await call("lucia", "POST", `${base}/orders/${made.id}/not-delivered`, { motive: "no_quiso" })
    const preview = (await call("rosa", "POST", `${base}/orders/${made.id}/cancel/preview`, {}))
      .json
    expect(preview).toMatchObject({ paidCents: 2800, keptCents: 1000, refundCents: 1800 })
    const done = await call("rosa", "POST", `${base}/orders/${made.id}/cancel`, {
      reason: "No lo quiso recibir",
    })
    expect(done.json.order.balance.overCents).toBe(1800)
    await policy()
  })
})

/* ------------------------------------------------------------ el stock separado */

describe("el stock separado", () => {
  it("el pedido al recibir sin adelanto separa lo suyo hasta que sale", async () => {
    await policy()
    const made = await create({ customerName: "Liz Aro", paymentMethodId: ids.efectivo })
    expect(made.state).toBe("to_ship")
    const held = await heldIn(db.ownerDb, storeId, new Date(), { variantIds: [ids.t38] })
    const before = held.get(ids.t38) ?? 0
    expect(before).toBeGreaterThanOrEqual(1)
    await call("lucia", "POST", `${base}/orders/${made.id}/courier`, { courier: { name: "Jhon" } })
    await call("lucia", "POST", `${base}/orders/${made.id}/shipped`, {})
    const after = await heldIn(db.ownerDb, storeId, new Date(), { variantIds: [ids.t38] })
    expect(after.get(ids.t38) ?? 0).toBe(before - 1)
  })

  it("«Cambiar» no alarga lo separado y no cambia a una talla que no está libre", async () => {
    const made = await create({ customerName: "Ada Ruiz" })
    const held = (await detail(made.id)).heldUntil
    const change = (lines: Json[]) =>
      call("lucia", "POST", `${base}/orders/${made.id}/change`, {
        lines,
        deliveryMethodId: ids.reparto,
        district: MIRAFLORES,
        address: "Av. Larco 1200, Miraflores",
        deliverOn: today,
      })
    const none = await change([{ variantId: ids.t40, quantity: 1 }])
    expect(none.status).toBe(409)
    expect(none.json.error.message).toMatch(/el pedido sigue como estaba/)
    const ok = await change([{ variantId: ids.t39, quantity: 1 }])
    expect(ok.status).toBe(200)
    expect((await detail(made.id)).heldUntil).toBe(held)
    // La única 39 quedó separada para Ada: otra clienta no la consigue.
    const other = await create({ customerName: "Eva Lin" })
    const taken = await call("lucia", "POST", `${base}/orders/${other.id}/change`, {
      lines: [{ variantId: ids.t39, quantity: 1 }],
      deliveryMethodId: ids.reparto,
      district: MIRAFLORES,
      address: "Av. Larco 1200, Miraflores",
      deliverOn: today,
    })
    expect(taken.status).toBe(409)
  })

  it("por agencia no se marca «Enviado» si falta plata", async () => {
    const made = await create({
      customerName: "Sofía Trujillo",
      deliveryMethodId: ids.agencia,
      district: undefined,
      address: "Trujillo",
    })
    await db.ownerDb.update(saleOrder).set({ state: "to_ship" }).where(eq(saleOrder.id, made.id))
    const blocked = await call("lucia", "POST", `${base}/orders/${made.id}/shipped`, {
      agency: "Shalom",
    })
    expect(blocked.status).toBe(409)
    expect(blocked.json.error.code).toBe("NOT_PAID")
    expect(blocked.json.error.message).toMatch(/falta S\/\s/)
  })
})

/* ---------------------------------------------- la captura: recordatorio, página, repetida */

describe("la captura", () => {
  it("sin revisar a los 30 minutos se recuerda una vez a quien confirma, y nunca se anula sola", async () => {
    const made = await create({ customerName: "Gina Rey" })
    await receipt(made.id, made.totalCents)
    const later = new Date(Date.now() + PROOF_WAIT_MS + 60_000)
    expect(await remindProofsIn(db.ownerDb, storeId, new Date())).toBe(0)
    expect(await remindProofsIn(db.ownerDb, storeId, later)).toBeGreaterThanOrEqual(1)
    expect(await remindProofsIn(db.ownerDb, storeId, later)).toBe(0)
    const o = await detail(made.id)
    const waiting = (o.events as Json[]).filter((e) => e.action === "proof_waiting")
    expect(waiting).toHaveLength(1)
    expect(o.state).toBe("to_confirm")
    const push = orderPush(
      {
        seq: 1,
        action: "proof_waiting",
        actorUserId: "sistema:gestoria",
        detail: waiting[0].detail,
        orderId: made.id,
        code: made.number,
        customerName: "Gina Rey",
        totalCents: made.totalCents,
        state: "to_confirm",
      },
      "PEN",
    )
    expect(push).toMatchObject({
      kind: "payments",
      title: "La captura de Gina Rey espera hace 30 minutos",
    })
  })

  it("la clienta la sube desde la página, como foto o PDF, y queda por confirmar", async () => {
    const made = await create({ customerName: "Kira Paz" })
    pageLinks.set("enlace-kira", { storeId, orderId: made.id })
    const missing = await app.request(`${SERVER}/public/stores/calzados/orders/no-existe/proofs`, {
      method: "POST",
      body: new FormData(),
    })
    expect(missing.status).toBe(404)
    const body = new FormData()
    body.set("captura", new Blob([PDF], { type: "application/pdf" }))
    const sent = await app.request(`${SERVER}/public/stores/calzados/orders/enlace-kira/proofs`, {
      method: "POST",
      body,
    })
    expect(sent.status).toBe(200)
    const json = (await sent.json()) as Json
    expect(json.amountCents).toBe(made.totalCents)
    expect(json.proofs).toEqual([
      expect.objectContaining({ status: "in_review", looksLess: false }),
    ])
    expect(JSON.stringify(json)).not.toMatch(/operation|readCents|repeated/)
    const o = await detail(made.id)
    expect(o.state).toBe("to_confirm")
    expect(o.payments[0]).toMatchObject({ status: "to_confirm", hasPhoto: true })
    // Ya espera a una persona: otra captura no se anota encima.
    await expect(addPageProof(db.ownerDb, files, storeId, made.id, {}, PNG)).rejects.toMatchObject({
      code: "NOTHING_DUE",
    })
    const seen = await db.ownerDb.transaction((tx) => pageProofsIn(tx as never, storeId, made.id))
    expect(seen).toHaveLength(1)
  })

  it("una captura repetida pide un segundo sí, diciendo en qué pedido se usó", async () => {
    const first = await create({ customerName: "Rut Lara" })
    await receipt(first.id, first.totalCents, "OP-777")
    await confirmAll(first.id)
    const second = await create({ customerName: "Rut Lara" })
    await receipt(second.id, second.totalCents, "OP-777")
    const [payment] = (await detail(second.id)).payments as Json[]
    const once = await call(
      "lucia",
      "POST",
      `${base}/orders/${second.id}/payments/${payment.id}/review`,
      {
        decision: "confirm",
      },
    )
    expect(once.status).toBe(409)
    expect(once.json.error.code).toBe("REPEATED_RECEIPT")
    expect(once.json.error.message).toContain((await detail(first.id)).number)
    const twice = await call(
      "lucia",
      "POST",
      `${base}/orders/${second.id}/payments/${payment.id}/review`,
      {
        decision: "confirm",
        confirmRepeated: true,
      },
    )
    expect(twice.status).toBe(200)
  })
})

/* ------------------------------------------------------------------------- la factura */

describe("la factura", () => {
  it("«Doy factura» no se enciende sin RUC ni en Nuevo RUS, y se apaga al pasar a Nuevo RUS", async () => {
    const off = await call("rosa", "PATCH", `${base}/details`, { issuesInvoices: true })
    expect(off.status).toBe(400)
    expect(off.json.error.message).toBe("Para dar factura necesitas RUC.")
    const rus = await call("rosa", "PATCH", `${base}/details`, {
      taxRegime: "rus",
      taxId: "10123456781",
      issuesInvoices: true,
    })
    expect(rus.status).toBe(400)
    const on = await call("rosa", "PATCH", `${base}/details`, {
      taxRegime: "rer",
      taxId: "20100047218",
      issuesInvoices: true,
    })
    expect(on.status).toBe(200)
    expect((await call("rosa", "GET", `${base}/details`)).json.details.tax).toMatchObject({
      issuesInvoices: true,
      invoiceBlock: null,
    })
    await call("rosa", "PATCH", `${base}/details`, { taxRegime: "no_ruc" })
    expect((await call("rosa", "GET", `${base}/details`)).json.details.tax.issuesInvoices).toBe(
      false,
    )
    await call("rosa", "PATCH", `${base}/details`, {
      taxRegime: "rer",
      taxId: "20100047218",
      issuesInvoices: true,
    })
  })

  it("pide sus datos con el RUC revisado; pagado sale «Falta facturar»; se emite con el PDF", async () => {
    const made = await create({ customerName: "Julia Factura" })
    const bad = await call("lucia", "PUT", `${base}/orders/${made.id}/invoice`, {
      taxId: "20123456789",
      legalName: "Comercial Ejemplo SAC",
      taxAddress: "Av. Ejemplo 123, Surco",
      email: "julia@ejemplo.pe",
    })
    expect(bad.status).toBe(400)
    expect(bad.json.error.fields.taxId).toMatch(/última cifra/)
    const ok = await call("lucia", "PUT", `${base}/orders/${made.id}/invoice`, {
      taxId: "20123456786",
      legalName: "Comercial Ejemplo SAC",
      taxAddress: "Av. Ejemplo 123, Surco",
      email: "julia@ejemplo.pe",
    })
    expect(ok.status).toBe(200)
    expect(ok.json.order.invoice).toMatchObject({ status: "pending", taxId: "20123456786" })
    // Sin pagar no se factura ni sale en «Te toca».
    expect((await toDo()).some((t) => t.kind === "invoice" && t.orderId === made.id)).toBe(false)
    const early = await form("lucia", `${base}/orders/${made.id}/invoice/issue`, {})
    expect(early.status).toBe(409)
    await receipt(made.id, made.totalCents)
    await confirmAll(made.id)
    expect((await toDo()).find((t) => t.kind === "invoice" && t.orderId === made.id)).toMatchObject(
      { totalCents: made.totalCents },
    )
    const issued = await form("lucia", `${base}/orders/${made.id}/invoice/issue`, {
      pdf: new Blob([PDF], { type: "application/pdf" }),
    })
    expect(issued.status).toBe(200)
    expect(issued.json.order.invoice).toMatchObject({ status: "issued", hasPdf: true })
    expect(
      (issued.json.order.events as Json[]).some(
        (e) => e.action === "notice" && e.detail.kind === "invoice",
      ),
    ).toBe(true)
    const pdf = await app.request(`${SERVER}${base}/orders/${made.id}/invoice/pdf`, {
      headers: { origin: WEB, authorization: `Bearer ${await tokenFor("lucia")}` },
    })
    expect(pdf.status).toBe(200)
    expect(pdf.headers.get("content-type")).toBe("application/pdf")
    const linkName = "calzados-factura"
    await db.ownerDb.insert(storeLink).values({ name: linkName, storeId, createdBy: "u-rosa" })
    const link = await db.ownerDb.transaction((tx) =>
      storefrontOrderUrl(tx as unknown as Db, storeId, made.id, randomBytes(32)),
    )
    const token = new URL(link).pathname.split("/").at(-1)
    const pagePath = `/public/stores/${linkName}/orders/${token}`
    const page = await app.request(`${SERVER}${pagePath}`)
    expect(page.status).toBe(200)
    expect(await page.json()).toMatchObject({
      invoice: { requested: { issued: true, hasPdf: true } },
    })
    const publicPdf = await app.request(`${SERVER}${pagePath}/invoice/pdf`)
    expect(publicPdf.status).toBe(200)
    expect(publicPdf.headers.get("cache-control")).toBe("private, no-store")
    expect(new Uint8Array(await publicPdf.arrayBuffer())).toEqual(PDF)
    const wrongStore = await app.request(
      `${SERVER}/public/stores/otra-tienda/orders/${token}/invoice/pdf`,
    )
    expect(wrongStore.status).toBe(404)
    const again = await call("lucia", "PUT", `${base}/orders/${made.id}/invoice`, {
      email: "x@y.pe",
    })
    expect(again.json.error.code).toBe("INVOICE_ISSUED")
  })

  it("lo vacío se conserva de su última factura en esta tienda, y otra tienda no la ve", async () => {
    const first = await create({ customerName: "Clienta Repite" })
    const customerId = (await detail(first.id)).customerId as string
    await call("lucia", "PUT", `${base}/orders/${first.id}/invoice`, {
      taxId: "20123456786",
      legalName: "Comercial Ejemplo SAC",
      taxAddress: "Av. Ejemplo 123, Surco",
      email: "julia@ejemplo.pe",
    })
    const second = await create({ customerName: "Clienta Repite", customerId })
    const kept = await call("lucia", "PUT", `${base}/orders/${second.id}/invoice`, {})
    expect(kept.status).toBe(200)
    expect(kept.json.order.invoice).toMatchObject({
      taxId: "20123456786",
      legalName: "Comercial Ejemplo SAC",
    })
    // Otra tienda: ni la ve ni la toca.
    const rows = await withPerson(
      db.appDb,
      { userId: "u-ana", email: "ana@hoja.test", storeId: otherStore },
      (tx) => tx.select().from(orderInvoice),
    )
    expect(rows).toEqual([])
    // Sofi no escribe facturas.
    await expect(
      withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
        tx.insert(orderInvoice).values({
          orderId: second.id,
          storeId,
          taxId: "20123456786",
          legalName: "X",
          taxAddress: "Y",
          email: "a@b.pe",
          requestedBy: SOFI_ACTOR,
        }),
      ),
    ).rejects.toThrow()
    // Volver a boleta.
    const dropped = await call("lucia", "DELETE", `${base}/orders/${second.id}/invoice`)
    expect(dropped.json.order.invoice).toBeNull()
    const events = await db.ownerDb
      .select()
      .from(orderEvent)
      .where(eq(orderEvent.orderId, second.id))
    expect(events.filter((e) => e.action === "invoice").map((e) => e.detail.step)).toEqual([
      "requested",
      "dropped",
    ])
  })

  it("el primer comprobante real rechazado devuelve la tienda a prueba", async () => {
    const enabledSince = new Date()
    const older = await create({ customerName: "Pedido de prueba fiscal" })
    await receipt(older.id, older.totalCents)
    await confirmAll(older.id)
    const liveSince = new Date(Date.now() + 1)
    const key = randomBytes(32)
    await db.ownerDb.insert(taxConnection).values({
      storeId,
      companyId: "co_prueba",
      enabledSince,
      liveSince,
      testToken: sealSecret(key, storeId, "ck_test_ejemplo"),
      liveToken: sealSecret(key, storeId, "ck_live_ejemplo"),
    })
    const ownerSettings = await call("rosa", "GET", `${base}/settings/tax`)
    expect(ownerSettings.status).toBe(200)
    expect(ownerSettings.json).not.toHaveProperty("liveToken")
    expect(ownerSettings.json).not.toHaveProperty("testToken")
    expect((await call("lucia", "GET", `${base}/settings/tax`)).status).toBe(403)
    const first = await create({ customerName: "Primera venta real" })
    await receipt(first.id, first.totalCents)
    await confirmAll(first.id)
    const second = await create({ customerName: "Segunda venta real" })
    await receipt(second.id, second.totalCents)
    await confirmAll(second.id)
    await queuePaidSales(db.ownerDb)
    const [baseline] = await db.ownerDb
      .select()
      .from(taxDocument)
      .where(eq(taxDocument.orderId, older.id))
    expect(baseline?.live).toBe(false)
    const [firstId, duplicate] = await Promise.all([
      queueSale(db.ownerDb, storeId, first.id),
      queueSale(db.ownerDb, storeId, first.id).catch(() => null),
    ])
    expect(firstId ?? duplicate).toBeTruthy()
    await expect(queueSale(db.ownerDb, storeId, second.id)).rejects.toThrow()
    const resets: string[] = []
    const deps = {
      key,
      test: {},
      live: {
        backToTest: async (id: string) => {
          resets.push(id)
        },
      },
    } as TaxDeps
    const sent: string[] = []
    await runTaxDocuments(db.ownerDb, deps, null, (token) => ({
      issue: async (_kind, payload, operationKey) => {
        sent.push(operationKey)
        const live = token.startsWith("ck_live")
        const items = (payload as { items: { unit_price: string; quantity: number }[] }).items
        const total = items.reduce((sum, item) => sum + Number(item.unit_price) * item.quantity, 0)
        return {
          id: operationKey,
          livemode: live,
          status: live ? "rejected" : "accepted",
          full_number: "B001-1",
          total: total.toFixed(2),
          issue_date: today,
          sunat: live
            ? { code: "0001", description: "Revisa el usuario SOL.", simulated: false }
            : null,
          void: null,
        }
      },
      fetch: async () => {
        throw new Error("No se esperaba consultar")
      },
      void: async () => {
        throw new Error("No se esperaba dar de baja")
      },
      pdf: async () => {
        throw new Error("No se esperaba descargar")
      },
      archive: async () => {
        throw new Error("No se esperaba descargar la constancia")
      },
      email: async () => {
        throw new Error("No se esperaba encolar un correo")
      },
    }))
    expect(sent).toHaveLength(2)
    expect(sent).toContain(`gestoria-${baseline?.id}`)
    const [connection] = await db.ownerDb
      .select()
      .from(taxConnection)
      .where(eq(taxConnection.storeId, storeId))
    expect(connection).toMatchObject({
      liveSince: null,
      liveToken: null,
      firstLiveAccepted: false,
      resetPending: true,
    })
    expect(connection?.problem).toContain("Revisa el usuario SOL")
    await expect(
      queueSale(db.ownerDb, storeId, first.id, false, { retryRejected: true }),
    ).rejects.toThrow("corresponde a un pedido nuevo")
    await runTaxResets(db.ownerDb, deps)
    await runTaxResets(db.ownerDb, deps)
    expect(resets).toEqual(["co_prueba"])
    await queueSale(db.ownerDb, storeId, second.id)
    const [after] = await db.ownerDb
      .select()
      .from(taxDocument)
      .where(eq(taxDocument.orderId, second.id))
    expect(after?.live).toBe(false)
    await expect(db.appDb.select().from(taxConnection)).rejects.toThrow()
  })

  it("una nota de crédito aceptada deja sin efecto el comprobante y queda en su historia", async () => {
    await db.ownerDb.delete(taxDocument).where(eq(taxDocument.storeId, storeId))
    const key = randomBytes(32)
    await db.ownerDb
      .update(taxConnection)
      .set({
        liveSince: new Date(Date.now() - 1_000),
        firstLiveAccepted: true,
        liveToken: sealSecret(key, storeId, "ck_live_ejemplo"),
      })
      .where(eq(taxConnection.storeId, storeId))
    const order = await create({ customerName: "Clienta con nota de crédito" })
    await receipt(order.id, order.totalCents)
    await confirmAll(order.id)
    const id = await queueSale(db.ownerDb, storeId, order.id)
    expect(id).toBeTruthy()
    const issued: Array<{ kind: string; payload: object }> = []
    const deps = { key, test: {}, live: null } as TaxDeps
    const fake = () => ({
      issue: async (kind: string, payload: object, operationKey: string) => {
        issued.push({ kind, payload })
        const items = (payload as { items: { unit_price: string; quantity: number }[] }).items
        const total = items.reduce((sum, item) => sum + Number(item.unit_price) * item.quantity, 0)
        return {
          id: operationKey,
          livemode: true,
          status: "accepted" as const,
          full_number: kind === "credit_note" ? "BC01-2" : "B001-1",
          total: total.toFixed(2),
          issue_date: today,
          sunat: { code: "0", description: "Aceptado en el simulador.", simulated: false },
          void: null,
        }
      },
      fetch: async () => {
        throw new Error("No se esperaba consultar")
      },
      void: async () => {
        throw new Error("No se esperaba dar de baja")
      },
      pdf: async () => PDF,
      archive: async () => PDF,
      email: async () => {
        throw new Error("Una boleta anónima no tiene correo")
      },
    })
    await runTaxDocuments(db.ownerDb, deps, files, fake)
    await expect(
      queueCorrection(db.ownerDb, storeId, order.id, { kind: "void", reason: "Devolución" }),
    ).rejects.toThrow("Corresponde una nota")
    const note = await queueCorrection(db.ownerDb, storeId, order.id, {
      kind: "credit_note",
      reason: "Devolución",
    })
    await expect(
      queueCorrection(db.ownerDb, storeId, order.id, { kind: "credit_note", reason: "Devolución" }),
    ).rejects.toThrow("Ya hay una corrección")
    await runTaxDocuments(db.ownerDb, deps, files, fake)
    expect(issued[1]).toMatchObject({
      kind: "credit_note",
      payload: {
        series: "BC01",
        reason_code: "01",
        affected_document: { series: "B001", number: 1 },
      },
    })
    const rows = await db.ownerDb
      .select()
      .from(taxDocument)
      .where(eq(taxDocument.orderId, order.id))
    expect(rows.find((doc) => doc.id === id)).toMatchObject({ state: "voided" })
    expect(rows.find((doc) => doc.id === note)).toMatchObject({ state: "accepted", parentId: id })

    const another = await create({
      customerName: "Clienta con devolución parcial",
      lines: [{ variantId: ids.t38, quantity: 2 }],
    })
    await receipt(another.id, another.totalCents)
    await confirmAll(another.id)
    const original = await queueSale(db.ownerDb, storeId, another.id)
    await runTaxDocuments(db.ownerDb, deps, files, fake)
    const part = {
      kind: "credit_note" as const,
      reason: "Devolución de un par",
      items: [{ index: 0, quantity: 1 }],
    }
    const partial = await queueCorrection(db.ownerDb, storeId, another.id, part)
    await runTaxDocuments(db.ownerDb, deps, files, fake)
    const partialRows = await db.ownerDb
      .select()
      .from(taxDocument)
      .where(eq(taxDocument.orderId, another.id))
    expect(partialRows.find((doc) => doc.id === original)?.state).toBe("accepted")
    expect(partialRows.find((doc) => doc.id === partial)).toMatchObject({
      state: "accepted",
      adjustment: part.items,
      payload: { reason_code: "07" },
    })
    await expect(
      queueCorrection(db.ownerDb, storeId, another.id, {
        ...part,
        items: [{ index: 0, quantity: 2 }],
      }),
    ).rejects.toThrow("La cantidad supera")
  })
})
