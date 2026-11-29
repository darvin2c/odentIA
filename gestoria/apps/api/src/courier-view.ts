/**
 * Lo que la API le da a gestorIA Reparto (`apps/reparto`), sin nada del servidor: la app lo importa
 * tal cual (como la web importa `precio-aviso.ts`). La app no calcula cobros, pasos ni reglas: los
 * recibe hechos de aquí (ADR 0247).
 */

/** El paso que ve todo gestorIA (`order-steps.ts`): el mismo nombre en Pedidos, Despachos y la app. */
export type CourierStep =
  | "to_pay"
  | "to_confirm"
  | "paid"
  | "preparing"
  | "to_ship"
  | "on_the_way"
  | "delivered"
  | "cancelled"
  | "not_delivered"
  /** Lo que se recoge (un cambio o una devolución): todavía no, o ya. */
  | "to_pick_up"
  | "picked_up"
  /** No se entregó y vuelve a la tienda con él, o ya está en ella. */
  | "returning"
  | "at_store"

/** Una tienda para la que reparte, como la ve él. */
export interface CourierStore {
  storeId: string
  /** Su lugar en esa tienda (`store_courier`). */
  courierId: string
  name: string
  /** El color de «Tu marca»; null: el de gestorIA. */
  color: string | null
  currency: string
  /** Lo que esa tienda le paga por entrega, como lo anotó; null si no lo anotó. */
  payCents: number | null
  /** Es del equipo de la tienda (no se va de aquí: se va del equipo). */
  team: boolean
}

export interface CourierProfile {
  name: string
  vehicle: string
  plate: string
  /** Tiene foto: se ve en `GET /api/courier/profile/photo`. */
  photo: boolean
}

export interface CourierMe {
  person: { name: string; email: string }
  /** Null hasta que lo completa la primera vez. */
  profile: CourierProfile | null
  stores: CourierStore[]
}

/** Cómo se paga en la puerta: la forma de cobro de la tienda (Configuración › Cobros). */
export type DoorKind = "cash" | "pos" | "yape" | "plin"

export interface DoorMethod {
  id: string
  name: string
  kind: DoorKind
}

export interface CourierLine {
  name: string
  variant: string
  quantity: number
  /** La foto del producto (`GET /api/courier/stores/:id/photos/:photoId`); null sin foto. */
  photoId: string | null
}

/** Cómo sale: lo lleva él, lo deja en una agencia. */
export type CourierTrip = "route" | "agency"

/** Cómo llega lo que recoge, en sus palabras («Sin uso, con su caja»): la tienda lo revisa después. */
export const PICKUP_CONDITIONS = [
  { value: "nuevo", label: "Sin uso, con su caja" },
  { value: "con_uso", label: "Con uso" },
  { value: "con_falla", label: "Con falla" },
] as const
export type PickupCondition = (typeof PICKUP_CONDITIONS)[number]["value"]

/**
 * Un recojo (el cambio o la devolución de una clienta): lo que recoge, con su foto y su talla, y, si
 * es un cambio, lo que deja (`lines` del pedido). Sale del caso (`return-cases.ts`), no de otro dato.
 */
export interface CourierPickup {
  kind: "exchange" | "return"
  /** Lo que dijo la clienta, si lo dijo. */
  said: string | null
  back: CourierLine[]
  /** Ya lo recogió: queda por revisar en la tienda. */
  done: boolean
}

/** Qué pasó en la puerta, con las mismas claves de «No se entregó» de Despachos (`pedidos.ts`). */
export const MISSED_CHOICES = [
  { value: "no_estaba", label: "No estaba: nadie abrió" },
  { value: "no_quiso", label: "No quiso recibirlo" },
  { value: "no_pago", label: "No pagó en la puerta" },
] as const

/** Lo que pasó la última vez que no se entregó: su motivo y si vuelve a la tienda. */
export interface CourierMissed {
  reason: string
  back: boolean
}

export interface CourierOrder {
  id: string
  /** «0163». */
  number: string
  customerName: string
  /** Su celular, solo de hoy y mañana (la base no da los de otros días). */
  phone: string | null
  address: string
  /** El distrito de la entrega, si lo hay. */
  zone: string | null
  /** La referencia que dejó: «puerta verde». */
  notes: string
  trip: CourierTrip
  agency: string | null
  tracking: string | null
  /** El día (ISO) y la franja («2 a 6 p. m.»). */
  day: string | null
  slot: string | null
  step: CourierStep
  /** Se paga al recibir (lo cobra él). Una pieza por agencia nunca: se paga antes de que salga. */
  atDoor: boolean
  totalCents: number
  /**
   * Lo que cobra en la puerta: lo que falta menos el adelanto que no pagó (`doorCentsOf`, la misma
   * cuenta del pedido y de Despachos). 0 si no cobra nada en la puerta.
   */
  doorCents: number
  /** Con cuánto dijo la clienta que paga en efectivo (se lo preguntó Sofi); null si no lo dijo. */
  paysWithCents: number | null
  /** El vuelto que lleva (`changeOf`): null sin «paga con» o si lo que dijo ya no alcanza. */
  changeCents: number | null
  /** Lo que falta cobrar y lo que espera a una persona: del saldo único (`order_balance`). */
  dueCents: number
  pendingCents: number
  confirmedCents: number
  /** Una captura que mandó él en la puerta y la tienda todavía no confirma. */
  waitingStore: boolean
  /** El link de pago vigente por lo que falta: lo muestra como código. Null si no hay. */
  link: string | null
  lines: CourierLine[]
  /** Cuándo lo entregó o salió por la agencia, si ya pasó. */
  doneAt: string | null
  /** Hay algo que recoger en esta parada (un cambio o una devolución); null si no. */
  pickup: CourierPickup | null
  /** La última vez que no se entregó, si pasó. */
  missed: CourierMissed | null
  /**
   * Lo que costaría el viaje si no se entrega ahora y la regla de la tienda dice que lo paga la
   * clienta (0 si lo asume la tienda), y esa regla dicha: la misma de «No se entregó» en Despachos.
   */
  failedTrip: { cents: number; note: string } | null
}

export interface CourierDay {
  store: CourierStore
  /** Hoy en la hora de la tienda (ISO): «Hoy · jueves 27». */
  today: string
  methods: DoorMethod[]
  /** La última vez que tocó «Salí» hoy, si tocó. */
  shippedAt: string | null
  /** Lo de hoy (y lo que sigue en la calle de antes), en el orden en que lo recoge. */
  orders: CourierOrder[]
  /**
   * El sencillo que le conviene llevar al salir: la suma del vuelto de lo que todavía no sale y se
   * cobra en efectivo en la puerta. 0 si nadie paga con más de lo que debe.
   */
  sencilloCents: number
  /** Cuántas tiene para mañana. */
  tomorrow: number
}

/** Un cobro en efectivo suyo de hoy, pedido por pedido. */
export interface CourierCollection {
  orderId: string
  number: string
  customerName: string
  cents: number
  /** Cuándo lo cobró (ISO). */
  at: string
  /** La tienda ya recibió ese efectivo (un «Recibí» de Caja lo cubrió). */
  received: boolean
}

/** Un «Recibí» que la tienda le hizo hoy: lo que debía, lo que recibió y lo que no cuadró. */
export interface CourierHandover {
  id: string
  at: string
  expectedCents: number
  receivedCents: number
  /** Lo recibido menos lo que debía (falta, menos de 0; sobra, más de 0). */
  differenceCents: number
}

/**
 * «Mi plata hoy» de una tienda (lo cuenta el servidor, con las mismas definiciones de Caja:
 * `cashToReceiveIn`): el efectivo que cobró en la puerta, lo que le falta entregar a la tienda y lo
 * que la tienda ya le recibió. Reparto solo lo muestra.
 */
export interface CourierCash {
  store: CourierStore
  /** Hoy en la hora de la tienda (ISO). */
  today: string
  /** Lo que cobró hoy en efectivo, pedido por pedido, en el orden en que lo cobró. */
  collected: CourierCollection[]
  /** La suma de lo que cobró hoy en efectivo. */
  collectedCents: number
  /** Lo que le falta entregar a la tienda: todo su efectivo que nadie recibió, de hoy y de antes. */
  toHandOverCents: number
  /** De lo anterior, lo que cobró otros días. */
  earlierCents: number
  /** Lo que la tienda ya le recibió hoy (lo que entregó). */
  receivedCents: number
  handovers: CourierHandover[]
  /** Lo que cobró hoy con POS y con Yape o Plin: va a la cuenta de la tienda, no se entrega. */
  posCents: number
  walletCents: number
}

export interface CourierCashToday {
  stores: CourierCash[]
}

export interface CourierToday {
  days: CourierDay[]
}

/** La invitación, como la ve quien abre el link (sin entrar todavía). */
/**
 * De la invitación por link, que ya no existe: queda solo hasta que se quite `apps/reparto`, que lo
 * importa.
 *
 * @deprecated La API ya no lo responde.
 */
export interface CourierInvitationView {
  storeName: string
  color: string | null
  /** Cómo lo llama la tienda. */
  courierName: string
  state: "abierta" | "usada" | "vencida" | "anulada"
  expiresAt: string
}

/** «Mi QR»: lo que la app del repartidor muestra para que la tienda lo agregue. */
export interface CourierPairingCode {
  code: string
  expiresAt: string
}

/** Quién es, como lo ve la tienda antes de agregarlo. */
export interface CourierPairingPreview {
  name: string
  /** La foto de su perfil (como `data:`) o la de su cuenta; null si no tiene. */
  photo: string | null
  /** Su moto con placa, como la puso. */
  vehicle: string | null
  /** Ya repartió para esta tienda con esta cuenta: vuelve el mismo. */
  previous: { name: string } | null
}

/** Lo que pasa al marcar: hecho ahora, o ya estaba hecho con esa misma clave. */
export interface CourierDone {
  ok: true
  already: boolean
}

/** «Hoy · jueves 27». */
export function dayTitle(day: string): string {
  const words = new Intl.DateTimeFormat("es-PE", {
    weekday: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${day}T12:00:00Z`))
  return `Hoy · ${words}`
}

/** «Rocío P.»: el nombre y la inicial del apellido. */
export function shortName(name: string): string {
  const [first, last] = name.trim().split(/\s+/)
  return last ? `${first} ${last[0]}.` : (first ?? name)
}
