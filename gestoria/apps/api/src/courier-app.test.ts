/**
 * gestorIA Reparto (tablero 23 del lienzo principal; lienzo de Pedidos, tablero 08; ADR 0247),
 * contra una base real y un token firmado como el de la cuenta (agregarlo con su QR se prueba en
 * `courier-pairing.test.ts`): «Hoy» con cada tienda por separado y
 * solo lo asignado de hoy, y cada acción con la misma operación de Despachos: «Salí», cobrar en la
 * puerta con efectivo, POS (con la foto del voucher) o Yape a la tienda (que la tienda confirma),
 * «Entregado» que el servidor rechaza sin pago confirmado, la agencia con su número y la foto del
 * comprobante, y una acción repetida por la cola de la app que no se hace dos veces. «Recoger» (el
 * recojo de una devolución, con la misma operación de «Ya llegó») y «No se entregó» (con el cargo
 * del viaje de la regla de la tienda), sin que otro repartidor de la tienda pueda tocarlos.
 */
import { randomUUID } from "node:crypto"
import {
  orderCharge,
  orderEvent,
  orderPayment,
  orderPhoto,
  returnCase,
  saleOrder,
  store,
  storeCourier,
  storeMember,
  storeReturnPolicy,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { and, eq, sql } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createApp } from "./app.js"
import { asCourier, courierCash } from "./courier-app.js"
import { memoryBuckets } from "./files.js"
import { faultDaysCopy, policyColumns, RECOMMENDED } from "./return-policy.js"
import { addDays, dayIn } from "./time.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const SERVER = "https://servidor.gestoria.test"

let db: TestDb
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"]
let app: ReturnType<typeof createApp>
const buckets = memoryBuckets()

const people = {
  rosa: { id: "u-rosa", email: "rosa@calzados.test", name: "Rosa Quispe" },
  lucia: { id: "u-lucia", email: "lucia@calzados.test", name: "Lucía Torres" },
  ana: { id: "u-ana", email: "ana@hojaviva.test", name: "Ana Flores" },
  kevin: { id: "u-kevin", email: "kevin@reparto.test", name: "Kevin Rojas" },
  jhon: { id: "u-jhon", email: "jhon@reparto.test", name: "Jhon Vega" },
  pedro: { id: "u-pedro", email: "pedro@otro.test", name: "Pedro Soto" },
}
type Who = keyof typeof people
const kevinPerson = { userId: people.kevin.id, email: people.kevin.email, name: people.kevin.name }
const storeId = randomUUID()
const hojaId = randomUUID()
const base = `/api/stores/${storeId}`
const courierBase = `/api/courier/stores/${storeId}`
const today = dayIn("America/Lima")

/** Una foto de verdad, de 1 × 1: el servidor mira sus primeros bytes y la arma con sharp. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
)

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

async function call(who: Who | null, method: string, path: string, body?: unknown) {
  const response = await app.request(`${SERVER}${path}`, {
    method,
    headers: {
      // La app del repartidor es de Android: llama sin origen.
      ...(path.startsWith("/api/courier") || path.startsWith("/courier-") ? {} : { origin: WEB }),
      ...(who ? { authorization: `Bearer ${await tokenFor(who)}` } : {}),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  return {
    status: response.status,
    headers: response.headers,
    json: (text ? JSON.parse(text) : {}) as Json,
  }
}

/** Lo que manda la app con una foto: `datos` y la foto en su campo. */
async function send(who: Who, path: string, data: Json, field: string, photo: Buffer | null) {
  const form = new FormData()
  form.set("datos", JSON.stringify(data))
  if (photo) form.set(field, new File([photo], "foto.png", { type: "image/png" }))
  const response = await app.request(`${SERVER}${path}`, {
    method: "POST",
    headers: { authorization: `Bearer ${await tokenFor(who)}` },
    body: form,
  })
  const text = await response.text()
  return { status: response.status, json: (text ? JSON.parse(text) : {}) as Json }
}

const ids = { yape: "", efectivo: "", pos: "", reparto: "", agencia: "", t38: "" }
const couriers = { kevin: "", jhon: "", luis: "", kevinHoja: "" }

const order = (over: Json = {}) => ({
  customerName: "Jorge Paredes",
  customerPhone: "+51 987 654 321",
  channel: "whatsapp",
  address: "Av. Sáenz Peña 820, Callao",
  lines: [{ variantId: ids.t38, quantity: 1 }],
  deliveryMethodId: ids.reparto,
  paymentMethodId: ids.efectivo,
  deliverOn: today,
  ...over,
})

/** Un pedido de la tienda para un repartidor, ya empacado («Se lo di a…»). */
async function orderFor(courierId: string, over: Json = {}, packed = true) {
  const made = (await call("lucia", "POST", `${base}/orders`, order(over))).json.order
  const assigned = await call("lucia", "POST", `${base}/orders/${made.id}/courier`, {
    courier: { courierId },
  })
  expect(assigned.status).toBe(200)
  if (packed)
    expect((await call("lucia", "POST", `${base}/orders/${made.id}/packed`)).status).toBe(200)
  return made as Json
}

/** Él muestra «Mi QR» y la tienda lo agrega en el registro que ya tenía. */
async function addByQr(who: Who, courierId: string, owner: Who = "rosa", shop = storeId) {
  const { code } = (await call(who, "POST", "/api/courier/pairing")).json
  return call(owner, "POST", `/api/stores/${shop}/couriers/pairing`, { code, courierId })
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
    storage: buckets.store,
    attachments: buckets.attachments,
  })
  for (const who of Object.keys(people) as Who[]) await call(who, "GET", "/api/me")
  await db.ownerDb.insert(store).values([
    { id: storeId, name: "Calzados Rosa", currency: "PEN", createdBy: "u-rosa" },
    { id: hojaId, name: "Hoja Viva", currency: "PEN", createdBy: "u-ana" },
  ])
  // Su política de cambios, ya en uso: sin «Usar esta política» nada se aprueba dentro de ella.
  await db.ownerDb.insert(storeReturnPolicy).values({
    storeId,
    ...policyColumns(RECOMMENDED),
    faultDays: faultDaysCopy(RECOMMENDED),
    adoptedAt: new Date(),
    updatedBy: "u-rosa",
  })
  await db.ownerDb.insert(storeMember).values([
    { storeId, userId: "u-rosa", role: "owner" },
    { storeId, userId: "u-lucia", role: "sales", addedBy: "u-rosa" },
    { storeId: hojaId, userId: "u-ana", role: "owner" },
  ])
  const pay = async (body: Json) =>
    (await call("rosa", "POST", `${base}/payment-methods`, body)).json.method.id as string
  ids.yape = await pay({
    kind: "wallet",
    name: "Yape",
    phone: "+51987654321",
    holder: "Rosa Quispe",
  })
  ids.efectivo = await pay({ kind: "cash" })
  ids.pos = await pay({ kind: "pos" })
  const deliver = async (body: Json) =>
    (await call("rosa", "POST", `${base}/delivery-methods`, body)).json.method.id as string
  ids.reparto = await deliver({
    name: "Reparto en Lima",
    type: "DeliveryModeOwnFleet",
    cost: "fixed",
    priceCents: 1000,
    acceptsPayOnDelivery: true,
  })
  ids.agencia = await deliver({ name: "Envío a provincia", type: "ParcelService", cost: "free" })
  const zapatilla = await call("rosa", "POST", `${base}/products`, {
    name: "Zapatilla urbana",
    listPriceCents: 19400,
    options: [{ name: "Talla", values: ["38"] }],
  })
  ids.t38 = (
    await call("rosa", "GET", `${base}/products/${zapatilla.json.product.id}`)
  ).json.product.variants[0].id
  await call("rosa", "POST", `${base}/variants/${ids.t38}/movements`, {
    kind: "entry",
    quantity: 30,
  })
  const add = async (name: string, phone: string) =>
    (
      await call("rosa", "POST", `${base}/couriers`, {
        name,
        phone,
        payCents: 800,
        failedTripPaid: true,
      })
    ).json.courier.id as string
  couriers.kevin = await add("Kevin", "+51911222333")
  couriers.jhon = await add("Jhon", "+51911222444")
  couriers.luis = await add("Luis", "+51911222555")
  // «Mi QR» pide su perfil de repartidor.
  for (const who of ["kevin", "jhon", "pedro"] as const) {
    const saved = await call(who, "PATCH", "/api/courier/profile", {
      name: people[who].name,
      vehicle: "",
      plate: "",
    })
    expect(saved.status).toBe(200)
  }
}, 120_000)

afterAll(async () => {
  await db?.stop()
})

describe("la tienda agrega con su QR a quienes ya tenía anotados", () => {
  it("quedan en su registro, con su app", async () => {
    for (const who of ["kevin", "jhon"] as const)
      expect((await addByQr(who, couriers[who])).status).toBe(201)
    const list = await call("rosa", "GET", `${base}/couriers`)
    expect(list.json.couriers.find((c: Json) => c.id === couriers.kevin)).toMatchObject({
      name: "Kevin",
      team: false,
      app: "usa",
    })
    expect((await call("pedro", "GET", "/api/courier/me")).json.stores).toEqual([])
  })
})

describe("«Hoy»: solo lo asignado, de cada tienda por separado", () => {
  const mine: Record<string, string> = {}

  beforeAll(async () => {
    mine.a = (await orderFor(couriers.kevin, { customerName: "Rocío Paredes" })).id
    mine.b = (await orderFor(couriers.kevin, { customerName: "Diana Flores" })).id
    mine.jhon = (await orderFor(couriers.jhon, { customerName: "Luis García" })).id
    mine.manana = (
      await orderFor(
        couriers.kevin,
        { customerName: "Kiara Ruiz", deliverOn: addDays(today, 1) },
        false,
      )
    ).id
    mine.pasado = (
      await orderFor(
        couriers.kevin,
        { customerName: "Lorena Díaz", deliverOn: addDays(today, 2) },
        false,
      )
    ).id
  })

  it("ve lo suyo de hoy con lo que cobra; lo de pasado mañana y lo de Jhon, no", async () => {
    const day = (await call("kevin", "GET", "/api/courier/today")).json.days[0]
    expect(day.store).toMatchObject({
      name: "Calzados Rosa",
      courierId: couriers.kevin,
      team: false,
    })
    const seen = (day.orders as Json[]).map((o) => o.id)
    expect(seen).toEqual(expect.arrayContaining([mine.a, mine.b]))
    expect(seen).not.toContain(mine.jhon)
    expect(seen).not.toContain(mine.pasado)
    expect(day.tomorrow).toBe(1)
    const rocio = (day.orders as Json[]).find((o) => o.id === mine.a)
    expect(rocio).toMatchObject({
      customerName: "Rocío Paredes",
      phone: "+51 987 654 321",
      step: "to_ship",
      atDoor: true,
      dueCents: 20400,
      trip: "route",
    })
    expect(rocio?.lines[0]).toMatchObject({ name: "Zapatilla urbana", variant: "38", quantity: 1 })
    expect((day.methods as Json[]).map((m) => m.kind).sort()).toEqual(["cash", "pos", "yape"])
    const jhon = (await call("jhon", "GET", "/api/courier/today")).json.days[0]
    expect((jhon.orders as Json[]).map((o) => o.id)).toEqual([mine.jhon])
  })

  it("con otra tienda: «Mis tiendas» las dos, y ninguna sabe de la otra", async () => {
    const [kevinHoja] = await db.ownerDb
      .insert(storeCourier)
      .values({ storeId: hojaId, name: "Kevin R.", phone: "+51911222333", createdBy: "u-ana" })
      .returning({ id: storeCourier.id })
    couriers.kevinHoja = kevinHoja!.id
    expect((await addByQr("kevin", couriers.kevinHoja, "ana", hojaId)).status).toBe(201)
    const me = (await call("kevin", "GET", "/api/courier/me")).json
    expect(me.stores.map((s: Json) => s.name).sort()).toEqual(["Calzados Rosa", "Hoja Viva"])
    const rosa = (await call("rosa", "GET", `${base}/couriers`)).json.couriers as Json[]
    expect(rosa.map((c) => c.id)).not.toContain(couriers.kevinHoja)
    const today2 = (await call("kevin", "GET", "/api/courier/today")).json.days as Json[]
    expect(today2.find((d) => d.store.name === "Hoja Viva")?.orders).toEqual([])
    // Ni su cuenta abre lo de la tienda.
    const fromApp = await app.request(`${SERVER}${base}/orders`, {
      headers: { authorization: `Bearer ${await tokenFor("kevin")}` },
    })
    expect(fromApp.status).toBe(404)
  })

  it("lo de otro repartidor no se toca: ni salir ni entregar", async () => {
    const key = randomUUID()
    expect(
      (await call("kevin", "POST", `${courierBase}/orders/${mine.jhon}/shipped`, { key })).status,
    ).toBe(404)
  })

  it("«Salí»: la misma operación de Despachos, y la cola que lo manda dos veces no lo repite", async () => {
    const key = randomUUID()
    const out = await call("kevin", "POST", `${courierBase}/orders/${mine.a}/shipped`, { key })
    expect(out.json).toEqual({ ok: true, already: false })
    const again = await call("kevin", "POST", `${courierBase}/orders/${mine.a}/shipped`, { key })
    expect(again.json).toEqual({ ok: true, already: true })
    const events = await db.ownerDb
      .select({ action: orderEvent.action, actor: orderEvent.actorUserId })
      .from(orderEvent)
      .where(and(eq(orderEvent.orderId, mine.a), eq(orderEvent.action, "shipped")))
    expect(events).toEqual([{ action: "shipped", actor: "u-kevin" }])
    const [row] = await db.ownerDb
      .select({ state: saleOrder.state })
      .from(saleOrder)
      .where(eq(saleOrder.id, mine.a))
    expect(row?.state).toBe("on_the_way")
    // La tienda lo ve en su pedido: salió, a nombre de Kevin.
    const detail = (await call("lucia", "GET", `${base}/orders/${mine.a}`)).json.order
    expect((detail.events as Json[]).some((e) => e.action === "shipped")).toBe(true)
  })

  it("con el POS: la foto del voucher; queda cobrado a su nombre y entregado", async () => {
    const delivered = await send(
      "kevin",
      `${courierBase}/orders/${mine.a}/delivered`,
      { key: randomUUID(), payments: [{ methodId: ids.pos, amountCents: 20400 }] },
      "voucher",
      PNG,
    )
    expect(delivered.json).toEqual({ ok: true, already: false })
    const [payment] = await db.ownerDb
      .select({
        kind: orderPayment.kind,
        courierId: orderPayment.courierId,
        createdBy: orderPayment.createdBy,
        photo: orderPayment.photoType,
        missingVoucherPhoto: orderPayment.missingVoucherPhoto,
      })
      .from(orderPayment)
      .where(eq(orderPayment.orderId, mine.a))
    expect(payment).toEqual({
      kind: "on_delivery",
      courierId: couriers.kevin,
      createdBy: "u-kevin",
      photo: "image/png",
      missingVoucherPhoto: false,
    })
    const day = (await call("kevin", "GET", "/api/courier/today")).json.days[0]
    const plata = (await call("kevin", "GET", "/api/courier/money")).json.stores[0]
    expect(plata.posCents).toBe(20400)
    expect((day.orders as Json[]).find((o) => o.id === mine.a)?.step).toBe("delivered")
  })

  it("con el POS sin foto del voucher: se entrega igual y queda marcado «Sin foto del voucher» en Caja", async () => {
    const noPhoto = await orderFor(couriers.kevin, { customerName: "Teresa POS" })
    await call("kevin", "POST", `${courierBase}/orders/${noPhoto.id}/shipped`, {
      key: randomUUID(),
    })
    const delivered = await call("kevin", "POST", `${courierBase}/orders/${noPhoto.id}/delivered`, {
      key: randomUUID(),
      payments: [{ methodId: ids.pos, amountCents: noPhoto.totalCents }],
    })
    expect(delivered.status).toBe(200)
    expect(delivered.json).toEqual({ ok: true, already: false })
    const detail = (await call("rosa", "GET", `${base}/orders/${noPhoto.id}`)).json.order
    expect(detail.payments[0]).toMatchObject({
      kind: "on_delivery",
      methodType: "48",
      hasPhoto: false,
      missingVoucherPhoto: true,
    })
    const cash = (await call("rosa", "GET", `${base}/cash`)).json
    expect(
      (cash.missingVouchers as Json[]).some(
        (v) =>
          v.orderId === noPhoto.id &&
          v.amountCents === noPhoto.totalCents &&
          v.courierId === couriers.kevin,
      ),
    ).toBe(true)
    // El POS que sí llevó foto del voucher no aparece en «Sin foto del voucher».
    expect((cash.missingVouchers as Json[]).some((v) => v.orderId === mine.a)).toBe(false)
  })

  it("«Entregado» sin pago confirmado lo rechaza el servidor; el Yape en la puerta espera a la tienda", async () => {
    const nothing = await call("kevin", "POST", `${courierBase}/orders/${mine.b}/delivered`, {
      key: randomUUID(),
      payments: [],
    })
    expect(nothing.status).toBe(400)
    const yape = await send(
      "kevin",
      `${courierBase}/orders/${mine.b}/receipt`,
      { key: randomUUID(), methodId: ids.yape, amountCents: 20400 },
      "captura",
      // Otra imagen que la del voucher: la misma sería una captura repetida (pide otro sí).
      Buffer.concat([PNG, Buffer.from("yape")]),
    )
    expect(yape.json).toEqual({ ok: true, already: false })
    // En «Te toca» de quien confirma: Kevin está en la puerta.
    const home = (await call("lucia", "GET", `${base}/home`)).json
    const line = (home.toDo as Json[]).find((item) => item.orderId === mine.b)
    expect(line).toMatchObject({ kind: "payment", atDoor: "Kevin", amountCents: 20400 })
    const waiting = await call("kevin", "POST", `${courierBase}/orders/${mine.b}/delivered`, {
      key: randomUUID(),
      payments: [],
    })
    expect(waiting.status).toBe(409)
    expect(waiting.json.error.code).toBe("PAYMENT_PENDING")
    expect(
      (await call("kevin", "GET", "/api/courier/today")).json.days[0].orders.find(
        (o: Json) => o.id === mine.b,
      ),
    ).toMatchObject({ waitingStore: true })
    // El repartidor nunca confirma: lo hace la tienda.
    const [captured] = await db.ownerDb
      .select({ id: orderPayment.id })
      .from(orderPayment)
      .where(eq(orderPayment.orderId, mine.b))
    await call("lucia", "POST", `${base}/orders/${mine.b}/payments/${captured!.id}/review`, {
      decision: "confirm",
    })
    const done = await call("kevin", "POST", `${courierBase}/orders/${mine.b}/delivered`, {
      key: randomUUID(),
      payments: [],
    })
    expect(done.json).toEqual({ ok: true, already: false })
  })

  it("en efectivo: lo que falta, a su nombre (lo entrega en Caja)", async () => {
    const carla = (await orderFor(couriers.kevin, { customerName: "Carla Mendoza" })).id
    await call("kevin", "POST", `${courierBase}/orders/${carla}/shipped`, { key: randomUUID() })
    const wrong = await call("kevin", "POST", `${courierBase}/orders/${carla}/delivered`, {
      key: randomUUID(),
      payments: [{ methodId: ids.efectivo, amountCents: 20000 }],
    })
    expect(wrong.status).toBe(400)
    const key = randomUUID()
    const paid = await call("kevin", "POST", `${courierBase}/orders/${carla}/delivered`, {
      key,
      payments: [{ methodId: ids.efectivo, amountCents: 20400 }],
    })
    expect(paid.json.already).toBe(false)
    // Reenviado por la cola: no cobra dos veces.
    const again = await call("kevin", "POST", `${courierBase}/orders/${carla}/delivered`, {
      key,
      payments: [{ methodId: ids.efectivo, amountCents: 20400 }],
    })
    expect(again.json.already).toBe(true)
    const payments = await db.ownerDb
      .select({ id: orderPayment.id })
      .from(orderPayment)
      .where(eq(orderPayment.orderId, carla))
    expect(payments).toHaveLength(1)
    const plata = (await call("kevin", "GET", "/api/courier/money")).json.stores[0]
    expect(plata.collected).toEqual([
      expect.objectContaining({ orderId: carla, cents: 20400, received: false }),
    ])
    expect(plata.toHandOverCents).toBe(20400)
  })

  it("cobrar con vuelto: cuánto cobrar y el vuelto los dice el servidor, el sencillo sale antes de salir, y se cobra solo lo que debía", async () => {
    const rita = (await orderFor(couriers.kevin, { customerName: "Lorena Díaz" })).id
    const stop = async () => {
      const day = (await call("kevin", "GET", "/api/courier/today")).json.days[0]
      return { day, stop: (day.orders as Json[]).find((o) => o.id === rita) }
    }
    // Sin decir con cuánto paga: cobra lo que falta y no hay vuelto.
    expect((await stop()).stop).toMatchObject({
      atDoor: true,
      doorCents: 20400,
      paysWithCents: null,
      changeCents: null,
    })
    const said = await call("lucia", "POST", `${base}/orders/${rita}/pays-with`, {
      paysWithCents: 30000,
    })
    expect(said.status).toBe(200)
    const before = await stop()
    expect(before.stop).toMatchObject({ doorCents: 20400, paysWithCents: 30000, changeCents: 9600 })
    // El sencillo que lleva al salir: el vuelto de lo que todavía no sale.
    expect(before.day.sencilloCents).toBe(9600)
    await call("kevin", "POST", `${courierBase}/orders/${rita}/shipped`, { key: randomUUID() })
    expect((await stop()).day.sencilloCents).toBe(0)
    // Se anota lo que debía, no lo que la clienta entregó: el vuelto no es un cobro.
    const over = await call("kevin", "POST", `${courierBase}/orders/${rita}/delivered`, {
      key: randomUUID(),
      payments: [{ methodId: ids.efectivo, amountCents: 30000 }],
    })
    expect(over.status).toBe(400)
    const paid = await call("kevin", "POST", `${courierBase}/orders/${rita}/delivered`, {
      key: randomUUID(),
      payments: [{ methodId: ids.efectivo, amountCents: 20400 }],
    })
    expect(paid.json).toEqual({ ok: true, already: false })
    const [payment] = await db.ownerDb
      .select({ cents: orderPayment.amountCents })
      .from(orderPayment)
      .where(eq(orderPayment.orderId, rita))
    expect(payment?.cents).toBe(20400)
    // Ya entregado: nada que cobrar, y el vuelto ya no se lleva.
    expect((await stop()).stop).toMatchObject({ doorCents: 0, changeCents: null })
  })

  it("en la agencia: el N.º de envío y la foto del comprobante; pasa a «En camino» con el aviso", async () => {
    const sofia = (
      await call(
        "lucia",
        "POST",
        `${base}/orders`,
        order({
          customerName: "Sofía Medina",
          deliveryMethodId: ids.agencia,
          paymentMethodId: ids.yape,
        }),
      )
    ).json.order
    const receipt = new FormData()
    receipt.set("amountCents", String(sofia.totalCents))
    const captured = await app.request(`${SERVER}${base}/orders/${sofia.id}/receipt`, {
      method: "POST",
      headers: { origin: WEB, authorization: `Bearer ${await tokenFor("lucia")}` },
      body: receipt,
    })
    const payment = ((await captured.json()) as Json).order.payments[0].id
    await call("rosa", "POST", `${base}/orders/${sofia.id}/payments/${payment}/review`, {
      decision: "confirm",
    })
    await call("lucia", "POST", `${base}/orders/${sofia.id}/courier`, {
      courier: { courierId: couriers.kevin },
    })
    const noPhoto = await send(
      "kevin",
      `${courierBase}/orders/${sofia.id}/agency`,
      { key: randomUUID(), tracking: "7781234" },
      "proof",
      null,
    )
    expect(noPhoto.status).toBe(400)
    const left = await send(
      "kevin",
      `${courierBase}/orders/${sofia.id}/agency`,
      { key: randomUUID(), tracking: "7781234" },
      "proof",
      PNG,
    )
    expect(left.json).toEqual({ ok: true, already: false })
    const detail = (await call("lucia", "GET", `${base}/orders/${sofia.id}`)).json.order
    expect(detail).toMatchObject({ state: "on_the_way", tracking: "7781234" })
    const notice = (detail.events as Json[]).filter((e) => e.action === "notice").at(-1)
    expect(String(notice?.detail.text)).toContain("7781234")
    const photos = await db.ownerDb
      .select({ key: orderPhoto.objectKey })
      .from(orderPhoto)
      .where(eq(orderPhoto.orderId, sofia.id))
    expect(photos).toHaveLength(1)
    expect(buckets.attachments.files.has(`${photos[0]!.key}/original`)).toBe(true)
  })

  /** Una devolución con recojo hoy, aprobada y asignada a Kevin: su viaje solo recoge. */
  async function pickupTrip(customerName: string) {
    const made = (
      await call("lucia", "POST", `${base}/orders`, order({ customerName, deliverOn: null }))
    ).json.order
    const delivered = await call("lucia", "POST", `${base}/orders/${made.id}/delivered`, {
      collectedCents: made.totalCents,
      methodId: ids.efectivo,
    })
    expect(delivered.status).toBe(200)
    const asked = await call("lucia", "POST", `${base}/orders/${made.id}/returns`, {
      kind: "return",
      motive: "too_small",
      way: "pickup",
      wants: "store_credit",
      takes: [],
      said: "Me quedó chica",
      returns: [{ variantId: ids.t38, quantity: 1 }],
    })
    expect(asked.status).toBe(201)
    const approved = await call("lucia", "POST", `${base}/returns/${asked.json.case.id}/approve`, {
      pickupOn: today,
    })
    expect(approved.status).toBe(200)
    const trip = approved.json.case.exchange.id as string
    expect(
      (
        await call("lucia", "POST", `${base}/orders/${trip}/courier`, {
          courier: { courierId: couriers.kevin },
        })
      ).status,
    ).toBe(200)
    return { caseId: asked.json.case.id as string, trip }
  }

  const kevinOrder = async (id: string) =>
    ((await call("kevin", "GET", "/api/courier/today")).json.days[0].orders as Json[]).find(
      (o) => o.id === id,
    )

  it("«Recoger»: lo que recoge con su foto y su talla; la misma operación de «Ya llegó»; otro repartidor no puede", async () => {
    const { caseId, trip } = await pickupTrip("Kiara Soto")
    const stop = await kevinOrder(trip)
    expect(stop).toMatchObject({
      step: "to_pick_up",
      pickup: { kind: "return", said: "Me quedó chica", done: false },
    })
    expect(stop?.pickup.back).toEqual([
      expect.objectContaining({ name: "Zapatilla urbana", quantity: 1 }),
    ])
    // Otro repartidor de la tienda no lo toca, ni con su clave.
    const key = randomUUID()
    const url = `${courierBase}/orders/${trip}/picked-up`
    const other = await send("jhon", url, { key, condition: "nuevo" }, "recojo", PNG)
    expect(other.status).toBe(404)
    // Sin foto o sin decir cómo está, no se recoge.
    expect((await send("kevin", url, { key, condition: "nuevo" }, "recojo", null)).status).toBe(400)
    expect((await send("kevin", url, { key, condition: "roto" }, "recojo", PNG)).status).toBe(400)
    const kase = async () =>
      (await call("lucia", "GET", `${base}/returns/${caseId}`)).json.case as Json
    expect((await kase()).state).toBe("approved")
    const picked = await send("kevin", url, { key, condition: "con_uso" }, "recojo", PNG)
    expect(picked.json).toEqual({ ok: true, already: false })
    // La cola que lo manda otra vez no lo repite.
    const again = await send("kevin", url, { key, condition: "con_uso" }, "recojo", PNG)
    expect(again.json).toEqual({ ok: true, already: true })
    // La tienda lo ve como cuando lo marca ella: «Revisar», con cómo llegó, a nombre de Kevin.
    const after = await kase()
    expect(after.state).toBe("received")
    expect(JSON.stringify(after)).toContain("Con uso")
    const [received] = await db.ownerDb
      .select({ by: returnCase.receivedBy })
      .from(returnCase)
      .where(eq(returnCase.id, caseId))
    expect(received?.by).toBe("u-kevin")
    const photos = await db.ownerDb.execute<{ photo_key: string }>(
      sql`select photo_key from return_case_photo where case_id = ${caseId} and kind = 'pickup'`,
    )
    expect(photos).toHaveLength(1)
    // La foto del recojo es de la clienta: en su bucket, en la carpeta de su caso, y una sola vez
    // aunque la cola la reenvíe.
    expect(photos[0]!.photo_key).toContain(`/returns/${caseId}/photos/`)
    expect(buckets.attachments.files.has(photos[0]!.photo_key)).toBe(true)
    expect(
      [...buckets.attachments.files.keys()].filter((k) => k.includes(`/returns/${caseId}/`)),
    ).toHaveLength(1)
    const [state] = await db.ownerDb
      .select({ state: saleOrder.state })
      .from(saleOrder)
      .where(eq(saleOrder.id, trip))
    expect(state?.state).toBe("delivered")
    expect(await kevinOrder(trip)).toMatchObject({ step: "picked_up", pickup: { done: true } })
    // El hueco de antes: la historia del pedido entregado dice «Ya recogimos», con la misma operación
    // de la tienda, sin que Kevin pueda leer ese pedido (`courier_case_original`, 0111).
    const [original] = await db.ownerDb
      .select({ id: returnCase.orderId })
      .from(returnCase)
      .where(eq(returnCase.id, caseId))
    const notices = await db.ownerDb
      .select({ text: sql<string>`${orderEvent.detail}->>'text'`, by: orderEvent.actorUserId })
      .from(orderEvent)
      .where(and(eq(orderEvent.orderId, original!.id), eq(orderEvent.action, "notice")))
    const recogimos = notices.filter((n) => n.text.startsWith("Ya recogimos lo que vuelve, Kiara."))
    expect(recogimos).toHaveLength(1)
    expect(recogimos[0]?.by).toBe("u-kevin")
    const closed = await asCourier(db.appDb, kevinPerson, storeId, (tx) =>
      tx.execute<{ n: number }>(
        sql`select count(*)::int as n from sale_order where id = ${original!.id}`,
      ),
    )
    expect(closed[0]?.n).toBe(0)
  })

  it("«No se entregó»: «No estaba» vuelve a salir mañana; solo con sus motivos y solo de lo suyo", async () => {
    const away = (await orderFor(couriers.kevin, { customerName: "Elena Ríos" })).id
    const url = `${courierBase}/orders/${away}/not-delivered`
    const body = { key: randomUUID(), motive: "no_estaba", note: "Tocó dos veces" }
    expect((await call("jhon", "POST", url, body)).status).toBe(404)
    expect((await call("kevin", "POST", url, { key: randomUUID(), motive: "otro" })).status).toBe(
      400,
    )
    expect((await call("kevin", "POST", url, body)).json).toEqual({ ok: true, already: false })
    expect((await call("kevin", "POST", url, body)).json).toEqual({ ok: true, already: true })
    const [row] = await db.ownerDb
      .select({ state: saleOrder.state, day: saleOrder.deliverOn, courier: saleOrder.courierId })
      .from(saleOrder)
      .where(eq(saleOrder.id, away))
    expect(row).toEqual({ state: "to_ship", day: addDays(today, 1), courier: couriers.kevin })
    const [event] = await db.ownerDb
      .select({ actor: orderEvent.actorUserId, detail: orderEvent.detail })
      .from(orderEvent)
      .where(and(eq(orderEvent.orderId, away), eq(orderEvent.action, "not_delivered")))
    expect(event?.actor).toBe("u-kevin")
    expect(event?.detail).toMatchObject({ key: "no_estaba", reason: "No estaba: Tocó dos veces" })
    // Ya no está en su lista de hoy.
    expect(await kevinOrder(away)).toBeUndefined()
  })

  it("«No se entregó»: no pagó en la puerta, vuelve con él; si la regla cobra el viaje, la pantalla lo dice y queda el cargo", async () => {
    await db.ownerDb.update(store).set({ failedTrip: "customer" }).where(eq(store.id, storeId))
    try {
      const back = (await orderFor(couriers.kevin, { customerName: "Valeria Núñez" })).id
      const before = await kevinOrder(back)
      expect(before?.failedTrip).toMatchObject({ cents: 1000 })
      expect(before?.failedTrip.note).toContain("la clienta")
      const url = `${courierBase}/orders/${back}/not-delivered`
      const sent = await call("kevin", "POST", url, {
        key: randomUUID(),
        motive: "no_pago",
        note: "No tenía efectivo",
      })
      expect(sent.json).toEqual({ ok: true, already: false })
      expect(await kevinOrder(back)).toMatchObject({
        step: "returning",
        missed: { reason: "No pagó en la puerta", back: true },
      })
      const [charge] = await db.ownerDb
        .select({
          cents: orderCharge.amountCents,
          by: orderCharge.createdBy,
          kind: orderCharge.kind,
        })
        .from(orderCharge)
        .where(eq(orderCharge.orderId, back))
      expect(charge).toEqual({ cents: 1000, by: "u-kevin", kind: "trip" })
      // La tienda lo ve en su pedido, con lo que dijo la clienta y a nombre de Kevin.
      const detail = (await call("lucia", "GET", `${base}/orders/${back}`)).json.order
      const missed = (detail.events as Json[]).find((e) => e.action === "not_delivered")
      expect(missed?.detail).toMatchObject({ key: "no_pago", said: "No tenía efectivo" })
    } finally {
      await db.ownerDb.update(store).set({ failedTrip: "first_store" }).where(eq(store.id, storeId))
    }
  })

  it("deja una tienda: ya no la ve y lo suyo queda sin repartidor; la tienda saca a quien no era", async () => {
    const hojaOrder = await db.ownerDb
      .insert(saleOrder)
      .values({
        storeId: hojaId,
        number: 1,
        state: "to_ship",
        channel: "whatsapp",
        customerName: "María F.",
        deliveryName: "Reparto",
        deliveryType: "DeliveryModeOwnFleet",
        deliveryListCents: 0,
        deliveryCents: 0,
        paymentName: "Efectivo",
        paymentCollection: "on_delivery",
        itemsAutoCents: 5000,
        subtotalCents: 5000,
        totalCents: 5000,
        deliverOn: addDays(today, 3),
        courierId: couriers.kevinHoja,
        createdBy: "u-ana",
      })
      .returning({ id: saleOrder.id })
    // De Calzados Rosa lleva el pedido de Sofía en camino: no la deja hasta entregarlo.
    const carrying = await call("kevin", "POST", `/api/courier/stores/${storeId}/leave`)
    expect(carrying.status).toBe(409)
    expect(carrying.json.error.code).toBe("CARRYING")
    const left = await call("kevin", "POST", `/api/courier/stores/${hojaId}/leave`)
    expect(left.json).toEqual({ unassigned: 1 })
    const me = (await call("kevin", "GET", "/api/courier/me")).json
    expect(me.stores.map((s: Json) => s.name)).toEqual(["Calzados Rosa"])
    const [row] = await db.ownerDb
      .select({ courierId: saleOrder.courierId })
      .from(saleOrder)
      .where(eq(saleOrder.id, hojaOrder[0]!.id))
    expect(row?.courierId).toBeNull()
    // La tienda saca a Jhon: deja de ver sus entregas.
    const removed = await call("rosa", "DELETE", `${base}/couriers/${couriers.jhon}`)
    expect(removed.status).toBe(200)
    expect((await call("jhon", "GET", "/api/courier/today")).json.days).toEqual([])
    // Anotar otro «Jhon» es otro repartidor sin cuenta: no le devuelve la tienda a la cuenta de Jhon.
    const again = await call("rosa", "POST", `${base}/couriers`, {
      name: "Jhon",
      phone: "+51911222444",
      payCents: 800,
      failedTripPaid: true,
    })
    expect(again.status).toBe(201)
    expect(again.json.courier.id).not.toBe(couriers.jhon)
    expect((await call("jhon", "GET", "/api/courier/me")).json.stores).toEqual([])
  })
})

describe("«Mi plata hoy»: lo que cobró en efectivo y lo que falta entregar", () => {
  const pedro = { userId: people.pedro.id, email: people.pedro.email, name: people.pedro.name }
  const mine: Record<string, string> = {}
  const paymentOf = async (orderId: string) =>
    (
      await db.ownerDb
        .select({ id: orderPayment.id })
        .from(orderPayment)
        .where(eq(orderPayment.orderId, orderId))
    )[0]!.id
  const plataOf = async (who: Who) =>
    (await call(who, "GET", "/api/courier/money")).json.stores[0] as Json

  /** Pedro (el repartidor Luis) sale y cobra un pedido con efectivo, con la operación de su app. */
  const collect = async (name: string, over: Json = {}) => {
    const made = await orderFor(couriers.luis, { customerName: name, ...over })
    await call("pedro", "POST", `${courierBase}/orders/${made.id}/shipped`, { key: randomUUID() })
    const done = await call("pedro", "POST", `${courierBase}/orders/${made.id}/delivered`, {
      key: randomUUID(),
      payments: [{ methodId: ids.efectivo, amountCents: made.totalCents }],
    })
    expect(done.json).toEqual({ ok: true, already: false })
    return made
  }

  beforeAll(async () => {
    expect((await addByQr("pedro", couriers.luis)).status).toBe(201)
  })

  it("sin cobrar nada: ceros y sin lista", async () => {
    expect(await plataOf("pedro")).toMatchObject({
      collected: [],
      collectedCents: 0,
      toHandOverCents: 0,
      receivedCents: 0,
      handovers: [],
    })
  })

  it("dos cobros y una entrega parcial: las cifras cuadran con Caja", async () => {
    const a = await collect("Carla Núñez")
    const b = await collect("Diana Soto", { lines: [{ variantId: ids.t38, quantity: 2 }] })
    mine.a = a.id
    mine.b = b.id
    // Con el POS: va a la cuenta de la tienda, no al efectivo que entrega.
    const c = await orderFor(couriers.luis, { customerName: "Elena Ríos" })
    await call("pedro", "POST", `${courierBase}/orders/${c.id}/shipped`, { key: randomUUID() })
    const pos = await send(
      "pedro",
      `${courierBase}/orders/${c.id}/delivered`,
      { key: randomUUID(), payments: [{ methodId: ids.pos, amountCents: c.totalCents }] },
      "voucher",
      PNG,
    )
    expect(pos.json.ok).toBe(true)
    expect(a.totalCents).toBe(20400)
    expect(b.totalCents).toBe(39800)
    // Antes de que la tienda reciba nada: cobró S/ 602 y los debe todos.
    const before = await plataOf("pedro")
    expect(before.collected.map((one: Json) => [one.orderId, one.cents, one.received])).toEqual([
      [a.id, 20400, false],
      [b.id, 39800, false],
    ])
    expect(before).toMatchObject({
      collectedCents: 60200,
      toHandOverCents: 60200,
      earlierCents: 0,
      receivedCents: 0,
      posCents: 20400,
      walletCents: 0,
    })
    // Rosa recibe solo el primero y anota que dio S/ 4 de vuelto de más.
    const received = await call("rosa", "POST", `${base}/cash/received`, {
      courierId: couriers.luis,
      paymentIds: [await paymentOf(a.id)],
      receivedCents: 20000,
      note: "Dio vuelto de más",
    })
    expect(received.status).toBe(201)
    const after = await plataOf("pedro")
    expect(after).toMatchObject({
      collectedCents: 60200,
      // Le falta entregar solo lo del segundo.
      toHandOverCents: 39800,
      earlierCents: 0,
      // Lo que la tienda recibió es lo que entregó, no lo que debía.
      receivedCents: 20000,
    })
    expect(after.collected.map((one: Json) => [one.orderId, one.received])).toEqual([
      [a.id, true],
      [b.id, false],
    ])
    expect(after.handovers).toEqual([
      expect.objectContaining({
        expectedCents: 20400,
        receivedCents: 20000,
        differenceCents: -400,
      }),
    ])
    // Es la misma cifra de Caja: lo que trae y nadie recibió.
    const caja = (await call("rosa", "GET", `${base}/cash`)).json
    const luis = (caja.toReceive as Json[]).find((row) => row.courierId === couriers.luis)
    expect(luis?.cents).toBe(after.toHandOverCents)
  })

  it("lo de otros días que nadie recibió sigue por entregar, aunque el pedido ya no esté en su lista", async () => {
    // Mañana (en la hora de la tienda): lo cobrado hoy es de otro día y sigue sin recibirse.
    const tomorrow = new Date(Date.now() + 36 * 3_600_000)
    const next = (await courierCash(db.appDb, pedro, tomorrow)).stores[0]!
    expect(next).toMatchObject({
      collected: [],
      collectedCents: 0,
      toHandOverCents: 39800,
      earlierCents: 39800,
      receivedCents: 0,
    })
    // El pedido pasa a otro repartidor: el efectivo que Pedro ya cobró sigue siendo suyo y sigue
    // a la vista (sin el pedido), y el del otro repartidor no lo suma.
    await db.ownerDb
      .update(saleOrder)
      .set({ courierId: couriers.kevin })
      .where(eq(saleOrder.id, mine.b!))
    try {
      const plata = await plataOf("pedro")
      expect(plata).toMatchObject({ toHandOverCents: 39800, collectedCents: 60200 })
      expect(plata.collected.find((one: Json) => one.orderId === mine.b)).toMatchObject({
        number: "",
        cents: 39800,
        received: false,
      })
      expect((await plataOf("kevin")).collected.map((one: Json) => one.orderId)).not.toContain(
        mine.b,
      )
      const caja = (await call("rosa", "GET", `${base}/cash`)).json
      expect((caja.toReceive as Json[]).find((row) => row.courierId === couriers.luis)?.cents).toBe(
        39800,
      )
    } finally {
      await db.ownerDb
        .update(saleOrder)
        .set({ courierId: couriers.luis })
        .where(eq(saleOrder.id, mine.b!))
    }
  })

  it("el repartidor ve y cobra solo lo suyo", async () => {
    const rita = await orderFor(couriers.luis, { customerName: "Rita Campos" })
    // Kevin no ve lo de Pedro: ni su plata, ni sus pedidos, ni los «Recibí» a su nombre.
    const kevin = await plataOf("kevin")
    const seen = (kevin.collected as Json[]).map((one) => one.orderId)
    expect(seen).not.toContain(mine.a)
    expect(seen).not.toContain(mine.b)
    const kevinDay = (await call("kevin", "GET", "/api/courier/today")).json.days[0]
    expect((kevinDay.orders as Json[]).map((o) => o.id)).not.toContain(rita.id)
    // Y no puede cobrar ni entregar lo de Pedro.
    const taken = await call("kevin", "POST", `${courierBase}/orders/${rita.id}/delivered`, {
      key: randomUUID(),
      payments: [{ methodId: ids.efectivo, amountCents: rita.totalCents }],
    })
    expect(taken.status).toBe(404)
    expect(
      (
        await call("kevin", "POST", `${courierBase}/orders/${rita.id}/shipped`, {
          key: randomUUID(),
        })
      ).status,
    ).toBe(404)
    // Tampoco sin la tienda: quien no reparte para ella no ve su plata.
    expect((await call("ana", "GET", "/api/courier/money")).json.stores).toEqual([])
    // En la base, el modo de Kevin no lee los «Recibí» ni el efectivo de Pedro, y el de Pedro sí.
    const peek = (person: typeof pedro) =>
      asCourier(db.appDb, person, storeId, async (tx) => ({
        handovers: await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from cash_handover where courier_id = ${couriers.luis}::uuid`,
        ),
        covered: await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from cash_handover_payment`,
        ),
        cash: await tx.execute<{ n: number }>(
          sql`select count(*)::int as n from order_payment where order_id in (${mine.a}::uuid, ${mine.b}::uuid)`,
        ),
      }))
    const theirs = await peek(kevinPerson)
    expect([theirs.handovers[0]?.n, theirs.covered[0]?.n, theirs.cash[0]?.n]).toEqual([0, 0, 0])
    const own = await peek(pedro)
    expect([own.handovers[0]?.n, own.covered[0]?.n, own.cash[0]?.n]).toEqual([1, 1, 2])
    // Reparto solo lee: recibir sigue siendo de la tienda.
    await expect(
      asCourier(db.appDb, pedro, storeId, (tx) =>
        tx.execute(
          sql`insert into cash_handover (store_id, courier_id, expected_cents, received_cents, received_by)
            values (${storeId}::uuid, ${couriers.luis}::uuid, 1, 1, ${pedro.userId})`,
        ),
      ),
    ).rejects.toThrow()
  })
})

describe("su perfil, una vez para todas sus tiendas", () => {
  it("su nombre, su moto con placa y su foto", async () => {
    const saved = await call("kevin", "PATCH", "/api/courier/profile", {
      name: "Kevin Rojas",
      vehicle: "Moto Honda roja",
      plate: "1234-5a",
    })
    expect(saved.json.profile).toEqual({
      name: "Kevin Rojas",
      vehicle: "Moto Honda roja",
      plate: "1234-5A",
      photo: false,
    })
    const photo = await app.request(`${SERVER}/api/courier/profile/photo`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${await tokenFor("kevin")}`,
        "content-type": "image/png",
      },
      body: PNG,
    })
    expect(((await photo.json()) as Json).profile.photo).toBe(true)
    const list = (await call("rosa", "GET", `${base}/couriers`)).json.couriers as Json[]
    expect(list.find((c) => c.id === couriers.kevin)).toMatchObject({
      photo: true,
      vehicle: "Moto Honda roja · 1234-5A",
    })
    const [member] = await db.ownerDb
      .select({ userId: storeMember.userId })
      .from(storeMember)
      .where(and(eq(storeMember.storeId, storeId), eq(storeMember.userId, "u-kevin")))
    // Repartir no lo hace del equipo.
    expect(member).toBeUndefined()
  })
})
it("el token solo escribe el último punto y la clienta solo ve el nombre y la cercanía", async () => {
  await db.ownerDb.execute(
    sql`update store set time_zone=case when extract(hour from now() at time zone 'UTC')=23 then 'America/Lima' else 'UTC' end where id=${storeId}`,
  )
  const made = await orderFor(couriers.kevin, { address: "-12.10, -77.02" })
  expect(
    (await call("kevin", "POST", `${courierBase}/orders/${made.id}/shipped`, { key: randomUUID() }))
      .status,
  ).toBe(200)
  const device = randomUUID()
  const trip = (action: string, id = device) =>
    call("kevin", "POST", "/api/courier/trip", { device: id, action, version: 1 })
  const begun = await trip("start")
  expect(begun.status).toBe(200)
  const post = (key: string, lat: number, recordedAt: string) =>
    app.request(SERVER + "/api/courier/location", {
      method: "POST",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify({
        lat,
        lng: -77.02,
        recordedAt,
        accuracy: 10,
        batteryLow: false,
        mocked: false,
        version: 1,
      }),
    })
  let key = begun.json.token
  const at = new Date().toISOString()
  expect((await post(key, -12.1, at)).status).toBe(204)
  expect(
    (await app.request(SERVER + "/api/courier/me", { headers: { Authorization: "Bearer " + key } }))
      .status,
  ).toBe(401)
  // Tampoco cambia el viaje: ni pausarlo ni cerrarlo se puede sin la sesión de la cuenta.
  for (const action of ["refresh", "pause", "end"]) {
    const denied = await app.request(SERVER + "/api/courier/trip", {
      method: "POST",
      headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
      body: JSON.stringify({ device, action, version: 1 }),
    })
    expect(denied.status).toBe(401)
  }
  // Con la sesión se pide otro, y el anterior deja de servir.
  const renewed = await trip("refresh")
  expect(renewed.status).toBe(200)
  expect(renewed.json.expires).toBe(begun.json.expires)
  expect((await post(key, -12.1, at)).status).toBe(403)
  key = renewed.json.token
  await post(key, 42, new Date(Date.now() + 1000).toISOString())
  await post(key, 1, new Date(Date.now() - 60000).toISOString())
  const live = await call("lucia", "GET", base + "/dispatch/couriers-live")
  expect(live.status).toBe(200)
  expect(live.json).toEqual(expect.arrayContaining([expect.objectContaining({ lat: -12.1 })]))
  const [shipment] = await db.ownerDb.execute<{ key: string }>(
    sql`select detail->>'deliveryKey' as key from order_event where action='shipped' and order_id=${made.id}`,
  )
  const status = () => call(null, "POST", "/api/courier/delivery-status", { key: shipment!.key })
  const [shop] = await db.ownerDb.execute<{ name: string; color: string | null }>(
    sql`select coalesce(public_name,name) as name, brand_color as color from store where id=${storeId}`,
  )
  // De la tienda solo su marca: ni el pedido, ni la dirección, ni el punto.
  const brand = { name: shop!.name, color: shop!.color, logo: null }
  expect((await status()).json).toEqual({ name: "Kevin", near: true, store: brand })
  // La web pública la consulta desde su origen, también en la comprobación previa del navegador.
  for (const path of ["/api/courier/delivery-status", "/api/courier/app-version"]) {
    const preflight = await app.request(SERVER + path, {
      method: "OPTIONS",
      headers: { Origin: "https://gestoria24.com", "Access-Control-Request-Method": "POST" },
    })
    expect(preflight.headers.get("access-control-allow-origin")).toBe("*")
  }
  const closed = await app.request(SERVER + "/api/courier/today", {
    method: "OPTIONS",
    headers: { Origin: "https://gestoria24.com", "Access-Control-Request-Method": "GET" },
  })
  expect(closed.headers.get("access-control-allow-origin")).toBeNull()
  expect((await trip("pause")).status).toBe(200)
  expect((await post(key, -12.1, at)).status).toBe(403)
  expect((await status()).json).toEqual({ name: "Kevin", near: false, store: brand })
  // Renovar nunca quita la pausa.
  expect((await trip("refresh")).status).toBe(403)
  expect((await status()).json).toEqual({ name: "Kevin", near: false, store: brand })
  const other = await trip("start", randomUUID())
  expect(other.json.token).toBeTruthy()
  expect((await trip("refresh")).status).toBe(403)
  expect((await post(key, -12.1, at)).status).toBe(403)
})
