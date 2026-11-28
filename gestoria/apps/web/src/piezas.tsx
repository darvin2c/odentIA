import { Button, cn } from "@odentia/ui"
import { Dialog, DialogContent, DialogTitle } from "@odentia/ui/components/dialog"
import { SubmitButton } from "@odentia/ui-patterns"
import { useQuery } from "@tanstack/react-query"
import { CircleAlert, ImageOff, ScanSearch, TriangleAlert } from "lucide-react"
import { type ReactNode, useEffect, useId, useRef, useState } from "react"
import { api } from "./lib/api"
import type { CheckDifference, CheckField, OrderPayment } from "./lib/pedidos"
import { money } from "./lib/tienda"

/**
 * Lo que gestorIA necesita y lo común no tiene: las fotos del catálogo y la captura de un pago
 * (que se piden con la sesión), achicar una foto antes de subirla, descargar un archivo y las
 * partes de un formulario que ocupa la página: sus grupos y la barra de «Tienes cambios sin
 * guardar».
 */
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
 * La dirección de una foto de la tienda para mostrarla o leer sus colores: la misma que pide
 * `Photo`, una sola vez por foto. Vacía mientras llega.
 */
export function usePhotoUrl(storeId: string, photoId: string | null): string | null {
  const blob = useQuery({
    queryKey: ["foto", storeId, photoId],
    queryFn: () => api<Blob>(`/api/tiendas/${storeId}/fotos/${photoId}`, { as: "blob" }),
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

/** Descarga un archivo que llegó del servidor. */
export function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob)
  const link = document.createElement("a")
  link.href = url
  link.download = name
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

/** La captura (o el voucher) de un pago, que se abre en grande con un toque, sin salir. */
export function ReceiptImage({
  storeId,
  orderId,
  paymentId,
}: {
  storeId: string
  orderId: string
  paymentId: string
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
  const [big, setBig] = useState(false)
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
  return url ? (
    <>
      <button
        type="button"
        className="block w-fit rounded-lg focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
        onClick={() => setBig(true)}
        aria-label="Ver la captura en grande"
      >
        <img
          src={url}
          alt="Captura del pago"
          className="max-h-64 rounded-lg border object-contain"
        />
      </button>
      <Dialog open={big} onOpenChange={setBig}>
        <DialogContent className="max-h-[92dvh] gap-3 p-3 sm:max-w-2xl">
          <DialogTitle className="px-2 pt-1">Captura del pago</DialogTitle>
          <img
            src={url}
            alt="Captura del pago, en grande"
            className="max-h-[80dvh] w-full rounded-lg object-contain"
          />
        </DialogContent>
      </Dialog>
    </>
  ) : (
    <span className="block h-24 w-40 animate-pulse rounded-lg bg-muted" />
  )
}

const DIFFERENCE_TEXT: Record<CheckDifference, (payment: OrderPayment, cur: string) => string> = {
  no_es_pago: () => "no parece la constancia de un pago hecho",
  monto: (p, cur) => `el monto no parece ser ${money(p.amountCents, cur)}, lo anotado`,
  titular: (p) => `no parece ir al titular de tu medio ${p.methodName}`,
  fecha: () => "la fecha no parece de este pedido",
}

const FIELD_WORD: Record<CheckField, string> = {
  monto: "el monto",
  titular: "el nombre",
  fecha: "la fecha",
}
const FIELDS: CheckField[] = ["monto", "titular", "fecha"]

/** «el monto, el nombre y la fecha», o «el monto ni la fecha» con `ni`. */
function wordsOf(fields: CheckField[], last: "y" | "ni") {
  const words = fields.map((f) => FIELD_WORD[f])
  return words.length > 1 ? `${words.slice(0, -1).join(", ")} ${last} ${words.at(-1)}` : words[0]
}

const STATUS_WORD: Record<OrderPayment["status"], string> = {
  por_confirmar: "por confirmar",
  confirmado: "confirmado",
  no_coincide: "no coincide",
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
  const differences = check?.state === "leida" ? check.differences : []
  const checked = check?.state === "leida" ? check.checked : []
  // Lo que no se leyó se dice: nunca se da por revisado lo que no se comparó.
  const unread = FIELDS.filter((f) => !checked.includes(f))
  const unreadText = unread.length ? ` No se pudo leer ${wordsOf(unread, "ni")}.` : ""
  const warn =
    differences.length > 0 ||
    check?.state === "no_se_pudo" ||
    (check?.state === "leida" && checked.length === 0) ||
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
        ) : check?.state === "no_se_pudo" ? (
          <p>No se pudo revisar la captura: mírala tú.</p>
        ) : check?.state === "leida" ? (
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
