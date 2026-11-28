import "maplibre-gl/dist/maplibre-gl.css"
import { cn } from "@odentia/ui"
import {
  type GeoJSONSource,
  LngLatBounds,
  Map as MapLibre,
  Marker,
  setWorkerUrl,
  type StyleSpecification,
} from "maplibre-gl"
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url"
import { useEffect, useId, useRef, useState } from "react"
import arequipaFondo from "./geo/arequipa-fondo.json"
import limaFondo from "./geo/lima-fondo.json"
import { circulo, GEO, type LngLat, TONOS, useFondo } from "./modelo"
import type { TiendaId } from "./tiendas"

setWorkerUrl(workerUrl)

/**
 * El mapa de Entregas: el fondo de OpenFreeMap (OpenStreetMap) y, encima, los distritos de la
 * ciudad de la tienda pintados por zona. Si el fondo no llega en 3 segundos, queda nuestro fondo
 * propio: los distritos, la costa y las avenidas principales, sin pedir nada a otro dominio.
 * Con el teclado: Tab llega al mapa, las flechas van de un distrito al vecino y Enter lo elige.
 * Tocar el mapa nunca es la única forma: la lista hace lo mismo.
 */

const OPENFREEMAP = "https://tiles.openfreemap.org/styles/positron"
const ESPERA_MS = 3000
const FONDO = { calzado: limaFondo, cosmetica: arequipaFondo } as const
const MAR: Record<TiendaId, LngLat | null> = { calzado: [-77.24, -12.17], cosmetica: null }

function glifos() {
  const base = location.href.replace(/[#?].*$/, "").replace(/[^/]*$/, "")
  return `${base}glifos/{fontstack}/{range}.pbf`
}

/**
 * La página publicada no sirve archivos .pbf ni rutas con espacios: los glifos propios van como
 * `glifos/noto-sans-bold-0-255.woff2`. Solo cambia el nombre; el contenido es el mismo PBF.
 */
function glifoServido(url: string): string {
  const m = /glifos\/([^/]+)\/(\d+-\d+)\.pbf$/.exec(url)
  if (!m) return url
  const pila = decodeURIComponent(m[1]!).toLowerCase().replaceAll(" ", "-")
  return `${url.slice(0, m.index)}glifos/${pila}-${m[2]}.woff2`
}

/** El fondo propio: sin teselas, solo lo que viene en el prototipo. */
function estiloPropio(t: TiendaId): StyleSpecification {
  const mar = MAR[t]
  return {
    version: 8,
    glyphs: glifos(),
    sources: {
      fondo: { type: "geojson", data: FONDO[t] as never, attribution: "© OpenStreetMap" },
      mar: {
        type: "geojson",
        data: {
          type: "FeatureCollection",
          features: mar
            ? [{ type: "Feature", properties: {}, geometry: { type: "Point", coordinates: mar } }]
            : [],
        },
      },
    },
    layers: [
      { id: "fondo-color", type: "background", paint: { "background-color": "#f5f4f0" } },
      {
        id: "fondo-rios",
        type: "line",
        source: "fondo",
        filter: ["==", ["get", "k"], "rio"],
        paint: { "line-color": "#a9cbe4", "line-width": 1.6 },
      },
      {
        id: "fondo-vias",
        type: "line",
        source: "fondo",
        filter: ["==", ["get", "k"], "via"],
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
        id: "fondo-costa",
        type: "line",
        source: "fondo",
        filter: ["==", ["get", "k"], "costa"],
        paint: { "line-color": "#7fb0d6", "line-width": 2 },
      },
      {
        id: "fondo-mar",
        type: "symbol",
        source: "mar",
        layout: {
          "text-field": "Océano Pacífico",
          "text-font": ["Noto Sans Regular"],
          "text-size": 12,
          "text-letter-spacing": 0.15,
        },
        paint: { "text-color": "#6c97bb" },
      },
    ],
  }
}

/** Rayas para «No entrego ahí»: no depende solo del color. */
function rayas() {
  const n = 8
  const data = new Uint8Array(n * n * 4)
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const on = (x + y) % n === 0 || (x + y) % n === 1
      const i = (y * n + x) * 4
      data.set(on ? [100, 116, 139, 150] : [0, 0, 0, 0], i)
    }
  return { width: n, height: n, data }
}

export interface Anillo {
  km: number
  indice: number
  nombre: string
}

export interface MapaProps {
  tienda: TiendaId
  /** UBIGEO → índice de la zona; `null`: no entrega ahí. Sin la clave: sin pintar. */
  colores: Record<string, number | null>
  pin: LngLat | null
  /** Con esto, tocar el mapa o arrastrar el punto lo mueve (y las flechas, con el teclado). */
  onPin?: (p: LngLat) => void
  prueba?: LngLat | null
  elegido?: string | null
  onDistrito?: (u: string) => void
  anillos?: Anillo[] | null
  /** Puntos que tienen que verse; cambia la vista cuando cambia la lista. */
  encuadre?: LngLat[] | null
  nombre: string
  /** Lo que se anuncia al llegar a un distrito con el teclado. */
  describir?: (u: string) => string
  /** «cooperativos»: con un dedo se mueve la página, con dos el mapa. */
  gestos?: "cooperativos" | "libres"
  className?: string
  children?: React.ReactNode
}

const vacio = { type: "FeatureCollection" as const, features: [] }

export function Mapa(p: MapaProps) {
  const caja = useRef<HTMLDivElement>(null)
  const lienzo = useRef<HTMLDivElement>(null)
  const mapa = useRef<MapLibre | null>(null)
  const marcaPin = useRef<Marker | null>(null)
  const marcaPrueba = useRef<Marker | null>(null)
  const ultimo = useRef(p)
  ultimo.current = p
  const pedido = useFondo()
  const [version, setVersion] = useState(0)
  const [sinCalles, setSinCalles] = useState(false)
  const [foco, setFoco] = useState<string | null>(null)
  const [aviso, setAviso] = useState("")
  const ayuda = useId()
  const geo = GEO[p.tienda]

  // Se arma una vez por tienda y por fondo pedido.
  useEffect(() => {
    const el = lienzo.current
    if (!el) return
    const propio = pedido === "sin-calles"
    const t = ultimo.current.tienda
    const inicio = ultimo.current.pin ?? null
    const m = new MapLibre({
      container: el,
      style: propio ? estiloPropio(t) : OPENFREEMAP,
      transformRequest: (url) => ({ url: glifoServido(url) }),
      center: inicio ?? [geo.features[0]!.properties.k[0], geo.features[0]!.properties.k[1]],
      zoom: 11,
      minZoom: 7,
      maxZoom: 16.5,
      keyboard: false,
      dragRotate: false,
      pitchWithRotate: false,
      touchPitch: false,
      cooperativeGestures: ultimo.current.gestos === "cooperativos",
      attributionControl: { compact: true },
      locale: {
        "CooperativeGesturesHandler.WindowsHelpText": "Usa Ctrl y la rueda para acercar el mapa",
        "CooperativeGesturesHandler.MacHelpText": "Usa ⌘ y la rueda para acercar el mapa",
        "CooperativeGesturesHandler.MobileHelpText": "Usa dos dedos para mover el mapa",
        "AttributionControl.ToggleAttribution": "Ver de dónde son los datos",
      },
    })
    m.touchZoomRotate.disableRotation()
    // Para el recorrido automático del prototipo: el último mapa abierto.
    ;(window as unknown as { __gz?: MapLibre }).__gz = m
    mapa.current = m
    setSinCalles(propio)
    let cayo = propio
    let cargo = false
    const caer = () => {
      if (cayo || cargo) return
      cayo = true
      setSinCalles(true)
      m.setStyle(estiloPropio(t))
    }
    const espera = propio ? 0 : window.setTimeout(caer, ESPERA_MS)
    m.on("load", () => {
      cargo = true
      window.clearTimeout(espera)
    })
    // Solo cae por la red (el estilo, las teselas o las letras de OpenFreeMap que no llegan).
    m.on("error", (e) => {
      const err = (e as { error?: { status?: number; message?: string; url?: string } }).error
      const src = (e as { sourceId?: string }).sourceId
      const red = err?.status !== undefined || /fetch|network|load/i.test(err?.message ?? "")
      if (red && !src?.startsWith("gz-")) caer()
      else console.warn("mapa:", err?.message ?? e)
    })
    m.on("style.load", () => {
      ponerCapas(m, t)
      setVersion((v) => v + 1)
    })
    // El lienzo de MapLibre no recibe el foco: lo recibe la caja, que maneja el teclado.
    m.getCanvas().tabIndex = -1
    const ro = new ResizeObserver(() => m.resize())
    ro.observe(el)
    m.on("click", (e) => {
      const q = ultimo.current
      if (q.onPin) {
        q.onPin([e.lngLat.lng, e.lngLat.lat])
        return
      }
      if (!q.onDistrito || !m.getLayer("gz-relleno")) return
      const r = 6
      const f = m.queryRenderedFeatures(
        [
          [e.point.x - r, e.point.y - r],
          [e.point.x + r, e.point.y + r],
        ],
        { layers: ["gz-relleno"] },
      )[0]
      const u = f?.properties?.u as string | undefined
      if (u) {
        setFoco(u)
        q.onDistrito(u)
      }
    })
    m.on("mousemove", "gz-relleno", () => {
      if (ultimo.current.onDistrito || ultimo.current.onPin) m.getCanvas().style.cursor = "pointer"
    })
    m.on("mouseleave", "gz-relleno", () => {
      m.getCanvas().style.cursor = ""
    })
    return () => {
      window.clearTimeout(espera)
      ro.disconnect()
      marcaPin.current = null
      marcaPrueba.current = null
      m.remove()
      mapa.current = null
    }
  }, [pedido, p.tienda, geo])

  // Los distritos con su zona, la selección y el foco.
  useEffect(() => {
    const m = mapa.current
    if (!m || !version || !m.getSource("gz-distritos")) return
    const src = m.getSource("gz-distritos") as GeoJSONSource
    src.setData({
      type: "FeatureCollection",
      features: geo.features.map((f) => {
        const z = p.colores[f.properties.u]
        return {
          ...f,
          properties: { ...f.properties, z: z === undefined ? -2 : z === null ? -1 : z },
        }
      }),
    } as never)
    m.setFilter("gz-elegido", ["==", ["get", "u"], p.elegido ?? ""])
    m.setFilter("gz-foco", ["==", ["get", "u"], foco ?? ""])
    const fuerte = sinCalles ? 0.85 : 0.6
    m.setPaintProperty("gz-relleno", "fill-opacity", [
      "case",
      [">=", ["get", "z"], 0],
      fuerte,
      ["==", ["get", "z"], -1],
      sinCalles ? 0.5 : 0.25,
      sinCalles ? 0.5 : 0.08,
    ])
  }, [version, p.colores, p.elegido, foco, sinCalles, geo])

  // Los anillos (sin distritos).
  useEffect(() => {
    const m = mapa.current
    if (!m || !version || !m.getSource("gz-anillos")) return
    const lista = p.anillos && p.pin ? [...p.anillos].sort((a, b) => b.km - a.km) : []
    ;(m.getSource("gz-anillos") as GeoJSONSource).setData({
      type: "FeatureCollection",
      features: lista.map((a) => ({
        type: "Feature",
        properties: { z: a.indice },
        geometry: { type: "Polygon", coordinates: [circulo(p.pin!, a.km)] },
      })),
    } as never)
    ;(m.getSource("gz-anillos-nombres") as GeoJSONSource).setData({
      type: "FeatureCollection",
      features: lista.map((a) => ({
        type: "Feature",
        properties: { t: `${a.nombre} · ${a.km} km` },
        geometry: { type: "Point", coordinates: [p.pin![0], p.pin![1] + a.km / 110.57] },
      })),
    } as never)
    const conAnillos = lista.length > 0
    for (const id of ["gz-relleno", "gz-rayas"])
      m.setLayoutProperty(id, "visibility", conAnillos ? "none" : "visible")
  }, [version, p.anillos, p.pin])

  // El punto de despacho.
  useEffect(() => {
    const m = mapa.current
    if (!m) return
    if (!p.pin) {
      marcaPin.current?.remove()
      marcaPin.current = null
      return
    }
    if (!marcaPin.current) {
      const el = document.createElement("div")
      el.className = "gz-pin"
      el.setAttribute("aria-hidden", "true")
      el.innerHTML =
        '<svg viewBox="0 0 32 40" width="32" height="40"><path d="M16 39s13-12.4 13-23A13 13 0 0 0 3 16c0 10.6 13 23 13 23z" fill="var(--primary)" stroke="#fff" stroke-width="2"/><path d="M10 14h12v9H10zM9 14l2-4h10l2 4" fill="none" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg>'
      marcaPin.current = new Marker({ element: el, anchor: "bottom" })
        .setLngLat(p.pin)
        .addTo(m)
      marcaPin.current.on("dragend", () => {
        const ll = marcaPin.current?.getLngLat()
        if (ll) ultimo.current.onPin?.([ll.lng, ll.lat])
      })
    }
    marcaPin.current.setLngLat(p.pin)
    marcaPin.current.setDraggable(Boolean(p.onPin))
    marcaPin.current.getElement().classList.toggle("gz-pin-movible", Boolean(p.onPin))
  }, [p.pin, p.onPin, version])

  // El punto de «Probar una dirección».
  useEffect(() => {
    const m = mapa.current
    if (!m) return
    if (!p.prueba) {
      marcaPrueba.current?.remove()
      marcaPrueba.current = null
      return
    }
    if (!marcaPrueba.current) {
      const el = document.createElement("div")
      el.className = "gz-prueba"
      el.setAttribute("aria-hidden", "true")
      el.innerHTML =
        '<svg viewBox="0 0 28 36" width="28" height="36"><path d="M14 35s11-10.6 11-20A11 11 0 0 0 3 15c0 9.4 11 20 11 20z" fill="#111827" stroke="#fff" stroke-width="2"/><circle cx="14" cy="14" r="4" fill="#fff"/></svg>'
      marcaPrueba.current = new Marker({ element: el, anchor: "bottom" }).setLngLat(p.prueba).addTo(m)
    }
    marcaPrueba.current.setLngLat(p.prueba)
    m.easeTo({ center: p.prueba, zoom: Math.max(m.getZoom(), 12), duration: reducido() ? 0 : 600 })
  }, [p.prueba, version])

  // Lo que tiene que verse.
  const clave = JSON.stringify(p.encuadre ?? null)
  useEffect(() => {
    const m = mapa.current
    const puntos = ultimo.current.encuadre
    if (!m || !version || !puntos?.length) return
    const b = new LngLatBounds(puntos[0]!, puntos[0]!)
    for (const x of puntos) b.extend(x)
    m.fitBounds(b, { padding: 36, maxZoom: 14, duration: reducido() ? 0 : 700 })
  }, [clave, version])

  // El teclado: flechas al distrito vecino; con el punto, lo mueven. Enter elige.
  function tecla(e: React.KeyboardEvent) {
    const m = mapa.current
    if (!m) return
    if (e.key === "+" || e.key === "=") return m.zoomIn(), e.preventDefault()
    if (e.key === "-") return m.zoomOut(), e.preventDefault()
    const dir = { ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] }[
      e.key
    ] as [number, number] | undefined
    if (p.onPin && p.pin && dir) {
      e.preventDefault()
      const paso = 0.0025
      const sig: LngLat = [p.pin[0] + dir[0] * paso, p.pin[1] + dir[1] * paso]
      p.onPin(sig)
      m.easeTo({ center: sig, duration: 0 })
      return
    }
    if (!p.onDistrito) return
    if (dir) {
      e.preventDefault()
      const sig = vecino(p.tienda, foco, dir, p.colores)
      if (sig) {
        setFoco(sig)
        const f = geo.features.find((x) => x.properties.u === sig)
        if (f && !m.getBounds().contains(f.properties.c))
          m.easeTo({ center: f.properties.c, duration: reducido() ? 0 : 300 })
        setAviso(p.describir?.(sig) ?? f?.properties.n ?? "")
      }
    } else if ((e.key === "Enter" || e.key === " ") && foco) {
      e.preventDefault()
      p.onDistrito(foco)
    }
  }

  return (
    <div
      ref={caja}
      className={cn(
        "gz-mapa relative isolate overflow-hidden rounded-xl border bg-[#f5f4f0] outline-none focus-visible:ring-3 focus-visible:ring-ring/50",
        p.className,
      )}
    >
      <div
        ref={lienzo}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: el mapa se maneja con las flechas
        tabIndex={0}
        role="application"
        aria-roledescription="mapa"
        aria-label={p.nombre}
        aria-describedby={ayuda}
        className="size-full! outline-none focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:ring-inset"
        onKeyDown={tecla}
        onFocus={() => {
          if (!foco && p.onDistrito) {
            const inicio = Object.keys(p.colores)[0] ?? geo.features[0]?.properties.u ?? null
            setFoco(inicio)
            if (inicio) setAviso(p.describir?.(inicio) ?? "")
          }
        }}
        onBlur={() => setFoco(null)}
      />
      <p id={ayuda} className="sr-only">
        {p.onPin
          ? "Las flechas mueven el punto de despacho; más y menos acercan el mapa."
          : "Las flechas van de un distrito al vecino; Enter elige su zona; más y menos acercan el mapa. La lista de distritos hace lo mismo."}
      </p>
      <p className="sr-only" aria-live="polite">
        {aviso}
      </p>
      {sinCalles ? (
        <p className="pointer-events-none absolute bottom-10 left-2 z-10 max-w-[70%] rounded-md bg-background/90 px-2 py-1 text-xs text-muted-foreground shadow-sm">
          Sin el mapa de calles: se ven tus distritos y las avenidas principales.
        </p>
      ) : null}
      {p.children}
    </div>
  )
}

const reducido = () => window.matchMedia("(prefers-reduced-motion: reduce)").matches

/** El distrito vecino en una dirección, por el punto donde va su nombre. */
function vecino(
  t: TiendaId,
  desde: string | null,
  dir: [number, number],
  colores: Record<string, number | null>,
): string | null {
  const fs = GEO[t].features.filter((f) => f.properties.u in colores || !Object.keys(colores).length)
  const a = fs.find((f) => f.properties.u === desde) ?? fs[0]
  if (!a) return null
  if (!desde) return a.properties.u
  const cos = Math.cos((a.properties.c[1] * Math.PI) / 180)
  let mejor: string | null = null
  let puntaje = Infinity
  for (const f of fs) {
    if (f === a) continue
    const dx = (f.properties.c[0] - a.properties.c[0]) * cos
    const dy = f.properties.c[1] - a.properties.c[1]
    const d = Math.hypot(dx, dy)
    const coseno = (dx * dir[0] + dy * dir[1]) / d
    if (coseno < 0.35) continue
    const s = d * (2 - coseno)
    if (s < puntaje) {
      puntaje = s
      mejor = f.properties.u
    }
  }
  return mejor
}

/** Las capas de gestorIA sobre el fondo que haya (se vuelven a poner si cambia el fondo). */
function ponerCapas(m: MapLibre, t: TiendaId) {
  // En nuestro fondo propio, los ríos, las avenidas y la costa van encima de los colores: orientan.
  const primeraEtiqueta = m.getLayer("fondo-rios")
    ? "fondo-rios"
    : m.getStyle().layers.find((l) => l.type === "symbol")?.id
  if (!m.hasImage("gz-rayas")) m.addImage("gz-rayas", rayas())
  m.addSource("gz-distritos", {
    type: "geojson",
    data: GEO[t] as never,
    attribution:
      '<a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">Distritos © OpenStreetMap</a>',
  })
  m.addSource("gz-etiquetas", {
    type: "geojson",
    data: {
      type: "FeatureCollection",
      features: GEO[t].features.map((f) => ({
        type: "Feature",
        properties: { n: f.properties.n },
        geometry: { type: "Point", coordinates: f.properties.c },
      })),
    },
  })
  m.addSource("gz-anillos", { type: "geojson", data: vacio })
  m.addSource("gz-anillos-nombres", { type: "geojson", data: vacio })
  const color = ["match", ["get", "z"], ...TONOS.flatMap((c, i) => [i, c]), "#e5e7eb"] as never
  m.addLayer(
    {
      id: "gz-relleno",
      type: "fill",
      source: "gz-distritos",
      paint: {
        "fill-color": color,
        "fill-opacity": 0.08,
        "fill-opacity-transition": { duration: reducido() ? 0 : 500 },
        "fill-color-transition": { duration: reducido() ? 0 : 500 },
      },
    },
    primeraEtiqueta,
  )
  m.addLayer(
    {
      id: "gz-rayas",
      type: "fill",
      source: "gz-distritos",
      filter: ["==", ["get", "z"], -1],
      paint: { "fill-pattern": "gz-rayas" },
    },
    primeraEtiqueta,
  )
  m.addLayer({
    id: "gz-anillos",
    type: "fill",
    source: "gz-anillos",
    paint: {
      "fill-color": color,
      "fill-opacity": 0.5,
    },
  })
  m.addLayer({
    id: "gz-anillos-borde",
    type: "line",
    source: "gz-anillos",
    paint: { "line-color": "#1e3a8a", "line-width": 1.2, "line-dasharray": [2, 2] },
  })
  m.addLayer({
    id: "gz-borde",
    type: "line",
    source: "gz-distritos",
    paint: {
      "line-color": ["case", [">=", ["get", "z"], 0], "#ffffff", "#7c8696"],
      "line-opacity-transition": { duration: 0 },
      "line-width": ["interpolate", ["linear"], ["zoom"], 9, 0.6, 13, 1.6],
      "line-opacity": 0.9,
    },
  })
  m.addLayer({
    id: "gz-elegido",
    type: "line",
    source: "gz-distritos",
    filter: ["==", ["get", "u"], ""],
    paint: { "line-color": "#0f172a", "line-width": 3.5 },
  })
  m.addLayer({
    id: "gz-foco",
    type: "line",
    source: "gz-distritos",
    filter: ["==", ["get", "u"], ""],
    paint: { "line-color": "#c2410c", "line-width": 3, "line-dasharray": [1.5, 1] },
  })
  m.addLayer({
    id: "gz-nombres",
    type: "symbol",
    source: "gz-etiquetas",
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
    id: "gz-anillos-nombres",
    type: "symbol",
    source: "gz-anillos-nombres",
    layout: {
      "text-field": ["get", "t"],
      "text-font": ["Noto Sans Bold"],
      "text-size": 12,
      "text-allow-overlap": true,
    },
    paint: { "text-color": "#1e3a8a", "text-halo-color": "#fff", "text-halo-width": 2 },
  })
}
