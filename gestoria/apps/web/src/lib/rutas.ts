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

/** Lo que estaba en el menú del día y se mudó a Configuración (`/tiendas/<id>/sofi`). */
const MOVED: Record<string, string> = {
  sofi: "settings/sofi",
  "pagos-y-entregas": "settings/payment-methods",
  equipo: "settings/team",
  plan: "settings/plan",
}

/** Donde empieza una dirección de antes. */
const FIRST = new Set(["tiendas", "cuenta", "invitacion", "mercadopago"])

/**
 * La dirección de ahora para una de antes, con su `?` y su `#`; null si no es de antes. Solo
 * cambia lo que es parte de la ruta: un id (`/tiendas/<id>`, `/invitacion/<id>`) queda igual.
 */
export function currentPath(href: string): string | null {
  const cut = href.search(/[?#]/)
  const path = cut === -1 ? href : href.slice(0, cut)
  const tail = cut === -1 ? "" : href.slice(cut)
  const parts = path.split("/").slice(1)
  const [first] = parts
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
