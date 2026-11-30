import type { DeliveryMethod, DeliveryZone, OpeningHours } from "./store"

/**
 * Lo que la pantalla de Entregas sabe de las zonas (lienzo «Entregas con un mapa real»). Los
 * distritos, sus nombres y sus distancias los manda el servidor (los de OpenStreetMap con su
 * UBIGEO del INEI, en `geo/peru/` de la API); aquí solo cómo se pintan y cómo se dicen las reglas.
 * Qué vale y qué no lo decide el servidor.
 */

/** Un distrito de la ciudad de la tienda, con la distancia de la tienda a su plaza. */
export interface District {
  code: string
  name: string
  km: number
}

export type FailedTrip = "first_store" | "customer" | "store"
export type LngLat = [number, number]

export interface DeliverySetup {
  deliveries: DeliveryMethod[]
  slots: { start: number; end: number; label: string }[]
  shipFrom: string | null
  /** Desde dónde despacha ([longitud, latitud]); sin confirmar, la plaza de su distrito. */
  point: LngLat | null
  pointConfirmed: boolean
  home: { code: string; name: string } | null
  /** Su ciudad: las provincias que se dibujan, o anillos de km si no hay distritos que usar. */
  city: { name: string | null; provinces: { code: string; name: string }[]; rings: boolean } | null
  districts: District[]
  failedTrip: FailedTrip
  /** Lo decidido en Cobros sobre el pago al recibir, para que Entregas muestre el mismo resultado. */
  onDelivery: {
    enabled: boolean
    maxCents: number | null
    advance: "none" | "shipping" | "half" | "percent"
    advancePercent: number | null
    onlyReturning: boolean
    hasDoorMethod: boolean
  }
  timeZone: string
  /** Los feriados de la tienda desde hoy: no reparte y Sofi no ofrece ese día. */
  holidays: { day: string; name: string }[]
  currency: string
  geo: { version: string; attribution: string }
}

/**
 * El color de cada zona, de la más cerca a la más lejos: de oscuro a claro (añil, cian, lima,
 * ámbar…), para seguir el orden en el mapa. Nunca es la única señal: la lista y la leyenda dicen
 * el nombre y el precio, y «No entrego ahí» va rayado.
 */
export const ZONE_TONES = ["#4338ca", "#0891b2", "#65a30d", "#eab308", "#f97316", "#a8a29e"]
export const zoneTone = (index: number) => ZONE_TONES[Math.min(index, ZONE_TONES.length - 1)] ?? ""

/** La zona de cada distrito (su posición en la lista), por su código. */
export function zoneOfDistrict(zones: DeliveryZone[]): Map<string, number> {
  const map = new Map<string, number>()
  zones.forEach((zone, index) => {
    for (const code of zone.districts) map.set(code, index)
  })
  return map
}

/** Si las zonas son anillos de km desde el punto (sin distritos que usar). */
export const byKm = (zones: DeliveryZone[]) => zones.some((zone) => zone.maxKm != null)

/** «1 p. m.», «10:30 a. m.». */
export function clockText(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24
  const m = minutes % 60
  const hour = h % 12 === 0 ? 12 : h % 12
  return `${hour}${m ? `:${String(m).padStart(2, "0")}` : ""} ${h < 12 ? "a. m." : "p. m."}`
}

/** «10 a. m. – 1 p. m.», «2 – 6 p. m.». */
export function rangeText(start: number, end: number): string {
  const from = clockText(start)
  const to = clockText(end)
  return from.slice(-5) === to.slice(-5) ? `${from.slice(0, -6)} – ${to}` : `${from} – ${to}`
}

export const WEEKDAYS = [
  { value: 1, short: "Lun", name: "lunes" },
  { value: 2, short: "Mar", name: "martes" },
  { value: 3, short: "Mié", name: "miércoles" },
  { value: 4, short: "Jue", name: "jueves" },
  { value: 5, short: "Vie", name: "viernes" },
  { value: 6, short: "Sáb", name: "sábado" },
  { value: 7, short: "Dom", name: "domingo" },
]

function listText(words: string[]): string {
  return words.length > 1 ? `${words.slice(0, -1).join(", ")} y ${words.at(-1)}` : (words[0] ?? "")
}

/** «Martes y viernes». */
export function weekdaysText(days: number[]): string {
  const text = listText(days.map((day) => WEEKDAYS[day - 1]?.name ?? ""))
  return text.charAt(0).toUpperCase() + text.slice(1)
}

/** Cuándo llega lo de una zona, como lo lee la tienda. */
export function leadText(zone: Pick<DeliveryZone, "lead" | "cutoff" | "weekdays">): string {
  if (zone.lead === "today") return `Hoy, si pide antes de la ${clockText(zone.cutoff ?? 0)}`
  if (zone.lead === "days") return weekdaysText(zone.weekdays)
  return "Al día siguiente"
}

/** «Lun a sáb · 10 a. m. – 7 p. m.». */
export function hoursText(hours: OpeningHours): string {
  const days = [...hours.days].sort((a, b) => a - b)
  const consecutive = days.every((day, i) => i === 0 || day === (days[i - 1] ?? 0) + 1)
  const name = (day: number) => WEEKDAYS[day - 1]?.short ?? ""
  const dayText =
    days.length > 2 && consecutive
      ? `${name(days[0] ?? 1)} a ${name(days.at(-1) ?? 7).toLowerCase()}`
      : listText(days.map(name))
  return `${dayText} · ${rangeText(hours.opens, hours.closes)}`
}

export const READY_TEXT = {
  "1h": "1 hora",
  "2h": "2 horas",
  next_day: "Al día siguiente",
} as const

export const FAILED_TRIP_TEXT: Record<FailedTrip, string> = {
  first_store: "La primera vez lo asumo yo; el siguiente viaje lo paga ella",
  customer: "Cada viaje lo paga ella",
  store: "Lo asumo siempre",
}

/** Las agencias de siempre; otra se escribe. Solo dan el número: se sigue en su web. */
export const AGENCY_SITES: Record<string, string | null> = {
  Shalom: "https://rastrea.shalom.pe",
  "Olva Courier": "https://www.olvacourier.com",
  Marvisur: null,
}

/** La web donde se sigue un envío de esa agencia, o null si no la conocemos. */
export function agencySite(agency: string | null): string | null {
  return agency ? (AGENCY_SITES[agency] ?? null) : null
}

/**
 * El cuerpo completo de una forma de entrega para guardarla (el servidor la recibe entera): lo
 * que ya tiene, con lo que cambia, y la versión que se tenía a la vista (`version`): si otra
 * pestaña o persona la cambió después, el servidor no la pisa. Una zona sola no va por aquí: va
 * con `zoneChange`, que toca solo esa zona.
 */
export function methodBody(method: DeliveryMethod, change: Partial<DeliveryMethod> = {}) {
  const { id: _, updatedAt, ...rest } = { ...method, ...change }
  const { createdAt: __, ...body } = rest as typeof rest & { createdAt?: string }
  return { ...body, version: method.updatedAt }
}

/** Un cambio a una sola zona, sobre lo guardado ahora (la API: `zoneChange`). */
export type ZoneChange =
  | { op: "district"; district: string; from: string | null; to: string | null }
  | { op: "zone"; before: string | null; seen?: DeliveryZone; zone: DeliveryZone }
  | { op: "remove"; name: string; seen: DeliveryZone }
