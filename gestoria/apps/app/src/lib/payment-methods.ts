import type { OnDeliveryPlace, OnDeliveryPolicy } from "./on-delivery"
import { money, type PaymentCollection, type PaymentTypeCode } from "./store"
import type { FailedTrip } from "./zones"

/**
 * Cobros en tres formas (lienzo «gestorIA · Cobros en tres formas»):
 * 1. En línea (se confirma solo)
 * 2. Con captura (lo confirma una persona)
 * 3. Al recibir (lo anota quien entrega)
 * Qué vale y qué no lo decide el servidor (`apps/api/src/payment-methods.ts` y `on-delivery.ts`);
 * aquí, cómo se dice y los avisos cuando chocan Cobros y Entregas.
 */

export type PaymentKind = "yape" | "plin" | "transfer" | "cash" | "pos" | "link" | "other"

export interface PaymentMethod {
  id: string
  name: string
  kind: PaymentKind
  typeCode: PaymentTypeCode
  collection: PaymentCollection
  /** Lo que Sofi envía para pagar (en Yape, Plin y la transferencia lo arma el servidor). */
  details: string
  phone: string | null
  holder: string | null
  bankCode: string | null
  accountNumber: string | null
  cci: string | null
  isActive: boolean
  /** Cuándo se subió su QR (la versión de la imagen); null sin QR. */
  qrAt: string | null
}

export interface Bank {
  code: string
  short: string
  name: string
}

/** Las formas que se agregan con sus datos, en el orden en que se ofrecen. */
export const KINDS: Record<
  Exclude<PaymentKind, "link">,
  { name: string; hint: string; badge: string; tone: string }
> = {
  yape: {
    name: "Yape",
    hint: "A tu celular, con tu QR",
    badge: "Y",
    tone: "bg-[#742284] text-white",
  },
  plin: {
    name: "Plin",
    hint: "A tu celular, con tu QR",
    badge: "P",
    tone: "bg-[#00b5c8] text-white",
  },
  transfer: {
    name: "Transferencia",
    hint: "A tu cuenta, con su CCI",
    badge: "BAN",
    tone: "bg-[#0a3d8f] text-white",
  },
  cash: {
    name: "Efectivo al recibir",
    hint: "Lo cobra quien entrega",
    badge: "S/",
    tone: "bg-success-soft text-success-strong",
  },
  pos: {
    name: "Tarjeta con tu POS",
    hint: "Al recibir, con tu POS",
    badge: "POS",
    tone: "bg-surface-muted text-foreground",
  },
  other: {
    name: "Otra forma",
    hint: "Con tu propio texto",
    badge: "+",
    tone: "bg-surface-muted text-foreground",
  },
}

/** Quién confirma cada forma (tablero 6): sin pago confirmado no se entrega. */
export function whoConfirms(method: Pick<PaymentMethod, "kind" | "collection">): string {
  switch (method.kind) {
    case "transfer":
      return "Tú o Ventas, con la constancia"
    case "cash":
      return "El repartidor, al recibirlo"
    case "pos":
      return "El repartidor, con la foto del voucher"
    case "link":
      return "La pasarela, sola"
    default:
      return method.collection === "on_delivery"
        ? "Quien entrega, al recibirlo"
        : "Tú o Ventas, con la captura"
  }
}

/** «+51987654321» → «987 654 321». */
export function phoneText(e164: string | null): string {
  const peru = e164 ? /^\+51(9\d{2})(\d{3})(\d{3})$/.exec(e164) : null
  return peru ? `${peru[1]} ${peru[2]} ${peru[3]}` : (e164 ?? "")
}

/** «002 191 002345678012 53», como lo muestran los bancos. */
export function cciText(digits: string): string {
  return `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6, 18)} ${digits.slice(18)}`
}

/** Solo los números del CCI. */
export function cciDigits(text: string): string {
  return text.replace(/[\s.-]/g, "")
}

/**
 * Los dígitos de control del CCI, para decirlo mientras se escribe: la misma cuenta del servidor
 * (`apps/api/src/cci.ts`, con sus casos publicados), que es quien decide al guardar.
 */
function controlDigit(digits: string): number {
  let sum = 0
  for (let i = 0; i < digits.length; i++) {
    const product = Number(digits[i]) * (i % 2 === 0 ? 1 : 2)
    sum += product > 9 ? product - 9 : product
  }
  return (10 - (sum % 10)) % 10
}

export type CciCheck = "vacio" | "incompleto" | "numeros" | "control" | "ok"

export function cciCheck(text: string): CciCheck {
  const digits = cciDigits(text)
  if (!digits) return "vacio"
  if (!/^\d+$/.test(digits)) return "numeros"
  if (digits.length !== 20) return "incompleto"
  const ok =
    digits.slice(18) === `${controlDigit(digits.slice(0, 6))}${controlDigit(digits.slice(6, 18))}`
  return ok ? "ok" : "control"
}

/**
 * Lo que está mal en el CCI, dicho como error del campo (null si está bien o vacío): sus números,
 * sus dígitos de control y que sea del banco elegido (sus 3 primeros números), lo mismo que
 * revisa el servidor al guardar (`apps/api/src/payment-methods.ts`).
 */
export function cciIssue(text: string, bankCode: string, banks: Bank[]): string | null {
  const check = cciCheck(text)
  const digits = cciDigits(text).length
  if (check === "vacio") return null
  if (check === "numeros") return "El CCI lleva solo números."
  if (check === "incompleto")
    return digits < 20
      ? "Faltan números: el CCI tiene 20."
      : "El CCI tiene 20 números: sobran algunos."
  if (check === "control") return "Algún número no coincide con sus dígitos de control: revísalo."
  const chosen = banks.find((bank) => bank.code === bankCode)
  const own = cciDigits(text).slice(0, 3)
  if (chosen && own !== chosen.code)
    return `Ese CCI es de ${banks.find((bank) => bank.code === own)?.short ?? "otro banco"}, no de ${chosen.short}: revisa el banco o el CCI.`
  return null
}

/** El CCI ya se puede juzgar mientras se escribe: tiene sus 20 números, más, o algo que no es número. */
export function cciReady(text: string): boolean {
  const check = cciCheck(text)
  return check === "numeros" || cciDigits(text).length >= 20
}

/**
 * Lo que recibe la clienta con el dato de Yape o Plin (la vista previa del formulario). El QR no va:
 * hoy ningún canal manda imágenes; se guarda y Sofi lo enviará cuando el chat por WhatsApp esté
 * conectado.
 */
export function walletPreview(
  kind: "yape" | "plin",
  phone: string | null,
  holder: string,
  amount: string,
): string {
  const verb = kind === "yape" ? "yapear" : "plinear"
  const who = holder.trim() ? ` (${holder.trim()})` : ""
  const number = phone ? phoneText(phone) : "tu número"
  return `Puedes ${verb} ${amount} al ${number}${who}. Mándame la captura y te confirmo.`
}

function joinList(items: readonly string[]): string {
  if (items.length <= 1) return items.join("")
  return `${items.slice(0, -1).join(", ")} y ${items.at(-1)}`
}

/** Cómo se resume el adelanto en el bloque 3 de Cobros. */
export function advanceSummaryText(
  policy: Pick<OnDeliveryPolicy, "advance" | "advancePercent">,
): string {
  if (policy.advance === "shipping")
    return "Paga el envío antes de que salga (en línea o con captura). El resto, en la puerta."
  if (policy.advance === "half")
    return "Paga la mitad antes de que salga (en línea o con captura). El resto, en la puerta."
  if (policy.advance === "percent")
    return `Paga el ${policy.advancePercent ?? 0} % antes de que salga (en línea o con captura). El resto, en la puerta.`
  return "Nada: paga todo en la puerta."
}

/**
 * Cómo se muestran las zonas y el recojo con pago al recibir en Cobros (se eligen en Entregas):
 * «Lima Centro y Lima Norte, y al recoger en tienda. Se eligen en Entregas.»
 */
export function placesSummaryText(places: readonly OnDeliveryPlace[]): string {
  const accepting = places.filter((p) => p.accepts)
  const zones = accepting
    .filter((p) => p.type === "DeliveryModeOwnFleet")
    .map((p) => p.zone ?? p.method)
  const pickup = accepting.some((p) => p.type === "OnSitePickup")
  if (zones.length > 0 && pickup)
    return `${joinList(zones)}, y al recoger en tienda. Se eligen en Entregas.`
  if (zones.length > 0) return `${joinList(zones)}. Se eligen en Entregas.`
  if (pickup) return "Al recoger en tienda. Se elige en Entregas."
  return "Ninguna zona ni recojo lo acepta. Se eligen en Entregas."
}

/**
 * Cómo resume Entregas lo configurado en Cobros sobre el pago al recibir:
 * «Pago al recibir: apagado en Cobros» o «Pago al recibir, hasta S/ 300, para todas».
 */
export function onDeliverySummaryLine(
  policy: Pick<OnDeliveryPolicy, "enabled" | "maxCents" | "onlyReturning">,
  currency: string,
): string {
  if (!policy.enabled) return "Pago al recibir: apagado en Cobros"
  const cap = policy.maxCents !== null ? `, hasta ${money(policy.maxCents, currency)}` : ""
  const who = policy.onlyReturning ? ", solo para clientas que ya compraron" : ", para todas"
  return `Pago al recibir${cap}${who}`
}

export type CobrosWarningId =
  | "no_door_method"
  | "trip_covered_by_store"
  | "no_places_accept"
  | "advance_without_prepay"
  | "only_on_delivery"

export interface CobrosWarning {
  id: CobrosWarningId
  message: string
  linkTo?: "delivery" | "online_and_proof"
}

/**
 * Los avisos cuando chocan Cobros y Entregas (avisan, no frenan: se guarda igual y la persona
 * decide; nada se cambia solo).
 */
export function cobrosWarnings(args: {
  policy: Pick<OnDeliveryPolicy, "enabled" | "advance" | "advanceOnFailure">
  failedTrip: FailedTrip
  places: readonly OnDeliveryPlace[]
  onlineActive: boolean
  proofActive: boolean
  hasCashOrPos: boolean
}): CobrosWarning[] {
  const { policy, failedTrip, places, onlineActive, proofActive, hasCashOrPos } = args
  if (!policy.enabled) return []
  const out: CobrosWarning[] = []
  const anyPlaceAccepts = places.some((p) => p.accepts)
  if (anyPlaceAccepts && !hasCashOrPos)
    out.push({
      id: "no_door_method",
      message: "En la puerta no hay con qué cobrar: enciende efectivo o tu POS en Cobros.",
    })
  if (!anyPlaceAccepts)
    out.push({
      id: "no_places_accept",
      message: "Ninguna zona acepta pago al recibir. Elige en cuáles, en Entregas.",
      linkTo: "delivery",
    })
  if (
    policy.advance !== "none" &&
    policy.advanceOnFailure === "cover_trip" &&
    failedTrip === "store"
  )
    out.push({
      id: "trip_covered_by_store",
      message:
        "El viaje lo asumes tú (en Entregas): no hay viaje que cubrir y se le devuelve todo el adelanto.",
      linkTo: "delivery",
    })
  if (policy.advance !== "none" && !onlineActive && !proofActive)
    out.push({
      id: "advance_without_prepay",
      message:
        "Pides adelanto, pero tienes apagados En línea y Con captura: la clienta no tendría cómo pagar el adelanto antes de que salga.",
      linkTo: "online_and_proof",
    })
  if (!onlineActive && !proofActive)
    out.push({
      id: "only_on_delivery",
      message:
        "Solo cobras al recibir: fuera de tus zonas o por agencia un pedido no tendría cómo cobrarse.",
      linkTo: "online_and_proof",
    })
  return out
}

export interface LinkStatus {
  /** Si se puede conectar una pasarela: con las claves de la tienda. */
  available: boolean
  /** Si además se puede entrar a la cuenta (gestorIA tiene su aplicación en Mercado Pago). */
  accountDoor: boolean
  connection: {
    provider: "mercadopago"
    /** Cómo se conectó: entrando a la cuenta, o con las claves (el Access Token) de la tienda. */
    via: "account" | "keys"
    state: "conectada" | "vencida" | "sin_permiso"
    mode: "test" | "live"
    account: string | null
    connectedAt: string
    connectedByName: string | null
    expiresAt: string | null
    /** Si es la pasarela con que se cobran los links nuevos. */
    inUse?: boolean
  } | null
  openLinks: number
  trial: {
    id: string
    url: string
    amountCents: number
    createdAt: string
    paidAt: string | null
    paidCents: number | null
  } | null
  method: { id: string; isActive: boolean } | null
}
