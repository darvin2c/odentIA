import type { Showcase } from "@gestoria/app/storefront/lib"
import { X } from "lucide-react"
import { useEffect, useState } from "react"
import { cartStateOf, type Details, EVENTS, request } from "../lib/events"

/**
 * El carrito y el chat vistos desde la página: lo que lleva (lo cuenta quien tenga el carrito) y
 * lo que se pide. Si nadie atiende un pedido, se dice, con el contacto de la tienda.
 */
export function useStorefront(link: string) {
  const [cart, setCart] = useState({ count: 0, totalCents: null as number | null })
  const [notice, setNotice] = useState<string | null>(null)
  useEffect(() => {
    const changed = (event: Event) => {
      const state = cartStateOf((event as CustomEvent).detail, link)
      if (state) setCart({ count: state.count, totalCents: state.totalCents })
    }
    window.addEventListener(EVENTS.cartState, changed)
    window.dispatchEvent(new CustomEvent(EVENTS.ready, { detail: { store: link } }))
    return () => window.removeEventListener(EVENTS.cartState, changed)
  }, [link])
  const ask = <K extends keyof Details>(unhandled: string, name: K, detail: Details[K]) =>
    setNotice(request(name, detail) ? null : unhandled)
  return { cart, notice, ask, dismiss: () => setNotice(null) }
}

export function Notice({
  text,
  store,
  onClose,
}: {
  text: string | null
  store: Showcase["store"]
  onClose: () => void
}) {
  const whatsapp = store.contact.find((c) => c.id === "whatsapp")
  return (
    // La región existe desde el inicio: así el lector de pantalla anuncia lo que aparece.
    <div className="sf-notice" role="status">
      {text ? (
        <div>
          <p>
            {text}{" "}
            {whatsapp ? (
              <a href={whatsapp.href} target="_blank" rel="noopener noreferrer">
                Escríbele a {store.name} por WhatsApp
              </a>
            ) : null}
          </p>
          <button type="button" aria-label="Cerrar el aviso" onClick={onClose}>
            <X className="size-4" aria-hidden />
          </button>
        </div>
      ) : null}
    </div>
  )
}
