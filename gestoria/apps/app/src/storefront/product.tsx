// Solo la lectura del teléfono: la web pública no carga el resto de las piezas comunes.

import { cn } from "@shared/ui/lib/utils"
import { internationalText } from "@shared/ui-patterns/src/phone/phone.ts"
import { Check, Play, ShoppingBag } from "lucide-react"
import {
  type FormEvent,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { money } from "../lib/store"
import {
  benefitsOf,
  bubble,
  buyingLines,
  type Choice,
  clock,
  colorSoldOut,
  type DescriptionBlock,
  type DescriptionSpan,
  initials,
  mediaFor,
  needsSize,
  photoColorNotice,
  promotionFor,
  type Showcase,
  shownPrice,
  soldOutOf,
  storeFooterInfo,
  storeFreeFrom,
  storeTagline,
  swatch,
  tierFor,
  tint,
  variantOf,
} from "../lib/storefront"
import { FlashNote } from "./flash"
import { FormattedText } from "./formatted"
import { brandStyle, type SofiMood } from "./frames"
import { CustomerReturns } from "./returns"
import { SofiOrb } from "./sofi-orb"

export interface ProductPageProps {
  page: Showcase
  choice: Choice
  onChoose: (choice: Choice) => void
  /** «Agregar al carrito» con la variante y la cantidad elegidas. */
  onWant?: (variantId: string, quantity?: number) => void
  /** El carrito: cuántos lleva y el total; sin nada, la barra invita a preguntarle a Sofi. */
  cart?: {
    count: number
    totalCents: number | null
    free?: FreeNote | null
    /** El total todavía no lleva el envío. */
    deliveryPending?: boolean
  }
  /** Lo acordado o separado que vence (se muestra en la barra con su reloj). */
  deal?: { label: string; expiresAt: string } | null
  /** El pedido ya pagado: la barra lo sigue. */
  order?: { number: string } | null
  onOpenCart?: () => void
  onOpenOrder?: () => void
  /** Abrir el chat con Sofi. */
  onChat?: () => void
  /**
   * «Avísame cuando vuelva»: abre el chat con Sofi con este mensaje listo (ella anota el aviso).
   * Sin esto, abre el chat sin mensaje.
   */
  onRestock?: (prompt: string) => void
  /** Abrir WhatsApp con lo que lleva (un toque, sin ventana de por medio). */
  onWhatsApp?: () => void
  /** Buscar desde la cabecera en computadora. */
  searchQuery?: string
  onSearch?: (query: string) => void
  categories?: string[]
  /** Las hojas dentro del celular (en «Probar como clienta» o en la web pública). */
  sheets?: ReactNode
  homeHref?: string
  onGoHome?: () => void
  productHref?: (slugOrId: string) => string
  categoryHref?: (category: string) => string
  onSelectCategory?: (category: string) => void
  /** En la web pública la página ocupa toda la ventana y pasa a computadora desde 900 px. */
  flow?: boolean
}

export function VpWhatsAppIcon({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 2a10 10 0 0 0-8.6 15.1L2 22l5.1-1.3A10 10 0 1 0 12 2zm0 1.8a8.2 8.2 0 1 1-4.2 15.3l-.3-.2-3 .8.8-2.9-.2-.3A8.2 8.2 0 0 1 12 3.8zM8.5 7.3c-.2 0-.5.1-.7.4-.3.3-1 1-1 2.3s1 2.7 1.2 2.9c.1.2 2 3.1 4.9 4.2 2.4.9 2.9.7 3.4.7.5-.1 1.7-.7 1.9-1.4.2-.6.2-1.2.2-1.3-.1-.1-.3-.2-.6-.4l-1.9-.9c-.3-.1-.5-.1-.7.2l-.9 1.1c-.2.2-.3.2-.6.1-.3-.2-1.2-.5-2.3-1.4-.9-.8-1.4-1.7-1.6-2-.2-.3 0-.5.1-.6l.4-.5.3-.5c.1-.2 0-.4 0-.5L9.6 7.7c-.2-.4-.4-.4-.6-.4h-.5z" />
    </svg>
  )
}

export function VpCartIcon() {
  return (
    <svg
      width="22"
      height="22"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="9" cy="20" r="1.4" />
      <circle cx="18" cy="20" r="1.4" />
      <path d="M2 3h3l2.6 12.4a2 2 0 0 0 2 1.6h7.8a2 2 0 0 0 2-1.6L21 7H6" />
    </svg>
  )
}

export function VpSearchIcon() {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.2"
      strokeLinecap="round"
      aria-hidden="true"
    >
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.8-3.8" />
    </svg>
  )
}

const spansOf = (list: DescriptionSpan[]) =>
  list.map((span, i) => {
    const text = span.italic ? <em>{span.text}</em> : span.text
    // biome-ignore lint/suspicious/noArrayIndexKey: los tramos no cambian de lugar
    return span.bold ? <b key={i}>{text}</b> : <span key={i}>{text}</span>
  })

/**
 * La descripción con su negrita, cursiva y lista. Llega en bloques de texto (`description.ts` del
 * servidor): React los pinta como texto, así que nada de lo escrito se ejecuta como HTML.
 */
export function VpDescription({ blocks }: { blocks: DescriptionBlock[] }) {
  return (
    <div className="vp-muted desc">
      {blocks.map((block, i) =>
        block.type === "paragraph" ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: los bloques no cambian de lugar
          <p key={i} style={{ whiteSpace: "pre-line" }}>
            {spansOf(block.spans)}
          </p>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: los bloques no cambian de lugar
          <ul key={i}>
            {block.items.map((item, j) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: los puntos no cambian de lugar
              <li key={j}>{spansOf(item)}</li>
            ))}
          </ul>
        ),
      )}
    </div>
  )
}

/**
 * La misma descripción para el panel (vista previa de «Nuevo producto»), fuera de la vitrina: sin
 * las clases `vp`, con las de Tailwind.
 */
export function Description({
  blocks,
  className,
  style,
}: {
  blocks: DescriptionBlock[]
  className?: string
  style?: React.CSSProperties
}) {
  return (
    <div className={cn("flex flex-col gap-2", className)} style={style}>
      {blocks.map((block, i) =>
        block.type === "paragraph" ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: los bloques no cambian de lugar
          <p key={i} style={{ whiteSpace: "pre-line" }}>
            {spansOf(block.spans)}
          </p>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: los bloques no cambian de lugar
          <ul key={i} style={{ listStyle: "disc", paddingLeft: 20 }}>
            {block.items.map((item, j) => (
              // biome-ignore lint/suspicious/noArrayIndexKey: los puntos no cambian de lugar
              <li key={j}>{spansOf(item)}</li>
            ))}
          </ul>
        ),
      )}
    </div>
  )
}

/**
 * Lo que la tienda escribió, en secciones que se abren (tablero 07): «Detalles» entra abierta,
 * «Cuidados» y «Garantía y cambios» cerradas, igual en todas las tiendas. Solo sale la sección que
 * tiene algo: nunca un título sin contenido.
 */
export function VpSections({
  details,
  care,
  warranty,
  returnLine,
  policyLinks = false,
}: {
  details: { label: string; value: string }[]
  care: string[]
  warranty: string | null
  returnLine: string | null
  /** En la tienda en línea, con la política hecha: lleva a las páginas «Garantía» y «Cambios y devoluciones». */
  policyLinks?: boolean
}) {
  if (!details.length && !care.length && !warranty && !returnLine) return null
  return (
    <div className="vp-sections">
      {details.length ? (
        <details open>
          <summary>Detalles</summary>
          <ul className="datos-e">
            {details.map((f) => (
              <li key={f.label}>
                <b>{f.label}:</b> {f.value}
              </li>
            ))}
          </ul>
        </details>
      ) : null}
      {care.length ? (
        <details>
          <summary>Cuidados</summary>
          <ul className="puntos">
            {care.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </details>
      ) : null}
      {warranty || returnLine ? (
        <details>
          <summary>Garantía y cambios</summary>
          <div className="vp-col" style={{ gap: 6 }}>
            {warranty ? <p>{warranty}</p> : null}
            {returnLine ? <p>{returnLine}</p> : null}
            {policyLinks ? (
              <p>
                <a href="/warranty" className="font-semibold underline underline-offset-2">
                  Ver la garantía
                </a>
                {" · "}
                <a href="/returns" className="font-semibold underline underline-offset-2">
                  Ver cambios y devoluciones
                </a>
              </p>
            ) : null}
          </div>
        </details>
      ) : null}
    </div>
  )
}

/** «Guía de tallas»: una tabla de verdad, que no se sale de la pantalla, con la talla elegida. */
export function VpSizeGuide({
  guide,
  chosen,
  columnLabel,
}: {
  guide: NonNullable<Showcase["product"]["sections"]["sizeGuide"]>
  chosen: string | null
  columnLabel: string
}) {
  const num = (n: number | null, unit: string | null) =>
    n === null ? "—" : `${String(n).replace(".", ",")}${unit ? ` ${unit}` : ""}`
  return (
    <div className="vp-guia">
      {/* Una fila por talla: con muchas tallas crece hacia abajo y nunca se corta de lado. */}
      <table>
        <thead>
          <tr>
            <th scope="col">{columnLabel}</th>
            {guide.rows.map((row) => (
              <th key={row.label} scope="col">
                {row.label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {guide.sizes.map((size, i) => (
            <tr key={size} className={cn(size === chosen && "on")}>
              <th scope="row">{size}</th>
              {guide.rows.map((row) => (
                <td key={row.label}>{num(row.values[i] ?? null, row.unit)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function VpSofiBubble({
  children,
  mood = "attentive",
  hop = false,
}: {
  children: ReactNode
  mood?: SofiMood
  /** Salta una vez al aparecer (cuando tiene algo bueno que contar). */
  hop?: boolean
}) {
  return (
    <div className={hop ? "globo hop1" : "globo"}>
      <SofiOrb size={46} mood={mood} />
      <div className="bub">
        <small>Sofi</small>
        {children}
      </div>
    </div>
  )
}

/**
 * Lo que se dice del envío gratis: «te faltan» (o «es gratis») solo con un lugar elegido que
 * cuenta; antes de elegirlo, «gratis desde» sin prometerlo (la tienda decide qué zonas cuentan).
 */
export type FreeNote =
  | { kind: "missing"; missingCents: number; ratio: number }
  | { kind: "from"; fromCents: number }

export function VpFreeBar({ currency, note }: { currency: string; note: FreeNote }) {
  if (note.kind === "from")
    return (
      <div className="gratis">
        <span>
          <b>Envío gratis</b> desde {money(note.fromCents, currency)} en las zonas que cuentan
        </span>
      </div>
    )
  if (note.missingCents <= 0) return <div className="gratis ok">✓ Tu envío es gratis</div>
  return (
    <div className="gratis">
      <span>
        Te faltan <b>{money(note.missingCents, currency)}</b> para el <b>envío gratis</b>
      </span>
      <i aria-hidden="true">
        <b style={{ width: `${Math.max(4, Math.min(100, Math.round(note.ratio * 100)))}%` }} />
      </i>
    </div>
  )
}

export function VpSheet({
  title,
  onClose,
  children,
}: {
  title: string
  onClose: () => void
  children: ReactNode
}) {
  const closer = useRef<HTMLButtonElement>(null)
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null
    closer.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation()
        onClose()
      }
    }
    window.addEventListener("keydown", onKey)
    return () => {
      window.removeEventListener("keydown", onKey)
      before?.focus?.()
    }
  }, [onClose])
  return (
    <div
      className="vp-scrim"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="vp-sheet" role="dialog" aria-modal="true" aria-label={title}>
        <div className="cab">
          <h2>{title}</h2>
          <button ref={closer} type="button" className="vp-x" aria-label="Cerrar" onClick={onClose}>
            ×
          </button>
        </div>
        {children}
      </div>
    </div>
  )
}

export interface VpHeaderProps {
  store: Showcase["store"]
  subtitle?: string
  longSubtitle?: boolean
  categories?: string[]
  activeCategory?: string | null
  homeActive?: boolean
  homeHref?: string
  onGoHome?: () => void
  categoryHref?: (category: string) => string
  onSelectCategory?: (category: string) => void
  searchQuery?: string
  searchPlaceholder?: string
  onSearch?: (query: string) => void
  sofiContext?: string
  sofiMood?: SofiMood
  onChat?: () => void
  cartCount?: number
  cartTotalCents?: number | null
  onOpenCart?: () => void
}

export function VpHeader({
  store,
  subtitle,
  longSubtitle,
  categories = [],
  activeCategory,
  homeActive,
  homeHref,
  onGoHome,
  categoryHref,
  onSelectCategory,
  searchQuery = "",
  searchPlaceholder,
  onSearch,
  sofiContext = "Te ayudo a elegir",
  sofiMood = "attentive",
  onChat,
  cartCount = 0,
  cartTotalCents = null,
  onOpenCart,
}: VpHeaderProps) {
  const sub = subtitle ?? storeTagline(store)
  const placeholder =
    searchPlaceholder ??
    (categories.length >= 2
      ? `Busca ${categories[0]!.toLowerCase()}, ${categories[1]!.toLowerCase()}…`
      : "Buscar en la tienda…")
  const handleHome = (e: MouseEvent) => {
    if (!onGoHome) return
    if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
    e.preventDefault()
    onGoHome()
  }
  const brandInner = (
    <>
      <span className="vp-logo" aria-hidden="true">
        {store.logo ? <img src={store.logo} alt="" /> : initials(store.name)}
      </span>
      <span>
        <b className="disp">{store.name}</b>
        {sub ? <small className={cn("hd-sub2", longSubtitle && "larga")}>{sub}</small> : null}
      </span>
    </>
  )
  return (
    <header className="vp-hd">
      {homeHref ? (
        <a
          href={homeHref}
          className="marca"
          aria-label={`${store.name}, ir al inicio`}
          onClick={handleHome}
        >
          {brandInner}
        </a>
      ) : (
        <button
          type="button"
          className="marca"
          aria-label={`${store.name}, ir al inicio`}
          onClick={onGoHome}
        >
          {brandInner}
        </button>
      )}
      {categories.length > 0 ? (
        <nav className="vp-nav" aria-label="Categorías">
          {homeHref ? (
            <a
              href={homeHref}
              className={cn(homeActive && !activeCategory && "on")}
              onClick={handleHome}
            >
              Inicio
            </a>
          ) : (
            <button
              type="button"
              className={cn(homeActive && !activeCategory && "on")}
              onClick={onGoHome}
            >
              Inicio
            </button>
          )}
          {categories.slice(0, 6).map((c) => {
            const on =
              Boolean(activeCategory) &&
              activeCategory!.localeCompare(c, "es", { sensitivity: "base" }) === 0
            if (categoryHref) {
              return (
                <a
                  key={c}
                  href={categoryHref(c)}
                  className={cn(on && "on")}
                  onClick={(e) => {
                    if (!onSelectCategory) return
                    if (e.button || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return
                    e.preventDefault()
                    onSelectCategory(c)
                  }}
                >
                  {c}
                </a>
              )
            }
            return (
              <button
                key={c}
                type="button"
                className={cn(on && "on")}
                onClick={() => onSelectCategory?.(c)}
              >
                {c}
              </button>
            )
          })}
        </nav>
      ) : null}
      {onSearch ? (
        <form
          className="busca"
          action={homeHref ?? "/"}
          method="get"
          onSubmit={(e: FormEvent) => e.preventDefault()}
        >
          <VpSearchIcon />
          <input
            type="search"
            name="q"
            value={searchQuery}
            maxLength={80}
            placeholder={placeholder}
            aria-label="Buscar en la tienda"
            autoComplete="off"
            onChange={(e) => onSearch(e.target.value)}
          />
        </form>
      ) : (
        <span style={{ flex: 1 }} />
      )}
      {onChat ? (
        <button
          type="button"
          className="sofi-cab salta"
          aria-label={`Pregúntale a Sofi. ${sofiContext}`}
          onClick={onChat}
        >
          <SofiOrb size={36} mood={sofiMood} />
          <span>
            <b>Sofi</b>
            <small>{sofiContext}</small>
          </span>
        </button>
      ) : null}
      <button
        type="button"
        className="carrito"
        aria-label={
          cartCount
            ? `Tu carrito, ${cartCount} ${cartCount === 1 ? "producto" : "productos"}`
            : "Ver carrito"
        }
        onClick={onOpenCart}
      >
        <VpCartIcon />
        <span className="c-t">
          {cartCount && cartTotalCents != null ? money(cartTotalCents, store.currency) : "Carrito"}
        </span>
        {cartCount > 0 ? <i>{cartCount}</i> : null}
      </button>
    </header>
  )
}

export function VpFooter({
  store,
  onWhatsApp,
  policyLinks = Boolean(onWhatsApp),
}: {
  store: Showcase["store"]
  onWhatsApp?: () => void
  /** Enlaces a «Cambios y devoluciones» y «Garantía»: solo donde esas páginas existen (la tienda en línea). */
  policyLinks?: boolean
}) {
  const whatsappLink = store.contact.find((c) => c.id === "whatsapp")
  return (
    <footer className="pie-t">
      {onWhatsApp ? (
        <button type="button" className="wsp" onClick={onWhatsApp}>
          <VpWhatsAppIcon />
          Escríbenos por WhatsApp
        </button>
      ) : whatsappLink ? (
        <a className="wsp" href={whatsappLink.href} target="_blank" rel="noopener noreferrer">
          <VpWhatsAppIcon />
          Escríbenos por WhatsApp
        </a>
      ) : null}
      {policyLinks && store.returns ? (
        <span className="font-semibold">
          <a href="/returns" className="underline">
            Cambios y devoluciones
          </a>
          {" · "}
          <a href="/warranty" className="underline">
            Garantía
          </a>
        </span>
      ) : null}
      <span>{storeFooterInfo(store)}</span>
      <span>Hecho con gestorIA</span>
    </footer>
  )
}

/** Cómo escribirle o encontrar a la tienda (Datos de la tienda); nada si no puso nada. */
export function Contact({ store }: { store: Showcase["store"] }) {
  if (store.contact.length === 0) return null
  return (
    <ul aria-label={`Escríbele a ${store.name}`} className="contact">
      {store.contact.map((link) => (
        <li key={link.id}>
          <a href={link.href} target="_blank" rel="noopener noreferrer">
            {link.id === "whatsapp"
              ? `WhatsApp ${internationalText(link.label.replace("WhatsApp ", ""))}`
              : link.label}
          </a>
        </li>
      ))}
    </ul>
  )
}

const REDUCED = "(prefers-reduced-motion: reduce)"
const watchMotion = (changed: () => void) => {
  const media = window.matchMedia(REDUCED)
  media.addEventListener("change", changed)
  return () => media.removeEventListener("change", changed)
}
const useStill = () =>
  useSyncExternalStore(
    watchMotion,
    () => window.matchMedia(REDUCED).matches,
    () => true,
  )

function Clip({ src, poster, controls }: { src: string; poster: string; controls?: boolean }) {
  const still = useStill()
  const video = useRef<HTMLVideoElement>(null)
  useEffect(() => {
    if (!still) video.current?.play()?.catch(() => {})
  }, [still])
  return (
    <video
      ref={video}
      src={src}
      poster={poster}
      muted
      loop
      playsInline
      autoPlay={!still}
      controls={controls || still}
      aria-label="Video del producto"
    />
  )
}

const fmtTime = (ms: number) => {
  const s = Math.round(ms / 1000)
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`
}

/** Opciones de color, talla y cantidad reutilizadas en la ficha y en las hojas «Lo quiero» y «Cambiar». */
export function VpProductOptions({
  page,
  choice,
  quantity,
  onChoose,
  onQuantity,
  onChat,
  onGuide,
  sizesRef,
}: {
  page: Showcase
  choice: Choice
  quantity: number
  onChoose: (choice: Choice) => void
  onQuantity: (next: number) => void
  onChat?: () => void
  /** Abre la hoja «Guía de tallas». */
  onGuide?: () => void
  sizesRef?: React.RefObject<HTMLDivElement | null>
}) {
  const { product } = page
  const chosen = variantOf(page, choice)
  const soldOut = soldOutOf(page, choice)
  const colLabel = product.columnLabel ?? "Talla"
  return (
    <div className="opc">
      {product.colors.length > 0 ? (
        <>
          <p className="t">
            {product.rowLabel}: {choice.color}
          </p>
          <div className="chips2" role="radiogroup" aria-label={product.rowLabel}>
            {product.colors.map((c) => {
              const on = c.value === choice.color
              // Agotado no es desactivado: se puede elegir para pedir el aviso.
              const out = colorSoldOut(page, c.value)
              return (
                <button
                  key={c.value}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  className={cn(on && "on", out && "agotado")}
                  onClick={() => onChoose({ ...choice, color: c.value })}
                >
                  <span
                    className="pt"
                    style={{ background: swatch(c.hex, c.hex2) }}
                    aria-hidden="true"
                  />
                  {c.value}
                  {out ? " · agotado" : ""}
                </button>
              )
            })}
          </div>
        </>
      ) : null}

      {needsSize(page) ? (
        <>
          <p className="t con-guia">
            {colLabel}
            {product.sections.sizeGuide && onGuide ? (
              <button type="button" className="vp-link en" onClick={onGuide}>
                Guía de tallas
              </button>
            ) : null}
          </p>
          <div className="tallas" ref={sizesRef} role="group" aria-label={colLabel}>
            {product.sizes.map((size) => {
              const variant = variantOf(page, { color: choice.color, size })
              const out = !variant?.available
              const on = choice.size === size
              return (
                <button
                  key={size}
                  type="button"
                  disabled={out}
                  className={cn(on && "on")}
                  aria-pressed={on}
                  aria-label={`${colLabel} ${size}${out ? ", agotada" : ""}`}
                  onClick={() => onChoose({ ...choice, size })}
                >
                  {size}
                </button>
              )
            })}
          </div>
          {product.sections.fit ? <p className="calce">{product.sections.fit}</p> : null}
          {chosen?.available ? (
            <p className={cn("quedan", chosen.left ? "pocas" : undefined)}>
              {chosen.left
                ? `${chosen.left === 1 ? "Queda 1" : `Quedan ${chosen.left}`} en ${colLabel.toLowerCase()} ${choice.size}`
                : `Hay en ${colLabel.toLowerCase()} ${choice.size}`}
            </p>
          ) : soldOut ? (
            // Todo el color agotado: no se pide talla, se dice y se ofrece el aviso.
            <p className="vp-muted">{soldOut.label}.</p>
          ) : (
            <p className="vp-muted">
              Elige tu {colLabel.toLowerCase()}.{" "}
              {onChat ? (
                <button type="button" className="vp-link en" onClick={onChat}>
                  ¿No sabes cuál? Pregúntale a Sofi
                </button>
              ) : null}
            </p>
          )}
        </>
      ) : null}

      <div className="cab">
        <p className="t">Cantidad</p>
        <div className="cant" role="group" aria-label="Cantidad">
          <button
            type="button"
            disabled={quantity <= 1}
            aria-label="Quitar uno"
            onClick={() => onQuantity(Math.max(1, quantity - 1))}
          >
            −
          </button>
          <b>{quantity}</b>
          <button
            type="button"
            disabled={quantity >= 20}
            aria-label="Agregar uno"
            onClick={() => onQuantity(Math.min(20, quantity + 1))}
          >
            +
          </button>
        </div>
      </div>
    </div>
  )
}

function useNow(active: boolean) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (!active) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [active])
  return now
}

function defaultProductFaqs(page: Showcase): { question: string; answer: string }[] {
  const { product, store } = page
  const list = [...product.answers]
  const m = (c: number) => money(c, store.currency)
  if (!list.some((q) => /pago|pagar/i.test(q.question)) && store.payments.length) {
    list.push({
      question: "¿Cómo pago?",
      answer: `Puedes pagar con ${store.payments.join(", ")}.`,
    })
  }
  if (!list.some((q) => /llega|env[ií]o|entrega/i.test(q.question)) && store.deliveries.length) {
    const lines = store.deliveries
      .slice(0, 2)
      .map(
        (d) =>
          `${d.name}${d.eta ? `: ${d.eta}` : ""}${d.freeFromCents ? ` (gratis desde ${m(d.freeFromCents)})` : ""}`,
      )
    list.push({
      question: "¿Cuándo llega?",
      answer: `${lines.join(". ")}.`,
    })
  }
  // Los cambios ya no son una pregunta: se unen a «Garantía y cambios» (tablero 07).
  return list.slice(0, 4)
}

function ProductSurface(props: ProductPageProps & { forceWeb?: boolean }) {
  const {
    page,
    choice,
    onChoose,
    cart,
    deal,
    order,
    homeHref,
    productHref,
    categoryHref,
    onChat,
    onOpenCart,
    onOpenOrder,
    onWhatsApp,
  } = props
  const { product, store } = page
  const now = useNow(Boolean(deal))
  const [quantity, setQuantity] = useState(1)
  const [selectedMedia, setSelectedMedia] = useState(0)
  const [guide, setGuide] = useState(false)
  const sizesRef = useRef<HTMLDivElement>(null)

  // Al cambiar de color o de producto vuelve a la primera foto.
  // biome-ignore lint/correctness/useExhaustiveDependencies: reinicia al cambiar color o producto
  useEffect(() => {
    setSelectedMedia(0)
  }, [product.id, choice.color])

  const { photos, videos } = mediaFor(page, choice.color)
  const mediaItems = [
    ...photos.slice(0, 1).map((p) => ({
      id: p.id,
      thumb: p.thumbnail,
      big: p.storefront,
      video: false,
      durationMs: 0,
    })),
    ...videos.slice(0, 1).map((v) => ({
      id: v.id,
      thumb: v.poster,
      big: v.video,
      video: true,
      durationMs: v.durationMs,
    })),
    ...photos.slice(1).map((p) => ({
      id: p.id,
      thumb: p.thumbnail,
      big: p.storefront,
      video: false,
      durationMs: 0,
    })),
  ]
  const current = mediaItems[selectedMedia] ?? mediaItems[0]
  const colorObj = product.colors.find((c) => c.value === choice.color)
  const promoFor = promotionFor(page, choice)
  const promo = promoFor && !promoFor.sizes ? promoFor.promotion : null
  const shown = shownPrice(page, choice)
  const picked = variantOf(page, choice)
  const readyToAdd = Boolean(picked?.available)
  const tier = tierFor(page, choice)
  const count = cart?.count ?? 0
  const m = (c: number) => money(c, store.currency)
  const colLabel = (product.columnLabel ?? "talla").toLowerCase()
  const asksSize = needsSize(page)
  const soldOut = soldOutOf(page, choice)
  const canNotify = Boolean(props.onRestock ?? onChat)
  // La foto que se ve no es del color elegido: se dice sobre la foto (no se esconde la de otro color).
  const shownPhoto = current && !current.video ? photos.find((p) => p.id === current.id) : undefined
  const photoNotice = photoColorNotice(page, shownPhoto, choice.color)

  /** «Avísame cuando vuelva»: abre el chat con el mensaje listo; Sofi anota el aviso. */
  const notify = () => {
    if (!soldOut) return
    if (props.onRestock) props.onRestock(soldOut.prompt)
    else onChat?.()
  }
  // Sin tallas nunca se pide talla; con tallas y ninguna elegida, sí.
  const mainLabel = soldOut
    ? canNotify
      ? "Avísame cuando vuelva"
      : "Agotado por ahora"
    : asksSize && !choice.size
      ? `Elige tu ${colLabel}`
      : "No disponible por ahora"
  const mainClass = cn("vp-btn", soldOut ? "line" : !readyToAdd && "floja")

  const triggerAdd = () => {
    const v = variantOf(page, choice)
    if (!v || !v.available) {
      const box = sizesRef.current
      if (box) {
        box.scrollIntoView({ behavior: "smooth", block: "center" })
        box.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus()
      }
      return
    }
    props.onWant?.(v.id, quantity)
  }
  const mainAction = soldOut ? notify : triggerAdd

  const said = bubble(page, choice)
  // Feliz al elegir su talla o al agregar (como en el prototipo); si no, atenta.
  const mood: SofiMood = choice.size || count > 0 ? "happy" : "attentive"
  const freeFrom = storeFreeFrom(store)
  const freeNote: FreeNote | null =
    cart?.free !== undefined ? cart.free : freeFrom ? { kind: "from", fromCents: freeFrom } : null

  const faqs = defaultProductFaqs(page)
  // Lienzo «La ficha que vende» (tablero 04): los puntos arriba con su ✓, el párrafo en «Cómo es».
  const { benefits, rest } = benefitsOf(product.descriptionBlocks)
  const buying = buyingLines(store, m)
  const occasions = product.occasions ?? []

  return (
    <div
      className={cn("vv vp con-barra", props.flow && "flow", props.forceWeb && "web")}
      style={{
        ...brandStyle(store.color),
        height: props.flow || props.forceWeb ? undefined : "100%",
      }}
    >
      <div
        className="tienda"
        style={
          props.flow || props.forceWeb
            ? undefined
            : { position: "absolute", inset: 0, overflowY: "auto", scrollbarWidth: "none" }
        }
      >
        <VpHeader
          store={store}
          longSubtitle
          categories={
            props.categories ?? store.categories ?? (product.category ? [product.category] : [])
          }
          homeHref={homeHref}
          onGoHome={props.onGoHome}
          categoryHref={categoryHref}
          onSelectCategory={props.onSelectCategory}
          searchQuery={props.searchQuery}
          onSearch={props.onSearch}
          sofiContext={asksSize ? "¿Dudas de talla?" : "Te ayudo a elegir"}
          sofiMood={mood}
          onChat={onChat}
          cartCount={count}
          cartTotalCents={cart?.totalCents ?? null}
          onOpenCart={onOpenCart}
        />

        <main className="vp-main">
          <div className="pp">
            <p className="vp-crumbs">
              {homeHref ? <a href={homeHref}>Inicio</a> : <span>Inicio</span>}
              {product.category ? (
                <>
                  {" / "}
                  {categoryHref ? (
                    <a href={categoryHref(product.category)}>{product.category}</a>
                  ) : (
                    <span>{product.category}</span>
                  )}
                </>
              ) : null}
              {" / "}
              <span>{product.name}</span>
            </p>

            <div className="vp-pdp">
              {mediaItems.length > 1 ? (
                <div className="vp-thumbs" role="group" aria-label="Fotos">
                  {mediaItems.slice(0, mediaItems.length > 6 ? 5 : 6).map((item, j) => (
                    <button
                      key={item.id}
                      type="button"
                      className={cn(j === selectedMedia && "on")}
                      aria-label={item.video ? "Video" : `Foto ${j + 1}`}
                      onClick={() => setSelectedMedia(j)}
                    >
                      <img src={item.thumb} alt="" />
                    </button>
                  ))}
                  {mediaItems.length > 6 ? (
                    <button
                      type="button"
                      className={cn("mas", selectedMedia >= 5 && "on")}
                      aria-label={`Ver ${mediaItems.length - 5} fotos más`}
                      onClick={() => setSelectedMedia(selectedMedia >= 5 ? selectedMedia : 5)}
                    >
                      +{mediaItems.length - 5}
                    </button>
                  ) : null}
                </div>
              ) : (
                <div className="vp-thumbs" aria-hidden="true" />
              )}

              <div className="vp-big" style={{ backgroundColor: tint(colorObj?.hex ?? null) }}>
                {current?.video ? (
                  <Clip src={current.big} poster={current.thumb} controls />
                ) : current ? (
                  <img
                    src={current.big}
                    alt={`${product.name}${choice.color ? ` ${choice.color}` : ""}`}
                  />
                ) : (
                  <ShoppingBag className="size-20 opacity-30" aria-hidden="true" />
                )}
                {promo ? (
                  <span className="tag">
                    {promo.percentOff ? `Oferta −${promo.percentOff} %` : promo.name}
                  </span>
                ) : product.stateText ? (
                  <span className="tag">{product.stateText}</span>
                ) : current?.video ? (
                  <span className="tag">
                    <Play className="mr-1 inline size-3 fill-current" aria-hidden="true" />
                    {fmtTime(current.durationMs)}
                  </span>
                ) : null}
                {photoNotice ? <span className="aviso-foto">{photoNotice}</span> : null}
                {/* Con una sola foto no hay contador. */}
                {mediaItems.length > 1 ? (
                  <span className="cuenta" aria-hidden="true">
                    {selectedMedia + 1} / {mediaItems.length}
                  </span>
                ) : null}
              </div>
              {guide && product.sections.sizeGuide ? (
                <VpSheet title="Guía de tallas" onClose={() => setGuide(false)}>
                  <VpSizeGuide
                    guide={product.sections.sizeGuide}
                    chosen={choice.size}
                    columnLabel={product.columnLabel ?? "Talla"}
                  />
                  <button type="button" className="vp-btn" onClick={() => setGuide(false)}>
                    Listo
                  </button>
                </VpSheet>
              ) : null}

              <div className="vp-side">
                <div className="vp-col" style={{ gap: 6 }}>
                  <h1>{product.name || "Producto sin nombre"}</h1>
                  {product.tagline ? <p className="vp-frase">{product.tagline}</p> : null}
                  {shown ? (
                    <span className="vp-price">
                      {m(shown.priceCents)}
                      {shown.priceCents < shown.listCents ? <s>{m(shown.listCents)}</s> : null}
                    </span>
                  ) : null}
                  {shown?.promotion?.flash ? <FlashNote flash={shown.promotion.flash} /> : null}
                  {benefits.length ? (
                    <ul className="vp-beneficios">
                      {benefits.map((item, i) => (
                        // biome-ignore lint/suspicious/noArrayIndexKey: los puntos no cambian de lugar
                        <li key={i}>
                          <Check aria-hidden="true" />
                          <span>{spansOf(item)}</span>
                        </li>
                      ))}
                    </ul>
                  ) : null}
                  {tier ? (
                    <p className="quedan">
                      {tier.minQuantity} o más: {m(tier.unitCents)} cada uno
                    </p>
                  ) : null}
                </div>

                <VpSofiBubble mood={mood} hop={said.promo}>
                  {said.text}{" "}
                  {said.promo ? (
                    readyToAdd ? (
                      <button type="button" className="vp-link en" onClick={triggerAdd}>
                        {/* Agregar no separa el stock (lo separa el pedido): la invitación no lo promete. */}
                        ¿Lo agrego a tu carrito?
                      </button>
                    ) : asksSize && !soldOut ? (
                      <>Elige tu {colLabel} y lo agrego a tu carrito.</>
                    ) : null
                  ) : said.action ? (
                    <button
                      type="button"
                      className="vp-link en"
                      onClick={() => onChoose({ ...choice, color: said.action!.color })}
                    >
                      {said.action.label}
                    </button>
                  ) : onChat ? (
                    <>
                      Si dudas,{" "}
                      <button type="button" className="vp-link en" onClick={onChat}>
                        pregúntame
                      </button>
                      .
                    </>
                  ) : null}
                </VpSofiBubble>

                <VpProductOptions
                  page={page}
                  choice={choice}
                  quantity={quantity}
                  onChoose={onChoose}
                  onQuantity={setQuantity}
                  onChat={onChat}
                  onGuide={() => setGuide(true)}
                  sizesRef={sizesRef}
                />

                <button
                  type="button"
                  className={mainClass}
                  disabled={Boolean(soldOut) && !canNotify}
                  onClick={mainAction}
                >
                  {readyToAdd && shown
                    ? `Agregar al carrito · ${m(shown.priceCents * quantity)}`
                    : mainLabel}
                </button>

                {freeNote ? <VpFreeBar currency={store.currency} note={freeNote} /> : null}

                <ul className="datos-e">
                  {/* El envío y el pago como los diría la clienta; lo que la tienda no dijo no se inventa. */}
                  {buying.map((line) => (
                    <li key={line.title}>
                      <b>{line.title}</b>
                      {line.detail ? <span className="block">{line.detail}</span> : null}
                    </li>
                  ))}
                  {store.returnHeadline ? (
                    <li>
                      <b>{store.returnHeadline}</b>
                      {/* El producto con otra regla lo dice ahí mismo (tablero 06). */}
                      {product.returnRule ? (
                        <span className="block">{product.returnRule}</span>
                      ) : null}
                    </li>
                  ) : null}
                </ul>

                {rest.length ? (
                  <section className="vp-como">
                    <h2>Cómo es</h2>
                    <VpDescription blocks={rest} />
                  </section>
                ) : null}

                {occasions.length ? (
                  <section className="vp-ideal">
                    <h2>Ideal para</h2>
                    <ul>
                      {occasions.map((o) => (
                        <li key={o}>{o}</li>
                      ))}
                    </ul>
                  </section>
                ) : null}

                <VpSections
                  details={product.sections.details}
                  care={product.sections.care}
                  warranty={product.warranty}
                  returnLine={store.returnLine ?? null}
                  policyLinks={Boolean(props.flow && store.returns)}
                />
              </div>
            </div>

            {faqs.length > 0 ? (
              <section className="vp-sec faq">
                <h2>Preguntas frecuentes</h2>
                {faqs.map((item, idx) => (
                  <details key={item.question} open={idx === 0}>
                    <summary>{item.question}</summary>
                    <VpSofiBubble>
                      {/* La respuesta puede traer lista («•»): se muestra como lista. */}
                      <FormattedText value={item.answer} className="space-y-1.5" />
                    </VpSofiBubble>
                  </details>
                ))}
                {onChat ? (
                  <button type="button" className="vp-btn line" onClick={onChat}>
                    Hazle otra pregunta a Sofi
                  </button>
                ) : null}
              </section>
            ) : null}

            {store.returns ? (
              <div className="vp-sec">
                <CustomerReturns
                  policy={store.returns}
                  warranties={product.customerWarranty ? [product.customerWarranty] : null}
                  returnsHref={props.flow ? "/returns" : undefined}
                  warrantyHref={props.flow ? "/warranty" : undefined}
                />
              </div>
            ) : null}

            {product.combina.length > 0 ? (
              <section className="vp-sec">
                <h2>Combina con</h2>
                <div className="cat">
                  {product.combina.slice(0, 4).map((other) => {
                    const cardInner = (
                      <>
                        <span className="ph">
                          {other.photo ? (
                            <img src={other.photo} alt="" loading="lazy" />
                          ) : (
                            <ShoppingBag className="size-10 opacity-30" aria-hidden="true" />
                          )}
                        </span>
                        <b className="card2-name">{other.name}</b>
                        <span className="pr">{m(other.priceCents)}</span>
                      </>
                    )
                    return productHref ? (
                      <a
                        key={other.id}
                        href={productHref(other.slug ?? other.id)}
                        className="card2"
                      >
                        {cardInner}
                      </a>
                    ) : (
                      <div key={other.id} className="card2">
                        {cardInner}
                      </div>
                    )
                  })}
                </div>
              </section>
            ) : null}
          </div>
        </main>

        <VpFooter store={store} onWhatsApp={onWhatsApp} policyLinks={Boolean(props.flow)} />
      </div>

      {!props.forceWeb ? (
        <div className="vp-bar">
          {deal && count && !order ? (
            <div className="bar-up2">
              ⏱ {deal.label} · vence en{" "}
              <span className="cd">{clock(new Date(deal.expiresAt).getTime() - now)}</span>
            </div>
          ) : null}
          {order ? (
            <>
              <button type="button" className="sofi-tap ancho" onClick={onOpenOrder}>
                <span>
                  <small>Tu pedido {order.number}</small>
                  <b>Pagado</b>
                </span>
              </button>
              <button
                type="button"
                className="vp-btn"
                style={{ flex: "none", width: "auto" }}
                onClick={onOpenOrder}
              >
                Sigue tu pedido
              </button>
            </>
          ) : count > 0 ? (
            <>
              {onChat ? (
                <button
                  type="button"
                  className="sofi-tap salta"
                  aria-label="Pregúntale a Sofi"
                  onClick={onChat}
                >
                  <SofiOrb size={46} mood={mood} />
                </button>
              ) : null}
              <button type="button" className="sofi-tap ancho" onClick={onOpenCart}>
                <span>
                  <small>
                    Tu carrito ({count}){cart?.deliveryPending ? " · sin envío" : ""}
                  </small>
                  <b className="disp" style={{ fontSize: 19 }}>
                    {cart?.totalCents != null ? m(cart.totalCents) : "Ver carrito"}
                  </b>
                </span>
              </button>
              <button
                type="button"
                className="vp-btn"
                style={{ flex: "none", width: "auto" }}
                onClick={onOpenCart}
              >
                Pagar ahora
              </button>
            </>
          ) : (
            <>
              {onChat ? (
                <button
                  type="button"
                  className="sofi-tap salta"
                  aria-label="Pregúntale a Sofi"
                  onClick={onChat}
                >
                  <SofiOrb size={46} mood={mood} />
                </button>
              ) : null}
              <span className="tot">
                <small>{product.name}</small>
                {shown ? <b className="disp">{m(shown.priceCents * quantity)}</b> : null}
              </span>
              <button
                type="button"
                className={mainClass}
                disabled={Boolean(soldOut) && !canNotify}
                onClick={mainAction}
              >
                {readyToAdd ? "Agregar al carrito" : mainLabel}
              </button>
            </>
          )}
        </div>
      ) : null}

      {props.sheets}
    </div>
  )
}

export function ProductPhone(props: ProductPageProps) {
  return <ProductSurface {...props} />
}

export function ProductWeb(props: ProductPageProps) {
  return <ProductSurface {...props} forceWeb />
}
