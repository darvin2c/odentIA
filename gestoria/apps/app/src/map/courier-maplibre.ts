/** El mapa de repartidores con MapLibre y el fondo de OpenFreeMap. */
import { LngLatBounds, Map as MapLibre, Marker } from "maplibre-gl"
import { LIMA } from "./geo"
import { OPENFREEMAP, onContextLost } from "./maplibre"
import type { CourierView } from "./types"

export function createCouriers(host: HTMLElement, onLost: () => void): CourierView {
  const map = new MapLibre({
    container: host,
    style: OPENFREEMAP,
    locale: { "Map.Title": "Mapa de repartidores", "Map.Description": "Mapa de las entregas" },
    center: LIMA,
    zoom: 11,
  })
  const unwatch = onContextLost(map, onLost)
  let marks: Marker[] = []
  return {
    show(pins) {
      for (const mark of marks) mark.remove()
      marks = pins.map(({ point, element }) => new Marker({ element }).setLngLat(point).addTo(map))
    },
    frame(points) {
      const bounds = new LngLatBounds()
      for (const point of points) bounds.extend(point)
      map.fitBounds(bounds, { padding: 40, maxZoom: 15, duration: 0 })
    },
    // Este ya trae su mapa de calles.
    background() {},
    destroy() {
      unwatch()
      map.remove()
    },
  }
}
