import {
  type AnyTaxRegime,
  cleanRuc,
  HOLD_HOURS_PROBLEM,
  invoiceProblem,
  isRucRegime,
  ORDER_PREFIX_PATTERN,
  ORDER_PREFIX_PROBLEM,
  type RucRegime,
  rucKind,
  rucProblem,
  SOCIAL_PROBLEM,
  SOCIALS,
  socialHandle,
  TAX_COUNTRY,
  validHoldHours,
} from "../../../api/src/store-rules"

/**
 * Lo que la pantalla de Datos de la tienda sabe sin pedirle nada al servidor: los valores del
 * formulario, qué cambió y lo que se manda al guardar. Las reglas son las del servidor
 * (`apps/api/src/store-rules.ts`), que es quien decide.
 */

/** Lo que da `GET /api/stores/:id/details`. */
export interface StoreProfile {
  name: string
  country: string | null
  timeZone: string
  currency: string
  tax: {
    regime: AnyTaxRegime | null
    taxId: string | null
    legalName: string | null
    fiscalAddress: string | null
    /** «Doy factura»: la clienta ve «¿Necesitas factura?» al pagar. */
    issuesInvoices: boolean
    /** Por qué no se puede dar factura ahora (sin RUC o en Nuevo RUS); null si se puede. */
    invoiceBlock: string | null
  }
  contact: {
    whatsapp: string | null
    email: string | null
    instagram: string | null
    tiktok: string | null
    facebook: string | null
  }
  orderPrefix: string | null
  /** Las horas que separa un pedido por pagar. */
  holdHours: number
  suggestedPrefix: string | null
  nextNumber: number
  sales: number
  testOrders: number
  products: number
  /** Ya hay precios o envíos escritos: a una moneda con otros decimales no se puede pasar. */
  hasAmounts: boolean
  /** Cobra con Yape o Plin, que son en soles. */
  wallets: boolean
  example: { name: string; priceCents: number } | null
  pickups: { name: string; details: string; openingHours: unknown[] }[]
  /** El horario de atención en palabras; null si no lo puso. */
  hours: string | null
  /** El horario de atención como se guarda (días ISO, «HH:MM»); null si no lo puso. */
  teamHours: { days: number[]; from: string; to: string } | null
}

export interface DataValues {
  name: string
  country: string
  timeZone: string
  currency: string
  /** «¿Tienes RUC?»: null mientras no responde. */
  hasRuc: "yes" | "no" | null
  taxId: string
  legalName: string
  fiscalAddress: string
  regime: RucRegime | null
  issuesInvoices: boolean
  whatsapp: string | null
  email: string
  instagram: string
  tiktok: string
  facebook: string
  prefix: string
  holdHours: string
  /** «Horario de atención» (decisión 10 de «gestorIA · Sofi, solo lo suyo»): se cambia aquí. */
  hoursOn: boolean
  days: number[]
  from: string
  to: string
}

const at = (handle: string | null) => (handle ? `@${handle}` : "")

export function valuesOf(profile: StoreProfile): DataValues {
  const { tax, contact } = profile
  return {
    name: profile.name,
    country: profile.country ?? "",
    timeZone: profile.timeZone,
    currency: profile.currency,
    hasRuc: tax.regime === null ? null : tax.regime === "no_ruc" ? "no" : "yes",
    taxId: tax.taxId ?? "",
    legalName: tax.legalName ?? "",
    fiscalAddress: tax.fiscalAddress ?? "",
    regime: isRucRegime(tax.regime) ? tax.regime : null,
    issuesInvoices: tax.issuesInvoices,
    whatsapp: contact.whatsapp,
    email: contact.email ?? "",
    instagram: at(contact.instagram),
    tiktok: at(contact.tiktok),
    facebook: at(contact.facebook),
    prefix: profile.orderPrefix ?? "",
    holdHours: String(profile.holdHours),
    hoursOn: profile.teamHours !== null,
    days: profile.teamHours?.days ?? [1, 2, 3, 4, 5, 6],
    from: profile.teamHours?.from ?? "09:00",
    to: profile.teamHours?.to ?? "19:00",
  }
}

/** El horario como se guarda; null sin horario. */
function teamHoursOf(values: DataValues) {
  return values.hoursOn ? { days: values.days, from: values.from, to: values.to } : null
}

/** Los impuestos tal como se guardarían. */
/**
 * Por qué no se puede encender «Doy factura» con lo que dice ahora el formulario (sin RUC, en Nuevo
 * RUS): la misma regla del servidor. Undefined: se puede.
 */
export function invoiceBlockOf(values: DataValues): string | undefined {
  const tax = taxOf(values)
  return invoiceProblem(tax.taxRegime, tax.taxId)
}

function taxOf(values: DataValues) {
  const ruc = values.hasRuc === "yes"
  return {
    taxRegime: ruc ? values.regime : values.hasRuc === "no" ? ("no_ruc" as const) : null,
    taxId: ruc ? cleanRuc(values.taxId) || null : null,
    legalName: ruc ? values.legalName.trim() || null : null,
    fiscalAddress: ruc ? values.fiscalAddress.trim() || null : null,
  }
}

/** Cada campo del servidor, a partir del formulario: así se compara y así se manda. */
function fieldsOf(values: DataValues) {
  return {
    name: values.name.trim(),
    country: values.country || null,
    timeZone: values.timeZone,
    currency: values.currency,
    contactWhatsapp: values.whatsapp || null,
    contactEmail: values.email.trim() || null,
    socialInstagram: socialHandle(values.instagram) ?? (values.instagram.trim() || null),
    socialTiktok: socialHandle(values.tiktok) ?? (values.tiktok.trim() || null),
    socialFacebook: socialHandle(values.facebook) ?? (values.facebook.trim() || null),
    orderPrefix: values.prefix.trim().toUpperCase() || null,
    // Vacío o mal escrito no llega a enviarse: lo frena `problemsOf`.
    holdHours: Number(values.holdHours.trim()),
  }
}

/**
 * Lo que se manda al guardar: solo lo que cambió respecto de lo que se abrió, para no pisar lo que
 * otra persona cambió mientras tanto. Los impuestos van solo en Perú, y con un RUC nuevo van su
 * razón social y su dirección, aunque digan lo mismo que las de antes.
 */
export function payloadOf(values: DataValues, saved: DataValues) {
  const payload: Record<string, string | number | boolean | null | object> = {}
  const hours = teamHoursOf(values)
  if (JSON.stringify(hours) !== JSON.stringify(teamHoursOf(saved))) payload.teamHours = hours
  const now = fieldsOf(values)
  const before = fieldsOf(saved)
  // `Object.is`: unas horas mal escritas (NaN) en los dos lados no son un cambio.
  for (const key of Object.keys(now) as (keyof typeof now)[])
    if (!Object.is(now[key], before[key])) payload[key] = now[key]
  if (values.country !== TAX_COUNTRY) return payload
  const tax = taxOf(values)
  const old = taxOf(saved)
  for (const key of Object.keys(tax) as (keyof typeof tax)[])
    if (tax[key] !== old[key]) payload[key] = tax[key]
  if (payload.taxId)
    Object.assign(payload, { legalName: tax.legalName, fiscalAddress: tax.fiscalAddress })
  // Sin poder dar factura no se manda encendido: el servidor la apaga en el mismo cambio.
  const issues = values.issuesInvoices && !invoiceBlockOf(values)
  if (issues !== saved.issuesInvoices) payload.issuesInvoices = issues
  return payload
}

/** Si hay algo sin guardar. */
export function isChanged(values: DataValues, saved: DataValues): boolean {
  return Object.keys(payloadOf(values, saved)).length > 0
}

export const REGIME_MISSING = "Elige tu régimen: con él se sabe si se separa el IGV."
export const RUC_MISSING = "Escribe tu RUC o elige «Todavía no tengo RUC»."
const EMAIL_PROBLEM = "Ese correo no parece completo. Ejemplo: ventas@mitienda.pe"

/** Lo que está mal antes de enviar, campo por campo. */
export function problemsOf(values: DataValues): Partial<Record<keyof DataValues, string>> {
  const problems: Partial<Record<keyof DataValues, string>> = {}
  if (!values.name.trim()) problems.name = "Escribe el nombre de tu tienda"
  if (values.country === TAX_COUNTRY && values.hasRuc === "yes") {
    const ruc = cleanRuc(values.taxId)
    const problem = ruc ? rucProblem(ruc) : RUC_MISSING
    if (problem) problems.taxId = problem
    else if (!values.regime || (values.regime === "rus" && rucKind(ruc) === "business"))
      problems.regime = REGIME_MISSING
  }
  const email = values.email.trim()
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) problems.email = EMAIL_PROBLEM
  for (const social of SOCIALS)
    if (socialHandle(values[social]) === undefined) problems[social] = SOCIAL_PROBLEM
  const prefix = values.prefix.trim().toUpperCase()
  if (prefix && !ORDER_PREFIX_PATTERN.test(prefix)) problems.prefix = ORDER_PREFIX_PROBLEM
  if (!validHoldHours(Number(values.holdHours.trim()))) problems.holdHours = HOLD_HOURS_PROBLEM
  if (values.hoursOn && values.days.length === 0) problems.days = "Elige al menos un día"
  if (values.hoursOn && values.from >= values.to)
    problems.to = "La hora de cierre va después de la de apertura"
  return problems
}

/** El nombre con que el servidor señala cada campo, para ponerlo en el suyo. */
export const SERVER_FIELDS: Record<string, keyof DataValues> = {
  taxRegime: "regime",
  taxId: "taxId",
  legalName: "legalName",
  fiscalAddress: "fiscalAddress",
  contactWhatsapp: "whatsapp",
  contactEmail: "email",
  socialInstagram: "instagram",
  socialTiktok: "tiktok",
  socialFacebook: "facebook",
  orderPrefix: "prefix",
  holdHours: "holdHours",
  "teamHours.days": "days",
  "teamHours.from": "from",
  "teamHours.to": "to",
}
