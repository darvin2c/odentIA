/**
 * Lo común de Leaflet, el mapa de los equipos sin WebGL2: no pide teselas a nadie, dibuja nuestro
 * fondo propio (los distritos, la costa, los ríos y las avenidas que da nuestro servidor).
 */
import "leaflet/dist/leaflet.css"
import L from "leaflet"
import type { DistrictCollection, DistrictFeature, LineCollection } from "../delivery-settings/data"
import type { LngLat } from "../lib/zones"
import { namesThatFit } from "./geo"

export { L }

export const ll = (p: LngLat): [number, number] => [p[1], p[0]]
export const lngLat = (p: L.LatLng): LngLat => [p.lng, p.lat]
export const outlineOf = (f: DistrictFeature) =>
  f.geometry.coordinates.map((polygon) => polygon.map((ring) => ring.map(ll)))
export const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches

/** De abajo arriba: los colores, las avenidas (que orientan), las líneas y los nombres. */
const PANES = { fill: 401, base: 402, rings: 403, lines: 404, names: 450 } as const
type Pane = keyof typeof PANES

export function createMap(host: HTMLElement, options: L.MapOptions) {
  const still = reduced()
  const map = L.map(host, {
    zoomControl: false,
    attributionControl: false,
    zoomSnap: 0.25,
    minZoom: 6,
    maxZoom: 17.5,
    zoomAnimation: !still,
    fadeAnimation: !still,
    markerZoomAnimation: !still,
    ...options,
  })
  host.style.background = "#f5f4f0"
  host.style.fontFamily = "inherit"
  // Las capas de Leaflet van muy arriba: encerradas, no tapan los avisos ni la leyenda.
  host.style.isolation = "isolate"
  const panes = {} as Record<Pane, string>
  for (const [name, z] of Object.entries(PANES) as [Pane, number][]) {
    const pane = map.createPane(`gz-${name}`)
    pane.style.zIndex = String(z)
    // El lienzo de las avenidas y los nombres no se quedan con el toque: es del distrito.
    if (name === "base" || name === "names") pane.style.pointerEvents = "none"
    panes[name] = `gz-${name}`
  }
  L.control
    .attribution({ prefix: false })
    .addAttribution(
      '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">© OpenStreetMap</a>',
    )
    .addTo(map)
  const resize = new ResizeObserver(() => map.invalidateSize())
  resize.observe(host)
  return {
    map,
    panes,
    destroy() {
      resize.disconnect()
      map.stop()
      map.remove()
    },
  }
}

const ROAD_WIDTH = { primary: [0.6, 2.5], other: [1.1, 4] } as const

/** Las avenidas, los ríos y la costa de nuestro fondo propio. */
export function createBackground(map: L.Map, pane: string) {
  const renderer = L.canvas({ pane })
  const group = L.layerGroup().addTo(map)
  let roads: { line: L.Polyline; kind: keyof typeof ROAD_WIDTH }[] = []
  // Anchas según el acercamiento, como en el fondo propio de MapLibre (que cuenta un nivel menos).
  const widths = () => {
    const t = Math.min(Math.max((map.getZoom() - 10) / 5, 0), 1)
    for (const { line, kind } of roads) {
      const [from, to] = ROAD_WIDTH[kind]
      line.setStyle({ weight: from + (to - from) * t })
    }
  }
  map.on("zoomend", widths)
  return (lines: LineCollection | null) => {
    group.clearLayers()
    const found = {
      river: [] as [number, number][][],
      primary: [] as [number, number][][],
      other: [] as [number, number][][],
      coast: [] as [number, number][][],
    }
    for (const raw of lines?.features ?? []) {
      const { properties, geometry } = raw as {
        properties: { k: string; h: string | null }
        geometry: { type: string; coordinates: unknown }
      }
      const parts =
        geometry.type === "LineString"
          ? [geometry.coordinates as LngLat[]]
          : geometry.type === "MultiLineString"
            ? (geometry.coordinates as LngLat[][])
            : []
      const kind =
        properties.k === "road"
          ? properties.h === "primary"
            ? "primary"
            : "other"
          : properties.k === "river" || properties.k === "coast"
            ? properties.k
            : null
      if (kind) for (const part of parts) found[kind].push(part.map(ll))
    }
    const draw = (points: [number, number][][], style: L.PolylineOptions) =>
      L.polyline(points, { ...style, renderer, interactive: false }).addTo(group)
    draw(found.river, { color: "#a9cbe4", weight: 1.6, opacity: 1 })
    roads = (["other", "primary"] as const).map((kind) => ({
      kind,
      line: draw(found[kind], { color: "#ffffff", opacity: 0.75 }),
    }))
    draw(found.coast, { color: "#7fb0d6", weight: 2, opacity: 1 })
    widths()
  }
}

const NAME_STYLE =
  "position:absolute;transform:translate(-50%,-50%);white-space:nowrap;font-weight:700;font-size:11px;color:#1f2937;text-shadow:0 0 2px #fff,0 0 2px #fff,0 0 3px #fff"

/** El nombre de cada distrito, sin pisarse: Leaflet no lo cuida solo. */
export function createNames(map: L.Map, pane: string) {
  const group = L.layerGroup().addTo(map)
  let list: { code: string; name: string; at: LngLat; text: HTMLElement }[] = []
  let first: (string | null)[] = []
  // Otros nombres que ya están puestos (los de los anillos): tienen su lugar antes.
  let taken: { name: string; at: LngLat }[] = []
  const place = () => {
    // Primero los que se están mirando.
    const ordered = [...list].sort(
      (a, b) => Number(first.includes(b.code)) - Number(first.includes(a.code)),
    )
    const box = (code: string, name: string, point: LngLat) => {
      const at = map.latLngToContainerPoint(ll(point))
      return { code, x: at.x, y: at.y, width: name.length * 6.5 + 6, height: 15 }
    }
    const shown = namesThatFit([
      ...taken.map((n, i) => box(`taken-${i}`, n.name, n.at)),
      ...ordered.map((n) => box(n.code, n.name, n.at)),
    ])
    for (const n of list) n.text.style.visibility = shown.has(n.code) ? "" : "hidden"
  }
  map.on("zoomend resize", place)
  return {
    set(districts: DistrictCollection) {
      group.clearLayers()
      list = districts.features.map((f) => {
        const text = document.createElement("span")
        text.textContent = f.properties.n
        text.style.cssText = NAME_STYLE
        text.setAttribute("aria-hidden", "true")
        L.marker(ll(f.properties.c), {
          pane,
          interactive: false,
          keyboard: false,
          icon: L.divIcon({ html: text, className: "", iconSize: [0, 0] }),
        }).addTo(group)
        return { code: f.properties.u, name: f.properties.n, at: f.properties.c, text }
      })
      place()
    },
    keepClear(others: { name: string; at: LngLat }[]) {
      taken = others
      place()
    },
    first(codes: (string | null)[]) {
      first = codes
      place()
    },
  }
}

/** Qué provincias hay dibujadas: si cambian, cambia el fondo. */
export const provincesIn = (districts: DistrictCollection) =>
  [...new Set(districts.features.map((f) => f.properties.u.slice(0, 4)))].join(",")
