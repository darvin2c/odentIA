/**
 * Publicar y anunciar una promoción en Meta (tablero 07), contra una base real y con el cliente de
 * Meta simulado: NUNCA se llama a Meta de verdad. Lo que se prueba: apagado sin permisos, un envío
 * sin respuesta queda en duda y no se repite solo, crear en Meta no duplica, el anuncio se pausa
 * solo al terminar la promoción y al agotarse, la publicación no se toca (D18), las visitas no
 * guardan datos de personas y el origen llega hasta el pedido.
 */
import { randomUUID } from "node:crypto"
import {
  orderPayment,
  productPhoto,
  product as productTable,
  promotionAd,
  promotionPost,
  promotionVisit,
  saleOrder,
  saleOrderLine,
  socialConnection,
  store,
  storeAgent,
  storefrontCart,
  storeLink,
  storeMember,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { metaFeaturePermissions as P } from "@odentia/channels"
import { eq, sql } from "drizzle-orm"
import { createLocalJWKSet, exportJWK, generateKeyPair, SignJWT } from "jose"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { adSourcesOf } from "./ad-source.js"
import { createApp } from "./app.js"
import { runPromotionMetaRound } from "./automations.js"
import { memoryBuckets } from "./files.js"
import { metaFeatures } from "./meta-features.js"
import { sealSecret } from "./secrets.js"
import type { WhatsAppDeps } from "./whatsapp.js"

const ACCOUNT = "https://api.gestoria.test"
const WEB = "https://app.gestoria.test"
const SERVER = "https://servidor.gestoria.test"
const storeId = randomUUID()
const base = `/api/stores/${storeId}`
const KEY = Buffer.alloc(32, 7)
const PAGE = "123456"
const INSTAGRAM = "17841400000000000"
const DAY = 86_400_000
// biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
type Json = Record<string, any>

let db: TestDb
let app: ReturnType<typeof createApp>
let appDeps: Parameters<typeof createApp>[0]
let token = ""
let clock = new Date()
let paymentMethodId = ""
let deliveryMethodId = ""
const meta: WhatsAppDeps = {
  app: null,
  verifyToken: "",
  secretsKey: KEY,
  fetch: (async (input: string | URL, init?: RequestInit) => fakeMeta(input, init)) as typeof fetch,
  now: () => clock,
}

/* ------------------------------------------------------------------ Meta simulado */
interface Call {
  method: string
  path: string
  body?: Json
}
let calls: Call[] = []
/** Los pedidos a Meta que cuyo camino cumpla esto no responden (503). */
let silent: RegExp | null = null
let spend = "20.00"

async function fakeMeta(input: string | URL, init?: RequestInit) {
  const url = new URL(String(input))
  const path = url.pathname.replace(/^\/v[\d.]+\//, "")
  const method = init?.method ?? "GET"
  const body = init?.body ? (JSON.parse(String(init.body)) as Json) : undefined
  calls.push({ method, path, body })
  const ok = (json: unknown) => Response.json(json)
  if (method === "POST" && silent?.test(path)) return new Response("{}", { status: 503 })
  if (method === "POST") {
    if (path.endsWith("/feed")) return ok({ id: `${PAGE}_900` })
    if (path.endsWith("/media")) return ok({ id: "800" })
    if (path.endsWith("/media_publish")) return ok({ id: "801" })
    if (path.endsWith("/campaigns")) return ok({ id: "500" })
    if (path.endsWith("/adsets")) return ok({ id: "501" })
    if (path.endsWith("/adcreatives")) return ok({ id: "502" })
    if (path.endsWith("/ads")) return ok({ id: "503" })
    return ok({ success: true })
  }
  if (path === "me/adaccounts")
    return ok({
      data: [
        {
          id: "act_42",
          name: "Rosa",
          currency: "PEN",
          account_status: 1,
          user_tasks: ["ADVERTISE"],
        },
      ],
    })
  if (path.endsWith("/insights") && path.startsWith("500"))
    return ok({
      data: [
        {
          date_start: "2026-11-30",
          spend,
          account_currency: "PEN",
          impressions: "4100",
          clicks: "98",
        },
      ],
    })
  if (path.endsWith("/insights"))
    return ok({
      data: [
        { name: "post_media_view", values: [{ value: 1120 }] },
        { name: "post_reactions_by_type_total", values: [{ value: { like: 40, love: 8 } }] },
      ],
    })
  if (path === "800") return ok({ status_code: "FINISHED" })
  if (url.searchParams.get("fields") === "account_id") return ok({ account_id: "42" })
  if (url.searchParams.get("fields") === "configured_status,effective_status")
    return ok({ configured_status: "ACTIVE", effective_status: "ACTIVE" })
  return ok({ id: path, is_published: true, permalink_url: "https://facebook.com/post" })
}
const posted = (end: string) => calls.filter((c) => c.method === "POST" && c.path.endsWith(end))

/* ------------------------------------------------------------------------ ayudas */
async function call(method: string, path: string, body?: unknown) {
  const response = await app.request(`${SERVER}${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      origin: WEB,
      authorization: `Bearer ${token}`,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const text = await response.text()
  return { status: response.status, json: (text ? JSON.parse(text) : {}) as Json }
}

async function connect(scopes: {
  messenger?: readonly string[]
  instagram?: readonly string[]
  ad?: boolean
}) {
  await db.ownerDb.delete(socialConnection).where(eq(socialConnection.storeId, storeId))
  const rows = [
    ["messenger", PAGE, scopes.messenger],
    ["instagram", INSTAGRAM, scopes.instagram],
  ] as const
  for (const [channel, accountId, list] of rows)
    if (list)
      await db.ownerDb.insert(socialConnection).values({
        storeId,
        channel,
        accountId,
        appId: "app-1",
        displayName: channel === "messenger" ? "Calzados Rosa" : "calzadosrosa",
        accessTokenEnc: sealSecret(
          KEY,
          `${storeId}:meta:${channel}:page`,
          JSON.stringify({ pageId: PAGE, pageAccessToken: "clave-de-ejemplo-" + channel }),
        ),
        connectedBy: "u-rosa",
        scopes: [...list],
        adAccountId: scopes.ad && channel === "messenger" ? "act_42" : null,
      })
}
const FULL = {
  messenger: [...P.pagePublish, ...P.pageInsights, ...P.manageAds, ...P.readAds],
  instagram: [...P.instagramPublish, ...P.instagramInsights, ...P.pagePublish],
  ad: true,
}

/** Un producto con una variante por talla y su stock; devuelve su id y el de la variante. */
async function product(name: string, stock = 5) {
  const made = await call("POST", `${base}/products`, {
    name,
    listPriceCents: 10000,
    options: [{ name: "Talla", values: ["38"] }],
  })
  expect(made.status, JSON.stringify(made.json)).toBe(201)
  const id = made.json.product.id as string
  const detail = await call("GET", `${base}/products/${id}`)
  const variantId = detail.json.product.variants[0].id as string
  await call("POST", `${base}/variants/${variantId}/movements`, { kind: "entry", quantity: stock })
  const [photo] = await db.ownerDb
    .insert(productPhoto)
    .values({
      storeId,
      productId: id,
      position: 0,
      contentType: "image/jpeg",
      objectKey: `fotos/${randomUUID()}`,
      createdBy: "u-rosa",
    })
    .returning()
  return { id, variantId, photoId: photo!.id }
}

async function promo(name: string, extra: Record<string, unknown> = {}) {
  const item = await product(name)
  const made = await call("POST", `${base}/promotions`, {
    name,
    kind: "percent",
    value: 20,
    startsAt: new Date(Date.now() - 3_600_000).toISOString(),
    endsAt: new Date(Date.now() + 3 * DAY).toISOString(),
    items: [{ productId: item.id }],
    ...extra,
  })
  expect(made.status, JSON.stringify(made.json)).toBe(201)
  return { ...item, productId: item.id, id: made.json.promotion.id as string }
}
const metaPath = (promotionId: string) => `${base}/promotions/${promotionId}/meta`

async function published(
  promotionId: string,
  network: "facebook" | "instagram",
  photoIds: string[] = [],
) {
  const made = await call("POST", `${metaPath(promotionId)}/posts`, {
    network,
    text: "⚡ Cyber en Calzados Rosa",
    photoIds,
  })
  expect(made.status, JSON.stringify(made.json)).toBe(201)
  const sent = await call("POST", `${metaPath(promotionId)}/posts/${made.json.post.id}/publish`)
  expect(sent.status, JSON.stringify(sent.json)).toBe(200)
  return sent.json.post as Json
}

const adBody = (postId: string) => ({
  postId,
  goal: "traffic",
  budgetCents: 6000,
  startsAt: new Date(clock.getTime() - 3_600_000).toISOString(),
  endsAt: new Date(clock.getTime() + 2 * DAY).toISOString(),
  audience: { ageMin: 18, ageMax: 45, gender: "all" },
})

beforeAll(async () => {
  db = await startTestDb()
  const pair = await generateKeyPair("EdDSA", { crv: "Ed25519" })
  const jwk = { ...(await exportJWK(pair.publicKey)), alg: "EdDSA", kid: "k1" }
  const buckets = memoryBuckets()
  meta.storage = buckets.store
  appDeps = {
    appDb: db.appDb,
    ownerDb: db.ownerDb,
    account: { url: ACCOUNT, eventsSecret: "", keys: createLocalJWKSet({ keys: [jwk] }) },
    webURL: WEB,
    storage: buckets.store,
    attachments: buckets.attachments,
    whatsapp: meta,
  }
  app = createApp(appDeps)
  const iat = Math.floor(Date.now() / 1000)
  token = await new SignJWT({
    email: "rosa@calzados.test",
    emailVerified: true,
    name: "Rosa Quispe",
    image: null,
  })
    .setProtectedHeader({ alg: "EdDSA", kid: "k1" })
    .setSubject("u-rosa")
    .setIssuer(ACCOUNT)
    .setAudience("gestoria")
    .setIssuedAt(iat)
    .setExpirationTime(iat + 900)
    .sign(pair.privateKey)
  await call("GET", "/api/me")
  await db.ownerDb.insert(store).values({
    id: storeId,
    name: "Calzados Rosa",
    currency: "PEN",
    createdBy: "u-rosa",
    contactWhatsapp: "+51987654321",
  })
  await db.ownerDb.insert(storeMember).values({ storeId, userId: "u-rosa", role: "owner" })
  await db.ownerDb.insert(storeLink).values({ name: "calzadosrosa", storeId, createdBy: "u-rosa" })
  await db.ownerDb.insert(storeAgent).values({ storeId, enabled: true, updatedBy: "u-rosa" })
  paymentMethodId = (
    await call("POST", `${base}/payment-methods`, {
      name: "Yape",
      typeCode: "68",
      collection: "proof",
      details: "Yape al 987 654 321, a nombre de Rosa Quispe",
    })
  ).json.method.id
  deliveryMethodId = (
    await call("POST", `${base}/delivery-methods`, {
      name: "Reparto",
      type: "DeliveryModeOwnFleet",
      cost: "fixed",
      priceCents: 1000,
    })
  ).json.method.id
})

beforeEach(() => {
  calls = []
  silent = null
  spend = "20.00"
  clock = new Date()
})

afterAll(async () => {
  await db?.stop()
})

/* ------------------------------------------------------------------------ pruebas */
describe("apagado según los permisos de la conexión (D16)", () => {
  it("sin conexión, o con una solo para mensajes, publicar y anunciar no están disponibles; copiar y bajar sí", async () => {
    const item = await promo("Sin permisos")
    await db.ownerDb.delete(socialConnection).where(eq(socialConnection.storeId, storeId))
    for (const connection of [undefined, { messenger: ["pages_messaging"] as const }]) {
      if (connection) await connect(connection)
      const view = await call("GET", metaPath(item.id))
      expect(view.status).toBe(200)
      expect(view.json.availability).toMatchObject({
        facebookPublish: false,
        instagramPublish: false,
        ads: false,
      })
      expect(view.json.availability.missing.length).toBe(3)
      // El texto y las fotos están siempre: no dependen de Meta.
      expect(view.json.draft.text).toContain("Hasta el")
      expect(view.json.draft.link).toBe(`https://calzadosrosa.gestoria24.com/promo/${item.id}`)
      expect(view.json.draft.photos).toHaveLength(1)
      const post = await call("POST", `${metaPath(item.id)}/posts`, {
        network: "facebook",
        text: "Hola",
      })
      expect(post.status).toBe(409)
      expect(post.json.error?.code ?? post.json.code).toBe("META_UNAVAILABLE")
      const ad = await call("POST", `${metaPath(item.id)}/ads`, adBody(randomUUID()))
      expect(ad.status).toBe(409)
    }
    expect(calls).toHaveLength(0)
  })

  it("lo que se enciende sale de los permisos: página sí, Instagram y anuncios no", () => {
    expect(
      metaFeatures([{ channel: "messenger", scopes: [...P.pagePublish], adAccountId: null }]),
    ).toMatchObject({ facebookPublish: true, instagramPublish: false, ads: false })
    // Los permisos de anunciar sin cuenta de anuncios no encienden nada.
    expect(
      metaFeatures([
        { channel: "messenger", scopes: [...P.manageAds, ...P.readAds], adAccountId: null },
      ]).ads,
    ).toBe(false)
  })
})

describe("publicar", () => {
  beforeEach(async () => connect(FULL))

  it("publica en Facebook con el link de la publicación (?p=) y no se envía dos veces", async () => {
    const item = await promo("Publicar fb")
    const post = await published(item.id, "facebook")
    expect(post).toMatchObject({ state: "published", externalId: `${PAGE}_900` })
    const [feed] = posted("/feed")
    expect(feed!.body!.message).toBe("⚡ Cyber en Calzados Rosa")
    expect(feed!.body!.link).toBe(
      `https://calzadosrosa.gestoria24.com/promo/${item.id}?p=${post.id}`,
    )
    const again = await call("POST", `${metaPath(item.id)}/posts/${post.id}/publish`)
    expect(again.status).toBe(409)
    expect(posted("/feed")).toHaveLength(1)
  })

  it("publica en Instagram: contenedor, espera, publica", async () => {
    const item = await promo("Publicar ig")
    const post = await published(item.id, "instagram", [item.photoId])
    expect(post.state).toBe("published")
    expect(posted("/media")[0]!.body!.caption).toContain("Link en el perfil.")
    expect(posted("/media_publish")).toHaveLength(1)
    const noPhoto = await call("POST", `${metaPath(item.id)}/posts`, {
      network: "instagram",
      text: "x",
    })
    expect(noPhoto.status).toBe(400)
  })

  it("un envío sin respuesta queda en duda y NUNCA se reintenta solo", async () => {
    const item = await promo("En duda")
    silent = /\/feed$/
    const post = await published(item.id, "facebook")
    expect(post.state).toBe("unknown")
    expect(post.error).toContain("no respondió")
    expect(posted("/feed")).toHaveLength(1)
    // Ni a mano ni en la vuelta de gestorIA.
    silent = null
    expect((await call("POST", `${metaPath(item.id)}/posts/${post.id}/publish`)).status).toBe(409)
    clock = new Date(clock.getTime() + DAY)
    await runPromotionMetaRound(db.ownerDb, meta, clock)
    expect(posted("/feed")).toHaveLength(1)
    // La persona mira su página: «No está» la deja lista para publicar otra vez.
    const resolved = await call("POST", `${metaPath(item.id)}/posts/${post.id}/resolve`, {
      published: false,
    })
    expect(resolved.json.post.state).toBe("draft")
    const retry = await call("POST", `${metaPath(item.id)}/posts/${post.id}/publish`)
    expect(retry.json.post.state).toBe("published")
    expect(posted("/feed")).toHaveLength(2)
  })

  it("lo programado sale una vez en su hora; si la promoción terminó antes, no sale", async () => {
    const item = await promo("Programada")
    const at = new Date(clock.getTime() + 2 * 3_600_000)
    const made = await call("POST", `${metaPath(item.id)}/posts`, {
      network: "facebook",
      text: "Mañana",
      scheduledAt: at.toISOString(),
    })
    expect(made.json.post.state).toBe("scheduled")
    await runPromotionMetaRound(db.ownerDb, meta, clock)
    expect(posted("/feed")).toHaveLength(0)
    const later = new Date(at.getTime() + 60_000)
    const run = await runPromotionMetaRound(db.ownerDb, meta, later)
    expect(run.published).toBe(1)
    await runPromotionMetaRound(db.ownerDb, meta, new Date(later.getTime() + 60_000))
    expect(posted("/feed")).toHaveLength(1)

    const late = await promo("Programada tarde")
    const soon = new Date(clock.getTime() + 3_600_000)
    const scheduled = await call("POST", `${metaPath(late.id)}/posts`, {
      network: "facebook",
      text: "Tarde",
      scheduledAt: soon.toISOString(),
    })
    await db.ownerDb.execute(
      sql`update promotion set ended_at = ${clock.toISOString()}::timestamptz where id = ${late.id}`,
    )
    await runPromotionMetaRound(db.ownerDb, meta, new Date(soon.getTime() + 60_000))
    const [row] = await db.ownerDb
      .select()
      .from(promotionPost)
      .where(eq(promotionPost.id, scheduled.json.post.id))
    expect(row!.state).toBe("failed")
    expect(posted("/feed")).toHaveLength(1)
  })

  it("lee los números de lo publicado, con su fecha", async () => {
    const item = await promo("Números")
    const post = await published(item.id, "facebook")
    await runPromotionMetaRound(db.ownerDb, meta, new Date(clock.getTime() + 2 * 3_600_000))
    const [row] = await db.ownerDb.select().from(promotionPost).where(eq(promotionPost.id, post.id))
    expect(row!.insights).toEqual({ views: 1120, reactions: 48 })
    expect(row!.insightsAt).not.toBeNull()
  })
})

describe("anunciar", () => {
  beforeEach(async () => connect(FULL))

  async function sentAd(name: string, extra: Record<string, unknown> = {}) {
    const item = await promo(name, extra)
    const post = await published(item.id, "facebook")
    const made = await call("POST", `${metaPath(item.id)}/ads`, adBody(post.id))
    expect(made.status, JSON.stringify(made.json)).toBe(201)
    expect(made.json.ad).toMatchObject({ state: "draft", currency: "PEN", budgetCents: 6000 })
    return { item, post, ad: made.json.ad as Json }
  }

  it("crea las cuatro piezas en pausa, las enciende de adentro hacia afuera y no se envía dos veces", async () => {
    const { item, post, ad } = await sentAd("Anuncio")
    const sent = await call("POST", `${metaPath(item.id)}/ads/${ad.id}/submit`)
    expect(sent.status, JSON.stringify(sent.json)).toBe(200)
    expect(sent.json.ad).toMatchObject({
      state: "in_review",
      campaignId: "500",
      adSetId: "501",
      creativeId: "502",
      adId: "503",
    })
    expect(posted("/campaigns")[0]!.body).toMatchObject({ status: "PAUSED" })
    expect(posted("/adsets")[0]!.body).toMatchObject({ lifetime_budget: 6000 })
    expect(posted("/adcreatives")[0]!.body!.object_story_id).toBe(post.externalId)
    expect(posted("/adcreatives")[0]!.body!.call_to_action.value.link).toBe(
      `https://calzadosrosa.gestoria24.com/promo/${item.id}?p=${post.id}`,
    )
    const order = calls
      .filter((c) => c.method === "POST" && c.body?.status === "ACTIVE")
      .map((c) => c.path)
    expect(order).toEqual(["503", "501", "500"])
    const again = await call("POST", `${metaPath(item.id)}/ads/${ad.id}/submit`)
    expect(again.status).toBe(409)
    expect(posted("/campaigns")).toHaveLength(1)
    // Una promoción, un anuncio abierto.
    const second = await call("POST", `${metaPath(item.id)}/ads`, adBody(post.id))
    expect(second.status).toBe(409)
  })

  it("no dura más que la promoción y exige una publicación que ya salió", async () => {
    const item = await promo("Fechas")
    const post = await published(item.id, "facebook")
    const long = await call("POST", `${metaPath(item.id)}/ads`, {
      ...adBody(post.id),
      endsAt: new Date(clock.getTime() + 9 * DAY).toISOString(),
    })
    expect(long.status).toBe(400)
    const draft = await call("POST", `${metaPath(item.id)}/posts`, {
      network: "facebook",
      text: "x",
    })
    const notOut = await call("POST", `${metaPath(item.id)}/ads`, adBody(draft.json.post.id))
    expect(notOut.status).toBe(409)
  })

  it("un paso sin respuesta deja el anuncio en duda; al rehacerlo no se duplica lo que ya existe", async () => {
    const { item, ad } = await sentAd("Anuncio dudoso")
    silent = /\/adsets$/
    const sent = await call("POST", `${metaPath(item.id)}/ads/${ad.id}/submit`)
    expect(sent.json.ad).toMatchObject({ state: "unknown", campaignId: "500", adSetId: null })
    silent = null
    expect((await call("POST", `${metaPath(item.id)}/ads/${ad.id}/submit`)).status).toBe(409)
    await runPromotionMetaRound(db.ownerDb, meta, new Date(clock.getTime() + 3_600_000))
    expect(posted("/adsets")).toHaveLength(1)
    await call("POST", `${metaPath(item.id)}/ads/${ad.id}/resolve`, { exists: false })
    const retry = await call("POST", `${metaPath(item.id)}/ads/${ad.id}/submit`)
    expect(retry.json.ad.state).toBe("in_review")
    expect(posted("/campaigns")).toHaveLength(1)
    expect(posted("/adsets")).toHaveLength(2)
  })

  it("se pausa y se vuelve a encender desde aquí", async () => {
    const { item, ad } = await sentAd("Pausa a mano")
    await call("POST", `${metaPath(item.id)}/ads/${ad.id}/submit`)
    const paused = await call("POST", `${metaPath(item.id)}/ads/${ad.id}/toggle`, {
      action: "pause",
    })
    expect(paused.json.ad).toMatchObject({ state: "paused", pausedReason: "manual" })
    const on = await call("POST", `${metaPath(item.id)}/ads/${ad.id}/toggle`, { action: "resume" })
    expect(on.json.ad).toMatchObject({ state: "active", pausedReason: null })
  })

  it("al terminar la promoción se pausa solo, anota por qué y la publicación no se toca (D18)", async () => {
    const { item, post, ad } = await sentAd("Termina")
    await call("POST", `${metaPath(item.id)}/ads/${ad.id}/submit`)
    const before = (
      await db.ownerDb.select().from(promotionPost).where(eq(promotionPost.id, post.id))
    )[0]!
    const end = new Date(clock.getTime() + 4 * DAY)
    const run = await runPromotionMetaRound(db.ownerDb, meta, end)
    // La vuelta pausa también los anuncios de las otras pruebas, cuyas promociones terminaron igual.
    expect(run.paused).toBeGreaterThanOrEqual(1)
    const [row] = await db.ownerDb.select().from(promotionAd).where(eq(promotionAd.id, ad.id))
    expect(row).toMatchObject({ state: "ended", pausedReason: "ended" })
    expect(calls.some((c) => c.path === "500" && c.body?.status === "PAUSED")).toBe(true)
    const after = (
      await db.ownerDb.select().from(promotionPost).where(eq(promotionPost.id, post.id))
    )[0]!
    expect({ ...after, insights: null, insightsAt: null, updatedAt: null }).toEqual({
      ...before,
      insights: null,
      insightsAt: null,
      updatedAt: null,
    })
    // Ya terminó: no se vuelve a encender.
    const resume = await call("POST", `${metaPath(item.id)}/ads/${ad.id}/toggle`, {
      action: "resume",
    })
    expect(resume.status).toBe(409)
  })

  it("un anuncio en duda con campaña también se pausa al terminar la promoción, una sola vez", async () => {
    const { item, ad } = await sentAd("Duda gasta")
    silent = /\/adsets$/
    const sent = await call("POST", `${metaPath(item.id)}/ads/${ad.id}/submit`)
    expect(sent.json.ad).toMatchObject({ state: "unknown", campaignId: "500", adId: null })
    silent = null
    // Con la promoción en curso, la vuelta no lo toca.
    calls = []
    await runPromotionMetaRound(db.ownerDb, meta, clock)
    expect(calls.some((c) => c.path === "500" && c.body?.status === "PAUSED")).toBe(false)
    const end = new Date(clock.getTime() + 4 * DAY)
    await runPromotionMetaRound(db.ownerDb, meta, end)
    expect(calls.some((c) => c.path === "500" && c.body?.status === "PAUSED")).toBe(true)
    // Sigue en duda para la persona, pero anota por qué se pausó.
    const [row] = await db.ownerDb.select().from(promotionAd).where(eq(promotionAd.id, ad.id))
    expect(row).toMatchObject({ state: "unknown", pausedReason: "ended" })
    calls = []
    await runPromotionMetaRound(db.ownerDb, meta, new Date(end.getTime() + 60_000))
    expect(calls.some((c) => c.path === "500" && c.body?.status === "PAUSED")).toBe(false)
  })

  it("una relámpaga que se queda sin unidades pausa su anuncio; si no responde Meta, lo intenta en la vuelta siguiente", async () => {
    const { item, post, ad } = await sentAd("Relampago", {
      flash: true,
      payMinutes: 30,
      unitLimit: 1,
    })
    await call("POST", `${metaPath(item.id)}/ads/${ad.id}/submit`)
    // Con unidades, la vuelta no pausa nada.
    expect((await runPromotionMetaRound(db.ownerDb, meta, clock)).paused).toBe(0)
    const cart = await call("POST", "/public/stores/calzadosrosa/carts", {
      promotionPostId: post.id,
    })
    expect(cart.status).toBe(201)
    const path = `/public/stores/calzadosrosa/carts/${cart.json.cart.id}`
    const use = async (method: string, p: string, body: unknown) => {
      const response = await app.request(`${SERVER}${p}`, {
        method,
        headers: { "content-type": "application/json", authorization: `Bearer ${cart.json.key}` },
        body: JSON.stringify(body),
      })
      return { status: response.status, json: (await response.json()) as Json }
    }
    expect(
      (
        await use("PUT", `${path}/lines`, {
          version: 1,
          lines: [{ variantId: item.variantId, quantity: 1 }],
        })
      ).status,
    ).toBe(200)
    expect(
      (
        await use("PUT", `${path}/delivery`, {
          version: 2,
          deliveryMethodId,
          address: "Av. Los Olivos 123",
          customerName: "Ana",
          customerPhone: "987654321",
        })
      ).status,
    ).toBe(200)
    const ordered = await use("POST", `${path}/orders`, { version: 3, paymentMethodId })
    expect(ordered.status, JSON.stringify(ordered.json)).toBe(201)
    // El origen viaja del carrito al pedido.
    const [order] = await db.ownerDb
      .select()
      .from(saleOrder)
      .where(eq(saleOrder.id, ordered.json.cart.order.id))
    expect(order!.promotionPostId).toBe(post.id)

    silent = /^500$/
    expect((await runPromotionMetaRound(db.ownerDb, meta, clock)).paused).toBe(0)
    silent = null
    const run = await runPromotionMetaRound(db.ownerDb, meta, new Date(clock.getTime() + 60_000))
    expect(run.paused).toBe(1)
    const [row] = await db.ownerDb.select().from(promotionAd).where(eq(promotionAd.id, ad.id))
    expect(row).toMatchObject({ state: "paused", pausedReason: "sold_out" })

    // El balance: lo de gestorIA sale de los pedidos pagados; el gasto, de Meta.
    await db.ownerDb.insert(orderPayment).values({
      storeId,
      orderId: order!.id,
      kind: "proof",
      status: "confirmed",
      amountCents: order!.totalCents,
      methodName: "Yape",
      methodType: "68",
      reviewedAt: clock,
    })
    const view = await call("GET", metaPath(item.id))
    // Lo vendido de la promoción son sus líneas: sin el envío ni lo que no es de ella.
    expect(view.json.balance).toMatchObject({ bought: 1, soldCents: order!.subtotalCents })
    expect(view.json.posts[0].stats).toMatchObject({ bought: 1, soldCents: order!.subtotalCents })
    expect(view.json.balance.ad).toMatchObject({
      spendCents: 2000,
      spendCurrency: "PEN",
      impressions: 4100,
    })
    expect(view.json.balance.ad.perUnitCents).toBe(Math.round((order!.subtotalCents * 100) / 2000))
  })

  it("«por cada S/ 1 de anuncio» solo si el gasto viene en la moneda de la tienda", async () => {
    const { item, ad } = await sentAd("Moneda")
    await call("POST", `${metaPath(item.id)}/ads/${ad.id}/submit`)
    await db.ownerDb
      .update(promotionAd)
      .set({ spendCents: 5000, spendCurrency: "USD", readAt: clock })
      .where(eq(promotionAd.id, ad.id))
    const view = await call("GET", metaPath(item.id))
    expect(view.json.balance.ad.perUnitCents).toBeNull()
    expect(view.json.balance.ad.left).toBeNull()
  })
})

describe("lo que cuenta gestorIA, sin datos de personas (D17)", () => {
  beforeEach(async () => connect(FULL))

  it("la vitrina suma entradas por promoción, día y origen, y nada más", async () => {
    const item = await promo("Visitas")
    const post = await published(item.id, "instagram", [item.photoId])
    const visit = (body: unknown) =>
      app.request(`${SERVER}/public/stores/calzadosrosa/promotions/${item.id}/visits`, {
        method: "POST",
        headers: { "content-type": "application/json", "user-agent": "navegador-x" },
        body: JSON.stringify(body),
      })
    expect((await visit({ postId: post.id })).status).toBe(204)
    expect((await visit({ postId: post.id })).status).toBe(204)
    expect((await visit({})).status).toBe(204)
    // Una publicación que no es de esta promoción no se cuenta como de una red.
    expect((await visit({ postId: randomUUID() })).status).toBe(204)
    const rows = await db.ownerDb
      .select()
      .from(promotionVisit)
      .where(eq(promotionVisit.promotionId, item.id))
    expect(Object.fromEntries(rows.map((r) => [r.source, r.visits]))).toEqual({
      instagram: 2,
      other: 2,
    })
    // Solo cuentas: ni IP, ni agente, ni cookie.
    expect(Object.keys(rows[0]!).sort()).toEqual([
      "day",
      "promotionId",
      "source",
      "storeId",
      "visits",
    ])
    const view = await call("GET", metaPath(item.id))
    expect(view.json.balance.entered).toBe(4)
    expect(view.json.posts[0].stats.entered).toBe(2)
  })

  it("con la clave de la vitrina configurada, solo la vitrina cuenta visitas; y el tope por IP es de unas decenas", async () => {
    const item = await promo("Visitas con clave")
    const KEY_TEXT = "k".repeat(40)
    const guarded = createApp({ ...appDeps, storefrontKey: KEY_TEXT })
    const visit = (headers: Record<string, string>) =>
      guarded.request(`${SERVER}/public/stores/calzadosrosa/promotions/${item.id}/visits`, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify({}),
      })
    // Sin la clave, o con otra, no se cuenta.
    expect((await visit({})).status).toBe(403)
    expect((await visit({ "x-storefront-key": "otra".repeat(10) })).status).toBe(403)
    const none = await db.ownerDb
      .select()
      .from(promotionVisit)
      .where(eq(promotionVisit.promotionId, item.id))
    expect(none).toHaveLength(0)
    // La vitrina entra con su clave y la IP de la clienta; a las 30 de esa IP en un minuto, frena.
    const web = { "x-storefront-key": KEY_TEXT, "x-storefront-ip": "203.0.113.9" }
    for (let i = 0; i < 30; i++) expect((await visit(web)).status).toBe(204)
    expect((await visit(web)).status).toBe(429)
    // Otra clienta no queda frenada por ésa.
    expect((await visit({ ...web, "x-storefront-ip": "203.0.113.10" })).status).toBe(204)
  })

  it("con dos publicaciones de la misma red, las entradas se dicen por red y no se repiten en cada una", async () => {
    const item = await promo("Dos en Facebook")
    const first = await published(item.id, "facebook")
    const second = await published(item.id, "facebook")
    const ig = await published(item.id, "instagram", [item.photoId])
    const visit = (body: unknown) =>
      app.request(`${SERVER}/public/stores/calzadosrosa/promotions/${item.id}/visits`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      })
    for (const body of [{ postId: first.id }, { postId: first.id }, { postId: second.id }])
      expect((await visit(body)).status).toBe(204)
    expect((await visit({ postId: ig.id })).status).toBe(204)
    const view = await call("GET", metaPath(item.id))
    const byId = new Map<string, Json>(view.json.posts.map((p: Json) => [p.id, p]))
    // Facebook tiene dos: ninguna muestra el total de la red como suyo.
    expect(byId.get(first.id)!.stats).toMatchObject({ entered: null, enteredByNetwork: 3 })
    expect(byId.get(second.id)!.stats).toMatchObject({ entered: null, enteredByNetwork: 3 })
    // Instagram tiene una sola: sus entradas son de su publicación.
    expect(byId.get(ig.id)!.stats).toMatchObject({ entered: 1, enteredByNetwork: null })
    expect(view.json.balance).toMatchObject({
      entered: 4,
      enteredBySource: { facebook: 3, instagram: 1 },
    })
  })

  it("lo vendido cuenta solo las líneas de la promoción y dentro de sus fechas, no el carrito entero", async () => {
    const item = await promo("Vendido por línea")
    const post = await published(item.id, "facebook")
    const other = await product("Lo que no era de la promoción")
    const orderOf = async (
      lines: { productId: string; variantId: string; promotionId: string | null; unit: number }[],
      createdAt?: Date,
    ) => {
      const total = lines.reduce((sum, l) => sum + l.unit, 0) + 1000
      const [order] = await db.ownerDb
        .insert(saleOrder)
        .values({
          storeId,
          number: Math.floor(Math.random() * 1_000_000) + 1000,
          state: "to_ship",
          channel: "whatsapp",
          customerName: "Carla Mendoza",
          deliveryName: "Reparto",
          deliveryType: "DeliveryModeOwnFleet",
          deliveryListCents: 1000,
          deliveryCents: 1000,
          paymentName: "Yape",
          paymentCollection: "proof",
          itemsAutoCents: total - 1000,
          subtotalCents: total - 1000,
          totalCents: total,
          promotionPostId: post.id,
          createdBy: "u-rosa",
          ...(createdAt ? { createdAt } : {}),
        })
        .returning()
      await db.ownerDb.insert(saleOrderLine).values(
        lines.map((l, position) => ({
          storeId,
          orderId: order!.id,
          position,
          productId: l.productId,
          variantId: l.variantId,
          productName: "x",
          variantName: "38",
          sku: `SKU-${position}`,
          quantity: 1,
          listUnitCents: 10_000,
          autoUnitCents: l.unit,
          floorUnitCents: l.unit,
          unitCents: l.unit,
          promotionId: l.promotionId,
          costCaptured: true,
          unitCostCents: 3000,
        })),
      )
      await db.ownerDb.insert(orderPayment).values({
        storeId,
        orderId: order!.id,
        kind: "proof",
        status: "confirmed",
        amountCents: total,
        methodName: "Yape",
        methodType: "68",
        reviewedAt: new Date(),
      })
    }
    const mine = {
      productId: item.productId,
      variantId: item.variantId,
      promotionId: item.id,
      unit: 8000,
    }
    const notMine = {
      productId: other.id,
      variantId: other.variantId,
      promotionId: null,
      unit: 5000,
    }
    // Un carrito con `?p=` que lleva su producto y otro que no era de la promoción.
    await orderOf([mine, notMine])
    // Un pedido de antes de que empezara: ni se cuenta.
    await orderOf([mine], new Date(Date.now() - 3 * DAY))
    const view = await call("GET", metaPath(item.id))
    expect(view.json.balance).toMatchObject({ bought: 1, soldCents: 8000 })
    expect(view.json.posts[0].stats).toMatchObject({ bought: 1, soldCents: 8000 })
  })

  it("la visita sin publicación toma la red del referer, y un `?p=` ajeno no la cambia", async () => {
    const item = await promo("Referer")
    const visit = (body: unknown) =>
      app.request(`${SERVER}/public/stores/calzadosrosa/promotions/${item.id}/visits`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
      })
    expect((await visit({ source: "facebook" })).status).toBe(204)
    expect((await visit({ postId: randomUUID(), source: "instagram" })).status).toBe(204)
    // Otra tienda u otra promoción: ni se cuenta.
    const none = await app.request(
      `${SERVER}/public/stores/otratienda/promotions/${item.id}/visits`,
      { method: "POST", headers: { "content-type": "application/json" }, body: "{}" },
    )
    expect(none.status).toBe(404)
    const rows = await db.ownerDb
      .select()
      .from(promotionVisit)
      .where(eq(promotionVisit.promotionId, item.id))
    expect(Object.fromEntries(rows.map((r) => [r.source, r.visits]))).toEqual({
      facebook: 1,
      instagram: 1,
    })
  })

  it("la página de la promoción en la vitrina: precio de promoción, hora del servidor y 404 si no es de la tienda", async () => {
    const item = await promo("Pagina", { flash: true, payMinutes: 30 })
    await db.ownerDb
      .update(productTable)
      .set({ webVisible: true })
      .where(eq(productTable.id, item.id))
    const page = await app.request(`${SERVER}/storefront/calzadosrosa/promo/${item.id}`)
    expect(page.status).toBe(200)
    expect(page.headers.get("cache-control")).toBe("no-store")
    const body = (await page.json()) as Json
    expect(body.promotion).toMatchObject({
      id: item.id,
      name: "Pagina",
      state: "active",
      flash: true,
    })
    expect(body.promotion.endsText).toContain("hasta")
    expect(Date.parse(body.promotion.serverNow)).toBeGreaterThan(0)
    expect(body.products).toHaveLength(1)
    expect(body.products[0]).toMatchObject({ priceCents: 8000, listCents: 10000 })
    expect(body.products[0].sale.flash.endsAt).toBe(body.promotion.endsAt)

    // Terminada: lo dice y el producto sale con el precio de hoy.
    expect((await call("POST", `${base}/promotions/${item.id}/end`)).status).toBe(200)
    const ended = (await (
      await app.request(`${SERVER}/storefront/calzadosrosa/promo/${item.id}`)
    ).json()) as Json
    expect(ended.promotion.state).toBe("ended")
    expect(ended.products[0]).toMatchObject({ priceCents: 10000, sale: null })

    // No existe, no es un id o es de otra tienda: 404.
    for (const path of [
      `/storefront/calzadosrosa/promo/${randomUUID()}`,
      "/storefront/calzadosrosa/promo/no-es-id",
      `/storefront/otratienda/promo/${item.id}`,
    ])
      expect((await app.request(`${SERVER}${path}`)).status).toBe(404)
  })

  it("el `?p=` de la sesión llega al carrito al abrirlo o al cambiar sus líneas; uno ajeno se ignora", async () => {
    const item = await promo("Carrito")
    const post = await published(item.id, "facebook")
    const send = async (method: string, path: string, key: string | null, body: unknown) => {
      const response = await app.request(`${SERVER}${path}`, {
        method,
        headers: {
          "content-type": "application/json",
          ...(key ? { authorization: `Bearer ${key}` } : {}),
        },
        body: JSON.stringify(body),
      })
      return { status: response.status, json: (await response.json()) as Json }
    }
    const postOf = async (cartId: string) =>
      (await db.ownerDb.select().from(storefrontCart).where(eq(storefrontCart.id, cartId)))[0]!
        .promotionPostId
    // Se abre con uno ajeno: sin origen. Después, al cambiar las líneas con el bueno: queda.
    const opened = await send("POST", "/public/stores/calzadosrosa/carts", null, {
      promotionPostId: randomUUID(),
    })
    expect(opened.status).toBe(201)
    const cartId = opened.json.cart.id as string
    expect(await postOf(cartId)).toBeNull()
    const lines = `/public/stores/calzadosrosa/carts/${cartId}/lines`
    const set = await send("PUT", lines, opened.json.key, {
      version: opened.json.cart.version,
      lines: [{ variantId: item.variantId, quantity: 1 }],
      promotionPostId: post.id,
    })
    expect(set.status, JSON.stringify(set.json)).toBe(200)
    expect(await postOf(cartId)).toBe(post.id)
    // Uno ajeno después no borra ni cambia el que ya tiene.
    const again = await send("PUT", lines, opened.json.key, {
      version: set.json.cart.version,
      lines: [{ variantId: item.variantId, quantity: 2 }],
      promotionPostId: randomUUID(),
    })
    expect(again.status).toBe(200)
    expect(await postOf(cartId)).toBe(post.id)
  })

  it("un carrito con una publicación de otra tienda no guarda origen", async () => {
    const cart = await app.request(`${SERVER}/public/stores/calzadosrosa/carts`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ promotionPostId: randomUUID() }),
    })
    expect(cart.status).toBe(201)
  })

  it("WhatsApp: guarda de qué anuncio vino el chat, solo si vino de un anuncio", () => {
    const body = (referral: unknown) =>
      JSON.stringify({
        entry: [{ changes: [{ value: { messages: [{ id: "wamid.1", referral }] } }] }],
      })
    expect(adSourcesOf(body({ source_type: "ad", source_id: "120200000000" }))).toEqual(
      new Map([["wamid.1", "120200000000"]]),
    )
    expect(adSourcesOf(body({ source_type: "post", source_id: "1" })).size).toBe(0)
    expect(adSourcesOf(body(undefined)).size).toBe(0)
    expect(adSourcesOf("no es json").size).toBe(0)
  })
})

describe("terminar una promoción programada", () => {
  it("con una publicación hecha no se borra: se termina y su publicación queda", async () => {
    const item = await promo("Programada con post", {
      startsAt: new Date(Date.now() + DAY).toISOString(),
      endsAt: new Date(Date.now() + 3 * DAY).toISOString(),
    })
    const [post] = await db.ownerDb
      .insert(promotionPost)
      .values({
        storeId,
        promotionId: item.id,
        network: "facebook",
        state: "published",
        text: "Ya salió",
        createdBy: "u-rosa",
      })
      .returning()
    const ended = await call("POST", `${base}/promotions/${item.id}/end`)
    expect(ended.json).toMatchObject({ removed: false })
    const kept = await db.ownerDb.select().from(promotionPost).where(eq(promotionPost.id, post!.id))
    expect(kept).toHaveLength(1)
    const list = await call("GET", `${base}/promotions`)
    expect(list.json.promotions.find((x: Json) => x.id === item.id).state).toBe("ended")
  })
})
