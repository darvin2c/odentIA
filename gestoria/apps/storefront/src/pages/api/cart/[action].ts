import type { APIRoute } from "astro"
import { isCartAction, writeCart } from "../../../lib/cart-proxy"

export const prerender = false

export const POST: APIRoute = (context) => {
  const action = context.params.action ?? ""
  if (!isCartAction(action)) return new Response(null, { status: 404 })
  return writeCart(context, action, import.meta.env.DEV)
}
