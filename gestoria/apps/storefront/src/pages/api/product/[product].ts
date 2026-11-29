import type { APIRoute } from "astro"
import { load } from "../../../lib/api"
import { API_ORIGIN, withVisitor } from "../../../lib/origin"
import { storeOf } from "../../../lib/store"

export const prerender = false

/** La página de un producto para el carrito: sus tallas, colores y fotos. Es lo público. */
export const GET: APIRoute = async ({ url, params, request }) => {
  const link = storeOf(url.hostname, import.meta.env.DEV)
  const product = params.product ?? ""
  const result =
    link && /^[a-z0-9-]{1,80}$/i.test(product)
      ? await load(API_ORIGIN, `/storefront/${link}/${product}`, withVisitor(fetch, request))
      : ({ status: "missing" } as const)
  if (result.status !== "ok")
    return new Response(null, { status: result.status === "missing" ? 404 : 503 })
  return Response.json(result.data, { headers: { "Cache-Control": "public, max-age=60" } })
}
