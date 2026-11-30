/** Lo que la pantalla le pide a un mapa, sea cual sea el motor que lo dibuja. */
import type { DistrictCollection, LineCollection } from "../delivery-settings/data"
import type { LngLat } from "../lib/zones"

export interface Ring {
  km: number
  index: number
  name: string
}

/* ------------------------------------------------------------------- el mapa de Entregas */

export interface DistrictScene {
  districts: DistrictCollection
  /** UBIGEO → índice de la zona; `null`: no entrega ahí. Sin la clave: sin pintar. */
  colors: Record<string, number | null>
  selected: string | null
  focus: string | null
}

export interface DeliveryOptions {
  center: LngLat
  /** Con un dedo se mueve la página, con dos el mapa. */
  cooperative: boolean
  districts: DistrictCollection
  loadBackground: () => Promise<LineCollection | null>
  /** El mapa cambió su fondo y hay que volver a pintar encima. */
  onReady: () => void
  /** Quedó nuestro fondo propio; `roads`: con las avenidas de esa ciudad. */
  onOwn: (roads: boolean) => void
  /** Tocaron el mapa, y el distrito de ahí si se sabe. */
  onTap: (point: LngLat, district: string | null) => void
  onPinMoved: (point: LngLat) => void
  /** Si tocar el mapa hace algo (para el cursor). */
  pickable: () => boolean
  /** El equipo le quitó WebGL2 al mapa ya armado (solo MapLibre). */
  onLost: () => void
}

export interface DeliveryView {
  paint(scene: DistrictScene): void
  rings(rings: Ring[] | null, pin: LngLat | null): void
  pin(point: LngLat | null, draggable: boolean): void
  /** El punto de «Probar una dirección»: se acerca a él. */
  probe(point: LngLat | null): void
  frame(points: LngLat[]): void
  zoom(step: 1 | -1): void
  center(point: LngLat): void
  /** Mueve el mapa solo si el punto no se ve. */
  reveal(point: LngLat): void
  destroy(): void
}

/* ------------------------------------------------------------------- el de repartidores */

export interface Pin {
  point: LngLat
  element: HTMLElement
}

export interface CourierView {
  /** Pone estos puntos en vez de los de antes. */
  show(pins: Pin[]): void
  frame(points: LngLat[]): void
  /** Los distritos y las avenidas de la tienda; solo lo usa el que no trae mapa de calles. */
  background(districts: DistrictCollection, lines: LineCollection | null): void
  destroy(): void
}
