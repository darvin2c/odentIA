import { Button, cn, Input, toast } from "@odentia/ui"
import { Switch } from "@odentia/ui/components/switch"
import { DatePickerButton, TimeSelect } from "@odentia/ui-patterns"
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Plus, Search, X } from "lucide-react"
import { useId, useMemo, useState } from "react"
import { useCatalog } from "./catalog"
import { ApiError, api } from "./lib/api"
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
  /** `todo` o `índice:valor` de un color o una talla. */
  scope: string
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
  const catalog = useCatalog(store.id)
  const queryClient = useQueryClient()
  const nameId = useId()
  const flashId = useId()
  const started = promo ? promo.state === "active" : false
  const now = wallClock(zone)
  const startLocal = promo ? localOf(promo.startsAt, zone) : null
  const endLocal = promo
    ? localOf(new Date(Date.parse(promo.endsAt) - (promo.flash ? 0 : 1)).toISOString(), zone)
    : null

  const [name, setName] = useState(promo?.name ?? "")
  const [selection, setSelection] = useState<Selection>("chosen")
  const [category, setCategory] = useState("")
  const [chosen, setChosen] = useState<Map<string, Chosen>>(
    () =>
      new Map(
        promo
          ? promo.items.map((i) => [
              i.productId,
              { scope: i.optionIndex === null ? "todo" : `${i.optionIndex}:${i.optionValue}` },
            ])
          : productId
            ? [[productId, { scope: "todo" }]]
            : [],
      ),
  )
  const [moved, setMoved] = useState<Set<string>>(new Set())
  const [kind, setKind] = useState<PromoKind>(promo?.kind ?? "percent")
  const [amount, setAmount] = useState(
    promo
      ? promo.kind === "percent"
        ? String(promo.value)
        : moneyInput(promo.value, store.currency)
      : "20",
  )
  const [min, setMin] = useState(promo?.kind === "quantity" ? String(promo.minQuantity) : "2")
  const firstSlot = nextSlot(now)
  const [start, setStart] = useState(startLocal?.day ?? now.day)
  const [end, setEnd] = useState(endLocal?.day ?? weekAfter(now.day))
  const [flash, setFlash] = useState(promo?.flash ?? false)
  const [startTime, setStartTime] = useState(startLocal?.time ?? firstSlot.time)
  const [duration, setDuration] = useState<Duration>(promo?.flash ? "until" : "3")
  const [untilTime, setUntilTime] = useState(endLocal?.time ?? "21:00")
  const [limit, setLimit] = useState(promo?.unitLimit ? String(promo.unitLimit) : "")
  const [pay, setPay] = useState<"15" | "30" | "60">(
    String(promo?.payMinutes ?? 30) as "15" | "30" | "60",
  )
  const [picking, setPicking] = useState(false)
  const [search, setSearch] = useState("")
  const [error, setError] = useState<string | null>(null)

  const products = catalog.data?.products ?? []
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products])
  const amountCents =
    kind === "percent" ? Number(amount) : (readMoney(amount, store.currency) ?? Number.NaN)
  const amountOk =
    Number.isInteger(amountCents) && amountCents > 0 && (kind !== "percent" || amountCents <= 90)

  // La ventana de la promoción, en horas de la tienda.
  const startsAt = `${start}T${flash ? startTime : "00:00"}:00`
  const endsAt = flash
    ? duration === "until"
      ? `${end}T${untilTime}:00`
      : plusHours(startsAt, Number(duration))
    : `${followingDay(end)}T00:00:00`
  const endsDay = endsAt.slice(0, 10)

  const asked = useMemo(() => {
    const all =
      selection === "chosen"
        ? products.filter((p) => chosen.has(p.id))
        : selection === "category"
          ? products.filter((p) => category && p.category === category)
          : products
    return all.map((p) => {
      const scope = selection === "chosen" ? (chosen.get(p.id)?.scope ?? "todo") : "todo"
      const at = scope === "todo" ? -1 : scope.indexOf(":")
      return {
        productId: p.id,
        optionIndex: at < 0 ? null : Number(scope.slice(0, at)),
        optionValue: at < 0 ? null : scope.slice(at + 1),
      }
    })
  }, [products, selection, chosen, category])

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
  // Con «Una categoría» o «Todo el catálogo», lo que ya está en otra promoción queda fuera.
  const wide = selection !== "chosen"
  const blocked = (id: string) => Boolean(rows.get(id)?.conflict) && !moved.has(id)
  const leftOut = wide ? asked.filter((a) => blocked(a.productId)) : []
  const final = asked.filter((a) => !(wide && blocked(a.productId)))

  const save = useMutation({
    mutationFn: async (publish: boolean) => {
      if (!name.trim()) throw new Error("Escribe el nombre.")
      if (!final.length) throw new Error("Elige al menos un producto.")
      if (!amountOk)
        throw new Error(kind === "percent" ? "Elige entre 1 % y 90 %." : "Revisa el precio.")
      if (final.some((i) => blocked(i.productId)))
        throw new Error(
          "Hay un producto que ya está en otra promoción: déjalo fuera o pásalo a esta.",
        )
      const body = {
        name,
        kind,
        value: amountCents,
        minQuantity: kind === "quantity" ? Number(min) : 1,
        startsAt: promo && started ? undefined : startsAt,
        endsAt,
        unitLimit: flash && limit ? Number(limit) : null,
        payMinutes: flash ? Number(pay) : null,
        items: final,
        moveProductIds: [...moved],
      }
      const saved = promo
        ? await api<{ promotion: Promo }>(`/api/stores/${store.id}/promotions/${promo.id}`, {
            method: "PATCH",
            body,
          })
        : await api<{ promotion: Promo }>(`/api/stores/${store.id}/promotions`, {
            method: "POST",
            body: { ...body, flash },
          })
      return { id: saved.promotion.id, publish }
    },
    onSuccess: async ({ id, publish }) => {
      await queryClient.invalidateQueries({ queryKey: ["promociones", store.id] })
      await queryClient.invalidateQueries({ queryKey: ["catalogo", store.id] })
      toast.success(promo ? "Cambios guardados." : "Promoción guardada.")
      onSaved(id, publish)
    },
    onError: (e) =>
      setError(e instanceof ApiError || e instanceof Error ? e.message : "No se pudo guardar."),
  })

  /** El último día en que vale: el día de «Hasta»; en una relámpago, el día en que termina. */
  const lastDay = new Date(Date.parse(`${endsDay}T00:00:00Z`) - (flash ? 0 : 86_400_000))
    .toISOString()
    .slice(0, 10)
  const first = byId.get(final[0]?.productId ?? "")
  const firstRow = first ? rows.get(first.id) : undefined
  const sofiSays = first
    ? `Está en promoción ${name.trim() || "…"}: ${firstRow?.priceCents != null ? `${firstRow.varies ? "desde " : ""}${money(firstRow.priceCents, store.currency)}` : "…"} en vez de ${money(firstRow?.listCents ?? first.listPriceCents, store.currency)}, hasta ${untilWords(lastDay, false)}.`
    : null

  const flashSwitch = (
    <div className="flex min-h-11 items-center gap-3 text-sm">
      <Switch
        id={flashId}
        checked={flash}
        disabled={Boolean(promo)}
        onCheckedChange={(on) => {
          setFlash(on)
          if (on) {
            setEnd(start)
            if (!promo) {
              // Una relámpago nueva empieza en la próxima franja, no en una hora que ya pasó.
              setStart(firstSlot.day)
              setEnd(firstSlot.day)
              setStartTime(firstSlot.time)
            }
          }
        }}
      />
      <label htmlFor={flashId}>
        <strong>Relámpago</strong> · con hora, contador y unidades contadas
      </label>
    </div>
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
          label: save.isPending ? "Guardando…" : promo ? "Guardar" : "Guardar y publicar",
          icon: <Plus />,
          onClick: () => {
            setError(null)
            save.mutate(!promo)
          },
        }}
        secondary={
          promo
            ? { label: "Volver", icon: <X />, onClick: onClose }
            : {
                label: "Guardar",
                icon: <Plus />,
                onClick: () => {
                  setError(null)
                  save.mutate(false)
                },
              }
        }
      />
      {error ? (
        <p
          role="alert"
          className="rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
        >
          {error}
        </p>
      ) : null}
      <div className="grid items-start gap-5 xl:grid-cols-[minmax(0,1fr)_21rem]">
        <div className="flex min-w-0 flex-col gap-5">
          <Card title="Nombre">
            <label htmlFor={nameId} className="sr-only">
              Nombre
            </label>
            <Input
              id={nameId}
              value={name}
              maxLength={60}
              placeholder="Cyber zapatillas"
              onChange={(e) => setName(e.target.value)}
            />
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
                  onClick={() => setSelection(value)}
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
              <select
                aria-label="Categoría"
                value={category}
                onChange={(e) => setCategory(e.target.value)}
                className="h-10 w-fit min-w-48 rounded-lg border bg-background px-3 text-sm"
              >
                <option value="">Elige una categoría</option>
                {[...new Set(products.flatMap((p) => (p.category ? [p.category] : [])))].map(
                  (c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ),
                )}
              </select>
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
                                setChosen((m) => {
                                  const next = new Map(m)
                                  next.delete(p.id)
                                  return next
                                })
                              }
                            >
                              Dejarla fuera
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => setMoved((s) => new Set(s).add(p.id))}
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
                              <ScopePicker
                                product={p}
                                scope={chosen.get(p.id)?.scope ?? "todo"}
                                onChange={(scope) =>
                                  setChosen((m) => new Map(m).set(p.id, { scope }))
                                }
                              />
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
                                  setChosen((m) => {
                                    const next = new Map(m)
                                    next.delete(p.id)
                                    return next
                                  })
                                  setMoved((s) => {
                                    const next = new Set(s)
                                    next.delete(p.id)
                                    return next
                                  })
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
                    chosen={chosen}
                    search={search}
                    onSearch={setSearch}
                    onToggle={(p) =>
                      setChosen((m) => {
                        const next = new Map(m)
                        if (next.has(p.id)) next.delete(p.id)
                        else next.set(p.id, { scope: "todo" })
                        return next
                      })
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
                    setKind(k.value)
                    setAmount(k.value === "percent" ? "20" : "")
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
                <Field label="Desde cuántas unidades">
                  <Input
                    inputMode="numeric"
                    value={min}
                    className="w-28"
                    onChange={(e) => setMin(e.target.value.replace(/\D/g, ""))}
                  />
                </Field>
              ) : null}
              <Field label={kind === "percent" ? "Cuánto menos" : "Precio por unidad"}>
                <div className="flex items-center gap-2">
                  {kind === "percent" ? null : (
                    <span className="text-sm text-muted-foreground">{store.currency}</span>
                  )}
                  <Input
                    inputMode="decimal"
                    value={amount}
                    className="w-32"
                    onChange={(e) => setAmount(e.target.value)}
                  />
                  {kind === "percent" ? (
                    <span className="text-sm text-muted-foreground">%</span>
                  ) : null}
                </div>
              </Field>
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
                      onChange={setStart}
                    />
                    <TimeSelect
                      aria-label="Hora en que empieza"
                      value={startTime}
                      disabled={started}
                      onChange={setStartTime}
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
                            setEnd(proposed.slice(0, 10))
                            setUntilTime(proposed.slice(11, 16))
                          }
                          setDuration(value)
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
                        onChange={setEnd}
                      />
                      <TimeSelect
                        aria-label="Hora en que termina"
                        value={untilTime}
                        onChange={setUntilTime}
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
                    onChange={setStart}
                  />
                </Field>
                <Field label="Hasta">
                  <DatePickerButton
                    aria-label="Hasta"
                    className="max-sm:min-h-11"
                    value={end}
                    min={start}
                    onChange={setEnd}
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
                <Field label="Solo estas unidades a este precio (opcional)">
                  <div className="flex items-center gap-2">
                    <Input
                      inputMode="numeric"
                      value={limit}
                      className="w-28"
                      placeholder="Sin tope"
                      onChange={(e) => setLimit(e.target.value.replace(/\D/g, ""))}
                    />
                    <span className="text-sm text-muted-foreground">
                      {unitWord(first?.industry ?? null, true)}
                    </span>
                  </div>
                  <p className="max-w-64 text-sm text-muted-foreground">
                    Al venderse todas, vuelve el precio de siempre aunque quede tiempo. Manda el
                    stock si hay menos.
                  </p>
                </Field>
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
                        onClick={() => setPay(value)}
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
                        : name || "Promoción"}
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

/** De un producto, todo o solo un color o una talla (el mismo alcance que ya existía). */
function ScopePicker({
  product,
  scope,
  onChange,
}: {
  product: CatalogItem
  scope: string
  onChange: (scope: string) => void
}) {
  const options = product.options.flatMap((o, index) =>
    o.values.length > 1
      ? o.values.map((value) => ({ value: `${index}:${value}`, label: `${o.name} ${value}` }))
      : [],
  )
  if (!options.length) return null
  return (
    <select
      aria-label={`Qué variantes de ${product.name}`}
      value={scope}
      onChange={(e) => onChange(e.target.value)}
      className="mt-1 h-8 rounded-md border bg-background px-2 text-xs"
    >
      <option value="todo">Todo el producto</option>
      {options.map((o) => (
        <option key={o.value} value={o.value}>
          Solo {o.label.toLowerCase()}
        </option>
      ))}
    </select>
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
  chosen: Map<string, Chosen>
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
              <input type="checkbox" checked={chosen.has(p.id)} onChange={() => onToggle(p)} />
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
