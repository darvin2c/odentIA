/**
 * Lo que dejó cada promoción («Te quedó», lienzo de productos y promociones, tableros 05 y 10)
 * contra una base real: el ejemplo del lienzo (17 × S/ 103.20 + 3 × S/ 95.20), el costo que cambia
 * después, la línea sin costo, el pedido de prueba, el anulado, el devuelto, dos promociones con un
 * envío cubierto y lo que ve Ventas.
 */
import { randomUUID } from "node:crypto"
import {
  orderPayment,
  orderRefund,
  product,
  productVariant,
  promotion,
  promotionAd,
  promotionItem,
  saleOrder,
  saleOrderLine,
  store,
  storeMember,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { eq } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { createApp } from "./app.js"
import { memoryBuckets } from "./files.js"
import { comparisonHours, promotionProfitsIn } from "./promotion-report.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const SERVER = "https://servidor.gestoria.test"
const buckets = memoryBuckets()

let db: TestDb
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"]
let app: ReturnType<typeof createApp>

const people = {
  rosa: { id: "u-rosa", email: "rosa@calzados.test", name: "Rosa Quispe" },
  lucia: { id: "u-lucia", email: "lucia@calzados.test", name: "Lucía Torres" },
}
type Who = keyof typeof people
const storeId = randomUUID()
const base = `/api/stores/${storeId}`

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

async function call(who: Who, path: string) {
  const response = await app.request(`${SERVER}${path}`, {
    headers: { origin: WEB, authorization: `Bearer ${await tokenFor(who)}` },
  })
  return { status: response.status, json: (await response.json()) as Json }
}

const ids = {
  urban: randomUUID(),
  canvas: randomUUID(),
  sandal: randomUUID(),
  boot: randomUUID(),
}
const variants = {
  urban: randomUUID(),
  canvas: randomUUID(),
  sandal: randomUUID(),
  boot: randomUUID(),
}
const promos = { cyber: randomUUID(), flash: randomUUID(), sandals: randomUUID() }
const STARTS = new Date("2026-11-30T05:00:00Z")
const ENDS = new Date("2026-12-07T04:59:00Z")
let number = 0

type OrderLine = {
  product: keyof typeof ids
  promotion: keyof typeof promos | null
  quantity?: number
  unit: number
  list: number
  /** El costo copiado al pedir; `undefined` es un pedido de antes de la copia. */
  cost?: number | null
}

/** Un pedido con sus líneas y su pago confirmado por todo lo que debe. */
async function addOrder(options: {
  lines: OrderLine[]
  delivery?: { list: number; charged: number }
  state?: "to_ship" | "cancelled"
  test?: boolean
  createdAt?: Date
  paid?: boolean
  refunded?: number
}) {
  const lines = options.lines
  const delivery = options.delivery ?? { list: 0, charged: 0 }
  const items = lines.reduce((total, l) => total + l.unit * (l.quantity ?? 1), 0)
  const total = items + delivery.charged
  const [order] = await db.ownerDb
    .insert(saleOrder)
    .values({
      storeId,
      number: ++number,
      state: options.state ?? "to_ship",
      channel: "whatsapp",
      customerName: "Carla Mendoza",
      deliveryName: "Reparto",
      deliveryType: "DeliveryModeOwnFleet",
      deliveryListCents: delivery.list,
      deliveryCents: delivery.charged,
      paymentName: "Yape",
      paymentCollection: "proof",
      itemsAutoCents: items,
      subtotalCents: items,
      totalCents: total,
      test: options.test ?? false,
      ...(options.state === "cancelled" ? { cancelReason: "Ya no lo quiso" } : {}),
      createdBy: "u-rosa",
      ...(options.createdAt ? { createdAt: options.createdAt } : {}),
    })
    .returning({ id: saleOrder.id })
  await db.ownerDb.insert(saleOrderLine).values(
    lines.map((l, i) => ({
      storeId,
      orderId: order!.id,
      position: i,
      productId: ids[l.product],
      variantId: variants[l.product],
      productName: l.product,
      variantName: "37",
      sku: `SKU-${l.product}`,
      quantity: l.quantity ?? 1,
      listUnitCents: l.list,
      autoUnitCents: l.unit,
      floorUnitCents: l.unit,
      unitCents: l.unit,
      promotionId: l.promotion ? promos[l.promotion] : null,
      unitCostCents: l.cost === undefined ? null : l.cost,
      costCaptured: l.cost !== undefined,
    })),
  )
  if (options.paid !== false)
    await db.ownerDb.insert(orderPayment).values({
      storeId,
      orderId: order!.id,
      kind: "proof",
      status: "confirmed",
      amountCents: total,
      methodName: "Yape",
      methodType: "48",
      reviewedAt: new Date(),
    })
  if (options.refunded)
    await db.ownerDb.insert(orderRefund).values({
      storeId,
      orderId: order!.id,
      amountCents: options.refunded,
      methodName: "Yape",
      methodType: "48",
      createdBy: "u-rosa",
    })
  return order!.id
}

const profits = async (who: Who = "rosa") =>
  (await call(who, `${base}/promotions/profit`)).json.promotions as Json[]
const profitOf = async (name: string) => (await profits()).find((p) => p.name === name)!

beforeAll(async () => {
  db = await startTestDb()
  const pair = await generateKeyPair("EdDSA", { crv: "Ed25519" })
  privateKey = pair.privateKey
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), alg: "EdDSA", kid: "k1" }
  app = createApp({
    storage: buckets.store,
    attachments: buckets.attachments,
    appDb: db.appDb,
    ownerDb: db.ownerDb,
    account: { url: ACCOUNT, eventsSecret: "", keys: createLocalJWKSet({ keys: [jwk] }) },
    webURL: WEB,
  })
  for (const who of Object.keys(people) as Who[]) await call(who, "/api/me")
  await db.ownerDb
    .insert(store)
    .values({ id: storeId, name: "Calzados Rosa", currency: "PEN", createdBy: "u-rosa" })
  await db.ownerDb.insert(storeMember).values([
    { storeId, userId: "u-rosa", role: "owner" },
    { storeId, userId: "u-lucia", role: "sales", addedBy: "u-rosa" },
  ])
  const catalog = [
    { key: "urban", name: "Zapatilla urbana", list: 12900, cost: 6800 },
    { key: "canvas", name: "Zapatilla de lona negra", list: 11900, cost: 9800 },
    { key: "sandal", name: "Sandalia dorada", list: 8900, cost: null },
    { key: "boot", name: "Botín de cuero marrón", list: 22900, cost: 14000 },
  ] as const
  for (const item of catalog) {
    await db.ownerDb.insert(product).values({
      id: ids[item.key],
      storeId,
      name: item.name,
      listPriceCents: item.list,
      costCents: item.cost,
      costSetAt: item.cost === null ? null : new Date(),
    })
    await db.ownerDb.insert(productVariant).values({
      id: variants[item.key],
      storeId,
      productId: ids[item.key],
      sku: `SKU-${item.key}`,
      costCents: item.cost,
    })
  }
  await db.ownerDb.insert(promotion).values([
    {
      id: promos.cyber,
      storeId,
      name: "Cyber zapatillas",
      kind: "percent",
      value: 20,
      startsAt: STARTS,
      endsAt: ENDS,
    },
    {
      id: promos.flash,
      storeId,
      name: "Relámpago botines",
      kind: "price",
      value: 17900,
      startsAt: STARTS,
      endsAt: ENDS,
    },
    {
      id: promos.sandals,
      storeId,
      name: "Relámpago sandalias",
      kind: "price",
      value: 6900,
      startsAt: STARTS,
      endsAt: ENDS,
    },
  ])
  await db.ownerDb.insert(promotionItem).values([
    { storeId, promotionId: promos.cyber, productId: ids.urban },
    { storeId, promotionId: promos.cyber, productId: ids.canvas },
    { storeId, promotionId: promos.flash, productId: ids.boot },
    { storeId, promotionId: promos.sandals, productId: ids.sandal },
  ])
  // La comparación toma lo que duró la promoción: el reloj queda al cierre de la semana de la demo.
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.setSystemTime(ENDS)
}, 120_000)

afterAll(async () => {
  vi.useRealTimers()
  await db?.stop()
})

describe("el ejemplo del lienzo: Cyber zapatillas", () => {
  it("17 × S/ 103.20 + 3 × S/ 95.20 = S/ 2 040; costo S/ 1 450; anuncio S/ 58.40; te quedó S/ 531.60; semana anterior S/ 347", async () => {
    // La semana anterior sin promoción: 5 urbanas a S/ 129 y 2 de lona a S/ 119 (costo S/ 536).
    const before = new Date(STARTS.getTime() - 2 * 86_400_000)
    await addOrder({
      createdAt: before,
      lines: [
        { product: "urban", promotion: null, quantity: 5, unit: 12900, list: 12900, cost: 6800 },
        { product: "canvas", promotion: null, quantity: 2, unit: 11900, list: 11900, cost: 9800 },
      ],
    })
    for (let i = 0; i < 17; i++)
      await addOrder({
        lines: [{ product: "urban", promotion: "cyber", unit: 10320, list: 12900, cost: 6800 }],
      })
    for (let i = 0; i < 3; i++)
      await addOrder({
        lines: [{ product: "canvas", promotion: "cyber", unit: 9520, list: 11900, cost: 9800 }],
      })
    await db.ownerDb.insert(promotionAd).values({
      storeId,
      promotionId: promos.cyber,
      adAccountId: "act_1",
      objective: "traffic",
      budgetCents: 6000,
      currency: "PEN",
      startsAt: STARTS,
      endsAt: ENDS,
      audience: {},
      state: "active",
      spendCents: 5840,
      spendCurrency: "PEN",
      createdBy: "u-rosa",
    })
    const cyber = await profitOf("Cyber zapatillas")
    expect(cyber.sold).toEqual({ orders: 20, units: 20, cents: 204_000 })
    expect(cyber.leftUncollectedCents).toBe(51_000)
    expect(cyber.costs).toMatchObject({
      costCents: 145_000,
      adSpend: { cents: 5840, otherCurrencies: [] },
      coveredShippingCents: 0,
      collectionFeeCents: null,
      keptCents: 53_160,
      missingCost: { products: [], units: 0 },
      previousWeek: { units: 7, soldCents: 88_300, keptCents: 34_700, differenceCents: 18_460 },
    })
    const rows = Object.fromEntries(cyber.products.map((p: Json) => [p.name, p]))
    expect(rows.urban).toMatchObject({ units: 17, soldCents: 175_440, costCents: 115_600 })
    expect(rows.urban.keptCents).toBe(59_840)
    expect(rows.urban.keptPerUnitCents).toBe(3520)
    expect(rows.canvas.keptPerUnitCents).toBe(-280)
    expect(rows.canvas).toMatchObject({ units: 3, soldCents: 28_560, costCents: 29_400 })
    expect(rows.canvas.keptCents).toBe(-840)
  })

  it("lo vendido por promoción nunca pasa de lo cobrado", async () => {
    const list = await profits()
    const sold = list.reduce((total, p) => total + p.sold.cents, 0)
    const [collected] = await db.ownerDb
      .select({ id: orderPayment.id, cents: orderPayment.amountCents })
      .from(orderPayment)
      .where(eq(orderPayment.storeId, storeId))
      .then((rows) => [{ cents: rows.reduce((total, r) => total + r.cents, 0) }])
    expect(sold).toBeLessThanOrEqual(collected!.cents)
  })
})

describe("el costo", () => {
  it("cambiar el costo del producto después no mueve lo que ya quedó", async () => {
    const before = (await profitOf("Cyber zapatillas")).costs
    await db.ownerDb
      .update(productVariant)
      .set({ costCents: 9999 })
      .where(eq(productVariant.productId, ids.urban))
    const after = (await profitOf("Cyber zapatillas")).costs
    expect(after.costCents).toBe(before.costCents)
    expect(after.keptCents).toBe(53_160)
    expect(after.costOfToday).toEqual({ lines: 0, units: 0 })
  })

  it("un pedido de antes de la copia usa el costo de hoy y lo dice", async () => {
    await addOrder({
      lines: [{ product: "urban", promotion: "cyber", unit: 10320, list: 12900 }],
    })
    const cyber = await profitOf("Cyber zapatillas")
    // 9999 es el costo de hoy de la urbana: 145 000 + 9 999.
    expect(cyber.costs.costCents).toBe(154_999)
    expect(cyber.costs.costOfToday).toEqual({ lines: 1, units: 1 })
    expect(cyber.sold.orders).toBe(21)
  })

  it("una línea sin costo se cuenta aparte, nunca se inventa", async () => {
    await addOrder({
      lines: [{ product: "sandal", promotion: "sandals", unit: 6900, list: 8900, cost: null }],
    })
    await addOrder({
      lines: [{ product: "sandal", promotion: "sandals", unit: 6900, list: 8900, cost: null }],
    })
    const sandals = await profitOf("Relámpago sandalias")
    expect(sandals.sold).toEqual({ orders: 2, units: 2, cents: 13_800 })
    expect(sandals.costs.missingCost).toEqual({
      products: [{ productId: ids.sandal, name: "sandal" }],
      units: 2,
    })
    expect(sandals.costs.costCents).toBe(0)
    expect(sandals.costs.keptCents).toBeNull()
    expect(sandals.products[0]).toMatchObject({ costCents: null, keptCents: null })
  })

  it("con un producto con costo y otro sin él, lo que quedó cuenta solo el que lo tiene", async () => {
    await addOrder({
      lines: [
        { product: "sandal", promotion: "sandals", unit: 6900, list: 8900, cost: null },
        { product: "boot", promotion: "sandals", unit: 17900, list: 22900, cost: 14000 },
      ],
    })
    const sandals = await profitOf("Relámpago sandalias")
    expect(sandals.costs.missingCost.units).toBe(3)
    // Solo el botín tiene costo: 17 900 − 14 000.
    expect(sandals.costs.keptCents).toBe(3900)
  })
})

describe("lo que no cuenta", () => {
  it("el pedido de prueba, el anulado y el que no se pagó no entran", async () => {
    const line: OrderLine = {
      product: "boot",
      promotion: "flash",
      unit: 17900,
      list: 22900,
      cost: 14000,
    }
    await addOrder({ lines: [line], test: true })
    await addOrder({ lines: [line], state: "cancelled" })
    await addOrder({ lines: [line], paid: false })
    expect((await profitOf("Relámpago botines")).sold).toEqual({ orders: 0, units: 0, cents: 0 })
  })

  it("un pedido devuelto entero sale de lo vendido y de lo que costó, y se cuenta aparte", async () => {
    const line: OrderLine = {
      product: "boot",
      promotion: "flash",
      unit: 17900,
      list: 22900,
      cost: 14000,
    }
    await addOrder({ lines: [line] })
    await addOrder({ lines: [line], refunded: 17900 })
    const flash = await profitOf("Relámpago botines")
    expect(flash.sold).toEqual({ orders: 1, units: 1, cents: 17_900 })
    expect(flash.returned).toEqual({ orders: 1, units: 1, cents: 17_900 })
    expect(flash.costs.costCents).toBe(14_000)
    expect(flash.costs.keptCents).toBe(3900)
  })

  it("lo devuelto en parte resta de lo vendido, en proporción", async () => {
    await addOrder({
      lines: [
        { product: "boot", promotion: "flash", unit: 17900, list: 22900, cost: 14000 },
        { product: "urban", promotion: null, unit: 12900, list: 12900, cost: 6800 },
      ],
      refunded: 3000,
    })
    const flash = await profitOf("Relámpago botines")
    // 3 000 de 30 800 se reparten por línea: al botín le tocan 1 743 y el céntimo que sobra.
    expect(flash.returned.cents).toBe(17_900 + 1744)
    expect(flash.sold.cents).toBe(17_900 + 17_900 - 1744)
  })
})

describe("el envío que cubrió la tienda", () => {
  it("se descuenta del total de la promoción, una sola vez", async () => {
    const flash = await profitOf("Relámpago botines")
    const before = flash.costs.keptCents
    // Envío gratis: la tarifa era S/ 10 y la clienta no pagó nada.
    await addOrder({
      delivery: { list: 1000, charged: 0 },
      lines: [{ product: "boot", promotion: "flash", unit: 17900, list: 22900, cost: 14000 }],
    })
    const after = await profitOf("Relámpago botines")
    expect(after.costs.coveredShippingCents).toBe(1000)
    // +17 900 − 14 000 − 1 000 del envío.
    expect(after.costs.keptCents).toBe(before + 2900)
  })

  it("con dos promociones en el pedido, la tarifa se reparte por lo vendido sin pasar de S/ 10", async () => {
    const urban = await profitOf("Cyber zapatillas")
    const boots = await profitOf("Relámpago botines")
    await addOrder({
      delivery: { list: 1000, charged: 0 },
      lines: [
        { product: "boot", promotion: "flash", unit: 17900, list: 22900, cost: 14000 },
        { product: "urban", promotion: "cyber", unit: 10320, list: 12900, cost: 6800 },
      ],
    })
    const urbanAfter = await profitOf("Cyber zapatillas")
    const bootsAfter = await profitOf("Relámpago botines")
    const urbanShare = urbanAfter.costs.coveredShippingCents - urban.costs.coveredShippingCents
    const bootShare = bootsAfter.costs.coveredShippingCents - boots.costs.coveredShippingCents
    expect(urbanShare + bootShare).toBe(1000)
    // 10 320 y 17 900 de 28 220: 1 000 × 17 900 / 28 220 = 634,3: el céntimo que sobra va a la mayor.
    expect(bootShare).toBe(635)
    expect(urbanShare).toBe(365)
  })

  it("si la clienta paga el envío, no se resta nada", async () => {
    const before = (await profitOf("Relámpago botines")).costs.coveredShippingCents
    await addOrder({
      delivery: { list: 1000, charged: 1000 },
      lines: [{ product: "boot", promotion: "flash", unit: 17900, list: 22900, cost: 14000 }],
    })
    expect((await profitOf("Relámpago botines")).costs.coveredShippingCents).toBe(before)
  })
})

describe("el anuncio en otra moneda", () => {
  it("no se resta: se dice en qué moneda llegó", async () => {
    await db.ownerDb.insert(promotionAd).values({
      storeId,
      promotionId: promos.flash,
      adAccountId: "act_2",
      objective: "traffic",
      budgetCents: 2000,
      currency: "USD",
      startsAt: STARTS,
      endsAt: ENDS,
      audience: {},
      state: "active",
      spendCents: 1500,
      spendCurrency: "USD",
      createdBy: "u-rosa",
    })
    const flash = (await profitOf("Relámpago botines")).costs
    expect(flash.adSpend).toEqual({ cents: 0, otherCurrencies: ["USD"], currency: "PEN" })
  })
})

describe("quién lo ve", () => {
  it("Ventas no tiene reports.view: la API no le devuelve ni lo vendido", async () => {
    const list = await call("lucia", `${base}/promotions/profit`)
    expect(list.status).toBe(403)
    const one = await call("lucia", `${base}/promotions/${promos.cyber}/profit`)
    expect(one.status).toBe(403)
    expect(JSON.stringify(list.json)).not.toMatch(/costCents|keptCents/)
  })

  it("quien ve reportes pero no costos recibe lo vendido sin ninguna cifra de costo", async () => {
    // Con el dueño de la base: lo que importa aquí es que sin `costs.view` no se calcula el costo.
    const withoutCosts = await promotionProfitsIn(db.ownerDb, storeId, { withCosts: false })
    const cyber = withoutCosts.find((p) => p.name === "Cyber zapatillas")!
    expect(cyber.sold.cents).toBe(204_000 + 10_320 + 10_320)
    expect(cyber.costs).toBeNull()
    expect(JSON.stringify(withoutCosts)).not.toMatch(
      /costCents|keptCents|previousWeek|coveredShipping|adSpend|missingCost/,
    )
  })

  it("el Dueño pide una sola promoción con su detalle", async () => {
    const one = await call("rosa", `${base}/promotions/${promos.cyber}/profit`)
    expect(one.status).toBe(200)
    expect(one.json.promotion.name).toBe("Cyber zapatillas")
    expect((await call("rosa", `${base}/promotions/${randomUUID()}/profit`)).status).toBe(404)
    expect((await call("rosa", `${base}/promotions/no-es-un-id/profit`)).status).toBe(404)
  })
})

describe("el largo de la comparación", () => {
  const at = (iso: string) => new Date(iso)
  it("una promoción de 1 hora se compara con la hora de antes, no con 7 días", () => {
    const start = at("2026-11-30T18:00:00Z")
    expect(comparisonHours(start, at("2026-11-30T19:00:00Z"), at("2026-11-30T23:00:00Z"))).toBe(1)
  })
  it("una de 3 horas, con las 3 horas antes", () => {
    const start = at("2026-11-30T18:00:00Z")
    expect(comparisonHours(start, at("2026-11-30T21:00:00Z"), at("2026-12-01T10:00:00Z"))).toBe(3)
  })
  it("una que sigue en curso compara lo que lleva, no lo que durará", () => {
    const start = at("2026-11-30T18:00:00Z")
    expect(comparisonHours(start, at("2026-12-07T18:00:00Z"), at("2026-11-30T20:30:00Z"))).toBe(3)
  })
  it("una de 7 días se compara con los 7 días antes", () => {
    expect(comparisonHours(STARTS, ENDS, ENDS)).toBe(7 * 24)
  })
  it("una terminada antes de tiempo compara lo que duró", () => {
    expect(comparisonHours(STARTS, ENDS, at("2026-12-20T00:00:00Z"))).toBe(7 * 24)
  })
  it("el informe dice cuántas horas compara", async () => {
    expect((await profitOf("Relámpago sandalias")).costs.previousWeek.hours).toBe(7 * 24)
  })
})

describe("la semana anterior sin promoción", () => {
  it("solo cuenta lo vendido sin ninguna promoción y resta lo devuelto en parte", async () => {
    const before = new Date(STARTS.getTime() - 86_400_000)
    // Sin promoción, con S/ 50 devueltos de S/ 200: queda S/ 150.
    await addOrder({
      createdAt: before,
      lines: [
        { product: "sandal", promotion: null, quantity: 2, unit: 10_000, list: 10_000, cost: 4000 },
      ],
      refunded: 5000,
    })
    // Una línea de otra promoción del mismo producto: no es «sin promoción».
    await addOrder({
      createdAt: before,
      lines: [{ product: "sandal", promotion: "flash", unit: 8000, list: 10_000, cost: 4000 }],
    })
    const sandals = await profitOf("Relámpago sandalias")
    expect(sandals.costs.previousWeek).toMatchObject({
      units: 2,
      soldCents: 15_000,
      keptCents: 15_000 - 8000,
    })
  })
})
