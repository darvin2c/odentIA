/**
 * Las promociones de la tienda y la relámpago (lienzo «Crear productos y promociones», tableros 05
 * y 06; decisiones D8 a D15), contra una base real y por la API HTTP: los tres tipos, un producto
 * en una sola promoción por vez («Pasarla a esta»), lo que te queda por par solo para quien ve
 * costos, alargar y terminar, y lo que toca dinero de la relámpago: el precio se gana al pedir, el
 * tope de unidades se cuenta al pedir (dos pedidos por el último par), un pedido anulado o vencido
 * devuelve sus pares a la oferta, el fin de la oferta no cambia un pedido ya hecho y un pago que
 * llega después de que el pedido venció va a «Te toca» (aceptarlo a ese precio o devolver).
 *
 * Los relojes se controlan pasando `now` a la operación (`createOrderIn`, `showcaseIn`,
 * `variantPrices`) o moviendo a mano las horas de la base, como si hubiera pasado el tiempo.
 */
import { randomUUID } from "node:crypto"
import {
  type Db,
  orderPayment,
  product,
  productVariant,
  promotion,
  promotionItem,
  saleOrder,
  saleOrderLine,
  saleOrderReturn,
  store,
  storeAgent,
  storeEvent,
  storeLink,
  storeMember,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { eq, sql } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createApp } from "./app.js"
import { CANCEL_GRACE_MS, cancelExpiredIn, EXPIRED_REASON } from "./automations.js"
import { createExchangeIn, exchangeInput } from "./exchanges.js"
import { memoryBuckets } from "./files.js"
import {
  changeInput,
  changeOrderIn,
  createOrderIn,
  lockOrder,
  orderInput,
  promotionUnitsUsed,
  recordGatewayPaymentIn,
  trySale,
  variantPrices,
} from "./orders.js"
import { promotionProfitsIn } from "./promotion-report.js"
import { seedDemoPromotions } from "./seed-promotions.js"
import { campaignInputIn } from "./sofi/campaigns-loop.js"
import { DEFAULT_CHOICES } from "./sofi/options.js"
import { bargainOf, newTrace, runTool } from "./sofi/tools.js"
import { recordReturn } from "./stock.js"
import { heldIn } from "./stock-holds.js"
import { showcaseIn } from "./storefront.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const SERVER = "https://servidor.gestoria.test"
const storeId = randomUUID()
const base = `/api/stores/${storeId}`
// biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
type Json = Record<string, any>

let db: TestDb
let app: ReturnType<typeof createApp>
const buckets = memoryBuckets()
const tokens = { rosa: "", lucia: "" }
type Who = keyof typeof tokens
let paymentMethodId = ""
let deliveryMethodId = ""

async function call(who: Who, method: string, path: string, body?: unknown) {
  const response = await app.request(`${SERVER}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      origin: WEB,
      authorization: `Bearer ${tokens[who]}`,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  return { status: response.status, json: (text ? JSON.parse(text) : {}) as Json }
}

const HOUR = 3_600_000
const iso = (ms: number) => new Date(ms).toISOString()

/** Un producto con una sola talla, su stock, su costo y su mínimo; devuelve su id y el de su variante. */
async function newProduct(
  name: string,
  listPriceCents: number,
  options: { stock?: number; costCents?: number | null; minPriceCents?: number | null } = {},
) {
  const made = await call("rosa", "POST", `${base}/products`, {
    name,
    listPriceCents,
    minPriceCents: options.minPriceCents ?? null,
    options: [{ name: "Talla", values: ["38"] }],
  })
  expect(made.status, JSON.stringify(made.json)).toBe(201)
  const id = made.json.product.id as string
  const detail = await call("rosa", "GET", `${base}/products/${id}`)
  const variantId = detail.json.product.variants[0].id as string
  const stock = options.stock ?? 20
  if (stock > 0)
    await call("rosa", "POST", `${base}/variants/${variantId}/movements`, {
      kind: "entry",
      quantity: stock,
    })
  // El costo sale del kardex: se corrige el promedio de lo que hay.
  if (options.costCents != null && stock > 0)
    await call("rosa", "POST", `${base}/variants/${variantId}/movements`, {
      kind: "cost_correction",
      unitCostCents: options.costCents,
      reason: "costo de la factura",
    })
  return { id, variantId }
}

const createPromo = (body: Json) =>
  call("rosa", "POST", `${base}/promotions`, {
    kind: "percent",
    value: 20,
    minQuantity: 1,
    startsAt: iso(Date.now() - HOUR),
    endsAt: iso(Date.now() + 48 * HOUR),
    ...body,
  })
const listPromos = async (who: Who = "rosa") =>
  (await call(who, "GET", `${base}/promotions`)).json.promotions as Json[]

/** Un pedido de Rosa por la operación de siempre, con el reloj que se le pase. */
const place = (variantId: string, quantity: number, now: Date, over: Json = {}) =>
  db.ownerDb.transaction((tx) =>
    createOrderIn(
      tx as unknown as Db,
      storeId,
      "u-rosa",
      orderInput.parse({
        customerName: "Julia Ramos",
        customerPhone: "+51 912 345 507",
        address: "Av. Caminos del Inca 1450, Surco",
        lines: [{ variantId, quantity }],
        deliveryMethodId,
        paymentMethodId,
        ...over,
      }),
      { now },
    ),
  )

const unitsUsed = async (promotionId: string, now = new Date()) =>
  (await promotionUnitsUsed(db.ownerDb, storeId, [promotionId], now)).get(promotionId) ?? 0

beforeAll(async () => {
  db = await startTestDb()
  const pair = await generateKeyPair("EdDSA", { crv: "Ed25519" })
  const jwk = { ...(await exportJWK(pair.publicKey)), alg: "EdDSA", kid: "k1" }
  app = createApp({
    appDb: db.appDb,
    ownerDb: db.ownerDb,
    account: { url: ACCOUNT, eventsSecret: "", keys: createLocalJWKSet({ keys: [jwk] }) },
    webURL: WEB,
    storage: buckets.store,
    attachments: buckets.attachments,
  })
  const iat = Math.floor(Date.now() / 1000)
  const people = {
    rosa: { id: "u-rosa", email: "rosa@calzados.test", name: "Rosa Quispe" },
    lucia: { id: "u-lucia", email: "lucia@calzados.test", name: "Lucía Torres" },
  }
  for (const who of Object.keys(people) as Who[]) {
    const p = people[who]
    tokens[who] = await new SignJWT({
      email: p.email,
      emailVerified: true,
      name: p.name,
      image: null,
    })
      .setProtectedHeader({ alg: "EdDSA", kid: "k1" })
      .setSubject(p.id)
      .setIssuer(ACCOUNT)
      .setAudience("gestoria")
      .setIssuedAt(iat)
      .setExpirationTime(iat + 900)
      .sign(pair.privateKey)
    await call(who, "GET", "/api/me")
  }
  await db.ownerDb
    .insert(store)
    .values({ id: storeId, name: "Calzados Rosa", currency: "PEN", createdBy: "u-rosa" })
  await db.ownerDb.insert(storeMember).values([
    { storeId, userId: "u-rosa", role: "owner" },
    { storeId, userId: "u-lucia", role: "sales", addedBy: "u-rosa" },
  ])
  await db.ownerDb.insert(storeLink).values({ name: "calzadosrosa", storeId, createdBy: "u-rosa" })
  await db.ownerDb.insert(storeAgent).values({ storeId, enabled: true, updatedBy: "u-rosa" })
  paymentMethodId = (
    await call("rosa", "POST", `${base}/payment-methods`, {
      name: "Yape",
      typeCode: "68",
      collection: "proof",
      details: "Yape al 987 654 321, a nombre de Rosa Quispe",
    })
  ).json.method.id
  deliveryMethodId = (
    await call("rosa", "POST", `${base}/delivery-methods`, {
      name: "Reparto",
      type: "DeliveryModeOwnFleet",
      cost: "fixed",
      priceCents: 1000,
    })
  ).json.method.id
}, 120_000)

afterAll(async () => {
  await db?.stop()
})

describe("crear, ver y terminar", () => {
  it("crea los tres tipos y la lista las separa en activas, programadas y terminadas", async () => {
    const a = await newProduct("Zapatilla lista", 12900)
    const b = await newProduct("Botín lista", 21900)
    const c = await newProduct("Mocasín lista", 14900)
    const active = await createPromo({
      name: "Cyber lista",
      items: [{ productId: a.id }],
    })
    expect(active.status, JSON.stringify(active.json)).toBe(201)
    const scheduled = await createPromo({
      name: "Precio especial lista",
      kind: "price",
      value: 17900,
      startsAt: iso(Date.now() + 24 * HOUR),
      endsAt: iso(Date.now() + 72 * HOUR),
      items: [{ productId: b.id }],
    })
    expect(scheduled.status).toBe(201)
    const quantity = await createPromo({
      name: "Lleva dos lista",
      kind: "quantity",
      minQuantity: 2,
      value: 12000,
      items: [{ productId: c.id }],
    })
    expect(quantity.status).toBe(201)
    const ended = await createPromo({
      name: "Terminada lista",
      items: [{ productId: (await newProduct("Sandalia lista", 8900)).id }],
    })
    const done = await call("rosa", "POST", `${base}/promotions/${ended.json.promotion.id}/end`)
    expect(done.status).toBe(200)

    const all = await listPromos()
    const byName = (name: string) => all.find((p) => p.name === name)!
    expect(byName("Cyber lista")).toMatchObject({ state: "active", kind: "percent", value: 20 })
    expect(byName("Precio especial lista")).toMatchObject({ state: "scheduled", kind: "price" })
    expect(byName("Lleva dos lista")).toMatchObject({ state: "active", minQuantity: 2 })
    expect(byName("Terminada lista").state).toBe("ended")
    // Un tipo mal escrito se dice en el campo.
    const bad = await createPromo({ name: "Mal", value: 95, items: [{ productId: a.id }] })
    expect(bad.status).toBe(400)
  })

  it("Ventas ve la lista, sin crear ni cambiar; solo se cambia lo que está al alcance", async () => {
    const p = await newProduct("Zapatilla ventas", 12900)
    const made = await createPromo({ name: "De Ventas", items: [{ productId: p.id }] })
    const sales = await listPromos("lucia")
    expect(sales.some((x) => x.name === "De Ventas")).toBe(true)
    const denied = await call("lucia", "POST", `${base}/promotions`, {
      name: "No",
      kind: "percent",
      value: 10,
      startsAt: iso(Date.now()),
      endsAt: iso(Date.now() + HOUR),
      items: [{ productId: p.id }],
    })
    expect(denied.status).toBe(403)
    const id = made.json.promotion.id
    expect(
      (await call("lucia", "PATCH", `${base}/promotions/${id}`, { name: "Otro" })).status,
    ).toBe(403)
    expect((await call("lucia", "POST", `${base}/promotions/${id}/end`)).status).toBe(403)
  })

  it("se alarga, se cambia y se termina; una programada que no empezó se quita", async () => {
    const p = await newProduct("Zapatilla alargar", 12900)
    const promo = (
      await createPromo({
        name: "Alargar",
        endsAt: iso(Date.now() + 2 * HOUR),
        items: [{ productId: p.id }],
      })
    ).json.promotion
    const longer = iso(Date.now() + 72 * HOUR)
    const patched = await call("rosa", "PATCH", `${base}/promotions/${promo.id}`, {
      endsAt: longer,
      name: "Alargada",
      value: 25,
    })
    expect(patched.status, JSON.stringify(patched.json)).toBe(200)
    expect(patched.json.promotion).toMatchObject({ name: "Alargada", value: 25 })
    expect(Date.parse(patched.json.promotion.endsAt)).toBe(Date.parse(longer))
    // Una que ya empezó no cambia su inicio.
    const moved = await call("rosa", "PATCH", `${base}/promotions/${promo.id}`, {
      startsAt: iso(Date.now() - 5 * HOUR),
    })
    expect(moved.status).toBe(409)
    // Terminar ahora: queda terminada y su producto vuelve a su precio.
    const ended = await call("rosa", "POST", `${base}/promotions/${promo.id}/end`)
    expect(ended.json).toMatchObject({ removed: false })
    expect((await listPromos()).find((x) => x.id === promo.id)!.state).toBe("ended")
    const prices = await variantPrices(db.ownerDb, storeId, "2026-12-01", [
      (await db.ownerDb.select().from(productVariant).where(eq(productVariant.productId, p.id)))[0]!
        .id,
    ])
    expect(prices[0]!.pricing.promotion).toBeNull()
    expect(
      (await call("rosa", "PATCH", `${base}/promotions/${promo.id}`, { name: "x" })).status,
    ).toBe(409)
    // Programada: «Terminar ahora» la quita.
    const later = (
      await createPromo({
        name: "Mañana",
        startsAt: iso(Date.now() + 24 * HOUR),
        endsAt: iso(Date.now() + 48 * HOUR),
        items: [{ productId: p.id }],
      })
    ).json.promotion
    expect((await call("rosa", "POST", `${base}/promotions/${later.id}/end`)).json.removed).toBe(
      true,
    )
    expect((await listPromos()).some((x) => x.id === later.id)).toBe(false)
  })
})

describe("un producto en una sola promoción por vez (D11)", () => {
  it("al elegirlo, su fila dice en cuál está; «Pasarla a esta» lo saca de la otra en la misma transacción", async () => {
    const p = await newProduct("Sandalia D11", 8900)
    const q = await newProduct("Botín D11", 21900)
    const first = (
      await createPromo({ name: "Primera D11", items: [{ productId: p.id }, { productId: q.id }] })
    ).json.promotion
    const preview = await call("rosa", "POST", `${base}/promotions/preview`, {
      kind: "percent",
      value: 10,
      startsAt: iso(Date.now()),
      endsAt: iso(Date.now() + 24 * HOUR),
      items: [{ productId: p.id }],
    })
    expect(preview.json.products[0].conflict).toMatchObject({
      promotionId: first.id,
      name: "Primera D11",
    })
    const body = {
      name: "Segunda D11",
      value: 10,
      items: [{ productId: p.id }],
      startsAt: iso(Date.now()),
      endsAt: iso(Date.now() + 24 * HOUR),
    }
    // Sin decidir, no entra: nunca queda en las dos.
    const refused = await createPromo(body)
    expect(refused.status).toBe(409)
    expect(refused.json.error).toMatchObject({ code: "PROMOTION_CONFLICT" })
    expect(refused.json.error.fields).toMatchObject({ [p.id]: "Primera D11" })
    expect((await listPromos()).some((x) => x.name === "Segunda D11")).toBe(false)
    // «Pasarla a esta».
    const moved = await createPromo({ ...body, moveProductIds: [p.id] })
    expect(moved.status, JSON.stringify(moved.json)).toBe(201)
    const all = await listPromos()
    const old = all.find((x) => x.id === first.id)!
    expect(old.items.map((i: Json) => i.productId)).toEqual([q.id])
    expect(all.find((x) => x.name === "Segunda D11")!.items.map((i: Json) => i.productId)).toEqual([
      p.id,
    ])
    // Con fechas que no se cruzan, entra sin aviso.
    const apart = await createPromo({
      ...body,
      name: "Después D11",
      startsAt: iso(Date.now() + 100 * HOUR),
      endsAt: iso(Date.now() + 120 * HOUR),
    })
    expect(apart.status).toBe(201)
  })

  it("alargar una promoción hasta cruzar otra se frena; ya cruzadas, no se tocan", async () => {
    const p = await newProduct("Zapatilla alargar D11", 12900)
    const soon = (
      await createPromo({
        name: "Ahora D11",
        endsAt: iso(Date.now() + 2 * HOUR),
        items: [{ productId: p.id }],
      })
    ).json.promotion
    await createPromo({
      name: "Luego D11",
      startsAt: iso(Date.now() + 3 * HOUR),
      endsAt: iso(Date.now() + 30 * HOUR),
      items: [{ productId: p.id }],
    })
    const clash = await call("rosa", "PATCH", `${base}/promotions/${soon.id}`, {
      endsAt: iso(Date.now() + 10 * HOUR),
    })
    expect(clash.status).toBe(409)
    expect(clash.json.error.code).toBe("PROMOTION_CONFLICT")
    // Un cambio de nombre no vuelve a mirar nada.
    expect(
      (await call("rosa", "PATCH", `${base}/promotions/${soon.id}`, { name: "Ahora D11 b" }))
        .status,
    ).toBe(200)
  })
})

describe("lo que te queda por par (solo con costos)", () => {
  it("dice cuánto queda, cuándo se pierde y cuándo falta el costo; Ventas no lo recibe", async () => {
    const zapatilla = await newProduct("Zapatilla margen", 12900, {
      costCents: 6800,
      minPriceCents: 11000,
    })
    const lona = await newProduct("Lona margen", 11900, { costCents: 9800 })
    const sandalia = await newProduct("Sandalia margen", 8900)
    const window = { startsAt: iso(Date.now()), endsAt: iso(Date.now() + 24 * HOUR) }
    const seen = await call("rosa", "POST", `${base}/promotions/preview`, {
      kind: "percent",
      value: 20,
      ...window,
      items: [{ productId: zapatilla.id }, { productId: lona.id }, { productId: sandalia.id }],
    })
    expect(seen.status, JSON.stringify(seen.json)).toBe(200)
    const [z, l, s] = seen.json.products as Json[]
    // 129 − 20 % = 103.20; costo 68: quedan 35.20; bajo el mínimo (110) por 6.80.
    expect(z).toMatchObject({
      listCents: 12900,
      priceCents: 10320,
      costCents: 6800,
      leftCents: 3520,
      belowMinCents: 680,
    })
    // 119 − 20 % = 95.20; costo 98: pierde 2.80.
    expect(l).toMatchObject({ priceCents: 9520, costCents: 9800, leftCents: -280 })
    // Sin costo: no se inventa uno.
    expect(s).toMatchObject({ priceCents: 7120, costCents: null, leftCents: null })
    // El costo de una compra es el del producto (como en la ficha).
    const entered = await newProduct("Botín entrada", 21900, { stock: 0 })
    const moved = await call("rosa", "POST", `${base}/variants/${entered.variantId}/movements`, {
      kind: "entry",
      quantity: 3,
      unitCostCents: 13500,
    })
    expect(moved.status, JSON.stringify(moved.json)).toBe(201)
    const byEntry = await call("rosa", "POST", `${base}/promotions/preview`, {
      kind: "price",
      value: 17900,
      ...window,
      items: [{ productId: entered.id }],
    })
    expect(byEntry.json.products[0]).toMatchObject({ costCents: 13500, leftCents: 4400 })
    // Con precio especial y «lleva más», el mismo cálculo.
    const price = await call("rosa", "POST", `${base}/promotions/preview`, {
      kind: "price",
      value: 9900,
      ...window,
      items: [{ productId: zapatilla.id }],
    })
    expect(price.json.products[0]).toMatchObject({ priceCents: 9900, leftCents: 3100 })
    // Ventas no puede preparar una promoción, y la lista que ve no trae costos.
    const sales = await call("lucia", "POST", `${base}/promotions/preview`, {
      kind: "percent",
      value: 20,
      ...window,
      items: [{ productId: zapatilla.id }],
    })
    expect(sales.status).toBe(403)
    expect(JSON.stringify(await listPromos("lucia"))).not.toMatch(/cost|leftCents/i)
  })
})

describe("alargar una promoción queda anotado", () => {
  const extended = async (promotionId: string) =>
    (
      await db.ownerDb.select().from(storeEvent).where(eq(storeEvent.action, "promotion.extended"))
    ).filter((e) => e.detail.promotionId === promotionId)

  it("anota quién, el fin de antes y el nuevo, también en una relámpago; acortar o editar no", async () => {
    const p = await newProduct("Zapatilla anota", 12900)
    const promo = (
      await createPromo({
        name: "Anota",
        endsAt: iso(Date.now() + 2 * HOUR),
        items: [{ productId: p.id }],
      })
    ).json.promotion
    const flash = (
      await createPromo({
        name: "Relámpago anota",
        kind: "price",
        value: 9000,
        flash: true,
        unitLimit: 5,
        payMinutes: 30,
        endsAt: iso(Date.now() + 3 * HOUR),
        items: [{ productId: (await newProduct("Sandalia anota", 8900, { stock: 9 })).id }],
      })
    ).json.promotion
    // Cambiar solo el nombre o acortar no es alargar.
    await call("rosa", "PATCH", `${base}/promotions/${promo.id}`, { name: "Anota 2" })
    await call("rosa", "PATCH", `${base}/promotions/${promo.id}`, {
      endsAt: iso(Date.now() + HOUR),
    })
    expect(await extended(promo.id)).toEqual([])
    const longer = iso(Date.now() + 48 * HOUR)
    expect(
      (await call("rosa", "PATCH", `${base}/promotions/${promo.id}`, { endsAt: longer })).status,
    ).toBe(200)
    const [event] = await extended(promo.id)
    expect(event).toMatchObject({ actorUserId: "u-rosa", subject: "Anota 2" })
    expect(event!.detail).toMatchObject({ flash: false, to: new Date(longer).toISOString() })
    expect(event!.createdAt).toBeInstanceOf(Date)
    const wasAcortada = (
      await db.ownerDb.select().from(promotion).where(eq(promotion.id, promo.id))
    )[0]!
    expect(wasAcortada.endsAt.toISOString()).toBe(new Date(longer).toISOString())
    expect(typeof event!.detail.from).toBe("string")
    expect(Date.parse(event!.detail.from as string)).toBeLessThan(Date.now() + 2 * HOUR)
    // La relámpago también.
    const flashLonger = iso(Date.now() + 5 * HOUR)
    await call("rosa", "PATCH", `${base}/promotions/${flash.id}`, { endsAt: flashLonger })
    const [again] = await extended(flash.id)
    expect(again!.detail).toMatchObject({
      flash: true,
      from: new Date(flash.endsAt).toISOString(),
      to: new Date(flashLonger).toISOString(),
    })
  })
})

describe("relámpago: el precio se gana al pedir (D12 a D14)", () => {
  it("separa lo que pide con el plazo para pagar y cuenta sus pares contra el tope", async () => {
    const p = await newProduct("Sandalia relámpago", 8900, { stock: 30 })
    const flash = (
      await createPromo({
        name: "Relámpago sandalias",
        kind: "price",
        value: 6900,
        flash: true,
        unitLimit: 5,
        payMinutes: 30,
        startsAt: iso(Date.now() - HOUR),
        endsAt: iso(Date.now() + 3 * HOUR),
        items: [{ productId: p.id }],
      })
    ).json.promotion
    const now = new Date()
    // La vitrina: hora de fin, hora del servidor y cuántas quedan (el tope de la oferta, no el stock).
    const seen = await showcaseIn(db.ownerDb, buckets.store, storeId, p.id, 60, now)
    expect(seen.product.variants[0]!.promotion).toMatchObject({
      flash: {
        endsAt: flash.endsAt,
        serverNow: now.toISOString(),
        remaining: 5,
        unitLimit: 5,
      },
    })
    expect(seen.product.variants[0]!.priceCents).toBe(6900)

    const first = await place(p.variantId, 2, now)
    expect(first.totalCents).toBe(6900 * 2 + 1000)
    // Separó sus pares y le dio 30 minutos, no las 24 horas de siempre.
    expect(first.heldUntil!.getTime()).toBe(now.getTime() + 30 * 60_000)
    expect(await unitsUsed(flash.id, now)).toBe(2)
    const after = await showcaseIn(db.ownerDb, buckets.store, storeId, p.id, 60, now)
    expect(after.product.variants[0]!.promotion!.flash!.remaining).toBe(3)

    // Pide más de las que quedan: no se mezclan dos precios en una línea.
    await expect(place(p.variantId, 4, now)).rejects.toMatchObject({ code: "VALIDATION_ERROR" })
    await expect(place(p.variantId, 4, now)).rejects.toThrow(/Solo quedan 3 a S\/\s69/)
    expect(await unitsUsed(flash.id, now)).toBe(2)
  })

  it("dos pedidos por el último par: uno se lo lleva, el otro vuelve al precio de siempre", async () => {
    const p = await newProduct("Botín último par", 21900, { stock: 10 })
    const flash = (
      await createPromo({
        name: "Último par",
        kind: "price",
        value: 17900,
        flash: true,
        unitLimit: 1,
        payMinutes: 15,
        endsAt: iso(Date.now() + 3 * HOUR),
        items: [{ productId: p.id }],
      })
    ).json.promotion
    const now = new Date()
    const results = await Promise.allSettled([
      place(p.variantId, 1, now),
      place(p.variantId, 1, now),
    ])
    const ok = results.filter((r) => r.status === "fulfilled")
    const failed = results.filter((r) => r.status === "rejected")
    // Uno se lleva el par a S/ 179; el otro pidió justo a la vez y ya no hay oferta: su precio es el de lista.
    expect(ok.length).toBe(2)
    const totals = ok
      .map((r) => (r as PromiseFulfilledResult<{ totalCents: number }>).value.totalCents)
      .sort()
    expect(failed.length).toBe(0)
    expect(totals).toEqual([17900 + 1000, 21900 + 1000])
    expect(await unitsUsed(flash.id, now)).toBe(1)
    const seen = await showcaseIn(db.ownerDb, buckets.store, storeId, p.id, 60, now)
    // Se acabaron las de oferta: la vitrina vuelve al precio de siempre y el contador se va.
    expect(seen.product.variants[0]!.promotion).toBeNull()
    expect(seen.product.variants[0]!.priceCents).toBe(21900)
  })

  it("un pedido anulado o vencido devuelve sus pares a la oferta", async () => {
    const p = await newProduct("Sandalia anulada", 8900, { stock: 10 })
    const flash = (
      await createPromo({
        name: "Anulada",
        kind: "price",
        value: 6900,
        flash: true,
        unitLimit: 2,
        payMinutes: 30,
        endsAt: iso(Date.now() + 3 * HOUR),
        items: [{ productId: p.id }],
      })
    ).json.promotion
    const now = new Date()
    const one = await place(p.variantId, 1, now)
    const two = await place(p.variantId, 1, now)
    expect(await unitsUsed(flash.id, now)).toBe(2)
    // Vence lo separado: sus pares vuelven aunque gestorIA todavía no lo anule.
    expect(await unitsUsed(flash.id, new Date(now.getTime() + 31 * 60_000))).toBe(0)
    // Anulado a mano: vuelve la oferta si todavía corre.
    expect(
      (await call("rosa", "POST", `${base}/orders/${one.id}/cancel`, { reason: "Ya no lo quiso" }))
        .status,
    ).toBe(200)
    expect(await unitsUsed(flash.id, now)).toBe(1)
    const again = await place(p.variantId, 1, now)
    expect(again.totalCents).toBe(6900 + 1000)
    expect(two.id).not.toBe(again.id)
  })

  it("el fin de la oferta en medio de un pedido no lo cambia: conserva su precio hasta que vence lo separado", async () => {
    const p = await newProduct("Sandalia fin", 8900, { stock: 10 })
    const flash = (
      await createPromo({
        name: "Fin en medio",
        kind: "price",
        value: 6900,
        flash: true,
        payMinutes: 30,
        endsAt: iso(Date.now() + 3 * HOUR),
        items: [{ productId: p.id }],
      })
    ).json.promotion
    const now = new Date()
    const order = await place(p.variantId, 1, now)
    expect(order.totalCents).toBe(7900)
    // La oferta termina.
    await db.ownerDb
      .update(promotion)
      .set({ startsAt: new Date(now.getTime() - 5 * HOUR), endsAt: new Date(now.getTime() - 1000) })
      .where(eq(promotion.id, flash.id))
    const prices = await variantPrices(db.ownerDb, storeId, "2026-12-01", [p.variantId])
    expect(prices[0]!.pricing.promotion).toBeNull()
    const [row] = await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.id, order.id))
    expect(row).toMatchObject({ totalCents: 7900, state: "to_pay" })
    // Quien pide ahora paga el de siempre.
    const late = await place(p.variantId, 1, new Date())
    expect(late.totalCents).toBe(8900 + 1000)
    // Paga con la oferta ya terminada, dentro de sus 30 minutos: queda pagado a S/ 69.
    const form = new FormData()
    form.set("amountCents", "7900")
    form.set("operation", "1234567")
    const receipt = await app.request(`${SERVER}${base}/orders/${order.id}/receipt`, {
      method: "POST",
      headers: { origin: WEB, authorization: `Bearer ${tokens.rosa}` },
      body: form,
    })
    expect(receipt.status).toBe(200)
    const orderJson = ((await receipt.json()) as Json).order
    const pay = orderJson.payments.find((x: Json) => x.status === "to_confirm")
    const reviewed = await call(
      "rosa",
      "POST",
      `${base}/orders/${order.id}/payments/${pay.id}/review`,
      {
        decision: "confirm",
        notify: false,
      },
    )
    expect(reviewed.status, JSON.stringify(reviewed.json)).toBe(200)
    expect(reviewed.json.order).toMatchObject({ state: "to_ship", paid: true, totalCents: 7900 })
  })

  it("la vitrina lo cuenta a la hora del servidor y el carrito avisa si el precio cambió antes de pedir (CART_CHANGED)", async () => {
    const p = await newProduct("Sandalia carrito", 8900, { stock: 10 })
    const flash = (
      await createPromo({
        name: "Carrito relámpago",
        kind: "price",
        value: 6900,
        flash: true,
        payMinutes: 30,
        endsAt: iso(Date.now() + 3 * HOUR),
        items: [{ productId: p.id }],
      })
    ).json.promotion
    const make = await call("rosa", "POST", "/public/stores/calzadosrosa/carts", {})
    const path = `/public/stores/calzadosrosa/carts/${make.json.cart.id}`
    const key = make.json.key as string
    const cart = (method: string, sub: string, body: unknown) =>
      app.request(`${SERVER}${path}${sub}`, {
        method,
        headers: {
          "content-type": "application/json",
          origin: WEB,
          authorization: `Bearer ${key}`,
        },
        body: JSON.stringify(body),
      })
    const lines = await cart("PUT", "/lines", {
      version: 1,
      lines: [{ variantId: p.variantId, quantity: 1 }],
    })
    const withLines = (await lines.json()) as Json
    expect(withLines.cart.lines[0].promotion).toMatchObject({
      name: "Carrito relámpago",
      flash: { endsAt: flash.endsAt, remaining: null },
    })
    expect(withLines.cart.lines[0].unitCents).toBe(6900)
    expect(typeof withLines.cart.lines[0].promotion.flash.serverNow).toBe("string")
    const delivery = await cart("PUT", "/delivery", {
      version: 2,
      deliveryMethodId,
      address: "Av. Los Olivos 123",
      customerName: "Ana",
      customerPhone: "987654321",
    })
    expect(delivery.status).toBe(200)
    // La oferta termina mientras la clienta mira el carrito.
    await db.ownerDb
      .update(promotion)
      .set({ startsAt: new Date(Date.now() - 5 * HOUR), endsAt: new Date(Date.now() - 1000) })
      .where(eq(promotion.id, flash.id))
    const stale = await cart("POST", "/orders", {
      version: 3,
      paymentMethodId,
      seenTotalCents: 7900,
    })
    expect(stale.status).toBe(409)
    expect(((await stale.json()) as Json).error.code).toBe("CART_CHANGED")
    // No se pidió nada a ciegas; con el total nuevo a la vista, sí.
    const view = (await (await cart("GET", "", undefined)).json()) as Json
    expect(view.cart.state).toBe("editing")
    expect(view.cart.quote.totalCents).toBe(9900)
    const fresh = await cart("POST", "/orders", {
      version: 3,
      paymentMethodId,
      seenTotalCents: 9900,
    })
    expect(fresh.status).toBe(201)
    expect(((await fresh.json()) as Json).cart.order.totalCents).toBe(9900)
  })
})

describe("ponerle tope a una relámpago que no lo tenía", () => {
  it("el tope no baja de lo ya pedido, igual que cuando ya había tope", async () => {
    const p = await newProduct("Sandalia sin tope", 8900, { stock: 30 })
    const flash = (
      await createPromo({
        name: "Relámpago sin tope",
        kind: "price",
        value: 6900,
        flash: true,
        payMinutes: 30,
        endsAt: iso(Date.now() + 3 * HOUR),
        items: [{ productId: p.id }],
      })
    ).json.promotion
    expect(flash.unitLimit).toBeNull()
    await place(p.variantId, 3, new Date())
    const low = await call("rosa", "PATCH", `${base}/promotions/${flash.id}`, { unitLimit: 2 })
    expect(low.status, JSON.stringify(low.json)).toBe(400)
    expect(JSON.stringify(low.json)).toContain("Ya se pidieron 3")
    const ok = await call("rosa", "PATCH", `${base}/promotions/${flash.id}`, { unitLimit: 3 })
    expect(ok.status, JSON.stringify(ok.json)).toBe(200)
    expect(ok.json.promotion.unitLimit).toBe(3)
  })
})

describe("cambiar un pedido de relámpago y varias promociones cruzadas", () => {
  it("cambiar solo la dirección de un pedido de relámpago vencida no le sube el precio", async () => {
    const p = await newProduct("Sandalia cambio", 8900, { stock: 30 })
    const flash = (
      await createPromo({
        name: "Relámpago cambio",
        kind: "price",
        value: 6900,
        flash: true,
        unitLimit: 5,
        payMinutes: 30,
        endsAt: iso(Date.now() + 3 * HOUR),
        items: [{ productId: p.id }],
      })
    ).json.promotion
    const order = await place(p.variantId, 2, new Date())
    expect(order.totalCents).toBe(6900 * 2 + 1000)
    // La relámpago vence antes de que la clienta cambie su dirección.
    await db.ownerDb
      .update(promotion)
      .set({ endsAt: new Date(Date.now() - 60_000), startsAt: new Date(Date.now() - 2 * HOUR) })
      .where(eq(promotion.id, flash.id))
    const changed = await db.ownerDb.transaction((tx) =>
      changeOrderIn(
        tx as unknown as Db,
        storeId,
        "u-rosa",
        order.id,
        changeInput.parse({
          lines: [{ variantId: p.variantId, quantity: 2 }],
          deliveryMethodId,
          address: "Jr. Otra dirección 99, Surco",
        }),
      ),
    )
    expect(changed).toBeDefined()
    const [row] = await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.id, order.id))
    expect(row!.totalCents).toBe(6900 * 2 + 1000)
    const [line] = await db.ownerDb
      .select()
      .from(saleOrderLine)
      .where(eq(saleOrderLine.orderId, order.id))
    expect(line).toMatchObject({
      autoUnitCents: 6900,
      unitCents: 6900,
      promotionId: flash.id,
      promotionName: "Relámpago cambio",
    })
  })

  it("bajar la cantidad de un pedido de relámpago vencida quita lo que sobra al precio con que se anotó", async () => {
    const p = await newProduct("Sandalia baja", 8900, { stock: 30 })
    const flash = (
      await createPromo({
        name: "Relámpago baja",
        kind: "price",
        value: 6900,
        flash: true,
        unitLimit: 5,
        payMinutes: 30,
        endsAt: iso(Date.now() + 3 * HOUR),
        items: [{ productId: p.id }],
      })
    ).json.promotion
    const order = await place(p.variantId, 3, new Date())
    await db.ownerDb
      .update(promotion)
      .set({ endsAt: new Date(Date.now() - 60_000), startsAt: new Date(Date.now() - 2 * HOUR) })
      .where(eq(promotion.id, flash.id))
    await db.ownerDb.transaction((tx) =>
      changeOrderIn(
        tx as unknown as Db,
        storeId,
        "u-rosa",
        order.id,
        changeInput.parse({ lines: [{ variantId: p.variantId, quantity: 1 }], deliveryMethodId }),
      ),
    )
    const [row] = await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.id, order.id))
    expect(row!.totalCents).toBe(6900 + 1000)
    const [line] = await db.ownerDb
      .select()
      .from(saleOrderLine)
      .where(eq(saleOrderLine.orderId, order.id))
    expect(line).toMatchObject({ quantity: 1, autoUnitCents: 6900, promotionId: flash.id })
  })

  it("con dos promociones cruzadas en un producto, gana la que deja el precio más bajo, no la de mayor valor", async () => {
    const p = await newProduct("Zapatilla cruzada", 12900, { stock: 30 })
    const other = await newProduct("Zapatilla de paso", 12900, { stock: 30 })
    const a = (
      await createPromo({
        name: "Precio alto",
        kind: "price",
        value: 12000,
        items: [{ productId: p.id }],
      })
    ).json.promotion
    const b = (
      await createPromo({
        name: "Treinta por ciento",
        kind: "percent",
        value: 30,
        items: [{ productId: other.id }],
      })
    ).json.promotion
    // Cruzadas de antes (se respetan hasta vencer): la segunda se pasa al mismo producto.
    await db.ownerDb
      .update(promotionItem)
      .set({ productId: p.id })
      .where(eq(promotionItem.promotionId, b.id))
    expect(a.id).not.toBe(b.id)
    const order = await place(p.variantId, 1, new Date())
    // 30 % de 129.00 = 90.30; la otra dejaba 120.00.
    expect(order.totalCents).toBe(9030 + 1000)
    const [line] = await db.ownerDb
      .select()
      .from(saleOrderLine)
      .where(eq(saleOrderLine.orderId, order.id))
    expect(line).toMatchObject({ promotionId: b.id, promotionName: "Treinta por ciento" })
    // Se retira la cruzada para no ensuciar la prueba de que ninguna corre a la vez.
    await db.ownerDb
      .update(promotion)
      .set({
        startsAt: new Date(Date.now() - 3 * 24 * HOUR),
        endsAt: new Date(Date.now() - 2 * 24 * HOUR),
      })
      .where(eq(promotion.id, b.id))
  })
})

describe("un cambio no usa la relámpago y guarda la promoción normal", () => {
  it("lo que se lleva en un cambio va a precio de lista si estaba en relámpago, y con su promoción normal si la tiene", async () => {
    const bought = await newProduct("Comprada de cambio", 10000, { stock: 10 })
    const inFlash = await newProduct("Con relámpago de cambio", 10000, { stock: 10 })
    const inSale = await newProduct("Con rebaja de cambio", 10000, { stock: 10 })
    const flash = (
      await createPromo({
        name: "Relámpago no vale en cambios",
        kind: "price",
        value: 5000,
        flash: true,
        unitLimit: 3,
        payMinutes: 30,
        endsAt: iso(Date.now() + 3 * HOUR),
        items: [{ productId: inFlash.id }],
      })
    ).json.promotion
    const sale = (
      await createPromo({
        name: "Rebaja normal",
        kind: "percent",
        value: 20,
        items: [{ productId: inSale.id }],
      })
    ).json.promotion
    const order = await place(bought.variantId, 1, new Date())
    await db.ownerDb.update(saleOrder).set({ state: "delivered" }).where(eq(saleOrder.id, order.id))
    const made = await db.ownerDb.transaction((tx) =>
      createExchangeIn(
        tx as unknown as Db,
        storeId,
        "u-rosa",
        order.id,
        exchangeInput.parse({
          reason: "Le quedó chica",
          returns: [{ variantId: bought.variantId, quantity: 1 }],
          takes: [
            { variantId: inFlash.variantId, quantity: 1 },
            { variantId: inSale.variantId, quantity: 1 },
          ],
          deliveryMethodId,
          address: "Av. Primavera 123",
          storePaysDelivery: true,
        }),
      ),
    )
    const lines = await db.ownerDb
      .select()
      .from(saleOrderLine)
      .where(eq(saleOrderLine.orderId, (made as { id: string }).id))
      .orderBy(saleOrderLine.position)
    expect(lines).toHaveLength(2)
    // La relámpago no vale: a su precio de siempre, sin promoción ni unidades gastadas.
    expect(lines[0]).toMatchObject({ autoUnitCents: 10000, promotionId: null })
    expect(await unitsUsed(flash.id)).toBe(0)
    // La normal sí, y queda anotada en la línea.
    expect(lines[1]).toMatchObject({
      autoUnitCents: 8000,
      promotionId: sale.id,
      promotionName: "Rebaja normal",
    })
  })
})

describe("una tienda que no eligió su garantía no la afirma", () => {
  it("la vitrina no pone línea, la ficha lo dice y la línea vendida no copia nada", async () => {
    const p = await newProduct("Sin política de garantía", 9900, { stock: 5 })
    const seen = await showcaseIn(db.ownerDb, buckets.store, storeId, p.id, 60, new Date())
    expect(seen.product.warranty).toBeNull()
    const sheet = await call("rosa", "GET", `${base}/products/${p.id}`)
    expect(sheet.json.product.warrantyNow.line).toBe("La tienda aún no eligió su garantía")
    const order = await place(p.variantId, 1, new Date())
    const [line] = await db.ownerDb
      .select()
      .from(saleOrderLine)
      .where(eq(saleOrderLine.orderId, order.id))
    expect(line!.warranty).toBeNull()
  })
})

describe("un pago que llega con la relámpago vencida (D15)", () => {
  /** Un pedido de relámpago por pagar que venció y gestorIA anuló. */
  async function expiredOrder(name: string, stock = 10) {
    const p = await newProduct(name, 8900, { stock })
    const flash = (
      await createPromo({
        name: `Relámpago ${name}`,
        kind: "price",
        value: 6900,
        flash: true,
        unitLimit: 5,
        payMinutes: 15,
        endsAt: iso(Date.now() + 3 * HOUR),
        items: [{ productId: p.id }],
      })
    ).json.promotion
    const order = await place(p.variantId, 1, new Date())
    await db.ownerDb
      .update(saleOrder)
      .set({ heldUntil: new Date(Date.now() - 60_000) })
      .where(eq(saleOrder.id, order.id))
    expect(
      await cancelExpiredIn(db.ownerDb, storeId, new Date(Date.now() + CANCEL_GRACE_MS)),
    ).toBeGreaterThanOrEqual(1)
    const [row] = await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.id, order.id))
    expect(row).toMatchObject({ state: "cancelled", cancelReason: EXPIRED_REASON })
    return { p, flash, order }
  }
  const arrive = (orderId: string, ref: string, amountCents = 7900) =>
    db.ownerDb.transaction((tx) =>
      recordGatewayPaymentIn(
        tx as unknown as Db,
        storeId,
        "mercadopago",
        { ref, amountCents, currency: "PEN" },
        { attemptId: null, orderId },
      ),
    )
  const toDo = async (orderId: string) =>
    ((await call("rosa", "GET", `${base}/home`)).json.toDo as Json[]).filter(
      (x) => x.kind === "payment" && x.orderId === orderId,
    )
  const detail = async (id: string) =>
    (await call("rosa", "GET", `${base}/orders/${id}`)).json.order as Json

  it("va a «Te toca» sin confirmarse ni cobrarse sola, y aceptarlo a ese precio revive el pedido", async () => {
    const { order, flash } = await expiredOrder("Aceptar")
    await arrive(order.id, "mp-aceptar-1")
    const items = await toDo(order.id)
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ expired: true, amountCents: 7900, byLink: true })
    // Sigue anulado y sus pares siguen fuera de la oferta: nada se aceptó solo.
    expect(await detail(order.id)).toMatchObject({ state: "cancelled", flashExpired: true })
    expect(await unitsUsed(flash.id)).toBe(0)

    const accepted = await call(
      "rosa",
      "POST",
      `${base}/orders/${order.id}/payments/${items[0]!.paymentId}/review`,
      { decision: "confirm", acceptExpired: true, notify: false },
    )
    expect(accepted.status, JSON.stringify(accepted.json)).toBe(200)
    expect(accepted.json.order).toMatchObject({
      state: "to_ship",
      paid: true,
      totalCents: 7900,
      cancelReason: null,
    })
    // Sus pares vuelven a contar en la oferta, a lo que se vendió.
    expect(await unitsUsed(flash.id)).toBe(1)
    expect(await toDo(order.id)).toHaveLength(0)
    // No quedó nada por devolver.
    const home = (await call("rosa", "GET", `${base}/home`)).json.toDo as Json[]
    expect(home.some((x) => x.kind === "refund_due" && x.orderId === order.id)).toBe(false)
  })

  it("devolver confirma que el dinero llegó y queda por devolver; el pedido sigue anulado", async () => {
    const { order, flash } = await expiredOrder("Devolver")
    await arrive(order.id, "mp-devolver-1")
    const [item] = await toDo(order.id)
    const back = await call(
      "rosa",
      "POST",
      `${base}/orders/${order.id}/payments/${item!.paymentId}/review`,
      { decision: "confirm", notify: false },
    )
    expect(back.status, JSON.stringify(back.json)).toBe(200)
    expect(back.json.order.state).toBe("cancelled")
    const home = (await call("rosa", "GET", `${base}/home`)).json.toDo as Json[]
    expect(home.find((x) => x.kind === "refund_due" && x.orderId === order.id)).toMatchObject({
      cents: 7900,
      cancelled: true,
    })
    expect(await unitsUsed(flash.id)).toBe(0)
  })

  it("si ya no hay stock no se revive: se devuelve; decir «aceptar» en uno que no venció en relámpago no vale", async () => {
    const { order, p } = await expiredOrder("Sin stock", 1)
    await arrive(order.id, "mp-sin-stock-1")
    // Se vendió el único par que quedaba mientras tanto.
    await db.ownerDb.execute(sql`update product_variant set stock = 0 where id = ${p.variantId}`)
    const [item] = await toDo(order.id)
    const denied = await call(
      "rosa",
      "POST",
      `${base}/orders/${order.id}/payments/${item!.paymentId}/review`,
      { decision: "confirm", acceptExpired: true, notify: false },
    )
    expect(denied.status).toBe(409)
    expect(denied.json.error.code).toBe("NOT_ENOUGH_STOCK")
    // El pago sigue esperando a una persona y el pedido, anulado.
    expect(await detail(order.id)).toMatchObject({ state: "cancelled" })
    expect(await toDo(order.id)).toHaveLength(1)
    // Un pedido común nunca se revive así.
    const plain = await newProduct("Zapatilla común", 12900)
    const normal = await place(plain.variantId, 1, new Date())
    await call("rosa", "POST", `${base}/orders/${normal.id}/cancel`, { reason: "Ya no lo quiso" })
    await arrive(normal.id, "mp-comun-1", 13900)
    const [common] = await toDo(normal.id)
    expect(common!.expired).toBe(false)
    const refused = await call(
      "rosa",
      "POST",
      `${base}/orders/${normal.id}/payments/${common!.paymentId}/review`,
      { decision: "confirm", acceptExpired: true, notify: false },
    )
    expect(refused.status).toBe(409)
    expect(refused.json.error.code).toBe("NOT_EXPIRED")
  })

  it("uno anulado a mano no se ofrece como vencido; y si las unidades ya se vendieron, avisa cuántas quedan sin frenar", async () => {
    // Anulado a mano: el pago se confirma como siempre.
    const p = await newProduct("Anulado a mano", 8900, { stock: 10 })
    const flash = (
      await createPromo({
        name: "Relámpago a mano",
        kind: "price",
        value: 6900,
        flash: true,
        unitLimit: 1,
        payMinutes: 15,
        endsAt: iso(Date.now() + 3 * HOUR),
        items: [{ productId: p.id }],
      })
    ).json.promotion
    const manual = await place(p.variantId, 1, new Date())
    await call("rosa", "POST", `${base}/orders/${manual.id}/cancel`, { reason: "Ya no lo quiso" })
    await arrive(manual.id, "mp-manual-1")
    const [mine] = await toDo(manual.id)
    expect(mine).toMatchObject({ expired: false })
    expect(await detail(manual.id)).toMatchObject({ flashExpired: false, flashOver: null })
    const refused = await call(
      "rosa",
      "POST",
      `${base}/orders/${manual.id}/payments/${mine!.paymentId}/review`,
      { decision: "confirm", acceptExpired: true, notify: false },
    )
    expect(refused.status).toBe(409)
    expect(refused.json.error.code).toBe("NOT_EXPIRED")

    // Vencido de verdad, pero el único par de la oferta ya lo tiene otro pedido.
    const q = await newProduct("Vencido y vendido", 8900, { stock: 10 })
    await createPromo({
      name: "Relámpago vendida",
      kind: "price",
      value: 6900,
      flash: true,
      unitLimit: 1,
      payMinutes: 15,
      endsAt: iso(Date.now() + 3 * HOUR),
      items: [{ productId: q.id }],
    })
    const late = await place(q.variantId, 1, new Date())
    await db.ownerDb
      .update(saleOrder)
      .set({ heldUntil: new Date(Date.now() - 60_000) })
      .where(eq(saleOrder.id, late.id))
    await cancelExpiredIn(db.ownerDb, storeId, new Date(Date.now() + CANCEL_GRACE_MS))
    expect(await detail(late.id)).toMatchObject({ flashExpired: true, flashOver: null })
    await place(q.variantId, 1, new Date())
    expect(await detail(late.id)).toMatchObject({
      flashExpired: true,
      flashOver: { name: "Relámpago vendida", left: 0, units: 1 },
    })
    // Avisa, no frena: aceptarlo sigue siendo decisión de la persona.
    await arrive(late.id, "mp-vendida-1")
    const [item] = await toDo(late.id)
    const accepted = await call(
      "rosa",
      "POST",
      `${base}/orders/${late.id}/payments/${item!.paymentId}/review`,
      { decision: "confirm", acceptExpired: true, notify: false },
    )
    expect(accepted.status, JSON.stringify(accepted.json)).toBe(200)
    expect(flash.id).toBeTruthy()
  })

  it("el mismo aviso dos veces no cobra dos veces; un segundo pago distinto queda por devolver", async () => {
    const { order } = await expiredOrder("Pago doble")
    await arrive(order.id, "mp-doble-1")
    await arrive(order.id, "mp-doble-1")
    const rows = await db.ownerDb
      .select()
      .from(orderPayment)
      .where(eq(orderPayment.orderId, order.id))
    expect(rows).toHaveLength(1)
    // Lo acepta; si la clienta vuelve a pagar con otro pago, no se confirma solo ni se cobra otra vez.
    const [item] = await toDo(order.id)
    await call("rosa", "POST", `${base}/orders/${order.id}/payments/${item!.paymentId}/review`, {
      decision: "confirm",
      acceptExpired: true,
      notify: false,
    })
    await arrive(order.id, "mp-doble-2")
    const second = (await detail(order.id)).payments.filter((x: Json) => x.status === "to_confirm")
    expect(second).toHaveLength(1)
    const confirmed = await call(
      "rosa",
      "POST",
      `${base}/orders/${order.id}/payments/${second[0].id}/review`,
      { decision: "confirm", notify: false },
    )
    expect(confirmed.status).toBe(200)
    const home = (await call("rosa", "GET", `${base}/home`)).json.toDo as Json[]
    expect(home.find((x) => x.kind === "refund_due" && x.orderId === order.id)).toMatchObject({
      cents: 7900,
    })
  })
})

describe("Sofi con la relámpago", () => {
  it("le llega con su hora de fin en palabras y cuántas quedan", async () => {
    const p = await newProduct("Sandalia Sofi relámpago", 8900)
    await createPromo({
      name: "Relámpago Sofi",
      kind: "price",
      value: 6900,
      flash: true,
      unitLimit: 20,
      payMinutes: 30,
      endsAt: iso(Date.now() + 3 * HOUR),
      items: [{ productId: p.id }],
    })
    await place(p.variantId, 3, new Date())
    const reply = JSON.parse(
      await runTool(
        {
          appDb: db.appDb,
          storeId,
          conversationId: randomUUID(),
          test: false,
          channel: "whatsapp",
          currency: "PEN",
          today: "2026-12-01",
          link: { adapters: {} as never, secretsKey: null, apiURL: "https://x.test" },
          shownQuotes: new Set(),
          timeZone: "America/Lima",
          now: new Date(),
          offer: null,
          offerDeadline: new Date(),
          bargain: bargainOf([], "PEN"),
          choices: DEFAULT_CHOICES,
          answers: [],
          lastCustomerMessageId: null,
          briefId: null,
          trace: newTrace(),
        },
        "search_products",
        JSON.stringify({ text: "Sandalia Sofi relámpago" }),
      ),
    )
    const found = reply.products.find((x: Json) => x.name === "Sandalia Sofi relámpago")
    expect(found.promocion).toMatch(
      /Relámpago Sofi \(precio especial, ya incluido\), hasta (hoy|mañana) a las /,
    )
    expect(found.promocion).toContain("quedan 17 de 20 a ese precio")
    expect(found.price).toMatch(/69/)
  })

  it("una promoción por cantidad dice «llevando N, cada uno a S/ X», sin «ya incluido»", async () => {
    const p = await newProduct("Sandalia Sofi cantidad", 8900)
    await createPromo({
      name: "Lleva tres",
      kind: "quantity",
      value: 6000,
      minQuantity: 3,
      endsAt: iso(Date.now() + 3 * HOUR),
      items: [{ productId: p.id }],
    })
    const reply = JSON.parse(
      await runTool(
        {
          appDb: db.appDb,
          storeId,
          conversationId: randomUUID(),
          test: false,
          channel: "whatsapp",
          currency: "PEN",
          today: "2026-12-01",
          link: { adapters: {} as never, secretsKey: null, apiURL: "https://x.test" },
          shownQuotes: new Set(),
          timeZone: "America/Lima",
          now: new Date(),
          offer: null,
          offerDeadline: new Date(),
          bargain: bargainOf([], "PEN"),
          choices: DEFAULT_CHOICES,
          answers: [],
          lastCustomerMessageId: null,
          briefId: null,
          trace: newTrace(),
        },
        "search_products",
        JSON.stringify({ text: "Sandalia Sofi cantidad" }),
      ),
    )
    const found = reply.products.find((x: Json) => x.name === "Sandalia Sofi cantidad")
    expect(found.promocion).toMatch(/Lleva tres \(llevando 3, cada uno a S\/\s60(\.00)?\), hasta /)
    expect(found.promocion).not.toContain("ya incluido")
  })
})

describe("Argos y Sofi con la relámpago (D20)", () => {
  it("Argos no ofrece una relámpago: ni la cuenta en su precio ni la anuncia; una común de mañana sí", async () => {
    const flashy = await newProduct("Sandalia Argos", 8900)
    const plain = await newProduct("Zapatilla Argos", 12900)
    await createPromo({
      name: "Relámpago Argos",
      kind: "price",
      value: 6900,
      flash: true,
      payMinutes: 30,
      endsAt: iso(Date.now() + 3 * HOUR),
      items: [{ productId: flashy.id }],
    })
    const tomorrow = Date.now() + 24 * HOUR
    await createPromo({
      name: "Cyber Argos",
      startsAt: iso(tomorrow - 2 * HOUR),
      endsAt: iso(tomorrow + 48 * HOUR),
      items: [{ productId: plain.id }],
    })
    const input = await campaignInputIn(db.ownerDb, storeId, new Date())
    const sandalia = input.products.find((p) => p.id === flashy.id)!
    // La relámpago no entra: ni como promoción ni en lo que cuesta hoy o mañana.
    expect(sandalia.promotions).toEqual([])
    expect(sandalia.variants[0]).toMatchObject({ autoCents: 8900, tomorrowCents: 8900 })
    const zapatilla = input.products.find((p) => p.id === plain.id)!
    expect(zapatilla.promotions.map((x) => x.name)).toEqual(["Cyber Argos"])
    expect(zapatilla.variants[0]!.autoCents).toBe(12900)
  })
})

describe("la demo de Calzados Rosa", () => {
  it("siembra la relámpago con tope y la terminada, y no se duplica", async () => {
    await newProduct("Botín de cuero marrón", 21900)
    await newProduct("Zapatilla urbana", 12900)
    await db.ownerDb.transaction((tx) => seedDemoPromotions(tx as unknown as Db, storeId))
    await db.ownerDb.transaction((tx) => seedDemoPromotions(tx as unknown as Db, storeId))
    const all = await listPromos()
    const flash = all.filter((p) => p.name === "Relámpago botines")
    expect(flash).toHaveLength(1)
    expect(flash[0]).toMatchObject({ state: "active", flash: true, unitLimit: 6, payMinutes: 30 })
    expect(all.find((p) => p.name === "Zapatillas de fiestas patrias")!.state).toBe("ended")
  })
})

it("no deja huérfano ningún producto en dos promociones que corran a la vez", async () => {
  const rows = await db.ownerDb
    .select({
      productId: promotionItem.productId,
      id: promotion.id,
      startsAt: promotion.startsAt,
      endsAt: sql<Date>`least(${promotion.endsAt}, coalesce(${promotion.endedAt}, ${promotion.endsAt}))`,
    })
    .from(promotionItem)
    .innerJoin(promotion, eq(promotion.id, promotionItem.promotionId))
  const by = Map.groupBy(rows, (r) => r.productId)
  for (const [, list] of by)
    for (const a of list)
      for (const b of list)
        if (a.id !== b.id)
          expect(a.startsAt < new Date(b.endsAt) && new Date(b.startsAt) < new Date(a.endsAt)).toBe(
            false,
          )
})

describe("una variante en dos líneas del pedido: lo anotado y lo añadido a otro precio", () => {
  /** Una relámpago de 50 sobre 80, que vence después de anotar un par. */
  async function expiredFlash(name: string) {
    const p = await newProduct(name, 8000, { stock: 30 })
    const flash = (
      await createPromo({
        name: `Relámpago ${name}`,
        kind: "price",
        value: 5000,
        flash: true,
        unitLimit: 5,
        payMinutes: 30,
        endsAt: iso(Date.now() + 3 * HOUR),
        items: [{ productId: p.id }],
      })
    ).json.promotion
    const order = await place(p.variantId, 1, new Date())
    expect(order.totalCents).toBe(5000 + 1000)
    await db.ownerDb
      .update(promotion)
      .set({ endsAt: new Date(Date.now() - 60_000), startsAt: new Date(Date.now() - 2 * HOUR) })
      .where(eq(promotion.id, flash.id))
    return { p, flash, order }
  }
  const change = (orderId: string, variantId: string, quantity: number) =>
    db.ownerDb.transaction((tx) =>
      changeOrderIn(
        tx as unknown as Db,
        storeId,
        "u-rosa",
        orderId,
        changeInput.parse({ lines: [{ variantId, quantity }], deliveryMethodId }),
      ),
    )
  const linesOf = (orderId: string) =>
    db.ownerDb
      .select()
      .from(saleOrderLine)
      .where(eq(saleOrderLine.orderId, orderId))
      .orderBy(saleOrderLine.position)
  const totalOf = async (orderId: string) =>
    (await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.id, orderId)))[0]!.totalCents

  it("sube de 1 a 2 con la relámpago vencida: la anotada se queda a 50 y el par nuevo va aparte a 80", async () => {
    const { p, flash, order } = await expiredFlash("Dos líneas")
    await change(order.id, p.variantId, 2)
    const lines = await linesOf(order.id)
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatchObject({
      quantity: 1,
      autoUnitCents: 5000,
      unitCents: 5000,
      promotionId: flash.id,
    })
    expect(lines[1]).toMatchObject({
      quantity: 1,
      autoUnitCents: 8000,
      unitCents: 8000,
      promotionId: null,
    })
    // 50 + 80 + envío, no 2 × 80.
    expect(await totalOf(order.id)).toBe(5000 + 8000 + 1000)
    // Lo separado cuenta las dos líneas; las unidades de la relámpago siguen en 1.
    const held = await heldIn(db.ownerDb, storeId, new Date(), { variantIds: [p.variantId] })
    expect(held.get(p.variantId)).toBe(2)
    expect(await unitsUsed(flash.id)).toBe(1)
  })

  it("Te quedó y Reportes cuentan cada línea con su promoción", async () => {
    const { p, flash, order } = await expiredFlash("Dos líneas reporte")
    await change(order.id, p.variantId, 2)
    await db.ownerDb.insert(orderPayment).values({
      storeId,
      orderId: order.id,
      kind: "proof",
      status: "confirmed",
      amountCents: 14_000,
      methodName: "Yape",
      methodType: "48",
      reviewedAt: new Date(),
    })
    const report = (await promotionProfitsIn(db.ownerDb, storeId, { withCosts: false })).find(
      (r) => r.promotionId === flash.id,
    )!
    // Solo el par de la relámpago cuenta para ella, a lo que se vendió.
    expect(report.sold).toMatchObject({ orders: 1, units: 1, cents: 5000 })
  })

  it("si el precio vigente es el mismo, sube la cantidad de la misma línea", async () => {
    const p = await newProduct("Misma línea", 8000, { stock: 30 })
    const order = await place(p.variantId, 1, new Date())
    await change(order.id, p.variantId, 2)
    const lines = await linesOf(order.id)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ quantity: 2, autoUnitCents: 8000, promotionId: null })
    expect(await totalOf(order.id)).toBe(16_000 + 1000)
  })

  it("con la relámpago vigente, lo añadido suma a su línea y respeta el tope", async () => {
    const p = await newProduct("Vigente tope", 8000, { stock: 30 })
    await createPromo({
      name: "Relámpago vigente tope",
      kind: "price",
      value: 5000,
      flash: true,
      unitLimit: 2,
      payMinutes: 30,
      endsAt: iso(Date.now() + 3 * HOUR),
      items: [{ productId: p.id }],
    })
    const order = await place(p.variantId, 1, new Date())
    await change(order.id, p.variantId, 2)
    const lines = await linesOf(order.id)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ quantity: 2, autoUnitCents: 5000 })
    // Un tercero ya no cabe en el tope de 2: se dice y no se cambia.
    await expect(change(order.id, p.variantId, 3)).rejects.toThrow(/Solo quedan 2/)
  })

  it("bajar la cantidad total quita primero de la línea nueva; subir otra vez no repite precios", async () => {
    const { p, flash, order } = await expiredFlash("Dos líneas baja")
    await change(order.id, p.variantId, 2)
    await change(order.id, p.variantId, 1)
    let lines = await linesOf(order.id)
    expect(lines).toHaveLength(1)
    expect(lines[0]).toMatchObject({ quantity: 1, autoUnitCents: 5000, promotionId: flash.id })
    expect(await totalOf(order.id)).toBe(5000 + 1000)
    // Otra vez a 3: la anotada a 50 y dos a 80 en una sola línea.
    await change(order.id, p.variantId, 3)
    lines = await linesOf(order.id)
    expect(lines.map((l) => [l.quantity, l.autoUnitCents])).toEqual([
      [1, 5000],
      [2, 8000],
    ])
    // Con dos líneas ya anotadas, cambiar solo la dirección no mueve ningún precio.
    await db.ownerDb.transaction((tx) =>
      changeOrderIn(
        tx as unknown as Db,
        storeId,
        "u-rosa",
        order.id,
        changeInput.parse({
          lines: [{ variantId: p.variantId, quantity: 3 }],
          deliveryMethodId,
          address: "Jr. Nueva 5, Surco",
        }),
      ),
    )
    expect((await linesOf(order.id)).map((l) => [l.quantity, l.autoUnitCents])).toEqual([
      [1, 5000],
      [2, 8000],
    ])
    expect(await totalOf(order.id)).toBe(5000 + 16_000 + 1000)
  })

  it("anular el pedido de dos líneas libera todo lo que tenía fuera del stock", async () => {
    const { p, order } = await expiredFlash("Dos líneas anula")
    await change(order.id, p.variantId, 2)
    const onHand = async () =>
      (await variantPrices(db.ownerDb, storeId, "2026-11-30", [p.variantId]))[0]!.onHand
    expect(await onHand()).toBe(30)
    await db.ownerDb.transaction(async (tx) => {
      const row = await lockOrder(tx as unknown as Db, storeId, order.id)
      expect(await trySale(tx as unknown as Db, row, "u-rosa")).toBe(true)
    })
    expect(await onHand()).toBe(28)
    const done = await call("rosa", "POST", `${base}/orders/${order.id}/cancel`, {
      reason: "Ya no lo quiso",
    })
    expect(done.status, JSON.stringify(done.json)).toBe(200)
    expect(await onHand()).toBe(30)
  })

  it("devolver 1 de un pedido entregado con 50 + 80 devuelve S/ 80, lo más nuevo primero", async () => {
    const { p, order } = await expiredFlash("Dos líneas devuelve")
    await change(order.id, p.variantId, 2)
    await db.ownerDb.update(saleOrder).set({ state: "delivered" }).where(eq(saleOrder.id, order.id))
    const give = (quantity: number) =>
      db.ownerDb.transaction((tx) =>
        createExchangeIn(
          tx as unknown as Db,
          storeId,
          "u-rosa",
          order.id,
          exchangeInput.parse({
            reason: "Le quedó chica",
            returns: [{ variantId: p.variantId, quantity }],
            deliveryMethodId,
            address: "Av. Primavera 123",
            storePaysDelivery: true,
          }),
        ),
      )
    const first = (await give(1)) as { id: string }
    const rows = await db.ownerDb
      .select()
      .from(saleOrderReturn)
      .where(eq(saleOrderReturn.orderId, first.id))
    expect(rows.map((r) => [r.quantity, r.unitCents])).toEqual([[1, 8000]])
    expect(await totalOf(first.id)).toBe(-8000)
    // El segundo cambio ve lo que queda: el par a 50.
    const second = (await give(1)) as { id: string }
    const left = await db.ownerDb
      .select()
      .from(saleOrderReturn)
      .where(eq(saleOrderReturn.orderId, second.id))
    expect(left.map((r) => [r.quantity, r.unitCents])).toEqual([[1, 5000]])
    expect(await totalOf(second.id)).toBe(-5000)
  })

  it("devolver los dos en un solo cambio guarda una fila por línea, a su precio, y un solo movimiento de stock", async () => {
    const { p, order } = await expiredFlash("Dos líneas devuelve todo")
    await change(order.id, p.variantId, 2)
    await db.ownerDb.update(saleOrder).set({ state: "delivered" }).where(eq(saleOrder.id, order.id))
    const made = (await db.ownerDb.transaction((tx) =>
      createExchangeIn(
        tx as unknown as Db,
        storeId,
        "u-rosa",
        order.id,
        exchangeInput.parse({
          reason: "No le gustó",
          returns: [{ variantId: p.variantId, quantity: 2 }],
          deliveryMethodId,
          address: "Av. Primavera 123",
          storePaysDelivery: true,
        }),
      ),
    )) as { id: string }
    const rows = await db.ownerDb
      .select()
      .from(saleOrderReturn)
      .where(eq(saleOrderReturn.orderId, made.id))
      .orderBy(saleOrderReturn.position)
    expect(rows.map((r) => [r.quantity, r.unitCents])).toEqual([
      [1, 8000],
      [1, 5000],
    ])
    expect(await totalOf(made.id)).toBe(-13_000)
    // El kardex lleva un solo movimiento por variante y referencia.
    await db.ownerDb.transaction((tx) =>
      recordReturn(
        tx as unknown as Db,
        storeId,
        "u-rosa",
        "Pedido de prueba dos líneas",
        rows.map((r) => ({ variantId: r.variantId, quantity: r.quantity, reason: r.reason })),
      ),
    )
    const moved = await db.ownerDb.execute<{ quantity: number }>(
      sql`select quantity from stock_movement where reference = 'Pedido de prueba dos líneas'`,
    )
    expect([...moved].map((m) => Number(m.quantity))).toEqual([2])
  })
})
