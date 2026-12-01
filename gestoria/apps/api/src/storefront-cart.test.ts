/**
 * El carrito público de la vitrina, contra una base real y por la API HTTP: se lee solo con su clave
 * y su tienda, pedir separa stock y no se duplica, cambiar de talla no deja un carrito imposible,
 * «Ya no lo quiero» respeta un pago recién abierto, el tope de pedidos abiertos y las reglas de la
 * base (0130): Sofi solo ve los carritos atados a su conversación.
 */
import { randomUUID } from "node:crypto"
import {
  conversation,
  paymentAttempt,
  saleOrder,
  store,
  storeAgent,
  storefrontCart,
  storefrontCartOrder,
  storeHoliday,
  storeLink,
  storeMember,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { and, eq, gte } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { SOFI_ACTOR, STOREFRONT_ACTOR, withAgent } from "./agent.js"
import { createApp } from "./app.js"
import { memoryBuckets } from "./files.js"
import { availableOf, heldIn } from "./stock-holds.js"
import { createConversationCartIn, OPEN_WEB_ORDERS } from "./storefront-cart.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const SERVER = "https://servidor.gestoria.test"
const storeId = randomUUID()
const otherId = randomUUID()
const base = `/api/stores/${storeId}`
// biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
type Json = Record<string, any>

let db: TestDb
let app: ReturnType<typeof createApp>
let token = ""
let paymentMethodId = ""
let deliveryMethodId = ""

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
type Cart = Awaited<ReturnType<typeof newCart>>

const cartRow = async (id: string) =>
  (await db.ownerDb.select().from(storefrontCart).where(eq(storefrontCart.id, id)))[0]!

/** Un producto con una variante por talla y su stock; devuelve el id de cada variante por talla. */
async function product(name: string, sizes: Record<string, number>) {
  const made = await call("POST", `${base}/products`, {
    name,
    listPriceCents: 12900,
    options: [{ name: "Talla", values: Object.keys(sizes) }],
  })
  expect(made.status, JSON.stringify(made.json)).toBe(201)
  const detail = await call("GET", `${base}/products/${made.json.product.id}`)
  const ids: Record<string, string> = {}
  for (const variant of detail.json.product.variants as Json[]) {
    const size = Object.keys(sizes).find((s) => (variant.optionValues as string[]).includes(s))!
    ids[size] = variant.id
    if (sizes[size]! > 0)
      await call("POST", `${base}/variants/${variant.id}/movements`, {
        kind: "entry",
        quantity: sizes[size],
      })
  }
  return ids
}

/** Lo que se puede vender de una variante ahora: su stock menos lo separado. */
async function available(variantId: string) {
  const detail = (await db.ownerDb.query.productVariant.findFirst({
    where: (v, { eq: is }) => is(v.id, variantId),
  }))!
  const held = await heldIn(db.ownerDb, storeId, new Date(), { variantIds: [variantId] })
  return availableOf(detail.stock, held.get(variantId) ?? 0)
}

const DELIVERY = {
  address: "Av. Los Olivos 123",
  customerName: "Ana",
  customerPhone: "987654321",
}

/** Líneas, entrega y pedido: deja el carrito «ordered» (versión 3 al pedir). */
async function order(cart: Cart, lines: { variantId: string; quantity: number }[]) {
  const a = await call("PUT", `${cart.path}/lines`, { version: 1, lines }, cart.key)
  expect(a.status, JSON.stringify(a.json)).toBe(200)
  const b = await call(
    "PUT",
    `${cart.path}/delivery`,
    { version: 2, deliveryMethodId, ...DELIVERY },
    cart.key,
  )
  expect(b.status, JSON.stringify(b.json)).toBe(200)
  const c = await call("POST", `${cart.path}/orders`, { version: 3, paymentMethodId }, cart.key)
  expect(c.status, JSON.stringify(c.json)).toBe(201)
  return { orderId: c.json.cart.order.id as string, json: c.json }
}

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
  paymentMethodId = (
    await call("POST", `${base}/payment-methods`, {
      name: "Yape",
      typeCode: "68",
      collection: "proof",
      details: "Yape al 987 654 321, a nombre de Rosa Quispe",
    })
  ).json.method.id
  deliveryMethodId = (
    await call("POST", `${base}/delivery-methods`, {
      name: "Reparto",
      type: "DeliveryModeOwnFleet",
      cost: "fixed",
      priceCents: 1000,
    })
  ).json.method.id
})

afterAll(async () => {
  await db?.stop()
})

describe("aislamiento del carrito", () => {
  it("se lee solo con su clave y su tienda; otra clave, otra tienda o un id inventado dan 404 sin datos", async () => {
    const cart = await newCart()
    const ok = await call("GET", cart.path, undefined, cart.key)
    expect(ok.status).toBe(200)
    expect(ok.json.cart.id).toBe(cart.id)

    const wrongKey = await call("GET", cart.path, undefined, "x".repeat(43))
    expect(wrongKey.status).toBe(404)
    expect(wrongKey.json.cart).toBeUndefined()

    const otherStore = await call(
      "GET",
      cart.path.replace("calzadosrosa", "otratienda"),
      undefined,
      cart.key,
    )
    expect(otherStore.status).toBe(404)
    expect(otherStore.json.cart).toBeUndefined()

    const invented = await call(
      "GET",
      `/public/stores/calzadosrosa/carts/${randomUUID()}`,
      undefined,
      cart.key,
    )
    expect(invented.status).toBe(404)
    expect(invented.json.cart).toBeUndefined()
  })
})

describe("pedir", () => {
  it("crea un pedido por pagar que separa stock, y repetir la misma versión no crea otro", async () => {
    const sizes = await product("Zapatilla pedir", { "38": 5 })
    const variantId = sizes["38"]!
    const cart = await newCart()
    expect(await available(variantId)).toBe(5)

    const { orderId, json } = await order(cart, [{ variantId, quantity: 2 }])
    expect(json.created).toBe(true)
    expect(json.cart.state).toBe("ordered")
    expect(json.cart.order).toMatchObject({ state: "to_pay", totalCents: 12900 * 2 + 1000 })
    // Separado, no vendido: el stock sigue en 5 pero solo se pueden vender 3.
    expect(await available(variantId)).toBe(3)
    const [row] = await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.id, orderId))
    expect(row).toMatchObject({ state: "to_pay", createdBy: STOREFRONT_ACTOR })
    expect(row!.heldUntil!.getTime()).toBeGreaterThan(Date.now())

    const again = await call(
      "POST",
      `${cart.path}/orders`,
      { version: 3, paymentMethodId },
      cart.key,
    )
    expect(again.status, JSON.stringify(again.json)).toBe(200)
    expect(again.json.created).toBe(false)
    expect(again.json.cart.order.id).toBe(orderId)
    const links = await db.ownerDb
      .select()
      .from(storefrontCartOrder)
      .where(eq(storefrontCartOrder.cartId, cart.id))
    expect(links).toHaveLength(1)
    expect(await available(variantId)).toBe(3)
  })
})

describe("el carrito no separa", () => {
  it("si otra pide la última, quien la tenía en el carrito se entera antes de pagar y no puede pedirla", async () => {
    const sizes = await product("Zapatilla última", { "39": 1, "40": 2 })
    const variantId = sizes["39"]!
    const mine = await newCart()
    const put = await call(
      "PUT",
      `${mine.path}/lines`,
      { version: 1, lines: [{ variantId, quantity: 1 }] },
      mine.key,
    )
    expect(put.status, JSON.stringify(put.json)).toBe(200)
    // Tenerla en el carrito no la separa: se sigue pudiendo vender.
    expect(await available(variantId)).toBe(1)
    const set = await call(
      "PUT",
      `${mine.path}/delivery`,
      { version: 2, deliveryMethodId, ...DELIVERY },
      mine.key,
    )
    expect(set.status, JSON.stringify(set.json)).toBe(200)

    // Otra clienta la pide primero: su pedido sí la separa.
    await order(await newCart(), [{ variantId, quantity: 1 }])
    expect(await available(variantId)).toBe(0)

    const seen = await call("GET", mine.path, undefined, mine.key)
    expect(seen.status).toBe(200)
    expect(seen.json.cart.lines[0].problem).toMatchObject({ code: "sold_out" })
    expect(seen.json.cart.lines[0].problem.message).toMatch(/se acaba de agotar/i)
    expect(seen.json.cart.problem).toMatch(/^Zapatilla última · .*39.* se acaba de agotar/)

    const placed = await call(
      "POST",
      `${mine.path}/orders`,
      { version: 3, paymentMethodId },
      mine.key,
    )
    expect(placed.status).toBe(409)
    expect(placed.json.error.message).toMatch(/se acaba de agotar/)
  })
})

describe("cambiar de talla sin stock", () => {
  it("una talla agotada o más de lo que hay se rechaza (400) y el carrito queda como estaba", async () => {
    const sizes = await product("Zapatilla tallas", { "38": 3, "39": 0, "40": 2 })
    const cart = await newCart()
    const first = await call(
      "PUT",
      `${cart.path}/lines`,
      { version: 1, lines: [{ variantId: sizes["38"]!, quantity: 1 }] },
      cart.key,
    )
    expect(first.status).toBe(200)

    const soldOut = await call(
      "PUT",
      `${cart.path}/lines`,
      { version: 2, lines: [{ variantId: sizes["39"]!, quantity: 1 }] },
      cart.key,
    )
    expect(soldOut.status).toBe(400)
    const tooMany = await call(
      "PUT",
      `${cart.path}/lines`,
      { version: 2, lines: [{ variantId: sizes["40"]!, quantity: 5 }] },
      cart.key,
    )
    expect(tooMany.status).toBe(400)
    const row = await cartRow(cart.id)
    expect(row.lines).toEqual([{ variantId: sizes["38"], quantity: 1 }])
    expect(row.version).toBe(2)
  })

  it("una variante que ya estaba y queda corta no impide guardar otros cambios, pero subirla sí", async () => {
    const sizes = await product("Zapatilla corta", { "38": 3, "40": 2 })
    const cart = await newCart()
    await call(
      "PUT",
      `${cart.path}/lines`,
      { version: 1, lines: [{ variantId: sizes["38"]!, quantity: 3 }] },
      cart.key,
    )
    // Alguien se lleva dos: quedan 1 y la clienta tiene 3.
    const adjusted = await call("POST", `${base}/variants/${sizes["38"]}/movements`, {
      kind: "adjustment",
      counted: 1,
      reason: "Se vendieron en la tienda",
    })
    expect(adjusted.status, JSON.stringify(adjusted.json)).toBe(201)

    const keep = await call(
      "PUT",
      `${cart.path}/lines`,
      {
        version: 2,
        lines: [
          { variantId: sizes["38"]!, quantity: 3 },
          { variantId: sizes["40"]!, quantity: 1 },
        ],
      },
      cart.key,
    )
    expect(keep.status, JSON.stringify(keep.json)).toBe(200)
    expect((await cartRow(cart.id)).lines).toHaveLength(2)

    const raise = await call(
      "PUT",
      `${cart.path}/lines`,
      {
        version: 3,
        lines: [
          { variantId: sizes["38"]!, quantity: 4 },
          { variantId: sizes["40"]!, quantity: 1 },
        ],
      },
      cart.key,
    )
    expect(raise.status).toBe(400)
    expect((await cartRow(cart.id)).version).toBe(3)
  })
})

describe("«Ya no lo quiero»", () => {
  it("con un pago recién abierto no se deja (409); con uno viejo se anula, se libera y las líneas quedan", async () => {
    const sizes = await product("Zapatilla dejar", { "38": 4 })
    const variantId = sizes["38"]!
    const cart = await newCart()
    const { orderId } = await order(cart, [{ variantId, quantity: 2 }])
    expect(await available(variantId)).toBe(2)

    const [attempt] = await db.ownerDb
      .insert(paymentAttempt)
      .values({
        storeId,
        orderId,
        provider: "mercadopago",
        providerRef: `pref-${randomUUID()}`,
        amountCents: 26800,
        currency: "PEN",
        status: "open",
        updatedAt: new Date(),
      })
      .returning()
    const abandon = () => call("POST", `${cart.path}/abandon`, { orderId }, cart.key)

    const blocked = await abandon()
    expect(blocked.status).toBe(409)
    expect(blocked.json.error.code).toBe("PAYMENT_PENDING")
    expect(await available(variantId)).toBe(2)

    await db.ownerDb
      .update(paymentAttempt)
      .set({ updatedAt: new Date(Date.now() - 11 * 60_000) })
      .where(eq(paymentAttempt.id, attempt!.id))
    const freed = await abandon()
    expect(freed.status, JSON.stringify(freed.json)).toBe(200)
    const [row] = await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.id, orderId))
    expect(row!.state).toBe("cancelled")
    expect(await available(variantId)).toBe(4)
    expect(freed.json.cart.order).toBeNull()
    expect(freed.json.cart.lines).toMatchObject([{ variantId, quantity: 2 }])
    expect((await cartRow(cart.id)).lines).toEqual([{ variantId, quantity: 2 }])
  })
})

describe("tope de pedidos abiertos", () => {
  it("con el tope de pedidos por pagar de la web, pedir da 429 y no crea nada", async () => {
    const sizes = await product("Zapatilla tope", { "38": 5 })
    const variantId = sizes["38"]!
    const template = await newCart()
    const { orderId } = await order(template, [{ variantId, quantity: 1 }])
    const [model] = await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.id, orderId))
    const { id: _id, code: _code, number: _number, ...copy } = model!
    const clones = Array.from({ length: OPEN_WEB_ORDERS }, (_, i) => ({
      ...copy,
      number: 100_000 + i,
    }))
    const inserted = await db.ownerDb
      .insert(saleOrder)
      .values(clones)
      .returning({ id: saleOrder.id })
    try {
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
        { version: 2, deliveryMethodId, ...DELIVERY },
        cart.key,
      )
      const blocked = await call(
        "POST",
        `${cart.path}/orders`,
        { version: 3, paymentMethodId },
        cart.key,
      )
      expect(blocked.status).toBe(429)
      expect(blocked.json.error.code).toBe("TOO_MANY")
      expect(blocked.json.error.message).toContain("muchos pedidos por pagar")
      expect(
        await db.ownerDb
          .select()
          .from(storefrontCartOrder)
          .where(eq(storefrontCartOrder.cartId, cart.id)),
      ).toHaveLength(0)
    } finally {
      for (const { id } of inserted) await db.ownerDb.delete(saleOrder).where(eq(saleOrder.id, id))
    }
    expect(
      await db.ownerDb
        .select()
        .from(saleOrder)
        .where(and(eq(saleOrder.storeId, storeId), gte(saleOrder.number, 100_000))),
    ).toHaveLength(0)
  })
})

describe("reglas de la base (0130)", () => {
  it("Sofi no ve un carrito suelto de la web; el atado a una conversación, sí", async () => {
    const loose = await newCart()
    const [chat] = await db.ownerDb
      .insert(conversation)
      .values({
        storeId,
        channel: "whatsapp",
        externalThreadId: "wa:51900000077",
        createdBy: "channel:whatsapp",
      })
      .returning()
    const linked = await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
      createConversationCartIn(tx, storeId, chat!.id),
    )
    const idsAs = (actor: typeof SOFI_ACTOR | typeof STOREFRONT_ACTOR) =>
      withAgent(db.appDb, actor, storeId, async (tx) =>
        (await tx.select({ id: storefrontCart.id }).from(storefrontCart)).map((c) => c.id),
      )
    const sofi = await idsAs(SOFI_ACTOR)
    expect(sofi).not.toContain(loose.id)
    expect(sofi).toContain(linked.id)
    // La vitrina sigue viendo los suyos.
    const vitrina = await idsAs(STOREFRONT_ACTOR)
    expect(vitrina).toContain(loose.id)
    expect(vitrina).toContain(linked.id)
  })
})

describe("día de entrega y cotización en servidor", () => {
  it("rechaza fechas pasadas y feriados de la tienda en entrega, y cotiza con deliveryPriceOf/freeFromOf", async () => {
    const sizes = await product("Zapatilla cotizar", { "38": 5 })
    const variantId = sizes["38"]!
    const zonedId = (
      await call("POST", `${base}/delivery-methods`, {
        name: "Reparto por zona",
        type: "DeliveryModeOwnFleet",
        cost: "by_zone",
        freeFromCents: 20000,
        zones: [
          { name: "Cerca", priceCents: 1000, freeShipping: true },
          { name: "Lejana", priceCents: 2200, freeShipping: false },
        ],
      })
    ).json.method.id as string
    const holidayDate = "2099-12-25"
    await db.ownerDb
      .insert(storeHoliday)
      .values({ storeId, day: holidayDate, name: "Navidad", createdBy: "u-rosa" })

    const cart = await newCart()
    const putLines = await call(
      "PUT",
      `${cart.path}/lines`,
      { version: 1, lines: [{ variantId, quantity: 2 }] },
      cart.key,
    )
    expect(putLines.status).toBe(200)
    expect(putLines.json.cart.subtotalCents).toBe(25800)
    // Cada zona dice lo que pagaría con este carrito: gratis donde cuenta, su precio donde no.
    const zoned = (putLines.json.options.deliveries as Json[]).find((d) => d.id === zonedId)!
    expect(zoned.zones).toMatchObject([
      { name: "Cerca", cents: 0, freeNotHere: false },
      { name: "Lejana", cents: 2200, freeNotHere: true },
    ])
    expect(putLines.json.cart.fromWhatsapp).toBe(false)

    // Zona con envío gratis encendido: desde 200 soles sale gratis (0).
    const nearQuote = await call(
      "POST",
      `${cart.path}/quote`,
      { deliveryMethodId: zonedId, zone: "Cerca", district: null },
      cart.key,
    )
    expect(nearQuote.status).toBe(200)
    expect(nearQuote.json.quote).toMatchObject({
      subtotalCents: 25800,
      deliveryCents: 0,
      totalCents: 25800,
      freeFromCents: 20000,
    })

    // Zona sin envío gratis (`freeShipping: false`): cobra sus S/ 22 y `freeFromCents` es null.
    const farQuote = await call(
      "POST",
      `${cart.path}/quote`,
      { deliveryMethodId: zonedId, zone: "Lejana", district: null },
      cart.key,
    )
    expect(farQuote.status).toBe(200)
    expect(farQuote.json.quote).toMatchObject({
      subtotalCents: 25800,
      deliveryCents: 2200,
      totalCents: 28000,
      freeFromCents: null,
    })

    // Fecha pasada: se rechaza en PUT /delivery.
    const past = await call(
      "PUT",
      `${cart.path}/delivery`,
      { version: 2, deliveryMethodId, ...DELIVERY, deliverOn: "2020-01-01" },
      cart.key,
    )
    expect(past.status).toBe(400)

    // Feriado de la tienda: también se rechaza.
    const holiday = await call(
      "PUT",
      `${cart.path}/delivery`,
      { version: 2, deliveryMethodId, ...DELIVERY, deliverOn: holidayDate },
      cart.key,
    )
    expect(holiday.status).toBe(400)
  })
})
