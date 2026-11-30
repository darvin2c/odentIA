/**
 * La política de cambios y devoluciones de la tienda (lienzo de Pedidos, tablero 11): lo que manda
 * el servidor (`apps/api/src/return-policy.ts`, `return-cases.ts`) y las palabras de cada opción de la
 * pantalla. Lo que dice Sofi con ella («Así lo dice Sofi») lo arma siempre el servidor: son las
 * mismas frases que usará con la clienta, nunca un texto de aquí.
 */

export type ReturnRubro = "footwear" | "clothing" | "cosmetics" | "technology" | "home"
export type NotExchanged = "opened" | "underwear" | "custom_made" | "broken_seal"

export interface ReturnPolicy {
  rubro: ReturnRubro
  exchanges: boolean
  refunds: "yes" | "fault" | "no"
  exchangeDays: number
  refundDays: number
  /** La garantía de la tienda: la que vale para todo producto que no diga otra (plazo ISO 8601). */
  warranty: "custom" | "none"
  warrantyDuration: string | null
  warrantyCovers: string | null
  unused: boolean
  withTag: boolean
  withBox: boolean
  notExchanged: NotExchanged[]
  onSale: "normal" | "exchange_only" | "no"
  money: "original_method" | "store_credit" | "customer_choice"
  offerFirst: "store_credit" | "original_method"
  creditMonths: 6 | 12 | null
  returnShipping: "store" | "customer" | "fault"
  freeExchanges: number
  byCourier: boolean
  atStore: boolean
  byAgency: boolean
  refundWhen: "on_review" | "on_pickup" | "fault_photo"
  noStock: "other_credit_refund" | "credit_other_refund" | "other_refund_credit"
}

export interface PolicyExample {
  id: "envio" | "plazo" | "dinero"
  title: string
  customer: string
  said: string
  inside: boolean
  outside: string | null
  sofi: string
}

export interface PolicyScreen {
  policy: ReturnPolicy
  saved: boolean
  recommended: Record<ReturnRubro, ReturnPolicy>
  rubros: Record<ReturnRubro, string>
  examples: PolicyExample[]
  lines: string[]
}

export interface PolicyPreview {
  examples: PolicyExample[]
  lines: string[]
  fields: Record<string, string>
}

const option = <T extends string>(value: T, label: string) => ({ value, label })

export const REFUND_OPTIONS = [
  option("yes", "Sí"),
  option("fault", "Solo por falla"),
  option("no", "No"),
] as const

export const DAY_OPTIONS = [3, 7, 15, 30].map((d) => option(String(d), `${d} días`))

export const NOT_EXCHANGED_OPTIONS = [
  option("opened", "Cosmética abierta o usada"),
  option("underwear", "Ropa interior y de baño"),
  option("custom_made", "Lo hecho a medida"),
  option("broken_seal", "Lo que tiene el sello roto (sin falla)"),
] as const

export const ON_SALE_OPTIONS = [
  option("normal", "Se cambia y se devuelve igual"),
  option("exchange_only", "Solo cambio"),
  option("no", "No se cambia"),
] as const

export const MONEY_OPTIONS = [
  option("customer_choice", "Que elija la clienta"),
  option("store_credit", "Como saldo a favor"),
  option("original_method", "Por el mismo medio"),
] as const

export const FIRST_OPTIONS = [
  option("store_credit", "El saldo a favor"),
  option("original_method", "Devolverlo por el mismo medio"),
] as const

export const CREDIT_OPTIONS = [
  option("6", "A los 6 meses"),
  option("12", "Al año"),
  option("no", "No vence"),
] as const

export const WHEN_OPTIONS = [
  option("on_review", "Después de recibir y revisar"),
  option("on_pickup", "Al recoger"),
  option("fault_photo", "Con falla clara y su foto, al aprobar"),
] as const

export const SHIPPING_OPTIONS = [
  option("fault", "La tienda, solo si es falla"),
  option("customer", "La clienta"),
  option("store", "La tienda"),
] as const

export const FREE_OPTIONS = [option("0", "Ninguno"), option("1", "El primero")] as const

export const NO_STOCK_OPTIONS = [
  option("other_credit_refund", "Otra talla o color, saldo a favor, devolución"),
  option("credit_other_refund", "Saldo a favor, otra talla o color, devolución"),
  option("other_refund_credit", "Otra talla o color, devolución, saldo a favor"),
] as const

/** La política en una línea, para «Lo que falta» de Configuración. */
export function policySummary(policy: Pick<ReturnPolicy, "exchangeDays" | "refunds">): string {
  const refunds =
    policy.refunds === "yes"
      ? "devoluciones de dinero"
      : policy.refunds === "fault"
        ? "dinero solo por falla"
        : "sin devoluciones de dinero"
  return `Cambios hasta ${policy.exchangeDays} días · ${refunds}`
}
