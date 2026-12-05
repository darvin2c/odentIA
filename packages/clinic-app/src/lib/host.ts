import { type ClinicalProduct, isClinicalProduct } from "@odentia/clinical"
import { createIsomorphicFn } from "@tanstack/react-start"
import { getRequestHeaders } from "@tanstack/react-start/server"

export const BASE_DOMAIN = import.meta.env.VITE_BASE_DOMAIN as string
/**
 * Puerto del proxy cuando no es el estándar (dev detrás de portless en 443 no
 * necesita nada; un entorno de pruebas en otro puerto sí, si no los redirects
 * entre subdominios apuntarían a 443).
 */
const BASE_PORT = import.meta.env.VITE_BASE_PORT ? `:${import.meta.env.VITE_BASE_PORT}` : ""

/** Host del request: cabecera en SSR, location en el cliente. */
export const requestHostname = createIsomorphicFn()
  .server(() => getRequestHeaders().get("host")?.split(":")[0] ?? "")
  .client(() => window.location.hostname)

/**
 * Slug de tenant desde el hostname (`<slug>.<base>`).
 * `null` en el apex, en hosts reservados y fuera del dominio base.
 */
export function orgSlugFromHostname(hostname: string): string | null {
  const suffix = `.${BASE_DOMAIN}`
  if (!hostname.endsWith(suffix)) return null
  const slug = hostname.slice(0, -suffix.length)
  return slug && !slug.includes(".") && !["app", "admin", "api", "www", "storage"].includes(slug) ? slug : null
}

/**
 * El dominio de cada producto (decisión 9 del issue 229): esta app vive en
 * `VITE_BASE_DOMAIN`; una clínica de odentIA abre en `VITE_DENTAL_DOMAIN` y
 * una de latidIA en `VITE_MEDICAL_DOMAIN`. Sin ellos, todo en este.
 */
const PRODUCT_DOMAINS: Record<ClinicalProduct, string | undefined> = {
  dental: import.meta.env.VITE_DENTAL_DOMAIN || undefined,
  medical: import.meta.env.VITE_MEDICAL_DOMAIN || undefined,
  optical: import.meta.env.VITE_OPTICAL_DOMAIN || undefined,
}

/** El dominio de las clínicas de un producto; sin decir cuál, el de esta app. */
export const domainOf = (product?: string | null): string => (isClinicalProduct(product) && PRODUCT_DOMAINS[product]) || BASE_DOMAIN

/** Los dominios del grupo que conoce esta app: el suyo, el de cada producto y el de gestorIA. */
const KNOWN_DOMAINS: readonly string[] = [
  ...new Set([BASE_DOMAIN, ...[...Object.values(PRODUCT_DOMAINS), import.meta.env.VITE_GESTORIA_DOMAIN].filter((domain): domain is string => Boolean(domain))]),
]

/** La dirección de una clínica, en el dominio de su producto; en otro dominio, con el pase. */
export const tenantUrl = (slug: string, path = "/", product?: string | null) =>
  crossDomainHref(`https://${slug}.${domainOf(product)}${BASE_PORT}${path}`)

/**
 * Abrir un lugar de otro dominio del grupo con la misma sesión (ADR 0215): el enlace pasa por
 * el pase de la API de destino, que trae la sesión de este dominio y sigue al lugar. En el mismo
 * dominio, o fuera de los del grupo, la dirección queda igual.
 */
export function crossDomainHref(target: string): string {
  let host: string
  try {
    host = new URL(target).hostname
  } catch {
    return target
  }
  const on = (domain: string) => host === domain || host.endsWith(`.${domain}`)
  if (on(BASE_DOMAIN)) return target
  const destination = KNOWN_DOMAINS.find(on)
  if (!destination) return target
  // La cuenta de gestorIA está en `account.` y la API de cada clínica en `api.` (ADR 0257).
  const apiHost = destination === GESTORIA_DOMAIN ? "account" : "api"
  const pase = new URL(`https://${apiHost}.${destination}${BASE_PORT}/api/auth/pase/ir`)
  pase.searchParams.set("desde", BASE_DOMAIN)
  pase.searchParams.set("next", target)
  return pase.href
}

/**
 * El dominio de gestorIA (`VITE_GESTORIA_DOMAIN`, gestoria24.com): sus tiendas abren en
 * `app.<dominio>/tiendas/<id>`, con el pase. Sin él, las tiendas no entran al selector.
 */
export const GESTORIA_DOMAIN: string | undefined = import.meta.env.VITE_GESTORIA_DOMAIN || undefined

/** La dirección de una tienda de gestorIA, con el pase (ADR 0215 y 0217); sin su dominio, nula. */
export const storeUrl = (id: string): string | null =>
  GESTORIA_DOMAIN ? crossDomainHref(`https://app.${GESTORIA_DOMAIN}${BASE_PORT}/tiendas/${encodeURIComponent(id)}`) : null

export const panelUrl = (path = "/") => `https://app.${BASE_DOMAIN}${BASE_PORT}${path}`

/**
 * La administración es una sola, en el dominio de odentIA (ADR 0091): `admin.`
 * en el dominio de otro producto lleva ahí en vez de tratarse como una clínica.
 * Sin otro dominio al que ir (en local, con uno solo), no redirige.
 */
export function adminRedirectFor(hostname: string): string | null {
  if (hostname !== `admin.${BASE_DOMAIN}`) return null
  const target = `admin.${PRODUCT_DOMAINS.dental || BASE_DOMAIN}`
  return target === hostname ? null : crossDomainHref(`https://${target}${BASE_PORT}/`)
}

/** Página de la web de marketing (dominio raíz). */
export const webUrl = (path = "/") => `https://${BASE_DOMAIN}${BASE_PORT}${path}`

/** Los documentos que se aceptan y dónde escribir si no se está de acuerdo. */
export const legalLinks = {
  terms: webUrl("/terminos"),
  privacy: webUrl("/privacidad"),
  agreement: webUrl("/encargo-de-tratamiento"),
  support: webUrl("/contacto"),
}
