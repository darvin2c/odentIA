/**
 * Deslizar de lado para pasar a lo anterior o a lo siguiente: tres paneles que el
 * dedo arrastra con el desplazamiento nativo del navegador, así que sigue al dedo
 * y respeta el scroll vertical de cada panel. Al soltar en un vecino avisa con
 * `onStep` y, con la nueva posición (`position`), vuelve al panel del centro sin
 * que se note. Deslizar nunca es la única vía: la pantalla ofrece también tocar.
 *
 * Solo cuenta como paso el desplazamiento que termina justo en un vecino (como
 * lo deja el encaje al soltar el dedo). Cambiar el tamaño de la ventana (girar
 * el teléfono, una captura de página entera) mueve el desplazamiento a medio
 * camino sin que nadie deslice: ahí no se cambia de día, se vuelve al centro.
 */

import { cn } from "@odentia/ui"
import * as React from "react"

/** Espera tras el último movimiento para dar el deslizamiento por terminado. */
const SETTLE_MS = 90
/** Quieto a medio camino este tiempo más, sin el dedo encima: vuelve al panel del centro. */
const RECENTER_MS = 250
/** Lo que se tolera al decir que quedó justo en un panel (redondeos del navegador). */
const SNAP_TOLERANCE_PX = 2

export interface ScheduleSnapPagerProps {
  /** Lo que identifica el panel del centro («2026-10-31»): al cambiar, vuelve al centro. */
  position: string
  /** Pinta el panel: -1 el anterior, 0 el actual y 1 el siguiente. */
  renderPane: (offset: -1 | 0 | 1) => React.ReactNode
  onStep: (direction: -1 | 1) => void
  /** Nombre accesible del grupo. */
  "aria-label"?: string
  className?: string
  paneClassName?: string
}

export function ScheduleSnapPager({
  position,
  renderPane,
  onStep,
  "aria-label": ariaLabel,
  className,
  paneClassName,
}: ScheduleSnapPagerProps) {
  const rootRef = React.useRef<HTMLDivElement>(null)
  const timer = React.useRef<number | undefined>(undefined)
  const touching = React.useRef(false)

  // biome-ignore lint/correctness/useExhaustiveDependencies: `position` es justo lo que manda volver al centro.
  React.useLayoutEffect(() => {
    const root = rootRef.current
    if (root) root.scrollLeft = root.clientWidth
  }, [position])

  React.useEffect(() => () => window.clearTimeout(timer.current), [])

  // Otro ancho (girar el teléfono): el panel del centro sigue siendo el del centro.
  React.useEffect(() => {
    const root = rootRef.current
    if (!root || typeof ResizeObserver !== "function") return
    let width = root.clientWidth
    const observer = new ResizeObserver(() => {
      if (root.clientWidth === width) return
      width = root.clientWidth
      window.clearTimeout(timer.current)
      root.scrollLeft = root.clientWidth
    })
    observer.observe(root)
    return () => observer.disconnect()
  }, [])

  const settle = () => {
    window.clearTimeout(timer.current)
    timer.current = window.setTimeout(() => {
      // Con el dedo aún puesto no terminó: puede estar mirando el día vecino o volver atrás.
      if (touching.current) return
      const root = rootRef.current
      if (!root || root.clientWidth === 0) return
      const width = root.clientWidth
      const at = (pane: number) => Math.abs(root.scrollLeft - pane * width) <= SNAP_TOLERANCE_PX
      if (at(0)) onStep(-1)
      else if (at(2)) onStep(1)
      else if (!at(1))
        // A medio camino sin que nadie deslice (la ventana cambió): no es un paso.
        timer.current = window.setTimeout(() => {
          if (!touching.current && !at(0) && !at(1) && !at(2)) root.scrollLeft = width
        }, RECENTER_MS)
    }, SETTLE_MS)
  }

  return (
    // biome-ignore lint/a11y/useSemanticElements: un fieldset trae maquetación que rompe los paneles.
    <div
      ref={rootRef}
      role="group"
      aria-label={ariaLabel}
      data-snap-pager
      onScroll={settle}
      onTouchStart={() => {
        touching.current = true
      }}
      onTouchEnd={() => {
        touching.current = false
        settle()
      }}
      onTouchCancel={() => {
        touching.current = false
        settle()
      }}
      className={cn(
        "flex min-w-0 snap-x snap-mandatory overflow-x-auto overscroll-x-contain [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        className,
      )}
    >
      {([-1, 0, 1] as const).map((offset) => (
        <div
          key={offset}
          // Los vecinos se ven al deslizar, pero el teclado y el lector solo recorren el actual.
          inert={offset !== 0 || undefined}
          data-pane={offset}
          className={cn("min-w-0 flex-[0_0_100%] snap-start [scroll-snap-stop:always]", paneClassName)}
        >
          {renderPane(offset)}
        </div>
      ))}
    </div>
  )
}
