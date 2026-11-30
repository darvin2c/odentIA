/**
 * La política de pago al recibir de la tienda (lienzo de Pedidos, tablero 12; Configuración ›
 * Cobros): lo que manda el servidor (`apps/api/src/on-delivery.ts`) y las palabras de cada opción de
 * la pantalla. Lo que dice Sofi con ella («Así lo dice Sofi») lo arma siempre el servidor: son las
 * mismas frases que usará con la clienta, nunca un texto de aquí.
 */
import type { DeliveryType } from "./store"
import type { FailedTrip } from "./zones"

export type OnDeliveryAdvance = "none" | "shipping" | "half" | "percent"

/** Qué pasa con el adelanto si no lo recibe o no paga (la regla de la tienda). */
export type OnDeliveryAdvanceOnFailure = "cover_trip" | "keep" | "refund_all"

export interface OnDeliveryPolicy {
  enabled: boolean
  maxCents: number | null
  advance: OnDeliveryAdvance
  /** Con «Un porcentaje»: de 1 a 99; null en lo demás. */
  advancePercent: number | null
  advanceOnFailure: OnDeliveryAdvanceOnFailure
  onlyReturning: boolean
}

/** Una zona de Entregas (o una forma sin zonas) con su pago al recibir de hoy. */
export interface OnDeliveryPlace {
  methodId: string
  method: string
  type: DeliveryType
  zone: string | null
  districts: string[]
  accepts: boolean
}

export interface OnDeliveryExample {
  id: "zona_si" | "zona_no" | "monto" | "agencia"
  customer: string
  who: string
  ok: boolean
  rule: string
  sofi: string
}

export interface OnDeliveryScreen {
  policy: OnDeliveryPolicy
  saved: boolean
  failedTrip: FailedTrip
  places: OnDeliveryPlace[]
  /** Con qué se cobra en la puerta («en efectivo o con tarjeta»); vacío: sin un medio al recibir. */
  door: string
  /** Si hay efectivo o POS encendido: la misma cuenta del servidor que usa Entregas. */
  hasDoorMethod: boolean
  examples: OnDeliveryExample[]
}

/** Lo que se manda al guardar (y para la vista previa). Las zonas y el viaje se cambian en Entregas. */
export interface OnDeliveryBody extends OnDeliveryPolicy {
  failedTrip?: FailedTrip
  places?: { methodId: string; zone: string | null; accepts: boolean }[]
}

export const ADVANCE_OPTIONS: readonly { value: OnDeliveryAdvance; label: string }[] = [
  { value: "none", label: "Nada: todo en la puerta" },
  { value: "shipping", label: "El envío (en línea o con captura)" },
  { value: "half", label: "La mitad (en línea o con captura)" },
  { value: "percent", label: "Un porcentaje" },
]

/** Lo que pasa con el adelanto si no lo recibe o no paga; la primera es la de siempre. */
export const ADVANCE_ON_FAILURE_OPTIONS: readonly {
  value: OnDeliveryAdvanceOnFailure
  label: string
}[] = [
  { value: "cover_trip", label: "Cubre el viaje y le devuelves el resto" },
  { value: "keep", label: "Te lo quedas" },
  { value: "refund_all", label: "Se lo devuelves todo" },
]

/** Los montos máximos que se eligen, en la unidad de la moneda («Hasta S/ 400»); 0: sin tope. */
export const MAX_AMOUNTS = [0, 200, 300, 400, 600] as const

/** La clave de un lugar en el formulario: la forma de entrega y su zona. */
export const placeKey = (place: Pick<OnDeliveryPlace, "methodId" | "zone">) =>
  `${place.methodId}|${place.zone ?? ""}`
