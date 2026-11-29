/**
 * El pedido por dentro (lienzo de Pedidos, tableros 5, 6 y 14; ADR 0241), contra una base real y un
 * token firmado como el de la cuenta: el paso que se ve (y que la consulta y su gemela dicen lo
 * mismo), «Se lo di a…» y su «Deshacer», lo que gestorIA hace sola (pasar a «Preparando» a las
 * 8 a. m. con el repartidor de siempre, anular lo separado que venció), lo separado 24 horas, el
 * recordatorio del link, el cobro de lo que falta de un Yape que no alcanzó, los filtros con su
 * número y que Ventas no recibe costos.
 *
 * El link de pago corre con un proveedor de mentira (un adaptador controlado): prueba nuestro
 * código, no que Mercado Pago responda así. El tiempo de la vuelta se pasa a mano.
 */
import { randomBytes, randomUUID } from "node:crypto"
import {
  argosBrief,
  conversation,
  conversationMessage,
  type Db,
  orderEvent,
  orderPayment,
  saleOrder,
  store,
  storeMember,
  storePaymentLink,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { and, eq, sql } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { SOFI_ACTOR, withAgent } from "./agent.js"
import { createApp } from "./app.js"
import {
  CANCEL_GRACE_MS,
  cancelExpiredIn,
  collectPendingRests,
  EXPIRED_REASON,
  finishUnfinishedRests,
  prepareDueIn,
  remindLinksIn,
} from "./automations.js"
import { prepareAt, stepOf } from "./order-steps.js"
import { createOrderIn, type LinkDeps, receiveLinkNotice } from "./orders.js"
import type { LinkAdapter, LinkOrder, LinkPayment } from "./payment-link.js"
import { sealSecret } from "./secrets.js"
import { heldIn, restockHeldIn } from "./stock-holds.js"
import { addDays, dayIn } from "./time.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const SERVER = "https://servidor.gestoria.test"
const KEY = randomBytes(32)
const ZONE = "America/Lima"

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
const today = dayIn(ZONE)
const tomorrow = addDays(today, 1)
/** Las 8 a. m. de hoy en la tienda, y un minuto antes y después. */
const at8 = new Date(prepareAt(ZONE, today).getTime() + 60_000)
const before8 = new Date(prepareAt(ZONE, today).getTime() - 60_000)

/** El proveedor del link de mentira: lo que crea, si falla y los pagos que «existen». */
const provider = {
  created: [] as LinkOrder[],
  fail: false,
  payments: new Map<string, LinkPayment>(),
}
const fakeAdapter: LinkAdapter = {
  authorizeURL: () => "https://proveedor.test/autorizar",
  exchange: async () => {
    throw new Error("no se usa")
  },
  refresh: async () => {
    throw new Error("no se usa")
  },
  account: async () => ({ id: "77", label: null, test: false }),
  create: async (_token, order) => {
    if (provider.fail) throw new Error("se cortó la conexión con el proveedor")
    provider.created.push(order)
    return {
      url: `https://pago.test/${provider.created.length}`,
      ref: `pref-${provider.created.length}`,
    }
  },
  read: (request) => ({ kind: "pago", ref: request.query.get("id") ?? "" }),
  payment: async (_token, ref) => provider.payments.get(ref) ?? null,
}
const linkDeps: LinkDeps = {
  adapters: { mercadopago: fakeAdapter },
  secretsKey: KEY,
  apiURL: SERVER,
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

// biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
type Json = Record<string, any>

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

const ids = { yape: "", efectivo: "", reparto: "", recojo: "", agencia: "", t38: "", t39: "" }

const order = (over: Json = {}) => ({
  customerName: "Carla Mendoza",
  customerPhone: "+51 912 345 507",
  channel: "instagram",
  address: "Av. Caminos del Inca 1450, Surco",
  lines: [{ variantId: ids.t38, quantity: 1 }],
  deliveryMethodId: ids.reparto,
  paymentMethodId: ids.yape,
  deliverOn: tomorrow,
  ...over,
})

const create = async (over: Json = {}, who: Who = "lucia") => {
  const made = await call(who, "POST", `${base}/orders`, order(over))
  expect(made.status).toBe(201)
  return made.json.order as Json
}
const detail = async (id: string, who: Who = "lucia") =>
  (await call(who, "GET", `${base}/orders/${id}`)).json.order as Json
/** Cada captura con su número de operación: el mismo sería una captura repetida (pide otro sí). */
let operation = 482113
const receipt = async (id: string, amountCents: number) => {
  const form = new FormData()
  form.set("amountCents", String(amountCents))
  form.set("operation", String(operation++).padStart(7, "0"))
  const response = await app.request(`${SERVER}${base}/orders/${id}/receipt`, {
    method: "POST",
    headers: { origin: WEB, authorization: `Bearer ${await tokenFor("lucia")}` },
    body: form,
  })
  expect(response.status).toBe(200)
  return ((await response.json()) as Json).order as Json
}
const pendingPayment = (o: Json) => (o.payments as Json[]).find((p) => p.status === "to_confirm")!
const home = async (who: Who = "lucia") =>
  (await call(who, "GET", `${base}/home`)).json.toDo as Json[]
/** Lo que el tiempo hace en la base: se mueve a mano, como si hubiera pasado. */
const setOrder = (id: string, values: Partial<typeof saleOrder.$inferInsert>) =>
  db.ownerDb.update(saleOrder).set(values).where(eq(saleOrder.id, id))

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
    link: linkDeps,
  })
  for (const who of Object.keys(people) as Who[]) await call(who, "GET", "/api/yo")
  await db.ownerDb
    .insert(store)
    .values({ id: storeId, name: "Calzados Rosa", currency: "PEN", createdBy: "u-rosa" })
  await db.ownerDb.insert(storeMember).values([
    { storeId, userId: "u-rosa", role: "owner" },
    { storeId, userId: "u-lucia", role: "sales", addedBy: "u-rosa" },
  ])
  const pay = async (body: Json) =>
    (await call("rosa", "POST", `${base}/payment-methods`, body)).json.method.id as string
  ids.yape = await pay({ name: "Yape", typeCode: "68", collection: "proof" })
  ids.efectivo = await pay({ name: "Efectivo", typeCode: "10", collection: "on_delivery" })
  const deliver = async (body: Json) =>
    (await call("rosa", "POST", `${base}/delivery-methods`, body)).json.method.id as string
  ids.reparto = await deliver({
    name: "Reparto en Lima",
    type: "DeliveryModeOwnFleet",
    cost: "fixed",
    priceCents: 1000,
    acceptsPayOnDelivery: true,
  })
  ids.recojo = await deliver({
    name: "Recojo en la tienda",
    type: "OnSitePickup",
    cost: "free",
    acceptsPayOnDelivery: true,
  })
  ids.agencia = await deliver({
    name: "Envío a provincia",
    type: "ParcelService",
    cost: "free",
    acceptsPayOnDelivery: true,
  })
  const zapatilla = await call("rosa", "POST", `${base}/products`, {
    name: "Zapatilla urbana",
    listPriceCents: 19400,
    options: [{ name: "Talla", values: ["38", "39"] }],
  })
  const variants = (await call("rosa", "GET", `${base}/products/${zapatilla.json.product.id}`)).json
    .product.variants as Json[]
  ids.t38 = variants.find((v) => v.optionValues[0] === "38")?.id
  ids.t39 = variants.find((v) => v.optionValues[0] === "39")?.id
  // Lo que se paga al recibir también separa lo suyo hasta salir: alcanza para todas las pruebas.
  await call("rosa", "POST", `${base}/variants/${ids.t38}/movements`, {
    kind: "entry",
    quantity: 80,
  })
  await call("rosa", "POST", `${base}/variants/${ids.t39}/movements`, {
    kind: "entry",
    quantity: 1,
  })
}, 120_000)

afterAll(async () => {
  await db?.stop()
})

describe("el paso que se ve", () => {
  it("sale del estado, el día, «Se lo di a…» y si volvió sin entregar", () => {
    const facts = { deliverOn: tomorrow, packedAt: null, missed: false, paid: true, waiting: false }
    expect(stepOf({ ...facts, state: "to_pay" }, today)).toBe("to_pay")
    expect(stepOf({ ...facts, state: "to_confirm" }, today)).toBe("to_confirm")
    expect(stepOf({ ...facts, state: "to_ship" }, today)).toBe("paid")
    // Antes de su día y con algo por cobrar (al recibir, o una parte pagada): «Por pagar», nunca
    // «Pagado» sin el pago completo confirmado; con una captura por confirmar, «Pago por confirmar».
    expect(stepOf({ ...facts, state: "to_ship", paid: false }, today)).toBe("to_pay")
    expect(stepOf({ ...facts, state: "to_ship", paid: false, waiting: true }, today)).toBe(
      "to_confirm",
    )
    expect(stepOf({ ...facts, state: "to_ship", paid: false, deliverOn: today }, today)).toBe(
      "preparing",
    )
    expect(stepOf({ ...facts, state: "to_ship", deliverOn: today }, today)).toBe("preparing")
    expect(stepOf({ ...facts, state: "to_ship", deliverOn: addDays(today, -2) }, today)).toBe(
      "preparing",
    )
    // Sin día sale apenas esté (Despachos lo muestra hoy).
    expect(stepOf({ ...facts, state: "to_ship", deliverOn: null }, today)).toBe("preparing")
    expect(stepOf({ ...facts, state: "to_ship", packedAt: new Date() }, today)).toBe("to_ship")
    expect(stepOf({ ...facts, state: "to_ship", missed: true }, today)).toBe("not_delivered")
    // Volvió y su nuevo día llegó: hay que dárselo otra vez a quien lo lleva.
    expect(stepOf({ ...facts, state: "to_ship", missed: true, deliverOn: today }, today)).toBe(
      "preparing",
    )
    expect(stepOf({ ...facts, state: "on_the_way" }, today)).toBe("on_the_way")
    expect(stepOf({ ...facts, state: "cancelled" }, today)).toBe("cancelled")
  })

  it("al recibir antes de su día va «Por pagar» y sin «Pagado» en sus pasos; su día, «Preparando»", async () => {
    const later = await create({ paymentMethodId: ids.efectivo })
    const seen = await detail(later.id)
    expect(seen).toMatchObject({ state: "to_ship", step: "to_pay", heldUntil: null })
    const steps = (seen.path as Json[]).map((s) => s.step)
    expect(steps).toEqual(["to_pay", "preparing", "to_ship", "on_the_way", "delivered"])
    const now = await create({ paymentMethodId: ids.efectivo, deliverOn: today })
    expect((await detail(now.id)).step).toBe("preparing")
  })

  it("una captura es «Pago por confirmar» y, confirmada, «Pagado» hasta su día", async () => {
    const carla = await create()
    expect((await detail(carla.id)).step).toBe("to_pay")
    const waiting = await receipt(carla.id, 20400)
    expect(waiting.step).toBe("to_confirm")
    const reviewed = await call(
      "lucia",
      "POST",
      `${base}/orders/${carla.id}/payments/${pendingPayment(waiting).id}/review`,
      { decision: "confirm" },
    )
    expect(reviewed.json.order.step).toBe("paid")
    const path = reviewed.json.order.path as Json[]
    expect(path.find((s) => s.step === "paid")).toMatchObject({
      status: "current",
      done: { actor: "person", name: "Lucía Torres" },
    })
    expect(path.find((s) => s.step === "to_confirm")?.done).toMatchObject({
      actor: "person",
    })
    // Lo que falta: gestorIA lo pasa a «Preparando» mañana a las 8 y le asigna repartidor.
    expect(reviewed.json.order.missing[0]).toMatchObject({ actor: "gestoria", step: "preparing" })
  })
})

describe("«Se lo di a…»", () => {
  let kevinOrder = ""

  it("con quién sale, va a «Te toca» como «Empacar» y es el botón principal del pedido", async () => {
    kevinOrder = (await create({ paymentMethodId: ids.efectivo, deliverOn: today })).id
    await call("lucia", "POST", `${base}/orders/${kevinOrder}/courier`, {
      courier: { name: "Kevin" },
    })
    const seen = await detail(kevinOrder)
    expect(seen).toMatchObject({ step: "preparing", courierName: "Kevin" })
    expect(seen.toDo).toMatchObject({ kind: "pack", courier: "Kevin" })
    expect((await home()).some((t) => t.kind === "pack" && t.orderId === kevinOrder)).toBe(true)
  })

  it("empacar lo pasa a «Por salir»; otra vez no; «Deshacer» lo devuelve", async () => {
    const packed = await call("lucia", "POST", `${base}/orders/${kevinOrder}/packed`)
    expect(packed.status).toBe(200)
    expect(packed.json.order).toMatchObject({
      step: "to_ship",
      packedByName: "Lucía Torres",
      toDo: null,
    })
    const event = (packed.json.order.events as Json[]).findLast((e) => e.action === "packed")
    expect(event).toMatchObject({
      actorName: "Lucía Torres",
      detail: { text: "Lo empacó y se lo dio a Kevin", courier: "Kevin" },
    })
    expect((await home()).some((t) => t.orderId === kevinOrder)).toBe(false)
    expect((await call("lucia", "POST", `${base}/orders/${kevinOrder}/packed`)).status).toBe(409)
    const undone = await call("lucia", "POST", `${base}/orders/${kevinOrder}/packed/undo`)
    expect(undone.json.order).toMatchObject({ step: "preparing", packedAt: null })
    expect((undone.json.order.events as Json[]).at(-1)?.action).toBe("packing_undone")
  })

  it("pasarlo a otro día o volver sin entregar lo saca de «Por salir»", async () => {
    await call("lucia", "POST", `${base}/orders/${kevinOrder}/packed`)
    const moved = await call("lucia", "POST", `${base}/orders/${kevinOrder}/reschedule`, {
      deliverOn: tomorrow,
    })
    expect(moved.json.order).toMatchObject({ step: "to_pay", packedAt: null })
    expect(
      (moved.json.order.events as Json[]).findLast((e) => e.action === "rescheduled")?.detail,
    ).toMatchObject({ unpacked: true })
    await call("lucia", "POST", `${base}/orders/${kevinOrder}/reschedule`, { deliverOn: today })
    await call("lucia", "POST", `${base}/orders/${kevinOrder}/packed`)
    await call("lucia", "POST", `${base}/orders/${kevinOrder}/shipped`, {})
    const missed = await call("lucia", "POST", `${base}/orders/${kevinOrder}/not-delivered`, {
      reason: "No contestó",
      deliverOn: tomorrow,
    })
    expect(missed.json.order).toMatchObject({ step: "not_delivered", packedAt: null })
  })

  it("dice listo para la agencia o para que lo recojan; lo que no está por salir no se empaca", async () => {
    const pickup = await create({ paymentMethodId: ids.efectivo, deliveryMethodId: ids.recojo })
    const packed = await call("lucia", "POST", `${base}/orders/${pickup.id}/packed`)
    expect((packed.json.order.events as Json[]).at(-1)?.detail.text).toBe(
      "Lo empacó: listo para que lo recojan",
    )
    expect((packed.json.order.path as Json[]).map((s) => s.step)).not.toContain("on_the_way")
    // Por agencia se paga antes (nunca al recibir): con su Yape confirmado, está por salir.
    const parcel = await create({ paymentMethodId: ids.yape, deliveryMethodId: ids.agencia })
    const paid = pendingPayment(await receipt(parcel.id, parcel.totalCents))
    await call("lucia", "POST", `${base}/orders/${parcel.id}/payments/${paid.id}/review`, {
      decision: "confirm",
    })
    const sent = await call("lucia", "POST", `${base}/orders/${parcel.id}/packed`)
    expect((sent.json.order.events as Json[]).at(-1)?.detail.text).toBe(
      "Lo empacó: listo para la agencia",
    )
    const unpaid = await create()
    expect((await call("lucia", "POST", `${base}/orders/${unpaid.id}/packed`)).status).toBe(409)
  })
})

describe("lo que gestorIA hace sola", () => {
  it("a las 8 a. m. anota «Preparando» una sola vez y asigna al único repartidor", async () => {
    const valeria = (await create({ paymentMethodId: ids.efectivo, deliverOn: today })).id
    expect(await prepareDueIn(db.ownerDb, storeId, ZONE, before8)).toEqual({
      prepared: 0,
      assigned: 0,
    })
    const first = await prepareDueIn(db.ownerDb, storeId, ZONE, at8)
    expect(first.prepared).toBeGreaterThanOrEqual(1)
    const seen = await detail(valeria)
    expect(seen.courierName).toBe("Kevin")
    const events = seen.events as Json[]
    expect(events.filter((e) => e.action === "preparing")).toHaveLength(1)
    expect(events.find((e) => e.action === "preparing")).toMatchObject({ actorName: "gestorIA" })
    expect(events.find((e) => e.action === "courier")).toMatchObject({
      actorName: "gestorIA",
      detail: { courier: "Kevin", why: "es el único repartidor de la tienda", auto: true },
    })
    expect((seen.path as Json[]).find((s) => s.step === "preparing")?.done).toMatchObject({
      actor: "gestoria",
      name: "gestorIA",
    })
    // Otra vuelta no lo repite.
    expect((await prepareDueIn(db.ownerDb, storeId, ZONE, at8)).prepared).toBe(0)
    expect(
      ((await detail(valeria)).events as Json[]).filter((e) => e.action === "preparing"),
    ).toHaveLength(1)
  })

  it("con varios, el que más llevó a esa zona; sin nadie, «Elegir repartidor» en «Te toca»", async () => {
    // Jhon llevó dos a Surco este mes.
    for (let i = 0; i < 2; i++) {
      const old = (await create({ paymentMethodId: ids.efectivo })).id
      await call("lucia", "POST", `${base}/orders/${old}/courier`, {
        courier: { name: "Jhon" },
      })
      await setOrder(old, { deliveryZone: "Surco", state: "delivered" })
    }
    const surco = (await create({ paymentMethodId: ids.efectivo, deliverOn: today })).id
    const callao = (await create({ paymentMethodId: ids.efectivo, deliverOn: today })).id
    await setOrder(surco, { deliveryZone: "Surco" })
    await setOrder(callao, { deliveryZone: "Callao" })
    // Antes de la vuelta, nadie tiene que elegirlo todavía.
    expect((await home()).some((t) => t.kind === "courier")).toBe(false)
    await prepareDueIn(db.ownerDb, storeId, ZONE, at8)
    const toSurco = await detail(surco)
    expect(toSurco.courierName).toBe("Jhon")
    expect((toSurco.events as Json[]).find((e) => e.action === "courier")?.detail).toMatchObject({
      why: "el de siempre en Surco",
    })
    const toCallao = await detail(callao)
    expect(toCallao.courierName).toBeNull()
    expect(toCallao.toDo).toMatchObject({ kind: "courier", orderId: callao })
    expect((await home()).some((t) => t.kind === "courier" && t.orderId === callao)).toBe(true)
    // Quien no hace entregas no lo ve... y Rosa, que sí, también lo tiene.
    expect((await home("rosa")).some((t) => t.kind === "courier")).toBe(true)
  })
})

describe("separar 24 horas", () => {
  let held = ""

  it("lo de un pedido por pagar no se le vende a otra clienta, sin mover el kardex", async () => {
    const made = await create({ lines: [{ variantId: ids.t39, quantity: 1 }] })
    held = made.id
    expect(new Date(made.heldUntil).getTime()).toBeGreaterThan(Date.now() + 23 * 3_600_000)
    const other = await call(
      "lucia",
      "POST",
      `${base}/orders`,
      order({ customerName: "Lorena Paz", lines: [{ variantId: ids.t39, quantity: 1 }] }),
    )
    expect(other.status).toBe(400)
    expect(other.json.error.fields["lines.0.quantity"]).toBe(
      "Está separado para otro pedido por pagar",
    )
    const quote = await call(
      "lucia",
      "POST",
      `${base}/orders/quote`,
      order({ lines: [{ variantId: ids.t39, quantity: 1 }] }),
    )
    expect(quote.json.fields["lines.0.quantity"]).toBeDefined()
    const forSale = (await call("lucia", "GET", `${base}/orders/sellable`)).json.variants as Json[]
    expect(forSale.find((v) => v.id === ids.t39)?.stock).toBe(0)
    // El kardex no se movió: el stock sigue en 1.
    const [row] = (await db.ownerDb.execute(
      sql`select stock from product_variant where id = ${ids.t39}`,
    )) as { stock: number }[]
    expect(row?.stock).toBe(1)
  })

  it("Sofi también separa, como mucho 24 horas, y no lo alarga ni empaca", async () => {
    const sofi = await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
      createOrderIn(tx, storeId, SOFI_ACTOR, {
        ...order({ customerName: "Andrea Castillo" }),
        customerId: null,
        notes: "",
        zone: null,
        district: null,
        deliveryListCents: null,
        deliveryCents: null,
        lines: [{ variantId: ids.t38, quantity: 1, unitCents: null, gift: false }],
      } as never),
    )
    expect(sofi.heldUntil).not.toBeNull()
    await expect(
      withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
        tx
          .update(saleOrder)
          .set({ heldUntil: new Date(Date.now() + 10 * 86_400_000) })
          .where(eq(saleOrder.id, sofi.id)),
      ),
    ).rejects.toThrow()
    await expect(
      withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
        tx
          .update(saleOrder)
          .set({ packedAt: new Date(), packedBy: SOFI_ACTOR })
          .where(eq(saleOrder.id, sofi.id)),
      ),
    ).rejects.toThrow()
  })

  it("uno de prueba no separa stock real", async () => {
    const test = await db.ownerDb.transaction((tx) =>
      createOrderIn(
        tx as unknown as Db,
        storeId,
        "u-rosa",
        {
          ...order({ customerName: "Prueba" }),
          customerId: null,
          notes: "",
          zone: null,
          district: null,
          deliveryListCents: null,
          deliveryCents: null,
          lines: [{ variantId: ids.t38, quantity: 1, unitCents: null, gift: false }],
        } as never,
        { test: true },
      ),
    )
    expect(test.heldUntil).toBeNull()
  })

  it("al vencer se libera y gestorIA lo anula sola; no si espera una captura", async () => {
    const waiting = (await create({ customerName: "Melissa Ramos" })).id
    await receipt(waiting, 20400)
    await setOrder(held, { heldUntil: new Date(Date.now() - 60_000) })
    await setOrder(waiting, { heldUntil: new Date(Date.now() - 60_000) })
    // Vencido, ya se puede vender aunque la vuelta todavía no pasó.
    const forSale = (await call("lucia", "GET", `${base}/orders/sellable`)).json.variants as Json[]
    expect(forSale.find((v) => v.id === ids.t39)?.stock).toBe(1)
    // Recién vencido, gestorIA espera unos minutos: la captura que llega en ese mismo momento
    // encuentra el pedido abierto y lo deja esperando a una persona (dinero).
    const late = (await create({ customerName: "Andrea Salas" })).id
    await setOrder(late, { heldUntil: new Date(Date.now() - 60_000) })
    expect(await cancelExpiredIn(db.ownerDb, storeId, new Date())).toBe(0)
    await receipt(late, 20400)
    const later = new Date(Date.now() + CANCEL_GRACE_MS)
    expect(await cancelExpiredIn(db.ownerDb, storeId, later)).toBe(1)
    expect((await detail(late)).state).toBe("to_confirm")
    const gone = await detail(held)
    expect(gone).toMatchObject({
      state: "cancelled",
      step: "cancelled",
      cancelReason: EXPIRED_REASON,
    })
    expect((gone.events as Json[]).at(-1)).toMatchObject({
      action: "cancelled",
      actorName: "gestorIA",
      detail: { auto: true },
    })
    expect((await detail(waiting)).step).toBe("to_confirm")
    expect(await cancelExpiredIn(db.ownerDb, storeId, later)).toBe(0)
  })
})

describe("el recordatorio del link", () => {
  it("Sofi lo deja una sola vez, 3 horas antes de que venza, y sale de «Lo que falta»", async () => {
    // El link vale con la pasarela conectada y usable (aquí en prueba: no cobra pedidos).
    await db.ownerDb.insert(storePaymentLink).values({
      storeId,
      provider: "mercadopago",
      accessTokenEnc: sealSecret(KEY, storeId, "token-de-prueba"),
      mode: "test",
      hint: "0000",
      connectedBy: "u-rosa",
    })
    const valeria = (await create({ customerName: "Valeria Ríos" })).id
    const expires = new Date(Date.now() + 2 * 3_600_000)
    await setOrder(valeria, {
      linkUrl: "https://pago.test/valeria",
      linkRef: "pref-valeria",
      linkExpiresAt: expires,
      heldUntil: expires,
    })
    await db.ownerDb.insert(orderEvent).values({
      storeId,
      orderId: valeria,
      actorUserId: SOFI_ACTOR,
      action: "link",
      createdAt: new Date(Date.now() - 5 * 3_600_000),
    })
    const before = await detail(valeria)
    expect(before.missing[0]).toMatchObject({ actor: "sofi", name: "Sofi" })
    expect(before.missing[0].text).toContain("una sola vez")
    expect(await remindLinksIn(db.ownerDb, storeId, ZONE, new Date())).toBe(1)
    expect(await remindLinksIn(db.ownerDb, storeId, ZONE, new Date())).toBe(0)
    const after = await detail(valeria)
    const reminder = (after.events as Json[]).filter((e) => e.detail.kind === "reminder")
    expect(reminder).toHaveLength(1)
    expect(reminder[0]).toMatchObject({ actorName: "Sofi", detail: { sent: false } })
    expect(reminder[0].detail.text).toContain("https://pago.test/valeria")
    expect((after.missing as Json[]).some((m) => m.actor === "sofi")).toBe(false)
  })

  it("un link recién creado no se recuerda", async () => {
    const fresh = (await create({ customerName: "Kiara Soto" })).id
    const expires = new Date(Date.now() + 2 * 3_600_000)
    await setOrder(fresh, {
      linkUrl: "https://pago.test/kiara",
      linkRef: "pref-kiara",
      linkExpiresAt: expires,
    })
    await db.ownerDb
      .insert(orderEvent)
      .values({ storeId, orderId: fresh, actorUserId: SOFI_ACTOR, action: "link" })
    expect(await remindLinksIn(db.ownerDb, storeId, ZONE, new Date())).toBe(0)
  })

  it("con la pasarela vencida o desconectada, el link no se recuerda ni se ve vigente (dinero)", async () => {
    const lorena = (await create({ customerName: "Lorena Paz" })).id
    const expires = new Date(Date.now() + 2 * 3_600_000)
    await setOrder(lorena, {
      linkUrl: "https://pago.test/lorena",
      linkRef: "pref-lorena",
      linkExpiresAt: expires,
      heldUntil: expires,
    })
    await db.ownerDb.insert(orderEvent).values({
      storeId,
      orderId: lorena,
      actorUserId: SOFI_ACTOR,
      action: "link",
      createdAt: new Date(Date.now() - 5 * 3_600_000),
    })
    await db.ownerDb
      .update(storePaymentLink)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(storePaymentLink.storeId, storeId))
    expect(await remindLinksIn(db.ownerDb, storeId, ZONE, new Date())).toBe(0)
    expect((await detail(lorena)).linkUrl).toBeNull()
    await db.ownerDb.delete(storePaymentLink).where(eq(storePaymentLink.storeId, storeId))
    expect(await remindLinksIn(db.ownerDb, storeId, ZONE, new Date())).toBe(0)
    expect((await detail(lorena)).linkUrl).toBeNull()
  })
})

describe("cobrar lo que falta (dinero)", () => {
  it("se confirma lo que llegó, nunca más de lo anotado, y Sofi no puede hacerlo", async () => {
    const carla = (await create()).id
    const waiting = await receipt(carla, 20400)
    const payment = pendingPayment(waiting)
    expect(waiting.balance).toMatchObject({ dueCents: 0, pendingCents: 20400, confirmedCents: 0 })
    const more = await call(
      "lucia",
      "POST",
      `${base}/orders/${carla}/payments/${payment.id}/review`,
      { decision: "confirm", receivedCents: 30000 },
    )
    expect(more.status).toBe(400)
    // Sofi nunca revisa un pago: la base no le deja tocarlo.
    await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
      tx
        .update(orderPayment)
        .set({ status: "confirmed", amountCents: 100 })
        .where(eq(orderPayment.id, payment.id)),
    ).catch(() => undefined)
    const [still] = await db.ownerDb
      .select({ status: orderPayment.status, amountCents: orderPayment.amountCents })
      .from(orderPayment)
      .where(eq(orderPayment.id, payment.id))
    expect(still).toEqual({ status: "to_confirm", amountCents: 20400 })
    // Mientras espera, una persona puede corregir lo anotado («Corregir lo anotado»); confirmado,
    // ni el dueño de la base le cambia el monto.
    await call("lucia", "POST", `${base}/orders/${carla}/payments/${payment.id}/review`, {
      decision: "confirm",
    })
    await expect(
      db.ownerDb
        .update(orderPayment)
        .set({ amountCents: 99999 })
        .where(eq(orderPayment.id, payment.id)),
    ).rejects.toThrow()
  })

  it("sin pasarela, Sofi le pide el resto por el mismo medio, una sola vez", async () => {
    const carla = (await create()).id
    const payment = pendingPayment(await receipt(carla, 20400))
    const confirmed = await call(
      "lucia",
      "POST",
      `${base}/orders/${carla}/payments/${payment.id}/review`,
      { decision: "confirm", receivedCents: 15000 },
    )
    expect(confirmed.status).toBe(200)
    const o = confirmed.json.order
    expect(o.balance).toMatchObject({ confirmedCents: 15000, pendingCents: 0, dueCents: 5400 })
    // Con algo por cobrar no es «Pagado» (dinero): antes de su día, «Por pagar».
    expect(o.step).toBe("to_pay")
    expect((o.payments as Json[])[0]).toMatchObject({ status: "confirmed", amountCents: 15000 })
    expect((o.payments as Json[])[0].note).toContain("llegó")
    const events = o.events as Json[]
    expect(events.find((e) => e.action === "payment_confirmed")?.detail).toMatchObject({
      amountCents: 15000,
      noted: 20400,
      dueCents: 5400,
      paymentId: payment.id,
      collectRest: expect.any(String),
    })
    expect(events.find((e) => e.action === "balance_request")).toMatchObject({
      actorName: "Sofi",
      detail: { amountCents: 5400, methodName: "Yape" },
    })
    const asks = events.filter((e) => e.action === "notice" && e.detail.kind === "rest")
    expect(asks).toHaveLength(1)
    expect(asks[0].detail.text.replace(/ /g, " ")).toContain("S/ 54")
    expect(asks[0].detail.text).toContain("Yape")
    // El aviso de «pago confirmado» no se repite: el de Sofi ya dice lo que llegó y lo que falta.
    expect(events.some((e) => e.action === "notice" && e.detail.kind === "payment_confirmed")).toBe(
      false,
    )
    expect(await collectPendingRests(db.ownerDb, linkDeps, new Date())).toBe(0)
    expect(await finishUnfinishedRests(db.ownerDb, new Date(Date.now() + 3_600_000))).toBe(0)
  })

  it("anotada por lo que dice la captura y confirmada igual, Sofi pide lo que falta (Carla)", async () => {
    // Sofi leyó S/ 140 en la captura de un pedido de S/ 204: se anota eso y se confirma tal cual.
    const carla = (await create({ customerName: "Carla Mendoza" })).id
    const payment = pendingPayment(await receipt(carla, 14000))
    const preview = await call("lucia", "POST", `${base}/orders/${carla}/notice-preview`, {
      type: "confirm",
      paymentId: payment.id,
    })
    expect(preview.json.rest).toMatchObject({ cents: 6400, via: "method", method: "Yape" })
    expect(preview.json.text).toMatch(/Recibimos S\/\s140 .*Te falta pagar S\/\s64/)
    const confirmed = await call(
      "lucia",
      "POST",
      `${base}/orders/${carla}/payments/${payment.id}/review`,
      { decision: "confirm" },
    )
    const o = confirmed.json.order
    expect(o.balance).toMatchObject({ confirmedCents: 14000, pendingCents: 0, dueCents: 6400 })
    // El primer pago confirmado lo deja listo para salir, como un pago completo; con algo por
    // cobrar, antes de su día, dice «Por pagar» (nunca «Pagado»).
    expect(o).toMatchObject({ state: "to_ship", step: "to_pay", stockPending: false })
    const events = o.events as Json[]
    const done = events.find((e) => e.action === "payment_confirmed")?.detail
    expect(done).toMatchObject({
      amountCents: 14000,
      dueCents: 6400,
      collectRest: expect.any(String),
    })
    expect(done).not.toHaveProperty("anotado")
    const asks = events.filter((e) => e.action === "notice" && e.detail.kind === "rest")
    expect(asks).toHaveLength(1)
    expect(asks[0].detail.text).toBe(preview.json.text)
    expect(await collectPendingRests(db.ownerDb, linkDeps, new Date())).toBe(0)
  })

  it("con otra captura por confirmar que cubre lo que falta, Sofi no pide nada", async () => {
    const id = (await create({ customerName: "Noelia Campos" })).id
    await receipt(id, 10200)
    const both = await receipt(id, 10200)
    const [first] = (both.payments as Json[]).filter((p) => p.status === "to_confirm")
    const done = await call("lucia", "POST", `${base}/orders/${id}/payments/${first.id}/review`, {
      decision: "confirm",
    })
    const events = done.json.order.events as Json[]
    expect(events.find((e) => e.action === "payment_confirmed")?.detail.collectRest).toBeUndefined()
    expect(events.some((e) => e.action === "balance_request")).toBe(false)
  })

  it("«Deshacer» una confirmación por menos devuelve lo anotado y quita el link del resto", async () => {
    const carla = (await create()).id
    const payment = pendingPayment(await receipt(carla, 20400))
    await call("lucia", "POST", `${base}/orders/${carla}/payments/${payment.id}/review`, {
      decision: "confirm",
      receivedCents: 15000,
    })
    const undone = await call(
      "rosa",
      "POST",
      `${base}/orders/${carla}/payments/${payment.id}/undo`,
      { reason: "Leí mal el monto" },
    )
    expect(undone.status).toBe(200)
    expect((undone.json.order.payments as Json[])[0]).toMatchObject({
      status: "to_confirm",
      amountCents: 20400,
    })
    expect(undone.json.order.balance).toMatchObject({ pendingCents: 20400, dueCents: 0 })
    // Confirmada otra vez, completa: no hay nada que cobrar y Sofi no pide nada.
    const again = await call(
      "lucia",
      "POST",
      `${base}/orders/${carla}/payments/${payment.id}/review`,
      { decision: "confirm" },
    )
    expect(again.json.order.balance).toMatchObject({ dueCents: 0, paid: true })
    expect(
      (again.json.order.events as Json[]).filter((e) => e.action === "balance_request"),
    ).toHaveLength(1)
  })

  it("«No coincide» le da 24 horas más a lo separado para mandar otra captura", async () => {
    const lorena = (await create({ customerName: "Lorena Paz" })).id
    const payment = pendingPayment(await receipt(lorena, 20400))
    await setOrder(lorena, { heldUntil: new Date(Date.now() - 60_000) })
    const back = await call(
      "lucia",
      "POST",
      `${base}/orders/${lorena}/payments/${payment.id}/review`,
      { decision: "mismatch", reason: "No llegó nada a la cuenta" },
    )
    expect(back.json.order.step).toBe("to_pay")
    expect(new Date(back.json.order.heldUntil).getTime()).toBeGreaterThan(
      Date.now() + 23 * 3_600_000,
    )
    expect(await cancelExpiredIn(db.ownerDb, storeId, new Date())).toBe(0)
  })

  it("con la pasarela, Sofi le deja su link por lo que falta; pagado, el saldo queda en cero", async () => {
    await db.ownerDb.insert(storePaymentLink).values({
      storeId,
      provider: "mercadopago",
      accessTokenEnc: sealSecret(KEY, storeId, "token-de-la-tienda"),
      mode: "live",
      hint: "7777",
      connectedBy: "u-rosa",
    })
    const carla = (await create()).id
    const payment = pendingPayment(await receipt(carla, 20400))
    const before = provider.created.length
    const confirmed = await call(
      "lucia",
      "POST",
      `${base}/orders/${carla}/payments/${payment.id}/review`,
      { decision: "confirm", receivedCents: 15000 },
    )
    expect(provider.created).toHaveLength(before + 1)
    expect(provider.created.at(-1)).toMatchObject({
      id: carla,
      totalCents: 5400,
      idempotencyKey: expect.stringMatching(new RegExp(`^gestoria-${carla}-resto-`)),
    })
    const o = confirmed.json.order
    expect(o.linkCents).toBe(5400)
    const ask = (o.events as Json[]).find((e) => e.action === "notice" && e.detail.kind === "rest")
    expect(ask?.detail.text).toContain(o.linkUrl)
    expect((o.events as Json[]).find((e) => e.action === "link")).toMatchObject({
      actorName: "Sofi",
      detail: { amountCents: 5400, rest: true },
    })
    // Otra vuelta no crea otro link.
    expect(await collectPendingRests(db.ownerDb, linkDeps, new Date())).toBe(0)
    expect(provider.created).toHaveLength(before + 1)
    // Paga el link por el resto: lo confirma la pasarela sola y el pedido queda pagado.
    provider.payments.set("9001", {
      ref: "9001",
      approved: true,
      orderId: carla,
      amountCents: 5400,
      currency: "PEN",
    })
    await receiveLinkNotice(
      db.ownerDb,
      storeId,
      {
        query: new URLSearchParams({ type: "payment", id: "9001" }),
        headers: new Headers(),
        body: "",
      },
      linkDeps,
    )
    const paid = await detail(carla)
    expect(paid.balance).toMatchObject({ dueCents: 0, confirmedCents: 20400, paid: true })
    expect(paid.state).toBe("to_ship")
  })

  it("si se corta entre medio, la vuelta lo termina por el mismo medio, una vez", async () => {
    // Lo que deja una confirmación por menos cuando la API se corta con el proveedor: la clave de
    // Sofi, sin su aviso.
    const carla = (await create()).id
    const payment = pendingPayment(await receipt(carla, 20400))
    provider.fail = true
    await call("lucia", "POST", `${base}/orders/${carla}/payments/${payment.id}/review`, {
      decision: "confirm",
      receivedCents: 15000,
    })
    provider.fail = false
    await db.ownerDb.execute(
      sql`delete from order_event where order_id = ${carla} and auto_key like 'rest_notice:%'`,
    )
    expect(await finishUnfinishedRests(db.ownerDb, new Date())).toBe(0)
    const later = new Date(Date.now() + 15 * 60_000)
    expect(await finishUnfinishedRests(db.ownerDb, later)).toBe(1)
    expect(await finishUnfinishedRests(db.ownerDb, later)).toBe(0)
    const asks = ((await detail(carla)).events as Json[]).filter(
      (e) => e.action === "notice" && e.detail.kind === "rest",
    )
    expect(asks).toHaveLength(1)
    expect(asks[0].detail.text).toContain("Yape")
  })

  it("si la vuelta tarda más de un día, Sofi igual pide el resto, una vez y por la última confirmación (dinero)", async () => {
    provider.fail = true
    const carla = (await create()).id
    const payment = pendingPayment(await receipt(carla, 20400))
    await call("lucia", "POST", `${base}/orders/${carla}/payments/${payment.id}/review`, {
      decision: "confirm",
      receivedCents: 15000,
    })
    provider.fail = false
    // Como si la API se hubiera caído al confirmar y la vuelta llegara dos días después.
    await db.ownerDb.execute(
      sql`delete from order_event where order_id = ${carla} and auto_key is not null`,
    )
    await db.ownerDb.execute(
      sql`update order_event set created_at = now() - interval '2 days'
        where order_id = ${carla} and action = 'payment_confirmed'`,
    )
    // Una confirmación anterior que también dejó algo por cobrar: ya no se pide.
    await db.ownerDb.insert(orderEvent).values({
      storeId,
      orderId: carla,
      actorUserId: null,
      action: "payment_confirmed",
      detail: { paymentId: payment.id, collectRest: randomUUID() },
      createdAt: new Date(Date.now() - 3 * 86_400_000),
    })
    provider.fail = true
    expect(await collectPendingRests(db.ownerDb, linkDeps, new Date())).toBe(1)
    expect(await collectPendingRests(db.ownerDb, linkDeps, new Date())).toBe(0)
    provider.fail = false
    const asks = ((await detail(carla)).events as Json[]).filter(
      (e) => e.action === "notice" && e.detail.kind === "rest",
    )
    expect(asks).toHaveLength(1)
  })

  it("si el proveedor no responde, no se reintenta: Sofi pide el resto por el mismo medio", async () => {
    provider.fail = true
    const carla = (await create()).id
    const payment = pendingPayment(await receipt(carla, 20400))
    const before = provider.created.length
    const confirmed = await call(
      "lucia",
      "POST",
      `${base}/orders/${carla}/payments/${payment.id}/review`,
      { decision: "confirm", receivedCents: 15000 },
    )
    provider.fail = false
    const ask = (confirmed.json.order.events as Json[]).find(
      (e) => e.action === "notice" && e.detail.kind === "rest",
    )
    expect(ask?.detail.text).toContain("Yape")
    expect(await collectPendingRests(db.ownerDb, linkDeps, new Date())).toBe(0)
    expect(provider.created).toHaveLength(before)
  })

  it("lo que se paga al recibir no lo cobra Sofi antes", async () => {
    const diana = (await create({ paymentMethodId: ids.efectivo })).id
    const payment = pendingPayment(await receipt(diana, 8000))
    const confirmed = await call(
      "lucia",
      "POST",
      `${base}/orders/${diana}/payments/${payment.id}/review`,
      { decision: "confirm" },
    )
    expect(
      (confirmed.json.order.events as Json[]).some((e) => e.action === "balance_request"),
    ).toBe(false)
    // El adelanto no lo deja «Pagado»: lo que falta se cobra al entregar.
    expect(confirmed.json.order.step).toBe("to_pay")
    const paidStep = (confirmed.json.order.path as Json[]).find((s) => s.step === "paid")
    expect(paidStep).toMatchObject({ status: "current", done: null })
    expect(paidStep?.next).toMatchObject({ step: "delivered" })
  })
})

describe("nunca «Pagado» con algo por cobrar (dinero, Pamela)", () => {
  it("una parte confirmada: antes de su día «Por pagar», con «Pagado» ahora y quién lo mueve", async () => {
    const pamela = await create({ customerName: "Pamela Quiroz" })
    const payment = pendingPayment(await receipt(pamela.id, 20400))
    const done = await call(
      "lucia",
      "POST",
      `${base}/orders/${pamela.id}/payments/${payment.id}/review`,
      // Sin aviso, para que quién lo mueve no dependa de la pasarela de otras pruebas.
      { decision: "confirm", receivedCents: 17700, notify: false },
    )
    const o = await detail(pamela.id)
    expect(done.status).toBe(200)
    expect(o).toMatchObject({ state: "to_ship", step: "to_pay", paid: false })
    expect(o.balance).toMatchObject({ confirmedCents: 17700, dueCents: 2700, paid: false })
    const path = o.path as Json[]
    expect(path.find((s) => s.step === "to_confirm")).toMatchObject({ status: "done" })
    // «Pagado» no queda hecho: es lo de ahora, con quién lo mueve (la clienta con el resto).
    const paid = path.find((s) => s.step === "paid")
    expect(paid).toMatchObject({ status: "current", done: null })
    expect(paid?.next).toMatchObject({ actor: "customer", name: "Pamela", step: "paid" })
    expect(String(paid?.next.text)).toMatch(
      /^Pamela paga los S\/\s27 que faltan y manda su captura/,
    )
    expect(o.missing[0]).toMatchObject({ step: "paid" })
    // En la lista también: «Por pagar», en «Por cobrar» y no en «Por preparar», con «falta».
    const list = await call("lucia", "GET", `${base}/orders?view=all`)
    const row = (list.json.orders as Json[]).find((r) => r.id === pamela.id)
    expect(row).toMatchObject({ step: "to_pay", charge: "due" })
    const charging = await call("lucia", "GET", `${base}/orders?view=to_collect`)
    expect((charging.json.orders as Json[]).some((r) => r.id === pamela.id)).toBe(true)
    const preparing = await call("lucia", "GET", `${base}/orders?view=to_prepare`)
    expect((preparing.json.orders as Json[]).some((r) => r.id === pamela.id)).toBe(false)
    // El resto por confirmar: «Pago por confirmar», también en la lista.
    const restCapture = pendingPayment(await receipt(pamela.id, 2700))
    expect((await detail(pamela.id)).step).toBe("to_confirm")
    const waiting = await call("lucia", "GET", `${base}/orders?view=all`)
    expect((waiting.json.orders as Json[]).find((r) => r.id === pamela.id)?.step).toBe("to_confirm")
    // Completo: «Pagado», hecho por quien confirmó el resto.
    await call("lucia", "POST", `${base}/orders/${pamela.id}/payments/${restCapture.id}/review`, {
      decision: "confirm",
    })
    const full = await detail(pamela.id)
    expect(full).toMatchObject({ step: "paid", paid: true })
    expect((full.path as Json[]).find((s) => s.step === "paid")).toMatchObject({
      status: "current",
      done: { actor: "person" },
    })
  })

  it("el día de la entrega sigue «Preparando» con lo que falta a la vista, y «Pagado» falta", async () => {
    const pamela = await create({ customerName: "Pamela Quiroz", deliverOn: today })
    const payment = pendingPayment(await receipt(pamela.id, 20400))
    await call("lucia", "POST", `${base}/orders/${pamela.id}/payments/${payment.id}/review`, {
      decision: "confirm",
      receivedCents: 17700,
    })
    const o = await detail(pamela.id)
    expect(o).toMatchObject({ step: "preparing", paid: false })
    expect(o.balance).toMatchObject({ dueCents: 2700 })
    const paid = (o.path as Json[]).find((s) => s.step === "paid")
    expect(paid).toMatchObject({ status: "pending", done: null })
    expect(paid?.next).toMatchObject({ step: "paid" })
    const list = await call("lucia", "GET", `${base}/orders?view=all`)
    expect((list.json.orders as Json[]).find((r) => r.id === pamela.id)).toMatchObject({
      step: "preparing",
      charge: "due",
    })
    // «Entregado» sigue sin pasar sin el pago confirmado.
    const early = await call("lucia", "POST", `${base}/orders/${pamela.id}/delivered`, {})
    expect(early.status).toBe(400)
  })

  it("el link por el resto no vale sin la pasarela: ni vencida ni desconectada (dinero)", async () => {
    const carla = (await create()).id
    const payment = pendingPayment(await receipt(carla, 20400))
    await call("lucia", "POST", `${base}/orders/${carla}/payments/${payment.id}/review`, {
      decision: "confirm",
      receivedCents: 15000,
    })
    expect((await detail(carla)).linkUrl).toEqual(expect.any(String))
    // Vencida o sin permiso: el pedido no lo muestra como vigente.
    await db.ownerDb
      .update(storePaymentLink)
      .set({ expiresAt: new Date(Date.now() - 60_000) })
      .where(eq(storePaymentLink.storeId, storeId))
    expect((await detail(carla)).linkUrl).toBeNull()
    await db.ownerDb
      .update(storePaymentLink)
      .set({ expiresAt: null })
      .where(eq(storePaymentLink.storeId, storeId))
    expect((await detail(carla)).linkUrl).toEqual(expect.any(String))
    // Al desconectarla, el link del resto se olvida, como el de un pedido por pagar.
    expect((await call("rosa", "DELETE", `${base}/payment-link`)).status).toBe(204)
    const [row] = await db.ownerDb
      .select({ linkUrl: saleOrder.linkUrl, linkCents: saleOrder.linkCents })
      .from(saleOrder)
      .where(eq(saleOrder.id, carla))
    expect(row).toEqual({ linkUrl: null, linkCents: null })
    const after = await detail(carla)
    expect(after.linkUrl).toBeNull()
    expect(after.balance).toMatchObject({ dueCents: 5400 })
  })
})

describe("la lista con sus filtros", () => {
  it("cada opción dice cuántos verías, contado en el servidor", async () => {
    const all = (await call("lucia", "GET", `${base}/orders?view=all`)).json
    const total = (all.orders as Json[]).length
    expect(all.views.all).toBe(total)
    const sum = (facet: string) =>
      (all.facets[facet] as Json[]).reduce((n, option) => n + option.count, 0)
    expect(sum("origin")).toBe(total)
    expect(sum("channel")).toBe(total)
    expect(sum("day")).toBe(total)
    expect(all.facets.origin.find((o: Json) => o.value === "sofi").count).toBe(1)
    const onDoor = (await call("lucia", "GET", `${base}/orders?view=all&charge=on_delivery`)).json
    expect((onDoor.orders as Json[]).every((o) => o.charge === "on_delivery")).toBe(true)
    expect(onDoor.orders.length).toBe(
      all.facets.charge.find((o: Json) => o.value === "on_delivery").count,
    )
    // El filtro que se cuenta no se cuenta a sí mismo: sus opciones siguen siendo las de todos.
    expect(onDoor.facets.charge).toEqual(all.facets.charge)
    const kevin = all.facets.courier.find((o: Json) => o.label === "Kevin")
    const byKevin = (await call("lucia", "GET", `${base}/orders?view=all&courier=${kevin.value}`))
      .json
    expect((byKevin.orders as Json[]).every((o) => o.courierName === "Kevin")).toBe(true)
    const noOne = (await call("lucia", "GET", `${base}/orders?view=all&courier=none`)).json
    expect((noOne.orders as Json[]).every((o) => o.courierName === null)).toBe(true)
    const due = (await call("lucia", "GET", `${base}/orders?view=all&day=today`)).json
    expect((due.orders as Json[]).every((o) => o.deliverOn === today)).toBe(true)
    const cancelled = (await call("lucia", "GET", `${base}/orders?view=cancelled`)).json
    expect(cancelled.orders.length).toBe(all.views.cancelled)
    expect((await call("lucia", "GET", `${base}/orders?view=nada`)).status).toBe(400)
    expect((await call("lucia", "GET", `${base}/orders?courier=Kevin`)).status).toBe(400)
  })

  it("buscar el número con las letras de la tienda («CR-0022») o sin ellas encuentra el mismo pedido", async () => {
    const made = await create({ customerName: "Elvira Quiroz" })
    await setOrder(made.id, { numberPrefix: "CR" })
    const code = (await detail(made.id)).number as string
    expect(code).toMatch(/^CR-[0-9]{4}$/)
    const find = async (q: string) =>
      (
        (await call("lucia", "GET", `${base}/orders?view=all&q=${encodeURIComponent(q)}`)).json
          .orders as Json[]
      ).map((o) => o.id)
    expect(await find(code)).toContain(made.id)
    expect(await find(code.slice(3))).toContain(made.id)
  })

  it("la lista, el pedido y Despachos dicen el mismo paso (la consulta y su gemela)", async () => {
    const all = (await call("lucia", "GET", `${base}/orders?view=all`)).json
    for (const row of all.orders as Json[]) expect((await detail(row.id)).step).toBe(row.step)
    const board = (await call("lucia", "GET", `${base}/dispatch?day=${today}`)).json
    for (const row of board.deliveries as Json[])
      expect(row.step).toBe((all.orders as Json[]).find((o) => o.id === row.id)?.step)
    // Cada fila con su cobro, su origen y su foto (si el catálogo la tiene).
    expect((all.orders as Json[])[0]).toHaveProperty("photoId")
    expect((all.orders as Json[]).find((o) => o.origin.kind === "team")?.origin.name).toBe(
      "Lucía Torres",
    )
  })

  it("Ventas no recibe costos", async () => {
    const list = await call("lucia", "GET", `${base}/orders?view=all`)
    expect(JSON.stringify(list.json)).not.toMatch(/cost/i)
    const id = (list.json.orders as Json[])[0].id
    expect(JSON.stringify(await detail(id))).not.toMatch(/cost/i)
  })
})

describe("las reglas de la base", () => {
  it("nadie del equipo escribe la clave de lo automático", async () => {
    const id = (await create()).id
    await expect(
      db.appDb.transaction(async (tx) => {
        await tx.execute(sql`select set_config('app.user_id', 'u-rosa', true),
          set_config('app.store_id', ${storeId}, true)`)
        await tx.insert(orderEvent).values({
          storeId,
          orderId: id,
          actorUserId: "u-rosa",
          action: "preparing",
          autoKey: `preparing:${today}`,
        })
      }),
    ).rejects.toThrow()
    const [none] = (await db.ownerDb.execute(
      sql`select count(*)::int as n from order_event where order_id = ${id} and auto_key is not null`,
    )) as { n: number }[]
    expect(none?.n).toBe(0)
    expect(
      await db.ownerDb
        .select({ id: orderEvent.id })
        .from(orderEvent)
        .where(and(eq(orderEvent.orderId, id), eq(orderEvent.action, "preparing"))),
    ).toHaveLength(0)
  })
})

describe("la página del pedido y su cajón", () => {
  const avisos = async (id: string) =>
    (await detail(id)).events.filter((e: Json) => e.action === "notice") as Json[]

  it("el seguimiento dice quién hizo cada cosa y qué paso movió", async () => {
    const id = (await create({ customerName: "Diana Flores" })).id
    const waiting = await receipt(id, 20400)
    const payment = pendingPayment(waiting)
    await call("rosa", "POST", `${base}/orders/${id}/payments/${payment.id}/review`, {
      decision: "confirm",
    })
    const events = (await detail(id)).events as Json[]
    const by = (action: string) => events.find((e) => e.action === action)!
    expect(by("created")).toMatchObject({
      actor: "person",
      name: "Lucía Torres",
      step: "to_pay",
    })
    expect(by("proof")).toMatchObject({ actor: "person", step: "to_confirm" })
    expect(by("payment_confirmed")).toMatchObject({
      actor: "person",
      name: "Rosa Quispe",
      step: "paid",
    })
    // Un aviso no mueve ningún paso y lo anota quien hizo lo que lo causó.
    expect(by("notice")).toMatchObject({ step: null, quote: null })
  })

  it("lo que hizo Sofi trae el trozo del chat de la clienta", async () => {
    const chat = randomUUID()
    await db.ownerDb
      .insert(conversation)
      .values({ id: chat, storeId, channel: "instagram", createdBy: SOFI_ACTOR })
    await db.ownerDb.insert(conversationMessage).values({
      storeId,
      conversationId: chat,
      author: "customer",
      text: "ya, la quiero",
      actorUserId: SOFI_ACTOR,
      createdAt: new Date(Date.now() - 60_000),
    })
    const made = await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
      createOrderIn(
        tx,
        storeId,
        SOFI_ACTOR,
        {
          ...order({ customerName: "Valeria Ríos" }),
          customerId: null,
          notes: "",
          zone: null,
          district: null,
          deliveryListCents: null,
          deliveryCents: null,
          lines: [{ variantId: ids.t38, quantity: 1, unitCents: null, gift: false }],
        } as never,
        { conversationId: chat },
      ),
    )
    const created = ((await detail(made.id)).events as Json[]).find((e) => e.action === "created")
    expect(created).toMatchObject({ actor: "sofi", name: "Sofi", quote: "ya, la quiero" })
  })

  it("«Que Sofi le avise» sin marcar: no queda aviso ni Sofi cobra lo que falta (dinero)", async () => {
    const id = (await create({ customerName: "Carla Mendoza" })).id
    const payment = pendingPayment(await receipt(id, 20400))
    const before = (await avisos(id)).length
    const done = await call("lucia", "POST", `${base}/orders/${id}/payments/${payment.id}/review`, {
      decision: "confirm",
      receivedCents: 7400,
      notify: false,
    })
    expect(done.status).toBe(200)
    const after = await detail(id)
    expect(after.balance).toMatchObject({ confirmedCents: 7400, dueCents: 13000 })
    expect((await avisos(id)).length).toBe(before)
    const confirmed = (after.events as Json[]).find((e) => e.action === "payment_confirmed")!
    expect(confirmed.detail.collectRest).toBeUndefined()
  })

  it("muestra antes el texto del aviso: lo que llegó, lo que falta y quién lo cobra", async () => {
    const id = (await create({ customerName: "Carla Mendoza" })).id
    const payment = pendingPayment(await receipt(id, 20400))
    const preview = (body: Json) =>
      call("lucia", "POST", `${base}/orders/${id}/notice-preview`, body)
    const all = await preview({ type: "confirm", paymentId: payment.id })
    expect(all.status).toBe(200)
    expect(all.json.rest).toBeNull()
    expect(all.json.text).toContain("Recibimos tu pago del pedido")
    const part = await preview({ type: "confirm", paymentId: payment.id, receivedCents: 7400 })
    expect(part.json.rest).toMatchObject({ cents: 13000 })
    expect(["link", "method"]).toContain(part.json.rest.via)
    expect(part.json.text).toMatch(/Te falta pagar S\/\s130/)
    const wrong = await preview({ type: "mismatch", paymentId: payment.id })
    expect(wrong.json.text).toContain("No pudimos confirmar el pago")
    const move = await preview({ type: "reschedule", deliverOn: addDays(today, 3) })
    expect(move.json.text).toContain("ahora sale el")
    // La vista previa no guarda nada.
    expect(pendingPayment(await detail(id)).id).toBe(payment.id)
  })

  it("lo que dice antes de confirmar es lo mismo que guarda el servidor (dinero)", async () => {
    // Dos capturas por confirmar: al confirmar una por menos, lo que faltaría sale de la misma
    // revisión, corrida sin guardar.
    const id = (await create({ customerName: "Noelia Campos" })).id
    await receipt(id, 10200)
    const both = await receipt(id, 10200)
    const [first] = (both.payments as Json[]).filter((p) => p.status === "to_confirm")
    const preview = await call("rosa", "POST", `${base}/orders/${id}/notice-preview`, {
      type: "confirm",
      paymentId: first.id,
      receivedCents: 5000,
    })
    expect(preview.json).toMatchObject({ paid: false, pendingCents: 10200 })
    const done = await call("rosa", "POST", `${base}/orders/${id}/payments/${first.id}/review`, {
      decision: "confirm",
      receivedCents: 5000,
    })
    expect(preview.json.rest?.cents ?? 0).toBe(done.json.order.balance.dueCents)
    expect(done.json.order.balance.pendingCents).toBe(preview.json.pendingCents)
  })

  it("«Pasar a…» deja el aviso del día nuevo solo si se marcó", async () => {
    const quiet = (await create({ customerName: "Jorge Salas" })).id
    const loud = (await create({ customerName: "Martín Rojas" })).id
    const day = addDays(today, 4)
    expect(
      (
        await call("lucia", "POST", `${base}/orders/${quiet}/reschedule`, {
          deliverOn: day,
          notify: false,
        })
      ).status,
    ).toBe(200)
    expect(
      (
        await call("lucia", "POST", `${base}/orders/${loud}/reschedule`, {
          deliverOn: day,
          notify: true,
        })
      ).status,
    ).toBe(200)
    expect((await avisos(quiet)).some((e) => e.detail.kind === "rescheduled")).toBe(false)
    expect(
      (await avisos(loud)).find((e) => e.detail.kind === "rescheduled")?.detail.text,
    ).toContain("ahora sale el")
  })

  it("la lista trae «Te toca» de quien mira, con el botón de cada fila", async () => {
    const id = (await create({ customerName: "Rocío Paz" })).id
    const payment = pendingPayment(await receipt(id, 20400))
    const list = (await call("rosa", "GET", `${base}/orders?view=open`)).json
    const pay = (list.toDo as Json[]).find((t) => t.kind === "payment" && t.orderId === id)
    expect(pay).toMatchObject({
      amountCents: 20400,
      totalCents: 20400,
      confirmedCents: 0,
      paymentId: payment.id,
    })
    expect((list.orders as Json[]).find((o) => o.id === id)?.toDo).toMatchObject({
      kind: "payment",
    })
    // Lo de cada fila es lo mismo que el botón principal de su página.
    expect((await detail(id, "rosa")).toDo).toMatchObject({ kind: "payment", orderId: id })
    expect(payment.id).toBeTruthy()
  })

  it("empacado para la agencia, toca anotar su número de envío", async () => {
    const id = (
      await create({
        customerName: "Sofía Medina",
        deliveryMethodId: ids.agencia,
        deliverOn: today,
      })
    ).id
    const payment = pendingPayment(await receipt(id, 19400))
    await call("rosa", "POST", `${base}/orders/${id}/payments/${payment.id}/review`, {
      decision: "confirm",
    })
    expect((await call("lucia", "POST", `${base}/orders/${id}/packed`)).status).toBe(200)
    const line = (await home("lucia")).find((t) => t.orderId === id)
    expect(line).toMatchObject({ kind: "shipping" })
    expect((await detail(id)).toDo).toMatchObject({ kind: "shipping" })
    // Uno que sale otro día, aunque ya esté empacado, todavía no: anotar su número es de ese día.
    const later = (
      await create({
        customerName: "Sofía Medina",
        deliveryMethodId: ids.agencia,
        deliverOn: addDays(today, 2),
      })
    ).id
    const paid = pendingPayment(await receipt(later, 19400))
    await call("rosa", "POST", `${base}/orders/${later}/payments/${paid.id}/review`, {
      decision: "confirm",
    })
    expect((await call("lucia", "POST", `${base}/orders/${later}/packed`)).status).toBe(200)
    expect((await home("lucia")).some((t) => t.orderId === later)).toBe(false)
    expect((await detail(later)).toDo?.kind).not.toBe("shipping")
  })
})

describe("de dónde vino (solo información)", () => {
  it("un pedido de una campaña de Argos dice cuál y por qué, en el pedido, la lista y el filtro", async () => {
    const made = await create({ customerName: "Milagros Rojas" })
    const customerId = (await detail(made.id)).customerId as string
    const reason = "compró zapatillas hace 75 días y su ritmo es cada 45 · en riesgo"
    const [brief] = await db.ownerDb
      .insert(argosBrief)
      .values({
        storeId,
        customerId,
        action: "win_back",
        ref: randomUUID(),
        weekOf: today,
        reason,
        offer: {
          text: "La zapatilla a S/ 129",
          variantId: ids.t38,
          priceCents: 12900,
          floorCents: 11900,
        },
        deadlineAt: new Date(Date.now() + 6 * 3_600_000),
      })
      .returning({ id: argosBrief.id })
    await setOrder(made.id, { argosBriefId: brief!.id })
    const seen = await detail(made.id)
    expect(seen.origin).toEqual({ kind: "campaign", title: expect.any(String), reason })
    const list = await call("lucia", "GET", `${base}/orders?view=all&origin=campaign`)
    const rows = list.json.orders as Json[]
    expect(rows.map((r) => r.id)).toEqual([made.id])
    expect(rows[0].origin).toEqual(seen.origin)
    expect(rows[0]).not.toHaveProperty("argosBriefId")
    expect((list.json.facets.origin as Json[]).find((o) => o.value === "campaign")?.count).toBe(1)
    // Lo demás sigue diciendo Sofi o el equipo.
    const other = await detail((await create({ customerName: "Rocío Vega" })).id)
    expect(other.origin).toEqual({ kind: "team", name: "Lucía Torres" })
  })
})

describe("el banco de Sofi repone lo separado", () => {
  it("cada caso ve el stock que se sembró: se repone lo separado, una vez", async () => {
    // Un pedido por pagar más, que separa dos.
    await create({ customerName: "Rocío Vega", lines: [{ variantId: ids.t38, quantity: 2 }] })
    const now = new Date()
    const held = await heldIn(db.ownerDb, storeId, now)
    const total = [...held.values()].reduce((a, b) => a + b, 0)
    expect(held.get(ids.t38)).toBeGreaterThanOrEqual(2)
    const sellableT38 = async () =>
      ((await call("lucia", "GET", `${base}/orders/sellable`)).json.variants as Json[]).find(
        (v) => v.id === ids.t38,
      )?.stock as number
    const before = await sellableT38()
    const restocked = new Map<string, number>()
    expect(await restockHeldIn(db.ownerDb, storeId, now, restocked)).toBe(total)
    expect(await sellableT38()).toBe(before + held.get(ids.t38)!)
    // Lo ya repuesto no se repone otra vez; lo que se separa después, sí.
    expect(await restockHeldIn(db.ownerDb, storeId, now, restocked)).toBe(0)
    await create({ customerName: "Rocío Vega", lines: [{ variantId: ids.t38, quantity: 1 }] })
    expect(await restockHeldIn(db.ownerDb, storeId, new Date(), restocked)).toBe(1)
  })
})
