import "maplibre-gl/dist/maplibre-gl.css"
import { cn } from "@odentia/ui"
import {
  type GeoJSONSource,
  LngLatBounds,
  Map as MapLibre,
  Marker,
  type StyleSpecification,
  setWorkerUrl,
} from "maplibre-gl"
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url"
import { type ReactNode, useEffect, useId, useRef, useState } from "react"
import { type LngLat, ZONE_TONES } from "../lib/zones"
import type { DistrictCollection, LineCollection } from "./data"

setWorkerUrl(workerUrl)

/**
 * El mapa de Entregas (lienzo «Entregas con un mapa real», decisiones 1, 9 y 13): el fondo de
 * OpenFreeMap (OpenStreetMap, sin clave ni cobro) y, encima, los distritos de la ciudad de la tienda
 * pintados por zona. Si el fondo no llega en 3 segundos, queda nuestro fondo propio: los distritos,
 * la costa y las avenidas principales, sin pedir nada a otro dominio. Con el teclado: Tab llega al
 * mapa, las flechas van de un distrito al vecino y Enter lo elige. Tocar el mapa nunca es la única
 * forma: la lista hace lo mismo. Va en su propio pedazo: se baja solo al abrir Entregas.
 */

const OPENFREEMAP = "https://tiles.openfreemap.org/styles/positron"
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

export interface Ring {
  km: number
  index: number
  name: string
}

export interface MapProps {
  districts: DistrictCollection
  /** El fondo propio, que se pide solo si no llega el de OpenFreeMap. */
  loadBackground: () => Promise<LineCollection | null>
  /** UBIGEO → índice de la zona; `null`: no entrega ahí. Sin la clave: sin pintar. */
  colors: Record<string, number | null>
  pin: LngLat | null
  /** Con esto, tocar el mapa o arrastrar el punto lo mueve (y las flechas, con el teclado). */
  onPin?: (p: LngLat) => void
  probe?: LngLat | null
  selected?: string | null
  onDistrict?: (code: string) => void
  rings?: Ring[] | null
  /** Puntos que tienen que verse; cambia la vista cuando cambia la lista. */
  frame?: LngLat[] | null
  label: string
  /** Lo que se anuncia al llegar a un distrito con el teclado. */
  describe?: (code: string) => string
  /** «cooperativos»: con un dedo se mueve la página, con dos el mapa. */
  gestures?: "cooperative" | "free"
  className?: string
  children?: ReactNode
}

const empty = { type: "FeatureCollection" as const, features: [] }
const reduced = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches

export default function DeliveryMap(p: MapProps) {
  const canvas = useRef<HTMLDivElement>(null)
  const map = useRef<MapLibre | null>(null)
  const pinMark = useRef<Marker | null>(null)
  const probeMark = useRef<Marker | null>(null)
  const last = useRef(p)
  last.current = p
  const [version, setVersion] = useState(0)
  const [own, setOwn] = useState(false)
  // Las avenidas se prometen solo si esta ciudad tiene su fondo propio.
  const [roads, setRoads] = useState(false)
  const [focus, setFocus] = useState<string | null>(null)
  const [announce, setAnnounce] = useState("")
  const help = useId()

  // Se arma una vez; si el fondo no llega, se cambia por el propio.
  useEffect(() => {
    const el = canvas.current
    if (!el) return
    const first = last.current.districts.features[0]
    const start = last.current.pin ?? first?.properties.k ?? [-77.03, -12.06]
    const m = new MapLibre({
      container: el,
      style: OPENFREEMAP,
      transformRequest: (url) => ({ url: servedGlyph(url) }),
      center: start,
      zoom: 11,
      minZoom: 5,
      maxZoom: 16.5,
      keyboard: false,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      cooperativeGestures: last.current.gestures !== "free",
      attributionControl: { compact: true },
      locale: {
        "CooperativeGesturesHandler.WindowsHelpText": "Usa Ctrl y la rueda para acercar el mapa",
        "CooperativeGesturesHandler.MacHelpText": "Usa ⌘ y la rueda para acercar el mapa",
        "CooperativeGesturesHandler.MobileHelpText": "Usa dos dedos para mover el mapa",
        "AttributionControl.ToggleAttribution": "Ver de dónde son los datos",
      },
    })
    m.touchZoomRotate.disableRotation()
    map.current = m
    let fell = false
    let loaded = false
    const fall = () => {
      if (fell || loaded) return
      fell = true
      setOwn(true)
      void last.current
        .loadBackground()
        .catch(() => null)
        .then((background) => {
          setRoads(Boolean(background?.features.length))
          if (map.current === m) m.setStyle(ownStyle(background))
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
      addLayers(m, last.current.districts)
      setVersion((v) => v + 1)
    })
    // El lienzo de MapLibre no recibe el foco: lo recibe la caja, que maneja el teclado.
    m.getCanvas().tabIndex = -1
    const ro = new ResizeObserver(() => m.resize())
    ro.observe(el)
    m.on("click", (e) => {
      const q = last.current
      if (q.onPin) {
        q.onPin([e.lngLat.lng, e.lngLat.lat])
        return
      }
      if (!q.onDistrict || !m.getLayer("gz-fill")) return
      const r = 6
      const f = m.queryRenderedFeatures(
        [
          [e.point.x - r, e.point.y - r],
          [e.point.x + r, e.point.y + r],
        ],
        { layers: ["gz-fill"] },
      )[0]
      const code = f?.properties?.u as string | undefined
      if (code) {
        setFocus(code)
        q.onDistrict(code)
      }
    })
    m.on("mousemove", "gz-fill", () => {
      if (last.current.onDistrict || last.current.onPin) m.getCanvas().style.cursor = "pointer"
    })
    m.on("mouseleave", "gz-fill", () => {
      m.getCanvas().style.cursor = ""
    })
    return () => {
      window.clearTimeout(wait)
      ro.disconnect()
      pinMark.current = null
      probeMark.current = null
      m.remove()
      map.current = null
    }
  }, [])

  // Los distritos con su zona, la selección y el foco.
  useEffect(() => {
    const m = map.current
    if (!m || !version || !m.getSource("gz-districts")) return
    ;(m.getSource("gz-districts") as GeoJSONSource).setData({
      type: "FeatureCollection",
      features: p.districts.features.map((f) => {
        const z = p.colors[f.properties.u]
        return {
          ...f,
          properties: { ...f.properties, z: z === undefined ? -2 : z === null ? -1 : z },
        }
      }),
    } as never)
    ;(m.getSource("gz-labels") as GeoJSONSource | undefined)?.setData(
      labelsOf(p.districts) as never,
    )
    m.setFilter("gz-selected", ["==", ["get", "u"], p.selected ?? ""])
    m.setFilter("gz-focus", ["==", ["get", "u"], focus ?? ""])
    m.setPaintProperty("gz-fill", "fill-opacity", [
      "case",
      [">=", ["coalesce", ["get", "z"], -2], 0],
      own ? 0.85 : 0.6,
      ["==", ["coalesce", ["get", "z"], -2], -1],
      own ? 0.5 : 0.25,
      own ? 0.5 : 0.08,
    ])
  }, [version, p.colors, p.selected, focus, own, p.districts])

  // Los anillos (sin distritos).
  useEffect(() => {
    const m = map.current
    if (!m || !version || !m.getSource("gz-rings")) return
    const list = p.rings && p.pin ? [...p.rings].sort((a, b) => b.km - a.km) : []
    ;(m.getSource("gz-rings") as GeoJSONSource).setData({
      type: "FeatureCollection",
      features: list.map((a) => ({
        type: "Feature",
        properties: { z: a.index },
        geometry: { type: "Polygon", coordinates: [circle(p.pin!, a.km)] },
      })),
    } as never)
    ;(m.getSource("gz-ring-names") as GeoJSONSource).setData({
      type: "FeatureCollection",
      features: list.map((a) => ({
        type: "Feature",
        properties: { t: `${a.name} · ${a.km} km` },
        geometry: { type: "Point", coordinates: [p.pin![0], p.pin![1] + a.km / 110.57] },
      })),
    } as never)
    for (const id of ["gz-fill", "gz-stripes"])
      m.setLayoutProperty(id, "visibility", list.length ? "none" : "visible")
  }, [version, p.rings, p.pin])

  // El punto de despacho.
  useEffect(() => {
    const m = map.current
    if (!m) return
    if (!p.pin) {
      pinMark.current?.remove()
      pinMark.current = null
      return
    }
    if (!pinMark.current) {
      const el = document.createElement("div")
      el.setAttribute("aria-hidden", "true")
      el.innerHTML =
        '<svg viewBox="0 0 32 40" width="32" height="40"><path d="M16 39s13-12.4 13-23A13 13 0 0 0 3 16c0 10.6 13 23 13 23z" fill="var(--primary)" stroke="#fff" stroke-width="2"/><path d="M10 14h12v9H10zM9 14l2-4h10l2 4" fill="none" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg>'
      pinMark.current = new Marker({ element: el, anchor: "bottom" }).setLngLat(p.pin).addTo(m)
      pinMark.current.on("dragend", () => {
        const ll = pinMark.current?.getLngLat()
        if (ll) last.current.onPin?.([ll.lng, ll.lat])
      })
    }
    pinMark.current.setLngLat(p.pin)
    pinMark.current.setDraggable(Boolean(p.onPin))
    pinMark.current.getElement().style.cursor = p.onPin ? "grab" : ""
  }, [p.pin, p.onPin])

  // El punto de «Probar una dirección».
  useEffect(() => {
    const m = map.current
    if (!m) return
    if (!p.probe) {
      probeMark.current?.remove()
      probeMark.current = null
      return
    }
    if (!probeMark.current) {
      const el = document.createElement("div")
      el.setAttribute("aria-hidden", "true")
      el.innerHTML =
        '<svg viewBox="0 0 28 36" width="28" height="36"><path d="M14 35s11-10.6 11-20A11 11 0 0 0 3 15c0 9.4 11 20 11 20z" fill="#111827" stroke="#fff" stroke-width="2"/><circle cx="14" cy="14" r="4" fill="#fff"/></svg>'
      probeMark.current = new Marker({ element: el, anchor: "bottom" }).setLngLat(p.probe).addTo(m)
    }
    probeMark.current.setLngLat(p.probe)
    m.easeTo({ center: p.probe, zoom: Math.max(m.getZoom(), 12), duration: reduced() ? 0 : 600 })
  }, [p.probe])

  // Lo que tiene que verse.
  const key = JSON.stringify(p.frame ?? null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: cambia la vista solo si cambia la lista
  useEffect(() => {
    const m = map.current
    const points = last.current.frame
    if (!m || !version || !points?.length) return
    const b = new LngLatBounds(points[0]!, points[0]!)
    for (const x of points) b.extend(x)
    m.fitBounds(b, { padding: 36, maxZoom: 14, duration: reduced() ? 0 : 700 })
  }, [key, version])

  // El teclado: flechas al distrito vecino; con el punto, lo mueven. Enter elige.
  function onKey(e: React.KeyboardEvent) {
    const m = map.current
    if (!m) return
    if (e.key === "+" || e.key === "=") {
      m.zoomIn()
      e.preventDefault()
      return
    }
    if (e.key === "-") {
      m.zoomOut()
      e.preventDefault()
      return
    }
    const dir = (
      { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] } as Record<
        string,
        [number, number]
      >
    )[e.key]
    if (p.onPin && p.pin && dir) {
      e.preventDefault()
      const step = 0.0025
      const next: LngLat = [p.pin[0] + dir[0] * step, p.pin[1] + dir[1] * step]
      p.onPin(next)
      m.easeTo({ center: next, duration: 0 })
      return
    }
    if (!p.onDistrict) return
    if (dir) {
      e.preventDefault()
      const next = neighbour(p.districts, focus, dir, p.colors)
      if (next) {
        setFocus(next)
        const f = p.districts.features.find((x) => x.properties.u === next)
        if (f && !m.getBounds().contains(f.properties.c))
          m.easeTo({ center: f.properties.c, duration: reduced() ? 0 : 300 })
        setAnnounce(p.describe?.(next) ?? f?.properties.n ?? "")
      }
    } else if ((e.key === "Enter" || e.key === " ") && focus) {
      e.preventDefault()
      p.onDistrict(focus)
    }
  }

  return (
    <div
      className={cn("relative isolate overflow-hidden rounded-xl border bg-[#f5f4f0]", p.className)}
    >
      <div
        ref={canvas}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: el mapa se maneja con las flechas
        tabIndex={0}
        role="application"
        aria-roledescription="mapa"
        aria-label={p.label}
        aria-describedby={help}
        className="size-full! outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
        onKeyDown={onKey}
        onFocus={() => {
          if (!focus && p.onDistrict) {
            const start = Object.keys(p.colors)[0] ?? p.districts.features[0]?.properties.u ?? null
            setFocus(start)
            if (start) setAnnounce(p.describe?.(start) ?? "")
          }
        }}
        onBlur={() => setFocus(null)}
      />
      <p id={help} className="sr-only">
        {p.onPin
          ? "Las flechas mueven el punto de despacho; más y menos acercan el mapa."
          : "Las flechas van de un distrito al vecino; Enter elige su zona; más y menos acercan el mapa. La lista de distritos hace lo mismo."}
      </p>
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
      {own ? (
        <p className="pointer-events-none absolute bottom-10 left-2 z-10 max-w-[70%] rounded-md bg-background/90 px-2 py-1 text-xs text-muted-foreground shadow-sm">
          Sin el mapa de calles: se ven tus distritos
          {roads ? " y las avenidas principales" : ""}.
        </p>
      ) : null}
      {p.children}
    </div>
  )
}

/** El distrito vecino en una dirección, por el punto donde va su nombre. */
function neighbour(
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
    paint: { "line-color": "#1e3a8a", "line-width": 1.2, "line-dasharray": [2, 2] },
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
    paint: { "line-color": "#0f172a", "line-width": 3.5 },
  })
  m.addLayer({
    id: "gz-focus",
    type: "line",
    source: "gz-districts",
    filter: ["==", ["get", "u"], ""],
    paint: { "line-color": "#c2410c", "line-width": 3, "line-dasharray": [1.5, 1] },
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
    paint: { "text-color": "#1e3a8a", "text-halo-color": "#fff", "text-halo-width": 2 },
  })
}
