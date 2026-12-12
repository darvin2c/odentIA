/**
 * Las franjas del carrito de WhatsApp y de la ubicación en la Bandeja (lienzo de la Bandeja, tablero
 * «Enlace»): el pedido anotado de un carrito queda ligado a su mensaje por la historia del pedido
 * (nunca por el texto), solo desde ese mismo chat y tienda y con permiso; la ubicación queda en el
 * pedido que no salió y nunca pisa una dirección que ya trae su punto.
 */
import {
  conversation,
  conversationCustomerLink,
  conversationMessage,
  orderEvent,
  productVariant,
  saleOrder,
  store,
  storeDeliveryMethod,
  storeMember,
  storePaymentMethod,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { and, desc, eq } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createApp } from "./app.js"
import { DEMO_STORE_ID, seedDemoStore } from "./seed.js"
import { locationOnOrderIn } from "./whatsapp.js"
import { mapsLink } from "./whatsapp-chat.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"

let db: TestDb
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"]
let app: ReturnType<typeof createApp>
// Rosa (Dueño), Lucía (Ventas) y alguien que no es de la tienda.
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

async function call(who: Who, path: string, body?: unknown) {
  const headers: Record<string, string> = {
    origin: WEB,
    authorization: `Bearer ${await tokenFor(who)}`,
  }
  if (body !== undefined) headers["content-type"] = "application/json"
  return app.request(`https://servidor.gestoria.test${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers,
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  })
}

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
  })
  await seedDemoStore(db.ownerDb)
  for (const who of Object.keys(people) as Who[]) await call(who, "/api/me")
})

afterAll(async () => {
  await db?.stop()
})

// biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
type Json = Record<string, any>

async function chatOf(name: string) {
  const [row] = await db.ownerDb
    .select({ id: conversation.id })
    .from(conversation)
    .where(and(eq(conversation.storeId, DEMO_STORE_ID), eq(conversation.customerName, name)))
  return row!.id
}

async function thread(who: Who, storeId: string, conversationId: string) {
  const response = await call(who, `/api/stores/${storeId}/conversations/${conversationId}`)
  expect(response.status).toBe(200)
  return ((await response.json()) as Json).conversation as Json
}

/** El pedido de lo que traía el carrito de María, como lo manda «Anotarle un pedido». */
async function cartOrderBody(conversationId: string, cartMessageId: string, variantId: string) {
  const [reparto] = await db.ownerDb
    .select({ id: storeDeliveryMethod.id })
    .from(storeDeliveryMethod)
    .where(
      and(
        eq(storeDeliveryMethod.storeId, DEMO_STORE_ID),
        eq(storeDeliveryMethod.name, "Reparto en Lima"),
      ),
    )
  const [yape] = await db.ownerDb
    .select({ id: storePaymentMethod.id })
    .from(storePaymentMethod)
    .where(and(eq(storePaymentMethod.storeId, DEMO_STORE_ID), eq(storePaymentMethod.name, "Yape")))
  return {
    customerName: "María Torres",
    channel: "whatsapp",
    address: "Jr. Junín 230, Lince",
    deliveryMethodId: reparto!.id,
    zone: "Cerca",
    paymentMethodId: yape!.id,
    lines: [{ variantId, quantity: 1 }],
    conversationId,
    cartMessageId,
  }
}

describe("el carrito de WhatsApp en la Bandeja", () => {
  it("sin pedido ofrece anotarlo; anotado queda ligado a su mensaje y no se anota dos veces", async () => {
    const maria = await chatOf("María Torres")
    // Su chat tiene su ficha: la Bandeja ofrece el botón solo así.
    const [link] = await db.ownerDb
      .select({ customerId: conversationCustomerLink.customerId })
      .from(conversationCustomerLink)
      .where(eq(conversationCustomerLink.conversationId, maria))
    expect(link?.customerId).toBeTruthy()
    const before = await thread("lucia", DEMO_STORE_ID, maria)
    const cart = (before.messages as Json[]).find((m) => m.whatsapp?.kind === "cart")!
    expect(cart.canAnnotateCart).toBe(true)
    expect(cart.orders).toBeUndefined()
    const known = (cart.whatsapp.lines as Json[]).find((l) => l.variantId)!
    // Lo que no está en el catálogo llega sin variante: se dice en el formulario, no se pone.
    expect((cart.whatsapp.lines as Json[]).some((l) => l.variantId === null)).toBe(true)

    const body = await cartOrderBody(maria, cart.id, known.variantId)
    const created = await call("lucia", `/api/stores/${DEMO_STORE_ID}/orders`, body)
    expect(created.status).toBe(201)
    const order = ((await created.json()) as Json).order as Json
    const [event] = await db.ownerDb
      .select({ detail: orderEvent.detail })
      .from(orderEvent)
      .where(and(eq(orderEvent.orderId, order.id), eq(orderEvent.action, "created")))
    expect(event!.detail.cartMessageId).toBe(cart.id)

    const after = await thread("lucia", DEMO_STORE_ID, maria)
    const linked = (after.messages as Json[]).find((m) => m.id === cart.id)!
    expect(linked.orders).toEqual([order.id])
    expect(linked.canAnnotateCart).toBeUndefined()

    const again = await call("rosa", `/api/stores/${DEMO_STORE_ID}/orders`, body)
    expect(again.status).toBe(409)
  })

  it("al anularse ese pedido, el carrito vuelve a poder anotarse", async () => {
    const maria = await chatOf("María Torres")
    const view = await thread("rosa", DEMO_STORE_ID, maria)
    const cart = (view.messages as Json[]).find((m) => m.whatsapp?.kind === "cart")!
    const cancelled = await call(
      "rosa",
      `/api/stores/${DEMO_STORE_ID}/orders/${cart.orders[0]}/cancel`,
      { reason: "La clienta ya no lo quiere" },
    )
    expect(cancelled.status).toBe(200)
    const now = await thread("rosa", DEMO_STORE_ID, maria)
    const open = (now.messages as Json[]).find((m) => m.id === cart.id)!
    expect(open.orders).toBeUndefined()
    expect(open.canAnnotateCart).toBe(true)
  })

  it("el carrito de otro chat o de otra tienda se rechaza, y sin ser del equipo no se anota", async () => {
    const maria = await chatOf("María Torres")
    const carla = await chatOf("Carla Ríos")
    const view = await thread("rosa", DEMO_STORE_ID, maria)
    const cart = (view.messages as Json[]).find((m) => m.whatsapp?.kind === "cart")!
    const variantId = (cart.whatsapp.lines as Json[]).find((l) => l.variantId)!.variantId
    const count = async () => (await db.ownerDb.select({ id: saleOrder.id }).from(saleOrder)).length
    const orders = await count()

    // Desde el chat de Carla: el carrito no es de ese chat.
    const otherChat = await call(
      "rosa",
      `/api/stores/${DEMO_STORE_ID}/orders`,
      await cartOrderBody(carla, cart.id, variantId),
    )
    expect(otherChat.status).toBe(404)

    // Un mensaje de Carla que no es un carrito tampoco.
    const [notCart] = await db.ownerDb
      .select({ id: conversationMessage.id })
      .from(conversationMessage)
      .where(eq(conversationMessage.conversationId, carla))
      .limit(1)
    const plain = await call(
      "rosa",
      `/api/stores/${DEMO_STORE_ID}/orders`,
      await cartOrderBody(carla, notCart!.id, variantId),
    )
    expect(plain.status).toBe(404)

    // Sin el chat, el carrito no se anota.
    const noChat = await call("rosa", `/api/stores/${DEMO_STORE_ID}/orders`, {
      ...(await cartOrderBody(maria, cart.id, variantId)),
      conversationId: null,
    })
    expect(noChat.status).toBe(400)

    // Quien no es de la tienda.
    const outsider = await call(
      "ajena",
      `/api/stores/${DEMO_STORE_ID}/orders`,
      await cartOrderBody(maria, cart.id, variantId),
    )
    expect([403, 404]).toContain(outsider.status)

    // Desde otra tienda, con un chat suyo: el carrito de Calzados Rosa no es de allí.
    const foreign = "6a1d6b52-6f73-4a5c-9b3a-5c0a1d0e7777"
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
    const elsewhere = await call("ajena", `/api/stores/${foreign}/orders`, {
      ...(await cartOrderBody(chat!.id, cart.id, variantId)),
    })
    expect(elsewhere.status).toBe(404)

    expect(await count()).toBe(orders)
  })
})

describe("la ubicación en la Bandeja", () => {
  it("queda en el pedido que no salió, el mensaje dice en cuál y no pisa un punto que ya tiene", async () => {
    const carla = await chatOf("Carla Ríos")
    const [order] = await db.ownerDb
      .select()
      .from(saleOrder)
      .where(eq(saleOrder.conversationId, carla))
    // Su dirección de texto sigue; el enlace del mapa va al final.
    expect(order!.address).toMatch(
      /^Av\. Primavera 1250, Surco · https:\/\/www\.google\.com\/maps\?q=/,
    )
    const view = await thread("lucia", DEMO_STORE_ID, carla)
    const location = (view.messages as Json[]).find((m) => m.whatsapp?.kind === "location")!
    expect(location.orders).toEqual([order!.id])
    expect(location.canAnnotateCart).toBeUndefined()

    // Otra ubicación: la dirección ya trae su punto, no se toca ni se liga.
    const placed = await locationOnOrderIn(
      db.ownerDb,
      DEMO_STORE_ID,
      carla,
      mapsLink(-12.05, -77.04),
    )
    expect(placed).toBeNull()
    const [same] = await db.ownerDb
      .select({ address: saleOrder.address })
      .from(saleOrder)
      .where(eq(saleOrder.id, order!.id))
    expect(same!.address).toBe(order!.address)
  })

  it("los demás mensajes de la clienta no llevan pedido", async () => {
    const carla = await chatOf("Carla Ríos")
    const view = await thread("lucia", DEMO_STORE_ID, carla)
    const customer = (view.messages as Json[]).filter(
      (m) => m.author === "customer" && m.whatsapp?.kind !== "location",
    )
    expect(customer.every((m) => m.orders === undefined)).toBe(true)
  })
})

describe("la ubicación que llegó antes del pedido", () => {
  /** Un chat nuevo con su ubicación, y el pedido que el equipo le anota desde ahí. */
  async function chatWithLocation(name: string, sentAt = new Date()) {
    const [chat] = await db.ownerDb
      .insert(conversation)
      .values({
        storeId: DEMO_STORE_ID,
        channel: "whatsapp",
        customerName: name,
        createdBy: "canal",
      })
      .returning({ id: conversation.id })
    const [message] = await db.ownerDb
      .insert(conversationMessage)
      .values({
        storeId: DEMO_STORE_ID,
        conversationId: chat!.id,
        author: "customer",
        text: `(Mandó su ubicación) ${mapsLink(-12.09, -77.03)}`,
        actorUserId: "whatsapp",
        detail: { location: { latitude: -12.09, longitude: -77.03 } },
        createdAt: sentAt,
      })
      .returning({ id: conversationMessage.id })
    return { chatId: chat!.id, messageId: message!.id }
  }

  async function orderFor(chatId: string, name: string, change: Json = {}) {
    // La variante con más stock de la tienda: cada prueba anota varios pedidos.
    const [variant] = await db.ownerDb
      .select({ id: productVariant.id })
      .from(productVariant)
      .where(eq(productVariant.storeId, DEMO_STORE_ID))
      .orderBy(desc(productVariant.stock))
      .limit(1)
    const { cartMessageId: _cart, ...body } = await cartOrderBody(chatId, "", variant!.id)
    const response = await call("lucia", `/api/stores/${DEMO_STORE_ID}/orders`, {
      ...body,
      customerName: name,
      address: "Jr. Huancayo 120, Lince",
      ...change,
    })
    const json = (await response.json()) as Json
    expect(response.status, JSON.stringify(json)).toBe(201)
    return json.order as Json
  }

  async function addressOf(orderId: string) {
    const [row] = await db.ownerDb
      .select({ address: saleOrder.address })
      .from(saleOrder)
      .where(eq(saleOrder.id, orderId))
    return row!.address
  }

  it("al anotar el pedido va a su dirección, el mensaje dice en cuál y no va a un segundo pedido", async () => {
    const { chatId, messageId } = await chatWithLocation("Sonia Paz")
    const order = await orderFor(chatId, "Sonia Paz")
    expect(await addressOf(order.id)).toBe(`Jr. Huancayo 120, Lince · ${mapsLink(-12.09, -77.03)}`)
    const view = await thread("lucia", DEMO_STORE_ID, chatId)
    expect((view.messages as Json[]).find((m) => m.id === messageId)!.orders).toEqual([order.id])

    // Otro pedido del mismo chat: esa ubicación ya es del primero.
    const second = await orderFor(chatId, "Sonia Paz")
    expect(await addressOf(second.id)).toBe("Jr. Huancayo 120, Lince")

    // Anulados los dos, vuelve a quedar libre para el siguiente.
    for (const id of [order.id, second.id])
      expect(
        (
          await call("rosa", `/api/stores/${DEMO_STORE_ID}/orders/${id}/cancel`, {
            reason: "La clienta ya no lo quiere",
          })
        ).status,
      ).toBe(200)
    const third = await orderFor(chatId, "Sonia Paz")
    expect(await addressOf(third.id)).toContain(mapsLink(-12.09, -77.03))
  })

  it("si llegó mientras se anotaba el primer pedido, no va también al segundo", async () => {
    const { chatId } = await chatWithLocation("Rita Salas")
    const first = await orderFor(chatId, "Rita Salas")
    expect(await addressOf(first.id)).toContain(mapsLink(-12.09, -77.03))
    // El pedido empezó antes de que se guardara el mensaje (su fecha es la de su transacción).
    await db.ownerDb
      .update(saleOrder)
      .set({ createdAt: new Date(Date.now() - 60 * 60_000) })
      .where(eq(saleOrder.id, first.id))
    const second = await orderFor(chatId, "Rita Salas")
    expect(await addressOf(second.id)).toBe("Jr. Huancayo 120, Lince")
  })

  it("no se usa si la dirección ya trae su punto, si es de hace más de una semana o si no es con reparto propio", async () => {
    const withPoint = await chatWithLocation("Inés Rojas")
    const own = `Calle Los Pinos 40 · ${mapsLink(-12.1, -77.0)}`
    const pointed = await orderFor(withPoint.chatId, "Inés Rojas", { address: own })
    expect(await addressOf(pointed.id)).toBe(own)
    const view = await thread("lucia", DEMO_STORE_ID, withPoint.chatId)
    expect(
      (view.messages as Json[]).find((m) => m.id === withPoint.messageId)!.orders,
    ).toBeUndefined()

    const old = await chatWithLocation("Elsa Vera", new Date(Date.now() - 8 * 86_400_000))
    const late = await orderFor(old.chatId, "Elsa Vera")
    expect(await addressOf(late.id)).toBe("Jr. Huancayo 120, Lince")

    const [pickup] = await db.ownerDb
      .select({ id: storeDeliveryMethod.id })
      .from(storeDeliveryMethod)
      .where(
        and(
          eq(storeDeliveryMethod.storeId, DEMO_STORE_ID),
          eq(storeDeliveryMethod.name, "Recojo en la tienda"),
        ),
      )
    const inStore = await chatWithLocation("Nora Díaz")
    const taken = await orderFor(inStore.chatId, "Nora Díaz", {
      deliveryMethodId: pickup!.id,
      zone: null,
    })
    expect(await addressOf(taken.id)).not.toContain("google.com/maps")
  })
})

describe("a nombre de quién está el medio del pago", () => {
  it("el pago trae el titular del medio de la tienda, no lo leído de la captura", async () => {
    const [order] = await db.ownerDb
      .select({ id: saleOrder.id })
      .from(saleOrder)
      .where(and(eq(saleOrder.storeId, DEMO_STORE_ID), eq(saleOrder.customerName, "Valeria Soto")))
      .limit(1)
    const [yape] = await db.ownerDb
      .select({ holder: storePaymentMethod.holder })
      .from(storePaymentMethod)
      .where(
        and(eq(storePaymentMethod.storeId, DEMO_STORE_ID), eq(storePaymentMethod.name, "Yape")),
      )
    const response = await call("lucia", `/api/stores/${DEMO_STORE_ID}/orders/${order!.id}`)
    expect(response.status).toBe(200)
    const payments = (((await response.json()) as Json).order as Json).payments as Json[]
    const proof = payments.find((p) => p.methodName === "Yape")!
    expect(yape?.holder).toBeTruthy()
    expect(proof.holder).toBe(yape!.holder)
  })
})
