import { Badge, Button, cn } from "@odentia/ui"
import { Camera, ImagePlus, Star } from "lucide-react"
import { type ComponentProps, forwardRef, type ReactNode } from "react"
import { MAX_PHOTOS } from "../lib/media"
import { Swatch } from "./parts"

/**
 * Las piezas de las fotos que comparten la ficha y «Producto nuevo» (lienzo «Catálogo, todos saben
 * lo que falta», tablero 05): una fila que se acomoda en cuadros fijos (132 px en la computadora;
 * 3 por fila en el celular), la portada del mismo tamaño, el color bajo cada foto y «Agregar» como
 * un cuadro más. Sin fotos, un recuadro de inicio en lugar de cuadros vacíos.
 */

/** La fila de cuadros: 3 por fila en el celular y cuadros de 8,25 rem (132 px) desde `sm`. */
export const PhotoGrid = forwardRef<HTMLDivElement, ComponentProps<"div">>(function PhotoGrid(
  { className, ...props },
  ref,
) {
  return (
    <div
      ref={ref}
      className={cn(
        "relative grid grid-cols-3 gap-2 sm:grid-cols-[repeat(auto-fill,8.25rem)]",
        className,
      )}
      {...props}
    />
  )
})

/** El cuadro de una foto: cuadrado, con su portada y lo que la IA o la subida le ponen encima. */
export function PhotoFrame({
  cover,
  studying,
  className,
  children,
}: {
  cover?: boolean
  /** La IA la está mirando: borde que respira (el escáner va dentro, en `children`). */
  studying?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <div
      className={cn(
        "relative aspect-square overflow-hidden rounded-xl bg-muted",
        studying && "escaner-marco",
        className,
      )}
    >
      {children}
      {cover ? (
        <Badge
          variant="secondary"
          className="pointer-events-none absolute top-1.5 left-1.5 bg-background/90 backdrop-blur"
        >
          <Star aria-hidden />
          Portada
        </Badge>
      ) : null}
    </div>
  )
}

/** Lo que va bajo cada foto: su color (o nada, y el lugar queda para que las filas no bailen). */
export function PhotoCaption({
  color,
  children,
}: {
  color?: { value: string; hex: string | null; hex2?: string | null } | null
  children?: ReactNode
}) {
  return (
    <span className="flex h-5 min-w-0 items-center gap-1.5 text-xs text-muted-foreground">
      {color ? (
        <>
          <Swatch hex={color.hex} hex2={color.hex2} className="size-3" />
          <span className="truncate">{color.value}</span>
        </>
      ) : (
        children
      )}
    </span>
  )
}

/** «Agregar», un cuadro más: primero en el celular (siempre a mano), al final en la computadora. */
export function AddTile({
  label = "Agregar",
  disabled,
  onClick,
}: {
  label?: string
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <div className="flex flex-col gap-1 max-md:-order-1 md:order-last">
      <button
        type="button"
        disabled={disabled}
        onClick={onClick}
        className="flex aspect-square w-full flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-input-border px-1 text-center text-xs font-medium text-muted-foreground outline-none transition-colors hover:border-primary/50 hover:bg-primary-soft/40 hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/40 disabled:opacity-60"
      >
        <ImagePlus className="size-5" aria-hidden />
        {label}
      </button>
      <span className="h-5" aria-hidden />
    </div>
  )
}

/**
 * Sin fotos: un recuadro que invita a empezar, con la cámara y la galería (y, en la computadora,
 * soltar o pegar). Nada de cuadros vacíos. `children` va debajo (en «Producto nuevo», «o complétalo
 * a mano»).
 */
export function PhotoStart({
  onCamera,
  onGallery,
  disabled,
  desktopHint = true,
}: {
  onCamera: () => void
  onGallery: () => void
  disabled?: boolean
  /** En la computadora se pueden soltar o pegar: se dice. */
  desktopHint?: boolean
}) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-2xl border-2 border-dashed border-input-border px-4 py-8 text-center">
      <ImagePlus className="size-7 text-muted-foreground" aria-hidden />
      <div className="flex flex-col gap-1">
        <p className="text-base font-semibold">Sube las fotos del producto</p>
        <p className="text-sm text-muted-foreground">
          La IA las mira y te propone el nombre, la descripción y lo que se ve.
        </p>
      </div>
      <div className="grid w-full max-w-sm grid-cols-2 gap-2">
        <Button
          type="button"
          className="max-sm:min-h-11"
          disabled={disabled}
          onClick={onCamera}
        >
          <Camera aria-hidden />
          Tomar foto
        </Button>
        <Button
          type="button"
          variant="outline"
          className="max-sm:min-h-11"
          disabled={disabled}
          onClick={onGallery}
        >
          <ImagePlus aria-hidden />
          Galería
        </Button>
      </div>
      <p className="text-xs text-muted-foreground">
        Hasta {MAX_PHOTOS} fotos; la primera es la portada.
        {desktopHint ? (
          <span className="max-md:hidden"> O suéltalas aquí, o pégalas con Ctrl+V.</span>
        ) : null}
      </p>
    </div>
  )
}
