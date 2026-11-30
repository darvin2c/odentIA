import { brandStyle, SofiMini } from "@gestoria/app/storefront/frames"
import type { Showcase } from "@gestoria/app/storefront/lib"
import { ChevronLeft, SendHorizontal, ShoppingBag, X } from "lucide-react"
import { type FormEvent, useEffect, useRef, useState } from "react"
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
/** La conversación de WhatsApp de este navegador, si canjeó el enlace personal de Sofi. */
interface Private {
  private: true
  code: string | null
  whatsapp: string | null
  messages: Message[]
}

const SUGGESTIONS = ["¿Qué talla me queda?", "¿Cuánto cuesta el envío?", "¿Cómo pago?"]
const DRAFT_KEY = "gestoria_sofi_draft"
/** Cuántas veces vuelve a pedir la respuesta sola, cada 5 segundos, antes de ofrecer el botón. */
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

/** El texto tal cual; solo las direcciones https se vuelven enlaces. */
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
 * Sofi dentro de la tienda (tablero 16): en el celular ocupa la pantalla entera; en la
 * computadora, un panel a toda la altura que corre la tienda sin taparla. Atiende el pedido de
 * chat de la portada y del producto (`lib/events.ts`). Conversa con la misma Sofi de siempre:
 * sin cuenta, la conversación es de este navegador y su carrito; con el enlace personal de Sofi,
 * es su misma conversación de WhatsApp. Nunca reconoce a nadie por su teléfono.
 */
export function SofiPanel({ store }: { store: Showcase["store"] }) {
  const link = store.link ?? ""
  const { cart } = useStorefront(link)
  const [open, setOpen] = useState(false)
  const [from, setFrom] = useState<string | null>(null)
  const [mine, setMine] = useState<Private | null>(null)
  const [view, setView] = useState<View>({ status: "ready", messages: [] })
  const [text, setText] = useState("")
  const [status, setStatus] = useState("")
  const [busy, setBusy] = useState(false)
  const [waiting, setWaiting] = useState<Draft | null>(null)
  const [loaded, setLoaded] = useState(false)
  const list = useRef<HTMLOListElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const opener = useRef<HTMLElement | null>(null)
  /** Si estaba abierta: la tienda cambia de desplazamiento solo al abrir o cerrar. */
  const shown = useRef(false)
  const when = new Intl.DateTimeFormat("es-PE", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  })

  useEffect(() => {
    const asked = (event: Event) => {
      const detail = (event as CustomEvent<ChatDetail>).detail
      if (detail?.store !== link) return
      // Quien lo atiende lo dice, para que la página no avise que no hay chat.
      event.preventDefault()
      opener.current = document.activeElement as HTMLElement | null
      setFrom(detail.productId)
      setOpen(true)
    }
    window.addEventListener(EVENTS.chat, asked)
    return () => window.removeEventListener(EVENTS.chat, asked)
  }, [link])

  // La tienda se corre (computadora) o queda detrás (celular) mientras Sofi está abierta.
  useEffect(() => {
    // En la computadora la tienda se desplaza en su propio espacio, a la izquierda del panel: así
    // no quedan dos barras de desplazamiento juntas. Se conserva dónde estaba mirando.
    const body = document.body
    const changed = shown.current !== open
    shown.current = open
    const wide = changed && window.matchMedia("(min-width: 1024px)").matches
    const at = wide ? (open ? window.scrollY : body.scrollTop) : 0
    document.documentElement.classList.toggle("sofi-open", open)
    if (wide) {
      if (open) body.scrollTop = at
      else window.scrollTo(0, at)
    }
    if (!open) return
    setText((now) => now || stored()?.text || "")
    requestAnimationFrame(() => input.current?.focus())
    const close = (event: KeyboardEvent) => {
      if (event.key === "Escape") hide()
    }
    window.addEventListener("keydown", close)
    return () => window.removeEventListener("keydown", close)
  }, [open])

  // Al abrir por primera vez: su conversación de WhatsApp si la tiene; si no, la de la web.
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
        setStatus(
          (error instanceof Error && error.message) || "No pudimos cargar tu conversación.",
        )
      }
    })()
  }, [open, loaded])

  useEffect(() => {
    const box = list.current
    if (box) box.scrollTop = box.scrollHeight
  }, [view.messages.length, open])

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

  /** Envía (o vuelve a pedir la respuesta de) un mensaje con su mismo id: nunca se duplica. */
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
      const still = next.status === "pending"
      setWaiting(still ? draft : null)
      if (still && tries < RETRIES) {
        setTimeout(() => void deliver(draft, tries + 1), 5_000)
        return
      }
    } catch (error) {
      // Solo lo que dijo el servidor; un corte de red no dice si llegó.
      setStatus(
        error instanceof Error && error.name === "Rejected"
          ? `${error.message} Tu mensaje sigue aquí.`
          : "No pudimos confirmar el envío. Tu mensaje sigue aquí: vuelve a tocar Enviar.",
      )
    }
    setBusy(false)
  }

  const send = (event?: FormEvent, said?: string) => {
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
    try {
      const { url } = await post<{ url: string }>("/api/chat/whatsapp", {})
      window.location.assign(url)
    } catch {
      setStatus("No pudimos abrir WhatsApp. Vuelve a intentarlo.")
    }
  }
  const canFollow = mine ? (mine.whatsapp?.replace(/\D/g, "").length ?? 0) >= 8 : view.whatsapp

  return (
    <aside
      className="vv sf-sofi"
      style={brandStyle(store.color)}
      aria-label={`Sofi, de ${store.name}`}
      hidden={!open}
    >
      <header className="sp-head">
        <button type="button" className="sp-back" onClick={hide} aria-label="Volver a la tienda">
          <ChevronLeft className="size-5" aria-hidden />
          <span>Tienda</span>
        </button>
        <SofiMini size={46} />
        <div className="grow">
          <b>Sofi</b>
          <small>de {store.name}</small>
        </div>
        <button type="button" className="sp-close" onClick={hide} aria-label="Cerrar a Sofi">
          <X className="size-5" aria-hidden />
        </button>
      </header>
      {mine ? <p className="sp-note">Tu misma conversación de WhatsApp</p> : null}

      <ol className="sp-chat" ref={list} aria-live="polite">
        {view.messages.length === 0 ? (
          <li className="so">
            <Text
              text={`¡Hola! Soy Sofi, de ${store.name}. Si tienes una duda de talla, envío o pago, pregúntame.`}
            />
          </li>
        ) : (
          view.messages.map((m, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: la conversación solo crece al final
            <li key={i} className={m.author === "customer" ? "me" : "so"}>
              <Text text={m.text} />
              <small>
                {m.author === "customer" ? "Tú" : m.author === "sofi" ? "Sofi" : store.name} ·{" "}
                {when.format(new Date(m.at))}
              </small>
            </li>
          ))
        )}
      </ol>

      <footer className="sp-foot">
        <p className="sp-status" role="status">
          {status}
        </p>
        {waiting && !busy ? (
          <button type="button" className="sp-link" onClick={() => void deliver(waiting, RETRIES)}>
            Pedir la respuesta otra vez
          </button>
        ) : null}
        {view.messages.length === 0 && !mine ? (
          <div className="sp-chips">
            {SUGGESTIONS.map((s) => (
              <button key={s} type="button" disabled={busy} onClick={() => send(undefined, s)}>
                {s}
              </button>
            ))}
          </div>
        ) : null}
        <form className="sp-write" onSubmit={send}>
          <label htmlFor="sofi-text" className="sr-only">
            Escríbele a Sofi
          </label>
          <textarea
            id="sofi-text"
            ref={input}
            rows={1}
            maxLength={1000}
            value={text}
            placeholder="Escríbele a Sofi"
            onChange={(e) => {
              const now = e.target.value
              setText(now)
              const draft = stored()
              // El mismo texto conserva su id; si cambia, es otro mensaje.
              if (draft?.text !== now.trim())
                keep(now.trim() ? { id: newId(), text: now.trim() } : null)
            }}
            onKeyDown={(e) => {
              if (e.key !== "Enter" || e.shiftKey || e.nativeEvent.isComposing) return
              e.preventDefault()
              send()
            }}
          />
          <button type="submit" disabled={busy || !text.trim()} aria-label="Enviar">
            <SendHorizontal className="size-5" aria-hidden />
          </button>
        </form>
        <div className="sp-actions">
          {cart.count ? (
            <button
              type="button"
              className="sp-link"
              onClick={() => request("cart", { store: link })}
            >
              <ShoppingBag className="size-4" aria-hidden />
              Ver mi carrito ({cart.count})
            </button>
          ) : null}
          {canFollow ? (
            <button type="button" className="sp-link wa" onClick={() => void follow()}>
              Seguir por WhatsApp
            </button>
          ) : null}
        </div>
      </footer>
    </aside>
  )
}
