import { useSyncExternalStore } from "react"
import type { DeliveryZone, Freight, OpeningHours, ReadyIn } from "../../src/lib/tienda"
import {
  clockText,
  FAILED_TRIP_TEXT,
  type FailedTrip,
  hoursText,
  leadText,
  rangeText,
  READY_TEXT,
} from "../../src/lib/zonas"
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

export interface Franja {
  start: number
  end: number
}
const MANANA: Franja = { start: 10 * 60, end: 13 * 60 }
const TARDE: Franja = { start: 14 * 60, end: 18 * 60 }
export const FRANJAS_DE_PARTIDA: Franja[] = [MANANA, TARDE]
export const claveFranja = (f: Franja) => `${f.start}-${f.end}`

/** Las 4 zonas de partida. Los precios son de partida: no hay un tarifario oficial. */
export function zonasDePartida(): Zona[] {
  const base = { payOnDelivery: true, freeShipping: true, districts: [] as string[] }
  return [
    { ...base, id: "cerca", name: "Cerca", hasta: 6, priceCents: 800, lead: "hoy", cutoff: 13 * 60, weekdays: [], slots: [{ ...MANANA }, { ...TARDE }] },
    { ...base, id: "media", name: "Media", hasta: 11, priceCents: 1200, lead: "manana", cutoff: null, weekdays: [], slots: [{ ...TARDE }] },
    { ...base, id: "lejos", name: "Lejos", hasta: 20, priceCents: 1500, lead: "manana", cutoff: null, weekdays: [], slots: [{ ...TARDE }] },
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

/** Las reglas de la tienda: lo que Sofi dice antes de que la clienta pague. */
export interface Reglas {
  /** Envío gratis desde este monto de compra (centavos), o null si no se da. */
  gratisDesde: number | null
  viajeFallido: FailedTrip
}
export interface Recojo {
  activo: boolean
  direccion: string
  horarios: OpeningHours[]
  listoEn: ReadyIn
  pagaAlRecoger: boolean
}
export interface Agencia {
  activo: boolean
  agencias: string[]
  flete: Freight
  fleteCents: number
  /** Lo que cobra la tienda por llevarlo a la agencia; 0 es gratis. */
  llevarCents: number
  llega: string
}

export interface Entregas {
  pin: LngLat | null
  fase: Fase
  modo: Modo
  zonas: Zona[]
  /** UBIGEO → id de la zona, o «no». */
  de: Record<string, string>
  reglas: Reglas
  recojo: Recojo
  agencia: Agencia
  /** Las franjas de la tienda: cada zona elige entre ellas. */
  franjas: Franja[]
}

/** Lo que trae cada tienda de ejemplo: lo ya aprobado en Configuración. */
function demas(t: TiendaId): Pick<Entregas, "reglas" | "recojo" | "agencia" | "franjas"> {
  const lima = t === "calzado"
  return {
    reglas: { gratisDesde: lima ? 20000 : 15000, viajeFallido: lima ? "primera_tienda" : "clienta" },
    recojo: {
      activo: true,
      direccion: TIENDAS_ENTREGA[t].recojo,
      horarios: [{ days: [1, 2, 3, 4, 5, 6], opens: lima ? 10 * 60 : 9 * 60, closes: lima ? 19 * 60 : 18 * 60 }],
      listoEn: lima ? "2h" : "1h",
      pagaAlRecoger: true,
    },
    agencia: {
      activo: true,
      agencias: lima ? ["Shalom", "Olva Courier"] : ["Olva Courier", "Marvisur"],
      flete: lima ? "al_recoger" : "antes",
      fleteCents: lima ? 0 : 1500,
      llevarCents: lima ? 800 : 0,
      llega: lima ? "De 2 a 4 días" : "De 3 a 5 días",
    },
    franjas: FRANJAS_DE_PARTIDA.map((f) => ({ ...f })),
  }
}

function vacia(t: TiendaId): Entregas {
  return { pin: null, fase: "sin-pin", modo: controles().modo[t], zonas: zonasDePartida(), de: {}, ...demas(t) }
}

export function armada(t: TiendaId): Entregas {
  const pin = TIENDAS_ENTREGA[t].despacho
  const zonas = zonasDePartida()
  if (t === "calzado") zonas[0]!.priceCents = 1000
  return { pin, fase: "lista", modo: controles().modo[t], zonas, de: proponer(t, pin, zonas), ...demas(t) }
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

/* ------------------------------------------------------------------ el ajuste que se edita */

/** Lo que se puede abrir para cambiar: lo usan las tarjetas y el «Cambiar» del «Por qué» de Sofi. */
export type Ajuste =
  | { tipo: "reglas" | "recojo" | "agencia" | "franjas" }
  | { tipo: "zona"; id: string }
  | { tipo: "distrito"; u: string }

let EDITOR: Ajuste | null = null
const subsE = new Set<() => void>()
export const useEditor = () =>
  useSyncExternalStore(
    (f) => {
      subsE.add(f)
      return () => subsE.delete(f)
    },
    () => EDITOR,
  )
export function abrirEditor(a: Ajuste | null) {
  EDITOR = a
  for (const f of subsE) f()
}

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
export function cotizar(t: TiendaId, o: { u?: string; punto?: LngLat }, e: Entregas = S[t]): Cotizacion {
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
    "selva alegre": "040102", tarucani: "040119", "cercado de arequipa": "040101", cerro: "040104",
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

/** Un renglón del «Por qué»: lo que usó y, si se puede, dónde cambiarlo. */
export interface Razon {
  texto: string
  cambiar?: { rotulo: string; ajuste: Ajuste }
}
export interface Respuesta {
  texto: string
  /** Lo que usó, para «Por qué»: sale de lo configurado, no del modelo. */
  porque: Razon[]
}

type Tema = "precio" | "cuando" | "gratis" | "pago" | "noestoy" | "recojo" | "agencia"

/** Los temas de Entregas que Sofi sabe, en el orden en que se mira la pregunta. */
function temaDe(w: string): Tema {
  if (/ no (estoy|estare|hay nadie|me encuentro|puedo recibir|recibo)|nadie en casa|no esta |viaje fallido/.test(w))
    return "noestoy"
  if (/ (reco[gj]\w*|retir\w*|pasar por|paso por|en la tienda|en tienda|tienda fisica|local) /.test(w)) return "recojo"
  if (/pagar al recibir|pago al recibir|contra ?entrega|al recibir|cuando llegue|en efectivo|efectivo|pagar en la puerta/.test(w))
    return "pago"
  if (/gratis|sin costo|gratuito|no cobr\w+ el envio/.test(w)) return "gratis"
  if (/ (agencia|provincia|shalom|olva|marvisur|flete|dni) /.test(w)) return "agencia"
  if (/ (cuando|llega|llegas|llegar|llegaria|demora|tarda|hoy|manana|que dia|horario|franja|hora) /.test(w)) return "cuando"
  return "precio"
}

const CIUDADES: Record<string, string> = {
  cusco: "Cusco", trujillo: "Trujillo", piura: "Piura", chiclayo: "Chiclayo", huancayo: "Huancayo",
  iquitos: "Iquitos", tacna: "Tacna", puno: "Puno", ayacucho: "Ayacucho", cajamarca: "Cajamarca",
  huaraz: "Huaraz", pucallpa: "Pucallpa", juliaca: "Juliaca", ica: "Ica", lima: "Lima", arequipa: "Arequipa",
}
const ciudadDe = (w: string) => {
  for (const [k, v] of Object.entries(CIUDADES)) if (w.includes(` ${k} `)) return v
  return null
}

const lista = (xs: string[]) => (xs.length > 1 ? `${xs.slice(0, -1).join(", ")} y ${xs.at(-1)}` : (xs[0] ?? ""))
const minus = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)
const mayus = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const listoText = (r: ReadyIn) => (r === "dia_siguiente" ? "al día siguiente" : `en ${READY_TEXT[r]}`)
const franjasText = (xs: Franja[]) => xs.map((x) => `de ${rangeText(x.start, x.end).replace(" – ", " a ")}`).join(" o ")

/** Cuándo llega una zona, como lo dice Sofi: con la hora de corte si es «hoy». */
function cuandoText(z: Zona): string {
  if (z.lead === "hoy") return `hoy mismo si pides antes de la ${clockText(z.cutoff ?? 0)}; si no, al día siguiente`
  if (z.lead === "dias") return `los ${leadText(z).toLowerCase()}`
  return "al día siguiente"
}

const REGLAS = (): { rotulo: string; ajuste: Ajuste } => ({ rotulo: "Reglas", ajuste: { tipo: "reglas" } })
const ZONA = (z: Zona): { rotulo: string; ajuste: Ajuste } => ({ rotulo: `la zona ${z.name}`, ajuste: { tipo: "zona", id: z.id } })
const RECOJO = { rotulo: "Recojo en tienda", ajuste: { tipo: "recojo" } as Ajuste }
const AGENCIA = { rotulo: "Envío por agencia", ajuste: { tipo: "agencia" } as Ajuste }

/** Lo que Sofi no sabe, no lo inventa: lo pasa a una persona. */
const PERSONA = "Eso lo confirmo con una persona de la tienda y te escribimos por aquí."

/** Cómo se dice la regla del viaje fallido. */
const VIAJE: Record<FailedTrip, string> = {
  primera_tienda:
    "Si no hay nadie para recibir, la primera vez la tienda asume el viaje. Si hay que volver otra vez, ese viaje lo pagas tú.",
  clienta: "Si no hay nadie para recibir, cada viaje que se repite lo pagas tú.",
  tienda: "Si no hay nadie para recibir, la tienda asume el viaje que se repite.",
}

/** El monto que dijo la clienta («compro S/ 150», «150 soles»), en centavos. */
function montoDe(texto: string): number | null {
  const m = /(?:s\/\.?\s*)(\d+(?:[.,]\d{1,2})?)|(\d+(?:[.,]\d{1,2})?)\s*(?:soles|sol)\b/i.exec(texto)
  const n = m ? Number((m[1] ?? m[2])!.replace(",", ".")) : Number.NaN
  return Number.isFinite(n) ? Math.round(n * 100) : null
}

/**
 * Lo que respondería Sofi a una pregunta de Entregas con lo configurado AHORA. En gestorIA lo
 * dice su herramienta `ver_envio` (las mismas reglas de `entregas.ts`); aquí son reglas fijas.
 * Sofi no inventa: lo que no está configurado, lo pregunta o lo pasa a una persona.
 */
export function respuestaSofi(t: TiendaId, pregunta: string, e: Entregas = S[t]): Respuesta {
  const r = respuestaCruda(t, pregunta, e)
  // «p. m.» ya lleva su punto: no se dice dos veces.
  const limpio = (x: string) => x.replace(/\.\.(?!\.)/g, ".")
  return { texto: limpio(r.texto), porque: r.porque.map((p) => ({ ...p, texto: limpio(p.texto) })) }
}

function respuestaCruda(t: TiendaId, pregunta: string, e: Entregas): Respuesta {
  const tienda = TIENDAS_ENTREGA[t]
  const w = ` ${norm(pregunta)} `
  const tema = temaDe(w)
  const { recojo, agencia, reglas } = e

  // Lo que no depende del distrito.
  if (tema === "noestoy")
    return {
      texto: VIAJE[reglas.viajeFallido],
      porque: [
        {
          texto: `Lo dice porque en Reglas elegiste: «${FAILED_TRIP_TEXT[reglas.viajeFallido]}».`,
          cambiar: REGLAS(),
        },
      ],
    }

  if (tema === "recojo") {
    if (!recojo.activo)
      return {
        texto: `Por ahora no tenemos recojo en tienda. Si me dices tu distrito de ${tienda.ciudad}, te digo cuánto cuesta llevártelo.`,
        porque: [{ texto: "Lo dice porque el Recojo en tienda está apagado: Sofi no lo ofrece.", cambiar: RECOJO }],
      }
    const horario = recojo.horarios.map(hoursText).join(" y ")
    return {
      texto: `Puedes recogerlo en ${recojo.direccion}, ${minus(horario)}. Está listo ${listoText(recojo.listoEn)}. ${
        recojo.pagaAlRecoger ? "Puedes pagar al recoger." : "Se paga antes de recoger."
      }`,
      porque: [
        {
          texto: `Lo dice porque en Recojo en tienda pusiste ${recojo.direccion}, ${minus(horario)}, listo ${listoText(recojo.listoEn)} y ${recojo.pagaAlRecoger ? "pago al recoger" : "pago antes"}.`,
          cambiar: RECOJO,
        },
      ],
    }
  }

  const distrito = e.modo === "anillos" ? null : distritoDeTexto(t, pregunta)
  const otra = distrito ? null : deOtraCiudad(t, pregunta)
  const ciudad = ciudadDe(w)

  if (tema === "agencia" || otra || (!distrito && ciudad && ciudad !== tienda.ciudad && e.modo !== "anillos")) {
    const donde = otra ?? ciudad
    if (!agencia.activo)
      return {
        texto: `${donde ? `A ${donde}` : "A provincia"} no enviamos por agencia por ahora. ${
          recojo.activo ? `Puedes recogerlo en ${recojo.direccion}. ` : ""
        }¿Recibes en ${tienda.ciudad}? Dime tu distrito y te digo cuánto cuesta.`,
        porque: [{ texto: "Lo dice porque el Envío a provincia por agencia está apagado: Sofi no lo ofrece.", cambiar: AGENCIA }],
      }
    const llevar = agencia.llevarCents ? `llevarlo a la agencia cuesta ${soles(agencia.llevarCents)}` : "llevarlo a la agencia es gratis"
    const flete =
      agencia.flete === "antes"
        ? `el flete (${soles(agencia.fleteCents)}) lo cobramos antes y va en el total`
        : "el flete lo pagas tú en la agencia al recoger; no sé cuánto cobra la agencia, así que no te doy un monto"
    return {
      texto: `${donde ? `A ${donde} te lo enviamos` : "A provincia te lo enviamos"} por agencia: ${lista(agencia.agencias)}. ${mayus(llevar)}; ${flete}. Llega ${minus(agencia.llega)}. Para anotarlo necesito tu ciudad, la agencia de destino y el nombre y DNI de quien recoge. No te pido dirección de calle.`,
      porque: [
        {
          texto: `Lo dice porque en Envío por agencia pusiste ${lista(agencia.agencias)}, llevarlo ${agencia.llevarCents ? soles(agencia.llevarCents) : "gratis"}, flete ${agencia.flete === "antes" ? `cobrado antes (${soles(agencia.fleteCents)})` : "pagado al recoger"} y «${agencia.llega}».`,
          cambiar: AGENCIA,
        },
      ],
    }
  }

  // Lo que sí depende del distrito.
  if (e.fase !== "lista")
    return {
      texto: "¿En qué distrito recibes? Te confirmo el envío en un momento.",
      porque: [{ texto: "La tienda todavía no armó sus zonas: Sofi no da un precio que no existe." }],
    }
  if (e.modo === "anillos")
    return {
      texto: "¿Me mandas tu ubicación por aquí? Con ella te digo el precio del envío y cuándo te llega.",
      porque: [{ texto: "Tus zonas son por distancia desde tu tienda: sin el punto de la clienta no hay precio. El distrito no basta." }],
    }
  if (!distrito) {
    if (tema === "gratis" && reglas.gratisDesde !== null)
      return {
        texto: `El envío es gratis desde ${soles(reglas.gratisDesde)} de compra, en casi todos los distritos. Dime el tuyo y lo que llevas, y te digo cuánto te falta.`,
        porque: [{ texto: `Lo dice porque en Reglas pusiste envío gratis desde ${soles(reglas.gratisDesde)}.`, cambiar: REGLAS() }],
      }
    if (tema === "gratis")
      return {
        texto: "Por ahora no tenemos envío gratis. Dime tu distrito y te digo cuánto cuesta el envío.",
        porque: [{ texto: "Lo dice porque en Reglas elegiste «No doy envío gratis».", cambiar: REGLAS() }],
      }
    return {
      texto: "¿En qué distrito recibes? Si quieres, mándame tu ubicación y te digo el precio.",
      porque: [{ texto: "No nombró un distrito de tu ciudad: sin él Sofi no sabe la zona." }],
    }
  }

  const c = cotizar(t, { u: distrito.u }, e)
  const z = c.zona
  const sobreDistrito = `${distrito.n} (UBIGEO ${distrito.u}) está en`
  if (!z) {
    const ofrece = [
      recojo.activo ? `recogerlo en ${recojo.direccion}` : null,
      agencia.activo ? `que te lo enviemos por agencia (${lista(agencia.agencias)})` : null,
    ].filter(Boolean) as string[]
    return {
      texto: ofrece.length
        ? `A ${distrito.n} no llegamos con reparto. Puedes ${ofrece.join(", o ")}.`
        : `A ${distrito.n} no llegamos con reparto. ${PERSONA}`,
      porque: [
        {
          texto: `Lo dice porque ${distrito.n} (UBIGEO ${distrito.u}) está en «No entrego ahí».`,
          cambiar: { rotulo: `Zona de ${distrito.n}`, ajuste: { tipo: "distrito", u: distrito.u } },
        },
        ...(ofrece.length ? [] : [{ texto: "El recojo y la agencia están apagados: no hay nada más que ofrecer." }]),
      ],
    }
  }

  const gratis = reglas.gratisDesde !== null && z.freeShipping
  const zonaRazon: Razon = {
    texto: `Lo dice porque ${sobreDistrito} la zona «${z.name}»: ${soles(z.priceCents)}, ${leadText(z).toLowerCase()}.`,
    cambiar: ZONA(z),
  }

  if (tema === "pago")
    return {
      texto: z.payOnDelivery
        ? `En ${distrito.n} sí puedes pagar al recibir.`
        : `En ${distrito.n} se paga antes de la entrega. Si quieres, te paso cómo pagar.`,
      porque: [
        {
          texto: `Lo dice porque en Reglas ${z.payOnDelivery ? "marcaste" : "no marcaste"} la zona «${z.name}» con pago al recibir, y ${sobreDistrito} esa zona.`,
          cambiar: REGLAS(),
        },
      ],
    }

  if (tema === "gratis") {
    const monto = montoDe(pregunta)
    if (reglas.gratisDesde === null)
      return {
        texto: `Por ahora no tenemos envío gratis: a ${distrito.n} cuesta ${soles(z.priceCents)}.`,
        porque: [{ texto: "Lo dice porque en Reglas elegiste «No doy envío gratis».", cambiar: REGLAS() }, zonaRazon],
      }
    if (!z.freeShipping)
      return {
        texto: `En ${distrito.n} el envío gratis no vale: cuesta ${soles(z.priceCents)}.`,
        porque: [
          { texto: `Lo dice porque en Reglas la zona «${z.name}» no cuenta para el envío gratis, y ${sobreDistrito} esa zona.`, cambiar: REGLAS() },
        ],
      }
    const regla: Razon = {
      texto: `Lo dice porque en Reglas pusiste envío gratis desde ${soles(reglas.gratisDesde)}, y la zona «${z.name}» cuenta.`,
      cambiar: REGLAS(),
    }
    if (monto === null)
      return {
        texto: `A ${distrito.n} el envío es gratis desde ${soles(reglas.gratisDesde)} de compra. Si me dices lo que llevas, te digo cuánto te falta.`,
        porque: [regla],
      }
    return {
      texto:
        monto >= reglas.gratisDesde
          ? `¡Ya es gratis! Con ${soles(monto)} el envío a ${distrito.n} no te cuesta.`
          : `Te faltan ${soles(reglas.gratisDesde - monto)} de productos para el envío gratis a ${distrito.n}. Hoy cuesta ${soles(z.priceCents)}.`,
      porque: [regla],
    }
  }

  if (tema === "cuando") {
    const f = z.slots
    return {
      texto: `A ${distrito.n} te llega ${cuandoText(z)}. ${f.length ? `Puedes elegir ${franjasText(f)}.` : "Sale sin hora fija."}`,
      porque: [
        {
          texto: `Lo dice porque ${sobreDistrito} la zona «${z.name}»: ${leadText(z).toLowerCase()}.`,
          cambiar: ZONA(z),
        },
        {
          texto: f.length
            ? `Las franjas ${franjasText(f)} son las que marcaste para esa zona.`
            : `La zona «${z.name}» no tiene franjas.`,
          cambiar: { rotulo: "Franjas de entrega", ajuste: { tipo: "franjas" } },
        },
      ],
    }
  }

  // precio: el precio, la zona y cuándo llega.
  const franja = z.slots.length ? `, ${franjasText(z.slots)}` : ""
  return {
    texto: `A ${distrito.n} te llega ${cuandoText(z)}${franja}, por ${soles(z.priceCents)}.${
      gratis ? ` Si tu compra pasa de ${soles(reglas.gratisDesde!)}, el envío es gratis.` : ""
    }`,
    porque: [
      zonaRazon,
      ...(gratis
        ? [{ texto: `Lo dice porque en Reglas pusiste envío gratis desde ${soles(reglas.gratisDesde!)}.`, cambiar: REGLAS() }]
        : []),
    ],
  }
}

/** Los distritos grandes: partirlos en cerca y lejos llega después. */
export const GRANDES = new Set(["150140", "150132", "150103", "150106", "150118", "040104", "040103", "040128"])
