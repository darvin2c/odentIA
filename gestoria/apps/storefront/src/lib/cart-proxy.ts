/**
 * El carrito pasa por el mismo dominio de la tienda: la clave la guarda el navegador en una cookie
 * que ningún script lee, y solo el servidor de la vitrina la manda a la API
 * (`apps/api/src/storefront-cart-routes.ts`). La página recibe el carrito, nunca la clave.
 */
import type { APIContext } from "astro"
import { API_ORIGIN, withVisitor } from "./origin"
import { POST_COOKIE, withPost } from "./promo"
import { storeOf } from "./store"

/** `__Host-`: solo el dominio de su tienda, por HTTPS y en «/». */
export const CART_COOKIE = "__Host-gestoria_cart"
const LOCAL_HTTP_COOKIE = "gestoria_cart"

const COOKIE_OPTIONS = { path: "/", httpOnly: true, secure: true, sameSite: "lax" } as const
const LOCAL_HTTP_OPTIONS = { path: "/", httpOnly: true, secure: false, sameSite: "lax" } as const
const MAX_AGE = 30 * 24 * 60 * 60
/** El carrito más grande que se manda es mucho menor. */
const MAX_BODY = 8_000

export interface CartKey {
  id: string
  key: string
}

/** `<id del carrito>.<clave>`; cualquier otra cosa no es un carrito. */
export function cartKeyOf(value: string | undefined): CartKey | null {
  const match = /^([0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/i.exec(
    value ?? "",
  )
  return match ? { id: match[1]!, key: match[2]! } : null
}

const HEADERS = {
  "Content-Type": "application/json",
  "Cache-Control": "private, no-store",
  "X-Robots-Tag": "noindex, nofollow",
}

const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: HEADERS })

const failed = (status: number, code: string, message: string) =>
  reply(status, { error: { code, message } })

const unavailable = () =>
  failed(503, "UNAVAILABLE", "No pudimos hablar con la tienda. Vuelve a intentarlo.")

type Context = Pick<APIContext, "request" | "url" | "cookies">

function cookieJar(context: Context, local = false) {
  const httpDev = local && context.url.protocol === "http:"
  return {
    name: httpDev ? LOCAL_HTTP_COOKIE : CART_COOKIE,
    options: httpDev ? LOCAL_HTTP_OPTIONS : COOKIE_OPTIONS,
  }
}

export function readHeldCart(context: Context, local = false): CartKey | null {
  const { name } = cookieJar(context, local)
  return cartKeyOf(context.cookies.get(name)?.value)
}

export function save(context: Context, { id, key }: CartKey, local = false) {
  const { name, options } = cookieJar(context, local)
  context.cookies.set(name, `${id}.${key}`, { ...options, maxAge: MAX_AGE })
}

async function call(path: string, init: RequestInit, send: typeof fetch) {
  const response = await send(new URL(path, API_ORIGIN), {
    ...init,
    // Workers no admite «error»: un desvío llega como respuesta que no es buena.
    redirect: "manual",
  })
  const data = (await response.json()) as {
    key?: string
    cart?: { id: string }
    error?: { code?: string }
  }
  return { response, data }
}

/** El carrito de este navegador, o `{ cart: null }` si no tiene o ya no existe. */
export async function readCart(
  context: Context,
  local: boolean,
  send: typeof fetch = fetch,
): Promise<Response> {
  send = withVisitor(send, context.request)
  const link = storeOf(context.url.hostname, local)
  if (!link) return failed(404, "NOT_FOUND", "No encontramos esa tienda.")
  const { name: cookieName, options: cookieOptions } = cookieJar(context, local)
  const held = readHeldCart(context, local)
  if (!held) return reply(200, { cart: null })
  try {
    const { response, data } = await call(
      `/public/stores/${link}/carts/${held.id}`,
      { headers: { Authorization: `Bearer ${held.key}` } },
      send,
    )
    // Solo la respuesta de la API de que no existe lo olvida; una caída no.
    if (response.status === 404 && data.error?.code === "NOT_FOUND") {
      context.cookies.delete(cookieName, cookieOptions)
      return reply(200, { cart: null })
    }
    // Se renueva mientras se usa.
    if (response.ok) save(context, held, local)
    return reply(response.status, data)
  } catch {
    return unavailable()
  }
}

const ACTIONS = {
  lines: "PUT",
  delivery: "PUT",
  quote: "POST",
  orders: "POST",
  abandon: "POST",
} as const

export type CartAction = keyof typeof ACTIONS

export const isCartAction = (value: string): value is CartAction => Object.hasOwn(ACTIONS, value)

/** Un cambio al carrito (`action` null: abrirlo). Solo desde las páginas de esta misma tienda. */
export async function writeCart(
  context: Context,
  action: CartAction | null,
  local: boolean,
  send: typeof fetch = fetch,
): Promise<Response> {
  send = withVisitor(send, context.request)
  const link = storeOf(context.url.hostname, local)
  if (!link) return failed(404, "NOT_FOUND", "No encontramos esa tienda.")
  if (context.request.headers.get("origin") !== context.url.origin)
    return failed(403, "FORBIDDEN", "Abre el carrito desde la web de la tienda.")
  if (!context.request.headers.get("content-type")?.startsWith("application/json"))
    return failed(415, "VALIDATION_ERROR", "El pedido no se pudo leer")
  let body = await context.request.text()
  if (body.length > MAX_BODY)
    return failed(413, "VALIDATION_ERROR", "El pedido es demasiado grande")
  const held = readHeldCart(context, local)
  if (action && !held) return failed(404, "NOT_FOUND", "No encontramos ese carrito.")
  // La publicación de Meta por la que entró viaja al abrir el carrito y al cambiar sus líneas.
  if (!action || action === "lines") body = withPost(body, context.cookies.get(POST_COOKIE)?.value)
  try {
    const { response, data } = await call(
      action
        ? `/public/stores/${link}/carts/${held!.id}/${action}`
        : `/public/stores/${link}/carts`,
      {
        method: action ? ACTIONS[action] : "POST",
        headers: {
          "Content-Type": "application/json",
          ...(action ? { Authorization: `Bearer ${held!.key}` } : {}),
        },
        body,
      },
      send,
    )
    if (!response.ok) return reply(response.status, data)
    const { key, ...view } = data
    if (!action) {
      if (!key || !view.cart || !cartKeyOf(`${view.cart.id}.${key}`)) return unavailable()
      save(context, { id: view.cart.id, key }, local)
    } else save(context, held!, local)
    return reply(response.status, view)
  } catch {
    return unavailable()
  }
}
