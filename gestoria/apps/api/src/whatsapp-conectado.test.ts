/**
 * Lienzo «WhatsApp: lo que nos falta», contra una base real y con Meta simulado (nunca la red):
 * conectar con Facebook, «Se cayó», el perfil y las frases, «Lo quiero», el carrito de WhatsApp,
 * la ubicación, el carrusel y el botón del pedido, los avisos del pedido y los atajos.
 *
 * Prueba nuestro código con las formas que publica Meta, no una cuenta real de Meta: el registro
 * con Facebook, la coexistencia y el catálogo quedan por comprobar con una tienda real.
 */
import { createHmac, randomBytes, randomUUID } from "node:crypto"
import {
  conversation,
  conversationMessage,
  orderPayment,
  product,
  productPhoto,
  productVariant,
  saleOrder,
  store,
  storeAgent,
  storefrontCart,
  storeLink,
  storeMember,
  storeWhatsapp,
  storeWhatsappNotice,
  whatsappSend,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { and, eq, inArray } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import sharp from "sharp"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { createApp } from "./app.js"
import { DEMO_STORE_ID } from "./seed.js"
import { DEMO_STORE, retryRegistrations, sendWhatsApp, type WhatsAppDeps } from "./whatsapp.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const SERVER = "https://servidor.gestoria.test"
const APP_ID = "1470990151803975"
const APP_SECRET = "secreto-de-la-app-de-prueba"
const NUMBER_ID = "1379498931910941"
const WABA_ID = "1120609920548058"
const TOKEN = `EAAbusiness${"y".repeat(40)}`
const CUSTOMER = "51987111222"

let db: TestDb
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"]
let app: ReturnType<typeof createApp>
const storeId = randomUUID()
const otherStore = randomUUID()
const base = `/api/stores/${storeId}`
const people = {
  rosa: { id: "u-rosa", email: "rosa@calzados.test", name: "Rosa Quispe" },
  lucia: { id: "u-lucia", email: "lucia@calzados.test", name: "Lucía Torres" },
}
type Who = keyof typeof people
// biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
type Json = Record<string, any>

type Reply = (url: URL, init: RequestInit) => Response | Promise<Response>
const meta = new Map<string, Reply>()
const asked: { method: string; url: URL; body: Json | null }[] = []
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
const fakeFetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input : input.url)
  const method = init.method ?? "GET"
  asked.push({
    method,
    url,
    body: typeof init.body === "string" ? (JSON.parse(init.body) as Json) : null,
  })
  const reply = meta.get(`${method} ${url.pathname}`)
  if (!reply) throw new Error(`Meta simulado no sabe ${method} ${url.pathname}`)
  return reply(url, init)
}) as typeof fetch

/** Los mensajes aprobados de la cuenta: los cuatro avisos sugeridos, aprobados. */
let templates: Json[] = []
const approved = (name: string, text: string, link: boolean) => ({
  id: name,
  name,
  language: "es",
  status: "APPROVED",
  category: "UTILITY",
  components: [
    { type: "BODY", text },
    ...(link
      ? [
          {
            type: "BUTTONS",
            buttons: [
              { type: "URL", text: "Ver", url: "https://calzadosrosa.gestoria24.com/order/{{1}}" },
            ],
          },
        ]
      : []),
  ],
})

function metaAsUsual() {
  meta.clear()
  templates = []
  meta.set("GET /v25.0/oauth/access_token", () =>
    json({ access_token: TOKEN, expires_in: 5184000 }),
  )
  meta.set(`GET /v25.0/${WABA_ID}/phone_numbers`, () => json({ data: [{ id: NUMBER_ID }] }))
  meta.set(`GET /v25.0/${NUMBER_ID}`, () =>
    json({
      id: NUMBER_ID,
      display_phone_number: "+51 987 654 321",
      verified_name: "Calzados Rosa",
    }),
  )
  meta.set(`POST /v25.0/${WABA_ID}/subscribed_apps`, () => json({ success: true }))
  meta.set(`POST /v25.0/${NUMBER_ID}/whatsapp_business_profile`, () => json({ success: true }))
  meta.set(`POST /v25.0/${NUMBER_ID}/conversational_automation`, () => json({ success: true }))
  meta.set(`GET /v25.0/${WABA_ID}/message_templates`, () => json({ data: templates }))
  meta.set(`POST /v25.0/${WABA_ID}/message_templates`, () =>
    json({ id: "tpl", status: "PENDING", category: "UTILITY" }),
  )
  let n = 0
  meta.set(`POST /v25.0/${NUMBER_ID}/messages`, (_url, init) => {
    const body = JSON.parse(String(init.body)) as Json
    if (body.status === "read") return json({ success: true })
    return json({ messages: [{ id: `wamid.salio${++n}` }] })
  })
}

/** El modelo controlado: lo que cada prueba le pone, o un saludo. */
const script: { content: string; toolCalls?: { name: string; args: Json }[] }[] = []
const toolResults: string[] = []
const model = {
  name: "gpt-6-luna",
  async complete(input: { messages: { role: string; content?: unknown }[] }) {
    const last = input.messages.at(-1)
    if (last?.role === "tool") toolResults.push(String(last.content))
    const next = script.shift()
    return {
      content: next?.content ?? "¡Hola! Ya te ayudo.",
      toolCalls: (next?.toolCalls ?? []).map((call, i) => ({
        id: `t${i}`,
        type: "function" as const,
        function: { name: call.name, arguments: JSON.stringify(call.args) },
      })),
      usage: { input: 1, cached: 0, output: 1 },
    }
  },
}

let background: Promise<void>[] = []
const deps: WhatsAppDeps = {
  app: { appId: APP_ID, appSecret: APP_SECRET, graphVersion: "v25.0" },
  signupConfigId: "123456789012",
  verifyToken: "token-de-la-suscripcion",
  secretsKey: randomBytes(32),
  fetch: fakeFetch,
  apiURL: SERVER,
  track: (work) => {
    background.push(work)
  },
}
const settle = async () => {
  while (background.length) {
    const work = background
    background = []
    await Promise.all(work)
  }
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

/** Un aviso de Meta firmado como lo firma Meta. */
function webhook(changes: Json[]) {
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [{ id: WABA_ID, changes }],
  })
  const signature = `sha256=${createHmac("sha256", APP_SECRET).update(body, "utf8").digest("hex")}`
  return app.request(`${SERVER}/webhooks/whatsapp`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-hub-signature-256": signature },
    body,
  })
}

const fromCustomer = (message: Json) =>
  webhook([
    {
      field: "messages",
      value: {
        messaging_product: "whatsapp",
        metadata: { display_phone_number: "51987654321", phone_number_id: NUMBER_ID },
        contacts: [{ profile: { name: "Carla Ríos" }, wa_id: CUSTOMER }],
        messages: [{ from: CUSTOMER, timestamp: `${Math.floor(Date.now() / 1000)}`, ...message }],
      },
    },
  ])

const signup = (who: Who = "rosa", extra: Json = {}) =>
  call(who, "POST", `${base}/whatsapp/signup`, {
    code: "codigo-de-la-ventana-de-meta",
    wabaId: WABA_ID,
    businessApp: true,
    ...extra,
  })

async function theChat() {
  const [chat] = await db.ownerDb
    .select()
    .from(conversation)
    .where(and(eq(conversation.storeId, storeId), eq(conversation.channel, "whatsapp")))
  return chat!
}

let productId = ""
let variantId = ""
let photoId = ""
let secondProduct = ""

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
    model,
    whatsapp: deps,
  })
  for (const who of Object.keys(people) as Who[]) await call(who, "GET", "/api/me")
  await db.ownerDb.insert(store).values([
    { id: storeId, name: "Calzados Rosa", currency: "PEN", createdBy: "u-rosa" },
    { id: otherStore, name: "Otra tienda", currency: "PEN", createdBy: "u-rosa" },
  ])
  await db.ownerDb.insert(storeMember).values([
    { storeId, userId: "u-rosa", role: "owner" },
    { storeId, userId: "u-lucia", role: "sales", addedBy: "u-rosa" },
  ])
  await db.ownerDb.insert(storeAgent).values({ storeId, enabled: true, updatedBy: "u-rosa" })
  await db.ownerDb.insert(storeLink).values({ name: "calzadosrosa", storeId, createdBy: "u-rosa" })
  const made = await call("rosa", "POST", `${base}/products`, {
    name: "Botín Lima",
    listPriceCents: 18900,
  })
  productId = made.json.product.id
  const other = await call("rosa", "POST", `${base}/products`, {
    name: "Botín Cusco",
    listPriceCents: 19900,
  })
  secondProduct = other.json.product.id
  const [variant] = await db.ownerDb
    .select({ id: productVariant.id })
    .from(productVariant)
    .where(eq(productVariant.productId, productId))
  variantId = variant!.id
  await db.ownerDb
    .update(productVariant)
    .set({ sku: "BOT-LIMA-37" })
    .where(eq(productVariant.id, variantId))
  const entry = await call("rosa", "POST", `${base}/variants/${variantId}/movements`, {
    kind: "entry",
    quantity: 4,
    unitCostCents: 9000,
  })
  expect(entry.status).toBe(201)
  const webp = await sharp({
    create: { width: 400, height: 400, channels: 3, background: "#222222" },
  })
    .webp()
    .toBuffer()
  for (const id of [productId, secondProduct]) {
    const [photo] = await db.ownerDb
      .insert(productPhoto)
      .values({
        storeId,
        productId: id,
        contentType: "image/webp",
        content: webp,
        createdBy: "u-rosa",
      })
      .returning({ id: productPhoto.id })
    if (id === productId) photoId = photo!.id
  }
}, 180_000)

afterAll(async () => {
  await db?.stop()
})

beforeEach(() => {
  metaAsUsual()
  asked.length = 0
})

describe("conectar con Facebook", () => {
  it("la tienda demo es la de la semilla", () => {
    expect(DEMO_STORE).toBe(DEMO_STORE_ID)
  })

  it("Ventas no conecta; pegar los datos queda para la tienda demo", async () => {
    expect((await signup("lucia")).status).toBe(403)
    const pasted = await call("rosa", "POST", `${base}/whatsapp`, {
      phoneNumberId: NUMBER_ID,
      wabaId: WABA_ID,
      accessToken: TOKEN,
    })
    expect(pasted.status).toBe(403)
    expect(pasted.json.error.code).toBe("USE_FACEBOOK")
    expect(asked).toHaveLength(0)
    const status = await call("rosa", "GET", `${base}/whatsapp`)
    expect(status.json).toMatchObject({
      connected: null,
      pasteAllowed: false,
      facebook: { appId: APP_ID, configId: "123456789012", graphVersion: "v25.0" },
    })
  })

  it("mientras Meta revisa el botón, se ve con «Muy pronto»: no abre la ventana ni conecta", async () => {
    deps.inReview = ["whatsapp"]
    try {
      const status = await call("rosa", "GET", `${base}/whatsapp`)
      // Sin la ventana, la pantalla muestra el botón apagado; pegar datos sigue siendo de la demo.
      expect(status.json).toMatchObject({ connected: null, facebook: null, pasteAllowed: false })
      const sent = await signup()
      expect(sent.status).toBe(503)
      expect(sent.json.error.code).toBe("UNAVAILABLE")
      expect(asked).toHaveLength(0)
    } finally {
      deps.inReview = undefined
    }
  })

  it("con lo que devuelve la ventana de Meta queda conectado, conserva su app y prepara el número", async () => {
    const sent = await signup()
    expect(sent.status).toBe(200)
    expect(sent.json).toEqual({
      displayNumber: "+51 987 654 321",
      verifiedName: "Calzados Rosa",
      registered: true,
    })
    await settle()
    const [row] = await db.ownerDb
      .select()
      .from(storeWhatsapp)
      .where(eq(storeWhatsapp.storeId, storeId))
    expect(row).toMatchObject({
      connectedWith: "facebook",
      businessApp: true,
      phoneNumberId: NUMBER_ID,
    })
    expect(row?.tokenExpiresAt).not.toBeNull()
    expect(row?.accessTokenEnc).not.toContain(TOKEN)
    // Meta solo prometió la cuenta: el número lo buscó el servidor.
    expect(asked.some((a) => a.url.pathname.endsWith("/phone_numbers"))).toBe(true)
    // El perfil y las frases sugeridas, y los cuatro avisos del pedido a revisión.
    const prompts = asked.find((a) => a.url.pathname.endsWith("/conversational_automation"))
    expect(prompts?.body?.prompts).toHaveLength(4)
    const created = asked.filter(
      (a) => a.method === "POST" && a.url.pathname.endsWith("/message_templates"),
    )
    expect(created.map((c) => c.body?.name).sort()).toEqual([
      "gestoria_pedido_confirmado",
      "gestoria_pedido_entregado",
      "gestoria_recordar_pago",
      "gestoria_salio_envio",
    ])
    const payment = created.find((c) => c.body?.name === "gestoria_recordar_pago")!.body!
    expect(JSON.stringify(payment.components)).toContain(
      "https://calzadosrosa.gestoria24.com/order/{{1}}",
    )
    // Ningún aviso nombra un país ni lleva una oferta.
    expect(JSON.stringify(created.map((c) => c.body))).not.toMatch(/Perú|Lima|oferta|descuento/i)
    const status = await call("rosa", "GET", `${base}/whatsapp`)
    expect(status.json.connected).toMatchObject({ connectedWith: "facebook", businessApp: true })
    expect(JSON.stringify(status.json)).not.toContain(TOKEN)
  })

  it("un número que no está en la app WhatsApp Business no se conecta", async () => {
    asked.length = 0
    const sent = await signup("rosa", { businessApp: false, phoneNumberId: NUMBER_ID })
    expect(sent.status).toBe(400)
    expect(sent.json.error.code).toBe("SIGNUP_NOT_BUSINESS_APP")
    expect(asked).toHaveLength(0)
  })

  it("un número nuevo se registra con un PIN de 6 dígitos que queda guardado cifrado", async () => {
    let pin = ""
    meta.set(`POST /v25.0/${NUMBER_ID}/register`, (_url, init) => {
      pin = (JSON.parse(String(init.body)) as Json).pin
      return json({ success: true })
    })
    const sent = await signup("rosa", { number: "new", businessApp: false })
    expect(sent.status).toBe(200)
    await settle()
    expect(pin).toMatch(/^\d{6}$/)
    const [row] = await db.ownerDb
      .select()
      .from(storeWhatsapp)
      .where(eq(storeWhatsapp.storeId, storeId))
    expect(row).toMatchObject({ businessApp: false, connectedWith: "facebook" })
    expect(row?.registrationPinEnc).toBeTruthy()
    expect(row?.registrationPinEnc).not.toContain(pin)
    // Volver a registrar el mismo número usa el mismo PIN (Meta pide el que ya tiene).
    let again = ""
    meta.set(`POST /v25.0/${NUMBER_ID}/register`, (_url, init) => {
      again = (JSON.parse(String(init.body)) as Json).pin
      return json({ success: true })
    })
    expect((await signup("rosa", { number: "new" })).status).toBe(200)
    await settle()
    expect(again).toBe(pin)
    const [connected] = await db.ownerDb
      .select()
      .from(storeWhatsapp)
      .where(eq(storeWhatsapp.storeId, storeId))
    // Si Meta no deja registrarlo, no se conecta y lo de antes sigue igual.
    meta.set(`POST /v25.0/${NUMBER_ID}/register`, () =>
      json({ error: { code: 100, message: "Invalid parameter" } }, 400),
    )
    const refused = await signup("rosa", { number: "new" })
    expect(refused.json.error.code).toBe("SIGNUP_REGISTER")
    const [left] = await db.ownerDb
      .select()
      .from(storeWhatsapp)
      .where(eq(storeWhatsapp.storeId, storeId))
    expect(left).toMatchObject({ connectedAt: connected!.connectedAt, lostAt: null })
    // Si Meta no responde, queda «por registrar» (no sale nada) y la vuelta de cada hora reintenta
    // con el mismo PIN.
    meta.set(`POST /v25.0/${NUMBER_ID}/register`, () =>
      json({ error: { code: 2, message: "Service temporarily unavailable" } }, 503),
    )
    const pending = await signup("rosa", { number: "new" })
    expect(pending.status).toBe(200)
    expect(pending.json.registered).toBe(false)
    const status = await call("rosa", "GET", `${base}/whatsapp`)
    expect(status.json.lost).toMatchObject({ reason: "not_registered" })
    let retried = ""
    meta.set(`POST /v25.0/${NUMBER_ID}/register`, (_url, init) => {
      retried = (JSON.parse(String(init.body)) as Json).pin
      return json({ success: true })
    })
    expect(await retryRegistrations(db.ownerDb, deps)).toEqual({ registered: 1, failed: 0 })
    await settle()
    expect(retried).toBe(pin)
    const [registered] = await db.ownerDb
      .select()
      .from(storeWhatsapp)
      .where(eq(storeWhatsapp.storeId, storeId))
    expect(registered?.lostAt).toBeNull()
    await db.ownerDb.delete(storeWhatsapp).where(eq(storeWhatsapp.storeId, storeId))
    // Vuelve como estaba: el número de la app del celular.
    expect((await signup()).status).toBe(200)
    await settle()
  })

  it("un número de otra tienda no se conecta, sin decir cuál", async () => {
    await db.ownerDb
      .update(storeWhatsapp)
      .set({ storeId: otherStore })
      .where(eq(storeWhatsapp.storeId, storeId))
    const sent = await signup()
    expect(sent.status).toBe(409)
    expect(sent.json.error.message).toBe("Ese número ya está conectado a otra tienda.")
    expect(sent.json.error.message).not.toContain("Otra tienda")
    await db.ownerDb
      .update(storeWhatsapp)
      .set({ storeId })
      .where(eq(storeWhatsapp.storeId, otherStore))
  })
})

describe("se cayó", () => {
  it("Meta avisa que se cortó: «Se cayó» con su motivo, no sale nada y volver a conectar lo limpia", async () => {
    const res = await webhook([
      {
        field: "account_update",
        value: { event: "PARTNER_REMOVED", waba_info: { waba_id: WABA_ID } },
      },
    ])
    expect(res.status).toBe(200)
    const [row] = await db.ownerDb
      .select()
      .from(storeWhatsapp)
      .where(eq(storeWhatsapp.storeId, storeId))
    expect(row?.lostAt).not.toBeNull()
    const status = await call("rosa", "GET", `${base}/whatsapp`)
    expect(status.json.lost).not.toBeNull()
    // Con el WhatsApp caído no sale nada: queda esperando.
    const chat = await ensureChat()
    await db.ownerDb.insert(conversationMessage).values({
      storeId,
      conversationId: chat.id,
      author: "person",
      actorUserId: "u-rosa",
      text: "Hola Carla",
      delivery: "unsent",
    })
    asked.length = 0
    expect(await sendWhatsApp(db.ownerDb, deps)).toMatchObject({ sent: 0 })
    expect(asked.filter((a) => a.url.pathname.endsWith("/messages"))).toHaveLength(0)
    // Volver a conectar limpia «Se cayó» y lo que esperaba sale.
    expect((await signup()).status).toBe(200)
    await settle()
    const [after] = await db.ownerDb
      .select()
      .from(storeWhatsapp)
      .where(eq(storeWhatsapp.storeId, storeId))
    expect(after?.lostAt).toBeNull()
  })
})

/** El chat de Carla, abierto hace un momento (dentro de las 24 horas). */
async function ensureChat() {
  const [found] = await db.ownerDb
    .select()
    .from(conversation)
    .where(and(eq(conversation.storeId, storeId), eq(conversation.channel, "whatsapp")))
  if (found) {
    await db.ownerDb
      .update(conversation)
      .set({ lastCustomerAt: new Date(), handler: "sofi", closedAt: null })
      .where(eq(conversation.id, found.id))
    return found
  }
  const res = await fromCustomer({
    id: `wamid.${randomUUID()}`,
    type: "text",
    text: { body: "Hola" },
  })
  expect(res.status).toBe(200)
  await settle()
  return theChat()
}

describe("lo que manda la clienta", () => {
  it("«Lo quiero» de una tarjeta llega con el producto exacto", async () => {
    await ensureChat()
    const res = await fromCustomer({
      id: "wamid.loquiero",
      type: "interactive",
      interactive: {
        type: "button_reply",
        button_reply: { id: `want:${productId}`, title: "Lo quiero" },
      },
    })
    expect(res.status).toBe(200)
    await settle()
    const [message] = await db.ownerDb
      .select()
      .from(conversationMessage)
      .where(eq(conversationMessage.externalId, "wamid.loquiero"))
    expect(message?.text).toBe("Lo quiero: Botín Lima")
    expect(message?.detail).toMatchObject({ wantedProductId: productId, tapped: "Lo quiero" })
  })

  it("el carrito de WhatsApp pasa a nuestro carrito con lo que se reconoce", async () => {
    const chat = await ensureChat()
    const res = await fromCustomer({
      id: "wamid.carrito",
      type: "order",
      order: {
        catalog_id: "CAT",
        text: "¿Llega el sábado?",
        product_items: [
          { product_retailer_id: "BOT-LIMA-37", quantity: 1, item_price: 189, currency: "PEN" },
          { product_retailer_id: "NO-EXISTE", quantity: 1, item_price: 99, currency: "PEN" },
        ],
      },
    })
    expect(res.status).toBe(200)
    await settle()
    const [message] = await db.ownerDb
      .select()
      .from(conversationMessage)
      .where(eq(conversationMessage.externalId, "wamid.carrito"))
    expect(message?.text).toContain("carrito de WhatsApp con 2 productos")
    expect(message?.detail.cart).toEqual([{ variantId, quantity: 1 }])
    const [cart] = await db.ownerDb
      .select()
      .from(storefrontCart)
      .where(eq(storefrontCart.conversationId, chat.id))
    expect(cart?.lines).toEqual([{ variantId, quantity: 1 }])
    // Llega dos veces (Meta reintenta): entra una sola.
    await fromCustomer({
      id: "wamid.carrito",
      type: "order",
      order: { product_items: [{ product_retailer_id: "BOT-LIMA-37", quantity: 3 }] },
    })
    await settle()
    const again = await db.ownerDb
      .select()
      .from(conversationMessage)
      .where(eq(conversationMessage.externalId, "wamid.carrito"))
    expect(again).toHaveLength(1)
  })

  it("la ubicación queda con su mapa y en el pedido con reparto que no salió", async () => {
    const chat = await ensureChat()
    const [order] = await db.ownerDb
      .insert(saleOrder)
      .values({
        storeId,
        number: 143,
        conversationId: chat.id,
        state: "to_pay",
        channel: "whatsapp",
        customerName: "Carla Ríos",
        address: "Av. Primavera 120",
        deliveryName: "Reparto",
        deliveryType: "DeliveryModeOwnFleet",
        deliveryListCents: 800,
        deliveryCents: 800,
        paymentName: "Transferencia",
        paymentCollection: "proof",
        itemsAutoCents: 18900,
        subtotalCents: 18900,
        totalCents: 19700,
        createdBy: "u-rosa",
      })
      .returning({ id: saleOrder.id })
    await fromCustomer({
      id: "wamid.ubicacion",
      type: "location",
      location: { latitude: -12.1391, longitude: -76.9919 },
    })
    await settle()
    const [message] = await db.ownerDb
      .select()
      .from(conversationMessage)
      .where(eq(conversationMessage.externalId, "wamid.ubicacion"))
    expect(message?.text).toContain("https://www.google.com/maps?q=-12.139100,-76.991900")
    const [saved] = await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.id, order!.id))
    expect(saved?.address).toBe(
      "Av. Primavera 120 · https://www.google.com/maps?q=-12.139100,-76.991900",
    )
    // El mensaje guarda en qué pedido quedó: la Bandeja lo dice sin adivinarlo.
    expect(message?.detail.orders).toEqual([order!.id])
    // Una segunda ubicación no se suma: la dirección ya trae su punto.
    await fromCustomer({
      id: "wamid.ubicacion2",
      type: "location",
      location: { latitude: -12.2, longitude: -77 },
    })
    await settle()
    const [same] = await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.id, order!.id))
    expect(same?.address).toBe(saved?.address)
    const [second] = await db.ownerDb
      .select()
      .from(conversationMessage)
      .where(eq(conversationMessage.externalId, "wamid.ubicacion2"))
    expect(second?.detail.orders).toBeUndefined()
  })
})

describe("lo que sale por WhatsApp", () => {
  it("el carrusel de Sofi sale como un solo mensaje con «Lo quiero» en cada tarjeta", async () => {
    const chat = await ensureChat()
    await db.ownerDb.insert(conversationMessage).values({
      storeId,
      conversationId: chat.id,
      author: "sofi",
      actorUserId: "agente:sofi",
      text: "¡Mira estos dos! 👇",
      delivery: "unsent",
      detail: {
        whatsapp: {
          type: "products",
          currency: "PEN",
          cards: [
            { productId, name: "Botín Lima", priceCents: 18900, listCents: null, photoId },
            {
              productId: secondProduct,
              name: "Botín Cusco",
              priceCents: 19900,
              listCents: null,
              photoId,
            },
          ],
        },
      },
    })
    asked.length = 0
    expect(await sendWhatsApp(db.ownerDb, deps)).toMatchObject({ sent: 1 })
    const out = asked.find(
      (a) => a.url.pathname.endsWith("/messages") && a.body?.type === "interactive",
    )
    expect(out?.body?.interactive.type).toBe("carousel")
    const cards = out?.body?.interactive.action.cards as Json[]
    expect(cards).toHaveLength(2)
    expect(cards.map((c) => c.action.buttons[0].quick_reply.id)).toEqual([
      `want:${productId}`,
      `want:${secondProduct}`,
    ])
    expect(cards[0]?.body.text).toContain("189")
  })

  it("si WhatsApp no acepta el carrusel, sale el texto y la clienta no se queda sin respuesta", async () => {
    const chat = await ensureChat()
    meta.set(`POST /v25.0/${NUMBER_ID}/messages`, (_url, init) => {
      const body = JSON.parse(String(init.body)) as Json
      if (body.type === "interactive") return json({ error: { code: 131009, message: "bad" } }, 400)
      return json({ messages: [{ id: "wamid.texto" }] })
    })
    const [saved] = await db.ownerDb
      .insert(conversationMessage)
      .values({
        storeId,
        conversationId: chat.id,
        author: "sofi",
        actorUserId: "agente:sofi",
        text: "Mira estos dos: Botín Lima y Botín Cusco.",
        delivery: "unsent",
        detail: {
          whatsapp: {
            type: "products",
            currency: "PEN",
            cards: [
              { productId, name: "Botín Lima", priceCents: 18900, listCents: null, photoId },
              {
                productId: secondProduct,
                name: "Botín Cusco",
                priceCents: 19900,
                listCents: null,
                photoId,
              },
            ],
          },
        },
      })
      .returning({ id: conversationMessage.id })
    await sendWhatsApp(db.ownerDb, deps)
    const [send] = await db.ownerDb
      .select()
      .from(whatsappSend)
      .where(eq(whatsappSend.messageId, saved!.id))
    expect(send).toMatchObject({ state: "sent", externalId: "wamid.texto" })
  })

  it("la página del pedido sale como el botón «Ver mi pedido», sin la dirección a la vista", async () => {
    const chat = await ensureChat()
    await db.ownerDb.insert(conversationMessage).values({
      storeId,
      conversationId: chat.id,
      author: "sofi",
      actorUserId: "agente:sofi",
      text: "Tu pedido está listo, Carla. Ahí eliges la entrega y pagas: https://calzadosrosa.gestoria24.com/order/AbCdEfGhIjKlMnOpQrStUv",
      delivery: "unsent",
    })
    asked.length = 0
    await sendWhatsApp(db.ownerDb, deps)
    const out = asked.find(
      (a) => a.url.pathname.endsWith("/messages") && a.body?.type === "interactive",
    )
    expect(out?.body?.interactive).toMatchObject({
      type: "cta_url",
      action: {
        name: "cta_url",
        parameters: {
          display_text: "Ver mi pedido",
          url: "https://calzadosrosa.gestoria24.com/order/AbCdEfGhIjKlMnOpQrStUv",
        },
      },
    })
    expect(out?.body?.interactive.body.text).not.toContain("https://")
  })

  it("«Pedir ubicación» de la Bandeja lo usa Ventas y sale con el botón de WhatsApp", async () => {
    const chat = await ensureChat()
    asked.length = 0
    const res = await call("lucia", "POST", `${base}/inbox/${chat.id}/shortcut`, {
      id: randomUUID(),
      kind: "location",
    })
    expect(res.status).toBe(200)
    await settle()
    const out = asked.find(
      (a) => a.url.pathname.endsWith("/messages") && a.body?.type === "interactive",
    )
    expect(out?.body?.interactive.type).toBe("location_request_message")
    const [after] = await db.ownerDb.select().from(conversation).where(eq(conversation.id, chat.id))
    expect(after?.handler).toBe("person")
  })

  it("«Pedirle el pago» escribe lo que falta con la página del pedido; sin saldo o con un pedido ajeno, no", async () => {
    const chat = await ensureChat()
    const [owing] = await db.ownerDb
      .select()
      .from(saleOrder)
      .where(and(eq(saleOrder.storeId, storeId), eq(saleOrder.conversationId, chat.id)))
    const path = `${base}/inbox/${chat.id}/shortcut`
    const id = randomUUID()
    asked.length = 0
    const res = await call("lucia", "POST", path, { id, kind: "payment", orderId: owing!.id })
    expect(res.status).toBe(200)
    await settle()
    const [saved] = await db.ownerDb
      .select()
      .from(conversationMessage)
      .where(eq(conversationMessage.id, id))
    expect(saved?.text).toMatch(
      /^Para tu pedido .+ falta pagar S\/\s?197(?:[.,]00)?\. Elige cómo pagarlo aquí: https:\/\/calzadosrosa\.gestoria24\.com\/order\//,
    )
    expect(saved?.detail).toMatchObject({ shortcut: "payment", orderId: owing!.id })
    const out = asked.find((a) => a.url.pathname.endsWith("/messages"))
    expect(JSON.stringify(out?.body)).toContain("falta pagar")
    // Sin orderId, el más reciente del chat que no se anuló: el mismo.
    expect((await call("lucia", "POST", path, { id: randomUUID(), kind: "payment" })).status).toBe(
      200,
    )
    // Un pedido de otro chat no se cobra desde este.
    const [elsewhere] = await db.ownerDb
      .insert(conversation)
      .values({ storeId, channel: "instagram", createdBy: "canal:instagram" })
      .returning()
    const [foreign] = await db.ownerDb
      .insert(saleOrder)
      .values({
        storeId,
        number: 7001,
        conversationId: elsewhere!.id,
        state: "to_pay",
        channel: "instagram",
        customerName: "Otra",
        deliveryName: "Recojo",
        deliveryType: "OnSitePickup",
        deliveryListCents: 0,
        deliveryCents: 0,
        paymentName: "Yape",
        paymentCollection: "proof",
        itemsAutoCents: 1000,
        subtotalCents: 1000,
        totalCents: 1000,
        createdBy: "u-rosa",
      })
      .returning()
    expect(
      (
        await call("lucia", "POST", path, {
          id: randomUUID(),
          kind: "payment",
          orderId: foreign!.id,
        })
      ).status,
    ).toBe(404)
    // Un pedido ya pagado no debe nada: 409 con su motivo.
    const [paid] = await db.ownerDb
      .insert(orderPayment)
      .values({
        storeId,
        orderId: owing!.id,
        kind: "proof",
        status: "confirmed",
        amountCents: 19700,
        methodName: "Transferencia",
        methodType: "1",
        createdBy: "u-rosa",
        reviewedBy: "u-rosa",
        reviewedAt: new Date(),
      })
      .returning()
    const none = await call("lucia", "POST", path, {
      id: randomUUID(),
      kind: "payment",
      orderId: owing!.id,
    })
    expect(none.status).toBe(409)
    expect(JSON.stringify(none.json)).toContain("no debe nada")
    await db.ownerDb.delete(orderPayment).where(eq(orderPayment.id, paid!.id))
  })
})

describe("el carrusel de Sofi, de punta a punta", () => {
  it("con su herramienta: sin foto o agotado no entra, y sale un carrusel por WhatsApp", async () => {
    await ensureChat()
    // El Botín Cusco no tiene stock: no entra. El Botín Lima sí (con foto y stock).
    script.push(
      {
        content: "",
        toolCalls: [{ name: "show_products", args: { product_ids: [productId, secondProduct] } }],
      },
      { content: "¡Mira este! 👇" },
    )
    toolResults.length = 0
    asked.length = 0
    await fromCustomer({ id: "wamid.botines", type: "text", text: { body: "¿Tienes botines?" } })
    await settle()
    expect(toolResults[0]).toContain("Botín Lima")
    expect(toolResults[0]).toContain("está agotado")
    // Uno solo: su foto con «Lo quiero» y «Ver otros».
    const out = asked.find(
      (a) => a.url.pathname.endsWith("/messages") && a.body?.type === "interactive",
    )
    expect(out?.body?.interactive.type).toBe("button")
    expect(out?.body?.interactive.header.type).toBe("image")
    expect(out?.body?.interactive.action.buttons.map((b: Json) => b.reply.title)).toEqual([
      "Lo quiero",
      "Ver otros",
    ])
  })
})

describe("los avisos del pedido", () => {
  async function lateNotice(kind: string, orderId: string) {
    const chat = await ensureChat()
    await db.ownerDb
      .update(conversation)
      .set({ lastCustomerAt: new Date(Date.now() - 30 * 3_600_000) })
      .where(eq(conversation.id, chat.id))
    const [saved] = await db.ownerDb
      .insert(conversationMessage)
      .values({
        storeId,
        conversationId: chat.id,
        author: "person",
        actorUserId: "system:orders",
        text: "Puedes pagar tu pedido aquí.",
        delivery: "unsent",
        detail: { orderNotice: kind, orderId },
      })
      .returning({ id: conversationMessage.id })
    return saved!.id
  }

  it("pasadas 24 horas sale el aviso aprobado con su botón a la página del pedido", async () => {
    const [order] = await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.storeId, storeId))
    templates = [
      approved(
        "gestoria_recordar_pago",
        "Hola, {{1}}. Tu pedido {{2}} en {{3}} está esperando tu pago de {{4}}. Puedes pagarlo aquí.",
        true,
      ),
    ]
    const messageId = await lateNotice("reminder", order!.id)
    asked.length = 0
    expect(await sendWhatsApp(db.ownerDb, deps)).toMatchObject({ sent: 1 })
    const out = asked.find(
      (a) => a.url.pathname.endsWith("/messages") && a.body?.type === "template",
    )
    expect(out?.body?.template.name).toBe("gestoria_recordar_pago")
    const components = out?.body?.template.components as Json[]
    expect(components[0]?.parameters.map((p: Json) => p.text).slice(0, 3)).toEqual([
      "Carla",
      order!.code,
      "Calzados Rosa",
    ])
    expect(components[1]).toMatchObject({ type: "button", sub_type: "url" })
    expect(components[1]?.parameters[0].text).toMatch(/^[A-Za-z0-9_-]{22}$/)
    const [send] = await db.ownerDb
      .select()
      .from(whatsappSend)
      .where(eq(whatsappSend.messageId, messageId))
    expect(send?.state).toBe("sent")
  })

  it("un aviso que la tienda apagó no sale, y los demás siguen", async () => {
    const [order] = await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.storeId, storeId))
    templates = [
      approved(
        "gestoria_recordar_pago",
        "Hola, {{1}}. Tu pedido {{2}} en {{3}} está esperando tu pago de {{4}}. Puedes pagarlo aquí.",
        true,
      ),
      approved(
        "gestoria_salio_envio",
        "Hola, {{1}}. Tu pedido {{2}} de {{3}} salió hoy. Aquí sigues tu envío.",
        true,
      ),
    ]
    const off = await call("rosa", "PUT", `${base}/whatsapp/notices`, {
      notice: "payment",
      enabled: false,
    })
    expect(off.status).toBe(200)
    expect(off.json.notices.find((n: Json) => n.notice === "payment").state).toBe("off")
    const stopped = await lateNotice("reminder", order!.id)
    const going = await lateNotice("on_the_way", order!.id)
    // «Salió el envío» sale solo si el pedido sigue en camino al enviarlo.
    await db.ownerDb
      .update(saleOrder)
      .set({ state: "on_the_way" })
      .where(eq(saleOrder.id, order!.id))
    await sendWhatsApp(db.ownerDb, deps)
    await db.ownerDb.update(saleOrder).set({ state: "to_pay" }).where(eq(saleOrder.id, order!.id))
    const sends = await db.ownerDb.select().from(whatsappSend)
    expect(sends.find((s) => s.messageId === stopped)).toMatchObject({
      state: "out_of_window",
      error: "La tienda apagó este aviso",
    })
    expect(sends.find((s) => s.messageId === going)?.state).toBe("sent")
    await call("rosa", "PUT", `${base}/whatsapp/notices`, { notice: "payment", enabled: true })
  })

  it("antes de enviar se revisa el pedido de ahora: lo que ya no corresponde no sale y queda dicho", async () => {
    const [order] = await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.storeId, storeId))
    templates = [
      approved(
        "gestoria_salio_envio",
        "Hola, {{1}}. Tu pedido {{2}} de {{3}} salió hoy. Aquí sigues tu envío.",
        true,
      ),
    ]
    await db.ownerDb
      .update(saleOrder)
      .set({ state: "delivered" })
      .where(eq(saleOrder.id, order!.id))
    const stale = await lateNotice("on_the_way", order!.id)
    asked.length = 0
    await sendWhatsApp(db.ownerDb, deps)
    const [send] = await db.ownerDb
      .select()
      .from(whatsappSend)
      .where(eq(whatsappSend.messageId, stale))
    expect(send).toMatchObject({
      state: "rejected",
      error: "Ya no correspondía: el pedido ya se entregó.",
    })
    expect(asked.filter((a) => a.url.pathname.endsWith("/messages"))).toHaveLength(0)
    await db.ownerDb.update(saleOrder).set({ state: "to_pay" }).where(eq(saleOrder.id, order!.id))
  })

  it("de un pedido anulado sí sale la devolución (y que se anuló, y su comprobante)", async () => {
    const [order] = await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.storeId, storeId))
    const before = order!.state
    await db.ownerDb
      .update(saleOrder)
      .set({ state: "cancelled", cancelReason: "La clienta se arrepintió" })
      .where(eq(saleOrder.id, order!.id))
    const chat = await ensureChat()
    const [saved] = await db.ownerDb
      .insert(conversationMessage)
      .values({
        storeId,
        conversationId: chat.id,
        author: "person",
        actorUserId: "system:orders",
        text: "Te devolvimos S/ 120 de tu pedido.",
        delivery: "unsent",
        detail: { orderNotice: "refunded", orderId: order!.id },
      })
      .returning({ id: conversationMessage.id })
    asked.length = 0
    await sendWhatsApp(db.ownerDb, deps)
    const [send] = await db.ownerDb
      .select()
      .from(whatsappSend)
      .where(eq(whatsappSend.messageId, saved!.id))
    expect(send?.state).toBe("sent")
    expect(asked.filter((a) => a.url.pathname.endsWith("/messages"))).toHaveLength(1)
    await db.ownerDb
      .update(saleOrder)
      .set({ state: before, cancelReason: null })
      .where(eq(saleOrder.id, order!.id))
  })

  it("pasadas 24 horas, un aviso sin mensaje aprobado no espera y queda en la historia del pedido", async () => {
    const [order] = await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.storeId, storeId))
    const messageId = await lateNotice("changed", order!.id)
    await sendWhatsApp(db.ownerDb, deps)
    const [send] = await db.ownerDb
      .select()
      .from(whatsappSend)
      .where(eq(whatsappSend.messageId, messageId))
    expect(send?.state).toBe("out_of_window")
    expect(send?.error).toMatch(/^No se pudo avisar por WhatsApp: pasaron 24 horas/)
  })

  it("«Esperando un mensaje aprobado» vence a las 72 horas", async () => {
    const [order] = await db.ownerDb.select().from(saleOrder).where(eq(saleOrder.storeId, storeId))
    templates = []
    const fresh = await lateNotice("reminder", order!.id)
    const old = await lateNotice("reminder", order!.id)
    await db.ownerDb
      .update(conversationMessage)
      .set({ createdAt: new Date(Date.now() - 73 * 3_600_000) })
      .where(eq(conversationMessage.id, old))
    // Lo escrito antes de conectar no sale: el número se conectó «antes».
    await db.ownerDb
      .update(storeWhatsapp)
      .set({ connectedAt: new Date(Date.now() - 80 * 3_600_000) })
      .where(eq(storeWhatsapp.storeId, storeId))
    await sendWhatsApp(db.ownerDb, deps)
    const sends = await db.ownerDb
      .select()
      .from(whatsappSend)
      .where(inArray(whatsappSend.messageId, [fresh, old]))
    expect(sends.find((s) => s.messageId === fresh)?.state).toBe("waiting_template")
    expect(sends.find((s) => s.messageId === old)).toMatchObject({
      state: "out_of_window",
      error: "No se pudo avisar por WhatsApp: el mensaje aprobado no llegó en 3 días.",
    })
  })

  it("si Meta frena por ritmo, no salió: queda para la vuelta siguiente sin caer al texto", async () => {
    const chat = await ensureChat()
    meta.set(`POST /v25.0/${NUMBER_ID}/messages`, () =>
      json({ error: { code: 4, message: "Application request limit reached" } }, 400),
    )
    const [saved] = await db.ownerDb
      .insert(conversationMessage)
      .values({
        storeId,
        conversationId: chat.id,
        author: "person",
        actorUserId: "u-rosa",
        text: "Te escribo en un momento",
        delivery: "unsent",
      })
      .returning({ id: conversationMessage.id })
    await sendWhatsApp(db.ownerDb, deps)
    const tries = asked.filter((a) => a.url.pathname.endsWith("/messages")).length
    expect(tries).toBeGreaterThan(0)
    const [send] = await db.ownerDb
      .select()
      .from(whatsappSend)
      .where(eq(whatsappSend.messageId, saved!.id))
    expect(send).toBeUndefined()
    metaAsUsual()
    await sendWhatsApp(db.ownerDb, deps)
    const [after] = await db.ownerDb
      .select()
      .from(whatsappSend)
      .where(eq(whatsappSend.messageId, saved!.id))
    expect(after?.state).toBe("sent")
  })

  it("la tienda ajusta las palabras: va a revisión con otro nombre y el botón no se toca", async () => {
    const bad = await call("rosa", "PUT", `${base}/whatsapp/notices`, {
      notice: "confirmed",
      body: "Mira lo nuevo en https://otra.example",
    })
    expect(bad.status).toBe(400)
    expect(bad.json.error.fields.body).toBeTruthy()
    asked.length = 0
    const ok = await call("rosa", "PUT", `${base}/whatsapp/notices`, {
      notice: "confirmed",
      body: "Hola, {nombre}. Te guardamos tu pedido {pedido} de {tienda}. Aquí ves cómo va.",
    })
    expect(ok.status).toBe(200)
    const requested = asked.filter(
      (a) => a.method === "POST" && a.url.pathname.endsWith("/message_templates"),
    )
    const custom = requested.find((a) => a.body?.name === "gestoria_pedido_confirmado_t1")
    expect(custom?.body?.components).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          type: "BODY",
          text: "Hola, {{1}}. Te guardamos tu pedido {{2}} de {{3}}. Aquí ves cómo va.",
        }),
      ]),
    )
    // El botón sigue abriendo la página del pedido.
    expect(JSON.stringify(custom?.body?.components)).toContain("/order/{{1}}")
    const [saved] = await db.ownerDb
      .select()
      .from(storeWhatsappNotice)
      .where(
        and(eq(storeWhatsappNotice.storeId, storeId), eq(storeWhatsappNotice.notice, "confirmed")),
      )
    expect(saved).toMatchObject({ notice: "confirmed", version: 1 })
    // Mientras WhatsApp revisa el texto de la tienda, sale el sugerido.
    const row = ok.json.notices.find((n: Json) => n.notice === "confirmed")
    expect(row.customState).toBe("missing")
    // Ventas no ve ni cambia los avisos.
    expect((await call("lucia", "GET", `${base}/whatsapp/notices`)).status).toBe(403)
  })
})

describe("perfil y frases", () => {
  it("se proponen, se quitan todas y nada falla; Ventas no las cambia", async () => {
    const first = await call("rosa", "GET", `${base}/whatsapp/profile`)
    expect(first.json.iceBreakers).toHaveLength(4)
    expect(first.json.profile.website).toBe("https://calzadosrosa.gestoria24.com")
    asked.length = 0
    const none = await call("rosa", "PUT", `${base}/whatsapp/profile`, { iceBreakers: [] })
    expect(none.status).toBe(200)
    expect(none.json).toMatchObject({ iceBreakers: [], chosen: true })
    expect(asked.find((a) => a.url.pathname.endsWith("/conversational_automation"))?.body).toEqual({
      prompts: [],
    })
    const back = await call("rosa", "PUT", `${base}/whatsapp/profile`, { iceBreakers: null })
    expect(back.json.iceBreakers).toEqual(back.json.suggested)
    const twice = await call("rosa", "PUT", `${base}/whatsapp/profile`, {
      iceBreakers: ["Hola", "hola"],
    })
    expect(twice.status).toBe(400)
    expect(
      (await call("lucia", "PUT", `${base}/whatsapp/profile`, { iceBreakers: [] })).status,
    ).toBe(403)
  })

  it("si Meta no deja escribirlo (la app del celular), queda dicho y se puede copiar", async () => {
    meta.set(`POST /v25.0/${NUMBER_ID}/conversational_automation`, () =>
      json(
        { error: { code: 100, message: "Not allowed", error_user_msg: "Cámbialo en tu app" } },
        400,
      ),
    )
    const res = await call("rosa", "PUT", `${base}/whatsapp/profile`, {
      iceBreakers: ["¿Tienen mi talla?"],
    })
    expect(res.status).toBe(200)
    expect(res.json).toMatchObject({ problem: "Cámbialo en tu app", applied: null })
  })
})
