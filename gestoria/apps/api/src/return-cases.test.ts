/**
 * Los cambios y devoluciones con la política de la tienda (lienzo de Pedidos, tableros 10 y 11),
 * contra una base real y un token firmado como el de la cuenta: la política (la recomendada, guardarla
 * y lo que dice Sofi), el caso enlazado al entregado con cada paso y su permiso, lo que vuelve
 * revisado por una persona (lo dañado y lo de garantía no vuelven al stock), el recojo como etapa del
 * pedido, «Te toca», y lo que la base le niega a Sofi (revisar, recibir, aprobar con la casilla
 * marcada). La casilla desmarcada deja que Sofi apruebe sola lo de dentro, y gestorIA arma el cambio.
 */
import { randomBytes, randomUUID } from "node:crypto"
import {
  conversation,
  conversationMessage,
  conversationTopic,
  customer,
  type Db,
  orderBalance,
  orderEvent,
  orderPayment,
  productVariant,
  returnCase,
  returnCasePhoto,
  saleOrder,
  saleOrderLine,
  stockMovement,
  store,
  storeAgent,
  storeDeliveryMethod,
  storeMember,
  storePaymentLink,
  withPerson,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { and, eq, sql } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { SOFI_ACTOR, withAgent } from "./agent.js"
import { createApp } from "./app.js"
import { memoryBuckets } from "./files.js"
import type { LinkDeps } from "./orders.js"
import type { LinkAdapter } from "./payment-link.js"
import {
  agentApproveIn,
  openAgentExchangesIn,
  receiveCaseIn,
  requestCaseIn,
  reviewCaseIn,
} from "./return-cases.js"
import { sealSecret } from "./secrets.js"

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
  /** De otra tienda: no es del equipo de Calzados Rosa. */
  ana: { id: "u-ana", email: "ana@hoja.test", name: "Ana Vega" },
}
type Who = keyof typeof people
const storeId = randomUUID()
const base = `/api/stores/${storeId}`

/** La pasarela de mentira: lo que se le pidió devolver y cómo responde (hecha, en duda o se corta). */
const gateway = {
  refunds: [] as { paymentRef: string; amountCents: number; idempotencyKey: string }[],
  answer: "done" as "done" | "in_doubt" | "se_corta" | "rejected",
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
  create: async () => ({ url: "https://pago.test/1", ref: "pref-1" }),
  read: () => ({ kind: "ignorar" }),
  payment: async () => null,
  refund: async (_token, paymentRef, input) => {
    gateway.refunds.push({ paymentRef, ...input })
    if (gateway.answer === "se_corta") throw new Error("se cortó la conexión con el proveedor")
    if (gateway.answer === "in_doubt") return { kind: "in_doubt", message: "Tardó demasiado." }
    if (gateway.answer === "rejected") return { kind: "rejected", message: "No alcanza el saldo." }
    // Con la misma clave, el proveedor da la misma devolución.
    return { kind: "done", ref: `dev-${input.idempotencyKey.slice(-6)}` }
  },
}
const linkDeps: LinkDeps = {
  adapters: { mercadopago: fakeAdapter },
  secretsKey: randomBytes(32),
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

const ids = { efectivo: "", reparto: "", pickup: "", z37: "", z38: "", z39: "", s36: "" }

/** Un pedido entregado: se paga al recibir y Lucía lo entrega cobrando todo. */
async function delivered(lines: { variantId: string; quantity: number }[], over: Json = {}) {
  const made = await call("lucia", "POST", `${base}/orders`, {
    customerName: "Andrea Salas",
    customerPhone: "+51 912 345 001",
    channel: "whatsapp",
    address: "Av. Benavides 1200, Miraflores",
    lines,
    deliveryMethodId: ids.reparto,
    paymentMethodId: ids.efectivo,
    deliverOn: null,
    ...over,
  })
  expect(made.status).toBe(201)
  const order = made.json.order as Json
  const done = await call("lucia", "POST", `${base}/orders/${order.id}/delivered`, {
    collectedCents: order.totalCents,
    methodId: ids.efectivo,
  })
  expect(done.status).toBe(200)
  return done.json.order as Json
}

const ask = (orderId: string, body: Json, who: Who = "lucia") =>
  call(who, "POST", `${base}/orders/${orderId}/returns`, {
    kind: "exchange",
    motive: "too_small",
    way: "pickup",
    takes: [],
    ...body,
  })
const caseOf = async (caseId: string, who: Who = "lucia") =>
  (await call(who, "GET", `${base}/returns/${caseId}`)).json.case as Json
const stockOf = async (variantId: string) =>
  (await call("rosa", "GET", `${base}/variants/${variantId}/kardex`)).json as Json
const putPolicy = (who: Who, policy: Json, extra: Json = {}) =>
  call(who, "PUT", `${base}/return-policy`, { policy, ...extra })
const orderOf = async (orderId: string) =>
  (await call("lucia", "GET", `${base}/orders/${orderId}`)).json.order as Json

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
    storage: buckets.store,
    attachments: buckets.attachments,
  })
  for (const who of Object.keys(people) as Who[]) await call(who, "GET", "/api/yo")
  await db.ownerDb
    .insert(store)
    .values({ id: storeId, name: "Calzados Rosa", currency: "PEN", createdBy: "u-rosa" })
  const otherStore = randomUUID()
  await db.ownerDb
    .insert(store)
    .values({ id: otherStore, name: "Hoja Viva", currency: "PEN", createdBy: "u-ana" })
  await db.ownerDb
    .insert(storeMember)
    .values({ storeId: otherStore, userId: "u-ana", role: "owner" })
  await db.ownerDb.insert(storeMember).values([
    { storeId, userId: "u-rosa", role: "owner" },
    { storeId, userId: "u-lucia", role: "sales", addedBy: "u-rosa" },
  ])
  ids.efectivo = (
    await call("rosa", "POST", `${base}/payment-methods`, {
      name: "Efectivo",
      typeCode: "10",
      collection: "on_delivery",
    })
  ).json.method.id
  const deliver = async (body: Json) =>
    (await call("rosa", "POST", `${base}/delivery-methods`, body)).json.method.id as string
  ids.reparto = await deliver({
    name: "Reparto en Lima",
    type: "DeliveryModeOwnFleet",
    cost: "fixed",
    priceCents: 1200,
    acceptsPayOnDelivery: true,
  })
  ids.pickup = await deliver({
    name: "Recojo en la tienda",
    type: "OnSitePickup",
    cost: "free",
    acceptsPayOnDelivery: true,
  })
  const product = async (name: string, priceCents: number, sizes: string[]) => {
    const made = await call("rosa", "POST", `${base}/products`, {
      name,
      listPriceCents: priceCents,
      options: [{ name: "Talla", values: sizes }],
    })
    const variants = (await call("rosa", "GET", `${base}/products/${made.json.product.id}`)).json
      .product.variants as Json[]
    return Object.fromEntries(variants.map((v) => [v.optionValues[0], v.id as string]))
  }
  const z = await product("Zapatilla urbana", 12900, ["37", "38", "39"])
  ids.z37 = z["37"]!
  ids.z38 = z["38"]!
  ids.z39 = z["39"]!
  const s = await product("Sandalia beige", 9900, ["36"])
  ids.s36 = s["36"]!
  for (const id of [ids.z37, ids.z38, ids.z39, ids.s36])
    await call("rosa", "POST", `${base}/variants/${id}/movements`, {
      kind: "entry",
      quantity: 10,
    })
}, 180_000)

afterAll(async () => {
  await db?.stop()
})

describe("la política de la tienda", () => {
  it("viene la que le proponemos, sin usar; solo la cambia quien configura; «Usar esta política» la pone en uso", async () => {
    const screen = await call("rosa", "GET", `${base}/return-policy`)
    expect(screen.status).toBe(200)
    expect(screen.json).toMatchObject({
      saved: false,
      adopted: false,
      reviewed: [],
      policy: { exchanges: true, exchangeDays: 7, returns: true, returnMoney: "credit" },
      approver: "person",
      // Entregas tiene reparto propio y recojo en la tienda: esas son las formas de devolver.
      ways: { courier: true, store: true, parcel: false },
      shippingRange: { minCents: 1200, maxCents: 1200 },
    })
    expect(screen.json.customer.lines.map((l: Json) => l.key)).toEqual([
      "exchange",
      "return",
      "fault",
    ])
    // Ventas no ve Configuración.
    expect((await call("lucia", "GET", `${base}/return-policy`)).status).toBe(403)
    const policy = { ...screen.json.policy, exchangeDays: 15, returnMoney: "choice" }
    const preview = await call("rosa", "POST", `${base}/return-policy/preview`, policy)
    expect(preview.json.customer.lines[0]).toMatchObject({ on: true, until: "hasta 15 días" })
    expect(preview.json.customer.lines[1]).toMatchObject({ on: true })
    expect(preview.json.customer.lines[1].text).toContain("tú eliges")
    expect((await putPolicy("lucia", policy)).status).toBe(403)
    const saved = await putPolicy("rosa", policy, { part: "lines" })
    expect(saved.json).toMatchObject({
      saved: true,
      adopted: false,
      reviewed: ["lines"],
      policy: { exchangeDays: 15 },
    })
    // Sin usarla, Sofi no la tiene: el caso queda «Lo consulto con la tienda».
    // Desde aquí la tienda la usa: la recomendada, con devolución de su dinero (lo que sigue la usa).
    const adopted = await putPolicy(
      "rosa",
      { ...policy, exchangeDays: 7, byAgency: true },
      { adopt: true },
    )
    expect(adopted.json).toMatchObject({ saved: true, adopted: true, policy: { exchangeDays: 7 } })
  })

  it("sin ninguna forma de volver, no se guarda", async () => {
    const screen = await call("rosa", "GET", `${base}/return-policy`)
    const bad = await putPolicy("rosa", {
      ...screen.json.policy,
      byCourier: false,
      atStore: false,
      byAgency: false,
    })
    expect(bad.status).toBe(400)
  })
})

describe("el texto de las páginas de la tienda en línea", () => {
  it("lo corrige la persona con permiso, queda suyo, y avisa cuando la política cambia", async () => {
    const pages = {
      returns: [
        { kind: "h", text: "Compra tranquila" },
        { kind: "p", text: "Tienes **7 días** para cambiarlo." },
      ],
      warranty: [{ kind: "p", text: "Si te llegó fallado, te lo resolvemos." }],
    }
    expect((await call("lucia", "PUT", `${base}/return-policy/pages`, pages)).status).toBe(403)
    const saved = await call("rosa", "PUT", `${base}/return-policy/pages`, pages)
    expect(saved.status).toBe(200)
    expect(saved.json.pages).toMatchObject({ current: true, ai: false, text: { by: "person" } })
    expect(saved.json.pages.text.returns).toEqual(pages.returns)
    // Sin IA, «Escribir de nuevo» lo dice y no borra lo suyo.
    const write = await call("rosa", "POST", `${base}/return-policy/pages/write`)
    expect(write.status).toBe(503)
    // Otra política: el texto sigue siendo suyo, pero ya no es de la de hoy.
    const policy = (await call("rosa", "GET", `${base}/return-policy`)).json.policy
    await putPolicy("rosa", { ...policy, exchangeDays: policy.exchangeDays + 1 })
    const after = (await call("rosa", "GET", `${base}/return-policy`)).json.pages
    expect(after).toMatchObject({ current: false, text: { by: "person" } })
    await putPolicy("rosa", policy)
    // Un texto con enlaces o demasiado largo no se guarda.
    const long = { ...pages, warranty: [{ kind: "p", text: "x".repeat(701) }] }
    expect((await call("rosa", "PUT", `${base}/return-policy/pages`, long)).status).toBe(400)
  })
})

describe("la garantía: una sola cuenta, copiada en la línea vendida (tablero 04)", () => {
  /** Un producto con una sola variante y diez en stock; su garantía, si se pide. */
  async function made(name: string, warranty?: Json) {
    const created = await call("rosa", "POST", `${base}/products`, {
      name,
      listPriceCents: 25000,
      options: [{ name: "Talla", values: ["U"] }],
    })
    const productId = created.json.product.id as string
    const detail = (await call("rosa", "GET", `${base}/products/${productId}`)).json.product
    const variantId = detail.variants[0].id as string
    await call("rosa", "POST", `${base}/variants/${variantId}/movements`, {
      kind: "entry",
      quantity: 10,
    })
    if (warranty) {
      const patched = await call("rosa", "PATCH", `${base}/products/${productId}`, { warranty })
      expect(patched.status).toBe(200)
    }
    return { productId, variantId }
  }
  const lineOf = async (orderId: string) =>
    (await db.ownerDb.select().from(saleOrderLine).where(eq(saleOrderLine.orderId, orderId)))[0]!

  it("la tienda la guarda con plazo en ISO 8601 y deja la copia en días; sin garantía deja el último valor", async () => {
    const policy = (await call("rosa", "GET", `${base}/return-policy`)).json.policy
    expect(policy).toMatchObject({ warranty: "custom", warrantyDuration: "P3M" })
    expect(policy.faultDays).toBeUndefined()
    const faultDays = async () =>
      (
        await db.ownerDb.execute<{ fault_days: number }>(
          sql`select fault_days from store_return_policy where store_id = ${storeId}`,
        )
      )[0]!.fault_days
    const saved = await putPolicy("rosa", {
      ...policy,
      warrantyDuration: "P18M",
      warrantyCovers: "Fallas de fábrica.",
    })
    expect(saved.status).toBe(200)
    expect(saved.json.policy).toMatchObject({ warranty: "custom", warrantyDuration: "P18M" })
    expect(await faultDays()).toBe(540)
    // Sin garantía no lleva plazo ni cobertura, y la copia en días queda como estaba.
    const none = await putPolicy("rosa", {
      ...policy,
      warranty: "none",
      warrantyDuration: null,
      warrantyCovers: null,
    })
    expect(none.status).toBe(200)
    expect(none.json.policy).toMatchObject({ warranty: "none", warrantyDuration: null })
    expect(await faultDays()).toBe(540)
    // Una garantía con plazo sin plazo, o con un plazo que no es ISO 8601, no se guarda.
    const bad = await putPolicy("rosa", {
      ...policy,
      warranty: "custom",
      warrantyDuration: null,
    })
    expect(bad.status).toBe(400)
    const text = await putPolicy("rosa", {
      ...policy,
      warrantyDuration: "1 año",
    })
    expect(text.status).toBe(400)
    // Vuelve a la recomendada para lo que sigue.
    await putPolicy("rosa", policy)
  })

  it("el pedido copia la garantía que vale: la del producto o la de la tienda", async () => {
    const audifono = await made("Audífono", {
      kind: "custom",
      duration: "P1Y",
      covers: "Fallas de fábrica. No golpes ni agua.",
    })
    const funda = await made("Funda")
    const sinGarantia = await made("Liquidación", { kind: "none" })
    const order = await call("lucia", "POST", `${base}/orders`, {
      customerName: "Camila Díaz",
      customerPhone: "+51 912 345 002",
      channel: "whatsapp",
      address: "Av. Benavides 1200, Miraflores",
      lines: [
        { variantId: audifono.variantId, quantity: 1 },
        { variantId: funda.variantId, quantity: 1 },
        { variantId: sinGarantia.variantId, quantity: 1 },
      ],
      deliveryMethodId: ids.reparto,
      paymentMethodId: ids.efectivo,
      deliverOn: null,
    })
    expect(order.status).toBe(201)
    const lines = await db.ownerDb
      .select()
      .from(saleOrderLine)
      .where(eq(saleOrderLine.orderId, order.json.order.id))
    const byProduct = (productId: string) => lines.find((l) => l.productId === productId)!.warranty
    expect(byProduct(audifono.productId)).toEqual({
      kind: "custom",
      duration: "P1Y",
      covers: "Fallas de fábrica. No golpes ni agua.",
    })
    expect(byProduct(funda.productId)).toEqual({
      kind: "store",
      duration: "P3M",
      covers: "Fallas de fábrica.",
    })
    expect(byProduct(sinGarantia.productId)).toEqual({
      kind: "none",
      duration: null,
      covers: null,
    })
  })

  it("cambiarla después no toca lo vendido, y el reclamo por falla usa la de ese pedido", async () => {
    const audifono = await made("Audífono Pro", { kind: "custom", duration: "P1Y", covers: null })
    const original = await delivered([{ variantId: audifono.variantId, quantity: 1 }])
    expect((await lineOf(original.id)).warranty).toMatchObject({ duration: "P1Y" })
    // Se deja el producto sin garantía: lo ya vendido conserva su año.
    await call("rosa", "PATCH", `${base}/products/${audifono.productId}`, {
      warranty: { kind: "none" },
    })
    expect((await lineOf(original.id)).warranty).toMatchObject({ kind: "custom", duration: "P1Y" })
    const asked = await ask(original.id, {
      kind: "return",
      motive: "fault",
      said: "no prende",
      wants: "original_method",
      returns: [{ variantId: audifono.variantId, quantity: 1 }],
    })
    expect(asked.status).toBe(201)
    expect(asked.json.case.check).toMatchObject({ inside: true, fault: true, limitDays: 365 })
    // Uno nuevo, vendido ya sin garantía: la falla queda fuera, con su motivo.
    const sold = await delivered([{ variantId: audifono.variantId, quantity: 1 }])
    expect((await lineOf(sold.id)).warranty).toMatchObject({ kind: "none" })
    const refused = await ask(sold.id, {
      kind: "return",
      motive: "fault",
      said: "no prende",
      returns: [{ variantId: audifono.variantId, quantity: 1 }],
    })
    expect(refused.json.case.check).toMatchObject({
      inside: false,
      outside: { code: "no_warranty", text: "Este producto se vende sin garantía" },
    })
  })

  it("cambiarla pide configurar, queda en «Quién cambió qué» y no se guarda sin plazo", async () => {
    const detail = await made("Cargador")
    const url = `${base}/products/${detail.productId}`
    expect((await call("lucia", "PATCH", url, { warranty: { kind: "none" } })).status).toBe(403)
    const empty = await call("rosa", "PATCH", url, {
      warranty: { kind: "custom", duration: null, covers: null },
    })
    expect(empty.status).toBe(400)
    const patched = await call("rosa", "PATCH", url, {
      warranty: { kind: "custom", duration: "P18M", covers: "Fallas de fábrica." },
    })
    expect(patched.json.product).toMatchObject({
      warranty: { kind: "custom", duration: "P18M", covers: "Fallas de fábrica." },
      warrantyNow: { words: "18 meses por fallas de fábrica" },
      warrantyStore: "3 meses, Fallas de fábrica",
    })
    const history = (await call("rosa", "GET", `${url}/history`)).json.events as Json[]
    expect(history[0]!.changes).toEqual([
      expect.objectContaining({
        field: "warranty",
        from: { kind: "store", duration: null, covers: null },
        to: { kind: "custom", duration: "P18M", covers: "Fallas de fábrica." },
      }),
    ])
    // «La de la tienda» no deja plazo propio.
    const back = await call("rosa", "PATCH", url, {
      warranty: { kind: "store", duration: "P1Y", covers: "algo" },
    })
    expect(back.json.product.warranty).toEqual({ kind: "store", duration: null, covers: null })
  })
})

describe("el cambio de Andrea, con recojo en el mismo viaje", () => {
  it("solicitado → aprobado → recogido al entregar el cambio → revisado: vuelve al stock al revisar", async () => {
    const original = await delivered([{ variantId: ids.z37, quantity: 1 }])
    const before37 = (await stockOf(ids.z37)).stock
    const asked = await ask(original.id, {
      said: "me quedó chica, ¿me la cambias por una 38?",
      returns: [{ variantId: ids.z37, quantity: 1 }],
      takes: [{ variantId: ids.z38, quantity: 1 }],
    })
    expect(asked.status).toBe(201)
    const kase = asked.json.case as Json
    expect(kase).toMatchObject({
      state: "requested",
      stage: "Cambio por aprobar",
      check: { inside: true, dueCents: 0, moneyCents: 0, shippingPayer: "store" },
      toDo: { kind: "approve" },
      approver: "persona",
    })
    expect(kase.sofi).toContain("Una persona del equipo lo confirma")
    expect(kase.path.map((s: Json) => s.status)).toEqual([
      "done",
      "current",
      "pending",
      "pending",
      "pending",
    ])
    // «Te toca» lo tiene (en espera de su cajón), para quien atiende.
    const home = await call("lucia", "GET", `${base}/home`)
    expect(
      home.json.toDo.some(
        (r: Json) => r.kind === "return_case" && r.caseId === kase.id && r.step === "approve",
      ),
    ).toBe(true)

    const approved = await call("lucia", "POST", `${base}/returns/${kase.id}/approve`, {})
    expect(approved.status).toBe(200)
    const after = approved.json.case as Json
    expect(after).toMatchObject({ state: "approved", stage: "Cambio por recoger" })
    expect(after.exchange).toBeTruthy()
    // El entregado no se toca.
    const stillDelivered = await orderOf(original.id)
    expect(stillDelivered).toMatchObject({ state: "delivered", totalCents: original.totalCents })
    expect(stillDelivered.cases).toEqual([
      expect.objectContaining({ id: kase.id, state: "approved" }),
    ])
    // El cambio sale como cualquier pedido: el repartidor lleva la 38 y, en el mismo viaje, recoge la 37.
    const exchange = await orderOf(after.exchange.id)
    expect(exchange).toMatchObject({ totalCents: 0, exchangeOf: { id: original.id } })
    const delivering = await call("lucia", "POST", `${base}/orders/${exchange.id}/delivered`, {})
    expect(delivering.status).toBe(200)
    expect((await orderOf(exchange.id)).step).toBe("picked_up")
    const received = await caseOf(kase.id)
    expect(received).toMatchObject({ state: "received", toDo: { kind: "review" } })
    // Todavía no entra al stock: eso lo decide la revisión.
    expect((await stockOf(ids.z37)).stock).toBe(before37)

    const reviewed = await call("lucia", "POST", `${base}/returns/${kase.id}/review`, {
      lines: [{ variantId: ids.z37, outcome: "sellable" }],
    })
    expect(reviewed.status).toBe(200)
    expect(reviewed.json.case).toMatchObject({ state: "closed", stage: "Terminado" })
    const kardex = await stockOf(ids.z37)
    expect(kardex.stock).toBe(before37 + 1)
    expect(kardex.movements[0]).toMatchObject({ kind: "return", quantity: 1 })
    expect((await orderOf(exchange.id)).step).toBe("delivered")
    // Revisar dos veces no vuelve a mover el stock.
    const again = await call("lucia", "POST", `${base}/returns/${kase.id}/review`, {
      lines: [{ variantId: ids.z37, outcome: "sellable" }],
    })
    expect(again.status).toBe(409)
  })
})

describe("una devolución que vuelve con falla", () => {
  it("el recojo es una etapa del viaje, y lo de garantía entra y sale del kardex con su motivo", async () => {
    const original = await delivered([{ variantId: ids.z39, quantity: 1 }], {
      customerName: "Gabriela Ruiz",
    })
    const before = (await stockOf(ids.z39)).stock
    const kase = (
      await ask(original.id, {
        kind: "return",
        motive: "fault",
        said: "se despegó la suela",
        // Prefiere su dinero, no el saldo a favor que Sofi ofrece primero.
        wants: "original_method",
        returns: [{ variantId: ids.z39, quantity: 1 }],
      })
    ).json.case as Json
    expect(kase.check).toMatchObject({
      inside: true,
      fault: true,
      limitDays: 90,
      moneyCents: 12900,
    })
    const approved = (await call("lucia", "POST", `${base}/returns/${kase.id}/approve`, {})).json
      .case as Json
    const trip = await orderOf(approved.exchange.id)
    // El viaje de una devolución no lleva nada: está «Por recoger», no se empaca.
    expect(trip.step).toBe("to_pick_up")
    expect(trip.totalCents).toBe(-12900)
    const received = await call("lucia", "POST", `${base}/returns/${kase.id}/received`, {
      note: "Sin caja, suela despegada en el talón",
    })
    expect(received.json.case).toMatchObject({
      state: "received",
      receivedNote: "Sin caja, suela despegada en el talón",
    })
    expect((await orderOf(trip.id)).step).toBe("picked_up")
    // Dañado o garantía piden su motivo.
    const noNote = await call("lucia", "POST", `${base}/returns/${kase.id}/review`, {
      lines: [{ variantId: ids.z39, outcome: "warranty" }],
    })
    expect(noNote.status).toBe(400)
    const reviewed = await call("lucia", "POST", `${base}/returns/${kase.id}/review`, {
      lines: [{ variantId: ids.z39, outcome: "warranty", note: "Suela despegada: al proveedor" }],
    })
    expect(reviewed.status).toBe(200)
    // Vuelve dinero: espera a quien lo devuelve (por su medio).
    expect(reviewed.json.case).toMatchObject({ state: "reviewed", stage: "Dinero por devolver" })
    const kardex = await stockOf(ids.z39)
    expect(kardex.stock).toBe(before)
    // Los dos del mismo paso (misma hora): entra como devolución y sale como garantía, con su motivo.
    const step = (kardex.movements as Json[]).slice(0, 2)
    expect(step.map((m) => [m.kind, m.quantity]).sort()).toEqual([
      ["return", 1],
      ["warranty", -1],
    ])
    expect(step.find((m) => m.kind === "warranty")?.reason).toBe("Suela despegada: al proveedor")
  })
})

describe("fuera de la política", () => {
  it("Jimena: 12 días de 7; si insiste, una persona decide con su motivo y queda el aviso", async () => {
    const original = await delivered([{ variantId: ids.z38, quantity: 1 }], {
      customerName: "Jimena Prado",
    })
    // Se entregó hace 12 días.
    await db.ownerDb
      .update(orderEvent)
      .set({ createdAt: new Date(Date.now() - 12 * 86_400_000) })
      .where(and(eq(orderEvent.orderId, original.id), eq(orderEvent.action, "delivered")))
    const kase = (
      await ask(original.id, {
        motive: "too_big",
        returns: [{ variantId: ids.z38, quantity: 1 }],
        takes: [{ variantId: ids.z37, quantity: 1 }],
      })
    ).json.case as Json
    expect(kase.check.outside).toEqual({
      code: "past_deadline",
      text: "Pasó el plazo: 12 días de 7",
    })
    expect(kase.stage).toBe("Fuera de tu política")
    // No se aprueba sin excepción; lo pidió una persona, así que le toca decidirlo (lo de Sofi espera
    // a que la clienta insista).
    expect((await call("lucia", "POST", `${base}/returns/${kase.id}/approve`, {})).status).toBe(409)
    expect(kase.toDo).toMatchObject({ kind: "decide" })
    const noReason = await call("lucia", "POST", `${base}/returns/${kase.id}/decide`, {
      decision: "yes",
      note: "",
    })
    expect(noReason.status).toBe(400)
    const decided = await call("lucia", "POST", `${base}/returns/${kase.id}/decide`, {
      decision: "yes",
      note: "Clienta frecuente; solo las usó en casa",
    })
    expect(decided.json.case).toMatchObject({
      state: "approved",
      exception: true,
      decisionNote: "Clienta frecuente; solo las usó en casa",
    })
    const history = (await orderOf(original.id)).events as Json[]
    expect(
      history.some((e) => e.action === "notice" && String(e.detail.text).includes("excepción")),
    ).toBe(true)
  })

  it("decir que no la deja «No se hizo», con su motivo, y Sofi se lo comunica", async () => {
    const original = await delivered([{ variantId: ids.z38, quantity: 1 }], {
      customerName: "Rocío Vega",
    })
    await db.ownerDb
      .update(orderEvent)
      .set({ createdAt: new Date(Date.now() - 20 * 86_400_000) })
      .where(and(eq(orderEvent.orderId, original.id), eq(orderEvent.action, "delivered")))
    const kase = (
      await ask(original.id, {
        kind: "return",
        motive: "unwanted",
        returns: [{ variantId: ids.z38, quantity: 1 }],
      })
    ).json.case as Json
    const decided = await call("lucia", "POST", `${base}/returns/${kase.id}/decide`, {
      decision: "no",
      note: "Pasó el plazo y ya tuvo uso",
    })
    expect(decided.json.case).toMatchObject({
      state: "rejected",
      stage: "No se hizo",
      exchange: null,
    })
    const history = (await orderOf(original.id)).events as Json[]
    expect(
      history.some(
        (e) => e.action === "notice" && String(e.detail.text).includes("esta vez no podemos"),
      ),
    ).toBe(true)
  })
})

/** Una foto de verdad, de 1 × 1: el servidor mira sus primeros bytes. */
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
)

describe("las fotos del caso, en el bucket de las clientas (ADR 0246)", () => {
  const photoRequest = async (who: Who | null, method: string, path: string, body?: Buffer) => {
    const response = await app.request(`${SERVER}${path}`, {
      method,
      headers: {
        origin: WEB,
        ...(who ? { authorization: `Bearer ${await tokenFor(who)}` } : {}),
        ...(body ? { "content-type": "image/png" } : {}),
      },
      ...(body ? { body: new Uint8Array(body) } : {}),
    })
    return { status: response.status, response }
  }

  it("la foto va al bucket de las clientas, en la carpeta de la clienta; la base guarda solo su clave", async () => {
    const original = await delivered([{ variantId: ids.z37, quantity: 1 }], {
      customerName: "Elena Paz",
      customerPhone: "+51 912 345 777",
    })
    const asked = await ask(original.id, {
      returns: [{ variantId: ids.z37, quantity: 1 }],
      takes: [{ variantId: ids.z38, quantity: 1 }],
    })
    expect(asked.status).toBe(201)
    const caseId = asked.json.case.id as string
    const [row] = await db.ownerDb
      .select({ customerId: saleOrder.customerId })
      .from(saleOrder)
      .where(eq(saleOrder.id, original.id))
    expect(row?.customerId).toBeTruthy()

    const before = buckets.store.files.size
    const sent = await photoRequest("lucia", "POST", `${base}/returns/${caseId}/photos`, PNG)
    expect(sent.status).toBe(200)

    const [saved] = await db.ownerDb
      .select({ id: returnCasePhoto.id, key: returnCasePhoto.photoKey })
      .from(returnCasePhoto)
      .where(eq(returnCasePhoto.caseId, caseId))
    expect(saved?.key).toBe(
      `stores/${storeId}/customers/${row!.customerId}/returns/${caseId}/photos/${saved!.id}`,
    )
    // En el bucket de las clientas y en ninguna otra parte: ni en el de la tienda ni en la base.
    expect(buckets.attachments.files.get(saved!.key)?.bytes).toEqual(new Uint8Array(PNG))
    expect(buckets.store.files.size).toBe(before)
    const columns = await db.ownerDb.execute<{ column_name: string }>(
      sql`select column_name from information_schema.columns where table_name = 'return_case_photo'`,
    )
    expect(columns.map((c) => c.column_name)).not.toContain("photo")

    // Quien atiende la baja desde el servidor, sin enlace firmado.
    const down = await photoRequest("lucia", "GET", `${base}/returns/${caseId}/photos/${saved!.id}`)
    expect(down.status).toBe(200)
    expect(down.response.headers.get("content-type")).toBe("image/png")
    expect(Buffer.from(await down.response.arrayBuffer())).toEqual(PNG)

    // Quien no ve el caso no baja la foto: sin cuenta, de otra tienda ni con otra foto.
    const path = `${base}/returns/${caseId}/photos/${saved!.id}`
    expect((await photoRequest(null, "GET", path)).status).toBe(401)
    const outsider = await photoRequest("ana", "GET", path)
    expect(outsider.status).toBeGreaterThanOrEqual(400)
    expect(outsider.status).toBeLessThan(500)
    expect(
      (await photoRequest("ana", "POST", path.replace(/\/photos\/.*/, "/photos"), PNG)).status,
    ).toBeGreaterThanOrEqual(400)
    expect(
      (await photoRequest("lucia", "GET", `${base}/returns/${caseId}/photos/${randomUUID()}`))
        .status,
    ).toBe(404)

    // La base no deja guardar la clave de otra tienda, de otro caso ni de cualquier carpeta.
    const lucia = { userId: people.lucia.id, email: people.lucia.email, storeId }
    const insert = (photoKey: string) =>
      withPerson(db.appDb, lucia, (tx) =>
        tx.insert(returnCasePhoto).values({
          storeId,
          caseId,
          kind: "fault",
          photoType: "image/png",
          photoKey,
          createdBy: lucia.userId,
        }),
      )
    const folder = `stores/${storeId}/customers/${row!.customerId}`
    for (const bad of [
      `stores/${randomUUID()}/customers/${row!.customerId}/returns/${caseId}/photos/${randomUUID()}`,
      `${folder}/returns/${randomUUID()}/photos/${randomUUID()}`,
      `${folder}/payments/${randomUUID()}/receipt/${randomUUID()}`,
      `stores/${storeId}/brand/logo/${randomUUID()}`,
    ])
      await expect(insert(bad)).rejects.toThrow()
    await insert(`${folder}/returns/${caseId}/photos/${randomUUID()}`)

    // La foto de un caso no se baja por el de otro.
    const other = await ask(
      (await delivered([{ variantId: ids.z38, quantity: 1 }], { customerName: "Ruth Gil" })).id,
      {
        returns: [{ variantId: ids.z38, quantity: 1 }],
        takes: [{ variantId: ids.z39, quantity: 1 }],
      },
    )
    expect(
      (
        await photoRequest(
          "lucia",
          "GET",
          `${base}/returns/${other.json.case.id}/photos/${saved!.id}`,
        )
      ).status,
    ).toBe(404)

    // Al borrar el caso, la base anota la foto para borrarla del bucket (`media_trash`).
    await db.ownerDb.delete(returnCase).where(eq(returnCase.id, caseId))
    const trash = await db.ownerDb.execute<{ object_key: string }>(
      sql`select object_key from media_trash where object_key = ${saved!.key}`,
    )
    expect(trash).toHaveLength(1)
  })

  it("un archivo que no es foto no entra ni deja nada en el bucket", async () => {
    const original = await delivered([{ variantId: ids.z37, quantity: 1 }], {
      customerName: "Mirta Lazo",
    })
    const asked = await ask(original.id, {
      returns: [{ variantId: ids.z37, quantity: 1 }],
      takes: [{ variantId: ids.z38, quantity: 1 }],
    })
    const caseId = asked.json.case.id as string
    const files = buckets.attachments.files.size
    const notPhoto = await photoRequest(
      "lucia",
      "POST",
      `${base}/returns/${caseId}/photos`,
      Buffer.from("no soy una foto"),
    )
    expect(notPhoto.status).toBe(400)
    expect(buckets.attachments.files.size).toBe(files)
    const none = await db.ownerDb
      .select({ id: returnCasePhoto.id })
      .from(returnCasePhoto)
      .where(eq(returnCasePhoto.caseId, caseId))
    expect(none).toHaveLength(0)
  })
})

describe("lo que vuelve, una vez", () => {
  it("no se pide de nuevo lo que ya espera aprobación", async () => {
    const original = await delivered([{ variantId: ids.z37, quantity: 1 }], {
      customerName: "Nadia Flores",
    })
    const first = await ask(original.id, {
      returns: [{ variantId: ids.z37, quantity: 1 }],
      takes: [{ variantId: ids.z38, quantity: 1 }],
    })
    expect(first.status).toBe(201)
    const second = await ask(original.id, {
      kind: "return",
      returns: [{ variantId: ids.z37, quantity: 1 }],
    })
    expect(second.status).toBe(400)
    expect(second.json.error.fields["returns.0.quantity"]).toBe("Ya vuelve en otro cambio")
  })
})

describe("el saldo a favor (dinero)", () => {
  it("Sandra cambia por algo más barato: lo que sobra queda a su favor al revisar, y su ficha lo dice", async () => {
    const original = await delivered([{ variantId: ids.z37, quantity: 1 }], {
      customerName: "Sandra Paz",
    })
    const kase = (
      await ask(original.id, {
        motive: "other_model",
        way: "store",
        returns: [{ variantId: ids.z37, quantity: 1 }],
        takes: [{ variantId: ids.s36, quantity: 1 }],
      })
    ).json.case as Json
    // «Si lo nuevo cuesta menos, la diferencia le queda como saldo a favor» (la recomendada).
    expect(kase.check).toMatchObject({ moneyCents: 3000, money: "store_credit", moneyChoice: false })
    const approved = (await call("lucia", "POST", `${base}/returns/${kase.id}/approve`, {})).json
      .case as Json
    expect(approved.toDo).toMatchObject({ kind: "receive" })
    await call("lucia", "POST", `${base}/returns/${kase.id}/received`, { note: "Con su caja" })
    const reviewed = await call("lucia", "POST", `${base}/returns/${kase.id}/review`, {
      lines: [{ variantId: ids.z37, outcome: "sellable" }],
    })
    expect(reviewed.json.case).toMatchObject({ state: "closed", stage: "Terminado" })
    // En el pedido del cambio queda como lo devuelto: el saldo único dice que ya no sobra nada.
    const exchange = await orderOf(approved.exchange.id)
    expect(exchange.balance).toMatchObject({ overCents: 0, refundedCents: 3000 })
    expect(exchange.refunds).toEqual([
      expect.objectContaining({ amountCents: 3000, methodName: "Saldo a favor" }),
    ])
    const ficha = (await call("lucia", "GET", `${base}/customers/${original.customerId}`)).json
      .customer as Json
    expect(ficha.credit.leftCents).toBe(3000)
    expect(ficha.credit.items[0]).toMatchObject({ amountCents: 3000, expired: false })
    // Vence a los 6 meses, como la recomendada.
    expect(new Date(ficha.credit.items[0].expiresAt).getTime()).toBeGreaterThan(
      Date.now() + 150 * 86_400_000,
    )
    // Caja lo muestra aparte: no es dinero de la caja.
    const box = (await call("rosa", "GET", `${base}/cash`)).json as Json
    expect(box.credits.leftCents).toBeGreaterThanOrEqual(3000)
    expect(box.credits.movements.some((m: Json) => m.kind === "dejado" && m.cents === 3000)).toBe(
      true,
    )
    const history = (await orderOf(original.id)).events as Json[]
    expect(
      history.some((e) => e.action === "notice" && String(e.detail.text).includes("a favor")),
    ).toBe(true)
  })

  it("se usa solo en su próxima compra; si se anula, vuelve a ser suyo; si vence, ya no", async () => {
    const original = await delivered([{ variantId: ids.z38, quantity: 1 }], {
      customerName: "Kiara Soto",
    })
    const kase = (
      await ask(original.id, {
        kind: "return",
        motive: "unwanted",
        way: "store",
        wants: "store_credit",
        returns: [{ variantId: ids.z38, quantity: 1 }],
      })
    ).json.case as Json
    await call("lucia", "POST", `${base}/returns/${kase.id}/approve`, {})
    await call("lucia", "POST", `${base}/returns/${kase.id}/received`, {})
    await call("lucia", "POST", `${base}/returns/${kase.id}/review`, {
      lines: [{ variantId: ids.z38, outcome: "sellable" }],
    })
    const reportBefore = (await call("rosa", "GET", `${base}/reports`)).json as Json
    // Su próxima compra: la zapatilla (S/ 129 + S/ 12 de envío) menos sus S/ 129 a favor.
    const next = await call("lucia", "POST", `${base}/orders`, {
      customerId: original.customerId,
      customerName: "Kiara Soto",
      channel: "whatsapp",
      address: "Av. Benavides 1200, Miraflores",
      lines: [{ variantId: ids.z39, quantity: 1 }],
      deliveryMethodId: ids.reparto,
      paymentMethodId: ids.efectivo,
      deliverOn: null,
    })
    expect(next.status).toBe(201)
    const used = await orderOf(next.json.order.id)
    expect(used).toMatchObject({ creditCents: 12900, totalCents: 1200 })
    const ficha = async () =>
      (
        (await call("lucia", "GET", `${base}/customers/${original.customerId}`)).json
          .customer as Json
      ).credit
    expect((await ficha()).leftCents).toBe(0)
    // El saldo a favor no es dinero que entra ni que sale: Reportes no lo resta como devuelto.
    expect(reportBefore.sold.refundedCents).toBe(
      (await call("rosa", "GET", `${base}/reports`)).json.sold.refundedCents,
    )
    // Anulado, vuelve a ser suyo.
    const cancel = await call("lucia", "POST", `${base}/orders/${used.id}/cancel`, {
      reason: "Se equivocó de talla",
    })
    expect(cancel.status).toBe(200)
    expect((await ficha()).leftCents).toBe(12900)
    // Vencido, ya no se usa: ni en la ficha ni en la base.
    const [credit] = await db.ownerDb.execute<{ id: string }>(
      sql`select id from customer_credit where case_id = ${kase.id}`,
    )
    await db.ownerDb.execute(
      sql`update customer_credit set created_at = now() - interval '200 days', expires_at = now() - interval '1 day' where id = ${credit!.id}`,
    )
    expect(await ficha()).toMatchObject({
      leftCents: 0,
      items: [expect.objectContaining({ expired: true })],
    })
    const later = await call("lucia", "POST", `${base}/orders`, {
      customerId: original.customerId,
      customerName: "Kiara Soto",
      channel: "whatsapp",
      address: "Av. Benavides 1200, Miraflores",
      lines: [{ variantId: ids.z39, quantity: 1 }],
      deliveryMethodId: ids.reparto,
      paymentMethodId: ids.efectivo,
      deliverOn: null,
    })
    expect((await orderOf(later.json.order.id)).creditCents).toBe(0)
    await expect(
      db.ownerDb.execute(
        sql`update sale_order set credit_id = ${credit!.id}, credit_cents = 100, total_cents = total_cents - 100 where id = ${later.json.order.id}`,
      ),
    ).rejects.toThrow()
  })
})

describe("devolver el dinero (dinero)", () => {
  it("con Yape o efectivo, la persona lo devuelve desde su app y toca «Ya lo devolví»", async () => {
    const original = await delivered([{ variantId: ids.z38, quantity: 1 }], {
      customerName: "Daniela Ríos",
    })
    const kase = (
      await ask(original.id, {
        kind: "return",
        motive: "unwanted",
        way: "store",
        wants: "original_method",
        returns: [{ variantId: ids.z38, quantity: 1 }],
      })
    ).json.case as Json
    // El dinero vuelve después de recibir y revisar, nunca antes.
    await call("lucia", "POST", `${base}/returns/${kase.id}/approve`, {})
    expect(
      (await call("lucia", "POST", `${base}/returns/${kase.id}/refund`, { via: "original_method" }))
        .status,
    ).toBe(409)
    await call("lucia", "POST", `${base}/returns/${kase.id}/received`, {})
    await call("lucia", "POST", `${base}/returns/${kase.id}/review`, {
      lines: [{ variantId: ids.z38, outcome: "sellable" }],
    })
    expect((await caseOf(kase.id)).toDo).toMatchObject({ kind: "refund", label: "Ya lo devolví" })
    const before = (await call("rosa", "GET", `${base}/reports`)).json.sold.refundedCents as number
    const done = await call("lucia", "POST", `${base}/returns/${kase.id}/refund`, {
      via: "original_method",
    })
    expect(done.status).toBe(200)
    expect(done.json.case).toMatchObject({ state: "closed", toDo: null })
    const exchange = await orderOf(done.json.case.exchange.id)
    expect(exchange.balance).toMatchObject({ overCents: 0, refundedCents: 12900 })
    expect(exchange.refunds).toEqual([
      expect.objectContaining({ amountCents: 12900, methodName: "Efectivo" }),
    ])
    // Reportes deja de contarlo como vendido; no se devuelve dos veces.
    expect((await call("rosa", "GET", `${base}/reports`)).json.sold.refundedCents).toBe(
      before + 12900,
    )
    expect(
      (await call("lucia", "POST", `${base}/returns/${kase.id}/refund`, { via: "original_method" }))
        .status,
    ).toBe(409)
  })

  it("«ella elige» sin respuesta: el aviso le pregunta y al revisar se anota lo que eligió", async () => {
    const original = await delivered([{ variantId: ids.z38, quantity: 1 }], {
      customerName: "Paola Elige",
    })
    const kase = (
      await ask(original.id, {
        kind: "return",
        motive: "unwanted",
        way: "store",
        returns: [{ variantId: ids.z38, quantity: 1 }],
      })
    ).json.case as Json
    expect(kase.check).toMatchObject({ moneyChoice: true })
    const notice = await call("lucia", "POST", `${base}/returns/${kase.id}/notice-preview`, {
      action: "approve",
    })
    expect(notice.json.text).toContain("¿prefieres saldo a favor para otra compra o que te devolvamos tu dinero?")
    await call("lucia", "POST", `${base}/returns/${kase.id}/approve`, {})
    expect((await caseOf(kase.id)).path.at(-1)).toMatchObject({
      label: "Saldo a favor o su dinero",
      next: { name: "Una persona" },
    })
    await call("lucia", "POST", `${base}/returns/${kase.id}/received`, {})
    // gestorIA no elige por ella: sin lo que eligió, la revisión no se guarda.
    const lines = [{ variantId: ids.z38, outcome: "sellable" }]
    const blank = await call("lucia", "POST", `${base}/returns/${kase.id}/review`, { lines })
    expect(blank.status).toBe(400)
    expect(blank.json.error.fields).toHaveProperty("wants")
    expect((await caseOf(kase.id)).state).toBe("received")
    const done = await call("lucia", "POST", `${base}/returns/${kase.id}/review`, {
      lines,
      wants: "original_method",
    })
    expect(done.status).toBe(200)
    expect((await caseOf(kase.id)).toDo).toMatchObject({ kind: "refund", label: "Ya lo devolví" })
  })

  /** Un pedido entregado que se pagó por el link (la pasarela), con su ficha, ya revisado. */
  async function paidByLink(name: string, ref: string) {
    const [ficha] = await db.ownerDb
      .insert(customer)
      .values({ storeId, name, createdBy: "u-rosa" })
      .returning({ id: customer.id })
    const [{ next }] = (await db.ownerDb.execute(
      sql`select coalesce(max(number), 0) + 1 as next from sale_order where store_id = ${storeId}`,
    )) as unknown as [{ next: number }]
    const [order] = await db.ownerDb
      .insert(saleOrder)
      .values({
        storeId,
        number: Number(next),
        state: "delivered",
        channel: "whatsapp",
        customerId: ficha!.id,
        customerName: name,
        address: "Calle Mercaderes 120, Arequipa",
        deliveryMethodId: ids.reparto,
        deliveryName: "Reparto en Lima",
        deliveryType: "DeliveryModeOwnFleet",
        deliveryListCents: 1200,
        deliveryCents: 1200,
        paymentName: "Link de pago",
        paymentCollection: "link",
        itemsAutoCents: 12900,
        subtotalCents: 12900,
        totalCents: 14100,
        createdBy: "u-rosa",
      })
      .returning()
    const [variant] = await db.ownerDb
      .select()
      .from(productVariant)
      .where(eq(productVariant.id, ids.z37))
    await db.ownerDb.insert(saleOrderLine).values({
      storeId,
      orderId: order!.id,
      position: 0,
      productId: variant!.productId,
      variantId: ids.z37,
      productName: "Zapatilla urbana",
      variantName: "37",
      sku: "ZAP-37",
      quantity: 1,
      listUnitCents: 12900,
      autoUnitCents: 12900,
      floorUnitCents: 12900,
      unitCents: 12900,
    })
    await db.ownerDb.insert(orderPayment).values({
      storeId,
      orderId: order!.id,
      kind: "link",
      status: "confirmed",
      amountCents: 14100,
      methodName: "Link de pago",
      methodType: "68",
      provider: "mercadopago",
      providerRef: ref,
      reviewedAt: new Date(),
    })
    await db.ownerDb
      .insert(orderEvent)
      .values({ storeId, orderId: order!.id, actorUserId: "u-rosa", action: "delivered" })
    const kase = (
      await ask(order!.id, {
        kind: "return",
        motive: "unwanted",
        way: "agency",
        agency: "Shalom",
        wants: "original_method",
        returns: [{ variantId: ids.z37, quantity: 1 }],
      })
    ).json.case as Json
    await call("lucia", "POST", `${base}/returns/${kase.id}/approve`, {})
    await call("lucia", "POST", `${base}/returns/${kase.id}/received`, { tracking: "SH-55120" })
    await call("lucia", "POST", `${base}/returns/${kase.id}/review`, {
      lines: [{ variantId: ids.z37, outcome: "sellable" }],
    })
    return kase.id as string
  }

  it("con la pasarela, «Aprobar la devolución» la hace sola, una vez; si no se sabe, no la repite a ciegas", async () => {
    await db.ownerDb
      .insert(storePaymentLink)
      .values({
        storeId,
        provider: "mercadopago",
        accessTokenEnc: sealSecret(linkDeps.secretsKey!, storeId, "token-de-la-tienda"),
        mode: "live",
        hint: "7777",
        connectedBy: "u-rosa",
      })
      .onConflictDoNothing()
    const renata = await paidByLink("Renata Flores", "pay-renata")
    expect((await caseOf(renata)).toDo).toMatchObject({
      kind: "refund",
      label: "Aprobar la devolución",
    })
    // Se cortó: no se sabe si la hizo. Queda en duda, sin anotar nada y sin volver a pedirla sola.
    gateway.answer = "se_corta"
    const unsure = await call("lucia", "POST", `${base}/returns/${renata}/refund`, {
      via: "gateway",
    })
    expect(unsure.status).toBe(200)
    expect(unsure.json.case).toMatchObject({
      state: "reviewed",
      refund: { attempt: "in_doubt", cents: 12900 },
      // Sigue siendo de quien devuelve: «Ya salió» o pedirla otra vez.
      toDo: { kind: "refund" },
    })
    expect(gateway.refunds).toHaveLength(1)
    // En el libro del dinero está en curso: ya no falta devolverlo, y tampoco se devolvió.
    const doubt = await orderOf(unsure.json.case.exchange.id)
    expect(doubt.refunds).toEqual([
      expect.objectContaining({ amountCents: 12900, status: "in_progress" }),
    ])
    const [ledger] = await db.ownerDb
      .select()
      .from(orderBalance)
      .where(eq(orderBalance.orderId, unsure.json.case.exchange.id))
    expect(ledger).toMatchObject({ overCents: 0, refundedCents: 0, refundingCents: 12900 })
    // Tampoco se anota a mano desde el pedido mientras tanto.
    expect(
      (
        await call("lucia", "POST", `${base}/orders/${unsure.json.case.exchange.id}/return`, {
          amountCents: 12900,
        })
      ).status,
    ).toBe(409)
    // Mientras está en duda, no se devuelve también a mano.
    expect(
      (await call("lucia", "POST", `${base}/returns/${renata}/refund`, { via: "original_method" }))
        .status,
    ).toBe(409)
    // La persona la vuelve a pedir: la misma clave, así el proveedor no devuelve dos veces.
    gateway.answer = "done"
    const done = await call("lucia", "POST", `${base}/returns/${renata}/refund`, {
      via: "gateway",
    })
    expect(done.json.case).toMatchObject({ state: "closed", refund: null })
    expect(gateway.refunds).toHaveLength(2)
    expect(gateway.refunds[0]).toEqual(gateway.refunds[1])
    expect(gateway.refunds[0]).toMatchObject({ paymentRef: "pay-renata", amountCents: 12900 })
    const exchange = await orderOf(done.json.case.exchange.id)
    expect(exchange.refunds).toEqual([
      expect.objectContaining({ amountCents: 12900, methodName: "Link de pago", status: "done" }),
    ])
    const [settled] = await db.ownerDb
      .select()
      .from(orderBalance)
      .where(eq(orderBalance.orderId, done.json.case.exchange.id))
    expect(settled).toMatchObject({ overCents: 0, refundedCents: 12900, refundingCents: 0 })
    expect(
      (await call("lucia", "POST", `${base}/returns/${renata}/refund`, { via: "gateway" })).status,
    ).toBe(409)
    expect(gateway.refunds).toHaveLength(2)
  })

  it("después de un no, pedirla otra vez lleva una clave nueva (con la misma, repetiría el no)", async () => {
    const paola = await paidByLink("Paola Díaz", "pay-paola")
    gateway.answer = "rejected"
    const no = await call("lucia", "POST", `${base}/returns/${paola}/refund`, { via: "gateway" })
    expect(no.json.case).toMatchObject({ state: "reviewed", refund: { attempt: "rejected" } })
    gateway.answer = "done"
    const done = await call("lucia", "POST", `${base}/returns/${paola}/refund`, {
      via: "gateway",
    })
    expect(done.json.case).toMatchObject({ state: "closed" })
    const [first, second] = gateway.refunds.slice(-2)
    expect(first!.paymentRef).toBe("pay-paola")
    expect(second!.idempotencyKey).not.toBe(first!.idempotencyKey)
  })

  it("en duda, si en su panel se ve que salió, se anota sin volver a pedirla", async () => {
    const vale = await paidByLink("Valeria Ríos", "pay-valeria")
    gateway.answer = "in_doubt"
    await call("lucia", "POST", `${base}/returns/${vale}/refund`, { via: "gateway" })
    const calls = gateway.refunds.length
    const confirmed = await call("lucia", "POST", `${base}/returns/${vale}/refund`, {
      via: "gateway",
      confirmed: true,
    })
    expect(confirmed.json.case).toMatchObject({ state: "closed" })
    expect(gateway.refunds).toHaveLength(calls)
    gateway.answer = "done"
  })
})

describe("lo que trae a la tienda, y anular el pedido del cambio", () => {
  it("«Entregado» no da por recibido lo que trae a la tienda: eso es «Ya llegó», y el cambio sigue en preparación", async () => {
    const original = await delivered([{ variantId: ids.z37, quantity: 1 }], {
      customerName: "Lorena Paz",
    })
    const kase = (
      await ask(original.id, {
        way: "store",
        returns: [{ variantId: ids.z37, quantity: 1 }],
        takes: [{ variantId: ids.z38, quantity: 1 }],
      })
    ).json.case as Json
    const approved = (await call("lucia", "POST", `${base}/returns/${kase.id}/approve`, {})).json
      .case as Json
    // Dejó la 37 en la tienda antes de llevarse la 38: el pedido del cambio sigue en su paso.
    await call("lucia", "POST", `${base}/returns/${kase.id}/received`, {})
    expect((await orderOf(approved.exchange.id)).step).not.toBe("picked_up")
    // Al entregar la 38, el caso no se recibe dos veces y el pedido queda «Recogido» (por revisar).
    const delivering = await call(
      "lucia",
      "POST",
      `${base}/orders/${approved.exchange.id}/delivered`,
      {},
    )
    expect(delivering.status).toBe(200)
    expect((await caseOf(kase.id)).state).toBe("received")
    expect((await orderOf(approved.exchange.id)).step).toBe("picked_up")

    // Otro por tienda: entregar lo nuevo antes de que llegue lo otro no lo da por recibido.
    const second = await delivered([{ variantId: ids.z39, quantity: 1 }], {
      customerName: "Lorena Paz",
    })
    const other = (
      await ask(second.id, {
        way: "store",
        returns: [{ variantId: ids.z39, quantity: 1 }],
        takes: [{ variantId: ids.z38, quantity: 1 }],
      })
    ).json.case as Json
    const ok = (await call("lucia", "POST", `${base}/returns/${other.id}/approve`, {})).json
      .case as Json
    await call("lucia", "POST", `${base}/orders/${ok.exchange.id}/delivered`, {})
    expect(await caseOf(other.id)).toMatchObject({ state: "approved", toDo: { kind: "receive" } })
  })

  it("anular el pedido del cambio deja el caso «No se hizo» y lo que iba a volver puede volver en otro; si ya volvió, no se anula", async () => {
    const original = await delivered([{ variantId: ids.z38, quantity: 1 }], {
      customerName: "Mónica Luna",
    })
    const asking = {
      returns: [{ variantId: ids.z38, quantity: 1 }],
      takes: [{ variantId: ids.z39, quantity: 1 }],
    }
    const kase = (await ask(original.id, asking)).json.case as Json
    const approved = (await call("lucia", "POST", `${base}/returns/${kase.id}/approve`, {})).json
      .case as Json
    const cancelled = await call("rosa", "POST", `${base}/orders/${approved.exchange.id}/cancel`, {
      reason: "La clienta ya no quiere el cambio",
    })
    expect(cancelled.status).toBe(200)
    const after = await caseOf(kase.id)
    expect(after).toMatchObject({ state: "rejected", stage: "No se hizo", toDo: null })
    expect(after.path.find((s: Json) => s.step === "approved").label).toBe("Aprobado")
    // Lo que iba a volver puede volver en otro caso.
    const again = await ask(original.id, asking)
    expect(again.status).toBe(201)
    const approvedAgain = (
      await call("lucia", "POST", `${base}/returns/${again.json.case.id}/approve`, {})
    ).json.case as Json
    // Ya volvió: no se anula sin revisarlo.
    await call("lucia", "POST", `${base}/orders/${approvedAgain.exchange.id}/delivered`, {})
    const blocked = await call(
      "rosa",
      "POST",
      `${base}/orders/${approvedAgain.exchange.id}/cancel`,
      { reason: "Error" },
    )
    expect([409, 400]).toContain(blocked.status)
    expect((await caseOf(again.json.case.id)).state).toBe("received")
  })
})

describe("antes de confirmar: lo que dice la política y el aviso", () => {
  it("la vista previa no guarda nada; el aviso se ve antes, y sin «Que Sofi le avise» no queda", async () => {
    const original = await delivered([{ variantId: ids.z37, quantity: 1 }], {
      customerName: "Carla Mendoza",
    })
    const body = {
      returns: [{ variantId: ids.z37, quantity: 1 }],
      takes: [{ variantId: ids.z38, quantity: 1 }],
    }
    const preview = await call("lucia", "POST", `${base}/orders/${original.id}/returns/preview`, {
      kind: "exchange",
      motive: "too_small",
      way: "pickup",
      ...body,
    })
    expect(preview.status).toBe(200)
    expect(preview.json.preview).toMatchObject({ check: { inside: true }, approver: "persona" })
    expect(preview.json.preview.policy.join(" ")).toContain("Cambio · hasta 7 días")
    expect((await orderOf(original.id)).cases).toEqual([])
    const kase = (await ask(original.id, body)).json.case as Json
    expect(kase.policy).toEqual(preview.json.preview.policy)
    expect(kase.paymentName).toBe("Efectivo")
    expect(kase.returns[0]).toHaveProperty("photoId")
    const notice = await call("lucia", "POST", `${base}/returns/${kase.id}/notice-preview`, {
      action: "approve",
    })
    expect(notice.json.text).toContain("tu cambio está aprobado")
    const before = ((await orderOf(original.id)).events as Json[]).filter(
      (e) => e.action === "notice",
    ).length
    await call("lucia", "POST", `${base}/returns/${kase.id}/approve`, { notify: false })
    const after = ((await orderOf(original.id)).events as Json[]).filter(
      (e) => e.action === "notice",
    ).length
    expect(after).toBe(before)
    // El pedido del cambio no se «Cambia»: un cambio se pide otra vez sobre el entregado.
    const approved = await caseOf(kase.id)
    const change = await call("lucia", "POST", `${base}/orders/${approved.exchange.id}/change`, {
      lines: [{ variantId: ids.z39, quantity: 2 }],
      deliveryMethodId: ids.reparto,
      address: "",
      deliverOn: null,
    })
    expect(change.status).toBe(409)
  })

  it("un cambio por agencia nunca queda al recibir, aunque la agencia diga que sí: se paga antes", async () => {
    // La agencia que la tienda marcó «acepta pago al recibir» y un Yape para pagar antes.
    const agencia = (
      await call("rosa", "POST", `${base}/delivery-methods`, {
        name: "Envío a provincia",
        type: "ParcelService",
        cost: "fixed",
        priceCents: 1500,
        acceptsPayOnDelivery: true,
      })
    ).json.method.id as string
    const yape = (
      await call("rosa", "POST", `${base}/payment-methods`, {
        name: "Yape del cambio",
        typeCode: "68",
        collection: "proof",
      })
    ).json.method.id as string
    const original = await delivered([{ variantId: ids.s36, quantity: 1 }], {
      customerName: "Sofía Medina",
    })
    // De la sandalia (S/ 99) a la zapatilla (S/ 129): falta cobrar la diferencia.
    const kase = (
      await ask(original.id, {
        motive: "too_small",
        way: "agency",
        agency: "Shalom",
        returns: [{ variantId: ids.s36, quantity: 1 }],
        takes: [{ variantId: ids.z38, quantity: 1 }],
      })
    ).json.case as Json
    const approved = await call("lucia", "POST", `${base}/returns/${kase.id}/approve`, {})
    expect(approved.status).toBe(200)
    const exchange = await orderOf((await caseOf(kase.id)).exchange.id)
    expect(exchange.deliveryType).toBe("ParcelService")
    expect(exchange.paymentCollection).not.toBe("on_delivery")
    expect(exchange.balance.dueCents).toBeGreaterThan(0)
    await call("rosa", "PATCH", `${base}/delivery-methods/${agencia}`, { isActive: false })
    await call("rosa", "PATCH", `${base}/payment-methods/${yape}`, { isActive: false })
  })

  it("solo vuelve lo que se entregó, y un pedido sin entregar no tiene cambio", async () => {
    const original = await delivered([{ variantId: ids.z37, quantity: 1 }], {
      customerName: "Elena Ruiz",
    })
    const wrong = await ask(original.id, {
      returns: [{ variantId: ids.s36, quantity: 1 }],
      takes: [{ variantId: ids.z38, quantity: 1 }],
    })
    expect(wrong.status).toBe(400)
    expect(wrong.json.error.fields).toHaveProperty(["returns.0.variantId"])
    const open = await call("lucia", "POST", `${base}/orders`, {
      customerName: "Elena Ruiz",
      channel: "whatsapp",
      address: "Av. Benavides 1200, Miraflores",
      lines: [{ variantId: ids.z37, quantity: 1 }],
      deliveryMethodId: ids.reparto,
      paymentMethodId: ids.efectivo,
      deliverOn: null,
    })
    const notYet = await ask(open.json.order.id, {
      returns: [{ variantId: ids.z37, quantity: 1 }],
      takes: [{ variantId: ids.z38, quantity: 1 }],
    })
    expect(notYet.status).toBe(409)
  })
})

describe("un reclamo que pasa Sofi", () => {
  it("se ve con su conversación, va en «Te toca» y lo cierra una persona con lo que se resolvió; Sofi no", async () => {
    const original = await delivered([{ variantId: ids.z39, quantity: 1 }], {
      customerName: "Nadia Flores",
    })
    const [conv] = await db.ownerDb
      .insert(conversation)
      .values({ storeId, channel: "whatsapp", customerName: "Nadia Flores", createdBy: "u-rosa" })
      .returning()
    await db.ownerDb
      .update(saleOrder)
      .set({ conversationId: conv!.id })
      .where(eq(saleOrder.id, original.id))
    const [said] = await db.ownerDb
      .insert(conversationMessage)
      .values({
        storeId,
        conversationId: conv!.id,
        author: "customer",
        text: "me llegó con la caja rota",
        actorUserId: "customer",
      })
      .returning()
    const [topic] = await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx: Db) =>
      tx
        .insert(conversationTopic)
        .values({
          storeId,
          conversationId: conv!.id,
          orderId: original.id,
          reason: "La caja llegó rota",
          said: "me llegó con la caja rota",
          askedMessageIds: [said!.id],
          createdBy: SOFI_ACTOR,
        })
        .returning(),
    )
    const home = await call("lucia", "GET", `${base}/home`)
    expect(home.json.toDo).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          kind: "topic",
          topicId: topic!.id,
          orderId: original.id,
          reason: "La caja llegó rota",
        }),
      ]),
    )
    const seen = await call("lucia", "GET", `${base}/topics/${topic!.id}`)
    expect(seen.json.topic).toMatchObject({
      reason: "La caja llegó rota",
      createdBy: "Sofi",
      closed: null,
      order: { id: original.id },
      messages: [expect.objectContaining({ text: "me llegó con la caja rota", asked: true })],
    })
    // Sofi no cierra temas: la base no la deja.
    await expect(
      withAgent(db.appDb, SOFI_ACTOR, storeId, (tx: Db) =>
        tx
          .update(conversationTopic)
          .set({ closedBy: SOFI_ACTOR, closedAt: sql`now()`, resolution: "Listo" })
          .where(eq(conversationTopic.id, topic!.id)),
      ),
    ).rejects.toThrow()
    const empty = await call("lucia", "POST", `${base}/topics/${topic!.id}/close`, {
      resolution: "",
    })
    expect(empty.status).toBe(400)
    const closed = await call("lucia", "POST", `${base}/topics/${topic!.id}/close`, {
      resolution: "Le mandamos otra caja con el repartidor",
    })
    expect(closed.status).toBe(200)
    expect(closed.json.topic.closed).toMatchObject({
      name: "Lucía Torres",
      resolution: "Le mandamos otra caja con el repartidor",
    })
    expect(
      (await call("lucia", "POST", `${base}/topics/${topic!.id}/close`, { resolution: "Otra vez" }))
        .status,
    ).toBe(409)
    const later = await call("lucia", "GET", `${base}/home`)
    expect(later.json.toDo.some((t: Json) => t.topicId === topic!.id)).toBe(false)
  })
})

describe("lo que la base le niega a Sofi", () => {
  let conversationId = ""
  let caseId = ""
  beforeAll(async () => {
    const [conv] = await db.ownerDb
      .insert(conversation)
      .values({ storeId, channel: "whatsapp", customerName: "Kiara Soto", createdBy: "u-rosa" })
      .returning()
    conversationId = conv!.id
    const original = await delivered([{ variantId: ids.z37, quantity: 1 }], {
      customerName: "Kiara Soto",
    })
    await db.ownerDb.update(saleOrder).set({ conversationId }).where(eq(saleOrder.id, original.id))
    const kase = await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx: Db) =>
      requestCaseIn(tx, storeId, SOFI_ACTOR, original.id, sofiAsk(ids.z37, ids.z38), {
        conversationId,
      }),
    )
    caseId = kase.id
  })

  it("abre el caso desde su conversación, como un tema: la conversación sigue con ella", async () => {
    const [kase] = await db.ownerDb.select().from(returnCase).where(eq(returnCase.id, caseId))
    expect(kase).toMatchObject({ state: "requested", createdBy: SOFI_ACTOR, conversationId })
    const [conv] = await db.ownerDb
      .select()
      .from(conversation)
      .where(eq(conversation.id, conversationId))
    expect(conv!.handler).toBe("sofi")
    // Sin conversación, la base no la deja abrir un caso.
    await expect(
      withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
        tx.insert(returnCase).values({
          storeId,
          orderId: kase!.orderId,
          kind: "exchange",
          motive: "too_small",
          returns: [{ variantId: ids.z37, quantity: 1 }],
          way: "pickup",
          createdBy: SOFI_ACTOR,
        }),
      ),
    ).rejects.toThrow()
  })

  it("con la casilla marcada no aprueba; nunca recibe, revisa ni mueve el stock", async () => {
    expect(
      await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) => agentApproveIn(tx, storeId, caseId)),
    ).toBe(false)
    // Aunque el código se equivoque, la base no la deja aprobar con la casilla marcada.
    await expect(
      withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
        tx
          .update(returnCase)
          .set({ state: "approved", decidedBy: SOFI_ACTOR, decidedAt: sql`now()` })
          .where(eq(returnCase.id, caseId)),
      ),
    ).rejects.toThrow()
    // Una persona lo aprueba; Sofi no lo recibe ni lo revisa.
    expect((await call("lucia", "POST", `${base}/returns/${caseId}/approve`, {})).status).toBe(200)
    await expect(
      withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
        receiveCaseIn(tx, storeId, SOFI_ACTOR, caseId, { note: null, tracking: null }),
      ),
    ).rejects.toThrow()
    expect((await call("lucia", "POST", `${base}/returns/${caseId}/received`, {})).status).toBe(200)
    await expect(
      withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
        reviewCaseIn(tx, storeId, SOFI_ACTOR, caseId, {
          lines: [{ variantId: ids.z37, outcome: "sellable", note: null }],
        }),
      ),
    ).rejects.toThrow()
    await expect(
      withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
        tx.insert(stockMovement).values({
          storeId,
          variantId: ids.z37,
          kind: "return",
          quantity: 1,
          reason: "Le quedó chica",
          reference: "Pedido 9999",
          actorUserId: SOFI_ACTOR,
        }),
      ),
    ).rejects.toThrow()
  })

  it("con la casilla desmarcada aprueba sola lo de dentro al mismo precio, y gestorIA arma el cambio", async () => {
    await db.ownerDb
      .insert(storeAgent)
      .values({ storeId, updatedBy: "u-rosa", handoffReturns: false })
      .onConflictDoUpdate({ target: storeAgent.storeId, set: { handoffReturns: false } })
    const original = await delivered([{ variantId: ids.z38, quantity: 1 }], {
      customerName: "Kiara Soto",
    })
    await db.ownerDb.update(saleOrder).set({ conversationId }).where(eq(saleOrder.id, original.id))
    const kase = await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx: Db) =>
      requestCaseIn(tx, storeId, SOFI_ACTOR, original.id, sofiAsk(ids.z38, ids.z37), {
        conversationId,
      }),
    )
    expect((await caseOf(kase.id)).approver).toBe("sofi")
    expect(
      await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) => agentApproveIn(tx, storeId, kase.id)),
    ).toBe(true)
    const [approved] = await db.ownerDb.select().from(returnCase).where(eq(returnCase.id, kase.id))
    expect(approved).toMatchObject({
      state: "approved",
      decidedBy: SOFI_ACTOR,
      exchangeOrderId: null,
    })
    // «Te toca» no lo trae: lo hizo Sofi.
    const home = await call("lucia", "GET", `${base}/home`)
    expect(home.json.toDo.some((r: Json) => r.caseId === kase.id)).toBe(false)
    // gestorIA arma el pedido del cambio en su vuelta, una vez.
    expect(await openAgentExchangesIn(db.ownerDb)).toBe(1)
    expect(await openAgentExchangesIn(db.ownerDb)).toBe(0)
    const [opened] = await db.ownerDb.select().from(returnCase).where(eq(returnCase.id, kase.id))
    expect(opened!.exchangeOrderId).toBeTruthy()
    // Si no se puede armar (sin una forma de entrega encendida), vuelve a una persona: no queda
    // aprobado sin pedido.
    const third = await delivered([{ variantId: ids.z37, quantity: 1 }], {
      customerName: "Kiara Soto",
    })
    await db.ownerDb.update(saleOrder).set({ conversationId }).where(eq(saleOrder.id, third.id))
    const stuck = await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx: Db) =>
      requestCaseIn(tx, storeId, SOFI_ACTOR, third.id, sofiAsk(ids.z37, ids.z39), {
        conversationId,
      }),
    )
    expect(
      await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) => agentApproveIn(tx, storeId, stuck.id)),
    ).toBe(true)
    await db.ownerDb
      .update(storeDeliveryMethod)
      .set({ isActive: false })
      .where(eq(storeDeliveryMethod.storeId, storeId))
    expect(await openAgentExchangesIn(db.ownerDb)).toBe(0)
    await db.ownerDb
      .update(storeDeliveryMethod)
      .set({ isActive: true })
      .where(eq(storeDeliveryMethod.storeId, storeId))
    const [back] = await db.ownerDb.select().from(returnCase).where(eq(returnCase.id, stuck.id))
    expect(back).toMatchObject({ state: "requested", decidedBy: null, exchangeOrderId: null })
    // Sofi completa su caso mientras espera, también el día que propone.
    const later = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10)
    const moved = await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx: Db) =>
      requestCaseIn(
        tx,
        storeId,
        SOFI_ACTOR,
        third.id,
        { ...sofiAsk(ids.z37, ids.z39), pickupOn: later },
        { conversationId },
      ),
    )
    expect(moved).toMatchObject({ id: stuck.id, pickupOn: later })
    // Una devolución no la aprueba sola, aunque la casilla esté desmarcada.
    const other = await delivered([{ variantId: ids.z39, quantity: 1 }], {
      customerName: "Kiara Soto",
    })
    await db.ownerDb.update(saleOrder).set({ conversationId }).where(eq(saleOrder.id, other.id))
    const devolucion = await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx: Db) =>
      requestCaseIn(
        tx,
        storeId,
        SOFI_ACTOR,
        other.id,
        { ...sofiAsk(ids.z39, ids.z39), kind: "return", motive: "unwanted", takes: [] },
        { conversationId },
      ),
    )
    expect((await caseOf(devolucion.id)).approver).toBe("persona")
    expect(
      await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
        agentApproveIn(tx, storeId, devolucion.id),
      ),
    ).toBe(false)
    await db.ownerDb
      .update(storeAgent)
      .set({ handoffReturns: true })
      .where(eq(storeAgent.storeId, storeId))
  })
})

describe("productos con otra regla y el monto por cambio (lienzo «de nuevo»)", () => {
  it("la regla de su categoría se copia al vender; cambiarla después no toca lo vendido", async () => {
    const created = await call("rosa", "POST", `${base}/products`, {
      name: "Crema hidratante 50 ml",
      category: "Cosmética",
      listPriceCents: 5900,
      options: [{ name: "Talla", values: ["U"] }],
    })
    const productId = created.json.product.id as string
    const variantId = (await call("rosa", "GET", `${base}/products/${productId}`)).json.product
      .variants[0].id as string
    await call("rosa", "POST", `${base}/variants/${variantId}/movements`, {
      kind: "entry",
      quantity: 5,
    })
    const rule = {
      target: "category",
      category: "Cosmética",
      kind: "condition",
      condition: "Solo cerrada y con su sello.",
    }
    // Ventas no cambia la política; un producto de otra tienda no entra.
    expect(
      (await call("lucia", "PUT", `${base}/return-policy/rules`, { rules: [rule] })).status,
    ).toBe(403)
    const foreign = await call("rosa", "PUT", `${base}/return-policy/rules`, {
      rules: [{ target: "product", productId: randomUUID(), kind: "none" }],
    })
    expect(foreign.status).toBe(400)
    const saved = await call("rosa", "PUT", `${base}/return-policy/rules`, { rules: [rule] })
    expect(saved.status).toBe(200)
    expect(saved.json.rules).toMatchObject([{ target: "category", kind: "condition" }])
    expect(saved.json.reviewed).toContain("rules")
    expect(saved.json.customer.rules).toBe("Cosmética: «Solo cerrada y con su sello.».")

    const sold = await delivered([{ variantId, quantity: 1 }], { customerName: "Luz Ramos" })
    const [line] = await db.ownerDb
      .select({ returnRule: saleOrderLine.returnRule })
      .from(saleOrderLine)
      .where(eq(saleOrderLine.orderId, sold.id))
    expect(line!.returnRule).toEqual({
      kind: "condition",
      days: null,
      condition: "Solo cerrada y con su sello.",
      label: "Cosmética",
    })
    // La tienda quita la regla: lo vendido conserva la suya, y una persona mira la condición.
    await call("rosa", "PUT", `${base}/return-policy/rules`, { rules: [] })
    const kase = (
      await ask(sold.id, {
        kind: "return",
        motive: "unwanted",
        way: "store",
        wants: "store_credit",
        returns: [{ variantId, quantity: 1 }],
      })
    ).json.case as Json
    expect(kase.check).toMatchObject({
      inside: true,
      condition: "Solo cerrada y con su sello.",
      ruleLabel: "Cosmética",
    })
    // Con «sin cambio ni devolución» en la venta, no entra, salvo que venga fallado.
    const other = await delivered([{ variantId, quantity: 1 }], { customerName: "Ana Ruiz" })
    await db.ownerDb
      .update(saleOrderLine)
      .set({ returnRule: { kind: "none", label: "Cosmética" } })
      .where(eq(saleOrderLine.orderId, other.id))
    const preview = (motive: string) =>
      call("lucia", "POST", `${base}/orders/${other.id}/returns/preview`, {
        kind: "return",
        motive,
        way: "store",
        takes: [],
        wants: "store_credit",
        returns: [{ variantId, quantity: 1 }],
      })
    const none = await preview("unwanted")
    expect(none.status).toBe(200)
    expect(none.json.preview.check.outside.code).toBe("not_exchangeable")
    expect((await preview("fault")).json.preview.check.inside).toBe(true)
  })

  it("el monto fijo por cambio va en el pedido del cambio, como su propio concepto", async () => {
    const before = (await call("rosa", "GET", `${base}/return-policy`)).json.policy as Json
    const fee = await putPolicy("rosa", {
      ...before,
      exchangeCost: "fee",
      exchangeFeeCents: 1000,
      freeExchanges: 0,
    })
    expect(fee.status).toBe(200)
    expect(fee.json.customer.lines[0].text).toContain("Cada cambio cuesta")
    const original = await delivered([{ variantId: ids.z37, quantity: 1 }], {
      customerName: "Diana Paz",
    })
    const kase = (
      await ask(original.id, {
        motive: "too_small",
        way: "store",
        returns: [{ variantId: ids.z37, quantity: 1 }],
        takes: [{ variantId: ids.z38, quantity: 1 }],
      })
    ).json.case as Json
    expect(kase.check).toMatchObject({ inside: true, feeCents: 1000, dueCents: 1000 })
    const approved = await call("lucia", "POST", `${base}/returns/${kase.id}/approve`, {})
    expect(approved.status).toBe(200)
    const exchange = await orderOf((await caseOf(kase.id)).exchange.id)
    expect(exchange).toMatchObject({ exchangeFeeCents: 1000, deliveryCents: 0, totalCents: 1000 })
    // Un monto sin número no se guarda.
    const bad = await putPolicy("rosa", { ...before, exchangeCost: "fee", exchangeFeeCents: 0 })
    expect(bad.status).toBe(400)
    await putPolicy("rosa", before)
  })

  it("una tienda que todavía no la usa no promete nada", async () => {
    await db.ownerDb.execute(
      sql`update store_return_policy set adopted_at = null where store_id = ${storeId}`,
    )
    const original = await delivered([{ variantId: ids.z39, quantity: 1 }], {
      customerName: "Rocío Vega",
    })
    const kase = (
      await ask(original.id, {
        motive: "too_small",
        way: "store",
        returns: [{ variantId: ids.z39, quantity: 1 }],
        takes: [{ variantId: ids.z38, quantity: 1 }],
      })
    ).json.case as Json
    expect(kase.check.outside.code).toBe("no_policy")
    await db.ownerDb.execute(
      sql`update store_return_policy set adopted_at = now() where store_id = ${storeId}`,
    )
  })
})

/** Lo que Sofi deja armado: vuelve una, se lleva otra, con recojo. */
function sofiAsk(back: string, take: string) {
  return {
    kind: "exchange" as const,
    motive: "too_small" as const,
    said: "me quedó chica",
    notChangeable: null,
    returns: [{ variantId: back, quantity: 1 }],
    takes: [{ variantId: take, quantity: 1 }],
    way: "pickup" as const,
    agency: null,
    agencyCity: null,
    wants: null,
    pickupOn: null,
  }
}
