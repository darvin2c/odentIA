/**
 * Finanzas fases 2-3: cliente tipado de las rutas reales (`patient-payments`,
 * `finance`, `org-profile`, `org/payment-methods`, `promotions`). Los tipos
 * replican las respuestas del servidor (filas Drizzle serializadas y
 * envoltorios de servicio); el servidor valida permisos, moneda, precios de
 * promoción e idempotencia. Aquí solo presentación y validación de forma.
 *
 * Dinero con el módulo compartido `@clinics/clinical`; moneda, locale y zona
 * horaria siempre del perfil/sede. Nada fijo.
 */
import { type QueryClient, useQuery } from "@tanstack/react-query"
import {
  currencyFractionDigits,
  currencyWord,
  formatMoney,
  type TicketTender,
  upperFirst,
} from "@clinics/clinical"
import { apiFetch } from "./api"
import { amountFromCents } from "./workspace"

/** Fecha y hora cortas en la zona de la sede cuando se indica. */
export function formatDateTimeShortLocale(
  value: string | null | undefined,
  locale: string,
  timeZone?: string,
): string {
  if (!value) return "—"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return "—"
  return date.toLocaleString(locale, {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    ...(timeZone ? { timeZone } : {}),
  })
}

/**
 * Día en palabras, en la zona de la clínica: «28 de septiembre». El año solo
 * se escribe cuando no es el actual.
 */
export function formatDayLongLocale(
  value: string | null | undefined,
  locale: string,
  timeZone?: string,
): string {
  if (!value) return "—"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return "—"
  const zone = timeZone ? { timeZone } : {}
  const year = (at: Date) => at.toLocaleDateString("en", { year: "numeric", ...zone })
  return date.toLocaleDateString(locale, {
    day: "numeric",
    month: "long",
    ...(year(date) === year(new Date()) ? {} : { year: "numeric" }),
    ...zone,
  })
}

/** Hora corta en la zona de la clínica. */
export function formatTimeShortLocale(
  value: string | null | undefined,
  locale: string,
  timeZone?: string,
): string {
  if (!value) return "—"
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return "—"
  return date.toLocaleTimeString(locale, {
    hour: "2-digit",
    minute: "2-digit",
    ...(timeZone ? { timeZone } : {}),
  })
}

/**
 * Importe sin símbolo de moneda, con el formato de la clínica: para las cifras
 * secundarias (filas de conceptos, «costó… pagó…»), que acompañan a un total
 * que sí lo lleva.
 */
export function formatAmountPlain(cents: number, currency: string, locale: string): string {
  const digits = currencyFractionDigits(currency)
  return amountFromCents(String(cents), currency).toLocaleString(locale, {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
}

/** Día local YYYY-MM-DD en una zona horaria IANA. */
export function dayInTimezone(timeZone: string, at: Date = new Date()): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(at)
  const get = (type: string) => parts.find((part) => part.type === type)?.value ?? ""
  return `${get("year")}-${get("month")}-${get("day")}`
}

/** Muy distinto del «Cambio de hoy»: se avisa, porque queda guardado, y nunca se frena. */
const RATE_WARN_SHARE = 0.05

export function rateIsFar(rate: string, today: string): boolean {
  return Math.abs(Number(rate) - Number(today)) / Number(today) > RATE_WARN_SHARE
}

/** Lo que dice el campo del importe. Con otra moneda, también cuánto cancela lo escrito. */
export function amountHelpText(input: {
  hasSecond: boolean
  advance: boolean
  pay: string
  debt: string
  cancels: number | null
  due: number
  locale: string
  /** También debe en la otra moneda: «queda al día» dice en cuál. */
  owesOther: boolean
}): string {
  const { hasSecond, advance, pay, debt, cancels, due, locale, owesOther } = input
  const crossed = pay !== debt
  const inDebt = (cents: number) => formatMoney(cents, debt, locale)
  if (advance)
    return hasSecond && crossed && cancels !== null
      ? `Queda ${inDebt(cancels)} a favor, a cuenta de lo que debe en ${currencyWord(debt, locale)}.`
      : "Todo queda como saldo a favor."
  const partly = "Si paga una parte, el resto queda por cobrar."
  if (!hasSecond) return partly
  if (due === 0) return "Marca lo que paga."
  if (cancels === null) return crossed ? "Con el cambio se calcula cuánto cancela." : partly
  const left = Math.max(0, due - cancels)
  if (crossed)
    return left > 0
      ? `Cancela ${inDebt(cancels)}. Quedan ${inDebt(left)} por cobrar.`
      : `Cancela ${inDebt(cancels)}: queda al día${owesOther ? ` en ${currencyWord(debt, locale)}` : ""}.`
  return left > 0 ? `Quedan ${inDebt(left)} por cobrar.` : partly
}

/**
 * Con un pago parcial de varios conceptos, a cuál va el dinero: el servidor paga lo más antiguo
 * primero (QA del 9 nov, repaso 3: solo se veía en el ticket). `items` en ese orden. Nulo si paga
 * todo, nada o un solo concepto.
 */
export function partialSplitWords(
  items: ReadonlyArray<{ description: string; saldoCents: number }>,
  cents: number | null,
  currency: string,
  locale: string,
  /** Lo que tiene a favor en esa moneda: el servidor lo usa primero, también en lo más antiguo. */
  creditCents = 0,
): string | null {
  const total = items.reduce((sum, item) => sum + item.saldoCents, 0)
  if (items.length < 2 || cents === null || cents <= 0) return null
  const covered = cents + Math.max(0, creditCents)
  if (covered >= total) return null
  let rest = covered
  const parts: string[] = []
  for (const item of items) {
    if (rest <= 0) break
    const take = Math.min(rest, item.saldoCents)
    parts.push(`${item.description} ${formatMoney(take, currency, locale)}`)
    rest -= take
  }
  return `${creditCents > 0 ? "Con lo que tiene a favor, va" : "Va"} primero a lo más antiguo: ${parts.join(" · ")}.`
}

/** Cierra una frase con punto, salvo que ya termine en uno: «09:04 a. m.» no lleva otro. */
export function sentence(text: string): string {
  return /[.!?]$/.test(text.trimEnd()) ? text : `${text}.`
}

/** «lo puso Rosa a las 9:12», o el día si no fue hoy. Vacío si no se sabe. */
export function rateAuthorWords(
  second: { at: string | null; byName: string | null },
  locale: string,
  timeZone: string,
): string {
  if (!second.at) return ""
  const at = new Date(second.at)
  if (Number.isNaN(at.getTime())) return ""
  const when =
    dayInTimezone(timeZone, at) === dayInTimezone(timeZone)
      ? `a las ${formatTimeShortLocale(second.at, locale, timeZone)}`
      : `el ${formatDayLongLocale(second.at, locale, timeZone)}`
  return second.byName ? `lo puso ${second.byName} ${when}` : `se puso ${when}`
}

// --- Perfil y medios (Configuración) ---------------------------------------

export interface OrgFinanceProfile {
  countryCode: string
  currency: string
  locale: string
  timezone: string
  receiptWidth: "58" | "80"
  sheetSize: "A4" | "Letter"
  ticketFooter: string | null
  /** La otra moneda de la clínica y su «Cambio de hoy» (`orgSecondCurrency` de `lib/org`). */
  secondCurrency?: string | null
  exchangeRate?: string | null
  exchangeRateAt?: string | null
  exchangeRateByName?: string | null
}

/** Fila real de `org_profile` (puede no existir hasta que se configure). */
export function fetchOrgFinanceProfile(): Promise<{ data: OrgFinanceProfile | null }> {
  return apiFetch<{ data: OrgFinanceProfile | null }>("/api/org-profile")
}

/** Medio de pago activo: el tipo decide arqueo (10 = efectivo) y referencia. */
export interface PaymentMethodOption {
  id: string
  name: string
  /** UN/CEFACT 4461: 10 efectivo, 68 billetera, 48 tarjeta, 30 transferencia… */
  typeCode: string
}

/** Efectivo (UN/CEFACT 10) es lo único que entra al arqueo de cierre. */
export const CASH_TYPE_CODE = "10"

/** Sin lista fija: el error se muestra con reintento. */
export function fetchPaymentMethods(): Promise<{ data: PaymentMethodOption[] }> {
  return apiFetch<{ data: PaymentMethodOption[] }>("/api/org/payment-methods?activeOnly=1")
}

// --- Cobro atómico: POST /patients/:id/collect ----------------------------------

/** Línea del ticket congelada al cobrar (`TicketFrozen.lines` en el servidor). */
export interface CollectSnapshotLine {
  /** `null` = adelanto sin concepto. */
  chargeId?: string | null
  description: string
  /** Precio completo del concepto (o el importe del adelanto). */
  amountCents: number
  /** Lo que este cobro pagó de él; los tickets anteriores a congelarlo no lo traen. */
  appliedCents?: number
  /** Lo que le queda después de este cobro; 0 si lo completa. Los anteriores no lo traen. */
  leftCents?: number
  promotion: string | null
}

export interface CollectSnapshotMethod {
  paymentMethodId: string
  name: string
  typeCode: string
  /** Lo que canceló, en la moneda del ticket. */
  amountCents: number
  /** Lo que entró por este medio, si entró en otra moneda (`tender.currency`). */
  tenderCents?: number
  reference: string | null
}

/**
 * Lo que el ticket congela al cobrar (`payment_ticket.snapshot`): con esto se
 * arma el ticket en pantalla, igual que el PDF del servidor. Los campos
 * opcionales faltan en tickets emitidos antes de congelarlos.
 */
export interface CollectSnapshot {
  /** Nulo en una venta de mostrador (ADR 0173): entonces dice `buyer`. */
  patient: { id: string; displayName: string; docType?: string | null; docNumber?: string | null } | null
  /** Quién compró en una venta de mostrador: un contacto o un nombre escrito; nulo si nadie. */
  buyer?: { contactId: string | null; displayName: string } | null
  /** Quién pagó, si no fue el propio paciente. */
  payer?: { contactId: string; displayName: string } | null
  /** Quién cobró. */
  issuer: { userId: string; name: string }
  clinic?: {
    legalName: string
    tradeName: string | null
    fiscalAddress: string | null
    locale: string
    currency: string
    timezone: string
  }
  branch: { id: string; name: string }
  lines: CollectSnapshotLine[]
  methods: CollectSnapshotMethod[]
  /** Frase al pie vigente al cobrar. */
  notice: string
  /** Con otra moneda de por medio; un cobro solo en moneda del negocio no lo lleva. */
  tender?: TicketTender | null
  /** Lo que quedó por cobrar de esos conceptos. */
  remainingCents?: number
  /** La cuenta en esta moneda al terminar el cobro: lo que le falta y lo que le queda a favor. */
  accountDueCents?: number
  accountCreditCents?: number
  /** Lo que falta pagar de cada concepto, con lo que cuesta (`TicketFrozen.pending`). */
  pending?: Array<{ chargeId: string; description: string; amountCents: number; remainingCents: number }>
  /** El impuesto de lo cobrado hoy (`TicketFrozen.taxes`, ADR 0083); nulo si nada lo lleva. */
  taxes?: CollectSnapshotTaxes | null
}

/** Subtotal sin impuesto y una línea por tasa, como el PDF. */
export interface CollectSnapshotTaxes {
  name: string
  subtotalCents: number
  taxCents: number
  groups: Array<{
    category: string
    rateBps: number
    label: string
    amountCents: number
    taxCents: number
    scopes: Array<"servicios" | "productos">
  }>
}

/** Fila real de `payment_ticket` con su snapshot inmutable. */
export interface CollectTicketRow {
  id: string
  /** Nulo en una venta de mostrador (ADR 0173). */
  patientId: string | null
  /** La persona que compró en el mostrador, si se eligió. */
  buyerContactId?: string | null
  branchId: string
  ticketNumber: number
  currency: string
  totalCents: number
  creditAppliedCents: number
  /** En la moneda en que entró el dinero. */
  cashReceivedCents: number | null
  changeCents: number | null
  /** Moneda del vuelto; nula, la moneda en que entró el dinero. */
  changeCurrency?: string | null
  payerContactId: string | null
  requestId: string | null
  snapshot: CollectSnapshot
  createdBy: string | null
  createdAt: string
  voidedAt: string | null
  voidedBy: string | null
  voidReason: string | null
}

/**
 * El comprobante que sale solo por correo al cobrar (decisión 20 v2). Nulo en
 * un reintento del mismo cobro. Sin correo, el texto es lo que dice Caja.
 */
export type CollectReceipt =
  | { sent: "correo"; email: string }
  | { sent: null; reason: string; text: string }

export interface CollectResultBody {
  ticket: CollectTicketRow
  payments: Array<{ id: string }>
  creditAppliedCents: number
  remainingCents: number
  duplicate: boolean
  account: AccountSummary
  receipt?: CollectReceipt | null
}

export interface CollectInput {
  branchId: string
  payerContactId?: string | null
  /** Conceptos a pagar; omitido = FIFO desde lo más antiguo (servidor). */
  chargeIds?: string[]
  /** Adelanto puro, sin chargeIds. Excluyente con chargeIds. */
  advanceCents?: number
  /** El adelanto es para un tratamiento aceptado: la línea de su presupuesto. */
  advanceForBudgetItemId?: string
  /** Omitido = solo crédito (el servidor consume el saldo a favor). */
  payments?: Array<{ paymentMethodId: string; amountCents: number; reference?: string }>
  cashReceivedCents?: number
  requestId: string
  /** La moneda que cancela o a cuenta de la que queda un adelanto; omitida, la de los conceptos. */
  currency?: string
  /** En qué entra el dinero: los importes están en ella. Omitida, la moneda que cancela. */
  tenderCurrency?: string
  /** El cambio de este cobro, en decimal: vale solo para él. */
  exchangeRate?: string
  /** En qué se da el vuelto: la moneda en que pagó o la del negocio. */
  changeCurrency?: string
}

export function collectApi(patientId: string, body: CollectInput): Promise<{ data: CollectResultBody }> {
  return apiFetch<{ data: CollectResultBody }>(`/api/patients/${patientId}/collect`, {
    method: "POST",
    body: JSON.stringify(body),
  })
}

/** Lo que cambia al cobrar o aplicar saldo, desde cualquier lugar de la ficha. */
export function invalidatePatientAccount(queryClient: QueryClient, patientId: string): void {
  void queryClient.invalidateQueries({ queryKey: ["patient-account3", patientId] })
  void queryClient.invalidateQueries({ queryKey: ["patient-account", patientId] })
  void queryClient.invalidateQueries({ queryKey: ["patient-accepted-totals", patientId] })
  void queryClient.invalidateQueries({ queryKey: ["patient-summary", patientId] })
  void queryClient.invalidateQueries({ queryKey: ["ticket-receipt", patientId] })
  void queryClient.invalidateQueries({ queryKey: ["finance-debts"] })
  void queryClient.invalidateQueries({ queryKey: ["finance-cash"] })
  void queryClient.invalidateQueries({ queryKey: ["finance-movements"] })
  void queryClient.invalidateQueries({ queryKey: ["finance-closures"] })
}

export interface VoidTicketResult {
  ticket: CollectTicketRow
  voidedPayments: number
  voidedApplications: number
  /**
   * Lo que este cobro había cubierto en otros tickets (un adelanto ya usado)
   * y vuelve a quedar por cobrar.
   */
  reopenedCents: number
  /** Los productos del ticket que salieron de la cuenta y volvieron a su sede (ADR 0068). */
  returnedProducts?: Array<{ description: string; quantity: number; branchId: string | null }>
  compensated: boolean
  /** Nula en una venta de mostrador: no hay cuenta. */
  account: AccountSummary | null
}

/**
 * Lo que se hace con el ticket de una venta de mostrador (ADR 0173) va por
 * Finanzas, sin ficha: `/finance/counter-sales/:ticketId/…`.
 */
function ticketBase(patientId: string | null, ticketId: string): string {
  return patientId === null
    ? `/api/finance/counter-sales/${ticketId}`
    : `/api/patients/${patientId}/tickets/${ticketId}`
}

export function voidTicketApi(
  patientId: string | null,
  ticketId: string,
  reason: string,
): Promise<{ data: VoidTicketResult }> {
  return apiFetch<{ data: VoidTicketResult }>(`${ticketBase(patientId, ticketId)}/void`, {
    method: "POST",
    body: JSON.stringify({ reason }),
  })
}

/**
 * Fila completa de un ticket ya emitido (`GET /patients/:id/receipts/:ticketId`):
 * la cuenta lista cada cobro con su snapshot, pero lo recibido, el vuelto y la
 * fecha de anulación son columnas del ticket.
 */
export function fetchTicketReceipt(
  patientId: string,
  ticketId: string,
): Promise<{ data: { ticket: CollectTicketRow; closedAfter?: boolean } }> {
  return apiFetch<{ data: { ticket: CollectTicketRow; closedAfter?: boolean } }>(
    `/api/patients/${patientId}/receipts/${ticketId}`,
  )
}

/** El mismo ticket por su identificador, sin saber de quién es (Cobros, buscador rápido). */
export function fetchTicketById(
  ticketId: string,
): Promise<{ data: { patientId: string | null; ticket: CollectTicketRow; closedAfter?: boolean } }> {
  return apiFetch<{ data: { patientId: string | null; ticket: CollectTicketRow; closedAfter?: boolean } }>(
    `/api/finance/tickets/${encodeURIComponent(ticketId)}`,
  )
}

// --- Devolver desde un ticket (ADR 0068) ---------------------------------------

/** Un concepto del ticket como está hoy, con lo que este ticket pagó de él. */
export interface ReturnableLine {
  chargeId: string
  description: string
  kind: "producto" | "servicio"
  productName: string | null
  /** Unidades que siguen vendidas (producto). */
  quantity: number | null
  amountCents: number
  /** Lo que este ticket pagó y sigue en pie: el tope de lo que se devuelve. */
  paidCents: number
  /** Por qué no se puede devolver desde este ticket; nulo si se puede. */
  blockedReason: string | null
}

export interface TicketReturnSummary {
  id: string
  ticketId: string
  number: number
  totalCents: number
  currency: string
  outcome: "pagado" | "a_favor"
  methodName: string | null
  createdAt: string
}

export interface TicketReturnable {
  ticketId: string
  number: number
  currency: string
  branchId: string
  createdAt: string
  voided: boolean
  /** Con qué pagó, si hubo otra moneda: lo devuelto sale en esa moneda. */
  tender?: TicketTender | null
  lines: ReturnableLine[]
  methods: CollectSnapshotMethod[]
  returns: TicketReturnSummary[]
  /** Para quien puede anular: alguna comisión de este cobro ya se pagó y quedará por descontar. */
  commissionPaid?: boolean
  /** Solo para quien administra comisiones: de quién y cuánto, en la moneda de lo cobrado. */
  paidCommissions?: Array<{ professionalUserId: string; professionalName: string | null; currency: string; cents: number }>
}

/**
 * Lo que el aviso de «Anular ticket» dice de las comisiones ya pagadas: quien administra comisiones, de
 * quién y cuánto quedará por descontar; caja, que no ve a quién se le paga cada comisión, solo que se
 * descontará. Nunca frena la anulación.
 */
export function paidCommissionWarnings(
  returnable: Pick<TicketReturnable, "commissionPaid" | "paidCommissions">,
  money: (cents: number, currency: string) => string,
): string[] {
  if (returnable.paidCommissions && returnable.paidCommissions.length > 0)
    return returnable.paidCommissions.map(
      (paid) =>
        `La comisión de ${paid.professionalName ?? "un profesional que ya no está en el equipo"} ya se pagó: quedará ${money(paid.cents, paid.currency)} por descontar de su próximo pago.`,
    )
  return returnable.commissionPaid ? ["Una comisión de este cobro ya se pagó: se descontará del próximo pago."] : []
}

export function fetchTicketReturnable(patientId: string | null, ticketId: string): Promise<{ data: TicketReturnable }> {
  return apiFetch<{ data: TicketReturnable }>(`${ticketBase(patientId, ticketId)}/returnable`)
}

export interface ReturnLineBody {
  chargeId: string
  quantity?: number
  amountCents?: number
  backToStock?: boolean
}

export interface ReturnBody {
  branchId: string
  lines: ReturnLineBody[]
  /** Con qué medio se le paga; null = queda a favor en su cuenta. */
  paymentMethodId: string | null
  reason: string
  requestId: string
}

/** Lo que la devolución congeló al hacerse: con esto se ve, se imprime y se envía. */
export interface ReturnSnapshot {
  /** Nulo al devolver una venta de mostrador: entonces dice `buyer`, como su ticket. */
  patient: { id: string; displayName: string; docType: string | null; docNumber: string | null } | null
  buyer?: { contactId: string | null; displayName: string } | null
  issuer: { userId: string; name: string }
  branch: { id: string; name: string }
  ticket: { id: string; number: number; createdAt: string }
  lines: Array<{
    chargeId: string
    description: string
    quantity: number | null
    amountCents: number
    kind: "producto" | "servicio"
    backToStock: boolean | null
  }>
  payout: { kind: "pagado"; methodName: string; typeCode: string | null } | { kind: "a_favor" }
  /** Lo que salió de la caja, si salió en otra moneda que la devuelta. */
  payouts?: Array<{ currency: string; amountCents: number }>
  reason: string
}

export interface PaymentReturnRow {
  id: string
  patientId: string | null
  ticketId: string
  returnNumber: number
  totalCents: number
  currency: string
  outcome: "pagado" | "a_favor"
  methodName: string | null
  methodTypeCode: string | null
  createdAt: string
  snapshot: ReturnSnapshot
}

export function createTicketReturnApi(
  patientId: string | null,
  ticketId: string,
  body: ReturnBody,
): Promise<{ data: { paymentReturn: PaymentReturnRow; duplicate: boolean; account: AccountSummary | null } }> {
  return apiFetch<{ data: { paymentReturn: PaymentReturnRow; duplicate: boolean; account: AccountSummary | null } }>(
    `${ticketBase(patientId, ticketId)}/returns`,
    { method: "POST", body: JSON.stringify(body) },
  )
}

/** PDF del servidor de una devolución: el mismo que se envía; la de una venta de mostrador, por su ticket. */
export function returnPdfPath(patientId: string | null, returnId: string, ticketId: string): string {
  if (patientId === null) return `/api/finance/counter-sales/${ticketId}/returns/${returnId}/pdf`
  const params = new URLSearchParams({ documentType: "return", documentId: returnId })
  return `/api/patients/${patientId}/financial-document-pdf?${params}`
}

// --- Venta de mostrador (ADR 0173): POST /finance/counter-sales ---------------------

/** El nombre con que se dice una venta de mostrador sin nadie que la compre. */
export const COUNTER_SALE_LABEL = "Venta de mostrador"

/**
 * A quién es un ticket, como lo dicen el ticket y el PDF: «Paciente: …»,
 * «Cliente: …» (una venta de mostrador a alguien) o solo «Venta de mostrador».
 */
export function ticketPartyOf(frozen: {
  patient?: { displayName: string } | null
  buyer?: { displayName: string } | null
}): { label: "Paciente" | "Cliente" | null; name: string } {
  if (frozen.patient) return { label: "Paciente", name: frozen.patient.displayName }
  if (frozen.buyer?.displayName) return { label: "Cliente", name: frozen.buyer.displayName }
  return { label: null, name: COUNTER_SALE_LABEL }
}

export interface CounterSaleBody {
  branchId: string
  /** La misma mientras el cajón sigue abierto: un reintento devuelve el mismo ticket. */
  requestId: string
  lines: Array<{ productId: string; quantity?: number }>
  /** Una persona elegida (cualquier contacto)… */
  contactId?: string
  /** …o solo un nombre escrito; sin los dos, «Venta de mostrador». */
  buyerName?: string
  payments: Array<{ paymentMethodId: string; amountCents: number; reference?: string }>
  cashReceivedCents?: number
}

export function counterSaleApi(
  body: CounterSaleBody,
): Promise<{ data: { ticket: CollectTicketRow; payments: Array<{ id: string }>; duplicate: boolean } }> {
  return apiFetch<{ data: { ticket: CollectTicketRow; payments: Array<{ id: string }>; duplicate: boolean } }>(
    "/api/finance/counter-sales",
    { method: "POST", body: JSON.stringify(body) },
  )
}

export interface RefundResult {
  refunds: Array<{ id: string }>
  /** Con este id se pide la constancia en PDF. */
  receiptId: string
  amountCents: number
  currency: string
  branchId: string
  methodName: string
  /** Lo que salió de la caja, si salió en otra moneda que la devuelta. */
  payouts?: Array<{ currency: string; amountCents: number }>
  refundedAt: string
  account: AccountSummary
}

export function refundApi(
  patientId: string,
  body: {
    branchId: string
    amountCents: number
    paymentMethodId?: string
    reason: string
    currency?: string
    requestId: string
    expectedCreditCents?: number
  },
): Promise<{ data: RefundResult }> {
  return apiFetch<{ data: RefundResult }>(`/api/patients/${patientId}/refunds`, {
    method: "POST",
    body: JSON.stringify(body),
  })
}

// --- Cuenta: GET /patients/:id/account → { patientId, byCurrency, pendiente, cobros } ---

export interface AccountCurrency {
  currency: string
  /** Debe. */
  porCobrar: number
  pagado: number
  aFavor: number
  /** Lo que debe menos lo que tiene a favor (decisión 22); nunca baja de cero. */
  saldo: number
}

/**
 * La cuenta en la cabecera de la persona, con las palabras y las cifras de la tarjeta de Cobros
 * («Debe», «Falta pagar», «Le queda a favor»), por moneda y sin sumarlas (ADR 0135). Decía «debe»
 * del saldo (lo que debe menos lo que tiene a favor) y la tarjeta «Debe» de lo que debe entero: tras
 * una devolución que quedó a favor, «debe S/ 140.00» arriba y «Debe S/ 160.00» abajo (QA en local
 * del 19 nov). Y como el saldo nunca baja de cero, «tiene … a favor» no salía nunca.
 */
export function accountHeaderWords(
  rows: ReadonlyArray<AccountCurrency>,
  money: (cents: number, currency: string) => string,
): string {
  const words = rows.flatMap((row) => {
    if (row.aFavor > row.porCobrar) return [`tiene ${money(row.aFavor - row.porCobrar, row.currency)} a favor`]
    if (row.saldo <= 0) return []
    // Sin nada a favor, lo que debe es lo que falta pagar: la tarjeta dice «Debe» con la misma cifra.
    return [row.aFavor > 0 ? `falta pagar ${money(row.saldo, row.currency)}` : `debe ${money(row.saldo, row.currency)}`]
  })
  return words.length > 0 ? words.join(" y ") : "no debe nada"
}

/**
 * El detalle del saldo en el Resumen (QA del 16 nov, C19): con algo a favor, las tres cifras; con
 * algo ya pagado de lo que debe, lo que debe y lo que pagó; solo sin ningún pago de eso, «sin pago
 * aplicado». Antes lo decía aunque hubiera pagado una parte.
 *
 * «Ya pagó» es lo pagado de los cargos que siguen abiertos (`pending`, con su adelanto), no todo
 * lo pagado alguna vez (`pagado`): quien pagó S/ 1,200 el año pasado y hoy debe un cargo nuevo de
 * S/ 300 no pagó nada de eso (revisión del 16 nov, R5).
 */
export function balanceDetailWords(
  balance: AccountCurrency,
  money: (cents: number, currency: string) => string,
  pending: ReadonlyArray<Pick<AccountPendingItem, "currency" | "paidCents" | "advancePaidCents">>,
): string {
  if (balance.aFavor > 0)
    return `Debe: ${money(balance.porCobrar, balance.currency)} · A favor: ${money(balance.aFavor, balance.currency)} · Saldo: ${money(balance.saldo, balance.currency)}`
  const paidOfOpen = pending
    .filter((item) => item.currency === balance.currency)
    .reduce((total, item) => total + item.paidCents + (item.advancePaidCents ?? 0), 0)
  if (paidOfOpen > 0)
    return `Debe: ${money(balance.porCobrar, balance.currency)} · Ya pagó: ${money(paidOfOpen, balance.currency)}`
  return "Cargos emitidos sin pago aplicado."
}

/**
 * Los bloques de la cuenta: la moneda del negocio siempre (en cero si no hay nada); la
 * otra moneda de la clínica, solo si debe, tiene a favor o queda saldo en ella. Sin
 * otra moneda, todas las filas, como siempre.
 */
export function accountBalances<T extends AccountCurrency>(
  rows: readonly T[],
  business: string,
  second: string | null,
): Array<T | AccountCurrency> {
  const shown = second
    ? rows.filter(
        (row) =>
          row.currency !== second || row.porCobrar !== 0 || row.aFavor !== 0 || row.saldo !== 0,
      )
    : [...rows]
  return shown.length > 0 ? shown : [{ currency: business, porCobrar: 0, pagado: 0, aFavor: 0, saldo: 0 }]
}

/** El título de un bloque: con otra moneda, su nombre («Dólares»); sin ella, como siempre. */
export function accountBalanceTitle(currency: string, locale: string, second: string | null): string {
  return second ? upperFirst(currencyWord(currency, locale)) : currency
}

export interface AccountPendingItem {
  chargeId: string
  description: string
  currency: string
  totalCents: number
  paidCents: number
  saldoCents: number
  since: string | null
  budgetItemId: string | null
  planItemId: string | null
  encounterProcedureId: string | null
  /** Quién atendió el acto que originó el concepto (solo el nombre). */
  attendedBy?: string | null
  attendedAt?: string | null
  /** En lo que se cobra por sesión: qué visita es y cuántas se previeron. */
  visitNumber?: number | null
  visitsPlanned?: number | null
  /** Servicio del concepto (su acto o su línea): con él se ofrece la promoción vigente. */
  serviceId: string | null
  /** Sede donde se originó el concepto. */
  branchId: string | null
  promotionId: string | null
  promotionName: string | null
  /** Producto vendido desde «Cobrar» y cuántas unidades: ya salió de la sede. */
  productId?: string | null
  productQuantity?: number | null
  /** Lo pagado con un adelanto «Para» este tratamiento: no está en `totalCents` ni en `paidCents`. */
  advancePaidCents?: number
  /** «Saldo anterior»: lo que debía en el sistema que la clínica dejó, y desde cuándo. */
  priorSince?: string | null
  /** Lo devuelto de este concepto (ADR 0068): tampoco está en `totalCents`, que es lo que queda. */
  returnedCents?: number
}

/**
 * «Costó 900 · pagó 300 de adelanto»: con un adelanto para el tratamiento, lo que costó entero y lo
 * pagado contando el adelanto; sin él, las cifras del concepto (QA del 10 nov, M7). Con una
 * devolución, lo que costó y lo que se le devolvió: la devolución deja el concepto en lo que queda
 * (ADR 0068) y decía «Costó 160» de una resina de 180 (QA en local del 19 nov).
 */
export function pendingCostWords(
  item: Pick<AccountPendingItem, "totalCents" | "paidCents" | "advancePaidCents" | "returnedCents">,
  money: (cents: number) => string,
): string {
  const advance = item.advancePaidCents ?? 0
  const returned = item.returnedCents ?? 0
  const cost = `Costó ${money(item.totalCents + returned + advance)}${returned > 0 ? ` · se le devolvió ${money(returned)}` : ""}`
  if (advance <= 0) return `${cost} · pagó ${money(item.paidCents)}`
  const paid = item.paidCents + advance
  return paid === advance
    ? `${cost} · pagó ${money(advance)} de adelanto`
    : `${cost} · pagó ${money(paid)}, ${money(advance)} de adelanto`
}

export interface AccountCobroPayment {
  id: string
  methodName: string
  amountCents: number
  voidedAt: string | null
  /** Lo que entró, si fue en otra moneda; el cambio y el valor si hubo otra moneda de por medio. */
  tenderCents?: number | null
  tenderCurrency?: string | null
  exchangeRate?: string | null
  businessCents?: number | null
}

export interface AccountCobro {
  ticketId: string
  number: number
  currency: string
  totalCents: number
  creditAppliedCents: number
  branchId?: string
  cashReceivedCents?: number | null
  changeCents?: number | null
  changeCurrency?: string | null
  payerContactId?: string | null
  status: "vigente" | "anulado"
  voidedAt?: string | null
  voidReason: string | null
  /** La caja de su sede ya cerró después de este cobro: solo administración lo anula. */
  closedAfter?: boolean
  createdAt: string
  snapshot: CollectSnapshot
  payments: AccountCobroPayment[]
  /** Devoluciones de este ticket (ADR 0068): con alguna, ya no se anula. */
  returns?: TicketReturnSummary[]
  /** Lo que se devolvió de lo que este cobro dejó a favor («Devolver dinero»). */
  refunds?: AccountCobroRefund[]
}

export interface AccountCobroRefund {
  id: string
  amountCents: number
  currency: string
  refundedAt: string
  reason: string
}

/**
 * Lo devuelto de un cobro, dicho junto a él: «Se devolvieron S/ 20.00 el 6 de
 * noviembre · Devolución parcial del adelanto». El ticket sigue diciendo lo que
 * dijo al emitirse; la cuenta dice adónde fue el dinero (QA del 6 nov, M14).
 */
export function refundLines(
  refunds: readonly AccountCobroRefund[] | undefined,
  money: (cents: number, currency: string) => string,
  day: (iso: string) => string,
): string[] {
  return (refunds ?? []).map(
    (refund) => `Se devolvieron ${money(refund.amountCents, refund.currency)} el ${day(refund.refundedAt)} · ${refund.reason}`,
  )
}

/** Pagos pre-ticket (origen histórico): solo lectura, no imprimibles. */
export interface AccountHistoric {
  paymentId: string
  currency: string
  methodName: string
  methodTypeCode: string | null
  amountCents: number
  appliedCents: number
  refundedCents: number
  paidAt: string
  status: "vigente" | "anulado"
  voidReason: string | null
  origin: "historico"
  /** Lo que tenía a favor en el sistema anterior: desde cuándo; nulo en un pago de verdad. */
  priorSince?: string | null
}

/** De qué cobro viene el saldo a favor. */
export interface AccountCreditSource {
  paymentId: string
  ticketId: string | null
  ticketNumber: number | null
  currency: string
  /** En qué entró ese dinero, si fue en otra moneda: en ella se devuelve. */
  tenderCurrency?: string | null
  paidAt: string
  availableCents: number
  /** El cobro fue un adelanto (sin concepto). */
  advance: boolean
}

export interface AccountSummary {
  patientId: string
  /** Identidad mínima para la cabecera de caja. */
  patient?: { displayName: string; docType: string | null; docNumber: string | null; sex: string | null }
  aFavorOrigen?: AccountCreditSource[]
  /** La moneda de lo aceptado de su plan; nula si no hay o hay en dos. */
  planCurrency?: string | null
  /** Visitas atendidas por tratamiento (id del tratamiento del plan). */
  visitasPorTratamiento?: Record<string, number>
  byCurrency: AccountCurrency[]
  pendiente: AccountPendingItem[]
  cobros: AccountCobro[]
  historico: AccountHistoric[]
  /** Tratamientos con cargo vivo (cobrado o no): una sola tarifa por tratamiento. */
  conCargo: string[]
}

export function fetchPatientAccount3(patientId: string): Promise<{ data: AccountSummary }> {
  return apiFetch<{ data: AccountSummary }>(`/api/patients/${patientId}/account`)
}

/**
 * Lo aceptado de un presupuesto en una moneda, lo pagado de sus tratamientos y
 * lo que falta (`acceptedTreatmentTotals`): «¿cuánto me falta en total?».
 */
export interface AcceptedTreatmentTotal {
  budgetId: string
  budgetNumber: number
  decidedAt: string | null
  currency: string
  agreedCents: number
  paidCents: number
  remainingCents: number
  /** De lo que falta, lo ya cargado y sin pagar: está en Pendiente. */
  owingCents: number
  discountCents: number
  returnedCents: number
  lines: Array<{
    budgetItemId: string
    planItemId: string
    title: string
    siteCode: string | null
    billingMode: string
    agreedCents: number
    /** Lo acordado que aún no se carga: lo que se puede adelantar para él. */
    toChargeCents: number
  }>
}

/** Pide caja y presupuesto a la vez (finance.read y budgets.read). */
export function fetchAcceptedTotals(patientId: string): Promise<{ data: AcceptedTreatmentTotal[] }> {
  return apiFetch<{ data: AcceptedTreatmentTotal[] }>(`/api/patients/${patientId}/accepted-totals`)
}

export const acceptedTotalsKey = (patientId: string | null) => ["patient-accepted-totals", patientId] as const

/** Un tratamiento por su nombre y su lugar: «Corona · Pieza 46». */
export function treatmentLineName(line: { title: string; siteCode: string | null }, placeName?: (code: string) => string | null): string {
  const place = line.siteCode && placeName ? placeName(line.siteCode) : null
  return place ? `${line.title} · ${place}` : line.title
}


export function createManualChargeApi(
  patientId: string,
  body: {
    branchId?: string
    description: string
    amountCents: number
    notes?: string
    currency?: string
  },
): Promise<{ data: { id: string } }> {
  return apiFetch<{ data: { id: string } }>(`/api/patients/${patientId}/charges`, {
    method: "POST",
    body: JSON.stringify(body),
  })
}

/** Lo que se vende en «Cobrar» (ADR 0067), con su precio y lo que hay en la sede del cobro; nunca el costo. */
export interface SaleProduct {
  productId: string
  name: string
  /** Unidad de uso, en singular: se vende por ella («1 frasco»). */
  unit: string
  /** Precio de venta por unidad; null si aún no tiene (no se puede agregar). */
  salePriceCents: number | null
  currency: string | null
  /** Lo de su etiqueta, si la tiene (código de barras, marca, modelo, color y medidas). */
  barcode?: string | null
  brand?: string | null
  model?: string | null
  color?: string | null
  size?: string | null
  /** Lo que hay en la sede (lotes − faltante; puede ser negativo). */
  onHand: number
  /** «4 frascos»; null si no hay. */
  onHandText: string | null
}

export function fetchSaleProducts(query: {
  branchId: string
  q?: string
  limit?: number
}): Promise<{ data: { branch: { id: string; name: string }; items: SaleProduct[] } }> {
  const search = new URLSearchParams({ branchId: query.branchId })
  if (query.q?.trim()) search.set("q", query.q.trim())
  if (query.limit) search.set("limit", String(query.limit))
  return apiFetch<{ data: { branch: { id: string; name: string }; items: SaleProduct[] } }>(
    `/api/finance/sale-products?${search}`,
  )
}

/** El concepto que deja un producto vendido: nombre y precio de venta × cantidad, de la sede del cobro. */
export interface ProductCharge {
  id: string
  /** «Cepillo dental suave × 2». */
  description: string
  amountCents: number
  currency: string
  productId: string | null
  productQuantity: number | null
}

/** «+ Agregar producto»: el concepto se crea y el producto sale de la sede en ese momento. */
export function createProductChargeApi(
  patientId: string,
  /** `requestId`: la clave del bloque abierto; un reintento no vende dos veces. */
  body: { productId: string; quantity: number; branchId: string; requestId: string },
): Promise<{ data: ProductCharge }> {
  return apiFetch<{ data: ProductCharge }>(`/api/patients/${patientId}/charges`, {
    method: "POST",
    body: JSON.stringify(body),
  })
}

/**
 * Corrige un concepto por cobrar. `reason` es obligatorio al cambiar importe o
 * descripción; aplicar una promoción ya es el motivo (con «desde», solo se pide
 * si el precio final baja del mínimo). `promotionId: null` quita la promoción
 * y devuelve el precio de origen. Una promoción sin costo retira el concepto.
 */
export function editChargeConceptApi(
  patientId: string,
  chargeId: string,
  body: {
    amountCents?: number
    description?: string
    promotionId?: string | null
    reason?: string
  },
): Promise<unknown> {
  return apiFetch(`/api/patients/${patientId}/charges/${chargeId}/update`, {
    method: "POST",
    body: JSON.stringify(body),
  })
}

export function voidChargeApi(patientId: string, chargeId: string, reason: string): Promise<unknown> {
  return apiFetch(`/api/patients/${patientId}/charges/${chargeId}/void`, {
    method: "POST",
    body: JSON.stringify({ reason }),
  })
}

// --- Promociones vigentes (PresupuestosPromociones) ------------------------------

export interface PromotionItem {
  serviceId: string
  serviceName: string
  mode: "fixed" | "from"
  priceCents: number | null
  currency: string
  tariffCents: number | null
}

export interface PromotionOption {
  id: string
  name: string
  endsAt: string | null
  conditions?: string | null
  items: PromotionItem[]
}

/** Solo vigentes hoy. El error se muestra con reintento, nunca se oculta. */
export async function fetchActivePromotions(serviceId?: string): Promise<PromotionOption[]> {
  const params = new URLSearchParams({ scope: "vigentes" })
  if (serviceId) params.set("serviceId", serviceId)
  const result = await apiFetch<{ data: PromotionOption[] }>(`/api/promotions?${params}`)
  return result.data
}

// --- Búsqueda de pacientes para cobrar -------------------------------------------

export interface PatientSearchRow {
  id: string
  displayName: string
  /** La lista de pacientes ya trae el documento y el sexo registrados. */
  docType?: string | null
  docNumber?: string | null
  sex?: string | null
}

export function searchPatientsApi(query: string): Promise<{ data: PatientSearchRow[] }> {
  return apiFetch<{ data: PatientSearchRow[] }>(
    `/api/patients?q=${encodeURIComponent(query.trim())}&limit=10`,
  )
}

// --- Hooks compartidos -----------------------------------------------------------

export function useOrgFinanceProfile(enabled = true) {
  return useQuery({ queryKey: ["org-finance-profile"], queryFn: fetchOrgFinanceProfile, enabled })
}

export function usePaymentMethodsOptions() {
  return useQuery({ queryKey: ["org-payment-methods"], queryFn: fetchPaymentMethods })
}

export function useBranchesOptions() {
  return useQuery({
    queryKey: ["branches"],
    queryFn: () => apiFetch<{ data: Array<{ id: string; name: string }> }>("/api/branches"),
  })
}
