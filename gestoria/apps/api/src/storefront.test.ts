/**
 * El catálogo público de la vitrina (`GET /storefront/:link`), contra una base real y un
 * almacenamiento en memoria: solo lo de esa tienda que se ve en la web, con el precio, las tallas
 * y la foto que corresponden, y nada de lo que es del equipo.
 */
import { randomUUID } from "node:crypto"
import { product, store, storeLink, storeMember } from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { eq } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createApp } from "./app.js"
import { memoryBuckets } from "./files.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const SERVER = "https://servidor.gestoria.test"
const storeId = randomUUID()
const otherId = randomUUID()
const buckets = memoryBuckets()
// biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
type Json = Record<string, any>

let db: TestDb
let app: ReturnType<typeof createApp>
let limited: ReturnType<typeof createApp>
let token = ""

async function call(method: string, path: string, body?: unknown) {
  const response = await app.request(`${SERVER}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      origin: WEB,
      authorization: `Bearer ${token}`,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  return { status: response.status, json: (text ? JSON.parse(text) : {}) as Json }
}

async function create(id: string, name: string, extra: Json = {}) {
  const created = await call("POST", `/api/stores/${id}/products`, {
    name,
    listPriceCents: 12900,
    minPriceCents: 9900,
    options: [
      { name: "Color", values: ["blanca", "negra"] },
      { name: "Talla", values: ["38", "39"] },
    ],
    ...extra,
  })
  expect(created.status).toBe(201)
  return created.json.product.id as string
}

beforeAll(async () => {
  db = await startTestDb()
  const pair = await generateKeyPair("EdDSA", { crv: "Ed25519" })
  const jwk = { ...(await exportJWK(pair.publicKey)), alg: "EdDSA", kid: "k1" }
  const deps = {
    appDb: db.appDb,
    ownerDb: db.ownerDb,
    account: { url: ACCOUNT, eventsSecret: "", keys: createLocalJWKSet({ keys: [jwk] }) },
    webURL: WEB,
    storage: buckets.store,
    attachments: buckets.attachments,
  }
  app = createApp(deps)
  limited = createApp({ ...deps, showcaseLimits: { perIp: 1, perStore: 10 } })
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
    await db.ownerDb.insert(store).values({ id, name, currency: "PEN", createdBy: "u-rosa" })
    await db.ownerDb.insert(storeMember).values({ storeId: id, userId: "u-rosa", role: "owner" })
    await db.ownerDb.insert(storeLink).values({ name: link, storeId: id, createdBy: "u-rosa" })
  }
  // El nombre que la tienda tenía antes.
  await db.ownerDb
    .insert(storeLink)
    .values({ name: "rosaantes", storeId, current: false, createdBy: "u-rosa" })

  const lona = await create(storeId, "Zapatilla de lona", { category: "Zapatillas" })
  const detail = await call("GET", `/api/stores/${storeId}/products/${lona}`)
  const negra39 = (detail.json.product.variants as Json[]).find(
    (v) => v.optionValues.join() === "negra,39",
  )!
  await call("POST", `/api/stores/${storeId}/variants/${negra39.id}/movements`, {
    kind: "entry",
    quantity: 7,
  })
  const hidden = await create(storeId, "Producto escondido")
  await db.ownerDb.update(product).set({ webVisible: false }).where(eq(product.id, hidden))
  const old = await create(storeId, "Producto que ya no se vende")
  await db.ownerDb.update(product).set({ status: "discontinued" }).where(eq(product.id, old))
  await create(otherId, "Producto de otra tienda")
})

afterAll(async () => {
  await db?.stop()
})

describe("el catálogo público", () => {
  it("da solo lo de esa tienda que se ve en la web y se vende", async () => {
    const response = await app.request(`${SERVER}/storefront/calzadosrosa`)
    expect(response.status).toBe(200)
    expect(response.headers.get("access-control-allow-origin")).toBe("*")
    const text = await response.text()
    const catalog = JSON.parse(text) as Json
    expect(catalog.store).toMatchObject({ name: "Calzados Rosa", link: "calzadosrosa" })
    expect(catalog.products).toEqual([
      expect.objectContaining({
        name: "Zapatilla de lona",
        slug: "zapatilla-de-lona",
        category: "Zapatillas",
        priceCents: 12900,
        from: false,
        sale: null,
        available: true,
        // Solo la talla que se puede pedir.
        sizes: ["39"],
        photo: null,
      }),
    ])
    for (const secret of ["minPriceCents", '"stock":', "barcode", '"sku"', "u-rosa"])
      expect(text, secret).not.toContain(secret)
  })

  it("el nombre de antes responde y dice el de ahora; uno que no existe, no", async () => {
    const old = await app.request(`${SERVER}/storefront/rosaantes`)
    expect(old.status).toBe(200)
    expect(((await old.json()) as Json).store.link).toBe("calzadosrosa")
    expect((await app.request(`${SERVER}/storefront/no-existe`)).status).toBe(404)
    expect((await app.request(`${SERVER}/storefront/..%2Fetc`)).status).toBe(404)
  })

  it("tiene el mismo tope que el resto de la vitrina", async () => {
    const visit = () =>
      limited.request(`${SERVER}/storefront/calzadosrosa`, {
        headers: { "cf-connecting-ip": "203.0.113.9" },
      })
    expect((await visit()).status).toBe(200)
    const second = await visit()
    expect(second.status).toBe(429)
    expect(second.headers.get("retry-after")).toBe("60")
  })
})
