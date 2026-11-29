/**
 * Configuración › Datos de la tienda contra una base real (lienzo aprobado el 28 nov): quién la ve
 * y la cambia, las reglas del RUC, la moneda con y sin ventas, lo que cada pedido guarda desde que
 * nace (moneda, régimen y letras), el IGV en el resumen y en Reportes, y que otra tienda y Sofi no
 * la toquen.
 */
import { saleOrder, store, storeEvent, storeMember, withPerson } from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { eq, sql } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { SOFI_ACTOR, withAgent } from "./agent.js"
import { createApp } from "./app.js"
import { createOrderIn, orderInput } from "./orders.js"
import { RegistryUnavailable, type TaxRegistry } from "./tax-registry.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const storeId = "11111111-1111-4111-8111-111111111111"
const newStore = "22222222-2222-4222-8222-222222222222"

const people = {
  rosa: { id: "u-rosa", email: "rosa@calzados.test", name: "Rosa Quispe" },
  lucia: { id: "u-lucia", email: "lucia@calzados.test", name: "Lucía Torres" },
  ajena: { id: "u-ajena", email: "ajena@otra.test", name: "Ajena" },
}
type Who = keyof typeof people
// biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
type Json = Record<string, any>

let db: TestDb
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"]
let jwk: JWK
let app: ReturnType<typeof createApp>
/** La misma API sin la clave del padrón. */
let withoutRegistry: ReturnType<typeof createApp>
let registryDown = false
const looked: string[] = []
const registry: TaxRegistry = {
  async lookup(ruc) {
    looked.push(ruc)
    if (registryDown) throw new RegistryUnavailable("sin red")
    return ruc === "20100047218"
      ? { legalName: "BANCO DE PRUEBA S.A.", address: "AV. PRUEBA 100, LIMA" }
      : null
  },
}

async function call(who: Who, method: string, path: string, body?: unknown, server = app) {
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
  const response = await server.request(`https://servidor.gestoria.test${path}`, {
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

const basic = { name: "Calzados Rosa", country: "PE", timeZone: "America/Lima" }
const save = (data: Json, id = storeId, who: Who = "rosa") =>
  call(who, "PATCH", `/api/stores/${id}/details`, { ...basic, ...data })
const profile = async (id = storeId, who: Who = "rosa") =>
  (await call(who, "GET", `/api/stores/${id}/details`)).json.details as Json
const ids: Record<string, Record<string, string>> = {}

/** Un producto con stock, Yape y una agencia: con qué anotar pedidos en esa tienda. */
async function stock(id: string) {
  const base = `/api/stores/${id}`
  const yape = (
    await call("rosa", "POST", `${base}/payment-methods`, {
      name: "Yape",
      typeCode: "68",
      collection: "comprobante",
    })
  ).json.method.id
  const reparto = (
    await call("rosa", "POST", `${base}/delivery-methods`, {
      name: "Agencia Shalom",
      type: "ParcelService",
      cost: "fijo",
      priceCents: 1000,
    })
  ).json.method.id
  const product = await call("rosa", "POST", `${base}/products`, {
    name: "Sandalia plataforma",
    listPriceCents: 18900,
    options: [{ name: "Talla", values: ["38"] }],
  })
  const variant = (await call("rosa", "GET", `${base}/products/${product.json.product.id}`)).json
    .product.variants[0].id
  await call("rosa", "POST", `${base}/variants/${variant}/movements`, {
    kind: "entrada",
    quantity: 50,
  })
  ids[id] = { yape, reparto, variant }
}

const order = (id = storeId) => ({
  customerName: "Mariela Ríos",
  customerPhone: "+51 987 654 321",
  channel: "whatsapp",
  lines: [{ variantId: ids[id]!.variant, quantity: 1 }],
  deliveryMethodId: ids[id]!.reparto,
  paymentMethodId: ids[id]!.yape,
})

async function note(id = storeId) {
  const created = await call("rosa", "POST", `/api/stores/${id}/orders`, order(id))
  expect(created.status).toBe(201)
  return created.json.order as Json
}
const detail = async (orderId: string, id = storeId) =>
  (await call("rosa", "GET", `/api/stores/${id}/orders/${orderId}`)).json.order as Json

const testOrder = (id: string) =>
  withPerson(db.appDb, { userId: "u-rosa", email: people.rosa.email, storeId: id }, (tx) =>
    createOrderIn(tx, id, "u-rosa", orderInput.parse(order(id)), { test: true }),
  )

beforeAll(async () => {
  db = await startTestDb()
  const pair = await generateKeyPair("EdDSA", { crv: "Ed25519" })
  privateKey = pair.privateKey
  jwk = { ...(await exportJWK(pair.publicKey)), alg: "EdDSA", kid: "k1" }
  const deps = {
    appDb: db.appDb,
    ownerDb: db.ownerDb,
    account: { url: ACCOUNT, eventsSecret: "", keys: createLocalJWKSet({ keys: [jwk] }) },
    webURL: WEB,
  }
  app = createApp({ ...deps, taxRegistry: registry })
  withoutRegistry = createApp(deps)
  for (const who of Object.keys(people) as Who[]) await call(who, "GET", "/api/me")
  await db.ownerDb.insert(store).values([
    { id: storeId, name: "Calzados Rosa", currency: "PEN", country: "PE", createdBy: "u-rosa" },
    { id: newStore, name: "Brillo Natural", currency: "PEN", country: "PE", createdBy: "u-rosa" },
  ])
  await db.ownerDb.insert(storeMember).values([
    { storeId, userId: "u-rosa", role: "owner" },
    { storeId, userId: "u-lucia", role: "sales", addedBy: "u-rosa" },
    { storeId: newStore, userId: "u-rosa", role: "owner" },
  ])
  await stock(storeId)
}, 120_000)

afterAll(async () => {
  await db?.stop()
})

describe("quién la ve y la cambia", () => {
  it("el Dueño la ve entera; Ventas no, ni la cambia; otra persona ni sabe que existe", async () => {
    const seen = await profile()
    expect(seen).toMatchObject({
      name: "Calzados Rosa",
      currency: "PEN",
      tax: { regime: null, taxId: null },
      orderPrefix: null,
      suggestedPrefix: "CR",
      nextNumber: 1,
      sales: 0,
      taxLookup: true,
      example: { name: "Sandalia plataforma", priceCents: 18900 },
    })
    expect((await call("lucia", "GET", `/api/stores/${storeId}/details`)).status).toBe(403)
    expect((await save({ orderPrefix: "ZZ" }, storeId, "lucia")).status).toBe(403)
    expect((await call("ajena", "GET", `/api/stores/${storeId}/details`)).status).toBe(404)
    expect((await save({ orderPrefix: "ZZ" }, storeId, "ajena")).status).toBe(404)
    expect(
      (await call("lucia", "GET", `/api/stores/${storeId}/tax-lookup?taxId=20100047218`)).status,
    ).toBe(403)
    expect(looked).toEqual([])
  })

  it("Sofi no cambia los datos de la tienda, ni la base se lo permite", async () => {
    const changed = await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
      tx
        .update(store)
        .set({ orderPrefix: "SF", contactWhatsapp: "+51999999999" })
        .where(eq(store.id, storeId))
        .returning({ id: store.id }),
    )
    expect(changed).toEqual([])
    expect((await profile()).orderPrefix).toBeNull()
  })

  it("en otra tienda, la base no deja cambiar nada", async () => {
    const changed = await withPerson(
      db.appDb,
      { userId: "u-ajena", email: people.ajena.email, storeId: newStore },
      (tx) =>
        tx
          .update(store)
          .set({ orderPrefix: "XX" })
          .where(eq(store.id, storeId))
          .returning({ id: store.id }),
    )
    expect(changed).toEqual([])
  })
})

describe("los impuestos", () => {
  it("con RUC pide el régimen y revisa su dígito; Nuevo RUS no es para una empresa", async () => {
    const noRegime = await save({ taxRegime: null, taxId: "20100047218" })
    expect(noRegime.status).toBe(400)
    expect(noRegime.json.error.fields).toHaveProperty("taxRegime")
    const noRuc = await save({ taxRegime: "rmt", taxId: "" })
    expect(noRuc.json.error.fields.taxId).toMatch(/Todavía no tengo RUC/)
    const bad = await save({ taxRegime: "rmt", taxId: "20100047219" })
    expect(bad.status).toBe(400)
    expect(bad.json.error.fields.taxId).toMatch(/Ese RUC no existe/)
    const rus = await save({ taxRegime: "rus", taxId: "20100047218" })
    expect(rus.json.error.fields.taxRegime).toMatch(/Nuevo RUS/)
    expect((await profile()).tax).toMatchObject({ regime: null, taxId: null })
  })

  it("«Todavía no tengo RUC» es una respuesta completa y no guarda nada más", async () => {
    expect((await save({ taxRegime: "sin_ruc", taxId: null })).status).toBe(200)
    expect((await profile()).tax).toEqual({
      regime: "sin_ruc",
      taxId: null,
      legalName: null,
      fiscalAddress: null,
    })
  })

  it("fuera de Perú no se guardan impuestos; cambiar solo el país no borra lo guardado", async () => {
    const abroad = await save({ country: "BO", taxRegime: "rmt", taxId: "20100047218" })
    expect(abroad.status).toBe(400)
    expect(abroad.json.error.fields).toHaveProperty("taxRegime")
    await save({ taxRegime: "rmt", taxId: "20100047218", legalName: "Calzados Rosa S.A.C." })
    expect((await save({ country: "BO" })).status).toBe(200)
    expect((await profile()).tax).toMatchObject({ regime: "rmt", taxId: "20100047218" })
    // Fuera de Perú, un pedido nuevo no separa nada.
    expect((await note()).tax).toBeNull()
    await save({ taxRegime: "sin_ruc" })
    // El pedido que se acaba de anotar no cuenta en lo que sigue.
    await db.ownerDb.delete(saleOrder).where(eq(saleOrder.storeId, storeId))
  })
})

describe("lo que cada pedido guarda desde que nace", () => {
  it("las letras no reinician la cuenta y el régimen de su día no cambia después", async () => {
    const first = await note()
    expect(first).toMatchObject({ number: "0001", currency: "PEN", tax: null })

    expect(
      (
        await save({
          taxRegime: "rmt",
          taxId: "20100047218",
          legalName: " Calzados Rosa S.A.C. ",
          fiscalAddress: "Av. Arequipa 1234",
          orderPrefix: "cr",
        })
      ).status,
    ).toBe(200)
    const second = await note()
    expect(second.number).toBe("CR-0002")
    // S/ 189 más S/ 10 de envío: S/ 168.64 sin IGV y S/ 30.36 de IGV.
    expect(second.tax).toEqual({ percent: 18, baseCents: 16864, taxCents: 3036 })
    expect(second.totalCents).toBe(19900)

    expect((await save({ orderPrefix: "LR", taxRegime: "rus", taxId: "10456789124" })).status).toBe(
      200,
    )
    const third = await note()
    expect(third).toMatchObject({ number: "LR-0003", tax: null })
    // Los de antes siguen como nacieron.
    expect(await detail(first.id)).toMatchObject({ number: "0001", tax: null })
    expect(await detail(second.id)).toMatchObject({
      number: "CR-0002",
      tax: { baseCents: 16864 },
    })
    // Otro RUC no arrastra la razón social ni la dirección del anterior.
    expect((await profile()).tax).toEqual({
      regime: "rus",
      taxId: "10456789124",
      legalName: null,
      fiscalAddress: null,
    })
    const list = await call("rosa", "GET", `/api/stores/${storeId}/orders`)
    expect(list.json.orders.map((o: Json) => o.number).sort()).toEqual([
      "0001",
      "CR-0002",
      "LR-0003",
    ])
  })

  it("la aplicación no puede reescribir lo que guardó un pedido, ni inventarlo al crearlo", async () => {
    await expect(
      withPerson(db.appDb, { userId: "u-rosa", email: people.rosa.email, storeId }, (tx) =>
        tx.update(saleOrder).set({ taxRegime: "general" }).where(eq(saleOrder.storeId, storeId)),
      ),
    ).rejects.toThrow()
    const [row] = await db.ownerDb
      .select({ regime: saleOrder.taxRegime, code: saleOrder.code })
      .from(saleOrder)
      .where(eq(saleOrder.code, "CR-0002"))
    expect(row).toEqual({ regime: "rmt", code: "CR-0002" })
  })

  it("Reportes separa el IGV solo de lo cobrado de pedidos que lo separan", async () => {
    // Se cobra el pedido sin IGV (0001) y el que lo separa (CR-0002).
    for (const code of ["0001", "CR-0002"]) {
      const [row] = await db.ownerDb
        .select({ id: saleOrder.id })
        .from(saleOrder)
        .where(eq(saleOrder.code, code))
      await db.ownerDb.execute(sql`insert into order_payment
        (store_id, order_id, kind, status, amount_cents, method_name, method_type,
          created_by, reviewed_by, reviewed_at)
        values (${storeId}, ${row!.id}, 'comprobante', 'confirmado', 19900, 'Yape', '68',
          'u-rosa', 'u-rosa', now())`)
    }
    const report = (await call("rosa", "GET", `/api/stores/${storeId}/reports`)).json
    expect(report.sold.cents).toBe(39800)
    expect(report.tax).toEqual({
      percent: 18,
      baseCents: 16864,
      taxCents: 3036,
      untaxedCents: 19900,
    })
  })

  it("lo que se devuelve de una venta sin IGV no le resta IGV, aunque hoy la tienda lo separe", async () => {
    expect((await save({ taxRegime: "rmt", taxId: "10456789124" })).status).toBe(200)
    // La devolución del pedido 0001 (sin IGV) nace hoy, ya con MYPE Tributario.
    const [back] = (await db.ownerDb.execute(sql`insert into sale_order
      (store_id, number, state, channel, customer_name, delivery_name, delivery_type,
        delivery_list_cents, delivery_cents, payment_name, payment_collection, items_auto_cents,
        subtotal_cents, total_cents, return_credit_cents, exchange_of_id, created_by)
      select store_id, 900, 'entregado', channel, customer_name, delivery_name, delivery_type,
        0, 0, payment_name, payment_collection, 0, 0, -5000, 5000, id, 'u-rosa'
      from sale_order where store_id = ${storeId} and code = '0001'
      returning id, tax_regime`)) as unknown as { id: string; tax_regime: string }[]
    expect(back?.tax_regime).toBe("rmt")
    await db.ownerDb.execute(sql`insert into order_refund
      (store_id, order_id, amount_cents, method_name, method_type, created_by)
      values (${storeId}, ${back!.id}, 5000, 'Plin', '68', 'u-rosa')`)
    const report = (await call("rosa", "GET", `/api/stores/${storeId}/reports`)).json
    expect(report.sold.cents).toBe(34800)
    expect(report.tax).toMatchObject({ baseCents: 16864, taxCents: 3036, untaxedCents: 14900 })
    await save({ taxRegime: "rus", taxId: "10456789124" })
  })
})

describe("la moneda", () => {
  it("con una venta queda fija y dice por qué", async () => {
    const locked = await save({ currency: "USD" })
    expect(locked.status).toBe(409)
    expect(locked.json.error.fields.currency).toMatch(/Ya tienes ventas/)
    expect((await profile()).currency).toBe("PEN")
  })

  it("sin ventas se cambia: los pedidos de prueba no cuentan y siguen en la suya", async () => {
    const data = { name: "Brillo Natural", currency: "USD" }
    await stock(newStore)
    const trial = await testOrder(newStore)
    expect((await save(data, newStore)).status).toBe(200)
    const after = await profile(newStore)
    expect(after).toMatchObject({ currency: "USD", sales: 0, testOrders: 1, products: 1 })
    expect((await detail(trial.id, newStore)).currency).toBe("PEN")
    // Los precios conservan su cifra.
    expect(after.example.priceCents).toBe(18900)
    const [event] = await db.ownerDb
      .select({ detail: storeEvent.detail })
      .from(storeEvent)
      .where(eq(storeEvent.storeId, newStore))
      .orderBy(sql`${storeEvent.createdAt} desc`)
      .limit(1)
    expect(event?.detail).toMatchObject({ currency: { antes: "PEN", ahora: "USD" } })
  })

  it("con precios puestos no pasa a una moneda con otros decimales", async () => {
    const chile = await save({ name: "Brillo Natural", currency: "CLP" }, newStore)
    expect(chile.status).toBe(409)
    expect(chile.json.error.fields.currency).toMatch(/decimales/)
  })

  it("una carga abierta cuenta como cifras escritas; descartada, ya no", async () => {
    const id = (
      await call("rosa", "POST", "/api/stores", {
        name: "Zapatos QA",
        currency: "PEN",
        country: "PE",
      })
    ).json.store.id as string
    const load = (await call("rosa", "POST", `/api/stores/${id}/imports`)).json.load.id as string
    await db.ownerDb.execute(sql`insert into bulk_load_item (store_id, load_id, list_price_cents)
      values (${id}, ${load}, 4500)`)
    expect((await save({ currency: "CLP" }, id)).status).toBe(409)
    expect((await call("rosa", "DELETE", `/api/stores/${id}/imports/${load}`)).status).toBe(204)
    expect((await save({ currency: "CLP" }, id)).status).toBe(200)
  })

  it("un pedido anulado sin pagos no la fija; uno por pagar, sí", async () => {
    const created = await note(newStore)
    expect((await save({ name: "Brillo Natural", currency: "PEN" }, newStore)).status).toBe(409)
    await call("rosa", "POST", `/api/stores/${newStore}/orders/${created.id}/cancel`, {
      reason: "Era una prueba",
    })
    expect((await save({ name: "Brillo Natural", currency: "PEN" }, newStore)).status).toBe(200)
  })

  it("un anulado con una captura por confirmar la fija: ese dinero está en la moneda de antes", async () => {
    const created = await note(newStore)
    await db.ownerDb.execute(sql`insert into order_payment
      (store_id, order_id, kind, status, amount_cents, method_name, method_type, created_by)
      values (${newStore}, ${created.id}, 'comprobante', 'por_confirmar', 5000, 'Yape', '68', 'u-rosa')`)
    await call("rosa", "POST", `/api/stores/${newStore}/orders/${created.id}/cancel`, {
      reason: "Ya no lo quiere",
    })
    const locked = await save({ currency: "USD" }, newStore)
    expect(locked.status).toBe(409)
    // La captura que no coincide ya no es dinero.
    await db.ownerDb.execute(sql`update order_payment set status = 'no_coincide', note = 'No llegó',
      reviewed_by = 'u-rosa', reviewed_at = now() where order_id = ${created.id}`)
    expect((await save({ currency: "USD" }, newStore)).status).toBe(200)
  })
})

describe("guardar solo lo que cambió", () => {
  it("un PATCH con un solo dato no toca el nombre, el país ni la hora", async () => {
    const before = await profile()
    expect(
      (await call("rosa", "PATCH", `/api/stores/${storeId}/details`, { orderPrefix: "ZZ" })).status,
    ).toBe(200)
    expect(await profile()).toMatchObject({
      name: before.name,
      country: before.country,
      timeZone: before.timeZone,
      orderPrefix: "ZZ",
    })
  })
})

describe("el contacto", () => {
  it("el WhatsApp con su código de país; las redes, solo el usuario", async () => {
    const bad = await save({
      contactWhatsapp: "987654321",
      contactEmail: "ventas@",
      socialTiktok: "mi tienda",
    })
    expect(bad.status).toBe(400)
    expect(Object.keys(bad.json.error.fields).sort()).toEqual([
      "contactEmail",
      "contactWhatsapp",
      "socialTiktok",
    ])
    expect(
      (
        await save({
          contactWhatsapp: "+51987654321",
          contactEmail: "ventas@calzadosrosa.pe",
          socialInstagram: "https://instagram.com/calzadosrosa",
          socialTiktok: "@calzadosrosa",
          socialFacebook: "",
        })
      ).status,
    ).toBe(200)
    expect((await profile()).contact).toEqual({
      whatsapp: "+51987654321",
      email: "ventas@calzadosrosa.pe",
      instagram: "calzadosrosa",
      tiktok: "calzadosrosa",
      facebook: null,
    })
  })

  it("lo que no se manda no se toca", async () => {
    expect((await save({ orderPrefix: "" })).status).toBe(200)
    const after = await profile()
    expect(after.orderPrefix).toBeNull()
    expect(after.contact.email).toBe("ventas@calzadosrosa.pe")
    expect(after.tax.taxId).toBe("10456789124")
  })
})

describe("la consulta del RUC", () => {
  it("propone lo que figura sin guardar nada", async () => {
    const found = await call("rosa", "GET", `/api/stores/${storeId}/tax-lookup?taxId=20100047218`)
    expect(found.json.record).toEqual({
      found: true,
      taxId: "20100047218",
      legalName: "BANCO DE PRUEBA S.A.",
      address: "AV. PRUEBA 100, LIMA",
    })
    expect((await profile()).tax.taxId).toBe("10456789124")
    const missing = await call("rosa", "GET", `/api/stores/${storeId}/tax-lookup?taxId=10456789124`)
    expect(missing.json.record).toEqual({ found: false, taxId: "10456789124" })
  })

  it("un RUC mal escrito no gasta una consulta; si SUNAT no responde, lo dice", async () => {
    const before = looked.length
    const bad = await call("rosa", "GET", `/api/stores/${storeId}/tax-lookup?taxId=20100047219`)
    expect(bad.status).toBe(400)
    expect(looked.length).toBe(before)
    registryDown = true
    const down = await call("rosa", "GET", `/api/stores/${storeId}/tax-lookup?taxId=20100047218`)
    expect(down.status).toBe(502)
    expect(down.json.error.message).toMatch(/Escribe tu razón social/)
    registryDown = false
  })

  it("sin la clave del servicio no se ofrece", async () => {
    const seen = await call(
      "rosa",
      "GET",
      `/api/stores/${storeId}/details`,
      undefined,
      withoutRegistry,
    )
    expect(seen.json.details.taxLookup).toBe(false)
    const asked = await call(
      "rosa",
      "GET",
      `/api/stores/${storeId}/tax-lookup?taxId=20100047218`,
      undefined,
      withoutRegistry,
    )
    expect(asked.status).toBe(404)
  })
})
