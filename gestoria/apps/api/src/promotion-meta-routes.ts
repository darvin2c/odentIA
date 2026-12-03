import type { Db } from "@gestoria/db"
import type { Context, Hono } from "hono"
import { z } from "zod"
import type { Person } from "./account.js"
import {
  adDays,
  adInput,
  adResolveInput,
  adToggleInput,
  createAd,
  resolveAd,
  submitAd,
  toggleAd,
} from "./promotion-ads.js"
import { promotionMetaView } from "./promotion-balance.js"
import {
  createPost,
  deletePost,
  type MetaDeps,
  postInput,
  postPatch,
  publishPost,
  recordVisit,
  resolveInput,
  resolvePost,
  updatePost,
  visitInput,
} from "./promotion-meta.js"
import { clientIp, createRateLimit, fromStorefront } from "./rate-limit.js"
import { listAdAccounts, refreshMetaPermissions } from "./social-channels.js"
import { storeOfLink } from "./storefront-cart.js"
import { StoreError } from "./stores.js"

type Env = { Variables: { person: Person } }

export interface PromotionMetaRoutesDeps {
  appDb: Db
  ownerDb: Db
  meta: MetaDeps
  storefrontKey?: string | null
}

const MINUTE = 60_000
const adAccountInput = z.object({
  adAccountId: z
    .string()
    .regex(/^act_\d{1,20}$/, "La cuenta de anuncios tiene la forma act_123")
    .nullable(),
})

async function bodyOf<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  let raw: unknown
  try {
    raw = await c.req.json()
  } catch {
    throw new StoreError(400, "VALIDATION_ERROR", "El pedido no se pudo leer")
  }
  return schema.parse(raw)
}

/**
 * Publicar y anunciar una promoción en Meta (tablero 07). Publicar pide `settings`; el anuncio,
 * `settings` y, para su balance, `reports.view` (tablero 10). Sin conexión o sin los permisos, las
 * rutas dicen que no está disponible (409 `META_UNAVAILABLE`); copiar el texto y bajar la imagen no
 * pasan por aquí: sirven siempre.
 */
export function registerPromotionMetaRoutes(app: Hono<Env>, deps: PromotionMetaRoutesDeps) {
  const person = (c: Context) => (c as unknown as { get(k: "person"): Person }).get("person")
  const store = (c: Context) => c.req.param("id") ?? ""
  const base = "/api/stores/:id/promotions/:promotionId/meta"
  const ids = (c: Context) => [store(c), c.req.param("promotionId") ?? ""] as const

  app.get(base, async (c) => {
    const [storeId, promotionId] = ids(c)
    c.header("cache-control", "no-store")
    return c.json(await promotionMetaView(deps.appDb, person(c), storeId, promotionId, deps.meta))
  })

  app.post(`${base}/posts`, async (c) => {
    const [storeId, promotionId] = ids(c)
    const input = await bodyOf(c, postInput)
    return c.json(
      { post: await createPost(deps.appDb, person(c), storeId, promotionId, input, deps.meta) },
      201,
    )
  })
  app.patch(`${base}/posts/:postId`, async (c) => {
    const [storeId, promotionId] = ids(c)
    const input = await bodyOf(c, postPatch)
    return c.json({
      post: await updatePost(
        deps.appDb,
        person(c),
        storeId,
        promotionId,
        c.req.param("postId"),
        input,
        deps.meta,
      ),
    })
  })
  app.delete(`${base}/posts/:postId`, async (c) => {
    const [storeId, promotionId] = ids(c)
    await deletePost(deps.appDb, person(c), storeId, promotionId, c.req.param("postId"))
    return c.body(null, 204)
  })
  app.post(`${base}/posts/:postId/publish`, async (c) => {
    const [storeId, promotionId] = ids(c)
    return c.json({
      post: await publishPost(
        deps.appDb,
        deps.ownerDb,
        person(c),
        storeId,
        promotionId,
        c.req.param("postId"),
        deps.meta,
      ),
    })
  })
  app.post(`${base}/posts/:postId/resolve`, async (c) => {
    const [storeId, promotionId] = ids(c)
    const input = await bodyOf(c, resolveInput)
    return c.json({
      post: await resolvePost(
        deps.appDb,
        person(c),
        storeId,
        promotionId,
        c.req.param("postId"),
        input,
        deps.meta,
      ),
    })
  })

  app.post(`${base}/ads`, async (c) => {
    const [storeId, promotionId] = ids(c)
    const input = await bodyOf(c, adInput)
    return c.json(
      { ad: await createAd(deps.appDb, person(c), storeId, promotionId, input, deps.meta) },
      201,
    )
  })
  app.post(`${base}/ads/:adId/submit`, async (c) => {
    const [storeId, promotionId] = ids(c)
    return c.json({
      ad: await submitAd(
        deps.appDb,
        deps.ownerDb,
        person(c),
        storeId,
        promotionId,
        c.req.param("adId"),
        deps.meta,
      ),
    })
  })
  app.post(`${base}/ads/:adId/toggle`, async (c) => {
    const [storeId, promotionId] = ids(c)
    const input = await bodyOf(c, adToggleInput)
    return c.json({
      ad: await toggleAd(
        deps.appDb,
        person(c),
        storeId,
        promotionId,
        c.req.param("adId"),
        input.action,
        deps.meta,
      ),
    })
  })
  app.post(`${base}/ads/:adId/resolve`, async (c) => {
    const [storeId, promotionId] = ids(c)
    const input = await bodyOf(c, adResolveInput)
    return c.json({
      ad: await resolveAd(
        deps.appDb,
        person(c),
        storeId,
        promotionId,
        c.req.param("adId"),
        input,
        deps.meta,
      ),
    })
  })
  app.get(`${base}/ads/:adId/days`, async (c) => {
    const [storeId, promotionId] = ids(c)
    c.header("cache-control", "no-store")
    return c.json(
      await adDays(deps.appDb, person(c), storeId, promotionId, c.req.param("adId"), deps.meta),
    )
  })

  // Integraciones: las cuentas de anuncios que deja ver la conexión de la tienda, para elegir una.
  app.get("/api/stores/:id/meta/ad-accounts", async (c) => {
    c.header("cache-control", "no-store")
    return c.json(await listAdAccounts(deps.appDb, person(c), store(c), deps.meta))
  })
  // Integraciones: volver a leer qué permisos dio la tienda y elegir su cuenta de anuncios.
  app.post("/api/stores/:id/meta/permissions", async (c) =>
    c.json(await refreshMetaPermissions(deps.appDb, deps.ownerDb, person(c), store(c), deps.meta)),
  )
  app.put("/api/stores/:id/meta/ad-account", async (c) => {
    const input = await bodyOf(c, adAccountInput)
    return c.json(
      await refreshMetaPermissions(
        deps.appDb,
        deps.ownerDb,
        person(c),
        store(c),
        deps.meta,
        input.adAccountId,
      ),
    )
  })

  // La vitrina cuenta cada entrada por la promoción, sin datos de la persona. La llama el servidor
  // de la vitrina con su clave (`x-storefront-key`): sin ella no se cuenta nada. El tope va por
  // tienda y por IP (la de la clienta, que la vitrina manda) para que nadie infle los números.
  const byIp = createRateLimit({ max: 30, windowMs: MINUTE })
  const byStore = createRateLimit({ max: 3_000, windowMs: MINUTE })
  app.post("/public/stores/:link/promotions/:promotionId/visits", async (c) => {
    const link = c.req.param("link") ?? ""
    if (!fromStorefront(c.req.raw.headers, deps.storefrontKey))
      throw new StoreError(403, "FORBIDDEN", "Las visitas las cuenta la web de las tiendas.")
    if (!byIp.hit(clientIp(c.req.raw.headers, deps.storefrontKey)) || !byStore.hit(link))
      throw new StoreError(429, "TOO_MANY", "Demasiadas visitas seguidas.")
    const input = await bodyOf(c, visitInput)
    const storeId = await storeOfLink(deps.ownerDb, link)
    const promotionId = c.req.param("promotionId") ?? ""
    if (!z.uuid().safeParse(promotionId).success)
      throw new StoreError(404, "NOT_FOUND", "No encontramos esa promoción.")
    await recordVisit(deps.ownerDb, storeId, promotionId, input, deps.meta.now?.())
    c.header("cache-control", "no-store")
    return c.body(null, 204)
  })
}
