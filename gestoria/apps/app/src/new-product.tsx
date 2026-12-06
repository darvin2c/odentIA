import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  toast,
  useIsMobile,
} from "@odentia/ui"
import { Switch } from "@odentia/ui/components/switch"
import {
  AiSuggestionBar,
  aiSuggestedClass,
  ErrorState,
  PageNotice,
  RadioChips,
} from "@odentia/ui-patterns"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { Camera, Check, Eye, ImagePlus, Plus, RotateCcw, Sparkles, X } from "lucide-react"
import { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import { descriptionForWhatsApp, parseDescription } from "../../api/src/description"
import { CATALOG_KEY, CatalogCrumbs, CategoryOptions } from "./catalog"
import {
  type Cap,
  FINISHED_TEXT,
  type LoadProposals,
  type Proposal,
  STOPPED_TEXT,
  useCap,
} from "./lib/ai"
import { ApiError, api } from "./lib/api"
import { LINK_DOMAIN, linkFromText } from "./lib/brand"
import { applyMark, type DescriptionMark } from "./lib/description-format"
import { HOME_KEY } from "./lib/home"
import { isImageFile, MAX_PHOTOS, preparePhoto } from "./lib/media"
import {
  askedFields,
  cellsOf,
  createBody,
  type DraftExtras,
  type DraftForm,
  draftExtras,
  EMPTY_FORM,
  fillFromProposals,
  fillStock,
  itemPatch,
  missingOf,
  missingWords,
  type Proposed,
  pendingOf,
  proposalCounts,
  proposalsOf,
  sizesOf,
  totalStock,
} from "./lib/new-product"
import type { IndustryTemplate, ProductIndustry, TemplateField } from "./lib/product"
import type { PolicyScreen } from "./lib/return-policy"
import { currencySymbol, money, moneyInput, readMoney, valuesSummary } from "./lib/store"
import { storeWarrantyDetail } from "./lib/warranty"
import { useTemplates } from "./product/details"
import { Swatch } from "./product/parts"
import { Scanner } from "./product/photos"
import { WarrantyChoice } from "./product/warranty"
import { Description } from "./storefront/product"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * «Nuevo producto» (tablero 03 del lienzo «Crear productos y promociones»): una sola página, con o
 * sin fotos. Las fotos suben primero; la IA mira y llena lo que ve con borde punteado, cada campo
 * con su ✦ ✓ ✕; la persona decide ahí, una sola vez. Mientras la IA mira ya se puede poner el
 * precio. «Crear producto» manda lo que se ve en pantalla al servidor, que lo crea todo o nada
 * (`createFromDraft`): lo punteado que sigue cuenta como aceptado y nada pasa punteado a la ficha.
 *
 * El borrador es una carga de un solo producto (`bulk-loads.ts`): se queda en Catálogo con «Seguir»
 * y no es del catálogo, así que ni la vitrina ni Sofi lo ven.
 */

type PhotoState = "queued" | "sending" | "retrying" | "done" | "failed"

interface PhotoTile {
  key: string
  name: string
  /** Lo que se ve: la copia local mientras sube, la firmada del servidor al seguir un borrador. */
  url: string
  state: PhotoState
  /** El id de la foto en el borrador (el de lo que propone la IA). */
  id?: string
  file?: File
  problem?: string
  /** Cuánto va subido, de 0 a 1 (lienzo «La ficha que vende», D2). */
  progress?: number
}

interface Handle {
  loadId: string
  itemId: string
}

interface LoadDetail {
  load: { id: string; state: string }
  items: {
    id: string
    name: string
    category: string | null
    description: string
    listPriceCents: number | null
    options: { name: string; values: string[] }[]
    colors: string[]
    sizes: string[]
    variants: { values: string[]; stock: number }[]
    photos: { id: string; fileName: string; urls: { thumbnail: string } | null }[]
  }[]
}

/** Una tarjeta de la página, con su título y lo que va a la derecha del título. */
/** «Cuántos pares», «cuántas prendas»: el género del sustantivo del rubro. */
function howMany(unit: string, capital: boolean) {
  const word = unit === "pares" ? "cuántos" : "cuántas"
  return capital ? `${word[0]!.toUpperCase()}${word.slice(1)}` : word
}

function Card({
  title,
  aside,
  children,
  className,
  id,
}: {
  title: string
  aside?: React.ReactNode
  children: React.ReactNode
  className?: string
  id?: string
}) {
  const heading = useId()
  return (
    <section
      id={id}
      aria-labelledby={heading}
      className={cn(
        "elevated flex min-w-0 scroll-mt-24 flex-col gap-4 rounded-xl border bg-card p-5",
        className,
      )}
    >
      <div className="flex min-h-7 items-center justify-between gap-3">
        <h2 id={heading} className="text-base font-semibold">
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  )
}

/**
 * Lo propuesto por la IA dentro de su campo: borde punteado y, a la derecha y dentro del borde,
 * ✦ ✓ ✕. ✓ lo acepta tal cual; ✕ lo quita. Escribir encima lo cambia y deja de ser suyo.
 */
function Proposable({
  pending,
  label,
  reason,
  onAccept,
  onClear,
  children,
  className,
  toolbar,
}: {
  pending: boolean
  label: string
  reason?: string
  onAccept: () => void
  onClear: () => void
  children: React.ReactNode
  className?: string
  toolbar?: React.ReactNode
}) {
  return (
    <div
      className={cn(
        "relative rounded-3xl border border-transparent",
        pending && aiSuggestedClass,
        className,
      )}
    >
      {toolbar}
      {children}
      {pending ? (
        <span
          className="absolute top-1.5 right-2 flex items-center gap-1"
          title={reason ?? "Lo propone la IA"}
        >
          <Sparkles className="size-3.5 text-primary" aria-hidden />
          <button
            type="button"
            aria-label={`Aceptar ${label}${reason ? `. ${reason}` : ""}`}
            onClick={onAccept}
            className="flex size-7 items-center justify-center rounded-full border bg-card outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/40 touch:size-9"
          >
            <Check className="size-3.5" aria-hidden />
          </button>
          <button
            type="button"
            aria-label={`Quitar ${label}`}
            onClick={onClear}
            className="flex size-7 items-center justify-center rounded-full border bg-card outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/40 touch:size-9"
          >
            <X className="size-3.5" aria-hidden />
          </button>
        </span>
      ) : null}
    </div>
  )
}

function Problem({ id, message }: { id: string; message?: string | null }) {
  return message ? (
    <p id={id} role="alert" className="text-sm text-destructive">
      {message}
    </p>
  ) : null
}

function Label({ htmlFor, children }: { htmlFor: string; children: React.ReactNode }) {
  return (
    <label htmlFor={htmlFor} className="text-sm font-medium">
      {children}
    </label>
  )
}

function MoneyField({
  id,
  value,
  onChange,
  currency,
  invalid,
  described,
}: {
  id: string
  value: string
  onChange: (value: string) => void
  currency: string
  invalid?: boolean
  described?: string
}) {
  return (
    <div className="relative">
      <span
        aria-hidden
        className="pointer-events-none absolute inset-y-0 left-3 flex items-center text-sm text-muted-foreground"
      >
        {currencySymbol(currency)}
      </span>
      <Input
        id={id}
        inputMode="decimal"
        value={value}
        className="pl-9"
        aria-invalid={invalid || undefined}
        aria-describedby={described}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  )
}

/** La barra «B I • Lista» y el texto con sus marcas; abajo, cómo lo ve la clienta. */
function DescriptionEditor({
  id,
  value,
  onChange,
  max,
}: {
  id: string
  value: string
  onChange: (value: string) => void
  max: number
}) {
  const field = useRef<HTMLTextAreaElement>(null)
  const mark = (kind: DescriptionMark) => {
    const el = field.current
    if (!el) return
    const edit = applyMark(value, el.selectionStart, el.selectionEnd, kind)
    if (edit.text.length > max) return
    onChange(edit.text)
    requestAnimationFrame(() => {
      el.focus()
      el.setSelectionRange(edit.start, edit.end)
    })
  }
  const blocks = useMemo(() => parseDescription(value), [value])
  const marked = blocks.some((b) => b.type === "list" || b.spans.some((s) => s.bold || s.italic))
  const button =
    "flex h-8 min-w-8 items-center justify-center rounded-md px-2 text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/40 touch:h-10 touch:min-w-10"
  return (
    <div className="flex flex-col gap-2">
      <div
        className="flex items-center gap-1"
        role="toolbar"
        aria-label="Formato de la descripción"
      >
        <button
          type="button"
          className={cn(button, "font-bold")}
          aria-label="Negrita"
          onClick={() => mark("bold")}
        >
          B
        </button>
        <button
          type="button"
          className={cn(button, "italic")}
          aria-label="Cursiva"
          onClick={() => mark("italic")}
        >
          I
        </button>
        <button type="button" className={button} aria-label="Lista" onClick={() => mark("list")}>
          • Lista
        </button>
      </div>
      <Textarea
        id={id}
        ref={field}
        rows={7}
        value={value}
        maxLength={max}
        className="bg-transparent"
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (!(e.ctrlKey || e.metaKey)) return
          const k = e.key.toLowerCase()
          if (k === "b" || k === "i") {
            e.preventDefault()
            mark(k === "b" ? "bold" : "italic")
          }
        }}
      />
      {marked ? (
        <div className="rounded-xl bg-surface-muted p-3 text-sm">
          <p className="mb-1 text-xs font-medium text-muted-foreground">Así la ve la clienta</p>
          <Description blocks={blocks} />
        </div>
      ) : null}
    </div>
  )
}

/** El nombre de cada color con su muestra y, si la IA lo propuso, su hex. */
function ColorChips({
  colors,
  proposed,
  onRemove,
  onAdd,
}: {
  colors: string[]
  proposed: Proposed
  onRemove: (color: string) => void
  onAdd: (color: string) => void
}) {
  const [adding, setAdding] = useState(false)
  const [text, setText] = useState("")
  const input = useId()
  const add = () => {
    const color = text.trim().toLowerCase()
    if (color && !color.includes(",") && color.length <= 30) onAdd(color)
    setText("")
    setAdding(false)
  }
  return (
    <ul className="flex flex-wrap items-center gap-2 pr-24">
      {colors.map((color) => {
        const hex = proposed.colors.find((c) => c.name.toLowerCase() === color.toLowerCase())
        return (
          <li
            key={color}
            className="inline-flex h-9 items-center gap-2 rounded-full border bg-card pr-1 pl-2 text-sm font-medium max-sm:h-11"
          >
            <Swatch hex={hex?.hex ?? null} hex2={hex?.hex2 ?? null} className="size-5" />
            {color}
            <button
              type="button"
              aria-label={`Quitar el color ${color}`}
              onClick={() => onRemove(color)}
              className="flex size-7 items-center justify-center rounded-full outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/40 max-sm:size-11"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          </li>
        )
      })}
      <li>
        {adding ? (
          <span className="inline-flex items-center gap-1">
            <label htmlFor={input} className="sr-only">
              Otro color
            </label>
            <Input
              id={input}
              autoFocus
              value={text}
              maxLength={30}
              placeholder="rojo"
              className="h-9 w-32"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault()
                  add()
                } else if (e.key === "Escape") setAdding(false)
              }}
              onBlur={add}
            />
          </span>
        ) : (
          <button
            type="button"
            onClick={() => setAdding(true)}
            className="inline-flex h-9 items-center gap-1 rounded-full border px-3 text-sm outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring/40"
          >
            <Plus className="size-3.5" aria-hidden />
            Otro
          </button>
        )}
      </li>
    </ul>
  )
}

/** La cuadrícula de stock: una celda por color y talla, con «Poner el mismo en todas». */
function StockGrid({
  form,
  setForm,
  unit,
}: {
  form: DraftForm
  setForm: (change: (f: DraftForm) => DraftForm) => void
  unit: string
}) {
  const sizes = sizesOf(form.sizes)
  const cells = cellsOf(form.colors, sizes)
  const [fill, setFill] = useState<string | null>(null)
  const grid = useId()
  const rows = form.colors.length ? form.colors : [""]
  const columns = sizes.length ? sizes : [""]
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span id={grid} className="text-sm font-medium">
          Stock
        </span>
        {fill === null ? (
          <button
            type="button"
            onClick={() => setFill("1")}
            className="rounded-md text-sm font-semibold text-primary outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/40"
          >
            Poner el mismo en todas
          </button>
        ) : (
          <span className="inline-flex items-center gap-2">
            <label htmlFor={`${grid}-fill`} className="sr-only">
              {howMany(unit, true)} {unit} en cada una
            </label>
            <Input
              id={`${grid}-fill`}
              autoFocus
              inputMode="numeric"
              value={fill}
              className="h-8 w-16 text-center"
              onChange={(e) => setFill(e.target.value.replace(/\D/g, "").slice(0, 6))}
              onKeyDown={(e) => {
                if (e.key === "Escape") setFill(null)
                if (e.key === "Enter") {
                  e.preventDefault()
                  setForm((f) => ({
                    ...f,
                    stock: fillStock(f.colors, sizesOf(f.sizes), Number(fill || 0)),
                  }))
                  setFill(null)
                }
              }}
            />
            <Button
              type="button"
              size="sm"
              variant="secondary"
              onClick={() => {
                setForm((f) => ({
                  ...f,
                  stock: fillStock(f.colors, sizesOf(f.sizes), Number(fill || 0)),
                }))
                setFill(null)
              }}
            >
              Poner
            </Button>
          </span>
        )}
      </div>
      <div className="overflow-x-auto pb-1" role="group" aria-labelledby={grid}>
        <table className="border-separate border-spacing-x-1.5 border-spacing-y-1.5 text-sm">
          {sizes.length ? (
            <thead>
              <tr>
                <td />
                {columns.map((size) => (
                  <th
                    key={size}
                    scope="col"
                    className="text-center font-medium text-muted-foreground"
                  >
                    {size}
                  </th>
                ))}
              </tr>
            </thead>
          ) : null}
          <tbody>
            {rows.map((color) => {
              const hex = undefined
              return (
                <tr key={color || "unico"}>
                  <th scope="row" className="pr-2 text-left font-medium whitespace-nowrap">
                    {color ? (
                      <span className="inline-flex items-center gap-2">
                        <Swatch hex={hex ?? null} className="size-4" />
                        {color}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">Cantidad</span>
                    )}
                  </th>
                  {columns.map((size) => {
                    const cell = cells.find((c) => c.color === color && c.size === size)!
                    return (
                      <td key={size || "unica"}>
                        <Input
                          inputMode="numeric"
                          aria-label={`${[color, size].filter(Boolean).join(" ") || "Cantidad"}: ${howMany(unit, false)} ${unit}`}
                          placeholder="0"
                          value={form.stock[cell.key] ?? ""}
                          className="h-9 w-16 px-1 text-center tabular-nums touch:h-11"
                          onChange={(e) => {
                            const next = e.target.value.replace(/\D/g, "").slice(0, 6)
                            setForm((f) => ({ ...f, stock: { ...f.stock, [cell.key]: next } }))
                          }}
                        />
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
    </div>
  )
}

/** Un dato del rubro que preguntan las clientas: de opciones, un texto o un número. */
function AnswerField({
  field,
  value,
  pending,
  question,
  onChange,
  onAccept,
  onClear,
  reason,
}: {
  field: TemplateField
  value: string
  pending: boolean
  /** Lo que la IA no ve y pregunta («¿Cómo calza? No se ve en las fotos.»). */
  question?: string
  onChange: (value: string) => void
  onAccept: () => void
  onClear: () => void
  reason?: string
}) {
  const id = useId()
  const asking = !!question && !value
  return (
    <div
      className={cn(
        "flex flex-col gap-1.5",
        asking && "rounded-2xl border border-dashed border-agent/70 bg-agent-soft p-3",
      )}
    >
      {asking ? (
        <span id={id} className="text-sm font-semibold text-primary-soft-foreground">
          {question}
        </span>
      ) : (
        <Label htmlFor={`${id}-in`}>{field.label}</Label>
      )}
      {field.type === "option" && field.options?.length ? (
        <Proposable
          pending={pending}
          label={field.label.toLowerCase()}
          reason={reason}
          onAccept={onAccept}
          onClear={onClear}
          className="rounded-2xl"
        >
          <RadioChips
            id={`${id}-in`}
            aria-labelledby={asking ? id : undefined}
            aria-label={asking ? undefined : field.label}
            value={value}
            className={cn("p-1", pending && "pr-28")}
            options={field.options.map((o) => ({ value: o, label: o }))}
            onChange={(next) => next && onChange(next)}
          />
        </Proposable>
      ) : (
        <Proposable
          pending={pending}
          label={field.label.toLowerCase()}
          reason={reason}
          onAccept={onAccept}
          onClear={onClear}
        >
          <Input
            id={`${id}-in`}
            value={value}
            maxLength={500}
            inputMode={field.type === "number" ? "decimal" : undefined}
            className={cn(pending && "pr-24")}
            onChange={(e) => onChange(e.target.value)}
          />
        </Proposable>
      )}
    </div>
  )
}

function Tile({
  tile,
  label,
  star,
  studying,
  delay,
  onRemove,
  onRetry,
}: {
  tile: PhotoTile
  label?: string
  star: boolean
  /** La IA la está estudiando: lleva el escáner. */
  studying: boolean
  delay: number
  onRemove: () => void
  onRetry: () => void
}) {
  const percent = Math.round((tile.progress ?? 0) * 100)
  const busy = tile.state === "sending" || tile.state === "retrying"
  return (
    <li className="flex w-20 flex-col items-center gap-1 text-xs text-muted-foreground">
      <div className="relative">
        <div
          className={cn(
            "relative size-20 overflow-hidden rounded-xl border",
            studying && "escaner-marco",
          )}
        >
          <img
            src={tile.url}
            alt={studying ? `${tile.name}, la IA la está estudiando` : tile.name}
            className={cn("size-full object-cover", tile.state !== "done" && "opacity-60")}
          />
          {studying ? <Scanner delay={delay} /> : null}
          {busy ? (
            <span
              role="progressbar"
              aria-label={`Cuánto va subido de ${tile.name}`}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={percent}
              className="absolute inset-x-1.5 bottom-1.5 h-1.5 overflow-hidden rounded-full bg-background/80"
            >
              <span
                className="block h-full rounded-full bg-primary transition-[width] duration-200 motion-reduce:transition-none"
                style={{ width: `${percent}%` }}
              />
            </span>
          ) : null}
        </div>
        <button
          type="button"
          aria-label={`Quitar la foto ${tile.name}`}
          onClick={onRemove}
          className="absolute -top-1.5 -right-1.5 flex size-6 items-center justify-center rounded-full outline-none focus-visible:ring-3 focus-visible:ring-ring/40 max-sm:-top-3.5 max-sm:-right-3.5 max-sm:size-11"
        >
          <span className="flex size-6 items-center justify-center rounded-full border bg-card shadow-xs">
            <X className="size-3.5" aria-hidden />
          </span>
        </button>
      </div>
      {tile.state === "failed" ? (
        <>
          <span className="font-medium text-destructive" title={tile.problem}>
            No subió
          </span>
          <button
            type="button"
            onClick={onRetry}
            aria-label={`Reintentar ${tile.name}`}
            className="inline-flex touch:min-h-11 items-center gap-1 font-semibold text-destructive underline-offset-2 hover:underline"
          >
            <RotateCcw className="size-3" aria-hidden />
            Reintentar
          </button>
        </>
      ) : tile.state === "queued" ? (
        <span>En cola</span>
      ) : busy ? (
        <span className="tabular-nums" aria-live="polite">
          {tile.state === "retrying" ? "Reintentando" : "Subiendo"} {percent} %
        </span>
      ) : label ? (
        <span className="truncate">
          {label}
          {star ? " ★" : ""}
        </span>
      ) : null}
    </li>
  )
}

export function NewProductPage() {
  const { store } = useStoreContext()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const isMobile = useIsMobile()
  const search = useSearch({ strict: false }) as { draft?: string }
  const canCost = store.permissions.includes("costs.view")
  const templates = useTemplates(store.id)
  const cap = useCap(store.id)
  const brand = useQuery({
    queryKey: ["marca", store.id],
    queryFn: () => api<{ brand: { link: string | null } }>(`/api/stores/${store.id}/brand`),
    retry: false,
  })
  // La garantía de la tienda, para decir qué es «la de la tienda»; solo quien crea (settings) la lee.
  const policy = useQuery({
    queryKey: ["politica-de-cambios", store.id],
    queryFn: () => api<PolicyScreen>(`/api/stores/${store.id}/return-policy`),
    retry: false,
  })
  const storeWarranty = policy.data
    ? storeWarrantyDetail(policy.data.policy, policy.data.saved)
    : null
  const ids = {
    name: useId(),
    category: useId(),
    list: useId(),
    industry: useId(),
    description: useId(),
    sizes: useId(),
    price: useId(),
    min: useId(),
    cost: useId(),
    days: useId(),
  }
  const gallery = useRef<HTMLInputElement>(null)
  const camera = useRef<HTMLInputElement>(null)

  const [form, setFormState] = useState<DraftForm>(EMPTY_FORM)
  const formRef = useRef(form)
  const setForm = useCallback((change: (f: DraftForm) => DraftForm) => {
    setFormState((now) => {
      const next = change(now)
      formRef.current = next
      return next
    })
  }, [])
  const [accepted, setAccepted] = useState<Set<string>>(new Set())
  const [proposals, setProposals] = useState<Proposal[]>([])
  const proposed = useMemo(() => proposalsOf(proposals), [proposals])
  const [photos, setPhotos] = useState<PhotoTile[]>([])
  const [phase, setPhase] = useState<"photos" | "form">(search.draft ? "form" : "photos")
  const [opening, setOpening] = useState(!!search.draft)
  const [openError, setOpenError] = useState<unknown>(null)
  const [looking, setLooking] = useState(false)
  const [lookedAt, setLookedAt] = useState(0)
  const [aiOff, setAiOff] = useState<string | null>(null)
  // «Detener»: le pide al servidor que corte la consulta al modelo y deja de esperar la respuesta.
  const cut = useRef<AbortController | null>(null)
  const stopping = useRef<Promise<unknown> | null>(null)
  const stopLook = () => {
    const h = handle.current
    if (!cut.current || !h) return
    stopping.current = api(
      `/api/stores/${store.id}/imports/${h.loadId}/products/${h.itemId}/ai/stop`,
      {
        method: "POST",
      },
    ).catch(() => null)
    cut.current.abort()
  }
  const [stopped, setStopped] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const [saved, setSaved] = useState<"idle" | "saving" | "saved" | "failed">("idle")
  const [creating, setCreating] = useState(false)
  const [previewing, setPreviewing] = useState(false)
  const [errors, setErrors] = useState<Record<string, string>>({})
  const [formError, setFormError] = useState<string | null>(null)

  /** El borrador en el servidor: se abre con la primera foto o lo primero que se escribe. */
  const handle = useRef<Handle | null>(null)
  const opened = useRef<Promise<Handle> | null>(null)
  const ensureDraft = useCallback(() => {
    if (handle.current) return Promise.resolve(handle.current)
    opened.current ??= api<Handle>(`/api/stores/${store.id}/product-drafts`, { method: "POST" })
      .then((h) => {
        handle.current = h
        return h
      })
      .catch((error) => {
        opened.current = null
        throw error
      })
    return opened.current
  }, [store.id])

  const template = templates.data?.industries.find((t) => t.id === form.industry)
  const unit = template?.unit ?? "unidades"
  const capNote = cap.data && !cap.data.available ? (cap.data as Cap).message : null

  // --- seguir un borrador ---------------------------------------------------------------------
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo al abrir con un borrador
  useEffect(() => {
    const loadId = search.draft
    if (!loadId) return
    let cancelled = false
    void (async () => {
      try {
        const detail = await api<LoadDetail>(`/api/stores/${store.id}/imports/${loadId}`)
        const item = detail.items[0]
        if (cancelled) return
        if (detail.load.state !== "open" || !item || detail.items.length !== 1)
          throw new Error("Este borrador ya no está abierto.")
        handle.current = { loadId, itemId: item.id }
        const colorAt = item.options.findIndex((o) => o.name.toLowerCase() === "color")
        const sizeAt = item.options.findIndex((o) => o.name.toLowerCase() === "talla")
        const saved = (item as { draft?: DraftExtras }).draft ?? {}
        const stock: Record<string, string> = {}
        for (const v of saved.stock ?? item.variants)
          if (v.stock > 0)
            stock[
              `${colorAt >= 0 ? v.values[colorAt] : ""}|${sizeAt >= 0 ? v.values[sizeAt] : ""}`
            ] = String(v.stock)
        const base: DraftForm = {
          ...EMPTY_FORM,
          name: item.name,
          category: item.category ?? "",
          description: item.description,
          price: moneyInput(item.listPriceCents, store.currency),
          colors: item.colors,
          sizes: valuesSummary(item.sizes),
          stock,
          industry: saved.industry ?? "",
          min: saved.minPriceCents != null ? moneyInput(saved.minPriceCents, store.currency) : "",
          cost: saved.costCents != null ? moneyInput(saved.costCents, store.currency) : "",
          answers: saved.answers ?? {},
          mode: saved.mode ?? "stock",
          days: saved.days ?? "",
          webVisible: saved.webVisible ?? true,
          warranty: saved.warranty ?? EMPTY_FORM.warranty,
        }
        setForm(() => base)
        setAccepted(new Set(saved.accepted ?? []))
        setPhotos(
          item.photos.map((p) => ({
            key: p.id,
            id: p.id,
            name: p.fileName || "Foto",
            url: p.urls?.thumbnail ?? "",
            state: "done" as const,
          })),
        )
        const asked = await api<LoadProposals>(`/api/stores/${store.id}/imports/${loadId}/ai`)
        if (cancelled) return
        setProposals(asked.proposals.filter((p) => p.itemId === item.id))
        setLookedAt(item.photos.length)
        setSaved("saved")
        setOpening(false)
      } catch (error) {
        if (!cancelled) {
          setOpenError(error)
          setOpening(false)
        }
      }
    })()
    return () => {
      cancelled = true
    }
  }, [])

  // --- fotos -------------------------------------------------------------------------------
  const live = useRef(photos)
  live.current = photos
  useEffect(
    () => () => {
      for (const p of live.current) if (p.file) URL.revokeObjectURL(p.url)
    },
    [],
  )
  const chain = useRef<Promise<unknown>>(Promise.resolve())
  const patchPhoto = (key: string, change: Partial<PhotoTile>) =>
    setPhotos((now) => now.map((p) => (p.key === key ? { ...p, ...change } : p)))

  const send = useCallback(
    (tile: PhotoTile) => {
      chain.current = chain.current.then(async () => {
        // Se quitó mientras esperaba su turno.
        if (!live.current.some((p) => p.key === tile.key) || !tile.file) return
        // La misma regla que en la ficha y en «Cargar muchos» (tablero 03): se reintenta sola una
        // vez; si vuelve a fallar, queda en rojo con «Reintentar». Lo que no es una foto no se
        // reintenta.
        let problem = "No se pudo subir"
        for (let attempt = 0; attempt < 2; attempt++) {
          patchPhoto(tile.key, {
            state: attempt ? "retrying" : "sending",
            problem: undefined,
            progress: 0,
          })
          try {
            const { loadId, itemId } = await ensureDraft()
            const blob = await preparePhoto(tile.file)
            const sent = await api<{ photo: { id: string } }>(
              `/api/stores/${store.id}/imports/${loadId}/photos?filename=${encodeURIComponent(tile.file.name.slice(0, 200))}&product=${itemId}`,
              {
                method: "POST",
                raw: { type: blob.type || "image/jpeg", data: blob },
                // Lo que va subido de verdad, en números enteros (no un paso por cada evento).
                onUploadProgress: (part, total) => {
                  const progress = total ? Math.round((part / total) * 100) / 100 : 0
                  setPhotos((now) =>
                    now.some((p) => p.key === tile.key && p.progress !== progress)
                      ? now.map((p) => (p.key === tile.key ? { ...p, progress } : p))
                      : now,
                  )
                },
              },
            )
            patchPhoto(tile.key, { state: "done", id: sent.photo.id })
            return
          } catch (error) {
            problem = error instanceof Error ? error.message : problem
            const final =
              (error instanceof ApiError &&
                ["PHOTO_TYPE", "PHOTO_TOO_LARGE", "MEDIA_OFF"].includes(error.code)) ||
              !(error instanceof ApiError || error instanceof TypeError)
            if (final) break
            if (attempt === 0) await new Promise((r) => setTimeout(r, 1500))
          }
        }
        patchPhoto(tile.key, { state: "failed", problem })
      })
    },
    [ensureDraft, store.id],
  )

  const addFiles = useCallback(
    (files: FileList | File[]) => {
      const images = [...files].filter(isImageFile)
      if (!images.length) return
      const room = MAX_PHOTOS - live.current.length
      if (room <= 0) return toast(`Ya son ${MAX_PHOTOS} fotos. Quita una para agregar otra.`)
      if (images.length > room)
        toast(`Hasta ${MAX_PHOTOS} fotos por producto: tomé las primeras ${room}.`)
      const tiles = images.slice(0, room).map<PhotoTile>((file) => ({
        key: crypto.randomUUID(),
        name: file.name || "Foto",
        url: URL.createObjectURL(file),
        state: "queued",
        file,
      }))
      setPhotos((now) => [...now, ...tiles])
      setPhase("form")
      for (const tile of tiles) send(tile)
    },
    [send],
  )

  // Pegar una foto (Ctrl+V).
  useEffect(() => {
    const paste = (e: ClipboardEvent) => {
      if (e.clipboardData?.files.length) addFiles(e.clipboardData.files)
    }
    window.addEventListener("paste", paste)
    return () => window.removeEventListener("paste", paste)
  }, [addFiles])

  const removePhoto = (tile: PhotoTile) => {
    setPhotos((now) => now.filter((p) => p.key !== tile.key))
    if (tile.file) URL.revokeObjectURL(tile.url)
    if (tile.id && handle.current)
      void api(`/api/stores/${store.id}/imports/${handle.current.loadId}/photos/${tile.id}`, {
        method: "DELETE",
      }).catch(() => undefined)
  }

  // --- la IA mira --------------------------------------------------------------------------
  const sending = photos.some(
    (p) => p.state === "queued" || p.state === "sending" || p.state === "retrying",
  )
  const done = photos.filter((p) => p.state === "done").length

  const look = useCallback(async () => {
    const h = handle.current
    if (!h) return
    setLooking(true)
    setAiOff(null)
    setStopped(false)
    const controller = new AbortController()
    cut.current = controller
    const path = `/api/stores/${store.id}/imports/${h.loadId}/products/${h.itemId}/ai`
    const show = (data: LoadProposals) => {
      const mine = data.proposals.filter((p) => p.itemId === h.itemId)
      setProposals(mine)
      setNotice(data.look?.notice ?? null)
      // Solo se llena lo que la persona no escribió mientras la IA miraba.
      setForm((f) => fillFromProposals(f, proposalsOf(mine)))
      setAccepted(new Set())
      return mine.length
    }
    try {
      show(await api<LoadProposals>(path, { method: "POST", signal: controller.signal }))
    } catch (error) {
      if (error instanceof ApiError && error.code === "STOPPED") {
        // Si la IA alcanzó a terminar justo al detener, lo propuesto ya está guardado: se muestra.
        await stopping.current
        const after = await api<LoadProposals>(
          `/api/stores/${store.id}/imports/${h.loadId}/ai`,
        ).catch(() => null)
        if (after?.look?.state === "done" && show(after) > 0) toast.info(FINISHED_TEXT)
        else {
          setStopped(true)
          toast.info(STOPPED_TEXT)
        }
      } else
        setAiOff(
          error instanceof ApiError
            ? error.message
            : "La IA no respondió. Sigue a mano: tus fotos ya están.",
        )
    } finally {
      cut.current = null
      setLookedAt(live.current.filter((p) => p.state === "done").length)
      setLooking(false)
      void queryClient.invalidateQueries({ queryKey: ["ia-tope", store.id] })
    }
  }, [queryClient, setForm, store.id])

  // La primera vez, cuando termina de subir la última foto y la IA puede mirar.
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo cuando cambian las fotos
  useEffect(() => {
    if (sending || looking || done === 0 || lookedAt > 0 || opening) return
    if (cap.isPending) return
    if (capNote) {
      setAiOff(capNote)
      setLookedAt(done)
      return
    }
    void look()
  }, [sending, done, looking, lookedAt, opening, cap.isPending])

  // --- guardar el borrador solo ---------------------------------------------------------------
  const lastSaved = useRef("")
  useEffect(() => {
    if (opening || creating) return
    // Lo de la pantalla que no cabe en el producto de la carga va en su borrador, en el servidor.
    const patch = {
      ...itemPatch(form, store.currency),
      draft: draftExtras(form, accepted, store.currency, canCost),
    }
    const snapshot = JSON.stringify(patch)
    const empty = !patch.name && !patch.category && !patch.description && !form.price
    if (snapshot === lastSaved.current || (empty && !handle.current)) return
    const wait = setTimeout(async () => {
      setSaved("saving")
      try {
        const { loadId, itemId } = await ensureDraft()
        await api(`/api/stores/${store.id}/imports/${loadId}/products/${itemId}`, {
          method: "PATCH",
          body: patch,
        })
        lastSaved.current = snapshot
        setSaved("saved")
      } catch {
        setSaved("failed")
      }
    }, 800)
    return () => clearTimeout(wait)
  }, [form, accepted, canCost, opening, creating, ensureDraft, store.currency, store.id])

  // --- lo punteado ------------------------------------------------------------------------
  const pending = pendingOf(form, proposed, accepted)
  const counts = proposalCounts(form, proposed, accepted)
  const accept = (key: string) => setAccepted((now) => new Set(now).add(key))
  const acceptAll = () => setAccepted(new Set([...accepted, ...pending]))
  const colorProposed = (color: string) =>
    proposed.colors.some((c) => c.name.toLowerCase() === color.toLowerCase())

  const colorOfPhoto = (id?: string) =>
    id ? proposed.colors.find((c) => c.photos.includes(id))?.name : undefined
  const starred = new Set(
    proposed.colors.flatMap((c) => {
      const first = photos.find((p) => p.id && c.photos.includes(p.id))
      return first ? [first.key] : []
    }),
  )

  // --- lo que falta ------------------------------------------------------------------------
  const asked = askedFields(template, proposed)
  const missing = missingOf(form, done, template, store.currency)
  const web = brand.data?.brand.link
  const slug = linkFromText(form.name)
  const url = web && slug ? `${web}${LINK_DOMAIN}/${slug}` : null

  // --- crear ----------------------------------------------------------------------------------
  const focusOn = (id: string) =>
    requestAnimationFrame(() => {
      const el = document.getElementById(id)
      el?.scrollIntoView({ block: "center", behavior: "smooth" })
      el?.focus({ preventScroll: true })
    })

  async function create() {
    const found: Record<string, string> = {}
    if (!form.name.trim()) found.name = "Escribe el nombre del producto"
    const price = readMoney(form.price, store.currency)
    if (price === null) found.price = "Escribe el precio, como 129 o 129.90"
    const min = form.min.trim() ? readMoney(form.min, store.currency) : null
    if (form.min.trim() && min === null) found.min = "Escribe el mínimo, como 110"
    else if (min !== null && price !== null && min > price)
      found.min = "El mínimo no puede ser mayor que el precio"
    if (canCost && form.cost.trim() && readMoney(form.cost, store.currency) === null)
      found.cost = "Escribe el costo, como 68"
    if (Object.keys(found).length) {
      setErrors(found)
      setFormError(null)
      return focusOn(ids[found.name ? "name" : found.price ? "price" : found.min ? "min" : "cost"])
    }
    setErrors({})
    setFormError(null)
    setCreating(true)
    try {
      const { loadId } = await ensureDraft()
      const result = await api<{
        created: number
        errors: { message: string }[]
        productIds?: string[]
      }>(`/api/stores/${store.id}/imports/${loadId}/create-product`, {
        method: "POST",
        body: createBody(form, store.currency, template, canCost),
      })
      const productId = result.productIds?.[0]
      if (!productId) {
        const message = result.errors[0]?.message ?? "No se pudo crear el producto"
        if (/nombre|ya está/i.test(message)) {
          setErrors({ name: message })
          focusOn(ids.name)
        } else setFormError(message)
        return
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: CATALOG_KEY(store.id) }),
        queryClient.invalidateQueries({ queryKey: ["borradores", store.id] }),
        queryClient.invalidateQueries({ queryKey: HOME_KEY(store.id) }),
      ])
      toast.success("Producto creado. Ya está en tu catálogo y Sofi puede ofrecerlo.")
      if (totalStock(form) === 0 && !(form.mode === "order" && Number(form.days) >= 1))
        toast.info("Saldrá como agotado: ponle stock cuando lo tengas.")
      await navigate({
        to: "/s/$id/catalog/$productId",
        params: { id: store.id, productId },
      })
    } catch (error) {
      setFormError(
        error instanceof ApiError || error instanceof Error
          ? error.message
          : "No se pudo crear el producto",
      )
    } finally {
      setCreating(false)
    }
  }

  const waiting = sending || looking
  const missingLine = missingWords(form, store.currency)
  const createLabel = creating ? "Creando…" : waiting ? "Un momento…" : "Crear producto"

  // «Catálogo › Producto nuevo»: las migas llevan de vuelta al catálogo; el estado va en el subtítulo.
  const back = <CatalogCrumbs current="Producto nuevo" />
  const draftBadge = (text: string) => (
    <span role="status" className="inline-flex items-center gap-1.5">
      <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-foreground">
        Borrador
      </span>
      {text !== "Borrador" ? <span>{text}</span> : null}
    </span>
  )
  const previewButton = {
    label: "Vista previa",
    icon: <Eye aria-hidden />,
    onClick: () => setPreviewing(true),
  }

  // «Vista previa»: lo que ve la clienta con lo que hay escrito ahora, sin guardar nada.
  const previewPrice = readMoney(form.price, store.currency)
  const preview = (
    <Dialog open={previewing} onOpenChange={setPreviewing}>
      <DialogContent className="max-h-[92dvh] gap-3 overflow-y-auto sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Vista previa</DialogTitle>
          <DialogDescription>
            En la vitrina y por WhatsApp, con lo que hay escrito ahora.
          </DialogDescription>
        </DialogHeader>
        <p className="text-sm font-medium">En la vitrina</p>
        <div className="flex flex-col gap-3 rounded-xl border p-3">
          {photos.find((t) => t.state !== "failed") ? (
            <img
              src={photos.find((t) => t.state !== "failed")?.url}
              alt=""
              className="aspect-square w-full rounded-lg object-cover"
            />
          ) : (
            <div className="grid aspect-square w-full place-items-center rounded-lg bg-muted text-sm text-muted-foreground">
              Sin fotos todavía
            </div>
          )}
          <p className="text-base font-semibold">{form.name.trim() || "Sin nombre todavía"}</p>
          <p className="text-sm font-medium">
            {previewPrice != null ? money(previewPrice, store.currency) : "Sin precio todavía"}
          </p>
          {form.colors.length ? (
            <p className="text-sm text-muted-foreground">{form.colors.join(", ")}</p>
          ) : null}
          {form.description.trim() ? (
            <Description blocks={parseDescription(form.description)} className="text-sm" />
          ) : null}
        </div>
        {form.description.trim() ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm font-medium">Sofi, por WhatsApp</p>
            <p className="whitespace-pre-wrap rounded-xl bg-muted p-3 text-sm">
              {descriptionForWhatsApp(form.description)}
            </p>
            <p className="text-xs text-muted-foreground">
              Sofi la manda con *negrita* y _cursiva_, que es como WhatsApp da formato.
            </p>
          </div>
        ) : null}
        <p className="text-xs text-muted-foreground">
          Aún es un borrador: no está en tu catálogo hasta que lo crees.
        </p>
      </DialogContent>
    </Dialog>
  )

  // Quien no puede crear (Ventas) no ve la pantalla de crear: el servidor tampoco se lo permitiría.
  if (!store.permissions.includes("settings"))
    return (
      <>
        {back}
        <StoreHeader title="Producto nuevo" />
        <PageNotice tone="aviso" label="Solo el Dueño y el Administrador">
          Crear productos le toca al Dueño y al Administrador. Puedes ver el catálogo y los
          productos.
        </PageNotice>
      </>
    )
  if (opening)
    return (
      <>
        {back}
        <StoreHeader title="Producto nuevo" subtitle="Abriendo el borrador…" />
        <p role="status" className="text-sm text-muted-foreground">
          Abriendo el borrador…
        </p>
      </>
    )
  if (openError)
    return (
      <>
        {back}
        <StoreHeader title="Producto nuevo" />
        <ErrorState
          error={openError}
          onRetry={() => void navigate({ to: "/s/$id/catalog/new", params: { id: store.id } })}
        />
      </>
    )

  const fileInputs = (
    <>
      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        className="sr-only"
        tabIndex={-1}
        aria-label="Tomar una foto del producto"
        onChange={(e) => {
          if (e.target.files) addFiles(e.target.files)
          e.target.value = ""
        }}
      />
      <input
        ref={gallery}
        type="file"
        accept="image/*"
        multiple
        className="sr-only"
        tabIndex={-1}
        aria-label="Elegir fotos de la galería"
        onChange={(e) => {
          if (e.target.files) addFiles(e.target.files)
          e.target.value = ""
        }}
      />
    </>
  )

  // --- paso 1: las fotos primero --------------------------------------------------------------
  if (phase === "photos")
    return (
      <>
        {back}
        <StoreHeader
          title="Producto nuevo"
          subtitle={draftBadge("Borrador")}
          secondary={previewButton}
          primary={{ label: "Crear producto", icon: <Check aria-hidden />, disabled: true }}
        />
        <Card
          title="Empieza por las fotos"
          aside={
            <span className="inline-flex items-center gap-1 text-sm font-medium text-primary">
              <Sparkles className="size-3.5" aria-hidden />
              La IA llena el resto
            </span>
          }
        >
          {capNote ? (
            <PageNotice tone="aviso" label="La IA no mira ahora">
              {capNote}
            </PageNotice>
          ) : null}
          <div className="grid gap-3 sm:grid-cols-2">
            <button
              type="button"
              onClick={() => camera.current?.click()}
              className="flex min-h-28 flex-col items-center justify-center gap-1 rounded-2xl bg-primary px-4 text-primary-foreground outline-none hover:bg-primary/90 focus-visible:ring-3 focus-visible:ring-ring/40"
            >
              <Camera className="size-6" aria-hidden />
              <span className="text-base font-semibold">Tomar fotos</span>
              <span className="text-sm font-medium opacity-90">Con la cámara</span>
            </button>
            <label
              className="flex min-h-28 cursor-pointer flex-col items-center justify-center gap-1 rounded-2xl border bg-card px-4 text-center outline-none hover:bg-muted/50 focus-within:ring-3 focus-within:ring-ring/40"
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault()
                addFiles(e.dataTransfer.files)
              }}
            >
              <ImagePlus className="size-6" aria-hidden />
              <span className="text-base font-semibold">De la galería</span>
              <span className="text-sm font-medium text-muted-foreground">
                {isMobile ? "O suéltalas aquí" : "O suéltalas aquí · también con Ctrl+V"}
              </span>
              <input
                type="file"
                accept="image/*"
                multiple
                className="sr-only"
                aria-label="Elegir fotos de la galería"
                onChange={(e) => {
                  if (e.target.files) addFiles(e.target.files)
                  e.target.value = ""
                }}
              />
            </label>
          </div>
          <p className="text-sm text-muted-foreground">
            De frente, de lado, el detalle y puesto, hasta {MAX_PHOTOS}. La IA las mira y llena el
            nombre, la categoría, los colores y una descripción para vender. El precio lo pones tú.
          </p>
          <p className="text-sm text-muted-foreground">
            ¿No tienes fotos ahora?{" "}
            <button
              type="button"
              onClick={() => {
                setPhase("form")
                focusOn(ids.name)
              }}
              className="inline-flex rounded-sm text-xs font-semibold text-primary underline-offset-2 hover:underline focus-visible:ring-3 focus-visible:ring-ring/40 max-sm:min-h-11 max-sm:items-center max-sm:px-2 max-sm:text-sm"
            >
              Seguir sin fotos
            </button>
          </p>
        </Card>
        {fileInputs}
        {preview}
      </>
    )

  // --- paso 2: la página del producto ---------------------------------------------------------
  const savedText =
    saved === "saving"
      ? "Guardando el borrador…"
      : saved === "failed"
        ? "El borrador no se guardó"
        : saved === "saved"
          ? "Borrador guardado"
          : "Borrador"
  const stockOk = totalStock(form) > 0

  return (
    <div className="@container/ficha flex flex-col gap-5 pb-28 @4xl/ficha:pb-0">
      {back}
      {preview}
      <StoreHeader
        title="Producto nuevo"
        subtitle={draftBadge(savedText)}
        secondary={previewButton}
        primary={{
          label: createLabel,
          icon: <Check aria-hidden />,
          onClick: () => void create(),
          disabled: creating || waiting,
        }}
      />
      {formError ? (
        <PageNotice tone="alarma" label="No se creó">
          {formError}
        </PageNotice>
      ) : null}
      <div className="grid min-w-0 items-start gap-5 @4xl/ficha:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex min-w-0 flex-col gap-5">
          <Card
            title="Fotos"
            aside={
              photos.length < MAX_PHOTOS ? (
                <span className="flex items-center gap-2">
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => camera.current?.click()}
                  >
                    <Camera aria-hidden />
                    Tomar
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => gallery.current?.click()}
                  >
                    <ImagePlus aria-hidden />
                    Galería
                  </Button>
                </span>
              ) : null
            }
          >
            {photos.length ? (
              <ul className="flex flex-wrap gap-3" aria-label="Las fotos">
                {photos.map((tile, at) => (
                  <Tile
                    key={tile.key}
                    tile={tile}
                    label={colorOfPhoto(tile.id)}
                    star={starred.has(tile.key)}
                    studying={looking && tile.state === "done"}
                    delay={(at % 3) * 0.35}
                    onRemove={() => removePhoto(tile)}
                    onRetry={() => send(tile)}
                  />
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted-foreground">
                Sin fotos todavía. Las puedes sumar cuando quieras: la IA las mira y propone lo que
                ve.
              </p>
            )}
            {proposed.colors.length ? (
              <p className="text-sm text-muted-foreground">
                ★ es la foto que Sofi manda de ese color. La IA las juntó por color.
              </p>
            ) : null}
            {looking ? (
              <div role="status" className="flex flex-col gap-0.5 text-sm">
                <p className="flex items-center gap-2 font-medium text-primary">
                  <Sparkles className="size-4 motion-safe:animate-pulse" aria-hidden />
                  <span className="min-w-0 flex-1">
                    {done === 1 ? "Estudiando tu foto…" : `Estudiando tus ${done} fotos…`}
                  </span>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    className="touch:h-11"
                    onClick={stopLook}
                  >
                    Detener
                  </Button>
                </p>
                <p className="text-muted-foreground">
                  Las miro todas juntas para escribirte el texto. Puedes seguir con el precio y las
                  tallas mientras tanto.
                </p>
              </div>
            ) : null}
            {!looking && lookedAt > 0 && (done !== lookedAt || stopped) && !capNote ? (
              <Button
                type="button"
                size="sm"
                variant="secondary"
                className="self-start"
                onClick={() => void look()}
                disabled={sending}
              >
                <Sparkles aria-hidden />
                Que la IA vuelva a mirar
              </Button>
            ) : null}
            {fileInputs}
          </Card>

          {aiOff ? (
            <PageNotice tone="aviso" label="Sigue a mano">
              La IA no mira ahora: sigue a mano. {photos.length ? "Tus fotos ya están. " : ""}
              {aiOff !== "La IA no respondió. Sigue a mano: tus fotos ya están." ? aiOff : ""}
            </PageNotice>
          ) : null}
          {notice ? (
            <PageNotice tone="aviso" label="Ojo con las fotos">
              {notice}
            </PageNotice>
          ) : null}
          <AiSuggestionBar
            count={counts.proposed}
            onAcceptAll={acceptAll}
            acceptAllLabel="Aceptar todo"
            appliedLabel="Aceptaste lo que propuso la IA."
          >
            La IA propone {counts.proposed} {counts.proposed === 1 ? "cosa" : "cosas"}
            {counts.questions ? ` y pregunta ${counts.questions} que no ve` : ""}. Lo punteado es
            suyo: cámbialo o quítalo aquí mismo.
          </AiSuggestionBar>

          <Card title="Lo que se ve en las fotos">
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={ids.name}>Nombre</Label>
              <Proposable
                pending={pending.has("name")}
                label="el nombre"
                reason={proposed.name?.reason}
                onAccept={() => accept("name")}
                onClear={() => setForm((f) => ({ ...f, name: "" }))}
              >
                <Input
                  id={ids.name}
                  value={form.name}
                  maxLength={120}
                  aria-invalid={errors.name ? true : undefined}
                  aria-describedby={errors.name ? `${ids.name}-p` : undefined}
                  className={cn(pending.has("name") && "pr-24")}
                  onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))}
                />
              </Proposable>
              <Problem id={`${ids.name}-p`} message={errors.name} />
            </div>
            <div className="grid gap-4 @xl/ficha:grid-cols-2">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={ids.category}>Categoría</Label>
                <Proposable
                  pending={pending.has("category")}
                  label="la categoría"
                  reason={proposed.category?.reason}
                  onAccept={() => accept("category")}
                  onClear={() => setForm((f) => ({ ...f, category: "" }))}
                >
                  <Input
                    id={ids.category}
                    list={ids.list}
                    value={form.category}
                    maxLength={60}
                    className={cn(pending.has("category") && "pr-24")}
                    onChange={(e) => setForm((f) => ({ ...f, category: e.target.value }))}
                  />
                </Proposable>
                <CategoryOptions id={ids.list} storeId={store.id} />
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={ids.industry}>Rubro</Label>
                <Proposable
                  pending={pending.has("industry")}
                  label="el rubro"
                  reason={proposed.industry?.reason}
                  onAccept={() => accept("industry")}
                  onClear={() => setForm((f) => ({ ...f, industry: "" }))}
                >
                  <Select
                    items={Object.fromEntries(
                      (templates.data?.industries ?? []).map((t) => [t.id, t.label]),
                    )}
                    value={form.industry || null}
                    onValueChange={(value) =>
                      setForm((f) => ({ ...f, industry: (value ?? "") as ProductIndustry | "" }))
                    }
                  >
                    <SelectTrigger
                      id={ids.industry}
                      className={cn("w-full", pending.has("industry") && "pr-24")}
                    >
                      <SelectValue placeholder="Elige el rubro" />
                    </SelectTrigger>
                    <SelectContent>
                      {(templates.data?.industries ?? []).map((t: IndustryTemplate) => (
                        <SelectItem key={t.id} value={t.id}>
                          {t.label}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </Proposable>
                <p className="text-sm text-muted-foreground">
                  De aquí salen las preguntas de abajo.
                </p>
              </div>
            </div>
            <div className="flex flex-col gap-1.5">
              <Label htmlFor={ids.description}>Descripción para vender</Label>
              <Proposable
                pending={pending.has("description")}
                label="la descripción"
                reason={proposed.description?.reason}
                onAccept={() => accept("description")}
                onClear={() => setForm((f) => ({ ...f, description: "" }))}
                className="rounded-2xl p-2"
              >
                <DescriptionEditor
                  id={ids.description}
                  value={form.description}
                  max={2000}
                  onChange={(description) => setForm((f) => ({ ...f, description }))}
                />
              </Proposable>
              <p className="text-sm text-muted-foreground">
                Negrita, cursiva y lista. Así la ve la clienta en la vitrina y así la manda Sofi por
                WhatsApp.
              </p>
            </div>
          </Card>

          <Card title="Colores, tallas y stock">
            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-medium">{template?.rowLabel ?? "Color"}es</span>
              <Proposable
                pending={pending.has("colors")}
                label="los colores"
                reason={proposed.colors[0]?.reason}
                onAccept={() => accept("colors")}
                onClear={() =>
                  setForm((f) => ({ ...f, colors: f.colors.filter((c) => !colorProposed(c)) }))
                }
                className="p-2"
              >
                <ColorChips
                  colors={form.colors}
                  proposed={proposed}
                  onRemove={(color) =>
                    setForm((f) => ({ ...f, colors: f.colors.filter((c) => c !== color) }))
                  }
                  onAdd={(color) =>
                    setForm((f) =>
                      f.colors.some((c) => c.toLowerCase() === color)
                        ? f
                        : { ...f, colors: [...f.colors, color] },
                    )
                  }
                />
              </Proposable>
            </div>
            <div className="flex max-w-sm flex-col gap-1.5">
              <Label htmlFor={ids.sizes}>{template?.columnLabel ?? "Talla"}s</Label>
              <Input
                id={ids.sizes}
                value={form.sizes}
                placeholder="35 a 42, o S, M, L"
                onChange={(e) => setForm((f) => ({ ...f, sizes: e.target.value }))}
              />
              <p className="text-sm text-muted-foreground">
                Las escribes tú: no se ven en las fotos.
              </p>
            </div>
            <StockGrid form={form} setForm={setForm} unit={unit} />
          </Card>

          <Card title="Precio">
            <div className="grid gap-4 @xl/ficha:grid-cols-3">
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={ids.price}>Precio</Label>
                <MoneyField
                  id={ids.price}
                  value={form.price}
                  currency={store.currency}
                  invalid={!!errors.price}
                  described={`${ids.price}-d ${ids.price}-p`}
                  onChange={(price) => setForm((f) => ({ ...f, price }))}
                />
                <Problem id={`${ids.price}-p`} message={errors.price} />
                <span id={`${ids.price}-d`} className="text-xs text-muted-foreground">
                  Lo pones tú. La IA nunca propone precios.
                </span>
              </div>
              <div className="flex flex-col gap-1.5">
                <Label htmlFor={ids.min}>Mínimo (opcional)</Label>
                <MoneyField
                  id={ids.min}
                  value={form.min}
                  currency={store.currency}
                  invalid={!!errors.min}
                  described={`${ids.min}-d ${ids.min}-p`}
                  onChange={(min) => setForm((f) => ({ ...f, min }))}
                />
                <Problem id={`${ids.min}-p`} message={errors.min} />
                <span id={`${ids.min}-d`} className="text-xs text-muted-foreground">
                  Hasta dónde puede bajar Sofi. Sin él, no rebaja.
                </span>
              </div>
              {canCost ? (
                <div className="flex flex-col gap-1.5">
                  <Label htmlFor={ids.cost}>Costo (opcional)</Label>
                  <MoneyField
                    id={ids.cost}
                    value={form.cost}
                    currency={store.currency}
                    invalid={!!errors.cost}
                    described={`${ids.cost}-d ${ids.cost}-p`}
                    onChange={(cost) => setForm((f) => ({ ...f, cost }))}
                  />
                  <Problem id={`${ids.cost}-p`} message={errors.cost} />
                  <span id={`${ids.cost}-d`} className="text-xs text-muted-foreground">
                    Lo que te costó cada uno: entra con el stock que pongas. Solo lo ven el Dueño y
                    el Administrador.
                  </span>
                </div>
              ) : null}
            </div>
          </Card>

          {asked.length || Object.keys(proposed.questions).length ? (
            <Card title="Lo que preguntan tus clientas">
              {asked.map((field) => (
                <AnswerField
                  key={field.key}
                  field={field}
                  value={form.answers[field.key] ?? ""}
                  pending={pending.has(`answer:${field.key}`)}
                  question={proposed.questions[field.key]?.reason}
                  reason={proposed.fields[field.key]?.reason}
                  onChange={(value) =>
                    setForm((f) => ({ ...f, answers: { ...f.answers, [field.key]: value } }))
                  }
                  onAccept={() => accept(`answer:${field.key}`)}
                  onClear={() =>
                    setForm((f) => ({ ...f, answers: { ...f.answers, [field.key]: "" } }))
                  }
                />
              ))}
            </Card>
          ) : null}

          <Card
            title="Garantía"
            aside={
              <span className="rounded-full bg-muted px-2 py-0.5 text-xs font-medium">Nuevo</span>
            }
          >
            <WarrantyChoice
              warranty={form.warranty}
              store={storeWarranty}
              storeChosen={policy.data ? policy.data.saved : true}
              settingsHref={`/s/${store.id}/settings/returns`}
              edit
              onChange={(warranty) => setForm((f) => ({ ...f, warranty }))}
            />
          </Card>
        </div>

        <aside className="flex min-w-0 flex-col gap-5 @4xl/ficha:sticky @4xl/ficha:top-24">
          <Card
            title="Lo que falta"
            aside={<span className="text-xs text-muted-foreground">Se marca solo</span>}
          >
            <MissingList heading="Para guardarlo" items={missing.toSave} />
            <hr />
            <MissingList heading="Para que Sofi lo venda sola" items={missing.sofi} />
            <p className="text-xs text-muted-foreground">
              Esto no frena crear el producto. Si falta, Sofi lo ofrece igual y lo que no sabe lo
              pregunta a la tienda.
            </p>
          </Card>

          <Card title="¿Lo tienes ahora?">
            <div role="radiogroup" aria-label="¿Lo tienes ahora?" className="flex flex-col gap-2">
              <label
                className={cn(
                  "flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 text-sm focus-within:ring-3 focus-within:ring-ring/40",
                  form.mode === "stock" && "border-primary bg-primary-soft",
                )}
              >
                <input
                  type="radio"
                  name="lo-tienes"
                  checked={form.mode === "stock"}
                  onChange={() => setForm((f) => ({ ...f, mode: "stock" }))}
                  className="accent-primary"
                />
                <span className="font-semibold">Sí, tengo stock</span>
              </label>
              <label
                className={cn(
                  "flex min-h-12 cursor-pointer items-center gap-3 rounded-xl border px-3 py-2 text-sm focus-within:ring-3 focus-within:ring-ring/40",
                  form.mode === "order" && "border-primary bg-primary-soft",
                )}
              >
                <input
                  type="radio"
                  name="lo-tienes"
                  checked={form.mode === "order"}
                  onChange={() => setForm((f) => ({ ...f, mode: "order" }))}
                  className="accent-primary"
                />
                <span className="flex flex-col">
                  <span className="font-semibold">Por encargo</span>
                  <span className="flex flex-wrap items-center gap-1.5 text-muted-foreground">
                    Lo consigo en
                    <Input
                      id={ids.days}
                      aria-label="Días para conseguirlo"
                      inputMode="numeric"
                      placeholder="…"
                      value={form.days}
                      disabled={form.mode !== "order"}
                      className="h-8 w-16 text-center"
                      onChange={(e) =>
                        setForm((f) => ({
                          ...f,
                          days: e.target.value.replace(/\D/g, "").slice(0, 3),
                        }))
                      }
                    />
                    días
                  </span>
                </span>
              </label>
            </div>
            {!stockOk && form.mode === "stock" ? (
              <p className="text-xs text-muted-foreground">
                Sin stock se crea igual y sale como agotado.
              </p>
            ) : null}
          </Card>

          <Card title="Catálogo web">
            <div className="flex items-center justify-between gap-3 text-sm">
              <label htmlFor={`${ids.days}-web`}>Se muestra en tu catálogo</label>
              <Switch
                id={`${ids.days}-web`}
                checked={form.webVisible}
                onCheckedChange={(webVisible) => setForm((f) => ({ ...f, webVisible }))}
              />
            </div>
            {form.webVisible && url ? (
              <p className="truncate text-xs text-muted-foreground" title={url}>
                {url}
              </p>
            ) : null}
            {!form.webVisible ? (
              <p className="text-xs text-muted-foreground">
                No se muestra en tu catálogo web. Sofi lo puede ofrecer igual.
              </p>
            ) : (
              <p className="text-xs text-muted-foreground">
                Un borrador nunca sale: se muestra cuando lo creas.
              </p>
            )}
          </Card>
        </aside>
      </div>

      {/* En el celular, «Crear producto» queda siempre abajo, diciendo qué falta. */}
      <div className="fixed inset-x-0 bottom-0 z-20 flex items-center gap-3 border-t bg-card px-4 py-3 @4xl/ficha:hidden">
        <p className="min-w-0 flex-1 text-sm text-muted-foreground" role="status">
          {waiting
            ? looking
              ? "La IA está mirando las fotos…"
              : "Subiendo las fotos…"
            : missingLine.length
              ? `Faltan: ${missingLine.join(", ")}`
              : "Todo listo"}
        </p>
        <Button
          type="button"
          size="lg"
          className="min-h-11 shrink-0"
          disabled={creating || waiting}
          onClick={() => void create()}
        >
          {createLabel}
        </Button>
      </div>
      {fileInputs}
    </div>
  )
}

function MissingList({
  heading,
  items,
}: {
  heading: string
  items: { id: string; label: string; ok: boolean; note?: string }[]
}) {
  return (
    <div className="flex flex-col gap-2">
      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
        {heading}
      </h3>
      <ul className="flex flex-col gap-2">
        {items.map((item) => (
          <li key={item.id} className="flex items-start gap-2.5 text-sm">
            <span
              aria-hidden
              className={cn(
                "mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border",
                item.ok && "border-success bg-success text-success-foreground",
              )}
            >
              {item.ok ? <Check className="size-3" /> : null}
            </span>
            <span className="flex min-w-0 flex-col">
              <span>
                {item.label}
                <span className="sr-only">{item.ok ? ": listo" : ": falta"}</span>
              </span>
              {item.note && (item.ok || item.id === "stock" || item.id === "min") ? (
                <span className="text-xs text-muted-foreground">{item.note}</span>
              ) : null}
            </span>
          </li>
        ))}
      </ul>
    </div>
  )
}
