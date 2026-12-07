import {
  Badge,
  Breadcrumb,
  BreadcrumbItem,
  BreadcrumbLink,
  BreadcrumbList,
  BreadcrumbPage,
  BreadcrumbSeparator,
  Button,
  toast,
} from "@shared/ui"
import {
  clearSubmitErrors,
  DataTable,
  DataTableSkeleton,
  EmptyState,
  ErrorState,
  FormDrawer,
  setSubmitErrors,
  submitErrorMessage,
  useAppForm,
  useFormSurface,
} from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useNavigate } from "@tanstack/react-router"
import { type ColumnDef, getCoreRowModel, useReactTable } from "@tanstack/react-table"
import { Download, Images, Package, Plus, Upload } from "lucide-react"
import { useMemo, useRef, useState } from "react"
import { CatalogTabs } from "./inventory"
import { api } from "./lib/api"
import { HOME_KEY } from "./lib/home"
import type { IndustryTemplate } from "./lib/product"
import { listWords, READINESS_LEVEL_TITLES } from "./lib/readiness"
import {
  type CatalogItem,
  money,
  optionsSummary,
  type ProductOption,
  readMoney,
  valuesSummary,
} from "./lib/store"
import { download, Photo } from "./parts"
import { useTemplates } from "./product/details"
import { SofiDot, Swatch } from "./product/parts"
import { StateBadge } from "./product/sidebar"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * El catálogo (lienzo B, tablero 7): lo único de lo que habla Sofi. Cada producto agrupa sus
 * variantes; aquí se ven con su precio, sus opciones y lo que queda. Dueño y Administrador
 * agregan productos o suben una hoja; Ventas lo ve.
 */

/** «Catálogo › lo que se está viendo»: las migas que vuelven al catálogo desde un producto o su borrador. */
export function CatalogCrumbs({ current }: { current: string }) {
  const { store } = useStoreContext()
  return (
    <Breadcrumb>
      <BreadcrumbList>
        <BreadcrumbItem>
          <BreadcrumbLink render={<Link to="/s/$id/catalog" params={{ id: store.id }} />}>
            Catálogo
          </BreadcrumbLink>
        </BreadcrumbItem>
        <BreadcrumbSeparator />
        <BreadcrumbItem>
          <BreadcrumbPage>{current}</BreadcrumbPage>
        </BreadcrumbItem>
      </BreadcrumbList>
    </Breadcrumb>
  )
}

export const CATALOG_KEY = (storeId: string) => ["catalogo", storeId]

export function useCatalog(storeId: string) {
  return useQuery({
    queryKey: CATALOG_KEY(storeId),
    queryFn: () => api<{ products: CatalogItem[] }>(`/api/stores/${storeId}/catalog`),
  })
}

function priceSpan(item: { fromCents: number; toCents: number }, currency: string) {
  return item.fromCents === item.toCents
    ? money(item.fromCents, currency)
    : `${money(item.fromCents, currency)} a ${money(item.toCents, currency)}`
}

/** Cómo se cuentan las unidades de cada rubro (de la plantilla); sin rubro, «unidades». */
function unitsOf(templates: IndustryTemplate[] | undefined, industry: CatalogItem["industry"]) {
  const found = templates?.find((t) => t.id === industry)
  return { unit: found?.unit ?? "unidades", unitOne: found?.unitOne ?? "unidad" }
}

/** «blanca, negra · 35 a 42»: los colores y el rango de la otra opción. */
function axisText(item: CatalogItem) {
  const sizes = item.options.find((_, i) => i !== item.colorOption)
  const range =
    sizes && sizes.values.length > 1 ? valuesSummary(sizes.values) : (sizes?.values[0] ?? "")
  return { colors: item.colors.map((c) => c.value).join(", "), range }
}

interface DraftRow {
  loadId: string
  itemId: string
  name: string
  photos: number
  createdByName: string | null
  touchedAt: string
  discardsAt: string
  photoUrl: string | null
}

const DRAFTS_KEY = (storeId: string) => ["borradores", storeId]

/** Los borradores de «Nuevo producto» (D3): cargas de un producto a medias, para «Seguir». */
function useDrafts(storeId: string, enabled: boolean) {
  return useQuery({
    queryKey: DRAFTS_KEY(storeId),
    queryFn: () =>
      api<{ drafts: DraftRow[] }>(`/api/stores/${storeId}/product-drafts`).then((r) => r.drafts),
    enabled,
    // Sin permiso o sin conexión, el catálogo se ve igual: es un aviso aparte.
    retry: false,
  })
}

/** «de hoy», «de ayer» o «de hace 3 días», por la hora de quien mira. */
function draftWhen(touchedAt: string, now = new Date()) {
  const day = (d: Date) => Math.floor((d.getTime() - d.getTimezoneOffset() * 60_000) / 86_400_000)
  const days = day(now) - day(new Date(touchedAt))
  return days <= 0 ? "de hoy" : days === 1 ? "de ayer" : `de hace ${days} días`
}

function DraftList({ drafts, storeId }: { drafts: DraftRow[]; storeId: string }) {
  const navigate = useNavigate()
  return (
    <ul aria-label="Borradores" className="flex flex-col divide-y rounded-xl border bg-card">
      {drafts.map((d) => (
        <li key={d.loadId} className="flex min-w-0 items-center gap-3 px-3 py-2.5">
          {d.photoUrl ? (
            <img
              src={d.photoUrl}
              alt=""
              className="size-11 shrink-0 rounded-lg border object-cover"
            />
          ) : (
            <span aria-hidden className="size-11 shrink-0 rounded-lg border bg-muted" />
          )}
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate font-semibold">{d.name || "Producto nuevo"}</span>
            <span
              className="truncate text-xs text-muted-foreground"
              title={`Se borra solo el ${new Date(d.discardsAt).toLocaleDateString("es-PE", { day: "numeric", month: "long" })}`}
            >
              Borrador {draftWhen(d.touchedAt)} · se borra solo si nadie lo toca
            </span>
          </span>
          <Badge variant="outline" className="max-sm:hidden">
            Borrador
          </Badge>
          <Button
            size="sm"
            variant="secondary"
            className="max-sm:min-h-11 max-sm:px-4"
            aria-label={`Seguir con el borrador ${d.name || "sin nombre"}`}
            onClick={() =>
              void navigate({
                to: "/s/$id/catalog/new",
                params: { id: storeId },
                search: { draft: d.loadId },
              })
            }
          >
            Seguir
          </Button>
        </li>
      ))}
    </ul>
  )
}

export function CatalogPage() {
  const { store } = useStoreContext()
  const canEdit = store.permissions.includes("settings")
  const costs = store.permissions.includes("costs.view")
  const catalog = useCatalog(store.id)
  const navigate = useNavigate()
  const templates = useTemplates(store.id)
  const [uploading, setUploading] = useState(false)
  const drafts = useDrafts(store.id, canEdit)
  const newProduct = () => void navigate({ to: "/s/$id/catalog/new", params: { id: store.id } })
  const products = catalog.data?.products ?? []
  const variants = products.reduce((n, p) => n + p.variantCount, 0)
  const soldOut = products.filter((p) => p.stock === 0).length

  const columns = useMemo<ColumnDef<CatalogItem>[]>(
    () => [
      {
        id: "foto",
        header: "Foto",
        meta: { view: { role: "media" } },
        cell: ({ row }) => (
          <Photo storeId={store.id} photoId={row.original.photoId} alt="" className="size-11" />
        ),
      },
      {
        id: "producto",
        header: "Producto",
        meta: { view: { role: "title" } },
        cell: ({ row }) => (
          <span className="flex min-w-0 flex-col">
            {/* El nombre es el enlace a la ficha: con Tab se llega, Enter la abre y el lector
                de pantalla lo lee por su nombre. Toda la fila también la abre con el mouse. */}
            <Link
              to="/s/$id/catalog/$productId"
              params={{ id: store.id, productId: row.original.id }}
              className="truncate rounded-sm font-semibold outline-none hover:underline focus-visible:underline focus-visible:ring-3 focus-visible:ring-ring/40"
            >
              {row.original.name}
            </Link>
            {row.original.category ? (
              <span className="truncate text-xs text-muted-foreground">
                {row.original.category}
              </span>
            ) : null}
            {/* En el celular no hay columna de estado: lo que no es «Disponible» se dice aquí. */}
            {row.original.state !== "in_stock" && row.original.state !== "out_of_stock" ? (
              <StateBadge state={row.original.state} className="mt-1 self-start md:hidden" />
            ) : null}
          </span>
        ),
      },
      {
        id: "precio",
        header: "Precio",
        meta: { view: { primary: true } },
        cell: ({ row }) => (
          <span className="tabular-nums">{priceSpan(row.original, store.currency)}</span>
        ),
      },
      {
        id: "variantes",
        header: "Color y talla",
        meta: { view: { tableOnly: true } },
        cell: ({ row }) => {
          const { colors, range } = axisText(row.original)
          if (!colors && !range) return <span className="text-muted-foreground">Única</span>
          return (
            <span className="flex min-w-0 items-center gap-2">
              {row.original.colors.length ? (
                <span className="flex -space-x-1">
                  {row.original.colors.map((c) => (
                    <Swatch
                      key={c.value}
                      hex={c.hex}
                      hex2={c.hex2}
                      className="size-4 ring-2 ring-card"
                    />
                  ))}
                </span>
              ) : null}
              <span className="truncate text-sm">
                {colors}
                {range ? (
                  <span className="text-muted-foreground">
                    {colors ? " · " : ""}
                    {range}
                  </span>
                ) : null}
              </span>
            </span>
          )
        },
      },
      {
        id: "stock",
        header: "Queda",
        meta: { view: { primary: true } },
        cell: ({ row }) => {
          const item = row.original
          const { unit, unitOne } = unitsOf(templates.data?.industries, item.industry)
          // Por encargo, con cupo o en preventa se vende sin stock: no se dice «Agotado».
          const sellsAnyway = ["made_to_order", "limited_capacity", "presale"].includes(item.state)
          return item.stock === 0 ? (
            sellsAnyway ? (
              <span className="text-muted-foreground">Sin stock · se vende igual</span>
            ) : (
              <Badge variant="outline">Agotado</Badge>
            )
          ) : (
            <span className="tabular-nums">
              {item.stock} {item.stock === 1 ? unitOne : unit}
              {item.soldOut ? (
                <span className="text-muted-foreground"> · {item.soldOut} sin stock</span>
              ) : null}
            </span>
          )
        },
      },
      // El costo promedio del kardex: solo para quien ve costos (lienzo del kardex).
      ...(costs
        ? ([
            {
              id: "cost",
              header: "Costo promedio",
              meta: { view: { tableOnly: true } },
              cell: ({ row }) => {
                const cost = row.original.cost
                return cost ? (
                  <span className="tabular-nums">{priceSpan(cost, store.currency)}</span>
                ) : (
                  <span className="text-muted-foreground">Sin costo</span>
                )
              },
            },
          ] satisfies ColumnDef<CatalogItem>[])
        : []),
      {
        id: "estado",
        header: "Estado",
        meta: { view: { tableOnly: true } },
        cell: ({ row }) => <StateBadge state={row.original.state} />,
      },
      {
        id: "sofi",
        header: "Sofi",
        meta: { view: { tableOnly: true } },
        cell: ({ row }) => {
          const r = row.original.readiness
          return (
            <span className="flex items-center gap-2 text-sm">
              <SofiDot done={r.done} total={r.total} sellsAlone={r.sellsAlone} />
              <span className={r.sellsAlone ? undefined : "text-warning"}>
                {r.firstLevel === null
                  ? "Responde todo"
                  : `${READINESS_LEVEL_TITLES[r.firstLevel]} · ${listWords(r.firstMissing, 2)}`}
              </span>
            </span>
          )
        },
      },
    ],
    [store.id, store.currency, templates.data, costs],
  )
  const table = useReactTable({ data: products, columns, getCoreRowModel: getCoreRowModel() })

  return (
    <>
      <StoreHeader
        title="Catálogo"
        subtitle={
          catalog.data
            ? `${products.length} ${products.length === 1 ? "producto" : "productos"} · ${variants} ${variants === 1 ? "variante" : "variantes"}${soldOut ? ` · ${soldOut} ${soldOut === 1 ? "agotado" : "agotados"}` : ""}`
            : "Lo que vendes, con sus variantes y su stock."
        }
        // Un solo botón: con fotos o sin ellas es la misma página (D2). Lo de muchos, en el menú.
        primary={
          canEdit
            ? { label: "Nuevo producto", icon: <Plus aria-hidden />, onClick: newProduct }
            : undefined
        }
        menu={
          canEdit
            ? [
                {
                  label: "Cargar muchos",
                  icon: <Images aria-hidden />,
                  onSelect: () =>
                    void navigate({ to: "/s/$id/catalog/import", params: { id: store.id } }),
                },
                {
                  label: "Subir una hoja",
                  icon: <Upload aria-hidden />,
                  onSelect: () => setUploading(true),
                },
              ]
            : undefined
        }
      />
      <CatalogTabs value="products" />

      {drafts.data && drafts.data.length > 0 ? (
        <DraftList drafts={drafts.data} storeId={store.id} />
      ) : null}

      {catalog.isPending ? (
        <DataTableSkeleton columnCount={7} rowCount={4} label="Cargando el catálogo" />
      ) : null}
      {catalog.isError ? (
        <ErrorState error={catalog.error} onRetry={() => void catalog.refetch()} />
      ) : null}
      {catalog.data && products.length === 0 ? (
        <EmptyState
          icon={Package}
          title="Tu catálogo está vacío"
          description={
            canEdit
              ? "Crea tu primer producto con sus fotos o súbelos de una vez con una hoja. Sofi solo ofrece lo que está aquí."
              : "Cuando el dueño o un administrador agregue productos, aparecen aquí."
          }
          // En el celular la cabecera deja solo íconos: las formas de empezar, aquí con su nombre.
          actionLabel={canEdit ? "Nuevo producto" : undefined}
          onAction={canEdit ? newProduct : undefined}
          secondaryActionLabel={canEdit ? "Subir una hoja" : undefined}
          onSecondaryAction={canEdit ? () => setUploading(true) : undefined}
        />
      ) : null}
      {products.length > 0 ? (
        <DataTable
          table={table}
          isFetching={catalog.isFetching}
          onRowClick={(item) =>
            void navigate({
              to: "/s/$id/catalog/$productId",
              params: { id: store.id, productId: item.id },
            })
          }
        />
      ) : null}
      {uploading ? <SheetUpload onClose={() => setUploading(false)} /> : null}
    </>
  )
}

/** «35 a 42» o «35-42» son las tallas seguidas; lo demás, separado por comas. */
export function readValues(text: string): string[] {
  return text
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean)
    .flatMap((part) => {
      const range = /^(\d{1,3})\s*(?:a|-)\s*(\d{1,3})$/i.exec(part)
      if (!range) return [part]
      const [from, to] = [Number(range[1]), Number(range[2])]
      if (to < from || to - from > 40) return [part]
      return Array.from({ length: to - from + 1 }, (_, i) => String(from + i))
    })
}

/** Las categorías que ya usa la tienda, para elegirlas al escribir (`list` del campo). */
export function CategoryOptions({ id, storeId }: { id: string; storeId: string }) {
  const catalog = useCatalog(storeId)
  const categories = [
    ...new Set((catalog.data?.products ?? []).map((p) => p.category).filter(Boolean)),
  ]
  return (
    <datalist id={id}>
      {categories.map((c) => (
        <option key={c} value={c ?? ""} />
      ))}
    </datalist>
  )
}

interface SheetResult {
  products: {
    name: string
    category: string | null
    options: ProductOption[]
    variants: number
    stock: number
    fromCents: number
    toCents: number
  }[]
  errors: { row: number; message: string }[]
  saved: boolean
}

/**
 * «Subir una hoja» (decisión 10): una fila por variante. Primero muestra qué se va a crear y qué
 * errores hay; nada se guarda hasta confirmar.
 */
function SheetUpload({ onClose }: { onClose: () => void }) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const input = useRef<HTMLInputElement>(null)
  // La hoja tal como está: CSV o Excel (.xlsx); el servidor la lee (ADR 0236).
  const form = useAppForm({
    defaultValues: { sheet: null as File | null },
    onSubmit: async ({ value }) => {
      // Sin nada que crear, «Elegir la hoja» solo abre el selector (abajo): no llega aquí.
      if (value.sheet) await save.mutateAsync(value.sheet)
    },
  })
  const surface = useFormSurface(form)
  const file = useStore(form.store, (state) => state.values.sheet)
  const send = (text: Blob, confirm: boolean) =>
    api<SheetResult>(`/api/stores/${store.id}/catalog/sheet${confirm ? "?confirm=1" : ""}`, {
      method: "POST",
      raw: { type: text.type || "text/csv", data: text },
    })
  const preview = useMutation({ mutationFn: (text: Blob) => send(text, false) })
  const save = useMutation({
    mutationFn: (text: Blob) => send(text, true),
    onSuccess: async (result) => {
      if (!result.saved) {
        preview.reset()
        if (file) preview.mutate(file)
        return
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: CATALOG_KEY(store.id) }),
        queryClient.invalidateQueries({ queryKey: HOME_KEY(store.id) }),
      ])
      toast.success(
        `Listo: ${result.products.length} ${result.products.length === 1 ? "producto agregado" : "productos agregados"}. Suma sus fotos en cada uno.`,
      )
      onClose()
    },
  })
  const example = useMutation({
    mutationFn: () => api<Blob>(`/api/stores/${store.id}/catalog/sample-sheet`, { as: "blob" }),
    onSuccess: (blob) => download(blob, "catalogo-ejemplo.csv"),
    onError: (error) => toast.error(error.message),
  })

  async function choose(chosen: File | undefined) {
    if (!chosen) return
    clearSubmitErrors(form)
    save.reset()
    const refuse = (message: string) => {
      form.setFieldValue("sheet", null)
      setSubmitErrors(form, { fields: { sheet: message } })
    }
    if (!/\.(csv|txt|xlsx)$/i.test(chosen.name))
      return refuse(
        "Sube tu hoja de Excel (.xlsx) o un CSV. En Google Sheets: Archivo › Descargar › Microsoft Excel o CSV.",
      )
    if (chosen.size > 1_000_000)
      return refuse("La hoja es muy grande: divídela en partes de hasta 2000 filas.")
    form.setFieldValue("sheet", chosen)
    preview.mutate(chosen)
  }

  const result = preview.data
  const ready = result && result.errors.length === 0 && result.products.length > 0
  const variants = result?.products.reduce((n, p) => n + p.variants, 0) ?? 0
  const failed = preview.error

  return (
    <FormDrawer
      {...surface}
      open
      title="Subir una hoja"
      description="Una fila por variante: el producto, sus opciones, el precio y el stock. Las fotos se agregan después en cada producto."
      onClose={onClose}
      // Sin hoja revisada, el botón abre el selector en el mismo toque (el navegador solo lo permite así).
      onSubmit={(event) => {
        if (ready && file) return surface.onSubmit(event)
        event.preventDefault()
        input.current?.click()
      }}
      error={surface.error ?? (failed ? submitErrorMessage(failed) : null)}
      submitLabel={
        ready
          ? `Crear ${result.products.length} ${result.products.length === 1 ? "producto" : "productos"}`
          : file
            ? "Elegir otra hoja"
            : "Elegir la hoja"
      }
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-col gap-2 rounded-lg border bg-surface-muted p-4 text-sm">
          <p>
            Sube tu hoja de Excel o un CSV, con las tallas en filas o una columna por talla. Si no
            tienes una, empieza con la de ejemplo y reemplaza sus filas por las tuyas.
          </p>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="self-start"
            disabled={example.isPending}
            onClick={() => example.mutate()}
          >
            <Download aria-hidden />
            Descargar la hoja de ejemplo
          </Button>
        </div>
        <input
          ref={input}
          type="file"
          accept=".csv,.xlsx,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          className="sr-only"
          tabIndex={-1}
          aria-hidden
          onChange={(e) => {
            void choose(e.target.files?.[0])
            e.target.value = ""
          }}
        />
        <form.AppField name="sheet">
          {(field) => (
            <field.Control label="Tu hoja">
              {(control) => (
                <Button
                  {...control.props}
                  type="button"
                  variant="outline"
                  className="max-w-full justify-start truncate"
                  onClick={() => input.current?.click()}
                >
                  {file ? file.name : "Elegir archivo…"}
                </Button>
              )}
            </field.Control>
          )}
        </form.AppField>
        {preview.isPending ? (
          <p className="text-sm text-muted-foreground">Revisando la hoja…</p>
        ) : null}
        {result && result.errors.length > 0 ? (
          <div role="alert" className="flex flex-col gap-2 rounded-lg border border-danger/40 p-4">
            <p className="text-sm font-semibold">
              {result.errors.length === 1 ? "Hay un error" : `Hay ${result.errors.length} errores`}:
              corrígelos en tu hoja y súbela otra vez. No se guardó nada.
            </p>
            <ul className="flex max-h-60 flex-col gap-1 overflow-y-auto text-sm">
              {result.errors.map((e) => (
                <li key={`${e.row}-${e.message}`}>
                  {e.row > 0 ? <span className="font-medium">Fila {e.row}: </span> : null}
                  {e.message}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        {result && result.products.length > 0 ? (
          <div className="flex flex-col gap-2">
            <p className="text-sm font-semibold">
              {ready ? "Se va a crear" : "Lo que se leyó bien"}: {result.products.length}{" "}
              {result.products.length === 1 ? "producto" : "productos"} con {variants}{" "}
              {variants === 1 ? "variante" : "variantes"}
            </p>
            <ul className="flex max-h-72 flex-col divide-y overflow-y-auto rounded-lg border text-sm">
              {result.products.map((p) => (
                <li key={p.name} className="flex flex-col gap-0.5 px-3 py-2">
                  <span className="font-medium">{p.name}</span>
                  <span className="text-muted-foreground">
                    {[
                      priceSpan(p, store.currency),
                      optionsSummary(p.options) || "Sin variantes",
                      `${p.stock} en stock`,
                    ].join(" · ")}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </FormDrawer>
  )
}
