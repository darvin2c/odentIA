/**
 * Las campañas de Argos contra una base real: el plan con pedidos y datos de verdad, la vuelta
 * (encargos, el primer mensaje escrito sin enviar con su plantilla y su costo, el tope, el
 * presupuesto, el permiso, el horario, lo que vence y la baja que cierra), que nunca se le escribe a
 * quien no aceptó, la venta a 7 días, quién ve y decide qué (Ventas no ve Argos ni costos, soporte
 * solo mira, otra tienda no ve) y las reglas de la base (Sofi no escribe encargos; una persona solo
 * decide, a su nombre).
 */
import { randomUUID } from "node:crypto"
import {
  argosBrief,
  argosSettings,
  conversation,
  conversationMessage,
  customerConsent,
  customerFact,
  type Db,
  metaRate,
  orderEvent,
  productLink,
  saleOrder,
  store,
  storeAgent,
  storeMember,
  storeSupportAccess,
  withPerson,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { and, eq, sql } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { ARGOS_ACTOR, SOFI_ACTOR, withAgent } from "../agent.js"
import { createApp } from "../app.js"
import { addReceiptIn, createOrderIn, orderInput } from "../orders.js"
import { runArgos } from "./argos.js"
import { runCampaignsIn } from "./campaigns-loop.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const SERVER = "https://servidor.gestoria.test"
const HOUR = 3_600_000
const DAY = 24 * HOUR
const RATE = 233_900
/** La tarifa de utilidad: la del carrito, un aviso de su pedido. */
const UTILITY = 99_800
const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

let db: TestDb
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"]
let app: ReturnType<typeof createApp>

const people = {
  rosa: { id: "u-rosa", email: "rosa@calzados.test", name: "Rosa Quispe" },
  mario: { id: "u-mario", email: "mario@calzados.test", name: "Mario Díaz" },
  lucia: { id: "u-lucia", email: "lucia@calzados.test", name: "Lucía Torres" },
  ajena: { id: "u-ajena", email: "ajena@otra.test", name: "Ajena" },
  soporte: {
    id: "u-soporte",
    email: "soporte@gestoria.test",
    name: "Ana de Soporte",
    staffVerified: true,
  },
}
type Who = keyof typeof people
const storeId = randomUUID()
const otherStore = randomUUID()
const base = `/api/stores/${storeId}`

// biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
type Json = Record<string, any>

async function tokenFor(who: Who) {
  const p = people[who] as { id: string; email: string; name: string; staffVerified?: boolean }
  const iat = Math.floor(Date.now() / 1000)
  return new SignJWT({
    email: p.email,
    emailVerified: true,
    name: p.name,
    image: null,
    ...(p.staffVerified ? { staffVerified: true } : {}),
  })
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
  const json = (response.headers.get("content-type") ?? "").includes("json") && text
  return { status: response.status, json: (json ? JSON.parse(text) : {}) as Json }
}

const ids = { yape: "", reparto: "", z37: "", z38: "", limpiador: "", zapatilla: "" }

/** La vuelta de las campañas de la tienda, como la corre Argos. */
const runLoop = (now = new Date()) =>
  withAgent(db.appDb, ARGOS_ACTOR, storeId, (tx) => runCampaignsIn(tx, storeId, now))

/** Las reglas que pone una persona, desde la API. */
const rules = (over: Json = {}, who: Who = "rosa") =>
  call(who, "PATCH", `${base}/argos/rules`, {
    weekCap: 1,
    monthCap: 4,
    metaBudgetCents: 3000,
    fromHour: 0,
    untilHour: 24,
    days: [1, 2, 3, 4, 5, 6, 7],
    ...over,
  })

/**
 * Una clienta que escribió por WhatsApp hace `lastHours` horas y tiene un carrito de Sofi sin
 * pagar de hace `cartHours` horas; su permiso, como lo anota Sofi con lo que dijo ella.
 */
async function withCart(
  name: string,
  options: { consent?: "si" | "no" | "baja" | null; lastHours?: number; cartHours?: number } = {},
) {
  const lastHours = options.lastHours ?? 30
  const [conv] = await db.ownerDb
    .insert(conversation)
    .values({
      storeId,
      channel: "whatsapp",
      customerName: name,
      createdBy: "canal",
      lastCustomerAt: new Date(Date.now() - lastHours * HOUR),
    })
    .returning({ id: conversation.id })
  const conversationId = conv!.id
  const [said] = await db.ownerDb
    .insert(conversationMessage)
    .values({
      storeId,
      conversationId,
      author: "cliente",
      text: "Sí, avísame de las novedades",
      actorUserId: "canal",
      createdAt: new Date(Date.now() - lastHours * HOUR),
    })
    .returning({ id: conversationMessage.id })
  const order = await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
    createOrderIn(
      tx,
      storeId,
      SOFI_ACTOR,
      orderInput.parse({
        customerName: name,
        channel: "whatsapp",
        address: "Av. Primavera 123, Surco",
        lines: [{ variantId: ids.z37, quantity: 1 }],
        deliveryMethodId: ids.reparto,
        paymentMethodId: ids.yape,
      }),
      { conversationId },
    ),
  )
  await db.ownerDb
    .update(saleOrder)
    .set({ createdAt: new Date(Date.now() - (options.cartHours ?? 4) * HOUR) })
    .where(eq(saleOrder.id, order.id))
  const consent = options.consent === undefined ? "si" : options.consent
  if (consent)
    await db.ownerDb.insert(customerConsent).values({
      storeId,
      customerId: order.customerId,
      conversationId,
      channel: "whatsapp",
      state: consent,
      messageId: said!.id,
      quote: "Sí, avísame de las novedades",
      actorUserId: SOFI_ACTOR,
      createdAt: new Date(Date.now() - lastHours * HOUR),
    })
  return {
    conversationId,
    orderId: order.id,
    customerId: order.customerId!,
    total: order.totalCents,
  }
}

const briefsOf = (customerId: string) =>
  db.ownerDb.select().from(argosBrief).where(eq(argosBrief.customerId, customerId))
const messagesOf = (conversationId: string) =>
  db.ownerDb
    .select()
    .from(conversationMessage)
    .where(
      and(
        eq(conversationMessage.conversationId, conversationId),
        eq(conversationMessage.author, "sofi"),
      ),
    )
const view = async (who: Who = "rosa") => call(who, "GET", `${base}/argos`)
const planOf = (json: Json, action: string) =>
  (json.plan as Json[]).find((c) => c.action === action) as Json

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
  await db.ownerDb.insert(store).values([
    { id: storeId, name: "Calzados Rosa", currency: "PEN", country: "PE", createdBy: "u-rosa" },
    { id: otherStore, name: "Otra tienda", currency: "PEN", createdBy: "u-ajena" },
  ])
  await db.ownerDb.insert(storeMember).values([
    { storeId, userId: "u-rosa", role: "owner" },
    { storeId, userId: "u-mario", role: "admin", addedBy: "u-rosa" },
    { storeId, userId: "u-lucia", role: "sales", addedBy: "u-rosa" },
    { storeId: otherStore, userId: "u-ajena", role: "owner" },
  ])
  await db.ownerDb.insert(storeAgent).values({ storeId, enabled: true, updatedBy: "u-rosa" })
  const at = new Date()
  await db.ownerDb.insert(storeSupportAccess).values({
    storeId,
    staffUserId: "u-soporte",
    staffName: "Ana de Soporte",
    minutes: 30,
    reason: "Revisar Argos",
    state: "accepted",
    requestExpiresAt: new Date(at.getTime() + HOUR),
    answeredAt: at,
    answeredBy: "u-rosa",
    expiresAt: new Date(at.getTime() + HOUR),
  })
  ids.yape = (
    await call("rosa", "POST", `${base}/payment-methods`, {
      name: "Yape",
      typeCode: "68",
      collection: "comprobante",
    })
  ).json.method.id
  ids.reparto = (
    await call("rosa", "POST", `${base}/delivery-methods`, {
      name: "Agencia Shalom",
      type: "ParcelService",
      cost: "fijo",
      priceCents: 1000,
    })
  ).json.method.id
  const zapatilla = await call("rosa", "POST", `${base}/products`, {
    name: "Zapatilla urbana",
    category: "Zapatillas",
    listPriceCents: 12900,
    minPriceCents: 11900,
    options: [
      { name: "Color", values: ["blanca"] },
      { name: "Talla", values: ["37", "38"] },
    ],
  })
  const limpiador = await call("rosa", "POST", `${base}/products`, {
    name: "Limpiador de zapatillas",
    category: "Cuidado",
    listPriceCents: 1900,
  })
  ids.zapatilla = zapatilla.json.product.id
  ids.limpiador = limpiador.json.product.id
  const variants = [
    ...(await call("rosa", "GET", `${base}/products/${ids.zapatilla}`)).json.product.variants,
    ...(await call("rosa", "GET", `${base}/products/${ids.limpiador}`)).json.product.variants,
  ] as Json[]
  ids.z37 = variants.find((v) => v.optionValues.at(-1) === "37")!.id
  ids.z38 = variants.find((v) => v.optionValues.at(-1) === "38")!.id
  const limpiadorVariant = variants.find((v) => v.optionValues.length === 0)!.id as string
  for (const variantId of [ids.z37, ids.z38, limpiadorVariant])
    await call("rosa", "POST", `${base}/variants/${variantId}/movements`, {
      kind: "entrada",
      quantity: 30,
    })
  // El catálogo es de antes: nada es «nuevo» (eso lo prueba el banco puro).
  await db.ownerDb.execute(
    sql`update product set created_at = now() - interval '30 days' where store_id = ${storeId}`,
  )
  // Sofi escribe a toda hora en estas pruebas; el horario se prueba aparte.
  expect((await rules()).status).toBe(200)
}, 120_000)

afterAll(async () => {
  await db?.stop()
})

describe("la vuelta escribe el carrito sin enviarlo", () => {
  let teresa: Awaited<ReturnType<typeof withCart>>

  it("el encargo, el primer mensaje como de Sofi, su plantilla y su costo, una sola vez", async () => {
    teresa = await withCart("Teresa Huerta")
    const first = await runLoop()
    expect(first.written).toBe(1)
    expect((await runLoop()).written).toBe(0)
    const [brief] = await briefsOf(teresa.customerId)
    expect(brief).toMatchObject({
      action: "carrito",
      ref: teresa.orderId,
      state: "escrito",
      sendState: "en_cola",
      sentAt: null,
      template: "sofi_carrito",
      costMicros: UTILITY,
      conversationId: teresa.conversationId,
    })
    expect(brief!.reason).toMatch(
      /^dejó en su carrito zapatilla urbana · blanca · 37 hace 4 horas$/,
    )
    expect(brief!.offer).toMatchObject({ priceCents: teresa.total, floorCents: teresa.total })
    const [message] = await messagesOf(teresa.conversationId)
    expect(message).toMatchObject({
      id: brief!.messageId,
      delivery: "sin_enviar",
      needsTemplate: true,
      followUp: "carrito",
      followUpRef: brief!.id,
      actorUserId: ARGOS_ACTOR,
    })
    expect(message!.text).toMatch(
      /^Hola, Teresa\. Tu carrito sigue aquí: .*¿Te ayudo a terminar\?$/,
    )
    expect(message!.text).not.toMatch(/argos/i)
  })

  it("«Lo que hizo» lo muestra escrito y en cola, nunca enviado; el presupuesto lo reserva", async () => {
    const { status, json } = await view()
    expect(status).toBe(200)
    const did = (json.did as Json[]).find((d) => d.customerId === teresa.customerId)
    expect(did).toMatchObject({
      action: "carrito",
      sendState: "en_cola",
      sentAt: null,
      result: "en_cola",
    })
    // Lo escrito que espera salir queda reservado: lo usado es lo que salió (nada) más lo reservado.
    expect(json.rules.budget).toMatchObject({
      totalCents: 3000,
      usedMicros: UTILITY,
      spentMicros: 0,
      reservedMicros: UTILITY,
      unknownCost: 0,
    })
    // Recibieron: 0 (no hay canal); en cola, 1.
    const stats = (json.campaigns as Json[]).find((c) => c.action === "carrito") as Json
    expect(stats.figures).toMatchObject({ received: 0, queued: 1, bought: 0, costMicros: 0 })
  })

  it("el carrito es un aviso: otro carrito esta semana también se le recuerda; el tope no lo cuenta", async () => {
    const again = await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
      createOrderIn(
        tx,
        storeId,
        SOFI_ACTOR,
        orderInput.parse({
          customerId: teresa.customerId,
          customerName: "Teresa Huerta",
          channel: "whatsapp",
          lines: [{ variantId: ids.z38, quantity: 1 }],
          deliveryMethodId: ids.reparto,
          paymentMethodId: ids.yape,
        }),
        { conversationId: teresa.conversationId },
      ),
    )
    await db.ownerDb
      .update(saleOrder)
      .set({ createdAt: new Date(Date.now() - 3.5 * HOUR) })
      .where(eq(saleOrder.id, again.id))
    expect((await runLoop()).written).toBe(1)
    const briefs = await briefsOf(teresa.customerId)
    expect(briefs.map((b) => b.ref).sort()).toEqual([teresa.orderId, again.id].sort())
    expect(briefs.every((b) => b.state === "escrito")).toBe(true)
  })

  it("la venta de la campaña: pagado dentro de los 7 días del mensaje, con su motivo", async () => {
    const brief = (await briefsOf(teresa.customerId)).find((b) => b.ref === teresa.orderId)
    // Hoy no hay canal: el dueño de la base hace de aviso del canal.
    await db.ownerDb
      .update(argosBrief)
      .set({ sendState: "enviado", sentAt: new Date(Date.now() - 2 * DAY) })
      .where(eq(argosBrief.id, brief!.id))
    await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
      addReceiptIn(tx, storeId, SOFI_ACTOR, teresa.orderId, {
        amountCents: teresa.total,
        operation: "77001",
      }),
    )
    const order = (await call("lucia", "GET", `${base}/orders/${teresa.orderId}`)).json.order
    // Por confirmar todavía no es pagado.
    expect(order.campaign).toBeNull()
    const payment = (order.payments as Json[])[0]!
    expect(
      (
        await call(
          "rosa",
          "POST",
          `${base}/orders/${teresa.orderId}/payments/${payment.id}/review`,
          {
            decision: "confirmar",
          },
        )
      ).status,
    ).toBe(200)
    const paid = (await call("lucia", "GET", `${base}/orders/${teresa.orderId}`)).json.order
    expect(paid.campaign).toEqual({ title: "Carrito sin pagar", reason: brief!.reason })
    const stats = ((await view()).json.campaigns as Json[]).find(
      (c) => c.action === "carrito",
    ) as Json
    expect(stats.figures).toMatchObject({
      received: 1,
      bought: 1,
      soldCents: teresa.total,
      costMicros: UTILITY,
    })
    // Pagó su pedido después del mensaje: el encargo se cierra, con su motivo.
    await runLoop()
    expect((await briefsOf(teresa.customerId)).find((b) => b.id === brief!.id)).toMatchObject({
      state: "cerrado",
      endReason: "Pagó su pedido",
    })
    expect((stats.detail as Json[]).find((d) => d.briefId === brief!.id)).toMatchObject({
      result: "compro",
    })
    // Si el mensaje fue hace más de 7 días, no es venta de la campaña.
    await db.ownerDb
      .update(argosBrief)
      .set({ sentAt: new Date(Date.now() - 8 * DAY) })
      .where(eq(argosBrief.id, brief!.id))
    expect(
      (await call("lucia", "GET", `${base}/orders/${teresa.orderId}`)).json.order.campaign,
    ).toBeNull()
    await db.ownerDb
      .update(argosBrief)
      .set({ sentAt: new Date(Date.now() - 2 * DAY) })
      .where(eq(argosBrief.id, brief!.id))
  })

  it("la ficha dice lo que Argos le encargó y la semana; el costo de hoy, solo a quien ve Reportes", async () => {
    const lucia = (await call("lucia", "GET", `${base}/customers/${teresa.customerId}`)).json
      .customer
    expect((lucia.campaigns.items as Json[]).find((i) => i.result === "compro")).toMatchObject({
      action: "carrito",
      title: "Carrito sin pagar",
    })
    // El carrito es un aviso de su pedido: no cuenta en el tope de la semana.
    expect(lucia.campaigns.week).toEqual({ written: 0, cap: 1 })
    expect(lucia.campaigns.costToday).toBeNull()
    expect(JSON.stringify(lucia.campaigns)).not.toMatch(/costMicros|budget/)
    const rosa = (await call("rosa", "GET", `${base}/customers/${teresa.customerId}`)).json.customer
    expect(rosa.campaigns.costToday).toEqual({ costMicros: RATE, withinDay: false })
  })
})

describe("a quién nunca", () => {
  it("nunca a quien pidió la baja; el carrito, un aviso, no pide el permiso de promociones", async () => {
    const jorge = await withCart("Jorge Salinas", { consent: "baja" })
    const paola = await withCart("Paola Chávez", { consent: null })
    const nora = await withCart("Nora Ruiz", { consent: "no" })
    await runLoop()
    expect(await briefsOf(jorge.customerId)).toHaveLength(0)
    expect(await messagesOf(jorge.conversationId)).toHaveLength(0)
    for (const c of [paola, nora])
      expect((await briefsOf(c.customerId))[0]).toMatchObject({
        action: "carrito",
        state: "escrito",
      })
    const out = planOf((await view()).json, "carrito").out as Json[]
    expect(out.find((o) => o.customerId === jorge.customerId)?.why).toBe("Pidió que no le escriban")
  })

  it("ni a quien tiene un reclamo abierto (su chat espera a una persona)", async () => {
    const ines = await withCart("Inés Paredes")
    await db.ownerDb
      .update(conversation)
      .set({ handler: "persona", waitingReason: "Un reclamo" })
      .where(eq(conversation.id, ines.conversationId))
    await runLoop()
    expect(await briefsOf(ines.customerId)).toHaveLength(0)
  })

  it("ni si el reclamo está en otro chat suyo sin pedido, enlazado por su permiso o por un dato", async () => {
    /** Otro chat de ella, sin pedido, que espera a una persona. */
    const otherChat = async (name: string) => {
      const [conv] = await db.ownerDb
        .insert(conversation)
        .values({
          storeId,
          channel: "whatsapp",
          customerName: name,
          createdBy: "canal",
          handler: "persona",
          waitingReason: "Un reclamo",
        })
        .returning({ id: conversation.id })
      const [said] = await db.ownerDb
        .insert(conversationMessage)
        .values({
          storeId,
          conversationId: conv!.id,
          author: "cliente",
          text: "Me llegó roto, vivo en Surco",
          actorUserId: "canal",
        })
        .returning({ id: conversationMessage.id })
      return { conversationId: conv!.id, messageId: said!.id }
    }
    const rosario = await withCart("Rosario Mendoza")
    const a = await otherChat("Rosario")
    await db.ownerDb.insert(customerConsent).values({
      storeId,
      customerId: rosario.customerId,
      conversationId: a.conversationId,
      channel: "whatsapp",
      state: "si",
      messageId: a.messageId,
      quote: "Me llegó roto, vivo en Surco",
      actorUserId: SOFI_ACTOR,
    })
    const julia = await withCart("Julia Campos")
    const b = await otherChat("Julia")
    await db.ownerDb.insert(customerFact).values({
      storeId,
      customerId: julia.customerId,
      key: "distrito",
      value: "Surco",
      source: "chat",
      messageId: b.messageId,
      quote: "vivo en Surco",
      actorUserId: ARGOS_ACTOR,
    })
    await runLoop()
    expect(await briefsOf(rosario.customerId)).toHaveLength(0)
    expect(await briefsOf(julia.customerId)).toHaveLength(0)
    const out = planOf((await view()).json, "carrito").out as Json[]
    for (const c of [rosario, julia])
      expect(out.find((o) => o.customerId === c.customerId)?.why).toBe(
        "Tiene un reclamo abierto: espera a una persona",
      )
  })
})

describe("el presupuesto, el permiso y el horario", () => {
  it("lo que pasa el presupuesto espera el sí; lo gratis de las 24 horas sale igual", async () => {
    expect((await rules({ metaBudgetCents: 0 })).status).toBe(200)
    const lorena = await withCart("Lorena Vargas", { lastHours: 30 })
    const rocio = await withCart("Rocío Vega", { lastHours: 1 })
    await runLoop()
    expect((await briefsOf(lorena.customerId))[0]).toMatchObject({
      state: "espera_presupuesto",
      waitsFor: "presupuesto",
      messageId: null,
      costMicros: UTILITY,
    })
    expect(await messagesOf(lorena.conversationId)).toHaveLength(0)
    expect((await briefsOf(rocio.customerId))[0]).toMatchObject({
      state: "escrito",
      costMicros: 0,
      template: null,
    })
    expect((await messagesOf(rocio.conversationId))[0]).toMatchObject({ needsTemplate: false })
    // «Te toca» se lo dice a quien decide; a Ventas, nada de Argos.
    const home = (await call("rosa", "GET", `${base}/home`)).json
    expect(home.waiting.argos.waiting).toEqual({ campaigns: 1, briefs: 1 })
    expect(home.waiting.argos.budgetFull).toMatchObject({ totalCents: 0 })
    expect((await call("lucia", "GET", `${base}/home`)).json.waiting.argos).toBeNull()
    // El Administrador pasa el presupuesto del mes: en la vuelta siguiente sale.
    expect((await call("lucia", "POST", `${base}/argos/budget`, { extraCents: 100 })).status).toBe(
      403,
    )
    const passed = await call("mario", "POST", `${base}/argos/budget`, { extraCents: 100 })
    expect(passed.status).toBe(200)
    expect(passed.json.rules.budget).toMatchObject({
      baseCents: 0,
      extraCents: 100,
      totalCents: 100,
    })
    await runLoop()
    expect((await briefsOf(lorena.customerId))[0]).toMatchObject({
      state: "escrito",
      sendState: "en_cola",
    })
    expect((await rules()).status).toBe(200)
    // Lo que pasó el presupuesto vale el mes: lo siguiente empieza sin él.
    await db.ownerDb.update(argosSettings).set({ budgetExtraCents: 0 })
  })

  it("«Pedirme permiso»: espera el sí; Ventas y soporte no lo dan; el Dueño sí, a su nombre", async () => {
    expect(
      (await call("rosa", "PATCH", `${base}/argos/campaigns/carrito`, { mode: "permiso" })).json
        .modes.carrito,
    ).toBe("permiso")
    const cecilia = await withCart("Cecilia Ramos")
    await runLoop()
    const [waiting] = await briefsOf(cecilia.customerId)
    expect(waiting).toMatchObject({ state: "espera_permiso", messageId: null })
    const waitingList = (await view()).json.waiting as Json[]
    expect(waitingList.map((w) => w.briefId)).toContain(waiting!.id)
    expect(
      (await call("lucia", "POST", `${base}/argos/briefs/${waiting!.id}/approve`)).status,
    ).toBe(403)
    expect(
      (await call("soporte", "POST", `${base}/argos/briefs/${waiting!.id}/approve`)).status,
    ).toBe(403)
    const yes = await call("rosa", "POST", `${base}/argos/briefs/${waiting!.id}/approve`)
    expect(yes.json).toEqual({ briefId: waiting!.id, state: "planeado" })
    expect((await briefsOf(cecilia.customerId))[0]).toMatchObject({
      state: "planeado",
      decidedBy: "u-rosa",
    })
    await runLoop()
    expect((await briefsOf(cecilia.customerId))[0]).toMatchObject({
      state: "escrito",
      decidedBy: "u-rosa",
    })
    await call("rosa", "PATCH", `${base}/argos/campaigns/carrito`, { mode: "solo" })
  })

  it("el sí del permiso no se salta el presupuesto: queda esperando su sí", async () => {
    await call("rosa", "PATCH", `${base}/argos/campaigns/carrito`, { mode: "permiso" })
    expect((await rules({ metaBudgetCents: 0 })).status).toBe(200)
    const pilar = await withCart("Pilar Soto")
    await runLoop()
    const [waiting] = await briefsOf(pilar.customerId)
    expect(waiting).toMatchObject({ state: "espera_permiso", waitsFor: "permiso" })
    expect((await call("rosa", "POST", `${base}/argos/briefs/${waiting!.id}/approve`)).status).toBe(
      200,
    )
    await runLoop()
    // Con el permiso dado, el presupuesto del mes (S/ 0) no alcanza: espera el otro sí.
    expect((await briefsOf(pilar.customerId))[0]).toMatchObject({
      state: "espera_presupuesto",
      waitsFor: "presupuesto",
      messageId: null,
      decidedBy: "u-rosa",
    })
    expect(await messagesOf(pilar.conversationId)).toHaveLength(0)
    // El sí del presupuesto: sale en la vuelta siguiente.
    expect(
      (await call("mario", "POST", `${base}/argos/briefs/${waiting!.id}/approve`)).status,
    ).toBe(200)
    await runLoop()
    expect((await briefsOf(pilar.customerId))[0]).toMatchObject({
      state: "escrito",
      decidedBy: "u-mario",
    })
    await call("rosa", "PATCH", `${base}/argos/campaigns/carrito`, { mode: "solo" })
    expect((await rules()).status).toBe(200)
  })

  it("sin tarifa, nunca sale sin el sí del presupuesto; con el sí, queda sin costo sabido", async () => {
    const [utility] = await db.ownerDb
      .delete(metaRate)
      .where(and(eq(metaRate.country, "PE"), eq(metaRate.category, "utility")))
      .returning()
    try {
      const sonia = await withCart("Sonia Paz")
      await runLoop()
      const [brief] = await briefsOf(sonia.customerId)
      expect(brief).toMatchObject({ state: "espera_presupuesto", costMicros: null })
      expect((await call("rosa", "POST", `${base}/argos/briefs/${brief!.id}/approve`)).status).toBe(
        200,
      )
      await runLoop()
      expect((await briefsOf(sonia.customerId))[0]).toMatchObject({
        state: "escrito",
        costMicros: null,
      })
      // Lo reservado no lo suma (no se sabe), pero lo dice aparte.
      const budget = (await view()).json.rules.budget as Json
      expect(budget.unknownCost).toBe(1)
      const did = ((await view()).json.did as Json[]).find((d) => d.briefId === brief!.id)
      expect(did?.costMicros).toBeNull()
    } finally {
      await db.ownerDb.insert(metaRate).values(utility!)
    }
  })

  it("«Quitar» no pierde contra la vuelta: si cambió mientras la vuelta lo leía, queda como lo dejó la persona", async () => {
    expect((await rules({ metaBudgetCents: 0 })).status).toBe(200)
    const olga = await withCart("Olga Rivas")
    await runLoop()
    const [brief] = await briefsOf(olga.customerId)
    expect(brief!.state).toBe("espera_presupuesto")
    // Una persona toma la fila; la vuelta, que leyó «espera_presupuesto», llega a cambiarla y
    // espera; la persona la quita y termina; recién entonces sigue la vuelta.
    let locked!: () => void
    const isLocked = new Promise<void>((resolve) => {
      locked = resolve
    })
    let release!: () => void
    const released = new Promise<void>((resolve) => {
      release = resolve
    })
    const person = withPerson(
      db.appDb,
      { userId: "u-rosa", email: "rosa@calzados.test", storeId },
      async (tx) => {
        await tx.execute(sql`select id from argos_brief where id = ${brief!.id} for update`)
        locked()
        await released
        const at = new Date()
        await tx
          .update(argosBrief)
          .set({ state: "descartado", decidedBy: "u-rosa", decidedAt: at, updatedAt: at })
          .where(eq(argosBrief.id, brief!.id))
      },
    )
    await isLocked
    const run = runLoop()
    let waited = false
    for (let i = 0; i < 100 && !waited; i += 1) {
      const [row] = await db.ownerDb.execute<{ n: number }>(
        sql`select count(*)::int as n from pg_locks where not granted`,
      )
      waited = Number(row?.n ?? 0) > 0
      if (!waited) await sleep(100)
    }
    expect(waited).toBe(true)
    release()
    await person
    await run
    expect((await briefsOf(olga.customerId))[0]).toMatchObject({
      state: "descartado",
      decidedBy: "u-rosa",
    })
    // Y no vuelve: la quitó una persona.
    await runLoop()
    expect((await briefsOf(olga.customerId))[0]!.state).toBe("descartado")
    expect((await rules()).status).toBe(200)
  })

  it("«Pausar»: no se planea; fuera del horario se planea pero no se escribe; quitarla no vuelve", async () => {
    await call("rosa", "PATCH", `${base}/argos/campaigns/carrito`, { mode: "pausa" })
    const daniela = await withCart("Daniela Cruz")
    await runLoop()
    expect(await briefsOf(daniela.customerId)).toHaveLength(0)
    expect(
      (planOf((await view()).json, "carrito").recipients as Json[]).find(
        (r) => r.customerId === daniela.customerId,
      )?.state,
    ).toBe("pausa")
    await call("rosa", "PATCH", `${base}/argos/campaigns/carrito`, { mode: "solo" })
    // Una hora de la tienda que no es la de ahora.
    const hour = Number(
      new Intl.DateTimeFormat("en-US", {
        timeZone: "America/Lima",
        hour: "2-digit",
        hourCycle: "h23",
      }).format(new Date()),
    )
    const off = hour < 12 ? { fromHour: 13, untilHour: 24 } : { fromHour: 0, untilHour: 11 }
    expect((await rules(off)).status).toBe(200)
    await runLoop()
    const [planned] = await briefsOf(daniela.customerId)
    expect(planned).toMatchObject({ state: "planeado", messageId: null })
    expect(await messagesOf(daniela.conversationId)).toHaveLength(0)
    // Quitarla: queda a nombre de quien la quitó y no vuelve.
    expect((await call("lucia", "POST", `${base}/argos/briefs/${planned!.id}/remove`)).status).toBe(
      403,
    )
    expect((await call("rosa", "POST", `${base}/argos/briefs/${planned!.id}/remove`)).status).toBe(
      200,
    )
    expect((await rules()).status).toBe(200)
    await runLoop()
    expect((await briefsOf(daniela.customerId))[0]).toMatchObject({
      state: "descartado",
      decidedBy: "u-rosa",
    })
    expect(await messagesOf(daniela.conversationId)).toHaveLength(0)
    const out = planOf((await view()).json, "carrito").out as Json[]
    expect(out.find((o) => o.customerId === daniela.customerId)?.why).toBe("La quitaste tú")
  })

  it("lo escrito que venció se cierra, y también si ella pide la baja", async () => {
    const vencida = await withCart("Fiorella Quispe")
    const baja = await withCart("Natalia Gómez")
    await runLoop()
    const [a] = await briefsOf(vencida.customerId)
    const [b] = await briefsOf(baja.customerId)
    expect([a!.state, b!.state]).toEqual(["escrito", "escrito"])
    const reserved = async () => Number((await view()).json.rules.budget.reservedMicros)
    const before = await reserved()
    await db.ownerDb
      .update(argosBrief)
      .set({ deadlineAt: new Date(Date.now() - 60_000) })
      .where(eq(argosBrief.id, a!.id))
    // Lo que venció sin salir libera su reserva, aunque la vuelta todavía no lo cierre.
    expect(await reserved()).toBe(before - UTILITY)
    const [said] = await db.ownerDb
      .insert(conversationMessage)
      .values({
        storeId,
        conversationId: baja.conversationId,
        author: "cliente",
        text: "Ya no me escriban",
        actorUserId: "canal",
      })
      .returning({ id: conversationMessage.id })
    await db.ownerDb.insert(customerConsent).values({
      storeId,
      customerId: baja.customerId,
      conversationId: baja.conversationId,
      channel: "whatsapp",
      state: "baja",
      messageId: said!.id,
      quote: "Ya no me escriban",
      actorUserId: SOFI_ACTOR,
    })
    const run = await runLoop()
    expect(run.closed).toBe(2)
    expect((await briefsOf(vencida.customerId))[0]).toMatchObject({
      state: "cerrado",
      endReason: "Venció el plazo",
    })
    expect((await briefsOf(baja.customerId))[0]).toMatchObject({
      state: "cerrado",
      endReason: "Pidió que no le escriban",
    })
  })

  it("con Sofi apagada, lo planeado o esperando pasa a descartado, con su motivo", async () => {
    expect((await rules({ metaBudgetCents: 0 })).status).toBe(200)
    const elsa = await withCart("Elsa Núñez")
    await runLoop()
    expect((await briefsOf(elsa.customerId))[0]!.state).toBe("espera_presupuesto")
    await db.ownerDb
      .update(storeAgent)
      .set({ enabled: false })
      .where(eq(storeAgent.storeId, storeId))
    try {
      await runArgos(db.ownerDb, db.appDb)
      expect((await briefsOf(elsa.customerId))[0]).toMatchObject({
        state: "descartado",
        endReason: "Sofi está apagada",
        decidedBy: null,
      })
    } finally {
      await db.ownerDb
        .update(storeAgent)
        .set({ enabled: true })
        .where(eq(storeAgent.storeId, storeId))
      expect((await rules()).status).toBe(200)
    }
  })
})

describe("«Lo que combina» reemplaza al «¿Te llegó bien?»", () => {
  it("con algo que combine no se agradece aparte; sin nada, sí", async () => {
    const delivered = async (name: string) => {
      const c = await withCart(name)
      await db.ownerDb
        .update(saleOrder)
        .set({ state: "entregado" })
        .where(eq(saleOrder.id, c.orderId))
      await db.ownerDb.insert(orderEvent).values({
        storeId,
        orderId: c.orderId,
        actorUserId: "u-lucia",
        action: "entregado",
        createdAt: new Date(Date.now() - 21 * HOUR),
      })
      return c
    }
    const withoutPair = await delivered("Ana Sin Par")
    await runArgos(db.ownerDb, db.appDb)
    expect((await messagesOf(withoutPair.conversationId)).map((m) => m.followUp)).toEqual([
      "gracias",
    ])
    const [a, b] = [ids.zapatilla, ids.limpiador].sort()
    await db.ownerDb
      .insert(productLink)
      .values({ storeId, productA: a!, productB: b!, kind: "combina" })
    const withPair = await delivered("Bea Con Par")
    await runArgos(db.ownerDb, db.appDb)
    expect(await messagesOf(withPair.conversationId)).toHaveLength(0)
  })
})

describe("quién ve y decide", () => {
  it("Ventas no ve Argos; soporte no lo mira ni lo cambia; otra tienda no lo ve", async () => {
    expect((await view("lucia")).status).toBe(403)
    expect((await view("soporte")).status).toBe(403)
    expect((await view("ajena")).status).toBe(404)
    expect((await rules({}, "lucia")).status).toBe(403)
    expect((await rules({}, "soporte")).status).toBe(403)
    expect((await rules({}, "ajena")).status).toBe(404)
    expect(
      (await call("lucia", "PATCH", `${base}/argos/campaigns/vip`, { mode: "pausa" })).status,
    ).toBe(403)
    const mario = await view("mario")
    expect(mario.status).toBe(200)
    expect(mario.json.canDecide).toBe(true)
    // Lo de antes de Reportes sigue en la misma respuesta.
    expect(mario.json.week).toBeDefined()
  })

  it("las reglas se validan: el tope del mes no baja del de la semana", async () => {
    const bad = await rules({ weekCap: 3, monthCap: 2 })
    expect(bad.status).toBe(400)
    expect(
      (await call("rosa", "PATCH", `${base}/argos/campaigns/otra`, { mode: "solo" })).status,
    ).toBe(404)
  })
})

describe("las reglas de la base", () => {
  const someone = (userId: string, fn: (tx: Db) => Promise<unknown>) =>
    withPerson(db.appDb, { userId, email: `${userId}@calzados.test`, storeId }, fn)

  it("Sofi no escribe ni cambia encargos; una persona no los escribe", async () => {
    const [brief] = await db.ownerDb
      .select()
      .from(argosBrief)
      .where(eq(argosBrief.storeId, storeId))
      .limit(1)
    const row = {
      storeId,
      customerId: brief!.customerId,
      action: "vip" as const,
      ref: "prueba-rls",
      weekOf: "2026-11-23",
      reason: "una prueba",
      offer: { text: "nada" },
      deadlineAt: new Date(Date.now() + DAY),
    }
    await expect(
      withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) => tx.insert(argosBrief).values(row)),
    ).rejects.toThrow()
    const changed = await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
      tx
        .update(argosBrief)
        .set({ reason: "cambiado" })
        .where(eq(argosBrief.id, brief!.id))
        .returning(),
    )
    expect(changed).toHaveLength(0)
    await expect(someone("u-rosa", (tx) => tx.insert(argosBrief).values(row))).rejects.toThrow()
  })

  it("una persona solo decide, a su nombre: planeado o descartado", async () => {
    const lorena = await withCart("Elena Ríos")
    await db.ownerDb
      .update(argosSettings)
      .set({ metaBudgetCents: 0, budgetExtraCents: 0 })
      .where(eq(argosSettings.storeId, storeId))
    await runLoop()
    const [brief] = await briefsOf(lorena.customerId)
    expect(brief!.state).toBe("espera_presupuesto")
    const now = new Date()
    await expect(
      someone("u-rosa", (tx) =>
        tx
          .update(argosBrief)
          .set({ state: "escrito", decidedBy: "u-rosa", decidedAt: now })
          .where(eq(argosBrief.id, brief!.id)),
      ),
    ).rejects.toThrow()
    await expect(
      someone("u-rosa", (tx) =>
        tx
          .update(argosBrief)
          .set({ state: "planeado", decidedBy: "u-mario", decidedAt: now })
          .where(eq(argosBrief.id, brief!.id)),
      ),
    ).rejects.toThrow()
    // Una persona decide a su nombre, pero no cambia de paso el motivo, la oferta, el plazo ni el
    // costo (el disparador de `0058`); solo el estado, quién y cuándo.
    for (const extra of [
      { reason: "otro motivo" },
      { offer: { text: "otra oferta", priceCents: 1 } },
      { deadlineAt: new Date(Date.now() + 30 * DAY) },
      { costMicros: 0 },
    ])
      await expect(
        someone("u-rosa", (tx) =>
          tx
            .update(argosBrief)
            .set({
              state: "planeado",
              decidedBy: "u-rosa",
              decidedAt: now,
              updatedAt: now,
              ...extra,
            })
            .where(eq(argosBrief.id, brief!.id)),
        ),
      ).rejects.toThrow()
    expect((await briefsOf(lorena.customerId))[0]).toMatchObject({
      state: "espera_presupuesto",
      reason: brief!.reason,
      decidedBy: null,
    })
    await someone("u-rosa", (tx) =>
      tx
        .update(argosBrief)
        .set({ state: "planeado", decidedBy: "u-rosa", decidedAt: now, updatedAt: now })
        .where(eq(argosBrief.id, brief!.id)),
    )
    expect((await briefsOf(lorena.customerId))[0]).toMatchObject({
      state: "planeado",
      decidedBy: "u-rosa",
    })
    // Argos no cambia las reglas que pone una persona.
    await expect(
      withAgent(db.appDb, ARGOS_ACTOR, storeId, (tx) =>
        tx
          .update(argosSettings)
          .set({ metaBudgetCents: 99_999, updatedBy: ARGOS_ACTOR })
          .where(eq(argosSettings.storeId, storeId)),
      ),
    ).resolves.toBeDefined()
    const [settings] = await db.ownerDb
      .select()
      .from(argosSettings)
      .where(eq(argosSettings.storeId, storeId))
    expect(settings!.metaBudgetCents).toBe(0)
    await rules()
  })
})
