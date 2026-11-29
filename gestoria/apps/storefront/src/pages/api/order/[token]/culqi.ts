import type { APIRoute } from "astro"
import { API_ORIGIN, withVisitor } from "../../../../lib/origin"
import { storeOf } from "../../../../lib/store"

export const prerender = false

/**
 * El código de la tarjeta que entregó la ventana de Culqi, hacia la API, que cobra con la llave
 * secreta de la tienda (`chargePublicCulqi`). Solo desde la página del pedido (mismo origen) y sin
 * guardar nada aquí.
 */
export const POST: APIRoute = async ({ request, params, url }) => {
  const json = (body: unknown, status: number) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json", "cache-control": "no-store" },
    })
  const fail = (message: string, status: number) => json({ error: { message } }, status)
  if (request.headers.get("origin") !== url.origin)
    return fail("Abre el pedido desde el enlace de tu tienda.", 403)
  const link = storeOf(url.hostname, import.meta.env.DEV)
  const token = params.token ?? ""
  if (!link || !/^[A-Za-z0-9_-]{22}$/.test(token)) return fail("No encontramos ese pedido.", 404)
  const body = (await request.json().catch(() => null)) as {
    attemptId?: unknown
    sourceId?: unknown
    email?: unknown
  } | null
  const attemptId = typeof body?.attemptId === "string" ? body.attemptId : ""
  if (!/^[0-9a-f-]{36}$/.test(attemptId)) return fail("No encontramos ese pago.", 404)
  try {
    const response = await withVisitor(fetch, request)(
      new URL(
        `/public/stores/${link}/orders/${token}/payment-attempts/${attemptId}/culqi`,
        API_ORIGIN,
      ),
      {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ sourceId: body?.sourceId, email: body?.email }),
      },
    )
    return json(await response.json().catch(() => ({})), response.status)
  } catch {
    // No llegó la respuesta: el cargo pudo salir. No se cobra otra vez.
    return json(
      {
        kind: "in_doubt",
        message:
          "No sabemos si tu pago entró. La tienda lo está revisando y te escribe: no vuelvas a pagar.",
      },
      200,
    )
  }
}
