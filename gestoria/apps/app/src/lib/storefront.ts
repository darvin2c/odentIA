import type { OrderState } from "./orders"
import type { SaleState } from "./product"
import type { CustomerPolicy, CustomerWarranty, PolicyPageBlock } from "./return-policy"
import { money } from "./store"

export type { CustomerPolicy }

/** Un tramo de la descripción y sus marcas (`apps/api/src/description.ts`). */
export interface DescriptionSpan {
  text: string
  bold?: true
  italic?: true
}
export type DescriptionBlock =
  | { type: "paragraph"; spans: DescriptionSpan[] }
  | { type: "list"; items: DescriptionSpan[][]; ordered?: true; start?: number }

/** El tipo de un medio de pago de la tienda (`PAYMENT_KINDS` de la base). */
export type PaymentKind = "wallet" | "transfer" | "cash" | "pos" | "link" | "other"

/**
 * La página de un producto en la vitrina (`apps/api/src/storefront.ts`): solo lo vendible, como lo
 * da el servidor (la vista previa de la ficha y la página pública dan lo mismo). La pantalla
 * elige la foto del color, la talla y lo que diría Sofi junto a la foto: nada se calcula aquí
 * que no esté en la ficha.
 */

export interface ShowcaseVariant {
  id: string
  color: string | null
  size: string | null
  priceCents: number
  listCents: number
  available: boolean
  left: number | null
  /** La promoción de esta variante; `until` es su último día en palabras («8 de diciembre»). */
  promotion: {
    name: string
    percentOff: number | null
    endsOn: string
    until: string
    flash?: {
      endsAt: string
      endsText: string
      serverNow: string
      remaining: number | null
      unitLimit: number | null
    }
  } | null
  /** El precio por cantidad de esta variante (lo calcula el servidor con la regla del pedido). */
  tiers: { minQuantity: number; unitCents: number }[]
}

export interface ShowcasePhoto {
  id: string
  color: string | null
  /** Los colores que eligieron esta foto como la suya, aunque no esté marcada de ese color. */
  chosenFor?: string[]
  width: number | null
  height: number | null
  thumbnail: string
  storefront: string
}

export interface ShowcaseVideo {
  id: string
  color: string | null
  label: string
  durationMs: number
  video: string
  poster: string
}

export interface ShowcaseDelivery {
  id: string
  name: string
  type?: string
  details?: string
  openingHours?: { days: number[]; opens: number; closes: number }[]
  eta: string
  cost: "free" | "fixed" | "by_zone" | "negotiated"
  priceCents: number | null
  zones: { name: string; priceCents: number }[]
  freeFromCents: number | null
}

export interface Showcase {
  store: {
    name: string
    color: string | null
    currency: string
    holdHours?: number
    issuesInvoices?: boolean
    categories?: string[]
    link: string | null
    /** El logo y la portada de «Tu marca», con enlaces que vencen; null si no puso. */
    logo?: string | null
    cover?: string | null
    /** Cómo escribirle o encontrarla; vacío si la tienda no puso nada. */
    contact: { id: string; label: string; href: string }[]
    deliveries: ShowcaseDelivery[]
    payments: string[]
    hasOnDelivery?: boolean
    returnHeadline?: string | null
    returnLine?: string | null
    /** Las cuatro líneas que lee la clienta; nulo: la tienda todavía no eligió su política. */
    returns?: CustomerPolicy | null
    /**
     * El texto largo de las páginas «Cambios y devoluciones» y «Garantía» (tablero 07), si sigue siendo
     * cierto; nulo cada uno: la página muestra solo el resumen. Nulo todo: sin política.
     */
    policyPages?: { returns: PolicyPageBlock[] | null; warranty: PolicyPageBlock[] | null } | null
    /** Los productos a la venta con otra garantía que la de la tienda (la suya o ninguna). */
    warrantyExceptions?: CustomerWarranty[]
    /** Con qué se paga ya al tocar «Pagar ahora», en el orden de la tienda. */
    payNow: { id: string; name: string; kind: PaymentKind }[]
  }
  product: {
    id: string
    name: string
    category: string | null
    /** La frase de venta, bajo el nombre (lienzo «La ficha que vende», D1). */
    tagline?: string | null
    /** «Ideal para» (D9). */
    occasions?: string[]
    description: string
    /** La descripción con negrita, cursiva y lista, en bloques de texto (nunca HTML). */
    descriptionBlocks: DescriptionBlock[]
    slug: string | null
    visible: boolean
    state: SaleState
    stateText: string | null
    rowLabel: string
    columnLabel: string | null
    colors: { value: string; hex: string | null; hex2: string | null }[]
    sizes: string[]
    variants: ShowcaseVariant[]
    answers: { question: string; answer: string }[]
    /** «Garantía: 18 meses»; nulo si el producto se vende sin garantía. */
    warranty: string | null
    /** Su garantía en «Garantía · Si te llegó fallado»; nulo sin política o sin dato. */
    customerWarranty?: CustomerWarranty | null
    /** «Este producto: “solo cerrada y con su sello”», si tiene otra regla de cambios. */
    returnRule?: string | null
    facts: { label: string; value: string }[]
    /** Cada dato en un solo lugar (tablero 07): cómo calza, la guía de tallas, cuidados, detalles. */
    sections: {
      fit: string | null
      sizeGuide: {
        sizes: string[]
        rows: { label: string; unit: string | null; values: (number | null)[] }[]
      } | null
      care: string[]
      details: { label: string; value: string }[]
    }
    combina: {
      id: string
      name: string
      slug: string | null
      priceCents: number
      photo: string | null
    }[]
  }
  media: { photos: ShowcasePhoto[]; videos: ShowcaseVideo[]; expiresAt: string | null }
}

/** Lo que se elige en la página: el color y la talla (null: todavía no la eligió). */
export interface Choice {
  color: string | null
  size: string | null
}

/** Una línea del carrito de la vitrina, antes de que haya pedido. */
export interface CartLine {
  variantId: string
  quantity: number
}

/**
 * Lo que cuesta el carrito de la vitrina antes de pagar, como lo cotiza el servidor
 * (`POST /api/stores/:id/storefront/cart/quote`, la misma cuenta de «Pagar ahora»). Sin zona
 * elegida, el envío y el total son null: la pantalla no los adivina.
 */
export interface CartQuote {
  lines: { variantId: string; quantity: number; unitCents: number; listUnitCents: number }[]
  subtotalCents: number
  deliveryCents: number | null
  totalCents: number | null
  freeFromCents: number | null
}

/** El carrito de la prueba en el servidor: el pedido de la conversación (Sofi o la vitrina). */
export interface TestCart {
  id: string
  number: string
  state: OrderState
  bySofi: boolean
  paid: boolean
  lines: {
    productId: string
    variantId: string
    productName: string
    variantName: string
    quantity: number
    unitCents: number
    autoUnitCents: number
    gift: boolean
    photoId: string | null
  }[]
  subtotalCents: number
  discountCents: number
  deliveryName: string
  deliveryCents: number
  deliveryListCents: number
  totalCents: number
  deal: {
    expiresAt: string
    expired: boolean
    until: string
    freeDelivery: boolean
    discountCents: number
  } | null
  paymentName: string
}

const same = (a: string | null | undefined, b: string | null | undefined) =>
  (a ?? "").localeCompare(b ?? "", "es", { sensitivity: "base" }) === 0

/** El color que se muestra al abrir: el primero que tiene algo para vender. */
export function firstChoice(page: Showcase): Choice {
  const color =
    page.product.colors.find((c) =>
      page.product.variants.some((v) => same(v.color, c.value) && v.available),
    )?.value ??
    page.product.colors[0]?.value ??
    null
  return { color, size: null }
}

/** La variante elegida: el color y la talla (sin talla, si el producto no la tiene). */
export function variantOf(page: Showcase, choice: Choice): ShowcaseVariant | null {
  const asksSize = needsSize(page)
  if (asksSize && !choice.size) return null
  return (
    page.product.variants.find(
      (v) =>
        (choice.color === null || v.color === null || same(v.color, choice.color)) &&
        (!asksSize || same(v.size, choice.size)),
    ) ?? null
  )
}

/** El precio que se muestra: el de la variante elegida o, sin talla, el de su color. */
export function shownPrice(page: Showcase, choice: Choice) {
  const exact = variantOf(page, choice)
  if (exact) return exact
  const ofColor = page.product.variants.filter(
    (v) => choice.color === null || v.color === null || same(v.color, choice.color),
  )
  // Sin talla elegida: el precio de siempre, no el de una promoción de una sola talla.
  return ofColor.find((v) => !v.promotion) ?? ofColor[0] ?? page.product.variants[0] ?? null
}

/** Las fotos y el video, con los del color elegido primero (así entra su foto al cambiarlo). */
export function mediaFor(page: Showcase, color: string | null) {
  // Primero la que el color eligió como suya («la que manda Sofi»), después las marcadas de ese
  // color y al final las demás.
  const mine = <T extends { color: string | null; chosenFor?: string[] }>(items: T[]) => {
    const chosen = (m: T) => color !== null && (m.chosenFor ?? []).some((c) => same(c, color))
    const marked = (m: T) => color !== null && !chosen(m) && same(m.color, color)
    return [
      ...items.filter(chosen),
      ...items.filter(marked),
      ...items.filter((m) => !chosen(m) && !marked(m)),
    ]
  }
  return { photos: mine(page.media.photos), videos: mine(page.media.videos) }
}

/** Si el producto pide talla: solo con más de una; con una sola (o ninguna) nunca se la pide. */
export const needsSize = (page: Showcase) => page.product.sizes.length > 1

/** Un color sin nada que vender: tiene variantes y ninguna disponible. */
export function colorSoldOut(page: Showcase, color: string | null): boolean {
  const ofColor = page.product.variants.filter(
    (v) => color === null || v.color === null || same(v.color, color),
  )
  return ofColor.length > 0 && ofColor.every((v) => !v.available)
}

/**
 * Lo elegido está agotado: la variante elegida, o el color entero si todavía no hay talla. Da lo que
 * dice la página y el mensaje que abre el chat con Sofi, que anota el aviso («Avísame cuando vuelva»).
 */
export function soldOutOf(
  page: Showcase,
  choice: Choice,
): { label: string; prompt: string } | null {
  const picked = variantOf(page, choice)
  const out = picked ? !picked.available : colorSoldOut(page, choice.color)
  if (!out) return null
  const color = choice.color ?? picked?.color ?? null
  const size = picked?.size ?? choice.size
  const column = (page.product.columnLabel ?? "talla").toLowerCase()
  const where = color ? ` en ${color}` : ""
  const sized = size && needsSize(page) ? `, ${column} ${size}` : ""
  return {
    label: `Agotado${where}${sized} por ahora`,
    prompt: `Avísame cuando vuelva el ${page.product.name}${where}${sized}`,
  }
}

/**
 * El aviso sobre la foto cuando no es del color elegido: «Foto del color marrón · Aún no hay foto del
 * color negro». Una foto sin color (general) o con varios colores no avisa nada.
 */
export function photoColorNotice(
  page: Showcase,
  photo: ShowcasePhoto | undefined,
  color: string | null,
): string | null {
  if (!photo || color === null || page.product.colors.length < 2) return null
  if (photo.color === null || same(photo.color, color)) return null
  if ((photo.chosenFor ?? []).some((c) => same(c, color))) return null
  return `Foto del color ${photo.color.toLowerCase()} · Aún no hay foto del color ${color.toLowerCase()}`
}

/**
 * La descripción partida para vender (lienzo «La ficha que vende», tablero 04): los puntos de la
 * primera lista, hasta 4, van arriba como beneficios con su ✓; lo demás va en «Cómo es». Una
 * descripción sin lista va entera en «Cómo es». Cada palabra se ve una sola vez.
 */
export function benefitsOf(blocks: DescriptionBlock[]): {
  benefits: DescriptionSpan[][]
  rest: DescriptionBlock[]
} {
  const at = blocks.findIndex((b) => b.type === "list" && !b.ordered)
  const list = blocks[at]
  if (!list || list.type !== "list") return { benefits: [], rest: blocks }
  const benefits = list.items.slice(0, 4)
  const left = list.items.slice(4)
  const rest = blocks.flatMap((b, i) =>
    i !== at ? [b] : left.length ? [{ ...list, items: left }] : [],
  )
  return { benefits, rest }
}

/**
 * El envío y el pago como los diría la clienta (tablero 04): solo lo que la tienda configuró; si no
 * dijo cuándo llega o cuánto cuesta, no se inventa.
 */
export function buyingLines(
  store: Showcase["store"],
  formatMoney: (cents: number) => string,
): { title: string; detail: string | null }[] {
  const out: { title: string; detail: string | null }[] = []
  const primary = store.deliveries[0]
  if (primary) {
    const cost =
      primary.cost === "free"
        ? `${primary.name}: gratis.`
        : primary.cost === "fixed" && primary.priceCents
          ? `${primary.name}: ${formatMoney(primary.priceCents)}.`
          : primary.cost === "by_zone" && primary.zones.length
            ? `${primary.name}: desde ${formatMoney(Math.min(...primary.zones.map((z) => z.priceCents)))}, según tu zona.`
            : primary.cost === "negotiated"
              ? "El costo del envío lo ves con la tienda por chat."
              : null
    const freeFrom = storeFreeFrom(store)
    const free =
      freeFrom && primary.cost !== "free" ? `Gratis desde ${formatMoney(freeFrom)}.` : null
    const title = primaryDeliveryTitle(primary) ?? primary.name
    out.push({
      title,
      detail:
        [cost?.startsWith(`${title}:`) ? cost.slice(title.length + 1).trim() : cost, free]
          .filter(Boolean)
          .join(" ") || null,
    })
  }
  if (store.payments.length) {
    const words = [...payWords(store.payments), ...(store.hasOnDelivery ? ["al recibir"] : [])]
    out.push({
      title: `Paga con ${words.length ? orList(words) : shortPayments(store.payments)}`,
      detail: null,
    })
  }
  return out
}

/** El fondo de una muestra de color: uno, o dos en diagonal si es bicolor. */
export function swatch(hex: string | null, hex2: string | null): string {
  const one = hex ?? "#d4d4d4"
  return hex2 ? `linear-gradient(135deg, ${one} 50%, ${hex2} 50%)` : one
}

/** El fondo de la foto, teñido apenas con el color elegido (el blanco queda blanco). */
export function tint(hex: string | null): string | undefined {
  if (!hex) return undefined
  const pct = hex.toLowerCase() === "#ffffff" ? 0 : 18
  return `color-mix(in oklab, ${hex} ${pct}%, white)`
}

/** Las iniciales de la tienda para su logo («CR»). */
export function initials(name: string): string {
  return name
    .split(/\s+/)
    .map((w) => w[0] ?? "")
    .join("")
    .slice(0, 2)
    .toUpperCase()
}

/** Las variantes del color elegido (todas, si no hay color). */
const ofColor = (page: Showcase, color: string | null) =>
  page.product.variants.filter((v) => color === null || v.color === null || same(v.color, color))

/**
 * La promoción que vale para lo elegido: la de la variante, si ya eligió la talla; sin talla, solo
 * si todo el color la tiene. `sizes` dice en qué tallas vale cuando no es de todo el color (para
 * decirlo sin prometerla en las demás); la insignia sobre la foto va solo si vale para todo.
 */
export function promotionFor(
  page: Showcase,
  choice: Choice,
): { promotion: NonNullable<ShowcaseVariant["promotion"]>; sizes: string[] | null } | null {
  const exact = variantOf(page, choice)
  if (exact) return exact.promotion ? { promotion: exact.promotion, sizes: null } : null
  const mine = ofColor(page, choice.color)
  const promoted = mine.filter((v) => v.promotion)
  const first = promoted[0]?.promotion
  if (!first) return null
  const all =
    promoted.length === mine.length && promoted.every((v) => v.promotion?.name === first.name)
  if (all) return { promotion: first, sizes: null }
  const sizes = promoted
    .filter((v) => v.promotion?.name === first.name && v.size)
    .map((v) => v.size as string)
  return { promotion: first, sizes: [...new Set(sizes)] }
}

/** «2 o más: S/ 110 cada uno»: el primer escalón de la variante elegida (o del precio que se ve). */
export function tierFor(page: Showcase, choice: Choice) {
  return shownPrice(page, choice)?.tiers[0] ?? null
}

/**
 * Lo que dice Sofi junto a la foto, en la vitrina: lo que hay en su talla, la promoción o un dato
 * de la ficha. Sale solo de la ficha: si no hay qué decir, invita a preguntarle. La promoción y la
 * liquidación las dice con ganas y con lo que es verdad (el precio, lo que ahorra, lo que queda y
 * hasta cuándo vale), nunca con una urgencia inventada; `promo` pide invitar a llevarlo.
 */
export function bubble(
  page: Showcase,
  choice: Choice,
): { text: string; action: { label: string; color: string } | null; promo: boolean } {
  const { product } = page
  const m = (cents: number) => money(cents, page.store.currency)
  const here = choice.size ? variantOf(page, choice) : null
  if (choice.size && here && !here.available) {
    const other = product.variants.find(
      (v) => same(v.size, choice.size) && v.available && !same(v.color, choice.color),
    )
    if (other?.color)
      return {
        text: `En ${other.color} sí hay ${choice.size}.`,
        action: { label: `Ver en ${other.color}`, color: other.color },
        promo: false,
      }
    return {
      text: `Se agotó la ${choice.size}. Pregúntame y te aviso cuando vuelva.`,
      action: null,
      promo: false,
    }
  }
  const left = here?.left
    ? `${here.left === 1 ? "queda 1" : `quedan ${here.left}`} en tu ${choice.size}${choice.color && product.colors.length > 1 ? ` en ${choice.color}` : ""}`
    : null
  const andLeft = left ? ` y ${left}` : ""
  const shown = shownPrice(page, choice)
  if (product.state === "clearance" && shown)
    return {
      text: `¡Está en Liquidación! ${m(shown.priceCents)} precio final${andLeft}.`,
      action: null,
      promo: true,
    }
  const promo = promotionFor(page, choice)
  if (promo) {
    const { name, percentOff, until } = promo.promotion
    const cut = percentOff ? `${percentOff} % menos` : "precio especial"
    const untilText = until ? ` hasta el ${until}` : ""
    if (promo.sizes?.length)
      return {
        text: `¡${name}! ${cut} en ${promo.sizes.length === 1 ? "la" : "las"} ${listOf(promo.sizes)}${untilText}.`,
        action: null,
        promo: true,
      }
    if (shown && shown.priceCents < shown.listCents)
      return {
        text: `¡${name}! Hoy está ${m(shown.priceCents)} en vez de ${m(shown.listCents)}: te ahorras ${m(shown.listCents - shown.priceCents)}${andLeft}.`,
        action: null,
        promo: true,
      }
    return {
      text: `¡${name}! ${cut}${untilText}${andLeft}.`,
      action: null,
      promo: true,
    }
  }
  if (left)
    return { text: `${left[0]!.toUpperCase()}${left.slice(1)}.`, action: null, promo: false }
  if (product.stateText) return { text: `${product.stateText}.`, action: null, promo: false }
  const fact = product.sections.details[0]
  if (fact)
    return { text: `${fact.label}: ${fact.value.toLowerCase()}.`, action: null, promo: false }
  return {
    text: `Pregúntame lo que quieras de ${product.name.toLowerCase()}.`,
    action: null,
    promo: false,
  }
}

/** «35, 36 y 37». */
const listOf = (items: string[]) =>
  items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} y ${items.at(-1)}`

/** Lo que cuesta llegar con una forma de entrega, antes de saber la zona: el menor. */
export function deliveryFrom(d: ShowcaseDelivery): number | null {
  if (d.cost === "free") return 0
  if (d.cost === "fixed") return d.priceCents ?? 0
  if (d.cost === "by_zone" && d.zones.length) return Math.min(...d.zones.map((z) => z.priceCents))
  return null
}

/** Lo que falta para que venza lo acordado, como un reloj («23:59:55»). */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return [Math.floor(s / 3600), Math.floor((s % 3600) / 60), s % 60]
    .map((x) => String(x).padStart(2, "0"))
    .join(":")
}

/** Desde cuánto es gratis el envío en la tienda; null si ninguna entrega lo ofrece. */
export function storeFreeFrom(store: Showcase["store"]): number | null {
  for (const d of store.deliveries) {
    if (d.freeFromCents && d.freeFromCents > 0) return d.freeFromCents
  }
  return null
}

function primaryDeliveryTitle(d: ShowcaseDelivery | undefined): string | null {
  if (!d) return null
  const inPlace = /\ben\s+[A-ZÁÉÍÓÚÑ][\wáéíóúñ ]+/i.exec(d.name)?.[0] ?? ""
  if (/mañana|24\s*h/i.test(d.eta)) return `Llega mañana${inPlace ? ` ${inPlace}` : ""}`
  if (/hoy|mismo día/i.test(d.eta)) return `Llega hoy${inPlace ? ` ${inPlace}` : ""}`
  if (d.eta) return `${d.name} · ${d.eta}`
  return d.name
}

/** «Yape, tarjeta o al recibir»: varias cosas, con «o» antes de la última. */
const orList = (items: string[]) =>
  items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} o ${items.at(-1)}`

/** Cómo se paga ya, en palabras de la clienta (sin lo que se paga al recibir). */
function payWords(payments: string[]): string[] {
  const clean = payments
    .filter((p) => !/recibir|contra\s*entrega/i.test(p))
    .slice(0, 3)
    .map((p) =>
      /mercado\s*pago|link|tarjeta|culqi|izipay|niubiz|en\s*l[ií]nea/i.test(p) ? "tarjeta" : p,
    )
    // En medio de la frase: «transferencia BCP», no «Transferencia BCP»; las marcas quedan igual.
    .map((p) =>
      /^(transferencia|efectivo|dep[oó]sito|pago)\b/i.test(p)
        ? p.charAt(0).toLocaleLowerCase("es") + p.slice(1)
        : p,
    )
  return [...new Set(clean)]
}

function shortPayments(payments: string[]): string {
  const uniq = payWords(payments)
  if (!uniq.length) return payments.slice(0, 2).join(" o ")
  return orList(uniq)
}

/** La línea corta bajo el nombre de la tienda en la cabecera. */
export function storeTagline(store: Showcase["store"]): string {
  const first = primaryDeliveryTitle(store.deliveries[0])
  const pay = store.hasOnDelivery
    ? "Pagas al recibir."
    : store.payments.length
      ? `Pagas con ${shortPayments(store.payments)}.`
      : ""
  return [first ? `${first}.` : "", pay].filter(Boolean).join(" ")
}

/** Las 4 cajas de beneficios de la portada en computadora, solo con lo que la tienda configuró. */
export function storeBenefits(
  store: Showcase["store"],
  formatMoney: (cents: number) => string,
): { title: string; sub: string }[] {
  const out: { title: string; sub: string }[] = []
  const primary = store.deliveries[0]
  const parcel = store.deliveries.find(
    (d) => d.type === "ParcelService" || /agencia|provincia/i.test(d.name),
  )
  const freeFrom = storeFreeFrom(store)
  if (primary) {
    out.push({
      title: primaryDeliveryTitle(primary) ?? primary.name,
      sub:
        primary.eta && !/mañana|hoy/i.test(primary.eta) ? primary.eta : "Eliges el día y la hora",
    })
  }
  if (freeFrom) {
    out.push({
      title: `Envío gratis desde ${formatMoney(freeFrom)}`,
      sub: parcel ? `${parcel.name}${parcel.eta ? ` · ${parcel.eta}` : ""}` : "En zonas de reparto",
    })
  } else if (parcel && parcel !== primary) {
    out.push({ title: parcel.name, sub: parcel.eta || "Envíos por agencia" })
  }
  if (store.payments.length) {
    const label = shortPayments(store.payments)
    out.push({
      title: label.charAt(0).toUpperCase() + label.slice(1),
      sub: store.hasOnDelivery ? "También al recibir" : "Pago directo y seguro",
    })
  }
  out.push({
    title: store.returnHeadline ?? "Atención con Sofi",
    sub: "Sofi lo coordina contigo",
  })
  return out.slice(0, 4)
}

const WEEKDAYS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]
function openingSummary(hours: NonNullable<ShowcaseDelivery["openingHours"]>[number]): string {
  const days = [...hours.days].sort((a, b) => a - b)
  const span =
    days.length > 2 && days.every((d, i) => i === 0 || d === days[i - 1]! + 1)
      ? `${WEEKDAYS[days[0]! - 1]} a ${WEEKDAYS[days.at(-1)! - 1]}`
      : days.map((d) => WEEKDAYS[d - 1]).join(", ")
  const fmt = (mins: number) => {
    const h = Math.floor(mins / 60) % 24
    const m = mins % 60
    const p = h < 12 ? "a. m." : "p. m."
    const h12 = h % 12 || 12
    return `${m ? `${h12}:${String(m).padStart(2, "0")}` : h12} ${p}`
  }
  return `${span}, ${fmt(hours.opens)} a ${fmt(hours.closes)}`
}

/** La línea de dirección y horario del pie de la tienda, con lo guardado en Entregas y Datos. */
export function storeFooterInfo(store: Showcase["store"]): string {
  const pickup = store.deliveries.find(
    (d) => d.type === "OnSitePickup" || /recojo|tienda/i.test(d.name),
  )
  const parts = [store.name]
  if (pickup?.details) parts.push(pickup.details)
  if (pickup?.openingHours?.[0]) parts.push(openingSummary(pickup.openingHours[0]))
  return parts.join(" · ")
}
