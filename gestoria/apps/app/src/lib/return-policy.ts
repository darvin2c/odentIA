/**
 * La política de cambios y devoluciones de la tienda (lienzo «Cambios y devoluciones, en dos»): lo
 * que manda el servidor (`apps/api/src/return-policy.ts`, `return-cases.ts`) y las palabras de cada
 * pregunta de la pantalla. Lo que lee la clienta lo arma siempre el servidor (`customer`): es el
 * mismo texto de la tienda en línea, del carrito, del pedido y de Sofi, nunca uno de aquí.
 */

export type NotExchanged = "opened" | "underwear" | "custom_made" | "broken_seal"
export type PickupPayer = "customer" | "store"
export type RefundWhen = "on_review" | "on_pickup" | "fault_photo"
export type PolicyPart = "lines" | "fault" | "how" | "rules" | "note"
/** Cómo recupera lo que pagó en una devolución: saldo a favor, su dinero o lo elige ella. */
export type ReturnMoney = "credit" | "refund" | "choice"
export type RuleKind = "none" | "exchange_only" | "exchange_or_credit" | "days" | "condition"

export interface ReturnPolicy {
  exchanges: boolean
  exchangeDays: number
  exchangeCost: "free" | "shipping" | "fee"
  exchangeFeeCents: number
  exchangeFeeAtStore: boolean
  freeExchanges: number
  priceUp: "any" | "same_or_more"
  priceDown: "credit" | "refund" | "keep"
  /** Devolución: sí o no, su plazo, quién paga el recojo y cómo recupera lo que pagó. */
  returns: boolean
  returnDays: number
  returnPickup: PickupPayer
  returnMoney: ReturnMoney
  creditMonths: number | null
  refundWhen: RefundWhen
  warranty: "custom" | "none"
  warrantyDuration: string | null
  warrantyCovers: string | null
  faultOffer: "choice" | "exchange_only" | "review"
  faultShipping: PickupPayer
  faultWhen: RefundWhen
  unused: boolean
  withTag: boolean
  withBox: boolean
  byCourier: boolean
  atStore: boolean
  byAgency: boolean
  note: string | null
}

/** Una regla de «Productos con otra regla». */
export interface ReturnRule {
  target: "category" | "product" | "on_sale" | "group"
  category: string | null
  productId: string | null
  productName?: string | null
  groupKey: NotExchanged | null
  kind: RuleKind
  days: number | null
  condition: string | null
}

/** Una de las tres líneas que lee la clienta, con lo que cuesta entre `**`. */
export interface CustomerLine {
  key: "exchange" | "return" | "fault"
  on: boolean
  title: string
  until: string | null
  text: string
  more: string | null
}

/**
 * La garantía de un producto como la lee la clienta: su nombre, su plazo y qué le ofrecen. `on` falso:
 * se vende sin garantía.
 */
export interface CustomerWarranty {
  name: string
  on: boolean
  until: string | null
  text: string
  more: string | null
}

/** Lo que lee la clienta: en la tienda en línea, el carrito, su pedido y lo que dice Sofi. */
export interface CustomerPolicy {
  headline: string | null
  lines: CustomerLine[]
  /**
   * La garantía producto por producto (en el pedido y en la ficha, la de lo que compró o mira; reemplaza
   * la línea de la tienda). Nulo: solo la de la tienda.
   */
  warranties?: CustomerWarranty[] | null
  how: string
  rules: string | null
  note: string | null
  footer: string
}

export interface RuleSuggestion {
  why: string
  rules: Pick<ReturnRule, "target" | "category" | "kind" | "condition">[]
}

export interface PolicyScreen {
  policy: ReturnPolicy
  rules: ReturnRule[]
  /** Sofi la usa desde que la tienda tocó «Usar esta política». */
  adopted: boolean
  saved: boolean
  reviewed: PolicyPart[]
  /** La recomendada para lo que vende (con las formas de devolver de Entregas). */
  recommended: ReturnPolicy
  suggestions: RuleSuggestion[]
  categories: { name: string; products: number }[]
  ways: { courier: boolean; store: boolean; parcel: boolean }
  /** El envío normal, hoy: del más barato al más caro de Entregas. */
  shippingRange: { minCents: number; maxCents: number } | null
  currency: string
  /** Quién aprueba los cambios (Tus agentes › Sofi). */
  approver: "person" | "sofi"
  customer: CustomerPolicy
  noteProblem: string | null
  /** «Así lo lee tu clienta»: el texto de las dos páginas de la tienda en línea (tablero 08). */
  pages: PolicyPages
}

/** Un bloque del texto de una página: un título o un párrafo, con lo importante entre `**`. */
export interface PolicyPageBlock {
  kind: "h" | "p"
  text: string
}

/** El texto de las dos páginas, como lo guarda la base. */
export interface PolicyPageText {
  returns: PolicyPageBlock[]
  warranty: PolicyPageBlock[]
  /** Lo escribió la IA o lo corrigió una persona. */
  by: "ai" | "person"
  basis: string
  missing: string[]
  writtenBy: string
  writtenAt: string
}

export interface PolicyPages {
  /** Nulo: todavía no hay texto (la IA lo está escribiendo, o no hay IA). */
  text: PolicyPageText | null
  /** Si se escribió con la política de hoy; si no, quedó atrás. */
  current: boolean
  /** Lo que la clienta va a preguntar y la política no dice (se escribe en la nota). */
  missing: string[]
  /** Si la IA está disponible para escribirlo. */
  ai: boolean
  /** La IA no pudo escribir las de la política de hoy (lo vuelve a intentar sola en unos minutos). */
  failed: boolean
}

export interface PolicyPreview {
  customer: CustomerPolicy
  fields: Record<string, string>
  noteProblem: string | null
}

const option = <const V extends string>(value: V, label: string, description?: string) => ({
  value,
  label,
  ...(description ? { description } : {}),
})

/** Los plazos de la pantalla; «Otro» deja escribir el número. */
export const DAY_PRESETS = [3, 7, 15, 30] as const

export const COST_OPTIONS = [
  option("free", "Nada: cambiar es gratis", "El envío del cambio lo pone la tienda"),
  option("shipping", "El envío del cambio"),
  option("fee", "Un monto fijo por cambio", "Tú pones cuánto. No paga envío aparte"),
] as const

export const PRICE_UP_OPTIONS = [
  option("any", "Por cualquiera. Si cuesta más, paga la diferencia"),
  option("same_or_more", "Solo por uno de igual o mayor valor"),
] as const

export const PRICE_DOWN_OPTIONS = [
  option(
    "credit",
    "Le queda como saldo a favor",
    "Es parte del cambio: vale aunque la devolución esté en «No»",
  ),
  option("refund", "Se le devuelve su dinero"),
  option("keep", "No se devuelve"),
] as const

export const RETURN_MONEY_OPTIONS = [
  option(
    "credit",
    "Saldo a favor para otra compra",
    "Se descuenta solo en su próxima compra y sale en su ficha",
  ),
  option("refund", "Su dinero, por el mismo medio con que pagó"),
  option("choice", "Ella elige: saldo a favor o su dinero"),
] as const

export const CREDIT_MONTHS_OPTIONS = [
  option("6", "A los 6 meses"),
  option("12", "Al año"),
  option("no", "No vence"),
] as const

export const WHEN_OPTIONS = [
  option("on_review", "Después de recibir y revisar el producto"),
  option("on_pickup", "Apenas lo recoge el repartidor"),
] as const

/** La garantía: lo que se le ofrece si le llegó fallado (sin la palabra «devolución»). */
export const FAULT_OFFER_OPTIONS = [
  option("choice", "Se lo cambias o le devuelves su dinero: elige ella"),
  option("exchange_only", "Solo se lo cambias"),
  option("review", "Lo revisa una persona de tu equipo"),
] as const

export const FAULT_SHIPPING_OPTIONS = [
  option("store", "La tienda"),
  option("customer", "La clienta"),
] as const

/**
 * Las reglas que se ofrecen: las que se cumplen siempre. «Cambio, o devolución con saldo a favor» y
 * «con una condición» ya no se ofrecen; las que ya están guardadas se siguen cumpliendo y se leen con
 * `RULE_KIND_WORDS`.
 */
export const RULE_KIND_OPTIONS = [
  option("none", "Ni cambio ni devolución"),
  option("exchange_only", "Solo cambio"),
  option("days", "Otro plazo", "Para el cambio y la devolución que tengas encendidos"),
] as const

/** Cada regla, en las palabras de la fila. */
const RULE_KIND_WORDS: Record<Exclude<RuleKind, "days" | "condition">, string> = {
  none: "ni cambio ni devolución",
  exchange_only: "solo cambio",
  exchange_or_credit: "cambio, o devolución con saldo a favor",
}

/** «Lo que no se cambia» de antes: sigue como regla de la lista y en el caso a mano. */
export const NOT_EXCHANGED_OPTIONS = [
  option("opened", "Lo que ya se abrió"),
  option("underwear", "Ropa interior y de baño"),
  option("custom_made", "Lo hecho a medida"),
  option("broken_seal", "Lo que perdió su sello"),
] as const

/** El nombre de cada parte de la pantalla (cajón, «Revisada» y avisos). */
export const PART_NAMES: Record<PolicyPart, string> = {
  lines: "Cambio y devolución",
  fault: "Garantía de la tienda",
  how: "Cómo lo devuelve",
  rules: "Productos con otra regla",
  note: "Nota para tu clienta",
}

/** A quién aplica una regla, en palabras. */
export function ruleTarget(rule: ReturnRule): string {
  if (rule.target === "on_sale") return "Lo que se vendió en oferta"
  if (rule.target === "product") return rule.productName ?? "Un producto"
  if (rule.target === "group")
    return NOT_EXCHANGED_OPTIONS.find((o) => o.value === rule.groupKey)?.label ?? "Otros"
  return rule.category ?? "Una categoría"
}

/**
 * A quién se aplica una regla, para no tener dos para lo mismo: como el servidor, la categoría sin
 * tildes ni mayúsculas.
 */
export function ruleTargetKey(
  rule: Pick<ReturnRule, "target" | "category" | "productId" | "groupKey">,
): string {
  if (rule.target === "category")
    return `category:${(rule.category ?? "")
      .normalize("NFD")
      .replace(/\p{M}/gu, "")
      .toLocaleLowerCase("es")
      .trim()}`
  if (rule.target === "product") return `product:${rule.productId}`
  if (rule.target === "group") return `group:${rule.groupKey}`
  return "on_sale"
}

/** La regla, en las palabras de la política. «Otro plazo» vale para los dos: «plazo de N días». */
export function ruleText(rule: Pick<ReturnRule, "kind" | "days" | "condition">): string {
  if (rule.kind === "days") return `plazo de ${rule.days ?? 0} días`
  if (rule.kind === "condition") return `«${rule.condition ?? ""}»`
  return RULE_KIND_WORDS[rule.kind]
}

/** Lo que recupera en una devolución, en pocas palabras. */
export const RETURN_MONEY_WORDS: Record<ReturnMoney, string> = {
  credit: "con saldo a favor",
  refund: "con su dinero",
  choice: "saldo a favor o su dinero",
}

/** El resumen de «Configuración»: el cambio y la devolución. */
export function policySummary(policy: {
  exchanges: boolean
  exchangeDays: number
  returns: boolean
  returnDays: number
  returnMoney: ReturnMoney
}): string {
  return [
    policy.exchanges ? `Cambio hasta ${policy.exchangeDays} días` : "Sin cambio",
    policy.returns
      ? `devolución hasta ${policy.returnDays} días, ${RETURN_MONEY_WORDS[policy.returnMoney]}`
      : "sin devolución",
  ].join(" · ")
}
