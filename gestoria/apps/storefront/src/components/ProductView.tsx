import { type Choice, type Showcase, variantOf } from "@gestoria/app/storefront/lib"
import { ProductPhone } from "@gestoria/app/storefront/product"
import { useEffect, useState } from "react"
import { homeHref } from "../lib/catalog"
import { ambiguousVariant, choiceOf, choiceQuery } from "../lib/choice"
import { AddedSheet, Notice, useStorefront, WhatsAppSheet } from "./useStorefront"

/**
 * La página pública de un producto, con las mismas piezas de la vista previa (`.vp.flow`): pasa a
 * computadora desde 900 px por CSS sin duplicar el árbol ni parpadear.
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
  const [search, setSearch] = useState("")
  const [waOpen, setWaOpen] = useState(false)
  const { cart, live, added, clearAdded, notice, ask, dismiss } = useStorefront(link)

  useEffect(() => {
    const back = () => {
      const params = new URLSearchParams(window.location.search)
      if (!params.has("cart")) setChoice(choiceOf(page, params, first))
    }
    window.addEventListener("popstate", back)
    return () => window.removeEventListener("popstate", back)
  }, [page, first])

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

  const openCart = () =>
    ask("El carrito todavía no está disponible en esta página.", "cart", { store: link })

  const want = (variantId: string, quantity = 1) => {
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
      quantity,
      unitCents: variant.priceCents,
      currency: store.currency,
    })
  }

  const handleSearch = (query: string) => {
    setSearch(query)
    if (query.trim().length >= 2) {
      window.location.assign(homeHref({ q: query.trim() }))
    }
  }

  return (
    <div className="sf-page">
      <ProductPhone
        page={page}
        choice={choice}
        onChoose={choose}
        onWant={want}
        onChat={() => chat()}
        onWhatsApp={() => setWaOpen(true)}
        onOpenCart={openCart}
        searchQuery={search}
        onSearch={handleSearch}
        cart={{
          count: cart.count,
          totalCents: cart.totalCents,
          freeMissingCents: live?.freeMissingCents,
          freeRatio: live?.freeRatio,
        }}
        deal={
          live?.heldUntil
            ? { label: "Te lo separamos", expiresAt: live.heldUntil }
            : null
        }
        homeHref="/"
        productHref={(slugOrId: string) => `/${slugOrId}`}
        categoryHref={(category: string) => homeHref({ category })}
        flow
        sheets={
          <>
            <AddedSheet
              added={added}
              currency={store.currency}
              onClose={clearAdded}
              onOpenCart={openCart}
            />
            <WhatsAppSheet open={waOpen} store={store} onClose={() => setWaOpen(false)} />
            <Notice text={notice} store={store} onClose={dismiss} />
          </>
        }
      />
    </div>
  )
}
