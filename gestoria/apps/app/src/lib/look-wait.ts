import { useEffect, useRef, useState } from "react"

/**
 * La espera antes de que la IA mire las fotos (lienzo «Catálogo, todos saben lo que falta», tablero
 * 07, «Cuándo mira la IA»): unos segundos después de la última subida, que vuelven a empezar con
 * cada foto nueva, para mirar todas juntas una sola vez (cada mirada cuenta para el tope del día).
 * «Mirar ya» solo adelanta la espera: no hay botón «procesar».
 */
export const LOOK_WAIT_MS = 4000

export interface LookWait {
  /** Empieza la espera; si ya corría, vuelve a empezar. */
  arm: () => void
  /** Se acabó la espera ahora (el botón «Mirar ya»). Sin espera en marcha, no hace nada. */
  now: () => void
  /** Cancela sin mirar. */
  cancel: () => void
  waiting: () => boolean
}

/** Sin React: el temporizador de la espera, con su aviso de cuándo empieza y termina. */
export function createLookWait(options: {
  ms?: number
  onFire: () => void
  onWaiting?: (waiting: boolean) => void
}): LookWait {
  const ms = options.ms ?? LOOK_WAIT_MS
  let timer: ReturnType<typeof setTimeout> | null = null
  const set = (next: ReturnType<typeof setTimeout> | null) => {
    const was = timer !== null
    timer = next
    if (was !== (next !== null)) options.onWaiting?.(next !== null)
  }
  const clear = () => {
    if (timer !== null) clearTimeout(timer)
  }
  return {
    arm: () => {
      clear()
      set(
        setTimeout(() => {
          set(null)
          options.onFire()
        }, ms),
      )
    },
    now: () => {
      if (timer === null) return
      clear()
      set(null)
      options.onFire()
    },
    cancel: () => {
      clear()
      set(null)
    },
    waiting: () => timer !== null,
  }
}

/** La espera como pieza de una pantalla: `onFire` es siempre el último que se pasó. */
export function useLookWait(onFire: () => void, ms: number = LOOK_WAIT_MS) {
  const latest = useRef(onFire)
  latest.current = onFire
  const [waiting, setWaiting] = useState(false)
  const wait = useRef<LookWait | null>(null)
  wait.current ??= createLookWait({ ms, onFire: () => latest.current(), onWaiting: setWaiting })
  useEffect(() => {
    const own = wait.current
    return () => own?.cancel()
  }, [])
  return { waiting, wait: wait.current }
}

/**
 * Qué fotos están por mirar: las que ya subieron y la IA todavía no miró. Con ninguna mirada
 * antes es la primera vez («tus fotos»); con alguna, es lo nuevo («la foto nueva»).
 */
export function unlookedOf(
  photos: ReadonlyArray<{ key: string; state: string }>,
  looked: ReadonlySet<string>,
) {
  const pending = photos.filter((p) => p.state === "done" && !looked.has(p.key))
  const done = photos.filter((p) => p.state === "done")
  return { count: pending.length, first: looked.size === 0 || done.length === pending.length }
}

/** La línea de la espera: «La IA mirará tus fotos en un momento…». */
export function waitText(unlooked: { count: number; first: boolean }, photos: number) {
  const what = unlooked.first
    ? photos === 1
      ? "tu foto"
      : "tus fotos"
    : unlooked.count === 1
      ? "la foto nueva"
      : "las fotos nuevas"
  return {
    title: `La IA mirará ${what} en un momento…`,
    hint: unlooked.first
      ? "Si agregas otra, las mira todas juntas."
      : "Solo propone lo que falta o lo nuevo.",
  }
}
