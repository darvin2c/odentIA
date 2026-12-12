import { Badge, Button, cn } from "@shared/ui"
import { Dialog, DialogContent, DialogTitle } from "@shared/ui/components/dialog"
import { type FieldControl, SubmitButton } from "@shared/ui-patterns"
import { useQuery } from "@tanstack/react-query"
import { CircleAlert, FileText, ImageOff, Maximize2, ScanSearch, TriangleAlert } from "lucide-react"
import { type ReactNode, useEffect, useId, useRef, useState } from "react"
import { api } from "./lib/api"
import { addressParts } from "./lib/customers"
import { type OrderStep, STEP } from "./lib/order-steps"
import type { CheckDifference, CheckField, OrderPayment } from "./lib/orders"
import { type CaseState, caseTone } from "./lib/return-cases"
import { money } from "./lib/store"

/**
 * El cobro aparte de la etapa (`chargeLabel`): verde si está pagado, ámbar si falta algo y rojo si
 * es el viaje que no se entregó y va a su saldo.
 */
export function ChargeText({
  charge,
}: {
  charge: { text: string; tone: "ok" | "due" | "danger" } | null
}) {
  if (!charge) return null
  return (
    <span
      className={cn(
        "font-medium tabular-nums",
        charge.tone === "ok"
          ? "text-success"
          : charge.tone === "danger"
            ? "text-destructive"
            : "text-warning",
      )}
    >
      {charge.text}
    </span>
  )
}

/** El paso de un pedido con su nombre y su tono (`lib/order-steps.ts`): el mismo en toda la app. */
export function StepBadge({ step }: { step: OrderStep }) {
  return <Badge variant={STEP[step].tone}>{STEP[step].label}</Badge>
}

/** Cómo va un cambio o una devolución («Cambio por aprobar»), con el nombre que le da el servidor. */
export function CaseBadge({ stage, state }: { stage: string; state: CaseState }) {
  return <Badge variant={caseTone(state)}>{stage}</Badge>
}

/** Una imagen que se abre en grande con un toque, sin salir, con «Ampliar» encima. */
function Expandable({
  url,
  label,
  title,
  className = "w-fit max-w-full rounded-lg",
  children,
}: {
  url: string
  label: string
  /** El título de la imagen en grande. */
  title: string
  /** El tamaño del cuadro: el de la imagen (`w-fit`) o el que le da quien la usa. */
  className?: string
  children: ReactNode
}) {
  const [big, setBig] = useState(false)
  return (
    <>
      <button
        type="button"
        aria-label={label}
        onClick={() => setBig(true)}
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
      </button>
      <Dialog open={big} onOpenChange={setBig}>
        <DialogContent className="max-h-[92dvh] gap-3 p-3 sm:max-w-2xl">
          <DialogTitle className="px-2 pt-1">{title}</DialogTitle>
          <img
            src={url}
            alt={`${title}, en grande`}
            className="max-h-[80dvh] w-full rounded-lg object-contain"
          />
        </DialogContent>
      </Dialog>
    </>
  )
}

/** Un grupo de un formulario que ocupa la página: su título, una línea y sus campos. */
export function FormSection({
  title,
  description,
  className,
  children,
}: {
  title: string
  description?: string
  className?: string
  children: ReactNode
}) {
  const id = useId()
  return (
    <section
      aria-labelledby={id}
      className={cn(
        "elevated flex min-w-0 flex-col gap-3 rounded-xl border bg-card p-4 sm:p-5",
        className,
      )}
    >
      <div className="flex flex-col gap-0.5">
        <h2 id={id} className="text-base font-semibold">
          {title}
        </h2>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {children}
    </section>
  )
}

/**
 * La barra de un formulario largo que ocupa la página (Datos de la tienda y Tu marca): aparece al
 * cambiar algo y guarda todo de una vez. Va dentro del `form`: «Guardar» lo envía.
 */
export function UnsavedBar({
  error,
  pending,
  onDiscard,
}: {
  error: string | null | undefined
  pending: boolean
  onDiscard: () => void
}) {
  return (
    <section
      aria-label="Cambios sin guardar"
      className="sticky bottom-3 z-10 flex flex-wrap items-center gap-3 rounded-xl bg-foreground p-3 pl-4 text-background shadow-lg"
    >
      <span className="w-full text-sm font-medium sm:mr-auto sm:w-auto">
        Tienes cambios sin guardar
      </span>
      {error ? (
        <span role="alert" className="basis-full text-sm text-background/90 sm:order-first">
          <CircleAlert aria-hidden className="mr-1.5 inline size-4" />
          {error}
        </span>
      ) : null}
      <Button
        type="button"
        variant="outline"
        className="min-h-11 flex-1 border-background/30 bg-transparent text-background hover:bg-background/10 hover:text-background sm:flex-none"
        disabled={pending}
        onClick={onDiscard}
      >
        Descartar
      </Button>
      <SubmitButton type="submit" className="min-h-11 flex-1 sm:flex-none" pending={pending}>
        Guardar
      </SubmitButton>
    </section>
  )
}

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
  // Se vuelve a mirar si la foto llega después (antes no había dónde observar).
  // biome-ignore lint/correctness/useExhaustiveDependencies: photoId cambia qué se dibuja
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
  }, [seen, photoId])
  const blob = useQuery({
    queryKey: ["foto", storeId, path ?? photoId],
    queryFn: () => api<Blob>(path ?? `/api/stores/${storeId}/photos/${photoId}`, { as: "blob" }),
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
    <Expandable url={url} label={`Ampliar: ${alt}`} title={alt} className={box}>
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
  pdf = false,
}: {
  control: FieldControl
  value: File | null
  onChange: (file: File | null) => void
  alt: string
  /** También acepta un PDF (la captura del equipo): se muestra su nombre, sin vista previa. */
  pdf?: boolean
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
        accept={
          pdf
            ? "image/jpeg,image/png,image/webp,application/pdf"
            : "image/jpeg,image/png,image/webp"
        }
        className="sr-only"
        tabIndex={-1}
        aria-hidden
        onChange={(e) => onChange(e.target.files?.[0] ?? null)}
      />
      {value?.type === "application/pdf" ? (
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <FileText aria-hidden className="size-4 shrink-0" />
          <span className="min-w-0 [overflow-wrap:anywhere]">{value.name}</span>
        </p>
      ) : preview ? (
        <img src={preview} alt={alt} className="max-h-56 w-fit rounded-lg border object-contain" />
      ) : null}
      <div className="flex gap-2">
        <Button
          {...control.props}
          variant="outline"
          type="button"
          onClick={() => input.current?.click()}
        >
          {value ? "Elegir otra" : pdf ? "Elegir la imagen o el PDF" : "Elegir la imagen"}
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
 * La dirección de una foto de la tienda para mostrarla o leer sus colores: la misma que pide
 * `Photo`, una sola vez por foto. Vacía mientras llega.
 */
export function usePhotoUrl(storeId: string, photoId: string | null): string | null {
  const blob = useQuery({
    queryKey: ["foto", storeId, photoId],
    queryFn: () => api<Blob>(`/api/stores/${storeId}/photos/${photoId}`, { as: "blob" }),
    enabled: Boolean(photoId),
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
  return photoId ? url : null
}

/**
 * Achica una foto antes de subirla (hasta 1600 px por lado, WebP o, si el navegador no lo
 * escribe, JPEG): llega más rápido y pesa menos de lo que acepta el servidor.
 */
export async function shrinkPhoto(
  file: File,
  /** El lado más largo y el formato: Jev mira hasta 1568 px y solo JPG o PNG. */
  options: { max?: number; jpeg?: boolean } = {},
): Promise<Blob> {
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error("No se pudo abrir esa imagen. Prueba con una foto en JPG, PNG o WebP.")
  })
  const scale = Math.min(1, (options.max ?? 1600) / Math.max(bitmap.width, bitmap.height))
  const canvas = document.createElement("canvas")
  canvas.width = Math.round(bitmap.width * scale)
  canvas.height = Math.round(bitmap.height * scale)
  canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
  bitmap.close()
  const encode = (type: string) =>
    new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, type, 0.85))
  const webp = options.jpeg ? null : await encode("image/webp")
  const blob = webp?.type === "image/webp" ? webp : await encode("image/jpeg")
  if (!blob) throw new Error("No se pudo preparar la foto. Prueba con otra.")
  return blob
}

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

/** Descarga un archivo que llegó del servidor. */
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/**
 * La captura (o el voucher) de un pago, que se abre en grande con un toque, sin salir («Ampliar»).
 * `thumb`, la miniatura del seguimiento; `large`, la imagen grande del cajón, a lo ancho de su
 * columna.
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
      api<Blob>(`/api/stores/${storeId}/orders/${orderId}/payments/${paymentId}/image`, {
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
  // El pago puede traer un PDF en vez de una imagen: se abre en otra pestaña.
  if (url && blob.data?.type === "application/pdf")
    return (
      <Button
        variant="outline"
        size="sm"
        className="self-start"
        render={<a href={url} target="_blank" rel="noreferrer" />}
      >
        <FileText aria-hidden />
        Ver el PDF de la captura
      </Button>
    )
  return url ? (
    <Expandable url={url} label="Ampliar la captura del pago" title="Captura del pago">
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

const DIFFERENCE_TEXT: Record<CheckDifference, (payment: OrderPayment, cur: string) => string> = {
  not_payment: () => "no parece la constancia de un pago hecho",
  amount: (p, cur) => `el monto no parece ser ${money(p.amountCents, cur)}, lo anotado`,
  holder: (p) => `no parece ir al titular de tu medio ${p.methodName}`,
  date: () => "la fecha no parece de este pedido",
}

const FIELD_WORD: Record<CheckField, string> = {
  amount: "el monto",
  holder: "el nombre",
  date: "la fecha",
}
const FIELDS: CheckField[] = ["amount", "holder", "date"]

/** «el monto, el nombre y la fecha», o «el monto ni la fecha» con `ni`. */
function wordsOf(fields: CheckField[], last: "y" | "ni") {
  const words = fields.map((f) => FIELD_WORD[f])
  return words.length > 1 ? `${words.slice(0, -1).join(", ")} ${last} ${words.at(-1)}` : words[0]
}

const STATUS_WORD: Record<OrderPayment["status"], string> = {
  to_confirm: "por confirmar",
  confirmed: "confirmado",
  mismatch: "no coincide",
}

/**
 * Lo que dice la lectura de la captura (mesa «Imágenes en gestorIA»): un aviso para quien
 * confirma, nunca una confirmación. Nunca muestra lo leído (un «muestra S/ 99» respaldaría un
 * Yape falso bien hecho): solo qué se ve distinto, y siempre la prueba real, la cuenta de la
 * tienda. La misma pieza en el pedido y en Despachos; `id` la liga al botón de confirmar
 * (`aria-describedby`).
 */
export function ReceiptCheckNote({
  id,
  payment,
  currency,
}: {
  id: string
  payment: OrderPayment
  currency: string
}) {
  const check = payment.check
  if (!check && payment.repeated.length === 0) return null
  const proof = "Confírmalo solo si el pago está en la cuenta de la tienda."
  const differences = check?.state === "read" ? check.differences : []
  const checked = check?.state === "read" ? check.checked : []
  // Lo que no se leyó se dice: nunca se da por revisado lo que no se comparó.
  const unread = FIELDS.filter((f) => !checked.includes(f))
  const unreadText = unread.length ? ` No se pudo leer ${wordsOf(unread, "ni")}.` : ""
  const warn =
    differences.length > 0 ||
    check?.state === "unreadable" ||
    (check?.state === "read" && checked.length === 0) ||
    payment.repeated.length > 0
  return (
    <div
      id={id}
      className={cn(
        "flex gap-2 rounded-lg border px-3 py-2 text-sm",
        warn ? "border-warning/40 bg-warning-soft" : "bg-surface-muted",
      )}
    >
      {warn ? (
        <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
      ) : (
        <ScanSearch className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
      )}
      <div className="flex flex-col gap-1">
        {payment.repeated.map((r) => (
          <p key={r.orderId}>
            {r.by === "imagen" ? "Esta misma captura" : "Este número de operación"} ya se anotó en
            el pedido {r.number} ({STATUS_WORD[r.status]}).
          </p>
        ))}
        {check?.state === "revisando" ? (
          <p className="text-muted-foreground">Revisando la captura…</p>
        ) : check?.state === "unreadable" ? (
          <p>No se pudo revisar la captura: mírala tú.</p>
        ) : check?.state === "read" ? (
          differences.length ? (
            <p>
              En la captura se ve distinto:{" "}
              {differences.map((d) => DIFFERENCE_TEXT[d](payment, currency)).join("; ")}.
              {unreadText} {proof}
            </p>
          ) : checked.length ? (
            <p>
              Lectura de la captura: no se ve nada distinto en {wordsOf(checked, "ni")}.{unreadText}{" "}
              {proof}
            </p>
          ) : (
            <p>No se pudo leer el monto, el nombre ni la fecha de la captura: mírala tú. {proof}</p>
          )
        ) : null}
      </div>
    </div>
  )
}

/** Una dirección con su ubicación: el texto y «Ver en el mapa», sin el enlace crudo. */
export function AddressText({ address }: { address: string | null | undefined }) {
  if (!address) return null
  const { text, mapUrl } = addressParts(address)
  return (
    <>
      {text}
      {mapUrl ? (
        <>
          {text ? " · " : null}
          <a
            className="text-primary underline-offset-4 hover:underline"
            href={mapUrl}
            target="_blank"
            rel="noreferrer"
          >
            Ver en el mapa
          </a>
        </>
      ) : null}
    </>
  )
}
