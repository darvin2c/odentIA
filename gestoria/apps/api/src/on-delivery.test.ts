/**
 * El pago contra entrega (lienzo de Pedidos, tablero 12; ADR 0248), contra una base real y un token
 * firmado como el de la cuenta: la política de la tienda y la regla única «¿se puede al recibir?»
 * (zona, monto, adelanto, clienta con compras, agencia nunca) para el equipo, que puede anotarlo con
 * un aviso, y para Sofi, que no; el vuelto; pagar antes con el recordatorio de las 8 a. m.; «No se
 * entregó» con su motivo y lo que vuelve a la tienda; el cargo del viaje en el saldo (dinero), que no
 * es venta; y el cierre del repartidor con diferencia (dinero), con la misma cifra en Caja y
 * Despachos. Sofi y Ventas no pueden lo que no les toca.
 *
 * El link de pago corre con un proveedor de mentira (un adaptador controlado): prueba nuestro código,
 * no que Mercado Pago responda así. El tiempo de la vuelta se pasa a mano.
 */
import { randomBytes, randomUUID } from "node:crypto"
import {
  cashHandover,
  conversation,
  type Db,
  orderCharge,
  orderEvent,
  saleOrder,
  store,
  storeMember,
  storePaymentLink,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { eq, sql } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { SOFI_ACTOR, withAgent } from "./agent.js"
import { createApp } from "./app.js"
import { remindPayBeforeIn } from "./automations.js"
import {
  advanceOf,
  changeOf,
  checkOnDelivery,
  DEFAULT_ON_DELIVERY,
  type OnDeliveryFacts,
  onDeliveryWords,
} from "./on-delivery.js"
import { prepareAt } from "./order-steps.js"
import { createOrderIn, type LinkDeps, orderInput, receiveLinkNotice } from "./orders.js"
import type { LinkAdapter, LinkOrder, LinkPayment } from "./payment-link.js"
import { sealSecret } from "./secrets.js"
import { DEFAULT_CHOICES } from "./sofi/options.js"
import { bargainOf, newTrace, runTool, type SofiToolContext } from "./sofi/tools.js"
import { dayIn } from "./time.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const SERVER = "https://servidor.gestoria.test"
const KEY = randomBytes(32)
const ZONE = "America/Lima"
const MIRAFLORES = "150122"
const CARABAYLLO = "150106"

let db: TestDb
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"]
let app: ReturnType<typeof createApp>

const people = {
  rosa: { id: "u-rosa", email: "rosa@calzados.test", name: "Rosa Quispe" },
  lucia: { id: "u-lucia", email: "lucia@calzados.test", name: "Lucía Torres" },
  otra: { id: "u-otra", email: "otra@tienda.test", name: "Otra Tienda" },
}
type Who = keyof typeof people
const storeId = randomUUID()
const base = `/api/stores/${storeId}`
const today = dayIn(ZONE)
const at8 = new Date(prepareAt(ZONE, today).getTime() + 60_000)
const before8 = new Date(prepareAt(ZONE, today).getTime() - 60_000)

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

const ids = {
  yape: "",
  efectivo: "",
  pos: "",
  reparto: "",
  agencia: "",
  recojo: "",
  t38: "",
  conversation: "",
}

/** Lorena en Miraflores, zapatilla de S/ 129 + S/ 10 de envío, en efectivo al recibir, hoy. */
const order = (over: Json = {}) => ({
  customerName: "Lorena Paz",
  customerPhone: "+51 912 345 155",
  channel: "whatsapp",
  address: "Av. Larco 1200, Miraflores",
  lines: [{ variantId: ids.t38, quantity: 1 }],
  deliveryMethodId: ids.reparto,
  district: MIRAFLORES,
  paymentMethodId: ids.efectivo,
  deliverOn: today,
  ...over,
})
const create = async (over: Json = {}, who: Who = "lucia") => {
  const made = await call(who, "POST", `${base}/orders`, order(over))
  expect(made.status).toBe(201)
  return made.json.order as Json
}
const detail = async (id: string, who: Who = "lucia") =>
  (await call(who, "GET", `${base}/orders/${id}`)).json.order as Json
const policy = (over: Json = {}) =>
  call("rosa", "PUT", `${base}/on-delivery-policy`, {
    enabled: true,
    maxCents: null,
    advance: "none",
    onlyReturning: false,
    failedTrip: "first_store",
    places: [],
    ...over,
  })
const withCourier = (id: string, name: string) =>
  call("lucia", "POST", `${base}/orders/${id}/courier`, { courier: { name } })
const shipped = (id: string) => call("lucia", "POST", `${base}/orders/${id}/shipped`, {})
const aviso = (o: Json, tipo: string) =>
  (o.events as Json[]).filter((e) => e.action === "notice" && e.detail.kind === tipo)

const sofi = (over: Partial<SofiToolContext> = {}): SofiToolContext => ({
  appDb: db.appDb,
  storeId,
  conversationId: ids.conversation,
  test: false,
  channel: "whatsapp",
  currency: "PEN",
  today,
  link: linkDeps,
  shownQuotes: new Set(),
  timeZone: ZONE,
  now: new Date(),
  offer: null,
  offerDeadline: new Date(Date.now() + 86_400_000),
  bargain: bargainOf([], "PEN"),
  choices: DEFAULT_CHOICES,
  answers: [],
  lastCustomerMessageId: null,
  briefId: null,
  trace: newTrace(),
  ...over,
})
const quoteArgs = (over: Json = {}) => ({
  lines: [{ variant_id: ids.t38, quantity: 1 }],
  delivery_id: ids.reparto,
  district: "Miraflores",
  payment_id: ids.efectivo,
  ...over,
})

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
  ids.efectivo = await pay({
    name: "Efectivo al recibir",
    typeCode: "10",
    collection: "on_delivery",
  })
  ids.pos = await pay({ name: "Tarjeta con tu POS", typeCode: "48", collection: "on_delivery" })
  const deliver = async (body: Json) => {
    const made = await call("rosa", "POST", `${base}/delivery-methods`, body)
    expect(made.status).toBe(201)
    return made.json.method.id as string
  }
  ids.reparto = await deliver({
    name: "Reparto en Lima",
    type: "DeliveryModeOwnFleet",
    cost: "by_zone",
    zones: [
      { name: "Lima Moderna", priceCents: 1000, districts: [MIRAFLORES], payOnDelivery: true },
      { name: "Lejanos", priceCents: 1800, districts: [CARABAYLLO], payOnDelivery: false },
    ],
    acceptsPayOnDelivery: true,
  })
  // Por agencia la marca dice que sí, pero la regla es nunca (decisión 10).
  ids.agencia = await deliver({
    name: "Envío a provincia",
    type: "ParcelService",
    cost: "free",
    acceptsPayOnDelivery: true,
  })
  ids.recojo = await deliver({
    name: "Recojo en la tienda",
    type: "OnSitePickup",
    cost: "free",
    acceptsPayOnDelivery: true,
  })
  const zapatilla = await call("rosa", "POST", `${base}/products`, {
    name: "Zapatilla urbana",
    listPriceCents: 12900,
    options: [{ name: "Talla", values: ["38"] }],
  })
  const variants = (await call("rosa", "GET", `${base}/products/${zapatilla.json.product.id}`)).json
    .product.variants as Json[]
  ids.t38 = variants[0]!.id
  await call("rosa", "POST", `${base}/variants/${ids.t38}/movements`, {
    kind: "entry",
    quantity: 60,
  })
  // La pasarela cobra de verdad (con el proveedor de mentira): Sofi deja el link si no se puede.
  await db.ownerDb.insert(storePaymentLink).values({
    storeId,
    provider: "mercadopago",
    accessTokenEnc: sealSecret(KEY, storeId, "token-de-la-tienda"),
    mode: "live",
    hint: "7777",
    connectedBy: "u-rosa",
  })
  const [conv] = await db.ownerDb
    .insert(conversation)
    .values({ storeId, channel: "whatsapp", customerName: "Pilar Rojas", createdBy: "u-rosa" })
    .returning()
  ids.conversation = conv!.id
}, 180_000)

afterAll(async () => {
  await db?.stop()
})

/* ------------------------------------------------------------------- la regla, sin base */

describe("la regla única «¿se puede al recibir?»", () => {
  const facts: OnDeliveryFacts = {
    deliveryType: "DeliveryModeOwnFleet",
    place: "Miraflores",
    placeAccepts: true,
    totalCents: 13900,
    deliveryCents: 1000,
    purchases: 0,
  }
  const ways = { door: "en efectivo o con tarjeta", cash: true, link: true, captures: ["Yape"] }
  const words = (check: ReturnType<typeof checkOnDelivery>, f = facts, p = DEFAULT_ON_DELIVERY) =>
    onDeliveryWords(check, f, { customerName: "Lorena Paz", currency: "PEN", policy: p }, ways)

  it("dice la regla que aplica, en orden: agencia, apagado, zona, monto y compras", () => {
    expect(checkOnDelivery(DEFAULT_ON_DELIVERY, facts, "PEN")).toEqual({
      ok: true,
      advanceCents: 0,
      rule: "Al recibir, todo en la puerta.",
    })
    const off = { ...DEFAULT_ON_DELIVERY, enabled: false }
    expect(checkOnDelivery(off, facts, "PEN")).toMatchObject({ ok: false, code: "apagado" })
    // Por agencia nunca, aunque la forma de entrega diga que sí.
    expect(
      checkOnDelivery(
        DEFAULT_ON_DELIVERY,
        { ...facts, deliveryType: "ParcelService", placeAccepts: true },
        "PEN",
      ),
    ).toMatchObject({ ok: false, code: "agencia" })
    expect(
      checkOnDelivery(
        DEFAULT_ON_DELIVERY,
        { ...facts, place: "Carabayllo", placeAccepts: false },
        "PEN",
      ),
    ).toMatchObject({
      ok: false,
      code: "zona",
      rule: "En Carabayllo la tienda no acepta pago al recibir.",
    })
    const max = { ...DEFAULT_ON_DELIVERY, maxCents: 40000 }
    expect(checkOnDelivery(max, { ...facts, totalCents: 45000 }, "PEN")).toMatchObject({
      ok: false,
      code: "monto",
    })
    expect(checkOnDelivery(max, { ...facts, totalCents: 40000 }, "PEN").ok).toBe(true)
    const returning = { ...DEFAULT_ON_DELIVERY, onlyReturning: true }
    expect(checkOnDelivery(returning, facts, "PEN")).toMatchObject({ ok: false, code: "compras" })
    expect(checkOnDelivery(returning, { ...facts, purchases: 2 }, "PEN").ok).toBe(true)
  })

  it("el adelanto: el envío, o la mitad redondeada a la unidad, nunca más que el total", () => {
    expect(advanceOf("none", facts, "PEN")).toBe(0)
    expect(advanceOf("shipping", facts, "PEN")).toBe(1000)
    expect(advanceOf("half", facts, "PEN")).toBe(7000)
    expect(advanceOf("shipping", { totalCents: 500, deliveryCents: 1000 }, "PEN")).toBe(500)
    expect(
      checkOnDelivery({ ...DEFAULT_ON_DELIVERY, advance: "shipping" }, facts, "PEN"),
    ).toMatchObject({ ok: true, advanceCents: 1000 })
  })

  it("lo que dice Sofi: si se puede, cómo paga y con cuánto; si no, la regla y otra forma de pagar", () => {
    const ok = words(checkOnDelivery(DEFAULT_ON_DELIVERY, facts, "PEN"))
    expect(ok).toContain("Sí, Lorena: puedes pagar al recibir, en efectivo o con tarjeta.")
    expect(ok).toContain("¿Con cuánto vas a pagar")
    const zone = { ...facts, place: "Carabayllo", placeAccepts: false }
    const no = words(checkOnDelivery(DEFAULT_ON_DELIVERY, zone, "PEN"), zone)
    expect(no).toContain("en Carabayllo la tienda no cobra al recibir")
    expect(no).toContain("Te dejo tu link de pago")
    const max = { ...DEFAULT_ON_DELIVERY, maxCents: 40000 }
    const big = { ...facts, totalCents: 45000 }
    expect(words(checkOnDelivery(max, big, "PEN"), big, max)).toMatch(/hasta S\/\s400/)
    const half = { ...DEFAULT_ON_DELIVERY, advance: "half" as const }
    expect(words(checkOnDelivery(half, facts, "PEN"), facts, half)).toMatch(
      /adelantar S\/\s70 con tu link; el resto \(S\/\s69\)/,
    )
    // Sin pasarela ni captura, nunca se queda sin cómo pagar: lo dice una persona.
    const none = onDeliveryWords(
      checkOnDelivery({ ...DEFAULT_ON_DELIVERY, enabled: false }, facts, "PEN"),
      facts,
      { customerName: null, currency: "PEN", policy: DEFAULT_ON_DELIVERY },
      { ...ways, link: false, captures: [] },
    )
    expect(none).toContain("Una persona de la tienda te dice cómo pagarlo antes")
  })

  it("el vuelto sale de con cuánto paga y lo que falta cobrar", () => {
    expect(changeOf(30000, 22900)).toEqual({ paysWithCents: 30000, changeCents: 7100 })
    expect(changeOf(20000, 22900)).toEqual({ paysWithCents: 20000, changeCents: null })
    expect(changeOf(null, 22900)).toBeNull()
    expect(changeOf(30000, 0)).toBeNull()
  })
})

/* -------------------------------------------------------- la política en Configuración */

describe("la política en Configuración › Cobros", () => {
  it("sin guardar vale la de siempre, con las zonas de Entregas y su marca de hoy", async () => {
    const screen = await call("rosa", "GET", `${base}/on-delivery-policy`)
    expect(screen.status).toBe(200)
    expect(screen.json).toMatchObject({
      saved: false,
      policy: { enabled: true, maxCents: null, advance: "none", onlyReturning: false },
      failedTrip: "first_store",
      door: "en efectivo o con tarjeta",
    })
    const zones = (screen.json.places as Json[]).filter((p) => p.methodId === ids.reparto)
    expect(zones.map((z) => [z.zone, z.accepts])).toEqual([
      ["Lima Moderna", true],
      ["Lejanos", false],
    ])
    expect(zones[1].districts).toEqual(["Carabayllo"])
    // Por agencia no está: nunca se cobra al recibir.
    expect((screen.json.places as Json[]).some((p) => p.methodId === ids.agencia)).toBe(false)
    const [lorena, pilar, nueva, sofia] = screen.json.examples as Json[]
    expect(lorena).toMatchObject({ who: "Lorena · Miraflores", ok: true })
    expect(pilar).toMatchObject({ who: "Pilar · Carabayllo", ok: false })
    expect(pilar.sofi).toContain("en Carabayllo la tienda no cobra al recibir")
    expect(nueva.ok).toBe(true)
    expect(sofia).toMatchObject({ ok: false, who: "Sofía · Trujillo, por agencia" })
  })

  it("la vista cambia mientras se edita, sin guardar", async () => {
    const off = await call("rosa", "POST", `${base}/on-delivery-policy/preview`, {
      enabled: false,
      maxCents: null,
      advance: "none",
      onlyReturning: false,
      failedTrip: "first_store",
      places: [],
    })
    expect((off.json.examples as Json[]).every((e) => !e.ok)).toBe(true)
    expect(off.json.examples[0].sofi).toContain("por ahora la tienda no cobra al recibir")
    expect((await call("rosa", "GET", `${base}/on-delivery-policy`)).json.saved).toBe(false)
  })

  it("guardar deja la política, quién paga el viaje y la marca de cada zona, la misma de Entregas", async () => {
    const saved = await policy({
      maxCents: 40000,
      failedTrip: "customer",
      places: [
        { methodId: ids.reparto, zone: "Lima Moderna", accepts: true },
        { methodId: ids.reparto, zone: "Lejanos", accepts: true },
      ],
    })
    expect(saved.status).toBe(200)
    expect(saved.json).toMatchObject({ saved: true, failedTrip: "customer" })
    expect(saved.json.examples[2]).toMatchObject({ ok: false })
    expect(saved.json.examples[2].rule).toMatch(/^Al recibir, hasta S\/\s400\.$/)
    // Entregas ve lo mismo: es la misma zona.
    const lists = (await call("rosa", "GET", `${base}/payments-and-delivery`)).json
      .deliveries as Json[]
    const reparto = lists.find((d) => d.id === ids.reparto)!
    expect(reparto.zones.map((z: Json) => z.payOnDelivery)).toEqual([true, true])
    // Una zona que ya no está no se pisa.
    const stale = await policy({ places: [{ methodId: ids.reparto, zone: "Otra", accepts: true }] })
    expect(stale.status).toBe(409)
    // Vuelve Lejanos a «no» para lo que sigue.
    await policy({
      maxCents: 40000,
      failedTrip: "customer",
      places: [{ methodId: ids.reparto, zone: "Lejanos", accepts: false }],
    })
  })

  it("Ventas mira Cobros sin poder cambiar nada (403) y otra tienda no ve nada", async () => {
    // Ventas puede abrir Cobros solo para mirar.
    const view = await call("lucia", "GET", `${base}/on-delivery-policy`)
    expect(view.status).toBe(200)
    expect(view.json.policy).toMatchObject({ enabled: true, maxCents: 40000 })
    expect((await call("lucia", "GET", `${base}/payments-and-delivery`)).status).toBe(200)
    expect((await call("lucia", "GET", `${base}/payment-gateways`)).status).toBe(200)
    // Ventas recibe 403 al intentar cambiar la política o cualquier medio de pago.
    expect(
      (
        await call("lucia", "PUT", `${base}/on-delivery-policy`, {
          enabled: false,
          maxCents: null,
          advance: "none",
          onlyReturning: false,
        })
      ).status,
    ).toBe(403)
    expect(
      (
        await call("lucia", "POST", `${base}/on-delivery-policy/preview`, {
          enabled: false,
          maxCents: null,
          advance: "none",
          onlyReturning: false,
        })
      ).status,
    ).toBe(403)
    expect(
      (
        await call("lucia", "POST", `${base}/payment-methods`, {
          kind: "cash",
          details: "",
          isActive: true,
        })
      ).status,
    ).toBe(403)
    expect(
      (await call("lucia", "PATCH", `${base}/payment-methods/${ids.yape}`, { isActive: false }))
        .status,
    ).toBe(403)
    expect((await call("lucia", "DELETE", `${base}/payment-methods/${ids.yape}`)).status).toBe(403)
    // Una persona de otra tienda no ve nada de esta tienda (404, sin revelar que existe).
    expect((await call("otra", "GET", `${base}/on-delivery-policy`)).status).toBe(404)
    expect((await call("otra", "GET", `${base}/payments-and-delivery`)).status).toBe(404)
    expect((await call("otra", "GET", `${base}/payment-gateways`)).status).toBe(404)
    expect((await call("otra", "GET", `${base}/payment-link`)).status).toBe(404)
    // Guardar la política sin `failedTrip` ni `places` (como hace Cobros ahora) conserva lo de Entregas.
    const kept = await call("rosa", "PUT", `${base}/on-delivery-policy`, {
      enabled: true,
      maxCents: 40000,
      advance: "none",
      onlyReturning: false,
    })
    expect(kept.status).toBe(200)
    expect(kept.json.failedTrip).toBe("customer")
  })

  it("«Probar una dirección» y Entregas usan la misma regla de Cobros (`checkOnDelivery`)", async () => {
    await call("rosa", "PUT", `${base}/on-delivery-policy`, {
      enabled: false,
      maxCents: 30000,
      advance: "none",
      onlyReturning: false,
    })
    const setup = await call("rosa", "GET", `${base}/delivery`)
    expect(setup.status).toBe(200)
    expect(setup.json.onDelivery).toMatchObject({
      enabled: false,
      maxCents: 30000,
      onlyReturning: false,
      hasDoorMethod: true,
    })
    const tried = await call("rosa", "POST", `${base}/delivery/try`, {
      point: [-77.0297, -12.1211],
      district: MIRAFLORES,
    })
    expect(tried.status).toBe(200)
    expect(tried.json.zone.payOnDelivery).toBe(false)
    expect(tried.json.zone.zonePayOnDelivery).toBe(true)
    expect(tried.json.onDelivery).toMatchObject({
      ok: false,
      code: "apagado",
      policyEnabled: false,
      maxCents: 30000,
      onlyReturning: false,
    })
    // Vuelve a encenderla para los recorridos que siguen.
    await call("rosa", "PUT", `${base}/on-delivery-policy`, {
      enabled: true,
      maxCents: 40000,
      advance: "none",
      onlyReturning: false,
    })
  })
})

/* ----------------------------------------------- el equipo lo anota con aviso; Sofi, no */

describe("anotar al recibir fuera de la regla", () => {
  it("el equipo lo anota igual, con el aviso de la regla; Sofi no", async () => {
    const quote = await call(
      "lucia",
      "POST",
      `${base}/orders/quote`,
      order({ district: CARABAYLLO }),
    )
    expect(quote.json.onDelivery).toMatchObject({ ok: false, code: "zona" })
    const made = await create({ district: CARABAYLLO, customerName: "Pilar Rojas" })
    expect(made.onDeliveryWarning).toBe("En Carabayllo la tienda no acepta pago al recibir.")
    expect(made.state).toBe("to_ship")
    const seen = await detail(made.id)
    expect(seen.events.find((e: Json) => e.action === "created").detail.onDeliveryOutsideRule).toBe(
      "En Carabayllo la tienda no acepta pago al recibir.",
    )
    // Por agencia, nunca: tampoco el equipo lo anota así (gestorIA no puede seguir ese cobro).
    const agency = await call(
      "lucia",
      "POST",
      `${base}/orders`,
      order({ deliveryMethodId: ids.agencia, district: null, customerName: "Sofía" }),
    )
    expect(agency.status).toBe(400)
    expect(agency.json.error.fields.paymentMethodId).toContain("Por agencia")
    // Tampoco al cambiar uno que se paga al recibir a una entrega por agencia.
    const toAgency = await call("lucia", "POST", `${base}/orders/${made.id}/change`, {
      lines: [{ variantId: ids.t38, quantity: 1 }],
      deliveryMethodId: ids.agencia,
      address: "Agencia Shalom, Trujillo",
      deliverOn: today,
    })
    expect(toAgency.status).toBe(400)
    expect(toAgency.json.error.fields.deliveryMethodId).toContain("Por agencia")
    // Sofi: la base de la regla la frena también al anotar.
    await expect(
      withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
        createOrderIn(
          tx,
          storeId,
          SOFI_ACTOR,
          orderInput.parse(order({ district: CARABAYLLO, customerName: "Pilar Rojas" })),
          { conversationId: ids.conversation },
        ),
      ),
    ).rejects.toMatchObject({ code: "VALIDATION_ERROR" })
  })

  it("Sofi dice la regla y deja el link (zona y monto); si se puede, pregunta con cuánto paga", async () => {
    const zone = JSON.parse(
      await runTool(sofi(), "quote", JSON.stringify(quoteArgs({ district: "Carabayllo" }))),
    )
    expect(zone).toMatchObject({
      ok: false,
      problems: ["En Carabayllo la tienda no acepta pago al recibir."],
    })
    expect(zone.say).toContain("en Carabayllo la tienda no cobra al recibir")
    expect(zone.say).toContain("link")
    const big = JSON.parse(
      await runTool(
        sofi(),
        "quote",
        JSON.stringify(quoteArgs({ lines: [{ variant_id: ids.t38, quantity: 4 }] })),
      ),
    )
    expect(big.ok).toBe(false)
    expect(big.say).toMatch(/hasta S\/\s400/)
    const run = sofi()
    const fine = JSON.parse(await runTool(run, "quote", JSON.stringify(quoteArgs())))
    expect(fine.ok).toBe(true)
    expect(fine.pay_on_delivery.say).toContain("¿Con cuánto vas a pagar")
    // Arma el pedido con con cuánto paga: el vuelto queda en el pedido.
    const made = JSON.parse(
      await runTool(
        sofi({ shownQuotes: new Set(run.trace.quotes.keys()) }),
        "build_order",
        JSON.stringify({ ...quoteArgs(), name: "Rocío Vega", pays_with: 200 }),
      ),
    )
    expect(made).toMatchObject({ ok: true })
    expect(made.vuelto).toMatch(/vuelto de S\/\s61/)
    const [row] = await db.ownerDb
      .select()
      .from(saleOrder)
      .where(eq(saleOrder.number, Number(made.order)))
    expect(row).toMatchObject({ paysWithCents: 20000, state: "to_ship" })
  })

  it("solo para clientas con compras: la nueva no, la que ya compró sí", async () => {
    await policy({ maxCents: 40000, failedTrip: "customer", onlyReturning: true })
    const fresh = await create({ customerName: "Clienta Nueva" })
    expect(fresh.onDeliveryWarning).toBe("Al recibir, solo para clientas que ya compraron.")
    // Lorena ya recibió un pedido: para ella sí.
    const first = await create({ paymentMethodId: ids.yape, customerName: "Lorena Paz" })
    await db.ownerDb.update(saleOrder).set({ state: "delivered" }).where(eq(saleOrder.id, first.id))
    const again = await create({ customerId: first.customerId, customerName: "" })
    expect(again.onDeliveryWarning).toBeNull()
    await policy({ maxCents: 40000, failedTrip: "customer" })
  })
})

/* -------------------------------------------------------------- el adelanto y el vuelto */

describe("el adelanto y el vuelto", () => {
  it("con adelanto del envío espera su pago por link antes de salir; pagado, el resto en la puerta", async () => {
    await policy({ maxCents: 40000, failedTrip: "customer", advance: "shipping" })
    const made = await create({ customerName: "Brenda Soto" })
    expect(made).toMatchObject({ state: "to_pay", advanceCents: 1000 })
    // «Lo que falta» dice lo que adelanta; el resto, en la puerta.
    expect(
      ((await detail(made.id)).missing as Json[]).some((m) =>
        /adelanta S\/\s10 .*el resto, en la puerta/.test(m.text),
      ),
    ).toBe(true)
    const link = await call("lucia", "POST", `${base}/orders/${made.id}/link`)
    expect(link.status).toBe(200)
    expect(provider.created.at(-1)).toMatchObject({ totalCents: 1000 })
    const [ask] = aviso(await detail(made.id), "link")
    expect(ask.detail.text).toMatch(
      /Puedes adelantar S\/\s10 de tu pedido .* El resto \(S\/\s129\)/,
    )
    provider.payments.set("adelanto-1", {
      ref: "adelanto-1",
      approved: true,
      orderId: made.id,
      amountCents: 1000,
      currency: "PEN",
    })
    await receiveLinkNotice(
      db.ownerDb,
      storeId,
      { query: new URLSearchParams({ id: "adelanto-1" }), headers: new Headers(), body: "" },
      linkDeps,
    )
    const paid = await detail(made.id)
    expect(paid.state).toBe("to_ship")
    expect(paid.balance).toMatchObject({ confirmedCents: 1000, dueCents: 12900 })
    // Con la mitad, «Cambiar» la cantidad vuelve a calcular lo que adelanta y su link ya no vale.
    await policy({ maxCents: 40000, failedTrip: "customer", advance: "half" })
    const half = await create({ customerName: "Brenda Mitad" })
    expect(half.advanceCents).toBe(7000)
    await call("lucia", "POST", `${base}/orders/${half.id}/link`)
    const changed = await call("lucia", "POST", `${base}/orders/${half.id}/change`, {
      lines: [{ variantId: ids.t38, quantity: 2 }],
      deliveryMethodId: ids.reparto,
      district: MIRAFLORES,
      address: "Av. Larco 1200, Miraflores",
      deliverOn: today,
    })
    expect(changed.json.order).toMatchObject({ advanceCents: 13400, linkUrl: null })
    await policy({ maxCents: 40000, failedTrip: "customer" })
  })

  it("con cuánto paga: el vuelto en el pedido, la lista y Despachos; se anota y se revisa", async () => {
    const made = await create({ customerName: "Lorena Paz", paysWithCents: 30000 })
    const seen = await detail(made.id)
    expect(seen.change).toEqual({ paysWithCents: 30000, changeCents: 16100 })
    const list = (await call("lucia", "GET", `${base}/orders?view=open`)).json.orders as Json[]
    expect(list.find((o) => o.id === made.id)?.change).toEqual(seen.change)
    const board = (await call("lucia", "GET", `${base}/dispatch`)).json.deliveries as Json[]
    expect(board.find((d) => d.id === made.id)?.change).toEqual(seen.change)
    // No alcanza o no es efectivo: se dice en su campo.
    const low = await call("lucia", "POST", `${base}/orders`, order({ paysWithCents: 10000 }))
    expect(low.json.error.fields.paysWithCents).toContain("no alcanza")
    const pos = await call(
      "lucia",
      "POST",
      `${base}/orders`,
      order({ paymentMethodId: ids.pos, paysWithCents: 20000 }),
    )
    expect(pos.json.error.fields.paysWithCents).toContain("efectivo")
    // Lo dice después: se anota, con su línea en la historia.
    const later = await create({ customerName: "Rocío Vega" })
    const noted = await call("lucia", "POST", `${base}/orders/${later.id}/pays-with`, {
      paysWithCents: 20000,
    })
    expect(noted.json.order.change).toEqual({ paysWithCents: 20000, changeCents: 6100 })
    expect(noted.json.order.events.at(-1)).toMatchObject({ action: "pays_with" })
  })

  it("«Recibí S/ 300 · Entregado»: lo cobrado es lo que faltaba y el vuelto queda en la historia", async () => {
    const made = await create({ customerName: "Lorena Paz", paysWithCents: 30000 })
    await withCourier(made.id, "Kevin")
    await shipped(made.id)
    const less = await call("lucia", "POST", `${base}/orders/${made.id}/delivered`, {
      collectedCents: 13900,
      methodId: ids.efectivo,
      tenderedCents: 10000,
    })
    expect(less.status).toBe(400)
    const done = await call("lucia", "POST", `${base}/orders/${made.id}/delivered`, {
      collectedCents: 13900,
      methodId: ids.efectivo,
      tenderedCents: 30000,
    })
    expect(done.status).toBe(200)
    expect(done.json.order.balance).toMatchObject({ confirmedCents: 13900, dueCents: 0 })
    expect(done.json.order.events.find((e: Json) => e.action === "delivered").detail).toMatchObject(
      {
        collectedCents: 13900,
        paidWith: 30000,
        change: 16100,
      },
    )
  })

  it("«Entregado» sin pago confirmado se rechaza: una captura por confirmar va antes", async () => {
    // Al recibir, pagó con Yape a la tienda: la captura espera a una persona.
    const made = await create({ customerName: "Carla", deliverOn: dayAfter(3) })
    const form = new FormData()
    form.set("amountCents", String(made.totalCents))
    form.set("operation", "1234")
    await app.request(`${SERVER}${base}/orders/${made.id}/receipt`, {
      method: "POST",
      headers: { origin: WEB, authorization: `Bearer ${await tokenFor("lucia")}` },
      body: form,
    })
    const blocked = await call("lucia", "POST", `${base}/orders/${made.id}/delivered`, {})
    expect(blocked.status).toBe(409)
    expect(blocked.json.error.code).toBe("PAYMENT_PENDING")
  })
})

/* ------------------------------------------------------------------- pagar antes, 8 a. m. */

describe("pagar antes", () => {
  it("a las 8 a. m. Sofi le recuerda el monto con su link, una vez; si paga, ya no es al recibir", async () => {
    const made = await create({ customerName: "Brenda Soto", paysWithCents: 20000 })
    await withCourier(made.id, "Jhon")
    expect(await remindPayBeforeIn(db.ownerDb, linkDeps, storeId, ZONE, before8)).toBe(0)
    const before = provider.created.length
    expect(
      await remindPayBeforeIn(db.ownerDb, linkDeps, storeId, ZONE, at8),
    ).toBeGreaterThanOrEqual(1)
    expect(provider.created.slice(before).filter((o) => o.id === made.id)).toHaveLength(1)
    const seen = await detail(made.id)
    const [ask] = aviso(seen, "before_delivery")
    expect(ask.detail.text).toMatch(/Son S\/\s139 al recibir/)
    expect(ask.detail.text).toMatch(/vuelto de S\/\s61/)
    expect(ask.detail.text).toContain(seen.linkUrl)
    expect(ask.detail.sent).toBe(false)
    // Otra vuelta no lo repite.
    await remindPayBeforeIn(db.ownerDb, linkDeps, storeId, ZONE, at8)
    expect(aviso(await detail(made.id), "before_delivery")).toHaveLength(1)
    // Paga con el link: ya no debe nada y quien entrega no cobra en la puerta.
    const ref = provider.created.findLast((o) => o.id === made.id)!
    expect(ref).toMatchObject({
      totalCents: 13900,
      idempotencyKey: `gestoria-${made.id}-antes-${today}`,
    })
    provider.payments.set("antes-1", {
      ref: "antes-1",
      approved: true,
      orderId: made.id,
      amountCents: 13900,
      currency: "PEN",
    })
    await receiveLinkNotice(
      db.ownerDb,
      storeId,
      { query: new URLSearchParams({ id: "antes-1" }), headers: new Headers(), body: "" },
      linkDeps,
    )
    const paid = await detail(made.id)
    expect(paid.balance).toMatchObject({ dueCents: 0, paid: true })
    expect(paid.change).toBeNull()
    await shipped(made.id)
    expect((await call("lucia", "POST", `${base}/orders/${made.id}/delivered`, {})).status).toBe(
      200,
    )
  })

  it("si la API se cortó con el proveedor, pasado un rato el aviso sale sin link, sin pedir otro", async () => {
    const made = await create({ customerName: "Rocío a medias" })
    // La vuelta corre ahora (o a las 8, si todavía no son); la clave quedó 20 minutos antes.
    const now = new Date(Math.max(Date.now(), at8.getTime()))
    await db.ownerDb.insert(orderEvent).values({
      storeId,
      orderId: made.id,
      actorUserId: SOFI_ACTOR,
      action: "payment_reminder",
      autoKey: `before_delivery:${today}`,
      detail: { amountCents: made.totalCents },
      createdAt: new Date(now.getTime() - 20 * 60_000),
    })
    const before = provider.created.length
    await remindPayBeforeIn(db.ownerDb, linkDeps, storeId, ZONE, now)
    expect(provider.created.slice(before).some((o) => o.id === made.id)).toBe(false)
    const [ask] = aviso(await detail(made.id), "before_delivery")
    expect(ask.detail.text).toMatch(/Son S\/\s139 al recibir\.$/)
  })
})

/* ---------------------------------------------- «No se entregó» y lo que vuelve a la tienda */

describe("«No se entregó» con su motivo", () => {
  it("no quiso recibirlo: vuelve con Jhon, sin día nuevo, y Sofi le pregunta si lo quiere otro día", async () => {
    const made = await create({ customerName: "Melissa Ruiz" })
    await withCourier(made.id, "Jhon")
    await shipped(made.id)
    const missed = await call("lucia", "POST", `${base}/orders/${made.id}/not-delivered`, {
      motive: "no_quiso",
      said: "Ya no lo necesito",
      notify: true,
    })
    expect(missed.status).toBe(200)
    const o = missed.json.order
    expect(o).toMatchObject({ state: "to_ship", step: "returning", deliverOn: null })
    const event = (o.events as Json[]).find((e) => e.action === "not_delivered")!
    expect(event.detail).toMatchObject({
      reason: "No quiso recibirlo",
      key: "no_quiso",
      back: true,
      said: "Ya no lo necesito",
    })
    expect(aviso(o, "not_delivered")[0].detail.text).toContain("¿Lo quieres otro día?")
    // Ya no sale: Despachos no lo cuenta y gestorIA no lo prepara. El aviso de Sofi quedó escrito
    // sin enviar (WhatsApp sin conectar): nadie le preguntó, así que «Te toca» lo deja a una persona.
    const board = (await call("rosa", "GET", `${base}/dispatch?day=${today}`)).json
    expect(board.deliveries.find((d: Json) => d.id === made.id)?.step).toBe("returning")
    const toDo = (await call("lucia", "GET", `${base}/home`)).json.toDo as Json[]
    expect(toDo.some((t) => t.kind === "not_delivered" && t.orderId === made.id)).toBe(true)
    expect(toDo.some((t) => t.kind === "pack" && t.orderId === made.id)).toBe(false)
    expect(o.missing[0]).toMatchObject({ actor: "courier", name: "Jhon" })
    // Marcarlo otra vez (un doble toque, o para corregir el motivo) no se puede: ya vuelve.
    const again = await call("lucia", "POST", `${base}/orders/${made.id}/not-delivered`, {
      motive: "no_pago",
    })
    expect(again.status).toBe(409)
    expect(again.json.error.code).toBe("ALREADY_BACK")
  })

  it("«No pagó en la puerta» se rechaza si no había nada que cobrar ahí", async () => {
    const made = await create({ customerName: "Olga Pinto", paymentMethodId: ids.yape })
    await db.ownerDb.update(saleOrder).set({ state: "on_the_way" }).where(eq(saleOrder.id, made.id))
    const missed = await call("lucia", "POST", `${base}/orders/${made.id}/not-delivered`, {
      motive: "no_pago",
    })
    expect(missed.status).toBe(409)
    expect(missed.json.error.code).toBe("NOTHING_AT_DOOR")
  })

  it("si sacan a quien lo traía, Caja lo recibe en «En la tienda»", async () => {
    const made = await create({ customerName: "Rita Salas" })
    await withCourier(made.id, "Kevin")
    await shipped(made.id)
    await call("lucia", "POST", `${base}/orders/${made.id}/not-delivered`, { motive: "no_quiso" })
    await call("lucia", "POST", `${base}/orders/${made.id}/courier`, { courier: null })
    const shop = ((await call("rosa", "GET", `${base}/cash`)).json.toReceive as Json[]).find(
      (g) => g.courierId === null,
    )!
    expect(shop.returning.map((r: Json) => r.orderId)).toContain(made.id)
    const received = await call("rosa", "POST", `${base}/cash/received`, {
      courierId: null,
      paymentIds: (shop.payments as Json[]).map((p) => p.id),
      returnIds: [made.id],
      receivedCents: shop.cents,
    })
    expect(received.status).toBe(201)
    expect((await detail(made.id)).step).toBe("at_store")
  })

  it("«Cambiar» con otro día lo saca de la tienda, como «Pasar a…»", async () => {
    const made = await create({ customerName: "Ana Cambia" })
    await shipped(made.id)
    await call("lucia", "POST", `${base}/orders/${made.id}/not-delivered`, { motive: "no_quiso" })
    expect((await detail(made.id)).step).toBe("at_store")
    const changed = await call("lucia", "POST", `${base}/orders/${made.id}/change`, {
      lines: [{ variantId: ids.t38, quantity: 2 }],
      deliveryMethodId: ids.reparto,
      district: MIRAFLORES,
      address: "Av. Larco 1200, Miraflores",
      deliverOn: dayAfter(2),
    })
    expect(changed.status).toBe(200)
    expect(changed.json.order.step).toBe("not_delivered")
  })

  it("sin día nuevo «no estaba» no se puede; por agencia no vuelve así; sin repartidor ya está en la tienda", async () => {
    const made = await create({ customerName: "Ana" })
    await shipped(made.id)
    const noDay = await call("lucia", "POST", `${base}/orders/${made.id}/not-delivered`, {
      reason: "No contestó",
    })
    expect(noDay.status).toBe(400)
    const back = await call("lucia", "POST", `${base}/orders/${made.id}/not-delivered`, {
      motive: "no_pago",
    })
    expect(back.json.order.step).toBe("at_store")
    // Sin el aviso de Sofi nadie le preguntó: le toca a una persona («Pasar a…» o anularlo).
    const toDo = (await call("lucia", "GET", `${base}/home`)).json.toDo as Json[]
    expect(toDo.some((t) => t.kind === "not_delivered" && t.orderId === made.id)).toBe(true)
    const agency = await create({
      deliveryMethodId: ids.agencia,
      district: null,
      paymentMethodId: ids.yape,
      customerName: "Sofía",
    })
    await db.ownerDb
      .update(saleOrder)
      .set({ state: "on_the_way" })
      .where(eq(saleOrder.id, agency.id))
    const refused = await call("lucia", "POST", `${base}/orders/${agency.id}/not-delivered`, {
      motive: "no_quiso",
    })
    expect(refused.status).toBe(409)
  })
})

/* -------------------------------------------------------- dinero: el cargo del viaje */

describe("dinero: el cargo del viaje que no se entregó", () => {
  it("si lo paga la clienta, queda en su saldo, se cobra otro día y no es venta", async () => {
    const made = await create({ customerName: "Melissa Ruiz" })
    await withCourier(made.id, "Jhon")
    await shipped(made.id)
    const missed = await call("lucia", "POST", `${base}/orders/${made.id}/not-delivered`, {
      motive: "no_quiso",
      notify: true,
    })
    const o = missed.json.order
    expect(o.totalCents).toBe(13900)
    expect(o.charges).toHaveLength(1)
    expect(o.charges[0]).toMatchObject({ kind: "trip", amountCents: 1000 })
    expect(o.balance).toMatchObject({ chargesCents: 1000, dueCents: 14900 })
    expect(aviso(o, "not_delivered")[0].detail.text).toMatch(/El viaje de hoy \(S\/\s10\)/)
    // Lo quiere en la tarde: «Pasar a…» hoy la saca de «vuelve» y se cobra todo en la puerta.
    const moved = await call("lucia", "POST", `${base}/orders/${made.id}/reschedule`, {
      deliverOn: today,
    })
    expect(moved.status).toBe(200)
    expect(moved.json.order.step).toBe("preparing")
    await shipped(made.id)
    const short = await call("lucia", "POST", `${base}/orders/${made.id}/delivered`, {
      collectedCents: 13900,
      methodId: ids.efectivo,
    })
    expect(short.status).toBe(400)
    const done = await call("lucia", "POST", `${base}/orders/${made.id}/delivered`, {
      collectedCents: 14900,
      methodId: ids.efectivo,
    })
    expect(done.json.order.balance).toMatchObject({ dueCents: 0, paid: true, chargesCents: 1000 })
    // Ya pagado, el viaje no se perdona: eso es devolver lo pagado.
    const paidCharge = done.json.order.charges[0] as Json
    expect(paidCharge.paid).toBe(true)
    const refused = await call(
      "rosa",
      "POST",
      `${base}/orders/${made.id}/charges/${paidCharge.id}/waive`,
      { reason: "Ya no se cobra" },
    )
    expect(refused.status).toBe(409)
    expect(refused.json.error.code).toBe("ALREADY_PAID")
    // Reportes: lo cobrado del viaje entró, pero no es venta (y el total del pedido no cambió).
    const report = (await call("rosa", "GET", `${base}/reports?periodo=hoy`)).json
    expect(report.sold.tripsCents).toBeGreaterThanOrEqual(1000)
    const cash = (await call("rosa", "GET", `${base}/cash`)).json
    expect(report.sold.cents).toBe(
      cash.collected.cents - report.sold.refundedCents - report.sold.tripsCents,
    )
  })

  it("el mismo viaje anotado otra vez ese día no deja otro cargo", async () => {
    const made = await create({ customerName: "Doble toque" })
    await withCourier(made.id, "Kevin")
    await shipped(made.id)
    const once = await call("lucia", "POST", `${base}/orders/${made.id}/not-delivered`, {
      reason: "No contestó",
      deliverOn: dayAfter(1),
    })
    expect(once.json.order.balance.chargesCents).toBe(1000)
    // Antes de anotarlo otra vez, dice el cargo que ese viaje ya dejó (no deja otro).
    const preview = await call("lucia", "POST", `${base}/orders/${made.id}/notice-preview`, {
      type: "not_delivered",
      motive: "no_estaba",
      deliverOn: dayAfter(1),
    })
    expect(preview.json.tripCents).toBe(1000)
    // Lo vuelve a anotar para corregir el motivo, sin salir otra vez: es el mismo viaje.
    const twice = await call("lucia", "POST", `${base}/orders/${made.id}/not-delivered`, {
      reason: "Dirección errada",
      deliverOn: dayAfter(1),
    })
    expect(twice.status).toBe(200)
    expect(twice.json.order.charges).toHaveLength(1)
    expect(
      twice.json.order.events.findLast((e: Json) => e.action === "not_delivered").detail,
    ).toMatchObject({ repeated: true })
  })

  it("«No se entregó» dice antes de guardar el aviso y el cargo que dejaría, sin guardar nada", async () => {
    const made = await create({ customerName: "Melissa Antes" })
    await withCourier(made.id, "Jhon")
    await shipped(made.id)
    const back = await call("lucia", "POST", `${base}/orders/${made.id}/notice-preview`, {
      type: "not_delivered",
      motive: "no_quiso",
    })
    expect(back.status).toBe(200)
    expect(back.json.tripCents).toBe(1000)
    expect(back.json.text).toMatch(
      /^Melissa, Jhon no pudo dejarte tu pedido \d+ y vuelve a la tienda/,
    )
    const away = await call("lucia", "POST", `${base}/orders/${made.id}/notice-preview`, {
      type: "not_delivered",
      motive: "no_estaba",
      deliverOn: dayAfter(1),
    })
    expect(away.json.text).toMatch(/^No te encontramos, Melissa\. Te llevamos tu pedido/)
    // Nada se guardó.
    const seen = await detail(made.id)
    expect(seen.charges).toHaveLength(0)
    expect(seen.state).toBe("on_the_way")
  })

  it("dinero: «Perdonar el cargo» con su motivo, por quien confirma pagos; el cargo queda", async () => {
    const made = await create({ customerName: "Melissa Perdón" })
    await withCourier(made.id, "Jhon")
    await shipped(made.id)
    const missed = await call("lucia", "POST", `${base}/orders/${made.id}/not-delivered`, {
      motive: "no_quiso",
    })
    const charge = missed.json.order.charges[0] as Json
    expect(missed.json.order.balance).toMatchObject({ chargesCents: 1000, dueCents: 14900 })
    const path = `${base}/orders/${made.id}/charges/${charge.id}/waive`
    // Sin motivo escrito, no.
    const blank = await call("rosa", "POST", path, { reason: "  " })
    expect(blank.status).toBe(400)
    const done = await call("lucia", "POST", path, { reason: "La dirección la anotamos mal" })
    expect(done.status).toBe(200)
    const o = done.json.order
    expect(o.charges).toHaveLength(1)
    expect(o.charges[0].waived).toMatchObject({
      reason: "La dirección la anotamos mal",
      byName: people.lucia.name,
    })
    expect(o.balance).toMatchObject({ chargesCents: 0, dueCents: 13900 })
    expect(o.events.findLast((e: Json) => e.action === "charge_waived").detail).toMatchObject({
      charge: 1000,
      reason: "La dirección la anotamos mal",
    })
    // Una vez: perdonado, ya no se perdona otra vez.
    const again = await call("lucia", "POST", path, { reason: "Otra vez" })
    expect(again.status).toBe(409)
    expect(again.json.error.code).toBe("ALREADY_WAIVED")
    // Lo perdonado no se borra: la base no lo deja.
    await expect(
      withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
        tx.execute(sql`delete from order_charge_waiver where charge_id = ${charge.id}`),
      ),
    ).rejects.toThrow()
    expect((await detail(made.id)).charges[0].waived).not.toBeNull()
  })

  it("la primera vez lo asume la tienda; si lo asume siempre, no hay cargo; si se anula, no se cobra", async () => {
    await policy({ maxCents: 40000, failedTrip: "first_store" })
    const made = await create({ customerName: "Ana" })
    await withCourier(made.id, "Kevin")
    await shipped(made.id)
    const first = await call("lucia", "POST", `${base}/orders/${made.id}/not-delivered`, {
      reason: "No contestó",
      deliverOn: today,
    })
    expect(first.json.order.charges).toHaveLength(0)
    await shipped(made.id)
    const second = await call("lucia", "POST", `${base}/orders/${made.id}/not-delivered`, {
      motive: "no_quiso",
    })
    expect(second.json.order.balance.chargesCents).toBe(1000)
    // Anulado: el cargo queda escrito, pero no se cobra.
    const cancelled = await call("rosa", "POST", `${base}/orders/${made.id}/cancel`, {
      reason: "Ya no lo quiere",
    })
    expect(cancelled.status).toBe(200)
    const gone = await detail(made.id)
    expect(gone.charges).toHaveLength(1)
    expect(gone.balance).toMatchObject({ chargesCents: 0, dueCents: 0, overCents: 0 })
    await policy({ maxCents: 40000, failedTrip: "store" })
    const store = await create({ customerName: "Ana" })
    await shipped(store.id)
    const none = await call("lucia", "POST", `${base}/orders/${store.id}/not-delivered`, {
      motive: "no_pago",
    })
    expect(none.json.order.charges).toHaveLength(0)
    await policy({ maxCents: 40000, failedTrip: "customer" })
  })
})

const dayAfter = (n: number) => {
  const [y, m, d] = today.split("-").map(Number)
  return new Date(Date.UTC(y!, m! - 1, d! + n)).toISOString().slice(0, 10)
}

/* ------------------------------------------------- dinero: el cierre del repartidor */

describe("dinero: el cierre del repartidor con diferencia", () => {
  it("Jhon: efectivo, POS y lo que trae de vuelta; falta, con su motivo, a su nombre; la misma cifra en Despachos", async () => {
    // Lo cobrado por Jhon hoy: un efectivo y un POS; trae de vuelta el de Melissa.
    const cash = await create({ customerName: "Yesenia" })
    await withCourier(cash.id, "Jhon")
    await shipped(cash.id)
    await call("lucia", "POST", `${base}/orders/${cash.id}/delivered`, {
      collectedCents: 13900,
      methodId: ids.efectivo,
    })
    const card = await create({ customerName: "Gabriela", paymentMethodId: ids.pos })
    await withCourier(card.id, "Jhon")
    await shipped(card.id)
    await call("lucia", "POST", `${base}/orders/${card.id}/delivered`, {
      collectedCents: 13900,
      methodId: ids.pos,
    })
    const box = (await call("rosa", "GET", `${base}/cash`)).json
    const jhon = (box.toReceive as Json[]).find((g) => g.name === "Jhon")!
    expect(jhon.posCents).toBeGreaterThanOrEqual(13900)
    expect(jhon.returning.length).toBeGreaterThanOrEqual(1)
    expect(jhon.returning[0]).toMatchObject({ reason: expect.stringMatching(/No quiso|No pagó/) })
    // Despachos dice lo mismo a quien ve Caja, y nada a Ventas.
    const board = (await call("rosa", "GET", `${base}/dispatch`)).json
    expect((board.toReceive as Json[]).find((g) => g.name === "Jhon")).toEqual(jhon)
    expect((await call("lucia", "GET", `${base}/dispatch`)).json.toReceive).toBeNull()
    const body = {
      courierId: jhon.courierId,
      paymentIds: (jhon.payments as Json[]).map((p) => p.id),
      returnIds: (jhon.returning as Json[]).map((r) => r.orderId),
      receivedCents: jhon.cents - 1000,
    }
    // Ventas no recibe Caja.
    expect((await call("lucia", "POST", `${base}/cash/received`, body)).status).toBe(403)
    // Sin motivo escrito no se recibe lo que no cuadra.
    expect((await call("rosa", "POST", `${base}/cash/received`, body)).status).toBe(400)
    const ok = await call("rosa", "POST", `${base}/cash/received`, {
      ...body,
      note: "Di S/ 10 de vuelto de más a Yesenia",
    })
    expect(ok.status).toBe(201)
    expect(ok.json.handover).toMatchObject({
      differenceCents: -1000,
      returned: body.returnIds.length,
    })
    expect(ok.json.handover.posCents).toBeGreaterThanOrEqual(13900)
    // Cada pago una vez: otra vez, no.
    expect(
      (await call("rosa", "POST", `${base}/cash/received`, { ...body, note: "otra vez" })).status,
    ).toBe(409)
    // Su POS ya quedó con ese cierre: el que sigue cuenta desde ahí.
    const later = await create({ customerName: "Fiorella" })
    await withCourier(later.id, "Jhon")
    await shipped(later.id)
    await call("lucia", "POST", `${base}/orders/${later.id}/delivered`, {
      collectedCents: 13900,
      methodId: ids.efectivo,
    })
    const next = ((await call("rosa", "GET", `${base}/cash`)).json.toReceive as Json[]).find(
      (g) => g.name === "Jhon",
    )!
    expect(next).toMatchObject({ cents: 13900, posCents: 0 })
    // Lo que trajo ya está en la tienda; Caja lo dice con la diferencia a su nombre.
    for (const id of body.returnIds) expect((await detail(id)).step).toBe("at_store")
    const after = (await call("rosa", "GET", `${base}/cash`)).json
    expect((after.received as Json[]).find((r) => r.id === ok.json.handover.id)).toMatchObject({
      courierName: "Jhon",
      differenceCents: -1000,
      note: "Di S/ 10 de vuelto de más a Yesenia",
      returned: body.returnIds.map((orderId) => expect.objectContaining({ orderId })),
    })
  })

  it("sobra o cuadra; y un «Recibí» solo con lo que vuelve, sin efectivo", async () => {
    const made = await create({ customerName: "Rocío" })
    await withCourier(made.id, "Kevin")
    await shipped(made.id)
    await call("lucia", "POST", `${base}/orders/${made.id}/delivered`, {
      collectedCents: 13900,
      methodId: ids.efectivo,
    })
    const kevin = ((await call("rosa", "GET", `${base}/cash`)).json.toReceive as Json[]).find(
      (g) => g.name === "Kevin",
    )!
    const more = await call("rosa", "POST", `${base}/cash/received`, {
      courierId: kevin.courierId,
      paymentIds: (kevin.payments as Json[]).map((p) => p.id),
      receivedCents: kevin.cents + 500,
      note: "Le dieron S/ 5 de propina",
    })
    expect(more.json.handover.differenceCents).toBe(500)
    const back = await create({ customerName: "Melissa" })
    await withCourier(back.id, "Kevin")
    await shipped(back.id)
    await call("lucia", "POST", `${base}/orders/${back.id}/not-delivered`, { motive: "no_quiso" })
    const only = ((await call("rosa", "GET", `${base}/cash`)).json.toReceive as Json[]).find(
      (g) => g.name === "Kevin",
    )!
    expect(only).toMatchObject({ cents: 0, payments: [] })
    const received = await call("rosa", "POST", `${base}/cash/received`, {
      courierId: kevin.courierId,
      returnIds: [back.id],
      receivedCents: 0,
    })
    expect(received.status).toBe(201)
    expect(received.json.handover).toMatchObject({ differenceCents: 0, returned: 1 })
    expect((await detail(back.id)).step).toBe("at_store")
  })
})

/* ---------------------------------------------------------- lo que Sofi no puede hacer */

describe("Sofi no deja cargos, ni recibe, ni cobra en la puerta", () => {
  it("la base se lo niega", async () => {
    const made = await create({ customerName: "Prueba de reglas" })
    const [missed] = await db.ownerDb
      .insert(orderEvent)
      .values({ storeId, orderId: made.id, actorUserId: "u-rosa", action: "not_delivered" })
      .returning({ id: orderEvent.id })
    const asSofi = (fn: (tx: Db) => Promise<unknown>) =>
      withAgent(db.appDb, SOFI_ACTOR, storeId, async (tx) => {
        await fn(tx)
      })
    await expect(
      asSofi((tx) =>
        tx.insert(orderCharge).values({
          storeId,
          orderId: made.id,
          kind: "trip",
          amountCents: 1000,
          eventId: missed!.id,
          createdBy: SOFI_ACTOR,
        }),
      ),
    ).rejects.toThrow()
    await expect(
      asSofi((tx) =>
        tx.insert(cashHandover).values({
          storeId,
          courierId: null,
          expectedCents: 0,
          receivedCents: 0,
          receivedBy: SOFI_ACTOR,
        }),
      ),
    ).rejects.toThrow()
    // Ni en un pedido suyo escribe que algo volvió a la tienda.
    const [mine] = await db.ownerDb
      .select({ id: saleOrder.id })
      .from(saleOrder)
      .where(eq(saleOrder.createdBy, SOFI_ACTOR))
    expect(mine).toBeDefined()
    await expect(
      asSofi((tx) =>
        tx.insert(orderEvent).values({
          storeId,
          orderId: mine!.id,
          actorUserId: SOFI_ACTOR,
          action: "back_at_store",
        }),
      ),
    ).rejects.toThrow()
    // Ni cambia con cuánto paga después de armarlo: el que ya sale ni lo ve para cambiarlo, y en uno
    // suyo por pagar, el disparador se lo niega (tampoco lo que adelanta).
    await asSofi((tx) =>
      tx.update(saleOrder).set({ paysWithCents: 50000 }).where(eq(saleOrder.id, mine!.id)),
    )
    const [still] = await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.id, mine!.id))
    expect(still?.paysWithCents).toBe(20000)
    const waiting = await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
      createOrderIn(
        tx,
        storeId,
        SOFI_ACTOR,
        orderInput.parse(order({ paymentMethodId: ids.yape, customerName: "Rocío Vega" })),
        { conversationId: ids.conversation },
      ),
    )
    expect(waiting.state).toBe("to_pay")
    await expect(
      asSofi((tx) =>
        tx.update(saleOrder).set({ paysWithCents: 50000 }).where(eq(saleOrder.id, waiting.id)),
      ),
    ).rejects.toThrow()
    // Un cargo sin su «No se entregó» tampoco entra, ni a nombre de una persona.
    await expect(
      db.ownerDb.insert(orderCharge).values({
        storeId,
        orderId: made.id,
        kind: "trip",
        amountCents: 1000,
        eventId: (
          await db.ownerDb
            .insert(orderEvent)
            .values({ storeId, orderId: made.id, actorUserId: "u-rosa", action: "shipped" })
            .returning({ id: orderEvent.id })
        )[0]!.id,
        createdBy: "u-rosa",
      }),
    ).rejects.toThrow()
  })
})
