import { type Choice, type Showcase, variantOf } from "@gestoria/app/storefront/lib"
import { ProductPhone, ProductWeb } from "@gestoria/app/storefront/product"
import { useEffect, useState, useSyncExternalStore } from "react"
import { homeHref } from "../lib/catalog"
import { ambiguousVariant, choiceOf, choiceQuery } from "../lib/choice"
import { Notice, useStorefront } from "./useStorefront"

const WIDE = "(min-width: 1024px)"
const watchWidth = (changed: () => void) => {
  const media = window.matchMedia(WIDE)
  media.addEventListener("change", changed)
  return () => media.removeEventListener("change", changed)
}

/**
 * La página de un producto en la web de la tienda, con las mismas piezas de la vista previa. El
 * servidor arma las dos formas (celular y computadora) y el CSS muestra la que cabe; ya en el
 * navegador queda solo esa.
 */
export function ProductView({
  page,
  initial,
  first,
}: {
  page: Showcase
  initial: Choice
  first: Choice
}) {
  const { product, store } = page
  const link = store.link ?? ""
  const [choice, setChoice] = useState(initial)
  const { cart, notice, ask, dismiss } = useStorefront(link)
  const wide = useSyncExternalStore<boolean | null>(
    watchWidth,
    () => window.matchMedia(WIDE).matches,
    () => null,
  )
  useEffect(() => {
    const back = () =>
      setChoice(choiceOf(page, new URLSearchParams(window.location.search), first))
    window.addEventListener("popstate", back)
    return () => window.removeEventListener("popstate", back)
  }, [page, first])
  // Elegir no suma pasos a la historia: «Atrás» vuelve a donde se estaba antes del producto.
  const choose = (next: Choice) => {
    setChoice(next)
    dismiss()
    window.history.replaceState(null, "", `${window.location.pathname}${choiceQuery(next)}`)
  }
  const chat = (unhandled = "El chat todavía no está disponible en esta página.") =>
    ask(unhandled, "chat", {
      store: link,
      productId: product.id,
      variantId: variantOf(page, choice)?.id ?? null,
      ...choice,
    })
  const want = (variantId: string) => {
    const variant = product.variants.find((v) => v.id === variantId)
    if (!variant || ambiguousVariant(page, variantId))
      return chat("Este producto tiene más opciones: pídelo por el chat.")
    ask("El carrito todavía no está disponible en esta página.", "add", {
      store: link,
      productId: product.id,
      productSlug: product.slug ?? product.id,
      productName: product.name,
      variantId,
      color: variant.color,
      size: variant.size,
      quantity: 1,
      unitCents: variant.priceCents,
      currency: store.currency,
    })
  }
  const props = {
    page,
    choice,
    onChoose: choose,
    onWant: want,
    onChat: () => chat(),
    onOpenCart: () =>
      ask("El carrito todavía no está disponible en esta página.", "cart", { store: link }),
    cart,
    homeHref: "/",
    productHref: (slugOrId: string) => `/${slugOrId}`,
    categoryHref: (category: string) => homeHref({ category }),
  }
  return (
    <>
      {wide !== true ? (
        <div className="sf-phone">
          <ProductPhone {...props} flow />
        </div>
      ) : null}
      {wide !== false ? (
        <div className="sf-web">
          <ProductWeb {...props} />
        </div>
      ) : null}
      <Notice text={notice} store={store} onClose={dismiss} />
    </>
  )
}
