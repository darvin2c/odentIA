import { existsSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

/**
 * Los distritos del Perú en el mapa (lienzo «Entregas con un mapa real», decisiones 1 y 7): las
 * formas de OpenStreetMap con su UBIGEO del INEI, guardadas por provincia en `geo/peru/` (las arma
 * `armar-peru.ts`). Son iguales para todas las tiendas y cambian solo al volver a bajarlas: van con
 * el código, no en la base. El distrito de un punto se calcula aquí, en el servidor (punto en el
 * polígono), nunca con un servicio de afuera.
 *
 * Una provincia sin todas sus formas (le falta un distrito del INEI) no lleva ninguna: sus tiendas
 * arman sus zonas por distancia (anillos de km). Lo decide gestorIA, no la tienda.
 */

export type LngLat = [number, number]

export interface Province {
  code: string
  name: string
  department: string
  /** La plaza de su distrito capital, de OpenStreetMap. */
  capital: LngLat | null
  bbox: [number, number, number, number] | null
  districts: number
  /** Si cada distrito del INEI tiene su forma: si no, la provincia va por distancia. */
  shapes: boolean
}

export interface DistrictFeature {
  type: "Feature"
  /** u: UBIGEO del INEI · n: nombre · c: dónde va su nombre · k: su capital (admin_centre). */
  properties: { u: string; n: string; c: LngLat; k: LngLat }
  geometry: { type: "MultiPolygon"; coordinates: LngLat[][][] }
}

export interface ProvinceShapes {
  type: "FeatureCollection"
  attribution: string
  version: string
  features: DistrictFeature[]
}

interface GeoIndex {
  version: string
  attribution: string
  provinces: Province[]
  /** Todos los distritos del INEI, con el nombre que se muestra y su capital si tiene forma. */
  districts: { u: string; n: string; k?: LngLat }[]
}

const DIR = join(dirname(fileURLToPath(import.meta.url)), "../../geo/peru")

let index: GeoIndex | null = null
let provinceByCode: Map<string, Province> | null = null
let nameByCode: Map<string, string> | null = null

function loaded(): GeoIndex {
  if (!index) {
    index = JSON.parse(readFileSync(join(DIR, "index.json"), "utf8")) as GeoIndex
    provinceByCode = new Map(index.provinces.map((p) => [p.code, p]))
    nameByCode = new Map(index.districts.map((d) => [d.u, d.n]))
  }
  return index
}

/** La versión de los datos (la fecha en que se bajaron): va en la dirección para la caché. */
export const geoVersion = () => loaded().version
export const geoAttribution = () => loaded().attribution
export const provinces = () => loaded().provinces
export function provinceOf(code: string): Province | null {
  loaded()
  return provinceByCode!.get(code.slice(0, 4)) ?? null
}
/** Todos los distritos del INEI (para entender el que nombra una clienta de otra ciudad). */
export const allDistricts = () => loaded().districts

let peru: { code: string; name: string; province: string; capital: LngLat | null }[] | null = null

/**
 * Todos los distritos del Perú para elegir desde dónde despacha una tienda que todavía no puso su
 * punto, con su provincia (hay varios «Miraflores») y su plaza si su provincia tiene formas; si no,
 * la capital de su provincia.
 */
export function peruDistricts() {
  peru ??= allDistricts().map((d) => {
    const province = provinceOf(d.u)
    return {
      code: d.u,
      name: d.n,
      province: province?.name ?? "",
      capital: d.k ?? province?.capital ?? null,
    }
  })
  return { districts: peru }
}

/** Si es un distrito de la lista del INEI. */
export function isDistrictCode(code: string): boolean {
  loaded()
  return nameByCode!.has(code)
}

/** El nombre de un distrito, o el código si no se conoce. */
export function districtNameOf(code: string): string {
  loaded()
  return nameByCode!.get(code) ?? code
}

const shapesCache = new Map<string, ProvinceShapes | null>()

/** Las formas de los distritos de una provincia, o null si va por distancia. */
export function provinceShapes(code: string): ProvinceShapes | null {
  if (!shapesCache.has(code)) {
    const file = join(DIR, `${code}.json`)
    const province = provinceOf(code)
    shapesCache.set(
      code,
      province?.shapes && /^\d{4}$/.test(code) && existsSync(file)
        ? (JSON.parse(readFileSync(file, "utf8")) as ProvinceShapes)
        : null,
    )
  }
  return shapesCache.get(code) ?? null
}

/** El archivo de una provincia tal cual (para el navegador): las formas o el fondo propio. */
export function provinceFile(code: string, part: "districts" | "background"): string | null {
  if (!/^\d{4}$/.test(code) || !provinceOf(code)) return null
  const file = join(DIR, part === "districts" ? `${code}.json` : `${code}-background.json`)
  if (part === "districts" && !provinceOf(code)?.shapes) return null
  return existsSync(file) ? readFileSync(file, "utf8") : null
}

/** La forma de un distrito, si su provincia tiene formas. */
export function districtFeature(code: string): DistrictFeature | null {
  return provinceShapes(code.slice(0, 4))?.features.find((f) => f.properties.u === code) ?? null
}

/** Distancia en km entre dos puntos (haversine). */
export function kmBetween(a: LngLat, b: LngLat): number {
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

/** Si un punto está dentro de un distrito (en alguno de sus polígonos, fuera de sus huecos). */
export function contains(feature: DistrictFeature, p: LngLat): boolean {
  return feature.geometry.coordinates.some(
    (poly) => inRing(p, poly[0]!) && !poly.slice(1).some((hole) => inRing(p, hole)),
  )
}

const inBox = (p: LngLat, b: [number, number, number, number] | null) =>
  b !== null && p[0] >= b[0] && p[0] <= b[2] && p[1] >= b[1] && p[1] <= b[3]

/** Si es un punto de verdad (latitud y longitud posibles). */
export function isPoint(p: unknown): p is LngLat {
  return (
    Array.isArray(p) &&
    p.length === 2 &&
    typeof p[0] === "number" &&
    typeof p[1] === "number" &&
    Number.isFinite(p[0]) &&
    Number.isFinite(p[1]) &&
    Math.abs(p[0]) <= 180 &&
    Math.abs(p[1]) <= 90
  )
}

/**
 * El distrito de un punto: el polígono que lo contiene, entre las provincias que tienen formas.
 * Null si cae fuera de todas (el mar, otro país o una provincia que va por distancia).
 */
export function districtAt(p: LngLat): DistrictFeature | null {
  for (const province of provinces()) {
    if (!province.shapes || !inBox(p, province.bbox)) continue
    const found = provinceShapes(province.code)?.features.find((f) => contains(f, p))
    if (found) return found
  }
  return null
}

/** La provincia de un punto, también la de una que va por distancia (la más cercana por su capital). */
export function provinceAt(p: LngLat): Province | null {
  const district = districtAt(p)
  if (district) return provinceOf(district.properties.u)
  let best: Province | null = null
  let bestKm = Infinity
  for (const province of provinces()) {
    if (!province.capital) continue
    const km = kmBetween(p, province.capital)
    if (km < bestKm) {
      bestKm = km
      best = province
    }
  }
  // Más lejos de 60 km de toda capital de provincia: no es una ciudad del Perú que conozcamos.
  return bestKm <= 60 ? best : null
}

/** Hasta dónde llega la zona más lejos que se propone. */
export const CITY_KM = 30

export interface CityArea {
  /** La provincia del punto. */
  home: Province | null
  /**
   * Las provincias de su ciudad: la suya y las de capital a menos de 30 km, con formas. Con anillos,
   * solo la suya (sin formas): sus distritos se entienden por su nombre, pero no se dibujan.
   */
  provinces: Province[]
  /** Sin formas que usar: las zonas van por distancia (anillos de km). */
  rings: boolean
}

/**
 * La ciudad de la tienda, para el mapa, la propuesta y lo que entiende Sofi: la provincia del punto
 * y las de capital a menos de 30 km (así Lima y el Callao van juntas, como Chiclayo y Lambayeque).
 * Si la provincia del punto no tiene formas, o el punto no está en el Perú, va por distancia.
 */
export function cityArea(p: LngLat): CityArea {
  const home = provinceAt(p)
  if (!home?.shapes) return { home, provinces: home ? [home] : [], rings: true }
  const near = provinces().filter(
    (province) =>
      province.code !== home.code &&
      province.shapes &&
      province.capital &&
      kmBetween(p, province.capital) <= CITY_KM,
  )
  return { home, provinces: [home, ...near], rings: false }
}

/** Los distritos de la ciudad, con su forma. */
export function areaDistricts(area: CityArea): DistrictFeature[] {
  return area.provinces.flatMap((province) => provinceShapes(province.code)?.features ?? [])
}

function segmentKm(p: LngLat, a: LngLat, b: LngLat): number {
  // En una ciudad basta una proyección plana alrededor del punto.
  const kx = 111.32 * Math.cos((p[1] * Math.PI) / 180)
  const ky = 110.57
  const [x, y] = [(p[0] - a[0]) * kx, (p[1] - a[1]) * ky]
  const [dx, dy] = [(b[0] - a[0]) * kx, (b[1] - a[1]) * ky]
  const len = dx * dx + dy * dy
  const t = len ? Math.max(0, Math.min(1, (x * dx + y * dy) / len)) : 0
  return Math.hypot(x - t * dx, y - t * dy)
}

/** Lo que falta para salir del distrito por su borde más cercano, en km. */
export function kmToBorder(feature: DistrictFeature, p: LngLat): number {
  let best = Infinity
  for (const poly of feature.geometry.coordinates)
    for (const ring of poly)
      for (let i = 0; i < ring.length - 1; i++)
        best = Math.min(best, segmentKm(p, ring[i]!, ring[i + 1]!))
  return best
}

/**
 * Si el punto queda cerca del límite con otro distrito (a menos de `km`), ese otro: los límites
 * son referenciales (Ley 27795) y la pantalla lo dice para que la persona lo corrija si hace falta.
 */
export function nearOtherDistrict(
  p: LngLat,
  inside: DistrictFeature,
  km = 0.3,
): DistrictFeature | null {
  if (kmToBorder(inside, p) > km) return null
  const province = provinceOf(inside.properties.u)
  const others = [
    province,
    ...provinces().filter((x) => x.shapes && x.code !== province?.code && inBox(p, x.bbox)),
  ]
    .filter((x): x is Province => Boolean(x?.shapes))
    .flatMap((x) => provinceShapes(x.code)?.features ?? [])
    .filter((f) => f.properties.u !== inside.properties.u)
  let best: DistrictFeature | null = null
  let bestKm = km
  for (const f of others) {
    const d = kmToBorder(f, p)
    if (d <= bestKm) {
      bestKm = d
      best = f
    }
  }
  return best
}
