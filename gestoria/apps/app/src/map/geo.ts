/**
 * Las cuentas del mapa que no dependen del motor que lo dibuja: los anillos, el distrito vecino con
 * el teclado, cómo se pinta cada distrito y qué nombres caben.
 */
import type { DistrictCollection } from "../delivery-settings/data"
import { type LngLat, ZONE_TONES } from "../lib/zones"

/** El aviso del mapa propio habla de distritos: solo sale si ya hay alguno dibujado. */
export const hasDistricts = (d: DistrictCollection) => d.features.length > 0

export const LIMA: LngLat = [-77.03, -12.06]
export const FOCUS_COLOR = "#c2410c"
export const SELECTED_COLOR = "#0f172a"
export const RING_EDGE = "#1e3a8a"
const NO_ZONE = "#e5e7eb"

/** Un círculo de `km` alrededor de un punto, para los anillos. */
export function circle(center: LngLat, km: number, steps = 64): LngLat[] {
  const lat = center[1] * (Math.PI / 180)
  const out: LngLat[] = []
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * 2 * Math.PI
    out.push([
      center[0] + (km / (111.32 * Math.cos(lat))) * Math.cos(a),
      center[1] + (km / 110.57) * Math.sin(a),
    ])
  }
  return out
}

/** Dónde va el nombre de un anillo: arriba, sobre su borde. */
export const ringTop = (center: LngLat, km: number): LngLat => [center[0], center[1] + km / 110.57]

/** El color de una zona; de la séptima en adelante, el último, como en la leyenda (`zoneTone`). */
export const toneOf = (zone: number) =>
  zone < 0 ? NO_ZONE : (ZONE_TONES[Math.min(zone, ZONE_TONES.length - 1)] ?? NO_ZONE)

/**
 * Cómo se pinta un distrito sobre nuestro fondo propio. `zone`: su posición en la lista; `null`, no
 * entrega ahí (rayado); `undefined`, sin pintar.
 */
export function districtFill(zone: number | null | undefined) {
  if (zone === null) return { color: NO_ZONE, opacity: 0.5, striped: true }
  if (zone === undefined) return { color: NO_ZONE, opacity: 0.5, striped: false }
  return { color: toneOf(zone), opacity: 0.85, striped: false }
}

/** El distrito vecino en una dirección, por el punto donde va su nombre. */
export function neighbour(
  districts: DistrictCollection,
  from: string | null,
  dir: [number, number],
  colors: Record<string, number | null>,
): string | null {
  const list = districts.features.filter(
    (f) => f.properties.u in colors || Object.keys(colors).length === 0,
  )
  const a = list.find((f) => f.properties.u === from) ?? list[0]
  if (!a) return null
  if (!from) return a.properties.u
  const cos = Math.cos((a.properties.c[1] * Math.PI) / 180)
  let best: string | null = null
  let score = Infinity
  for (const f of list) {
    if (f === a) continue
    const dx = (f.properties.c[0] - a.properties.c[0]) * cos
    const dy = f.properties.c[1] - a.properties.c[1]
    const d = Math.hypot(dx, dy)
    const along = (dx * dir[0] + dy * dir[1]) / d
    if (along < 0.35) continue
    const s = d * (2 - along)
    if (s < score) {
      score = s
      best = f.properties.u
    }
  }
  return best
}

export interface NameBox {
  code: string
  /** El centro del nombre, en píxeles de la pantalla. */
  x: number
  y: number
  width: number
  height: number
}

/** Qué nombres se ven sin pisarse: por orden, el primero que llega se queda con su lugar. */
export function namesThatFit(boxes: NameBox[]): Set<string> {
  const placed: NameBox[] = []
  for (const box of boxes) {
    const clash = placed.some(
      (other) =>
        Math.abs(box.x - other.x) * 2 < box.width + other.width &&
        Math.abs(box.y - other.y) * 2 < box.height + other.height,
    )
    if (!clash) placed.push(box)
  }
  return new Set(placed.map((box) => box.code))
}
