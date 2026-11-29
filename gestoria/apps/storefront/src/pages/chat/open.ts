import type { APIRoute } from "astro"
import { API_ORIGIN, withVisitor } from "../../lib/origin"
import { CHAT_COOKIE, CHAT_COOKIE_OPTIONS, CHAT_SECRET } from "../../lib/private-chat"
import { storeOf } from "../../lib/store"

export const prerender = false

const headers = { "Cache-Control": "private, no-store", "Referrer-Policy": "same-origin" }

/** Canjea el enlace solo con el toque de la clienta: abrirlo o previsualizarlo no lo gasta. */
export const POST: APIRoute = async ({ request, url, cookies }) => {
  const back = (problem?: "spent" | "unavailable") =>
    new Response(null, {
      status: 303,
      headers: { ...headers, Location: problem ? `/chat?link=${problem}` : "/chat" },
    })
  const link = storeOf(url.hostname, import.meta.env.DEV)
  if (!link) return new Response(null, { status: 404, headers })
  if (request.headers.get("origin") !== url.origin)
    return new Response(null, { status: 403, headers })
  try {
    const token = (await request.formData()).get("token")
    if (typeof token !== "string" || !CHAT_SECRET.test(token)) return back("spent")
    const response = await withVisitor(fetch, request)(new URL(`/public/stores/${link}/chat/sessions`, API_ORIGIN), {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token }),
      // Workers no admite «error»: un desvío llega como respuesta que no es buena.
      redirect: "manual",
    })
    if (!response.ok) return back(response.status === 410 ? "spent" : "unavailable")
    const data = (await response.json()) as { session: string; maxAgeSeconds: number }
    cookies.set(CHAT_COOKIE, data.session, {
      ...CHAT_COOKIE_OPTIONS,
      maxAge: data.maxAgeSeconds,
    })
    return back()
  } catch {
    return back("unavailable")
  }
}
