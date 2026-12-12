/**
 * La búsqueda de la Bandeja (tablero 5, decisión 9) contra una base real: sin tildes ni mayúsculas,
 * por teléfono, por número de pedido y por producto, en las tres pestañas, y solo de la tienda.
 */
import { randomUUID } from "node:crypto"
import {
  conversation,
  conversationMessage,
  orderPayment,
  saleOrder,
  saleOrderLine,
  store,
  storeMember,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { eq } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createApp } from "./app.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const SERVER = "https://servidor.gestoria.test"
const storeId = randomUUID()
const otherStore = randomUUID()
const base = `/api/stores/${storeId}`

let db: TestDb
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"]
let app: ReturnType<typeof createApp>
// biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
type Json = Record<string, any>
const chatIds: Record<string, string> = {}
let carlaOrder = ""

async function get(userId: string, path: string, body?: unknown) {
  const iat = Math.floor(Date.now() / 1000)
  const token = await new SignJWT({
    email: `${userId}@test.test`,
    emailVerified: true,
    name: userId,
    image: null,
  })
    .setProtectedHeader({ alg: "EdDSA", kid: "k1" })
    .setSubject(userId)
    .setIssuer(ACCOUNT)
    .setAudience("gestoria")
    .setIssuedAt(iat)
    .setExpirationTime(iat + 900)
    .sign(privateKey)
  const response = await app.request(`${SERVER}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: {
      origin: WEB,
      authorization: `Bearer ${token}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  return { status: response.status, json: (await response.json()) as Json }
}

const search = async (q: string, store = base) => {
  const { json } = await get("u-rosa", `${store}/inbox?q=${encodeURIComponent(q)}`)
  return {
    names: (json.chats as Json[]).map((c) => c.name as string).sort(),
    found: json.found as Json | null,
  }
}

async function chat(
  name: string,
  over: Partial<typeof conversation.$inferInsert> = {},
  text = "Hola",
  inStore = storeId,
) {
  const [row] = await db.ownerDb
    .insert(conversation)
    .values({
      storeId: inStore,
      channel: "whatsapp",
      customerName: name,
      createdBy: "canal",
      ...over,
    })
    .returning({ id: conversation.id })
  await db.ownerDb.insert(conversationMessage).values({
    storeId: inStore,
    conversationId: row!.id,
    author: "customer",
    text,
    actorUserId: "canal",
  })
  chatIds[name] = row!.id
  return row!.id
}

beforeAll(async () => {
  db = await startTestDb()
  const pair = await generateKeyPair("EdDSA", { crv: "Ed25519" })
  privateKey = pair.privateKey
  const jwk = { ...(await exportJWK(pair.publicKey)), alg: "EdDSA", kid: "k1" }
  app = createApp({
    appDb: db.appDb,
    ownerDb: db.ownerDb,
    account: { url: ACCOUNT, eventsSecret: "", keys: createLocalJWKSet({ keys: [jwk] }) },
    webURL: WEB,
  })
  await get("u-rosa", "/api/me")
  await get("u-ajena", "/api/me")
  await db.ownerDb.insert(store).values([
    {
      id: storeId,
      name: "Calzados Rosa",
      currency: "PEN",
      country: "PE",
      orderPrefix: "CR",
      createdBy: "u-rosa",
    },
    { id: otherStore, name: "Otra tienda", currency: "PEN", createdBy: "u-ajena" },
  ])
  await db.ownerDb.insert(storeMember).values([
    { storeId, userId: "u-rosa", role: "owner" },
    { storeId: otherStore, userId: "u-ajena", role: "owner" },
  ])
  await chat("Rocío Paredes", {}, "Quiero unas zapatillas")
  await chat("Carla Mendoza", { handler: "person" }, "¿Hay talla 38?")
  await chat("Lucía Soto", { handler: "person", closedAt: new Date() }, "Gracias, llegó bien")
  await chat("Rocío de otra tienda", {}, "Hola", otherStore)
  // Un pedido de Carla (CR-0047) con un producto y su teléfono; Lucía escribe desde un número.
  const made = await get("u-rosa", `${base}/products`, {
    name: "Zapatilla urbana",
    listPriceCents: 12900,
    options: [{ name: "Talla", values: ["38"] }],
  })
  const product = (await get("u-rosa", `${base}/products/${made.json.product.id}`)).json.product
  const variantId = product.variants[0].id as string
  const [order] = await db.ownerDb
    .insert(saleOrder)
    .values({
      storeId,
      number: 47,
      numberPrefix: "CR",
      state: "to_pay",
      channel: "whatsapp",
      conversationId: chatIds["Carla Mendoza"],
      customerName: "Carla Mendoza",
      customerPhone: "+51 987 654 321",
      deliveryName: "Reparto",
      deliveryType: "DeliveryModeOwnFleet",
      deliveryListCents: 0,
      deliveryCents: 0,
      paymentName: "Yape",
      paymentCollection: "proof",
      itemsAutoCents: 12900,
      subtotalCents: 12900,
      totalCents: 12900,
      createdBy: "u-rosa",
    })
    .returning({ id: saleOrder.id })
  carlaOrder = order!.id
  await db.ownerDb.insert(saleOrderLine).values({
    storeId,
    orderId: order!.id,
    position: 0,
    productId: made.json.product.id,
    variantId,
    productName: "Zapatilla urbana",
    variantName: "38",
    sku: "ZU-38",
    quantity: 1,
    listUnitCents: 12900,
    autoUnitCents: 12900,
    floorUnitCents: 12900,
    unitCents: 12900,
  })
  await db.ownerDb
    .update(conversation)
    .set({ externalThreadId: "51911222333" })
    .where(eq(conversation.id, chatIds["Lucía Soto"]!))
}, 120_000)

afterAll(async () => {
  await db?.stop()
})

describe("búsqueda de la Bandeja", () => {
  it("no distingue tildes ni mayúsculas", async () => {
    expect((await search("rocio")).names).toEqual(["Rocío Paredes"])
    expect((await search("LUCIA")).names).toEqual(["Lucía Soto"])
    expect((await search("rocío")).names).toEqual(["Rocío Paredes"])
  })

  it("busca en lo que escribió y cuenta lo hallado en cada pestaña", async () => {
    const { names, found } = await search("TALLA")
    expect(names).toEqual(["Carla Mendoza"])
    expect(found).toEqual({ waiting: 1, sofi: 0, closed: 0 })
    const closed = await search("llegó")
    expect(closed.found).toEqual({ waiting: 0, sofi: 0, closed: 1 })
    const all = await search("a")
    expect(all.found).toEqual({ waiting: 1, sofi: 1, closed: 1 })
  })

  it("busca por teléfono, con o sin +51 y espacios", async () => {
    for (const q of ["987654321", "+51 987 654 321", "51987654321", "654 321"])
      expect((await search(q)).names).toEqual(["Carla Mendoza"])
    expect((await search("911222333")).names).toEqual(["Lucía Soto"])
    expect((await search("999888777")).names).toEqual([])
  })

  it("busca por número de pedido y por producto", async () => {
    expect((await search("CR-0047")).names).toEqual(["Carla Mendoza"])
    expect((await search("cr-0048")).names).toEqual([])
    expect((await search("zapatilla URBANA")).names).toEqual(["Carla Mendoza"])
  })

  it("no ve chats de otra tienda y sin búsqueda no hay conteos", async () => {
    expect((await search("rocio")).names).not.toContain("Rocío de otra tienda")
    expect((await get("u-rosa", `/api/stores/${otherStore}/inbox?q=rocio`)).status).toBe(404)
    expect((await get("u-ajena", `${base}/inbox?q=rocio`)).status).toBe(404)
    const plain = await get("u-rosa", `${base}/inbox`)
    expect(plain.json.found).toBeNull()
    expect(plain.json.chats).toHaveLength(3)
  })

  it("la fila dice cuánto pagó la clienta y espera que alguien lo confirme", async () => {
    const rows = async () =>
      ((await get("u-rosa", `${base}/inbox`)).json.chats as Json[]).map((c) => [
        c.name,
        c.pendingPaymentCents,
      ])
    expect(await rows()).toContainEqual(["Carla Mendoza", 0])
    const [payment] = await db.ownerDb
      .insert(orderPayment)
      .values({
        storeId,
        orderId: carlaOrder,
        kind: "proof",
        status: "to_confirm",
        amountCents: 12900,
        methodName: "Yape",
        methodType: "68",
        createdBy: "u-rosa",
      })
      .returning({ id: orderPayment.id })
    expect(await rows()).toContainEqual(["Carla Mendoza", 12900])
    expect(await rows()).toContainEqual(["Rocío Paredes", 0])
    // Confirmado, ya no espera a nadie.
    await db.ownerDb
      .update(orderPayment)
      .set({ status: "confirmed", reviewedAt: new Date(), reviewedBy: "u-rosa" })
      .where(eq(orderPayment.id, payment!.id))
    expect(await rows()).toContainEqual(["Carla Mendoza", 0])
  })
})
