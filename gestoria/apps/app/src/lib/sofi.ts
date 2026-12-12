import type { OrderStep } from "./order-steps"
import type { Balance, OrderChannel, OrderState } from "./orders"
import type { AgentStop } from "./plan"
import type { BriefLine, CampaignAction, ConsentNote } from "./profile"
import type { PaymentCollection } from "./store"

/** Lo que la pantalla sabe de Sofi, Argos y Reportes (paso B5), como lo dice el servidor. */

export type AgentTone = "friendly" | "formal" | "direct"
export type AgentAddress = "informal" | "formal"
export type AgentEmojis = "none" | "few"

/** El horario del equipo: días ISO 8601 (1 = lunes … 7 = domingo) y horas «HH:MM» de la tienda. */
export interface TeamHours {
  days: number[]
  from: string
  to: string
}

/** Lo que la tienda elige para Sofi (ADR 0234): todo se elige, nada se le escribe. */
export interface AgentSettings {
  enabled: boolean
  displayName: string | null
  tone: AgentTone
  address: AgentAddress
  emojis: AgentEmojis
  offerShipping: boolean
  offerDiscount: boolean
  offerGift: boolean
  offerSecond: boolean
  handoffUpset: boolean
  /** «Es un reclamo, un cambio o una devolución»: marcada, una persona aprueba cada cambio. */
  handoffReturns: boolean
  handoffOverCents: number | null
  /** El horario de atención: se ve aquí y se cambia en Datos de la tienda. */
  teamHours: TeamHours | null
  afterHoursSells: boolean
}

export interface SofiOverview {
  settings: AgentSettings
  /** La versión de lo elegido (la hora del último cambio): se manda al guardar. */
  version: string | null
  /** El horario y lo que dice fuera de él, en las palabras de Sofi; null sin horario. */
  words: { hours: string; afterHours: string } | null
  /** Hay modelo configurado: Sofi puede responder. */
  modelReady: boolean
  tests: { id: string; createdAt: string; updatedAt: string; customerName: string | null }[]
  /** La administración detuvo a Sofi en las conversaciones de verdad (la de prueba sigue). */
  agentStop: AgentStop | null
  /** WhatsApp está conectado: la tarjeta de arriba dice si atiende sus chats. */
  whatsapp: boolean
  /** El nombre de la tienda que ve la clienta (el público de Tu marca, si lo puso). */
  shopName: string
}

/** Lo que falta para que Sofi venda: va en naranja, arriba de «Lo que sabe». */
export type SofiMissing = "delivery" | "payment" | "hours" | "policy"

/**
 * «Lo que sabe» (lienzo «gestorIA · Sofi, solo lo suyo», tablero 04): todo lo de cara a la clienta
 * que Sofi lee, por de dónde sale, como lo dice el servidor (`sofi/sources.ts`).
 */
export interface SofiSources {
  deliveries: { id: string; name: string; kind: string; words: string[] }[]
  payments: { id: string; name: string; collection: PaymentCollection }[]
  /** La política en uso (desde «Usar esta política»), en las frases que dice Sofi. */
  policy: { saved: boolean; lines: string[] }
  store: {
    hours: string | null
    contact: { id: string; label: string }[]
    pickups: { name: string; details: string }[]
    issuesInvoices: boolean
  }
  /** `sizes`: vende por tallas (algún producto tiene «Talla»). */
  catalog: { onSale: number; sizes?: boolean }
  promotions: { id: string; name: string }[]
  missing: SofiMissing[]
}

/** De la talla: lo que «Lo que aprende gestorIA» cuenta para la horma de un producto. */
export type FitMotive = "too_small" | "too_big"

/** «Lo que sabe» y «Lo que aprendió». */
export interface KnowledgeView {
  answers: { id: string; question: string; answer: string; updatedAt: string }[]
  gaps: { key: string; question: string; conversations: number; lastAt: string | null }[]
  productsWithoutDescription: { id: string; name: string }[]
  /**
   * Lo que gestorIA propone de la horma de un producto que vuelve seguido por la talla (en 60
   * días), con la frase fija que diría Sofi. Se aprueba o se quita en «Lo que aprendió».
   */
  fits: {
    productId: string
    name: string
    motive: FitMotive
    motiveName: string
    returned: number
    delivered: number
    words: string
  }[]
  /** Lo que Sofi ya dice al ofrecer cada producto: quién lo aprobó y cuándo. */
  fitNotes: {
    id: string
    productId: string
    name: string
    motive: FitMotive
    words: string
    decidedBy: string | null
    decidedAt: string
  }[]
}

/** Cómo suena cada tono: el ejemplo que ve la tienda al elegir (el mismo que lee Sofi). */
export const TONES: { value: AgentTone; label: string; example: string }[] = [
  {
    value: "friendly",
    label: "Cercana",
    example: "«Es el que más sale, Ana, ¡te va a encantar!»",
  },
  {
    value: "formal",
    label: "Amable y formal",
    example: "«Le comento, Ana, que es nuestro modelo más vendido.»",
  },
  {
    value: "direct",
    label: "Directa",
    example: "«Lo tengo en tu talla. ¿Te lo envío?»",
  },
]

export const DAYS = [
  { value: 1, short: "Lun", label: "Lunes" },
  { value: 2, short: "Mar", label: "Martes" },
  { value: 3, short: "Mié", label: "Miércoles" },
  { value: 4, short: "Jue", label: "Jueves" },
  { value: 5, short: "Vie", label: "Viernes" },
  { value: 6, short: "Sáb", label: "Sábado" },
  { value: 7, short: "Dom", label: "Domingo" },
] as const

export interface ConversationMessage {
  /** El mensaje de la clienta que responde (de Sofi o del equipo): se dibuja citado. */
  replyTo?: string
  attachment?: { type: string; name: string } | null
  sourceChatId?: string
  channel?: "whatsapp" | "instagram" | "messenger" | "test" | "web"
  id: string
  author: "customer" | "sofi" | "person"
  text: string
  createdAt: string
  delivery: "test" | "unsent" | "sent_externally" | "web" | null
  receipt?:
    | "waiting_template"
    | "sending"
    | "sent"
    | "rejected"
    | "in_doubt"
    | "out_of_window"
    | "delivered"
    | "read"
    | null
  needsTemplate: boolean
  /** El seguimiento o la campaña por la que Sofi lo escribió (`FOLLOW_UPS`). */
  followUp: "payment" | "thanks" | "back_in_stock" | "come_back" | CampaignAction | null
  byArgos: boolean
  /** La clienta mandó una foto con este mensaje (se pide aparte). */
  hasPhoto?: boolean
  /** Lo que solo existe en WhatsApp, para dibujarlo como lo que es (lienzo de WhatsApp, tablero 05). */
  whatsapp?: WhatsAppBit | null
  /** Las fotos de productos que Sofi mandó con su respuesta. */
  /** `costMicros` llega solo a quien ve Reportes. */
  basis?: {
    tools: string[]
    stopped: string[]
    handoff: string | null
    costMicros?: number | null
    /** «Por qué»: solo lo que quedó anotado en su respuesta. */
    why: string[]
  }
  /** Las fotos y el video que mandó Sofi con su respuesta (la foto se ve con `/fotos/:id`). */
  media?: {
    kind: "photo" | "video"
    id: string
    product: string
    color: string | null
    label: string | null
    urls: { video: string; poster: string } | null
  }[]
  /**
   * Los pedidos que anotó Sofi con esta respuesta; en un mensaje de la clienta, el pedido anotado de
   * su carrito de WhatsApp o donde quedó su ubicación. Debajo del mensaje, «Ver pedido».
   */
  orders?: string[]
  /** Su carrito de WhatsApp se puede anotar como pedido desde aquí (lo decide el servidor). */
  canAnnotateCart?: true
  /**
   * La foto de la clienta es la captura anotada en un pago de un pedido de este chat (la misma
   * huella de la imagen): debajo va su acción. `canConfirm` lo decide el servidor por el permiso.
   */
  payment?: {
    orderId: string
    orderNumber: string
    paymentId: string
    amountCents: number
    status: "to_confirm" | "confirmed" | "mismatch"
    confirmedBy?: string
    confirmedAt?: string
    canConfirm: boolean
  }
  /** De qué dato de la ficha salió la respuesta («Qué usó Sofi»), con dónde se completa. */
  used?: { label: string; target: string }[]
  /** Lo que no supo y le preguntó a la tienda. */
  missed?: { productId: string; question: string }[]
  /** Lo escribió por un aviso de la tienda (el pago, una respuesta), sin que la clienta escribiera. */
  notice?: boolean
}

export interface ConversationView {
  id: string
  channel: "whatsapp" | "instagram" | "messenger" | "test" | "web"
  customerName: string | null
  handler: "sofi" | "person"
  waitingReason: string | null
  /** Lo que costó el modelo: solo para quien ve Reportes. */
  costMicros?: number
  messages: ConversationMessage[]
  /** Lo que espera a una persona, en el mensaje de la clienta: la Bandeja lo marca ahí. */
  topics?: {
    id: string
    reason: string
    said: string | null
    messageId: string | null
    /** Lo que Sofi no supo y quien responde puede enseñarle (con permiso de Configuración). */
    teachable?: boolean
    createdAt: string
  }[]
  /**
   * Lo que Sofi anotó en la ficha desde esta conversación (el permiso o la baja, ADR 0240), para
   * decirlo en el hilo en su momento. Opcional: lo suma el servidor.
   */
  consentNotes?: ConsentNote[]
  /** La campaña por la que Sofi le escribe: la línea de arriba del chat; null sin campaña. */
  brief?: BriefLine | null
  orders: {
    id: string
    /** El chat del pedido (con chats unidos, el de este pedido). */
    chatId?: string | null
    number: string
    state: OrderState
    step: OrderStep
    paymentCollection: PaymentCollection
    totalCents: number
    /** La moneda con que nació: una prueba de antes de cambiarla sigue en la suya. */
    currency: string | null
    test: boolean
    balance: Balance
  }[]
}

export type AnswerStatus =
  | "replied"
  | "person"
  | "off"
  | "nothing"
  | "busy"
  | "no_model"
  | "stopped"
  | "outside_hours"

export interface StoreReport {
  period: "today" | "week" | "month"
  /** Lo cobrado menos lo que la tienda devolvió (`refundedCents`, ya restado). */
  sold: { cents: number; orders: number; ticketCents: number; refundedCents: number }
  /** El IGV de lo vendido y cobrado; null si en el periodo ningún pedido lo separa. */
  tax: { percent: number; baseCents: number; taxCents: number; untaxedCents: number } | null
  /** Lo que espera a una persona y lo que falta cobrar (total − confirmado − por confirmar). */
  pending: Record<"toConfirm" | "due", { orders: number; cents: number }>
  conversations: { total: number; bought: number }
  returning: number
  channels: { channel: OrderChannel; orders: number; cents: number }[]
  products: {
    productId: string
    name: string
    sold: number
    stock: number
    daysLeft: number | null
  }[]
  /**
   * Cambios y devoluciones del periodo: de lo entregado en el periodo (unidades), lo que se pidió
   * cambiar o devolver hasta hoy; sin lo de prueba ni lo que no se hizo. Nunca pasa de 100 %;
   * `percent` es null sin entregas.
   */
  returns: {
    delivered: number
    returned: number
    percent: number | null
    motives: { motive: string; name: string; units: number }[]
    products: {
      productId: string
      name: string
      delivered: number
      returned: number
      percent: number | null
      motives: { motive: string; name: string; units: number }[]
      fit: { state: "propuesta" | "approved"; words: string } | null
    }[]
  }
  agent: {
    conversations: number
    passedToPerson: number
    orders: number
    cents: number
    /** Lo que volvió de sus pedidos, a lo que se pagó: el cobro lo descuenta. */
    returnedCents: number
    marginCents: number
    marginUsedCents: number
    costMicros: number
    costPerConversationMicros: number
  }
}

/** Lo que hizo Argos y la semana (Reportes). Lo que le toca al equipo está en Inicio. */
export interface ArgosBoard {
  done: {
    kind: "payment" | "thanks" | "back_in_stock" | "come_back"
    title: string
    messages: { customer: string | null; text: string; needsTemplate: boolean; at: string }[]
  }[]
  week: {
    collectedCents: number
    previousCents: number
    changePercent: number | null
    conversations: number
    passedToPerson: number
  }
}

/** Lo que costó, en dólares («US$ 0.004»): el modelo se paga en dólares. */
export function usd(micros: number): string {
  const value = micros / 1_000_000
  return `US$ ${value < 0.01 && value > 0 ? value.toFixed(4) : value.toFixed(2)}`
}

/** Un mensaje de WhatsApp que no es solo texto (`whatsappViewOf` del servidor). */
export type WhatsAppBit =
  | { kind: "location"; mapUrl: string }
  | {
      kind: "cart"
      kept: number
      lines: {
        name: string | null
        code: string
        quantity: number
        soldOut: boolean
        /** La variante que se reconoció al llegar; nula si el código no está en el catálogo. */
        variantId?: string | null
      }[]
    }
  | { kind: "tapped"; title: string; product?: string | null }
  | { kind: "products"; currency: string; cards: { name: string; priceCents: number }[] }
  | { kind: "choices"; button: string; options: { title: string; note: string | null }[] }
  | { kind: "location_request" }
  | { kind: "order_button"; body: string }
