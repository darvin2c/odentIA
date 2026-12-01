import type { APIRoute } from "astro"
import { API_ORIGIN, withVisitor } from "../../../../lib/origin"
import { storeOf } from "../../../../lib/store"

export const prerender = false

const json = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store" },
  })
const fail = (message: string, status: number) => json({ error: { message } }, status)

function check(
  request: Request,
  params: Record<string, string | undefined>,
  url: URL,
): { ok: false; error: Response } | { ok: true; endpoint: URL } {
  if (request.headers.get("origin") !== url.origin)
    return { ok: false, error: fail("Abre el pedido desde el enlace de tu tienda.", 403) }
  const link = storeOf(url.hostname, import.meta.env.DEV)
  const token = params.token ?? ""
  if (!link || !/^[A-Za-z0-9_-]{22}$/.test(token))
    return { ok: false, error: fail("No encontramos ese pedido.", 404) }
  return {
    ok: true,
    endpoint: new URL(`/public/stores/${link}/orders/${token}/invoice`, API_ORIGIN),
  }
}

const MAX_BODY = 8_000

export const POST: APIRoute = async ({ request, params, url }) => {
  const checked = check(request, params, url)
  if (!checked.ok) return checked.error
  const raw = await request.text().catch(() => "")
  if (raw.length > 100) return fail("Revisa el RUC.", 400)
  try {
    const response = await withVisitor(fetch, request)(`${checked.endpoint}/taxpayer`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: raw,
      redirect: "manual",
    })
    return json(await response.json().catch(() => ({})), response.status)
  } catch {
    return json({ taxpayer: null }, 503)
  }
}

/** Guarda o corrige los datos de la factura del pedido desde la página del pedido. */
export const PUT: APIRoute = async ({ request, params, url }) => {
  const checked = check(request, params, url)
  if (!checked.ok) return checked.error
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json"))
    return fail("Revisa los datos de la factura.", 415)
  const raw = await request.text().catch(() => "")
  if (raw.length > MAX_BODY) return fail("Los datos de la factura son demasiado largos.", 413)
  let body: unknown = null
  try {
    body = raw ? JSON.parse(raw) : null
  } catch {
    body = null
  }
  if (!body || typeof body !== "object" || Array.isArray(body))
    return fail("Revisa los datos de la factura.", 400)
  try {
    const response = await withVisitor(fetch, request)(checked.endpoint, {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
      redirect: "manual",
    })
    return json(await response.json().catch(() => ({})), response.status)
  } catch {
    return fail("No pudimos guardar los datos de tu factura. Inténtalo en un momento.", 503)
  }
}

/** Vuelve el pedido a boleta. */
export const DELETE: APIRoute = async ({ request, params, url }) => {
  const checked = check(request, params, url)
  if (!checked.ok) return checked.error
  try {
    const response = await withVisitor(fetch, request)(checked.endpoint, {
      method: "DELETE",
      redirect: "manual",
    })
    return json(await response.json().catch(() => ({})), response.status)
  } catch {
    return fail("No pudimos cambiar el comprobante. Inténtalo en un momento.", 503)
  }
}
