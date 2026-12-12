/**
 * El WhatsApp de la tienda (B2) contra una base real, con Meta simulado (nunca la red): conectar
 * revisa la clave y el número y no la devuelve; el aviso sin firma no se lee; cada mensaje entra
 * una vez a la conversación de esa persona, con su foto; Sofi responde y su respuesta sale por la
 * Cloud API dentro de las 24 horas; fuera de ellas, o si no se sabe si salió, no se reintenta.
 *
 * Esto prueba nuestro código con las formas que publica Meta, no una cuenta real de Meta.
 */
import { createHmac, randomBytes, randomUUID } from "node:crypto"
import {
  conversation,
  conversationCustomerLink,
  conversationMessage,
  conversationTopic,
  conversationPhoto,
  customer,
  messageAttachment,
  orderEvent,
  productPhoto,
  saleOrder,
  store,
  storeAgent,
  storeAgentAnswer,
  storeLink,
  storeMember,
  storeWhatsapp,
  whatsappSend,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { whatsappCloudApiAdapter } from "@shared/channels"
import { and, eq, sql } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import sharp from "sharp"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { createApp } from "./app.js"
import { type FileAdapter, queueOrderNotices, reviewInterruptedIntake } from "./channel-outbox.js"
import { customerForOrderIn } from "./customers.js"
import { memoryBuckets } from "./files.js"
import type { ChatModel } from "./sofi/model.js"
import { photoToKeep, sendWhatsApp, type WhatsAppDeps } from "./whatsapp.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const SERVER = "https://servidor.gestoria.test"
const APP_ID = "1470990151803975"
const APP_SECRET = "secreto-de-la-app-de-prueba"
const NUMBER_ID = "1379498931910941"
const WABA_ID = "1120609920548058"
const TOKEN = `EAAtoken${"x".repeat(40)}`
const CUSTOMER = "51987654321"

let db: TestDb
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"]
let app: ReturnType<typeof createApp>
const storeId = randomUUID()
const base = `/api/stores/${storeId}`
const people = {
  rosa: { id: "u-rosa", email: "rosa@calzados.test", name: "Rosa Quispe" },
  lucia: { id: "u-lucia", email: "lucia@calzados.test", name: "Lucía Torres" },
}
type Who = keyof typeof people
// biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
type Json = Record<string, any>

/** Lo que responde Meta, por dirección; y lo que se le pidió. */
type Reply = (url: URL, init: RequestInit) => Response | Promise<Response>
const meta = new Map<string, Reply>()
const asked: { method: string; url: URL; body: unknown }[] = []
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
const fakeFetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input : input.url)
  const method = init.method ?? "GET"
  asked.push({
    method,
    url,
    body: typeof init.body === "string" ? (JSON.parse(init.body) as unknown) : null,
  })
  const reply = meta.get(`${method} ${url.pathname}`)
  if (!reply) throw new Error(`Meta simulado no sabe ${method} ${url.pathname}`)
  return reply(url, init)
}) as typeof fetch

function metaAsUsual() {
  meta.clear()
  meta.set("GET /v25.0/app", () => json({ id: APP_ID }))
  meta.set("GET /v25.0/debug_token", () =>
    json({
      data: {
        is_valid: true,
        type: "USER",
        expires_at: 0,
        scopes: ["whatsapp_business_messaging"],
      },
    }),
  )
  meta.set(`GET /v25.0/${NUMBER_ID}`, () =>
    json({
      id: NUMBER_ID,
      display_phone_number: "+1 555-198-2947",
      verified_name: "Calzados Rosa",
    }),
  )
  meta.set(`POST /v25.0/${WABA_ID}/subscribed_apps`, () => json({ success: true }))
  let n = 0
  meta.set(`POST /v25.0/${NUMBER_ID}/messages`, (_url, init) =>
    // Marcar leído con «escribiendo…» no es un envío: no lleva id.
    (JSON.parse(String(init.body)) as { status?: string }).status === "read"
      ? json({ success: true })
      : json({ messages: [{ id: `wamid.salio${++n}` }] }),
  )
}

/** El modelo controlado: responde lo que cada prueba le pone. */
const replies: string[] = []
const model: ChatModel = {
  name: "gpt-6-luna",
  async complete() {
    const content = replies.shift()
    if (content === undefined) throw new Error("El modelo de prueba no tiene más respuestas")
    return { content, toolCalls: [], usage: { input: 100, cached: 0, output: 10 } }
  },
}

/** Lo que corre después de contestarle a Meta: cada prueba lo espera. */
let background: Promise<void>[] = []
const buckets = memoryBuckets()
const deps: WhatsAppDeps = {
  attachments: buckets.attachments,
  app: { appId: APP_ID, appSecret: APP_SECRET, graphVersion: "v25.0" },
  verifyToken: "token-de-la-suscripcion",
  secretsKey: randomBytes(32),
  fetch: fakeFetch,
  track: (work) => {
    background.push(work)
  },
}
const settle = async () => {
  const work = background
  background = []
  await Promise.all(work)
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

/** Un aviso de Meta con un mensaje de la clienta, firmado como lo firma Meta (o no). */
function notice(message: Json, sign = APP_SECRET, webhookPath = "/webhooks/whatsapp") {
  const body = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: WABA_ID,
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { display_phone_number: "15551982947", phone_number_id: NUMBER_ID },
              contacts: [{ profile: { name: "Valeria Núñez" }, wa_id: CUSTOMER }],
              messages: [
                { from: CUSTOMER, timestamp: `${Math.floor(Date.now() / 1000)}`, ...message },
              ],
            },
          },
        ],
      },
    ],
  })
  const signature = `sha256=${createHmac("sha256", sign).update(body, "utf8").digest("hex")}`
  return app.request(`${SERVER}${webhookPath}`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-hub-signature-256": signature },
    body,
  })
}

const connect = () =>
  call("rosa", "POST", `${base}/whatsapp`, {
    phoneNumberId: NUMBER_ID,
    wabaId: WABA_ID,
    accessToken: TOKEN,
  })

async function theConversation() {
  const [conv] = await db.ownerDb
    .select()
    .from(conversation)
    .where(and(eq(conversation.storeId, storeId), eq(conversation.channel, "whatsapp")))
  return conv!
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
    model,
    whatsapp: deps,
    attachments: buckets.attachments,
  })
  for (const who of Object.keys(people) as Who[]) await call(who, "GET", "/api/me")
  await db.ownerDb
    .insert(store)
    .values({ id: storeId, name: "Calzados Rosa", currency: "PEN", createdBy: "u-rosa" })
  await db.ownerDb.insert(storeMember).values([
    { storeId, userId: "u-rosa", role: "owner" },
    { storeId, userId: "u-lucia", role: "sales", addedBy: "u-rosa" },
  ])
  await db.ownerDb.insert(storeAgent).values({ storeId, enabled: true, updatedBy: "u-rosa" })
}, 120_000)

afterAll(async () => {
  await db?.stop()
})

beforeEach(() => {
  metaAsUsual()
  asked.length = 0
  replies.length = 0
})

describe("conectar el WhatsApp de la tienda", () => {
  it("Ventas no lo conecta ni lo ve", async () => {
    expect((await call("lucia", "GET", `${base}/whatsapp`)).status).toBe(403)
    expect(
      (
        await call("lucia", "POST", `${base}/whatsapp`, {
          phoneNumberId: NUMBER_ID,
          wabaId: WABA_ID,
          accessToken: TOKEN,
        })
      ).status,
    ).toBe(403)
    expect(asked).toHaveLength(0)
  })

  it("una clave de otra aplicación de Meta no se guarda y lo dice en su campo", async () => {
    meta.set("GET /v25.0/app", () => json({ id: "999999999" }))
    const sent = await connect()
    expect(sent.status).toBe(400)
    expect(sent.json.error.fields.accessToken).toContain("otra aplicación")
    expect(await db.ownerDb.select().from(storeWhatsapp)).toHaveLength(0)
  })

  it("con los datos buenos queda conectado, suscrito y la clave no vuelve", async () => {
    const sent = await connect()
    expect(sent.status).toBe(200)
    expect(sent.json).toEqual({ displayNumber: "+1 555-198-2947", verifiedName: "Calzados Rosa" })
    expect(
      asked.some((a) => a.method === "POST" && a.url.pathname.endsWith("/subscribed_apps")),
    ).toBe(true)
    const status = await call("rosa", "GET", `${base}/whatsapp`)
    expect(status.json.connected).toMatchObject({
      displayNumber: "+1 555-198-2947",
      hint: TOKEN.slice(-4),
    })
    expect(JSON.stringify(status.json)).not.toContain(TOKEN)
    const [row] = await db.ownerDb.select().from(storeWhatsapp)
    expect(row?.accessTokenEnc).not.toContain(TOKEN)
    const overview = await call("rosa", "GET", `${base}/settings/summary`)
    expect(overview.json.whatsapp).toEqual({ displayNumber: "+1 555-198-2947" })
  })
})

describe("lo que llega por WhatsApp", () => {
  it("Meta comprueba la dirección con su token, y solo con ese", async () => {
    const ok = await app.request(
      `${SERVER}/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=token-de-la-suscripcion&hub.challenge=4242`,
    )
    expect(ok.status).toBe(200)
    expect(await ok.text()).toBe("4242")
    const bad = await app.request(
      `${SERVER}/webhooks/whatsapp?hub.mode=subscribe&hub.verify_token=otro&hub.challenge=4242`,
    )
    expect(bad.status).toBe(403)
  })

  it("un aviso sin la firma de la aplicación no se lee", async () => {
    const response = await notice(
      { id: "wamid.falso", type: "text", text: { body: "hola" } },
      "otra-clave",
    )
    expect(response.status).toBe(401)
    await settle()
    expect(await db.ownerDb.select().from(conversationMessage)).toHaveLength(0)
  })

  it("el mensaje entra a su conversación una vez, Sofi responde y sale por WhatsApp", async () => {
    replies.push("¡Hola Valeria! Déjame ver si la tenemos en tu talla.")
    const first = await notice({
      id: "wamid.uno",
      type: "text",
      text: { body: "¿Tienen la blanca en 37?" },
    })
    expect(first.status).toBe(200)
    await settle()
    // Meta reintenta el mismo aviso: no entra otra vez ni Sofi vuelve a responder.
    expect(
      (await notice({ id: "wamid.uno", type: "text", text: { body: "¿Tienen la blanca en 37?" } }))
        .status,
    ).toBe(200)
    await settle()
    const conv = await theConversation()
    expect(conv.externalThreadId).toBe(`wa:${CUSTOMER}`)
    expect(conv.customerName).toBe("Valeria Núñez")
    // Omnicanal: el chat nace con su clienta, con el nombre y el número que da WhatsApp.
    const [born] = await db.ownerDb
      .select({
        name: customer.name,
        phone: customer.phone,
        by: conversationCustomerLink.verifiedBy,
      })
      .from(conversationCustomerLink)
      .innerJoin(customer, eq(customer.id, conversationCustomerLink.customerId))
      .where(eq(conversationCustomerLink.conversationId, conv.id))
    expect(born).toEqual({ name: "Valeria Núñez", phone: `+${CUSTOMER}`, by: "channel:whatsapp" })
    const messages = await db.ownerDb
      .select()
      .from(conversationMessage)
      .where(eq(conversationMessage.conversationId, conv.id))
    expect(messages.map((m) => m.author)).toEqual(["customer", "sofi"])
    expect(messages[0]?.externalId).toBe("wamid.uno")
    const posts = asked.filter((a) => a.method === "POST" && a.url.pathname.endsWith("/messages"))
    // Sofi va a responder: primero leído con «escribiendo…» (decisión 14), después su respuesta.
    expect(posts[0]?.body).toMatchObject({
      status: "read",
      message_id: "wamid.uno",
      typing_indicator: { type: "text" },
    })
    const outs = posts.filter((a) => (a.body as { status?: string }).status !== "read")
    expect(outs).toHaveLength(1)
    expect(outs[0]?.body).toMatchObject({ to: CUSTOMER, type: "text" })
    const [sent] = await db.ownerDb
      .select()
      .from(whatsappSend)
      .where(eq(whatsappSend.messageId, messages[1]!.id))
    expect(sent).toMatchObject({ state: "sent", externalId: "wamid.salio1" })
    // Lo que se guardó es lo que vio la persona: dos mensajes, una sola respuesta.
    expect(replies).toHaveLength(0)
  })

  it("la ficha que nació con el chat toma el nombre del primer pedido, y vincularla la une", async () => {
    const conv = await theConversation()
    const [link] = await db.ownerDb
      .select({ customerId: conversationCustomerLink.customerId })
      .from(conversationCustomerLink)
      .where(eq(conversationCustomerLink.conversationId, conv.id))
    // El primer pedido dice quién es: la misma ficha, con el nombre del pedido.
    const first = await customerForOrderIn(
      db.ownerDb,
      storeId,
      people.lucia.id,
      { customerId: null, customerName: "Valeria Núñez Soto", customerPhone: null },
      { conversationId: conv.id },
    )
    expect(first?.id).toBe(link!.customerId)
    expect(first?.name).toBe("Valeria Núñez Soto")
    // Decir que el chat es de otra ficha que ya existía une las dos (se puede separar).
    const [known] = await db.ownerDb
      .insert(customer)
      .values({ storeId, name: "Valeria de la tienda", createdBy: people.rosa.id })
      .returning()
    await db.ownerDb
      .update(customer)
      .set({ createdAt: new Date(Date.now() - 86_400_000) })
      .where(eq(customer.id, known!.id))
    expect(
      (
        await call("lucia", "POST", base + "/inbox/" + conv.id, {
          action: "link_customer",
          customerId: known!.id,
        })
      ).status,
    ).toBe(200)
    const [born] = await db.ownerDb
      .select({ mergedInto: customer.mergedInto })
      .from(customer)
      .where(eq(customer.id, link!.customerId))
    expect(born?.mergedInto).toBe(known!.id)
    // Se deshace para las pruebas que siguen.
    await db.ownerDb
      .update(customer)
      .set({ mergedInto: null })
      .where(eq(customer.id, link!.customerId))
  })

  it("la foto de la clienta se guarda con su mensaje", async () => {
    const jpeg = Buffer.from([0xff, 0xd8, 0xff, 0xe0, ...randomBytes(64)])
    meta.set("GET /v25.0/media-1", () =>
      json({ url: "https://lookaside.fbsbx.test/foto", mime_type: "image/jpeg" }),
    )
    meta.set("GET /foto", () => new Response(jpeg, { headers: { "content-type": "image/jpeg" } }))
    replies.push("¡Qué linda! ¿Es esta la que buscas?")
    await notice({
      id: "wamid.foto",
      type: "image",
      image: { id: "media-1", mime_type: "image/jpeg" },
    })
    await settle()
    const [message] = await db.ownerDb
      .select()
      .from(conversationMessage)
      .where(eq(conversationMessage.externalId, "wamid.foto"))
    expect(message?.text).toBe("(Mandó una foto)")
    const [photo] = await db.ownerDb
      .select()
      .from(conversationPhoto)
      .where(eq(conversationPhoto.messageId, message!.id))
    expect(photo?.contentType).toBe("image/jpeg")
    // En el bucket de las clientas, en la carpeta de su ficha (nace con el primer mensaje), nunca
    // en la base (ADR 0246).
    const [link] = await db.ownerDb
      .select({ customerId: conversationCustomerLink.customerId })
      .from(conversationCustomerLink)
      .where(eq(conversationCustomerLink.conversationId, message!.conversationId))
    expect(photo!.data).toBeNull()
    expect(photo!.objectKey).toBe(
      `stores/${storeId}/customers/${link!.customerId}/messages/${message!.id}/${photo!.id}`,
    )
    expect(
      Buffer.compare(Buffer.from(buckets.attachments.files.get(photo!.objectKey!)!.bytes), jpeg),
    ).toBe(0)
    expect(buckets.store.files.size).toBe(0)
  })

  it("lee el audio desde el bucket privado solo en el chat que lo recibió", async () => {
    const bytes = Buffer.from("OggS-audio-simulado")
    meta.set("GET /v25.0/audio-1", () =>
      json({ url: "https://lookaside.fbsbx.test/audio", mime_type: "audio/ogg" }),
    )
    meta.set("GET /audio", () => new Response(bytes, { headers: { "content-type": "audio/ogg" } }))
    replies.push("Recibí tu nota de voz.")
    await notice({
      id: "wamid.audio",
      type: "audio",
      audio: { id: "audio-1", mime_type: "audio/ogg" },
    })
    await settle()
    const [message] = await db.ownerDb
      .select()
      .from(conversationMessage)
      .where(eq(conversationMessage.externalId, "wamid.audio"))
    const [file] = await db.ownerDb
      .select()
      .from(messageAttachment)
      .where(eq(messageAttachment.messageId, message!.id))
    expect(file?.contentType).toBe("audio/ogg")
    const read = (chatId: string) =>
      app.request(`${SERVER}${base}/conversations/${chatId}/attachments/${message!.id}`, {
        headers: { authorization: "Bearer " + token },
      })
    const token = await tokenFor("lucia")
    expect((await read(randomUUID())).status).toBe(404)
    const response = await read(message!.conversationId)
    expect(response.headers.get("cache-control")).toContain("no-store")
    expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes)
  })

  it("un aviso atrasado conserva la hora del último mensaje de la clienta", async () => {
    const before = await theConversation()
    const stamp = Math.floor((Date.now() - 26 * 3_600_000) / 1000)
    replies.push("Gracias por escribirnos.")
    await notice({
      id: "wamid.atrasado",
      timestamp: String(stamp),
      type: "text",
      text: { body: "Hola" },
    })
    await settle()
    expect((await theConversation()).lastCustomerAt).toEqual(before.lastCustomerAt)
  })

  it("pasadas 24 horas de su último mensaje no sale, y lo dice", async () => {
    const conv = await theConversation()
    const old = new Date(Date.now() - 25 * 3_600_000)
    await db.ownerDb
      .update(conversation)
      .set({ lastCustomerAt: old })
      .where(eq(conversation.id, conv.id))
    const [late] = await db.ownerDb
      .insert(conversationMessage)
      .values({
        storeId,
        conversationId: conv.id,
        author: "sofi",
        text: "¿Pudiste ver la zapatilla?",
        delivery: "unsent",
        actorUserId: "agente:sofi",
      })
      .returning({ id: conversationMessage.id })
    expect(await sendWhatsApp(db.ownerDb, deps)).toMatchObject({ late: 1, sent: 0 })
    const [row] = await db.ownerDb
      .select()
      .from(whatsappSend)
      .where(eq(whatsappSend.messageId, late!.id))
    expect(row?.state).toBe("out_of_window")
    expect(asked.filter((a) => a.url.pathname.endsWith("/messages"))).toHaveLength(0)
    const status = await call("rosa", "GET", `${base}/whatsapp`)
    expect(status.json.week.late).toBe(1)
  })

  it("consulta la plantilla aprobada al enviar fuera de la ventana", async () => {
    const chat = await theConversation()
    const name = "order_summary"
    meta.set(`GET /v25.0/${WABA_ID}/message_templates`, () =>
      json({
        data: [
          {
            id: "101",
            name,
            language: "es",
            status: "APPROVED",
            category: "UTILITY",
            components: [{ type: "BODY", text: "Tu pedido {{1}} está listo." }],
          },
        ],
      }),
    )
    await db.ownerDb.insert(conversationMessage).values({
      storeId,
      conversationId: chat.id,
      author: "person",
      actorUserId: "system:orders",
      text: "Tu pedido 123 está listo.",
      delivery: "unsent",
      detail: { orderNotice: "summary" },
    })
    expect(await sendWhatsApp(db.ownerDb, deps)).toMatchObject({ sent: 1 })
    expect(asked.find((a) => a.url.pathname.endsWith("/messages"))?.body).toMatchObject({
      type: "template",
      template: {
        name,
        language: { code: "es" },
        components: [{ type: "body", parameters: [{ type: "text", text: "123" }] }],
      },
    })
  })

  it("si no se sabe si salió, queda en duda y no se vuelve a enviar", async () => {
    const conv = await theConversation()
    await db.ownerDb
      .update(conversation)
      .set({ lastCustomerAt: new Date() })
      .where(eq(conversation.id, conv.id))
    meta.set(`POST /v25.0/${NUMBER_ID}/messages`, () => {
      throw new TypeError("fetch failed")
    })
    const [unsure] = await db.ownerDb
      .insert(conversationMessage)
      .values({
        storeId,
        conversationId: conv.id,
        author: "sofi",
        text: "Te escribo en un momento.",
        delivery: "unsent",
        actorUserId: "agente:sofi",
      })
      .returning({ id: conversationMessage.id })
    expect(await sendWhatsApp(db.ownerDb, deps)).toMatchObject({ unsure: 1 })
    metaAsUsual()
    expect(await sendWhatsApp(db.ownerDb, deps)).toMatchObject({ sent: 0, unsure: 0 })
    const [row] = await db.ownerDb
      .select()
      .from(whatsappSend)
      .where(eq(whatsappSend.messageId, unsure!.id))
    expect(row?.state).toBe("in_doubt")
  })

  it("la foto del producto que mostró Sofi sale después del texto, con un enlace que vence", async () => {
    const conv = await theConversation()
    await db.ownerDb
      .update(conversation)
      .set({ lastCustomerAt: new Date() })
      .where(eq(conversation.id, conv.id))
    const made = await call("rosa", "POST", `${base}/products`, {
      name: "Zapatilla blanca",
      listPriceCents: 12900,
    })
    const png = await sharp({
      create: { width: 400, height: 400, channels: 3, background: "#ffffff" },
    })
      .webp()
      .toBuffer()
    const [photo] = await db.ownerDb
      .insert(productPhoto)
      .values({
        storeId,
        productId: made.json.product.id,
        contentType: "image/webp",
        content: png,
        createdBy: "u-rosa",
      })
      .returning({ id: productPhoto.id })
    await db.ownerDb.insert(conversationMessage).values({
      storeId,
      conversationId: conv.id,
      author: "sofi",
      text: "¿Es esta? La Zapatilla blanca, S/ 129.",
      delivery: "unsent",
      actorUserId: "agente:sofi",
      detail: { media: [{ kind: "photo", id: photo!.id, productId: made.json.product.id }] },
    })
    const before = asked.length
    await sendWhatsApp(db.ownerDb, { ...deps, apiURL: SERVER })
    const outs = asked
      .slice(before)
      .filter((a) => a.method === "POST" && a.url.pathname.endsWith("/messages"))
    expect(outs.map((o) => (o.body as Json).type)).toEqual(["text", "image"])
    const link = new URL((outs[1]!.body as Json).image.link)
    expect(link.pathname).toBe(`/whatsapp-photos/${photo!.id}`)
    // Meta la baja con el enlace: sale como JPEG. Sin firma, o con otra foto, no abre.
    const got = await app.request(link.toString())
    expect(got.status).toBe(200)
    expect(got.headers.get("content-type")).toBe("image/jpeg")
    const unsigned = new URL(link)
    unsigned.searchParams.set("signature", "otra")
    expect((await app.request(unsigned.toString())).status).toBe(404)
    // El enlace de antes (`?vence=&firma=`) abre hasta que vence.
    const old = new URL(link.pathname, link)
    old.searchParams.set("vence", link.searchParams.get("expires")!)
    old.searchParams.set("firma", link.searchParams.get("signature")!)
    expect((await app.request(old.toString())).status).toBe(200)
    const other = new URL(link)
    other.pathname = `/whatsapp-photos/${randomUUID()}`
    expect((await app.request(other.toString())).status).toBe(404)
  })

  it("Ventas atiende una sola vez, Sofi espera y otra tienda queda aislada", async () => {
    const chat = await theConversation()
    const other = randomUUID()
    await db.ownerDb
      .insert(store)
      .values({ id: other, name: "Otra tienda", currency: "PEN", createdBy: "u-rosa" })
    await db.ownerDb.insert(storeMember).values({ storeId: other, userId: "u-rosa", role: "owner" })
    const [foreign] = await db.ownerDb
      .insert(conversation)
      .values({
        storeId: other,
        channel: "instagram",
        createdBy: "canal:instagram",
        customerName: "Otra clienta",
      })
      .returning()
    const list = await call("lucia", "GET", base + "/inbox")
    expect(list.status).toBe(200)
    expect(list.json.chats.map((c: { id: string }) => c.id)).toContain(chat.id)
    expect(list.json.chats.map((c: { id: string }) => c.id)).not.toContain(foreign!.id)
    expect(
      (await call("lucia", "POST", base + "/inbox/" + foreign!.id, { action: "take" })).status,
    ).toBe(404)
    const reply = { action: "reply", text: "Te atiende Lucía.", id: randomUUID() }
    const path = base + "/inbox/" + chat.id
    expect((await call("lucia", "POST", path, reply)).status).toBe(200)
    expect((await call("lucia", "POST", path, reply)).status).toBe(200)
    replies.push("Esta respuesta queda sin usar.")
    await notice({ id: "wamid.humano", type: "text", text: { body: "Gracias, Lucía" } })
    await settle()
    expect(replies).toHaveLength(1)
    const outs = asked.filter((a) => a.url.pathname.endsWith("/messages"))
    expect(outs).toHaveLength(1)
    expect(outs[0]?.body).toMatchObject({ text: { body: reply.text } })
    expect((await call("lucia", "POST", path, { action: "return" })).status).toBe(200)
    expect((await theConversation()).handler).toBe("sofi")
  })

  it("responder un mensaje marcado sale citándolo, lo desmarca a él solo y Sofi sigue", async () => {
    const chat = await theConversation()
    expect(chat.handler).toBe("sofi")
    const marksOf = async () =>
      (await call("lucia", "GET", base + "/inbox")).json.chats.find(
        (c: { id: string }) => c.id === chat.id,
      ).marks as number
    const earlier = await marksOf()
    // Dos mensajes de la clienta que Sofi dejó para una persona (ADR 0247), en el mismo chat.
    const said = async (externalId: string, text: string) =>
      (
        await db.ownerDb
          .insert(conversationMessage)
          .values({
            storeId,
            conversationId: chat.id,
            author: "customer",
            text,
            externalId,
            actorUserId: "canal",
          })
          .returning()
      )[0]!
    const complaint = await said("wamid.reclamo", "La suela vino despegada")
    const question = await said("wamid.boleta", "¿Me dan boleta?")
    const mark = async (message: { id: string }, reason: string) =>
      (
        await db.ownerDb
          .insert(conversationTopic)
          .values({
            storeId,
            conversationId: chat.id,
            reason,
            askedMessageIds: [message.id],
            createdBy: "agente:sofi",
          })
          .returning()
      )[0]!
    const first = await mark(complaint, "Un reclamo: la suela vino despegada")
    const second = await mark(question, "Pregunta si dan boleta")
    const path = base + "/inbox/" + chat.id
    // Las dos esperan a una persona: la lista lo cuenta.
    expect(await marksOf()).toBe(earlier + 2)
    // Un mensaje que no es de este chat no se cita.
    const stray = { action: "reply", text: "Hola", id: randomUUID(), replyTo: randomUUID() }
    expect((await call("lucia", "POST", path, stray)).status).toBe(404)
    const before = asked.length
    const reply = {
      action: "reply",
      text: "Te lo cambiamos sin costo, Valeria.",
      id: randomUUID(),
      replyTo: complaint.id,
    }
    expect((await call("lucia", "POST", path, reply)).status).toBe(200)
    // Otra persona que lo responde después no manda una segunda respuesta.
    const late = { ...reply, id: randomUUID(), text: "Te lo cambiamos." }
    expect((await call("rosa", "POST", path, late)).status).toBe(409)
    replies.push("Sí, te damos boleta.")
    await notice({ id: "wamid.sigue", type: "text", text: { body: "Gracias" } })
    await settle()
    // Sale por WhatsApp como respuesta a su mensaje.
    const outs = asked
      .slice(before)
      .filter(
        (a) =>
          a.url.pathname.endsWith("/messages") && (a.body as { status?: string }).status !== "read",
      )
    expect(outs[0]?.body).toMatchObject({
      context: { message_id: "wamid.reclamo" },
      text: { body: reply.text },
    })
    // Se desmarca ese mensaje y el otro sigue esperando; el chat sigue con Sofi, que responde.
    const topics = await db.ownerDb
      .select()
      .from(conversationTopic)
      .where(eq(conversationTopic.conversationId, chat.id))
    expect(topics.find((t) => t.id === first.id)?.closedBy).toBe("u-lucia")
    expect(topics.find((t) => t.id === second.id)?.closedAt).toBeNull()
    expect((await theConversation()).handler).toBe("sofi")
    expect(replies).toHaveLength(0)
    const view = await call("lucia", "GET", `${base}/conversations/${chat.id}`)
    expect(view.json.conversation.topics.map((t: { id: string }) => t.id)).toContain(second.id)
    expect(view.json.conversation.topics.map((t: { id: string }) => t.id)).not.toContain(first.id)
    expect(await marksOf()).toBe(earlier + 1)
    // «Ya está resuelto» desmarca sin escribirle; una segunda vez ya no hay nada que desmarcar.
    const resolve = { action: "resolve", messageId: question.id }
    expect((await call("lucia", "POST", path, resolve)).status).toBe(200)
    expect((await call("lucia", "POST", path, resolve)).status).toBe(409)
    expect(await marksOf()).toBe(earlier)
    expect(
      view.json.conversation.messages.find((m: { id: string }) => m.id === reply.id).replyTo,
    ).toBe(complaint.id)
  })

  it.each(["messenger", "instagram"] as const)(
    "recibe una sola vez y responde por %s con el proveedor simulado",
    async (channel) => {
      const pageId = "172001"
      const igId = "172002"
      const accountId = channel === "instagram" ? igId : pageId
      meta.set("GET /v25.0/me", () =>
        json({ id: pageId, instagram_business_account: { id: igId } }),
      )
      meta.set(`GET /v25.0/${accountId}`, () =>
        json({ id: accountId, name: "Calzados", username: "calzados" }),
      )
      meta.set(`POST /v25.0/${pageId}/subscribed_apps`, () => json({ success: true }))
      meta.set(`POST /v25.0/${pageId}/messages`, () =>
        json({ recipient_id: "551122", message_id: "sent-" + channel }),
      )
      const settings = base + "/social-channels/" + channel
      expect((await call("lucia", "POST", settings, { accessToken: TOKEN })).status).toBe(403)
      expect((await call("rosa", "POST", settings, { accessToken: TOKEN })).status).toBe(200)
      const text = "Hola, ¿qué tallas tienen?"
      const mid = "incoming-" + channel
      const body = JSON.stringify({
        object: channel === "instagram" ? "instagram" : "page",
        entry: [
          {
            id: accountId,
            messaging: [
              {
                timestamp: Date.now(),
                sender: { id: "551122" },
                recipient: { id: accountId },
                message: { mid, text },
              },
            ],
          },
        ],
      })
      const post = (secret: string) =>
        app.request(SERVER + "/webhooks/whatsapp", {
          method: "POST",
          body,
          headers: {
            "x-hub-signature-256":
              "sha256=" + createHmac("sha256", secret).update(body).digest("hex"),
          },
        })
      expect((await post("firma-equivocada")).status).toBe(401)
      replies.push("Te ayudo con las tallas.")
      expect((await post(APP_SECRET)).status).toBe(200)
      await settle()
      expect((await post(APP_SECRET)).status).toBe(200)
      await settle()
      expect(
        await db.ownerDb
          .select()
          .from(conversationMessage)
          .where(eq(conversationMessage.externalId, mid)),
      ).toHaveLength(1)
      expect(asked.filter((a) => a.url.pathname === `/v25.0/${pageId}/messages`)).toHaveLength(1)
      expect((await call("rosa", "DELETE", settings)).status).toBe(204)
    },
  )

  it("los atajos de la Bandeja sirven por Instagram: enlace y pago salen por su canal, la ubicación no", async () => {
    const pageId = "172001"
    const igId = "172002"
    meta.set("GET /v25.0/me", () => json({ id: pageId, instagram_business_account: { id: igId } }))
    meta.set(`GET /v25.0/${igId}`, () => json({ id: igId, name: "Calzados", username: "calzados" }))
    meta.set(`POST /v25.0/${pageId}/subscribed_apps`, () => json({ success: true }))
    meta.set(`POST /v25.0/${pageId}/messages`, () =>
      json({ recipient_id: "551133", message_id: "sent-atajo" }),
    )
    const settings = base + "/social-channels/instagram"
    expect((await call("rosa", "POST", settings, { accessToken: TOKEN })).status).toBe(200)
    const body = JSON.stringify({
      object: "instagram",
      entry: [
        {
          id: igId,
          messaging: [
            {
              timestamp: Date.now(),
              sender: { id: "551133" },
              recipient: { id: igId },
              message: { mid: "incoming-atajos", text: "Quiero pagar mi pedido" },
            },
          ],
        },
      ],
    })
    replies.push("Claro, te ayudo.")
    await app.request(SERVER + "/webhooks/whatsapp", {
      method: "POST",
      body,
      headers: {
        "x-hub-signature-256":
          "sha256=" + createHmac("sha256", APP_SECRET).update(body).digest("hex"),
      },
    })
    await settle()
    const [chat] = await db.ownerDb
      .select()
      .from(conversation)
      .where(and(eq(conversation.storeId, storeId), eq(conversation.channel, "instagram")))
    expect(chat).toBeTruthy()
    await db.ownerDb
      .insert(storeLink)
      .values({ name: "calzadosrosa", storeId, createdBy: "u-rosa" })
      .onConflictDoNothing()
    const [order] = await db.ownerDb
      .insert(saleOrder)
      .values({
        storeId,
        number: 982,
        state: "to_pay",
        channel: "instagram",
        conversationId: chat!.id,
        customerName: "Valeria",
        deliveryName: "Recojo",
        deliveryType: "OnSitePickup",
        deliveryListCents: 0,
        deliveryCents: 0,
        paymentName: "Yape",
        paymentCollection: "proof",
        itemsAutoCents: 4500,
        subtotalCents: 4500,
        totalCents: 4500,
        createdBy: people.rosa.id,
      })
      .returning()
    const path = `${base}/inbox/${chat!.id}/shortcut`
    const before = asked.length
    const linkId = randomUUID()
    const payId = randomUUID()
    expect((await call("lucia", "POST", path, { id: linkId, kind: "order" })).status).toBe(200)
    expect(
      (await call("lucia", "POST", path, { id: payId, kind: "payment", orderId: order!.id }))
        .status,
    ).toBe(200)
    // La ubicación es solo de WhatsApp.
    expect((await call("lucia", "POST", path, { id: randomUUID(), kind: "location" })).status).toBe(
      409,
    )
    await settle()
    const [link, pay] = await Promise.all(
      [linkId, payId].map(
        async (id) =>
          (
            await db.ownerDb
              .select()
              .from(conversationMessage)
              .where(eq(conversationMessage.id, id))
          )[0],
      ),
    )
    expect(link?.text).toContain("/order/")
    expect(pay?.text).toContain("falta pagar")
    const sent = asked.slice(before).filter((a) => a.url.pathname === `/v25.0/${pageId}/messages`)
    expect(sent.length).toBeGreaterThanOrEqual(2)
    expect(JSON.stringify(sent.map((a) => a.body))).toContain("falta pagar")
    expect((await call("rosa", "DELETE", settings)).status).toBe(204)
  })

  it("«Que Sofi lo sepa para todas»: guarda la pregunta y la respuesta solo con permiso de Configuración y en lo que Sofi no supo", async () => {
    const chat = await theConversation()
    const said = async (externalId: string, text: string) =>
      (
        await db.ownerDb
          .insert(conversationMessage)
          .values({
            storeId,
            conversationId: chat.id,
            author: "customer",
            text,
            externalId,
            actorUserId: "canal",
          })
          .returning()
      )[0]!
    const mark = async (message: { id: string }, reason: string) =>
      (
        await db.ownerDb
          .insert(conversationTopic)
          .values({
            storeId,
            conversationId: chat.id,
            reason,
            askedMessageIds: [message.id],
            createdBy: "agente:sofi",
          })
          .returning()
      )[0]!
    const path = base + "/inbox/" + chat.id
    const unknown = await said("wamid.cuero", "¿La zapatilla blanca es de cuero?")
    const complaint = await said("wamid.roto", "Me llegó roto")
    await mark(unknown, "Sofi no lo sabe: ¿La zapatilla blanca es de cuero?")
    await mark(complaint, "Un reclamo: llegó roto")
    const answers = () =>
      db.ownerDb.select().from(storeAgentAnswer).where(eq(storeAgentAnswer.storeId, storeId))
    const before = (await answers()).length
    const view = await call("lucia", "GET", `${base}/conversations/${chat.id}`)
    const ownerView = await call("rosa", "GET", `${base}/conversations/${chat.id}`)
    const teachable = (v: Json, id: string) =>
      v.json.conversation.topics.find((t: Json) => t.messageId === id).teachable
    expect(teachable(view, unknown.id)).toBe(false)
    expect(teachable(ownerView, unknown.id)).toBe(true)
    expect(teachable(ownerView, complaint.id)).toBe(false)
    const reply = (id: string, replyTo: string) => ({
      action: "reply",
      id: randomUUID(),
      text: "Sí, es de cuero legítimo.",
      replyTo,
      teachSofi: true,
      ...(id ? {} : {}),
    })
    // Ventas no puede enseñarle a Sofi: no sale nada ni se guarda.
    expect((await call("lucia", "POST", path, reply("", unknown.id))).status).toBe(403)
    // Un reclamo no se enseña.
    expect((await call("rosa", "POST", path, reply("", complaint.id))).status).toBe(409)
    expect(await answers()).toHaveLength(before)
    // El Dueño responde y queda en «Lo que sabe» con las palabras de la clienta.
    expect((await call("rosa", "POST", path, reply("", unknown.id))).status).toBe(200)
    const saved = await answers()
    expect(saved).toHaveLength(before + 1)
    expect(saved.at(-1)).toMatchObject({
      question: "¿La zapatilla blanca es de cuero?",
      answer: "Sí, es de cuero legítimo.",
    })
    // Lo que salió se envía ahora, para que otras pruebas no lo cuenten.
    await sendWhatsApp(db.ownerDb, deps)
  })

  it("Ventas adjunta un PDF al chat y el proveedor recibe un solo envío", async () => {
    const chat = await theConversation()
    const id = randomUUID()
    const token = await tokenFor("lucia")
    const put = async () => {
      const form = new FormData()
      form.set("file", new Blob(["%PDF-1.4 comprobante simulado"]), "pedido.pdf")
      return app.request(`${SERVER}${base}/inbox/${chat.id}/attachments/${id}`, {
        method: "POST",
        headers: { authorization: "Bearer " + token, origin: WEB },
        body: form,
      })
    }
    expect((await put()).status).toBe(200)
    expect((await put()).status).toBe(200)
    const adapter: FileAdapter = whatsappCloudApiAdapter
    const original = adapter.sendFile
    const received: File[] = []
    // Sustituye el límite del proveedor para observar los bytes que salen del bucket privado.
    adapter.sendFile = async (_config, _to, file) => {
      const [change] = await db.ownerDb.execute(
        sql`select pg_try_advisory_xact_lock(hashtext(${"meta-app:" + storeId})) as available`,
      )
      expect(change?.available).toBe(false)
      received.push(file)
      return { externalId: "document-test" }
    }
    try {
      expect(await sendWhatsApp(db.ownerDb, deps)).toMatchObject({ sent: 1 })
      expect(await sendWhatsApp(db.ownerDb, deps)).toMatchObject({ sent: 0 })
      expect(received).toHaveLength(1)
      expect(received[0]!.name).toBe("pedido.pdf")
      expect(await received[0]!.text()).toContain("%PDF-")
    } finally {
      if (original) adapter.sendFile = original
      else delete adapter.sendFile
    }
    await call("lucia", "POST", base + "/inbox/" + chat.id, { action: "return" })
  })

  it("el vínculo comprobado reúne los canales y se puede corregir sin borrar mensajes", async () => {
    const [profile] = await db.ownerDb
      .insert(customer)
      .values({ storeId, name: "Valeria", createdBy: people.rosa.id })
      .returning()
    const [first, second] = await db.ownerDb
      .insert(conversation)
      .values(
        (["instagram", "messenger"] as const).map((channel) => ({
          storeId,
          channel,
          customerName: "Valeria",
          createdBy: people.rosa.id,
        })),
      )
      .returning()
    const text = "El color reservado es turquesa."
    await db.ownerDb.insert(conversationMessage).values({
      storeId,
      conversationId: first!.id,
      author: "customer",
      actorUserId: people.rosa.id,
      text,
    })
    const history = async () =>
      (
        await call("lucia", "GET", base + "/conversations/" + second!.id + "?history=linked")
      ).json.conversation.messages.map((m: Json) => m.text)
    expect(await history()).not.toContain(text)
    for (const chat of [first!, second!])
      expect(
        (
          await call("lucia", "POST", base + "/inbox/" + chat.id, {
            action: "link_customer",
            customerId: profile!.id,
          })
        ).status,
      ).toBe(200)
    expect(await history()).toContain(text)
    expect(
      (await call("lucia", "POST", base + "/inbox/" + second!.id, { action: "unlink_customer" }))
        .status,
    ).toBe(200)
    expect(await history()).not.toContain(text)
  })

  it("conserva los avisos anteriores y encola una sola vez el aviso nuevo del pedido", async () => {
    const chat = await theConversation()
    const [order] = await db.ownerDb
      .insert(saleOrder)
      .values({
        storeId,
        number: 981,
        state: "to_pay",
        channel: "whatsapp",
        conversationId: chat.id,
        customerName: "Valeria",
        deliveryName: "Recojo",
        deliveryType: "OnSitePickup",
        deliveryListCents: 0,
        deliveryCents: 0,
        paymentName: "Yape",
        paymentCollection: "proof",
        itemsAutoCents: 1500,
        subtotalCents: 1500,
        totalCents: 1500,
        createdBy: people.rosa.id,
      })
      .returning()
    const [old, newNotice, manual] = await db.ownerDb
      .insert(orderEvent)
      .values(
        [
          { createdAt: new Date(0), detail: { text: "Aviso anterior", kind: "summary" } },
          { createdAt: new Date(), detail: { text: "Aviso nuevo", kind: "summary" } },
          {
            createdAt: new Date(),
            detail: { text: "Abierto en el celular", kind: "summary", opened: true },
          },
        ].map((row) => ({ ...row, storeId, orderId: order!.id, action: "notice" as const })),
      )
      .returning()
    await queueOrderNotices(db.ownerDb)
    await queueOrderNotices(db.ownerDb)
    const messages = await db.ownerDb
      .select()
      .from(conversationMessage)
      .where(eq(conversationMessage.conversationId, chat.id))
    expect(messages.filter((m) => m.id === newNotice!.id)).toHaveLength(1)
    expect(messages.some((m) => m.id === old!.id || m.id === manual!.id)).toBe(false)
    expect(await sendWhatsApp(db.ownerDb, deps)).toMatchObject({ sent: 1 })
  })

  it("un aviso guardado antes de un corte queda para el equipo sin otro envío", async () => {
    const chat = await theConversation()
    await db.ownerDb.insert(conversationMessage).values({
      storeId,
      conversationId: chat.id,
      author: "customer",
      text: "¿Llegó mi archivo?",
      actorUserId: "channel:whatsapp",
      detail: { inboundReview: "attachment" },
      createdAt: new Date(Date.now() - 600_000),
    })
    await db.ownerDb
      .update(conversation)
      .set({ handler: "sofi", humanTookOverAt: null })
      .where(eq(conversation.id, chat.id))
    await reviewInterruptedIntake(db.ownerDb)
    await reviewInterruptedIntake(db.ownerDb)
    expect(await theConversation()).toMatchObject({
      handler: "person",
      waitingReason: "No se pudo guardar el archivo de la clienta",
    })
    expect(asked).toHaveLength(0)
  })

  it("un número que ninguna tienda conectó no guarda nada", async () => {
    await call("rosa", "DELETE", `${base}/whatsapp`)
    const before = (await db.ownerDb.select().from(conversationMessage)).length
    await notice({ id: "wamid.sin-tienda", type: "text", text: { body: "hola" } })
    await settle()
    expect(await db.ownerDb.select().from(conversationMessage)).toHaveLength(before)
  })

  it("la tienda piloto verifica su webhook antes de conectar y solo admite su firma", async () => {
    const settings = { appId: APP_ID, appSecret: "app-simulada-de-la-tienda-piloto" }
    expect((await call("lucia", "POST", base + "/meta-app", settings)).status).toBe(403)
    const setup = await call("rosa", "POST", base + "/meta-app", settings)
    expect(setup.status).toBe(200)
    const path = setup.json.webhookPath
    expect(path).toBe("/webhooks/meta/" + storeId)
    expect((await connect()).status).toBe(409)
    const verify = new URL(path, SERVER)
    verify.search = new URLSearchParams({
      "hub.mode": "subscribe",
      "hub.challenge": "8181",
      "hub.verify_token": setup.json.verifyToken,
    }).toString()
    expect(await (await app.request(verify.toString())).text()).toBe("8181")
    expect((await connect()).status).toBe(200)
    const incoming = { id: "wamid.piloto", type: "text", text: { body: "¿Tienen la talla 36?" } }
    expect((await notice(incoming, APP_SECRET, path)).status).toBe(401)
    await notice(incoming)
    await settle()
    const saved = () =>
      db.ownerDb
        .select()
        .from(conversationMessage)
        .where(eq(conversationMessage.externalId, incoming.id))
    expect(await saved()).toHaveLength(0)
    replies.push("Hola, te ayudo con la talla.")
    expect((await notice(incoming, settings.appSecret, path)).status).toBe(200)
    await settle()
    expect(await saved()).toHaveLength(1)
    expect((await call("lucia", "DELETE", base + "/meta-app")).status).toBe(403)
    expect((await call("rosa", "DELETE", base + "/meta-app")).status).toBe(409)
    expect((await call("rosa", "DELETE", base + "/whatsapp")).status).toBe(204)
    expect((await call("rosa", "DELETE", base + "/meta-app")).status).toBe(204)
    expect((await app.request(verify.toString())).ok).toBe(false)
    expect((await connect()).status).toBe(200)
  })
})

describe("la foto que llega por WhatsApp, como se guarda", () => {
  it("una en HD se achica a JPEG para caber; lo que no es una imagen no se guarda", async () => {
    const big = await sharp({
      create: {
        width: 3000,
        height: 2000,
        channels: 3,
        background: "#808080",
        noise: { type: "gaussian", mean: 128, sigma: 60 },
      },
    })
      .png()
      .toBuffer()
    expect(big.length).toBeGreaterThan(1_500_000)
    const kept = await photoToKeep(big)
    expect(kept?.type).toBe("image/jpeg")
    expect(kept!.bytes.length).toBeLessThanOrEqual(1_500_000)
    const small = await sharp({
      create: { width: 300, height: 300, channels: 3, background: "#fff" },
    })
      .png()
      .toBuffer()
    expect((await photoToKeep(small))?.type).toBe("image/png")
    expect(await photoToKeep(Buffer.from("no es una imagen"))).toBeNull()
  })
})
