import { cn } from "@odentia/ui"
import { LoadingState } from "@odentia/ui-patterns"
import { type ReactNode, useEffect, useId, useRef, useState } from "react"
import type { LngLat } from "../lib/zones"
import { hasDistricts, LIMA, neighbour } from "../map/geo"
import { closeMap, type Engine, hasWebGL2, hostIn, openMap } from "../map/open"
import type { DeliveryOptions, DeliveryView, Ring } from "../map/types"
import { MapUnavailable, ZONES_HINT } from "../map/unavailable"
import type { DistrictCollection, LineCollection } from "./data"

export type { Ring } from "../map/types"

/**
 * El mapa de Entregas (lienzo «Entregas con un mapa real», decisiones 1, 9 y 13): los distritos de
 * la ciudad de la tienda pintados por zona sobre el mapa de calles. Lo dibuja MapLibre y, en un
 * equipo sin WebGL2 o donde no se puede armar, Leaflet con nuestro fondo propio; sin ninguno, se
 * dice y queda la lista. Con el teclado: Tab llega al mapa, las flechas van de un distrito al
 * vecino y Enter lo elige. Tocar el mapa nunca es la única forma: la lista hace lo mismo. Va en su
 * propio pedazo, y cada motor en el suyo: se baja solo lo que se usa.
 */

export interface MapProps {
  districts: DistrictCollection
  /** El fondo propio, que se pide solo cuando no hay mapa de calles. */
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
  /** Lo que va encima del mapa. */
  children?: ReactNode
  /** Sin ningún mapa: con qué se hace lo mismo, y la lista si no está ya a la vista. */
  without?: string
  fallback?: ReactNode
  onUnavailable?: () => void
}

export default function DeliveryMap(p: MapProps) {
  const canvas = useRef<HTMLDivElement>(null)
  const view = useRef<DeliveryView | null>(null)
  const last = useRef(p)
  last.current = p
  // `undefined`: abriéndose; `null`: no se pudo con ninguno.
  const [engine, setEngine] = useState<Engine | null | undefined>(undefined)
  // Sube cada vez que hay que volver a pintar encima del fondo.
  const [version, setVersion] = useState(0)
  const [own, setOwn] = useState(false)
  // Las avenidas se prometen solo si esta ciudad tiene su fondo propio.
  const [roads, setRoads] = useState(false)
  const [focus, setFocus] = useState<string | null>(null)
  const [announce, setAnnounce] = useState("")
  const help = useId()
  // El equipo le quitó WebGL2 a MapLibre: se vuelve a abrir, ya sin él. Lo elegido, el punto y los
  // anillos son de la pantalla: se pintan otra vez sobre el nuevo.
  const [lost, setLost] = useState(false)

  // Se arma una vez, y otra si se pierde WebGL2.
  useEffect(() => {
    const el = canvas.current
    if (!el) return
    let alive = true
    let opened: DeliveryView | null = null
    const options = (): DeliveryOptions => ({
      center: last.current.pin ?? last.current.districts.features[0]?.properties.k ?? LIMA,
      cooperative: last.current.gestures !== "free",
      districts: last.current.districts,
      loadBackground: () => last.current.loadBackground(),
      onReady: () => {
        if (alive) setVersion((v) => v + 1)
      },
      onOwn: (withRoads) => {
        if (!alive) return
        setOwn(true)
        setRoads(withRoads)
      },
      onTap: (point, code) => {
        const q = last.current
        if (q.onPin) {
          q.onPin(point)
          return
        }
        if (!q.onDistrict || !code) return
        setFocus(code)
        q.onDistrict(code)
      },
      onPinMoved: (point) => last.current.onPin?.(point),
      pickable: () => Boolean(last.current.onDistrict || last.current.onPin),
      onLost: () => {
        if (!alive) return
        // Desde ya no se le pide nada: sin su contexto, MapLibre falla al pintar.
        view.current = null
        setEngine(undefined)
        setLost(true)
      },
    })
    void openMap<HTMLDivElement, DeliveryView>({
      webgl2: lost ? () => false : hasWebGL2,
      maplibre: () =>
        import("../map/delivery-maplibre").then(
          (m) => (host: HTMLElement) => m.createDelivery(host, options()),
        ),
      leaflet: () =>
        import("../map/delivery-leaflet").then(
          (m) => (host: HTMLElement) => m.createDelivery(host, options()),
        ),
      host: hostIn(el),
      alive: () => alive,
    }).then((result) => {
      if (!result) return
      if (!result.engine) {
        setEngine(null)
        last.current.onUnavailable?.()
        return
      }
      opened = result.map
      view.current = opened
      setEngine(result.engine)
      // MapLibre avisa cuando llega su fondo; Leaflet pinta de una vez.
      if (result.engine === "leaflet") setVersion((v) => v + 1)
    })
    return () => {
      alive = false
      view.current = null
      closeMap(opened)
      el.replaceChildren()
    }
  }, [lost])

  // Los distritos con su zona, la selección y el foco.
  useEffect(() => {
    if (!version) return
    view.current?.paint({
      districts: p.districts,
      colors: p.colors,
      selected: p.selected ?? null,
      focus,
    })
  }, [version, p.colors, p.selected, focus, p.districts])

  // Los anillos (sin distritos).
  useEffect(() => {
    if (version) view.current?.rings(p.rings ?? null, p.pin)
  }, [version, p.rings, p.pin])

  // El punto de despacho.
  useEffect(() => {
    if (engine) view.current?.pin(p.pin, Boolean(p.onPin))
  }, [engine, p.pin, p.onPin])

  // El punto de «Probar una dirección».
  useEffect(() => {
    if (engine) view.current?.probe(p.probe ?? null)
  }, [engine, p.probe])

  // Lo que tiene que verse.
  const key = JSON.stringify(p.frame ?? null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: cambia la vista solo si cambia la lista
  useEffect(() => {
    const points = last.current.frame
    if (!version || !points?.length) return
    view.current?.frame(points)
  }, [key, version])

  // El teclado: flechas al distrito vecino; con el punto, lo mueven. Enter elige.
  function onKey(e: React.KeyboardEvent) {
    const m = view.current
    if (!m) return
    if (e.key === "+" || e.key === "=") {
      m.zoom(1)
      e.preventDefault()
      return
    }
    if (e.key === "-") {
      m.zoom(-1)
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
      m.center(next)
      return
    }
    if (!p.onDistrict) return
    if (dir) {
      e.preventDefault()
      const next = neighbour(p.districts, focus, dir, p.colors)
      if (next) {
        setFocus(next)
        const f = p.districts.features.find((x) => x.properties.u === next)
        if (f) m.reveal(f.properties.c)
        setAnnounce(p.describe?.(next) ?? f?.properties.n ?? "")
      }
    } else if ((e.key === "Enter" || e.key === " ") && focus) {
      e.preventDefault()
      p.onDistrict(focus)
    }
  }

  if (engine === null)
    return <MapUnavailable hint={p.without ?? ZONES_HINT}>{p.fallback}</MapUnavailable>

  return (
    <div
      className={cn("relative isolate overflow-hidden rounded-xl border bg-[#f5f4f0]", p.className)}
      data-map={engine}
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
      {engine ? null : (
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <LoadingState message="Abriendo el mapa" />
        </div>
      )}
      <p id={help} className="sr-only">
        {p.onPin
          ? "Las flechas mueven el punto de despacho; más y menos acercan el mapa."
          : "Las flechas van de un distrito al vecino; Enter elige su zona; más y menos acercan el mapa. La lista de distritos hace lo mismo."}
      </p>
      <p className="sr-only" aria-live="polite">
        {announce}
      </p>
      {own && hasDistricts(p.districts) ? (
        <p className="pointer-events-none absolute bottom-10 left-2 z-10 max-w-[70%] rounded-md bg-background/90 px-2 py-1 text-xs text-muted-foreground shadow-sm">
          Sin el mapa de calles: se ven tus distritos
          {roads ? " y las avenidas principales" : ""}.
        </p>
      ) : null}
      {p.children}
    </div>
  )
}
