import { money } from "@gestoria/app/money"
import { clockText, type FlashView, useFlashLeft } from "@gestoria/app/storefront/flash"
import { mediaFor, type Showcase } from "@gestoria/app/storefront/lib"
import { Minus, Plus, ShoppingBag, Trash2 } from "lucide-react"
import { useEffect, useState } from "react"
import {
  type Cart,
  type CartLineView,
  changeVariant,
  freeDelivery,
  MAX_QUANTITY,
  setQuantity,
} from "../../lib/cart"
import { ambiguousVariant } from "../../lib/choice"
import type { CartStore } from "./useCart"

/** La ficha de cada producto del carrito: su foto y las otras tallas y colores. */
function useProducts(ids: string[]) {
  const [pages, setPages] = useState<Record<string, Showcase>>({})
  const wanted = [...new Set(ids)].sort().join(",")
  // biome-ignore lint/correctness/useExhaustiveDependencies: se pide una vez por producto
  useEffect(() => {
    let alive = true
    for (const id of wanted.split(",").filter(Boolean)) {
      if (pages[id]) continue
      fetch(`/api/product/${id}`)
        .then((r) => (r.ok ? (r.json() as Promise<Showcase>) : null))
        .then((page) => {
          if (alive && page) setPages((all) => ({ ...all, [id]: page }))
        })
        // Sin la ficha, la línea se ve sin foto y se puede cambiar su cantidad.
        .catch(() => {})
    }
    return () => {
      alive = false
    }
  }, [wanted])
  return pages
}

const labelOf = (v: { color: string | null; size: string | null }) =>
  [v.color, v.size].filter(Boolean).join(", ") || "Única"

/** «Color y Talla», con los nombres de la ficha. */
const optionNames = ({ product }: Showcase) =>
  [
    product.colors.length ? product.rowLabel : null,
    product.sizes.length > 1 ? (product.columnLabel ?? "Talla") : null,
  ]
    .filter(Boolean)
    .join(" y ") || "Opción"

/** En el carrito cada línea de relámpago dice su propia hora (D14): el contador es del servidor. */
function LineFlash({ flash }: { flash: FlashView }) {
  const left = useFlashLeft(flash)
  if (left <= 0)
    return <p className="fine">La oferta relámpago terminó: tu total se actualiza al pedir.</p>
  return (
    <p className="fine">
      ⚡ Pide antes de que termine ({flash.endsText.replace("hoy hasta", "hoy a")}) para llevarla a este
      precio. Quedan <time dateTime={flash.endsAt}>{clockText(left)}</time>
    </p>
  )
}

function Line({
  line,
  page,
  currency,
  cart,
}: {
  line: CartLineView
  page: Showcase | undefined
  currency: string
  cart: CartStore
}) {
  const [changing, setChanging] = useState(false)
  const variant = page?.product.variants.find((v) => v.id === line.variantId)
  const photo = page && variant ? mediaFor(page, variant.color).photos[0] : undefined
  const name = line.productName ?? "Producto que ya no está"
  const busy = cart.busy !== null
  const gone = line.problem?.code === "unavailable"
  const variants = page?.product.variants ?? []
  // Con una opción más que color y talla, aquí no se distinguen: no se ofrece adivinar.
  const editable =
    variants.length > 1 && !variants.some((v) => page && ambiguousVariant(page, v.id))
  const quantity = (next: number) => {
    if (!busy && next <= MAX_QUANTITY)
      void cart.edit((lines) => setQuantity(lines, line.variantId, next))
  }
  return (
    <li className="sf-line">
      <div className="it">
        {photo ? (
          <img src={photo.thumbnail} alt="" />
        ) : (
          <span className="sf-line-empty">
            <ShoppingBag className="size-6 opacity-30" aria-hidden />
          </span>
        )}
        <div>
          <p className="sf-line-name">{name}</p>
          {line.variantName ? <p className="muted">{line.variantName}</p> : null}
          {line.promotion?.flash ? <LineFlash flash={line.promotion.flash} /> : null}
          {line.unitCents !== null ? (
            <p className="price">
              <b>{money(line.unitCents, currency)}</b>
              {line.listUnitCents !== null && line.unitCents < line.listUnitCents ? (
                <s className="fine">{money(line.listUnitCents, currency)}</s>
              ) : null}
              <span className="fine">c/u</span>
            </p>
          ) : null}
        </div>
        {gone ? null : (
          <div className="stepper" role="group" aria-label={`Cantidad de ${name}`}>
            <button
              type="button"
              aria-label={line.quantity > 1 ? "Uno menos" : `Quitar ${name}`}
              aria-disabled={busy}
              onClick={() => quantity(line.quantity - 1)}
            >
              {line.quantity > 1 ? (
                <Minus className="size-4" aria-hidden />
              ) : (
                <Trash2 className="size-4" aria-hidden />
              )}
            </button>
            <span className="sf-qty">{line.quantity}</span>
            <button
              type="button"
              aria-label="Uno más"
              aria-disabled={busy || line.quantity >= MAX_QUANTITY}
              onClick={() => quantity(line.quantity + 1)}
            >
              <Plus className="size-4" aria-hidden />
            </button>
          </div>
        )}
      </div>
      {line.problem ? (
        <p className="hint">
          {line.problem.message}
          {gone ? ". Se quita de tu carrito con el próximo cambio." : ""}
        </p>
      ) : null}
      <div className="sf-line-acts">
        {editable && !gone ? (
          <button
            type="button"
            className="sf-text"
            aria-expanded={changing}
            onClick={() => setChanging((on) => !on)}
          >
            Cambiar opción<span className="sr-only"> de {name}</span>
          </button>
        ) : null}
        <button
          type="button"
          className="sf-text"
          aria-disabled={busy}
          onClick={() => quantity(0)}
        >
          Quitar<span className="sr-only"> {name}</span>
        </button>
      </div>
      {changing && editable ? (
        <label className="sf-field">
          <span>{optionNames(page!)}</span>
          <select
            value={line.variantId}
            disabled={busy}
            onChange={(e) => {
              const to = e.target.value
              setChanging(false)
              void cart.edit((lines) => changeVariant(lines, line.variantId, to))
            }}
          >
            {variants.map((v) => (
              <option key={v.id} value={v.id} disabled={!v.available && v.id !== line.variantId}>
                {labelOf(v)}
                {v.available ? "" : " (agotada)"}
              </option>
            ))}
          </select>
        </label>
      ) : null}
    </li>
  )
}

export function Lines({ data, cart }: { data: Cart; cart: CartStore }) {
  const pages = useProducts(data.lines.flatMap((l) => (l.productId ? [l.productId] : [])))
  return (
    <ul className="sf-lines">
      {data.lines.map((line) => (
        <Line
          key={line.variantId}
          line={line}
          page={line.productId ? pages[line.productId] : undefined}
          currency={data.currency}
          cart={cart}
        />
      ))}
    </ul>
  )
}

export function FreeDeliveryBar({ data }: { data: Cart }) {
  const free = freeDelivery(data.quote)
  if (!free) return null
  const text = free.missingCents
    ? `Te faltan ${money(free.missingCents, data.currency)} para el envío gratis`
    : "Tienes envío gratis"
  return (
    <div className="sf-free">
      <p>{text}</p>
      <div className="freebar" aria-hidden>
        <i style={{ width: `${Math.round(free.ratio * 100)}%` }} />
      </div>
    </div>
  )
}

/** Lo que cuesta, como lo dijo el servidor. Sin cotización no hay total: nunca uno que cambie. */
export function Summary({ data, stale }: { data: Cart; stale?: boolean }) {
  const quote = stale ? null : data.quote
  const m = (cents: number) => money(cents, data.currency)
  // Sin entrega elegida todavía no hay cotización: lo de los productos ya se sabe, con el precio
  // de hoy que puso el servidor en cada línea (el envío y el total, recién con la entrega).
  const priced = data.lines.every((l) => l.unitCents !== null)
  const products = priced
    ? data.lines.reduce((sum, l) => sum + (l.unitCents ?? 0) * l.quantity, 0)
    : null
  const subtotal = quote ? quote.subtotalCents : stale ? null : products
  return (
    <div className="sum">
      <div>
        <span>Productos</span>
        <span>{subtotal !== null ? m(subtotal) : "—"}</span>
      </div>
      <div>
        <span>Envío</span>
        <span>
          {quote ? (quote.deliveryCents ? m(quote.deliveryCents) : "Gratis") : "Según tu entrega"}
        </span>
      </div>
      <div className="t">
        <span>Total</span>
        <b>{quote ? m(quote.totalCents) : "—"}</b>
      </div>
    </div>
  )
}
