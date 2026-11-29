import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Textarea,
  toast,
  useIsMobile,
} from "@odentia/ui"
import {
  AiQuestion,
  AiSuggestionBar,
  AiSuggestionMark,
  aiSuggestedClass,
  FormDrawer,
  PageNotice,
  RadioChips,
} from "@odentia/ui-patterns"
import { useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { Camera, ImagePlus, Sparkles, X } from "lucide-react"
import { useEffect, useId, useMemo, useRef, useState } from "react"
import { readSizes } from "./bulk-load"
import { CATALOG_KEY, CategoryOptions } from "./catalog"
import {
  applyProposal,
  type Cap,
  type ColorValue,
  discardProposal,
  keyOf,
  type LoadProposals,
  type Proposal,
  useCap,
} from "./lib/ai"
import { ApiError, api } from "./lib/api"
import { isImageFile, MAX_PHOTOS, preparePhoto } from "./lib/media"
import type { IndustryTemplate } from "./lib/product"
import { currencySymbol, money, readMoney } from "./lib/store"
import { toUrl } from "./lib/url-params"
import { Swatch } from "./product/parts"
import { useStoreContext } from "./stores"

/**
 * «Agregar desde fotos» (prototipo `add-from-photos.tsx` y `camara.tsx`; lienzo «La ficha del producto»,
 * decisiones 3, 7 y 10): se eligen o se toman fotos, la IA las mira y propone el nombre, la
 * categoría, los colores, la descripción y pregunta lo que no ve. Lo punteado es de la IA hasta
 * que se usa (✦); el precio lo pone la persona y la IA nunca lo propone. Si la IA no está o llegó
 * a su tope, lo dice y se sigue a mano.
 *
 * Por dentro es una carga de un solo producto (`bulk-loads.ts`): las fotos van al almacenamiento, la
 * IA propone sobre ese producto y «Guardar» lo crea con «Crear». Lo que no se usó pasa a la ficha
 * como propuesta (✦), y lo que se respondió de las preguntas se guarda en la ficha.
 */

type Step = "elegir" | "mirando" | "propuesta"
type Decision = "usar" | "descartar"

interface Picked {
  file: File
  url: string
}

const TEXT_FIELDS = ["nombre", "categoria", "descripcion"] as const
type TextField = (typeof TEXT_FIELDS)[number]

function PhotoStrip({ photos, onRemove }: { photos: Picked[]; onRemove?: (i: number) => void }) {
  return (
    <ul className="flex flex-wrap gap-2" aria-label="Las fotos">
      {photos.map((p, i) => (
        <li key={p.url} className="relative">
          <img
            src={p.url}
            alt={`Foto ${i + 1}`}
            className="size-16 rounded-xl border object-cover"
          />
          {onRemove ? (
            <button
              type="button"
              aria-label={`Quitar la foto ${i + 1}`}
              onClick={() => onRemove(i)}
              className="absolute -top-1.5 -right-1.5 flex size-6 items-center justify-center rounded-full border bg-card shadow-xs outline-none focus-visible:ring-3 focus-visible:ring-ring/40"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          ) : null}
        </li>
      ))}
    </ul>
  )
}

/** Lo que va a decir la ficha y cómo se vería: en la vitrina por link y en WhatsApp. */
function PreviewDialog({
  onClose,
  photo,
  name,
  priceCents,
  colors,
  description,
}: {
  onClose: () => void
  photo: string | null
  name: string
  priceCents: number | null
  colors: ColorValue[]
  description: string
}) {
  const { store } = useStoreContext()
  const price = priceCents ? money(priceCents, store.currency) : "Sin precio todavía"
  const frame =
    "mx-auto flex w-full max-w-72 flex-col overflow-hidden rounded-[2rem] border-[6px] border-foreground/85 bg-card shadow-lg"
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Así quedaría en tu vitrina</DialogTitle>
          <DialogDescription>
            Con lo que tiene la ficha ahora, también lo propuesto. Nada se guardó todavía.
          </DialogDescription>
        </DialogHeader>
        <div className="grid gap-6 sm:grid-cols-2">
          <figure className="flex flex-col gap-2">
            <figcaption className="text-center text-sm text-muted-foreground">
              En la vitrina, por link
            </figcaption>
            <div className={frame}>
              <div className="flex items-center gap-2 border-b px-3 py-2 text-xs font-semibold">
                {store.name}
              </div>
              {photo ? (
                <img src={photo} alt="" className="aspect-square w-full object-cover" />
              ) : (
                <div className="aspect-square w-full bg-muted" />
              )}
              <div className="flex flex-col gap-1.5 p-3">
                <span className="text-lg leading-tight font-bold">{name || "Sin nombre"}</span>
                <span className="font-semibold tabular-nums">{price}</span>
                {colors.length ? (
                  <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
                    {colors.map((c) => (
                      <Swatch key={c.name} hex={c.hex} hex2={c.hex2} className="size-4" />
                    ))}
                    {colors.map((c) => c.name).join(", ")}
                  </span>
                ) : null}
                {description ? (
                  <p className="line-clamp-4 text-xs text-muted-foreground">{description}</p>
                ) : null}
              </div>
            </div>
          </figure>
          <figure className="flex flex-col gap-2">
            <figcaption className="text-center text-sm text-muted-foreground">
              En WhatsApp, cuando la piden
            </figcaption>
            <div className={cn(frame, "bg-[#efeae2] p-3 dark:bg-[#0b141a]")}>
              <div className="flex flex-col gap-2 self-start rounded-xl bg-card p-2 text-xs shadow-xs">
                <span className="font-semibold text-primary">Sofi</span>
                {photo ? (
                  <img src={photo} alt="" className="aspect-square w-48 rounded-lg object-cover" />
                ) : null}
                <span>
                  {name || "Este producto"}: {price}.
                </span>
              </div>
              <p className="mt-2 text-center text-[11px] text-muted-foreground">
                Es una muestra: no se envía nada.
              </p>
            </div>
          </figure>
        </div>
      </DialogContent>
    </Dialog>
  )
}

export function AddFromPhotos({
  onClose,
  initial = [],
  templates,
}: {
  onClose: () => void
  /** Las fotos que ya se tomaron con la cámara (en el celular, la cámara va primero). */
  initial?: File[]
  templates: IndustryTemplate[]
}) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const navigate = useNavigate()
  const isMobile = useIsMobile()
  const cap = useCap(store.id)
  const apply = (id: string, value?: unknown) => applyProposal(store.id, id, value)
  const [step, setStep] = useState<Step>("elegir")
  const [photos, setPhotos] = useState<Picked[]>([])
  const [error, setError] = useState<string | null>(null)
  const [aiOff, setAiOff] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [target, setTarget] = useState<{ loadId: string; itemId: string } | null>(null)
  const [proposals, setProposals] = useState<Proposal[]>([])
  const [text, setText] = useState<Record<TextField, string>>({
    nombre: "",
    categoria: "",
    descripcion: "",
  })
  const [decided, setDecided] = useState<Record<string, Decision>>({})
  const [answers, setAnswers] = useState<Record<string, string>>({})
  /** Lo cambiado de un dato propuesto antes de usarlo (otra opción). */
  const [changed, setChanged] = useState<Record<string, string>>({})
  const [sizes, setSizes] = useState("")
  const [price, setPrice] = useState("")
  const [saving, setSaving] = useState(false)
  const [preview, setPreview] = useState(false)
  /**
   * La carga de esta mirada mientras no se creó el producto. Cerrar sin guardar (o irse a otra
   * pantalla, o que falle una foto) la descarta: sus fotos se borran y no aparece en «Cargar
   * muchos».
   */
  const openLoad = useRef<string | null>(null)
  const dropLoad = () => {
    const id = openLoad.current
    openLoad.current = null
    if (id)
      void api(`/api/stores/${store.id}/imports/${id}`, {
        method: "DELETE",
        keepalive: true,
      }).catch(() => undefined)
  }
  // Al cerrar el cajón, ir a otra pantalla o cerrar la pestaña.
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo al cerrar
  useEffect(() => {
    window.addEventListener("pagehide", dropLoad)
    return () => {
      window.removeEventListener("pagehide", dropLoad)
      dropLoad()
    }
  }, [])
  /** Lo que ya se decidió en un intento de guardar: otro intento no lo vuelve a mandar. */
  const sent = useRef(new Set<string>())
  const gallery = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)
  const ids = {
    name: useId(),
    category: useId(),
    description: useId(),
    price: useId(),
    sizes: useId(),
    list: useId(),
    results: useId(),
  }

  const add = (files: FileList | File[]) => {
    const images = [...files].filter(isImageFile)
    if (!images.length) return
    setError(null)
    setPhotos((now) => {
      const room = MAX_PHOTOS - now.length
      if (images.length > room)
        toast(`Hasta ${MAX_PHOTOS} fotos por producto: tomé las primeras ${room}.`)
      return [
        ...now,
        ...images
          .slice(0, Math.max(0, room))
          .map((file) => ({ file, url: URL.createObjectURL(file) })),
      ]
    })
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo las fotos con que se abrió
  useEffect(() => {
    if (initial.length) add(initial)
  }, [])
  // Pegar una foto (Ctrl+V) mientras se eligen.
  // biome-ignore lint/correctness/useExhaustiveDependencies: `add` solo usa los setters del estado
  useEffect(() => {
    if (step !== "elegir") return
    const paste = (e: ClipboardEvent) => {
      if (e.clipboardData?.files.length) add(e.clipboardData.files)
    }
    window.addEventListener("paste", paste)
    return () => window.removeEventListener("paste", paste)
  }, [step])
  const shown = useRef<Picked[]>([])
  shown.current = photos
  useEffect(
    () => () => {
      for (const p of shown.current) URL.revokeObjectURL(p.url)
    },
    [],
  )
  const removePhoto = (i: number) =>
    setPhotos((now) => {
      const gone = now[i]
      if (gone) URL.revokeObjectURL(gone.url)
      return now.filter((_, j) => j !== i)
    })

  const of = (field: string) => proposals.find((p) => p.field === field)
  const colors = proposals.filter((p) => p.kind === "color")
  const questions = proposals.filter((p) => p.kind === "pregunta")
  // Lo que es de la ficha (los datos que se ven y las palabras) se decide aquí y se usa al crear.
  const later = proposals.filter((p) => p.kind === "dato" || p.kind === "palabras")
  const undecided = [...TEXT_FIELDS.map((f) => of(f)), ...colors, ...later].filter(
    (p): p is Proposal => !!p && !decided[p.id],
  )
  const industryOf = (id: string) => templates.find((t) => t.id === id)
  const proposedIndustry = of("rubro")?.value as string | undefined
  const template = proposedIndustry ? industryOf(proposedIndustry) : undefined

  /** Las fotos van a una carga de un producto; la IA mira ese producto. */
  async function look() {
    if (!photos.length) {
      setError("Elige o toma al menos una foto.")
      return
    }
    setError(null)
    setStep("mirando")
    try {
      // Una mirada anterior que no terminó deja su carga: se descarta antes de abrir otra.
      dropLoad()
      const { load } = await api<{ load: { id: string } }>(`/api/stores/${store.id}/imports`, {
        method: "POST",
      })
      openLoad.current = load.id
      let itemId = ""
      for (const [i, photo] of photos.entries()) {
        const blob = await preparePhoto(photo.file)
        const sent = await api<{ photo: { itemId: string } }>(
          `/api/stores/${store.id}/imports/${load.id}/photos?filename=${encodeURIComponent(photo.file.name.slice(0, 200))}&product=${i === 0 ? toUrl("product", "nuevo") : itemId}`,
          { method: "POST", raw: { type: blob.type || "image/jpeg", data: blob } },
        )
        itemId = sent.photo.itemId
      }
      setTarget({ loadId: load.id, itemId })
      try {
        const data = await api<LoadProposals>(
          `/api/stores/${store.id}/imports/${load.id}/products/${itemId}/ai`,
          { method: "POST" },
        )
        const mine = data.proposals.filter((p) => p.itemId === itemId)
        setProposals(mine)
        setNotice(data.look?.notice ?? null)
        setText({
          nombre: stringOf(mine.find((p) => p.field === "nombre")),
          categoria: stringOf(mine.find((p) => p.field === "categoria")),
          descripcion: stringOf(mine.find((p) => p.field === "descripcion")),
        })
      } catch (problem) {
        // La IA apagada, en su tope o sin responder: se sigue a mano, nada se frena.
        setAiOff(
          problem instanceof ApiError
            ? problem.message
            : "La IA no respondió. Sigue a mano: tus fotos ya están.",
        )
      }
      void queryClient.invalidateQueries({ queryKey: ["ia-tope", store.id] })
      setStep("propuesta")
    } catch (problem) {
      dropLoad()
      setTarget(null)
      setStep("elegir")
      setError(problem instanceof Error ? problem.message : "No se pudieron subir las fotos")
    }
  }

  const decide = (p: Proposal, d: Decision) => setDecided((now) => ({ ...now, [p.id]: d }))
  const fieldOf = (p: Proposal) => template?.fields.find((f) => f.key === keyOf(p.field))
  const labelOf = (p: Proposal) =>
    p.kind === "palabras" ? "Cómo la buscan" : (fieldOf(p)?.label ?? p.reason)
  // Después de «Mirar las fotos» y de «Aplicar todos», el foco va a lo que vio la IA (las fotos,
  // sus avisos y lo propuesto), no al principio de la página: lo que lo tenía (el botón, la
  // barra) ya no está. No va a un campo: en el celular abriría el teclado sobre los avisos.
  const focusFirst = () =>
    requestAnimationFrame(() => document.getElementById(ids.results)?.focus())
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo al llegar a lo propuesto
  useEffect(() => {
    if (step === "propuesta") focusFirst()
  }, [step])
  const acceptAll = () => {
    setDecided((now) =>
      Object.fromEntries([...Object.entries(now), ...undecided.map((p) => [p.id, "usar"])]),
    )
    focusFirst()
  }

  async function save() {
    if (!target) return
    const name = text.nombre.trim()
    const nameProposal = of("nombre")
    if (!name) return setError("Escribe el nombre o usa el que propone la IA.")
    const cents = readMoney(price, store.currency)
    if (!cents) return setError("Pon el precio: lo pones tú, la IA nunca propone precios.")
    setError(null)
    setSaving(true)
    const base = `/api/stores/${store.id}/imports/${target.loadId}/products/${target.itemId}`
    try {
      // Lo decidido del producto de la carga, por su operación: usar, cambiar o descartar. Lo
      // que ya salió en un intento anterior no se manda de nuevo.
      const once = async (id: string, fn: () => Promise<unknown>) => {
        if (sent.current.has(id)) return
        await fn()
        sent.current.add(id)
      }
      const patch: Record<string, unknown> = { listPriceCents: cents }
      for (const field of TEXT_FIELDS) {
        const p = of(field)
        const value = text[field].trim()
        const key = { nombre: "name", categoria: "category", descripcion: "description" }[field]
        if (!p) {
          if (value) patch[key] = value
          continue
        }
        const choice = decided[p.id]
        if (choice === "descartar" || (!value && field !== "nombre")) {
          // Borrar lo propuesto a mano es descartarlo.
          await once(p.id, () => discardProposal(store.id, p.id))
          if (value && value !== stringOf(p)) patch[key] = value
        } else if (choice === "usar" || value !== stringOf(p) || field === "nombre")
          // El nombre se necesita: guardarlo como lo propuso la IA es usarlo.
          await once(p.id, () => apply(p.id, value === stringOf(p) ? undefined : value))
        // Sin decidir: queda propuesto y pasa a la ficha (✦).
      }
      for (const p of colors) {
        if (decided[p.id] === "usar") await once(p.id, () => apply(p.id))
        else if (decided[p.id] === "descartar")
          await once(p.id, () => discardProposal(store.id, p.id))
      }
      if (sizes.trim()) patch.sizes = readSizes(sizes)
      await api(base, { method: "PATCH", body: patch })
      const created = await api<{ productIds?: string[]; errors: { message: string }[] }>(
        `/api/stores/${store.id}/imports/${target.loadId}/create`,
        { method: "POST" },
      )
      const productId = created.productIds?.[0]
      // «Crear» dice por qué no lo creó (un nombre que ya está): se corrige y se vuelve a guardar.
      if (!productId) throw new Error(created.errors[0]?.message ?? "No se pudo crear el producto")
      openLoad.current = null
      // Lo decidido de la ficha: los datos que se ven y las palabras.
      const lost: string[] = []
      for (const p of later) {
        const choice = decided[p.id]
        if (choice === "usar")
          await apply(p.id, changed[p.id]).catch(() => {
            lost.push(labelOf(p))
          })
        else if (choice === "descartar")
          await discardProposal(store.id, p.id).catch(() => undefined)
      }
      // Lo que respondió de lo que la IA no ve: a la ficha, con el rubro que propuso.
      for (const q of questions)
        if (answers[q.id])
          await apply(q.id, answers[q.id]).catch(() => {
            lost.push(q.reason)
          })
      if (lost.length) toast.warning(`No se guardó «${lost[0]}»: complétalo en la ficha.`)
      await queryClient.invalidateQueries({ queryKey: CATALOG_KEY(store.id) })
      toast.success("Producto agregado. Lo punteado que no usaste sigue en la ficha (✦).")
      onClose()
      await navigate({
        to: "/s/$id/catalog/$productId",
        params: { id: store.id, productId },
      })
    } catch (problem) {
      // Las fotos van en una carga de la tienda: si alguien la creó o la descartó desde «Cargar
      // muchos», el servidor dice quién; aquí se dice dónde y cómo seguir.
      setError(
        problem instanceof ApiError && problem.code === "LOAD_CLOSED"
          ? `Desde «Cargar muchos»: ${problem.message.replace(" Abre otra para seguir.", " Cierra y vuelve a elegir las fotos.")}`
          : problem instanceof Error
            ? problem.message
            : "No se pudo guardar",
      )
    } finally {
      setSaving(false)
    }
  }

  const close = () => onClose()

  const capNote = cap.data && !cap.data.available ? cap.data.message : null
  const previewColors = useMemo(
    () => colors.filter((p) => decided[p.id] !== "descartar").map((p) => p.value as ColorValue),
    [colors, decided],
  )

  return (
    <FormDrawer
      open
      onClose={close}
      title="Agregar desde fotos"
      description={
        step === "propuesta" && !aiOff
          ? "Lo punteado lo propone la IA. Nada se guarda hasta que lo guardes."
          : "Empieza por las fotos: la IA propone el resto."
      }
      isDirty={photos.length > 0}
      unsavedDescription="Las fotos que subiste se borran."
      submitLabel={
        step === "propuesta"
          ? "Guardar y abrir la ficha"
          : photos.length
            ? `Mirar ${photos.length} ${photos.length === 1 ? "foto" : "fotos"}`
            : "Mirar las fotos"
      }
      isSubmitting={step === "mirando" || saving}
      error={error}
      secondaryAction={
        step === "propuesta"
          ? { label: "Ver cómo queda", onClick: () => setPreview(true) }
          : undefined
      }
      onSubmit={(e) => {
        e.preventDefault()
        if (step === "elegir") void look()
        else if (step === "propuesta") void save()
      }}
    >
      {step === "elegir" ? (
        <div className="flex flex-col gap-5">
          {capNote ? (
            <PageNotice tone="aviso" label="La IA no mira ahora">
              {capNote}
            </PageNotice>
          ) : null}
          {isMobile ? (
            <div className="grid grid-cols-2 gap-2">
              <Button type="button" onClick={() => camera.current?.click()}>
                <Camera aria-hidden />
                Tomar fotos
              </Button>
              <Button type="button" variant="outline" onClick={() => gallery.current?.click()}>
                <ImagePlus aria-hidden />
                De la galería
              </Button>
            </div>
          ) : (
            <label
              className="flex min-h-36 cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border-2 border-dashed border-input-border p-4 text-center text-sm transition-colors hover:border-primary/50 hover:bg-primary-soft/30 focus-within:ring-3 focus-within:ring-ring/40"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                add(e.dataTransfer.files)
              }}
            >
              <ImagePlus className="size-6 text-muted-foreground" aria-hidden />
              <span className="font-medium">Suelta o elige tus fotos</span>
              <span className="text-muted-foreground">
                De distintos lados, hasta {MAX_PHOTOS}. También con Ctrl+V.
              </span>
              <input
                ref={gallery}
                type="file"
                accept="image/*"
                multiple
                className="sr-only"
                onChange={(e) => {
                  if (e.target.files) add(e.target.files)
                  e.target.value = ""
                }}
              />
            </label>
          )}
          {isMobile ? (
            <>
              <input
                ref={camera}
                type="file"
                accept="image/*"
                capture="environment"
                className="sr-only"
                aria-label="Tomar una foto"
                onChange={(e) => {
                  if (e.target.files) add(e.target.files)
                  e.target.value = ""
                }}
              />
              <input
                ref={gallery}
                type="file"
                accept="image/*"
                multiple
                className="sr-only"
                aria-label="Elegir fotos de la galería"
                onChange={(e) => {
                  if (e.target.files) add(e.target.files)
                  e.target.value = ""
                }}
              />
            </>
          ) : null}
          {photos.length ? (
            <PhotoStrip photos={photos} onRemove={removePhoto} />
          ) : (
            <p className="text-sm text-muted-foreground">
              De frente, de lado, el detalle y puesto. La IA propone el nombre, los colores y lo que
              se ve; lo que no se ve, lo pregunta. El precio lo pones tú.
            </p>
          )}
        </div>
      ) : step === "mirando" ? (
        <div
          className="flex flex-col gap-5"
          role="status"
          aria-label="La IA está mirando las fotos"
        >
          <PhotoStrip photos={photos} />
          <span className="flex items-center gap-2 text-sm font-medium text-primary">
            <Sparkles className="size-4 motion-safe:animate-pulse" aria-hidden />
            Mirando las fotos…
          </span>
          {["Nombre", "Categoría", "Color", "Descripción"].map((label, i) => (
            <div key={label} className="flex flex-col gap-2">
              <span className="text-sm font-medium">{label}</span>
              <span
                className="h-9 animate-pulse rounded-3xl bg-muted motion-reduce:animate-none"
                style={{ width: `${[85, 50, 65, 100][i]}%` }}
              />
            </div>
          ))}
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          <div
            id={ids.results}
            tabIndex={-1}
            role="group"
            aria-label={aiOff ? "La IA no miró: sigue a mano" : "Lo que vio la IA"}
            className="flex flex-col gap-5 rounded-2xl outline-none focus-visible:ring-3 focus-visible:ring-ring/40"
          >
            <PhotoStrip photos={photos} />
            {aiOff ? (
              <PageNotice tone="aviso" label="Sigue a mano">
                {aiOff}
              </PageNotice>
            ) : null}
            {notice ? (
              <PageNotice tone="aviso" label="Ojo con las fotos">
                {notice}
              </PageNotice>
            ) : null}
            <AiSuggestionBar count={undecided.length} onAcceptAll={acceptAll}>
              La IA propone {undecided.length} {undecided.length === 1 ? "cosa" : "cosas"}
              {questions.length ? " y pregunta lo que no ve" : ""}.
            </AiSuggestionBar>
          </div>

          <TextRow
            id={ids.name}
            label="Nombre"
            proposal={of("nombre")}
            decision={decided[of("nombre")?.id ?? ""]}
            value={text.nombre}
            onChange={(v) => setText((t) => ({ ...t, nombre: v }))}
            onDecide={decide}
            maxLength={120}
          />
          <div className="grid gap-4 sm:grid-cols-2">
            <TextRow
              id={ids.category}
              label="Categoría"
              list={ids.list}
              proposal={of("categoria")}
              decision={decided[of("categoria")?.id ?? ""]}
              value={text.categoria}
              onChange={(v) => setText((t) => ({ ...t, categoria: v }))}
              onDecide={decide}
              maxLength={60}
            />
            <div className="flex flex-col gap-1.5">
              <label htmlFor={ids.sizes} className="text-sm font-medium">
                {template?.columnLabel ? `${template.columnLabel}s` : "Tallas"}
              </label>
              <Input
                id={ids.sizes}
                value={sizes}
                placeholder="35 a 42, o S, M, L"
                onChange={(e) => setSizes(e.target.value)}
              />
            </div>
          </div>
          <CategoryOptions id={ids.list} storeId={store.id} />

          {colors.length ? (
            <div className="flex flex-col gap-2">
              <span className="text-sm font-medium">
                {template?.rowLabel ?? "Color"}
                {colors.length > 1 ? "es" : ""}, sacados de las fotos
              </span>
              <ul className="flex flex-wrap gap-2">
                {colors.map((p) => {
                  const color = p.value as ColorValue
                  const choice = decided[p.id]
                  if (choice === "descartar") return null
                  return (
                    <li
                      key={p.id}
                      className={cn(
                        "inline-flex h-9 items-center gap-2 rounded-full border bg-card pr-1.5 pl-2 text-sm font-medium",
                        !choice && aiSuggestedClass,
                      )}
                    >
                      <Swatch hex={color.hex} hex2={color.hex2} className="size-5" />
                      {color.name}
                      <span className="text-xs text-muted-foreground">
                        {color.photos.length} {color.photos.length === 1 ? "foto" : "fotos"}
                      </span>
                      {choice ? null : (
                        <AiSuggestionMark
                          reason={p.reason}
                          label={`el color ${color.name}`}
                          onAccept={() => decide(p, "usar")}
                          onDiscard={() => decide(p, "descartar")}
                        />
                      )}
                    </li>
                  )
                })}
              </ul>
            </div>
          ) : null}

          {questions.map((q) => {
            const field = template?.fields.find((f) => f.key === keyOf(q.field))
            const answer = answers[q.id]
            return field?.type === "option" && field.options?.length ? (
              <AiQuestion
                key={q.id}
                question={q.reason}
                reason={
                  answer
                    ? `Respondiste «${answer}»: se guarda en la ficha.`
                    : "Lo respondes ahora o después, en la ficha."
                }
                options={field.options.map((o) => ({
                  value: o,
                  label: answer === o ? `✓ ${o}` : o,
                }))}
                onAnswer={(value) => setAnswers((a) => ({ ...a, [q.id]: value }))}
              />
            ) : (
              <AiQuestion key={q.id} question={q.reason} reason="Lo respondes en la ficha." />
            )
          })}

          {later
            .filter((p) => p.kind === "dato" && decided[p.id] !== "descartar")
            .map((p) => {
              const field = fieldOf(p)
              const value = changed[p.id] ?? String(p.value)
              const open = !decided[p.id]
              return (
                <div key={p.id} className="flex flex-col gap-2">
                  <div className="flex min-h-6 items-center gap-2">
                    <span id={`dato-${p.id}`} className="text-sm font-medium">
                      {labelOf(p)}
                    </span>
                    {open ? (
                      <AiSuggestionMark
                        reason={p.reason}
                        label={labelOf(p).toLowerCase()}
                        onAccept={() => decide(p, "usar")}
                        onDiscard={() => decide(p, "descartar")}
                      />
                    ) : null}
                  </div>
                  {field?.type === "option" && field.options?.length ? (
                    <div
                      className={cn(
                        "w-fit rounded-3xl border border-transparent p-0.5",
                        open && aiSuggestedClass,
                      )}
                    >
                      <RadioChips
                        aria-labelledby={`dato-${p.id}`}
                        value={value}
                        options={field.options.map((o) => ({ value: o, label: o }))}
                        onChange={(next) => {
                          if (!next) return
                          setChanged((c) => ({ ...c, [p.id]: next }))
                          decide(p, "usar")
                        }}
                      />
                    </div>
                  ) : (
                    <Input
                      aria-labelledby={`dato-${p.id}`}
                      value={value}
                      maxLength={500}
                      className={cn(open && aiSuggestedClass)}
                      onChange={(e) => {
                        setChanged((c) => ({ ...c, [p.id]: e.target.value }))
                        decide(p, "usar")
                      }}
                    />
                  )}
                </div>
              )
            })}

          <div className="flex flex-col gap-1.5">
            <label htmlFor={ids.price} className="text-sm font-medium">
              Precio
            </label>
            <div className="relative w-44">
              <span
                aria-hidden
                className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-muted-foreground"
              >
                {currencySymbol(store.currency)}
              </span>
              <Input
                id={ids.price}
                inputMode="decimal"
                value={price}
                className="pl-9"
                aria-describedby={`${ids.price}-d`}
                onChange={(e) => setPrice(e.target.value)}
              />
            </div>
            <span id={`${ids.price}-d`} className="text-xs text-muted-foreground">
              Lo pones tú. La IA nunca propone precios.
            </span>
          </div>

          <TextRow
            id={ids.description}
            label="Descripción para vender"
            proposal={of("descripcion")}
            decision={decided[of("descripcion")?.id ?? ""]}
            value={text.descripcion}
            onChange={(v) => setText((t) => ({ ...t, descripcion: v }))}
            onDecide={decide}
            maxLength={2000}
            long
          />

          {later
            .filter((p) => p.kind === "palabras" && decided[p.id] !== "descartar")
            .map((p) => (
              <div key={p.id} className="flex flex-col gap-2">
                <div className="flex min-h-6 items-center gap-2">
                  <span className="text-sm font-medium">Cómo la buscan</span>
                  {decided[p.id] ? null : (
                    <AiSuggestionMark
                      reason={p.reason}
                      label="las palabras con que la buscan"
                      onAccept={() => decide(p, "usar")}
                      onDiscard={() => decide(p, "descartar")}
                    />
                  )}
                </div>
                <ul className="flex flex-wrap gap-1.5">
                  {(p.value as string[]).map((word) => (
                    <li
                      key={word}
                      className={cn(
                        "inline-flex h-7 items-center rounded-full border px-2.5 text-[13px] font-medium",
                        decided[p.id] ? "border-transparent bg-secondary" : aiSuggestedClass,
                      )}
                    >
                      {word}
                    </li>
                  ))}
                </ul>
              </div>
            ))}
        </div>
      )}
      {preview ? (
        <PreviewDialog
          onClose={() => setPreview(false)}
          photo={photos[0]?.url ?? null}
          name={text.nombre}
          priceCents={readMoney(price, store.currency)}
          colors={previewColors}
          description={text.descripcion}
        />
      ) : null}
    </FormDrawer>
  )
}

const stringOf = (p: Proposal | undefined) => (typeof p?.value === "string" ? p.value : "")

/** Un campo de texto con lo que propone la IA: punteado hasta que se usa, se cambia o se descarta. */
function TextRow({
  id,
  label,
  proposal,
  decision,
  value,
  onChange,
  onDecide,
  maxLength,
  long = false,
  list,
}: {
  id: string
  label: string
  proposal: Proposal | undefined
  decision: Decision | undefined
  value: string
  onChange: (value: string) => void
  onDecide: (p: Proposal, d: Decision) => void
  maxLength: number
  long?: boolean
  list?: string
}) {
  const proposed = !!proposal && !decision && value === stringOf(proposal) && !!value
  const Field = long ? Textarea : Input
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex min-h-6 items-center gap-2">
        <label htmlFor={id} className="text-sm font-medium">
          {label}
        </label>
        {proposed && proposal ? (
          <AiSuggestionMark
            reason={proposal.reason}
            label={label.toLowerCase()}
            fieldId={id}
            onAccept={() => onDecide(proposal, "usar")}
            onDiscard={() => {
              onDecide(proposal, "descartar")
              onChange("")
            }}
          />
        ) : null}
      </div>
      <Field
        id={id}
        value={value}
        maxLength={maxLength}
        list={list}
        {...(long ? { rows: 3 } : {})}
        className={cn(proposed && aiSuggestedClass)}
        onChange={(e: React.ChangeEvent<HTMLInputElement & HTMLTextAreaElement>) =>
          onChange(e.target.value)
        }
      />
    </div>
  )
}

export type { Cap }
