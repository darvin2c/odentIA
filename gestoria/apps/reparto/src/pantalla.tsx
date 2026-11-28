import { Button, buttonVariants, cn } from "@odentia/ui"
import { useQuery } from "@tanstack/react-query"
import { ArrowLeft, Camera, Check, Lock, Navigation, Package, Phone, RotateCcw } from "lucide-react"
import { type ReactNode, useEffect, useRef, useState } from "react"
import { type CourierOrder, imageURL, productPhotoPath } from "./lib/api"
import { PhotoError, shrinkPhoto } from "./lib/fotos"
import { addressText, firstName, mapURL, telURL } from "./lib/hoy"

/**
 * Las piezas de cada acción del repartidor (lienzo de Pedidos, tablero 08; decisión 2): cada acción
 * abre su pantalla completa. Arriba «← Volver», la clienta, el número y la dirección con «Llamar» y
 * «Abrir el mapa»; en el medio, grande, lo que cobra, lo que entrega con su foto, la foto que hay
 * que tomar y las opciones a un dedo; abajo, fijo, el botón que confirma, apagado hasta que está
 * todo y diciendo qué falta. Ningún botón actúa en un toque: la confirmación es esa pantalla.
 */

export function Screen({
  order,
  title,
  onBack,
  footer,
  children,
}: {
  order?: CourierOrder
  title: string
  onBack: () => void
  footer: ReactNode
  children: ReactNode
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => ref.current?.focus(), [])
  return (
    <div
      ref={ref}
      tabIndex={-1}
      role="dialog"
      aria-modal="true"
      aria-label={order ? `${title} · ${order.number} · ${order.customerName}` : title}
      className="absolute inset-0 z-20 flex flex-col bg-background outline-none"
    >
      <div className="flex flex-col gap-2 border-b bg-card px-3 pt-[max(0.5rem,env(safe-area-inset-top))] pb-3">
        <span className="flex items-center gap-2">
          <Button variant="ghost" className="-ml-1 h-11 px-2 text-[15px]" onClick={onBack}>
            <ArrowLeft aria-hidden />
            Volver
          </Button>
          <span className="ml-auto text-sm font-semibold">{title}</span>
        </span>
        {order ? <CustomerBar order={order} /> : null}
      </div>
      <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4">{children}</div>
      <div className="flex flex-col gap-1.5 border-t bg-card p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        {footer}
      </div>
    </div>
  )
}

/** La clienta, el número y la dirección, con «Llamar» y «Abrir el mapa». */
function CustomerBar({ order }: { order: CourierOrder }) {
  return (
    <>
      <span className="px-1">
        <b className="block text-lg leading-tight">{order.customerName}</b>
        <span className="text-sm text-muted-foreground">
          {order.number} · {addressText(order)}
        </span>
        {order.notes ? (
          <span className="block text-sm text-muted-foreground">{order.notes}</span>
        ) : null}
      </span>
      <span className="flex gap-2">
        {order.phone ? (
          <a
            href={telURL(order.phone)}
            className={cn(buttonVariants({ variant: "outline" }), "h-11 flex-1")}
            aria-label={`Llamar a ${firstName(order.customerName)}`}
          >
            <Phone aria-hidden />
            Llamar
          </a>
        ) : null}
        {order.trip === "reparto" && order.address ? (
          <a
            href={mapURL(order)}
            target="_blank"
            rel="noreferrer"
            className={cn(buttonVariants({ variant: "outline" }), "h-11 flex-1")}
          >
            <Navigation aria-hidden />
            Abrir el mapa
          </a>
        ) : null}
      </span>
    </>
  )
}

/** La foto de un producto de su pedido (pide sesión: se baja con la cuenta). */
export function ProductImage({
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
  const url = useQuery({
    queryKey: ["foto", storeId, photoId],
    queryFn: () => imageURL(productPhotoPath(storeId, photoId!)),
    enabled: Boolean(photoId),
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  })
  if (!url.data)
    return (
      <span
        className={cn("flex items-center justify-center rounded-lg bg-muted", className)}
        aria-hidden
      >
        <Package className="size-6 text-muted-foreground" />
      </span>
    )
  return <img src={url.data} alt={alt} className={cn("rounded-lg object-cover", className)} />
}

/** Lo que entrega, con su foto grande. */
export function Products({
  title,
  storeId,
  order,
}: {
  title: string
  storeId: string
  order: CourierOrder
}) {
  if (order.lines.length === 0) return null
  return (
    <section className="flex flex-col gap-2">
      <b className="text-sm">{title}</b>
      {order.lines.map((line, index) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: las líneas del pedido no cambian de orden.
          key={index}
          className="flex items-center gap-3 rounded-xl border bg-card p-2"
        >
          <ProductImage
            storeId={storeId}
            photoId={line.photoId}
            alt=""
            className="size-20 shrink-0"
          />
          <span className="text-[15px]">
            <b className="block">{line.name}</b>
            {line.variant === "Única" ? null : line.variant}
            {line.quantity > 1 ? ` · ${line.quantity} unidades` : ""}
          </span>
        </span>
      ))}
    </section>
  )
}

/**
 * Una opción grande, a un dedo (cómo pagó): un botón de radio de verdad (flechas y espacio con el
 * teclado, y el lector de pantalla lo dice), con la tarjeta entera para tocar.
 */
export function Choice({
  name,
  active,
  onChoose,
  icon,
  title,
  detail,
}: {
  /** El grupo de opciones al que pertenece. */
  name: string
  active: boolean
  onChoose: () => void
  icon?: ReactNode
  title: string
  detail?: string
}) {
  return (
    <label
      className={cn(
        "flex min-h-14 cursor-pointer items-center gap-3 rounded-xl border bg-card px-3 py-2.5 text-left has-[:focus-visible]:ring-3 has-[:focus-visible]:ring-ring/40",
        active && "border-primary bg-primary-soft ring-2 ring-primary",
      )}
    >
      <input type="radio" name={name} checked={active} onChange={onChoose} className="sr-only" />
      {icon}
      <span className="min-w-0 flex-1">
        <b className="block text-[15px]">{title}</b>
        {detail ? <span className="text-sm text-muted-foreground">{detail}</span> : null}
      </span>
      <span
        className={cn(
          "flex size-6 shrink-0 items-center justify-center rounded-full border-2",
          active
            ? "border-primary bg-primary text-primary-foreground"
            : "border-muted-foreground/40",
        )}
        aria-hidden
      >
        {active ? <Check className="size-4" /> : null}
      </span>
    </label>
  )
}

/**
 * La foto que hay que tomar: un botón de cámara grande y, ya tomada, la foto con «Volver a tomar».
 * En el celular abre la cámara de atrás; en una computadora, elegir un archivo.
 */
export function PhotoTaker({
  what,
  photo,
  onPhoto,
}: {
  what: string
  photo: Blob | null
  onPhoto: (photo: Blob | null) => void
}) {
  const input = useRef<HTMLInputElement>(null)
  const [preview, setPreview] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    if (!photo) return setPreview(null)
    const url = URL.createObjectURL(photo)
    setPreview(url)
    return () => URL.revokeObjectURL(url)
  }, [photo])
  const take = () => input.current?.click()
  return (
    <div className="flex flex-col gap-2">
      <input
        ref={input}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={async (event) => {
          const file = event.target.files?.[0]
          event.target.value = ""
          if (!file) return
          setBusy(true)
          setProblem(null)
          try {
            onPhoto(await shrinkPhoto(file))
          } catch (error) {
            setProblem(error instanceof PhotoError ? error.message : "No pudimos abrir la foto.")
          } finally {
            setBusy(false)
          }
        }}
      />
      {preview ? (
        <>
          <img
            src={preview}
            alt={`La foto ${what}`}
            className="mx-auto max-h-72 w-auto max-w-full rounded-xl border object-contain"
          />
          <Button variant="outline" className="h-12" onClick={take}>
            <RotateCcw aria-hidden />
            Volver a tomar la foto
          </Button>
        </>
      ) : (
        <button
          type="button"
          onClick={take}
          disabled={busy}
          className="flex h-32 flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed border-primary/50 bg-primary-soft text-[15px] font-semibold text-primary-soft-foreground disabled:opacity-60"
        >
          <Camera className="size-10" aria-hidden />
          {busy ? "Preparando la foto…" : `Tomar la foto ${what}`}
        </button>
      )}
      {problem ? (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      ) : null}
    </div>
  )
}

/** El botón de abajo: se activa solo cuando está todo; si falta algo, lo dice. */
export function Confirm({
  missing,
  children,
  onConfirm,
  busy = false,
}: {
  missing?: string | null
  children: ReactNode
  onConfirm: () => void
  busy?: boolean
}) {
  return (
    <>
      {missing ? (
        <span className="text-center text-sm text-muted-foreground">{missing}</span>
      ) : null}
      <Button
        className="h-14 w-full text-base"
        disabled={Boolean(missing) || busy}
        onClick={onConfirm}
      >
        {missing ? <Lock aria-hidden /> : <Check aria-hidden />}
        {children}
      </Button>
    </>
  )
}
