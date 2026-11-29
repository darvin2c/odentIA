/**
 * «Lo que aprende gestorIA» (lienzo de Pedidos, tablero 10) contra una base real, con un token
 * firmado como el de la cuenta y un modelo controlado (nunca la red): Reportes cuenta, de lo entregado
 * en el periodo, cuánto se pidió cambiar o devolver (nunca más de 100 %), con sus motivos y sin lo de
 * prueba ni lo que no se hizo; gestorIA propone la
 * horma de un producto solo desde 3 vueltas por la talla y un tercio de lo entregado en 60 días; nada
 * llega a Sofi sin que una persona lo apruebe, y después Sofi lo dice con la frase fija. Ventas no ve
 * Reportes ni decide. Cómo lo dice el modelo de verdad lo mide `eval:sofi`.
 */
import { randomUUID } from "node:crypto"
import {
  orderEvent,
  productFitNote,
  productVariant,
  returnCase,
  saleOrder,
  saleOrderLine,
  store,
  storeMember,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { eq } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { SOFI_ACTOR, withAgent } from "./agent.js"
import { createApp } from "./app.js"
import { FIT_WORDS, reachesFit } from "./fit-learning.js"
import type { ChatModel, ChatRequest, ModelReply } from "./sofi/model.js"
import { toolCall } from "./sofi/model.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const SERVER = "https://servidor.gestoria.test"
const DAY = 86_400_000

let db: TestDb
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"]
let app: ReturnType<typeof createApp>

const people = {
  rosa: { id: "u-rosa", email: "rosa@calzados.test", name: "Rosa Quispe" },
  mario: { id: "u-mario", email: "mario@calzados.test", name: "Mario Díaz" },
  lucia: { id: "u-lucia", email: "lucia@calzados.test", name: "Lucía Torres" },
}
type Who = keyof typeof people
const storeId = randomUUID()
const base = `/api/stores/${storeId}`

// biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
type Json = Record<string, any>
type Step = (request: ChatRequest) => Partial<ModelReply>

/** El modelo controlado: cada prueba le da lo que responde en cada llamada. */
const steps: Step[] = []
const model: ChatModel = {
  name: "gpt-6-luna",
  async complete(request) {
    const step = steps.shift()
    if (!step) throw new Error("El modelo de prueba no tiene más respuestas")
    const reply = step(request)
    return {
      content: reply.content ?? null,
      toolCalls: reply.toolCalls ?? [],
      usage: reply.usage ?? { input: 3000, cached: 2000, output: 80 },
    }
  },
}
/** Lo que devolvió la última herramienta. */
const lastTool = (r: ChatRequest): Json => {
  const last = [...r.messages].reverse().find((m) => m.role === "tool")
  return JSON.parse((last as { content: string }).content)
}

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

/** Las variantes de cada producto, por talla. */
const sizes: Record<string, Record<string, string>> = {}
const products: Record<string, string> = {}
let number = 0

/** Un pedido entregado (su «Entregado» en `at`) con una línea de esa variante. */
async function delivered(variantId: string, quantity = 1, over: Json = {}, at = new Date()) {
  number += 1
  const [order] = await db.ownerDb
    .insert(saleOrder)
    .values({
      storeId,
      number,
      state: "delivered",
      channel: "whatsapp",
      customerName: "Andrea Salas",
      deliveryName: "Reparto en Lima",
      deliveryType: "DeliveryModeOwnFleet",
      deliveryListCents: 0,
      deliveryCents: 0,
      paymentName: "Yape",
      paymentCollection: "proof",
      itemsAutoCents: 10000 * quantity,
      subtotalCents: 10000 * quantity,
      totalCents: 10000 * quantity,
      createdBy: "u-lucia",
      createdAt: at,
      ...over,
    })
    .returning({ id: saleOrder.id })
  const [v] = await db.ownerDb.select().from(productVariant).where(eq(productVariant.id, variantId))
  await db.ownerDb.insert(saleOrderLine).values({
    storeId,
    orderId: order!.id,
    position: 0,
    productId: v!.productId,
    variantId,
    productName: "Producto",
    variantName: v!.optionValues.join(" "),
    sku: v!.sku,
    quantity,
    listUnitCents: 10000,
    autoUnitCents: 10000,
    floorUnitCents: 10000,
    unitCents: 10000,
  })
  await db.ownerDb.insert(orderEvent).values({
    storeId,
    orderId: order!.id,
    actorUserId: "u-lucia",
    action: "delivered",
    createdAt: at,
  })
  return order!.id
}

/** Lo que pidió cambiar de ese pedido, con su motivo (un caso como lo deja Sofi o el equipo). */
async function back(orderId: string, variantId: string, motive: string, over: Json = {}) {
  await db.ownerDb.insert(returnCase).values({
    storeId,
    orderId,
    kind: "exchange",
    motive: motive as "too_small",
    returns: [{ variantId, quantity: 1 }],
    way: "pickup",
    createdBy: "u-lucia",
    ...over,
  })
}

const knows = async () => (await call("rosa", "GET", `${base}/sofi/knowledge`)).json

/** Le escribe a Sofi en «Probar a Sofi», con lo que responde el modelo controlado. */
async function write(text: string, ...script: Step[]) {
  const test = await call("rosa", "POST", `${base}/sofi/tests`)
  expect(test.status).toBe(201)
  steps.push(...script)
  const sent = await call("rosa", "POST", `${base}/conversations/${test.json.id}/customer`, {
    text,
  })
  expect(sent.status).toBe(200)
  expect(steps).toHaveLength(0)
  return [...(sent.json.conversation.messages as Json[])]
    .reverse()
    .find((m) => m.author === "sofi")!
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
    model,
  })
  for (const who of Object.keys(people) as Who[]) await call(who, "GET", "/api/yo")
  await db.ownerDb
    .insert(store)
    .values({ id: storeId, name: "Calzados Rosa", currency: "PEN", createdBy: "u-rosa" })
  await db.ownerDb.insert(storeMember).values([
    { storeId, userId: "u-rosa", role: "owner" },
    { storeId, userId: "u-mario", role: "admin", addedBy: "u-rosa" },
    { storeId, userId: "u-lucia", role: "sales", addedBy: "u-rosa" },
  ])
  for (const [name, priceCents] of [
    ["Zapatilla urbana", 12900],
    ["Sandalia", 8900],
    ["Mocasín azul", 14900],
  ] as const) {
    const made = await call("rosa", "POST", `${base}/products`, {
      name,
      listPriceCents: priceCents,
      options: [{ name: "Talla", values: ["37", "38", "39"] }],
    })
    products[name] = made.json.product.id
    const variants = (await call("rosa", "GET", `${base}/products/${made.json.product.id}`)).json
      .product.variants as Json[]
    sizes[name] = Object.fromEntries(variants.map((v) => [v.optionValues[0], v.id as string]))
  }
}, 180_000)

afterAll(async () => {
  await db?.stop()
})

describe("Reportes: cambios y devoluciones", () => {
  it("la tasa es, de lo entregado, lo que se pidió cambiar o devolver, con sus motivos por producto; sin lo de prueba ni lo que no se hizo", async () => {
    const z37 = sizes["Zapatilla urbana"]!["37"]!
    const s38 = sizes.Sandalia!["38"]!
    const zapatillas = [await delivered(z37), await delivered(z37), await delivered(z37, 2)]
    const sandalia = await delivered(s38, 2)
    await back(zapatillas[0]!, z37, "too_small")
    await back(zapatillas[1]!, z37, "fault")
    // «No se hizo»: la pidió, pero no volvió.
    await back(sandalia, s38, "too_big", {
      state: "rejected",
      decidedBy: "u-rosa",
      decidedAt: new Date(),
      closedBy: "u-rosa",
      closedAt: new Date(),
      decisionNote: "Fuera de plazo",
    })
    // Lo de prueba no cuenta, ni lo que lleva un cambio (no es otra venta).
    const test = await delivered(z37, 1, { test: true })
    await back(test, z37, "too_small")
    await delivered(z37, 1, { exchangeOfId: zapatillas[0] })

    const report = await call("rosa", "GET", `${base}/reports?periodo=mes`)
    expect(report.status).toBe(200)
    expect(report.json.returns).toEqual({
      delivered: 6,
      returned: 2,
      percent: 33,
      motives: [
        { motive: "too_small", name: "Le queda chica", units: 1 },
        { motive: "fault", name: "Vino fallado", units: 1 },
      ],
      products: [
        {
          productId: products["Zapatilla urbana"],
          name: "Zapatilla urbana",
          delivered: 4,
          returned: 2,
          percent: 50,
          motives: [
            { motive: "too_small", name: "Le queda chica", units: 1 },
            { motive: "fault", name: "Vino fallado", units: 1 },
          ],
          fit: null,
        },
      ],
    })
    // Reportes es de Dueño y Administrador: Ventas no lo ve.
    expect((await call("mario", "GET", `${base}/reports`)).status).toBe(200)
    expect((await call("lucia", "GET", `${base}/reports`)).status).toBe(403)
  })

  it("lo que se pide de un pedido entregado antes del periodo no cuenta en él: nunca pasa de 100 %", async () => {
    // Un botín entregado este mes y dos entregados hace 40 días, antes del día 1; los tres piden
    // cambio hoy (por falla, que no es de talla: no propone nada).
    const made = await call("rosa", "POST", `${base}/products`, {
      name: "Botín",
      listPriceCents: 21900,
      options: [{ name: "Talla", values: ["38"] }],
    })
    const b38 = (await call("rosa", "GET", `${base}/products/${made.json.product.id}`)).json.product
      .variants[0].id as string
    const before = new Date(Date.now() - 40 * DAY)
    const now = await delivered(b38)
    const old = [await delivered(b38, 1, {}, before), await delivered(b38, 1, {}, before)]
    for (const orderId of [now, ...old]) await back(orderId, b38, "fault")

    const report = (await call("rosa", "GET", `${base}/reports?periodo=mes`)).json.returns
    // Contando lo pedido en el periodo sobre lo entregado en él, serían 3 de 1 (300 %).
    expect(report.products.find((p: Json) => p.name === "Botín")).toMatchObject({
      delivered: 1,
      returned: 1,
      percent: 100,
    })
    // Lo de la prueba anterior más el botín de este mes: 3 de 7.
    expect(report).toMatchObject({ delivered: 7, returned: 3, percent: 43 })
    for (const p of report.products as Json[]) expect(p.returned).toBeLessThanOrEqual(p.delivered)
  })
})

describe("lo que propone gestorIA de la horma", () => {
  it("el umbral: al menos 3 por el mismo motivo de talla y un tercio de lo entregado", () => {
    expect(reachesFit(2, 3)).toBe(false)
    expect(reachesFit(3, 9)).toBe(true)
    expect(reachesFit(3, 10)).toBe(false)
    expect(reachesFit(4, 10)).toBe(true)
  })

  it("2 vueltas por «Le queda chica» no alcanzan; la 3.ª sí, si es un tercio de lo entregado en 60 días", async () => {
    const m37 = sizes["Mocasín azul"]!["37"]!
    const orders = [await delivered(m37, 3), await delivered(m37, 3), await delivered(m37, 3)]
    await back(orders[0]!, m37, "too_small")
    await back(orders[1]!, m37, "too_small")
    // Ni lo de hace más de 60 días, ni otro motivo, ni lo de prueba.
    await back(orders[2]!, m37, "too_small", { createdAt: new Date(Date.now() - 70 * DAY) })
    await back(orders[2]!, m37, "other_model")
    await back(await delivered(m37, 1, { test: true }), m37, "too_small")
    expect((await knows()).fits).toEqual([])

    await back(orders[2]!, m37, "too_small")
    expect((await knows()).fits).toEqual([
      {
        productId: products["Mocasín azul"],
        name: "Mocasín azul",
        motive: "too_small",
        motiveName: "Le queda chica",
        returned: 3,
        delivered: 9,
        words: FIT_WORDS.too_small,
      },
    ])
    // Una más entregada: 3 ya no es un tercio de 10. Con otra vuelta, sí.
    const more = await delivered(m37)
    expect((await knows()).fits).toEqual([])
    await back(more, m37, "too_small")
    expect((await knows()).fits).toEqual([
      expect.objectContaining({ name: "Mocasín azul", returned: 4, delivered: 10 }),
    ])
    // Configuración lo dice con su punto, y Reportes lo muestra junto a sus motivos.
    const overview = await call("rosa", "GET", `${base}/settings/summary`)
    expect(overview.json.sofi).toMatchObject({ toReview: 1 })
    const report = await call("rosa", "GET", `${base}/reports?periodo=mes`)
    expect(report.json.returns.products.find((p: Json) => p.name === "Mocasín azul")).toMatchObject(
      { fit: { state: "propuesta", words: FIT_WORDS.too_small } },
    )
  })
})

describe("Sofi lo dice solo si una persona lo aprobó", () => {
  const ask = (check: (found: Json) => void, reply: string): Step[] => [
    () => ({ toolCalls: [toolCall("search_products", { texto: "mocasín azul" })] }),
    (r) => {
      check(lastTool(r).productos.find((p: Json) => p.nombre === "Mocasín azul"))
      return { content: reply }
    },
  ]

  it("sin aprobar no le llega; Ventas no decide; aprobado, lo dice tal cual y «Por qué» lo cuenta", async () => {
    await write(
      "¿Tienen el mocasín azul?",
      ...ask((found) => expect(found).not.toHaveProperty("calce"), "Sí, cuesta S/ 149."),
    )
    // Lo decide quien configura a Sofi: Ventas no lo ve ni lo aprueba.
    const fit = { productId: products["Mocasín azul"], motive: "too_small" }
    expect((await call("lucia", "GET", `${base}/sofi/knowledge`)).status).toBe(403)
    expect((await call("lucia", "POST", `${base}/sofi/learned/fit`, fit)).status).toBe(403)
    expect((await call("lucia", "POST", `${base}/sofi/learned/fit/discard`, fit)).status).toBe(403)
    // Sofi tampoco: la base no la deja escribirlo.
    await expect(
      withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
        tx.insert(productFitNote).values({
          storeId,
          productId: products["Mocasín azul"]!,
          motive: "too_small",
          outcome: "approved",
          returned: 4,
          delivered: 10,
          decidedBy: SOFI_ACTOR,
        }),
      ),
    ).rejects.toThrow()

    const approved = await call("rosa", "POST", `${base}/sofi/learned/fit`, fit)
    expect(approved.status).toBe(201)
    const [row] = await db.ownerDb
      .select()
      .from(productFitNote)
      .where(eq(productFitNote.id, approved.json.id))
    // Queda quién y cuándo, con lo que se contó.
    expect(row).toMatchObject({
      outcome: "approved",
      decidedBy: "u-rosa",
      returned: 4,
      delivered: 10,
      removedAt: null,
    })
    expect(row!.decidedAt).toBeInstanceOf(Date)
    expect((await call("rosa", "POST", `${base}/sofi/learned/fit`, fit)).status).toBe(409)
    const view = await knows()
    expect(view.fits).toEqual([])
    expect(view.fitNotes).toEqual([
      expect.objectContaining({
        name: "Mocasín azul",
        motive: "too_small",
        words: FIT_WORDS.too_small,
        decidedBy: "Rosa Quispe",
      }),
    ])

    const said = await write(
      "¿Tienen el mocasín azul?",
      ...ask(
        (found) => expect(found.calce).toBe(FIT_WORDS.too_small),
        `Sí, cuesta S/ 149. ${FIT_WORDS.too_small}.`,
      ),
    )
    expect(said.text).toContain("Ese modelo calza pequeño: te recomiendo pedir una talla más")
    expect(said.basis.why).toContain(
      "Dijo cómo calza «Mocasín azul», como aprobaste en «Lo que aprendió».",
    )
    const report = await call("rosa", "GET", `${base}/reports?periodo=mes`)
    expect(report.json.returns.products.find((p: Json) => p.name === "Mocasín azul")).toMatchObject(
      { fit: { state: "approved" } },
    )

    // «Dejar de decirlo»: de quien configura; Sofi deja de recibirlo y no se vuelve a proponer
    // con lo ya contado.
    const note = view.fitNotes[0].id as string
    expect((await call("lucia", "DELETE", `${base}/sofi/knowledge/fit/${note}`)).status).toBe(403)
    expect((await call("rosa", "DELETE", `${base}/sofi/knowledge/fit/${note}`)).status).toBe(204)
    expect((await call("rosa", "DELETE", `${base}/sofi/knowledge/fit/${note}`)).status).toBe(404)
    expect(await knows()).toMatchObject({ fits: [], fitNotes: [] })
    await write(
      "¿Y el mocasín?",
      ...ask((found) => expect(found).not.toHaveProperty("calce"), "Cuesta S/ 149."),
    )
  })

  it("«Quitar» la descarta a nombre de quien la quitó, y lo contado no se vuelve a proponer", async () => {
    const s37 = sizes.Sandalia!["37"]!
    for (let i = 0; i < 3; i++) await back(await delivered(s37), s37, "too_big")
    expect((await knows()).fits).toEqual([
      expect.objectContaining({ name: "Sandalia", motive: "too_big", words: FIT_WORDS.too_big }),
    ])
    const fit = { productId: products.Sandalia, motive: "too_big" }
    expect((await call("mario", "POST", `${base}/sofi/learned/fit/discard`, fit)).status).toBe(204)
    expect((await knows()).fits).toEqual([])
    const [row] = await db.ownerDb
      .select()
      .from(productFitNote)
      .where(eq(productFitNote.productId, products.Sandalia!))
    expect(row).toMatchObject({ outcome: "discarded", decidedBy: "u-mario", returned: 3 })
    // Descartada, Sofi no la dice.
    expect((await knows()).fitNotes).toEqual([])
    expect((await call("rosa", "POST", `${base}/sofi/learned/fit/discard`, fit)).status).toBe(409)
  })
})
