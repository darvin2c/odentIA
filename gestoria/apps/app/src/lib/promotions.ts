/**
 * Las promociones como las ve la pantalla (lienzo «Crear productos y promociones», tableros 05 y
 * 06). Todo cálculo de dinero sale del servidor (`apps/api/src/promotions.ts`); aquí solo se dice
 * con palabras y se cuentan las horas contra la hora del servidor, no la del celular (D14).
 */
import { money } from "./store"

export type PromoKind = "percent" | "price" | "quantity"
export type PromoState = "scheduled" | "active" | "ended"

export interface PromoItem {
  productId: string
  name: string
  industry: string | null
  optionIndex: number | null
  optionValue: string | null
  photoId: string | null
}

export interface Promo {
  id: string
  name: string
  kind: PromoKind
  value: number
  minQuantity: number
  startsAt: string
  endsAt: string
  endedAt: string | null
  flash: boolean
  unitLimit: number | null
  payMinutes: 15 | 30 | 60 | null
  state: PromoState
  /** La hora del servidor al leer: el contador parte de ella. */
  serverNow: string
  unitsSold: number
  remaining: number | null
  items: PromoItem[]
}

export interface PromoPreviewRow {
  productId: string
  listCents: number | null
  priceCents: number | null
  varies: boolean
  conflict: {
    promotionId: string
    name: string
    startsAt: string
    endsAt: string
  } | null
  /** Solo con permiso de costos: Ventas no los recibe. */
  costCents?: number | null
  minPriceCents?: number | null
  leftCents?: number | null
  belowMinCents?: number | null
}

/** «par» en calzado; «unidad» en lo demás. */
export function unitWord(industry: string | null, plural: boolean): string {
  if (industry === "footwear") return plural ? "pares" : "par"
  return plural ? "unidades" : "unidad"
}

/** Lo que hace la promoción, en una línea: «20 % menos», «Precio especial S/ 69»… */
export function promoSummary(p: Pick<Promo, "kind" | "value" | "minQuantity" | "flash">, currency: string): string {
  const base =
    p.kind === "percent"
      ? `${p.value} % menos`
      : p.kind === "quantity"
        ? `Desde ${p.minQuantity}, cada uno a ${money(p.value, currency)}`
        : `Precio especial ${money(p.value, currency)}`
  return p.flash ? `${base} · con contador` : base
}

/** Lo que cuesta de cada producto en la lista de abajo: lo que queda por unidad, o lo que falta. */
export function marginText(
  row: PromoPreviewRow | undefined,
  currency: string,
  unit: string,
): { text: string; tone: "ok" | "loss" | "muted" } | null {
  if (!row || row.leftCents === undefined) return null
  if (row.leftCents === null)
    return { text: "Sin costo: no sabemos cuánto te queda. Puedes ponerlo en la ficha.", tone: "muted" }
  const cost = row.costCents != null ? ` (costo ${money(row.costCents, currency)})` : ""
  if (row.leftCents < 0)
    return {
      text: `Queda bajo tu costo: pierdes ${money(-row.leftCents, currency)} por ${unit}${cost}. Vale así si lo quieres para atraer clientas: es tu decisión.`,
      tone: "loss",
    }
  const min =
    row.belowMinCents && row.minPriceCents != null
      ? ` Queda ${money(row.belowMinCents, currency)} bajo tu mínimo (${money(row.minPriceCents, currency)}). Vale así: es tu decisión. Sofi no rebaja más.`
      : ""
  return {
    text: `Con este precio te quedan ${money(row.leftCents, currency)} por ${unit}${cost}.${min}`,
    tone: "ok",
  }
}

const clock = (zone: string) =>
  new Intl.DateTimeFormat("es-PE", { hour: "numeric", minute: "2-digit", hour12: true, timeZone: zone })
const day = (zone: string) =>
  new Intl.DateTimeFormat("es-PE", { day: "numeric", month: "short", timeZone: zone })
const dayKey = (zone: string) => new Intl.DateTimeFormat("sv-SE", { timeZone: zone })

/** «6:00 p. m.» en la hora de la tienda. */
export function timeIn(iso: string | number, zone: string): string {
  return clock(zone).format(new Date(iso)).replace(/\s/g, " ")
}

/** «Hoy, 6:00 a 9:00 p. m.» para una relámpago de un día; con más días, «30 nov, 6:00 p. m. al 1 dic, 9:00 p. m.». */
export function flashWindow(p: Pick<Promo, "startsAt" | "endsAt">, zone: string, now: number): string {
  const start = new Date(p.startsAt)
  const end = new Date(p.endsAt)
  const sameDay = dayKey(zone).format(start) === dayKey(zone).format(end)
  const today = dayKey(zone).format(new Date(now))
  if (sameDay) {
    const label = dayKey(zone).format(start) === today ? "Hoy" : day(zone).format(start)
    return `${label}, ${timeIn(start.getTime(), zone)} a ${timeIn(end.getTime(), zone)}`
  }
  return `${day(zone).format(start)}, ${timeIn(start.getTime(), zone)} al ${day(zone).format(end)}, ${timeIn(end.getTime(), zone)}`
}

/** «30 nov al 6 dic»: el último día es el anterior a la medianoche en que termina. */
export function daysWindow(p: Pick<Promo, "startsAt" | "endsAt">, zone: string): string {
  const last = new Date(Date.parse(p.endsAt) - 1)
  return `${day(zone).format(new Date(p.startsAt))} al ${day(zone).format(last)}`
}

/** «2 h 14» o «14 min» de lo que falta, contado desde la hora del servidor. */
export function leftText(ms: number): string {
  const minutes = Math.max(0, Math.ceil(ms / 60_000))
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return `${hours} h ${String(rest).padStart(2, "0")}`
}

/** Cuánto falta, con la hora del servidor: «ahora del servidor» = `serverNow` + lo que pasó desde que llegó. */
export function serverClock(serverNow: string, receivedAt: number) {
  const offset = Date.parse(serverNow) - receivedAt
  return () => Date.now() + offset
}
