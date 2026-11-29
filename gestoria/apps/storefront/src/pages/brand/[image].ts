import type { APIRoute } from "astro"
import { load } from "../../lib/api"
import type { Catalog } from "../../lib/catalog"
import { API_ORIGIN, withVisitor } from "../../lib/origin"
import { storeOf } from "../../lib/store"

/** El logo y la portada de la tienda en una dirección que no cambia. */
export const GET: APIRoute = async ({ params, url, redirect, request }) => {
  const link = storeOf(url.hostname, import.meta.env.DEV)
  const kind = params.image
  if (!link || (kind !== "logo" && kind !== "cover")) return new Response(null, { status: 404 })
  const result = await load<Catalog>(API_ORIGIN, `/storefront/${link}`, withVisitor(fetch, request))
  if (result.status !== "ok")
    return new Response(null, { status: result.status === "missing" ? 404 : 503 })
  const image = result.data.store[kind]
  return image ? redirect(image, 302) : new Response(null, { status: 404 })
}
