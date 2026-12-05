import { GESTORIA_STOREFRONT_KEY } from "astro:env/server"

/** El servidor de gestorIA; en local, el de `pnpm --filter @gestoria/api local`. */
export const API_ORIGIN: string = import.meta.env.DEV
  ? (import.meta.env.GESTORIA_API_URL ?? "http://localhost:3201")
  // Todavía `servidor.`: pasa a `api.` cuando el túnel apunte `api.` a gestoria-api; ver ADR 0257.
  : "https://servidor.gestoria24.com"

/**
 * Lo que este Worker le pide a la API lleva la IP de la clienta (la que pone Cloudflare) con la
 * clave que comparten: así el tope de visitas es el de cada clienta y no uno para todas las tiendas.
 * Sin clave (en local) va como siempre.
 */
export function withVisitor(send: typeof fetch, request: Request): typeof fetch {
  const ip = request.headers.get("cf-connecting-ip")?.trim()
  const key = GESTORIA_STOREFRONT_KEY
  if (!ip || !key) return send
  return (input, init = {}) => {
    const headers = new Headers(init.headers)
    headers.set("x-storefront-ip", ip)
    headers.set("x-storefront-key", key)
    return send(input, { ...init, headers })
  }
}
