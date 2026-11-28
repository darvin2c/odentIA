import { formatMoney } from "../../../api/src/dinero"
import type { CourierDay, CourierOrder } from "../../../api/src/reparto-vista"

export { dayTitle } from "../../../api/src/reparto-vista"

/**
 * Cómo se ordena y se dice «Hoy» (lienzo de Pedidos, tablero 08): todo sale de lo que manda el
 * servidor (el paso, lo que falta cobrar); aquí solo se agrupa en el orden en que recoge y se
 * escribe como lo dice el prototipo.
 */

export const money = (cents: number, currency: string) => formatMoney(cents, currency)

/** «S/»: el símbolo de la moneda de la tienda, para el campo de cuánto le dio. */
export function currencySymbol(currency: string): string {
  return (
    new Intl.NumberFormat("es-PE", { style: "currency", currency })
      .formatToParts(0)
      .find((part) => part.type === "currency")?.value ?? currency
  )
}

/**
 * Lo marcado que todavía está en la cola ya se ve hecho en la lista (sin esperar al servidor):
 * salió, entregó, la captura espera a la tienda, la agencia lleva su número.
 */
export function withPending(
  days: CourierDay[],
  pending: { orderId: string; kind: "salio" | "entregado" | "captura" | "agencia" }[],
): CourierDay[] {
  const kinds = new Map<string, Set<string>>()
  for (const item of pending) {
    const set = kinds.get(item.orderId) ?? new Set<string>()
    set.add(item.kind)
    kinds.set(item.orderId, set)
  }
  if (kinds.size === 0) return days
  return days.map((day) => ({
    ...day,
    orders: day.orders.map((order) => {
      const marked = kinds.get(order.id)
      if (!marked) return order
      if (marked.has("entregado")) return { ...order, step: "entregado" as const }
      if (marked.has("agencia")) return { ...order, step: "en_camino" as const }
      return {
        ...order,
        ...(marked.has("salio") ? { step: "en_camino" as const } : {}),
        ...(marked.has("captura") ? { waitingStore: true } : {}),
      }
    }),
  }))
}

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name

/** Ya está pagado: no cobra nada (nada falta ni espera a una persona). */
export const isPaid = (order: CourierOrder) => order.dueCents === 0 && order.pendingCents === 0

/** Ya lo hizo: entregado, o dejado en la agencia con su número. */
export const isDone = (order: CourierOrder) =>
  order.step === "entregado" || (order.trip === "agencia" && order.step === "en_camino")

/** Lo de una tienda, como lo ve en la lista. */
export interface DayGroups {
  /** Empacado y por salir: «Salí con los 2». */
  toLeave: CourierOrder[]
  /** En la calle o ya entregado, en el orden de la ruta. */
  route: CourierOrder[]
  /** Por agencia, sin su número todavía: «Dejar en la agencia». */
  agency: CourierOrder[]
  /** Lo que todavía se empaca en la tienda. */
  packing: number
}

export function groupsOf(day: CourierDay): DayGroups {
  const own = day.orders.filter((o) => o.trip === "reparto")
  return {
    toLeave: own.filter((o) => o.step === "por_salir"),
    route: own.filter((o) => o.step === "en_camino" || o.step === "entregado"),
    agency: day.orders.filter(
      (o) =>
        o.trip === "agencia" && (o.step === "por_salir" || o.step === "preparando" || isDone(o)),
    ),
    packing: own.filter((o) => o.step === "preparando").length,
  }
}

/** Lo que le toca todavía, en el orden en que lo recoge: la ruta y lo de la agencia. */
export function pendingOf(day: CourierDay): CourierOrder[] {
  const { route, agency } = groupsOf(day)
  return [...route, ...agency].filter((o) => !isDone(o))
}

/**
 * El siguiente de la ruta después del que acaba de atender, marcado «Sigue»; si era el último,
 * el primero que falta.
 */
export function nextAfter(days: CourierDay[], doneId: string | null): string | null {
  const order = days.flatMap((day) => {
    const { route, agency } = groupsOf(day)
    return [...route, ...agency]
  })
  const pending = new Set(days.flatMap(pendingOf).map((o) => o.id))
  const from = doneId ? order.findIndex((o) => o.id === doneId) : -1
  return (
    order.slice(from + 1).find((o) => pending.has(o.id))?.id ??
    order.find((o) => pending.has(o.id))?.id ??
    null
  )
}

/** «Cobra S/ 152», «Pagado: no cobra», o que espera a la tienda. */
export function chargeText(order: CourierOrder, currency: string): string {
  if (order.waitingStore) return "Espera que la tienda confirme el Yape"
  if (isPaid(order)) return "Pagado: no cobra"
  return `Cobra ${money(order.dueCents || order.pendingCents, currency)}`
}

/** «Kevin · 6 entregas de 3 tiendas». */
export function headerText(name: string, days: CourierDay[]): string {
  const deliveries = days.reduce((total, day) => total + day.orders.length, 0)
  const withSome = days.filter((day) => day.orders.length > 0).length
  const count = deliveries === 1 ? "1 entrega" : `${deliveries} entregas`
  return `${firstName(name)} · ${count}${withSome > 1 ? ` de ${withSome} tiendas` : ""}`
}

/** «Rocío P.» */
export function shortName(name: string): string {
  const [first, last] = name.trim().split(/\s+/)
  return last ? `${first} ${last[0]}.` : (first ?? name)
}

/** La dirección con su distrito, sin repetirlo si ya está («…, Ate» no suma «Ate» otra vez). */
export function addressText(order: Pick<CourierOrder, "address" | "zone">): string {
  if (!order.zone) return order.address
  // Sin tildes ni mayúsculas: «Lurigancho» y «LURIGANCHO» son lo mismo.
  const plain = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase()
  return plain(order.address).includes(plain(order.zone))
    ? order.address
    : `${order.address}, ${order.zone}`
}

/** El mapa de la dirección (Google Maps, que abre su app en el celular). */
export function mapURL(order: Pick<CourierOrder, "address" | "zone">): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(addressText(order))}`
}

/** El celular para llamar: solo los dígitos y su «+». */
export function telURL(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`
}

/** «3:10 p. m.», en la hora del celular (la de la tienda en Perú). */
export function clockText(iso: string): string {
  return new Intl.DateTimeFormat("es-PE", { hour: "numeric", minute: "2-digit" }).format(
    new Date(iso),
  )
}
