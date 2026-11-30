/** Los dos puntos del mapa de Entregas, iguales con cualquier motor. */

export const PIN = { width: 32, height: 40 }
export const PROBE = { width: 28, height: 36 }

function marker(svg: string): HTMLDivElement {
  const el = document.createElement("div")
  el.setAttribute("aria-hidden", "true")
  el.innerHTML = svg
  return el
}

/** El punto de despacho. */
export function pinElement() {
  const el = marker(
    '<svg viewBox="0 0 32 40" width="32" height="40"><path d="M16 39s13-12.4 13-23A13 13 0 0 0 3 16c0 10.6 13 23 13 23z" fill="var(--primary)" stroke="#fff" stroke-width="2"/><path d="M10 14h12v9H10zM9 14l2-4h10l2 4" fill="none" stroke="#fff" stroke-width="1.8" stroke-linejoin="round"/></svg>',
  )
  el.dataset.marker = "pin"
  return el
}

/** El punto de «Probar una dirección». */
export function probeElement() {
  const el = marker(
    '<svg viewBox="0 0 28 36" width="28" height="36"><path d="M14 35s11-10.6 11-20A11 11 0 0 0 3 15c0 9.4 11 20 11 20z" fill="#111827" stroke="#fff" stroke-width="2"/><circle cx="14" cy="14" r="4" fill="#fff"/></svg>',
  )
  el.dataset.marker = "probe"
  return el
}
