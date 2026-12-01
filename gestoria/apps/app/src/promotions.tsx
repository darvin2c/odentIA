import { Badge, Input, toast } from "@odentia/ui"
import { ConfirmDialog, EmptyState, ErrorState, LoadingState, ViewTabs } from "@odentia/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ChevronRight, Pencil, Plus, Square, Tags } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { api } from "./lib/api"
import {
  daysWindow,
  flashWindow,
  leftText,
  type Promo,
  type PromoState,
  promoSummary,
  serverClock,
  unitWord,
} from "./lib/promotions"
import { money } from "./lib/store"
import { Photo } from "./parts"
import { PromotionForm } from "./promotion-form"
import { PromotionMeta } from "./promotion-meta"
import { PromotionProfit, type PromotionProfitData } from "./promotion-profit"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * Promociones (lienzo «Crear productos y promociones», tableros 05 y 06): todas en una lista, con
 * lo que van vendiendo, y su detalle. Crear y cambiar es de quien puede cambiar los precios
 * (`settings`); Ventas ve la lista para saber qué ofrecer, sin montos. El contador de una relámpago
 * parte de la hora del servidor, no de la del celular (D14).
 */

const TITLES: Record<PromoState, string> = {
  active: "Activas",
  scheduled: "Programadas",
  ended: "Terminadas",
}
const queryOf = (storeId: string) => ["promociones", storeId] as const

type View =
  | { kind: "list" }
  | { kind: "new"; productId: string | null }
  | { kind: "detail"; id: string }
  | { kind: "edit"; id: string }

/** Desde la ficha de un producto («Poner en promoción») llega `?product=`; con `?id=`, abre una. */
function initialView(): View {
  const qs = new URLSearchParams(location.search)
  const product = qs.get("product")
  const id = qs.get("id")
  if (id) return { kind: "detail", id }
  if (product) return { kind: "new", productId: product }
  return { kind: "list" }
}

function usePromotions() {
  const { store } = useStoreContext()
  const received = useRef(Date.now())
  const list = useQuery({
    queryKey: queryOf(store.id),
    queryFn: async () => {
      const data = await api<{ promotions: Promo[] }>(`/api/stores/${store.id}/promotions`)
      received.current = Date.now()
      return data.promotions
    },
    refetchInterval: 30_000,
  })
  const serverNow = list.data?.[0]?.serverNow
  // La hora del servidor al leer, más lo que pasó desde entonces: nunca el reloj del celular solo.
  const clock = serverNow ? serverClock(serverNow, received.current) : () => Date.now()
  return { list, clock }
}

/** Una hora que corre sola cada medio minuto para decir «Quedan 2 h 14». */
function useTick() {
  const [, set] = useState(0)
  useEffect(() => {
    const timer = setInterval(() => set((n) => n + 1), 30_000)
    return () => clearInterval(timer)
  }, [])
}

function StateBadge({ promo, now }: { promo: Promo; now: number }) {
  const left = Date.parse(promo.endsAt) - now
  if (promo.state === "active" && promo.flash)
    return <Badge variant="warning">● Quedan {leftText(left)}</Badge>
  if (promo.state === "active") return <Badge variant="success">● Activa</Badge>
  if (promo.state === "scheduled") return <Badge variant="outline">Programada</Badge>
  return <Badge variant="secondary">Terminada</Badge>
}

/** Lo que va vendiendo, sin dinero: los pares contados al pedir (el dinero es de «Te quedó»). */
function sellingText(promo: Promo) {
  const unit = unitWord(promo.items[0]?.industry ?? null, true)
  if (promo.unitLimit !== null) return `${promo.unitsSold} de ${promo.unitLimit} ${unit}`
  if (promo.unitsSold === 0)
    return promo.state === "scheduled"
      ? "Aún no empieza"
      : promo.state === "ended"
        ? "sin ventas"
        : "Sin ventas todavía"
  return `${promo.unitsSold} ${unitWord(promo.items[0]?.industry ?? null, promo.unitsSold !== 1)}`
}

/** Lo que va vendiendo con dinero (Dueño y Administrador): pedidos o pares, lo vendido y lo que queda. */
function SellingCell({
  promo,
  profit,
  currency,
}: {
  promo: Promo
  profit: PromotionProfitData | undefined
  currency: string
}) {
  if (!profit || profit.sold.orders === 0)
    return <span className="text-sm">{sellingText(promo)}</span>
  const count =
    promo.unitLimit !== null
      ? sellingText(promo)
      : `${profit.sold.orders} ${profit.sold.orders === 1 ? "pedido" : "pedidos"}`
  const kept = profit.costs?.keptCents
  return (
    <span className="flex flex-col text-sm">
      <span>
        {count} · {money(profit.sold.cents, currency)}
      </span>
      {profit.costs ? (
        <span className="text-muted-foreground">
          {kept === null || kept === undefined
            ? "Sin costo: no se sabe"
            : kept < 0
              ? `Pierdes ${money(-kept, currency)}`
              : `Te quedan ${money(kept, currency)}`}
        </span>
      ) : null}
    </span>
  )
}

export function PromotionsPage() {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const [view, setView] = useState<View>(initialView)
  const [tab, setTab] = useState<PromoState>("active")
  const [search, setSearch] = useState("")
  const { list, clock } = usePromotions()
  useTick()
  const seesMoney = store.permissions.includes("reports.view")
  const profits = useQuery({
    queryKey: ["promotion-profits", store.id],
    queryFn: () =>
      api<{ promotions: PromotionProfitData[] }>(`/api/stores/${store.id}/promotions/profit`),
    enabled: seesMoney,
  })
  const profitOf = new Map((profits.data?.promotions ?? []).map((p) => [p.promotionId, p]))
  const canEdit = store.permissions.includes("settings")
  const rows = list.data ?? []
  const now = clock()
  const back = () => {
    if (location.search) history.replaceState(null, "", location.pathname)
    setView({ kind: "list" })
  }

  if ((view.kind === "new" || view.kind === "edit") && canEdit) {
    const editing = view.kind === "edit" ? (rows.find((p) => p.id === view.id) ?? null) : null
    if (view.kind === "edit" && !editing)
      return list.isPending ? <LoadingState message="Cargando promoción" /> : null
    return (
      <PromotionForm
        promo={editing}
        productId={view.kind === "new" ? view.productId : null}
        onClose={() => (editing ? setView({ kind: "detail", id: editing.id }) : back())}
        onSaved={(id, publish) => {
          if (location.search) history.replaceState(null, "", location.pathname)
          setView(
            publish ? { kind: "detail", id } : editing ? { kind: "detail", id } : { kind: "list" },
          )
        }}
      />
    )
  }

  if (view.kind === "detail" || view.kind === "edit") {
    const promo = rows.find((p) => p.id === (view as { id: string }).id)
    if (list.isPending) return <LoadingState message="Cargando promoción" />
    if (!promo)
      return (
        <>
          <StoreHeader title="Promociones" />
          <EmptyState
            icon={Tags}
            title="Esa promoción ya no está"
            actionLabel="Ver las promociones"
            onAction={back}
          />
        </>
      )
    return (
      <PromotionDetail
        promo={promo}
        now={now}
        canEdit={canEdit}
        onBack={back}
        onEdit={() => setView({ kind: "edit", id: promo.id })}
        onChanged={() => queryClient.invalidateQueries({ queryKey: queryOf(store.id) })}
      />
    )
  }

  const inTab = rows.filter((p) => p.state === tab)
  const shown = inTab.filter((p) => p.name.toLowerCase().includes(search.toLowerCase()))
  return (
    <>
      <StoreHeader
        title="Promociones"
        primary={
          canEdit
            ? {
                label: "Nueva promoción",
                icon: <Plus />,
                onClick: () => setView({ kind: "new", productId: null }),
              }
            : undefined
        }
      />
      <ViewTabs
        label="Qué promociones ver"
        value={tab}
        onValueChange={setTab}
        options={(Object.keys(TITLES) as PromoState[]).map((value) => ({
          value,
          label: TITLES[value],
          count: rows.filter((p) => p.state === value).length,
        }))}
      />
      {list.isPending ? (
        <LoadingState message="Cargando promociones" />
      ) : list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : (
        <>
          {rows.length > 10 ? (
            <Input
              placeholder="Buscar promoción"
              aria-label="Buscar promoción"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          ) : null}
          {shown.length ? (
            <div className="divide-y overflow-hidden rounded-xl border bg-card">
              <div className="hidden grid-cols-[3rem_2fr_1.5fr_1.4fr_1.2fr_1.4fr_1rem] gap-4 bg-muted/40 px-4 py-2 text-xs font-medium uppercase text-muted-foreground md:grid">
                <span />
                <span>Promoción</span>
                <span>Productos</span>
                <span>Cuándo</span>
                <span>Estado</span>
                <span>Va vendiendo</span>
                <span />
              </div>
              {shown.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => setView({ kind: "detail", id: p.id })}
                  className="grid w-full gap-2 px-4 py-3 text-left hover:bg-muted/40 focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30 md:grid-cols-[3rem_2fr_1.5fr_1.4fr_1.2fr_1.4fr_1rem] md:items-center md:gap-4"
                >
                  <Photo
                    storeId={store.id}
                    photoId={p.items[0]?.photoId ?? null}
                    alt=""
                    className="hidden size-12 rounded-md md:block"
                  />
                  <span className="flex flex-col">
                    <strong className="text-sm">{p.name}</strong>
                    <span className="text-sm text-muted-foreground">
                      {promoSummary(p, store.currency)}
                    </span>
                  </span>
                  <span className="text-sm">
                    {p.items[0]?.name ?? "Sin productos"}
                    {p.items.length > 1 ? ` y ${p.items.length - 1} más` : ""}
                  </span>
                  <span className="text-sm">
                    {p.flash ? flashWindow(p, store.timeZone, now) : daysWindow(p, store.timeZone)}
                  </span>
                  <span>
                    <StateBadge promo={p} now={now} />
                  </span>
                  <SellingCell promo={p} profit={profitOf.get(p.id)} currency={store.currency} />
                  <ChevronRight
                    aria-hidden
                    className="hidden size-4 text-muted-foreground md:block"
                  />
                </button>
              ))}
            </div>
          ) : (
            <EmptyState
              icon={Tags}
              title={`Sin promociones ${TITLES[tab].toLowerCase()}`}
              description={
                tab === "active" && canEdit
                  ? "Crea una para bajar el precio de varios productos a la vez."
                  : undefined
              }
            />
          )}
          <p className="text-sm text-muted-foreground">
            Puede haber varias a la vez, también varias relámpago. Cada producto está en una sola
            por vez.
            {canEdit
              ? " Ventas ve esta lista para saber qué ofrecer, sin los montos ni lo que queda."
              : " Crear y cambiar una promoción es del Dueño y del Administrador, como los precios."}
          </p>
        </>
      )}
    </>
  )
}

function PromotionDetail({
  promo,
  now,
  canEdit,
  onBack,
  onEdit,
  onChanged,
}: {
  promo: Promo
  now: number
  canEdit: boolean
  onBack: () => void
  onEdit: () => void
  onChanged: () => Promise<unknown>
}) {
  const { store } = useStoreContext()
  const [ending, setEnding] = useState(false)
  const end = useMutation({
    mutationFn: () =>
      api<{ removed: boolean }>(`/api/stores/${store.id}/promotions/${promo.id}/end`, {
        method: "POST",
      }),
    onSuccess: async (result) => {
      await onChanged()
      toast.success(
        result.removed ? "Se quitó la promoción." : "Terminó: los productos vuelven a su precio.",
      )
      setEnding(false)
      if (result.removed) onBack()
    },
    onError: (e) => toast.error(e instanceof Error ? e.message : "No se pudo terminar."),
  })
  const live = promo.state !== "ended"
  /** «día 3 de 7» mientras corre una promoción de varios días. */
  const totalDays = Math.round((Date.parse(promo.endsAt) - Date.parse(promo.startsAt)) / 86_400_000)
  const dayCount =
    promo.state === "active" && !promo.flash && totalDays > 1
      ? `día ${Math.min(totalDays, Math.floor((now - Date.parse(promo.startsAt)) / 86_400_000) + 1)} de ${totalDays}`
      : null
  const unit = unitWord(promo.items[0]?.industry ?? null, true)
  return (
    <>
      <StoreHeader
        title={promo.name}
        subtitle={
          <span className="flex flex-wrap items-center gap-2">
            <StateBadge promo={promo} now={now} />
            <span>
              {promo.flash
                ? flashWindow(promo, store.timeZone, now)
                : daysWindow(promo, store.timeZone)}
              {dayCount ? ` · ${dayCount}` : ""}
            </span>
          </span>
        }
        primary={
          canEdit && live ? { label: "Cambiar", icon: <Pencil />, onClick: onEdit } : undefined
        }
        secondary={
          canEdit && live
            ? {
                label: promo.state === "scheduled" ? "Quitar" : "Terminar ahora",
                icon: <Square />,
                onClick: () => setEnding(true),
              }
            : { label: "Volver", icon: <ChevronRight className="rotate-180" />, onClick: onBack }
        }
      />
      <button
        type="button"
        onClick={onBack}
        className="-mt-3 inline-flex w-fit items-center text-sm text-primary hover:underline max-sm:min-h-11"
      >
        ← Promociones
      </button>

      {/* Lo que dejó y su publicación en Meta las arman otras partes del lienzo (tableros 05 y 07). */}
      <PromotionProfit promotionId={promo.id} industry={promo.items[0]?.industry ?? null} />
      <section className="grid gap-5 rounded-xl border bg-card p-5 md:grid-cols-2">
        <div className="flex flex-col gap-1 text-sm">
          <h2 className="text-base font-semibold">La promoción</h2>
          <p>{promoSummary(promo, store.currency)}</p>
          {promo.flash ? (
            <>
              <p className="text-muted-foreground">
                {promo.unitLimit === null
                  ? "Sin tope de unidades."
                  : promo.state === "ended"
                    ? `Se pidieron ${promo.unitsSold} de ${promo.unitLimit} ${unit} a este precio.`
                    : `Quedan ${promo.remaining} de ${promo.unitLimit} ${unit} a este precio.`}
              </p>
              <p className="text-muted-foreground">
                La clienta tiene{" "}
                {promo.payMinutes === 60 ? "1 hora" : `${promo.payMinutes} minutos`} para pagar
                después de pedir; sus {unit} quedan separados a ese precio.
              </p>
            </>
          ) : null}
          <p className="text-muted-foreground">
            {promo.unitsSold > 0 && promo.unitLimit === null
              ? `Pedidos: ${sellingText(promo)}. «Te quedó» cuenta solo los pagados.`
              : promo.state === "ended"
                ? `Vendió: ${sellingText(promo)}.`
                : `Va vendiendo: ${sellingText(promo)}.`}
          </p>
        </div>
        <div className="flex flex-col gap-2 text-sm">
          <h2 className="text-base font-semibold">Productos</h2>
          <ul className="flex flex-col gap-2">
            {promo.items.map((i) => (
              <li key={i.productId} className="flex items-center gap-3">
                <Photo
                  storeId={store.id}
                  photoId={i.photoId}
                  alt=""
                  className="size-9 rounded-md"
                />
                <span>
                  {i.name}
                  {i.optionValue ? (
                    <span className="text-muted-foreground"> · solo {i.optionValue}</span>
                  ) : null}
                </span>
              </li>
            ))}
            {promo.items.length === 0 ? (
              <li className="text-muted-foreground">Sin productos: pasaron a otra promoción.</li>
            ) : null}
          </ul>
        </div>
      </section>

      {canEdit ? <PromotionMeta promotionId={promo.id} /> : null}

      <ConfirmDialog
        open={ending}
        title={
          promo.state === "scheduled"
            ? "¿Quitar esta promoción?"
            : "¿Terminar esta promoción ahora?"
        }
        description={
          promo.state === "scheduled"
            ? "Todavía no empezó: se quita y sus productos siguen a su precio de siempre."
            : "Sus productos vuelven a su precio de siempre desde este momento. Los pedidos ya hechos conservan el suyo."
        }
        confirmLabel={promo.state === "scheduled" ? "Quitarla" : "Terminar ahora"}
        pending={end.isPending}
        onConfirm={() => end.mutate()}
        onClose={() => setEnding(false)}
      />
    </>
  )
}
