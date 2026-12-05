import {
  Button,
  Field,
  FieldDescription,
  FieldError,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
  Input,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Textarea,
  toast,
} from "@odentia/ui"
import {
  DataTable,
  DataTableSkeleton,
  DatePickerButton,
  EmptyState,
  ErrorState,
  FormDrawer,
  RadioChips,
  submitErrorMessage,
  ViewTabs,
} from "@odentia/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { type ColumnDef, getCoreRowModel, useReactTable } from "@tanstack/react-table"
import { ArrowLeftRight, Download, Plus } from "lucide-react"
import { useId, useMemo, useState } from "react"
import { CATALOG_KEY, useCatalog } from "./catalog"
import { api } from "./lib/api"
import { HOME_KEY } from "./lib/home"
import { when } from "./lib/orders"
import type { Sheet, SheetVariant } from "./lib/product"
import {
  currencySymbol,
  MOVEMENT_NAMES,
  money,
  readMoney,
  type StoreMovement,
  variantName,
} from "./lib/store"
import { download } from "./parts"
import { PRODUCT_KEY } from "./product/details"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * El kardex con costo (lienzo del kardex): el stock y el costo salen solo de los movimientos.
 * Aquí viven la pestaña Inventario del catálogo (lo que vale lo que hay y los movimientos de la
 * tienda) y el formulario rápido de movimiento, el mismo desde Inventario y desde la ficha: una
 * compra, un ajuste por conteo o una corrección de costo (cantidad 0), para todas las tallas o
 * desglosado por talla.
 */

export type MovementKind = "entry" | "adjustment" | "cost_correction"

export const MOVEMENTS_KEY = (storeId: string) => ["movimientos", storeId]

/** Las dos pestañas del catálogo: lo que vendes y lo que entra y sale. */
export function CatalogTabs({ value }: { value: "products" | "inventory" }) {
  const { store } = useStoreContext()
  const navigate = useNavigate()
  return (
    <ViewTabs
      label="Qué ver del catálogo"
      value={value}
      onValueChange={(next) =>
        void navigate({
          to: next === "inventory" ? "/s/$id/catalog/inventory" : "/s/$id/catalog",
          params: { id: store.id },
        })
      }
      options={[
        { value: "products", label: "Productos" },
        { value: "inventory", label: "Inventario" },
      ]}
    />
  )
}

/** Cómo se dice un movimiento: «Compra», «Cambio manual», «Costo de partida» o su tipo. */
export function movementTitle(m: { kind: StoreMovement["kind"]; reason: string | null }): {
  title: string
  note: string | null
} {
  const own = ["Compra", "Inventario inicial", "Cambio manual", "Costo de partida"]
  if (m.reason && own.includes(m.reason)) return { title: m.reason, note: null }
  if (m.kind === "entry") return { title: "Compra", note: m.reason }
  return { title: MOVEMENT_NAMES[m.kind], note: m.reason }
}

const KIND_OPTIONS: { value: StoreMovement["kind"]; label: string; costs?: true }[] = [
  { value: "entry", label: "Compras" },
  { value: "sale", label: "Ventas" },
  { value: "cancellation", label: "Ventas anuladas" },
  { value: "adjustment", label: "Ajustes" },
  { value: "return", label: "Devoluciones" },
  { value: "damaged", label: "Dañados" },
  { value: "warranty", label: "Garantía con el proveedor" },
  { value: "cost_correction", label: "Correcciones de costo", costs: true },
]

interface Movements {
  units: number
  valueCents: number | null
  unitsWithoutCost: number | null
  more: boolean
  movements: StoreMovement[]
}

interface InventorySearch {
  product?: string
}

export function inventorySearch(s: Record<string, unknown>): InventorySearch {
  return typeof s.product === "string" && s.product ? { product: s.product } : {}
}

/** Catálogo › Inventario: lo que vale lo que tienes y todo lo que entró y salió. */
export function InventoryPage() {
  const { store } = useStoreContext()
  const search = useSearch({ strict: false }) as InventorySearch
  const navigate = useNavigate()
  const canEdit = store.permissions.includes("settings")
  const costs = store.permissions.includes("costs.view")
  const catalog = useCatalog(store.id)
  const [kind, setKind] = useState<StoreMovement["kind"] | "">("")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const [moving, setMoving] = useState(false)
  const productId = search.product ?? ""
  const query = new URLSearchParams({
    ...(productId ? { productId } : {}),
    ...(kind ? { kind } : {}),
    ...(from ? { from } : {}),
    ...(to ? { to } : {}),
  }).toString()
  const movements = useQuery({
    queryKey: [...MOVEMENTS_KEY(store.id), query],
    queryFn: () => api<Movements>(`/api/stores/${store.id}/movements${query ? `?${query}` : ""}`),
  })
  const csv = useMutation({
    mutationFn: () =>
      api<Blob>(`/api/stores/${store.id}/movements.csv${query ? `?${query}` : ""}`, {
        as: "blob",
      }),
    onSuccess: (blob) => download(blob, "movimientos.csv"),
    onError: (error) => toast.error(error.message),
  })
  const fmt = (cents: number) => money(cents, store.currency)
  const products = catalog.data?.products ?? []
  const productNames: Record<string, string> = Object.fromEntries([
    ["", "Todos los productos"],
    ...products.map((p) => [p.id, p.name]),
  ])
  const kindNames: Record<string, string> = Object.fromEntries([
    ["", "Todos los movimientos"],
    ...KIND_OPTIONS.filter((k) => costs || !k.costs).map((k) => [k.value, k.label]),
  ])
  // biome-ignore lint/correctness/useExhaustiveDependencies: `fmt` solo depende de la moneda
  const columns = useMemo<ColumnDef<StoreMovement>[]>(
    () => [
      {
        id: "when",
        header: "Fecha",
        cell: ({ row }) => (
          <span className="whitespace-nowrap">{when(row.original.createdAt)}</span>
        ),
      },
      {
        id: "product",
        header: "Producto y talla",
        cell: ({ row }) => (
          <span className="flex flex-col">
            <span className="font-medium">{row.original.productName}</span>
            {row.original.variantName ? (
              <span className="text-xs text-muted-foreground">{row.original.variantName}</span>
            ) : null}
          </span>
        ),
      },
      {
        id: "movement",
        header: "Movimiento",
        cell: ({ row }) => {
          const m = row.original
          const { title, note } = movementTitle(m)
          return (
            <span className="flex flex-col">
              <span>
                {title}
                {m.reference ? ` · ${m.reference}` : ""}
              </span>
              <span className="text-xs text-muted-foreground">
                {[note ? `«${note}»` : null, m.actorName].filter(Boolean).join(" · ")}
              </span>
            </span>
          )
        },
      },
      {
        id: "quantity",
        header: () => <span className="block text-right">Cantidad</span>,
        cell: ({ row }) => (
          <span className="block text-right tabular-nums">
            {row.original.quantity > 0
              ? `+${row.original.quantity}`
              : row.original.quantity < 0
                ? `−${-row.original.quantity}`
                : "0"}
          </span>
        ),
      },
      ...(costs
        ? ([
            {
              id: "unit",
              header: () => <span className="block text-right">Costo de cada uno</span>,
              cell: ({ row }) => {
                const m = row.original
                const text =
                  m.kind === "cost_correction" && m.previousAverageCents !== null
                    ? `${fmt(m.previousAverageCents)} → ${fmt(m.unitCostCents ?? 0)}`
                    : m.unitCostCents !== null
                      ? fmt(m.unitCostCents)
                      : "—"
                return <span className="block text-right tabular-nums">{text}</span>
              },
            },
          ] satisfies ColumnDef<StoreMovement>[])
        : []),
      {
        id: "balance",
        header: () => <span className="block text-right">Quedan</span>,
        cell: ({ row }) => (
          <span className="block text-right tabular-nums">{row.original.balance}</span>
        ),
      },
      ...(costs
        ? ([
            {
              id: "value",
              header: () => <span className="block text-right">Valen</span>,
              cell: ({ row }) => {
                const m = row.original
                return (
                  <span className="block text-right tabular-nums">
                    {m.averageCents !== null ? fmt(m.averageCents * m.balance) : "—"}
                  </span>
                )
              },
            },
          ] satisfies ColumnDef<StoreMovement>[])
        : []),
    ],
    [costs, store.currency],
  )
  const rows = movements.data?.movements ?? []
  const table = useReactTable({ data: rows, columns, getCoreRowModel: getCoreRowModel() })
  const filtered = Boolean(productId || kind || from || to)
  const data = movements.data

  return (
    <>
      <StoreHeader
        title="Catálogo"
        subtitle={
          data
            ? `${data.units} ${data.units === 1 ? "unidad" : "unidades"}${data.valueCents !== null ? ` · valen ${fmt(data.valueCents)}` : ""}`
            : "Lo que entra y sale de tu tienda."
        }
        primary={
          canEdit
            ? {
                label: "Movimiento",
                icon: <Plus aria-hidden />,
                onClick: () => setMoving(true),
              }
            : undefined
        }
      />
      <CatalogTabs value="inventory" />
      {data && data.valueCents !== null ? (
        <div className="flex flex-col gap-1 rounded-lg border p-4">
          <span className="text-sm text-muted-foreground">Lo que tienes vale</span>
          <span className="text-2xl font-semibold tabular-nums">{fmt(data.valueCents)}</span>
          <span className="text-sm text-muted-foreground">
            Lo que te costó lo que hay hoy, al costo promedio de cada talla.
            {data.unitsWithoutCost
              ? ` ${data.unitsWithoutCost} ${data.unitsWithoutCost === 1 ? "unidad no suma: no tiene" : "unidades no suman: no tienen"} costo.`
              : ""}
          </span>
        </div>
      ) : null}
      <div className="flex flex-wrap items-end gap-3">
        <Select
          items={productNames}
          value={productId}
          onValueChange={(v) =>
            void navigate({
              to: "/s/$id/catalog/inventory",
              params: { id: store.id },
              search: v ? { product: String(v) } : {},
            })
          }
        >
          <SelectTrigger className="w-full sm:w-56" aria-label="Producto">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(productNames).map(([value, label]) => (
              <SelectItem key={value || "todos"} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select
          items={kindNames}
          value={kind}
          onValueChange={(v) => setKind((v ?? "") as StoreMovement["kind"] | "")}
        >
          <SelectTrigger className="w-full sm:w-52" aria-label="Tipo de movimiento">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {Object.entries(kindNames).map(([value, label]) => (
              <SelectItem key={value || "todos"} value={value}>
                {label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Field className="w-[calc(50%-0.375rem)] sm:w-40">
          <FieldLabel htmlFor="movimientos-desde">Desde</FieldLabel>
          <DatePickerButton
            id="movimientos-desde"
            value={from}
            max={to || undefined}
            onChange={setFrom}
            emptyLabel="Cualquier día"
            className="w-full"
          />
        </Field>
        <Field className="w-[calc(50%-0.375rem)] sm:w-40">
          <FieldLabel htmlFor="movimientos-hasta">Hasta</FieldLabel>
          <DatePickerButton
            id="movimientos-hasta"
            value={to}
            min={from || undefined}
            onChange={setTo}
            emptyLabel="Cualquier día"
            className="w-full"
          />
        </Field>
        <Button
          variant="outline"
          className="sm:ml-auto"
          disabled={csv.isPending || rows.length === 0}
          onClick={() => csv.mutate()}
        >
          <Download aria-hidden />
          Descargar CSV
        </Button>
      </div>
      {movements.isPending ? (
        <DataTableSkeleton columnCount={costs ? 7 : 5} rowCount={5} label="Cargando el kardex" />
      ) : null}
      {movements.isError ? (
        <ErrorState error={movements.error} onRetry={() => void movements.refetch()} />
      ) : null}
      {data && rows.length === 0 ? (
        <EmptyState
          icon={ArrowLeftRight}
          title={filtered ? "Sin movimientos con esos filtros" : "Todavía sin movimientos"}
          description={
            filtered
              ? "Prueba con otro producto, otro tipo u otras fechas."
              : "Cada compra, venta o ajuste aparece aquí con su costo y lo que queda."
          }
          actionLabel={canEdit && !filtered ? "Anotar un movimiento" : undefined}
          onAction={canEdit && !filtered ? () => setMoving(true) : undefined}
        />
      ) : null}
      {rows.length > 0 ? (
        <>
          <DataTable table={table} isFetching={movements.isFetching} />
          <p className="text-xs text-muted-foreground">
            Del más nuevo al más viejo.
            {data?.more
              ? " Aquí se ven los 300 más nuevos; la descarga trae todos los de estos filtros."
              : ""}
          </p>
        </>
      ) : null}
      {moving ? (
        <MovementDrawer productId={productId || null} onClose={() => setMoving(false)} />
      ) : null}
    </>
  )
}

/** Un monto en la moneda de la tienda, escrito como se lee: «68» o «68.50». */
function MoneyField({
  id,
  value,
  onChange,
  invalid,
  placeholder,
  label,
}: {
  id: string
  value: string
  onChange: (value: string) => void
  invalid?: boolean
  placeholder?: string
  label?: string
}) {
  const { store } = useStoreContext()
  return (
    <InputGroup>
      <InputGroupAddon className="text-muted-foreground">
        {currencySymbol(store.currency)}
      </InputGroupAddon>
      <InputGroupInput
        id={id}
        aria-label={label}
        aria-invalid={invalid || undefined}
        inputMode="decimal"
        className="tabular-nums"
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value.replace(/[^0-9.,]/g, ""))}
      />
    </InputGroup>
  )
}

const WHAT: Record<MovementKind, { label: string; says: string; submit: string; done: string }> = {
  entry: {
    label: "Compra",
    says: "Lo que llegó de tu proveedor.",
    submit: "Guardar la compra",
    done: "Compra anotada",
  },
  adjustment: {
    label: "Ajuste o conteo",
    says: "Contaste y no cuadra: escribe cuántas hay de verdad.",
    submit: "Guardar el ajuste",
    done: "Ajuste anotado",
  },
  cost_correction: {
    label: "Corregir costo",
    says: "No entra ni sale nada: lleva el costo de lo que tienes al que escribas.",
    submit: "Corregir el costo",
    done: "Costo corregido",
  },
}

/**
 * El formulario rápido del kardex: una compra, un ajuste por conteo o una corrección de costo de
 * un producto. Por defecto el costo vale para todas las tallas; «Desglosar por talla» las separa.
 * Sin costo, una compra entra al promedio de ese momento; 0 no vale.
 */
export function MovementDrawer({
  productId: fixed,
  kind: firstKind = "entry",
  onClose,
}: {
  productId: string | null
  kind?: MovementKind
  onClose: () => void
}) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const costs = store.permissions.includes("costs.view")
  const catalog = useCatalog(store.id)
  const [productId, setProductId] = useState(fixed ?? "")
  const [kind, setKind] = useState<MovementKind>(
    !costs && firstKind === "cost_correction" ? "entry" : firstKind,
  )
  const [quantities, setQuantities] = useState<Record<string, string>>({})
  const [counted, setCounted] = useState<Record<string, string>>({})
  const [cost, setCost] = useState("")
  const [split, setSplit] = useState(false)
  const [costOf, setCostOf] = useState<Record<string, string>>({})
  const [reason, setReason] = useState("")
  const [errors, setErrors] = useState<Record<string, string>>({})
  const ids = useId()
  const detail = useQuery({
    queryKey: PRODUCT_KEY(store.id, productId),
    queryFn: () => api<{ product: Sheet }>(`/api/stores/${store.id}/products/${productId}`),
    enabled: !!productId,
  })
  const sheet = detail.data?.product
  const variants = sheet?.variants ?? []
  const withStock = variants.filter((v) => v.stock > 0)
  const unit = (n: number) => (n === 1 ? "unidad" : "unidades")
  const nameOf = (v: SheetVariant) => variantName(v) || "Única"
  const fmt = (cents: number) => money(cents, store.currency)
  const move = useMutation({
    mutationFn: (body: Record<string, unknown>) =>
      api(`/api/stores/${store.id}/products/${productId}/movements`, { method: "POST", body }),
  })
  const typed =
    Object.values(quantities).some((v) => v.trim()) ||
    Object.keys(counted).length > 0 ||
    Boolean(cost.trim() || reason.trim()) ||
    Object.values(costOf).some((v) => v.trim())

  /** El costo escrito: nulo si está vacío; `false` si no se entiende o es 0. */
  const readCost = (text: string): number | null | false => {
    if (!text.trim()) return null
    const cents = readMoney(text, store.currency)
    return cents === null || cents <= 0 ? false : cents
  }

  /** Qué está mal del costo: 0 no vale (es «no lo sé») o no se entiende. */
  const costProblem = (text: string, optional: boolean) =>
    readMoney(text, store.currency) === 0
      ? optional
        ? "0 no vale como costo: si no lo sabes, déjalo vacío y entra al costo de ahora"
        : "0 no vale como costo"
      : optional
        ? "Escribe el costo, como 68 o 68.50, o déjalo vacío"
        : "Escribe el costo, como 68 o 68.50"

  function bodyOf(): Record<string, unknown> | null {
    const found: Record<string, string> = {}
    let body: Record<string, unknown> | null = null
    const costFor = (v: SheetVariant) => (split ? (costOf[v.id] ?? "") : cost)
    if (kind === "entry") {
      const lines = variants
        .map((v) => ({ v, n: Number(quantities[v.id] ?? "") }))
        .filter(({ v }) => (quantities[v.id] ?? "").trim())
      for (const { v, n } of lines)
        if (!Number.isInteger(n) || n < 1) found[`q:${v.id}`] = "Escribe un número entero, 1 o más"
      if (lines.length === 0) found.quantities = "Escribe cuántas llegaron de al menos una talla"
      const priced = lines.map(({ v, n }) => {
        const c = costs ? readCost(costFor(v)) : null
        if (c === false) found[split ? `c:${v.id}` : "cost"] = costProblem(costFor(v), true)
        return { variantId: v.id, quantity: n, unitCostCents: c === false ? null : c }
      })
      body = { kind, lines: priced, ...(reason.trim() ? { reason: reason.trim() } : {}) }
    } else if (kind === "adjustment") {
      const lines = variants
        .filter((v) => counted[v.id] !== undefined && counted[v.id] !== String(v.stock))
        .map((v) => {
          const n = Number(counted[v.id])
          if (counted[v.id]!.trim() === "" || !Number.isInteger(n) || n < 0)
            found[`n:${v.id}`] = "Escribe cuántas hay, 0 o más"
          return { variantId: v.id, counted: n }
        })
      if (lines.length === 0) found.counted = "Cambia lo que hay de al menos una talla"
      if (reason.trim().length < 3) found.reason = "Escribe el motivo, como «conteo de fin de mes»"
      body = { kind, reason: reason.trim(), lines }
    } else {
      const lines = withStock.flatMap((v) => {
        const c = readCost(costFor(v))
        if (c === false) found[split ? `c:${v.id}` : "cost"] = costProblem(costFor(v), false)
        if (c === null && !split) found.cost = "Escribe cuánto cuesta de verdad cada uno"
        return typeof c === "number" ? [{ variantId: v.id, unitCostCents: c }] : []
      })
      if (split && lines.length === 0) found.cost = "Escribe el costo de al menos una talla"
      if (reason.trim().length < 3)
        found.reason = "Escribe el motivo, como «la factura decía otro precio»"
      body = { kind, reason: reason.trim(), lines }
    }
    if (!productId) found.product = "Elige el producto"
    setErrors(found)
    return Object.keys(found).length ? null : body
  }

  async function submit(event: React.FormEvent) {
    event.preventDefault()
    const body = bodyOf()
    if (!body) return
    await move.mutateAsync(body).then(
      async () => {
        await Promise.all([
          queryClient.invalidateQueries({ queryKey: PRODUCT_KEY(store.id, productId) }),
          queryClient.invalidateQueries({ queryKey: MOVEMENTS_KEY(store.id) }),
          queryClient.invalidateQueries({ queryKey: ["kardex", store.id] }),
          queryClient.invalidateQueries({ queryKey: CATALOG_KEY(store.id) }),
          queryClient.invalidateQueries({ queryKey: HOME_KEY(store.id) }),
        ])
        toast.success(WHAT[kind].done)
        onClose()
      },
      () => undefined,
    )
  }

  const products = catalog.data?.products ?? []
  const productNames = Object.fromEntries(products.map((p) => [p.id, p.name]))
  const totalStock = variants.reduce((n, v) => n + v.stock, 0)
  const costText = (() => {
    const known = withStock.filter((v) => v.costCents !== null).map((v) => v.costCents!)
    if (!known.length) return "sin costo"
    const [lo, hi] = [Math.min(...known), Math.max(...known)]
    return lo === hi ? `${fmt(lo)} cada uno` : `de ${fmt(lo)} a ${fmt(hi)} según la talla`
  })()
  const kinds = (Object.keys(WHAT) as MovementKind[]).filter(
    (k) => k !== "cost_correction" || costs,
  )
  const costLabel = kind === "cost_correction" ? "Costo correcto de cada uno" : "Costo de cada uno"
  const splitRows = kind === "cost_correction" ? withStock : variants

  return (
    <FormDrawer
      open
      onClose={onClose}
      onSubmit={(event) => void submit(event)}
      isDirty={typed}
      isSubmitting={move.isPending}
      isLoading={!!productId && detail.isPending}
      error={move.error ? submitErrorMessage(move.error) : null}
      title="Nuevo movimiento"
      description={
        sheet
          ? `${sheet.name} · ${totalStock} ${unit(totalStock)}${costs ? ` · ${costText}` : ""}`
          : "Elige el producto y lo que pasó."
      }
      submitLabel={WHAT[kind].submit}
      submitDisabled={kind === "cost_correction" && !!sheet && withStock.length === 0}
    >
      <FieldGroup>
        <Field>
          <FieldLabel id={`${ids}-que`}>Qué pasó</FieldLabel>
          <RadioChips
            aria-labelledby={`${ids}-que`}
            value={kind}
            options={kinds.map((k) => ({ value: k, label: WHAT[k].label }))}
            onChange={(k) => {
              setKind(k)
              setErrors({})
              move.reset()
            }}
          />
          <FieldDescription>{WHAT[kind].says}</FieldDescription>
        </Field>
        {fixed ? null : (
          <Field data-invalid={!!errors.product || undefined}>
            <FieldLabel id={`${ids}-producto`}>Producto</FieldLabel>
            <Select
              items={productNames}
              value={productId}
              onValueChange={(v) => {
                setProductId(String(v ?? ""))
                setQuantities({})
                setCounted({})
                setCostOf({})
                setErrors({})
              }}
            >
              <SelectTrigger className="w-full" aria-labelledby={`${ids}-producto`}>
                <SelectValue placeholder="Elige el producto" />
              </SelectTrigger>
              <SelectContent>
                {products.map((p) => (
                  <SelectItem key={p.id} value={p.id}>
                    {p.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <FieldError>{errors.product}</FieldError>
          </Field>
        )}
        {detail.isError ? (
          <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
        ) : null}
        {sheet && kind === "entry" ? (
          <FieldSet data-invalid={!!errors.quantities || undefined}>
            <FieldLegend variant="label">Cuántas llegaron</FieldLegend>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {variants.map((v) => (
                <Field key={v.id} data-invalid={!!errors[`q:${v.id}`] || undefined}>
                  <FieldLabel htmlFor={`${ids}-q-${v.id}`}>{nameOf(v)}</FieldLabel>
                  <Input
                    id={`${ids}-q-${v.id}`}
                    inputMode="numeric"
                    className="tabular-nums"
                    placeholder="0"
                    value={quantities[v.id] ?? ""}
                    aria-invalid={!!errors[`q:${v.id}`] || undefined}
                    onChange={(e) =>
                      setQuantities((q) => ({ ...q, [v.id]: e.target.value.replace(/\D/g, "") }))
                    }
                  />
                  <FieldDescription>Hay {v.stock}</FieldDescription>
                  <FieldError>{errors[`q:${v.id}`]}</FieldError>
                </Field>
              ))}
            </div>
            <FieldError>{errors.quantities}</FieldError>
          </FieldSet>
        ) : null}
        {sheet && kind === "adjustment" ? (
          <FieldSet data-invalid={!!errors.counted || undefined}>
            <FieldLegend variant="label">Cuántas hay de verdad</FieldLegend>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
              {variants.map((v) => (
                <Field key={v.id} data-invalid={!!errors[`n:${v.id}`] || undefined}>
                  <FieldLabel htmlFor={`${ids}-n-${v.id}`}>{nameOf(v)}</FieldLabel>
                  <Input
                    id={`${ids}-n-${v.id}`}
                    inputMode="numeric"
                    className="tabular-nums"
                    value={counted[v.id] ?? String(v.stock)}
                    aria-invalid={!!errors[`n:${v.id}`] || undefined}
                    onChange={(e) =>
                      setCounted((c) => ({ ...c, [v.id]: e.target.value.replace(/\D/g, "") }))
                    }
                  />
                  <FieldDescription>gestorIA dice {v.stock}</FieldDescription>
                  <FieldError>{errors[`n:${v.id}`]}</FieldError>
                </Field>
              ))}
            </div>
            <FieldDescription>
              Lo que sobra o falta se mueve al costo de ahora. Aquí no se escribe costo.
            </FieldDescription>
            <FieldError>{errors.counted}</FieldError>
          </FieldSet>
        ) : null}
        {sheet && kind === "cost_correction" && withStock.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            Sin stock no hay costo que corregir: el costo llega con la próxima compra.
          </p>
        ) : null}
        {sheet && costs && kind !== "adjustment" && splitRows.length > 0 ? (
          split ? (
            <FieldSet data-invalid={!!errors.cost || undefined}>
              <FieldLegend variant="label">
                {costLabel}
                {kind === "entry" ? " (opcional)" : ""}
              </FieldLegend>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                {splitRows.map((v) => (
                  <Field key={v.id} data-invalid={!!errors[`c:${v.id}`] || undefined}>
                    <FieldLabel htmlFor={`${ids}-c-${v.id}`}>{nameOf(v)}</FieldLabel>
                    <MoneyField
                      id={`${ids}-c-${v.id}`}
                      value={costOf[v.id] ?? ""}
                      invalid={!!errors[`c:${v.id}`]}
                      placeholder={v.costCents !== null ? String(v.costCents / 100) : undefined}
                      onChange={(text) => setCostOf((c) => ({ ...c, [v.id]: text }))}
                    />
                    <FieldDescription>
                      {v.costCents !== null ? `Ahora ${fmt(v.costCents)}` : "Sin costo"}
                    </FieldDescription>
                    <FieldError>{errors[`c:${v.id}`]}</FieldError>
                  </Field>
                ))}
              </div>
              <Button
                type="button"
                variant="link"
                className="h-auto self-start p-0"
                onClick={() => setSplit(false)}
              >
                Un solo costo para todas las tallas
              </Button>
              <FieldError>{errors.cost}</FieldError>
            </FieldSet>
          ) : (
            <Field data-invalid={!!errors.cost || undefined}>
              <FieldLabel htmlFor={`${ids}-costo`}>
                {costLabel}
                {kind === "entry" ? " (opcional)" : ""}
              </FieldLabel>
              <MoneyField
                id={`${ids}-costo`}
                value={cost}
                invalid={!!errors.cost}
                onChange={setCost}
              />
              <FieldDescription>
                {kind === "entry"
                  ? "Para todas las tallas. Vacío: entra al costo de ahora."
                  : `Para todas las tallas con stock. Ahora: ${costText}. Lo que ya vendiste no cambia.`}
              </FieldDescription>
              {splitRows.length > 1 ? (
                <Button
                  type="button"
                  variant="link"
                  className="h-auto self-start p-0"
                  onClick={() => setSplit(true)}
                >
                  Desglosar por talla
                </Button>
              ) : null}
              <FieldError>{errors.cost}</FieldError>
            </Field>
          )
        ) : null}
        {sheet && (kind !== "cost_correction" || withStock.length > 0) ? (
          <Field data-invalid={!!errors.reason || undefined}>
            <FieldLabel htmlFor={`${ids}-motivo`}>
              {kind === "entry" ? "Nota (opcional)" : "Motivo"}
            </FieldLabel>
            <Textarea
              id={`${ids}-motivo`}
              rows={2}
              maxLength={300}
              value={reason}
              aria-invalid={!!errors.reason || undefined}
              placeholder={
                kind === "entry"
                  ? "Proveedor y número de la factura"
                  : kind === "adjustment"
                    ? "conteo de fin de mes, par dañado"
                    : "la factura decía otro precio, faltaba el flete"
              }
              onChange={(e) => setReason(e.target.value)}
            />
            <FieldError>{errors.reason}</FieldError>
          </Field>
        ) : null}
      </FieldGroup>
    </FormDrawer>
  )
}
