/**
 * El mapa de Entregas con MapLibre: el fondo de OpenFreeMap (OpenStreetMap, sin clave ni cobro) y,
 * si no llega en 3 segundos, nuestro fondo propio, sin pedir nada a otro dominio.
 */
import {
  type GeoJSONSource,
  LngLatBounds,
  Map as MapLibre,
  Marker,
  type StyleSpecification,
} from "maplibre-gl"
import type { DistrictCollection, LineCollection } from "../delivery-settings/data"
import { ZONE_TONES } from "../lib/zones"
import { circle, FOCUS_COLOR, RING_EDGE, ringTop, SELECTED_COLOR } from "./geo"
import { OPENFREEMAP, onContextLost } from "./maplibre"
import { pinElement, probeElement } from "./markers"
import type { DeliveryOptions, DeliveryView, DistrictScene } from "./types"

const WAIT_MS = 3000

/** Las letras del fondo propio (Noto Sans, OFL), servidas por la app: solo el rango latino. */
function glyphs() {
  return `${location.origin}/map-glyphs/{fontstack}/{range}.pbf`
}
function servedGlyph(url: string): string {
  const m = /\/map-glyphs\/([^/]+)\/(\d+-\d+)\.pbf$/.exec(url)
  if (!m) return url
  const stack = decodeURIComponent(m[1]!).split(",")[0]!.trim().toLowerCase().replaceAll(" ", "-")
  return `${url.slice(0, m.index)}/map-glyphs/${stack}-0-255.pbf`
}

function ownStyle(background: LineCollection | null): StyleSpecification {
  return {
    version: 8,
    glyphs: glyphs(),
    sources: {
      background: {
        type: "geojson",
        data: (background ?? { type: "FeatureCollection", features: [] }) as never,
        attribution: "© OpenStreetMap",
      },
    },
    layers: [
      { id: "base-color", type: "background", paint: { "background-color": "#f5f4f0" } },
      {
        id: "base-rivers",
        type: "line",
        source: "background",
        filter: ["==", ["get", "k"], "river"],
        paint: { "line-color": "#a9cbe4", "line-width": 1.6 },
      },
      {
        id: "base-roads",
        type: "line",
        source: "background",
        filter: ["==", ["get", "k"], "road"],
        layout: { "line-cap": "round", "line-join": "round" },
        paint: {
          "line-color": "#ffffff",
          "line-opacity": 0.75,
          "line-width": [
            "interpolate",
            ["linear"],
            ["zoom"],
            9,
            ["match", ["get", "h"], "primary", 0.6, 1.1],
            14,
            ["match", ["get", "h"], "primary", 2.5, 4],
          ],
        },
      },
      {
        id: "base-coast",
        type: "line",
        source: "background",
        filter: ["==", ["get", "k"], "coast"],
        paint: { "line-color": "#7fb0d6", "line-width": 2 },
      },
    ],
  }
}

/** Rayas para «No entrego ahí»: no depende solo del color. */
function stripes() {
  const n = 8
  const data = new Uint8Array(n * n * 4)
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const on = (x + y) % n === 0 || (x + y) % n === 1
      data.set(on ? [100, 116, 139, 150] : [0, 0, 0, 0], (y * n + x) * 4)
    }
  return { width: n, height: n, data }
}

const empty = { type: "FeatureCollection" as const, features: [] }
const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches

/** Falla (y no deja nada puesto) si el equipo no puede armar el mapa. */
export function createDelivery(host: HTMLElement, o: DeliveryOptions): DeliveryView {
  const m = new MapLibre({
    container: host,
    style: OPENFREEMAP,
    transformRequest: (url) => ({ url: servedGlyph(url) }),
    center: o.center,
    zoom: 11,
    minZoom: 5,
    maxZoom: 16.5,
    keyboard: false,
    dragRotate: false,
    pitchWithRotate: false,
    touchPitch: false,
    cooperativeGestures: o.cooperative,
    attributionControl: { compact: true },
    locale: {
      "CooperativeGesturesHandler.WindowsHelpText": "Usa Ctrl y la rueda para acercar el mapa",
      "CooperativeGesturesHandler.MacHelpText": "Usa ⌘ y la rueda para acercar el mapa",
      "CooperativeGesturesHandler.MobileHelpText": "Usa dos dedos para mover el mapa",
      "AttributionControl.ToggleAttribution": "Ver de dónde son los datos",
    },
  })
  m.touchZoomRotate.disableRotation()
  const unwatch = onContextLost(m, o.onLost)
  let pinMark: Marker | null = null
  let probeMark: Marker | null = null
  let removed = false
  let fell = false
  let loaded = false
  const fall = () => {
    if (fell || loaded) return
    fell = true
    o.onOwn(false)
    void o
      .loadBackground()
      .catch(() => null)
      .then((background) => {
        if (removed) return
        o.onOwn(Boolean(background?.features.length))
        m.setStyle(ownStyle(background))
      })
  }
  const wait = window.setTimeout(fall, WAIT_MS)
  m.on("load", () => {
    loaded = true
    window.clearTimeout(wait)
  })
  // Solo cae por la red (el estilo, las teselas o las letras de OpenFreeMap que no llegan).
  m.on("error", (e) => {
    const err = (e as { error?: { status?: number; message?: string } }).error
    const source = (e as { sourceId?: string }).sourceId
    const network = err?.status !== undefined || /fetch|network|load/i.test(err?.message ?? "")
    if (network && !source?.startsWith("gz-")) fall()
  })
  m.on("style.load", () => {
    addLayers(m, o.districts)
    o.onReady()
  })
  // El lienzo de MapLibre no recibe el foco: lo recibe la caja, que maneja el teclado.
  m.getCanvas().tabIndex = -1
  const ro = new ResizeObserver(() => m.resize())
  ro.observe(host)
  m.on("click", (e) => {
    let code: string | null = null
    if (m.getLayer("gz-fill")) {
      const r = 6
      const f = m.queryRenderedFeatures(
        [
          [e.point.x - r, e.point.y - r],
          [e.point.x + r, e.point.y + r],
        ],
        { layers: ["gz-fill"] },
      )[0]
      code = (f?.properties?.u as string | undefined) ?? null
    }
    o.onTap([e.lngLat.lng, e.lngLat.lat], code)
  })
  m.on("mousemove", "gz-fill", () => {
    if (o.pickable()) m.getCanvas().style.cursor = "pointer"
  })
  m.on("mouseleave", "gz-fill", () => {
    m.getCanvas().style.cursor = ""
  })

  return {
    // Los distritos con su zona, la selección y el foco.
    paint({ districts, colors, selected, focus }: DistrictScene) {
      if (!m.getSource("gz-districts")) return
      ;(m.getSource("gz-districts") as GeoJSONSource).setData({
        type: "FeatureCollection",
        features: districts.features.map((f) => {
          const z = colors[f.properties.u]
          return {
            ...f,
            properties: { ...f.properties, z: z === undefined ? -2 : z === null ? -1 : z },
          }
        }),
      } as never)
      ;(m.getSource("gz-labels") as GeoJSONSource | undefined)?.setData(
        labelsOf(districts) as never,
      )
      m.setFilter("gz-selected", ["==", ["get", "u"], selected ?? ""])
      m.setFilter("gz-focus", ["==", ["get", "u"], focus ?? ""])
      m.setPaintProperty("gz-fill", "fill-opacity", [
        "case",
        [">=", ["coalesce", ["get", "z"], -2], 0],
        fell ? 0.85 : 0.6,
        ["==", ["coalesce", ["get", "z"], -2], -1],
        fell ? 0.5 : 0.25,
        fell ? 0.5 : 0.08,
      ])
    },
    // Los anillos (sin distritos).
    rings(rings, pin) {
      if (!m.getSource("gz-rings")) return
      const list = rings && pin ? [...rings].sort((a, b) => b.km - a.km) : []
      ;(m.getSource("gz-rings") as GeoJSONSource).setData({
        type: "FeatureCollection",
        features: list.map((a) => ({
          type: "Feature",
          properties: { z: a.index },
          geometry: { type: "Polygon", coordinates: [circle(pin!, a.km)] },
        })),
      } as never)
      ;(m.getSource("gz-ring-names") as GeoJSONSource).setData({
        type: "FeatureCollection",
        features: list.map((a) => ({
          type: "Feature",
          properties: { t: `${a.name} · ${a.km} km` },
          geometry: { type: "Point", coordinates: ringTop(pin!, a.km) },
        })),
      } as never)
      for (const id of ["gz-fill", "gz-stripes"])
        m.setLayoutProperty(id, "visibility", list.length ? "none" : "visible")
    },
    pin(point, draggable) {
      if (!point) {
        pinMark?.remove()
        pinMark = null
        return
      }
      if (!pinMark) {
        const mark = new Marker({ element: pinElement(), anchor: "bottom" })
        pinMark = mark.setLngLat(point).addTo(m)
        mark.on("dragend", () => {
          const ll = mark.getLngLat()
          o.onPinMoved([ll.lng, ll.lat])
        })
      }
      pinMark.setLngLat(point)
      pinMark.setDraggable(draggable)
      pinMark.getElement().style.cursor = draggable ? "grab" : ""
    },
    probe(point) {
      if (!point) {
        probeMark?.remove()
        probeMark = null
        return
      }
      probeMark ??= new Marker({ element: probeElement(), anchor: "bottom" })
        .setLngLat(point)
        .addTo(m)
      probeMark.setLngLat(point)
      m.easeTo({ center: point, zoom: Math.max(m.getZoom(), 12), duration: reduced() ? 0 : 600 })
    },
    frame(points) {
      const b = new LngLatBounds(points[0]!, points[0]!)
      for (const x of points) b.extend(x)
      m.fitBounds(b, { padding: 36, maxZoom: 14, duration: reduced() ? 0 : 700 })
    },
    zoom(step) {
      if (step > 0) m.zoomIn()
      else m.zoomOut()
    },
    center(point) {
      m.easeTo({ center: point, duration: 0 })
    },
    reveal(point) {
      if (!m.getBounds().contains(point)) m.easeTo({ center: point, duration: reduced() ? 0 : 300 })
    },
    destroy() {
      removed = true
      unwatch()
      window.clearTimeout(wait)
      ro.disconnect()
      m.remove()
    },
  }
}

/** Dónde va el nombre de cada distrito. */
function labelsOf(districts: DistrictCollection) {
  return {
    type: "FeatureCollection",
    features: districts.features.map((f) => ({
      type: "Feature",
      properties: { n: f.properties.n },
      geometry: { type: "Point", coordinates: f.properties.c },
    })),
  }
}

/** Las capas de gestorIA sobre el fondo que haya (se vuelven a poner si cambia el fondo). */
function addLayers(m: MapLibre, districts: DistrictCollection) {
  // En el fondo propio, los ríos, las avenidas y la costa van encima de los colores: orientan.
  const firstLabel = m.getLayer("base-rivers")
    ? "base-rivers"
    : m.getStyle().layers.find((l) => l.type === "symbol")?.id
  if (!m.hasImage("gz-stripes")) m.addImage("gz-stripes", stripes())
  m.addSource("gz-districts", {
    type: "geojson",
    data: districts as never,
    attribution:
      '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">Distritos © OpenStreetMap</a>',
  })
  m.addSource("gz-labels", { type: "geojson", data: labelsOf(districts) as never })
  m.addSource("gz-rings", { type: "geojson", data: empty })
  m.addSource("gz-ring-names", { type: "geojson", data: empty })
  // De la séptima zona en adelante, el último color, como en la leyenda (`zoneTone`).
  const color = [
    "match",
    ["min", ["coalesce", ["get", "z"], -2], ZONE_TONES.length - 1],
    ...ZONE_TONES.flatMap((c, i) => [i, c]),
    "#e5e7eb",
  ] as never
  m.addLayer(
    {
      id: "gz-fill",
      type: "fill",
      source: "gz-districts",
      paint: {
        "fill-color": color,
        "fill-opacity": 0.08,
        "fill-opacity-transition": { duration: reduced() ? 0 : 500 },
        "fill-color-transition": { duration: reduced() ? 0 : 500 },
      },
    },
    firstLabel,
  )
  m.addLayer(
    {
      id: "gz-stripes",
      type: "fill",
      source: "gz-districts",
      filter: ["==", ["coalesce", ["get", "z"], -2], -1],
      paint: { "fill-pattern": "gz-stripes" },
    },
    firstLabel,
  )
  m.addLayer({
    id: "gz-rings",
    type: "fill",
    source: "gz-rings",
    paint: { "fill-color": color, "fill-opacity": 0.5 },
  })
  m.addLayer({
    id: "gz-rings-borde",
    type: "line",
    source: "gz-rings",
    paint: { "line-color": RING_EDGE, "line-width": 1.2, "line-dasharray": [2, 2] },
  })
  m.addLayer({
    id: "gz-outline",
    type: "line",
    source: "gz-districts",
    paint: {
      "line-color": ["case", [">=", ["coalesce", ["get", "z"], -2], 0], "#ffffff", "#7c8696"],
      "line-width": ["interpolate", ["linear"], ["zoom"], 9, 0.6, 13, 1.6],
      "line-opacity": 0.9,
    },
  })
  m.addLayer({
    id: "gz-selected",
    type: "line",
    source: "gz-districts",
    filter: ["==", ["get", "u"], ""],
    paint: { "line-color": SELECTED_COLOR, "line-width": 3.5 },
  })
  m.addLayer({
    id: "gz-focus",
    type: "line",
    source: "gz-districts",
    filter: ["==", ["get", "u"], ""],
    paint: { "line-color": FOCUS_COLOR, "line-width": 3, "line-dasharray": [1.5, 1] },
  })
  m.addLayer({
    id: "gz-names",
    type: "symbol",
    source: "gz-labels",
    layout: {
      "text-field": ["get", "n"],
      "text-font": ["Noto Sans Bold"],
      "text-size": ["interpolate", ["linear"], ["zoom"], 9, 9.5, 13, 13],
      "text-max-width": 7,
      "text-padding": 3,
    },
    paint: {
      "text-color": "#1f2937",
      "text-halo-color": "rgba(255,255,255,0.92)",
      "text-halo-width": 1.6,
    },
  })
  m.addLayer({
    id: "gz-ring-names",
    type: "symbol",
    source: "gz-ring-names",
    layout: {
      "text-field": ["get", "t"],
      "text-font": ["Noto Sans Bold"],
      "text-size": 12,
      "text-allow-overlap": true,
    },
    paint: { "text-color": RING_EDGE, "text-halo-color": "#fff", "text-halo-width": 2 },
  })
}
