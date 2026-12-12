import type { CardToDo, OrderToDo } from "./home"
import type { OrderStep, PathStep } from "./order-steps"
import type { CaseKind, CaseState } from "./return-cases"
import { type DeliveryType, money, type PaymentCollection, type PaymentTypeCode } from "./store"

/**
 * Lo que la pantalla sabe de los pedidos (paso B4): sus tipos, como los dice el servidor, y sus
 * nombres para la persona. Qué se puede hacer con cada uno lo decide el servidor.
 */

export type OrderState =
  | "to_pay"
  | "to_confirm"
  | "to_ship"
  | "on_the_way"
  | "delivered"
  | "cancelled"
export type OrderChannel = "whatsapp" | "instagram" | "messenger" | "other"
export type OrderFilter =
  | "open"
  | "to_confirm"
  | "to_pay"
  | "to_deliver"
  | "today"
  | "delivered"
  | "cancelled"

/**
 * El saldo de un pedido, como lo calcula el servidor en un solo lugar: lo cobrado, lo que espera a
 * una persona, lo devuelto y lo que falta cobrar (total − pagado − por confirmar). «Pagado» es no
 * deber nada con todo confirmado; lo que sobra es lo que falta devolver. La pantalla no lo
 * recalcula.
 */
export interface Balance {
  confirmedCents: number
  pendingCents: number
  dueCents: number
  overCents: number
  paid: boolean
  /** Lo que la tienda ya devolvió (tablero 17). */
  refundedCents: number
}

/** De dónde vino (solo información): lo armó Sofi o lo anotó alguien del equipo. */
/**
 * De dónde vino (solo información): la campaña de Argos con su nombre y su motivo (si Sofi armó el
 * pedido en la conversación de su encargo), Sofi o el equipo.
 */
export type OrderOrigin =
  | { kind: "campaign"; title: string; reason: string }
  | { kind: "sofi" }
  | { kind: "team"; name: string | null }

/** Quién hizo o hará cada cosa (`apps/api/src/order-steps.ts`), siempre con su nombre. */
export type StepActor =
  | "sofi"
  | "argos"
  | "gateway"
  | "courier"
  | "person"
  | "customer"
  | "gestoria"

/** Lo que falta: quién lo moverá, cuándo (en palabras) y qué. Lo arma el servidor. */
export interface StepNext {
  actor: StepActor
  name: string
  when: string
  at: string | null
  text: string
  step: PathStep | null
}

/** Un paso del camino: el hecho con quién y cuándo; el que falta, con quién lo moverá. */
export interface PathItem {
  step: PathStep
  status: "done" | "current" | "pending" | "not_reached"
  done: { actor: StepActor; name: string; at: string } | null
  next: StepNext | null
}

/** Las etapas de la lista (las pestañas), como las cuenta el servidor. */
export type OrderView =
  | "open"
  | "to_collect"
  | "to_prepare"
  | "on_the_way"
  | "delivered"
  | "cancelled"
  | "returns"
  | "all"

export const VIEWS: { value: OrderView; label: string }[] = [
  { value: "open", label: "Abiertos" },
  { value: "to_collect", label: "Por cobrar" },
  { value: "to_prepare", label: "Por preparar" },
  { value: "on_the_way", label: "En camino" },
  { value: "delivered", label: "Entregados" },
  { value: "cancelled", label: "Anulados" },
  { value: "returns", label: "Cambios y devoluciones" },
  { value: "all", label: "Todos" },
]

/** Los filtros de la lista que cuenta el servidor, con la misma definición que Despachos. */
export type OrderFacet = "day" | "channel" | "origin" | "courier" | "charge"

/** Repartidor y Cobro: los mismos en Pedidos y en Despachos (`courierSql`, `chargeSql`). */
export const REP_LABELS: Record<string, string> = { agency: "Por agencia", none: "Sin repartidor" }
export const CHARGE_LABELS: Record<string, string> = {
  on_delivery: "Al recibir",
  paid: "Pagado",
  due: "Falta cobrar",
}

/**
 * Las opciones de un filtro con su número, del servidor (`facets`); mientras no llegan, sus nombres
 * sin número.
 */
export function facetOptions(
  list: { value: string; label?: string; count?: number }[] | undefined,
  labels: Record<string, string>,
): { value: string; label: string; count?: number }[] {
  return (list ?? Object.keys(labels).map((value) => ({ value }))).map(
    (o: { value: string; label?: string; count?: number }) => ({
      value: o.value,
      label: o.label || labels[o.value] || o.value,
      count: o.count,
    }),
  )
}

/**
 * El cobro, aparte de la etapa (decisión 10 del lienzo de Despachos), del saldo único: «Pagado» (no
 * si la etapa ya lo dice), «Al recibir S/ 229», «Falta S/ 27» o «Por confirmar S/ 74». Null: nada.
 * El mismo en «Te toca», Despachos y la ruta de cada repartidor.
 */
export function chargeLabel(
  order: { step: OrderStep; balance: Balance; paymentCollection: PaymentCollection },
  money: (cents: number) => string,
): { text: string; tone: "ok" | "due" } | null {
  const { balance } = order
  if (order.step === "cancelled") return null
  if (balance.paid) return order.step === "paid" ? null : { text: "Pagado", tone: "ok" }
  if (balance.dueCents > 0)
    return {
      text: `${order.paymentCollection === "on_delivery" && balance.confirmedCents === 0 ? "Al recibir" : "Falta"} ${money(balance.dueCents)}`,
      tone: "due",
    }
  if (balance.pendingCents > 0)
    return { text: `Por confirmar ${money(balance.pendingCents)}`, tone: "due" }
  return null
}
export interface FacetOption {
  value: string
  label?: string
  count: number
}

export interface OrderRow {
  id: string
  number: string
  state: OrderState
  /** El paso que se ve, del servidor (`lib/order-steps.ts` dice su nombre). */
  step: OrderStep
  /** El cobro, del saldo: al recibir, pagado o falta cobrar; null si se anuló. */
  charge: "on_delivery" | "paid" | "due" | null
  origin: OrderOrigin
  /** La foto del primer producto, si el catálogo la tiene. */
  photoId: string | null
  courierName: string | null
  agency: string | null
  tracking: string | null
  deliveryType: DeliveryType
  slot: { start: number; end: number; label: string } | null
  /** Lo que le toca a quien mira en este pedido (el botón de su fila); null si avanza solo. */
  toDo: OrderToDo | null
  channel: OrderChannel
  customerName: string
  totalCents: number
  /** La moneda con que nació: un anulado de antes de cambiarla sigue en la suya. */
  currency: string | null
  paymentName: string
  paymentCollection: PaymentCollection
  deliveryName: string
  deliveryZone: string | null
  deliverOn: string | null
  priceExpiresAt: string | null
  createdAt: string
  lines: { productName: string; variantName: string; quantity: number; gift: boolean }[]
  confirmedBy: string | null
  /** De «Probar a Sofi»: no mueve stock ni cuenta en Reportes. */
  test: boolean
  bySofi: boolean
  balance: Balance
  paid: boolean
  /** El vuelto que lleva quien entrega: «Lleva vuelto de S/ 71»; null si no lo lleva. */
  change: PayChange | null
  /** «Cambio del 0147»: el número del pedido entregado del que sale; null si no es un cambio. */
  exchangeOf: string | null
  /** Su cambio o devolución con la política (el del entregado, o del que salió este pedido). */
  returnCase: { id: string; kind: CaseKind; stage: string; state: CaseState } | null
}

/** Con cuánto dijo que paga en efectivo y el vuelto que lleva quien entrega (null si no alcanza). */
export interface PayChange {
  paysWithCents: number
  changeCents: number | null
}

/**
 * Un cargo del pedido (dinero): el viaje que no se entregó, si la regla de la tienda dice que lo paga
 * la clienta. Está en lo que falta cobrar, salvo que se haya perdonado (queda con su motivo).
 */
export interface OrderCharge {
  id: string
  /** El «No se entregó» que lo dejó. */
  eventId: string
  kind: "trip"
  amountCents: number
  createdAt: string
  createdByName: string | null
  waived: { at: string; reason: string; byName: string | null } | null
  /** Ya lo pagó (todo o en parte): no se perdona, se devuelve lo pagado. */
  paid: boolean
}

export interface OrderList {
  /** Qué día es en la tienda, con su hora. */
  today: string
  orders: OrderRow[]
  counts: Record<OrderFilter, number>
  /** «Te toca» de los pedidos y los reclamos, para quien mira: el botón del encabezado. */
  toDo: CardToDo[]
  /** Cuántos hay en cada etapa con los filtros puestos (null en la lista de antes). */
  views: Record<OrderView, number> | null
  /** Cada opción de cada filtro con cuántos verías al elegirla. */
  facets: Partial<Record<OrderFacet, FacetOption[]>>
}

export interface OrderLine {
  id: string
  variantId: string
  productName: string
  variantName: string
  sku: string
  quantity: number
  listUnitCents: number
  autoUnitCents: number
  floorUnitCents: number
  unitCents: number
  gift: boolean
  /** La promoción con que se vendió la línea; null si no llevó ninguna. */
  promotionName?: string | null
  photoId: string | null
}

/**
 * Una variante puede ir en dos líneas del pedido (lo anotado y lo añadido a otro precio, tras un
 * «Cambiar»). Lo que escribe la persona es una fila por variante: aquí se juntan, con la cantidad
 * total y cuántas líneas eran.
 */
export function joinLines<T extends { variantId: string; quantity: number }>(
  lines: T[],
): (T & { parts: number })[] {
  const out = new Map<string, T & { parts: number }>()
  for (const line of lines) {
    const had = out.get(line.variantId)
    out.set(
      line.variantId,
      had
        ? { ...had, quantity: had.quantity + line.quantity, parts: had.parts + 1 }
        : { ...line, parts: 1 },
    )
  }
  return [...out.values()]
}

export interface OrderPayment {
  id: string
  kind: PaymentCollection
  status: "to_confirm" | "confirmed" | "mismatch"
  amountCents: number
  /** Con qué pagó: el medio de la tienda («Yape», «Efectivo al recibir»). */
  methodName: string
  methodType: PaymentTypeCode
  operation: string | null
  hasPhoto: boolean
  /** Pago con el POS de la tienda entregado sin foto del voucher. */
  missingVoucherPhoto?: boolean
  note: string | null
  createdAt: string
  reviewedAt: string | null
  createdByName: string | null
  reviewedByName: string | null
  byLink: boolean
  /** Si se confirma, cuánto pasaría del total: más de 0 es un pago doble. */
  overIfConfirmedCents: number
  /** A nombre de quién está el medio de la tienda (su titular), para compararlo con su Yape o su banco. */
  holder: string | null
  /** La lectura de la captura: solo qué se ve distinto, nunca lo leído. Nula sin imagen. */
  check: ReceiptCheck | null
  /** La misma captura en otro pedido de la tienda, con el estado de ese pago. */
  repeated: RepeatedReceipt[]
}

/** Lo que se ve distinto en la captura, frente a lo anotado. */
export type CheckDifference = "not_payment" | "amount" | "holder" | "date"

export type ReceiptCheck =
  | { state: "revisando" }
  | { state: "unreadable" }
  | { state: "read"; differences: CheckDifference[]; checked: CheckField[] }

/** Lo que se pudo comparar; lo demás no se leyó (o el medio no tiene titular). */
export type CheckField = "amount" | "holder" | "date"

export interface RepeatedReceipt {
  orderId: string
  number: string
  status: OrderPayment["status"]
  by: "imagen" | "operacion"
}

export interface OrderEvent {
  deliveryStatus?: keyof typeof import("./message-delivery").receiptWords | null
  /** Por qué no salió un aviso: «No se pudo avisar por WhatsApp: …» o «Ya no correspondía: …». */
  deliveryError?: string | null
  id: string
  action:
    | "created"
    | "link"
    | "proof"
    | "payment_confirmed"
    | "payment_mismatch"
    | "payment_link"
    | "shipped"
    | "delivered"
    | "cancelled"
    | "notice"
    | "changed"
    | "not_delivered"
    | "rescheduled"
    | "payment_undone"
    | "courier"
    | "shipping"
    | "exchange"
    | "money_refunded"
    | "preparing"
    | "packed"
    | "packing_undone"
    | "balance_request"
    /** Un paso de un cambio o una devolución con la política (`detail.step`). */
    | "return_case"
    | "pays_with"
    | "back_at_store"
    | "payment_reminder"
    | "charge_waived"
    | "payment_corrected"
    /** La captura esperó 30 minutos sin que nadie la confirme: se recordó a quien confirma pagos. */
    | "proof_waiting"
    /** La factura de la clienta (`detail.step`: requested, changed, dropped, issued). */
    | "invoice"
  detail: Record<string, unknown>
  createdAt: string
  actorName: string | null
  byLink: boolean
  /** Quién lo hizo, para el seguimiento (gestorIA, Sofi, la pasarela, la persona, la clienta). */
  actor: StepActor
  name: string
  /** El paso del camino que completó, si completó alguno. */
  step: PathStep | null
  /** Lo que escribió la clienta en el chat justo antes de lo que hizo Sofi. */
  quote: string | null
}

export interface OrderDetail {
  id: string
  number: string
  /** Un pago con tarjeta (Culqi) del que no se sabe si entró; null si no hay. */
  cardInDoubt: {
    attemptId: string
    amountCents: number
    createdAt: string
    provider: "culqi" | "niubiz"
    purchaseNumber: string | null
  } | null
  state: OrderState
  /** El paso que se ve, del servidor: el mismo de la lista, Despachos e Inicio. */
  step: OrderStep
  /** Los pasos del camino, a lo ancho, con quién y cuándo. */
  path: PathItem[]
  /** Lo que falta, en orden: quién lo moverá y cuándo. */
  missing: StepNext[]
  /** Lo que le toca a quien lo mira (el botón principal, también un reclamo); null si avanza solo. */
  toDo: CardToDo | null
  origin: OrderOrigin
  /** «Se lo di a…»: cuándo y quién lo empacó. */
  packedAt: string | null
  packedByName: string | null
  /** Hasta cuándo está separado lo que lleva; null si no separa. */
  heldUntil: string | null
  channel: OrderChannel
  /** La ficha de la clienta (entrega 4); null en los pedidos de antes y en los de prueba. */
  customerId: string | null
  customerName: string
  customerPhone: string | null
  address: string
  notes: string
  /** La forma de entrega de la tienda con que se armó: con ella se abre «Cambiar». */
  deliveryMethodId: string | null
  deliveryName: string
  deliveryType: DeliveryType
  deliveryZone: string | null
  deliveryListCents: number
  deliveryCents: number
  deliveryFreeByPolicy: boolean
  /** El medio de la tienda con que se cobra (por su id): el que se propone al devolver. */
  paymentMethodId: string | null
  paymentName: string
  paymentCollection: PaymentCollection
  paymentDetails: string
  itemsAutoCents: number
  subtotalCents: number
  discountCents: number
  giftCents: number
  totalCents: number
  /** La moneda con que nació el pedido (una prueba de antes de cambiarla sigue en la suya). */
  currency: string
  /** El IGV de su total, según el régimen de la tienda cuando nació; null: no se separa. */
  tax: { percent: number; baseCents: number; taxCents: number } | null
  marginCents: number
  marginUsedCents: number
  priceExpiresAt: string | null
  priceExpired: boolean
  deliverOn: string | null
  /** Su franja (Despachos); null: sin franja. */
  slot: { start: number; end: number; label: string } | null
  /** Quién lo lleva. */
  courierId: string | null
  courierName: string | null
  /** Por agencia: con cuál va. */
  agency: string | null
  tracking: string | null
  linkUrl: string | null
  linkConnected: boolean
  /** La pasarela está en modo prueba: este pedido no se cobra por link (Cobros). */
  linkTestMode: boolean
  /** Conectada, pero ya no deja cobrar: venció su permiso o se quitó. */
  linkBroken: boolean
  cancelReason: string | null
  /** Anulado al vencer una relámpago: un pago que llegue se acepta a ese precio o se devuelve. */
  flashExpired: boolean
  /** Aceptarlo pasaría el tope de la relámpago: cuántas quedan y cuántas lleva; avisa, no frena. */
  flashOver: { name: string; left: number; units: number } | null
  createdAt: string
  balance: Balance
  /** «Pagado»: no falta cobrar y todo está confirmado. */
  paid: boolean
  /** Con cuánto dijo que paga en efectivo al recibir; null si no lo dijo. */
  paysWithCents: number | null
  /** Al recibir con adelanto: lo que adelanta con su link (el resto, en la puerta). */
  advanceCents: number
  /** El vuelto que lleva quien entrega; null si no dijo con cuánto paga o ya no debe nada. */
  change: PayChange | null
  /**
   * Al recibir y sin entregar: lo que se cobra en la puerta (lo que falta, menos el adelanto que
   * espera su link) y si es en efectivo. Null en lo demás. Lo dice el servidor (`doorCentsOf`).
   */
  door: { cents: number; cash: boolean } | null
  /** Los cargos del pedido (el viaje que no se entregó), también los perdonados. */
  charges: OrderCharge[]
  /** Ya entró dinero (un pago confirmado o uno por el link que espera): lo anula quien confirma pagos. */
  moneyIn: boolean
  stockPending: boolean
  test: boolean
  bySofi: boolean
  /**
   * «Venta de la campaña «…»»: la campaña de Argos que lo vendió, con su motivo (solo mide: el
   * cobro de gestorIA no depende de eso); null si no salió de una.
   */
  campaign?: { title: string; reason: string } | null
  lines: OrderLine[]
  payments: OrderPayment[]
  events: OrderEvent[]
  /** «Cambio del 0147»: el pedido entregado del que sale este cambio. */
  exchangeOf: { id: string; number: string } | null
  /** «Cambio en el 0171»: los cambios que salieron de este pedido. */
  exchanges: { id: string; number: string; state: OrderState }[]
  /** Lo que vuelve en este cambio, a lo que se pagó, con su motivo. */
  returns: OrderReturn[]
  /** Lo que vuelve, a lo que se pagó: se descuenta del total. */
  returnCreditCents: number
  /** El monto fijo por cambio de la política (en el pedido de un cambio). */
  exchangeFeeCents?: number
  /** Lo que todavía puede volver de este pedido entregado, por variante. */
  returnable: { variantId: string; quantity: number }[]
  /** El dinero que la tienda devolvió de lo que sobra. */
  refunds: OrderRefund[]
  /** Lo que la tienda se quedó de lo pagado al anular, por su regla del adelanto (dinero). */
  keptCents: number
  /** La factura que pidió la clienta, entera para copiarla; null: boleta. */
  invoice: OrderInvoice | null
  /** La tienda da factura («Doy factura» en Datos de la tienda › Impuestos). */
  issuesInvoices: boolean
  /** Sus cambios y devoluciones con la política (o el caso del que salió este pedido). */
  cases: { id: string; kind: CaseKind; state: CaseState; stage: string }[]
  /** El viaje de un cambio o una devolución: por recoger o ya recogido. */
  returnStage: "to_pick_up" | "picked_up" | null
}

/** La factura de un pedido: sus datos para copiar y, si ya se emitió, quién y cuándo. */
export interface OrderInvoice {
  status: "pending" | "issued"
  taxId: string
  legalName: string
  taxAddress: string
  email: string
  hasPdf: boolean
  issuedAt: string | null
  issuedByName: string | null
}

export interface OrderReturn {
  variantId: string
  productName: string
  variantName: string
  sku: string
  quantity: number
  unitCents: number
  reason: string
  /** Cuándo volvió a la tienda; null mientras no llega. */
  returnedAt: string | null
}

export interface OrderRefund {
  id: string
  amountCents: number
  methodName: string
  createdAt: string
  createdByName: string | null
  /** «en_curso»: la pasarela lo está devolviendo o no se sabe si lo devolvió. No es devuelto. */
  status: "in_progress" | "done"
}

/** «Sandalia beige 38», «Medias × 2». */
export function itemText(line: { productName: string; variantName: string; quantity: number }) {
  return `${line.productName}${line.variantName === "Única" ? "" : ` ${line.variantName}`}${line.quantity > 1 ? ` × ${line.quantity}` : ""}`
}

export interface Quote {
  lines: {
    listUnitCents: number
    autoUnitCents: number
    floorUnitCents: number
    unitCents: number
    gift: boolean
    quantity: number
  }[]
  itemsAutoCents: number
  subtotalCents: number
  discountCents: number
  giftCents: number
  deliveryListCents: number
  deliveryCents: number
  deliveryFreeByPolicy: boolean
  marginCents: number
  marginUsedCents: number
  totalCents: number
  negotiated: boolean
}

/**
 * Cómo quedaría un pedido con «Cambiar», sin guardarlo: lo calcula el servidor con la misma
 * operación que al guardar (el total, el saldo con sus pagos y si alcanza el stock).
 */
export interface ChangePreview {
  changes: string[]
  fields: Record<string, string>
  totalCents: number | null
  balance: Balance | null
  stockPending: boolean
  /** Lo que diría el aviso del total nuevo («Que Sofi le avise»); null si no hay aviso. */
  notice: string | null
  /** Se paga al recibir y con el cambio ya no cumple la regla de la tienda: la regla (avisa). */
  onDeliveryWarning?: string | null
}

/**
 * ¿Se puede pagar al recibir? Lo dice el servidor con la regla única de la tienda (`checkOnDelivery`
 * de `apps/api/src/on-delivery.ts`): si se puede, cuánto adelanta con su link; si no, la regla.
 */
export type OnDeliveryCheck =
  | { ok: true; advanceCents: number; rule: string }
  | { ok: false; code: "apagado" | "agencia" | "zona" | "monto" | "compras"; rule: string }

/** Lo que todavía no salió: se cambia o se pasa a otro día. */
export const NOT_SHIPPED: OrderState[] = ["to_pay", "to_confirm", "to_ship"]

/** Los motivos de «No se entregó»; si es otro, se escribe. */
export const MISSED_REASONS = ["No contestó", "Dirección errada"] as const

/**
 * Qué pasó en la puerta (decisión 7 del lienzo de Pedidos): no estaba (vuelve a salir otro día), no
 * quiso recibirlo o no pagó (vuelve a la tienda y Sofi le pregunta si lo quiere otro día). Las
 * mismas claves que el servidor (`MISSED_MOTIVES` de `apps/api/src/pedidos.ts`).
 */
export const MISSED_MOTIVES = [
  { value: "no_estaba", label: "No estaba" },
  { value: "no_quiso", label: "No quiso recibirlo" },
  { value: "no_pago", label: "No pagó en la puerta" },
] as const
export type MissedMotive = (typeof MISSED_MOTIVES)[number]["value"]

/** Si pagó antes con su link un pedido que era al recibir: no debe nada y no se cobra en la puerta. */
export function paidBefore(
  order: Pick<OrderDetail, "paymentCollection" | "payments" | "balance">,
): boolean {
  return (
    order.paymentCollection === "on_delivery" &&
    order.balance.dueCents === 0 &&
    order.payments.some((p) => p.kind === "link" && p.status === "confirmed")
  )
}

/** Lo que vuelve a la tienda (no lo quiso o no pagó): todavía con quien lo llevaba, o ya en ella. */
export function isBack(order: Pick<OrderDetail, "step">): boolean {
  return order.step === "returning" || order.step === "at_store"
}

/** Los cargos que todavía se cobran y no están pagados: los que se pueden perdonar. */
export function waivable(order: Pick<OrderDetail, "charges" | "state">): OrderCharge[] {
  return order.state === "cancelled" ? [] : order.charges.filter((c) => !c.waived && !c.paid)
}

/**
 * El último «No se entregó» de su historia: qué pasó, lo que dijo la clienta, su cargo del viaje (el
 * de ese viaje, `eventId`) y si Sofi ya le preguntó si lo quiere otro día (su aviso salió: uno escrito
 * sin enviar, con WhatsApp sin conectar, no le preguntó nada).
 */
export function lastMissOf(order: Pick<OrderDetail, "events" | "charges">) {
  const at = order.events.findLastIndex((e) => e.action === "not_delivered")
  const event = order.events[at]
  if (!event) return null
  const d = event.detail
  const notice = order.events
    .slice(at + 1)
    .findLast((e) => e.action === "notice" && e.detail.kind === "not_delivered")
  // El cargo es del viaje: si este «No se entregó» lo repite (el mismo viaje), es el de la primera vez.
  const trip = order.events.findLast(
    (e) => e.action === "not_delivered" && e.detail.repeated !== true,
  )
  return {
    reason: typeof d.reason === "string" ? d.reason : "",
    said: typeof d.said === "string" ? d.said : null,
    charge: order.charges.find((c) => c.eventId === (trip ?? event).id),
    notice: notice ? (notice.detail.sent === true ? "enviado" : "escrito") : null,
  }
}

/** El viaje que no se entregó, en palabras: «S/ 10 a su saldo» o «Lo paga la tienda». */
export function tripText(cents: number, currency: string): string {
  return cents > 0 ? `${money(cents, currency)} a su saldo` : "Lo paga la tienda"
}

/** El día siguiente a `date` («2026-11-26» → «2026-11-27»), en el calendario. */
export function nextDay(date: string): string {
  const day = new Date(`${date}T12:00:00Z`)
  day.setUTCDate(day.getUTCDate() + 1)
  return day.toISOString().slice(0, 10)
}

/**
 * Si volvió sin entregar y todavía no sale otra vez: el motivo de la última vez, o null. Sale de su
 * historia («No se entregó» después del último «Salió»).
 */
export function missedReason(order: Pick<OrderDetail, "state" | "events">): string | null {
  if (order.state !== "to_ship") return null
  const last = order.events.findLast((e) => e.action === "shipped" || e.action === "not_delivered")
  return last?.action === "not_delivered" ? String(last.detail.reason ?? "") : null
}

export interface SellableVariant {
  id: string
  productName: string
  variantName: string
  sku: string
  stock: number
  listUnitCents: number
  autoUnitCents: number
  floorUnitCents: number
  promotion: string | null
  /** Por encargo, con cupo o en preventa: se vende sin stock y el pedido espera a que entre. */
  sellsWithoutStock: boolean
  status: "made_to_order" | "limited_capacity" | "presale" | "clearance" | "discontinued" | null
}

const WITHOUT_STOCK: Record<string, string> = {
  made_to_order: "por encargo",
  limited_capacity: "con cupo",
  presale: "preventa",
}

/**
 * Cómo se lee una variante en la lista para anotar o cambiar un pedido: su precio de hoy y lo que
 * queda. Sin stock, «agotado», salvo lo que se vende sin stock (por encargo, con cupo o en
 * preventa), que dice eso y se puede elegir.
 */
export function sellableLabel(v: SellableVariant, price: string): string {
  const name = `${v.productName}${v.variantName === "Única" ? "" : ` · ${v.variantName}`}`
  return `${name} — ${price} · ${stockWord(v)}`
}

/** Lo que queda, en palabras: «quedan 3», «por encargo» o «agotado». */
export function stockWord(v: Pick<SellableVariant, "stock" | "sellsWithoutStock" | "status">) {
  if (v.stock > 0) return `quedan ${v.stock}`
  if (v.sellsWithoutStock) return WITHOUT_STOCK[v.status ?? ""] ?? "se vende sin stock"
  return "agotado"
}

/** Si se puede elegir para un pedido nuevo: hay stock o se vende sin él. */
export const canPick = (v: SellableVariant) => v.stock > 0 || v.sellsWithoutStock

/**
 * El nombre de cada estado. «Pago por confirmar» nunca se dice como pagado, y «Pagado» solo si no
 * falta cobrar nada con todo confirmado (el saldo del servidor).
 */
export function stateName(order: {
  state: OrderState
  paymentCollection: PaymentCollection
  balance: Balance
  /** Bajo cero: un cambio que cuesta menos o una devolución (tablero 17). */
  totalCents?: number
}): string {
  const { balance } = order
  const nothingYet = balance.confirmedCents + balance.pendingCents === 0
  // Lo que la tienda devuelve de un cambio no es «Pagado»: falta devolverlo.
  const toRefund = (order.totalCents ?? 0) < 0 && balance.overCents > 0
  if (toRefund && (order.state === "to_ship" || order.state === "on_the_way"))
    return order.state === "to_ship" ? "Por salir · falta devolver" : "En camino · falta devolver"
  if (toRefund && order.state === "delivered") return "Entregado · falta devolver"
  // Ya devuelto, tampoco: no se cobró nada en el cambio.
  if ((order.totalCents ?? 0) < 0 && order.state === "to_ship") return "Por salir"
  switch (order.state) {
    case "to_pay":
      return "Por pagar"
    case "to_confirm":
      return "Pago por confirmar"
    case "to_ship":
      if (balance.paid) return "Pagado · por salir"
      if (balance.dueCents === 0) return "Por salir · pago por confirmar"
      return order.paymentCollection === "on_delivery" && nothingYet
        ? "Por salir · cobra al recibir"
        : "Por salir · falta cobrar"
    case "on_the_way":
      return balance.dueCents > 0 ? "En camino · falta cobrar" : "En camino"
    case "delivered":
      return balance.dueCents > 0 ? "Entregado · falta cobrar" : "Entregado"
    default:
      return "Anulado"
  }
}

export const CHANNELS: Record<OrderChannel, string> = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  messenger: "Messenger",
  other: "Otro (llamada, tienda)",
}

export const FILTERS: { value: OrderFilter; label: string }[] = [
  { value: "open", label: "Abiertos" },
  { value: "today", label: "Para entregar hoy" },
  { value: "to_confirm", label: "Pago por confirmar" },
  { value: "to_pay", label: "Por pagar" },
  { value: "to_deliver", label: "Para entregar" },
  { value: "delivered", label: "Entregados" },
  { value: "cancelled", label: "Anulados" },
]

/**
 * Qué día es en la tienda («2026-11-19»), con su hora: la misma que usa el servidor para «Para
 * entregar hoy» y Reportes, aunque el equipo de la persona esté en otra.
 */
export function storeToday(timeZone: string, now = new Date()): string {
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).formatToParts(now)
    const part = (type: string) => parts.find((p) => p.type === type)?.value ?? ""
    return `${part("year")}-${part("month")}-${part("day")}`
  } catch {
    const pad = (n: number) => String(n).padStart(2, "0")
    return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
  }
}

/** «hoy», «mañana», «ayer» o «jue 20 nov», contados desde `today` (el de la tienda). */
export function dayName(date: string, today: string): string {
  const day = (text: string) =>
    Date.UTC(Number(text.slice(0, 4)), Number(text.slice(5, 7)) - 1, Number(text.slice(8, 10)))
  const diff = Math.round((day(date) - day(today)) / 86_400_000)
  if (diff === 0) return "hoy"
  if (diff === 1) return "mañana"
  if (diff === -1) return "ayer"
  return new Intl.DateTimeFormat("es-PE", {
    weekday: "short",
    day: "numeric",
    month: "short",
    timeZone: "UTC",
  }).format(day(date))
}

/** «19 nov, 3:42 p. m.» */
export function when(iso: string): string {
  return new Intl.DateTimeFormat("es-PE", {
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
  }).format(new Date(iso))
}
