import { cn } from "@odentia/ui"
import { MapPinOff } from "lucide-react"
import { Component, type ReactNode } from "react"

/** Con qué se hace lo mismo sin mapa. */
export const ZONES_HINT = "La lista de zonas y distritos hace lo mismo."
export const COURIERS_HINT =
  "La lista de repartidores tiene sus paradas y cómo abrirlos en Google Maps."

/** El último respaldo: no hay mapa que mostrar. Se dice, y se sigue con la lista. */
export function MapUnavailable({
  hint,
  className,
  children,
}: {
  hint: string
  className?: string
  children?: ReactNode
}) {
  return (
    <div
      className={cn(
        "flex min-h-0 min-w-0 flex-col gap-3 overflow-y-auto rounded-xl border bg-muted/60 p-4",
        className,
      )}
    >
      <p role="status" className="flex gap-2 text-sm">
        <MapPinOff aria-hidden className="mt-0.5 size-4 shrink-0" />
        <span>No pudimos abrir el mapa en este equipo. {hint}</span>
      </p>
      {children}
    </div>
  )
}

interface BoundaryProps {
  hint: string
  className?: string
  /** La lista, si no está ya a la vista. */
  fallback?: ReactNode
  onUnavailable?: () => void
  children: ReactNode
}

/**
 * Lo que falle al dibujar el mapa (también en sus efectos, o su archivo que no llega) se queda en
 * su lugar, con el mismo aviso: la pantalla y la lista siguen.
 */
export class MapBoundary extends Component<BoundaryProps, { broken: boolean }> {
  override state = { broken: false }

  static getDerivedStateFromError() {
    return { broken: true }
  }

  override componentDidCatch(error: unknown) {
    console.warn("El mapa falló", error)
    this.props.onUnavailable?.()
  }

  override render() {
    if (!this.state.broken) return this.props.children
    return (
      <MapUnavailable hint={this.props.hint} className={this.props.className}>
        {this.props.fallback}
      </MapUnavailable>
    )
  }
}
