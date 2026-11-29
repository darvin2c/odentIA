import { fromUrl, toUrl, URL_VALUES, type UrlKind } from "./url-params"

/**
 * Las direcciones de antes de las páginas, en español (`/tiendas/<id>/pedidos`), siguen abriendo:
 * llevan a la de ahora (`/s/<id>/orders`), con lo que iba tras `?` y `#`. Hay enlaces que ya
 * salieron con ellas: invitaciones enviadas por WhatsApp, avisos al celular, la vuelta de Mercado
 * Pago (registrada en su aplicación) y los enlaces de la administración y de las clínicas a una
 * tienda. Una sola tabla, para todas.
 */

/** Cada parte de la dirección de antes y la de ahora. */
const WORDS: Record<string, string> = {
  tiendas: "s",
  nueva: "new",
  pedidos: "orders",
  despachos: "dispatch",
  caja: "cash",
  clientes: "customers",
  reportes: "reports",
  catalogo: "catalog",
  cargar: "import",
  configuracion: "settings",
  datos: "details",
  marca: "brand",
  equipo: "team",
  "medios-de-pago": "payment-methods",
  entregas: "delivery",
  integraciones: "integrations",
  avisos: "notifications",
  cuenta: "account",
  soporte: "support",
  invitacion: "invitation",
  vuelta: "callback",
}

/** Lo que estaba en el menú del día y se mudó a Configuración. */
const MOVED: Record<string, string> = {
  "pagos-y-entregas": "settings/payment-methods",
  equipo: "settings/team",
  plan: "settings/plan",
}

/** Donde empieza una dirección de antes. */
const FIRST = new Set(["tiendas", "cuenta", "invitacion", "mercadopago"])

/**
 * Las claves de antes tras `?` y las de ahora (`?pedido=` → `?order=`): las traen los avisos al
 * celular ya enviados, los correos de soporte (`?caso=`), los enlaces de la administración y de las
 * clínicas (`?tienda=`) y la cuenta compartida, que todavía vuelve con `?bloqueada=` o `?vencido=`.
 * Su valor, si es de los que tienen nombre, también pasa al de ahora (`?filtro=para_entregar` →
 * `?filter=to_deliver`, `?sort=-gasto` → `?sort=-spent`, con la tabla de `lib/url-params.ts`); un
 * id o una fecha quedan igual.
 */
const KEYS: Record<string, string> = {
  pedido: "order",
  filtro: "filter",
  vista: "view",
  tienda: "store",
  caso: "case",
  bloqueada: "locked",
  vencido: "expired",
  desde: "from",
  producto: "product",
  grupo: "segment",
  medida: "measure",
  categoria: "category",
  distrito: "district",
  promociones: "promotions",
}

/** Lo que va tras `?`, con las claves de ahora y sus valores; lo demás queda escrito igual. */
function currentQuery(query: string): string {
  return query
    .split("&")
    .map((pair) => {
      const at = pair.indexOf("=")
      const key = at === -1 ? pair : pair.slice(0, at)
      const now = (Object.hasOwn(KEYS, key) ? KEYS[key] : undefined) ?? key
      if (at === -1) return now
      const value = pair.slice(at + 1)
      if (!Object.hasOwn(URL_VALUES, now)) return `${now}=${value}`
      const read = decoded(value)
      const translated = toUrl(now as UrlKind, fromUrl(now as UrlKind, read))
      return `${now}=${translated === read ? value : encodeURIComponent(translated)}`
    })
    .join("&")
}

/** El valor tal cual se lee; uno mal escrito queda como vino. */
function decoded(value: string): string {
  try {
    return decodeURIComponent(value.replace(/\+/g, " "))
  } catch {
    return value
  }
}

/**
 * La dirección de ahora para una de antes, con su `?` y su `#`; null si ya es de ahora. Solo
 * cambia lo que es parte de la ruta y las claves tras `?`: un id (`/tiendas/<id>`,
 * `/invitacion/<id>`) y los valores quedan igual.
 */
export function currentPath(href: string): string | null {
  const hashAt = href.indexOf("#")
  const hash = hashAt === -1 ? "" : href.slice(hashAt)
  const beforeHash = hashAt === -1 ? href : href.slice(0, hashAt)
  const queryAt = beforeHash.indexOf("?")
  const query = queryAt === -1 ? "" : currentQuery(beforeHash.slice(queryAt + 1))
  const path = queryAt === -1 ? beforeHash : beforeHash.slice(0, queryAt)
  const tail = `${queryAt === -1 ? "" : `?${query}`}${hash}`
  const moved = currentRoute(path, tail)
  if (moved) return moved
  return tail === href.slice(path.length) ? null : `${path}${tail}`
}

/** La ruta de ahora para una de antes, con lo que va detrás; null si la ruta ya es de ahora. */
function currentRoute(path: string, tail: string): string | null {
  const parts = path.split("/").slice(1)
  const [first] = parts
  // Sofi salió de Configuración; también conserva los enlaces de antes, en español.
  if (
    (first === "s" || first === "tiendas") &&
    parts[1] &&
    (parts[2] === "settings" || parts[2] === "configuracion") &&
    parts[3] === "sofi" &&
    (parts.length === 4 || (parts.length === 5 && parts[4] === ""))
  )
    return `/s/${parts[1]}/sofi${tail}`
  // Lo que se mudó a Configuración, también con la tienda ya en inglés (`/s/<id>/pagos-y-entregas`).
  if (first === "s" && parts.length === 3 && parts[2] && MOVED[parts[2]])
    return `/s/${parts[1]}/${MOVED[parts[2]]}${tail}`
  if (!first || !FIRST.has(first)) return null
  if (first === "mercadopago") return parts[1] === "vuelta" ? `/mercadopago/callback${tail}` : null
  // El id de la tienda o de la invitación va en la segunda parte: no se traduce.
  const idAt = first === "tiendas" || first === "invitacion" ? 1 : -1
  const out = parts.map((part, i) =>
    i === idAt && part !== "nueva" ? part : (WORDS[part] ?? part),
  )
  if (first === "tiendas" && parts.length === 3 && parts[2] && MOVED[parts[2]])
    return `/s/${parts[1]}/${MOVED[parts[2]]}${tail}`
  return `/${out.join("/")}${tail}`
}
