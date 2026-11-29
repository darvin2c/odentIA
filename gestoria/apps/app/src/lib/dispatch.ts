import { weekDates } from "@odentia/ui-patterns"
import type { CashBox } from "./cash"
import { whatsappLink } from "./customers"
import type { OrderToDo } from "./home"
import { longDay } from "./home"
import { followText } from "./my-turn"
import type { OrderStep } from "./order-steps"
import type { Balance, FacetOption, OrderState, PayChange, StepNext } from "./orders"
import { chargeLabel, dayName } from "./orders"
import type { DeliveryType, PaymentCollection } from "./store"

export { addDays } from "@odentia/ui-patterns"

/**
 * Lo que la pantalla sabe de Despachos (lienzo de Despachos): las entregas de un día o de su
 * semana, como las dice el servidor (`apps/api/src/despachos.ts`), y cómo se agrupan y se nombran.
 * El paso, el cobro, lo que toca, lo que sigue solo, los lugares de cada franja, quién no viene y
 * qué se puede mover vienen hechos: la pantalla no los calcula.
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
  deliveryType: DeliveryType
  deliveryZone: string | null
  deliverOn: string | null
  slot: Slot | null
  courierId: string | null
  courierName: string | null
  agency: string | null
  tracking: string | null
  totalCents: number
  paymentCollection: PaymentCollection
  balance: Balance
  charge: "on_delivery" | "paid" | "due" | null
  /** Lo que cobra en la puerta quien la lleva (0 si no se paga al recibir). */
  doorCents: number
  /** «Lleva vuelto de S/ 71»: con cuánto paga en efectivo y el vuelto; null si no lo dijo. */
  change: PayChange | null
  /** Lo que no quiso o no pagó: el viaje que va a su saldo (0 si no se cobra). */
  tripCents: number
  /** Un recojo: qué se recoge y por qué; si es un cambio, lleva uno y recoge otro. */
  pickup: { kind: "cambio" | "return"; back: string; reason: string | null } | null
  item: { productName: string; variantName: string; quantity: number; more: number } | null
  photoId: string | null
  /** Todavía no salió: se puede pasar a otro día (y arrastrar). */
  movable: boolean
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
  /** Los días que se miran en que no viene. */
  absent: string[]
  /** Lo que cobra en la puerta ese día. */
  doorCents: number
}

export interface DispatchBoard {
  today: string
  /** Tres semanas de la tira de días (la de al lado se ve al deslizar). */
  days: DispatchDay[]
  slots: Slot[]
  /** Los lugares de cada franja de cada día que se mira («día/inicio-fin»). */
  places: Record<string, { free: number | null; full: boolean }>
  couriers: BoardCourier[]
  deliveries: Delivery[]
  steps: Partial<Record<OrderStep, number>>
  facets: { courier: FacetOption[]; charge: FacetOption[]; zone: FacetOption[] }
  route: {
    courierId: string
    name: string
    stops: number
    doorCents: number
    /** Con cuánto sencillo sale: la suma de los vueltos que lleva. */
    changeCents: number
  } | null
  /** El cierre de cada repartidor, el de Caja (null para quien no ve Caja o mirando la semana). */
  toReceive: CashBox["toReceive"] | null
}

export const DISPATCH_KEY = (storeId: string) => ["despachos", storeId]

/** Los filtros de Despachos en la dirección: los de Pedidos y la etapa. */
export const FILTER_KEYS = ["courier", "charge", "zone", "step", "q"] as const
const DISPATCH_KEYS = ["day", "view", "sort", ...FILTER_KEYS] as const

/** Lo que Despachos lee de la dirección (`validateSearch` de la ruta). */
export function dispatchSearch(search: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const key of DISPATCH_KEYS) {
    const value = search[key]
    if ((typeof value === "string" && value) || typeof value === "number") out[key] = String(value)
  }
  if (out.day && !/^\d{4}-\d{2}-\d{2}$/.test(out.day)) delete out.day
  if (out.view && out.view !== "day" && out.view !== "week" && out.view !== "street")
    delete out.view
  if (out.sort && out.sort !== "slot" && out.sort !== "courier") delete out.sort
  return out
}

/** Los siete días de la semana de un día, de lunes a domingo, y su lunes. */
export const weekOf = (day: string) => weekDates(day)
export const mondayOf = (day: string) => weekDates(day)[0] ?? day

/** La clave de una franja: «840-1080»; sin franja, null. La de la dirección y la de soltar. */
export const slotKeyOf = (slot: Pick<Slot, "start" | "end"> | null) =>
  slot ? `${slot.start}-${slot.end}` : null

/** Las franjas del tablero: las de la tienda y las que ya quitó pero todavía tienen algo. */
export function boardSlots(deliveries: Delivery[], slots: Slot[]): Slot[] {
  const known = new Map(slots.map((slot) => [slotKeyOf(slot), slot]))
  for (const d of deliveries)
    if (d.slot && !known.has(slotKeyOf(d.slot))) known.set(slotKeyOf(d.slot), d.slot)
  return [...known.values()].sort((a, b) => a.start - b.start || a.end - b.end)
}

/** Los lugares de una franja de un día, si se saben. */
export function placeOf(board: Pick<DispatchBoard, "places">, day: string, slot: Slot | null) {
  return slot ? (board.places[`${day}/${slotKeyOf(slot)}`] ?? null) : null
}

/** Lo que pide una persona: tiene su botón. */
export const needsSomeone = (d: Pick<Delivery, "toDo">) => d.toDo !== null

/** «Zapatilla urbana · negra · 38», y «· +1» si lleva más (como la tarjeta del prototipo). */
export function itemLine(d: Pick<Delivery, "item">): string {
  const item = d.item
  if (!item) return ""
  const variant = item.variantName === "Única" ? "" : ` · ${item.variantName}`
  const many = item.quantity > 1 ? ` × ${item.quantity}` : ""
  return `${item.productName}${variant}${many}${item.more > 0 ? ` · +${item.more}` : ""}`
}

/**
 * El cobro de una tarjeta de Despachos, aparte de la etapa (decisiones 3, 4 y 17): el de Pedidos
 * (`chargeLabel`), salvo lo que vuelve a la tienda («Viaje S/ 10 a su saldo») y un recojo sin nada
 * que cobrar («Sin cobro»).
 */
export function boardCharge(
  d: Pick<Delivery, "step" | "balance" | "paymentCollection" | "tripCents" | "pickup">,
  money: (cents: number) => string,
): { text: string; tone: "ok" | "due" | "danger" } | null {
  if (d.step === "returning" || d.step === "at_store")
    return d.tripCents > 0
      ? { text: `Viaje ${money(d.tripCents)} a su saldo`, tone: "danger" }
      : null
  if (d.pickup && d.balance.dueCents === 0 && d.balance.pendingCents === 0)
    return { text: "Sin cobro", tone: "ok" }
  return chargeLabel(d, money)
}

/**
 * «Devolución · Zapatilla de lona negra 39» o «Lleva una y recoge otra: …»; ya hecho el viaje, «Cambio
 * · recogió …».
 */
export function pickupLine(d: Pick<Delivery, "pickup" | "step">): string {
  if (!d.pickup) return ""
  if (d.pickup.kind === "return") return `Devolución · ${d.pickup.back}`
  return d.step === "delivered" || d.step === "picked_up"
    ? `Cambio · recogió ${d.pickup.back}`
    : `Lleva una y recoge otra: ${d.pickup.back}`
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

/** Lo que sigue solo, en una línea, como lo dice el pedido (`followText`). */
export function followLine(
  d: Pick<Delivery, "step" | "next" | "courierName" | "agency" | "slot">,
): string {
  const follow = followText({
    step: d.step,
    missing: d.next ? [d.next] : [],
    cancelReason: null,
    courierName: d.courierName,
    agency: d.agency,
    slot: d.slot,
  })
  return d.step === "delivered" ? follow.text : `${follow.label}: ${follow.text}`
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
    ...boardSlots(rest, slots).map((slot) => ({
      key: slotKeyOf(slot) ?? "",
      title: slot.label,
      slot,
      missed: false,
      deliveries: rest.filter((d) => slotKeyOf(d.slot) === slotKeyOf(slot)),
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
 * servidor), y los que salen ese día aunque no lleven nada todavía (para soltarle algo; hoy, también
 * quien no vino); después «Por agencia» y «Sin repartidor».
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
      // Hoy, también quien no vino: su ⋯ deja ver o deshacer «No viene hoy».
      .filter(
        (c) => withSome.has(c.id) || day === today || (day > today && !c.absent.includes(day)),
      )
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
  const near = dayName(day, today)
  return `${longDay(day)}${near === "hoy" || near === "mañana" || near === "ayer" ? ` · ${near}` : ""}`
}

/** «24 – 30 nov» o «29 nov – 5 dic». */
export function weekRange(monday: string): string {
  const end = weekDates(monday)[6] ?? monday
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
  if (d.deliveryType === "ParcelService" && d.state === "on_the_way")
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
