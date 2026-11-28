import { whatsappLink } from "./clientes"
import type { OrderToDo } from "./inicio"
import type { OrderStep } from "./pasos"
import type { Balance, OrderState, StepNext } from "./pedidos"
import { dayName } from "./pedidos"
import type { DeliveryType, PaymentCollection } from "./tienda"

/**
 * Lo que la pantalla sabe de Despachos (lienzo de Despachos): las entregas de un día o de su
 * semana, como las dice el servidor (`apps/api/src/despachos.ts`), y cómo se agrupan y se nombran.
 * El paso, el cobro, lo que toca, lo que sigue solo, los lugares de cada franja y quién no viene
 * vienen hechos: la pantalla no los calcula.
 */

/** Una franja: de `start` a `end`, en minutos desde las 00:00 de la tienda, con su nombre. */
export interface Slot {
  start: number
  end: number
  label: string
}

/** A quién se le puede asignar: una persona del equipo o un nombre externo que la tienda usó. */
export interface Courier {
  id: string | null
  userId: string | null
  name: string
  team: boolean
}

/** Una entrega en el tablero: un pedido en el día en que sale. */
export interface Delivery {
  id: string
  /** El día del tablero (en la semana, una entrega que no se entregó sale en dos días). */
  day: string
  number: string
  state: OrderState
  /** El paso que se ve, del servidor: el mismo de Pedidos. */
  step: OrderStep
  customerName: string
  deliveryName: string
  deliveryType: DeliveryType
  deliveryZone: string | null
  deliverOn: string | null
  late: boolean
  slot: Slot | null
  courierId: string | null
  courierName: string | null
  agency: string | null
  tracking: string | null
  totalCents: number
  paymentCollection: PaymentCollection
  balance: Balance
  charge: "al_recibir" | "pagado" | "falta" | null
  packed: boolean
  item: { productName: string; variantName: string; quantity: number; more: number } | null
  photoId: string | null
  /** El feriado de su día, si todavía no salió. */
  holiday: string | null
  missed: { reason: string; at: string | null; resolved: boolean } | null
  /** Lo que le toca a quien mira: su botón. */
  toDo: OrderToDo | null
  /** Lo primero de «Lo que falta»: quién lo mueve y cuándo. */
  next: StepNext | null
}

export interface DispatchDay {
  day: string
  count: number
  missed: number
  holiday: string | null
}

export interface BoardCourier {
  id: string
  name: string
  /** Cuántas lleva como mucho en una franja; null: sin cupo. */
  perSlot: number | null
  /** Los días que se miran en que no viene. */
  absent: string[]
  /** Lo que cobra en la puerta ese día. */
  doorCents: number
}

export interface FacetOption {
  value: string
  label?: string
  count: number
}

export interface DispatchBoard {
  today: string
  day: string
  view: "dia" | "semana"
  from: string
  to: string
  /** Tres semanas de la tira de días (la de al lado se ve al deslizar). */
  days: DispatchDay[]
  slots: Slot[]
  /** Los lugares de cada franja de cada día que se mira («día/inicio-fin»). */
  places: Record<string, { free: number | null; full: boolean }>
  couriers: BoardCourier[]
  deliveries: Delivery[]
  steps: Partial<Record<OrderStep, number>>
  facets: { rep: FacetOption[]; cobro: FacetOption[]; zona: FacetOption[] }
  route: { courierId: string; name: string; stops: number; doorCents: number } | null
}

export const DISPATCH_KEY = (storeId: string) => ["despachos", storeId]

/** Los parámetros de Despachos en la dirección: el día, la vista, el orden y los filtros. */
export const DISPATCH_KEYS = ["dia", "ver", "orden", "rep", "cobro", "zona", "etapa", "q"] as const
export const FILTER_KEYS = ["rep", "cobro", "zona", "etapa", "q"] as const

/** Lo que Despachos lee de la dirección (`validateSearch` de la ruta). */
export function dispatchSearch(search: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const key of DISPATCH_KEYS) {
    const value = search[key]
    if ((typeof value === "string" && value) || typeof value === "number") out[key] = String(value)
  }
  if (out.dia && !/^\d{4}-\d{2}-\d{2}$/.test(out.dia)) delete out.dia
  if (out.ver && out.ver !== "dia" && out.ver !== "semana") delete out.ver
  if (out.orden && out.orden !== "franja" && out.orden !== "repartidor") delete out.orden
  return out
}

/** El lunes de la semana de un día. */
export function mondayOf(day: string): string {
  const date = new Date(`${day}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7))
  return date.toISOString().slice(0, 10)
}

export function addDays(day: string, days: number): string {
  const date = new Date(`${day}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + days)
  return date.toISOString().slice(0, 10)
}

/** Los siete días de la semana de un día, de lunes a domingo. */
export const weekOf = (day: string) =>
  Array.from({ length: 7 }, (_, i) => addDays(mondayOf(day), i))

const slotKey = (slot: Pick<Slot, "start" | "end"> | null) =>
  slot ? `${slot.start}-${slot.end}` : "sin"

/** Los lugares de una franja de un día, si se saben. */
export function placeOf(board: Pick<DispatchBoard, "places">, day: string, slot: Slot | null) {
  return slot ? (board.places[`${day}/${slotKey(slot)}`] ?? null) : null
}

/** Lo que pide una persona: tiene su botón. */
export const needsSomeone = (d: Pick<Delivery, "toDo">) => d.toDo !== null

/** «Zapatilla urbana · 38», y «+1» si lleva más. */
export function itemText(d: Pick<Delivery, "item">): string {
  const item = d.item
  if (!item) return ""
  const variant = item.variantName === "Única" ? "" : ` · ${item.variantName}`
  const many = item.quantity > 1 ? ` × ${item.quantity}` : ""
  return `${item.productName}${variant}${many}${item.more > 0 ? ` · +${item.more}` : ""}`
}

/** «14–18 h · Kevin · Lima Sur», «Olva Courier · N.º 8841207», «Lo recoge en la tienda». */
export function whereText(
  d: Pick<
    Delivery,
    "deliveryType" | "agency" | "tracking" | "slot" | "courierName" | "deliveryZone"
  >,
): string {
  if (d.deliveryType === "ParcelService")
    return [d.agency ?? "Por agencia", d.tracking ? `N.º ${d.tracking}` : null]
      .filter(Boolean)
      .join(" · ")
  if (d.deliveryType === "OnSitePickup")
    return [d.slot?.label, "Lo recoge en la tienda"].filter(Boolean).join(" · ")
  return [d.slot?.label, d.courierName ?? "sin repartidor", d.deliveryZone]
    .filter(Boolean)
    .join(" · ")
}

/**
 * El cobro, aparte de la etapa (decisión 10), del saldo único: «Pagado» (no si la etapa ya lo
 * dice), «Al recibir S/ 229», «Falta S/ 27» o «Por confirmar S/ 74». Null: no se dice nada.
 */
export function chargeLabel(
  d: Pick<Delivery, "step" | "charge" | "balance" | "paymentCollection">,
  money: (cents: number) => string,
): { text: string; tone: "ok" | "due" } | null {
  if (d.charge === null || d.step === "anulado") return null
  if (d.balance.paid) return d.step === "pagado" ? null : { text: "Pagado", tone: "ok" }
  if (d.balance.dueCents > 0)
    return {
      text: `${d.paymentCollection === "al_recibir" && d.balance.confirmedCents === 0 ? "Al recibir" : "Falta"} ${money(d.balance.dueCents)}`,
      tone: "due",
    }
  if (d.balance.pendingCents > 0)
    return { text: `Por confirmar ${money(d.balance.pendingCents)}`, tone: "due" }
  return null
}

const firstWord = (name: string) => name.trim().split(/\s+/)[0] ?? name
const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)

/**
 * Lo que sigue solo, en una línea, con quién lo hace: «Sigue solo: Kevin marca «Salió»…», «Sigue
 * solo: el viernes 28 a las 8 a. m., gestorIA pasa a Preparando». Sale de «Lo que falta» del
 * servidor (`next`).
 */
export function followLine(d: Pick<Delivery, "step" | "next" | "courierName" | "agency">): string {
  if (d.step === "entregado")
    return `Entregado${d.courierName ? ` por ${d.courierName}` : d.agency ? ` por ${d.agency}` : ""}.`
  const next = d.next
  if (!next) return "Sigue solo."
  const said = next.text.startsWith(firstWord(next.name))
    ? next.text
    : `${next.name} ${lowerFirst(next.text)}`
  const when = next.actor === "gestoria" && next.at ? `${lowerFirst(next.when)}, ` : ""
  return `${next.actor === "persona" ? "Falta" : "Sigue solo"}: ${when}${said}`
}

/** Una sección del día: una franja, «No se entregó» o «Por agencia o sin franja». */
export interface DaySection {
  key: string
  title: string
  slot: Slot | null
  /** «No se entregó»: sale primero y en rojo. */
  missed: boolean
  deliveries: Delivery[]
}

/**
 * El día por franja (tablero 05): primero «No se entregó», después cada franja de la tienda (también
 * vacía, para soltar ahí), las que la tienda ya quitó y tienen algo, y «Por agencia o sin franja».
 */
export function slotSections(deliveries: Delivery[], slots: Slot[]): DaySection[] {
  const missed = deliveries.filter((d) => d.missed && !d.missed.resolved)
  const rest = deliveries.filter((d) => !(d.missed && !d.missed.resolved))
  const known = new Map(slots.map((slot) => [slotKey(slot), slot]))
  for (const d of rest)
    if (d.slot && !known.has(slotKey(d.slot))) known.set(slotKey(d.slot), d.slot)
  const ordered = [...known.values()].sort((a, b) => a.start - b.start || a.end - b.end)
  const loose = rest.filter((d) => !d.slot)
  return [
    ...(missed.length
      ? [
          {
            key: "no-se-entrego",
            title: "No se entregó",
            slot: null,
            missed: true,
            deliveries: missed,
          },
        ]
      : []),
    ...ordered.map((slot) => ({
      key: slotKey(slot),
      title: slot.label,
      slot,
      missed: false,
      deliveries: rest.filter((d) => d.slot && slotKey(d.slot) === slotKey(slot)),
    })),
    ...(loose.length
      ? [
          {
            key: "sin-franja",
            title: "Por agencia o sin franja",
            slot: null,
            missed: false,
            deliveries: loose,
          },
        ]
      : []),
  ]
}

/** Un grupo del día por repartidor: él, «Por agencia» o «Sin repartidor». */
export interface CourierGroup {
  key: string
  title: string
  courier: BoardCourier | null
  deliveries: Delivery[]
}

/**
 * El día por repartidor (tablero 07): cada repartidor con lo suyo, en el orden de su ruta (el del
 * servidor), y los que salen ese día aunque no lleven nada todavía (para soltarle algo); después
 * «Por agencia» y «Sin repartidor».
 */
export function courierGroups(
  deliveries: Delivery[],
  couriers: BoardCourier[],
  day: string,
  today: string,
): CourierGroup[] {
  const withSome = new Set(deliveries.map((d) => d.courierId))
  return [
    ...couriers
      .filter((c) => withSome.has(c.id) || (day >= today && !c.absent.includes(day)))
      .map((c) => ({
        key: c.id,
        title: c.name,
        courier: c,
        deliveries: deliveries.filter((d) => d.courierId === c.id),
      })),
    {
      key: "agencia",
      title: "Por agencia",
      courier: null,
      deliveries: deliveries.filter((d) => d.deliveryType === "ParcelService" && !d.courierId),
    },
    {
      key: "sin",
      title: "Sin repartidor",
      courier: null,
      deliveries: deliveries.filter((d) => d.deliveryType !== "ParcelService" && !d.courierId),
    },
  ].filter((g) => g.courier !== null || g.deliveries.length > 0)
}

/** «Jueves 27 de noviembre · hoy». */
export function dayTitle(day: string, today: string): string {
  const name = new Intl.DateTimeFormat("es-PE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  })
    .format(new Date(`${day}T12:00:00Z`))
    .replace(",", "")
  const near = dayName(day, today)
  const tail = near === "hoy" || near === "mañana" || near === "ayer" ? ` · ${near}` : ""
  return `${name.charAt(0).toUpperCase()}${name.slice(1)}${tail}`
}

/** «24 – 30 nov» o «29 nov – 5 dic». */
export function weekRange(monday: string): string {
  const end = addDays(monday, 6)
  const month = (day: string) =>
    new Intl.DateTimeFormat("es-PE", { month: "short", timeZone: "UTC" })
      .format(new Date(`${day}T12:00:00Z`))
      .replace(".", "")
  const n = (day: string) => Number(day.slice(8))
  return month(monday) === month(end)
    ? `${n(monday)} – ${n(end)} ${month(end)}`
    : `${n(monday)} ${month(monday)} – ${n(end)} ${month(end)}`
}

/** «9 y 13 h» de «9–13 h»: como se escribe en un mensaje. */
function slotWords(label: string): string {
  return label.replace("–", " y ")
}

/**
 * El aviso de «Avisar» (decisión 4), escrito para la clienta: cuándo sale, quién lo lleva y cuánto
 * paga al recibir. Se ve y se puede cambiar antes de abrir el WhatsApp.
 */
export function noticeText(
  d: {
    customerName: string
    number: string
    deliverOn: string | null
    slot: Slot | null
    courierName: string | null
    deliveryType: DeliveryType
    agency: string | null
    tracking: string | null
    balance: Balance
    state: OrderState
  },
  today: string,
  money: (cents: number) => string,
): string {
  const first = d.customerName.trim().split(/\s+/)[0] ?? d.customerName
  const day = d.deliverOn ? dayName(d.deliverOn, today) : null
  const due = d.balance.dueCents > 0 ? ` Al recibir pagas ${money(d.balance.dueCents)}.` : ""
  if (d.deliveryType === "ParcelService" && d.state === "en_camino")
    return `Hola ${first}, tu pedido ${d.number} va en camino${d.agency ? ` por ${d.agency}` : ""}.${d.tracking ? ` Número de envío: ${d.tracking}.` : ""}${due}`
  if (d.deliveryType === "OnSitePickup")
    return `Hola ${first}, tu pedido ${d.number} está listo para recoger${day ? ` ${day}` : ""}${d.slot ? ` entre ${slotWords(d.slot.label)}` : ""}.${due}`
  const when = `${day ? ` ${day}` : ""}${d.slot ? ` entre ${slotWords(d.slot.label)}` : ""}`
  return `Hola ${first}, tu pedido ${d.number} sale${when}.${d.courierName ? ` Te lo lleva ${d.courierName}.` : ""}${due}`
}

/** El WhatsApp del celular con el aviso escrito; null si el teléfono no se puede leer. */
export function noticeLink(phone: string | null, text: string, country: string | null) {
  const base = phone ? whatsappLink([phone], country) : null
  return base ? `${base}?text=${encodeURIComponent(text)}` : null
}
