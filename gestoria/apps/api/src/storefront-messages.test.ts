/**
 * Conversar con Sofi desde la vitrina, contra una base real y con un modelo controlado (nunca la
 * red): la conversación web es del carrito, repetir un envío no lo duplica, nada de lo respondido en
 * la web sale por WhatsApp y el código de «Seguir por WhatsApp» vale una vez.
 */
import { randomUUID } from "node:crypto"
import {
  conversation,
  conversationMessage,
  saleOrder,
  store,
  storeAgent,
  storefrontCart,
  storeLink,
  storeMember,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { asc, eq } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { SOFI_ACTOR, WEB_CHANNEL_ACTOR, withAgent } from "./agent.js"
import { createApp } from "./app.js"
import { memoryBuckets } from "./files.js"
import type { ChatModel, ChatRequest } from "./sofi/model.js"
import { SOFI_WEB_HANDOFF } from "./sofi/sofi.js"
import { createConversationCartIn, hashOf } from "./storefront-cart.js"
import { personalChatUrlIn, redeemChat } from "./storefront-chat.js"
import { claimWebCartIn } from "./storefront-messages.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const SERVER = "https://servidor.gestoria.test"
const storeId = randomUUID()
const otherId = randomUUID()
const base = `/api/stores/${storeId}`
// biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
type Json = Record<string, any>

/** El modelo controlado: responde lo que cada prueba deja en la fila. */
const replies: string[] = []
const seen: ChatRequest[] = []
const model: ChatModel = {
  name: "gpt-6-luna",
  async complete(request) {
    seen.push(request)
    const content = replies.shift()
    if (!content) throw new Error("El modelo de prueba no tiene más respuestas")
    return { content, toolCalls: [], usage: { input: 100, cached: 0, output: 10 } }
  },
}

let db: TestDb
let app: ReturnType<typeof createApp>
let token = ""

async function call(method: string, path: string, body?: unknown, bearer = token) {
  const response = await app.request(`${SERVER}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      origin: WEB,
      authorization: `Bearer ${bearer}`,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  return { status: response.status, json: (text ? JSON.parse(text) : {}) as Json }
}

async function newCart(link = "calzadosrosa") {
  const { status, json } = await call("POST", `/public/stores/${link}/carts`, {})
  expect(status).toBe(201)
  const path = `/public/stores/${link}/carts/${json.cart.id}`
  return { id: json.cart.id as string, key: json.key as string, path }
}

const cartRow = async (id: string) =>
  (await db.ownerDb.select().from(storefrontCart).where(eq(storefrontCart.id, id)))[0]!

const messagesOf = (conversationId: string) =>
  db.ownerDb
    .select()
    .from(conversationMessage)
    .where(eq(conversationMessage.conversationId, conversationId))
    .orderBy(asc(conversationMessage.seq))

beforeAll(async () => {
  db = await startTestDb()
  const pair = await generateKeyPair("EdDSA", { crv: "Ed25519" })
  const jwk = { ...(await exportJWK(pair.publicKey)), alg: "EdDSA", kid: "k1" }
  const buckets = memoryBuckets()
  app = createApp({
    appDb: db.appDb,
    ownerDb: db.ownerDb,
    account: { url: ACCOUNT, eventsSecret: "", keys: createLocalJWKSet({ keys: [jwk] }) },
    webURL: WEB,
    storage: buckets.store,
    attachments: buckets.attachments,
    model,
  })
  const iat = Math.floor(Date.now() / 1000)
  token = await new SignJWT({
    email: "rosa@calzados.test",
    emailVerified: true,
    name: "Rosa Quispe",
    image: null,
  })
    .setProtectedHeader({ alg: "EdDSA", kid: "k1" })
    .setSubject("u-rosa")
    .setIssuer(ACCOUNT)
    .setAudience("gestoria")
    .setIssuedAt(iat)
    .setExpirationTime(iat + 900)
    .sign(pair.privateKey)
  await call("GET", "/api/me")
  for (const [id, name, link] of [
    [storeId, "Calzados Rosa", "calzadosrosa"],
    [otherId, "Otra tienda", "otratienda"],
  ] as const) {
    await db.ownerDb
      .insert(store)
      .values({ id, name, currency: "PEN", createdBy: "u-rosa", contactWhatsapp: "+51987654321" })
    await db.ownerDb.insert(storeMember).values({ storeId: id, userId: "u-rosa", role: "owner" })
    await db.ownerDb.insert(storeLink).values({ name: link, storeId: id, createdBy: "u-rosa" })
    await db.ownerDb.insert(storeAgent).values({ storeId: id, enabled: true, updatedBy: "u-rosa" })
  }
})

afterAll(async () => {
  await db?.stop()
})

describe("sin cuenta, con la clave del carrito", () => {
  it("abre una conversación web, responde una vez y repetir el envío no la duplica", async () => {
    const cart = await newCart()
    const body = { id: randomUUID(), text: "Hola, ¿tienen zapatillas?" }
    replies.push("¡Hola! Claro, dime qué talla usas.")
    const before = seen.length
    const first = await call("POST", `${cart.path}/messages`, body, cart.key)
    expect(first.status, JSON.stringify(first.json)).toBe(200)
    expect(first.json.status).toBe("ready")
    expect(first.json.messages.map((m: Json) => m.author)).toEqual(["customer", "sofi"])
    // Solo lo público.
    expect(Object.keys(first.json.messages[1]).sort()).toEqual(["at", "author", "text"])

    const again = await call("POST", `${cart.path}/messages`, body, cart.key)
    expect(again.json.messages).toHaveLength(2)
    expect(seen.length).toBe(before + 1)
    expect(
      (await call("POST", `${cart.path}/messages`, { ...body, text: "otro" }, cart.key)).status,
    ).toBe(409)

    const { conversationId } = await cartRow(cart.id)
    const [chat] = await db.ownerDb
      .select()
      .from(conversation)
      .where(eq(conversation.id, conversationId!))
    expect(chat).toMatchObject({ channel: "web", externalThreadId: null, lastCustomerAt: null })
    const saved = await messagesOf(conversationId!)
    expect(saved.map((m) => [m.actorUserId, m.delivery])).toEqual([
      [WEB_CHANNEL_ACTOR, null],
      [SOFI_ACTOR, "web"],
    ])
  })

  it("si el modelo falla, el aviso fijo no promete escribir y queda para una persona", async () => {
    const cart = await newCart()
    const sent = await call(
      "POST",
      `${cart.path}/messages`,
      { id: randomUUID(), text: "Quiero un reclamo" },
      cart.key,
    )
    expect(sent.json.status).toBe("person")
    expect(sent.json.messages.at(-1).text).toBe(SOFI_WEB_HANDOFF)
  })

  it("con otra clave u otra tienda no hay conversación; la de otro chat no se lee", async () => {
    const cart = await newCart()
    expect((await call("GET", `${cart.path}/messages`, undefined, "x".repeat(43))).status).toBe(404)
    const crossed = cart.path.replace("calzadosrosa", "otratienda")
    expect((await call("GET", `${crossed}/messages`, undefined, cart.key)).status).toBe(404)

    const [chat] = await db.ownerDb
      .insert(conversation)
      .values({
        storeId,
        channel: "whatsapp",
        externalThreadId: "wa:51900000001",
        createdBy: "channel:whatsapp",
      })
      .returning()
    const linked = await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
      createConversationCartIn(tx, storeId, chat!.id),
    )
    const path = `/public/stores/calzadosrosa/carts/${linked.id}/messages`
    expect((await call("GET", path, undefined, linked.key)).json.error.code).toBe("CHAT_ELSEWHERE")
    expect(
      (await call("POST", path, { id: randomUUID(), text: "hola" }, linked.key)).status,
    ).toBe(409)
    expect(await messagesOf(chat!.id)).toHaveLength(0)
  })
})

describe("«Seguir por WhatsApp»", () => {
  it("sin número conectado no lleva código", async () => {
    const cart = await newCart()
    const { json } = await call("POST", `${cart.path}/whatsapp`, undefined, cart.key)
    expect(decodeURIComponent(json.url)).not.toContain("VT-")
    expect((await cartRow(cart.id)).followHash).toBeNull()
  })

  it("el código pasa lo elegido una sola vez y solo en su tienda", async () => {
    const cart = await newCart()
    const code = "abcdefghijklmnopqrstuvwx"
    const variantId = randomUUID()
    await db.ownerDb
      .update(storefrontCart)
      .set({
        lines: [{ variantId, quantity: 2 }],
        followHash: hashOf(code),
        followExpiresAt: new Date(Date.now() + 60_000),
      })
      .where(eq(storefrontCart.id, cart.id))
    const text = `Hola, sigo con mi compra de la web. Mi código: VT-${code}`
    // El número de un pedido no une nada.
    expect(await claimWebCartIn(db.ownerDb, storeId, "Sigo con mi pedido CR-0001")).toBeNull()
    expect(await claimWebCartIn(db.ownerDb, otherId, text)).toBeNull()
    expect(await claimWebCartIn(db.ownerDb, storeId, text)).toEqual({
      cart: [{ variantId, quantity: 2 }],
    })
    expect(await claimWebCartIn(db.ownerDb, storeId, text)).toBeNull()
    expect((await cartRow(cart.id)).conversationId).toBeNull()
  })
})

describe("con la sesión del chat privado", () => {
  it("escribe en su conversación, se responde en la web y no abre la ventana de WhatsApp", async () => {
    const [chat] = await db.ownerDb
      .insert(conversation)
      .values({
        storeId,
        channel: "whatsapp",
        externalThreadId: "wa:51900000002",
        createdBy: "channel:whatsapp",
      })
      .returning()
    const method = async (path: string, body: Json) =>
      (await call("POST", `${base}/${path}`, body)).json.method.id as string
    const paymentMethodId = await method("payment-methods", {
      name: "Yape",
      typeCode: "68",
      collection: "proof",
      details: "Yape al 987 654 321, a nombre de Rosa Quispe",
    })
    const deliveryMethodId = await method("delivery-methods", {
      name: "Reparto",
      type: "DeliveryModeOwnFleet",
      cost: "fixed",
      priceCents: 1000,
    })
    const made = await call("POST", `${base}/products`, {
      name: "Zapatilla",
      listPriceCents: 12900,
      options: [{ name: "Talla", values: ["38"] }],
    })
    const detail = await call("GET", `${base}/products/${made.json.product.id}`)
    const variantId = detail.json.product.variants[0].id as string
    await call("POST", `${base}/variants/${variantId}/movements`, { kind: "entry", quantity: 3 })
    const cart = await newCart()
    await call(
      "PUT",
      `${cart.path}/lines`,
      { version: 1, lines: [{ variantId, quantity: 1 }] },
      cart.key,
    )
    await call(
      "PUT",
      `${cart.path}/delivery`,
      {
        version: 2,
        deliveryMethodId,
        address: "Av. Los Olivos 123",
        customerName: "Ana",
        customerPhone: "987654321",
      },
      cart.key,
    )
    const ordered = await call(
      "POST",
      `${cart.path}/orders`,
      { version: 3, paymentMethodId },
      cart.key,
    )
    expect(ordered.status, JSON.stringify(ordered.json)).toBe(201)
    const orderId = ordered.json.cart.order.id as string
    await db.ownerDb
      .update(saleOrder)
      .set({ conversationId: chat!.id })
      .where(eq(saleOrder.id, orderId))
    const url = await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
      personalChatUrlIn(tx, storeId, chat!.id, orderId),
    )
    const { session } = await redeemChat(db.ownerDb, "calzadosrosa", url!.split("#")[1]!)

    replies.push("Aquí estoy, dime.")
    const sent = await call(
      "POST",
      "/public/stores/calzadosrosa/chat/messages",
      { id: randomUUID(), text: "¿Sigue separado?" },
      session,
    )
    expect(sent.status, JSON.stringify(sent.json)).toBe(200)
    expect(sent.json.messages.map((m: Json) => m.text)).toEqual([
      "¿Sigue separado?",
      "Aquí estoy, dime.",
    ])
    // «unsent» es lo único que toma el envío por WhatsApp.
    expect((await messagesOf(chat!.id)).map((m) => m.delivery)).toEqual([null, "web"])
    const [after] = await db.ownerDb
      .select()
      .from(conversation)
      .where(eq(conversation.id, chat!.id))
    expect(after!.lastCustomerAt).toBeNull()
  })
})
