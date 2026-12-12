/**
 * Lienzo «Conectar WhatsApp, Instagram y Messenger», contra una base real y con Meta simulado
 * (nunca la red): «Conectar con Instagram» (Instagram Login), «Conectar con Facebook» de Messenger
 * con la elección de la página, la app propia, «Se cayó» por código, el freno por ritmo y la
 * renovación de la clave de Instagram.
 *
 * Prueba nuestro código con las formas que publica Meta, no una cuenta real de Meta.
 */
import { createHmac, randomBytes, randomUUID } from "node:crypto"
import {
  conversation,
  conversationMessage,
  socialConnection,
  socialLogin,
  socialPageSelection,
  store,
  storeMember,
  storeMetaApp,
  whatsappSend,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { and, eq } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, type JWK, SignJWT } from "jose"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { createApp } from "./app.js"
import { lostReasonOf } from "./meta-lost.js"
import { renewMetaTokens } from "./meta-tokens.js"
import { sendSocial } from "./social-channels.js"
import type { WhatsAppDeps } from "./whatsapp.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const SERVER = "https://servidor.gestoria.test"
const APP_ID = "1470990151803975"
const APP_SECRET = "secreto-de-la-app-de-prueba"
const IG_APP_ID = "998877665544332"
const IG_APP_SECRET = "secreto-de-la-app-de-instagram"
const IG_USER = "17841400000000077"
const IG_LONG = `IGlong${"z".repeat(40)}`
const PAGE = "104000000000001"
const PAGE_TWO = "104000000000002"
const PAGE_TOKEN = `EAApage${"p".repeat(40)}`
const LINKED_IG = "17841400000000088"

let db: TestDb
let privateKey: Awaited<ReturnType<typeof generateKeyPair>>["privateKey"]
let app: ReturnType<typeof createApp>
let keys: ReturnType<typeof createLocalJWKSet>
const storeId = randomUUID()
const otherStore = randomUUID()
const keysStore = randomUUID()
const base = `/api/stores/${storeId}`
const people = {
  rosa: { id: "u-rosa", email: "rosa@calzados.test", name: "Rosa Quispe" },
  lucia: { id: "u-lucia", email: "lucia@calzados.test", name: "Lucía Torres" },
  ana: { id: "u-ana", email: "ana@otra.test", name: "Ana Pérez" },
}
type Who = keyof typeof people
// biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
type Json = Record<string, any>

type Reply = (url: URL, init: RequestInit) => Response | Promise<Response>
const meta = new Map<string, Reply>()
const asked: { method: string; url: URL; body: string | null }[] = []
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
const fakeFetch = (async (input: string | URL | Request, init: RequestInit = {}) => {
  const url = new URL(typeof input === "string" ? input : input instanceof URL ? input : input.url)
  const method = init.method ?? "GET"
  asked.push({ method, url, body: typeof init.body === "string" ? init.body : null })
  const reply = meta.get(`${method} ${url.host}${url.pathname}`)
  if (!reply) throw new Error(`Meta simulado no sabe ${method} ${url.host}${url.pathname}`)
  return reply(url, init)
}) as typeof fetch

const FB = "graph.facebook.com"
const IG = "graph.instagram.com"
function metaAsUsual() {
  meta.clear()
  meta.set("POST api.instagram.com/oauth/access_token", () =>
    json({
      access_token: "IGshort-token",
      user_id: IG_USER,
      permissions: "instagram_business_basic,instagram_business_manage_messages",
    }),
  )
  meta.set(`GET ${IG}/access_token`, () => json({ access_token: IG_LONG, expires_in: 5184000 }))
  meta.set(`GET ${IG}/v25.0/me`, () => json({ user_id: IG_USER, username: "calzadosrosa" }))
  meta.set(`POST ${IG}/v25.0/me/subscribed_apps`, () => json({ success: true }))
  meta.set(`GET ${IG}/v25.0/${IG_USER}`, () => json({ id: IG_USER, username: "calzadosrosa" }))
  meta.set(`GET ${IG}/refresh_access_token`, () =>
    json({ access_token: `IGrenewed${"r".repeat(40)}`, expires_in: 5184000 }),
  )
  meta.set(`GET ${FB}/v25.0/oauth/access_token`, () => json({ access_token: "EAAuser-token" }))
  meta.set(`GET ${FB}/v25.0/me/accounts`, () =>
    json({
      data: [
        {
          id: PAGE,
          name: "Calzados Rosa",
          access_token: PAGE_TOKEN,
          instagram_business_account: { id: LINKED_IG, username: "rosa.tienda" },
        },
        { id: PAGE_TWO, name: "Otra página", access_token: `${PAGE_TOKEN}2` },
      ],
    }),
  )
  meta.set(`POST ${FB}/v25.0/${PAGE}/subscribed_apps`, () => json({ success: true }))
  meta.set(`GET ${FB}/v25.0/${PAGE}`, () => json({ id: PAGE, name: "Calzados Rosa" }))
  meta.set(`GET ${FB}/v25.0/debug_token`, () =>
    json({ data: { is_valid: true, scopes: ["pages_messaging"], expires_at: 0 } }),
  )
  meta.set(`POST ${FB}/v25.0/${PAGE}/messages`, () =>
    json({ recipient_id: "u1", message_id: `m_${randomUUID()}` }),
  )
}

let background: Promise<void>[] = []
const deps: WhatsAppDeps = {
  app: { appId: APP_ID, appSecret: APP_SECRET, graphVersion: "v25.0" },
  signupConfigId: "123456789012",
  instagramApp: { appId: IG_APP_ID, appSecret: IG_APP_SECRET },
  pagesConfigId: "223456789012",
  publishConfigId: "323456789012",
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

async function call(who: Who, method: string, path: string, body?: unknown, on = app) {
  const response = await on.request(`${SERVER}${path}`, {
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

/** La vuelta de Meta, como la abre el navegador: sin sesión. */
async function callback(kind: "instagram" | "facebook-pages", query: Record<string, string>) {
  const res = await app.request(
    `${SERVER}/oauth/${kind}/callback?${new URLSearchParams(query).toString()}`,
  )
  expect(res.status).toBe(302)
  return new URL(res.headers.get("location")!)
}

const stateOf = (url: string) => new URL(url).searchParams.get("state")!

/** La app termina la conexión con la sesión de quien vuelve de Meta (`?finish=`). */
async function finish(
  who: Who,
  channel: "instagram" | "messenger",
  back: URL,
  path = `/api/stores/${back.pathname.split("/")[2]}`,
) {
  return call(who, "POST", `${path}/social-channels/${channel}/login/finish`, {
    loginId: back.searchParams.get("finish"),
  })
}

beforeAll(async () => {
  db = await startTestDb()
  const pair = await generateKeyPair("EdDSA", { crv: "Ed25519" })
  privateKey = pair.privateKey
  const jwk: JWK = { ...(await exportJWK(pair.publicKey)), alg: "EdDSA", kid: "k1" }
  keys = createLocalJWKSet({ keys: [jwk] })
  app = createApp({
    appDb: db.appDb,
    ownerDb: db.ownerDb,
    account: { url: ACCOUNT, eventsSecret: "", keys },
    webURL: WEB,
    whatsapp: deps,
  })
  for (const who of Object.keys(people) as Who[]) await call(who, "GET", "/api/me")
  await db.ownerDb.insert(store).values([
    { id: storeId, name: "Calzados Rosa", currency: "PEN", createdBy: "u-rosa" },
    { id: otherStore, name: "Otra tienda", currency: "PEN", createdBy: "u-rosa" },
    { id: keysStore, name: "Con su app", currency: "PEN", createdBy: "u-rosa" },
  ])
  await db.ownerDb.insert(storeMember).values([
    { storeId, userId: "u-rosa", role: "owner" },
    { storeId, userId: "u-lucia", role: "sales", addedBy: "u-rosa" },
    { storeId: keysStore, userId: "u-rosa", role: "owner" },
    { storeId: otherStore, userId: "u-ana", role: "owner" },
  ])
}, 180_000)

afterAll(async () => {
  await db?.stop()
})

beforeEach(() => {
  metaAsUsual()
  asked.length = 0
})

describe("los motivos de «Se cayó»", () => {
  it("salen del código de Meta, no de sus palabras", () => {
    expect(lostReasonOf(190, 460)).toBe("password_changed")
    expect(lostReasonOf(190, 463)).toBe("token")
    expect(lostReasonOf(190, 467)).toBe("token")
    expect(lostReasonOf(190, 459)).toBe("checkpoint")
    expect(lostReasonOf(190, 464)).toBe("checkpoint")
    expect(lostReasonOf(190, null)).toBe("token")
    expect(lostReasonOf(10, null)).toBe("permission_removed")
    expect(lostReasonOf(200, null)).toBe("permission_removed")
    expect(lostReasonOf(368, null)).toBe("restricted")
    expect(lostReasonOf(492, null)).toBe("not_admin")
    expect(lostReasonOf(4, null)).toBeNull()
  })
})

describe("conectar con Instagram", () => {
  it("Ventas no conecta; sin la configuración, el botón no se ofrece", async () => {
    expect(
      (await call("lucia", "POST", `${base}/social-channels/instagram/login`, {})).status,
    ).toBe(403)
    const bare = createApp({
      appDb: db.appDb,
      ownerDb: db.ownerDb,
      account: { url: ACCOUNT, eventsSecret: "", keys },
      webURL: WEB,
      whatsapp: { ...deps, instagramApp: null, pagesConfigId: null, publishConfigId: null },
    })
    const off = await call("rosa", "POST", `${base}/social-channels/instagram/login`, {}, bare)
    expect(off.status).toBe(409)
    expect(off.json.error.code).toBe("BUTTON_OFF")
    expect(
      (await call("rosa", "GET", `${base}/social-channels`, undefined, bare)).json.buttons,
    ).toEqual({ instagram: false, messenger: false, messengerPublish: false })
    const status = await call("rosa", "GET", `${base}/social-channels`)
    expect(status.json).toEqual({
      buttons: { instagram: true, messenger: true, messengerPublish: true },
      lines: [],
    })
  })

  it("mientras Meta revisa un botón, se ve con «Muy pronto»: no se ofrece ni se abre", async () => {
    const review = createApp({
      appDb: db.appDb,
      ownerDb: db.ownerDb,
      account: { url: ACCOUNT, eventsSecret: "", keys },
      webURL: WEB,
      whatsapp: { ...deps, inReview: ["instagram", "messenger"] },
    })
    expect(
      (await call("rosa", "GET", `${base}/social-channels`, undefined, review)).json.buttons,
    ).toEqual({ instagram: false, messenger: false, messengerPublish: false })
    for (const channel of ["instagram", "messenger"]) {
      const off = await call("rosa", "POST", `${base}/social-channels/${channel}/login`, {}, review)
      expect(off.status).toBe(409)
      expect(off.json.error.code).toBe("BUTTON_OFF")
    }
    // Solo los que están en la lista: WhatsApp en revisión no apaga Messenger.
    const one = createApp({
      appDb: db.appDb,
      ownerDb: db.ownerDb,
      account: { url: ACCOUNT, eventsSecret: "", keys },
      webURL: WEB,
      whatsapp: { ...deps, inReview: ["whatsapp"] },
    })
    expect(
      (await call("rosa", "GET", `${base}/social-channels`, undefined, one)).json.buttons,
    ).toEqual({ instagram: true, messenger: true, messengerPublish: true })
  })

  it("la ventana de Instagram vuelve con la cuenta conectada, sin secretos en la dirección", async () => {
    const started = await call("rosa", "POST", `${base}/social-channels/instagram/login`, {})
    expect(started.status).toBe(200)
    const url = new URL(started.json.url)
    expect(url.host).toBe("www.instagram.com")
    expect(url.searchParams.get("client_id")).toBe(IG_APP_ID)
    expect(url.searchParams.get("redirect_uri")).toBe(`${SERVER}/oauth/instagram/callback`)
    const state = stateOf(started.json.url)
    const back = await callback("instagram", { code: "codigo-de-instagram#_", state })
    expect(back.pathname).toBe(`/s/${storeId}/settings/integrations/instagram`)
    const loginId = back.searchParams.get("finish")!
    expect(loginId).toMatch(/^[0-9a-f-]{36}$/)
    expect(state).not.toContain(loginId)
    // La vuelta no habla con Meta: el código se cambia cuando la app termina, con la sesión.
    expect(asked.some((a) => a.url.host === "api.instagram.com")).toBe(false)
    const done = await finish("rosa", "instagram", back)
    expect(done.status).toBe(200)
    expect(done.json).toEqual({ connected: ["instagram"] })
    const [row] = await db.ownerDb
      .select()
      .from(socialConnection)
      .where(and(eq(socialConnection.storeId, storeId), eq(socialConnection.channel, "instagram")))
    expect(row).toMatchObject({
      accountId: IG_USER,
      appId: IG_APP_ID,
      via: "instagram",
      connectedWith: "button",
      displayName: "@calzadosrosa",
      lostAt: null,
    })
    expect(row!.tokenExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 50 * 86_400_000)
    expect(row!.accessTokenEnc).not.toContain(IG_LONG)
    expect(asked.some((a) => a.url.pathname.endsWith("/me/subscribed_apps"))).toBe(true)
    // La vuelta y el id sirven una vez.
    const again = await callback("instagram", { code: "otro", state })
    expect(again.toString()).toBe(`${WEB}/`)
    const twice = await finish("rosa", "instagram", back)
    expect(twice.status).toBe(410)
    expect(twice.json.error.code).toBe("EXPIRED")
    const status = await call("rosa", "GET", `${base}/social-channels`)
    expect(status.json.lines).toEqual([
      expect.objectContaining({
        channel: "instagram",
        name: "@calzadosrosa",
        accountId: IG_USER,
        via: "instagram",
        connectedWith: "button",
        connectedByName: "Rosa Quispe",
        verified: true,
        lost: null,
      }),
    ])
    expect(JSON.stringify(status.json)).not.toContain(IG_LONG)
  })

  it("cancelar, vencer o una firma que no es nuestra vuelve con su código", async () => {
    const started = await call("rosa", "POST", `${base}/social-channels/instagram/login`, {})
    const cancelled = await callback("instagram", {
      error: "access_denied",
      error_reason: "user_denied",
      state: stateOf(started.json.url),
    })
    expect(cancelled.searchParams.get("error")).toBe("cancelled")
    const late = await call("rosa", "POST", `${base}/social-channels/instagram/login`, {})
    await db.ownerDb.update(socialLogin).set({ expiresAt: new Date(Date.now() - 1000) })
    const expired = await callback("instagram", { code: "x", state: stateOf(late.json.url) })
    expect(expired.searchParams.get("error")).toBe("expired")
    const forged = await callback("instagram", { code: "x", state: `${"a".repeat(43)}.firma` })
    expect(forged.toString()).toBe(`${WEB}/`)
  })

  it("la dirección de Meta abierta por otra persona no conecta su cuenta en una tienda ajena", async () => {
    // Ana empieza en su tienda y le manda a Rosa la dirección de Instagram.
    const started = await call(
      "ana",
      "POST",
      `/api/stores/${otherStore}/social-channels/instagram/login`,
      {},
    )
    expect(started.status).toBe(200)
    // Rosa entra con su cuenta: la vuelta solo guarda el código y la lleva a la tienda de Ana.
    const back = await callback("instagram", {
      code: "codigo-de-rosa",
      state: stateOf(started.json.url),
    })
    expect(back.pathname).toBe(`/s/${otherStore}/settings/integrations/instagram`)
    // La app de Rosa intenta terminar: no es su tienda ni su conexión. No se gasta ni se cambia.
    expect((await finish("rosa", "instagram", back)).status).toBe(404)
    const notYours = await finish("rosa", "instagram", back, base)
    expect(notYours.status).toBe(403)
    expect(notYours.json.error.code).toBe("NOT_YOURS")
    expect(asked.some((a) => a.url.host === "api.instagram.com")).toBe(false)
    expect(
      await db.ownerDb
        .select()
        .from(socialConnection)
        .where(eq(socialConnection.storeId, otherStore)),
    ).toHaveLength(0)
    const [kept] = await db.ownerDb
      .select({ codeEnc: socialLogin.codeEnc })
      .from(socialLogin)
      .where(eq(socialLogin.finishId, back.searchParams.get("finish")!))
    expect(kept?.codeEnc).toBeTruthy()
    expect(kept!.codeEnc).not.toContain("codigo-de-rosa")
    await db.ownerDb.delete(socialLogin)
  })

  it("los mensajes de Instagram Login llegan firmados con la clave de la app de Instagram", async () => {
    const body = JSON.stringify({
      object: "instagram",
      entry: [
        {
          id: IG_USER,
          time: Date.now(),
          messaging: [
            {
              sender: { id: "5550001" },
              recipient: { id: IG_USER },
              timestamp: Date.now(),
              message: { mid: `mid.${randomUUID()}`, text: "¿Tienen talla 37?" },
            },
          ],
        },
      ],
    })
    const sign = (secret: string) =>
      `sha256=${createHmac("sha256", secret).update(body, "utf8").digest("hex")}`
    const post = (secret: string) =>
      app.request(`${SERVER}/webhooks/whatsapp`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-hub-signature-256": sign(secret) },
        body,
      })
    expect((await post("otra-clave")).status).toBe(401)
    expect((await post(IG_APP_SECRET)).status).toBe(200)
    await settle()
    const [chat] = await db.ownerDb
      .select()
      .from(conversation)
      .where(and(eq(conversation.storeId, storeId), eq(conversation.channel, "instagram")))
    expect(chat?.channelAccountId).toBe(IG_USER)
  })

  it("la clave de Instagram se renueva antes de vencer y, si Instagram ya no la acepta, se cayó", async () => {
    await db.ownerDb
      .update(socialConnection)
      .set({ tokenExpiresAt: new Date(Date.now() + 10 * 86_400_000) })
      .where(eq(socialConnection.channel, "instagram"))
    const run = await renewMetaTokens(db.ownerDb, deps)
    expect(run.renewed).toBe(1)
    const [row] = await db.ownerDb
      .select()
      .from(socialConnection)
      .where(eq(socialConnection.channel, "instagram"))
    expect(row!.tokenExpiresAt!.getTime()).toBeGreaterThan(Date.now() + 50 * 86_400_000)
    await db.ownerDb
      .update(socialConnection)
      .set({ tokenExpiresAt: new Date(Date.now() + 86_400_000) })
      .where(eq(socialConnection.channel, "instagram"))
    // Un límite de ritmo no es caída: se reintenta en la vuelta siguiente.
    meta.set(`GET ${IG}/refresh_access_token`, () =>
      json({ error: { code: 4, message: "Application request limit reached" } }, 400),
    )
    meta.set(`GET ${IG}/v25.0/me`, () =>
      json({ error: { code: 4, message: "Application request limit reached" } }, 400),
    )
    expect(await renewMetaTokens(db.ownerDb, deps)).toMatchObject({ lost: 0, failed: 1 })
    const throttled = await call("rosa", "GET", `${base}/social-channels`)
    expect(throttled.json.lines[0].lost).toBeNull()
    meta.set(`GET ${IG}/refresh_access_token`, () =>
      json({ error: { code: 190, message: "Session has expired" } }, 400),
    )
    meta.set(`GET ${IG}/v25.0/me`, () =>
      json({ error: { code: 190, message: "Session has expired" } }, 400),
    )
    expect((await renewMetaTokens(db.ownerDb, deps)).lost).toBe(1)
    const status = await call("rosa", "GET", `${base}/social-channels`)
    expect(status.json.lines[0].lost).toMatchObject({ reason: "token" })
    expect(status.json.lines[0].verified).toBe(false)
  })
})

describe("conectar Messenger con Facebook", () => {
  async function choose() {
    const started = await call("rosa", "POST", `${base}/social-channels/messenger/login`, {})
    expect(started.status).toBe(200)
    const url = new URL(started.json.url)
    expect(url.searchParams.get("config_id")).toBe("223456789012")
    const back = await callback("facebook-pages", {
      code: "codigo",
      state: stateOf(started.json.url),
    })
    expect(back.pathname).toBe(`/s/${storeId}/settings/integrations/messenger`)
    const done = await finish("rosa", "messenger", back)
    expect(done.status).toBe(200)
    const id = done.json.selectionId
    expect(id).toBeTruthy()
    return id as string
  }

  it("se elige la página (sin ver claves), con su Instagram si la tienda no tiene el suyo", async () => {
    // La segunda página es de otra tienda.
    await db.ownerDb.insert(socialConnection).values({
      storeId: otherStore,
      channel: "messenger",
      accountId: PAGE_TWO,
      appId: APP_ID,
      displayName: "Otra página",
      accessTokenEnc: "semilla",
      connectedBy: "u-rosa",
      via: "facebook",
      connectedWith: "button",
    })
    // Sin el Instagram de antes: el que viene con la página entra.
    await db.ownerDb
      .delete(socialConnection)
      .where(and(eq(socialConnection.storeId, storeId), eq(socialConnection.channel, "instagram")))
    const id = await choose()
    const listed = await call("rosa", "GET", `${base}/social-channels/messenger/selection/${id}`)
    expect(listed.status).toBe(200)
    expect(JSON.stringify(listed.json)).not.toContain(PAGE_TOKEN)
    expect(listed.json.pages).toEqual([
      {
        id: PAGE,
        name: "Calzados Rosa",
        instagram: { id: LINKED_IG, username: "rosa.tienda" },
        takenByOtherStore: false,
        current: false,
      },
      {
        id: PAGE_TWO,
        name: "Otra página",
        instagram: null,
        takenByOtherStore: true,
        current: false,
      },
    ])
    expect(
      (await call("lucia", "GET", `${base}/social-channels/messenger/selection/${id}`)).status,
    ).toBe(403)
    const taken = await call("rosa", "POST", `${base}/social-channels/messenger/selection/${id}`, {
      pageId: PAGE_TWO,
      alsoInstagram: false,
    })
    expect(taken.status).toBe(409)
    expect(taken.json.error.code).toBe("TAKEN")
    const chosen = await call("rosa", "POST", `${base}/social-channels/messenger/selection/${id}`, {
      pageId: PAGE,
      alsoInstagram: true,
    })
    expect(chosen.status).toBe(200)
    expect(chosen.json).toEqual({ connected: ["messenger", "instagram"] })
    expect(asked.some((a) => a.url.pathname === `/v25.0/${PAGE}/subscribed_apps`)).toBe(true)
    const lines = await db.ownerDb
      .select()
      .from(socialConnection)
      .where(eq(socialConnection.storeId, storeId))
    expect(lines.map((l) => [l.channel, l.accountId, l.via, l.connectedWith]).sort()).toEqual([
      ["instagram", LINKED_IG, "facebook", "button"],
      ["messenger", PAGE, "facebook", "button"],
    ])
    // Un solo uso.
    const again = await call("rosa", "POST", `${base}/social-channels/messenger/selection/${id}`, {
      pageId: PAGE,
      alsoInstagram: false,
    })
    expect(again.status).toBe(410)
    expect(await db.ownerDb.select().from(socialPageSelection)).toHaveLength(0)
  })

  it("sin páginas marcadas vuelve con no_pages", async () => {
    meta.set(`GET ${FB}/v25.0/me/accounts`, () => json({ data: [] }))
    const started = await call("rosa", "POST", `${base}/social-channels/messenger/login`, {})
    const back = await callback("facebook-pages", { code: "c", state: stateOf(started.json.url) })
    const done = await finish("rosa", "messenger", back)
    expect(done.status).toBe(400)
    expect(done.json.error.code).toBe("NO_PAGES")
  })

  it("sin el permiso de responder, la página no se conecta; si Meta no dice los permisos, tampoco", async () => {
    meta.set(`GET ${FB}/v25.0/debug_token`, () =>
      json({ data: { is_valid: true, scopes: ["pages_show_list"], expires_at: 0 } }),
    )
    const id = await choose()
    const missing = await call(
      "rosa",
      "POST",
      `${base}/social-channels/messenger/selection/${id}`,
      {
        pageId: PAGE,
        alsoInstagram: false,
      },
    )
    expect(missing.status).toBe(400)
    expect(missing.json.error.code).toBe("MISSING_PERMISSION")
    meta.set(`GET ${FB}/v25.0/debug_token`, () => json({ error: { code: 2, message: "x" } }, 500))
    const down = await call("rosa", "POST", `${base}/social-channels/messenger/selection/${id}`, {
      pageId: PAGE,
      alsoInstagram: false,
    })
    expect(down.status).toBe(502)
    expect(down.json.error.code).toBe("META_DOWN")
    expect(asked.filter((a) => a.url.pathname.endsWith("/debug_token")).length).toBeGreaterThan(2)
    // La selección sigue sirviendo: no se gastó.
    metaAsUsual()
    expect(
      (
        await call("rosa", "POST", `${base}/social-channels/messenger/selection/${id}`, {
          pageId: PAGE,
          alsoInstagram: false,
        })
      ).json,
    ).toEqual({ connected: ["messenger"] })
  })

  it("dar permiso de publicar pone al día la página conectada y vuelve con connected=1", async () => {
    const started = await call("rosa", "POST", `${base}/social-channels/messenger/login`, {
      publish: true,
    })
    expect(new URL(started.json.url).searchParams.get("config_id")).toBe("323456789012")
    const back = await callback("facebook-pages", { code: "c", state: stateOf(started.json.url) })
    expect((await finish("rosa", "messenger", back)).json).toEqual({ connected: ["messenger"] })
  })

  it("si Meta frena por ritmo, el mensaje queda para la vuelta siguiente", async () => {
    const [chat] = await db.ownerDb
      .insert(conversation)
      .values({
        storeId,
        channel: "messenger",
        channelAccountId: PAGE,
        externalThreadId: "msgr:2220001",
        customerName: "Carla Ríos",
        createdBy: "channel:messenger",
        lastCustomerAt: new Date(),
      })
      .returning({ id: conversation.id })
    const [saved] = await db.ownerDb
      .insert(conversationMessage)
      .values({
        storeId,
        conversationId: chat!.id,
        author: "person",
        actorUserId: "u-rosa",
        text: "Sí, tenemos la 37",
        delivery: "unsent",
      })
      .returning({ id: conversationMessage.id })
    meta.set(`POST ${FB}/v25.0/${PAGE}/messages`, () =>
      json(
        { error: { code: 613, message: "Calls to this api have exceeded the rate limit" } },
        400,
      ),
    )
    await sendSocial(db.ownerDb, deps)
    expect(
      await db.ownerDb.select().from(whatsappSend).where(eq(whatsappSend.messageId, saved!.id)),
    ).toHaveLength(0)
    metaAsUsual()
    await sendSocial(db.ownerDb, deps)
    const [send] = await db.ownerDb
      .select()
      .from(whatsappSend)
      .where(eq(whatsappSend.messageId, saved!.id))
    expect(send?.state).toBe("sent")
  })

  it("la respuesta a un mensaje de la clienta sale citándolo con `reply_to`", async () => {
    const [chat] = await db.ownerDb
      .insert(conversation)
      .values({
        storeId,
        channel: "messenger",
        channelAccountId: PAGE,
        externalThreadId: "msgr:2220002",
        customerName: "Elena Paz",
        createdBy: "channel:messenger",
        lastCustomerAt: new Date(),
      })
      .returning({ id: conversation.id })
    const [asked] = await db.ownerDb
      .insert(conversationMessage)
      .values({
        storeId,
        conversationId: chat!.id,
        author: "customer",
        actorUserId: "canal",
        text: "¿Hacen envíos al Callao?",
        externalId: "m_pregunta_1",
      })
      .returning({ id: conversationMessage.id })
    await db.ownerDb.insert(conversationMessage).values({
      storeId,
      conversationId: chat!.id,
      author: "person",
      actorUserId: "u-rosa",
      text: "Sí, al Callao llegamos en el día",
      delivery: "unsent",
      detail: { replyTo: asked!.id },
    })
    const bodies: unknown[] = []
    meta.set(`POST ${FB}/v25.0/${PAGE}/messages`, (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)))
      return json({ recipient_id: "2220002", message_id: "m_respuesta_1" })
    })
    await sendSocial(db.ownerDb, deps)
    expect(bodies).toContainEqual(
      expect.objectContaining({
        reply_to: { mid: "m_pregunta_1" },
      }),
    )
    metaAsUsual()
  })

  it("si Meta dice que cambió la contraseña, se cayó con su motivo y no sale nada más", async () => {
    const [chat] = await db.ownerDb
      .select()
      .from(conversation)
      .where(and(eq(conversation.storeId, storeId), eq(conversation.channel, "messenger")))
    const write = async (text: string) =>
      (
        await db.ownerDb
          .insert(conversationMessage)
          .values({
            storeId,
            conversationId: chat!.id,
            author: "person",
            actorUserId: "u-rosa",
            text,
            delivery: "unsent",
          })
          .returning({ id: conversationMessage.id })
      )[0]!.id
    const first = await write("Te la separo")
    const expired = () =>
      json({ error: { code: 190, error_subcode: 460, message: "Password changed" } }, 400)
    meta.set(`POST ${FB}/v25.0/${PAGE}/messages`, expired)
    meta.set(`GET ${FB}/v25.0/${PAGE}`, expired)
    await sendSocial(db.ownerDb, deps)
    const [send] = await db.ownerDb
      .select()
      .from(whatsappSend)
      .where(eq(whatsappSend.messageId, first))
    expect(send?.state).toBe("rejected")
    const status = await call("rosa", "GET", `${base}/social-channels`)
    const messenger = status.json.lines.find((l: Json) => l.channel === "messenger")
    expect(messenger.lost).toMatchObject({ reason: "password_changed" })
    // Con la línea caída no sale nada: queda esperando.
    const second = await write("¿Sigues ahí?")
    asked.length = 0
    await sendSocial(db.ownerDb, deps)
    expect(asked.filter((a) => a.url.pathname.endsWith("/messages"))).toHaveLength(0)
    expect(
      await db.ownerDb.select().from(whatsappSend).where(eq(whatsappSend.messageId, second)),
    ).toHaveLength(0)
    // Volver a conectar limpia «Se cayó».
    metaAsUsual()
    const id = await choose()
    const chosen = await call("rosa", "POST", `${base}/social-channels/messenger/selection/${id}`, {
      pageId: PAGE,
      alsoInstagram: false,
    })
    expect(chosen.json).toEqual({ connected: ["messenger"] })
    const [row] = await db.ownerDb
      .select()
      .from(socialConnection)
      .where(and(eq(socialConnection.storeId, storeId), eq(socialConnection.channel, "messenger")))
    expect(row?.lostAt).toBeNull()
  })
})

describe("con la app propia de la tienda", () => {
  const keys = `/api/stores/${keysStore}`

  it("muestra su estado y la dirección de los avisos; pegar claves pide la app verificada", async () => {
    expect((await call("rosa", "GET", `${keys}/meta-app`)).json).toEqual({
      state: "none",
      appId: null,
      webhookUrl: null,
      verifyToken: null,
    })
    const before = await call("rosa", "POST", `${keys}/social-channels/messenger`, {
      accessToken: PAGE_TOKEN,
    })
    expect(before.status).toBe(409)
    const made = await call("rosa", "POST", `${keys}/meta-app`, {
      appId: "5550000011112222",
      appSecret: "clave-secreta-de-su-app-propia",
    })
    expect(made.status).toBe(200)
    const pending = await call("rosa", "GET", `${keys}/meta-app`)
    expect(pending.json).toEqual({
      state: "pending",
      appId: "5550000011112222",
      webhookUrl: `${SERVER}/webhooks/meta/${keysStore}`,
      verifyToken: made.json.verifyToken,
    })
    await db.ownerDb
      .update(storeMetaApp)
      .set({ verifiedAt: new Date() })
      .where(eq(storeMetaApp.storeId, keysStore))
    expect((await call("rosa", "GET", `${keys}/meta-app`)).json.state).toBe("verified")
  })

  it("una clave que vence no se acepta: dice la fecha", async () => {
    const at = Math.floor(Date.UTC(2027, 1, 2, 12) / 1000)
    meta.set(`GET ${FB}/v25.0/app`, () => json({ id: "5550000011112222" }))
    meta.set(`GET ${FB}/v25.0/debug_token`, () =>
      json({ data: { is_valid: true, type: "PAGE", expires_at: at, scopes: [] } }),
    )
    const sent = await call("rosa", "POST", `${keys}/social-channels/messenger`, {
      accessToken: PAGE_TOKEN,
    })
    expect(sent.status).toBe(400)
    expect(sent.json.error.code).toBe("TOKEN_EXPIRES")
    expect(sent.json.error.message).toContain("vence el 2 de febrero")
    expect(sent.json.error.fields.expiresAt).toBe(new Date(at * 1000).toISOString())
  })

  it("las líneas del botón no impiden crear ni quitar la app propia", async () => {
    const lines = await db.ownerDb
      .select({ with: socialConnection.connectedWith })
      .from(socialConnection)
      .where(eq(socialConnection.storeId, storeId))
    expect(lines.length).toBeGreaterThan(0)
    expect(lines.every((l) => l.with === "button")).toBe(true)
    const made = await call("rosa", "POST", `${base}/meta-app`, {
      appId: "5550000033334444",
      appSecret: "clave-secreta-de-otra-app-propia",
    })
    expect(made.status).toBe(200)
    expect((await call("rosa", "DELETE", `${base}/meta-app`)).status).toBe(204)
  })
})

describe("conectar Instagram con el inicio de sesión unificado", () => {
  const UNI_IG = "17841400000000099"
  const BISU = `EAAbisu${"b".repeat(40)}`
  const unifiedDeps: WhatsAppDeps = { ...deps, instagramConfigId: "423456789012" }
  let unifiedApp: ReturnType<typeof createApp>
  const otherBase = `/api/stores/${otherStore}`

  beforeAll(() => {
    unifiedApp = createApp({
      appDb: db.appDb,
      ownerDb: db.ownerDb,
      account: { url: ACCOUNT, eventsSecret: "", keys },
      webURL: WEB,
      whatsapp: unifiedDeps,
    })
  })

  function metaUnified(accounts: unknown[] = [{ id: UNI_IG, username: "otra.tienda" }]) {
    meta.set(`GET ${FB}/v25.0/oauth/access_token`, () => json({ access_token: BISU }))
    meta.set(`GET ${FB}/v25.0/me/assigned_instagram_accounts`, () => json({ data: accounts }))
    meta.set(`POST ${FB}/v25.0/${UNI_IG}/subscribed_apps`, () => json({ success: true }))
    meta.set(`GET ${FB}/v25.0/${UNI_IG}`, () => json({ id: UNI_IG, username: "otra.tienda" }))
    meta.set(`POST ${FB}/v25.0/${UNI_IG}/messages`, () =>
      json({ recipient_id: "7770001", message_id: `m_${randomUUID()}` }),
    )
  }

  async function connect() {
    const started = await call(
      "ana",
      "POST",
      `${otherBase}/social-channels/instagram/login`,
      {},
      unifiedApp,
    )
    expect(started.status).toBe(200)
    const url = new URL(started.json.url)
    const res = await unifiedApp.request(
      `${SERVER}/oauth/instagram/callback?${new URLSearchParams({ code: "codigo-unificado", state: stateOf(started.json.url) })}`,
    )
    const back = new URL(res.headers.get("location")!)
    return {
      url,
      done: await call(
        "ana",
        "POST",
        `${otherBase}/social-channels/instagram/login/finish`,
        { loginId: back.searchParams.get("finish") },
        unifiedApp,
      ),
    }
  }

  it("la ventana es la de Facebook con la configuración de Instagram; queda conectada sin página", async () => {
    metaUnified([])
    const none = await connect()
    expect(none.url.host).toBe("www.facebook.com")
    expect(none.url.searchParams.get("client_id")).toBe(APP_ID)
    expect(none.url.searchParams.get("config_id")).toBe("423456789012")
    expect(none.url.searchParams.get("redirect_uri")).toBe(`${SERVER}/oauth/instagram/callback`)
    expect(none.done.status).toBe(400)
    expect(none.done.json.error.code).toBe("NO_INSTAGRAM")
    metaUnified([{ id: UNI_IG }, { id: "17841400000000100" }])
    expect((await connect()).done.json.error.code).toBe("MANY_INSTAGRAM")
    metaUnified()
    const { done } = await connect()
    expect(done.status).toBe(200)
    expect(done.json).toEqual({ connected: ["instagram"] })
    const [row] = await db.ownerDb
      .select()
      .from(socialConnection)
      .where(
        and(eq(socialConnection.storeId, otherStore), eq(socialConnection.channel, "instagram")),
      )
    expect(row).toMatchObject({
      accountId: UNI_IG,
      appId: APP_ID,
      via: "unified",
      connectedWith: "button",
      displayName: "@otra.tienda",
      tokenExpiresAt: null,
    })
    expect(row!.accessTokenEnc).not.toContain(BISU)
    expect(
      asked.some(
        (a) => a.method === "POST" && a.url.pathname === `/v25.0/${UNI_IG}/subscribed_apps`,
      ),
    ).toBe(true)
    const status = await call("ana", "GET", `${otherBase}/social-channels`, undefined, unifiedApp)
    expect(status.json.lines).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          channel: "instagram",
          via: "unified",
          verified: true,
          lost: null,
        }),
      ]),
    )
    expect(JSON.stringify(status.json)).not.toContain(BISU)
  })

  it("los avisos llegan firmados con la clave de la app de gestorIA y la respuesta sale por graph.facebook.com", async () => {
    metaUnified()
    const body = JSON.stringify({
      object: "instagram",
      entry: [
        {
          id: UNI_IG,
          time: Date.now(),
          messaging: [
            {
              sender: { id: "7770001" },
              recipient: { id: UNI_IG },
              timestamp: Date.now(),
              message: { mid: `mid.${randomUUID()}`, text: "¿Hacen envíos?" },
            },
          ],
        },
      ],
    })
    const signature = `sha256=${createHmac("sha256", APP_SECRET).update(body, "utf8").digest("hex")}`
    const res = await unifiedApp.request(`${SERVER}/webhooks/whatsapp`, {
      method: "POST",
      headers: { "content-type": "application/json", "x-hub-signature-256": signature },
      body,
    })
    expect(res.status).toBe(200)
    await settle()
    const [chat] = await db.ownerDb
      .select()
      .from(conversation)
      .where(and(eq(conversation.storeId, otherStore), eq(conversation.channel, "instagram")))
    expect(chat?.channelAccountId).toBe(UNI_IG)
    const [saved] = await db.ownerDb
      .insert(conversationMessage)
      .values({
        storeId: otherStore,
        conversationId: chat!.id,
        author: "person",
        actorUserId: "u-ana",
        text: "Sí, a todo el país",
        delivery: "unsent",
      })
      .returning({ id: conversationMessage.id })
    asked.length = 0
    await sendSocial(db.ownerDb, unifiedDeps)
    const [send] = await db.ownerDb
      .select()
      .from(whatsappSend)
      .where(eq(whatsappSend.messageId, saved!.id))
    expect(send?.state).toBe("sent")
    expect(
      asked.some(
        (a) =>
          a.method === "POST" &&
          a.url.host === FB &&
          a.url.pathname === `/v25.0/${UNI_IG}/messages`,
      ),
    ).toBe(true)
  })
})
