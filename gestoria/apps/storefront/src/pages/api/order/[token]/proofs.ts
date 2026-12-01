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

const MAX_PROOF_BYTES = 10 * 1024 * 1024

/** Sube la captura o PDF del pago desde la página pública del pedido (mismo origen). */
export const POST: APIRoute = async ({ request, params, url }) => {
  if (request.headers.get("origin") !== url.origin)
    return fail("Abre el pedido desde el enlace de tu tienda.", 403)
  const link = storeOf(url.hostname, import.meta.env.DEV)
  const token = params.token ?? ""
  if (!link || !/^[A-Za-z0-9_-]{22}$/.test(token)) return fail("No encontramos ese pedido.", 404)
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("multipart/form-data"))
    return fail("La captura no se pudo leer.", 415)
  const declared = Number(request.headers.get("content-length") ?? "0")
  if (Number.isFinite(declared) && declared > MAX_PROOF_BYTES + 65_536)
    return fail("La captura pesa demasiado (máximo 10 MB).", 413)
  let incoming: FormData
  try {
    incoming = await request.formData()
  } catch {
    return fail("La captura no se pudo leer.", 400)
  }
  const file = incoming.get("proof") ?? incoming.get("captura")
  if (!(file instanceof File) || file.size === 0) return fail("Sube la captura.", 400)
  if (file.size > MAX_PROOF_BYTES)
    return fail("La captura pesa demasiado (máximo 10 MB).", 413)
  const outgoing = new FormData()
  outgoing.set("proof", file)
  const methodId = incoming.get("methodId")
  if (typeof methodId === "string" && methodId) outgoing.set("methodId", methodId)
  try {
    const response = await withVisitor(fetch, request)(
      new URL(`/public/stores/${link}/orders/${token}/proofs`, API_ORIGIN),
      { method: "POST", body: outgoing, redirect: "manual" },
    )
    return json(await response.json().catch(() => ({})), response.status)
  } catch {
    return fail("No pudimos subir tu captura. Inténtalo en un momento.", 503)
  }
}
