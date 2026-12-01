import type { Context, Env, Hono } from "hono"
import type { z } from "zod"
import { clientIp, createRateLimit } from "./rate-limit.js"
import {
  abandonCartOrder,
  cartAbandonInput,
  cartDeliveryInput,
  cartLinesInput,
  cartOrderInput,
  cartQuoteInput,
  createCart,
  newCartInput,
  orderCart,
  quoteCart,
  readCart,
  type StorefrontCartDeps,
  setCartDelivery,
  setCartLines,
} from "./storefront-cart.js"
import { StoreError } from "./stores.js"

const MINUTE = 60_000
const LINK = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

/**
 * Las rutas del carrito de la vitrina. Las llama el servidor de la vitrina (sin CORS ni cookies);
 * la clave del carrito va en `Authorization: Bearer`, nunca en la dirección. Como el que llama
 * puede ser siempre el mismo servidor, los topes chicos van por tienda y por carrito, no por IP.
 */
export function registerStorefrontCartRoutes<E extends Env>(
  app: Hono<E>,
  deps: StorefrontCartDeps,
) {
  const byIp = createRateLimit({ max: 600, windowMs: MINUTE })
  const byStore = createRateLimit({ max: 1_200, windowMs: MINUTE })
  const newByStore = createRateLimit({ max: 120, windowMs: MINUTE })
  // Cada pedido separa stock: pedir tiene su propio tope.
  const ordersByCart = createRateLimit({ max: 10, windowMs: 10 * MINUTE })
  const ordersByStore = createRateLimit({ max: 120, windowMs: 10 * MINUTE })

  const hold = (...allowed: boolean[]) => {
    if (allowed.includes(false))
      throw new StoreError(429, "TOO_MANY", "Demasiados intentos seguidos. Prueba en un momento.")
  }
  const bodyOf = async <T>(c: Context, schema: z.ZodType<T>): Promise<T> => {
    let raw: unknown
    try {
      raw = await c.req.json()
    } catch {
      throw new StoreError(400, "VALIDATION_ERROR", "El pedido no se pudo leer")
    }
    return schema.parse(raw)
  }
  const of = (c: Context) =>
    [
      c.req.param("link") ?? "",
      c.req.param("cartId") ?? "",
      /^Bearer (\S+)$/.exec(c.req.header("authorization") ?? "")?.[1] ?? "",
    ] as const

  const base = "/public/stores/:link/carts"
  app.use(`${base}/*`, async (c, next) => {
    c.header("cache-control", "private, no-store")
    c.header("referrer-policy", "no-referrer")
    c.header("x-content-type-options", "nosniff")
    c.header("x-robots-tag", "noindex, nofollow")
    hold(
      byIp.hit(clientIp(c.req.raw.headers, deps.storefrontKey)),
      byStore.hit(c.req.param("link") ?? ""),
    )
    await next()
  })
  app.post(base, async (c) => {
    const input = await bodyOf(c, newCartInput)
    const link = c.req.param("link") ?? ""
    hold(newByStore.hit(link))
    return c.json(await createCart(deps, link, input), 201)
  })
  app.get(`${base}/:cartId`, async (c) => c.json(await readCart(deps, ...of(c))))
  app.put(`${base}/:cartId/lines`, async (c) =>
    c.json(await setCartLines(deps, ...of(c), await bodyOf(c, cartLinesInput))),
  )
  app.put(`${base}/:cartId/delivery`, async (c) =>
    c.json(await setCartDelivery(deps, ...of(c), await bodyOf(c, cartDeliveryInput))),
  )
  app.post(`${base}/:cartId/quote`, async (c) =>
    c.json(await quoteCart(deps, ...of(c), await bodyOf(c, cartQuoteInput))),
  )
  app.post(`${base}/:cartId/orders`, async (c) => {
    const input = await bodyOf(c, cartOrderInput)
    const [link, cartId, key] = of(c)
    // Solo cuenta lo que tiene forma de carrito: inventar claves no llena ni vacía los topes.
    if (!LINK.test(link) || !UUID.test(cartId))
      throw new StoreError(404, "NOT_FOUND", "No encontramos ese carrito.")
    hold(ordersByCart.hit(cartId), ordersByStore.hit(link))
    const result = await orderCart(deps, link, cartId, key, input)
    return c.json(result, result.created ? 201 : 200)
  })
  app.post(`${base}/:cartId/abandon`, async (c) =>
    c.json(await abandonCartOrder(deps, ...of(c), await bodyOf(c, cartAbandonInput))),
  )
}
