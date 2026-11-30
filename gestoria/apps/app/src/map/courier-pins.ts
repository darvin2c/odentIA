/** Qué puntos lleva el mapa de repartidores, con cualquier motor. */
import type { LiveCourier } from "../../../api/src/couriers-live"
import type { Pin } from "./types"

/** Pasados 3 minutos sin un punto nuevo, se dibuja como sin señal. */
const SILENT_MS = 180_000

export function courierPins(
  rows: LiveCourier[],
  selected: string | null,
  choose: (id: string) => void,
  now: number,
  doc: Pick<Document, "createElement"> = document,
): Pin[] {
  const pins: Pin[] = []
  for (const row of rows) {
    // Las paradas, numeradas como en la lista, solo de quien está elegido.
    if (row.id === selected)
      row.stops.forEach((stop, i) => {
        if (!stop.point) return
        const label = doc.createElement("span")
        label.textContent = String(i + 1)
        label.className = "rounded-full bg-primary px-2 text-primary-foreground"
        pins.push({ element: label, point: stop.point })
      })
    if (row.lat === null || row.lng === null) continue
    const label = doc.createElement("button")
    label.textContent = row.name
    label.type = "button"
    label.onclick = () => choose(row.id)
    label.className = "rounded-full border-2 bg-card px-2 py-1 text-xs font-bold shadow"
    label.setAttribute("aria-pressed", String(row.id === selected))
    if (row.pausedAt) label.style.borderColor = "#b45309"
    else if (row.recordedAt && now - Date.parse(row.recordedAt) > SILENT_MS)
      label.style.borderStyle = "dashed"
    pins.push({ element: label, point: [row.lng, row.lat] })
  }
  return pins
}
