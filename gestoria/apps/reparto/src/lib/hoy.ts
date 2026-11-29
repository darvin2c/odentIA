import { formatMoney } from "../../../api/src/dinero"

export { currencySymbol } from "../../../api/src/dinero"

import type { CourierDay, CourierOrder } from "../../../api/src/reparto-vista"

export { dayTitle, shortName } from "../../../api/src/reparto-vista"

/**
 * Cómo se ordena y se dice «Hoy» (lienzo de Pedidos, tablero 08): todo sale de lo que manda el
 * servidor (el paso, lo que falta cobrar); aquí solo se agrupa en el orden en que recoge y se
 * escribe como lo dice el prototipo.
 */

export const money = (cents: number, currency: string) => formatMoney(cents, currency)

/**
 * Lo marcado que todavía está en la cola ya se ve hecho en la lista (sin esperar al servidor):
 * salió, entregó, la captura espera a la tienda, la agencia lleva su número.
 */
export function withPending(
  days: CourierDay[],
  pending: {
    orderId: string
    kind: "salio" | "entregado" | "captura" | "agencia" | "recogido" | "no_entregado"
    data?: Record<string, unknown>
  }[],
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
      // Recogido: el recojo se ve hecho; en un cambio, lo que falta es entregar lo nuevo.
      if (marked.has("recogido"))
        return {
          ...order,
          pickup: order.pickup ? { ...order.pickup, done: true } : order.pickup,
          step: order.pickup?.kind === "devolucion" ? ("recogido" as const) : order.step,
        }
      // No se entregó: ya no hay nada que hacer en la calle (vuelve a salir o vuelve a la tienda).
      if (marked.has("no_entregado"))
        return {
          ...order,
          step: "vuelve" as const,
          missed: { reason: "Ya lo anotaste: se envía a la tienda", back: true },
        }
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
  order.step === "entregado" ||
  order.step === "recogido" ||
  (order.trip === "agencia" && order.step === "en_camino")

/** No se entregó y vuelve a la tienda con él (o ya está en ella): ya no hay nada que hacer en la calle. */
export const isBack = (order: CourierOrder) => order.step === "vuelve" || order.step === "en_tienda"

/** Lo que recoge todavía (un cambio o una devolución): su botón es «Recoger». */
export const toPick = (order: CourierOrder) => Boolean(order.pickup && !order.pickup.done)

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
    route: own.filter(
      (o) =>
        o.step === "en_camino" ||
        o.step === "entregado" ||
        o.step === "por_recoger" ||
        o.step === "recogido" ||
        isBack(o),
    ),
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
  return [...route, ...agency].filter((o) => !isDone(o) && !isBack(o))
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
  const charge = `Cobra ${money(order.doorCents || order.pendingCents, currency)}`
  return order.changeCents
    ? `${charge} · lleva vuelto de ${money(order.changeCents, currency)}`
    : charge
}

/** «Kevin · 6 entregas de 3 tiendas». */
export function headerText(name: string, days: CourierDay[]): string {
  const deliveries = days.reduce((total, day) => total + day.orders.length, 0)
  const withSome = days.filter((day) => day.orders.length > 0).length
  const count = deliveries === 1 ? "1 entrega" : `${deliveries} entregas`
  return `${firstName(name)} · ${count}${withSome > 1 ? ` de ${withSome} tiendas` : ""}`
}

/**
 * El mapa de la dirección (Google Maps, que abre su app en el celular). Solo la dirección: la zona
 * es la de la tienda («Centro y Lima Moderna»), no un lugar que el mapa encuentre.
 */
export function mapURL(order: Pick<CourierOrder, "address">): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(order.address)}`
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
