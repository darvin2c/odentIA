import type { APIRoute } from "astro"
import { readCart, writeCart } from "../../../lib/cart-proxy"

export const prerender = false

export const GET: APIRoute = (context) => readCart(context, import.meta.env.DEV)

/** Abre el carrito: la clave se queda en la cookie. */
export const POST: APIRoute = (context) => writeCart(context, null, import.meta.env.DEV)
