import { toast } from "@odentia/ui"
import { useSyncExternalStore } from "react"

/**
 * «Quitar» una foto sin preguntar (lienzo «Catálogo, todos saben lo que falta», tablero 05): la foto
 * sale de la vista y el aviso ofrece «Deshacer» unos segundos; solo al vencer se borra de verdad.
 *
 * La espera vive aquí, fuera de la pantalla: si la persona cambia de página dentro de la app, el
 * borrado sigue su curso y el «Deshacer» del aviso sigue sirviendo. Si cierra la pestaña antes de
 * que venza, no se borra nada: la foto se conserva (lo más seguro; nunca se pierde una foto sin
 * que el servidor haya recibido el borrado).
 */

export const UNDO_MS = 6000

const waiting = new Map<string, { timer: ReturnType<typeof setTimeout>; fired: boolean }>()
const listeners = new Set<() => void>()
let snapshot: ReadonlySet<string> = new Set()

function publish() {
  snapshot = new Set(waiting.keys())
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

/** Las fotos que se quitaron de la vista y esperan su borrado: no se dibujan. */
export function useRemovedSoon(): ReadonlySet<string> {
  return useSyncExternalStore(
    subscribe,
    () => snapshot,
    () => snapshot,
  )
}

export function removeWithUndo({
  id,
  done,
  commit,
  onFail,
  wait = UNDO_MS,
}: {
  id: string
  /** Lo que dice el aviso: «Quitaste la foto». */
  done: string
  /** El borrado de verdad. Si falla, la foto vuelve a verse. */
  commit: () => Promise<unknown>
  onFail?: (error: unknown) => void
  wait?: number
}) {
  if (waiting.has(id)) return
  const entry = {
    fired: false,
    timer: setTimeout(async () => {
      entry.fired = true
      try {
        await commit()
      } catch (error) {
        onFail?.(error)
      } finally {
        waiting.delete(id)
        publish()
      }
    }, wait),
  }
  waiting.set(id, entry)
  publish()
  toast(done, {
    duration: wait,
    action: {
      label: "Deshacer",
      onClick: () => {
        // Si el borrado ya salió, no hay vuelta atrás.
        if (entry.fired) return
        clearTimeout(entry.timer)
        waiting.delete(id)
        publish()
      },
    },
  })
}
