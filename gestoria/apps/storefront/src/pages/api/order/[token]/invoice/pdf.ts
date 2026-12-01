import type { APIRoute } from "astro"
import { API_ORIGIN, withVisitor } from "../../../../../lib/origin"
import { storeOf } from "../../../../../lib/store"

export const prerender = false

const privateHeaders = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "x-robots-tag": "noindex, nofollow",
}

export const GET: APIRoute = async ({ request, params, url }) => {
  const link = storeOf(url.hostname, import.meta.env.DEV)
  const token = params.token ?? ""
  if (!link || !/^[A-Za-z0-9_-]{22}$/.test(token))
    return new Response("No encontramos ese pedido.", { status: 404, headers: privateHeaders })

  try {
    const endpoint = new URL(`/public/stores/${link}/orders/${token}/invoice/pdf`, API_ORIGIN)
    if (url.searchParams.get("kind") === "credit-note")
      endpoint.searchParams.set("kind", "credit-note")
    const response = await withVisitor(fetch, request)(endpoint, { redirect: "manual" })
    if (response.ok && response.headers.get("content-type")?.split(";")[0] === "application/pdf") {
      return new Response(response.body, {
        headers: {
          ...privateHeaders,
          "content-type": "application/pdf",
          "content-disposition":
            response.headers.get("content-disposition") ?? 'attachment; filename="comprobante.pdf"',
        },
      })
    }
    if (response.status === 404)
      return new Response("No encontramos el PDF de la factura.", {
        status: 404,
        headers: privateHeaders,
      })
  } catch {
    // La vitrina ofrece el mismo mensaje si el servicio no está disponible.
  }
  return new Response("No pudimos abrir el PDF. Inténtalo en un momento.", {
    status: 503,
    headers: privateHeaders,
  })
}
