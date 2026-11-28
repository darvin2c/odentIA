/**
 * Lo que la API le da a gestorIA Reparto (`apps/reparto`), sin nada del servidor: la app lo importa
 * tal cual (como la web importa `precio-aviso.ts`). La app no calcula cobros, pasos ni reglas: los
 * recibe hechos de aquí (ADR 0260).
 */

/** El paso que ve todo gestorIA (`pasos.ts`): el mismo nombre en Pedidos, Despachos y la app. */
export type CourierStep =
  | "por_pagar"
  | "por_confirmar"
  | "pagado"
  | "preparando"
  | "por_salir"
  | "en_camino"
  | "entregado"
  | "anulado"
  | "no_entregado"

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
export type DoorKind = "efectivo" | "pos" | "yape" | "plin"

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
export type CourierTrip = "reparto" | "agencia"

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
  /** Se paga al recibir (lo cobra él). */
  atDoor: boolean
  totalCents: number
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
}

/** Lo que cobró hoy en esa tienda, por medio (lo cuenta el servidor). */
export interface CourierMoney {
  cashCents: number
  cardCents: number
  transferCents: number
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
  /** Cuántas tiene para mañana. */
  tomorrow: number
  money: CourierMoney
}

export interface CourierToday {
  days: CourierDay[]
}

/** La invitación, como la ve quien abre el link (sin entrar todavía). */
export interface CourierInvitationView {
  storeName: string
  color: string | null
  /** Cómo lo llama la tienda. */
  courierName: string
  state: "abierta" | "usada" | "vencida" | "anulada"
  expiresAt: string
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

/** El mensaje de WhatsApp con el que la tienda invita a repartir (tablero 23). */
export function invitationText(courierName: string, storeName: string, link: string): string {
  const first = courierName.trim().split(/\s+/)[0] ?? courierName
  return `Hola ${first}, ${storeName} te invita a repartir con gestorIA. Entra aquí: ${link}`
}

/** «Rocío P.»: el nombre y la inicial del apellido. */
export function shortName(name: string): string {
  const [first, last] = name.trim().split(/\s+/)
  return last ? `${first} ${last[0]}.` : (first ?? name)
}
