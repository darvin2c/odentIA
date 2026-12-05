/**
 * «Nuevo producto» (tablero 03 del lienzo «Crear productos y promociones»): el borrador es una carga
 * de un solo producto y «Crear producto» lo pasa al catálogo con todo lo de la pantalla en una
 * transacción (D1: lo punteado que sigue cuenta como aceptado; D3: el borrador no es del catálogo).
 */
import { randomUUID } from "node:crypto"
import {
  aiProposal,
  bulkLoad,
  bulkLoadItem,
  product,
  productVariant,
  stockMovement,
  store,
  storeMember,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { and, eq } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import sharp from "sharp"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createApp } from "./app.js"
import { memoryStorage } from "./files.js"
import { type ChatRequest, type ModelReply, scriptedModel } from "./sofi/model.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"

let db: TestDb
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"]
let jwk: JWK
let app: ReturnType<typeof createApp>
const storage = memoryStorage()
const steps: ((request: ChatRequest) => Partial<ModelReply>)[] = []
const model = scriptedModel(steps, "gpt-6-luna")

const people = {
  rosa: { id: "u-rosa", email: "rosa@calzados.test", name: "Rosa Quispe" },
  lucia: { id: "u-lucia", email: "lucia@calzados.test", name: "Lucía Torres" },
}
type Who = keyof typeof people
const storeId = randomUUID()
const base = `/api/stores/${storeId}`

async function call(
  who: Who,
  method: string,
  path: string,
  body?: unknown,
  raw?: { type: string; data: Uint8Array },
) {
  const p = people[who]
  const iat = Math.floor(Date.now() / 1000)
  const token = await new SignJWT({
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
    .sign(privateKey)
  const response = await app.request(`https://servidor.gestoria.test${path}`, {
    method,
    headers: {
      origin: WEB,
      authorization: `Bearer ${token}`,
      "content-type": raw?.type ?? "application/json",
    },
    ...(raw ? { body: raw.data } : body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  // biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
  let json: Record<string, any> = {}
  try {
    json = text ? JSON.parse(text) : {}
  } catch {}
  return { status: response.status, json }
}

const jpeg = async (r: number) =>
  new Uint8Array(
    await sharp({ create: { width: 600, height: 600, channels: 3, background: { r, g: r, b: r } } })
      .jpeg()
      .toBuffer(),
  )

/** Lo que respondería el modelo al mirar el borrador. */
const lookReply = () => ({
  content: JSON.stringify({
    mismo_producto: true,
    aviso: null,
    leido: [],
    nombre: { valor: "Zapatilla de lona", porque: "Se ve en la foto 1" },
    categoria: { valor: "Zapatillas", porque: "Por la forma" },
    rubro: { valor: "footwear", porque: "Es un zapato" },
    colores: [{ nombre: "Negra", hex: "#1F1F1F", hex2: null, fotos: [1], porque: "Foto 1" }],
    datos: [{ clave: "material", valor: "lona", de: "foto", porque: "Se ve la trama" }],
    palabras: ["zapatilla", "lona"],
    tipo_nuevo: null,
    frase: null,
    ocasiones: [],
    descripcion: {
      parrafo: "Zapatilla de lona negra, de caña baja y con suela blanca.",
      puntos: [],
    },
  }),
  usage: { input: 2000, cached: 0, output: 300 },
})

/** Abre un borrador con dos fotos y deja que la IA lo mire. */
async function draftWithPhotos() {
  const first = await call("rosa", "POST", `${base}/product-drafts`)
  expect(first.status).toBe(201)
  const { loadId, itemId } = first.json as { loadId: string; itemId: string }
  for (const r of [30, 60]) {
    const up = await call(
      "rosa",
      "POST",
      `${base}/imports/${loadId}/photos?product=${itemId}`,
      undefined,
      {
        type: "image/jpeg",
        data: await jpeg(r),
      },
    )
    expect(up.status).toBe(201)
  }
  steps.push(() => lookReply())
  const looked = await call("rosa", "POST", `${base}/imports/${loadId}/products/${itemId}/ai`)
  expect(looked.status).toBe(200)
  return { loadId, itemId }
}

const stateOf = async (itemId: string) =>
  Object.fromEntries(
    (await db.ownerDb.select().from(aiProposal).where(eq(aiProposal.itemId, itemId))).map((p) => [
      p.field,
      p.state,
    ]),
  )

const FULL = {
  name: "Zapatilla urbana",
  category: "Zapatillas",
  description: "Zapatilla de lona negra, de caña baja y con suela blanca.",
  listPriceCents: 12900,
  minPriceCents: 11000,
  costCents: 6800,
  colors: ["negra", "blanca"],
  sizes: ["38", "39"],
  stock: [
    { values: ["negra", "38"], stock: 3 },
    { values: ["negra", "39"], stock: 2 },
    { values: ["blanca", "38"], stock: 1 },
  ],
  webVisible: false,
  warranty: { kind: "custom", duration: "P12M", covers: "Solo fallas de fábrica" },
  industry: "footwear",
  answers: { material: "Lona", horma: "Normal" },
}

beforeAll(async () => {
  db = await startTestDb()
  const pair = await generateKeyPair("EdDSA", { crv: "Ed25519" })
  privateKey = pair.privateKey
  jwk = { ...(await exportJWK(pair.publicKey)), alg: "EdDSA", kid: "k1" }
  app = createApp({
    appDb: db.appDb,
    ownerDb: db.ownerDb,
    account: { url: ACCOUNT, eventsSecret: "", keys: createLocalJWKSet({ keys: [jwk] }) },
    webURL: WEB,
    storage,
    photosModel: model,
    photosCapPerDay: 50,
  })
  for (const who of Object.keys(people) as Who[]) await call(who, "GET", "/api/me")
  await db.ownerDb
    .insert(store)
    .values({ id: storeId, name: "Calzados Rosa", currency: "PEN", createdBy: "u-rosa" })
  await db.ownerDb.insert(storeMember).values([
    { storeId, userId: "u-rosa", role: "owner" },
    { storeId, userId: "u-lucia", role: "sales", addedBy: "u-rosa" },
  ])
})

afterAll(async () => {
  await db?.stop()
})

describe("el borrador de «Nuevo producto»", () => {
  it("es una carga de un producto que se sigue desde Catálogo y no es del catálogo", async () => {
    const { loadId, itemId } = await draftWithPhotos()
    const drafts = (await call("rosa", "GET", `${base}/product-drafts`)).json.drafts
    expect(drafts).toHaveLength(1)
    expect(drafts[0]).toMatchObject({ loadId, itemId, photos: 2 })
    expect(typeof drafts[0].discardsAt).toBe("string")
    // Ni la vitrina ni Sofi lo ven: todavía no hay producto.
    expect(await db.ownerDb.select().from(product).where(eq(product.storeId, storeId))).toEqual([])
    // Quien vende no ve ni abre borradores.
    expect((await call("lucia", "GET", `${base}/product-drafts`)).status).toBe(403)
    expect((await call("lucia", "POST", `${base}/product-drafts`)).status).toBe(403)
    await call("rosa", "DELETE", `${base}/imports/${loadId}`)
  })

  it("una carga de varios productos no es un borrador", async () => {
    const load = (await call("rosa", "POST", `${base}/imports`)).json.load.id as string
    for (const r of [10, 20])
      await call("rosa", "POST", `${base}/imports/${load}/photos`, undefined, {
        type: "image/jpeg",
        data: await jpeg(r),
      })
    expect((await call("rosa", "GET", `${base}/product-drafts`)).json.drafts).toEqual([])
    const refused = await call("rosa", "POST", `${base}/imports/${load}/create-product`, FULL)
    expect(refused.status).toBe(409)
    await call("rosa", "DELETE", `${base}/imports/${load}`)
  })
})

describe("el borrador se guarda en el servidor", () => {
  const SAVED = {
    industry: "footwear",
    stock: [{ values: ["negra", "38"], stock: 4 }],
    minPriceCents: 11000,
    costCents: 6800,
    answers: { material: "Lona" },
    mode: "order",
    days: "5",
    webVisible: false,
    warranty: { kind: "custom", duration: "P18M", covers: "Fallas de fábrica" },
    accepted: ["name"],
  }

  it("lo guarda, lo devuelve al seguir y lo valida", async () => {
    const { loadId, itemId } = await draftWithPhotos()
    const url = `${base}/imports/${loadId}/products/${itemId}`
    const saved = await call("rosa", "PATCH", url, { name: "Zapatilla", draft: SAVED })
    expect(saved.status).toBe(200)
    const [row] = await db.ownerDb.select().from(bulkLoadItem).where(eq(bulkLoadItem.id, itemId))
    expect(row?.draft).toMatchObject(SAVED)
    const detail = await call("rosa", "GET", `${base}/imports/${loadId}`)
    expect(detail.json.items[0].draft).toMatchObject(SAVED)
    // Lo que no vale no se guarda: rubro desconocido, claves de más, stock negativo.
    for (const bad of [
      { ...SAVED, industry: "otro" },
      { ...SAVED, extra: 1 },
      { ...SAVED, stock: [{ values: ["x"], stock: -1 }] },
      { ...SAVED, warranty: { kind: "custom", duration: null, covers: null } },
    ])
      expect((await call("rosa", "PATCH", url, { draft: bad })).status).toBe(400)
    // Quien no está en la tienda no lo lee; ventas no abre borradores.
    expect((await call("lucia", "GET", `${base}/imports/${loadId}`)).status).toBe(403)
    await call("rosa", "DELETE", `${base}/imports/${loadId}`)
  })

  it("«Crear producto» completa con lo guardado lo que el pedido no trae", async () => {
    const { loadId, itemId } = await draftWithPhotos()
    await call("rosa", "PATCH", `${base}/imports/${loadId}/products/${itemId}`, {
      draft: { ...SAVED, stock: [], industry: "footwear" },
    })
    const done = await call("rosa", "POST", `${base}/imports/${loadId}/create-product`, {
      name: "Zapatilla guardada",
      listPriceCents: 12900,
    })
    expect(done.json).toMatchObject({ created: 1, errors: [] })
    const [row] = await db.ownerDb
      .select()
      .from(product)
      .where(eq(product.id, done.json.productIds[0] as string))
    expect(row).toMatchObject({
      minPriceCents: 11000,
      // Sin stock, el costo no entra: llega con la primera compra (el costo sale del kardex).
      costCents: null,
      webVisible: false,
      industry: "footwear",
      industryData: { material: "Lona" },
      // La garantía guardada en el borrador pasa al producto cuando el pedido no la trae.
      warranty: "custom",
      warrantyDuration: "P18M",
      warrantyCovers: "Fallas de fábrica",
    })
  })
})

describe("«Crear producto»: todo o nada, y lo punteado cuenta como aceptado", () => {
  it("crea el producto con todo lo de la pantalla en una transacción", async () => {
    const { loadId, itemId } = await draftWithPhotos()
    const done = await call("rosa", "POST", `${base}/imports/${loadId}/create-product`, FULL)
    expect(done.status).toBe(200)
    expect(done.json).toMatchObject({ created: 1, errors: [] })
    const productId = done.json.productIds[0] as string

    const [row] = await db.ownerDb.select().from(product).where(eq(product.id, productId))
    expect(row).toMatchObject({
      name: "Zapatilla urbana",
      category: "Zapatillas",
      description: FULL.description,
      listPriceCents: 12900,
      minPriceCents: 11000,
      costCents: null,
      webVisible: false,
      industry: "footwear",
      industryData: { material: "Lona", horma: "Normal" },
      warranty: "custom",
      warrantyDuration: "P12M",
      warrantyCovers: "Solo fallas de fábrica",
    })
    const variants = await db.ownerDb
      .select({ values: productVariant.optionValues, stock: productVariant.stock })
      .from(productVariant)
      .where(eq(productVariant.productId, productId))
    expect(variants).toHaveLength(4)
    expect(Object.fromEntries(variants.map((v) => [v.values.join("/"), v.stock]))).toEqual({
      "negra/38": 3,
      "negra/39": 2,
      "blanca/38": 1,
      "blanca/39": 0,
    })
    const entries = await db.ownerDb.select().from(stockMovement)
    expect(entries.reduce((n, m) => n + m.quantity, 0)).toBe(6)
    // El costo de la pantalla entra con el stock, como «Inventario inicial».
    expect(
      entries.every((m) => m.unitCostCents === 6800 && m.reason === "Inventario inicial"),
    ).toBe(true)

    // D1: nada pasa punteado a la ficha, y cada propuesta queda anotada como se usó.
    expect(await stateOf(itemId)).toMatchObject({
      name: "changed",
      category: "used",
      description: "used",
      color: "used",
      industry: "used",
      "field:material": "used",
      "question:horma": "changed",
      // D1: las palabras de búsqueda propuestas también cuentan como aceptadas.
      keywords: "used",
    })
    const open = await db.ownerDb
      .select({ field: aiProposal.field })
      .from(aiProposal)
      .where(and(eq(aiProposal.productId, productId), eq(aiProposal.state, "proposed")))
    expect(open).toEqual([])
    expect(row?.keywords.length).toBeGreaterThan(0)
    const [load] = await db.ownerDb.select().from(bulkLoad).where(eq(bulkLoad.id, loadId))
    expect(load).toMatchObject({ state: "created", createdProducts: 1 })
    expect((await call("rosa", "GET", `${base}/product-drafts`)).json.drafts).toEqual([])
  })

  it("lo que se quitó queda descartado y lo que no se respondió sigue siendo pregunta", async () => {
    const { loadId, itemId } = await draftWithPhotos()
    const done = await call("rosa", "POST", `${base}/imports/${loadId}/create-product`, {
      ...FULL,
      name: "Zapatilla blanca",
      category: null,
      colors: ["blanca"],
      stock: [],
      costCents: null,
      minPriceCents: null,
      madeToOrderDays: 5,
      webVisible: true,
      warranty: { kind: "store" },
      answers: {},
    })
    expect(done.status).toBe(200)
    expect(await stateOf(itemId)).toMatchObject({
      name: "changed",
      category: "discarded",
      color: "discarded",
      "field:material": "discarded",
    })
    const [row] = await db.ownerDb
      .select()
      .from(product)
      .where(eq(product.id, done.json.productIds[0]))
    expect(row).toMatchObject({
      status: "made_to_order",
      statusDays: 5,
      minPriceCents: null,
      costCents: null,
      webVisible: true,
    })
    const left = await db.ownerDb
      .select({ field: aiProposal.field })
      .from(aiProposal)
      .where(and(eq(aiProposal.productId, row!.id), eq(aiProposal.state, "proposed")))
    expect(left.map((p) => p.field)).toEqual(["question:horma"])
    // «La de la tienda» no escribe plazo ni cobertura propios.
    expect(row).toMatchObject({ warranty: "store", warrantyDuration: null, warrantyCovers: null })
  })

  it("si algo no vale no queda nada: ni producto, ni propuestas decididas, ni carga cerrada", async () => {
    const { loadId, itemId } = await draftWithPhotos()
    const before = (await db.ownerDb.select().from(product).where(eq(product.storeId, storeId)))
      .length
    // Una respuesta que la plantilla no acepta: falla al final, con el producto ya armado.
    const bad = await call("rosa", "POST", `${base}/imports/${loadId}/create-product`, {
      ...FULL,
      name: "Zapatilla rota",
      answers: { material: "Lona", horma: "Enorme" },
    })
    expect(bad.status).toBe(400)
    expect(
      (await db.ownerDb.select().from(product).where(eq(product.storeId, storeId))).length,
    ).toBe(before)
    expect(await stateOf(itemId)).toMatchObject({ name: "proposed", color: "proposed" })
    const [load] = await db.ownerDb.select().from(bulkLoad).where(eq(bulkLoad.id, loadId))
    expect(load!.state).toBe("open")

    // Corregido el dato, se crea: nada de lo anterior quedó a medias.
    const fixed = await call("rosa", "POST", `${base}/imports/${loadId}/create-product`, {
      ...FULL,
      name: "Zapatilla rota",
    })
    expect(fixed.json.created).toBe(1)
    // Un nombre que ya está en el catálogo: vuelve el error y tampoco queda nada decidido.
    const { loadId: other, itemId: otherItem } = await draftWithPhotos()
    const twice = await call("rosa", "POST", `${base}/imports/${other}/create-product`, FULL)
    expect(twice.json.created).toBe(0)
    expect(twice.json.errors[0].message).toContain("ya está")
    expect(await stateOf(otherItem)).toMatchObject({ name: "proposed", category: "proposed" })
    await call("rosa", "DELETE", `${base}/imports/${other}`)
  })

  it("el precio mínimo no pasa del de lista y quien vende no crea", async () => {
    const { loadId } = await draftWithPhotos()
    const high = await call("rosa", "POST", `${base}/imports/${loadId}/create-product`, {
      ...FULL,
      name: "Otra zapatilla",
      minPriceCents: 20000,
    })
    expect(high.status).toBe(400)
    const sales = await call("lucia", "POST", `${base}/imports/${loadId}/create-product`, FULL)
    expect(sales.status).toBe(403)
    await call("rosa", "DELETE", `${base}/imports/${loadId}`)
  })
})
