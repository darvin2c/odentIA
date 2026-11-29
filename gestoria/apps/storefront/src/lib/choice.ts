/**
 * El color y la talla en la dirección del producto (`?color=negra&size=38`): el enlace se comparte
 * con lo elegido. Lo que ya no existe se ignora.
 */
import type { Choice, Showcase } from "@gestoria/app/storefront/lib"

const same = (a: string, b: string) => a.localeCompare(b, "es", { sensitivity: "base" }) === 0

export function choiceOf(page: Showcase, params: URLSearchParams, first: Choice): Choice {
  const find = (values: string[], key: string) => {
    const asked = params.get(key)
    return asked ? (values.find((v) => same(v, asked)) ?? null) : null
  }
  return {
    color:
      find(
        page.product.colors.map((c) => c.value),
        "color",
      ) ?? first.color,
    size: find(page.product.sizes, "size") ?? first.size,
  }
}

export function choiceQuery(choice: Choice): string {
  const params = new URLSearchParams()
  if (choice.color) params.set("color", choice.color)
  if (choice.size) params.set("size", choice.size)
  const query = params.toString()
  return query ? `?${query}` : ""
}

/**
 * La página elige color y talla. Si un producto tiene una opción más, varias variantes quedan
 * iguales para la pantalla: no se adivina cuál agregar.
 */
export function ambiguousVariant(page: Showcase, variantId: string): boolean {
  const chosen = page.product.variants.find((v) => v.id === variantId)
  if (!chosen) return true
  return (
    page.product.variants.filter((v) => v.color === chosen.color && v.size === chosen.size).length >
    1
  )
}
