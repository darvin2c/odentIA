/**
 * Las reglas de «Datos de la tienda» (lienzo aprobado el 28 nov): los regímenes de SUNAT y el IGV,
 * el RUC, las letras del número de pedido y los usuarios de las redes. Las usan el servidor, que es
 * quien decide, y la pantalla (`apps/app/src/store-details.tsx`), que las importa de aquí para
 * avisar mientras se escribe. Por eso no importa nada: corre igual en el navegador.
 */

/** gestorIA separa impuestos solo en las tiendas de Perú. */
export const TAX_COUNTRY = "PE"

/** El IGV de Perú: 16 % más 2 % de promoción municipal (SUNAT). Un solo valor en todo gestorIA. */
export const IGV_PERCENT = 18

export type RucRegime = "rus" | "rer" | "rmt" | "general"
export type AnyTaxRegime = RucRegime | "no_ruc"

export const RUC_REGIMES: readonly RucRegime[] = ["rus", "rer", "rmt", "general"]

export const REGIMES: Record<
  RucRegime,
  { label: string; short: string; separates: boolean; receipts: string; who: string }
> = {
  rus: {
    label: "Nuevo RUS",
    short: "Una cuota fija al mes",
    separates: false,
    receipts: "Solo boletas y tickets",
    who: "Solo personas naturales (RUC 10).",
  },
  rer: {
    label: "RER",
    short: "Un porcentaje de tus ventas al mes",
    separates: true,
    receipts: "Boletas y facturas",
    who: "Personas y empresas.",
  },
  rmt: {
    label: "MYPE Tributario",
    short: "Para negocios que ya crecieron",
    separates: true,
    receipts: "Boletas y facturas",
    who: "Personas y empresas.",
  },
  general: {
    label: "Régimen General",
    short: "El de las empresas más grandes",
    separates: true,
    receipts: "Boletas y facturas",
    who: "Personas y empresas.",
  },
}

export const isRucRegime = (regime: string | null | undefined): regime is RucRegime =>
  RUC_REGIMES.includes(regime as RucRegime)

/** Si con ese régimen Reportes y el resumen del pedido separan el IGV. */
export const separatesTax = (regime: string | null | undefined): boolean =>
  isRucRegime(regime) && REGIMES[regime].separates

/**
 * De un importe con IGV (los precios siempre lo incluyen), lo que queda sin IGV y el IGV, en la
 * unidad menor de la moneda. La base se redondea y el IGV es lo que falta: siempre suman el total.
 */
export function splitTax(totalCents: number): { baseCents: number; taxCents: number } {
  const baseCents = Math.round((totalCents * 100) / (100 + IGV_PERCENT))
  return { baseCents, taxCents: totalCents - baseCents }
}

/** El IGV de un pedido, partido de su total. */
export interface OrderTax {
  percent: number
  baseCents: number
  taxCents: number
}

/**
 * Lo que dice el resumen de un pedido: con el régimen que tenía su tienda cuando nació, su total
 * sin IGV y el IGV. Null si ese régimen no lo separa, o si el total no es una venta (un cambio en
 * el que la tienda devuelve).
 */
export function orderTaxOf(taxRegime: string | null, totalCents: number): OrderTax | null {
  if (!separatesTax(taxRegime) || totalCents <= 0) return null
  return { percent: IGV_PERCENT, ...splitTax(totalCents) }
}

/* ------------------------------------------------------------------------------------ el RUC */

/** Los pesos del dígito de control del RUC (módulo 11) sobre sus diez primeras cifras. */
const RUC_WEIGHTS = [5, 4, 3, 2, 7, 6, 5, 4, 3, 2]

export function rucCheckDigit(firstTen: string): number {
  const sum = RUC_WEIGHTS.reduce((total, weight, i) => total + weight * Number(firstTen[i]), 0)
  const digit = 11 - (sum % 11)
  return digit === 10 ? 0 : digit === 11 ? 1 : digit
}

export const cleanRuc = (raw: string): string => raw.replace(/\s/g, "")

/**
 * Lo que tiene mal un RUC, dicho a quien lo escribe; undefined si vale o si está vacío. Mientras
 * escribe (`done` falso) no se le reprocha que falten cifras.
 */
export function rucProblem(raw: string, done = true): string | undefined {
  const ruc = cleanRuc(raw)
  if (!ruc) return undefined
  if (!/^\d+$/.test(ruc)) return "El RUC lleva solo números, sin letras ni guiones."
  if (ruc.length < 11)
    return done ? `Un RUC tiene 11 cifras y escribiste ${ruc.length}.` : undefined
  if (ruc.length > 11) return `Un RUC tiene 11 cifras y escribiste ${ruc.length}.`
  if (!ruc.startsWith("10") && !ruc.startsWith("20"))
    return "Tu RUC debe empezar con 10 (persona) o 20 (empresa). Mira bien las dos primeras cifras."
  if (rucCheckDigit(ruc.slice(0, 10)) !== Number(ruc[10]))
    return "Ese RUC no existe: la última cifra no coincide. Revisa que no tenga un número cambiado."
  return undefined
}

export const validRuc = (raw: string): boolean =>
  cleanRuc(raw).length === 11 && rucProblem(raw) === undefined

/** De quién es un RUC válido: 10, persona natural; 20, empresa. */
export function rucKind(raw: string): "person" | "business" | null {
  if (!validRuc(raw)) return null
  return cleanRuc(raw).startsWith("10") ? "person" : "business"
}

/* -------------------------------------------------------------- las letras del número */

export const ORDER_PREFIX_PATTERN = /^[A-Z]{2,4}$/
export const ORDER_PREFIX_PROBLEM = "Usa de 2 a 4 letras, sin números ni espacios. Ejemplo: CR."

const lettersOf = (text: string): string =>
  text
    .normalize("NFD")
    .replace(/[^A-Za-z]/g, "")
    .toUpperCase()

/** Las letras que gestorIA propone: las iniciales del nombre («Calzados Rosa» → «CR»). */
export function suggestedPrefix(name: string): string | null {
  const words = name.split(/\s+/).map(lettersOf).filter(Boolean)
  const initials = words.map((word) => word[0]).join("")
  const proposal = (initials.length >= 2 ? initials : words.join("")).slice(
    0,
    initials.length >= 2 ? 4 : 2,
  )
  return ORDER_PREFIX_PATTERN.test(proposal) ? proposal : null
}

/** El número como lo ve la persona («CR-0147»): la misma forma que arma la base (`sale_order.code`). */
export function orderCode(prefix: string | null, number: number): string {
  return `${prefix ? `${prefix}-` : ""}${String(number).padStart(4, "0")}`
}

/* ------------------------------------------------------------------- las horas de separado */

/** Cuántas horas separa un pedido por pagar si la tienda no elige otra cosa (la base pone igual). */
export const DEFAULT_HOLD_HOURS = 24
/** Los topes de lo que se elige, los mismos del CHECK de `store.hold_hours`. */
export const MIN_HOLD_HOURS = 1
export const MAX_HOLD_HOURS = 72
export const HOLD_HOURS_PROBLEM = `Escribe un número entero de ${MIN_HOLD_HOURS} a ${MAX_HOLD_HOURS} horas.`

export const validHoldHours = (hours: number): boolean =>
  Number.isInteger(hours) && hours >= MIN_HOLD_HOURS && hours <= MAX_HOLD_HOURS

/** «1 hora», «24 horas». */
export const hoursLabel = (hours: number): string => (hours === 1 ? "1 hora" : `${hours} horas`)

/* ------------------------------------------------------------------------------- las redes */

export const SOCIALS = ["instagram", "tiktok", "facebook"] as const
export type Social = (typeof SOCIALS)[number]

export const SOCIAL_NAMES: Record<Social, string> = {
  instagram: "Instagram",
  tiktok: "TikTok",
  facebook: "Facebook",
}

export const SOCIAL_PROBLEM = "Escribe solo tu usuario, como @tutienda."
const SOCIAL_PATTERN = /^[A-Za-z0-9._-]{1,60}$/
const SOCIAL_HOSTS = /^(?:https?:\/\/)?(?:www\.|m\.)?(?:instagram|tiktok|facebook|fb)\.com\//i
/** Partes de una dirección que no son el usuario de nadie: una publicación, un video, un grupo. */
const NOT_A_HANDLE = new Set([
  "p",
  "pages",
  "people",
  "profile.php",
  "share",
  "sharer",
  "groups",
  "watch",
  "reel",
  "reels",
  "stories",
  "explore",
  "story.php",
  "video",
  "tv",
])

/**
 * El usuario de una red como se guarda: sin «@». Si pegan la dirección entera, se toma el usuario.
 * Null si está vacío; undefined si lo escrito no es un usuario.
 */
export function socialHandle(raw: string): string | null | undefined {
  let text = raw.trim()
  if (!text) return null
  if (SOCIAL_HOSTS.test(text))
    text = text.replace(SOCIAL_HOSTS, "").split(/[?#]/)[0]!.split("/").filter(Boolean)[0] ?? ""
  text = text.replace(/^@/, "")
  return SOCIAL_PATTERN.test(text) && !NOT_A_HANDLE.has(text.toLowerCase()) ? text : undefined
}

/** La dirección de la tienda en esa red. */
export function socialUrl(social: Social, handle: string): string {
  return social === "tiktok"
    ? `https://www.tiktok.com/@${handle}`
    : `https://www.${social}.com/${handle}`
}

/* ----------------------------------------------------------------------------- el contacto */

/** Cómo encuentra la clienta a la tienda: lo que la tienda puso en Datos de la tienda. */
export interface StoreContact {
  contactWhatsapp: string | null
  contactEmail: string | null
  socialInstagram: string | null
  socialTiktok: string | null
  socialFacebook: string | null
}

export interface ContactLink {
  id: "whatsapp" | "email" | Social
  /** Como se lee: «WhatsApp +51987654321», el correo, «Instagram @casaluna». */
  label: string
  href: string
}

/** Lo que la tienda puso, en orden y con su dirección; vacío si no puso nada. */
export function contactLinks(contact: StoreContact): ContactLink[] {
  const links: ContactLink[] = []
  const { contactWhatsapp: phone, contactEmail: email } = contact
  if (phone)
    links.push({
      id: "whatsapp",
      label: `WhatsApp ${phone}`,
      href: `https://wa.me/${phone.slice(1)}`,
    })
  if (email) links.push({ id: "email", label: email, href: `mailto:${email}` })
  const handles: Record<Social, string | null> = {
    instagram: contact.socialInstagram,
    tiktok: contact.socialTiktok,
    facebook: contact.socialFacebook,
  }
  for (const social of SOCIALS) {
    const handle = handles[social]
    if (handle)
      links.push({
        id: social,
        label: `${SOCIAL_NAMES[social]} @${handle}`,
        href: socialUrl(social, handle),
      })
  }
  return links
}

/* ------------------------------------------------------------------- dar factura */

/** Los regímenes que dan factura: en Nuevo RUS solo boleta, y sin RUC, nada (decisión 41). */
export const INVOICE_REGIMES = ["rer", "rmt", "general"] as const

/** Por qué no se puede encender «Doy factura» con estos impuestos; undefined si se puede. */
export function invoiceProblem(regime: string | null, taxId: string | null): string | undefined {
  if (!taxId || !regime || regime === "no_ruc") return "Para dar factura necesitas RUC."
  if (regime === "rus")
    return "En Nuevo RUS no se emiten facturas; puedes dar boleta. Si cambiaste de régimen, márcalo arriba."
  if (!(INVOICE_REGIMES as readonly string[]).includes(regime))
    return "Elige tu régimen para dar factura."
  return undefined
}
