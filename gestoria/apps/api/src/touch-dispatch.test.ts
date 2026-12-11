/**
 * Despachos táctil (lienzo de Despachos, decisiones 1, 2, 10, 11, 19, 20 y 21), contra una base real
 * y un token firmado como el de la cuenta:
 * - el día y su semana con los filtros de Pedidos (Repartidor, Cobro, Zona y la etapa), contados en
 *   el servidor con las mismas definiciones, y el paso y el cobro de cada entrega iguales a los de
 *   la lista de Pedidos;
 * - «La ruta de Kevin»: sus paradas y lo que cobra en la puerta;
 * - el cupo por franja avisa y no prohíbe;
 * - el feriado: Sofi no lo ofrece y lo anotado antes queda en «Te toca» con el día siguiente;
 * - «Kevin no viene hoy»: propone sin mover nada, «Hacerlo así» mueve lo visto, nada a un feriado;
 * - quien dejó el equipo no sale ni se le propone nada;
 * - lo que Ventas y Sofi no pueden.
 */
import { randomUUID } from "node:crypto"
import { courierAbsence, store, storeCourier, storeHoliday, storeMember } from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { SOFI_ACTOR, withAgent } from "./agent.js"
import { createApp } from "./app.js"
import { usualCourierIn } from "./automations.js"
import { arrivalDay } from "./delivery.js"
import { deliveryConfigIn, placeFacts } from "./delivery-facts.js"
import { addDays, dayIn } from "./time.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const SERVER = "https://servidor.gestoria.test"
const ZONE = "America/Lima"

let db: TestDb
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"]
let app: ReturnType<typeof createApp>

const people = {
  rosa: { id: "u-rosa", email: "rosa@calzados.test", name: "Rosa Quispe" },
  lucia: { id: "u-lucia", email: "lucia@calzados.test", name: "Lucía Torres" },
  // Repartió con la tienda y dejó el equipo.
  luis: { id: "u-luis", email: "luis@calzados.test", name: "Luis Paredes" },
}
type Who = keyof typeof people
const storeId = randomUUID()
const base = `/api/stores/${storeId}`
const today = dayIn(ZONE)
const tomorrow = addDays(today, 1)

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

const ids = { yape: "", efectivo: "", reparto: "", t38: "", kevin: "", jhon: "" }
const MORNING = { start: 600, end: 780 }
const AFTERNOON = { start: 840, end: 1080 }
const orders = { a: "", b: "", c: "", d: "", e: "" }

const order = (over: Json = {}) => ({
  customerName: "Ana Ríos",
  customerPhone: "+51 987 654 321",
  channel: "whatsapp",
  address: "Av. Larco 345",
  lines: [{ variantId: ids.t38, quantity: 1 }],
  deliveryMethodId: ids.reparto,
  paymentMethodId: ids.efectivo,
  zone: "Cerca",
  deliverOn: today,
  ...over,
})

/** Arma un pedido y lo deja en su franja, con su repartidor (o sin él). */
async function make(over: Json, slot: typeof MORNING | null, courierId: string | null) {
  const made = await call("lucia", "POST", `${base}/orders`, order(over))
  expect(made.status, JSON.stringify(made.json)).toBe(201)
  const id = made.json.order.id as string
  if (slot || courierId) {
    const moved = await call("lucia", "POST", `${base}/orders/${id}/reschedule`, {
      deliverOn: over.deliverOn ?? today,
      slot,
      ...(courierId ? { courier: { courierId } } : {}),
    })
    expect(moved.status, JSON.stringify(moved.json)).toBe(200)
  }
  return id
}

const board = async (query = "", who: Who = "lucia") => {
  const got = await call(who, "GET", `${base}/dispatch${query ? `?${query}` : ""}`)
  expect(got.status, JSON.stringify(got.json)).toBe(200)
  return got.json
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
  })
  for (const who of Object.keys(people) as Who[]) await call(who, "GET", "/api/me")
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
  // La propuesta por cercanía desde Gamarra: cuatro zonas (Cerca, Media, Lejos, Muy lejos) y dos
  // franjas (10–13 y 14–18 h).
  const template = await call("rosa", "POST", `${base}/delivery/proposal/confirm`, {
    point: [-77.015, -12.0655],
    prices: [1000, 1200, 1500, 1800],
  })
  expect(template.status, JSON.stringify(template.json)).toBe(200)
  ids.reparto = template.json.method.id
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
    quantity: 50,
  })
  const courier = async (name: string) => {
    const added = await call("rosa", "POST", `${base}/couriers`, {
      name,
      phone: null,
      payCents: null,
      failedTripPaid: true,
    })
    expect(added.status, JSON.stringify(added.json)).toBe(201)
    expect(added.json.courier.perSlot).toBeNull()
    return added.json.courier.id as string
  }
  ids.kevin = await courier("Kevin")
  ids.jhon = await courier("Jhon")
  orders.a = await make({ customerName: "Lorena Díaz" }, MORNING, ids.kevin)
  orders.b = await make({ customerName: "Pamela Quiroz", zone: "Media" }, AFTERNOON, ids.kevin)
  // Por Yape y sin pagar: sale en su día con su etapa, para verlo venir.
  orders.c = await make(
    { customerName: "Fátima Rojas", zone: "Lejos", paymentMethodId: ids.yape },
    null,
    null,
  )
  orders.d = await make({ customerName: "Mónica Salas", zone: "Muy lejos" }, MORNING, ids.jhon)
}, 180_000)

afterAll(async () => {
  await db?.stop()
})

describe("el día y la semana, con los filtros de Pedidos", () => {
  it("cada entrega con el paso y el cobro de la lista de Pedidos", async () => {
    const view = await board()
    expect(view.view).toBe("day")
    expect(view.days).toHaveLength(21)
    const mine = (view.deliveries as Json[]).filter((d) =>
      Object.values(orders).includes(d.id as string),
    )
    expect(mine.map((d) => d.customerName).sort()).toEqual([
      "Fátima Rojas",
      "Lorena Díaz",
      "Mónica Salas",
      "Pamela Quiroz",
    ])
    const list = (await call("lucia", "GET", `${base}/orders?view=all`)).json.orders as Json[]
    for (const d of mine) {
      const row = list.find((o) => o.id === d.id)
      expect([d.step, d.charge]).toEqual([row?.step, row?.charge])
    }
    const fatima = mine.find((d) => d.customerName === "Fátima Rojas")
    expect(fatima).toMatchObject({ step: "to_pay", charge: "due", courierId: null })
    // Lo que sigue solo viene del servidor: quién lo mueve y cuándo.
    expect(fatima?.next).toMatchObject({ actor: "customer" })
    expect(mine.find((d) => d.customerName === "Lorena Díaz")).toMatchObject({
      deliveryZone: "Cerca",
      courierName: "Kevin",
      slot: { label: "10–13 h" },
      item: { productName: "Zapatilla urbana", variantName: "38", more: 0 },
    })
    // La tira: lo que hay en cada etapa suma todas las del día.
    const steps = Object.values(view.steps as Record<string, number>).reduce((a, b) => a + b, 0)
    expect(steps).toBe((view.deliveries as Json[]).length)
    const rep = Object.fromEntries((view.facets.courier as Json[]).map((o) => [o.value, o.count]))
    expect(rep).toMatchObject({ [ids.kevin]: 2, [ids.jhon]: 1, none: 1 })
    expect((view.facets.courier as Json[]).find((o) => o.value === ids.kevin)?.label).toBe("Kevin")
    expect((view.facets.zone as Json[]).map((o) => o.value)).toEqual([
      "Cerca",
      "Lejos",
      "Media",
      "Muy lejos",
    ])
    expect(view.route).toBeNull()
  })

  it("la etapa filtra lo que se ve y la tira sigue contando todas", async () => {
    const view = await board("step=to_pay")
    expect((view.deliveries as Json[]).map((d) => d.customerName)).toEqual(["Fátima Rojas"])
    expect(view.steps.to_pay).toBe(1)
    expect(view.steps.preparing).toBe(3)
    const zone = await board("zone=Media")
    expect((zone.deliveries as Json[]).map((d) => d.customerName)).toEqual(["Pamela Quiroz"])
    // Cada opción de la zona dice cuántas verías al elegirla, con lo demás puesto.
    expect((zone.facets.zone as Json[]).find((o) => o.value === "Muy lejos")?.count).toBe(1)
    expect((await call("lucia", "GET", `${base}/dispatch?step=otra`)).status).toBe(400)
  })

  it("«La ruta de Kevin»: sus paradas en orden y lo que cobra en la puerta", async () => {
    const view = await board(`courier=${ids.kevin}&charge=on_delivery`)
    const kevin = view.deliveries as Json[]
    expect(kevin.map((d) => d.customerName)).toEqual(["Lorena Díaz", "Pamela Quiroz"])
    expect(view.route).toMatchObject({
      courierId: ids.kevin,
      name: "Kevin",
      stops: 2,
      doorCents: kevin.reduce((sum, d) => sum + d.balance.dueCents, 0),
    })
    expect(view.route.doorCents).toBeGreaterThan(0)
    // En la semana no hay ruta: es de un día.
    expect((await board(`courier=${ids.kevin}&view=week`)).route).toBeNull()
  })

  it("la semana: de lunes a domingo, cada entrega con su día", async () => {
    await make({ customerName: "Rosario Inga", deliverOn: tomorrow }, AFTERNOON, ids.jhon)
    const week = await board(`view=week&day=${today}`)
    expect(week.view).toBe("week")
    expect(addDays(week.from, 6)).toBe(week.to)
    expect(week.from <= today && today <= week.to).toBe(true)
    const rosario = (week.deliveries as Json[]).find((d) => d.customerName === "Rosario Inga")
    if (tomorrow <= week.to) expect(rosario?.day).toBe(tomorrow)
    expect((week.deliveries as Json[]).every((d) => d.day >= week.from && d.day <= week.to)).toBe(
      true,
    )
  })
})

describe("el cupo por franja avisa, no prohíbe", () => {
  it("lo cambia quien gestiona el equipo; Ventas no", async () => {
    const no = await call("lucia", "PATCH", `${base}/couriers/${ids.kevin}`, { perSlot: 2 })
    expect(no.status).toBe(403)
    const bad = await call("rosa", "PATCH", `${base}/couriers/${ids.kevin}`, { perSlot: 0 })
    expect(bad.status).toBe(400)
    const yes = await call("rosa", "PATCH", `${base}/couriers/${ids.kevin}`, { perSlot: 1 })
    expect(yes.json.courier.perSlot).toBe(1)
    // Cambiar otra cosa no le quita el cupo.
    const phone = await call("rosa", "PATCH", `${base}/couriers/${ids.kevin}`, {
      phone: "+51955101202",
    })
    expect(phone.json.courier.perSlot).toBe(1)
  })

  it("«Pasar a…» dice cuánto lleva cada uno; la franja llena solo con todos en su cupo", async () => {
    const place = await call(
      "lucia",
      "GET",
      `${base}/dispatch/availability?day=${today}&slot=600-780`,
    )
    const kevin = (place.json.couriers as Json[]).find((c) => c.id === ids.kevin)
    const jhon = (place.json.couriers as Json[]).find((c) => c.id === ids.jhon)
    expect(kevin).toMatchObject({ load: 1, perSlot: 1, full: true, absent: false })
    expect(jhon).toMatchObject({ load: 1, perSlot: null, full: false })
    expect(place.json.holiday).toBeNull()
    // Jhon sin cupo: no se sabe cuántos lugares quedan, y nada dice «Llena».
    expect((await board()).places[`${today}/600-780`]).toEqual({ free: null, full: false })
    await call("rosa", "PATCH", `${base}/couriers/${ids.jhon}`, { perSlot: 1 })
    expect((await board()).places[`${today}/600-780`]).toEqual({ free: 0, full: true })
    expect((await board()).places[`${today}/840-1080`]).toEqual({ free: 1, full: false })
    // Llena avisa: igual se le puede dar una más.
    orders.e = await make({ customerName: "Teresa Huertas" }, MORNING, ids.kevin)
    const after = await call(
      "lucia",
      "GET",
      `${base}/dispatch/availability?day=${today}&slot=600-780`,
    )
    expect((after.json.couriers as Json[]).find((c) => c.id === ids.kevin)?.load).toBe(2)
    // El pedido que se mueve no cuenta en lo que ya lleva.
    const without = await call(
      "lucia",
      "GET",
      `${base}/dispatch/availability?day=${today}&slot=600-780&order=${orders.e}`,
    )
    expect((without.json.couriers as Json[]).find((c) => c.id === ids.kevin)?.load).toBe(1)
    // Lo de todo el día («Elegir repartidor» en la Bandeja): con o sin franja, sin el que se mueve.
    const kevinDay = async (query = "") =>
      (
        (await call("lucia", "GET", `${base}/dispatch/availability?day=${today}${query}`)).json
          .couriers as Json[]
      ).find((c) => c.id === ids.kevin)!
    const whole = await kevinDay()
    expect(whole.dayLoad).toBeGreaterThanOrEqual(2)
    expect((await kevinDay(`&order=${orders.e}`)).dayLoad).toBe(whole.dayLoad - 1)
    expect((await kevinDay("&slot=600-780")).dayLoad).toBe(whole.dayLoad)
  })

  it("gestorIA no le asigna a quien ya tiene su cupo en esa franja", async () => {
    const chosen = await usualCourierIn(
      db.ownerDb,
      storeId,
      {
        id: randomUUID(),
        deliveryZone: "Cerca",
        deliverOn: today,
        slotStart: AFTERNOON.start,
        slotEnd: AFTERNOON.end,
      },
      new Date(),
      { freest: true },
    )
    // Kevin ya lleva una a la tarde (su cupo es 1): queda Jhon.
    expect(chosen?.id).toBe(ids.jhon)
  })
})

describe("el feriado", () => {
  const holiday = addDays(today, 2)
  const after = addDays(today, 3)

  it("lo marca quien cambia la configuración, una vez por día", async () => {
    const no = await call("lucia", "POST", `${base}/delivery/holidays`, {
      day: holiday,
      name: "Feriado",
    })
    expect(no.status).toBe(403)
    const past = await call("rosa", "POST", `${base}/delivery/holidays`, {
      day: addDays(today, -1),
      name: "Ayer",
    })
    expect(past.status).toBe(400)
    const yes = await call("rosa", "POST", `${base}/delivery/holidays`, {
      day: holiday,
      name: "Inmaculada Concepción",
    })
    expect(yes.status).toBe(201)
    expect(yes.json.holidays).toEqual([{ day: holiday, name: "Inmaculada Concepción" }])
    const again = await call("rosa", "POST", `${base}/delivery/holidays`, {
      day: holiday,
      name: "Otro",
    })
    expect(again.status).toBe(409)
    // Un día que no existe no llega a la base.
    const odd = await call("rosa", "POST", `${base}/delivery/holidays`, {
      day: "2027-02-30",
      name: "No",
    })
    expect(odd.status).toBe(400)
    expect((await call("rosa", "DELETE", `${base}/delivery/holidays/2027-02-30`)).status).toBe(404)
    expect((await call("lucia", "GET", `${base}/dispatch?day=2027-02-30`)).status).toBe(400)
    const setup = await call("lucia", "GET", `${base}/delivery`)
    expect(setup.json.holidays).toEqual([{ day: holiday, name: "Inmaculada Concepción" }])
  })

  it("Sofi no ofrece ese día: el que dice es el siguiente que reparte", async () => {
    const now = new Date()
    const plain = arrivalDay({ lead: "tomorrow", cutoff: null, weekdays: [] }, ZONE, now)
    expect(plain).toBe(tomorrow)
    const closed = new Map([
      [tomorrow, "Uno"],
      [addDays(today, 2), "Dos"],
    ])
    expect(arrivalDay({ lead: "tomorrow", cutoff: null, weekdays: [] }, ZONE, now, closed)).toBe(
      addDays(today, 3),
    )
    // Sofi lee los feriados de la tienda (y nada más): la mañana siguiente al feriado.
    await call("rosa", "POST", `${base}/delivery/holidays`, {
      day: tomorrow,
      name: "Día de la tienda",
    })
    const sofi = await withAgent(db.appDb, SOFI_ACTOR, storeId, async (tx) =>
      placeFacts(await deliveryConfigIn(tx, storeId, now), { words: "Miraflores" }),
    )
    expect(sofi.reach[0]?.day).not.toBe(tomorrow)
    expect(sofi.reach[0]?.day).not.toBe(holiday)
    await call("rosa", "DELETE", `${base}/delivery/holidays/${tomorrow}`)
  })

  it("lo anotado antes queda en «Te toca» con el día siguiente ya propuesto", async () => {
    const carolina = await make(
      { customerName: "Carolina Ugarte", deliverOn: holiday },
      MORNING,
      ids.kevin,
    )
    const view = await board(`day=${holiday}`, "rosa")
    const row = (view.deliveries as Json[]).find((d) => d.id === carolina)
    expect(row?.holiday).toBe("Inmaculada Concepción")
    expect(row?.toDo).toMatchObject({ kind: "holiday", deliverOn: holiday, openDay: after })
    expect(view.days.find((d: Json) => d.day === holiday)?.holiday).toBe("Inmaculada Concepción")
    const detail = await call("rosa", "GET", `${base}/orders/${carolina}`)
    expect(detail.json.order.toDo).toMatchObject({ kind: "holiday", openDay: after })
    // «Lo que falta» no promete que gestorIA lo prepara ese día: lo pasa una persona.
    expect((detail.json.order.missing as Json[]).find((m) => m.step === "preparing")).toMatchObject(
      { actor: "person", text: expect.stringContaining("feriado") },
    )
    // Quitarlo: vuelve a repartir y deja de tocar.
    await call("rosa", "DELETE", `${base}/delivery/holidays/${holiday}`)
    const back = await call("rosa", "GET", `${base}/orders/${carolina}`)
    expect(back.json.order.toDo?.kind ?? null).not.toBe("holiday")
    await call("rosa", "POST", `${base}/delivery/holidays`, {
      day: holiday,
      name: "Inmaculada Concepción",
    })
  })

  it("Sofi no marca feriados ni dice que un repartidor no viene", async () => {
    await expect(
      withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
        tx
          .insert(storeHoliday)
          .values({ storeId, day: addDays(today, 9), name: "Sofi", createdBy: SOFI_ACTOR }),
      ),
    ).rejects.toThrow()
    await expect(
      withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
        tx
          .insert(courierAbsence)
          .values({ storeId, courierId: ids.kevin, day: today, createdBy: SOFI_ACTOR }),
      ),
    ).rejects.toThrow()
  })
})

describe("«Kevin no viene hoy»", () => {
  let plan: Json = {}

  it("gestorIA propone y no mueve nada: lo que cabe a otro hoy, lo demás al día siguiente", async () => {
    // Mañana es feriado: lo que no cabe hoy pasa al siguiente que reparte.
    await call("rosa", "POST", `${base}/delivery/holidays`, {
      day: tomorrow,
      name: "Día de la tienda",
    })
    const got = await call("lucia", "GET", `${base}/dispatch/absence/${ids.kevin}`)
    expect(got.status, JSON.stringify(got.json)).toBe(200)
    plan = got.json
    expect(plan).toMatchObject({ courier: { name: "Kevin" }, absent: false, day: today })
    const moves = plan.moves as Json[]
    expect(moves.map((m) => m.customerName).sort()).toEqual([
      "Lorena Díaz",
      "Pamela Quiroz",
      "Teresa Huertas",
    ])
    // A la tarde Jhon tiene lugar; a la mañana está lleno.
    expect(moves.find((m) => m.customerName === "Pamela Quiroz")?.to).toMatchObject({
      day: today,
      courierId: ids.jhon,
    })
    for (const name of ["Lorena Díaz", "Teresa Huertas"])
      expect(moves.find((m) => m.customerName === name)?.to.day).toBe(plan.nextDay)
    expect(plan.nextDay).not.toBe(tomorrow)
    expect(String(plan.notice)).toContain("ahora sale")
    // Nada se movió todavía.
    const still = (await board(`courier=${ids.kevin}`)).deliveries as Json[]
    expect(still.map((d) => d.customerName).sort()).toEqual([
      "Lorena Díaz",
      "Pamela Quiroz",
      "Teresa Huertas",
    ])
  })

  it("no confirma lo que cambió desde que se vio, ni pasa nada a un feriado", async () => {
    const moves = (plan.moves as Json[]).map((m) => ({
      orderId: m.orderId,
      deliverOn: m.to.day,
      courierId: m.to.courierId,
    }))
    const stale = await call("lucia", "POST", `${base}/dispatch/absence`, {
      courierId: ids.kevin,
      moves: moves.slice(1),
    })
    expect(stale.status).toBe(409)
    expect(stale.json.error.code).toBe("STALE")
    const holiday = await call("lucia", "POST", `${base}/dispatch/absence`, {
      courierId: ids.kevin,
      moves: moves.map((m) => ({ ...m, deliverOn: tomorrow })),
    })
    expect(holiday.status).toBe(409)
    expect(holiday.json.error.code).toBe("HOLIDAY")
    const himself = await call("lucia", "POST", `${base}/dispatch/absence`, {
      courierId: ids.kevin,
      moves: moves.map((m) => ({ ...m, deliverOn: today, courierId: ids.kevin })),
    })
    expect(himself.status).toBe(409)
    // Nada quedó a medias.
    expect((await board(`courier=${ids.kevin}`)).deliveries).toHaveLength(3)
  })

  it("«Hacerlo así» (Ventas también): mueve lo visto, con su porqué y el aviso de Sofi", async () => {
    const moves = (plan.moves as Json[]).map((m) => ({
      orderId: m.orderId,
      deliverOn: m.to.day,
      courierId: m.to.courierId,
    }))
    const done = await call("lucia", "POST", `${base}/dispatch/absence`, {
      courierId: ids.kevin,
      notify: true,
      moves,
    })
    expect(done.status, JSON.stringify(done.json)).toBe(200)
    expect(done.json).toEqual({ moved: 3, otherDay: 2 })
    const view = await board()
    expect((view.couriers as Json[]).find((c) => c.id === ids.kevin)?.absent).toEqual([today])
    expect((view.deliveries as Json[]).some((d) => d.courierId === ids.kevin)).toBe(false)
    const lorena = await call("rosa", "GET", `${base}/orders/${orders.a}`)
    expect(lorena.json.order.deliverOn).toBe(plan.nextDay)
    const events = lorena.json.order.events as Json[]
    expect(events.findLast((e) => e.action === "rescheduled")?.detail.why).toBe(
      "Kevin no viene hoy",
    )
    expect(events.some((e) => e.action === "notice" && e.detail.kind === "rescheduled")).toBe(true)
    // A la que sigue hoy con Jhon no se le escribe: su día no cambió.
    const pamela = await call("rosa", "GET", `${base}/orders/${orders.b}`)
    expect(
      (pamela.json.order.events as Json[]).some(
        (e) => e.action === "notice" && e.detail.kind === "rescheduled",
      ),
    ).toBe(false)
    const again = await call("lucia", "POST", `${base}/dispatch/absence`, {
      courierId: ids.kevin,
      moves: [],
    })
    expect(again.status).toBe(409)
  })

  it("ese día gestorIA no le da nada; «Sí vino» lo quita", async () => {
    await call("rosa", "PATCH", `${base}/couriers/${ids.kevin}`, { perSlot: null })
    const order = {
      id: randomUUID(),
      deliveryZone: "Lejos",
      deliverOn: today,
      slotStart: AFTERNOON.start,
      slotEnd: AFTERNOON.end,
    }
    const absent = await usualCourierIn(db.ownerDb, storeId, order, new Date(), { freest: true })
    expect(absent?.id).not.toBe(ids.kevin)
    await call("lucia", "DELETE", `${base}/dispatch/absence/${ids.kevin}`)
    expect((await board()).couriers.find((c: Json) => c.id === ids.kevin)?.absent).toEqual([])
    // Un feriado, nadie.
    expect(
      await usualCourierIn(db.ownerDb, storeId, { ...order, deliverOn: tomorrow }, new Date(), {
        freest: true,
      }),
    ).toBeNull()
  })
})

describe("quien dejó el equipo", () => {
  it("no sale en Despachos ni gestorIA le propone nada", async () => {
    const [luis] = await db.ownerDb
      .insert(storeCourier)
      .values({ storeId, name: "Luis", userId: "u-luis", createdBy: "u-rosa" })
      .returning({ id: storeCourier.id })
    const view = await board()
    expect((view.couriers as Json[]).some((c) => c.id === luis?.id)).toBe(false)
    const order = {
      id: randomUUID(),
      deliveryZone: "Lejos",
      deliverOn: today,
      slotStart: AFTERNOON.start,
      slotEnd: AFTERNOON.end,
    }
    const usual = await usualCourierIn(db.ownerDb, storeId, order, new Date(), { freest: true })
    expect(usual?.id).not.toBe(luis?.id)
  })
})
