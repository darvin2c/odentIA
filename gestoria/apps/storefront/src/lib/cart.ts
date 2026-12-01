import type { FreeNote } from "@gestoria/app/storefront/product"

/**
 * El carrito de la vitrina como lo da la API (`apps/api/src/storefront-cart.ts`) y las cuentas de
 * pantalla que no son de dinero: lo que cuesta al pedir lo dice siempre el servidor.
 */

import type { FlashView } from "@gestoria/app/storefront/flash"

export const MAX_QUANTITY = 20

export interface CartLineView {
  variantId: string
  quantity: number
  /** Null en una línea cuyo producto ya no está en la web. */
  productId: string | null
  productName: string | null
  variantName: string | null
  unitCents: number | null
  listUnitCents: number | null
  /** La promoción con que sale hoy; en una relámpago, su hora de fin y cuántas quedan. */
  promotion?: { name: string; flash?: FlashView } | null
  problem: { code: string; message: string } | null
}

export interface CartSlot {
  start: number
  end: number
}

export interface CartDelivery {
  deliveryMethodId: string
  zone: string | null
  district: string | null
  address: string
  agency: string
  destination: string
  pickupName: string
  pickupDocument: string
  customerName: string
  customerPhone: string
  notes: string
  deliverOn?: string | null
  slot?: CartSlot | null
}

export type OrderState =
  | "to_pay"
  | "to_confirm"
  | "to_ship"
  | "on_the_way"
  | "delivered"
  | "cancelled"

/** El pedido por pagar: mientras existe, el carrito no cambia. */
export interface PendingOrder {
  id: string
  code: string
  state: OrderState
  customerName?: string
  subtotalCents?: number
  discountCents?: number
  totalCents: number
  deliveryCents: number
  advanceCents: number
  deliveryName?: string
  deliveryZone?: string | null
  deliverOn?: string | null
  slot?: { start: number; end: number; label: string } | null
  paymentName?: string
  paymentCollection?: "link" | "proof" | "on_delivery"
  /** Si se paga con «Pagar ahora» (pidió con el link o adelanta con él). */
  paysOnline: boolean
  heldUntil: string | null
  lines: {
    productId?: string | null
    variantId?: string | null
    productName: string
    variantName: string
    quantity: number
    unitCents: number
  }[]
  canAbandon: boolean
  /** La dirección del pedido para pagarlo; null si lo anotó la tienda o no hay. */
  url: string | null
}

/** Cotización de envío y total calculada por el servidor (`quoteOrderIn`) antes de pedir. */
export interface CartPreviewQuote {
  deliveryMethodId: string
  zone: string | null
  district: string | null
  placeLabel: string | null
  subtotalCents: number
  deliveryCents: number | null
  totalCents: number | null
  freeFromCents: number | null
}

export interface Cart {
  id: string
  version: number
  state: "ordered" | "editing"
  /** Llegó desde su chat de WhatsApp con la tienda. */
  fromWhatsapp?: boolean
  currency: string
  lines: CartLineView[]
  subtotalCents?: number | null
  delivery: CartDelivery | null
  quote: {
    subtotalCents: number
    deliveryCents: number
    totalCents: number
    freeFromCents: number | null
  } | null
  defaultQuote?: CartPreviewQuote | null
  problem: string | null
  order: PendingOrder | null
  /** Del más nuevo al más viejo. */
  orders: {
    id: string
    code: string
    state: OrderState
    totalCents: number
    createdAt: string
    url?: string | null
  }[]
}

export interface DeliveryOption {
  id: string
  name: string
  type: string
  details: string
  eta: string
  /** Días 1 (lunes) a 7; `opens` y `closes`, en minutos desde la medianoche. */
  openingHours: { days: number[]; opens: number; closes: number }[]
  cost: "free" | "fixed" | "by_zone" | "negotiated"
  priceCents: number | null
  freeFromCents: number | null
  orderable: boolean
  zoneBy: "district" | "zone" | null
  zones: {
    name: string
    priceCents: number
    freeFromCents?: number | null
    /** Lo que pagaría de envío ahí con este carrito (la cuenta del servidor); 0: gratis. */
    cents?: number | null
    /** La tienda da envío gratis, pero esta zona no cuenta. */
    freeNotHere?: boolean
    districts: { code: string; name: string }[]
  }[]
  agencies: string[]
}

export interface PaymentOption {
  id: string
  name: string
  kind: string
  collection: "link" | "proof" | "on_delivery"
  phone?: string | null
  alias?: string | null
  holder?: string | null
  cci?: string | null
  accountNumber?: string | null
  details?: string
}

export interface CartOptions {
  holdHours?: number
  issuesInvoices?: boolean
  days?: { date: string; label: string }[]
  slots?: { start: number; end: number; label: string }[]
  deliveries: DeliveryOption[]
  payments: PaymentOption[]
}

export interface CartView {
  cart: Cart
  options: CartOptions
}

export interface CartLineInput {
  variantId: string
  quantity: number
}

const clamp = (quantity: number) => Math.min(MAX_QUANTITY, Math.max(1, quantity))

/** Las líneas como se mandan: se reemplazan enteras. */
export const linesOf = (cart: Cart | null): CartLineInput[] =>
  cart?.lines.map(({ variantId, quantity }) => ({ variantId, quantity })) ?? []

/** Suma a lo que ya había; la misma variante no se repite. */
export function addLine(lines: CartLineInput[], add: CartLineInput): CartLineInput[] {
  const found = lines.some((l) => l.variantId === add.variantId)
  if (!found) return [...lines, { variantId: add.variantId, quantity: clamp(add.quantity) }]
  return lines.map((l) =>
    l.variantId === add.variantId ? { ...l, quantity: clamp(l.quantity + add.quantity) } : l,
  )
}

/** Con cantidad 0, la línea se quita. */
export function setQuantity(
  lines: CartLineInput[],
  variantId: string,
  quantity: number,
): CartLineInput[] {
  return lines.flatMap((l) =>
    l.variantId !== variantId ? [l] : quantity < 1 ? [] : [{ ...l, quantity: clamp(quantity) }],
  )
}

/** Cambiar de talla o color; si esa ya estaba, se juntan en su línea. */
export function changeVariant(lines: CartLineInput[], from: string, to: string): CartLineInput[] {
  const moved = lines.find((l) => l.variantId === from)
  if (!moved || from === to) return lines
  if (!lines.some((l) => l.variantId === to))
    return lines.map((l) => (l.variantId === from ? { ...l, variantId: to } : l))
  return addLine(
    lines.filter((l) => l.variantId !== from),
    { variantId: to, quantity: moved.quantity },
  )
}

export const countOf = (cart: Cart | null): number =>
  (cart?.order?.lines ?? cart?.lines ?? []).reduce((sum, l) => sum + l.quantity, 0)

/**
 * Las horas que la tienda separa un pedido, en palabras («1 hora», «24 horas»). El carrito no
 * separa: se dice antes de pedir como lo que pasará al pedir, nunca como algo ya separado.
 */
export const holdWords = (hours: number): string => (hours === 1 ? "1 hora" : `${hours} horas`)

/** El total que dio el servidor (del pedido, de la cotización o del subtotal de líneas). */
export const totalOf = (cart: Cart | null): number | null =>
  cart?.order?.totalCents ?? cart?.quote?.totalCents ?? cart?.subtotalCents ?? null

/**
 * Lo que se dice del envío gratis, siempre con lo que dio el servidor: «gratis» o «te faltan» solo
 * con un lugar elegido que cuenta; sin lugar, «gratis desde» sin prometerlo; donde no cuenta, nada.
 */
export function freeNoteOf(
  quote: Cart["quote"],
  placeChosen: boolean,
  storeFromCents: number | null,
): FreeNote | null {
  if (placeChosen) {
    const free = freeDelivery(quote)
    return free ? { kind: "missing", ...free } : null
  }
  return storeFromCents ? { kind: "from", fromCents: storeFromCents } : null
}

/** «Gratis», «S/ 10» o «S/ 10 · aquí no hay envío gratis»: lo que pagaría en esa zona. */
export function placePriceText(
  zone: DeliveryOption["zones"][number],
  money: (cents: number) => string,
): string {
  const cents = zone.cents ?? zone.priceCents
  if (cents === 0) return "Gratis"
  return zone.freeNotHere ? `${money(cents)} · aquí no hay envío gratis` : money(cents)
}

/** La barra del envío gratis; null si en su zona no hay o no hay cotización. */
export function freeDelivery(quote: Cart["quote"]): { missingCents: number; ratio: number } | null {
  if (!quote?.freeFromCents) return null
  if (quote.deliveryCents === 0) return { missingCents: 0, ratio: 1 }
  const missingCents = quote.freeFromCents - quote.subtotalCents
  if (missingCents <= 0) return null
  return { missingCents, ratio: quote.subtotalCents / quote.freeFromCents }
}

const DAYS = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"]
const time = (minutes: number) =>
  `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, "0")}`

/** «lun, mar · 9:00 a 18:00». */
export function hoursText(hours: DeliveryOption["openingHours"][number]): string {
  const days = [...hours.days].sort((a, b) => a - b)
  const run = days.length > 2 && days.every((d, i) => i === 0 || d === days[i - 1]! + 1)
  const text = run
    ? `${DAYS[days[0]! - 1]} a ${DAYS[days.at(-1)! - 1]}`
    : days.map((d) => DAYS[d - 1]).join(", ")
  return `${text} · ${time(hours.opens)} a ${time(hours.closes)}`
}

/** «300» o «300,50» en la unidad menor de la moneda (ISO 4217); null si no es un monto. */
export function centsOf(text: string, currency: string): number | null {
  const value = text.trim().replace(",", ".")
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(value)) return null
  const digits =
    new Intl.NumberFormat("es-PE", { style: "currency", currency }).resolvedOptions()
      .maximumFractionDigits ?? 2
  const cents = Math.round(Number(value) * 10 ** digits)
  return cents > 0 ? cents : null
}

/** La dirección del pedido en este mismo dominio (en local, el de la tienda en su puerto). */
export function orderPath(url: string | null): string | null {
  if (!url) return null
  try {
    const { pathname } = new URL(url)
    return /^\/order\/[A-Za-z0-9_-]{22}$/.test(pathname) ? pathname : null
  } catch {
    return null
  }
}
