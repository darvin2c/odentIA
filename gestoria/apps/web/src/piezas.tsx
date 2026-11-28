import { Badge, Button, cn } from "@odentia/ui"
import type { FieldControl } from "@odentia/ui-patterns"
import { useQuery } from "@tanstack/react-query"
import { ImageOff, Maximize2 } from "lucide-react"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { api } from "./lib/api"
import { type OrderStep, STEP } from "./lib/pasos"
import { type CaseState, caseTone } from "./lib/vueltas"

/** El paso de un pedido con su nombre y su tono (`lib/pasos.ts`): el mismo en toda la app. */
export function StepBadge({ step }: { step: OrderStep }) {
  return <Badge variant={STEP[step].tone}>{STEP[step].label}</Badge>
}

/** Cómo va un cambio o una devolución («Cambio por aprobar»), con el nombre que le da el servidor. */
export function CaseBadge({ stage, state }: { stage: string; state: CaseState }) {
  return <Badge variant={caseTone(state)}>{stage}</Badge>
}

/** Una imagen que se abre entera en otra pestaña, con «Ampliar» encima. */
function Expandable({
  url,
  label,
  className = "w-fit max-w-full rounded-lg",
  children,
}: {
  url: string
  label: string
  /** El tamaño del cuadro: el de la imagen (`w-fit`) o el que le da quien la usa. */
  className?: string
  children: ReactNode
}) {
  return (
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      aria-label={label}
      className={cn(
        "relative block focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30",
        className,
      )}
    >
      {children}
      <span className="absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-full bg-foreground/70 px-2 py-0.5 text-xs font-medium text-background touch:min-h-11 touch:px-3">
        <Maximize2 aria-hidden className="size-3" />
        Ampliar
      </span>
    </a>
  )
}

/**
 * Lo que gestorIA necesita y lo común no tiene: las fotos del catálogo y la captura de un pago
 * (que se piden con la sesión), achicar una foto antes de subirla y descargar un archivo.
 */
/**
 * Una foto del catálogo (o, con `path`, otra de la tienda: la de la falla o la del recojo de un
 * cambio): se pide con la sesión (no es pública) y se muestra al llegar. Con `expand`, se amplía.
 */
export function Photo({
  storeId,
  photoId,
  alt,
  className,
  path,
  expand = false,
}: {
  storeId: string
  photoId: string | null
  alt: string
  className?: string
  path?: string
  expand?: boolean
}) {
  // Se pide al acercarse a la vista: un catálogo largo no baja todas sus fotos de una vez.
  const [seen, setSeen] = useState(false)
  const holder = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    const node = holder.current
    if (!node || seen) return
    const watch = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) setSeen(true)
      },
      { rootMargin: "200px" },
    )
    watch.observe(node)
    return () => watch.disconnect()
  }, [seen])
  const blob = useQuery({
    queryKey: ["foto", storeId, path ?? photoId],
    queryFn: () => api<Blob>(path ?? `/api/tiendas/${storeId}/fotos/${photoId}`, { as: "blob" }),
    enabled: Boolean(photoId) && seen,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: 10 * 60_000,
  })
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!blob.data) return
    const next = URL.createObjectURL(blob.data)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [blob.data])
  const box = cn("shrink-0 overflow-hidden rounded-lg bg-muted", className)
  if (!photoId)
    return (
      <span className={cn(box, "flex items-center justify-center text-muted-foreground")}>
        <ImageOff className="size-4" aria-hidden />
        <span className="sr-only">Sin foto</span>
      </span>
    )
  if (!url) return <span ref={holder} className={box} />
  return expand ? (
    <Expandable url={url} label={`Ampliar: ${alt}`} className={box}>
      <img src={url} alt={alt} className="size-full object-cover" />
    </Expandable>
  ) : (
    <img src={url} alt={alt} className={cn(box, "object-cover")} />
  )
}

/**
 * Elegir una imagen dentro de `field.Control` (la captura de un pago, la foto de cómo llegó lo que
 * vuelve): se ve antes de guardar, se cambia o se quita. No sube nada: lo sube quien guarda.
 */
export function ImageFileField({
  control,
  value,
  onChange,
  alt,
}: {
  control: FieldControl
  value: File | null
  onChange: (file: File | null) => void
  alt: string
}) {
  const input = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<string | null>(null)
  useEffect(() => {
    if (!value) return setPreview(null)
    const next = URL.createObjectURL(value)
    setPreview(next)
    return () => URL.revokeObjectURL(next)
  }, [value])
  return (
    <>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => onChange(e.target.files?.[0] ?? null)}
      />
      {preview ? (
        <img src={preview} alt={alt} className="max-h-56 w-fit rounded-lg border object-contain" />
      ) : null}
      <div className="flex gap-2">
        <Button
          {...control.props}
          variant="outline"
          type="button"
          onClick={() => input.current?.click()}
        >
          {value ? "Elegir otra" : "Elegir la imagen"}
        </Button>
        {value ? (
          <Button
            variant="ghost"
            type="button"
            onClick={() => {
              onChange(null)
              if (input.current) input.current.value = ""
            }}
          >
            Quitar
          </Button>
        ) : null}
      </div>
    </>
  )
}

/**
 * Achica una foto antes de subirla (hasta 1600 px por lado, WebP o, si el navegador no lo
 * escribe, JPEG): llega más rápido y pesa menos de lo que acepta el servidor.
 */
export async function shrinkPhoto(file: File): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("No se pudo abrir esa imagen. Prueba con una foto en JPG, PNG o WebP.")
  })
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement("canvas")
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const encode = (type: string) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85))
  const webp = await encode("image/webp")
  const blob = webp?.type === "image/webp" ? webp : await encode("image/jpeg")
  if (!blob) throw new Error("No se pudo preparar la foto. Prueba con otra.")
  return blob
}

/** Descarga un archivo que llegó del servidor. */
/**
 * Una lista de renglones «lo que es / cuánto o qué pasa» en una caja con líneas (el cierre de Caja,
 * «En la puerta», «No se entregó»): `FactRow` dentro de `FactList`.
 */
export function FactList({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <dl className={cn("flex flex-col divide-y rounded-lg border text-sm", className)}>
      {children}
    </dl>
  )
}

/** Un renglón: lo que es a la izquierda; su cifra o lo que pasa, a la derecha. */
export function FactRow({
  label,
  children,
  strong,
  tone,
}: {
  label: string
  children: ReactNode
  /** La cifra que importa, más grande. */
  strong?: boolean
  /** Lo que hay que mirar (el vuelto que lleva). */
  tone?: "warning"
}) {
  return (
    <div
      className={cn(
        "flex justify-between gap-3 px-3 py-2",
        tone === "warning" ? "bg-warning-soft" : undefined,
      )}
    >
      <dt className={tone === "warning" ? "font-medium" : "text-muted-foreground"}>{label}</dt>
      <dd
        className={cn(
          "text-right tabular-nums",
          strong ? "font-heading text-lg font-bold" : "font-medium",
        )}
      >
        {children}
      </dd>
    </div>
  )
}

export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/**
 * La captura (o el voucher) de un pago, que se abre entera en otra pestaña («Ampliar»). `thumb`, la
 * miniatura del seguimiento; `large`, la imagen grande del cajón, a lo ancho de su columna.
 */
export function ReceiptImage({
  storeId,
  orderId,
  paymentId,
  size = "default",
}: {
  storeId: string
  orderId: string
  paymentId: string
  size?: "default" | "thumb" | "large"
}) {
  const blob = useQuery({
    queryKey: ["captura", storeId, paymentId],
    queryFn: () =>
      api<Blob>(`/api/tiendas/${storeId}/pedidos/${orderId}/pagos/${paymentId}/captura`, {
        as: "blob",
      }),
    staleTime: Number.POSITIVE_INFINITY,
  })
  const [url, setUrl] = useState<string | null>(null)
  useEffect(() => {
    if (!blob.data) return
    const next = URL.createObjectURL(blob.data)
    setUrl(next)
    return () => URL.revokeObjectURL(next)
  }, [blob.data])
  if (blob.isError)
    return (
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        <ImageOff className="size-4" aria-hidden /> No se pudo abrir la captura
      </span>
    )
  const box = {
    default: "max-h-64",
    thumb: "max-h-44 w-32",
    large: "max-h-[28rem] w-full",
  }[size]
  return url ? (
    <Expandable url={url} label="Ampliar la captura del pago">
      <img
        src={url}
        alt="Captura del pago"
        className={cn("rounded-lg border bg-muted object-contain", box)}
      />
    </Expandable>
  ) : (
    <span
      className={cn(
        "block animate-pulse rounded-lg bg-muted",
        size === "large" ? "h-72 w-full" : size === "thumb" ? "h-44 w-32" : "h-24 w-40",
      )}
    />
  )
}
