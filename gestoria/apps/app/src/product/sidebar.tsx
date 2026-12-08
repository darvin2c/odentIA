import {
  Badge,
  Button,
  cn,
  Input,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  toast,
} from "@shared/ui"
import { Switch } from "@shared/ui/components/switch"
import { DatePickerButton, useAppForm, useFormSubmit } from "@shared/ui-patterns"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { ArrowRight, Copy, Plus, X } from "lucide-react"
import { useEffect, useId, useState } from "react"
import { CategoryOptions, useCatalog } from "../catalog"
import { api } from "../lib/api"
import { LINK_DOMAIN, linkFromText } from "../lib/brand"
import { when } from "../lib/orders"
import {
  cellKey,
  costText,
  type Draft,
  FIELD_NAMES,
  type HistoryEvent,
  readNumber,
  type SaleState,
  STATES,
  type StatusDraft,
} from "../lib/product"
import { money } from "../lib/store"
import { warrantyShort } from "../lib/warranty"
import { Photo } from "../parts"
import { KeywordProposals, TextProposal } from "./ai"
import { useProductSheetContext } from "./context"
import { FieldProblem, Section, useTyped } from "./parts"
import { Count, todayIn } from "./price"
import { SheetField, type SheetFieldName, useFieldlessErrors } from "./sheet-form"

/**
 * La columna del costado de la ficha (prototipo `product/sidebar.tsx`): el estado, el catálogo web,
 * la organización y los códigos, el inventario con su kardex, el paquete para la agencia, la venta
 * cruzada y quién cambió qué.
 */

export const STATE_TONES: Record<SaleState, "success" | "outline" | "warning"> = {
  in_stock: "success",
  out_of_stock: "outline",
  made_to_order: "warning",
  limited_capacity: "warning",
  presale: "warning",
  clearance: "warning",
  discontinued: "outline",
}

/** El estado que se ve: el que pone la tienda o, si no, el que sale del stock. */
export function stateOf(status: StatusDraft, stock: number): SaleState {
  return status?.kind ?? (stock > 0 ? "in_stock" : "out_of_stock")
}

export function StateBadge({ state, className }: { state: SaleState; className?: string }) {
  const tone = STATE_TONES[state]
  return (
    <Badge variant={tone} className={className}>
      <span
        className={cn(
          "size-1.5 rounded-full",
          tone === "success"
            ? "bg-success"
            : tone === "warning"
              ? "bg-warning"
              : "bg-muted-foreground",
        )}
        aria-hidden
      />
      {STATES[state].label}
    </Badge>
  )
}

const STATUS_CHOICES = [
  "stock",
  "made_to_order",
  "limited_capacity",
  "presale",
  "clearance",
  "discontinued",
] as const

export function StatusCard({ stock }: { stock: number }) {
  const { draft, edit, store } = useProductSheetContext()
  const errors = useFieldlessErrors()
  const state = stateOf(draft.status, stock)
  const status = draft.status
  const fromStock = stock > 0 ? "in_stock" : "out_of_stock"
  const phrase = STATES[state].sofi
    .replace("{dias}", status?.kind === "made_to_order" ? String(status.days) : "…")
    .replace("{cupo}", status?.kind === "limited_capacity" ? String(status.perDay) : "…")
    .replace("{fecha}", status?.kind === "presale" ? status.date : "…")
  const labels: Record<(typeof STATUS_CHOICES)[number], string> = {
    stock: `${STATES[fromStock].label} (según el stock)`,
    made_to_order: STATES.made_to_order.label,
    limited_capacity: STATES.limited_capacity.label,
    presale: STATES.presale.label,
    clearance: STATES.clearance.label,
    discontinued: STATES.discontinued.label,
  }
  const inTwoWeeks = new Date(Date.now() + 14 * 86_400_000).toISOString().slice(0, 10)
  return (
    <Section id="estado" title="Estado" side summary={STATES[state].label}>
      <SheetField name="status" label="Estado del producto" hideLabel>
        {(control, set) => (
          <Select
            items={labels}
            value={status?.kind ?? "stock"}
            disabled={!edit}
            onValueChange={(v) => {
              const kind = v ?? "stock"
              set(
                kind === "made_to_order"
                  ? { kind, days: 3 }
                  : kind === "limited_capacity"
                    ? { kind, perDay: 5 }
                    : kind === "presale"
                      ? { kind, date: inTwoWeeks }
                      : kind === "clearance" || kind === "discontinued"
                        ? { kind }
                        : null,
                `Estado: ${labels[kind as keyof typeof labels].toLowerCase()}`,
              )
            }}
          >
            <SelectTrigger className="w-full" {...control.props}>
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {STATUS_CHOICES.map((choice) => {
                const tone = STATE_TONES[choice === "stock" ? fromStock : choice]
                return (
                  <SelectItem key={choice} value={choice}>
                    <span
                      className={cn(
                        "size-2 rounded-full",
                        tone === "success"
                          ? "bg-success"
                          : tone === "warning"
                            ? "bg-warning"
                            : "bg-muted-foreground",
                      )}
                      aria-hidden
                    />
                    {labels[choice]}
                  </SelectItem>
                )
              })}
            </SelectContent>
          </Select>
        )}
      </SheetField>
      {status?.kind === "made_to_order" || status?.kind === "limited_capacity" ? (
        <SheetField
          name={
            (status.kind === "made_to_order" ? "status.days" : "status.perDay") as SheetFieldName
          }
          label={status.kind === "made_to_order" ? "Días para conseguirlo" : "Cuántos por día"}
          className="entra flex-row items-center justify-between gap-3 text-sm *:w-auto"
        >
          {(control, set) => (
            <Count
              id={control.id}
              className="w-20"
              value={status.kind === "made_to_order" ? status.days : status.perDay}
              disabled={!edit}
              invalid={control.invalid}
              describedBy={control.describedBy}
              onBlur={control.onBlur}
              onChange={(n) =>
                n !== null &&
                set(
                  Math.min(status.kind === "made_to_order" ? 365 : 1000, n),
                  "Cambiaste el estado",
                  { group: "estado" },
                )
              }
            />
          )}
        </SheetField>
      ) : null}
      {status?.kind === "presale" ? (
        <div className="entra flex items-center justify-between gap-3 text-sm">
          <span id="llega-el">Llega el</span>
          <SheetField
            name={"status.date" as SheetFieldName}
            label="Llega el"
            hideLabel
            className="w-auto *:w-auto"
          >
            {(control, set) => (
              <DatePickerButton
                id={control.id}
                aria-labelledby="llega-el"
                aria-invalid={control.invalid || undefined}
                value={status.date}
                min={todayIn(store.timeZone)}
                disabled={!edit}
                onChange={(date) => date && set(date, "Cambiaste el día que llega")}
              />
            )}
          </SheetField>
        </div>
      ) : null}
      <FieldProblem
        message={
          errors.status ?? Object.entries(errors).find(([k]) => k.startsWith("status."))?.[1]
        }
      />
      <p className="text-sm text-muted-foreground">
        <span className="font-medium text-foreground">Sofi: </span>
        {phrase}
      </p>
    </Section>
  )
}

export function WebCard({ coverId }: { coverId: string | null }) {
  const { draft, edit, store } = useProductSheetContext()
  const errors = useFieldlessErrors()
  const slugId = useId()
  const brand = useQuery({
    queryKey: ["marca", store.id],
    queryFn: () => api<{ brand: { link: string | null } }>(`/api/stores/${store.id}/brand`),
    // También Ventas: copia el enlace para mandarlo (el servidor se lo da con `store.view`).
    retry: false,
  })
  const link = brand.data?.brand.link
  const [slug, setSlug] = useState(draft.web.slug ?? "")
  useEffect(() => setSlug(draft.web.slug ?? ""), [draft.web.slug])
  const url = link && draft.web.slug ? `${link}${LINK_DOMAIN}/${draft.web.slug}` : null
  return (
    <Section
      id="web"
      title="Catálogo web"
      side
      summary={draft.web.visible ? "Se muestra" : "No se muestra"}
    >
      <SheetField
        name="web.visible"
        id={`${slugId}-web`}
        label="Se muestra en tu catálogo"
        className="flex-row items-center justify-between gap-3 text-sm *:w-auto"
      >
        {(control, set) => (
          <Switch
            id={control.id}
            checked={draft.web.visible}
            disabled={!edit}
            onCheckedChange={(on) =>
              set(on, on ? "Se muestra en el catálogo" : "Ya no se muestra en el catálogo")
            }
          />
        )}
      </SheetField>
      {draft.web.visible ? (
        <>
          <div className="flex flex-col gap-1.5">
            <SheetField
              name="web.slug"
              id={slugId}
              className="gap-1.5"
              label={
                <span className="text-xs font-medium text-muted-foreground">
                  Su nombre en el enlace
                </span>
              }
            >
              {(control, set) => (
                <Input
                  {...control.props}
                  aria-invalid={control.invalid || errors.web ? true : undefined}
                  value={slug}
                  disabled={!edit}
                  maxLength={80}
                  placeholder={`Ej.: ${linkFromText(draft.name) || "nombre-del-producto"}`}
                  onChange={(e) => {
                    const next = e.target.value
                      .normalize("NFD")
                      .replace(/[̀-ͯ]/g, "")
                      .toLowerCase()
                      .replace(/[^a-z0-9]+/g, "-")
                      .replace(/^-+/, "")
                    setSlug(next)
                    const clean = next.replace(/-+$/, "")
                    set(clean || null, "Cambiaste el nombre en el enlace", { group: "slug" })
                  }}
                />
              )}
            </SheetField>
            <FieldProblem message={errors["web.slug"] ? undefined : errors.web} />
          </div>
          {url ? (
            <div className="flex items-center gap-3 rounded-xl bg-surface-muted p-2">
              <Photo storeId={store.id} photoId={coverId} alt="" className="size-12" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm font-medium">{draft.name}</span>
                <span className="truncate text-xs text-muted-foreground">{url}</span>
              </span>
              <Button
                size="icon-sm"
                variant="ghost"
                aria-label="Copiar el enlace"
                onClick={() => {
                  // Sin portapapeles (navegador antiguo o sin https) también lo dice.
                  void (async () => navigator.clipboard.writeText(`https://${url}`))()
                    .then(() => toast.success("Enlace copiado"))
                    .catch(() => toast.error("No se pudo copiar"))
                }}
              >
                <Copy aria-hidden />
              </Button>
            </div>
          ) : null}
        </>
      ) : null}
    </Section>
  )
}

export function OrganizationCard() {
  const { draft, edit, change, store } = useProductSheetContext()
  const errors = useFieldlessErrors()
  const categoryId = useId()
  const listId = useId()
  const codeId = useId()
  const [category, setCategory] = useState(draft.category ?? "")
  const [code, setCode] = useState(draft.code ?? "")
  useEffect(() => setCategory(draft.category ?? ""), [draft.category])
  useEffect(() => setCode(draft.code ?? ""), [draft.code])
  // «Otra palabra y Enter»: un formulario chico que, al enviarse, suma la palabra a la ficha.
  const wordForm = useAppForm({
    defaultValues: { word: "" },
    validators: {
      // Repetida: se dice en su campo (vacía no es un error: Enter sin nada no hace nada).
      onSubmit: ({ value }) => {
        const w = value.word.trim()
        return w && draft.keywords.some((k) => k.toLowerCase() === w.toLowerCase())
          ? { fields: { word: `«${w}» ya está` } }
          : undefined
      },
    },
    onSubmit: ({ value, formApi }) => {
      const w = value.word.trim()
      if (w) change(`Agregaste «${w}»`, (d) => d.keywords.push(w))
      formApi.reset()
    },
  })
  const addWord = useFormSubmit(wordForm)
  return (
    <Section
      id="organizacion"
      title="Organización"
      side
      summary={`${draft.category ?? "Sin categoría"} · ${draft.keywords.length} palabras`}
    >
      <div className="flex flex-col gap-1.5">
        <SheetField
          name="category"
          id={categoryId}
          className="gap-1.5"
          label={<span className="text-xs font-medium text-muted-foreground">Categoría</span>}
        >
          {(control, set) => (
            <Input
              {...control.props}
              list={listId}
              value={category}
              maxLength={60}
              disabled={!edit}
              placeholder="Zapatillas"
              onChange={(e) => {
                setCategory(e.target.value)
                set(e.target.value.trim() || null, "Cambiaste la categoría", {
                  group: "category",
                })
              }}
            />
          )}
        </SheetField>
        <CategoryOptions id={listId} storeId={store.id} />
        <TextProposal field="category" />
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-xs font-medium text-muted-foreground" id="palabras">
          Cómo la buscan
        </span>
        {draft.keywords.length ? (
          <ul className="flex flex-wrap gap-1.5 touch:gap-y-3" aria-labelledby="palabras">
            {draft.keywords.map((k) => (
              <li key={k}>
                <Badge
                  variant="secondary"
                  className="entra h-7 gap-1 overflow-visible rounded-full pr-1 pl-2.5 text-[13px]"
                >
                  {k}
                  {edit ? (
                    <button
                      type="button"
                      aria-label={`Quitar «${k}»`}
                      // Como «Ideal para»: 20 px se ven y se toca en 44 × 44 px, sin pisar la vecina.
                      className="relative flex size-5 items-center justify-center rounded-full after:absolute after:-inset-y-3 after:-right-2.5 after:-left-3.5 hover:bg-foreground/10"
                      onClick={() =>
                        change(
                          `Quitaste «${k}»`,
                          (d) => (d.keywords = d.keywords.filter((y) => y !== k)),
                        )
                      }
                    >
                      <X className="size-3" aria-hidden />
                    </button>
                  ) : null}
                </Badge>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">
            Las palabras con que te piden este producto.
          </p>
        )}
        <KeywordProposals
          onAdd={(w) => {
            if (!draft.keywords.some((k) => k.toLowerCase() === w.toLowerCase()))
              change(`Agregaste «${w}»`, (d) => d.keywords.push(w))
          }}
        />
        {edit ? (
          <form noValidate onSubmit={addWord}>
            <wordForm.AppField name="word">
              {(field) => (
                <field.Control label="Agregar una palabra con que la buscan" hideLabel>
                  {(control) => (
                    <Input
                      {...control.props}
                      value={field.state.value}
                      maxLength={40}
                      onChange={(e) => field.handleChange(e.target.value)}
                      placeholder="Otra palabra y Enter"
                      className="h-8"
                    />
                  )}
                </field.Control>
              )}
            </wordForm.AppField>
          </form>
        ) : null}
        <FieldProblem
          message={
            errors.keywords ?? Object.entries(errors).find(([k]) => k.startsWith("keywords."))?.[1]
          }
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <SheetField
          name="code"
          id={codeId}
          className="gap-1.5"
          label={
            <span className="text-xs font-medium text-muted-foreground">Código del producto</span>
          }
        >
          {(control, set) => (
            <Input
              {...control.props}
              value={code}
              maxLength={40}
              disabled={!edit}
              placeholder="Opcional"
              onChange={(e) => {
                const next = e.target.value.replace(/\s/g, "")
                setCode(next)
                set(next || null, "Cambiaste el código", { group: "codigo" })
              }}
            />
          )}
        </SheetField>
        <p className="text-xs text-muted-foreground">
          El código de barras de cada variante va en «Variantes», en «Código de barras».
        </p>
      </div>
    </Section>
  )
}

/** Las celdas de una cuadrícula con su nombre y su stock. */
function stockCells(grid: Draft["grid"]) {
  return grid
    ? grid.rows.flatMap((r) =>
        grid.columns.map((c) => ({
          name: [r.value, c.value].filter(Boolean).join(" ") || "Única",
          stock: grid.cells[cellKey(r.id, c.id)]?.stock ?? 0,
        })),
      )
    : []
}

/**
 * El inventario cuenta lo guardado (lo que hay de verdad); lo que falta guardar se dice aparte.
 * Con costos, lo que cuesta cada unidad y lo que vale lo que hay, del kardex (lienzo del kardex).
 */
export function InventoryCard() {
  const { draft, base, sheet, store, unit, unitOne, edit, costs, openMovement } =
    useProductSheetContext()
  const cells = stockCells(base.grid)
  const total = cells.reduce((n, c) => n + c.stock, 0)
  const drafted = stockCells(draft.grid).reduce((n, c) => n + c.stock, 0)
  const out = cells.filter((c) => c.stock === 0).map((c) => c.name)
  const fmt = (cents: number) => money(cents, store.currency)
  const value = sheet.variants.reduce(
    (sum, v) => (v.costCents === null ? sum : sum + v.costCents * v.stock),
    0,
  )
  const priced = sheet.variants.some((v) => v.costCents !== null && v.stock > 0)
  return (
    <Section
      id="inventario"
      title="Inventario"
      side
      summary={`${total} ${unit}${out.length ? ` · ${out.length} sin stock` : ""}`}
    >
      <div className="flex items-baseline gap-2">
        <span className="text-2xl font-semibold tabular-nums">{total}</span>
        <span className="text-sm text-muted-foreground">
          {unit} en {cells.length} {cells.length === 1 ? "variante" : "variantes"}
        </span>
      </div>
      {costs ? (
        <p className="text-sm">
          {sheet.cost ? (
            <>
              Costo de cada uno <span className="tabular-nums">{costText(sheet.cost, fmt)}</span>
              {priced ? (
                <>
                  {" "}
                  · Valen <span className="tabular-nums">{fmt(value)}</span>
                </>
              ) : null}
            </>
          ) : (
            <span className="text-muted-foreground">
              Sin costo: no hay margen hasta que lo pongas.
            </span>
          )}
        </p>
      ) : null}
      {drafted !== total ? (
        <p className="text-sm text-muted-foreground">
          Sin guardar todavía: quedarían {drafted} {drafted === 1 ? unitOne : unit}.
        </p>
      ) : null}
      {out.length ? (
        <p className="text-sm">
          <span className="text-warning">Sin stock:</span> {out.slice(0, 4).join(", ")}
          {out.length > 4 ? ` y ${out.length - 4} más` : ""}
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {edit ? (
          <Button variant="outline" size="sm" onClick={() => openMovement("entry")}>
            <Plus aria-hidden />
            Movimiento
          </Button>
        ) : null}
        <Button
          variant="ghost"
          size="sm"
          className="-ml-2 text-primary"
          render={
            <Link
              to="/s/$id/catalog/inventory"
              params={{ id: store.id }}
              search={{ product: sheet.id }}
            />
          }
        >
          Ver sus movimientos
          <ArrowRight aria-hidden />
        </Button>
      </div>
    </Section>
  )
}

/** Un largo o un peso del paquete: se escribe en kg o cm y se guarda en gramos o milímetros. */
function Measure({
  label,
  unit,
  value,
  factor,
  name,
  said,
}: {
  label: string
  unit: string
  value: number | null
  factor: number
  /** El dato del paquete que es (`package.weightG`). */
  name: SheetFieldName
  /** Lo que dice el aviso de deshacer: «el peso». */
  said: string
}) {
  const { edit } = useProductSheetContext()
  const shown = (v: number | null) => (v === null ? "" : String(v / factor).replace(".", ","))
  const [text, setText] = useTyped(value, shown, (t) => {
    const n = readNumber(t)
    return n === null ? null : Math.round(n * factor)
  })
  return (
    <SheetField name={name} label={label} className="gap-1 text-xs text-muted-foreground">
      {(control, set) => (
        <InputGroup>
          <InputGroupInput
            {...control.props}
            inputMode="decimal"
            disabled={!edit}
            value={text}
            className="tabular-nums"
            onChange={(e) => {
              const next = e.target.value.replace(/[^0-9.,]/g, "")
              setText(next)
              const key = String(name).split(".")[1]
              const options = { group: `paquete-${key}` }
              const title = `Cambiaste ${said} del paquete`
              if (!next.trim()) set(null, title, options)
              else {
                const n = readNumber(next)
                if (n !== null && n > 0) set(Math.round(n * factor), title, options)
              }
            }}
          />
          <InputGroupAddon align="inline-end">{unit}</InputGroupAddon>
        </InputGroup>
      )}
    </SheetField>
  )
}

/** Los datos del paquete que tienen su campo (su error sale en él). */
const PACKAGE_FIELDS = [
  "package.weightG",
  "package.lengthMm",
  "package.widthMm",
  "package.heightMm",
]

export function PackageCard() {
  const { draft } = useProductSheetContext()
  const errors = useFieldlessErrors()
  const p = draft.package
  const dims = [p.lengthMm, p.widthMm, p.heightMm]
  const partial = dims.some((v) => v !== null) && dims.some((v) => v === null)
  return (
    <Section
      id="paquete"
      title="Más datos"
      side
      folded
      summary={
        p.weightG
          ? `Para el envío: ${p.weightG / 1000} kg${p.lengthMm ? ` · ${p.lengthMm / 10} × ${(p.widthMm ?? 0) / 10} × ${(p.heightMm ?? 0) / 10} cm` : ""}`
          : "Peso y medidas para el envío"
      }
      note="Peso y medidas del paquete para el envío. Solo tú: hoy nada los usa para cobrar."
    >
      <div className="grid grid-cols-3 gap-2">
        <Measure
          label="Peso"
          unit="kg"
          factor={1000}
          value={p.weightG}
          name="package.weightG"
          said="el peso"
        />
      </div>
      <div className="grid grid-cols-3 gap-2">
        <Measure
          label="Largo"
          unit="cm"
          factor={10}
          value={p.lengthMm}
          name="package.lengthMm"
          said="el largo"
        />
        <Measure
          label="Ancho"
          unit="cm"
          factor={10}
          value={p.widthMm}
          name="package.widthMm"
          said="el ancho"
        />
        <Measure
          label="Alto"
          unit="cm"
          factor={10}
          value={p.heightMm}
          name="package.heightMm"
          said="el alto"
        />
      </div>
      {partial ? (
        <p className="text-xs text-muted-foreground">
          Con el largo, el ancho y el alto se guardan las medidas.
        </p>
      ) : null}
      <FieldProblem
        message={
          partial
            ? undefined
            : (errors.package ??
              Object.entries(errors).find(
                ([k]) => k.startsWith("package.") && !PACKAGE_FIELDS.includes(k),
              )?.[1])
        }
      />
      <p className="text-xs text-muted-foreground">Solo si envías por agencia.</p>
    </Section>
  )
}

export function CrossSellCard() {
  const { draft, sheet, edit, change, store } = useProductSheetContext()
  const catalog = useCatalog(store.id)
  const others = (catalog.data?.products ?? []).filter((p) => p.id !== sheet.id)
  // «Algo más barato» se compara con el precio de venta de hoy (el mismo que da Sofi).
  const ownSale = catalog.data?.products.find((p) => p.id === sheet.id)?.saleFromCents ?? null
  const cheaperThanThis = (id: string) => {
    const sale = others.find((o) => o.id === id)?.saleFromCents ?? null
    return sale !== null && ownSale !== null && sale < ownSale
  }
  const linked = (kind: "matches" | "similar") =>
    draft.links
      .filter((l) => l.kind === kind)
      .map(
        (l) =>
          others.find((o) => o.id === l.productId) ?? {
            id: l.productId,
            name: sheet.links.find((x) => x.productId === l.productId)?.name ?? "Producto",
            photoId: null,
            fromCents: 0,
            toCents: 0,
          },
      )
  const fmt = (from: number, to: number) =>
    from === to
      ? money(from, store.currency)
      : `${money(from, store.currency)} a ${money(to, store.currency)}`
  const row = (
    o: { id: string; name: string; photoId: string | null; fromCents: number; toCents: number },
    kind: "matches" | "similar",
  ) => (
    <li key={`${kind}${o.id}`} className="flex items-center gap-3">
      <Photo storeId={store.id} photoId={o.photoId} alt="" className="size-10" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium">{o.name}</span>
        <span className="text-xs text-muted-foreground">
          {o.fromCents ? `${fmt(o.fromCents, o.toCents)} · ` : ""}
          {kind === "matches"
            ? draft.comboPercentOff
              ? `−${draft.comboPercentOff} % si lo lleva junto`
              : "Sofi lo ofrece junto"
            : cheaperThanThis(o.id) || !catalog.data
              ? "si busca algo más barato"
              : "hoy no es más barato: Sofi no lo ofrece así"}
        </span>
      </span>
      {edit ? (
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`Quitar ${o.name}`}
          onClick={() =>
            change(`Quitaste ${o.name}`, (d) => {
              d.links = d.links.filter((l) => !(l.productId === o.id && l.kind === kind))
            })
          }
        >
          <X aria-hidden />
        </Button>
      ) : null}
    </li>
  )
  const add = (kind: "matches" | "similar") => {
    const free = others.filter(
      (o) =>
        !draft.links.some((l) => l.productId === o.id && l.kind === kind) &&
        (kind === "matches" || cheaperThanThis(o.id)),
    )
    if (!edit || !free.length) return null
    return (
      <Select
        items={Object.fromEntries(free.map((o) => [o.id, o.name]))}
        value={null}
        onValueChange={(v) =>
          v &&
          change(`Agregaste ${free.find((o) => o.id === v)?.name ?? "un producto"}`, (d) => {
            d.links.push({ productId: String(v), kind })
          })
        }
      >
        <SelectTrigger
          size="sm"
          className="h-8 w-fit border-dashed"
          aria-label={kind === "matches" ? "Agregar algo que combina" : "Agregar algo más barato"}
        >
          <Plus className="size-3.5" aria-hidden />
          <SelectValue placeholder="Agregar" />
        </SelectTrigger>
        <SelectContent>
          {free.map((o) => (
            <SelectItem key={o.id} value={o.id}>
              {o.name} · {money(o.saleFromCents ?? o.fromCents, store.currency)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    )
  }
  const combos = linked("matches")
  const cheaper = linked("similar")
  if (!others.length && !draft.links.length)
    return (
      <Section id="cruzada" title="Venta cruzada" side summary="Sin otros productos">
        <p className="text-sm text-muted-foreground">
          Con otro producto en el catálogo, Sofi puede ofrecerlo junto a este o como algo más
          barato.
        </p>
      </Section>
    )
  return (
    <Section
      id="cruzada"
      title="Venta cruzada"
      side
      summary={`Combina con ${combos.length} · más barato ${cheaper.length}`}
    >
      <div className="flex flex-col gap-2">
        <span className="text-xs font-medium text-muted-foreground">Combina con</span>
        {combos.length ? (
          <ul className="flex flex-col gap-2">{combos.map((o) => row(o, "matches"))}</ul>
        ) : null}
        {combos.length ? (
          <div className="flex items-center justify-between gap-2 text-sm">
            Si lo lleva junto, menos
            <span className="flex items-center gap-1">
              <SheetField
                name="comboPercentOff"
                label="Porcentaje del combo"
                hideLabel
                className="w-auto *:w-auto"
              >
                {(control, set) => (
                  <Count
                    id={control.id}
                    value={draft.comboPercentOff}
                    disabled={!edit}
                    className="w-14"
                    invalid={control.invalid}
                    describedBy={control.describedBy}
                    onBlur={control.onBlur}
                    onChange={(n) =>
                      set(n === null ? null : Math.min(90, n), "Cambiaste el combo", {
                        group: "combo",
                      })
                    }
                  />
                )}
              </SheetField>
              %
            </span>
          </div>
        ) : null}
        {add("matches")}
      </div>
      <div className="flex flex-col gap-2 border-t pt-3">
        <span className="text-xs font-medium text-muted-foreground">Algo más barato</span>
        {cheaper.length ? (
          <ul className="flex flex-col gap-2">{cheaper.map((o) => row(o, "similar"))}</ul>
        ) : null}
        {add("similar")}
      </div>
    </Section>
  )
}

/** Cómo se dicen las cosas en el historial: la unidad («par», «pares») y el dinero. */
export interface EventWords {
  unit: string
  unitOne: string
  money: (cents: number) => string
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`

/** Lo que dice el historial de un cambio, en una línea, con el antes y el después que importan. */
export function eventLine(event: HistoryEvent, words: EventWords): string {
  const capital = (parts: string[]) =>
    parts.length ? `${parts[0]![0]!.toUpperCase()}${parts.join(", ").slice(1)}` : ""
  const money = (v: unknown) => (typeof v === "number" ? words.money(v) : "sin mínimo")
  if (event.action === "created") return "Creó el producto"
  if (event.action === "grid") {
    const parts: string[] = []
    // Los colores primero, con su nombre: qué color se sumó, se quitó o cambió.
    for (const c of event.changes) {
      if (c.field === "colorAdded") parts.push(`sumó el color «${c.to}»`)
      else if (c.field === "colorRemoved") parts.push(`quitó el color «${c.from}»`)
      else if (c.field === "colorRenamed") parts.push(`cambió el color «${c.from}» a «${c.to}»`)
      else if (c.field === "colorLook") parts.push(`cambió cómo se ve el color «${c.to}»`)
    }
    const colors = parts.length > 0
    for (const c of event.changes) {
      const n = Number(c.to)
      if (c.field === "stockIn")
        parts.push(n === 1 ? `entró 1 ${words.unitOne}` : `entraron ${n} ${words.unit}`)
      else if (c.field === "stockOut") parts.push(`bajó el stock en ${n}`)
      else if (c.field === "variantsAdded") parts.push(`sumó ${plural(n, "variante", "variantes")}`)
      else if (c.field === "variantsRemoved")
        parts.push(`quitó ${plural(n, "variante", "variantes")}`)
      else if (c.field === "options" && !colors) parts.push("cambió los colores o las tallas")
      else if (c.field.startsWith("price:")) parts.push(`cambió el precio de ${c.field.slice(6)}`)
    }
    return capital(parts) || "Cambió las variantes"
  }
  if (event.action === "question") return "Guardó una respuesta en la ficha"
  // El precio y el mínimo, con el antes y el después; lo demás, por su nombre.
  const parts: string[] = []
  for (const c of event.changes)
    if (c.field === "listPriceCents")
      parts.push(`cambió el precio de ${money(c.from)} a ${money(c.to)}`)
    else if (c.field === "minPriceCents")
      parts.push(`cambió el mínimo de ${money(c.from)} a ${money(c.to)}`)
    else if (c.field === "unitCostCents")
      parts.push(
        typeof c.from === "number" && typeof c.to === "number"
          ? `cambió el costo de ${words.money(c.from)} a ${words.money(c.to)}`
          : typeof c.to === "number"
            ? `puso el costo en ${words.money(c.to)}`
            : "quitó el costo",
      )
    else if (c.field === "warranty")
      parts.push(`cambió la garantía: de ${warrantyShort(c.from)} a ${warrantyShort(c.to)}`)
  const names = [
    ...new Set(
      event.changes
        .filter(
          (c) =>
            !["listPriceCents", "minPriceCents", "unitCostCents", "warranty"].includes(c.field),
        )
        .map((c) => FIELD_NAMES[c.field] ?? "la ficha"),
    ),
  ]
  if (names.length)
    parts.push(`cambió ${names.slice(0, 3).join(", ")}${names.length > 3 ? "…" : ""}`)
  return capital(parts) || "Cambió la ficha"
}

export function useHistory(storeId: string, productId: string) {
  return useQuery({
    queryKey: ["historial", storeId, productId],
    queryFn: () =>
      api<{ events: HistoryEvent[] }>(`/api/stores/${storeId}/products/${productId}/history`),
  })
}

export function ActivityCard({ onAll }: { onAll: () => void }) {
  const { store, sheet, unit, unitOne } = useProductSheetContext()
  const history = useHistory(store.id, sheet.id)
  const events = history.data?.events ?? []
  const words = { unit, unitOne, money: (c: number) => money(c, store.currency) }
  return (
    <Section
      id="actividad"
      title="Quién cambió qué"
      side
      summary={
        events[0]
          ? `${events[0].actorName ?? "Alguien"}: ${eventLine(events[0], words)}`
          : "Sin cambios"
      }
    >
      {history.isPending ? <p className="text-sm text-muted-foreground">Cargando…</p> : null}
      {history.isError ? (
        <p className="text-sm text-destructive">No se pudo cargar el historial.</p>
      ) : null}
      {events.length ? (
        <ol className="flex flex-col gap-3">
          {events.slice(0, 3).map((e) => (
            <li key={e.id} className="flex gap-2.5 text-sm">
              <span
                className="mt-1.5 size-2 shrink-0 rounded-full bg-muted-foreground/40"
                aria-hidden
              />
              <span className="flex min-w-0 flex-col">
                <span className="leading-snug">{eventLine(e, words)}</span>
                <span className="text-xs text-muted-foreground">
                  {e.actorName ?? "Alguien del equipo"} · {when(e.createdAt)}
                </span>
              </span>
            </li>
          ))}
        </ol>
      ) : history.data ? (
        <p className="text-sm text-muted-foreground">Todavía sin cambios.</p>
      ) : null}
      {events.length ? (
        <Button variant="ghost" size="sm" className="-ml-2 self-start text-primary" onClick={onAll}>
          Ver todo
          <ArrowRight aria-hidden />
        </Button>
      ) : null}
    </Section>
  )
}
