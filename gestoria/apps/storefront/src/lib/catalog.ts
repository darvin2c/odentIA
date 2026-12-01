/**
 * El catálogo como lo da `GET /storefront/:link` (`apps/api/src/storefront.ts`) y cómo se busca y
 * filtra. Todo sale de lo que la tienda guardó: una categoría, una talla o un grupo que no tiene
 * productos no se ofrece. Corre igual en el servidor (la primera carga) y en el navegador.
 */
import type { FlashView } from "@gestoria/app/storefront/flash"
import type { Showcase } from "@gestoria/app/storefront/lib"

export interface CatalogProduct {
  id: string
  slug: string
  name: string
  description?: string
  category: string | null
  keywords: string[]
  state: Showcase["product"]["state"]
  stateText: string | null
  priceCents: number
  listCents: number
  from: boolean
  sale: {
    /** Solo con «un porcentaje menos»; con precio especial, null y se dice el nombre. */
    percentOff: number | null
    all: boolean
    name: string
    /** Una relámpago: su hora de fin, cuántas quedan y la hora del servidor. */
    flash: FlashView | null
  } | null
  available: boolean
  arrivedToday?: boolean
  colors: Showcase["product"]["colors"]
  sizes: string[]
  allSizes?: string[]
  photo: { thumbnail: string; storefront: string } | null
}

export interface Catalog {
  store: Showcase["store"]
  products: CatalogProduct[]
}

/** La promoción de `GET /storefront/:link/promo/:id` (`apps/api/src/storefront.ts`). */
export interface PromotionInfo {
  id: string
  name: string
  state: "scheduled" | "active" | "ended"
  flash: boolean
  endsAt: string
  /** «hoy hasta las 9:00 p. m.» o «hasta el 8 de diciembre a las 9:00 p. m.». */
  endsText: string
  /** El último día en palabras: «8 de diciembre». */
  endsOn: string
  startsOn: string
  serverNow: string
}

/** La página de una promoción: el catálogo de sus productos y ella. */
export interface PromotionPage extends Catalog {
  promotion: PromotionInfo
}

/** Los grupos salen del estado, la fecha de entrada y las promociones de hoy; no son listas hechas a mano. */
export const GROUPS = [
  { id: "new", label: "Llegó hoy", has: (p: CatalogProduct) => Boolean(p.arrivedToday) },
  { id: "sale", label: "Oferta de hoy", has: (p: CatalogProduct) => p.sale !== null },
  { id: "clearance", label: "Liquidación", has: (p: CatalogProduct) => p.state === "clearance" },
  { id: "presale", label: "Preventa", has: (p: CatalogProduct) => p.state === "presale" },
  {
    id: "made-to-order",
    label: "A pedido",
    has: (p: CatalogProduct) => p.state === "made_to_order" || p.state === "limited_capacity",
  },
] as const

/** Lo que se busca y filtra. En la dirección va con las mismas claves (`?q=&category=…`). */
export interface Filters {
  q: string
  category: string
  size: string
  group: string
}

export const NO_FILTERS: Filters = { q: "", category: "", size: "", group: "" }

const KEYS = ["q", "category", "size", "group"] as const

export function filtersOf(params: URLSearchParams): Filters {
  const read = (key: string) => (params.get(key) ?? "").slice(0, 80)
  return { q: read("q"), category: read("category"), size: read("size"), group: read("group") }
}

/** La dirección de la portada con esos filtros («/» sin ninguno). */
export function homeHref(filters: Partial<Filters> = {}): string {
  const params = new URLSearchParams()
  for (const key of KEYS) if (filters[key]) params.set(key, filters[key])
  const query = params.toString()
  return query ? `/?${query}` : "/"
}

/** Sin tildes ni mayúsculas: «Botín» se encuentra escribiendo «botin». */
const plain = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("es").trim()

export function hasSize(product: CatalogProduct, size: string): boolean {
  if (!size) return true
  return product.sizes.some((s) => plain(s) === plain(size))
}

export function filterProducts(products: CatalogProduct[], filters: Filters): CatalogProduct[] {
  const words = plain(filters.q).split(/\s+/).filter(Boolean)
  const group = GROUPS.find((g) => g.id === filters.group)
  return products.filter((product) => {
    if (filters.category && plain(product.category ?? "") !== plain(filters.category)) return false
    if (filters.size && !hasSize(product, filters.size)) return false
    if (group && !group.has(product)) return false
    if (!words.length) return true
    const text = plain(
      [
        product.name,
        product.category ?? "",
        ...product.keywords,
        ...product.colors.map((c) => c.value),
      ].join(" "),
    )
    return words.every((word) => text.includes(word))
  })
}

/** Etiqueta corta en la foto del estante («Oferta», «Nuevo», «Agotado»…). */
export function cardBadgeOf(product: CatalogProduct): string | null {
  if (!product.available) return "Agotado"
  if (product.sale?.flash) return "⚡ Relámpago"
  if (product.sale) return "Oferta"
  if (product.arrivedToday) return "Nuevo"
  if (product.state === "clearance") return "Liquidación"
  if (product.state === "presale") return "Preventa"
  if (product.state === "made_to_order" || product.state === "limited_capacity") return "A pedido"
  return null
}

/** Nombre del grupo para la historia destacada («Oferta de hoy», «Llegó hoy»…). */
export function storyTagOf(product: CatalogProduct): string {
  if (product.sale) return "Oferta de hoy"
  if (product.arrivedToday) return "Llegó hoy"
  if (product.state === "clearance") return "Liquidación"
  if (product.state === "presale") return "Preventa"
  if (product.state === "made_to_order" || product.state === "limited_capacity") return "A pedido"
  return product.category ?? "Destacado"
}

/** Las categorías de la tienda, una vez cada una aunque se hayan escrito distinto. */
export function categoriesOf(products: CatalogProduct[]): string[] {
  const seen = new Map<string, string>()
  for (const { category } of products)
    if (category && !seen.has(plain(category))) seen.set(plain(category), category)
  return [...seen.values()].sort((a, b) => a.localeCompare(b, "es"))
}

const LETTERS = ["xxs", "xs", "s", "m", "l", "xl", "xxl", "xxxl"]

/** Las tallas que hoy se pueden pedir: primero los números, después XS a XXXL, después el resto. */
export function sizesOf(products: CatalogProduct[]): string[] {
  const seen = new Map<string, string>()
  for (const product of products)
    for (const size of product.sizes) if (!seen.has(plain(size))) seen.set(plain(size), size)
  const rank = (size: string): [number, number] => {
    const number = Number(size.replace(",", "."))
    if (size.trim() && Number.isFinite(number)) return [0, number]
    const letter = LETTERS.indexOf(plain(size))
    return letter >= 0 ? [1, letter] : [2, 0]
  }
  return [...seen.values()].sort((a, b) => {
    const [x, y] = [rank(a), rank(b)]
    return x[0] - y[0] || x[1] - y[1] || a.localeCompare(b, "es", { numeric: true })
  })
}
