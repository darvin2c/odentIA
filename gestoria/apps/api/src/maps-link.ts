import { isPoint, type LngLat } from "./geo/geo.js"

/**
 * El punto de un link de Google Maps o de unas coordenadas (lienzo «Entregas con un mapa real»,
 * decisión 11): lo que pega la tienda en «Probar una dirección» o la clienta en el chat. Google
 * solo por enlace: no se usa su API. Los links cortos (`maps.app.goo.gl`) se abren aquí, en el
 * servidor, siguiendo sus redirecciones solo dentro de Google y sin leer las páginas.
 */

/** Un enlace de mapa que la tienda y Sofi ya saben leer (`pointInText`, `pointFromLink`). */
export const mapsLink = (latitude: number, longitude: number) =>
  `https://www.google.com/maps?q=${latitude.toFixed(6)},${longitude.toFixed(6)}`

const NUM = "(-?\\d{1,3}(?:\\.\\d+)?)"

/** Lo que se lee de un texto: primero el pin del lugar, después el centro de la vista. */
const PATTERNS: RegExp[] = [
  new RegExp(`!3d${NUM}!4d${NUM}`),
  new RegExp(`[?&](?:q|query|ll|destination|daddr|center|sll)=(?:loc:)?${NUM},\\s*\\+?${NUM}`),
  new RegExp(`/maps/(?:search|place|dir)/(?:[^/]*/)?${NUM},\\s*\\+?${NUM}`),
  new RegExp(`@${NUM},${NUM}`),
  new RegExp(`^geo:${NUM},${NUM}`),
  new RegExp(`^${NUM}\\s*,\\s*${NUM}$`),
]

function decoded(text: string): string {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

/** El punto ([longitud, latitud]) escrito en un texto o en un link largo, o null. */
export function pointInText(text: string): LngLat | null {
  const clean = decoded(text.trim())
  for (const pattern of PATTERNS) {
    const match = pattern.exec(clean)
    if (!match) continue
    const point: LngLat = [Number(match[2]), Number(match[1])]
    if (isPoint(point) && (point[0] !== 0 || point[1] !== 0)) return point
  }
  return null
}

/** Las direcciones de Google por las que se puede pasar al abrir un link corto. */
const GOOGLE = /^(?:maps\.app\.goo\.gl|goo\.gl|(?:www\.|maps\.|consent\.)?google\.com(?:\.pe)?)$/

function googleUrl(text: string): URL | null {
  try {
    const url = new URL(text)
    return url.protocol === "https:" && url.port === "" && GOOGLE.test(url.hostname) ? url : null
  } catch {
    return null
  }
}

/** Si el texto es un link corto de Google Maps, que hay que abrir para saber el punto. */
export function isShortLink(text: string): boolean {
  const url = googleUrl(text.trim())
  return url !== null && (url.hostname === "maps.app.goo.gl" || url.hostname === "goo.gl")
}

export type LinkPoint =
  | { ok: true; point: LngLat; opened: boolean }
  | { ok: false; reason: "no_point" | "unreachable" | "not_google" }

/**
 * El punto de lo que pegaron: coordenadas, un link largo, o un link corto que se abre aquí (hasta
 * cinco redirecciones, cada una dentro de Google y en menos de 5 segundos). Nunca sigue a otro
 * dominio ni lee el contenido de la página.
 */
export async function pointFromLink(
  text: string,
  fetcher: typeof fetch = fetch,
): Promise<LinkPoint> {
  const direct = pointInText(text)
  if (direct) return { ok: true, point: direct, opened: false }
  const start = (text.trim().match(/https:\/\/\S+/)?.[0] ?? "").replace(/[.,;:!?)»"']+$/, "")
  if (!isShortLink(start)) {
    if (/^https?:\/\//.test(start) && !googleUrl(start)) return { ok: false, reason: "not_google" }
    return { ok: false, reason: "no_point" }
  }
  let current = googleUrl(start)
  for (let hop = 0; current && hop < 5; hop++) {
    let response: Response
    try {
      response = await fetcher(current, {
        method: "GET",
        redirect: "manual",
        signal: AbortSignal.timeout(5_000),
        headers: { "user-agent": "gestoria/1.0" },
      })
    } catch {
      return { ok: false, reason: "unreachable" }
    }
    await response.body?.cancel().catch(() => undefined)
    const location = response.headers.get("location")
    if (!location || response.status < 300 || response.status >= 400) break
    let next: URL
    try {
      next = new URL(location, current)
    } catch {
      return { ok: false, reason: "unreachable" }
    }
    // La página de consentimiento de Google trae la dirección de verdad en `continue`.
    const target =
      next.hostname === "consent.google.com" ? (next.searchParams.get("continue") ?? "") : next.href
    current = googleUrl(target)
    // Solo vale lo que queda dentro de Google: lo de otro dominio ni se lee ni se pide.
    if (!current) break
    const point = pointInText(target)
    if (point) return { ok: true, point, opened: true }
  }
  return { ok: false, reason: current ? "no_point" : "unreachable" }
}

/** «Abrir en Google Maps»: solo un enlace, sin su API. */
export function googleMapsLink([lng, lat]: LngLat): string {
  return `https://www.google.com/maps/search/?api=1&query=${lat.toFixed(5)},${lng.toFixed(5)}`
}
