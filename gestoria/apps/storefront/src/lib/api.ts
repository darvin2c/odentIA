/**
 * La API pública de la vitrina, leída desde el Worker. Todo pedido va por el link de la tienda que
 * salió del dominio: la API responde solo lo de esa tienda.
 */
export type Loaded<T> = { status: "ok"; data: T } | { status: "missing" } | { status: "unavailable" }

export async function load<T>(
  origin: string,
  path: string,
  send: typeof fetch = fetch,
  /** `false`: sin caché, porque la respuesta trae la hora del servidor y lo que queda de una oferta. */
  cache = true,
): Promise<Loaded<T>> {
  // En Cloudflare, una respuesta buena se guarda un minuto: las visitas seguidas no gastan el tope
  // de la API. Un error no se guarda.
  const cached: RequestInit & { cf?: object } = cache
    ? { cf: { cacheEverything: true, cacheTtlByStatus: { "200-299": 60, "300-599": 0 } } }
    : { cache: "no-store" }
  try {
    const response = await send(new URL(path, origin), cached)
    if (response.status === 404) return { status: "missing" }
    if (!response.ok) return { status: "unavailable" }
    return { status: "ok", data: (await response.json()) as T }
  } catch {
    return { status: "unavailable" }
  }
}

/**
 * La misma página en la dirección de ahora, si la tienda cambió el nombre de su link; null si es
 * la de siempre.
 */
export function movedTo(url: URL, asked: string, current: string | null): string | null {
  if (!current || current === asked || !url.hostname.startsWith(`${asked}.`)) return null
  const next = new URL(url)
  next.hostname = `${current}${url.hostname.slice(asked.length)}`
  return next.href
}
