import { useSyncExternalStore } from "react"
import type { DeliveryZone } from "../../src/lib/tienda"
import { leadText, rangeText } from "../../src/lib/zonas"
import arequipaGeo from "./geo/arequipa.json"
import limaGeo from "./geo/lima.json"
import {
  ARMADAS_AL_ABRIR,
  alOrdenar,
  controles,
  type LngLat,
  type Modo,
  subControles,
  TIENDAS_ENTREGA,
  type TiendaId,
} from "./tiendas"

export type { LngLat, Modo }

/**
 * Entregas del prototipo, en memoria: los distritos de OpenStreetMap con su UBIGEO, el punto de
 * despacho, las zonas que propone gestorIA por cercanía y la misma cuenta para «Probar una
 * dirección» y para Sofi. En gestorIA esto lo hace el servidor (`deliveryPriceOf`).
 */

export interface DistritoFeature {
  type: "Feature"
  /** u: UBIGEO del INEI · n: nombre · c: dónde va su nombre · k: su capital (admin_centre). */
  properties: { u: string; n: string; c: LngLat; k: LngLat; osm: number }
  geometry: { type: "MultiPolygon"; coordinates: LngLat[][][] }
}
export interface Geo {
  type: "FeatureCollection"
  attribution: string
  features: DistritoFeature[]
}

export const GEO: Record<TiendaId, Geo> = {
  calzado: limaGeo as unknown as Geo,
  cosmetica: arequipaGeo as unknown as Geo,
}

/* ------------------------------------------------------------------ la geometría */

/** Distancia en km entre dos puntos (haversine). */
export function km(a: LngLat, b: LngLat): number {
  const r = Math.PI / 180
  const dLat = (b[1] - a[1]) * r
  const dLng = (b[0] - a[0]) * r
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(a[1] * r) * Math.cos(b[1] * r) * Math.sin(dLng / 2) ** 2
  return 2 * 6371 * Math.asin(Math.sqrt(h))
}

function inRing(p: LngLat, ring: LngLat[]): boolean {
  let c = false
  for (let i = 0, k = ring.length - 1; i < ring.length; k = i++) {
    const [xi, yi] = ring[i]!
    const [xk, yk] = ring[k]!
    if (yi > p[1] !== yk > p[1] && p[0] < ((xk - xi) * (p[1] - yi)) / (yk - yi) + xi) c = !c
  }
  return c
}

/** El distrito de un punto: el polígono que lo contiene (en gestorIA, en el servidor). */
export function distritoDe(t: TiendaId, p: LngLat): DistritoFeature | null {
  return (
    GEO[t].features.find((f) =>
      f.geometry.coordinates.some(
        (poly) => inRing(p, poly[0]!) && !poly.slice(1).some((hole) => inRing(p, hole)),
      ),
    ) ?? null
  )
}

export const distritoPorCodigo = (t: TiendaId, u: string) =>
  GEO[t].features.find((f) => f.properties.u === u) ?? null

/** Un círculo de `radio` km alrededor de un punto, para los anillos. */
export function circulo(centro: LngLat, radio: number, pasos = 64): LngLat[] {
  const lat = centro[1] * (Math.PI / 180)
  const out: LngLat[] = []
  for (let i = 0; i <= pasos; i++) {
    const a = (i / pasos) * 2 * Math.PI
    out.push([
      centro[0] + (radio / (111.32 * Math.cos(lat))) * Math.cos(a),
      centro[1] + (radio / 110.57) * Math.sin(a),
    ])
  }
  return out
}

/* ------------------------------------------------------------------ las zonas */

export interface Zona extends DeliveryZone {
  id: string
  /** Hasta cuántos km del punto de despacho (a la capital del distrito, o a la dirección). */
  hasta: number
}

const MANANA = { start: 10 * 60, end: 13 * 60 }
const TARDE = { start: 14 * 60, end: 18 * 60 }
export const FRANJAS = [MANANA, TARDE]

/** Las 4 zonas de partida. Los precios son de partida: no hay un tarifario oficial. */
export function zonasDePartida(): Zona[] {
  const base = { payOnDelivery: true, freeShipping: true, districts: [] as string[] }
  return [
    { ...base, id: "cerca", name: "Cerca", hasta: 6, priceCents: 800, lead: "hoy", cutoff: 13 * 60, weekdays: [], slots: [MANANA, TARDE] },
    { ...base, id: "media", name: "Media", hasta: 11, priceCents: 1200, lead: "manana", cutoff: null, weekdays: [], slots: [TARDE] },
    { ...base, id: "lejos", name: "Lejos", hasta: 20, priceCents: 1500, lead: "manana", cutoff: null, weekdays: [], slots: [TARDE] },
    { ...base, id: "muy-lejos", name: "Muy lejos", hasta: 30, priceCents: 2000, lead: "dias", cutoff: null, weekdays: [2, 5], slots: [], payOnDelivery: false, freeShipping: false },
  ]
}

/** De la más cerca a la más lejos: de oscuro a claro (añil, cian, lima, ámbar), para seguir el orden. */
export const TONOS = ["#4338ca", "#0891b2", "#65a30d", "#eab308", "#f97316", "#a8a29e"]
export const tonoDe = (i: number) => TONOS[Math.min(i, TONOS.length - 1)]!

/** Cada distrito con la distancia del punto de despacho a su capital. */
export function distancias(t: TiendaId, pin: LngLat) {
  const home = distritoDe(t, pin)?.properties.u
  return GEO[t].features
    .map((f) => ({
      u: f.properties.u,
      n: f.properties.n,
      km: f.properties.u === home ? 0 : km(pin, f.properties.k),
    }))
    .sort((a, b) => a.km - b.km)
}

/** gestorIA propone: cada distrito a la primera zona que lo alcanza; más lejos, «No entrego ahí». */
export function proponer(t: TiendaId, pin: LngLat, zonas: Zona[]): Record<string, string> {
  const de: Record<string, string> = {}
  for (const d of distancias(t, pin)) {
    const z = zonas.find((zona) => d.km <= zona.hasta)
    de[d.u] = z ? z.id : NO
  }
  return de
}
export const NO = "no"

/* ------------------------------------------------------------------ el estado */

export type Fase = "sin-pin" | "propuesta" | "lista"

export interface Entregas {
  pin: LngLat | null
  fase: Fase
  modo: Modo
  zonas: Zona[]
  /** UBIGEO → id de la zona, o «no». */
  de: Record<string, string>
}

function vacia(t: TiendaId): Entregas {
  return { pin: null, fase: "sin-pin", modo: controles().modo[t], zonas: zonasDePartida(), de: {} }
}

export function armada(t: TiendaId): Entregas {
  const pin = TIENDAS_ENTREGA[t].despacho
  const zonas = zonasDePartida()
  if (t === "calzado") zonas[0]!.priceCents = 1000
  return { pin, fase: "lista", modo: controles().modo[t], zonas, de: proponer(t, pin, zonas) }
}

let S: Record<TiendaId, Entregas> = ARMADAS_AL_ABRIR
  ? { calzado: armada("calzado"), cosmetica: armada("cosmetica") }
  : { calzado: vacia("calzado"), cosmetica: vacia("cosmetica") }
const subs = new Set<() => void>()
const emit = () => {
  for (const f of subs) f()
}
const sub = (f: () => void) => {
  subs.add(f)
  return () => subs.delete(f)
}

export function useEntregas(t: TiendaId): Entregas {
  return useSyncExternalStore(sub, () => S[t])
}
export const useFondo = () => useSyncExternalStore(subControles, () => controles().fondo)
export const entregas = (t: TiendaId) => S[t]
export function cambiar(t: TiendaId, fn: (e: Entregas) => Entregas) {
  S = { ...S, [t]: fn(S[t]) }
  emit()
}

// La barra del prototipo: empezar de cero, ya armadas y el caso sin distritos.
alOrdenar((o) => cambiar(o.tienda, () => (o.tipo === "cero" ? vacia(o.tienda) : armada(o.tienda))))
subControles(() => {
  for (const t of Object.keys(S) as TiendaId[])
    if (S[t].modo !== controles().modo[t]) cambiar(t, (e) => ({ ...e, modo: controles().modo[t] }))
})

/* ------------------------------------------------------------------ la misma cuenta */

export const soles = (cents: number) =>
  `S/ ${(cents / 100).toLocaleString("es-PE", { minimumFractionDigits: cents % 100 ? 2 : 0 })}`

export interface Cotizacion {
  distrito: { u: string; n: string } | null
  zona: Zona | null
  indice: number
  km: number | null
  precio: string | null
  llega: string | null
  franjas: string | null
}

/** Lo que cuesta llevar a un distrito o a un punto: lo usan la pantalla, la prueba y Sofi. */
export function cotizar(t: TiendaId, o: { u?: string; punto?: LngLat }): Cotizacion {
  const e = S[t]
  const d = o.u ? distritoPorCodigo(t, o.u) : o.punto ? distritoDe(t, o.punto) : null
  const lejos = o.punto && e.pin ? km(e.pin, o.punto) : null
  let zona: Zona | null = null
  if (e.modo === "anillos") zona = lejos === null ? null : (e.zonas.find((z) => lejos <= z.hasta) ?? null)
  else if (d) zona = e.zonas.find((z) => z.id === e.de[d.properties.u]) ?? null
  return {
    distrito: d ? { u: d.properties.u, n: d.properties.n } : null,
    zona,
    indice: zona ? e.zonas.indexOf(zona) : -1,
    km: lejos,
    precio: zona ? soles(zona.priceCents) : null,
    llega: zona ? leadText(zona) : null,
    franjas: zona?.slots.length ? zona.slots.map((s) => rangeText(s.start, s.end)).join(" o ") : null,
  }
}

export function cuantos(e: Entregas, id: string) {
  return Object.values(e.de).filter((z) => z === id).length
}

/* ------------------------------------------------------------------ los links de Google Maps */

/** Ejemplos: lo que mandaría una clienta. En gestorIA llegan por WhatsApp con la Bandeja. */
export const EJEMPLOS: Record<TiendaId, { id: string; quien: string; punto: LngLat; dice?: string }[]> = {
  calzado: [
    { id: "andrea", quien: "Andrea · Surco", punto: [-76.995, -12.14] },
    { id: "kiara", quien: "Kiara · Av. La Marina", punto: [-77.0905, -12.0705], dice: "Bellavista" },
    { id: "lorena", quien: "Lorena · San Juan de Lurigancho", punto: [-76.99, -11.98] },
    { id: "pilar", quien: "Pilar · Ancón", punto: [-77.15, -11.775] },
  ],
  cosmetica: [
    { id: "milagros", quien: "Milagros · Cerro Colorado", punto: [-71.565, -16.375] },
    { id: "diana", quien: "Diana · Miraflores", punto: [-71.522, -16.395] },
    { id: "rocio", quien: "Rocío · Yura", punto: [-71.68, -16.25] },
  ],
}

/**
 * Saca el punto de un link de Google Maps: `@lat,lng`, `q=lat,lng`, `!3d…!4d…` o «lat, lng».
 * Los links cortos (maps.app.goo.gl) los abre el servidor: en el prototipo, solo los de ejemplo.
 */
export function puntoDeLink(t: TiendaId, texto: string): LngLat | "corto" | null {
  const s = decodeURIComponent(texto.trim())
  const num = "(-?\\d{1,3}\\.\\d+)"
  for (const re of [
    new RegExp(`!3d${num}!4d${num}`),
    new RegExp(`@${num},${num}`),
    new RegExp(`[?&](?:q|query|ll|destination|daddr)=${num},\\s*${num}`),
    new RegExp(`^${num},\\s*${num}$`),
  ]) {
    const m = re.exec(s)
    if (m) return [Number(m[2]), Number(m[1])]
  }
  const corto = /maps\.app\.goo\.gl\/([\w-]+)/.exec(s)
  if (corto) {
    const ej = EJEMPLOS[t].find((x) => corto[1]!.toLowerCase().startsWith(x.id))
    return ej ? ej.punto : "corto"
  }
  return null
}
export const linkDe = (p: LngLat) =>
  `https://www.google.com/maps/search/?api=1&query=${p[1].toFixed(5)},${p[0].toFixed(5)}`

/* ------------------------------------------------------------------ Sofi */

const norm = (s: string) =>
  s.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^a-z0-9ñ ]/g, " ").replace(/\s+/g, " ").trim()

/** Cómo lo dicen las clientas: lo que no es el nombre entero. */
const ALIAS: Record<TiendaId, Record<string, string>> = {
  calzado: {
    surco: "150140", sjl: "150132", smp: "150135", sjm: "150133", vmt: "150143", ves: "150142",
    chosica: "150118", "san juan de lurigancho": "150132", magdalena: "150120", "cercado de lima": "150101",
    "carmen de la legua": "070103", "el callao": "070101",
  },
  cosmetica: {
    bustamante: "040129", jlbyr: "040129", "jose luis bustamante": "040129", hunter: "040107",
    "selva alegre": "040102", "cercado de arequipa": "040101", cerro: "040104",
  },
}

/** El distrito que nombra la clienta, entre los de la ciudad de la tienda. */
export function distritoDeTexto(t: TiendaId, texto: string): { u: string; n: string } | null {
  const w = ` ${norm(texto)} `
  const nombres: [string, string][] = [
    ...GEO[t].features.map((f): [string, string] => [norm(f.properties.n), f.properties.u]),
    ...Object.entries(ALIAS[t]),
  ].sort((a, b) => b[0].length - a[0].length)
  for (const [n, u] of nombres) {
    // «Lima» y «Arequipa» a secas suelen ser la ciudad, no el distrito del centro.
    if ((n === "lima" || n === "arequipa") && !/cercado|centro/.test(w)) continue
    if (w.includes(` ${n} `)) {
      const f = distritoPorCodigo(t, u)
      return f ? { u, n: f.properties.n } : null
    }
  }
  return null
}

/** Un distrito de la otra ciudad del prototipo: Sofi no lo confunde con uno de aquí. */
function deOtraCiudad(t: TiendaId, texto: string): string | null {
  const otra: TiendaId = t === "calzado" ? "cosmetica" : "calzado"
  const d = distritoDeTexto(otra, texto)
  return d && !distritoDeTexto(t, texto) ? d.n : null
}

export interface Respuesta {
  texto: string
  /** Lo que usó, para «Por qué». */
  porque: string
}

export function respuestaSofi(t: TiendaId, pregunta: string): Respuesta {
  const e = S[t]
  const tienda = TIENDAS_ENTREGA[t]
  if (e.fase !== "lista")
    return {
      texto: "¿En qué distrito recibes? Te confirmo el envío en un momento.",
      porque: "La tienda todavía no armó sus zonas: Sofi no da un precio que no existe.",
    }
  if (e.modo === "anillos")
    return {
      texto:
        "¿Me mandas tu ubicación por aquí? Con ella te digo el precio del envío y cuándo te llega.",
      porque: `Tus zonas son por distancia desde tu tienda: sin el punto de la clienta no hay precio. El distrito no basta.`,
    }
  const d = distritoDeTexto(t, pregunta)
  if (!d) {
    const otro = deOtraCiudad(t, pregunta)
    return otro
      ? {
          texto: `¿${otro} de ${tienda.ciudad}? No lo ubico aquí. ¿En qué distrito de ${tienda.ciudad} recibes? Si es en otra ciudad, te lo envío por agencia.`,
          porque: `«${otro}» no es un distrito de ${tienda.provincia}: Sofi pregunta antes de mandarlo por agencia.`,
        }
      : {
          texto: "¿En qué distrito recibes? Si quieres, mándame tu ubicación y te digo el precio.",
          porque: "No nombró un distrito de tu ciudad.",
        }
  }
  const c = cotizar(t, { u: d.u })
  if (!c.zona)
    return {
      texto: `A ${d.n} no llego con reparto. Puedes recogerlo en ${tienda.recojo}, o te lo envío por agencia.`,
      porque: `${d.n} (${d.u}) está en «No entrego ahí».`,
    }
  const cuando =
    c.zona.lead === "hoy"
      ? `hoy mismo si pides antes de la ${leadText(c.zona).split("antes de la ")[1]}`
      : c.zona.lead === "dias"
        ? `los ${leadText(c.zona).toLowerCase()}`
        : "al día siguiente"
  const franja = c.zona.slots.length
    ? `, ${c.zona.slots.map((x) => `de ${rangeText(x.start, x.end).replace(" – ", " a ")}`).join(" o ")}`
    : ""
  return {
    texto: `A ${d.n} te llega ${cuando}${franja}, por ${c.precio}.`,
    porque: `${d.n} (UBIGEO ${d.u}) está en la zona «${c.zona.name}»: ${c.precio}, ${c.llega?.toLowerCase()}.`,
  }
}

/** Los distritos grandes: partirlos en cerca y lejos llega después. */
export const GRANDES = new Set(["150140", "150132", "150103", "150106", "150118", "040104", "040103", "040128"])
