/**
 * El mapa de Entregas sin WebGL2: lo mismo que con MapLibre (los distritos por zona, el elegido y
 * el del teclado, los anillos y los dos puntos), sobre nuestro fondo propio. El teclado lo maneja
 * la caja que lo envuelve, igual que con el otro.
 */
import {
  circle,
  districtFill,
  FOCUS_COLOR,
  RING_EDGE,
  ringTop,
  SELECTED_COLOR,
  toneOf,
} from "./geo"
import {
  createBackground,
  createMap,
  createNames,
  L,
  ll,
  lngLat,
  outlineOf,
  provincesIn,
  reduced,
} from "./leaflet"
import { PIN, PROBE, pinElement, probeElement } from "./markers"
import type { DeliveryOptions, DeliveryView, DistrictScene } from "./types"

let patterns = 0

/** Rayas para «No entrego ahí»: no depende solo del color. */
function stripes(host: HTMLElement) {
  const id = `gz-stripes-${++patterns}`
  host.insertAdjacentHTML(
    "beforeend",
    `<svg aria-hidden="true" width="0" height="0" style="position:absolute"><defs><pattern id="${id}" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="8" height="8" fill="#e5e7eb" fill-opacity=".6"/><rect width="2" height="8" fill="#64748b" fill-opacity=".6"/></pattern></defs></svg>`,
  )
  return `url(#${id})`
}

export function createDelivery(host: HTMLElement, o: DeliveryOptions): DeliveryView {
  const touch = window.matchMedia("(pointer: coarse)").matches
  const base = createMap(host, {
    center: ll(o.center),
    zoom: 12,
    keyboard: false,
    boxZoom: false,
    // Con un dedo se mueve la página y con la rueda sola, también (como con MapLibre).
    ...(o.cooperative ? { scrollWheelZoom: false, dragging: !touch } : {}),
  })
  const { map, panes } = base
  const stop = o.cooperative ? cooperate(host, map, touch) : () => {}
  const striped = stripes(host)
  const fills = L.svg({ pane: panes.fill })
  const lines = L.svg({ pane: panes.lines })
  const areas = L.svg({ pane: panes.rings })
  const districtFills = L.layerGroup().addTo(map)
  const outlines = L.layerGroup().addTo(map)
  const marks = L.layerGroup().addTo(map)
  const ringLayer = L.layerGroup().addTo(map)
  const background = createBackground(map, panes.base)
  const names = createNames(map, panes.names)
  const shapes = new Map<string, L.Polygon>()
  let drawn: DistrictScene["districts"] | null = null
  let provinces: string | null = null
  let pinMark: L.Marker | null = null
  let probeMark: L.Marker | null = null
  let removed = false

  o.onOwn(false)
  map.on("click", (e: L.LeafletMouseEvent) => o.onTap(lngLat(e.latlng), null))

  function draw(districts: DistrictScene["districts"]) {
    drawn = districts
    districtFills.clearLayers()
    outlines.clearLayers()
    shapes.clear()
    for (const f of districts.features) {
      const code = f.properties.u
      const shape = L.polygon(outlineOf(f), {
        renderer: fills,
        stroke: false,
        bubblingMouseEvents: false,
      })
        .on("click", (e: L.LeafletMouseEvent) => o.onTap(lngLat(e.latlng), code))
        .addTo(districtFills)
      shape.getElement()?.setAttribute("data-district", code)
      shapes.set(code, shape)
    }
    names.set(districts)
    // El fondo es de la ciudad que se dibuja: se vuelve a pedir solo si cambia.
    const wanted = provincesIn(districts)
    if (wanted === provinces) return
    provinces = wanted
    if (!wanted) {
      background(null)
      return
    }
    void o
      .loadBackground()
      .catch(() => null)
      .then((found) => {
        if (removed || provinces !== wanted) return
        background(found)
        o.onOwn(Boolean(found?.features.length))
      })
  }

  const marker = (element: HTMLElement, size: { width: number; height: number }) =>
    L.divIcon({
      html: element,
      className: "",
      iconSize: [size.width, size.height],
      iconAnchor: [size.width / 2, size.height],
    })

  return {
    paint({ districts, colors, selected, focus }) {
      if (districts !== drawn) draw(districts)
      outlines.clearLayers()
      const marked: { code: string; style: L.PathOptions; kind: string }[] = []
      if (selected)
        marked.push({
          code: selected,
          kind: "selected",
          style: { color: SELECTED_COLOR, weight: 3.5 },
        })
      if (focus)
        marked.push({
          code: focus,
          kind: "focus",
          style: { color: FOCUS_COLOR, weight: 3, dashArray: "5 4" },
        })
      for (const f of districts.features) {
        const code = f.properties.u
        const zone = colors[code]
        const fill = districtFill(zone)
        const shape = shapes.get(code)!
        shape.setStyle({
          fillColor: fill.striped ? striped : fill.color,
          fillOpacity: fill.striped ? 1 : fill.opacity,
        })
        const element = shape.getElement() as SVGElement | undefined
        if (element) {
          element.setAttribute("data-zone", zone === undefined ? "" : String(zone ?? "out"))
          element.style.cursor = o.pickable() ? "pointer" : "inherit"
        }
        L.polygon(outlineOf(f), {
          renderer: lines,
          interactive: false,
          fill: false,
          color: typeof zone === "number" ? "#ffffff" : "#7c8696",
          weight: 1.2,
          opacity: 0.9,
        }).addTo(outlines)
      }
      for (const { code, style, kind } of marked) {
        const f = districts.features.find((x) => x.properties.u === code)
        if (!f) continue
        const line = L.polygon(outlineOf(f), {
          renderer: lines,
          interactive: false,
          fill: false,
          opacity: 1,
          ...style,
        }).addTo(outlines)
        line.getElement()?.setAttribute(`data-${kind}`, code)
      }
      names.first([focus, selected])
    },
    rings(rings, pin) {
      ringLayer.clearLayers()
      const list = rings && pin ? [...rings].sort((a, b) => b.km - a.km) : []
      for (const ring of list) {
        const area = L.polygon(circle(pin!, ring.km).map(ll), {
          renderer: areas,
          interactive: false,
          color: RING_EDGE,
          weight: 1.2,
          dashArray: "4 4",
          fillColor: toneOf(ring.index),
          fillOpacity: 0.5,
        }).addTo(ringLayer)
        area.getElement()?.setAttribute("data-ring", String(ring.km))
        const text = document.createElement("span")
        text.textContent = `${ring.name} · ${ring.km} km`
        text.style.cssText = `position:absolute;transform:translate(-50%,-50%);white-space:nowrap;font-weight:700;font-size:12px;color:${RING_EDGE};text-shadow:0 0 3px #fff,0 0 3px #fff,0 0 3px #fff`
        L.marker(ll(ringTop(pin!, ring.km)), {
          interactive: false,
          keyboard: false,
          icon: L.divIcon({ html: text, className: "", iconSize: [0, 0] }),
        }).addTo(ringLayer)
      }
      names.keepClear(
        list.map((ring) => ({
          name: `${ring.name} · ${ring.km} km`,
          at: ringTop(pin!, ring.km),
        })),
      )
      // Con anillos, los distritos no se colorean.
      if (list.length) districtFills.remove()
      else districtFills.addTo(map)
    },
    pin(point, draggable) {
      if (!point) {
        pinMark?.remove()
        pinMark = null
        return
      }
      if (!pinMark) {
        const mark = L.marker(ll(point), {
          icon: marker(pinElement(), PIN),
          keyboard: false,
          draggable: true,
          zIndexOffset: 1000,
        }).addTo(marks)
        mark.on("dragend", () => o.onPinMoved(lngLat(mark.getLatLng())))
        pinMark = mark
      }
      pinMark.setLatLng(ll(point))
      const element = pinMark.getElement()
      if (draggable) pinMark.dragging?.enable()
      else pinMark.dragging?.disable()
      if (element) {
        // Arrastrar el punto con el dedo no mueve la página.
        element.style.touchAction = draggable ? "none" : ""
        element.style.cursor = draggable ? "grab" : "inherit"
      }
    },
    probe(point) {
      if (!point) {
        probeMark?.remove()
        probeMark = null
        return
      }
      probeMark ??= L.marker(ll(point), {
        icon: marker(probeElement(), PROBE),
        keyboard: false,
        interactive: false,
        zIndexOffset: 2000,
      }).addTo(marks)
      probeMark.setLatLng(ll(point))
      // Leaflet cuenta un nivel más de acercamiento que MapLibre.
      map.setView(ll(point), Math.max(map.getZoom(), 13), { animate: !reduced() })
    },
    frame(points) {
      map.fitBounds(L.latLngBounds(points.map(ll)), {
        padding: [36, 36],
        maxZoom: 15,
        animate: !reduced(),
      })
    },
    zoom(step) {
      if (step > 0) map.zoomIn(1)
      else map.zoomOut(1)
    },
    center(point) {
      map.setView(ll(point), map.getZoom(), { animate: false })
    },
    reveal(point) {
      if (!map.getBounds().contains(ll(point))) map.panTo(ll(point), { animate: !reduced() })
    },
    destroy() {
      removed = true
      stop()
      base.destroy()
    },
  }
}

/**
 * Los gestos «cooperativos» que MapLibre trae hechos: acercar pide Ctrl (o ⌘) con la rueda, y mover
 * con el dedo, dos. Si no, la página sigue y se dice cómo.
 */
function cooperate(host: HTMLElement, map: L.Map, touch: boolean) {
  const hint = document.createElement("p")
  hint.setAttribute("aria-hidden", "true")
  hint.className =
    "pointer-events-none absolute inset-0 z-[1000] m-0 hidden place-items-center bg-black/40 p-4 text-center text-base text-white"
  host.append(hint)
  let wait = 0
  const say = (text: string) => {
    hint.textContent = text
    hint.classList.replace("hidden", "grid")
    window.clearTimeout(wait)
    wait = window.setTimeout(() => hint.classList.replace("grid", "hidden"), 1200)
  }
  const mac = /mac/i.test(navigator.userAgent)
  let turned = 0
  const wheel = (e: WheelEvent) => {
    if (!e.ctrlKey && !e.metaKey) {
      say(`Usa ${mac ? "⌘" : "Ctrl"} y la rueda para acercar el mapa`)
      return
    }
    e.preventDefault()
    // Un panel táctil manda muchos pasos chicos: se acerca al juntar uno entero.
    turned += e.deltaMode === 1 ? e.deltaY * 20 : e.deltaY
    if (Math.abs(turned) < 40) return
    map.setZoomAround(map.mouseEventToContainerPoint(e), map.getZoom() - Math.sign(turned) * 0.5)
    turned = 0
  }
  const drag = (e: TouchEvent) => {
    // Arrastrar el punto sí es con un dedo.
    if ((e.target as Element).closest(".leaflet-marker-draggable")) return
    if (touch && e.touches.length === 1) say("Usa dos dedos para mover el mapa")
  }
  host.addEventListener("wheel", wheel, { passive: false })
  host.addEventListener("touchmove", drag, { passive: true })
  return () => {
    window.clearTimeout(wait)
    host.removeEventListener("wheel", wheel)
    host.removeEventListener("touchmove", drag)
  }
}
