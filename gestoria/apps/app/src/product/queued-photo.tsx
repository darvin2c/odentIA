import { Button, cn } from "@odentia/ui"
import { ImageOff, Loader2 } from "lucide-react"
import { FAILED_ACTION, type QueuedPhoto, STATE_LABEL } from "../lib/photo-queue"

/** «1,2» MB, con coma, como se lee en Perú. */
const mb = (bytes: number) =>
  (bytes / 1_000_000).toLocaleString("es-PE", {
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  })

/**
 * Una foto que todavía no está en el producto (tablero 03): dice lo suyo en la misma foto. Mientras
 * sube, cuánto va de verdad («62 % · 1,2 de 1,9 MB», con su barra; lienzo «La ficha que vende»,
 * tablero 01); si no subió, en rojo, con su única acción. Nunca hay dos avisos por la misma foto.
 * La usan la ficha, «Nuevo producto» y «Cargar muchos».
 */
export function QueuedPhotoTile({
  item,
  onRetry,
  onRemove,
  onReplace,
  className,
}: {
  item: QueuedPhoto
  onRetry: () => void
  onRemove: () => void
  /** «Elegir otra»: abre el selector; la que pesa demasiado se quita. */
  onReplace: () => void
  className?: string
}) {
  const action = FAILED_ACTION[item.state]
  const label = STATE_LABEL[item.state]
  const busy = item.state === "uploading" || item.state === "retrying"
  const percent = Math.round(item.progress * 100)
  const size = item.blob?.size ?? 0
  return (
    // biome-ignore lint/a11y/useSemanticElements: una casilla más de la lista de fotos
    <div
      role="listitem"
      aria-label={`Foto nueva: ${label}`}
      className={cn(
        "relative aspect-square overflow-hidden rounded-xl bg-muted",
        action && "ring-2 ring-destructive",
        className,
      )}
    >
      {item.preview ? (
        <img
          src={item.preview}
          alt=""
          className={cn("size-full object-cover", !action && "opacity-60")}
        />
      ) : (
        <span className="flex size-full items-center justify-center text-muted-foreground">
          <ImageOff className="size-6" aria-hidden />
        </span>
      )}
      <span
        className={cn(
          "absolute inset-x-2 bottom-2 flex flex-col gap-1.5 rounded-lg px-2 py-1.5 text-xs font-medium backdrop-blur",
          action ? "bg-destructive text-destructive-foreground" : "bg-background/90",
        )}
      >
        <span className="flex items-center gap-1.5" aria-live="polite">
          {busy ? <Loader2 className="size-3.5 motion-safe:animate-spin" aria-hidden /> : null}
          {label}
          {busy ? <span className="ml-auto tabular-nums">{percent} %</span> : null}
        </span>
        {busy ? (
          <>
            <span
              role="progressbar"
              aria-label="Cuánto va subido"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              className="h-1.5 overflow-hidden rounded-full bg-muted"
            >
              <span
                className="block h-full rounded-full bg-primary transition-[width] duration-200 motion-reduce:transition-none"
                style={{ width: `${percent}%` }}
              />
            </span>
            {size ? (
              <span className="tabular-nums text-muted-foreground">
                {mb(size * item.progress)} de {mb(size)} MB
              </span>
            ) : null}
          </>
        ) : null}
        {action ? (
          <Button
            type="button"
            size="xs"
            variant="secondary"
            className="touch:h-11 w-full"
            onClick={action === "retry" ? onRetry : action === "replace" ? onReplace : onRemove}
          >
            {action === "retry" ? "Reintentar" : action === "replace" ? "Elegir otra" : "Quitar"}
          </Button>
        ) : null}
      </span>
    </div>
  )
}
