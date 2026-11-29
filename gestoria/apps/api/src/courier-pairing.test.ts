/**
 * «Agregar repartidor» en persona, contra una base real y un token firmado como el de la cuenta:
 * el código de «Mi QR» vence, sirve una vez y se reemplaza; mirar y agregar son de quien gestiona
 * el equipo; los intentos tienen tope, también los rechazados; queda en un registro nuevo, en el que
 * la tienda ya tenía o en el de antes; y al sacarlo deja de ver todo, y la tienda lo suyo. Salir
 * del equipo también quita lo que se agregó con el QR.
 */
import { randomUUID } from "node:crypto"
import {
  accountCopy,
  courierPairing,
  courierPairingAttempt,
  courierProfile,
  type Db,
  orderEvent,
  pushNotice,
  saleOrder,
  store,
  storeCourier,
  storeEvent,
  storeMember,
  withPerson,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { and, eq, sql } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { createApp } from "./app.js"
import { PAIRING_TRIES_BY_PERSON } from "./courier-pairing.js"
import { memoryBuckets } from "./files.js"
import { removeMemberIn } from "./stores.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const SERVER = "https://servidor.gestoria.test"

let db: TestDb
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"]
let app: ReturnType<typeof createApp>

const people = {
  rosa: { id: "u-rosa", email: "rosa@calzados.test", name: "Rosa Quispe" },
  mario: { id: "u-mario", email: "mario@calzados.test", name: "Mario Díaz" },
  lucia: { id: "u-lucia", email: "lucia@calzados.test", name: "Lucía Torres" },
  ana: { id: "u-ana", email: "ana@hojaviva.test", name: "Ana Flores" },
  kevin: { id: "u-kevin", email: "kevin@reparto.test", name: "Kevin Rojas" },
  jhon: { id: "u-jhon", email: "jhon@reparto.test", name: "Jhon Vega" },
  pedro: { id: "u-pedro", email: "pedro@reparto.test", name: "Pedro Soto" },
  nora: { id: "u-nora", email: "nora@reparto.test", name: "Nora Díaz" },
}
type Who = keyof typeof people
const storeId = randomUUID()
const hojaId = randomUUID()
const base = `/api/stores/${storeId}`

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
      origin: WEB,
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

const codeOf = async (who: Who) =>
  (await call(who, "POST", "/api/courier/pairing")).json.code as string
const preview = (who: Who, code: string, shop = storeId) =>
  call(who, "POST", `/api/stores/${shop}/couriers/pairing/preview`, { code })
const add = (who: Who, code: string, courierId?: string, shop = storeId) =>
  call(who, "POST", `/api/stores/${shop}/couriers/pairing`, { code, courierId })
const storesOf = async (who: Who) =>
  ((await call(who, "GET", "/api/courier/me")).json.stores as Json[]).map((s) => s.name)
const manual = async (name: string) =>
  (
    await call("rosa", "POST", `${base}/couriers`, {
      name,
      phone: null,
      payCents: 800,
      failedTripPaid: false,
    })
  ).json.courier.id as string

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
    storage: memoryBuckets().store,
  })
  for (const who of Object.keys(people) as Who[]) await call(who, "GET", "/api/me")
  await db.ownerDb.insert(store).values([
    { id: storeId, name: "Calzados Rosa", currency: "PEN", createdBy: "u-rosa" },
    { id: hojaId, name: "Hoja Viva", currency: "PEN", createdBy: "u-ana" },
  ])
  await db.ownerDb.insert(storeMember).values([
    { storeId, userId: "u-rosa", role: "owner" },
    { storeId, userId: "u-mario", role: "admin", addedBy: "u-rosa" },
    { storeId, userId: "u-lucia", role: "sales", addedBy: "u-rosa" },
    { storeId: hojaId, userId: "u-ana", role: "owner" },
  ])
  // Quien muestra su QR ya guardó su perfil. Ana no: con ella se prueba que se pide.
  for (const who of ["kevin", "jhon", "pedro", "lucia", "nora"] as const) {
    const saved = await call(who, "PATCH", "/api/courier/profile", {
      name: people[who].name,
      vehicle: "",
      plate: "",
    })
    expect(saved.status).toBe(200)
  }
}, 120_000)

// Cada prueba parte sin intentos anotados: el tope se prueba aparte.
beforeEach(async () => {
  await db.ownerDb.delete(courierPairingAttempt)
})

afterAll(async () => {
  await db?.stop()
})

describe("«Mi QR»", () => {
  it("un código sin datos de nadie, que vence en minutos; se guarda solo su huella", async () => {
    const made = await call("kevin", "POST", "/api/courier/pairing")
    expect(made.status).toBe(200)
    expect(made.headers.get("cache-control")).toBe("no-store")
    expect(Object.keys(made.json).sort()).toEqual(["code", "expiresAt"])
    expect(made.json.code).toMatch(/^[2-9ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/)
    const left = new Date(made.json.expiresAt).getTime() - Date.now()
    expect(left).toBeGreaterThan(4 * 60_000)
    expect(left).toBeLessThanOrEqual(5 * 60_000 + 5_000)
    const [row] = await db.ownerDb
      .select()
      .from(courierPairing)
      .where(eq(courierPairing.userId, "u-kevin"))
    expect(row?.codeHash).toMatch(/^[0-9a-f]{64}$/)
    expect(JSON.stringify(row)).not.toContain(made.json.code)
    expect((await call(null, "POST", "/api/courier/pairing")).status).toBe(401)
  })

  it("sin su perfil de repartidor no hay código, y no se guarda nada", async () => {
    const refused = await call("ana", "POST", "/api/courier/pairing")
    expect(refused.status).toBe(409)
    expect(refused.json.error.code).toBe("PROFILE_REQUIRED")
    expect(
      await db.ownerDb.select().from(courierPairing).where(eq(courierPairing.userId, "u-ana")),
    ).toEqual([])
  })

  it("pedir otro deja sin servir el anterior; uno vencido tampoco sirve", async () => {
    const first = await codeOf("kevin")
    const second = await codeOf("kevin")
    expect((await preview("rosa", first)).json.error.code).toBe("PAIRING_INVALID")
    expect((await preview("rosa", second)).status).toBe(200)
    await db.ownerDb
      .update(courierPairing)
      .set({
        createdAt: new Date(Date.now() - 600_000),
        expiresAt: new Date(Date.now() - 1_000),
      })
      .where(eq(courierPairing.userId, "u-kevin"))
    expect((await preview("rosa", second)).status).toBe(404)
    expect((await add("rosa", second)).status).toBe(404)
    expect(await storesOf("kevin")).toEqual([])
  })
})

describe("mirar y agregar", () => {
  it("solo quien administra al equipo", async () => {
    const code = await codeOf("kevin")
    expect((await preview("lucia", code)).status).toBe(403)
    expect((await add("lucia", code)).status).toBe(403)
    // Quien no es de la tienda, ni sabe que existe.
    expect((await preview("ana", code)).status).toBe(404)
    expect((await add("ana", code)).status).toBe(404)
    expect(await storesOf("kevin")).toEqual([])
  })

  it("ve su nombre y su foto sin gastar el código; agrega una vez, sin que él acepte nada", async () => {
    await call("kevin", "PATCH", "/api/courier/profile", {
      name: "Kevin R.",
      vehicle: "Moto roja",
      plate: "1234-5A",
    })
    const code = await codeOf("kevin")
    const typed = `${code.slice(0, 4).toLowerCase()} - ${code.slice(4)}`
    const seen = await preview("mario", typed)
    expect(seen.json).toEqual({
      name: "Kevin R.",
      photo: null,
      vehicle: "Moto roja · 1234-5A",
      previous: null,
    })
    expect((await preview("mario", code)).status).toBe(200)
    const added = await add("mario", code)
    expect(added.status).toBe(201)
    expect(added.json.courier).toMatchObject({ name: "Kevin R.", app: "usa", team: false })
    expect(await storesOf("kevin")).toEqual(["Calzados Rosa"])
    const [row] = await db.ownerDb
      .select()
      .from(storeCourier)
      .where(eq(storeCourier.id, added.json.courier.id))
    expect(row).toMatchObject({ userId: "u-kevin", isActive: true, createdBy: "u-mario" })
    expect(row?.linkedAt).toBeInstanceOf(Date)
    // El aviso para él (y para el equipo) y la historia de la tienda.
    const notices = await db.ownerDb
      .select({ kind: pushNotice.kind })
      .from(pushNotice)
      .where(eq(pushNotice.courierId, row!.id))
    expect(notices.map((n) => n.kind).sort()).toEqual(["added", "joined"])
    const events = await db.ownerDb
      .select({ actor: storeEvent.actorUserId, subject: storeEvent.subject })
      .from(storeEvent)
      .where(and(eq(storeEvent.storeId, storeId), eq(storeEvent.action, "courier.joined")))
    expect(events).toEqual([{ actor: "u-mario", subject: "Kevin R." }])
    // Usado: ni esta tienda ni otra.
    expect((await add("mario", code)).json.error.code).toBe("PAIRING_INVALID")
    expect((await add("ana", code, undefined, hojaId)).status).toBe(404)
  })

  it("quien ya reparte o es del equipo no se agrega, y su código no se gasta", async () => {
    const code = await codeOf("kevin")
    const again = await add("rosa", code)
    expect(again.status).toBe(409)
    expect(again.json.error.code).toBe("ALREADY_COURIER")
    // En otra tienda sí sirve: una app para todas.
    expect((await add("ana", code, undefined, hojaId)).status).toBe(201)
    expect((await storesOf("kevin")).sort()).toEqual(["Calzados Rosa", "Hoja Viva"])
    const team = await preview("rosa", await codeOf("lucia"))
    expect(team.status).toBe(409)
    expect(team.json.error.code).toBe("TEAM_MEMBER")
  })

  it("al que la tienda ya tenía anotado lo enlaza en su registro, con su pago", async () => {
    const written = await manual("Jhon")
    const code = await codeOf("jhon")
    const added = await add("rosa", code, written)
    expect(added.json.courier).toMatchObject({
      id: written,
      name: "Jhon",
      app: "usa",
      payCents: 800,
      failedTripPaid: false,
    })
    // Uno que ya usa la app no se elige para otra cuenta.
    const taken = await add("rosa", await codeOf("pedro"), written)
    expect(taken.status).toBe(404)
    expect(await storesOf("pedro")).toEqual([])
  })

  it("al sacarlo deja de ver todo al instante; vuelve el mismo con un código nuevo", async () => {
    const list = (await call("rosa", "GET", `${base}/couriers`)).json.couriers as Json[]
    const jhon = list.find((c) => c.userId === "u-jhon")!
    await call("rosa", "DELETE", `${base}/couriers/${jhon.id}`)
    expect(await storesOf("jhon")).toEqual([])
    expect((await call("jhon", "GET", "/api/courier/today")).json.days).toEqual([])
    const other = await manual("Otro")
    const code = await codeOf("jhon")
    expect((await preview("rosa", code)).json.previous).toEqual({ name: "Jhon" })
    const wrong = await add("rosa", code, other)
    expect(wrong.json.error.code).toBe("PREVIOUS_COURIER")
    const back = await add("rosa", code)
    expect(back.json.courier.id).toBe(jhon.id)
    expect(await storesOf("jhon")).toEqual(["Calzados Rosa"])
  })

  it("dos tiendas con el mismo código a la vez: solo una lo agrega", async () => {
    const code = await codeOf("pedro")
    const both = await Promise.all([add("rosa", code), add("ana", code, undefined, hojaId)])
    expect(both.map((one) => one.status).sort()).toEqual([201, 404])
    expect(await storesOf("pedro")).toHaveLength(1)
  })
})

/** Nora sube (o cambia) la foto de su perfil. */
async function uploadPhoto() {
  const response = await app.request(`${SERVER}/api/courier/profile/photo`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${await tokenFor("nora")}`,
      "content-type": "image/png",
    },
    body: PNG,
  })
  expect(response.status).toBe(200)
}

/** Cómo responde la foto de un repartidor a la tienda. */
const photoStatus = async (courierId: string) =>
  (
    await app.request(`${SERVER}${base}/couriers/${courierId}/photo`, {
      headers: { origin: WEB, authorization: `Bearer ${await tokenFor("rosa")}` },
    })
  ).status

/** Lo que la base le deja leer a la tienda de Nora: su cuenta y su perfil. */
const shopSees = () =>
  withPerson(db.appDb, { userId: "u-rosa", email: people.rosa.email, storeId }, async (tx) => ({
    account: (await tx.select().from(accountCopy).where(eq(accountCopy.userId, "u-nora"))).length,
    profile: (await tx.select().from(courierProfile).where(eq(courierProfile.userId, "u-nora")))
      .length,
  }))

let saleNumber = 0
async function orderWith(courierId: string, state: "to_pay" | "on_the_way") {
  saleNumber += 1
  const [row] = await db.ownerDb
    .insert(saleOrder)
    .values({
      storeId,
      number: saleNumber,
      state,
      channel: "whatsapp",
      customerName: "Carla Mendoza",
      deliveryName: "Reparto",
      deliveryType: "DeliveryModeOwnFleet",
      deliveryListCents: 0,
      deliveryCents: 0,
      paymentName: "Yape",
      paymentCollection: "proof",
      itemsAutoCents: 8500,
      subtotalCents: 8500,
      totalCents: 8500,
      courierId,
      createdBy: "u-rosa",
    })
    .returning({ id: saleOrder.id })
  return row!.id
}

const courierOfOrder = async (orderId: string) =>
  (
    await db.ownerDb
      .select({ courierId: saleOrder.courierId })
      .from(saleOrder)
      .where(eq(saleOrder.id, orderId))
  )[0]?.courierId

const unassignedBy = async (orderId: string) =>
  (
    await db.ownerDb
      .select({ actor: orderEvent.actorUserId })
      .from(orderEvent)
      .where(and(eq(orderEvent.orderId, orderId), eq(orderEvent.action, "courier")))
  ).map((event) => event.actor)

/** Entra al equipo como cualquiera: con su invitación. */
async function joinTeam() {
  const made = await call("rosa", "POST", `${base}/invitations`, {
    email: people.nora.email,
    role: "sales",
  })
  expect(made.status).toBe(201)
  const accepted = await call("nora", "POST", `/api/invitations/${made.json.invitation.id}/accept`)
  expect(accepted.status).toBe(200)
}

describe("quitarlo le quita a la tienda lo suyo, y a él lo de la tienda", () => {
  it("la tienda deja de ver su foto, su perfil y su cuenta, también una foto nueva", async () => {
    await uploadPhoto()
    const added = await add("rosa", await codeOf("nora"))
    expect(added.status).toBe(201)
    const id = added.json.courier.id as string
    expect(await photoStatus(id)).toBe(200)
    expect(await shopSees()).toEqual({ account: 1, profile: 1 })
    const shipped = await orderWith(id, "on_the_way")
    await db.ownerDb
      .insert(orderEvent)
      .values({ storeId, orderId: shipped, actorUserId: "u-nora", action: "shipped" })
    await call("rosa", "DELETE", `${base}/couriers/${id}`)
    await uploadPhoto()
    expect(await photoStatus(id)).toBe(404)
    expect(await shopSees()).toEqual({ account: 0, profile: 0 })
    // Lo que hizo sigue con el nombre con que repartió.
    const detail = await call("rosa", "GET", `${base}/orders/${shipped}`)
    expect(
      (detail.json.order.events as Json[]).find((event) => event.action === "shipped"),
    ).toMatchObject({ actorName: "Nora Díaz" })
  })

  it("salir del equipo quita también lo agregado con su QR, y volver la deja como del equipo", async () => {
    const added = await add("rosa", await codeOf("nora"))
    expect(added.status).toBe(201)
    const id = added.json.courier.id as string
    await joinTeam()
    const waiting = await orderWith(id, "to_pay")
    const carried = await orderWith(id, "on_the_way")
    expect((await call("rosa", "DELETE", `${base}/team/u-nora`)).status).toBe(204)
    expect(await storesOf("nora")).toEqual([])
    expect((await call("nora", "GET", "/api/courier/today")).json.days).toEqual([])
    expect(await photoStatus(id)).toBe(404)
    expect(await shopSees()).toEqual({ account: 0, profile: 0 })
    expect(await courierOfOrder(waiting)).toBeNull()
    expect(await unassignedBy(waiting)).toEqual(["u-rosa"])
    // Lo que ya va en camino sigue a su nombre.
    expect(await courierOfOrder(carried)).toBe(id)

    await joinTeam()
    expect(await storesOf("nora")).toEqual(["Calzados Rosa"])
    const [row] = await db.ownerDb.select().from(storeCourier).where(eq(storeCourier.id, id))
    expect(row).toMatchObject({ isActive: true, linkedAt: null })
    expect(await photoStatus(id)).toBe(200)

    // Desde la administración (sin persona) es lo mismo, y en la historia lo hace gestorIA.
    const next = await orderWith(id, "to_pay")
    await db.ownerDb.transaction((tx) =>
      removeMemberIn(tx as unknown as Db, storeId, "u-nora", null),
    )
    expect(await storesOf("nora")).toEqual([])
    expect(await courierOfOrder(next)).toBeNull()
    expect(await unassignedBy(next)).toEqual(["sistema:gestoria"])
  })
})

describe("el tope de intentos", () => {
  it("cuenta también los rechazados; pasado el tope ni el bueno entra, y luego vuelve", async () => {
    for (let i = 0; i < PAIRING_TRIES_BY_PERSON; i++)
      expect((await preview("rosa", i % 2 ? "no es un código" : "ZZZZZZZZ")).status).toBe(404)
    const code = await codeOf("lucia")
    const blocked = await preview("rosa", code)
    expect(blocked.status).toBe(429)
    expect((await add("rosa", code)).status).toBe(429)
    const [tries] = await db.ownerDb.execute<{ n: number }>(
      sql`select count(*)::int as n from courier_pairing_attempt where user_id = 'u-rosa'`,
    )
    expect(tries?.n).toBe(PAIRING_TRIES_BY_PERSON)
    // Otra persona de la tienda todavía puede (hasta el tope de la tienda).
    expect((await preview("mario", "ZZZZZZZZ")).status).toBe(404)
    await db.ownerDb.execute(
      sql`update courier_pairing_attempt set created_at = now() - interval '11 minutes'`,
    )
    expect((await preview("rosa", "ZZZZZZZZ")).status).toBe(404)
  })

  it("muchos a la vez no pasan el tope", async () => {
    const all = await Promise.all(
      Array.from({ length: PAIRING_TRIES_BY_PERSON + 5 }, () => preview("rosa", "ZZZZZZZZ")),
    )
    expect(all.filter((one) => one.status === 404)).toHaveLength(PAIRING_TRIES_BY_PERSON)
    expect(all.filter((one) => one.status === 429)).toHaveLength(5)
  })
})

it("las rutas de la invitación por link ya no existen", async () => {
  expect((await call(null, "GET", `/courier-invitations/${"x".repeat(22)}`)).status).toBe(404)
  const id = await manual("Luis")
  expect((await call("rosa", "POST", `${base}/couriers/${id}/invitation`)).status).toBe(404)
  expect(
    (await call("pedro", "POST", `/api/courier/invitations/${"x".repeat(22)}/accept`)).status,
  ).toBe(404)
})
