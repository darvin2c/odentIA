/**
 * La Bandeja enlaza la captura de un pago con su pedido solo por la huella de la imagen (la misma
 * que guarda el pago), dentro de la tienda y de los pedidos de ese chat: nunca por el texto.
 */
import {
  conversation,
  conversationMessage,
  conversationPhoto,
  orderPayment,
  saleOrder,
  store,
  storeMember,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { and, eq, isNotNull } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createApp } from "./app.js"
import { memoryBuckets } from "./files.js"
import { DEMO_STORE_ID, seedDemoStore } from "./seed.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"

let db: TestDb
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"]
let app: ReturnType<typeof createApp>
const buckets = memoryBuckets()
// Las personas de la demo: Rosa (Dueño), Lucía (Ventas) y alguien que no es de la tienda.
const people = {
  rosa: { id: "semilla-rosa", email: "rosa@calzadosrosa.demo", name: "Rosa Quispe" },
  lucia: { id: "semilla-lucia", email: "lucia@calzadosrosa.demo", name: "Lucía Torres" },
  ajena: { id: "u-ajena", email: "ajena@otra.test", name: "Ajena" },
}
type Who = keyof typeof people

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

async function call(
  who: Who | null,
  path: string,
  init: {
    method?: string
    body?: Uint8Array
    type?: string
    to?: ReturnType<typeof createApp>
  } = {},
) {
  const headers: Record<string, string> = { origin: WEB }
  if (who) headers.authorization = `Bearer ${await tokenFor(who)}`
  if (init.type) headers["content-type"] = init.type
  const response = await (init.to ?? app).request(`https://servidor.gestoria.test${path}`, {
    method: init.method ?? "GET",
    headers,
    ...(init.body ? { body: init.body } : {}),
  })
  return response
}

beforeAll(async () => {
  db = await startTestDb()
  const pair = await generateKeyPair("EdDSA", { crv: "Ed25519" })
  privateKey = pair.privateKey
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), alg: "EdDSA", kid: "k1" }
  const deps = {
    appDb: db.appDb,
    ownerDb: db.ownerDb,
    account: { url: ACCOUNT, eventsSecret: "", keys: createLocalJWKSet({ keys: [jwk] }) },
    webURL: WEB,
  }
  app = createApp({ ...deps, storage: buckets.store, attachments: buckets.attachments })
  await seedDemoStore(db.ownerDb, undefined, buckets)
  for (const who of Object.keys(people) as Who[]) await call(who, "/api/me")
})

afterAll(async () => {
  await db?.stop()
})

/** El hilo de la Bandeja de Valeria Soto y lo que su servidor agrega a cada mensaje. */
async function valeria() {
  const [conv] = await db.ownerDb
    .select({ id: conversation.id })
    .from(conversation)
    .where(
      and(eq(conversation.storeId, DEMO_STORE_ID), eq(conversation.customerName, "Valeria Soto")),
    )
  const [order] = await db.ownerDb
    .select()
    .from(saleOrder)
    .where(eq(saleOrder.conversationId, conv!.id))
  const [photo] = await db.ownerDb
    .select()
    .from(conversationPhoto)
    .innerJoin(conversationMessage, eq(conversationMessage.id, conversationPhoto.messageId))
    .where(eq(conversationMessage.conversationId, conv!.id))
  const [payment] = await db.ownerDb
    .select()
    .from(orderPayment)
    .where(and(eq(orderPayment.orderId, order!.id), isNotNull(orderPayment.photoType)))
  return {
    conversationId: conv!.id,
    order: order!,
    photo: photo!.conversation_photo,
    messageId: photo!.conversation_message.id,
    payment: payment!,
  }
}

// biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
type Json = Record<string, any>

async function thread(who: Who, storeId: string, conversationId: string) {
  const response = await call(who, `/api/stores/${storeId}/conversations/${conversationId}`)
  expect(response.status).toBe(200)
  return ((await response.json()) as Json).conversation as Json
}

describe("la captura de un pago en el hilo de la Bandeja", () => {
  it("la foto cuya huella es la de un pago del pedido lleva ese pago, con su estado", async () => {
    const v = await valeria()
    const view = await thread("lucia", DEMO_STORE_ID, v.conversationId)
    const message = (view.messages as Json[]).find((m) => m.id === v.messageId)!
    expect(message.payment).toMatchObject({
      orderId: v.order.id,
      orderNumber: v.order.code,
      paymentId: v.payment.id,
      amountCents: v.payment.amountCents,
      status: v.payment.status,
      canConfirm: true,
    })
    // El resto de los mensajes no llevan pago.
    expect((view.messages as Json[]).filter((m) => m.payment)).toHaveLength(1)
  })

  it("al confirmarse dice quién y cuándo", async () => {
    const v = await valeria()
    if (v.payment.status === "to_confirm") {
      const reviewed = await call(
        "rosa",
        `/api/stores/${DEMO_STORE_ID}/orders/${v.order.id}/payments/${v.payment.id}/review`,
        {
          method: "POST",
          type: "application/json",
          body: new TextEncoder().encode(JSON.stringify({ decision: "confirm" })),
        },
      )
      expect(reviewed.status).toBe(200)
    }
    const view = await thread("rosa", DEMO_STORE_ID, v.conversationId)
    const message = (view.messages as Json[]).find((m) => m.id === v.messageId)!
    expect(message.payment).toMatchObject({
      status: "confirmed",
      confirmedBy: "Rosa Quispe",
    })
    expect(Number.isNaN(Date.parse(message.payment.confirmedAt))).toBe(false)
  })

  it("otra foto, o la misma imagen en el chat de otra tienda, no lleva pago", async () => {
    const v = await valeria()
    // Otra imagen en el mismo chat: nada la une a un pago.
    const [other] = await db.ownerDb
      .insert(conversationMessage)
      .values({
        storeId: DEMO_STORE_ID,
        conversationId: v.conversationId,
        author: "customer",
        text: "(Mandó una foto)",
        actorUserId: "canal:whatsapp",
      })
      .returning({ id: conversationMessage.id })
    await db.ownerDb.insert(conversationPhoto).values({
      storeId: DEMO_STORE_ID,
      messageId: other!.id,
      contentType: "image/png",
      data: Buffer.from([1, 2, 3]),
      sha256: Buffer.alloc(32, 7),
    })
    const view = await thread("rosa", DEMO_STORE_ID, v.conversationId)
    expect((view.messages as Json[]).find((m) => m.id === other!.id)?.payment).toBeUndefined()

    // La misma imagen en el chat de otra tienda: su pedido no existe allí, no se enlaza nada.
    const foreign = "6a1d6b52-6f73-4a5c-9b3a-5c0a1d0e9999"
    await db.ownerDb
      .insert(store)
      .values({ id: foreign, name: "Otra tienda", currency: "PEN", createdBy: "u-ajena" })
    await db.ownerDb
      .insert(storeMember)
      .values({ storeId: foreign, userId: "u-ajena", role: "owner" })
    const [chat] = await db.ownerDb
      .insert(conversation)
      .values({ storeId: foreign, channel: "whatsapp", customerName: "Otra", createdBy: "canal" })
      .returning({ id: conversation.id })
    const [msg] = await db.ownerDb
      .insert(conversationMessage)
      .values({
        storeId: foreign,
        conversationId: chat!.id,
        author: "customer",
        text: "(Mandó una foto)",
        actorUserId: "canal:whatsapp",
      })
      .returning({ id: conversationMessage.id })
    await db.ownerDb.insert(conversationPhoto).values({
      storeId: foreign,
      messageId: msg!.id,
      contentType: "image/png",
      data: Buffer.from([1, 2, 3]),
      sha256: v.photo.sha256,
    })
    const mine = await thread("ajena", foreign, chat!.id)
    expect((mine.messages as Json[]).find((m) => m.id === msg!.id)?.payment).toBeUndefined()
  })
})
