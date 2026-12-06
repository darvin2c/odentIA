/**
 * Lo que la pantalla sabe de la configuración de una tienda (paso B3): sus tipos, como los dice
 * el servidor, y sus nombres para la persona. Qué vale y qué no lo decide el servidor.
 */
import type { ProductIndustry } from "./product"

export type PaymentTypeCode = "68" | "30" | "48" | "10" | "1"
export type PaymentCollection = "link" | "proof" | "on_delivery"

export interface PaymentMethod {
  id: string
  name: string
  typeCode: PaymentTypeCode
  collection: PaymentCollection
  details: string
  isActive: boolean
}

/** Al recibir en efectivo: el único medio con vuelto («¿Con cuánto paga?»). */
export function cashOnDoor(method: Pick<PaymentMethod, "collection" | "typeCode"> | undefined) {
  return method?.collection === "on_delivery" && method.typeCode === "10"
}

export type DeliveryType =
  | "DeliveryModeOwnFleet"
  | "OnSitePickup"
  | "ParcelService"
  | "DeliveryModeMail"
  | "LockerDelivery"
export type DeliveryCost = "free" | "fixed" | "by_zone" | "negotiated"

/** Cuándo llega lo de una zona: hoy antes de la hora de corte, al día siguiente o en días fijos. */
export type ZoneLead = "today" | "tomorrow" | "days"

/**
 * Una zona de reparto: sus distritos por su código UBIGEO del INEI, su precio, cuándo llega (la
 * hora de corte en minutos desde las 00:00 de la tienda; los días, 1 lunes … 7 domingo), sus
 * franjas (de las de la tienda), si acepta pago al recibir y si le alcanza el envío gratis.
 */
export interface DeliveryZone {
  name: string
  priceCents: number
  districts: string[]
  lead: ZoneLead
  cutoff: number | null
  weekdays: number[]
  slots: { start: number; end: number }[]
  payOnDelivery: boolean
  freeShipping: boolean
  /** Con anillos (sin distritos que usar): hasta cuántos km del punto de despacho. */
  maxKm?: number | null
}

export interface OpeningHours {
  days: number[]
  opens: number
  closes: number
}

export type ReadyIn = "1h" | "2h" | "next_day"
export type Freight = "on_pickup" | "upfront"

export interface DeliveryMethod {
  id: string
  name: string
  type: DeliveryType
  details: string
  cost: DeliveryCost
  priceCents: number | null
  zones: DeliveryZone[]
  eta: string
  acceptsPayOnDelivery: boolean
  maxDiscountCents: number | null
  freeFromCents: number | null
  openingHours: OpeningHours[]
  readyIn: ReadyIn | null
  agencies: string[]
  freight: Freight | null
  freightCents: number | null
  isActive: boolean
  /** La versión que se tiene a la vista: guardar sobre una vieja se rechaza. */
  updatedAt: string
}

/** Los tipos de UN/CEFACT 4461, con su nombre. */
export const PAYMENT_TYPES: Record<PaymentTypeCode, string> = {
  "68": "Billetera o pago en línea",
  "30": "Transferencia",
  "48": "Tarjeta",
  "10": "Efectivo",
  "1": "Otro",
}

/** Cómo se confirma el pago, en el orden en que cobra Sofi. */
export const COLLECTIONS: Record<PaymentCollection, { name: string; hint: string }> = {
  link: {
    name: "En línea",
    hint: "Paga en línea y se confirma solo. Tu pasarela se conecta en Integraciones.",
  },
  proof: {
    name: "Pide comprobante",
    hint: "Sofi pide la captura y alguien del equipo confirma el pago.",
  },
  on_delivery: {
    name: "Se cobra al entregar",
    hint: "Solo con las formas de entrega que aceptan pago al recibir.",
  },
}

/** La lista `DeliveryMethod` de Schema.org, con su nombre. */
export const DELIVERY_TYPES: Record<DeliveryType, string> = {
  DeliveryModeOwnFleet: "Reparto propio",
  OnSitePickup: "Recojo en tienda",
  ParcelService: "Por agencia o courier",
  DeliveryModeMail: "Por correo",
  LockerDelivery: "Casillero o punto de recojo",
}

export const DELIVERY_COSTS: Record<DeliveryCost, string> = {
  free: "Gratis",
  fixed: "Precio fijo",
  by_zone: "Por zona",
  negotiated: "Se acuerda en el chat",
}

export interface ProductOption {
  name: string
  values: string[]
}

export interface CatalogItem {
  id: string
  name: string
  category: string | null
  listPriceCents: number
  minPriceCents: number | null
  options: ProductOption[]
  /** Cuál de las opciones es el color (sus filas en la cuadrícula); null si no tiene. */
  colorOption: number | null
  industry: ProductIndustry | null
  colors: { value: string; hex: string | null; hex2: string | null }[]
  state:
    | "in_stock"
    | "out_of_stock"
    | "made_to_order"
    | "limited_capacity"
    | "presale"
    | "clearance"
    | "discontinued"
  /** Qué tan lista está para Sofi (`readinessOf` del servidor, la misma de la ficha). */
  readiness: {
    level: "basica" | "falta_poco" | "lista"
    sellsAlone: boolean
    complete: boolean
    done: number
    total: number
    neededMissing: number
    /** El primer nivel que falta (1, 2 o 3) y qué cosas; nulo si no falta nada. */
    firstLevel: 1 | 2 | 3 | null
    firstMissing: string[]
  }
  variantCount: number
  stock: number
  /** Cuántas variantes están en 0. */
  soldOut: number
  fromCents: number
  toCents: number
  /** El precio de venta de hoy, desde (con su promoción, el que da Sofi); nulo si no se vende. */
  saleFromCents: number | null
  photoId: string | null
  /** De cuánto a cuánto cuestan sus variantes, del kardex; solo con `costs.view`. */
  cost: { fromCents: number; toCents: number } | null
}

export interface Variant {
  id: string
  optionValues: string[]
  sku: string
  priceCents: number | null
  photoId: string | null
  stock: number
}

export type CostWarning =
  | { kind: "perdida"; costCents: number; lossCents: number }
  | { kind: "cerca"; costCents: number; marginCents: number }

export interface QuantityPrice {
  minQuantity: number
  unitPriceCents: number
}

export interface Promotion {
  name: string
  percentOff: number
  startsOn: string
  endsOn: string
}

export type Relation = "similar" | "matches"

export interface ProductDetail {
  id: string
  name: string
  category: string | null
  description: string
  listPriceCents: number
  minPriceCents: number | null
  options: ProductOption[]
  variants: Variant[]
  photos: { id: string; position: number }[]
  quantityPrices: QuantityPrice[]
  promotions: Promotion[]
  links: { productId: string; kind: Relation; name: string }[]
  fromCents: number
  toCents: number
  costCents: number | null
  costWarning: CostWarning | null
}

/** Un movimiento del kardex, con su costo (solo con `costs.view`). */
export interface Movement {
  id: string
  kind:
    | "entry"
    | "sale"
    | "cancellation"
    | "adjustment"
    | "return"
    | "damaged"
    | "warranty"
    | "cost_correction"
  quantity: number
  balance: number
  /** Lo que costó cada unidad del movimiento; en una corrección, el costo nuevo. */
  unitCostCents: number | null
  /** El costo promedio que quedó. */
  averageCents: number | null
  reason: string | null
  reference: string | null
  createdAt: string
  actorName: string | null
}

/** Un movimiento de la pestaña Inventario: con su producto y el promedio de antes. */
export interface StoreMovement extends Movement {
  productId: string
  productName: string
  variantName: string
  sku: string
  previousAverageCents: number | null
}

export const MOVEMENT_NAMES: Record<Movement["kind"], string> = {
  entry: "Entrada",
  sale: "Venta",
  cancellation: "Venta anulada",
  adjustment: "Ajuste",
  return: "Devolución",
  damaged: "Dañado",
  warranty: "Garantía con el proveedor",
  cost_correction: "Corrección de costo",
}

/** Los formatos de cada moneda se arman una vez: una lista larga los pide fila a fila. */
const digitsOf = new Map<string, number>()
const formats = new Map<string, Intl.NumberFormat>()

/** Cuántos decimales tiene la moneda (ISO 4217): dos en PEN, cero en CLP. */
export function fractionDigits(currency: string): number {
  let digits = digitsOf.get(currency)
  if (digits === undefined) {
    digits =
      new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions()
        .maximumFractionDigits ?? 2
    digitsOf.set(currency, digits)
  }
  return digits
}

/** «S/ 129» o «S/ 129.90»: sin decimales cuando no los tiene. */
export function money(cents: number, currency: string): string {
  const digits = fractionDigits(currency)
  const shown = cents % 10 ** digits === 0 ? 0 : digits
  const key = `${currency}:${shown}`
  let format = formats.get(key)
  if (!format) {
    format = new Intl.NumberFormat("es-PE", {
      style: "currency",
      currency,
      minimumFractionDigits: shown,
      maximumFractionDigits: shown,
    })
    formats.set(key, format)
  }
  // Lo negativo con el signo menos (U+2212), como en el resto de la app: «−S/ 6», no «-S/ 6».
  if (cents < 0) return `−${format.format(-cents / 10 ** digits)}`
  return format.format(cents / 10 ** digits)
}

/** El precio como lo dirá Sofi: el exacto, o «desde» si las variantes cuestan distinto. */
export function priceRange(from: number, to: number, currency: string): string {
  return from === to ? money(from, currency) : `Desde ${money(from, currency)}`
}

/** Lo que escribe la persona en un campo de monto («129», «129,90»); null si no se lee. */
export function readMoney(text: string, currency: string): number | null {
  const match = /^(\d{1,9})(?:[.,](\d+))?$/.exec(text.trim().replace(/\s+/g, ""))
  const digits = fractionDigits(currency)
  if (!match || (match[2] ?? "").length > digits) return null
  return Number(match[1]) * 10 ** digits + Number((match[2] ?? "").padEnd(digits, "0") || "0")
}

/** Un monto guardado, para ponerlo en un campo. */
export function moneyInput(cents: number | null, currency: string): string {
  if (cents === null) return ""
  const digits = fractionDigits(currency)
  const value = cents / 10 ** digits
  return cents % 10 ** digits === 0 ? String(value) : value.toFixed(digits)
}

/** El símbolo de la moneda, para poner junto al campo. */
export { currencySymbol } from "../../../api/src/money"

/** «35 a 42» si son números seguidos; si no, separados por comas. */
export function valuesSummary(values: string[]): string {
  // Solo números de hasta tres cifras y sin ceros delante, los que «35 a 42» vuelve a armar igual.
  const numbers = values.map((v) => (/^(0|[1-9]\d{0,2})$/.test(v) ? Number(v) : Number.NaN))
  const consecutive =
    values.length > 2 &&
    numbers.every((n, i) => Number.isInteger(n) && (i === 0 || n === numbers[i - 1]! + 1))
  return consecutive ? `${values[0]} a ${values.at(-1)}` : values.join(", ")
}

/** «Color: blanca, negra · Talla: 35 a 42». */
export function optionsSummary(options: ProductOption[]): string {
  return options.map((option) => `${option.name}: ${valuesSummary(option.values)}`).join(" · ")
}

export function variantName(variant: { optionValues: string[] }): string {
  return variant.optionValues.join(" · ") || "Única"
}
