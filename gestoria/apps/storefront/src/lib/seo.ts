/**
 * Lo que leen los buscadores y las vistas previas de un enlace: el título, la descripción y los
 * datos estructurados de Schema.org (`OnlineStore`, `Product` y `ProductGroup`), solo con lo que
 * la página muestra.
 */
import type { Showcase } from "@gestoria/app/storefront/lib"
import type { Catalog } from "./catalog"

/** Una línea de hasta 160 letras, cortada entre palabras. */
export function summary(text: string, max = 160): string {
  const line = text.replace(/\s+/g, " ").trim()
  if (line.length <= max) return line
  const cut = line.slice(0, max - 1)
  return `${cut.slice(0, cut.lastIndexOf(" ") > 0 ? cut.lastIndexOf(" ") : cut.length)}…`
}

export function catalogDescription({ store, products }: Catalog): string {
  const categories = [...new Set(products.flatMap((p) => (p.category ? [p.category] : [])))]
  const sells = categories.length ? `${categories.slice(0, 4).join(", ")} en ` : "Catálogo de "
  const pays = store.payments.length ? ` Pagas con ${store.payments.slice(0, 3).join(", ")}.` : ""
  return summary(`${sells}${store.name}.${pays}`)
}

/** La descripción de «Cambios y devoluciones» y «Garantía»: el titular de la política, o su primera línea. */
export function policyDescription(
  { name, returns }: Pick<Showcase["store"], "name" | "returns">,
  kind: "returns" | "warranty",
): string {
  const title = kind === "returns" ? "Cambios y devoluciones" : "Garantía"
  const line =
    returns?.headline ??
    returns?.lines.find((l) => (kind === "warranty" ? l.key === "fault" : l.key !== "fault"))?.text ??
    ""
  return summary(`${title} en ${name}. ${line.replaceAll("**", "")}`)
}

export function productDescription({ product, store }: Showcase): string {
  return summary(
    product.description ||
      [
        `${product.name} en ${store.name}.`,
        ...product.facts.slice(0, 3).map((f) => `${f.label}: ${f.value}.`),
      ].join(" "),
  )
}

/** El monto como número con los decimales de su moneda (ISO 4217): 12900 en PEN es «129.00». */
export function decimalPrice(cents: number, currency: string): string {
  const digits =
    new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
      .maximumFractionDigits ?? 2
  return (cents / 10 ** digits).toFixed(digits)
}

function availability(state: Showcase["product"]["state"], available: boolean): string {
  const name = !available
    ? "OutOfStock"
    : state === "presale"
      ? "PreOrder"
      : state === "made_to_order" || state === "limited_capacity"
        ? "MadeToOrder"
        : "InStock"
  return `https://schema.org/${name}`
}

export function productJsonLd(page: Showcase, url: string, image: string | null) {
  const { product, store } = page
  const base = {
    name: product.name,
    description: productDescription(page),
    url,
    ...(image ? { image } : {}),
    ...(product.category ? { category: product.category } : {}),
    brand: { "@type": "Brand", name: store.name },
  }
  const variants = product.variants.map((v) => ({
    "@type": "Product",
    name: [product.name, v.color, v.size].filter(Boolean).join(" "),
    ...(v.color ? { color: v.color } : {}),
    ...(v.size && product.columnLabel === "Talla" ? { size: v.size } : {}),
    ...(image ? { image } : {}),
    offers: {
      "@type": "Offer",
      url,
      price: decimalPrice(v.priceCents, store.currency),
      priceCurrency: store.currency,
      availability: availability(product.state, v.available),
    },
  }))
  const only = variants.length === 1 ? variants[0] : null
  if (only) return { "@context": "https://schema.org", ...only, ...base }
  const variesBy = [
    ...(product.colors.length > 1 ? ["https://schema.org/color"] : []),
    ...(product.sizes.length > 1 && product.columnLabel === "Talla"
      ? ["https://schema.org/size"]
      : []),
  ]
  return {
    "@context": "https://schema.org",
    "@type": "ProductGroup",
    ...base,
    productGroupID: product.id,
    ...(variesBy.length ? { variesBy } : {}),
    hasVariant: variants,
  }
}

export function catalogJsonLd({ store, products }: Catalog, origin: string) {
  return {
    "@context": "https://schema.org",
    "@type": "OnlineStore",
    name: store.name,
    url: `${origin}/`,
    ...(store.logo ? { logo: `${origin}/brand/logo` } : {}),
    hasOfferCatalog: {
      "@type": "OfferCatalog",
      name: `Catálogo de ${store.name}`,
      itemListElement: products.slice(0, 100).map((p, i) => ({
        "@type": "ListItem",
        position: i + 1,
        name: p.name,
        url: `${origin}/${p.slug}`,
      })),
    },
  }
}

/** Dentro de un `<script>`: un «<» escrito por la tienda no puede cerrarlo. */
export function scriptJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, "\\u003c")
}
