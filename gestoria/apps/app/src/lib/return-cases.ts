import { firstName } from "./home"
import { dayName, type OrderState } from "./orders"
import { shortDate } from "./profile"
import type { NotExchanged } from "./return-policy"

/**
 * Los cambios y devoluciones con la política de la tienda (lienzo de Pedidos, tableros 10 y 11):
 * lo que la pantalla sabe del caso, como lo arma el servidor (`apps/api/src/return-cases.ts`). Si está
 * dentro de la política, lo que se cobra o se devuelve, sus pasos y lo que le toca a quien mira
 * vienen hechos: aquí solo se dice con palabras. Los reclamos (`conversation_topic`) también.
 */

export type CaseKind = "exchange" | "return"
export type CaseState = "requested" | "approved" | "rejected" | "received" | "reviewed" | "closed"
export type CaseMotive = "too_small" | "too_big" | "fault" | "unwanted" | "other_model" | "color"
export type CaseWay = "pickup" | "store" | "agency"
export type CaseOutcome = "sellable" | "damaged" | "warranty"
/** Lo que le toca a una persona en un caso: el nombre de su acción en el cajón del pedido. */
export type CaseStep = "approve" | "decide" | "receive" | "review" | "refund"

/** La evaluación con la política (`checkPolicy`): la de hoy mientras espera, lo acordado después. */
/** «por Yape», pero «en línea» (el pago de la pasarela no es «por En línea»). */
export function viaOf(paymentName: string): string {
  return paymentName === "En línea" || paymentName === "Pago en línea"
    ? "en línea"
    : `por ${paymentName}`
}

export interface CaseCheck {
  inside: boolean
  /** Por qué queda fuera, con sus números: «Pasó el plazo: 12 días de 7». */
  outside: { code: string; text: string } | null
  days: number
  limitDays: number
  fault: boolean
  shippingPayer: "store" | "customer"
  shippingCents: number
  chargedCents: number
  differenceCents: number
  /** Lo que la clienta paga: la diferencia y su envío. */
  dueCents: number
  /** Lo que vuelve a la clienta. */
  moneyCents: number
  money: "original_method" | "store_credit" | null
  /** La política deja elegir y ella todavía no eligió. */
  moneyChoice: boolean
  moneyWhen: "on_review" | "on_pickup" | "fault_photo"
  /** Lo que pidió no está: lo que Sofi ofrece, en el orden de la política. */
  noStock: ("other" | "store_credit" | "return")[] | null
  creditMonths: number | null
}

/** Un paso del caso, con quién y cuándo (`casePathOf`). */
export interface CasePathItem {
  step: "requested" | "approved" | "returning" | "reviewed" | "final"
  label: string
  status: "done" | "current" | "pending" | "not_reached"
  done: { name: string; at: string; text: string | null } | null
  next: { name: string; when: string } | null
}

export type CaseToDo =
  | { kind: "approve"; label: string }
  | { kind: "decide"; label: string }
  | { kind: "receive"; label: string }
  | { kind: "review"; label: string }
  | { kind: "refund"; label: string; viaPasarela: boolean }

export interface ReturnCase {
  id: string
  kind: CaseKind
  /** «Cambio», «Cambio por falla» o «Devolución». */
  title: string
  /** Cómo va, en dos palabras («Cambio por aprobar», «Por recoger»). */
  stage: string
  state: CaseState
  motive: CaseMotive
  motiveText: string
  /** Lo que escribió la clienta. */
  said: string | null
  notChangeable: NotExchanged | null
  /** El pedido entregado. */
  order: { id: string; number: string }
  /** El pedido del cambio o de la devolución, desde que se aprobó. */
  exchange: { id: string; number: string; state: OrderState } | null
  customer: { id: string | null; name: string }
  conversationId: string | null
  returns: {
    variantId: string
    name: string
    quantity: number
    unitCents: number
    outcome: CaseOutcome | null
    outcomeNote: string | null
    photoId: string | null
  }[]
  takes: {
    variantId: string
    name: string
    quantity: number
    unitCents: number
    short: boolean
    photoId: string | null
  }[]
  way: CaseWay
  agency: string | null
  agencyCity: string | null
  tracking: string | null
  pickup: { on: string | null; courierName: string | null; slot: string | null }
  check: CaseCheck | null
  /** Lo que no se pudo evaluar, campo por campo. */
  problems: Record<string, string> | null
  /** Lo que Sofi le dice a la clienta con la política. */
  sofi: string | null
  /** La frase de «Te toca» («Cambio de Andrea: 37 → 38, mismo precio…»). */
  card: string | null
  insists: boolean
  exception: boolean
  decisionNote: string | null
  receivedNote: string | null
  photos: { id: string; kind: "fault" | "pickup"; at: string }[]
  path: CasePathItem[]
  toDo: CaseToDo | null
  currency: string
  approver: "persona" | "sofi"
  /** Las líneas de la política, para «Según tu política…». */
  policy: string[]
  /** El saldo a favor que dejó. */
  credit: { cents: number; expiresAt: string | null } | null
  /** La devolución por la pasarela que no terminó. */
  refund: {
    attempt: "sending" | "in_doubt" | "rejected"
    note: string | null
    cents: number
  } | null
  /** El medio con que se pagó el entregado («Yape», «Pago en línea»). */
  paymentName: string
  /** Ese medio, por su id: el que se propone al devolver, como el servidor. */
  paymentMethodId: string | null
}

/** Lo que se envía para pedir un cambio o una devolución (y para su vista previa). */
export interface CaseRequest {
  kind: CaseKind
  motive: CaseMotive
  said: string | null
  notChangeable: NotExchanged | null
  returns: { variantId: string; quantity: number }[]
  takes: { variantId: string; quantity: number }[]
  way: CaseWay
  agency: string | null
  agencyCity: string | null
  wants: "original_method" | "store_credit" | null
  pickupOn: string | null
}

/** Cómo quedaría el caso, sin guardarlo (`POST …/orders/:orderId/returns/preview`). */
export interface CasePreview {
  check: CaseCheck | null
  sofi: string | null
  card: string | null
  problems: Record<string, string> | null
  approver: "persona" | "sofi"
  policy: string[]
  /** Qué ofrece la tienda si vino fallado (de su política): lo que se le da por garantía. */
  faultOffer?: "choice" | "exchange_only" | "review"
}

/** Un reclamo que Sofi anotó como tema de la conversación. */
export interface Topic {
  id: string
  reason: string
  said: string | null
  createdAt: string
  /** «Sofi». */
  createdBy: string
  closed: { name: string; at: string; resolution: string } | null
  conversationId: string
  customer: string | null
  order: { id: string; number: string; photoId: string | null } | null
  messages: {
    id: string
    author: "customer" | "sofi" | "person" | "sistema"
    text: string
    at: string
    /** Lo sumó Sofi al tema. */
    asked: boolean
  }[]
}

export const CASE_KEY = (storeId: string, caseId: string) => ["return_case", storeId, caseId]
export const TOPIC_KEY = (storeId: string, topicId: string) => ["topic", storeId, topicId]

const option = <T extends string>(value: T, label: string) => ({ value, label })

export const KIND_OPTIONS = [
  option("exchange", "Cambio: se lleva otro"),
  option("return", "Devolución: recupera lo que pagó"),
] as const

/**
 * Con «Vino fallado» no se pide un cambio o una devolución: se da lo que cubre la garantía. Las
 * mismas dos cosas (`kind`), dichas desde quien las da. Si la tienda solo cambia lo fallado, solo
 * «Se lo cambias»; si deja elegir o lo revisa una persona, las dos.
 */
export function faultKindOptions(offer: CasePreview["faultOffer"] | null | undefined) {
  const exchange = option("exchange", "Se lo cambias")
  const refund = option("return", "Le devuelves su dinero")
  return offer === "exchange_only" ? [exchange] : [exchange, refund]
}

/** Los días de una garantía como se dicen: «1 año», «6 meses», «30 días» (año y mes de 365 y 30 días, como el servidor). */
export function warrantyWords(days: number): string {
  const [amount, one, many] =
    days >= 365 && days % 365 === 0
      ? [days / 365, "año", "años"]
      : days >= 60 && days % 30 === 0
        ? [days / 30, "mes", "meses"]
        : [days, "día", "días"]
  return `${amount} ${amount === 1 ? one : many}`
}

export const MOTIVE_OPTIONS = [
  option("too_small", "Le queda chica"),
  option("too_big", "Le queda grande"),
  option("fault", "Vino fallado"),
  option("unwanted", "Ya no lo quiere"),
  option("other_model", "Prefiere otro modelo"),
  option("color", "Prefiere otro color"),
] as const

export const WAY_OPTIONS = [
  option("pickup", "Lo recoge el repartidor"),
  option("store", "Lo trae a la tienda"),
  option("agency", "Por una empresa de envíos"),
] as const

export const WANTS_OPTIONS = [
  option("store_credit", "Saldo a favor"),
  option("original_method", "Su dinero"),
] as const

/** Lo que pasa con cada cosa que volvió al revisarla, y lo que queda en el kardex. */
export const OUTCOMES: Record<CaseOutcome, { label: string; kardex: string }> = {
  sellable: { label: "Se puede vender", kardex: "Entra al stock como «devolución» en el kardex." },
  damaged: { label: "Dañado", kardex: "No vuelve al stock: sale como «dañado» en el kardex." },
  warranty: {
    label: "Garantía con el proveedor",
    kardex: "No vuelve al stock: sale como «garantía con el proveedor» en el kardex.",
  },
}

export const OUTCOME_OPTIONS = (Object.keys(OUTCOMES) as CaseOutcome[]).map((value) =>
  option(value, OUTCOMES[value].label),
)

const NO_STOCK_WORDS: Record<NonNullable<CaseCheck["noStock"]>[number], string> = {
  other: "otra talla o color",
  store_credit: "saldo a favor",
  return: "la devolución",
}

const WHEN_WORDS: Record<CaseCheck["moneyWhen"], string> = {
  on_review: "después de recibir y revisar",
  on_pickup: "al recoger",
  fault_photo: "al aprobar, por la falla con su foto",
}

/** El tono del caso en una lista: abierto (ámbar), terminado (verde) o no se hizo (gris). */
export function caseTone(state: CaseState): "warning" | "success" | "outline" {
  if (state === "closed") return "success"
  if (state === "rejected") return "outline"
  return "warning"
}

/** Si el caso sigue abierto (le falta algo). */
export const caseOpen = (state: CaseState) => state !== "closed" && state !== "rejected"

/** «Cambio C-0147» o «Devolución D-0140»: el caso con el número del pedido entregado. */
export function caseName(kase: Pick<ReturnCase, "title" | "kind" | "order">): string {
  return `${kase.title} ${kase.kind === "exchange" ? "C" : "D"}-${kase.order.number}`
}

const sentence = (text: string) => (/[.!?…»]$/.test(text.trim()) ? text.trim() : `${text.trim()}.`)

/** Cómo vuelve, en una frase: quién lo recoge y cuándo, o por dónde llega. */
export function wayText(kase: ReturnCase, today: string): string {
  const n = firstName(kase.customer.name)
  if (kase.way === "store") return `${n} lo trae a la tienda`
  if (kase.way === "agency")
    return `Por ${kase.agency ?? "una empresa de envíos"}${kase.agencyCity ? ` desde ${kase.agencyCity}` : ""}${kase.tracking ? `, N.º ${kase.tracking}` : ""}`
  const when = [kase.pickup.on ? dayName(kase.pickup.on, today) : null, kase.pickup.slot]
    .filter(Boolean)
    .join(", ")
  return `${kase.pickup.courierName ?? "El repartidor"} lo recoge${
    kase.kind === "exchange" && kase.takes.length > 0
      ? " en el mismo viaje del cambio"
      : " (un viaje solo para recoger)"
  }${when ? ` · ${when}` : ""}`
}

/** Lo que pasa con la devolución por la pasarela que no terminó. */
export function refundText(
  refund: NonNullable<ReturnCase["refund"]>,
  money: (cents: number) => string,
): string {
  const m = money(refund.cents)
  switch (refund.attempt) {
    case "sending":
      return `La pasarela está devolviendo ${m}: espera su respuesta.`
    case "in_doubt":
      return `No se sabe si la pasarela devolvió ${m}. Míralo en el panel de la pasarela antes de seguir.`
    case "rejected":
      return `La pasarela no devolvió ${m}${refund.note ? `: ${refund.note}` : ""}.`
  }
}

/**
 * Las filas del caso (como `VueltaBloque` del prototipo): por qué, la política, lo que vuelve y lo
 * que sale, el dinero, cómo vuelve, quién paga el envío y lo que se decidió al revisar. Todo sale
 * del servidor; aquí solo se dice.
 */
export function caseRows(
  kase: ReturnCase,
  money: (cents: number) => string,
  today: string,
  timeZone: string,
): [string, string][] {
  const n = firstName(kase.customer.name)
  const check = kase.check
  const rows: [string, string][] = []
  const items = (lines: { name: string; quantity: number; unitCents: number }[]) =>
    lines
      .map(
        (l) =>
          `${l.name}${l.quantity > 1 ? ` × ${l.quantity}` : ""} (${money(l.unitCents * l.quantity)})`,
      )
      .join(", ")
  rows.push([
    "Por qué",
    [
      kase.motiveText,
      kase.photos.some((p) => p.kind === "fault") ? "mandó foto" : null,
      kase.said ? `«${kase.said}»` : null,
    ]
      .filter(Boolean)
      .join(" · "),
  ])
  if (check)
    rows.push([
      "Política",
      check.outside
        ? `${sentence(check.outside.text)}${kase.exception ? ` Excepción${kase.decisionNote ? `: «${kase.decisionNote}»` : ""}.` : ""}`
        : check.fault
          ? `Dentro de la garantía: ${check.days} días de ${check.limitDays}.`
          : `Dentro: ${check.days} días de ${check.limitDays}.`,
    ])
  else if (kase.problems && Object.keys(kase.problems).length > 0)
    rows.push(["Falta", Object.values(kase.problems).map(sentence).join(" ")])
  if (kase.state === "rejected" && !kase.exception && kase.decisionNote)
    rows.push(["No se hizo", `«${kase.decisionNote}»`])
  if (kase.returns.length) rows.push(["Vuelve", items(kase.returns)])
  if (kase.takes.length)
    rows.push([
      "Sale",
      `${items(kase.takes)}${kase.exchange ? ` · pedido ${kase.exchange.number}` : ""}`,
    ])
  if (check?.noStock?.length) {
    const short = kase.takes.filter((t) => t.short).map((t) => t.name)
    rows.push([
      "Sin stock",
      `No hay ${short.length ? short.join(", ") : "lo que pidió"}. Sofi ofrece, en orden: ${check.noStock.map((o) => NO_STOCK_WORDS[o]).join(", ")}.`,
    ])
  }
  if (check && check.dueCents > 0)
    rows.push(["Diferencia", `${money(check.dueCents)} por cobrar en el pedido del cambio`])
  if (check && check.moneyCents > 0)
    rows.push(
      check.moneyChoice
        ? [
            "Su dinero",
            `${money(check.moneyCents)} · ${n} elige: saldo a favor o ${viaOf(kase.paymentName)}`,
          ]
        : check.money === "store_credit"
          ? ["A su favor", `${money(check.moneyCents)} · saldo a favor para su próxima compra`]
          : [
              "Se le devuelve",
              `${money(check.moneyCents)} · ${viaOf(kase.paymentName)}, ${WHEN_WORDS[check.moneyWhen]}`,
            ],
    )
  rows.push(["Cómo vuelve", wayText(kase, today)])
  if (check)
    rows.push([
      "Envío de vuelta",
      check.shippingPayer === "store"
        ? "Lo pone la tienda"
        : `Lo paga ${n}${check.shippingCents > 0 ? ` (${money(check.shippingCents)})` : ""}`,
    ])
  if (kase.receivedNote) rows.push(["Cómo llegó", kase.receivedNote])
  const reviewed = kase.returns.filter((r) => r.outcome !== null)
  if (reviewed.length)
    rows.push([
      "Revisión",
      reviewed
        .map((r) => {
          const outcome = OUTCOMES[r.outcome as CaseOutcome]
          return `${kase.returns.length > 1 ? `${r.name}: ` : ""}${outcome.label}${r.outcomeNote ? ` · ${r.outcomeNote}` : ""}. ${outcome.kardex}`
        })
        .join(" "),
    ])
  if (kase.credit)
    rows.push([
      "Saldo a favor",
      `${money(kase.credit.cents)} para su próxima compra${kase.credit.expiresAt ? `, hasta el ${shortDate(kase.credit.expiresAt, timeZone, today)}` : ""}`,
    ])
  if (kase.refund) rows.push(["El dinero", refundText(kase.refund, money)])
  return rows
}

/** Lo que sigue después de revisar, según lo acordado: el saldo a favor, el dinero o nada más. */
export function afterReviewText(
  kase: ReturnCase,
  money: (cents: number) => string,
  /** Con «ella elige»: lo que anotaste que eligió (null: todavía nada). */
  chosen?: "store_credit" | "original_method" | null,
): string {
  const check = kase.check
  const n = firstName(kase.customer.name)
  if (!check?.moneyCents) return "No hay dinero que devolver."
  const m = money(check.moneyCents)
  const how = chosen === undefined ? check.money : chosen
  if (how === null) return `${n} recupera ${m}: anota si eligió saldo a favor o su dinero.`
  if (how === "store_credit")
    return `gestorIA deja ${m} a favor de ${n}: se descuenta solo en su próxima compra.`
  return `Después toca devolverle ${m} ${viaOf(kase.paymentName)}.`
}

/**
 * Lo que cambia la vista previa de «Pedir…»: el mismo cuerpo, sin lo que dijo la clienta ni desde
 * dónde manda por agencia, que no cambian la evaluación (así no se vuelve a pedir al escribirlos).
 */
export function previewBody(body: CaseRequest): Omit<CaseRequest, "said" | "agencyCity"> {
  const { said: _said, agencyCity: _city, ...rest } = body
  return rest
}

/** El cuerpo de «Pedir…» y de su vista previa, sin campos vacíos. */
export function requestBody(values: {
  kind: CaseKind
  motive: CaseMotive
  said: string
  notChangeable: string
  back: { variantId: string; checked: boolean; quantity: string }[]
  takes: { variantId: string; quantity: string }[]
  way: CaseWay
  agency: string
  agencyCity: string
  wants: string
  pickupOn: string
}): CaseRequest {
  const agency = values.way === "agency"
  return {
    kind: values.kind,
    motive: values.motive,
    said: values.said.trim() || null,
    notChangeable:
      values.motive !== "fault" && values.notChangeable && values.notChangeable !== "no"
        ? (values.notChangeable as NotExchanged)
        : null,
    returns: values.back
      .filter((b) => b.checked)
      .map((b) => ({ variantId: b.variantId, quantity: Number(b.quantity) || 0 })),
    takes:
      values.kind === "exchange"
        ? values.takes
            .filter((t) => t.variantId)
            .map((t) => ({ variantId: t.variantId, quantity: Number(t.quantity) || 0 }))
        : [],
    way: values.way,
    agency: agency ? values.agency.trim() || null : null,
    agencyCity: agency ? values.agencyCity.trim() || null : null,
    wants:
      values.wants === "original_method" || values.wants === "store_credit" ? values.wants : null,
    pickupOn: values.way === "pickup" && values.pickupOn ? values.pickupOn : null,
  }
}

/**
 * Lo que dice la historia del pedido de cada paso del caso (`order_event` «return_case», `detail.step`).
 * Lo demás de la línea (el motivo, el monto, el pedido) lo suma la historia.
 */
export function caseEventText(detail: Record<string, unknown>): string {
  const refund = detail.kind === "return"
  const the = refund ? "la devolución" : "el cambio"
  switch (detail.step) {
    case "requested":
      return refund ? "Pidió una devolución" : "Pidió un cambio"
    case "approved":
      return detail.alone ? `Aprobó ${the} sola, dentro de tu política` : `Aprobó ${the}`
    case "rejected":
      return `No hizo ${the}`
    case "awaiting_approval":
      return `Dejó ${the} para que lo apruebe una persona`
    case "exchange_created":
      return refund ? "Armó el pedido de la devolución" : "Armó el pedido del cambio"
    case "received":
      return "Anotó que llegó lo que vuelve"
    case "cancelled":
      return `No se hizo ${the}: se anuló su pedido`
    case "reviewed":
      return "Revisó lo que volvió"
    case "store_credit":
      return "Dejó el saldo a favor"
    case "closed":
      return refund ? "Terminó la devolución" : "Terminó el cambio"
    case "photo":
      return detail.photo === "pickup" ? "Subió la foto de cómo llegó" : "Subió la foto de la falla"
    case "money_refunded":
      return "Anotó el dinero devuelto"
    case "refund_requested":
      return "Pidió la devolución del dinero a la pasarela"
    case "refund_rejected":
      return "La pasarela no devolvió el dinero"
    case "refund_in_doubt":
      return "No se sabe si la pasarela devolvió el dinero"
    case "topic_closed":
      return `Cerró el reclamo${typeof detail.topic === "string" ? `: ${detail.topic}` : ""}${typeof detail.resolution === "string" ? ` — ${detail.resolution}` : ""}`
    default:
      return refund ? "La devolución" : "El cambio"
  }
}
