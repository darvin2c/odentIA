import { money } from "@gestoria/app/money"
import type { Showcase } from "@gestoria/app/storefront/lib"
import { VpFreeBar, VpSheet, VpSofiBubble } from "@gestoria/app/storefront/product"
import { X } from "lucide-react"
import { useEffect, useState } from "react"
import { holdWords } from "../lib/cart"
import {
  type AddedResultDetail,
  type CartLiveDetail,
  cartStateOf,
  type Details,
  EVENTS,
  request,
} from "../lib/events"

/**
 * El carrito y el chat vistos desde la página: lo que lleva (lo cuenta quien tenga el carrito) y
 * lo que se pide. Si nadie atiende un pedido, se dice, con el contacto de la tienda.
 */
export function useStorefront(link: string) {
  const [cart, setCart] = useState({ count: 0, totalCents: null as number | null })
  const [live, setLive] = useState<CartLiveDetail | null>(null)
  const [added, setAdded] = useState<AddedResultDetail | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  useEffect(() => {
    const changed = (event: Event) => {
      const state = cartStateOf((event as CustomEvent).detail, link)
      if (state) setCart({ count: state.count, totalCents: state.totalCents })
    }
    const onLive = (event: Event) => {
      const detail = (event as CustomEvent<CartLiveDetail>).detail
      if (detail?.store === link) setLive(detail)
    }
    const onAdded = (event: Event) => {
      const detail = (event as CustomEvent<AddedResultDetail>).detail
      if (detail?.store !== link) return
      if (detail.ok) setAdded(detail)
      else if (detail.problem) setNotice(detail.problem)
    }
    window.addEventListener(EVENTS.cartState, changed)
    window.addEventListener(EVENTS.cartLive, onLive)
    window.addEventListener(EVENTS.added, onAdded)
    window.dispatchEvent(new CustomEvent(EVENTS.ready, { detail: { store: link } }))
    return () => {
      window.removeEventListener(EVENTS.cartState, changed)
      window.removeEventListener(EVENTS.cartLive, onLive)
      window.removeEventListener(EVENTS.added, onAdded)
    }
  }, [link])
  const ask = <K extends keyof Details>(unhandled: string, name: K, detail: Details[K]) =>
    setNotice(request(name, detail) ? null : unhandled)
  return {
    cart,
    live,
    added,
    clearAdded: () => setAdded(null),
    notice,
    ask,
    dismiss: () => setNotice(null),
  }
}

export function AddedSheet({
  added,
  currency,
  onClose,
  onOpenCart,
}: {
  added: AddedResultDetail | null
  currency: string
  onClose: () => void
  onOpenCart: () => void
}) {
  if (!added) return null
  const hours = added.holdHours
  return (
    <VpSheet title="Agregado" onClose={onClose}>
      <VpSofiBubble mood="happy">
        {added.productName}
        {added.size ? ` talla ${added.size}` : ""} está en tu carrito.
        {/* Agregar no separa (lo separa el pedido): se dice lo que pasará al pedir. */}
        {hours > 0 ? ` Al pedir, te lo separamos ${holdWords(hours)}.` : ""}
      </VpSofiBubble>
      {added.free ? <VpFreeBar currency={currency} note={added.free} /> : null}
      <button
        type="button"
        className="vp-btn"
        onClick={() => {
          onClose()
          onOpenCart()
        }}
      >
        Ir a pagar
        {added.totalCents !== null
          ? ` · ${money(added.totalCents, currency)}${added.deliveryPending ? " + envío" : ""}`
          : ""}
      </button>
      <button type="button" className="vp-btn line" onClick={onClose}>
        Seguir mirando
      </button>
    </VpSheet>
  )
}

/** Lo que lleva, como se nombra en un mensaje: «Botín de cuero marrón talla 40 (S/ 219)». */
export function wantedWords(
  lines: {
    productName: string
    variantName: string | null
    quantity: number
    unitCents: number | null
  }[],
  currency: string,
): string {
  const items = lines.map((l) => {
    const variant = l.variantName ? ` ${l.variantName.replace(/\s*·\s*/g, " ").toLowerCase()}` : ""
    const price = l.unitCents !== null ? ` (${money(l.unitCents, currency)})` : ""
    return `${l.quantity > 1 ? `${l.quantity} × ` : ""}${l.productName}${variant}${price}`
  })
  return items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} y ${items.at(-1)}`
}

/** El mensaje de respaldo (el servidor no respondió): el mismo de `followByWhatsapp`, sin código. */
export function whatsappMessage(
  lines: Parameters<typeof wantedWords>[0],
  currency: string,
  { orderCode = null, looking = null }: { orderCode?: string | null; looking?: string | null } = {},
): string {
  const words = wantedWords(lines, currency)
  if (orderCode) return `Hola, es sobre mi pedido ${orderCode}${words ? `: ${words}` : ""}`
  if (words) return `Hola, quiero: ${words}`
  return looking ? `Hola, me interesa ${looking}.` : "Hola, vi tu tienda en la web."
}

/**
 * Abre WhatsApp con un toque, sin ventana de por medio. La ventana se abre en el mismo toque (si
 * no, el navegador la bloquea) y recibe el enlace del servidor (`followByWhatsapp`), que ya trae lo
 * que quiere en palabras y, si la tienda recibe por WhatsApp, el código del carrito. Sin carrito o
 * si el servidor no responde, el número de la tienda con `fallback`. Devuelve el error, si hubo.
 */
export async function openWhatsApp(
  store: Showcase["store"],
  fallback: string,
  { withCart = true }: { withCart?: boolean } = {},
): Promise<string | null> {
  const win = window.open("", "_blank")
  if (win) win.opener = null
  let href: string | null = null
  if (withCart) {
    try {
      // Si el servidor tarda, no deja a la clienta mirando una pestaña en blanco.
      const r = await fetch("/api/chat/whatsapp", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: "{}",
        signal: AbortSignal.timeout(4000),
      })
      const data = (await r.json().catch(() => null)) as { url?: string } | null
      if (r.ok && data?.url) href = data.url
    } catch {
      // sigue con el número de la tienda
    }
  }
  const contact = store.contact.find((c) => c.id === "whatsapp")?.href ?? null
  if (!href && contact) {
    try {
      const url = new URL(contact)
      url.searchParams.set("text", fallback)
      href = url.toString()
    } catch {
      href = null
    }
  }
  if (!href) {
    win?.close()
    return "La tienda todavía no tiene WhatsApp."
  }
  if (win) win.location.href = href
  else window.location.href = href
  return null
}

/**
 * WhatsApp desde la portada o la ficha: lo atiende el carrito (con lo que lleva); sin carrito en la
 * página, abre WhatsApp con el producto que mira.
 */
export function whatsapp(store: Showcase["store"], link: string, looking: string | null = null) {
  if (request("whatsapp", { store: link, looking })) return
  void openWhatsApp(store, whatsappMessage([], store.currency, { looking }))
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
