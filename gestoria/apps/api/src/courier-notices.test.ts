/**
 * Los avisos de gestorIA Reparto (ADR 0247, segunda parte) contra una base real y un token firmado
 * como el de la cuenta: «<tienda> te asignó N entregas para <día>» en un solo aviso, lo que le
 * cambian o le quitan, «Te agregó» y «Kevin se unió» al agregarlo, y que a otro repartidor, a otra
 * persona del equipo o a la app de la tienda no le llega lo que no es suyo. El servicio de push es
 * de mentira (un emisor de prueba): se prueba nuestro código, no que el aviso llegue a un celular.
 */
import { randomUUID } from "node:crypto"
import { pushNotice, saleOrder, store, storeCourier, storeMember } from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { eq, sql } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { createApp } from "./app.js"
import { netKind, runCourierPushRound, SETTLE_MS, whenText } from "./courier-notices.js"
import { NATIVE_DEVICE_TRIES, nativeDevice } from "./firebase.js"
import { DEVICES_PER_PERSON, type PushDelivery, type PushSender } from "./notices.js"
import { addDays, dayIn } from "./time.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const SERVER = "https://servidor.gestoria.test"

let db: TestDb
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"]
let app: ReturnType<typeof createApp>
let publicJwk: JWK

const people = {
  rosa: { id: "u-rosa", email: "rosa@calzados.test", name: "Rosa Quispe" },
  lucia: { id: "u-lucia", email: "lucia@calzados.test", name: "Lucía Torres" },
  kevin: { id: "u-kevin", email: "kevin@reparto.test", name: "Kevin Rojas" },
  jhon: { id: "u-jhon", email: "jhon@reparto.test", name: "Jhon Vega" },
  mario: { id: "u-mario", email: "mario@calzados.test", name: "Mario Díaz" },
  pedro: { id: "u-pedro", email: "pedro@reparto.test", name: "Pedro Soto" },
}
type Who = keyof typeof people
const storeId = randomUUID()
const base = `/api/stores/${storeId}`
const today = dayIn("America/Lima")
const tomorrow = addDays(today, 1)
const keys = { p256dh: `B${"r".repeat(86)}`, auth: "s".repeat(22) }
/** Cada persona tiene un celular por app: el de la tienda y el de gestorIA Reparto. */
const endpointOf = (who: Who, from: "store" | "courier") =>
  `https://fcm.googleapis.com/fcm/send/${who}-${from}`
const couriers = { kevin: "", jhon: "" }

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
      // La app del repartidor es de Android: llama sin origen.
      ...(path.startsWith("/api/courier") ? {} : { origin: WEB }),
      authorization: `Bearer ${await tokenFor(who)}`,
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  return { status: response.status, json: (text ? JSON.parse(text) : {}) as Json }
}

/** El servicio de push de mentira: guarda lo que se le pide enviar y puede fallar a pedido. */
function fakeSender(fail = false) {
  const sent: PushDelivery[] = []
  const sender: PushSender = {
    async send(delivery) {
      if (fail) throw new Error("el servicio de push no responde")
      sent.push(delivery)
      return { gone: false }
    },
  }
  return { sender, sent }
}

/** Pasada la espera con que se juntan los cambios: lo anotado ya se puede avisar. */
const later = () => new Date(Date.now() + SETTLE_MS + 60_000)
const titlesFor = (sent: PushDelivery[], who: Who, from: "store" | "courier") =>
  sent
    .filter((delivery) => delivery.endpoint === endpointOf(who, from))
    .map((delivery) => delivery.message.title)
    .filter((title) => title !== "Listo")
    .sort()

let orderNumber = 0
async function newOrder(courierId: string | null, deliverOn: string, test = false) {
  orderNumber += 1
  const [row] = await db.ownerDb
    .insert(saleOrder)
    .values({
      storeId,
      number: orderNumber,
      state: "to_pay",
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
      deliverOn,
      courierId,
      test,
      createdBy: people.rosa.id,
    })
    .returning({ id: saleOrder.id })
  return row!.id
}

const give = (orderId: string, courierId: string | null, extra: Json = {}) =>
  db.ownerDb
    .update(saleOrder)
    .set({ courierId, ...extra })
    .where(eq(saleOrder.id, orderId))

const outcomes = async () =>
  (await db.ownerDb
    .select({ kind: pushNotice.kind, outcome: pushNotice.outcome })
    .from(pushNotice)) as { kind: string; outcome: string | null }[]

beforeAll(async () => {
  db = await startTestDb()
  const pair = await generateKeyPair("EdDSA", { crv: "Ed25519" })
  privateKey = pair.privateKey
  publicJwk = { ...(await exportJWK(pair.publicKey)), alg: "EdDSA", kid: "k1" }
  app = createApp({
    appDb: db.appDb,
    ownerDb: db.ownerDb,
    account: { url: ACCOUNT, eventsSecret: "", keys: createLocalJWKSet({ keys: [publicJwk] }) },
    webURL: WEB,
    vapidPublicKey: "BPublicaDePrueba",
  })
  for (const who of Object.keys(people) as Who[]) await call(who, "GET", "/api/me")
  await db.ownerDb
    .insert(store)
    .values({ id: storeId, name: "Calzados Rosa", currency: "PEN", createdBy: people.rosa.id })
  await db.ownerDb.insert(storeMember).values([
    { storeId, userId: people.rosa.id, role: "owner" },
    { storeId, userId: people.lucia.id, role: "sales", addedBy: people.rosa.id },
    { storeId, userId: people.mario.id, role: "admin", addedBy: people.rosa.id },
  ])
  const made = await db.ownerDb
    .insert(storeCourier)
    .values([
      { storeId, name: "Kevin R.", phone: "+51911222333", createdBy: people.rosa.id },
      // Jhon ya es de la app (su cuenta enlazada): no pasa por «Mi QR».
      { storeId, name: "Jhon V.", userId: people.jhon.id, createdBy: people.rosa.id },
    ])
    .returning({ id: storeCourier.id, name: storeCourier.name })
  couriers.kevin = made.find((courier) => courier.name === "Kevin R.")!.id
  couriers.jhon = made.find((courier) => courier.name === "Jhon V.")!.id
  // «Mi QR» pide su perfil de repartidor.
  for (const who of ["kevin", "pedro"] as const) {
    const saved = await call(who, "PATCH", "/api/courier/profile", {
      name: people[who].name,
      vehicle: "",
      plate: "",
    })
    expect(saved.status).toBe(200)
  }
})

afterAll(async () => {
  await db?.stop()
})

describe("activar los avisos en la app de Reparto", () => {
  it("cada celular queda de su app, y lo apaga solo quien lo activó", async () => {
    expect((await call("kevin", "GET", "/api/courier/push/key")).json).toEqual({
      publicKey: "BPublicaDePrueba",
    })
    for (const who of ["kevin", "jhon"] as const)
      expect(
        (
          await call(who, "POST", "/api/courier/push/device", {
            endpoint: endpointOf(who, "courier"),
            keys,
          })
        ).status,
      ).toBe(200)
    // Kevin también tiene la app de la tienda en el mismo celular (otro aviso, otra dirección).
    for (const who of ["kevin", "rosa", "lucia"] as const)
      expect(
        (
          await call(who, "POST", "/api/push/device", {
            endpoint: endpointOf(who, "store"),
            keys,
          })
        ).status,
      ).toBe(200)
    const apps = await db.ownerDb.execute(sql`select endpoint, app from push_device order by 1`)
    expect(Object.fromEntries(apps.map((row) => [row.endpoint, row.app]))).toMatchObject({
      [endpointOf("kevin", "courier")]: "courier",
      [endpointOf("kevin", "store")]: "store",
    })
    // Jhon no apaga el celular de Kevin con su dirección.
    expect(
      (
        await call("jhon", "DELETE", "/api/courier/push/device", {
          endpoint: endpointOf("kevin", "courier"),
        })
      ).json,
    ).toEqual({ active: false })
    expect(
      (
        await call("kevin", "POST", "/api/courier/push/device/status", {
          endpoint: endpointOf("kevin", "courier"),
        })
      ).json,
    ).toEqual({ active: true })
  })

  it("sin las claves VAPID no se ofrece y no falla", async () => {
    const bare = createApp({
      appDb: db.appDb,
      ownerDb: db.ownerDb,
      account: { url: ACCOUNT, eventsSecret: "", keys: createLocalJWKSet({ keys: [publicJwk] }) },
      webURL: WEB,
    })
    const headers = {
      authorization: `Bearer ${await tokenFor("kevin")}`,
      "content-type": "application/json",
    }
    // La clave pública es null: la app no pide el permiso del navegador ni ofrece el interruptor.
    const key = await bare.request(`${SERVER}/api/courier/push/key`, { headers })
    expect(await key.json()).toEqual({ publicKey: null })
    // Y si algo intenta activar igual, responde que no está disponible, sin romper.
    const device = await bare.request(`${SERVER}/api/courier/push/device`, {
      method: "POST",
      headers,
      body: JSON.stringify({ endpoint: endpointOf("kevin", "courier"), keys }),
    })
    expect(device.status).toBe(503)
  })
})

/** Él muestra «Mi QR» y Mario (Administrador) lo agrega. */
async function addByQr(who: Who, courierId?: string) {
  const { code } = (await call(who, "POST", "/api/courier/pairing")).json
  return call("mario", "POST", `${base}/couriers/pairing`, { code, courierId })
}

describe("al agregarlo con su QR", () => {
  it("«Te agregó <tienda>» a él y «Kevin se unió» a quien gestiona el equipo, una vez", async () => {
    expect((await addByQr("kevin", couriers.kevin)).status).toBe(201)
    const { sender, sent } = fakeSender()
    await runCourierPushRound(db.ownerDb, sender, later())
    expect(titlesFor(sent, "kevin", "courier")).toEqual(["Te agregó Calzados Rosa"])
    // Rosa (Dueña) lo recibe en su celular de la tienda; Lucía (Ventas) no gestiona el equipo.
    expect(titlesFor(sent, "rosa", "store")).toEqual(["Kevin R. se unió"])
    expect(titlesFor(sent, "lucia", "store")).toEqual([])
    expect(titlesFor(sent, "kevin", "store")).toEqual([])
    const again = fakeSender()
    await runCourierPushRound(db.ownerDb, again.sender, later())
    expect(titlesFor(again.sent, "rosa", "store")).toEqual([])
    expect(titlesFor(again.sent, "kevin", "courier")).toEqual([])
  })

  it("quien lo apagó en «Avisos al celular» no lo recibe; si ya lo sacaron, a él tampoco", async () => {
    await call("rosa", "PATCH", `${base}/notifications`, { kinds: ["pagos"] })
    const added = await addByQr("pedro")
    expect(added.status).toBe(201)
    await call("mario", "DELETE", `${base}/couriers/${added.json.courier.id}`)
    const { sender, sent } = fakeSender()
    await runCourierPushRound(db.ownerDb, sender, later())
    expect(titlesFor(sent, "rosa", "store")).toEqual([])
    expect(sent.some((d) => d.message.title.startsWith("Te agregó"))).toBe(false)
  })
})

describe("al repartidor: lo que le asignan, le cambian o le quitan", () => {
  it("«te asignó 3 entregas para mañana» es un solo aviso, a él y solo a él", async () => {
    const orders = [
      await newOrder(null, tomorrow),
      await newOrder(null, tomorrow),
      await newOrder(null, tomorrow),
    ]
    // Una de prueba no avisa.
    const probe = await newOrder(null, tomorrow, true)
    for (const id of [...orders, probe]) await give(id, couriers.kevin)
    const { sender, sent } = fakeSender()
    // Recién anotado todavía se espera: lo que la tienda asigna de a uno sale junto.
    await runCourierPushRound(db.ownerDb, sender, new Date(Date.now() - 60_000))
    expect(titlesFor(sent, "kevin", "courier")).toEqual([])
    await runCourierPushRound(db.ownerDb, sender, later())
    expect(titlesFor(sent, "kevin", "courier")).toEqual([
      "Calzados Rosa te asignó 3 entregas para mañana",
    ])
    // A Jhon, a la app de la tienda de Kevin y al equipo no les llega.
    expect(titlesFor(sent, "jhon", "courier")).toEqual([])
    expect(titlesFor(sent, "kevin", "store")).toEqual([])
    expect(titlesFor(sent, "rosa", "store")).toEqual([])
    const message = sent.find((d) => d.endpoint === endpointOf("kevin", "courier"))?.message
    expect(message?.href).toBe("/")
    // No lleva la dirección ni el nombre de la clienta.
    expect(JSON.stringify(message)).not.toContain("Carla")
  })

  it("si la ronda corre otra vez no se repite", async () => {
    const { sender, sent } = fakeSender()
    await runCourierPushRound(db.ownerDb, sender, later())
    await runCourierPushRound(db.ownerDb, sender, later())
    expect(sent.filter((d) => d.message.title !== "Listo")).toEqual([])
    expect((await outcomes()).every((row) => row.outcome !== null)).toBe(true)
  })

  it("le quitan una y le cambian otra: cada uno con su aviso; a quien se la dan, el suyo", async () => {
    const [first, second] = (
      await db.ownerDb.select({ id: saleOrder.id }).from(saleOrder).where(eq(saleOrder.test, false))
    ).map((row) => row.id)
    await give(first!, couriers.jhon)
    await give(second!, couriers.kevin, { deliverOn: addDays(today, 2) })
    const { sender, sent } = fakeSender()
    await runCourierPushRound(db.ownerDb, sender, later())
    expect(titlesFor(sent, "kevin", "courier")).toEqual([
      `Calzados Rosa cambió una entrega tuya para ${whenText(addDays(today, 2), today)}`,
      "Calzados Rosa te quitó 1 entrega",
    ])
    expect(titlesFor(sent, "jhon", "courier")).toEqual([
      "Calzados Rosa te asignó 1 entrega para mañana",
    ])
  })

  it("lo que se asigna y se quita antes de avisar no avisa nada", async () => {
    const id = await newOrder(null, today)
    await give(id, couriers.jhon)
    await give(id, couriers.kevin)
    await give(id, null)
    const { sender, sent } = fakeSender()
    await runCourierPushRound(db.ownerDb, sender, later())
    expect(sent.filter((d) => d.message.title !== "Listo")).toEqual([])
  })

  it("si el envío falla, queda anotado en duda y no se repite; lo asignado no se rompe", async () => {
    const id = await newOrder(couriers.kevin, today)
    const failing = fakeSender(true)
    const run = await runCourierPushRound(db.ownerDb, failing.sender, later())
    expect(run.uncertain).toBeGreaterThan(0)
    expect((await outcomes()).some((row) => row.outcome === "in_doubt")).toBe(true)
    // La asignación sigue.
    const [row] = await db.ownerDb
      .select({ courierId: saleOrder.courierId })
      .from(saleOrder)
      .where(eq(saleOrder.id, id))
    expect(row?.courierId).toBe(couriers.kevin)
    const again = fakeSender()
    await runCourierPushRound(db.ownerDb, again.sender, later())
    expect(again.sent.filter((d) => d.message.title !== "Listo")).toEqual([])
  })

  it("quien apagó sus avisos no recibe nada y queda anotado", async () => {
    await call("jhon", "DELETE", "/api/courier/push/device", {
      endpoint: endpointOf("jhon", "courier"),
    })
    const id = await newOrder(couriers.jhon, today)
    expect(id).toBeTruthy()
    const { sender, sent } = fakeSender()
    await runCourierPushRound(db.ownerDb, sender, later())
    expect(sent.filter((d) => d.message.title !== "Listo")).toEqual([])
    expect((await outcomes()).some((row) => row.outcome === "no_device")).toBe(true)
  })

  it("la aplicación no lee ni escribe lo anotado: ningún repartidor ve lo de otro", async () => {
    await expect(db.appDb.execute(sql`select * from push_notice`)).rejects.toThrow()
    await expect(db.appDb.execute(sql`delete from push_notice`)).rejects.toThrow()
  })
})

describe("lo que se avisa de verdad", () => {
  it("lo asignado y quitado antes de avisar, o al revés, no cambia nada", () => {
    expect(netKind(["assigned", "removed"])).toBeNull()
    expect(netKind(["removed", "assigned"])).toBeNull()
    expect(netKind(["assigned", "changed"])).toBe("assigned")
    expect(netKind(["changed", "changed"])).toBe("changed")
    expect(netKind(["removed"])).toBe("removed")
  })

  it("dice hoy, mañana o el día", () => {
    expect(whenText(today, today)).toBe("hoy")
    expect(whenText(tomorrow, today)).toBe("mañana")
    expect(whenText(addDays(today, 3), today)).not.toBe("mañana")
  })
})
it("al cambiar de cuenta, la instalación Android cambia de destinatario", async () => {
  const token = "token-fcm-de-prueba-compartido"
  const person = (who: "kevin" | "jhon") => ({
    userId: people[who].id,
    email: people[who].email,
    name: people[who].name,
  })
  const first = await nativeDevice(db.ownerDb, person("kevin"), token, false)
  expect(first).toBeTruthy()
  expect(await nativeDevice(db.ownerDb, person("kevin"), token, false)).toBe(first)
  const next = await nativeDevice(db.ownerDb, person("jhon"), token, false)
  expect(next).toBeTruthy()
  expect(next).not.toBe(first)
  await nativeDevice(db.appDb, person("kevin"), token, true)
  const rows = await db.ownerDb.execute(
    sql`select user_id,id from push_device where fcm_token=${token}`,
  )
  expect(Array.from(rows)).toEqual([{ user_id: people.jhon.id, id: next }])
})

const mario = { userId: people.mario.id, email: people.mario.email, name: people.mario.name }
const tokensOf = async (userId: string) =>
  Array.from(
    await db.ownerDb.execute(sql`select fcm_token from push_device where user_id=${userId}`),
  ).map((row) => row.fcm_token)

describe("el tope de celulares Android", () => {
  const token = (n: number) => `token-fcm-inventado-${String(n).padStart(3, "0")}`

  it("con más que el tope se olvidan los más antiguos; el que se vuelve a anotar se queda", async () => {
    for (let n = 0; n < DEVICES_PER_PERSON; n++)
      await nativeDevice(db.ownerDb, mario, token(n), false)
    // El primero se usa otra vez: ahora el más antiguo es el segundo.
    await nativeDevice(db.ownerDb, mario, token(0), false)
    await nativeDevice(db.ownerDb, mario, token(DEVICES_PER_PERSON), false)
    const kept = await tokensOf(mario.userId)
    expect(kept).toHaveLength(DEVICES_PER_PERSON)
    expect(kept).toContain(token(0))
    expect(kept).toContain(token(DEVICES_PER_PERSON))
    expect(kept).not.toContain(token(1))
  })

  it("muchas altas a la vez no pasan el tope", async () => {
    await Promise.all(
      Array.from({ length: DEVICES_PER_PERSON + 5 }, (_, n) =>
        nativeDevice(db.ownerDb, mario, token(100 + n), false),
      ),
    )
    expect(await tokensOf(mario.userId)).toHaveLength(DEVICES_PER_PERSON)
  })

  it("las altas tienen tope de intentos; darse de baja, no", async () => {
    const android = createApp({
      appDb: db.appDb,
      ownerDb: db.ownerDb,
      account: { url: ACCOUNT, eventsSecret: "", keys: createLocalJWKSet({ keys: [publicJwk] }) },
      webURL: WEB,
      firebaseEnabled: true,
    })
    const device = async (method: "POST" | "DELETE") =>
      (
        await android.request(`${SERVER}/api/courier/native-device`, {
          method,
          headers: {
            authorization: `Bearer ${await tokenFor("pedro")}`,
            "content-type": "application/json",
          },
          body: JSON.stringify({ token: token(200) }),
        })
      ).status
    for (let n = 0; n < NATIVE_DEVICE_TRIES; n++) expect(await device("POST")).toBe(200)
    expect(await device("POST")).toBe(429)
    expect(await device("DELETE")).toBe(200)
    expect(await tokensOf(people.pedro.id)).not.toContain(token(200))
  })
})
