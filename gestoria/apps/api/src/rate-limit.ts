import { timingSafeEqual } from "node:crypto"

/**
 * Un tope de pedidos por clave en una ventana de tiempo, en la memoria del proceso: lo usan las
 * rutas que cualquiera puede llamar (los avisos del link de pago, la vitrina pública). Con dos
 * servidores, cada uno cuenta lo suyo; alcanza para frenar a quien pide sin parar. Si se llena de
 * claves, olvida la más vieja en vez de crecer (nunca todas: llenarla no borra los topes).
 */
export interface RateLimit {
  /** Cuenta un pedido de esa clave: `true` si todavía entra en el tope. */
  hit(key: string, now?: number): boolean
}

export function createRateLimit(options: {
  max: number
  windowMs: number
  maxKeys?: number
}): RateLimit {
  const seen = new Map<string, { since: number; count: number }>()
  const maxKeys = options.maxKeys ?? 10_000
  return {
    hit(key, now = Date.now()) {
      const entry = seen.get(key)
      if (!entry || now - entry.since > options.windowMs) {
        if (!entry && seen.size >= maxKeys) seen.delete(seen.keys().next().value!)
        seen.set(key, { since: now, count: 1 })
        return true
      }
      entry.count++
      return entry.count <= options.max
    },
  }
}

function sameKey(given: string | null, expected: string): boolean {
  const a = Buffer.from(given ?? "")
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Si el pedido viene de la web de las tiendas: lleva su clave compartida. Sin clave configurada
 * (en local) no hay a quién exigírsela y vale como siempre.
 */
export function fromStorefront(headers: Headers, storefrontKey?: string | null): boolean {
  return !storefrontKey || sameKey(headers.get("x-storefront-key"), storefrontKey)
}

/**
 * Quién pide, para el tope: la IP que pone Cloudflare (la API solo se publica por su túnel), o la
 * primera de `x-forwarded-for`; sin ninguna, el pedido cuenta como de un mismo lugar.
 */
export function clientIp(headers: Headers, storefrontKey?: string | null): string {
  // La web de las tiendas (un Worker) llama desde las IP de Cloudflare: manda la de la clienta con
  // la clave que comparten. Sin esa clave, la cabecera no vale (cualquiera podría inventarla).
  const forwarded = headers.get("x-storefront-ip")?.trim()
  if (forwarded && storefrontKey && sameKey(headers.get("x-storefront-key"), storefrontKey))
    return `web:${forwarded.slice(0, 64)}`
  return (
    headers.get("cf-connecting-ip")?.trim() ||
    headers.get("x-forwarded-for")?.split(",")[0]?.trim() ||
    "local"
  )
}
