import { money } from "@gestoria/app/money"
import { FormattedText } from "@gestoria/app/storefront/formatted"
import { brandStyle, SofiOrb } from "@gestoria/app/storefront/frames"
import type { Showcase } from "@gestoria/app/storefront/lib"
import { VpWhatsAppIcon } from "@gestoria/app/storefront/product"
import { ShoppingBag } from "lucide-react"
import { type SyntheticEvent, useEffect, useRef, useState } from "react"
import { type ChatDetail, EVENTS, request } from "../lib/events"
import { newId } from "../lib/new-id"
import { useStorefront } from "./useStorefront"
import "./sofi-panel.css"

interface Message {
  author: "customer" | "sofi" | "person"
  text: string
  at: string
}
interface View {
  status: "ready" | "pending" | "person"
  whatsapp?: boolean
  messages: Message[]
}
interface Draft {
  id: string
  text: string
}
interface Private {
  private: true
  code: string | null
  whatsapp: string | null
  messages: Message[]
}

const SUGGESTIONS = ["¿Qué talla me queda?", "¿Cuánto cuesta el envío?", "¿Cuándo llega?"]
const DRAFT_KEY = "gestoria_sofi_draft"
const RETRIES = 5

// El borrador, también en memoria: con el almacenamiento bloqueado, repetir un envío conserva su id.
let held: Draft | null = null
function stored(): Draft | null {
  try {
    return JSON.parse(sessionStorage.getItem(DRAFT_KEY) ?? "null") ?? held
  } catch {
    return held
  }
}
function keep(draft: Draft | null) {
  held = draft
  try {
    if (draft) sessionStorage.setItem(DRAFT_KEY, JSON.stringify(draft))
    else sessionStorage.removeItem(DRAFT_KEY)
  } catch {
    // Sin almacenamiento el borrador vive mientras la página esté abierta.
  }
}

async function post<T>(path: string, body: unknown): Promise<T> {
  const response = await fetch(path, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  })
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    const error = new Error(data?.error?.message ?? "No se pudo enviar.")
    error.name = "Rejected"
    throw error
  }
  return data as T
}

function Text({ text }: { text: string }) {
  const parts = text.split(/(https:\/\/[^\s<>"]*[^\s<>".,;:!?)»])/)
  return (
    <p>
      {parts.map((part, i) =>
        part.startsWith("https://") ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: el orden del texto no cambia
          <a key={i} href={part} target="_blank" rel="noopener noreferrer">
            {part}
          </a>
        ) : (
          part
        ),
      )}
    </p>
  )
}

/**
 * Sofi dentro de la tienda (tablero 16 y `vitrina.src.html`): pantalla entera en celular y panel de
 * 384 px a toda la altura desde 900 px que corre la tienda sin taparla, mostrando la tarjeta viva
 * del mismo carrito.
 */
export function SofiPanel({ store }: { store: Showcase["store"] }) {
  const link = store.link ?? ""
  const { live } = useStorefront(link)
  const [open, setOpen] = useState(false)
  const [from, setFrom] = useState<string | null>(null)
  const [mine, setMine] = useState<Private | null>(null)
  const [view, setView] = useState<View>({ status: "ready", messages: [] })
  const [text, setText] = useState("")
  const [status, setStatus] = useState("")
  const [busy, setBusy] = useState(false)
  const [waiting, setWaiting] = useState<Draft | null>(null)
  const [loaded, setLoaded] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  const pendingPrompt = useRef<string | null>(null)
  const shown = useRef(false)

  useEffect(() => {
    const asked = (event: Event) => {
      const detail = (event as CustomEvent<ChatDetail>).detail
      if (detail?.store !== link) return
      event.preventDefault()
      opener.current = document.activeElement as HTMLElement | null
      setFrom(detail.productId)
      if (detail.prompt) pendingPrompt.current = detail.prompt
      setOpen(true)
    }
    window.addEventListener(EVENTS.chat, asked)
    return () => window.removeEventListener(EVENTS.chat, asked)
  }, [link])

  useEffect(() => {
    const body = document.body
    const changed = shown.current !== open
    shown.current = open
    const wide = changed && window.matchMedia("(min-width: 900px)").matches
    const at = wide ? (open ? window.scrollY : body.scrollTop) : 0
    document.documentElement.classList.toggle("sofi-open", open)
    if (wide) {
      if (open) body.scrollTop = at
      else window.scrollTo(0, at)
    }
    if (!open) return
    setText((now) => now || stored()?.text || "")
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") hide()
    }
    window.addEventListener("keydown", close)
    return () => window.removeEventListener("keydown", close)
  }, [open])

  useEffect(() => {
    if (!open || loaded) return
    setLoaded(true)
    void (async () => {
      try {
        const own = await fetch("/api/chat/private").then((r) => r.json())
        if (own?.private) {
          setMine(own as Private)
          setView({ status: "ready", messages: (own as Private).messages })
          return
        }
        const response = await fetch("/api/chat")
        const data = await response.json()
        if (!response.ok) throw new Error(data?.error?.message)
        setView(data as View)
        say(data as View)
      } catch (error) {
        setStatus((error instanceof Error && error.message) || "No pudimos cargar tu conversación.")
      }
    })()
  }, [open, loaded])

  // Si se abrió con una consulta sugerida (p. ej. rescate «No sé mi talla»), la coloca lista o envía.
  useEffect(() => {
    if (!open || !loaded || !pendingPrompt.current) return
    const promptText = pendingPrompt.current
    pendingPrompt.current = null
    setText(promptText)
  }, [open, loaded])

  useEffect(() => {
    const box = list.current
    if (box) box.scrollTop = box.scrollHeight
  }, [view.messages.length, live?.count, open])

  const hide = () => {
    setOpen(false)
    opener.current?.focus?.()
  }

  const say = (next: View) =>
    setStatus(
      next.status === "person"
        ? mine
          ? "Una persona de la tienda sigue esto: te responde por WhatsApp."
          : "Una persona de la tienda tiene que ver esto y por aquí no puede responderte: sigue por WhatsApp."
        : next.status === "pending"
          ? "Tu mensaje llegó. Sofi todavía no responde."
          : "",
    )

  const deliver = async (draft: Draft, tries = 0) => {
    setBusy(true)
    setStatus("Enviando… Sofi puede tardar un momento.")
    try {
      const next = await post<View>(mine ? "/api/chat/private" : "/api/chat", {
        ...draft,
        productId: from,
      })
      setText((now) => (now.trim() === draft.text ? "" : now))
      if (stored()?.id === draft.id) keep(null)
      setView(next)
      say(next)
      window.dispatchEvent(
        new CustomEvent("gestoria:storefront:cart-refresh", { detail: { store: link } }),
      )
      const still = next.status === "pending"
      setWaiting(still ? draft : null)
      if (still && tries < RETRIES) {
        setTimeout(() => void deliver(draft, tries + 1), 5_000)
        return
      }
    } catch (error) {
      setStatus(
        error instanceof Error && error.name === "Rejected"
          ? `${error.message} Tu mensaje sigue aquí.`
          : "No pudimos confirmar el envío. Tu mensaje sigue aquí: vuelve a tocar Enviar.",
      )
    }
    setBusy(false)
  }

  const send = (event?: SyntheticEvent, said?: string) => {
    event?.preventDefault()
    const message = (said ?? text).trim()
    if (!message || busy) return
    const draft = stored()
    const next = draft?.text === message ? draft : { id: newId(), text: message }
    keep(next)
    if (said) setText(said)
    void deliver(next)
  }

  const follow = async () => {
    if (mine) {
      const digits = mine.whatsapp?.replace(/\D/g, "") ?? ""
      const greeting = mine.code
        ? `Hola, sigo con mi pedido ${mine.code}.`
        : "Hola, sigo con nuestra conversación."
      window.location.assign(`https://wa.me/${digits}?text=${encodeURIComponent(greeting)}`)
      return
    }
    if (request("whatsapp", { store: link })) return
    try {
      const { url } = await post<{ url: string }>("/api/chat/whatsapp", {})
      window.location.assign(url)
    } catch {
      const fallback = store.contact.find((c) => c.id === "whatsapp")?.href
      if (fallback) window.location.assign(fallback)
      else setStatus("No pudimos abrir WhatsApp. Vuelve a intentarlo.")
    }
  }

  const fallbackWa = store.contact.some((c) => c.id === "whatsapp")
  const canFollow = mine
    ? (mine.whatsapp?.replace(/\D/g, "").length ?? 0) >= 8
    : Boolean(view.whatsapp || fallbackWa)

  return (
    <aside
      className="vv vp sf-sofi"
      style={brandStyle(store.color)}
      aria-label={`Sofi, de ${store.name}`}
      hidden={!open}
    >
      <div className="sp">
        <header className="sp-cab">
          <button
            type="button"
            className="sp-x sp-back"
            onClick={hide}
            aria-label="Volver a la vitrina"
          >
            ‹ Vitrina
          </button>
          <SofiOrb size={54} mood={(live?.count ?? 0) > 0 ? "happy" : "attentive"} />
          <div>
            <b className="disp">Sofi</b>
            <small>de {store.name}</small>
          </div>
          <button
            type="button"
            className="sp-x fin sp-close"
            onClick={hide}
            aria-label="Cerrar a Sofi"
          >
            ›
          </button>
        </header>

        <p className="sp-nota">
          {mine ? "Tu misma conversación de WhatsApp" : `Responde con lo que dice ${store.name}`}
        </p>

        <div className="chat" ref={list} role="log" aria-live="polite">
          {view.messages.length === 0 ? (
            <div className="msg so">
              <Text
                text={`¡Hola! Soy Sofi, de ${store.name}. Si tienes una duda de talla, envío o pago, pregúntame.`}
              />
            </div>
          ) : (
            <>
              <span className="dia">Hoy</span>
              {view.messages.map((m, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: la conversación solo crece al final
                <div key={i} className={m.author === "customer" ? "msg me" : "msg so"}>
                  {/* Lo de Sofi y del equipo, con su formato (negrita, listas); lo de la clienta, tal cual. */}
                  {m.author === "customer" ? (
                    <Text text={m.text} />
                  ) : (
                    <FormattedText value={m.text} links className="space-y-1.5" />
                  )}
                </div>
              ))}
            </>
          )}

          {live && live.count > 0 && live.lines.length > 0 ? (
            <div className="tarj">
              <div className="cab">
                <b>Tu carrito, el mismo de la vitrina</b>
                <span className="vp-muted">
                  {live.count === 1 ? "1 par" : `${live.count} unidades`}
                </span>
              </div>
              {live.lines.map((line) => (
                <div key={line.variantId} className="vp-it">
                  {line.photo ? (
                    <img src={line.photo} alt="" />
                  ) : (
                    <span className="vp-it-ph">
                      <ShoppingBag className="size-5 opacity-30" aria-hidden="true" />
                    </span>
                  )}
                  <div>
                    <b>{line.productName}</b>
                    {line.variantName || line.quantity > 1 ? (
                      <p className="vp-muted">
                        {[line.variantName, line.quantity > 1 ? `${line.quantity} unidades` : null]
                          .filter(Boolean)
                          .join(" · ")}
                      </p>
                    ) : null}
                  </div>
                  {line.unitCents !== null ? (
                    <b>{money(line.unitCents * line.quantity, live.currency)}</b>
                  ) : null}
                </div>
              ))}
              {live.cartOpen ? (
                <div className="vp-row">
                  <span>{live.deliveryPending ? "Total sin el envío" : "Total con envío"}</span>
                  <b>{live.totalCents !== null ? money(live.totalCents, live.currency) : "—"}</b>
                </div>
              ) : (
                <button
                  type="button"
                  className="vp-btn"
                  onClick={() => {
                    if (window.innerWidth < 900) hide()
                    request("cart", { store: link })
                  }}
                >
                  Ir a pagar
                  {live.totalCents !== null
                    ? ` · ${money(live.totalCents, live.currency)}${live.deliveryPending ? " + envío" : ""}`
                    : ""}
                </button>
              )}
            </div>
          ) : null}
        </div>

        <footer className="sp-pie">
          {status ? (
            <p className="sp-status" role="status">
              {status}
            </p>
          ) : null}
          {waiting && !busy ? (
            <button
              type="button"
              className="vp-link"
              onClick={() => void deliver(waiting, RETRIES)}
            >
              Pedir la respuesta otra vez
            </button>
          ) : null}
          {!mine ? (
            <div className="chips2">
              {SUGGESTIONS.map((s) => (
                <button key={s} type="button" disabled={busy} onClick={() => send(undefined, s)}>
                  {s}
                </button>
              ))}
            </div>
          ) : null}
          <form className="escribe" onSubmit={send}>
            <input
              id="sofi-q"
              ref={input}
              maxLength={1000}
              value={text}
              placeholder="Escríbele a Sofi"
              aria-label="Escríbele a Sofi"
              autoComplete="off"
              onChange={(e) => {
                const now = e.target.value
                setText(now)
                const draft = stored()
                if (draft?.text !== now.trim())
                  keep(now.trim() ? { id: newId(), text: now.trim() } : null)
              }}
            />
            <button type="submit" disabled={busy} aria-label="Enviar">
              <svg
                width="20"
                height="20"
                viewBox="0 0 24 24"
                fill="currentColor"
                aria-hidden="true"
              >
                <path d="M3 20.5 22 12 3 3.5v6.6L15 12 3 13.9z" />
              </svg>
            </button>
          </form>
          {canFollow ? (
            <button type="button" className="wsp" onClick={() => void follow()}>
              <VpWhatsAppIcon />
              Seguir por WhatsApp
            </button>
          ) : null}
        </footer>
      </div>
    </aside>
  )
}
