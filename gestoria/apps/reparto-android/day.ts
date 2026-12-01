import QRCode from "qrcode"
import {
  type CourierCash,
  type CourierDay,
  type CourierOrder,
  type DoorMethod,
  MISSED_CHOICES,
  shortName,
} from "../api/src/courier-view"
import { currencySymbol, formatMoney, fractionDigits } from "../api/src/money"

/**
 * Las cuentas de la pantalla de Reparto, sin nada del celular: cómo se ordena «Hoy», qué parada
 * se propone ahora, los montos rápidos, lo que falta marcar al salir y cómo se dice «Mi plata».
 * Los cobros, los pasos y las reglas los manda el servidor (ADR 0247): aquí solo se agrupan y se
 * dicen.
 */

export interface PendingMark {
  orderId: string
  kind: string
}

export const money = (cents: number, currency: string) => formatMoney(cents, currency)

/** «152» de «S/ 152»: la cifra sin su símbolo, para dibujarla grande. */
export const amountText = (cents: number, currency: string) =>
  money(cents, currency).replace(currencySymbol(currency), "").trim()

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name

/**
 * Lo marcado que todavía está en la cola ya se ve hecho en la lista (sin esperar al servidor):
 * salió, entregó, la captura espera a la tienda, la agencia lleva su número.
 */
export function withPending(days: CourierDay[], pending: PendingMark[]): CourierDay[] {
  const kinds = new Map<string, Set<string>>()
  for (const item of pending) {
    const set = kinds.get(item.orderId) ?? new Set<string>()
    set.add(item.kind)
    kinds.set(item.orderId, set)
  }
  if (kinds.size === 0) return days
  return days.map((day) => ({
    ...day,
    orders: day.orders.map((order): CourierOrder => {
      const marked = kinds.get(order.id)
      if (!marked) return order
      if (marked.has("delivered")) return { ...order, step: "delivered" }
      // Recogido: el recojo se ve hecho; en un cambio, lo que falta es entregar lo nuevo.
      if (marked.has("picked_up"))
        return {
          ...order,
          pickup: order.pickup ? { ...order.pickup, done: true } : order.pickup,
          step: order.pickup?.kind === "return" ? "picked_up" : order.step,
        }
      // No se entregó: ya no hay nada que hacer en la calle (vuelve a salir o vuelve a la tienda).
      if (marked.has("not_delivered"))
        return {
          ...order,
          step: "returning",
          missed: { reason: "Ya lo anotaste: se envía a la tienda", back: true },
        }
      if (marked.has("agency")) return { ...order, step: "on_the_way" }
      return {
        ...order,
        ...(marked.has("shipped") ? { step: "on_the_way" as const } : {}),
        ...(marked.has("proof") ? { waitingStore: true } : {}),
      }
    }),
  }))
}

/** Ya está pagado: no cobra nada (nada falta ni espera a una persona). */
export const isPaid = (order: CourierOrder) => order.dueCents === 0 && order.pendingCents === 0

/** Espera que la tienda confirme una captura. */
export const isWaiting = (order: CourierOrder) => order.waitingStore || order.pendingCents > 0

/** Ya lo hizo: entregado, o dejado en la agencia con su número. */
export const isDone = (order: CourierOrder) =>
  order.step === "delivered" ||
  order.step === "picked_up" ||
  (order.trip === "agency" && order.step === "on_the_way")

/** No se entregó y vuelve a la tienda con él (o ya está en ella). */
export const isBack = (order: CourierOrder) =>
  order.step === "returning" || order.step === "at_store"

/** Lo que recoge todavía (un cambio o una devolución): su botón es «Recoger». */
export const toPick = (order: CourierOrder) => Boolean(order.pickup && !order.pickup.done)

export interface DayGroups {
  /** Empacado y por salir: «Revisar y salir». */
  toLeave: CourierOrder[]
  /** En la calle o ya entregado, en el orden de la ruta. */
  route: CourierOrder[]
  /** Por agencia. */
  agency: CourierOrder[]
  /** Lo que todavía se empaca en la tienda. */
  packing: number
}

export function groupsOf(day: CourierDay): DayGroups {
  const own = day.orders.filter((o) => o.trip === "route")
  return {
    toLeave: own.filter((o) => o.step === "to_ship"),
    route: own.filter(
      (o) =>
        o.step === "on_the_way" ||
        o.step === "delivered" ||
        o.step === "to_pick_up" ||
        o.step === "picked_up" ||
        isBack(o),
    ),
    agency: day.orders.filter(
      (o) => o.trip === "agency" && (o.step === "to_ship" || o.step === "preparing" || isDone(o)),
    ),
    packing: own.filter((o) => o.step === "preparing").length,
  }
}

const open = (o: CourierOrder) => !isDone(o) && !isBack(o)

/** Lo que le toca todavía, en el orden en que lo recoge: la ruta y lo de la agencia. */
export function pendingOf(day: CourierDay): CourierOrder[] {
  const { route, agency } = groupsOf(day)
  return [...route, ...agency].filter(open)
}

/**
 * El siguiente de la ruta después del que acaba de atender; si era el último, el primero que
 * falta. Así «Ahora» sube la siguiente parada al marcar una.
 */
export function nextAfter(days: CourierDay[], doneId: string | null): string | null {
  const order = days.flatMap((day) => {
    const { route, agency } = groupsOf(day)
    return [...route, ...agency]
  })
  // Lo recién marcado todavía puede verse por hacer (la cola no se puso al día): no cuenta.
  const pending = new Set(
    days
      .flatMap(pendingOf)
      .map((o) => o.id)
      .filter((id) => id !== doneId),
  )
  const from = doneId ? order.findIndex((o) => o.id === doneId) : -1
  return (
    order.slice(from + 1).find((o) => pending.has(o.id))?.id ??
    order.find((o) => pending.has(o.id))?.id ??
    null
  )
}

/** Lo de una tienda en «Hoy», con los datos de hoy y sin mezclar tiendas. */
export interface StoreSection {
  day: CourierDay
  /** En la calle y por hacer (sin la parada de «Ahora»). */
  street: CourierOrder[]
  toLeave: CourierOrder[]
  /** Por dejar en la agencia (sin la de «Ahora»). */
  agency: CourierOrder[]
  /** Entregado, recogido, dejado en la agencia o de vuelta a la tienda. */
  done: CourierOrder[]
  packing: number
}

export interface TodayPlan {
  /** La parada de ahora, fija abajo: la elegida o la primera en la calle. */
  now: { order: CourierOrder; day: CourierDay } | null
  sections: StoreSection[]
  /** Paradas en la calle por hacer, contando la de ahora. */
  stops: number
  /** Todo lo de hoy de todas sus tiendas. */
  total: number
}

/**
 * «Hoy» por tienda: abajo la parada de ahora (la elegida si sigue por hacer; si no, la primera en la
 * calle y, sin calle, la primera de la agencia); encima lo demás de cada tienda.
 */
export function todayPlan(days: CourierDay[], chosen: string | null): TodayPlan {
  const street = days.flatMap((day) =>
    groupsOf(day)
      .route.filter(open)
      .map((order) => ({ order, day })),
  )
  const agency = days.flatMap((day) =>
    groupsOf(day)
      .agency.filter(open)
      .map((order) => ({ order, day })),
  )
  const now =
    [...street, ...agency].find((one) => one.order.id === chosen) ?? street[0] ?? agency[0] ?? null
  const not = (o: CourierOrder) => o.id !== now?.order.id
  const sections = days.map((day): StoreSection => {
    const groups = groupsOf(day)
    return {
      day,
      street: groups.route.filter((o) => open(o) && not(o)),
      toLeave: groups.toLeave,
      agency: groups.agency.filter((o) => open(o) && not(o)),
      done: [...groups.route, ...groups.agency].filter((o) => !open(o)),
      packing: groups.packing,
    }
  })
  return {
    now,
    sections,
    stops: street.length,
    total: days.reduce((sum, day) => sum + day.orders.length, 0),
  }
}

/** «Cobra S/ 152», «Pagado», «No cobra», o que espera a la tienda: lo de la derecha de una fila. */
export function chargeText(order: CourierOrder, currency: string): string {
  if (isWaiting(order)) return "Espera a la tienda"
  if (isPaid(order)) return order.confirmedCents > 0 ? "Pagado" : "No cobra"
  return money(order.doorCents || order.dueCents, currency)
}

/** Lo que dice un paquete al salir: qué cobra, si ya está pagado o lo que recoge. */
export function leaveNote(order: CourierOrder, currency: string): string {
  if (toPick(order))
    return order.pickup?.kind === "return" ? "Recoge una devolución" : "Recoge un cambio"
  if (isWaiting(order)) return "Espera a la tienda"
  if (isPaid(order)) return "Pagado: no cobra"
  return `Cobra ${money(order.doorCents || order.dueCents, currency)}`
}

/**
 * La franja sin pedidos en la calle: por salir, o nada que llevar. Con la lista guardada (`saved`)
 * la ubicación todavía no se revisó: no se dice ni lo uno ni lo otro.
 */
export function idleBandText(toLeave: number, saved = false): string {
  if (saved) return "Tu ubicación se revisa cuando llegue la lista."
  if (toLeave === 0) return "No compartes tu ubicación: no llevas pedidos."
  return `${toLeave === 1 ? "1 por salir" : `${toLeave} por salir`}. Tu ubicación empieza con «Salí».`
}

/**
 * La franja mientras comparte: cuántas paradas le quedan y quién lo ve. Sin paradas por hacer (lo
 * último marcado todavía se envía) no dice «0 paradas»; con la batería baja dice cada cuánto va
 * el punto.
 */
export function sharingText(stops: number, names: string, lowBattery: boolean): string {
  if (lowBattery) return "Batería baja: mandamos tu punto cada 2 minutos."
  if (stops <= 0) return `Sin paradas por hacer · ${names} te ve.`
  return `${stops === 1 ? "1 parada" : `${stops} paradas`} · ${names} te ve.`
}

/** «Tu ubicación está en pausa desde las 3:20 p. m.»; sin la hora, solo que está en pausa. */
export function pausedText(since: string | null): string {
  if (!since || Number.isNaN(Date.parse(since))) return "Tu ubicación está en pausa."
  // «p. m.» ya termina en punto: no se dobla.
  const at = atClock(since).replace(/^a /, "")
  return `Tu ubicación está en pausa desde ${at}${at.endsWith(".") ? "" : "."}`
}

/**
 * Los rótulos de «Hoy» (tablero 06), sin repetir la tienda que ya dice la tarjeta: «Después · 2»
 * (con la tienda solo si hay calle de más de una), «Recoge en la tienda» antes de salir, «Por salir ·
 * 2» ya en la calle, «Listo · 1», «Guardado · 1» (marcado y sin enviar) y «Agencia · 1».
 */
export function streetLabel(n: number, store: string, manyStores: boolean): string {
  return manyStores ? `Después, de ${store} · ${n}` : `Después · ${n}`
}
export function leaveLabel(n: number, onStreet: boolean): string {
  return onStreet ? `Por salir · ${n}` : "Recoge en la tienda"
}

/** Lo hecho todavía en la cola: se ve hecho pero no llegó a la tienda. */
export const isSaved = (order: CourierOrder) =>
  !order.doneAt && !isBack(order) && !(order.trip === "agency" && order.tracking)

/** El título de una parada ya hecha: «Rocío P. · entregado». */
export function doneTitle(order: CourierOrder): string {
  const word = isBack(order)
    ? "no se entregó"
    : order.trip === "agency"
      ? "en la agencia"
      : order.pickup
        ? "recogido"
        : "entregado"
  return `${shortName(order.customerName)} · ${word}`
}

/** «Sandalia Lima · 37 Camel ×2»: cada producto con su talla y cantidad. */
export function lineText(line: CourierOrder["lines"][number]): string {
  const variant = line.variant === "Única" ? "" : line.variant
  return `${[line.name, variant].filter(Boolean).join(" · ")} ×${line.quantity}`
}

/** La línea de debajo de una parada: la franja, el vuelto o lo que recoge. */
export function stopLine(order: CourierOrder, currency: string): string {
  const parts: string[] = []
  if (order.slot) parts.push(order.slot)
  if (toPick(order))
    parts.push(order.pickup?.kind === "return" ? "recoger una devolución" : "recoger un cambio")
  else if (order.changeCents) parts.push(`lleva vuelto de ${money(order.changeCents, currency)}`)
  if (isWaiting(order)) parts.push("espera que la tienda confirme")
  return parts.join(" · ")
}

/** Lo que dice debajo una parada ya hecha: la hora, o que está guardada y se envía sola. */
export function doneText(order: CourierOrder): string {
  if (order.step === "at_store") return "Ya está en la tienda"
  if (isBack(order)) return order.missed?.reason ?? "Vuelve a la tienda"
  if (order.trip === "agency")
    return order.tracking ? `N.º ${order.tracking}` : "Guardado en el celular: se envía solo"
  // Sin su hora, todavía está en la cola: se envía en un momento.
  return order.doneAt ? clockText(order.doneAt) : "Guardado en el celular: se envía solo"
}

/** El botón de una parada. */
export function actionOf(order: CourierOrder): {
  action: "deliver" | "pickup" | "agency"
  label: string
} {
  if (order.trip === "agency") return { action: "agency", label: `Dejar en ${order.agency ?? "la agencia"}` }
  if (toPick(order))
    return {
      action: "pickup",
      label: order.pickup?.kind === "return" ? "Recoger la devolución" : "Recoger el cambio",
    }
  return {
    action: "deliver",
    label: isPaid(order) && !order.waitingStore ? "Entregar" : "Cobrar y entregar",
  }
}

/** El mapa de la dirección (Google Maps). Solo la dirección. */
export function mapURL(order: Pick<CourierOrder, "address">): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(order.address)}`
}

/** El celular para llamar: solo los dígitos y su «+». */
export function telURL(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`
}

/** «3:10 p. m.», en la hora del celular. */
export function clockText(iso: string): string {
  return new Intl.DateTimeFormat("es-PE", { hour: "numeric", minute: "2-digit" }).format(
    new Date(iso),
  )
}

/** «a la 1:05 p. m.» o «a las 3:10 p. m.». */
export function atClock(iso: string): string {
  const hour = new Date(iso).getHours() % 12
  return `${hour === 1 ? "a la" : "a las"} ${clockText(iso)}`
}

/* --------------------------------------------------------------------------- Salir */

/** Qué dice el pie de «Salir»: marcar es opcional y el botón nunca se apaga por eso. */
export function unmarkedText(
  orders: Pick<CourierOrder, "id" | "number" | "customerName">[],
  marked: ReadonlySet<string>,
  store: string,
): { text: string; ready: boolean } {
  const missing = orders.filter((o) => !marked.has(o.id))
  const n = orders.length
  if (missing.length === 0)
    return {
      text: `${n === 1 ? "Llevas el paquete" : `Llevas los ${n}`}. Al salir, ${store} puede ver dónde estás.`,
      ready: true,
    }
  if (n > 1 && missing.length === n)
    return { text: "No marcaste ninguno. Puedes salir igual.", ready: false }
  const named = missing.slice(0, 3).map((o) => `${o.number} · ${shortName(o.customerName)}`)
  const more = missing.length - named.length
  const list =
    more > 0
      ? `${named.join(", ")} y ${more} más`
      : named.length > 1
        ? `${named.slice(0, -1).join(", ")} y ${named.at(-1)}`
        : named[0]
  // «Jorge P.» ya termina en punto: no se dobla.
  return { text: `Sin marcar: ${list}${list?.endsWith(".") ? "" : "."} Puedes salir igual.`, ready: false }
}

/* ------------------------------------------------------------------- Cobrar en la puerta */

/** Cada billetera (Yape, Nequi…) es su propia forma: `wallet:<id del método>`. */
export type Way = "link" | "cash" | "pos" | `wallet:${string}`

export const isWalletWay = (way: Way | null | undefined): way is `wallet:${string}` =>
  Boolean(way?.startsWith("wallet:"))

/** Las formas de cobrar en la puerta, en su orden (decisión 33): primero el link. */
export function waysOf(order: CourierOrder, methods: DoorMethod[]) {
  const ways: { value: Way; label: string; method?: DoorMethod }[] = []
  if (order.link) ways.push({ value: "link", label: "Su link" })
  const cash = methods.find((m) => m.kind === "cash")
  if (cash) ways.push({ value: "cash", label: "Efectivo", method: cash })
  const pos = methods.find((m) => m.kind === "pos")
  if (pos) ways.push({ value: "pos", label: "Tarjeta, POS", method: pos })
  // La API manda toda billetera como «yape» (o «plin» lo de antes) con su nombre real en `name`.
  for (const m of methods) {
    if (m.kind === "yape" || m.kind === "plin") ways.push({ value: `wallet:${m.id}`, label: m.name, method: m })
  }
  return ways
}

/**
 * Los billetes comunes de cada moneda (ISO 4217), en su unidad mayor, para los montos rápidos.
 * Una moneda que no está aquí solo ofrece «Justo» y «Otro»: no se inventan billetes.
 */
const BILLS: Record<string, number[]> = {
  PEN: [10, 20, 50, 100, 200],
  USD: [1, 5, 10, 20, 50, 100],
  EUR: [5, 10, 20, 50, 100, 200],
  BOB: [10, 20, 50, 100, 200],
  MXN: [20, 50, 100, 200, 500, 1000],
  COP: [2000, 5000, 10000, 20000, 50000, 100000],
  CLP: [1000, 2000, 5000, 10000, 20000],
}

export interface Quick {
  key: string
  label: string
  small?: string
  /** null: «Otro», que abre el teclado. */
  cents: number | null
}

/**
 * «Justo», dos montos con billetes comunes por encima de lo que cobra y «Otro»: el primero redondea
 * al billete más chico (S/ 152 → S/ 160) y el segundo al siguiente billete grande (S/ 200).
 */
export function quickAmounts(due: number, currency: string): Quick[] {
  const unit = 10 ** fractionDigits(currency)
  const bills = (BILLS[currency] ?? []).map((bill) => bill * unit)
  const up = (bill: number) => Math.floor(due / bill) * bill + bill
  const out: Quick[] = [{ key: "exact", label: money(due, currency), small: "Justo", cents: due }]
  const smallest = bills[0]
  if (smallest && due > 0) {
    const first = up(smallest)
    out.push({ key: "a", label: money(first, currency), cents: first })
    const second = bills
      .slice(1)
      .filter((bill) => bill >= 5 * smallest)
      .map(up)
      .find((value) => value > first)
    if (second) out.push({ key: "b", label: money(second, currency), cents: second })
  }
  out.push({ key: "other", label: "Otro", cents: null })
  return out
}

/**
 * Los montos rápidos con el que dijo la clienta (Sofi le preguntó con cuánto paga): si no está
 * entre ellos, ocupa el lugar del billete más grande, así se elige de un toque y no hace falta
 * escribirlo («Otro» abre el teclado y tapa la pantalla).
 */
export function quickWithSaid(quick: Quick[], said: number | null, due: number, currency: string): Quick[] {
  if (!said || said <= due || quick.some((q) => q.cents === said)) return quick
  const slot = quick.findIndex((q) => q.key === "b")
  const at = slot >= 0 ? slot : quick.findIndex((q) => q.key === "other")
  const out = [...quick]
  out.splice(at, slot >= 0 ? 1 : 0, { key: "said", label: money(said, currency), cents: said })
  return out
}

/** El vuelto o lo que falta, con lo que dio la clienta. */
export function changeText(given: number | null, due: number, currency: string) {
  if (given === null) return null
  if (given > due) return { ok: true, text: `Dale de vuelto ${money(given - due, currency)}` }
  if (given === due && due > 0) return { ok: true, text: "Justo: no hay vuelto" }
  return { ok: false, text: `Faltan ${money(due - given, currency)} para completar el pago.` }
}

/**
 * La captura que mandó y la tienda no confirmó. Se decide solo con lo que dijo el servidor: una
 * respuesta anterior que esperaba (ya recibió la captura) y una posterior que ya no espera y todavía
 * falta cobrar, sin otra captura en la cola. Lo que la cola muestra como hecho no cuenta. El
 * servidor no da el motivo; solo esto se puede saber.
 */
export function proofNotConfirmed(
  before: Pick<CourierOrder, "waitingStore" | "pendingCents"> | null,
  now: Pick<CourierOrder, "waitingStore" | "pendingCents" | "dueCents">,
  queued: boolean,
): boolean {
  return (
    !queued &&
    Boolean(before && (before.waitingStore || before.pendingCents > 0)) &&
    !now.waitingStore &&
    now.pendingCents === 0 &&
    now.dueCents > 0
  )
}

/**
 * Lo que cobró en efectivo una entrega que el servidor rechazó: solo esa plata la tiene él en la
 * mano (POS y billeteras van a la cuenta de la tienda).
 */
export function cashInHand(data: Record<string, unknown>, methods: DoorMethod[]): number {
  const payments = Array.isArray(data.payments)
    ? (data.payments as { methodId?: unknown; amountCents?: unknown }[])
    : []
  const cash = new Set(methods.filter((m) => m.kind === "cash").map((m) => m.id))
  return payments.reduce(
    (sum, p) =>
      sum + (typeof p.amountCents === "number" && cash.has(String(p.methodId)) ? p.amountCents : 0),
    0,
  )
}

/** Qué falta para dejarlo en la agencia; null si está todo. */
export function agencyMissing(tracking: string, photo: string | null): string | null {
  const short = tracking.length < 5
  if (short && !photo) return "Escribe el N.º de envío y toma la foto del comprobante."
  if (short) return "Escribe el N.º de envío."
  return photo ? null : "Toma la foto del comprobante."
}

/** Los motivos de Despachos: «No pagó» solo si había algo que cobrar en la puerta. */
export const missedChoices = (order: CourierOrder) =>
  MISSED_CHOICES.filter((choice) => choice.value !== "no_pago" || order.doorCents > 0)

/** El código como filas de tramos del mismo color (pocas piezas que dibujar). */
export function qrRows(text: string) {
  const { size, data } = QRCode.create(text, { errorCorrectionLevel: "M" }).modules
  const runs = Array.from({ length: size }, (_, y) => {
    const row: { dark: boolean; length: number }[] = []
    for (let x = 0; x < size; x++) {
      const dark = Boolean(data[y * size + x])
      const last = row.at(-1)
      if (last && last.dark === dark) last.length++
      else row.push({ dark, length: 1 })
    }
    return row
  })
  return { size, runs }
}

/* ---------------------------------------------------------------------- «Mi plata» */

export interface CashView {
  /** «Entrega a Calzados Rosa» o «Nada pendiente · faltaron S/ 5». */
  title: string
  /** Lo que le falta entregar; null si no falta nada. */
  amount: number | null
  /** Cómo se forma esa cifra, sin repetirla ni decir ceros. */
  rows: { label: string; detail: string[]; cents: number | null }[]
  /** Lo que la tienda ya recibió hoy. */
  received: string[]
  /** POS y billeteras: van a la cuenta de la tienda, no se entregan. */
  direct: string | null
}

const differenceText = (cents: number, currency: string) =>
  cents < 0 ? `faltaron ${money(-cents, currency)}` : `sobraron ${money(cents, currency)}`

/**
 * «Mi plata» de una tienda: lo que entrega = lo cobrado hoy + lo de otros días. Las cifras las
 * cuenta el servidor; aquí solo se dicen. Sin nada que decir, null.
 */
export function cashView(cash: CourierCash): CashView | null {
  const { currency, name } = cash.store
  const owed = cash.toHandOverCents
  const earlier = cash.earlierCents
  const today = owed - earlier
  const last = cash.handovers.at(-1)
  const direct = [
    cash.posCents > 0 ? `Con POS cobraste ${money(cash.posCents, currency)}` : "",
    cash.walletCents > 0 ? `Con billetera cobraste ${money(cash.walletCents, currency)}` : "",
  ].filter(Boolean)
  const received = cash.handovers.map(
    (one) =>
      `La tienda recibió ${money(one.receivedCents, currency)} ${atClock(one.at)}.` +
      (one.differenceCents !== 0
        ? ` ${differenceText(one.differenceCents, currency).replace(/^./, (c) => c.toUpperCase())}: quedó anotado en Caja.`
        : ""),
  )
  const anything = owed > 0 || cash.collected.length > 0 || received.length > 0 || direct.length > 0
  if (!anything) return null
  const rows: CashView["rows"] = []
  if (owed > 0) {
    const both = today > 0 && earlier > 0
    if (today > 0)
      rows.push({
        label: "Cobrado hoy",
        detail: cash.collected
          .filter((one) => !one.received)
          .map((one) => `${one.number} · ${shortName(one.customerName)} · ${clockText(one.at)}`),
        cents: both ? today : null,
      })
    if (earlier > 0) rows.push({ label: "De otros días", detail: [], cents: both ? earlier : null })
  }
  return {
    title:
      owed > 0
        ? `Entrega a ${name}`
        : `Nada pendiente${last && last.differenceCents !== 0 ? ` · ${differenceText(last.differenceCents, currency)}` : ""}`,
    amount: owed > 0 ? owed : null,
    rows,
    received,
    direct: direct.length ? `${direct.join(" y ")}: ya está en la cuenta de la tienda.` : null,
  }
}
