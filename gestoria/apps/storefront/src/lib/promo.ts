/**
 * La entrada por una promoción (`/promo/<id>?p=<publicación>`, el link de las publicaciones de
 * Meta): de qué red vino la clienta y qué se recuerda durante la sesión del navegador. Nada de esto
 * identifica a una persona: son cookies de sesión (se van al cerrar el navegador) y el servidor
 * solo suma una entrada por promoción, día y origen.
 */

/** La publicación de Meta por la que entró, para el carrito y el pedido. `__Host-`: solo esta tienda. */
export const POST_COOKIE = "__Host-gestoria_promo_post"
/** Las promociones ya contadas en esta sesión: recargar la página no suma otra entrada. */
export const SEEN_COOKIE = "__Host-gestoria_promo_seen"
/** Sin `maxAge`: cookie de sesión. */
export const SESSION_COOKIE = { path: "/", httpOnly: true, secure: true, sameSite: "lax" } as const

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const MAX_SEEN = 20

export const isId = (value: string | null | undefined): value is string => UUID.test(value ?? "")

/** De qué red viene según la página que enlazó (el referer); sin dato o de otra parte, `other`. */
export function sourceOf(referer: string | null): "facebook" | "instagram" | "other" {
  let host = ""
  try {
    host = new URL(referer ?? "").hostname.toLowerCase()
  } catch {
    return "other"
  }
  const is = (domain: string) => host === domain || host.endsWith(`.${domain}`)
  if (is("instagram.com")) return "instagram"
  if (is("facebook.com") || is("fb.com") || is("fb.me") || is("messenger.com")) return "facebook"
  return "other"
}

/** Las promociones ya contadas en esta sesión. */
export function seenOf(value: string | undefined): string[] {
  return (value ?? "").split(",").filter(isId)
}

/** Suma una promoción a las contadas (con tope: la más vieja sale primero). */
export const withSeen = (seen: string[], promotionId: string): string =>
  [...seen.filter((id) => id !== promotionId), promotionId].slice(-MAX_SEEN).join(",")

/**
 * Pone la publicación de la sesión en lo que se manda al crear o cambiar el carrito, si el cuerpo es
 * un objeto y no trae una. La API comprueba que sea de la tienda; si no, la ignora.
 */
export function withPost(body: string, postId: string | undefined): string {
  if (!isId(postId)) return body
  try {
    const parsed: unknown = JSON.parse(body)
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return body
    return JSON.stringify({ promotionPostId: postId, ...parsed })
  } catch {
    return body
  }
}
