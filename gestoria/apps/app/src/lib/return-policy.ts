/**
 * La política de cambios y devoluciones de la tienda (lienzo de Pedidos, tablero 11): lo que manda
 * el servidor (`apps/api/src/return-policy.ts`, `return-cases.ts`) y las palabras de cada opción de la
 * pantalla. Lo que dice Sofi con ella («Así lo dice Sofi») lo arma siempre el servidor: son las
 * mismas frases que usará con la clienta, nunca un texto de aquí.
 */

export type ReturnRubro = "calzado" | "ropa" | "cosmetica" | "tecnologia" | "hogar"
export type NotExchanged = "abierto" | "interior" | "medida" | "sello"

export interface ReturnPolicy {
  rubro: ReturnRubro
  exchanges: boolean
  refunds: "si" | "falla" | "no"
  exchangeDays: number
  refundDays: number
  faultDays: number
  unused: boolean
  withTag: boolean
  withBox: boolean
  notExchanged: NotExchanged[]
  onSale: "normal" | "solo_cambio" | "no"
  money: "medio" | "saldo" | "elige"
  offerFirst: "saldo" | "medio"
  creditMonths: 6 | 12 | null
  returnShipping: "tienda" | "clienta" | "falla"
  freeExchanges: number
  byCourier: boolean
  atStore: boolean
  byAgency: boolean
  refundWhen: "revisar" | "recoger" | "falla_foto"
  noStock: "otra_saldo_dev" | "saldo_otra_dev" | "otra_dev_saldo"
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
  option("si", "Sí"),
  option("falla", "Solo por falla"),
  option("no", "No"),
] as const

export const DAY_OPTIONS = [3, 7, 15, 30].map((d) => option(String(d), `${d} días`))

export const FAULT_OPTIONS = [30, 90, 180, 365].map((d) =>
  option(String(d), d === 365 ? "1 año de garantía" : `${d} días de garantía`),
)

export const NOT_EXCHANGED_OPTIONS = [
  option("abierto", "Cosmética abierta o usada"),
  option("interior", "Ropa interior y de baño"),
  option("medida", "Lo hecho a medida"),
  option("sello", "Lo que tiene el sello roto (sin falla)"),
] as const

export const ON_SALE_OPTIONS = [
  option("normal", "Se cambia y se devuelve igual"),
  option("solo_cambio", "Solo cambio"),
  option("no", "No se cambia"),
] as const

export const MONEY_OPTIONS = [
  option("elige", "Que elija la clienta"),
  option("saldo", "Como saldo a favor"),
  option("medio", "Por el mismo medio"),
] as const

export const FIRST_OPTIONS = [
  option("saldo", "El saldo a favor"),
  option("medio", "Devolverlo por el mismo medio"),
] as const

export const CREDIT_OPTIONS = [
  option("6", "A los 6 meses"),
  option("12", "Al año"),
  option("no", "No vence"),
] as const

export const WHEN_OPTIONS = [
  option("revisar", "Después de recibir y revisar"),
  option("recoger", "Al recoger"),
  option("falla_foto", "Con falla clara y su foto, al aprobar"),
] as const

export const SHIPPING_OPTIONS = [
  option("falla", "La tienda, solo si es falla"),
  option("clienta", "La clienta"),
  option("tienda", "La tienda"),
] as const

export const FREE_OPTIONS = [option("0", "Ninguno"), option("1", "El primero")] as const

export const NO_STOCK_OPTIONS = [
  option("otra_saldo_dev", "Otra talla o color, saldo a favor, devolución"),
  option("saldo_otra_dev", "Saldo a favor, otra talla o color, devolución"),
  option("otra_dev_saldo", "Otra talla o color, devolución, saldo a favor"),
] as const

/** La política en una línea, para «Lo que falta» de Configuración. */
export function policySummary(policy: Pick<ReturnPolicy, "exchangeDays" | "refunds">): string {
  const refunds =
    policy.refunds === "si"
      ? "devoluciones de dinero"
      : policy.refunds === "falla"
        ? "dinero solo por falla"
        : "sin devoluciones de dinero"
  return `Cambios hasta ${policy.exchangeDays} días · ${refunds}`
}
