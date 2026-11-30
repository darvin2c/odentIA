import type { APIRoute } from "astro"
import { API_ORIGIN, withVisitor } from "../../../../lib/origin"
import { storeOf } from "../../../../lib/store"

export const prerender = false

/**
 * La vuelta de la ventana de Niubiz: al terminar, Niubiz envía aquí (su `action`) el código del pago
 * (`transactionToken`) y el canal. Esta ruta solo se lo pasa a gestorIA, que lo autoriza una vez con
 * Niubiz, y vuelve a la página del pedido con el resultado. No viene de nuestra página (la envía la
 * ventana de Niubiz), así que no se exige el mismo origen: un código inventado no autoriza nada.
 */
export const POST: APIRoute = async ({ request, params, url }) => {
  const link = storeOf(url.hostname, import.meta.env.DEV)
  const token = params.token ?? ""
  const back = (result: string) =>
    new Response(null, {
      status: 303,
      headers: {
        Location: `/order/${token}?niubiz=${result}`,
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      },
    })
  if (!link || !/^[A-Za-z0-9_-]{22}$/.test(token)) return new Response(null, { status: 404 })
  const attemptId = url.searchParams.get("attempt") ?? ""
  const purchaseNumber = url.searchParams.get("n") ?? ""
  if (!/^[0-9a-f-]{36}$/.test(attemptId) || !/^[0-9]{12}$/.test(purchaseNumber))
    return back("error")
  const form = await request.formData().catch(() => null)
  const transactionToken = String(form?.get("transactionToken") ?? "").trim()
  const channel = String(form?.get("channel") ?? "web")
    .trim()
    .slice(0, 30)
  if (!/^[A-Za-z0-9-]{16,64}$/.test(transactionToken)) return back("error")
  try {
    const response = await withVisitor(fetch, request)(
      new URL(
        `/public/stores/${link}/orders/${token}/payment-attempts/${attemptId}/niubiz`,
        API_ORIGIN,
      ),
      {
        method: "POST",
        redirect: "manual",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ transactionToken, purchaseNumber, channel }),
      },
    )
    const body = (await response.json().catch(() => ({}))) as {
      kind?: string
      error?: { code?: string }
    }
    if (response.ok && body.kind === "paid") return back("ok")
    if (response.ok && body.kind === "declined") return back("rejected")
    if (response.ok && body.kind === "blocked") return back("pagoefectivo")
    if (body.kind === "in_doubt" || body.error?.code === "PAYMENT_PENDING") return back("doubt")
    return back("error")
  } catch {
    // Si gestorIA alcanzó a autorizar, la página ya lo muestra pagado (o en revisión al volver a
    // «Pagar ahora»): aquí solo se dice que no se pudo confirmar.
    return back("error")
  }
}
