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
} from "@shared/ui"
import { Switch } from "@shared/ui/components/switch"
import { useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { Minus, Plus, Trash2, TriangleAlert } from "lucide-react"
import { useId, useState } from "react"
import { api } from "../lib/api"
import { dayOf } from "../lib/customers"
import { alertText, floorsOf, type PriceAlert, priceAlert } from "../lib/price-alert"
import { axesOf, costText, same, sameText } from "../lib/product"
import { daysWindow, flashWindow, type Promo, promoSummary } from "../lib/promotions"
import { currencySymbol, type DeliveryMethod, money, moneyInput, readMoney } from "../lib/store"
import { useProductSheetContext } from "./context"
import { FieldProblem, Fold, OnlyLabel, PriceAlertNote, Section, useTyped } from "./parts"
import { SheetField, useFieldlessErrors } from "./sheet-form"

/**
 * Precio y ofertas de Sofi (prototipo `ficha/precio-card.tsx`): el precio, el mínimo, el costo y
 * el margen en vivo (solo con `costs.view`), lo que Sofi puede ofrecer, el precio por cantidad,
 * por mayor y las promociones con fecha de todo el producto, de un color o de una talla, y el
 * simulador. Lo que cobraría Sofi lo calcula el servidor (`POST /simular`, la misma cuenta de los
 * pedidos): aquí no se rehace.
 */

/** Un monto que se escribe en la ficha y se guarda solo: queda lo escrito mientras no se lea. */
export function Amount({
  cents,
  onChange,
  id,
  label,
  disabled,
  placeholder,
  className,
  invalid,
  describedBy,
  onBlur,
  allowZero,
}: {
  cents: number | null
  onChange: (cents: number | null) => void
  id?: string
  label?: string
  disabled?: boolean
  placeholder?: string
  className?: string
  allowZero?: boolean
  invalid?: boolean
  /** El error o la ayuda del campo (`FieldControl.describedBy`). */
  describedBy?: string
  onBlur?: () => void
}) {
  const { store } = useProductSheetContext()
  const [text, setText] = useTyped(
    cents,
    (v) => (v === null ? "" : moneyInput(v, store.currency)),
    (t) => (t.trim() ? readMoney(t, store.currency) : null),
  )
  return (
    <InputGroup className={cn("w-full", className)}>
      <InputGroupAddon className="text-muted-foreground">
        {currencySymbol(store.currency)}
      </InputGroupAddon>
      <InputGroupInput
        id={id}
        aria-label={label}
        aria-invalid={invalid || undefined}
        aria-describedby={describedBy}
        onBlur={onBlur}
        inputMode="decimal"
        disabled={disabled}
        placeholder={placeholder}
        className="tabular-nums"
        value={text}
        onChange={(e) => {
          const next = e.target.value.replace(/[^0-9.,]/g, "")
          setText(next)
          if (next.trim() === "") onChange(null)
          else {
            const value = readMoney(next, store.currency)
            if (value !== null && (value > 0 || (allowZero && value === 0))) onChange(value)
          }
        }}
      />
    </InputGroup>
  )
}

/** Un número entero que se escribe en la ficha. */
export function Count({
  value,
  onChange,
  label,
  disabled,
  className,
  min = 1,
  id,
  invalid,
  describedBy,
  onBlur,
}: {
  value: number | null
  onChange: (n: number | null) => void
  /** El nombre del control para el lector de pantalla (sin él, lo da la etiqueta del campo). */
  label?: string
  disabled?: boolean
  className?: string
  min?: number
  id?: string
  invalid?: boolean
  describedBy?: string
  onBlur?: () => void
}) {
  const [text, setText] = useTyped(
    value,
    (v) => (v === null ? "" : String(v)),
    (t) => (t ? Number(t) : null),
  )
  return (
    <Input
      id={id}
      aria-label={label}
      aria-invalid={invalid || undefined}
      aria-describedby={describedBy}
      onBlur={onBlur}
      inputMode="numeric"
      disabled={disabled}
      value={text}
      className={cn("h-8 w-16 text-center tabular-nums", className)}
      onChange={(e) => {
        const next = e.target.value.replace(/\D/g, "").slice(0, 5)
        setText(next)
        if (!next) onChange(null)
        else if (Number(next) >= min) onChange(Number(next))
      }}
    />
  )
}

/** Lo que el servidor cuenta de la barra del margen (`POST /simular` con una unidad). */
interface MarginNumbers {
  listUnitCents: number
  autoUnitCents: number
  reason: Simulation["reason"]
  floorUnitCents: number
  canCedeCents: number
  costCents: number | null
  floorGainCents: number | null
  /** El precio de hoy bajo el mínimo o bajo el costo (`priceAlert`, la misma cuenta de la ficha). */
  alert: PriceAlert | null
}

/**
 * La barra del margen: el costo, el mínimo y el precio, con lo que Sofi puede ceder (precio −
 * mínimo). La cuenta es del servidor (`POST /simular`, la misma regla de los pedidos): aquí solo se
 * dibuja. Dice el hecho, sin prometer: lo que se gana en el mínimo es antes del envío, y el peor
 * caso con el envío lo da «Probar cuánto cobraría Sofi».
 */
function MarginBar({ numbers, stale }: { numbers: MarginNumbers; stale: boolean }) {
  const { store, unitOne, draft, base } = useProductSheetContext()
  const fmt = (cents: number) => money(cents, store.currency)
  const cost = numbers.costCents ?? 0
  const list = numbers.autoUnitCents
  const min = numbers.floorUnitCents
  const negotiates = numbers.canCedeCents > 0
  const max = Math.max(list, cost, min) * 1.04 || 1
  const pc = (v: number) => `${Math.max(0, Math.min(100, (v / max) * 100))}%`
  const loss = numbers.floorGainCents !== null && numbers.floorGainCents < 0
  const gain = list - cost
  const pct = list ? Math.round((gain / list) * 100) : 0
  const listLabel = numbers.reason === "lista" ? "Precio" : "Precio de hoy"
  return (
    <div
      className={cn("flex flex-col gap-3", stale && "opacity-60")}
      aria-live="polite"
      aria-busy={stale || undefined}
    >
      <div className="relative h-3 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
        <span
          className="absolute inset-y-0 left-0 bg-foreground/18 motion-safe:transition-[width] motion-safe:duration-500"
          style={{ width: pc(Math.min(cost, list)) }}
        />
        {!loss ? (
          <span
            className="absolute inset-y-0 bg-success/70 motion-safe:transition-[left,width] motion-safe:duration-500"
            style={{ left: pc(cost), width: `calc(${pc(min)} - ${pc(cost)})` }}
          />
        ) : (
          <span
            className="absolute inset-y-0 bg-destructive/60 motion-safe:transition-[left,width] motion-safe:duration-500"
            style={{ left: pc(min), width: `calc(${pc(cost)} - ${pc(min)})` }}
          />
        )}
        {negotiates ? (
          <span
            className="rayas absolute inset-y-0 motion-safe:transition-[left,width] motion-safe:duration-500"
            style={{ left: pc(min), width: `calc(${pc(list)} - ${pc(min)})` }}
          />
        ) : null}
      </div>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-foreground/20" aria-hidden />
          Costo <b className="font-semibold text-foreground tabular-nums">{fmt(cost)}</b>
        </span>
        {negotiates ? (
          <span className="inline-flex items-center gap-1.5">
            <span className="rayas size-2.5 rounded-sm" aria-hidden />
            Sofi puede ceder{" "}
            <b className="font-semibold text-foreground tabular-nums">
              {fmt(numbers.canCedeCents)}
            </b>
          </span>
        ) : null}
        <span className="ml-auto inline-flex items-center gap-1.5">
          {listLabel} <b className="font-semibold text-foreground tabular-nums">{fmt(list)}</b>
        </span>
      </div>
      <p className="text-sm">
        {numbers.alert?.kind === "costo" ? (
          <span className="inline-flex items-start gap-1.5 text-destructive">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            {alertText(numbers.alert, store.currency, `El ${listLabel.toLowerCase()} queda`)}
          </span>
        ) : loss ? (
          <span className="inline-flex items-start gap-1.5 text-destructive">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            El mínimo está {fmt(cost - min)} por debajo del costo: si Sofi baja hasta ahí, vende a
            pérdida.
          </span>
        ) : (
          <>
            Ganas <b className="tabular-nums">{fmt(gain)}</b> por {unitOne} a{" "}
            {numbers.reason === "lista" ? "precio de lista" : "precio de hoy"} ({pct} %).{" "}
            {numbers.alert ? (
              // Una promoción o un precio por cantidad bajo el mínimo: vale así, solo se avisa.
              <span className="text-warning">
                {alertText(numbers.alert, store.currency, `El ${listLabel.toLowerCase()} queda`)}
              </span>
            ) : negotiates && numbers.floorGainCents !== null ? (
              <span className="text-muted-foreground">
                En el mínimo ganas {fmt(numbers.floorGainCents)}, sin contar el envío
                {draft.offers.delivery ? " que Sofi puede poner" : ""}. Con el envío, mira «Probar
                cuánto cobraría Sofi».
              </span>
            ) : !negotiates ? (
              <span className="text-muted-foreground">
                {base.status?.kind === "clearance"
                  ? "En liquidación el precio es el final."
                  : base.minPriceCents === null
                    ? "Sin mínimo, Sofi no negocia."
                    : "Está en el mínimo: Sofi no rebaja más."}
              </span>
            ) : null}
          </>
        )}
      </p>
      {stale ? (
        <p className="text-xs text-muted-foreground">Se pone al día al guardarse el precio.</p>
      ) : null}
    </div>
  )
}

function Stepper({
  value,
  onChange,
  label,
}: {
  value: number
  onChange: (n: number) => void
  label: string
}) {
  return (
    <fieldset
      className="m-0 inline-flex h-9 min-w-0 items-center rounded-full border border-input-border bg-input/50 p-0"
      aria-label={label}
    >
      <Button
        variant="ghost"
        size="icon-sm"
        className="rounded-full"
        aria-label="Menos"
        disabled={value <= 1}
        onClick={() => onChange(Math.max(1, value - 1))}
      >
        <Minus aria-hidden />
      </Button>
      <span className="w-7 text-center text-sm font-semibold tabular-nums" aria-live="polite">
        {value}
      </span>
      <Button
        variant="ghost"
        size="icon-sm"
        className="rounded-full"
        aria-label="Más"
        disabled={value >= 1000}
        onClick={() => onChange(Math.min(1000, value + 1))}
      >
        <Plus aria-hidden />
      </Button>
    </fieldset>
  )
}

/** «Hoy» de la tienda, en su zona horaria (ADR 0222). */
export function todayIn(timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date())
}

const shortDate = (iso: string) => {
  const [, m, d] = iso.split("-")
  const months = [
    "ene",
    "feb",
    "mar",
    "abr",
    "may",
    "jun",
    "jul",
    "ago",
    "set",
    "oct",
    "nov",
    "dic",
  ]
  return `${Number(d)} ${months[Number(m) - 1] ?? ""}`
}

interface Simulation {
  variantName: string
  quantity: number
  listUnitCents: number
  autoUnitCents: number
  reason: "lista" | "promocion" | "cantidad" | "mayor" | "combo"
  promotion: string | null
  floorUnitCents: number
  negotiable: boolean
  deliveryName: string | null
  deliveryListCents: number
  lowest: {
    subtotalCents: number
    deliveryCents: number
    deliveryFreeByPolicy: boolean
    totalCents: number
    discountCents: number
    giftCents: number
    marginUsedCents: number
  } | null
  problems: Record<string, string> | null
  costCents: number | null
  gainCents: number | null
  alert: PriceAlert | null
}

const REASONS: Record<Simulation["reason"], string> = {
  lista: "precio de lista",
  promocion: "promoción",
  cantidad: "precio por cantidad",
  mayor: "por mayor",
  combo: "combo",
}

/** Las promociones de este producto, desde la lista de la tienda (D8): se miran aquí y se crean allá. */
function useProductPromotions() {
  const { store, sheet } = useProductSheetContext()
  const list = useQuery({
    queryKey: ["promociones", store.id],
    queryFn: async () =>
      (await api<{ promotions: Promo[] }>(`/api/stores/${store.id}/promotions`)).promotions,
  })
  return (list.data ?? []).filter((p) => p.items.some((i) => i.productId === sheet.id))
}

/**
 * «Promociones con fecha» de la ficha: solo se ven. Crear una, alargarla o terminarla se hace en
 * Promociones, donde un producto está en una sola por vez; «Poner en promoción» abre esa pantalla
 * con este producto ya elegido (decisión D8).
 */
function ProductPromotions() {
  const { store, sheet } = useProductSheetContext()
  const mine = useProductPromotions().filter((p) => p.state !== "ended")
  const canEdit = store.permissions.includes("settings")
  return (
    <>
      <span className="mt-2 text-sm font-semibold">Promociones con fecha</span>
      <div className="flex flex-col divide-y rounded-xl border">
        {mine.length === 0 ? (
          <p className="px-3 py-3 text-sm text-muted-foreground">
            Ninguna. Una promoción baja el precio solo entre sus fechas.
          </p>
        ) : null}
        {mine.map((promo) => {
          const item = promo.items.find((i) => i.productId === sheet.id)
          return (
            <div key={promo.id} className="flex flex-wrap items-center gap-2 px-3 py-2.5 text-sm">
              <Link
                to={`/s/${store.id}/promotions?id=${promo.id}`}
                className="font-medium hover:underline"
              >
                {promo.name}
              </Link>
              <Badge variant={promo.state === "active" ? "success" : "outline"}>
                {promo.flash ? "Relámpago" : promo.state === "active" ? "Activa" : "Programada"}
              </Badge>
              <span className="text-muted-foreground">
                {promoSummary(promo, store.currency)}
                {item?.optionValue ? ` · solo ${item.optionValue}` : ""} ·{" "}
                {promo.flash
                  ? flashWindow(promo, store.timeZone, Date.now())
                  : daysWindow(promo, store.timeZone)}
              </span>
            </div>
          )
        })}
      </div>
      {canEdit ? (
        <Link
          to={`/s/${store.id}/promotions?product=${sheet.id}`}
          className="inline-flex min-h-9 w-fit items-center gap-1.5 rounded-md px-2 text-sm font-medium text-primary hover:underline"
        >
          <Plus aria-hidden className="size-4" />
          Poner en promoción
        </Link>
      ) : null}
    </>
  )
}

/** «Probar cuánto cobraría Sofi»: lo calcula el servidor con la misma regla de los pedidos. */
function Simulator() {
  const { sheet, store, costs, unit, unitOne, draft, industry } = useProductSheetContext()
  const [quantity, setQuantity] = useState(1)
  const axes = axesOf(sheet)
  const rowValues = axes.rows === null ? [] : (sheet.options[axes.rows]?.values ?? [])
  const columnValues = axes.columns === null ? [] : (sheet.options[axes.columns]?.values ?? [])
  const [row, setRow] = useState(rowValues[0] ?? "")
  const [column, setColumn] = useState(columnValues[Math.floor(columnValues.length / 2)] ?? "")
  const [delivery, setDelivery] = useState("")
  const [zone, setZone] = useState("")
  const lists = useQuery({
    queryKey: ["pagos-y-entregas", store.id],
    queryFn: () =>
      api<{ deliveries: DeliveryMethod[] }>(`/api/stores/${store.id}/payments-and-delivery`),
  })
  const deliveries = (lists.data?.deliveries ?? []).filter(
    (d) => d.isActive && d.cost !== "negotiated",
  )
  const method = deliveries.find((d) => d.id === delivery)
  const variant = sheet.variants.find(
    (v) =>
      (axes.rows === null || sameText(v.optionValues[axes.rows] ?? "", row)) &&
      (axes.columns === null || sameText(v.optionValues[axes.columns] ?? "", column)),
  )
  const body = {
    ...(variant ? { variantId: variant.id } : {}),
    quantity,
    ...(method ? { deliveryMethodId: method.id } : {}),
    ...(method?.cost === "by_zone" ? { zone: zone || method.zones[0]?.name || null } : {}),
  }
  const sim = useQuery({
    queryKey: ["simular", store.id, sheet.id, sheet.updatedAt, body],
    queryFn: () =>
      api<Simulation>(`/api/stores/${store.id}/products/${sheet.id}/simulate`, {
        method: "POST",
        body,
      }),
    enabled: sheet.variants.length > 0,
    placeholderData: (previous) => previous,
  })
  const s = sim.data
  const fmt = (cents: number) => money(cents, store.currency)
  const rowLabel = draft.grid?.rowName ?? industry?.rowLabel ?? "Color"
  const columnLabel = draft.grid?.columnName ?? industry?.columnLabel ?? "Talla"
  return (
    <Fold
      id="simulador"
      title="Probar cuánto cobraría Sofi"
      summary={
        s?.lowest
          ? `${quantity} ${quantity === 1 ? unitOne : unit}${s.deliveryName ? ` · ${s.deliveryName}` : ""}: cobra desde ${fmt(s.lowest.totalCents)}`
          : "Elige cuántos y la entrega"
      }
    >
      <div className="flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1.5 text-sm font-medium">
          Cantidad
          <Stepper label="Cantidad" value={quantity} onChange={setQuantity} />
        </div>
        <div className="flex min-w-44 flex-1 flex-col gap-1.5 text-sm font-medium">
          Entrega
          <Select
            items={{
              "": "Sin envío",
              ...Object.fromEntries(deliveries.map((d) => [d.id, d.name])),
            }}
            value={delivery}
            onValueChange={(v) => {
              setDelivery(String(v ?? ""))
              setZone("")
            }}
          >
            <SelectTrigger className="w-full" aria-label="Entrega">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="">Sin envío</SelectItem>
              {deliveries.map((d) => (
                <SelectItem key={d.id} value={d.id}>
                  {d.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {method?.cost === "by_zone" && method.zones.length ? (
          <div className="flex min-w-36 flex-col gap-1.5 text-sm font-medium">
            Zona
            <Select
              items={Object.fromEntries(
                method.zones.map((z) => [z.name, `${z.name} · ${fmt(z.priceCents)}`]),
              )}
              value={zone || method.zones[0]!.name}
              onValueChange={(v) => setZone(String(v ?? ""))}
            >
              <SelectTrigger className="w-full" aria-label="Zona">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {method.zones.map((z) => (
                  <SelectItem key={z.name} value={z.name}>
                    {z.name} · {fmt(z.priceCents)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
        {rowValues.length > 1 ? (
          <div className="flex flex-col gap-1.5 text-sm font-medium">
            {rowLabel}
            <Select
              items={Object.fromEntries(rowValues.map((v) => [v, v]))}
              value={row}
              onValueChange={(v) => setRow(String(v ?? ""))}
            >
              <SelectTrigger className="w-32" aria-label={rowLabel}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {rowValues.map((v) => (
                  <SelectItem key={v} value={v}>
                    {v}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
        {columnValues.length > 1 ? (
          <div className="flex flex-col gap-1.5 text-sm font-medium">
            {columnLabel}
            <Select
              items={Object.fromEntries(columnValues.map((v) => [v, v]))}
              value={column}
              onValueChange={(v) => setColumn(String(v ?? ""))}
            >
              <SelectTrigger className="w-24" aria-label={columnLabel}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {columnValues.map((v) => (
                  <SelectItem key={v} value={v}>
                    {v}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        ) : null}
      </div>
      {sim.isError ? (
        <p role="alert" className="text-sm text-destructive">
          {sim.error.message}
        </p>
      ) : null}
      {s ? (
        <dl
          className={cn(
            "grid grid-cols-[1fr_auto] gap-x-4 gap-y-1.5 rounded-xl bg-surface-muted p-3 text-sm",
            sim.isFetching && "opacity-70",
          )}
          aria-live="polite"
        >
          <dt className="text-muted-foreground">
            Precio sin negociar (
            {s.reason === "promocion" && s.promotion
              ? `promoción «${s.promotion}»`
              : REASONS[s.reason]}
            )
          </dt>
          <dd className="text-right tabular-nums">{fmt(s.autoUnitCents * s.quantity)}</dd>
          {s.deliveryName ? (
            <>
              <dt className="text-muted-foreground">Envío: {s.deliveryName}</dt>
              <dd className="text-right tabular-nums">
                {s.lowest?.deliveryFreeByPolicy ? "Gratis" : fmt(s.deliveryListCents)}
              </dd>
            </>
          ) : null}
          {s.lowest && s.lowest.marginUsedCents > 0 ? (
            <>
              <dt className="text-muted-foreground">Lo más que puede ceder, del margen</dt>
              <dd className="text-right tabular-nums">−{fmt(s.lowest.marginUsedCents)}</dd>
            </>
          ) : null}
          <dt className="font-semibold">Lo menos que cobra Sofi</dt>
          <dd className="text-right font-semibold tabular-nums">
            {s.lowest ? fmt(s.lowest.totalCents) : "—"}
          </dd>
          {costs && s.gainCents !== null ? (
            <>
              <dt className="text-muted-foreground">Ganas, en el peor caso</dt>
              <dd
                className={cn(
                  "text-right font-medium tabular-nums",
                  s.gainCents < 0 ? "text-destructive" : "text-success",
                )}
              >
                {fmt(s.gainCents)}
              </dd>
            </>
          ) : null}
          {s.alert ? (
            <dd className="col-span-2">
              <PriceAlertNote alert={s.alert} subject="El precio sin negociar queda" />
            </dd>
          ) : !s.negotiable ? (
            <dd className="col-span-2 text-xs text-muted-foreground">
              A este precio Sofi no cede nada más.
            </dd>
          ) : null}
          {s.problems ? (
            <dd className="col-span-2 text-xs text-destructive">{Object.values(s.problems)[0]}</dd>
          ) : null}
        </dl>
      ) : sim.isPending && sheet.variants.length ? (
        <p className="text-sm text-muted-foreground">Calculando…</p>
      ) : null}
      <p className="text-xs text-muted-foreground">
        Con lo guardado de la ficha. Lo que cambies se ve aquí al guardarse.
      </p>
    </Fold>
  )
}

/** Un campo en medio de una fila (no ocupa todo el ancho): su error sale bajo la fila, en la tarjeta. */
const INLINE = "w-auto *:w-auto"
/** Un dato de «Lo que Sofi puede ofrecer»: su nombre a la izquierda y su control a la derecha. */
const OFFER_ROW =
  "min-h-10 flex-row flex-wrap items-center justify-between gap-x-3 gap-y-1 text-sm *:w-auto [&>[data-slot=field-error]]:basis-full"

export function PriceCard() {
  const { draft, base, sheet, store, edit, costs, change, unit, industry, openMovement } =
    useProductSheetContext()
  const errors = useFieldlessErrors()
  const listId = useId()
  const today = todayIn(store.timeZone)
  const fmt = (cents: number) => money(cents, store.currency)
  const active = useProductPromotions().filter((p) => p.state === "active").length
  const tiers = draft.quantityPrices.length + (draft.wholesale ? 1 : 0)
  // El costo sale del kardex (lienzo del kardex): se lee aquí y se corrige con un movimiento.
  const cost = costs ? sheet.costCents : null
  const costShown = costs ? costText(sheet.cost, fmt) : null
  const rowLabel = draft.grid?.rowName ?? industry?.rowLabel ?? "Color"
  const columnLabel = draft.grid?.columnName ?? industry?.columnLabel ?? "Talla"
  const settled = draft.status?.kind === "clearance"
  // Lo que la tienda pone bajo el mínimo o bajo el costo vale: solo se avisa en su fila.
  const floors = floorsOf(draft, sheet, costs)
  // La barra del margen: la cuenta del servidor con una unidad, al día con lo guardado.
  const margin = useQuery({
    queryKey: ["simular", store.id, sheet.id, sheet.updatedAt, "margen"],
    queryFn: () =>
      api<MarginNumbers>(`/api/stores/${store.id}/products/${sheet.id}/simulate`, {
        method: "POST",
        body: { quantity: 1 },
      }),
    enabled: costs && cost !== null && sheet.variants.length > 0,
    placeholderData: (previous) => previous,
  })
  return (
    <Section
      id="precio"
      title="Precio y ofertas de Sofi"
      summary={`${fmt(draft.listPriceCents)}${draft.minPriceCents !== null ? ` · baja hasta ${fmt(draft.minPriceCents)}` : " · no negocia"}`}
      contains={["campo-minimo", "ofertas", "promos", "simulador"]}
      note="Esto lo lee tu clienta y lo usa Sofi."
    >
      <div className="@container/precio">
        <div
          className={cn("grid gap-3", costs ? "grid-cols-2 @md/precio:grid-cols-3" : "grid-cols-2")}
        >
          <SheetField name="listPriceCents" label="Precio" id={listId} className="gap-1.5">
            {(control, set) => (
              <Amount
                id={control.id}
                cents={draft.listPriceCents}
                disabled={!edit}
                invalid={control.invalid}
                describedBy={control.describedBy}
                onBlur={control.onBlur}
                onChange={(v) => v !== null && set(v, "Cambiaste el precio", { group: "precio" })}
              />
            )}
          </SheetField>
          <div className="flex flex-col gap-1.5">
            <SheetField
              name="minPriceCents"
              id="campo-minimo"
              className="gap-1.5"
              label={
                <span className="flex flex-wrap items-baseline gap-x-2">
                  Mínimo
                  <OnlyLabel>No sale en tu tienda</OnlyLabel>
                </span>
              }
            >
              {(control, set) => (
                <Amount
                  id={control.id}
                  cents={settled ? draft.listPriceCents : draft.minPriceCents}
                  placeholder="No negocia"
                  disabled={!edit || settled}
                  invalid={control.invalid}
                  describedBy={control.describedBy}
                  onBlur={control.onBlur}
                  onChange={(v) => set(v, "Cambiaste el mínimo", { group: "minimo" })}
                />
              )}
            </SheetField>
            {settled ? (
              <p className="text-xs text-muted-foreground">En liquidación el precio es el final.</p>
            ) : null}
          </div>
          {costs ? (
            <div className="col-span-2 flex flex-col gap-1.5 @md/precio:col-span-1">
              <span className="flex flex-wrap items-baseline gap-x-2 text-sm font-medium">
                Costo
                <OnlyLabel>Solo tú</OnlyLabel>
              </span>
              <span className="flex min-h-9 items-center text-sm tabular-nums">
                {costShown ?? <span className="text-muted-foreground">Sin costo</span>}
              </span>
              <p className="text-xs text-muted-foreground">
                {costShown
                  ? "Promedio de tus compras, del kardex."
                  : "Llega con una compra; sin él no hay margen."}
                {edit && sheet.variants.some((v) => v.stock > 0) ? (
                  <>
                    {" "}
                    <Button
                      type="button"
                      variant="link"
                      className="h-auto p-0 text-xs"
                      onClick={() => openMovement(costShown ? "cost_correction" : "entry")}
                    >
                      {costShown ? "Corregir costo" : "Ponerlo"}
                    </Button>
                  </>
                ) : null}
              </p>
            </div>
          ) : null}
        </div>
      </div>

      {costs && cost !== null && margin.data ? (
        <MarginBar
          numbers={margin.data}
          stale={
            draft.listPriceCents !== base.listPriceCents ||
            draft.minPriceCents !== base.minPriceCents ||
            !same(draft.status, base.status)
          }
        />
      ) : null}

      <div id="ofertas" className="@container/ofertas flex scroll-mt-24 flex-col gap-1 rounded-xl">
        <span className="text-sm font-semibold">Lo que Sofi puede ofrecer</span>
        <span className="text-sm text-muted-foreground">
          Una sola vez por conversación, del mismo margen y si paga a una hora exacta.
        </span>
        <div className="mt-2 grid gap-x-6 gap-y-1 @md/ofertas:grid-cols-2">
          {(
            [
              ["delivery", "Envío gratis"],
              ["discount", "Unos soles de menos"],
              ["secondUnit", "Precio en la 2.ª unidad"],
            ] as const
          ).map(([key, label]) => (
            <SheetField
              key={key}
              name={`offers.${key}`}
              id={`oferta-${key}`}
              label={label}
              className={OFFER_ROW}
            >
              {(control, set) => (
                <Switch
                  id={control.id}
                  checked={draft.offers[key]}
                  disabled={!edit}
                  onCheckedChange={(on) => set(on, `${label}: ${on ? "sí" : "no"}`)}
                />
              )}
            </SheetField>
          ))}
          <SheetField name="offers.gift" id="oferta-regalo" label="Un regalo" className={OFFER_ROW}>
            {(control, set) => (
              <Input
                {...control.props}
                value={draft.offers.gift ?? ""}
                disabled={!edit}
                maxLength={80}
                placeholder="Ej.: medias"
                className="h-8 w-40"
                onChange={(e) =>
                  set(e.target.value || null, "Cambiaste el regalo", { group: "regalo" })
                }
              />
            )}
          </SheetField>
        </div>
        <FieldProblem message={errors.offers} />
      </div>

      <Fold
        id="promos"
        title="Precio por cantidad y promociones"
        summary={`${tiers} por cantidad · ${active} ${active === 1 ? "promoción activa" : "promociones activas"}`}
      >
        <div className="flex flex-col divide-y rounded-xl border">
          {draft.quantityPrices.length === 0 && !draft.wholesale ? (
            <p className="px-3 py-3 text-sm text-muted-foreground">
              Ninguno. Quien lleva más puede pagar menos por {unit}.
            </p>
          ) : null}
          {draft.quantityPrices.map((tier, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: el orden es su identidad
            <div key={i} className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
              <span className="w-24 text-muted-foreground">Desde</span>
              <SheetField
                name={`quantityPrices[${i}].minQuantity`}
                label="Desde cuántos"
                hideLabel
                className={INLINE}
              >
                {(control, set) => (
                  <Count
                    id={control.id}
                    value={tier.minQuantity}
                    min={2}
                    disabled={!edit}
                    invalid={control.invalid}
                    describedBy={control.describedBy}
                    onBlur={control.onBlur}
                    onChange={(n) =>
                      n !== null &&
                      set(n, "Cambiaste un precio por cantidad", { group: `tier-d-${i}` })
                    }
                  />
                )}
              </SheetField>
              <span className="text-muted-foreground">a</span>
              <SheetField
                name={`quantityPrices[${i}].unitPriceCents`}
                label="Precio por cantidad"
                hideLabel
                className={INLINE}
              >
                {(control, set) => (
                  <Amount
                    className="w-28"
                    id={control.id}
                    cents={tier.unitPriceCents}
                    disabled={!edit}
                    invalid={control.invalid}
                    describedBy={control.describedBy}
                    onBlur={control.onBlur}
                    onChange={(v) =>
                      v !== null &&
                      set(v, "Cambiaste un precio por cantidad", { group: `tier-p-${i}` })
                    }
                  />
                )}
              </SheetField>
              <span className="ml-auto text-xs text-muted-foreground">c/u</span>
              {edit ? (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Quitar este precio por cantidad"
                  onClick={() =>
                    change("Quitaste un precio por cantidad", (d) => d.quantityPrices.splice(i, 1))
                  }
                >
                  <Trash2 aria-hidden />
                </Button>
              ) : null}
              <PriceAlertNote
                className="basis-full"
                alert={priceAlert(tier.unitPriceCents, floors)}
              />
            </div>
          ))}
          {draft.wholesale ? (
            <div className="flex flex-wrap items-center gap-2 px-3 py-2 text-sm">
              <span className="w-24 text-muted-foreground">Por mayor</span>
              <SheetField
                name="wholesale.minQuantity"
                label="Por mayor desde"
                hideLabel
                className={INLINE}
              >
                {(control, set) => (
                  <Count
                    id={control.id}
                    value={draft.wholesale!.minQuantity}
                    min={2}
                    disabled={!edit}
                    invalid={control.invalid}
                    describedBy={control.describedBy}
                    onBlur={control.onBlur}
                    onChange={(n) =>
                      n !== null && set(n, "Cambiaste el por mayor", { group: "mayor-d" })
                    }
                  />
                )}
              </SheetField>
              <span className="text-muted-foreground">a</span>
              <SheetField
                name="wholesale.unitPriceCents"
                label="Precio por mayor"
                hideLabel
                className={INLINE}
              >
                {(control, set) => (
                  <Amount
                    className="w-28"
                    id={control.id}
                    cents={draft.wholesale!.unitPriceCents}
                    disabled={!edit}
                    invalid={control.invalid}
                    describedBy={control.describedBy}
                    onBlur={control.onBlur}
                    onChange={(v) =>
                      v !== null && set(v, "Cambiaste el por mayor", { group: "mayor-p" })
                    }
                  />
                )}
              </SheetField>
              <span className="ml-auto text-xs text-muted-foreground">c/u, revendedoras</span>
              {edit ? (
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="Quitar el precio por mayor"
                  onClick={() =>
                    change("Quitaste el precio por mayor", (d) => (d.wholesale = null))
                  }
                >
                  <Trash2 aria-hidden />
                </Button>
              ) : null}
              <PriceAlertNote
                className="basis-full"
                alert={priceAlert(draft.wholesale.unitPriceCents, floors)}
              />
            </div>
          ) : null}
        </div>
        <FieldProblem
          message={
            errors.quantityPrices ??
            Object.entries(errors).find(([k]) => k.startsWith("quantityPrices."))?.[1] ??
            errors.wholesale ??
            Object.entries(errors).find(([k]) => k.startsWith("wholesale."))?.[1]
          }
        />
        {edit ? (
          <div className="flex flex-wrap gap-1">
            {draft.quantityPrices.length < 5 ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  change("Agregaste un precio por cantidad", (d) => {
                    const from = (d.quantityPrices.at(-1)?.minQuantity ?? 1) + 1
                    d.quantityPrices.push({
                      minQuantity: from,
                      unitPriceCents: Math.max(1, Math.round(d.listPriceCents * 0.9)),
                    })
                  })
                }
              >
                <Plus aria-hidden />
                Precio por cantidad
              </Button>
            ) : null}
            {!draft.wholesale ? (
              <Button
                variant="ghost"
                size="sm"
                onClick={() =>
                  change("Agregaste el precio por mayor", (d) => {
                    d.wholesale = {
                      minQuantity: 6,
                      unitPriceCents: Math.max(1, Math.round(d.listPriceCents * 0.8)),
                    }
                  })
                }
              >
                <Plus aria-hidden />
                Por mayor
              </Button>
            ) : null}
          </div>
        ) : null}

        <ProductPromotions />
      </Fold>

      <Simulator />
    </Section>
  )
}
