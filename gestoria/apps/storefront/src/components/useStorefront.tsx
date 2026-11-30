import { money } from "@gestoria/app/money"
import type { Showcase } from "@gestoria/app/storefront/lib"
import {
  VpFreeBar,
  VpSheet,
  VpSofiBubble,
  VpWhatsAppIcon,
} from "@gestoria/app/storefront/product"
import { X } from "lucide-react"
import { useEffect, useState } from "react"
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
        {hours > 0 ? ` Te lo separo ${hours === 1 ? "1 hora" : `${hours} horas`}.` : ""}
      </VpSofiBubble>
      {added.freeMissingCents !== null && added.freeRatio !== null ? (
        <VpFreeBar
          currency={currency}
          missingCents={added.freeMissingCents}
          ratio={added.freeRatio}
        />
      ) : null}
      <button
        type="button"
        className="vp-btn"
        onClick={() => {
          onClose()
          onOpenCart()
        }}
      >
        Ir a pagar{added.totalCents !== null ? ` · ${money(added.totalCents, currency)}` : ""}
      </button>
      <button type="button" className="vp-btn line" onClick={onClose}>
        Seguir mirando
      </button>
    </VpSheet>
  )
}

export function WhatsAppSheet({
  open,
  store,
  onClose,
}: {
  open: boolean
  store: Showcase["store"]
  onClose: () => void
}) {
  const [state, setState] = useState<{
    loading: boolean
    url: string | null
    text: string
    code: string | null
    error: string | null
  }>({ loading: false, url: null, text: "", code: null, error: null })

  useEffect(() => {
    if (!open) return
    let alive = true
    const fallback = store.contact.find((c) => c.id === "whatsapp")?.href ?? null
    setState({
      loading: true,
      url: fallback,
      text: "Hola, sigo con mi compra de la web.",
      code: null,
      error: null,
    })
    fetch("/api/chat/whatsapp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: "{}",
    })
      .then(async (r) => {
        const data = (await r.json().catch(() => null)) as {
          url?: string
          error?: { message?: string }
        } | null
        if (!alive) return
        if (r.ok && data?.url) {
          let parsedText = "Hola, sigo con mi compra de la web."
          try {
            parsedText = new URL(data.url).searchParams.get("text") || parsedText
          } catch {
            // conservar texto base
          }
          const codeMatch = /\b(VT-[A-Za-z0-9_-]+)\b/.exec(parsedText)
          setState({
            loading: false,
            url: data.url,
            text: parsedText,
            code: codeMatch ? codeMatch[1]! : null,
            error: null,
          })
        } else {
          setState({
            loading: false,
            url: fallback,
            text: "Hola, sigo con mi compra de la web.",
            code: null,
            error: fallback ? null : (data?.error?.message ?? "La tienda todavía no tiene WhatsApp."),
          })
        }
      })
      .catch(() => {
        if (!alive) return
        setState({
          loading: false,
          url: fallback,
          text: "Hola, sigo con mi compra de la web.",
          code: null,
          error: fallback ? null : "No pudimos abrir WhatsApp. Inténtalo en un momento.",
        })
      })
    return () => {
      alive = false
    }
  }, [open, store.contact])

  if (!open) return null
  const prefix = state.code ? state.text.replace(state.code, "").trim() : state.text
  return (
    <VpSheet title="Seguir por WhatsApp" onClose={onClose}>
      {state.error ? (
        <p className="mal" role="alert">
          {state.error}
        </p>
      ) : (
        <>
          <p>Se abre tu WhatsApp con este mensaje ya escrito:</p>
          <p className="wa-msg">
            {prefix}{" "}
            {state.code ? <span className="cod">{state.code}</span> : null}
          </p>
          <VpSofiBubble>
            {state.code
              ? "Con ese código abro tu mismo carrito y seguimos donde lo dejaste. No te reconozco por tu número: solo por el código."
              : `Escríbele a ${store.name} por WhatsApp y te atienden enseguida.`}
          </VpSofiBubble>
          {state.url ? (
            <a
              className="vp-btn"
              href={state.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={onClose}
            >
              <VpWhatsAppIcon />
              {state.loading ? "Preparando enlace…" : "Abrir WhatsApp"}
            </a>
          ) : null}
        </>
      )}
    </VpSheet>
  )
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
