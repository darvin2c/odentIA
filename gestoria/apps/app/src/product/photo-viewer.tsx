import { Button, cn, Dialog, DialogContent, DialogDescription, DialogTitle } from "@odentia/ui"
import { ChevronLeft, ChevronRight } from "lucide-react"
import { type ReactNode, useEffect, useRef } from "react"

/**
 * El visor de fotos a pantalla completa de la ficha y de «Producto nuevo» (lienzo «Catálogo, todos
 * saben lo que falta», tableros 05 y 09). Va sobre el `Dialog` de @odentia/ui: «2 de 3 · marrón ·
 * ★ Portada», flechas, ←/→ y Esc, deslizar en el celular, la fila de miniaturas y, abajo de la
 * foto, las acciones que pone quien lo abre (sin permiso para editar, no pone ninguna).
 *
 * Es de gestorIA por ahora; si otro producto lo necesita, sube a `@odentia/ui-patterns` en su
 * propio cambio (`shared/` va aparte).
 */

export interface ViewerPhoto {
  id: string
  /** La foto grande; sin ella (aún no hay enlace firmado), `fallback`. */
  src: string | null
  fallback?: ReactNode
  /** La miniatura de la fila de abajo. */
  thumb: string | null
  /** El color de la foto, si lo tiene. */
  color?: string | null
  cover: boolean
}

/** Lo que dice arriba: «2 de 3 · marrón · ★ Portada». */
export function viewerTitle(photo: ViewerPhoto, at: number, count: number) {
  return [`${at + 1} de ${count}`, photo.color, photo.cover ? "★ Portada" : null]
    .filter(Boolean)
    .join(" · ")
}

/** Cuánto hay que deslizar para pasar de foto (px). */
const SWIPE = 48

export function PhotoViewer({
  photos,
  openId,
  onSelect,
  onClose,
  actions,
}: {
  photos: ViewerPhoto[]
  /** La foto que se ve; `null` es cerrado. */
  openId: string | null
  onSelect: (id: string) => void
  onClose: () => void
  /** Las acciones de abajo de la foto, para la que se ve. */
  actions?: (photo: ViewerPhoto) => ReactNode
}) {
  const found = photos.findIndex((p) => p.id === openId)
  const open = openId !== null
  // Dónde estaba la foto que se quitó: se pasa a la de ese lugar, o se cierra si no queda ninguna.
  const lastAt = useRef(0)
  if (found >= 0) lastAt.current = found
  useEffect(() => {
    if (!open || found >= 0) return
    const next = photos[Math.min(lastAt.current, photos.length - 1)]
    if (next) onSelect(next.id)
    else onClose()
  }, [open, found, photos, onSelect, onClose])

  const at = Math.max(0, found)
  const photo = photos[at]
  const count = photos.length
  const go = (to: number) => {
    const next = photos[to]
    if (next) onSelect(next.id)
  }

  // ←/→ pasan de foto; Esc lo cierra el propio Dialog. No se roba la flecha a un menú ni a un campo.
  const goRef = useRef(go)
  goRef.current = go
  const atRef = useRef(at)
  atRef.current = at
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return
      if ((e.target as HTMLElement | null)?.closest("[role=menu],input,textarea,[contenteditable=true]"))
        return
      if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return
      // En captura: el Dialog o un botón con foco no se queda con la flecha antes que el visor.
      e.preventDefault()
      e.stopPropagation()
      goRef.current(atRef.current + (e.key === "ArrowLeft" ? -1 : 1))
    }
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [open])

  // La miniatura de la foto que se ve queda a la vista.
  const strip = useRef<HTMLDivElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: al cambiar de foto
  useEffect(() => {
    const current = strip.current?.querySelector<HTMLElement>("[aria-current=true]")
    current?.scrollIntoView?.({ inline: "center", block: "nearest" })
  }, [openId])

  // Deslizar en el celular: de lado pasa de foto; hacia arriba o abajo, nada.
  const touch = useRef<{ x: number; y: number } | null>(null)

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent
        className="top-0 left-0 h-dvh w-screen max-w-none translate-x-0 translate-y-0 flex-col gap-0 rounded-none bg-neutral-950 p-0 text-white sm:max-w-none flex"
        aria-label="Foto en grande"
      >
        {photo ? (
          <>
            <div className="flex min-h-14 items-center px-4 pr-16">
              <DialogTitle className="text-sm font-medium text-white tabular-nums">
                {viewerTitle(photo, at, count)}
              </DialogTitle>
              <DialogDescription className="sr-only">
                Pasa de una foto a otra con las flechas o deslizando. Esc la cierra.
              </DialogDescription>
            </div>
            {/* biome-ignore lint/a11y/noStaticElementInteractions: deslizar es un atajo; las flechas y el teclado son la alternativa */}
            <div
              className="relative flex min-h-0 flex-1 touch-pan-y items-center justify-center px-2 sm:px-16"
              onPointerDown={(e) => {
                if (e.pointerType === "mouse") return
                touch.current = { x: e.clientX, y: e.clientY }
              }}
              onPointerUp={(e) => {
                const from = touch.current
                touch.current = null
                if (!from) return
                const dx = e.clientX - from.x
                const dy = e.clientY - from.y
                if (Math.abs(dx) < SWIPE || Math.abs(dx) < Math.abs(dy)) return
                go(at + (dx < 0 ? 1 : -1))
              }}
              onPointerCancel={() => {
                touch.current = null
              }}
            >
              {photo.src ? (
                <img
                  key={photo.id}
                  src={photo.src}
                  alt={`Foto ${at + 1} de ${count}`}
                  draggable={false}
                  className="max-h-full max-w-full select-none object-contain"
                />
              ) : (
                <div className="size-full max-w-3xl">{photo.fallback}</div>
              )}
              {count > 1 ? (
                <>
                  <Button
                    type="button"
                    variant="secondary"
                    size="icon"
                    aria-label="Foto anterior"
                    disabled={at === 0}
                    onClick={() => go(at - 1)}
                    className="absolute top-1/2 left-2 size-11 -translate-y-1/2 rounded-full max-sm:hidden"
                  >
                    <ChevronLeft aria-hidden />
                  </Button>
                  <Button
                    type="button"
                    variant="secondary"
                    size="icon"
                    aria-label="Foto siguiente"
                    disabled={at === count - 1}
                    onClick={() => go(at + 1)}
                    className="absolute top-1/2 right-2 size-11 -translate-y-1/2 rounded-full max-sm:hidden"
                  >
                    <ChevronRight aria-hidden />
                  </Button>
                </>
              ) : null}
            </div>
            {count > 1 ? (
              <div
                ref={strip}
                className="flex gap-2 overflow-x-auto px-4 py-3 [scrollbar-width:none] sm:justify-center"
              >
                {photos.map((p, j) => (
                  <button
                    key={p.id}
                    type="button"
                    aria-label={`Ver la foto ${j + 1}`}
                    aria-current={j === at ? "true" : undefined}
                    onClick={() => go(j)}
                    className={cn(
                      "size-14 shrink-0 overflow-hidden rounded-lg bg-white/10 opacity-60 outline-none ring-offset-2 ring-offset-neutral-950 transition-opacity focus-visible:ring-3 focus-visible:ring-ring max-sm:size-12",
                      j === at && "opacity-100 ring-2 ring-white",
                    )}
                  >
                    {p.thumb ? (
                      <img src={p.thumb} alt="" draggable={false} className="size-full object-cover" />
                    ) : null}
                  </button>
                ))}
              </div>
            ) : null}
            {actions ? (
              <div className="flex flex-wrap items-center justify-center gap-2 px-4 pt-1 pb-4 max-sm:pb-6">
                {actions(photo)}
              </div>
            ) : null}
          </>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
