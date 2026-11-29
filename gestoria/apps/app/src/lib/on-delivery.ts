/**
 * La política de pago al recibir de la tienda (lienzo de Pedidos, tablero 12; Configuración ›
 * Cobros): lo que manda el servidor (`apps/api/src/on-delivery.ts`) y las palabras de cada opción de
 * la pantalla. Lo que dice Sofi con ella («Así lo dice Sofi») lo arma siempre el servidor: son las
 * mismas frases que usará con la clienta, nunca un texto de aquí.
 */
import type { DeliveryType } from "./store"
import type { FailedTrip } from "./zones"

export type OnDeliveryAdvance = "none" | "shipping" | "half"

export interface OnDeliveryPolicy {
  enabled: boolean
  maxCents: number | null
  advance: OnDeliveryAdvance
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
  examples: OnDeliveryExample[]
}

/** Lo que se manda al guardar (y para la vista previa). */
export interface OnDeliveryBody extends OnDeliveryPolicy {
  failedTrip: FailedTrip
  places: { methodId: string; zone: string | null; accepts: boolean }[]
}

export const ADVANCE_OPTIONS: readonly { value: OnDeliveryAdvance; label: string }[] = [
  { value: "none", label: "Nada: todo en la puerta" },
  { value: "shipping", label: "El envío, con su link" },
  { value: "half", label: "La mitad, con su link" },
]

/** Los montos máximos que se eligen, en la unidad de la moneda («Hasta S/ 400»); 0: sin tope. */
export const MAX_AMOUNTS = [0, 200, 300, 400, 600] as const

/** La clave de un lugar en el formulario: la forma de entrega y su zona. */
export const placeKey = (place: Pick<OnDeliveryPlace, "methodId" | "zone">) =>
  `${place.methodId}|${place.zone ?? ""}`
