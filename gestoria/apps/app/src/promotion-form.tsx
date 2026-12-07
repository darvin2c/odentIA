import { Button, cn, Input, toast } from "@shared/ui"
import { Switch } from "@shared/ui/components/switch"
import {
  DatePickerButton,
  submitForm,
  TimeSelect,
  useAppForm,
  useFormSubmitError,
} from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query"
import { Plus, Search, X } from "lucide-react"
import { useId, useMemo, useRef, useState } from "react"
import { useCatalog } from "./catalog"
import { api } from "./lib/api"
import {
  marginText,
  type Promo,
  type PromoKind,
  type PromoPreviewRow,
  timeIn,
  unitWord,
} from "./lib/promotions"
import { type CatalogItem, money, moneyInput, readMoney } from "./lib/store"
import { Photo } from "./parts"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * Crear o cambiar una promoción (lienzo «Crear productos y promociones», tableros 05 y 06):
 * nombre, qué productos, qué promoción y cuándo, con «Relámpago» encendido para el contador. Al
 * lado, cómo se verá. Lo que te queda por unidad, y en qué otra promoción ya está un producto, lo
 * dice el servidor (`/promotions/preview`): avisa, no frena. La pantalla solo muestra y manda.
 */

type Selection = "chosen" | "category" | "all"
type Duration = "1" | "3" | "6" | "24" | "until"

const KINDS: { value: PromoKind; title: string; hint: (amount: string, min: string) => string }[] =
  [
    {
      value: "percent",
      title: "Un porcentaje menos",
      hint: (a) => `${a || "20"} % menos en cada uno.`,
    },
    {
      value: "price",
      title: "Precio especial",
      hint: (a) => `Cada uno a S/ ${a || "99"}, el precio que tú pones.`,
    },
    {
      value: "quantity",
      title: "Lleva más, paga menos",
      hint: (a, m) => `Desde ${m || "2"}, cada uno a S/ ${a || "99"}.`,
    },
  ]

function followingDay(day: string) {
  const date = new Date(`${day}T12:00:00Z`)
  date.setUTCDate(date.getUTCDate() + 1)
  return date.toISOString().slice(0, 10)
}

/** Suma horas a una hora de pared («2026-12-01T18:00:00»), sin pasar por el reloj de quien mira. */
function plusHours(local: string, hours: number) {
  return new Date(Date.parse(`${local}Z`) + hours * 3_600_000).toISOString().slice(0, 19)
}

function wallClock(zone: string, at = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      hourCycle: "h23",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    })
      .formatToParts(at)
      .map((p) => [p.type, p.value]),
  )
  return { day: `${parts.year}-${parts.month}-${parts.day}`, time: `${parts.hour}:${parts.minute}` }
}

/** La próxima franja de 15 minutos desde ahora: lo que propone «Empieza» en una relámpago nueva. */
function nextSlot(now: { day: string; time: string }) {
  const minutes = Number(now.time.slice(0, 2)) * 60 + Number(now.time.slice(3, 5))
  const slot = Math.ceil(minutes / 15) * 15
  const day = slot >= 24 * 60 ? followingDay(now.day) : now.day
  const at = slot % (24 * 60)
  return {
    day,
    time: `${String(Math.floor(at / 60)).padStart(2, "0")}:${String(at % 60).padStart(2, "0")}`,
  }
}

const localOf = (iso: string, zone: string) => wallClock(zone, new Date(iso))

const dayWords = (iso: string, zone: string) =>
  new Intl.DateTimeFormat("es-PE", {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone: zone,
  }).format(new Date(iso))

/** «el domingo 6»: como lo dice Sofi; con `long`, «el domingo 6 de diciembre». */
const untilWords = (isoDay: string, long: boolean) => {
  const at = new Date(`${isoDay}T12:00:00Z`)
  const part = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat("es-PE", { ...options, timeZone: "UTC" }).format(at)
  return `el ${part({ weekday: "long" })} ${part({ day: "numeric" })}${long ? ` de ${part({ month: "long" })}` : ""}`
}

/** Una semana después de `isoDay`: lo que propone «Hasta» al crear. */
const weekAfter = (isoDay: string) =>
  new Date(Date.parse(`${isoDay}T12:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10)

interface Chosen {
  productId: string
  /** `todo` o `índice:valor` de un color o una talla. */
  scope: string
}

/** Todo lo que la persona escribe o elige; el formulario lo guarda y la vista previa lo lee. */
interface Values {
  name: string
  selection: Selection
  category: string
  /** Los productos elegidos, en el orden en que se eligieron. */
  chosen: Chosen[]
  /** Los productos que están en otra promoción y pasan a esta al guardar. */
  moved: string[]
  kind: PromoKind
  amount: string
  min: string
  start: string
  end: string
  flash: boolean
  startTime: string
  duration: Duration
  untilTime: string
  limit: string
  pay: "15" | "30" | "60"
}

const scopeOf = (chosen: Chosen[], id: string) => chosen.find((c) => c.productId === id)?.scope

/**
 * La ventana de la promoción, en horas de la tienda: el cuerpo que se envía, la vista previa y lo
 * que dice la pantalla salen de esta misma cuenta.
 */
function windowOf(
  v: Pick<Values, "start" | "end" | "flash" | "startTime" | "duration" | "untilTime">,
) {
  const startsAt = `${v.start}T${v.flash ? v.startTime : "00:00"}:00`
  const endsAt = v.flash
    ? v.duration === "until"
      ? `${v.end}T${v.untilTime}:00`
      : plusHours(startsAt, Number(v.duration))
    : `${followingDay(v.end)}T00:00:00`
  return { startsAt, endsAt }
}

/** El monto en lo que se envía (centavos, o el porcentaje) y si vale. */
function amountOf(v: Pick<Values, "kind" | "amount">, currency: string) {
  const cents =
    v.kind === "percent" ? Number(v.amount) : (readMoney(v.amount, currency) ?? Number.NaN)
  const ok = Number.isInteger(cents) && cents > 0 && (v.kind !== "percent" || cents <= 90)
  return { cents, ok }
}

/** Los productos que cubre la promoción, con su alcance (todo o solo un color o una talla). */
function askedOf(v: Values, products: CatalogItem[]) {
  const picked = new Set(v.chosen.map((c) => c.productId))
  const all =
    v.selection === "chosen"
      ? products.filter((p) => picked.has(p.id))
      : v.selection === "category"
        ? products.filter((p) => v.category && p.category === v.category)
        : products
  return all.map((p) => {
    const scope = v.selection === "chosen" ? (scopeOf(v.chosen, p.id) ?? "todo") : "todo"
    const at = scope === "todo" ? -1 : scope.indexOf(":")
    return {
      productId: p.id,
      optionIndex: at < 0 ? null : Number(scope.slice(0, at)),
      optionValue: at < 0 ? null : scope.slice(at + 1),
    }
  })
}

/** Lo que de verdad entra: con una selección amplia, lo que ya está en otra promoción queda fuera. */
function finalOf<T extends { productId: string }>(
  v: Values,
  asked: T[],
  rows: Map<string, PromoPreviewRow>,
) {
  const moved = new Set(v.moved)
  const blocked = (id: string) => Boolean(rows.get(id)?.conflict) && !moved.has(id)
  const wide = v.selection !== "chosen"
  return { blocked, final: asked.filter((a) => !(wide && blocked(a.productId))) }
}

export function PromotionForm({
  promo,
  productId,
  onClose,
  onSaved,
}: {
  promo: Promo | null
  productId: string | null
  onClose: () => void
  onSaved: (promotionId: string, publish: boolean) => void
}) {
  const { store } = useStoreContext()
  const zone = store.timeZone
  const currency = store.currency
  const catalog = useCatalog(store.id)
  const queryClient = useQueryClient()
  const flashId = useId()
  const started = promo ? promo.state === "active" : false
  const now = wallClock(zone)

  // Lo que se ve al abrir se fija una vez: la lista de promociones se refresca sola y no debe
  // pisar lo que la persona ya escribió.
  const [initial] = useState<Values>(() => {
    const startLocal = promo ? localOf(promo.startsAt, zone) : null
    const endLocal = promo
      ? localOf(new Date(Date.parse(promo.endsAt) - (promo.flash ? 0 : 1)).toISOString(), zone)
      : null
    return {
      name: promo?.name ?? "",
      selection: "chosen",
      category: "",
      chosen: promo
        ? promo.items.map((i) => ({
            productId: i.productId,
            scope: i.optionIndex === null ? "todo" : `${i.optionIndex}:${i.optionValue}`,
          }))
        : productId
          ? [{ productId, scope: "todo" }]
          : [],
      moved: [],
      kind: promo?.kind ?? "percent",
      amount: promo
        ? promo.kind === "percent"
          ? String(promo.value)
          : moneyInput(promo.value, currency)
        : "20",
      min: promo?.kind === "quantity" ? String(promo.minQuantity) : "2",
      start: startLocal?.day ?? now.day,
      end: endLocal?.day ?? weekAfter(now.day),
      flash: promo?.flash ?? false,
      startTime: startLocal?.time ?? nextSlot(now).time,
      duration: promo?.flash ? "until" : "3",
      untilTime: endLocal?.time ?? "21:00",
      limit: promo?.unitLimit ? String(promo.unitLimit) : "",
      pay: String(promo?.payMinutes ?? 30) as "15" | "30" | "60",
    }
  })
  // «Guardar y publicar» y «Guardar» envían el mismo formulario; esto dice cuál se tocó.
  const publishing = useRef(false)
  // Lo que el servidor dijo de los productos (la vista previa), para validar con lo que se ve.
  const seen = useRef<{ products: CatalogItem[]; rows: Map<string, PromoPreviewRow> }>({
    products: [],
    rows: new Map(),
  })
  const [picking, setPicking] = useState(false)
  const [search, setSearch] = useState("")

  const form = useAppForm({
    defaultValues: initial,
    validators: {
      onSubmit: ({ value }) => {
        const { products: all, rows: known } = seen.current
        const { final: kept, blocked: stuck } = finalOf(value, askedOf(value, all), known)
        const fields: Partial<Record<keyof Values, string>> = {}
        if (!value.name.trim()) fields.name = "Escribe el nombre."
        if (!amountOf(value, currency).ok)
          fields.amount = value.kind === "percent" ? "Elige entre 1 % y 90 %." : "Revisa el precio."
        const general = !kept.length
          ? "Elige al menos un producto."
          : kept.some((i) => stuck(i.productId))
            ? "Hay un producto que ya está en otra promoción: déjalo fuera o pásalo a esta."
            : undefined
        return general || Object.keys(fields).length ? { form: general, fields } : undefined
      },
    },
    onSubmit: async ({ value }) => {
      const publish = publishing.current
      const { products: all, rows: known } = seen.current
      const { final: kept } = finalOf(value, askedOf(value, all), known)
      const { startsAt: opens, endsAt: closes } = windowOf(value)
      const body = {
        name: value.name,
        kind: value.kind,
        value: amountOf(value, currency).cents,
        minQuantity: value.kind === "quantity" ? Number(value.min) : 1,
        startsAt: promo && started ? undefined : opens,
        endsAt: closes,
        unitLimit: value.flash && value.limit ? Number(value.limit) : null,
        payMinutes: value.flash ? Number(value.pay) : null,
        items: kept,
        moveProductIds: value.moved,
      }
      const saved = promo
        ? await api<{ promotion: Promo }>(`/api/stores/${store.id}/promotions/${promo.id}`, {
            method: "PATCH",
            body,
          })
        : await api<{ promotion: Promo }>(`/api/stores/${store.id}/promotions`, {
            method: "POST",
            body: { ...body, flash: value.flash },
          })
      await queryClient.invalidateQueries({ queryKey: ["promociones", store.id] })
      await queryClient.invalidateQueries({ queryKey: ["catalogo", store.id] })
      toast.success(promo ? "Cambios guardados." : "Promoción guardada.")
      onSaved(saved.promotion.id, publish)
    },
  })
  const v = useStore(form.store, (state) => state.values)
  const saving = useStore(form.store, (state) => state.isSubmitting)
  const formError = useFormSubmitError(form)
  const set = <K extends keyof Values>(key: K, value: Values[K]) =>
    form.setFieldValue(key, value as never)
  const send = (publish: boolean) => {
    if (form.state.isSubmitting) return
    publishing.current = publish
    void submitForm(form)
  }
  const { selection, kind, amount, min, start, end, flash, startTime, duration, limit, pay } = v
  const moved = useMemo(() => new Set(v.moved), [v.moved])

  const products = catalog.data?.products ?? []
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products])
  const { cents: amountCents, ok: amountOk } = amountOf(v, currency)

  // La ventana de la promoción, en horas de la tienda.
  const { startsAt, endsAt } = windowOf(v)
  const endsDay = endsAt.slice(0, 10)

  const asked = askedOf(v, products)

  const previewKey = JSON.stringify([
    kind,
    amountCents,
    kind === "quantity" ? min : 1,
    startsAt,
    endsAt,
    asked,
    promo?.id,
  ])
  const preview = useQuery({
    queryKey: ["promociones", store.id, "vista", previewKey],
    enabled:
      asked.length > 0 &&
      amountOk &&
      startsAt < endsAt &&
      (kind !== "quantity" || Number(min) >= 2),
    placeholderData: keepPreviousData,
    queryFn: () =>
      api<{ products: PromoPreviewRow[] }>(`/api/stores/${store.id}/promotions/preview`, {
        method: "POST",
        body: {
          kind,
          value: amountCents,
          minQuantity: kind === "quantity" ? Number(min) : 1,
          startsAt,
          endsAt,
          items: asked,
          exceptPromotionId: promo?.id ?? null,
        },
      }),
  })
  const rows = new Map((preview.data?.products ?? []).map((r) => [r.productId, r]))
  seen.current = { products, rows }
  // Con «Una categoría» o «Todo el catálogo», lo que ya está en otra promoción queda fuera.
  const wide = selection !== "chosen"
  const { blocked, final } = finalOf(v, asked, rows)
  const leftOut = wide ? asked.filter((a) => blocked(a.productId)) : []

  /** El último día en que vale: el día de «Hasta»; en una relámpago, el día en que termina. */
  const lastDay = new Date(Date.parse(`${endsDay}T00:00:00Z`) - (flash ? 0 : 86_400_000))
    .toISOString()
    .slice(0, 10)
  const first = byId.get(final[0]?.productId ?? "")
  const firstRow = first ? rows.get(first.id) : undefined
  const sofiSays = first
    ? `Está en promoción ${v.name.trim() || "…"}: ${firstRow?.priceCents != null ? `${firstRow.varies ? "desde " : ""}${money(firstRow.priceCents, currency)}` : "…"} en vez de ${money(firstRow?.listCents ?? first.listPriceCents, currency)}, hasta ${untilWords(lastDay, false)}.`
    : null

  /** De un producto, todo o solo un color o una talla (el mismo alcance que ya existía). */
  const scopePicker = (product: CatalogItem) => {
    const index = v.chosen.findIndex((c) => c.productId === product.id)
    const options = product.options.flatMap((o, i) =>
      o.values.length > 1
        ? o.values.map((value) => ({ value: `${i}:${value}`, label: `${o.name} ${value}` }))
        : [],
    )
    if (!options.length || index < 0) return null
    return (
      <form.AppField name={`chosen[${index}].scope`}>
        {(field) => (
          <field.SelectField
            label={`Qué variantes de ${product.name}`}
            hideLabel
            className="mt-1 w-fit"
            triggerClassName="h-8 px-2 text-xs"
            options={[
              { value: "todo", label: "Todo el producto" },
              ...options.map((o) => ({ value: o.value, label: `Solo ${o.label.toLowerCase()}` })),
            ]}
          />
        )}
      </form.AppField>
    )
  }

  const flashSwitch = (
    <form.AppField
      name="flash"
      listeners={{
        onChange: ({ value: on, fieldApi }) => {
          if (!on) return
          const f = fieldApi.form
          f.setFieldValue("end", f.getFieldValue("start"))
          if (!promo) {
            // Una relámpago nueva empieza en la próxima franja, no en una hora que ya pasó.
            const slot = nextSlot(wallClock(zone))
            f.setFieldValue("start", slot.day)
            f.setFieldValue("end", slot.day)
            f.setFieldValue("startTime", slot.time)
          }
        },
      }}
    >
      {(field) => (
        <div className="flex min-h-11 items-center gap-3 text-sm">
          <Switch
            id={flashId}
            checked={field.state.value}
            disabled={Boolean(promo)}
            onCheckedChange={(on) => field.handleChange(on)}
          />
          <label htmlFor={flashId}>
            <strong>Relámpago</strong> · con hora, contador y unidades contadas
          </label>
        </div>
      )}
    </form.AppField>
  )

  return (
    <>
      <StoreHeader
        title={promo ? `Cambiar «${promo.name}»` : "Nueva promoción"}
        subtitle={
          promo
            ? "Lo nuevo vale para los pedidos que lleguen; los ya hechos conservan su precio."
            : undefined
        }
        primary={{
          label: saving ? "Guardando…" : promo ? "Guardar" : "Guardar y publicar",
          icon: <Plus />,
          onClick: () => send(!promo),
        }}
        secondary={
          promo
            ? { label: "Volver", icon: <X />, onClick: onClose }
            : {
                label: "Guardar",
                icon: <Plus />,
                onClick: () => send(false),
              }
        }
      />
      {formError ? (
        <p
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
        >
          {formError}
        </p>
      ) : null}
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="flex min-w-0 flex-col gap-5">
          <Card title="Nombre">
            <form.AppField name="name">
              {(field) => (
                <field.TextField
                  label="Nombre"
                  hideLabel
                  maxLength={60}
                  placeholder="Cyber zapatillas"
                />
              )}
            </form.AppField>
            <p className="text-sm text-muted-foreground">Lo ve la clienta y lo dice Sofi.</p>
          </Card>

          <Card title="¿Qué productos?">
            <div
              role="group"
              aria-label="Qué productos"
              className="flex w-fit flex-wrap rounded-lg border"
            >
              {(
                [
                  ["chosen", "Los que elijo"],
                  ["category", "Una categoría"],
                  ["all", "Todo el catálogo"],
                ] as const
              ).map(([value, label]) => (
                <button
                  key={value}
                  type="button"
                  aria-pressed={selection === value}
                  disabled={Boolean(promo) && value !== "chosen"}
                  onClick={() => set("selection", value)}
                  className={cn(
                    "min-h-10 px-3 text-sm first:rounded-l-lg last:rounded-r-lg",
                    selection === value
                      ? "bg-primary/10 font-medium text-primary"
                      : "hover:bg-muted",
                  )}
                >
                  {label}
                </button>
              ))}
            </div>
            {catalog.isError ? (
              <p className="text-sm text-destructive">No se pudo leer el catálogo.</p>
            ) : null}

            {selection === "category" ? (
              <form.AppField name="category">
                {(field) => (
                  <field.SelectField
                    label="Categoría"
                    hideLabel
                    placeholder="Elige una categoría"
                    className="w-fit"
                    triggerClassName="h-10 min-w-48"
                    options={[
                      { value: "", label: "Elige una categoría" },
                      ...[
                        ...new Set(products.flatMap((p) => (p.category ? [p.category] : []))),
                      ].map((c) => ({ value: c, label: c })),
                    ]}
                  />
                )}
              </form.AppField>
            ) : null}

            {wide ? (
              <div className="flex flex-col gap-2 text-sm">
                <p>
                  {final.length} {final.length === 1 ? "producto" : "productos"} en esta promoción.
                </p>
                {leftOut.length ? (
                  <div className="rounded-lg border border-warning/50 bg-warning/10 p-3">
                    <p className="font-medium">
                      {leftOut.length}{" "}
                      {leftOut.length === 1 ? "producto queda" : "productos quedan"} fuera: ya{" "}
                      {leftOut.length === 1 ? "está" : "están"} en otra promoción.
                    </p>
                    <ul className="mt-1 text-muted-foreground">
                      {leftOut.slice(0, 8).map((i) => (
                        <li key={i.productId}>
                          {byId.get(i.productId)?.name} · en «
                          {rows.get(i.productId)?.conflict?.name}»
                        </li>
                      ))}
                      {leftOut.length > 8 ? <li>y {leftOut.length - 8} más</li> : null}
                    </ul>
                  </div>
                ) : null}
              </div>
            ) : (
              <>
                <ul className="flex flex-col divide-y">
                  {asked.map((a) => {
                    const p = byId.get(a.productId)
                    if (!p) return null
                    const row = rows.get(p.id)
                    const unit = unitWord(p.industry, false)
                    const margin = marginText(row, store.currency, unit)
                    const clash = row?.conflict && !moved.has(p.id) ? row.conflict : null
                    return (
                      <li key={p.id} className="py-3">
                        {clash ? (
                          <div className="flex flex-wrap items-center gap-3 rounded-lg border border-warning/50 bg-warning/10 p-3">
                            <Photo
                              storeId={store.id}
                              photoId={p.photoId}
                              alt=""
                              className="size-10 shrink-0 rounded-md"
                            />
                            <div className="min-w-48 flex-1 text-sm">
                              <strong>{p.name}</strong>
                              <p className="text-muted-foreground">
                                Ya está en «{clash.name}» hasta el{" "}
                                {dayWords(
                                  new Date(Date.parse(clash.endsAt) - 1).toISOString(),
                                  zone,
                                )}
                                . Un producto va en una sola promoción por vez.
                              </p>
                            </div>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() =>
                                set(
                                  "chosen",
                                  v.chosen.filter((c) => c.productId !== p.id),
                                )
                              }
                            >
                              Dejarla fuera
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => set("moved", [...new Set([...v.moved, p.id])])}
                            >
                              Pasarla a esta
                            </Button>
                          </div>
                        ) : (
                          <div className="flex flex-wrap items-start gap-3">
                            <Photo
                              storeId={store.id}
                              photoId={p.photoId}
                              alt=""
                              className="size-10 shrink-0 rounded-md"
                            />
                            <div className="min-w-48 flex-1 text-sm">
                              <strong>{p.name}</strong>
                              {margin ? (
                                <p
                                  className={cn(
                                    margin.tone === "loss"
                                      ? "text-destructive"
                                      : "text-muted-foreground",
                                  )}
                                >
                                  {margin.text}
                                </p>
                              ) : null}
                              {moved.has(p.id) && row?.conflict ? (
                                <p className="text-muted-foreground">
                                  Sale de «{row.conflict.name}» al guardar.
                                </p>
                              ) : null}
                              {scopePicker(p)}
                            </div>
                            <div className="flex items-center gap-2 text-sm tabular-nums">
                              {row?.priceCents != null ? (
                                <>
                                  <s className="text-muted-foreground">
                                    {money(row.listCents ?? p.listPriceCents, store.currency)}
                                  </s>
                                  <strong className="text-primary">
                                    {row.varies ? "desde " : ""}
                                    {money(row.priceCents, store.currency)}
                                  </strong>
                                </>
                              ) : null}
                              <Button
                                variant="ghost"
                                size="icon-sm"
                                aria-label={`Quitar ${p.name}`}
                                onClick={() => {
                                  set(
                                    "chosen",
                                    v.chosen.filter((c) => c.productId !== p.id),
                                  )
                                  set(
                                    "moved",
                                    v.moved.filter((id) => id !== p.id),
                                  )
                                }}
                              >
                                <X aria-hidden />
                              </Button>
                            </div>
                          </div>
                        )}
                      </li>
                    )
                  })}
                </ul>
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    variant="outline"
                    size="sm"
                    className="max-sm:min-h-11"
                    onClick={() => setPicking((v) => !v)}
                    aria-expanded={picking}
                  >
                    <Plus aria-hidden /> Agregar productos
                  </Button>
                  <span className="text-sm text-muted-foreground">
                    De un producto puedes elegir solo un color o una talla.
                  </span>
                </div>
                {picking ? (
                  <Picker
                    products={products}
                    chosen={v.chosen}
                    search={search}
                    onSearch={setSearch}
                    onToggle={(p) =>
                      set(
                        "chosen",
                        v.chosen.some((c) => c.productId === p.id)
                          ? v.chosen.filter((c) => c.productId !== p.id)
                          : [...v.chosen, { productId: p.id, scope: "todo" }],
                      )
                    }
                  />
                ) : null}
              </>
            )}
          </Card>

          <Card title="¿Qué promoción?">
            <div role="group" aria-label="Qué promoción" className="grid gap-3 sm:grid-cols-3">
              {KINDS.map((k) => (
                <button
                  key={k.value}
                  type="button"
                  aria-pressed={kind === k.value}
                  onClick={() => {
                    set("kind", k.value)
                    set("amount", k.value === "percent" ? "20" : "")
                  }}
                  className={cn(
                    "flex min-h-24 flex-col gap-1 rounded-xl border p-4 text-left",
                    kind === k.value
                      ? "border-primary bg-primary/5 ring-2 ring-primary/30"
                      : "hover:bg-muted",
                  )}
                >
                  <strong className="text-sm">{k.title}</strong>
                  <span className="text-sm text-muted-foreground">{k.hint(amount, min)}</span>
                </button>
              ))}
            </div>
            <div className="flex flex-wrap gap-4">
              {kind === "quantity" ? (
                <form.AppField name="min">
                  {(field) => (
                    <field.Control label="Desde cuántas unidades">
                      {(control) => (
                        <Input
                          {...control.props}
                          inputMode="numeric"
                          value={field.state.value}
                          className="w-28"
                          onChange={(e) => field.handleChange(e.target.value.replace(/\D/g, ""))}
                        />
                      )}
                    </field.Control>
                  )}
                </form.AppField>
              ) : null}
              <form.AppField name="amount">
                {(field) => (
                  <field.Control label={kind === "percent" ? "Cuánto menos" : "Precio por unidad"}>
                    {(control) => (
                      <div className="flex items-center gap-2">
                        {kind === "percent" ? null : (
                          <span className="text-sm text-muted-foreground">{currency}</span>
                        )}
                        <Input
                          {...control.props}
                          inputMode="decimal"
                          value={field.state.value}
                          className="w-32"
                          onChange={(e) => field.handleChange(e.target.value)}
                        />
                        {kind === "percent" ? (
                          <span className="text-sm text-muted-foreground">%</span>
                        ) : null}
                      </div>
                    )}
                  </field.Control>
                )}
              </form.AppField>
            </div>
          </Card>

          <Card title="¿Cuándo?">
            {flash ? flashSwitch : null}
            {flash ? (
              <div className="flex flex-wrap items-end gap-4">
                <Field label="Empieza">
                  <div className="flex gap-2">
                    <DatePickerButton
                      aria-label="Día en que empieza"
                      className="max-sm:min-h-11"
                      value={start}
                      disabled={started}
                      onChange={(day) => set("start", day)}
                    />
                    <TimeSelect
                      aria-label="Hora en que empieza"
                      value={startTime}
                      disabled={started}
                      onChange={(time) => set("startTime", time)}
                    />
                  </div>
                </Field>
                <Field label="Dura">
                  <div role="group" aria-label="Cuánto dura" className="flex rounded-lg border">
                    {(
                      [
                        ["1", "1 h"],
                        ["3", "3 h"],
                        ["6", "6 h"],
                        ["24", "24 h"],
                        ["until", "Hasta…"],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={duration === value}
                        onClick={() => {
                          if (value === "until" && duration !== "until") {
                            // «Hasta…» parte de lo que ya proponía la duración (3 h por defecto).
                            const proposed = plusHours(startsAt, Number(duration))
                            set("end", proposed.slice(0, 10))
                            set("untilTime", proposed.slice(11, 16))
                          }
                          set("duration", value)
                        }}
                        className={cn(
                          "min-h-10 px-3 text-sm first:rounded-l-lg last:rounded-r-lg",
                          duration === value
                            ? "bg-primary/10 font-medium text-primary"
                            : "hover:bg-muted",
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </Field>
                {duration === "until" ? (
                  <Field label="Termina">
                    <div className="flex gap-2">
                      <DatePickerButton
                        aria-label="Día en que termina"
                        className="max-sm:min-h-11"
                        value={end}
                        min={start}
                        onChange={(day) => set("end", day)}
                      />
                      <TimeSelect
                        aria-label="Hora en que termina"
                        value={v.untilTime}
                        onChange={(time) => set("untilTime", time)}
                      />
                    </div>
                  </Field>
                ) : null}
              </div>
            ) : (
              <div className="grid max-w-md grid-cols-2 gap-3">
                <Field label="Desde">
                  <DatePickerButton
                    aria-label="Desde"
                    className="max-sm:min-h-11"
                    value={start}
                    disabled={started}
                    onChange={(day) => set("start", day)}
                  />
                </Field>
                <Field label="Hasta">
                  <DatePickerButton
                    aria-label="Hasta"
                    className="max-sm:min-h-11"
                    value={end}
                    min={start}
                    onChange={(day) => set("end", day)}
                  />
                </Field>
                <p className="col-span-2 text-sm text-muted-foreground">
                  Todo ese día, hasta la medianoche.
                </p>
              </div>
            )}
            {flash && !started && startsAt.slice(0, 16) < `${now.day}T${now.time}` ? (
              <p role="status" className="text-sm text-warning">
                Esa hora ya pasó: la promoción empezaría en cuanto la publiques.
              </p>
            ) : null}
            {flash && endsAt.slice(0, 16) <= `${now.day}T${now.time}` ? (
              <p role="status" className="text-sm text-warning">
                Esa hora de fin ya pasó: la promoción quedaría terminada.
              </p>
            ) : null}
            {flash ? (
              <p className="text-sm text-muted-foreground">
                Termina{" "}
                {endsDay === now.day ? "hoy" : `el ${dayWords(`${endsDay}T12:00:00Z`, "UTC")}`} a
                las {timeIn(Date.parse(`${endsAt}Z`), "UTC")}, hora de tu tienda.
              </p>
            ) : null}
            {flash ? null : flashSwitch}
            {flash ? (
              <div className="flex flex-wrap gap-6">
                <form.AppField name="limit">
                  {(field) => (
                    <field.Control
                      label="Solo estas unidades a este precio (opcional)"
                      description="Al venderse todas, vuelve el precio de siempre aunque quede tiempo. Manda el stock si hay menos."
                      className="max-w-64"
                    >
                      {(control) => (
                        <div className="flex items-center gap-2">
                          <Input
                            {...control.props}
                            inputMode="numeric"
                            value={field.state.value}
                            className="w-28"
                            placeholder="Sin tope"
                            onChange={(e) => field.handleChange(e.target.value.replace(/\D/g, ""))}
                          />
                          <span className="text-sm text-muted-foreground">
                            {unitWord(first?.industry ?? null, true)}
                          </span>
                        </div>
                      )}
                    </field.Control>
                  )}
                </form.AppField>
                <Field label="Tiempo para pagar después de pedir">
                  <div
                    role="group"
                    aria-label="Tiempo para pagar"
                    className="flex w-fit rounded-lg border"
                  >
                    {(
                      [
                        ["15", "15 min"],
                        ["30", "30 min"],
                        ["60", "1 hora"],
                      ] as const
                    ).map(([value, label]) => (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={pay === value}
                        onClick={() => set("pay", value)}
                        className={cn(
                          "min-h-10 px-3 text-sm first:rounded-l-lg last:rounded-r-lg",
                          pay === value
                            ? "bg-primary/10 font-medium text-primary"
                            : "hover:bg-muted",
                        )}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <p className="text-sm text-muted-foreground">
                    Mientras tanto, sus pares quedan separados a ese precio.
                  </p>
                </Field>
              </div>
            ) : null}
          </Card>
        </div>

        <aside className="flex min-w-0 flex-col gap-5">
          <Card title="Así se verá">
            {first ? (
              <div className="flex flex-col gap-3">
                <div className="relative w-full max-w-52 overflow-hidden rounded-xl border">
                  <Photo
                    storeId={store.id}
                    photoId={first.photoId}
                    alt=""
                    className="aspect-[4/3] w-full"
                  />
                  <span className="absolute left-2 top-2 rounded-full bg-background px-2 py-0.5 text-xs font-medium shadow">
                    {flash
                      ? "⚡ Relámpago"
                      : kind === "percent"
                        ? `−${amount || 0} %`
                        : v.name || "Promoción"}
                  </span>
                  <div className="p-3 text-sm">
                    <strong>{first.name}</strong>
                    <p className="tabular-nums">
                      <s className="text-muted-foreground">
                        {money(firstRow?.listCents ?? first.listPriceCents, store.currency)}
                      </s>{" "}
                      <strong className="text-primary">
                        {firstRow?.priceCents != null
                          ? `${firstRow.varies ? "desde " : ""}${money(firstRow.priceCents, store.currency)}`
                          : "…"}
                      </strong>
                    </p>
                    {flash && limit ? (
                      <p className="text-muted-foreground">
                        Quedan {limit} de {limit} a este precio
                      </p>
                    ) : (
                      <p className="text-xs text-muted-foreground">
                        Hasta {untilWords(lastDay, true)}
                      </p>
                    )}
                  </div>
                </div>
                {sofiSays ? (
                  <p className="rounded-lg bg-muted p-3 text-sm">
                    <strong>Sofi dirá:</strong> «{sofiSays}»
                  </p>
                ) : null}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">
                Elige un producto para ver cómo se verá.
              </p>
            )}
          </Card>
          <Card title="Cómo cuenta">
            <div className="flex flex-col gap-3 text-sm text-muted-foreground">
              <p>
                Un producto está en una sola promoción por vez. Puedes tener varias promociones a la
                vez, cada una con otros productos.
              </p>
              <p>No se suma con el precio por cantidad: la clienta paga el más bajo.</p>
              <p>Un producto en promoción ya está en su mejor precio: Sofi no lo rebaja más.</p>
              <p>Al terminar, el precio vuelve solo al de siempre.</p>
              {flash ? (
                <>
                  <p>
                    <strong className="text-foreground">El contador es de verdad.</strong> Lo marca
                    el servidor, no el reloj del celular de la clienta. No se reinicia solo. Si lo
                    alargas, queda escrito.
                  </p>
                  <p>
                    <strong className="text-foreground">Dice hasta cuándo y cuántas hay.</strong>{" "}
                    Toda relámpago muestra su hora de fin y, si tiene tope, cuántas quedan.
                  </p>
                  <p>
                    <strong className="text-foreground">El precio se gana al pedir.</strong> Quien
                    pidió a tiempo lo conserva durante el plazo para pagar.
                  </p>
                </>
              ) : null}
            </div>
          </Card>
        </aside>
      </div>
    </>
  )
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-4 rounded-xl border bg-card p-5">
      <h2 className="text-base font-semibold">{title}</h2>
      {children}
    </section>
  )
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5 text-sm">
      <span className="font-medium">{label}</span>
      {children}
    </div>
  )
}

function Picker({
  products,
  chosen,
  search,
  onSearch,
  onToggle,
}: {
  products: CatalogItem[]
  chosen: Chosen[]
  search: string
  onSearch: (value: string) => void
  onToggle: (product: CatalogItem) => void
}) {
  const shown = products
    .filter((p) => p.name.toLowerCase().includes(search.toLowerCase()))
    .slice(0, 60)
  return (
    <div className="flex flex-col gap-2 rounded-lg border p-3">
      <div className="relative">
        <Search
          aria-hidden
          className="pointer-events-none absolute left-3 top-2.5 size-4 text-muted-foreground"
        />
        <Input
          aria-label="Buscar producto"
          placeholder="Buscar producto"
          value={search}
          className="pl-9"
          onChange={(e) => onSearch(e.target.value)}
        />
      </div>
      <ul className="grid max-h-64 gap-1 overflow-auto">
        {shown.map((p) => (
          <li key={p.id}>
            <label className="flex min-h-10 cursor-pointer items-center gap-3 rounded-md px-2 text-sm hover:bg-muted">
              <input
                type="checkbox"
                checked={chosen.some((c) => c.productId === p.id)}
                onChange={() => onToggle(p)}
              />
              {p.name}
            </label>
          </li>
        ))}
        {shown.length === 0 ? (
          <li className="px-2 py-3 text-sm text-muted-foreground">
            Ningún producto con ese nombre.
          </li>
        ) : null}
      </ul>
    </div>
  )
}
