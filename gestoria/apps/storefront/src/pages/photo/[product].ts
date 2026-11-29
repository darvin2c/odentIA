import type { Showcase } from "@gestoria/app/storefront/lib"
import type { APIRoute } from "astro"
import { load } from "../../lib/api"
import { API_ORIGIN, withVisitor } from "../../lib/origin"
import { storeOf } from "../../lib/store"

/**
 * La primera foto de un producto en una dirección que no cambia, para la vista previa del enlace
 * (Open Graph): lleva al enlace firmado de ahora.
 */
export const GET: APIRoute = async ({ params, url, redirect, request }) => {
  const link = storeOf(url.hostname, import.meta.env.DEV)
  const slug = params.product ?? ""
  if (!link || !/^[a-z0-9-]{1,80}$/.test(slug)) return new Response(null, { status: 404 })
  const result = await load<Showcase["media"]>(API_ORIGIN, `/storefront/${link}/${slug}/media`, withVisitor(fetch, request))
  if (result.status !== "ok")
    return new Response(null, { status: result.status === "missing" ? 404 : 503 })
  const photo = result.data.photos[0]
  return photo ? redirect(photo.storefront, 302) : new Response(null, { status: 404 })
}
