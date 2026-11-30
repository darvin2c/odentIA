import { normalizeSearchText } from "@odentia/ui-patterns"
import { linkFromText } from "./brand"

/**
 * Reglas puras del alta «Crea tu tienda» y de «Elige tu tienda» (lienzo «gestorIA · Crear tu
 * tienda», tableros 04, 05, 06 y 07):
 * - País en palabras, siempre con Perú por defecto y la región primero (decisiones 7 y 8).
 * - Moneda con soles primero, siguiendo al país hasta que la persona la cambie a mano.
 * - Dirección web propuesta desde el nombre; si queda en menos de 3 letras, sale vacía.
 * - Borrador en este navegador por cuenta (`userId`): otra persona no ve lo escrito (decisión 6).
 * - Última tienda abierta por cuenta, igual que «Elige tu clínica» de odentIA.
 */

export const DEFAULT_COUNTRY = "PE"
export const DEFAULT_CURRENCY = "PEN"

/** Países de la región que salen primero; el resto se encuentra buscando por su nombre. */
const FEATURED_COUNTRIES = [
  "PE",
  "BO",
  "CL",
  "CO",
  "EC",
  "MX",
  "AR",
  "UY",
  "PY",
  "ES",
  "US",
] as const

/** Monedas de la región que salen primero; el resto se encuentra buscando. */
const FEATURED_CURRENCIES = ["PEN", "USD", "BOB", "COP", "CLP", "MXN", "ARS", "EUR"] as const

/** Moneda propuesta para cada país (ISO 3166-1 alfa-2 → ISO 4217). */
export const COUNTRY_CURRENCIES: Record<string, string> = {
  PE: "PEN",
  BO: "BOB",
  CL: "CLP",
  CO: "COP",
  EC: "USD",
  MX: "MXN",
  AR: "ARS",
  UY: "UYU",
  PY: "PYG",
  BR: "BRL",
  ES: "EUR",
  US: "USD",
  CA: "CAD",
  GB: "GBP",
  CR: "CRC",
  PA: "USD",
  DO: "DOP",
  GT: "GTQ",
  HN: "HNL",
  NI: "NIO",
  SV: "USD",
  VE: "VES",
  DE: "EUR",
  FR: "EUR",
  IT: "EUR",
  PT: "EUR",
}

/** Etiquetas cortas como se dicen en la calle (tablero 04: «Soles (S/)»). */
const FRIENDLY_CURRENCIES: Record<string, string> = {
  PEN: "Soles (S/)",
  USD: "Dólares (USD)",
  BOB: "Bolivianos (Bs)",
  COP: "Pesos colombianos (COP)",
  CLP: "Pesos chilenos (CLP)",
  MXN: "Pesos mexicanos (MXN)",
  ARS: "Pesos argentinos (ARS)",
  EUR: "Euros (€)",
}

/** Todos los códigos ISO 3166-1 alfa-2 con nombre en español (sin agregados numéricos ni «ZZ»). */
const ALL_COUNTRY_CODES = [
  "AD",
  "AE",
  "AF",
  "AG",
  "AI",
  "AL",
  "AM",
  "AO",
  "AR",
  "AS",
  "AT",
  "AU",
  "AW",
  "AX",
  "AZ",
  "BA",
  "BB",
  "BD",
  "BE",
  "BF",
  "BG",
  "BH",
  "BI",
  "BJ",
  "BL",
  "BM",
  "BN",
  "BO",
  "BQ",
  "BR",
  "BS",
  "BT",
  "BW",
  "BY",
  "BZ",
  "CA",
  "CC",
  "CD",
  "CF",
  "CG",
  "CH",
  "CI",
  "CK",
  "CL",
  "CM",
  "CN",
  "CO",
  "CR",
  "CU",
  "CV",
  "CW",
  "CX",
  "CY",
  "CZ",
  "DE",
  "DJ",
  "DK",
  "DM",
  "DO",
  "DZ",
  "EC",
  "EE",
  "EG",
  "EH",
  "ER",
  "ES",
  "ET",
  "FI",
  "FJ",
  "FK",
  "FM",
  "FO",
  "FR",
  "GA",
  "GB",
  "GD",
  "GE",
  "GF",
  "GG",
  "GH",
  "GI",
  "GL",
  "GM",
  "GN",
  "GP",
  "GQ",
  "GR",
  "GT",
  "GU",
  "GW",
  "GY",
  "HK",
  "HN",
  "HR",
  "HT",
  "HU",
  "ID",
  "IE",
  "IL",
  "IM",
  "IN",
  "IO",
  "IQ",
  "IR",
  "IS",
  "IT",
  "JE",
  "JM",
  "JO",
  "JP",
  "KE",
  "KG",
  "KH",
  "KI",
  "KM",
  "KN",
  "KP",
  "KR",
  "KW",
  "KY",
  "KZ",
  "LA",
  "LB",
  "LC",
  "LI",
  "LK",
  "LR",
  "LS",
  "LT",
  "LU",
  "LV",
  "LY",
  "MA",
  "MC",
  "MD",
  "ME",
  "MF",
  "MG",
  "MH",
  "MK",
  "ML",
  "MM",
  "MN",
  "MO",
  "MP",
  "MQ",
  "MR",
  "MS",
  "MT",
  "MU",
  "MV",
  "MW",
  "MX",
  "MY",
  "MZ",
  "NA",
  "NC",
  "NE",
  "NF",
  "NG",
  "NI",
  "NL",
  "NO",
  "NP",
  "NR",
  "NU",
  "NZ",
  "OM",
  "PA",
  "PE",
  "PF",
  "PG",
  "PH",
  "PK",
  "PL",
  "PM",
  "PN",
  "PR",
  "PS",
  "PT",
  "PW",
  "PY",
  "QA",
  "RE",
  "RO",
  "RS",
  "RU",
  "RW",
  "SA",
  "SB",
  "SC",
  "SD",
  "SE",
  "SG",
  "SH",
  "SI",
  "SJ",
  "SK",
  "SL",
  "SM",
  "SN",
  "SO",
  "SR",
  "SS",
  "ST",
  "SV",
  "SX",
  "SY",
  "SZ",
  "TC",
  "TD",
  "TG",
  "TH",
  "TJ",
  "TK",
  "TL",
  "TM",
  "TN",
  "TO",
  "TR",
  "TT",
  "TV",
  "TW",
  "TZ",
  "UA",
  "UG",
  "US",
  "UY",
  "UZ",
  "VA",
  "VC",
  "VE",
  "VG",
  "VI",
  "VN",
  "VU",
  "WF",
  "WS",
  "YE",
  "YT",
  "ZA",
  "ZM",
  "ZW",
] as const

export interface NamedOption {
  code: string
  label: string
  search: string
}

/** Lista de países en español: Perú y la región primero, el resto en orden alfabético. */
export function buildCountryOptions(): NamedOption[] {
  const names = new Intl.DisplayNames(["es"], { type: "region" })
  const featured = new Set<string>(FEATURED_COUNTRIES)
  const make = (code: string): NamedOption => {
    const label = names.of(code) ?? code
    return { code, label, search: normalizeSearchText(`${label} ${code}`) }
  }
  const rest = ALL_COUNTRY_CODES.filter((code) => !featured.has(code))
    .map(make)
    .sort((a, b) => a.label.localeCompare(b.label, "es"))
  return [...FEATURED_COUNTRIES.map(make), ...rest]
}

/** Lista de monedas en español: soles y la región primero, el resto después. */
export function buildCurrencyOptions(): NamedOption[] {
  const names = new Intl.DisplayNames(["es"], { type: "currency" })
  const all = Intl.supportedValuesOf("currency")
  const featured = new Set<string>(FEATURED_CURRENCIES)
  const make = (code: string): NamedOption => {
    const rawName = names.of(code) ?? code
    const niceName = rawName.charAt(0).toUpperCase() + rawName.slice(1)
    const label = FRIENDLY_CURRENCIES[code] ?? `${niceName} (${code})`
    return { code, label, search: normalizeSearchText(`${label} ${rawName} ${code}`) }
  }
  const first = FEATURED_CURRENCIES.filter((code) => all.includes(code)).map(make)
  const rest = all
    .filter((code) => !featured.has(code))
    .map(make)
    .sort((a, b) => a.label.localeCompare(b.label, "es"))
  return [...first, ...rest]
}

/** Moneda propuesta para un país; null si no hay una conocida (se mantiene la elegida). */
export function currencyForCountry(countryCode: string): string | null {
  return COUNTRY_CURRENCIES[countryCode.toUpperCase()] ?? null
}

/** Nombre de la moneda en minúsculas para el texto de ayuda («Todos tus precios y pedidos van en soles.»). */
export function currencyWord(code: string): string {
  const short: Record<string, string> = {
    PEN: "soles",
    USD: "dólares",
    BOB: "bolivianos",
    EUR: "euros",
  }
  if (short[code]) return short[code]
  try {
    return (new Intl.DisplayNames(["es"], { type: "currency" }).of(code) ?? code).toLowerCase()
  } catch {
    return code
  }
}

/**
 * Propone la dirección web a partir del nombre de la tienda (tablero 06): siempre válida, sin
 * tildes ni signos. Si queda en menos de 3 letras, devuelve vacío para que la persona la escriba.
 */
export function suggestedLinkFromStoreName(name: string): string {
  // Junta, como se escribe en internet: «Calzados Ñusta ♥» → «calzadosnusta» (tablero 06).
  const clean = linkFromText(name).replaceAll("-", "")
  return clean.length >= 3 ? clean : ""
}

/** «Rosa Quispe» → { firstName: "Rosa", lastName: "Quispe" }. */
export function splitFullName(full: string): { firstName: string; lastName: string } {
  const trimmed = full.trim()
  const space = trimmed.indexOf(" ")
  if (space === -1) return { firstName: trimmed, lastName: "" }
  return { firstName: trimmed.slice(0, space), lastName: trimmed.slice(space + 1).trim() }
}

/* ----------------------------------------------------- Borrador por persona (decisión 6) */

export interface StoreDraft {
  step: 0 | 1 | 2
  name: string
  link: string
  linkEdited: boolean
  country: string
  currency: string
  currencyEdited: boolean
  firstName: string
  lastName: string
}

const DRAFT_PREFIX = "gestoria.crear-tienda"

export function readStoreDraft(userId: string): StoreDraft | null {
  try {
    const raw = window.localStorage.getItem(`${DRAFT_PREFIX}.${userId}`)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<StoreDraft>
    if (typeof parsed !== "object" || parsed === null) return null
    const step = parsed.step === 0 || parsed.step === 1 || parsed.step === 2 ? parsed.step : 0
    const name = typeof parsed.name === "string" ? parsed.name : ""
    const link = typeof parsed.link === "string" ? parsed.link : ""
    if (!name.trim() && !link.trim()) return null
    return {
      step,
      name,
      link,
      linkEdited: Boolean(parsed.linkEdited),
      country:
        typeof parsed.country === "string" && /^[A-Z]{2}$/.test(parsed.country)
          ? parsed.country
          : DEFAULT_COUNTRY,
      currency:
        typeof parsed.currency === "string" && /^[A-Z]{3}$/.test(parsed.currency)
          ? parsed.currency
          : DEFAULT_CURRENCY,
      currencyEdited: Boolean(parsed.currencyEdited),
      firstName: typeof parsed.firstName === "string" ? parsed.firstName : "",
      lastName: typeof parsed.lastName === "string" ? parsed.lastName : "",
    }
  } catch {
    return null
  }
}

export function saveStoreDraft(userId: string, draft: StoreDraft): void {
  try {
    if (!draft.name.trim() && !draft.link.trim()) {
      window.localStorage.removeItem(`${DRAFT_PREFIX}.${userId}`)
      return
    }
    window.localStorage.setItem(`${DRAFT_PREFIX}.${userId}`, JSON.stringify(draft))
  } catch {
    // Sin almacenamiento, sigue funcionando sin retomar.
  }
}

export function clearStoreDraft(userId: string): void {
  try {
    window.localStorage.removeItem(`${DRAFT_PREFIX}.${userId}`)
  } catch {
    // Nada que limpiar.
  }
}

/* --------------------------------------- Última tienda abierta y selector visto (tablero 05) */

const LAST_STORE_PREFIX = "gestoria.ultima-tienda"
const SELECTOR_SEEN_KEY = "gestoria.selector-visto"

export function readLastStore(userId: string): { storeId: string; at: number | null } | null {
  try {
    const raw = window.localStorage.getItem(`${LAST_STORE_PREFIX}.${userId}`)
    if (!raw) return null
    const parsed = JSON.parse(raw) as { storeId?: unknown; at?: unknown }
    if (typeof parsed.storeId !== "string" || !parsed.storeId) return null
    return { storeId: parsed.storeId, at: typeof parsed.at === "number" ? parsed.at : null }
  } catch {
    return null
  }
}

export function rememberLastStore(userId: string, storeId: string): void {
  try {
    window.localStorage.setItem(
      `${LAST_STORE_PREFIX}.${userId}`,
      JSON.stringify({ storeId, at: Date.now() }),
    )
  } catch {
    // Sin almacenamiento, queda en orden alfabético.
  }
}

/** «abriste hoy», «abriste ayer», «abriste hace 2 horas», «abriste hace 3 días». */
export function openedAgoText(at: number | null, now = Date.now()): string | null {
  if (at === null) return null
  const diffMs = Math.max(0, now - at)
  const hours = Math.floor(diffMs / 3_600_000)
  const day = (value: number) =>
    Math.floor((value - new Date(value).getTimezoneOffset() * 60_000) / 86_400_000)
  const days = day(now) - day(at)
  if (days <= 0) {
    if (hours >= 1) return `abriste hace ${hours} ${hours === 1 ? "hora" : "horas"}`
    return "abriste hoy"
  }
  if (days === 1) return "abriste ayer"
  if (days < 30) return `abriste hace ${days} días`
  return null
}

export function selectorSeenBefore(userId: string): boolean {
  try {
    return window.sessionStorage.getItem(SELECTOR_SEEN_KEY) === userId
  } catch {
    return false
  }
}

export function markSelectorSeen(userId: string): void {
  try {
    window.sessionStorage.setItem(SELECTOR_SEEN_KEY, userId)
  } catch {
    // `?change=1` igual impide el bucle.
  }
}
