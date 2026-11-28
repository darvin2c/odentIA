import { Badge, cn } from "@odentia/ui"
import { useQuery } from "@tanstack/react-query"
import { ImageOff, Maximize2 } from "lucide-react"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { api } from "./lib/api"
import { type OrderStep, STEP } from "./lib/pasos"

/** El paso de un pedido con su nombre y su tono (`lib/pasos.ts`): el mismo en toda la app. */
export function StepBadge({ step }: { step: OrderStep }) {
  return <Badge variant={STEP[step].tone}>{STEP[step].label}</Badge>
}

/**
 * Lo que gestorIA necesita y lo común no tiene: las fotos del catálogo y la captura de un pago
 * (que se piden con la sesión), achicar una foto antes de subirla y descargar un archivo.
 */
/** Una foto del catálogo: se pide con la sesión (no es pública) y se muestra al llegar. */
export function Photo({
  storeId,
  photoId,
  alt,
  className,
}: {
  storeId: string
  photoId: string | null
  alt: string
  className?: string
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
    queryKey: ["foto", storeId, photoId],
    queryFn: () => api<Blob>(`/api/tiendas/${storeId}/fotos/${photoId}`, { as: "blob" }),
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
  return url ? (
    <img src={url} alt={alt} className={cn(box, "object-cover")} />
  ) : (
    <span ref={holder} className={box} />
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
    <a
      href={url}
      target="_blank"
      rel="noreferrer"
      aria-label="Ampliar la captura del pago"
      className="relative block w-fit max-w-full rounded-lg focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30"
    >
      <img
        src={url}
        alt="Captura del pago"
        className={cn("rounded-lg border bg-muted object-contain", box)}
      />
      <span className="absolute bottom-2 left-2 inline-flex items-center gap-1 rounded-full bg-foreground/70 px-2 py-0.5 text-xs font-medium text-background">
        <Maximize2 aria-hidden className="size-3" />
        Ampliar
      </span>
    </a>
  ) : (
    <span
      className={cn(
        "block animate-pulse rounded-lg bg-muted",
        size === "large" ? "h-72 w-full" : size === "thumb" ? "h-44 w-32" : "h-24 w-40",
      )}
    />
  )
}
