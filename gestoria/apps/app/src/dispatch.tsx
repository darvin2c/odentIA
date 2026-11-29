import {
  Badge,
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  Tabs,
  TabsList,
  TabsTrigger,
} from "@odentia/ui"
import {
  EmptyState,
  ErrorState,
  FILTER_TONE_COLORS,
  FilterBar,
  type FilterDef,
  FilterStrip,
  formatDayShort,
  LoadingState,
  PageNotice,
  PersonAvatar,
  type ScheduleDayLoad,
  ScheduleDayStrip,
  ScheduleDropProvider,
  type ScheduleDropTarget,
  ScheduleSnapPager,
  ScheduleStepArrow,
  TaskCard,
  useIconSidebarWhileMounted,
  useListSearch,
  useMediaQuery,
  useScheduleDraggable,
  useScheduleDropTarget,
  useSideDock,
} from "@odentia/ui-patterns"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { useNavigate, useSearch } from "@tanstack/react-router"
import {
  Banknote,
  CalendarCheck,
  CalendarClock,
  Check,
  MapPin,
  MoreHorizontal,
  Package,
  Repeat2,
  Truck,
  UserRound,
  X,
} from "lucide-react"
import { lazy, Suspense, type ReactNode, useId, useMemo, useState } from "react"
import { ReceiveCashDrawer } from "./cash"
import { api } from "./lib/api"
import type { CashBox } from "./lib/cash"
import {
  addDays,
  type BoardCourier,
  boardCharge,
  boardSlots,
  courierGroups,
  type Delivery,
  DISPATCH_KEY,
  type DispatchBoard,
  dayTitle,
  dispatchSearch,
  FILTER_KEYS,
  followLine,
  itemLine,
  mondayOf,
  needsSomeone,
  pickupLine,
  placeOf,
  type Slot,
  slotKeyOf,
  slotSections,
  weekOf,
  weekRange,
  whereText,
} from "./lib/dispatch"
import { longDay } from "./lib/home"
import { taskOf } from "./lib/my-turn"
import { type OrderStep, PATH, STEP } from "./lib/order-steps"
import { CHARGE_LABELS, dayName, facetOptions, REP_LABELS, storeToday } from "./lib/orders"
import { money } from "./lib/store"
import { destinationText, extraOf, useOrderDrawer, useOrderDrawerBeside } from "./order/drawer"
import { ChargeText, Photo, StepBadge } from "./parts"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * Despachos, hecho para el dedo (lienzo de Despachos): qué sale cada día, en qué etapa va y quién
 * lo lleva, para Rosa con el celular en una mano.
 *
 * - La semana y el día se deslizan (`ScheduleSnapPager`); al lado siempre están las flechas, «Hoy»
 *   y tocar el día (decisión 7). En escritorio, además, «La semana» entera (decisión 19).
 * - El día va «Por franja» (para empacar) o «Por repartidor» (para entregar y cerrar), con la tira
 *   de etapas arriba (decisión 11) y los filtros de Pedidos en la dirección, contados en el
 *   servidor (decisión 1). Al elegir un repartidor, su ruta (decisión 2).
 * - Cada entrega es una tarjeta de dos filas (`TaskCard`, decisión 12): el pedido con su etapa y su
 *   cobro aparte (decisión 10), y abajo lo que toca, con su botón solo si toca a una persona.
 *   Tocarla o tocar su botón abre siempre el cajón común del pedido (decisión 13); en escritorio,
 *   al lado en «El día» y encima en «La semana» (decisión 15).
 * - Mantener y arrastrar una entrega a otro día, franja o repartidor abre su cajón con «Pasar a…»
 *   ya lleno: soltar no mueve nada (decisión 8). Con el teclado, Alt+Intro y las flechas; y siempre
 *   el ⋯ del cajón → «Pasar a…». Nada se hace al deslizar una fila (decisión 18).
 * - El feriado, la franja llena y «Kevin no viene hoy» los dice el servidor (decisiones 20 y 21).
 */

type View = "day" | "week"
type Order = "slot" | "courier"

/**
 * El orden de la tira de etapas: el camino y después las salidas (lo que no se entregó, los recojos
 * y lo que vuelve a la tienda). Solo se ven las que tienen algo.
 */
const STRIP_STEPS: OrderStep[] = [
  ...PATH,
  "not_delivered",
  "to_pick_up",
  "picked_up",
  "returning",
  "at_store",
]

/** El color de una etapa, el de su punto en la tira (en `outline`, un aro). */
const toneDot = (step: OrderStep) => FILTER_TONE_COLORS[STEP[step].tone].dot

/** El tablero de un día o de su semana, con los filtros de la dirección. */
function useBoard(
  day: string,
  view: View,
  filters: Record<string, string>,
  center: boolean,
  enabled = true,
) {
  const { store } = useStoreContext()
  const query = new URLSearchParams({ day, view, ...filters }).toString()
  return useQuery({
    queryKey: [...DISPATCH_KEY(store.id), query],
    queryFn: () => api<DispatchBoard>(`/api/stores/${store.id}/dispatch?${query}`),
    enabled,
    // Deslizar y volver no lo pide otra vez: cada acción lo invalida y el del centro se pone al día
    // cada minuto.
    staleTime: 30_000,
    // El del centro conserva lo de antes mientras llega lo nuevo; los de al lado, no.
    placeholderData: center ? keepPreviousData : undefined,
    refetchInterval: center ? 60_000 : false,
  })
}

const CouriersLive = lazy(() => import("./couriers-live"))

export function DispatchPage() {
  const { store } = useStoreContext()
  const navigate = useNavigate()
  const drawer = useOrderDrawer()
  const list = useListSearch()
  const raw = useSearch({ strict: false }) as Record<string, unknown>
  const search = dispatchSearch(raw)
  const wide = useMediaQuery("(min-width: 1024px)")
  // Lo que se abre al lado (el cajón del pedido, la Ayuda) le quita ancho al día: una columna.
  const beside = useSideDock().occupied
  const localToday = storeToday(store.timeZone)
  const day = search.day ?? localToday
  // En escritorio abre en la semana; en el celular, en el día.
  const view: View = wide && search.view !== "day" ? "week" : "day"
  const order: Order = search.sort === "courier" ? "courier" : "slot"
  const filters = Object.fromEntries(
    FILTER_KEYS.filter((key) => search[key]).map((key) => [key, search[key] as string]),
  )
  const filtered = Object.keys(filters).length > 0
  const monday = mondayOf(day)
  // La semana se pide por su lunes: es la misma que piden sus paneles.
  const live = search.view === "street"
  const board = useBoard(view === "week" ? monday : day, view, filters, true, !live)
  const data = board.data
  const today = data?.today ?? localToday
  const openOrder = typeof raw.pedido === "string" ? raw.pedido : null
  // En «El día», en una ventana ancha, el cajón del pedido va al lado (decisión 15).
  useOrderDrawerBeside(wide && view === "day")

  const setSearch = (patch: Record<string, string | undefined>) =>
    list.setParams(patch, { replace: true })
  const goDay = (next: string) => setSearch({ day: next === today ? undefined : next })

  const strip: Extract<FilterDef, { type: "strip" }> = {
    key: "step",
    label: "Etapa",
    type: "strip",
    placement: "apart",
    options: STRIP_STEPS.map((step) => ({
      value: step,
      label: STEP[step].label,
      count: data?.steps[step] ?? 0,
      tone: STEP[step].tone,
    })),
  }
  const filterDefs: FilterDef[] = [
    {
      key: "courier",
      label: "Repartidor",
      icon: Truck,
      type: "select",
      options: facetOptions(data?.facets.courier, REP_LABELS),
    },
    {
      key: "charge",
      label: "Cobro",
      icon: Banknote,
      type: "select",
      options: facetOptions(data?.facets.charge, CHARGE_LABELS),
    },
    {
      key: "zone",
      label: "Zona",
      icon: MapPin,
      type: "select",
      placement: "overflow",
      options: facetOptions(data?.facets.zone ?? [], {}),
    },
    strip,
  ]
  const describe = (target: ScheduleDropTarget) =>
    [
      target.date ? dayName(target.date, today) : null,
      target.slot === null
        ? "sin franja"
        : target.slot
          ? (data?.slots.find((s) => slotKeyOf(s) === target.slot)?.label ?? target.slot)
          : null,
      target.resourceId === null
        ? "sin repartidor"
        : target.resourceId
          ? (data?.couriers.find((c) => c.id === target.resourceId)?.name ?? "otro repartidor")
          : null,
    ]
      .filter(Boolean)
      .join(", ")
  // Soltar no mueve nada: abre el cajón del pedido con «Pasar a…» ya lleno (decisión 8). Soltarla
  // donde ya estaba no es pasarla: no abre nada.
  const onDrop = (itemId: string, target: ScheduleDropTarget) => {
    const [orderId, from] = itemId.split("/")
    const d = data?.deliveries.find((x) => x.id === orderId && x.day === from)
    const same =
      d &&
      (target.date === undefined || target.date === d.day) &&
      (target.slot === undefined || target.slot === slotKeyOf(d.slot)) &&
      (target.resourceId === undefined || target.resourceId === d.courierId)
    if (orderId && !same)
      drawer.open(orderId, "reschedule", { destination: destinationText(target) })
  }
  const can = (permission: string) => store.permissions.includes(permission)

  return (
    <ScheduleDropProvider
      onDrop={onDrop}
      describe={describe}
      hint="Suéltala en un día, una franja o un repartidor."
    >
      <div className="flex flex-col gap-4 pb-24 lg:pb-4">
        <StoreHeader
          title="Despachos"
          menu={[
            ...(can("settings")
              ? [
                  {
                    label: "Feriados y franjas",
                    icon: <CalendarClock aria-hidden />,
                    onSelect: () =>
                      void navigate({
                        to: "/s/$id/settings/delivery",
                        params: { id: store.id },
                      }),
                  },
                ]
              : []),
            ...(can("team.manage")
              ? [
                  {
                    label: "Cupo de cada repartidor",
                    icon: <UserRound aria-hidden />,
                    onSelect: () =>
                      void navigate({
                        to: "/s/$id/settings/team",
                        params: { id: store.id },
                      }),
                  },
                ]
              : []),
          ]}
        />
        <Tabs value={live ? "street" : view} onValueChange={(v) => setSearch({ view: v })}>
          <TabsList aria-label="Qué ver" className="group-data-horizontal/tabs:h-14">
            {wide && (
              <TabsTrigger className="min-h-11" value="week">
                La semana
              </TabsTrigger>
            )}
            <TabsTrigger className="min-h-11" value="day">
              El día
            </TabsTrigger>
            <TabsTrigger className="min-h-11" value="street">
              En la calle
            </TabsTrigger>
          </TabsList>
        </Tabs>
        {live ? (
          <Suspense fallback={<LoadingState message="Abriendo el mapa" />}>
            <CouriersLive key={store.id} storeId={store.id} timeZone={store.timeZone} />
          </Suspense>
        ) : (
          <>
            <FilterBar
              filters={filterDefs}
              sortOptions={[]}
              searchLabel="Buscar en despachos"
              searchPlaceholder="Nombre o número"
              searchPending={board.isFetching && !board.isPending}
              resetKeys={[...FILTER_KEYS]}
            />
            {/* La semana: deslizar, las flechas, «Hoy» o tocar un día. Queda arriba al bajar. */}
            <div className="sticky top-0 z-20 -mx-4 flex flex-col gap-2 bg-canvas/95 px-4 pt-1 pb-2 backdrop-blur sm:-mx-6 sm:px-6">
              <div className="flex items-center gap-1">
                <ScheduleStepArrow
                  direction={-1}
                  label="Semana anterior"
                  onStep={() => goDay(addDays(day, -7))}
                />
                <span
                  className="min-w-0 flex-1 truncate text-center text-sm font-semibold"
                  aria-live="polite"
                >
                  {weekRange(monday)}
                </span>
                <ScheduleStepArrow
                  direction={1}
                  label="Semana siguiente"
                  onStep={() => goDay(addDays(day, 7))}
                />
                <Button
                  variant="outline"
                  className="ml-1 h-11 rounded-full px-4"
                  aria-label="Volver a hoy"
                  disabled={day === today}
                  onClick={() => goDay(today)}
                >
                  Hoy
                </Button>
              </div>
              {view === "day" ? (
                <ScheduleSnapPager
                  aria-label="Semanas: desliza a la izquierda para la siguiente"
                  position={monday}
                  onStep={(dir) => goDay(addDays(day, 7 * dir))}
                  // `relative`: lo que el lector lee y no se ve (`sr-only`) se queda en su panel; si no, el de
                  // los días de al lado ensancha la página.
                  paneClassName="relative px-0.5"
                  renderPane={(offset) => (
                    <ScheduleDayStrip
                      dates={weekOf(addDays(monday, 7 * offset))}
                      value={day}
                      today={today}
                      onChange={goDay}
                      load={(date) => loadOf(data, date)}
                      loadDisplay="count"
                      noun={["entrega", "entregas"]}
                    />
                  )}
                />
              ) : null}
            </div>

            {board.isError ? (
              <ErrorState error={board.error} onRetry={() => void board.refetch()} />
            ) : null}
            {board.isPending ? <LoadingState message="Cargando las entregas…" /> : null}

            {data && view === "week" ? (
              <WeekView
                monday={monday}
                filters={filters}
                center={data}
                strip={strip}
                onDay={(d) => setSearch({ day: d === today ? undefined : d, view: "day" })}
                onStep={(dir) => goDay(addDays(day, 7 * dir))}
              />
            ) : null}
            {data && view === "day" ? (
              <>
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div className="flex min-w-0 flex-col" aria-live="polite">
                    <h2 className="text-lg font-semibold">{dayTitle(day, today)}</h2>
                    <p className="text-sm text-muted-foreground">{summaryOf(data.deliveries)}</p>
                  </div>
                  <Tabs
                    value={order}
                    onValueChange={(v) =>
                      setSearch({ sort: v === "courier" ? "courier" : undefined })
                    }
                    className="w-full sm:w-auto"
                  >
                    <TabsList
                      aria-label="Ordenar el día"
                      className="w-full group-data-horizontal/tabs:h-14 sm:w-auto"
                    >
                      <TabsTrigger value="slot">Por franja</TabsTrigger>
                      <TabsTrigger value="courier">Por repartidor</TabsTrigger>
                    </TabsList>
                  </Tabs>
                </div>
                <FilterStrip filter={strip} />
                <ScheduleSnapPager
                  aria-label="Días: desliza a la izquierda para el día siguiente"
                  position={day}
                  onStep={(dir) => goDay(addDays(day, dir))}
                  className="-mx-4 items-start sm:-mx-6"
                  paneClassName="relative px-4 sm:px-6"
                  renderPane={(offset) => (
                    <DayPane
                      day={addDays(day, offset)}
                      filters={filters}
                      filtered={filtered}
                      center={offset === 0 ? data : undefined}
                      order={order}
                      narrow={!wide || beside}
                      openOrder={openOrder}
                      onClear={() =>
                        setSearch(Object.fromEntries(FILTER_KEYS.map((key) => [key, undefined])))
                      }
                    />
                  )}
                />
              </>
            ) : null}

            {day !== today ? (
              <Button
                className="fixed bottom-5 left-1/2 z-30 h-12 -translate-x-1/2 rounded-full px-6 shadow-lg lg:hidden"
                onClick={() => goDay(today)}
              >
                <CalendarCheck aria-hidden />
                Volver a hoy
              </Button>
            ) : null}
          </>
        )}
      </div>
    </ScheduleDropProvider>
  )
}

/** Lo que dice cada día de la tira: cuántas, el feriado y si algo no se entregó. */
function loadOf(data: DispatchBoard | undefined, date: string): ScheduleDayLoad | undefined {
  const d = data?.days.find((x) => x.day === date)
  if (!d) return undefined
  return {
    count: d.count,
    ...(d.holiday ? { holiday: d.holiday } : {}),
    ...(d.missed > 0 ? { alert: "algo no se entregó" } : {}),
  }
}

/** «19 entregas · 7 te tocan». */
function summaryOf(deliveries: Delivery[]): string {
  const n = deliveries.length
  const toca = deliveries.filter(needsSomeone).length
  return [
    n === 0 ? "Sin entregas" : `${n} ${n === 1 ? "entrega" : "entregas"}`,
    toca ? `${toca} te ${toca === 1 ? "toca" : "tocan"}` : null,
  ]
    .filter(Boolean)
    .join(" · ")
}

/**
 * Lo que comparten las tarjetas de una entrega: lo que toca (con su botón), el cobro aparte, abrir
 * su cajón con lo que toca y levantarla para soltarla en otro lado.
 */
function useDelivery(d: Delivery, today: string, ghost?: () => ReactNode) {
  const { store } = useStoreContext()
  const drawer = useOrderDrawer()
  const m = (cents: number) => money(cents, store.currency)
  const task = d.toDo ? taskOf(d.toDo, m, today) : null
  const drag = useScheduleDraggable({
    id: `${d.id}/${d.day}`,
    title: `${d.customerName}, pedido ${d.number}`,
    from: { date: d.day, slot: slotKeyOf(d.slot), resourceId: d.courierId },
    disabled: !d.movable,
    ghost,
  })
  return {
    task,
    charge: boardCharge(d, m),
    drag,
    open: () => drawer.open(d.id, task?.action ?? undefined, extraOf(d.toDo)),
  }
}

/* ------------------------------------------------------------------------------- el día */

function DayPane({
  day,
  filters,
  filtered,
  center,
  order,
  narrow,
  openOrder,
  onClear,
}: {
  day: string
  filters: Record<string, string>
  filtered: boolean
  /** El del centro ya llegó con la pantalla; los de al lado se piden solos. */
  center?: DispatchBoard
  order: Order
  /** Una sola columna: el celular, o algo abierto al lado. */
  narrow: boolean
  openOrder: string | null
  onClear: () => void
}) {
  const own = useBoard(day, "day", filters, false, !center)
  const data = center ?? own.data
  if (!data)
    return own.isError ? (
      <ErrorState error={own.error} onRetry={() => void own.refetch()} />
    ) : (
      <LoadingState message="Cargando el día…" />
    )
  const { today, deliveries } = data
  const toca = deliveries.filter(needsSomeone)
  const holiday = data.days.find((d) => d.day === day)?.holiday ?? null
  const past = day < today
  return (
    <div
      className={cn(
        "flex flex-col gap-5",
        !narrow && "lg:grid lg:grid-cols-[minmax(0,400px)_minmax(0,1fr)] lg:items-start lg:gap-6",
      )}
    >
      <div className="flex flex-col gap-5">
        {holiday ? (
          <PageNotice tone="aviso" label="Feriado">
            {longDay(day)}: {holiday}. La tienda no reparte y Sofi no ofrece este día.
            {deliveries.length ? " Lo que se anotó antes, pásalo a otro día." : ""}
          </PageNotice>
        ) : null}
        {data.route ? <RouteCard data={data} /> : null}
        {toca.length ? (
          <ToDoSection title={`Te toca · ${toca.length}`}>
            {toca.map((d) => (
              <DeliveryCard key={`${d.id}/${d.day}`} d={d} today={today} openOrder={openOrder} />
            ))}
          </ToDoSection>
        ) : deliveries.length && !past && !filtered ? (
          <p className="flex items-center gap-2 rounded-2xl bg-success-soft px-4 py-3 text-sm text-success">
            <Check aria-hidden className="size-4" />
            Nada te toca este día: lo demás avanza solo.
          </p>
        ) : null}
      </div>
      <div className="flex flex-col gap-5">
        {deliveries.length === 0 && filtered ? (
          <div className="flex flex-wrap items-center gap-3 rounded-xl border border-dashed px-3 py-2 text-sm text-muted-foreground">
            <span className="flex-1">Nada con estos filtros este día.</span>
            <Button variant="outline" className="h-11" onClick={onClear}>
              <X aria-hidden />
              Limpiar los filtros
            </Button>
          </div>
        ) : deliveries.length === 0 && !holiday ? (
          <EmptyState
            icon={Truck}
            title={past ? "Ese día no salió nada" : "Nada para entregar este día"}
            description="Lo que se vende aparece aquí en su día. Mantén una entrega y suéltala en este día para pasarla."
          />
        ) : null}
        {order === "slot" ? (
          <BySlot data={data} day={day} openOrder={openOrder} />
        ) : (
          <ByCourier
            data={data}
            day={day}
            openOrder={openOrder}
            narrow={narrow}
            filtered={filtered}
          />
        )}
      </div>
    </div>
  )
}

function ToDoSection({
  title,
  children,
  id,
  listClassName,
}: {
  title: string
  children: ReactNode
  id?: string
  listClassName?: string
}) {
  const heading = useId()
  return (
    <section
      id={id}
      aria-labelledby={heading}
      className="flex flex-col gap-2 rounded-2xl border border-warning/40 bg-warning-soft/50 p-3"
    >
      <h3 id={heading} className="px-1 text-sm font-semibold">
        {title}
      </h3>
      <ul className={cn("flex flex-col gap-2", listClassName)}>{children}</ul>
    </section>
  )
}

/**
 * Un lugar donde soltar: una franja de un día o un repartidor. Con algo levantado se marca, y el de
 * abajo del dedo más.
 */
function DropSection({
  target,
  title,
  count,
  head,
  extra,
  missed,
  footer,
  children,
}: {
  target: ScheduleDropTarget | null
  title: string
  count: number
  head?: ReactNode
  extra?: ReactNode
  missed?: boolean
  footer?: ReactNode
  children: ReactNode
}) {
  const drop = useScheduleDropTarget(target)
  return (
    <section
      {...drop.props}
      aria-label={`${title}, ${count}`}
      className={cn(
        "flex flex-col gap-2 rounded-2xl transition-[background-color,outline-color] duration-150 motion-reduce:transition-none",
        drop.active && "bg-muted/60 p-2 outline-2 outline-border outline-dashed",
        drop.over && "bg-primary-soft outline-primary outline-solid",
      )}
    >
      <div className="flex min-h-11 items-center gap-2 px-1">
        {head}
        <h3 className={cn("text-sm font-semibold", missed && "text-destructive")}>
          {title}
          <span className="ml-1.5 font-normal text-muted-foreground">{count}</span>
        </h3>
        <span className="ml-auto flex items-center gap-1">{extra}</span>
      </div>
      {children}
      {footer}
    </section>
  )
}

/**
 * Lo que cobra un repartidor ese día (del servidor): «Cobra en la puerta», con cuánto sencillo sale
 * para el vuelto y, para quien ve Caja, lo que ya cobró y «Recibí S/ … de Jhon» (decisiones 2, 5 y
 * 22): el mismo cajón y la misma cifra de Caja.
 */
function CourierMoney({
  doorCents,
  changeCents = 0,
  close,
  day,
}: {
  doorCents: number
  changeCents?: number
  /** Su grupo en Caja: lo que cobró y no entregó todavía, y lo que trae de vuelta. */
  close?: CashBox["toReceive"][number] | null
  day?: string
}) {
  const { store } = useStoreContext()
  const [receiving, setReceiving] = useState(false)
  const m = (cents: number) => money(cents, store.currency)
  const rows: { label: string; value: string }[] = []
  if (doorCents > 0) rows.push({ label: "Cobra en la puerta", value: m(doorCents) })
  if (changeCents > 0)
    rows.push({ label: "Sale con sencillo para el vuelto", value: m(changeCents) })
  if (close && close.cents > 0) rows.push({ label: "Ya cobró en efectivo", value: m(close.cents) })
  if (close && (close.posCents > 0 || close.walletCents > 0))
    rows.push({
      label: "Con POS · con Yape o Plin",
      value: `${m(close.posCents)} · ${m(close.walletCents)}`,
    })
  const receive = close && day && (close.payments.length > 0 || close.returning.length > 0)
  if (rows.length === 0 && !receive) return null
  return (
    <div className="flex flex-col gap-2 rounded-xl bg-muted/70 px-3 py-2 text-sm">
      {rows.length ? (
        <dl className="flex flex-col gap-1">
          {rows.map((row) => (
            <div key={row.label} className="flex justify-between gap-3">
              <dt className="text-muted-foreground">{row.label}</dt>
              <dd className="font-semibold tabular-nums">{row.value}</dd>
            </div>
          ))}
        </dl>
      ) : null}
      {receive ? (
        <>
          <Button variant="secondary" className="h-11" onClick={() => setReceiving(true)}>
            {close.payments.length
              ? `Recibí ${m(close.cents)} de ${close.name ?? "la tienda"}`
              : `Recibir lo que trae ${close.name ?? ""}`.trim()}
          </Button>
          {receiving ? (
            <ReceiveCashDrawer group={close} day={day} onClose={() => setReceiving(false)} />
          ) : null}
        </>
      ) : null}
    </div>
  )
}

/** El día por franja: «No se entregó» primero, cada franja con sus lugares y la agencia. */
function BySlot({
  data,
  day,
  openOrder,
}: {
  data: DispatchBoard
  day: string
  openOrder: string | null
}) {
  const { today } = data
  // Una franja que la tienda quitó se ve por lo que todavía tiene, pero no se suelta ahí.
  const own = new Set(data.slots.map(slotKeyOf))
  return (
    <>
      {slotSections(data.deliveries, data.slots).map((section) => {
        const place = placeOf(data, day, section.slot)
        const removed = section.slot !== null && !own.has(slotKeyOf(section.slot))
        return (
          <DropSection
            key={section.key}
            target={section.missed || removed ? null : { date: day, slot: slotKeyOf(section.slot) }}
            title={section.title}
            count={section.deliveries.length}
            missed={section.missed}
            extra={
              section.slot && day >= today && place ? (
                place.full ? (
                  <Badge variant="warning">Llena</Badge>
                ) : place.free !== null ? (
                  <span className="text-xs text-muted-foreground">
                    {place.free} {place.free === 1 ? "lugar" : "lugares"}
                  </span>
                ) : null
              ) : null
            }
          >
            {section.deliveries.length ? (
              <ul className="flex flex-col gap-2">
                {section.deliveries.map((d) => (
                  <DeliveryCard
                    key={`${d.id}/${d.day}`}
                    d={d}
                    today={today}
                    openOrder={openOrder}
                  />
                ))}
              </ul>
            ) : (
              <p className="rounded-xl border border-dashed px-3 py-3 text-sm text-muted-foreground">
                Nada en esta franja.
              </p>
            )}
          </DropSection>
        )
      })}
    </>
  )
}

/** El día por repartidor: cada uno con lo suyo en orden, lo que cobra en la puerta y su ⋯. */
function ByCourier({
  data,
  day,
  openOrder,
  narrow,
  filtered,
}: {
  data: DispatchBoard
  day: string
  openOrder: string | null
  narrow: boolean
  filtered: boolean
}) {
  const drawer = useOrderDrawer()
  const { today } = data
  return (
    <div className={cn("flex flex-col gap-5", !narrow && "xl:grid xl:grid-cols-2 xl:items-start")}>
      {courierGroups(data.deliveries, data.couriers, day, today)
        // Con un filtro puesto, solo quien lleva algo de lo que se mira.
        .filter((group) => !filtered || group.deliveries.length > 0)
        .map((group) => {
          const c = group.courier
          const absent = c ? c.absent.includes(day) : false
          return (
            <DropSection
              key={group.key}
              target={group.key === "agencia" ? null : { date: day, resourceId: c ? c.id : null }}
              title={group.title}
              count={group.deliveries.length}
              head={
                c ? (
                  <PersonAvatar name={c.name} className="size-8" />
                ) : (
                  <Package aria-hidden className="size-5 text-muted-foreground" />
                )
              }
              extra={
                c && day === today ? (
                  <>
                    {absent ? <Badge variant="warning">No vino</Badge> : null}
                    <CourierMenu courier={c} absent={absent} onNoShow={() => drawer.noShow(c.id)} />
                  </>
                ) : null
              }
              footer={
                c ? (
                  <CourierMoney
                    doorCents={c.doorCents}
                    close={
                      day === today
                        ? data.toReceive?.find((group) => group.courierId === c.id)
                        : null
                    }
                    day={day}
                  />
                ) : null
              }
            >
              {group.deliveries.length ? (
                <ol className="flex flex-col gap-2">
                  {group.deliveries.map((d, i) => (
                    <DeliveryCard
                      key={`${d.id}/${d.day}`}
                      d={d}
                      today={today}
                      openOrder={openOrder}
                      stop={c ? i + 1 : undefined}
                    />
                  ))}
                </ol>
              ) : (
                <p className="rounded-xl border border-dashed px-3 py-3 text-sm text-muted-foreground">
                  {absent ? "Hoy no vino. Sus entregas ya se repartieron." : "Nada asignado."}
                </p>
              )}
            </DropSection>
          )
        })}
    </div>
  )
}

/** El ⋯ de un repartidor hoy: «Kevin no viene hoy» o, si ya se dijo, verlo o deshacerlo. */
function CourierMenu({
  courier,
  absent,
  onNoShow,
}: {
  courier: BoardCourier
  absent: boolean
  onNoShow: () => void
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            variant="ghost"
            size="icon"
            className="size-11"
            aria-label={`Más sobre ${courier.name}`}
          />
        }
      >
        <MoreHorizontal aria-hidden />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="min-w-56">
        <DropdownMenuItem className="min-h-11" onClick={onNoShow}>
          {absent
            ? `${courier.name}: ver o deshacer «No viene hoy»`
            : `${courier.name} no viene hoy`}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}

/** «La ruta de Kevin»: sus paradas del día en orden, con el cobro de cada una (decisión 2). */
function RouteCard({ data }: { data: DispatchBoard }) {
  const heading = useId()
  const route = data.route
  if (!route) return null
  return (
    <section
      aria-labelledby={heading}
      className="flex flex-col gap-2 rounded-2xl border bg-card p-3"
    >
      <div className="flex items-center gap-2 px-1">
        <PersonAvatar name={route.name} className="size-8" />
        <h3 id={heading} className="text-sm font-semibold">
          La ruta de {route.name}
          <span className="ml-1.5 font-normal text-muted-foreground">
            {route.stops} {route.stops === 1 ? "parada" : "paradas"}
          </span>
        </h3>
      </div>
      {data.deliveries.length ? (
        <ol className="flex flex-col divide-y rounded-xl border">
          {data.deliveries.map((d, i) => (
            <RouteStop key={`${d.id}/${d.day}`} d={d} stop={i + 1} today={data.today} />
          ))}
        </ol>
      ) : (
        <p className="rounded-xl border border-dashed px-3 py-3 text-sm text-muted-foreground">
          {route.name} no tiene paradas con estos filtros.
        </p>
      )}
      <CourierMoney doorCents={route.doorCents} changeCents={route.changeCents} />
    </section>
  )
}

function RouteStop({ d, stop, today }: { d: Delivery; stop: number; today: string }) {
  const { store } = useStoreContext()
  const { charge, open } = useDelivery(d, today)
  return (
    <li>
      <button
        type="button"
        onClick={open}
        aria-label={`Parada ${stop}: ${d.customerName}, ${STEP[d.step].label}${charge ? `, ${charge.text}` : ""}`}
        className="flex min-h-12 w-full items-center gap-2.5 px-2.5 py-2 text-left text-sm outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
      >
        <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-bold tabular-nums">
          {stop}
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex items-center gap-1.5 truncate">
            <StepDot step={d.step} />
            <b className="truncate font-medium">{d.customerName}</b>
          </span>
          <span className="truncate text-xs text-muted-foreground">
            {[d.slot?.label, d.deliveryZone, STEP[d.step].short].filter(Boolean).join(" · ")}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end text-xs">
          <ChargeText charge={charge} />
          {d.change?.changeCents ? (
            <span className="text-muted-foreground tabular-nums">
              vuelto {money(d.change.changeCents, store.currency)}
            </span>
          ) : null}
        </span>
      </button>
    </li>
  )
}

/** El punto de color de una etapa (el de su `Badge`); el nombre va siempre al lado. */
function StepDot({ step }: { step: OrderStep }) {
  return (
    <span aria-hidden className={cn("inline-block size-2 shrink-0 rounded-full", toneDot(step))} />
  )
}

/**
 * La tarjeta de una entrega, en dos filas (decisión 12): arriba el pedido (la foto, la clienta y
 * el número, la etapa y su cobro aparte, lo que lleva, la franja, quién lo lleva y la zona); abajo
 * lo que toca, con su único botón si toca a una persona, o lo que sigue solo. Tocarla o tocar su
 * botón abre el cajón del pedido; mantenerla la levanta para soltarla en otro día, franja o
 * repartidor.
 */
function DeliveryCard({
  d,
  today,
  openOrder,
  stop,
}: {
  d: Delivery
  today: string
  openOrder: string | null
  /** El número de parada en la ruta del repartidor. */
  stop?: number
}) {
  const { store } = useStoreContext()
  const { task, charge, drag, open } = useDelivery(d, today, () => (
    <span className="flex items-center gap-2">
      <Photo storeId={store.id} photoId={d.photoId} alt="" className="size-9" />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="flex items-center gap-1.5">
          <b className="truncate">{d.customerName}</b>
          <StepBadge step={d.step} />
        </span>
        <span className="truncate text-xs text-muted-foreground">
          Suéltala en un día, una franja o un repartidor
        </span>
      </span>
    </span>
  ))
  return (
    <TaskCard
      {...drag}
      title={d.customerName}
      reference={d.number}
      media={
        <span className="flex shrink-0 items-start gap-2">
          {stop ? (
            <span
              aria-hidden
              className="mt-3 flex size-7 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-bold tabular-nums"
            >
              {stop}
            </span>
          ) : null}
          <Photo
            storeId={store.id}
            photoId={d.photoId}
            alt=""
            className={cn("size-12", d.step === "delivered" && "opacity-60")}
          />
        </span>
      }
      status={
        <>
          <StepBadge step={d.step} />
          <ChargeText charge={charge} />
        </>
      }
      details={[
        ...(d.change?.changeCents
          ? [
              <span
                key="vuelto"
                className="inline-flex w-fit items-center gap-1.5 rounded-full bg-warning-soft px-2.5 py-0.5 font-medium text-warning"
              >
                <Banknote aria-hidden className="size-4" />
                Lleva vuelto de {money(d.change.changeCents, store.currency)}
              </span>,
            ]
          : []),
        // Un recojo: la devolución dice lo que se recoge; el cambio, lo que lleva y lo que recoge.
        ...(d.pickup?.kind === "return" ? [] : [itemLine(d)]),
        ...(d.pickup
          ? [
              <span key="recojo" className="inline-flex items-start gap-1.5">
                <Repeat2 aria-hidden className="mt-0.5 size-4 shrink-0 text-primary" />
                {pickupLine(d)}
              </span>,
            ]
          : []),
        whereText(d),
        ...(d.missed
          ? [
              <span key="no-se-entrego" className="text-destructive">
                {d.missed.resolved ? "Ese día no se entregó" : "No se entregó"}
                {d.missed.reason ? `: ${d.missed.reason}` : ""}
              </span>,
            ]
          : []),
      ]}
      task={task ? task.text : followLine(d)}
      owner={task ? "person" : "auto"}
      actionLabel={task?.button}
      label={`${stop ? `Parada ${stop}: ` : ""}${d.customerName}, pedido ${d.number}: ${STEP[d.step].label}${charge ? `, ${charge.text}` : ""}, ${whereText(d)}`}
      selected={openOrder === d.id}
      className={cn(d.step === "delivered" && "bg-card/60")}
      onOpen={open}
    />
  )
}

/* ----------------------------------------------------------------------- la semana entera */

function WeekView({
  monday,
  filters,
  center,
  strip,
  onDay,
  onStep,
}: {
  monday: string
  filters: Record<string, string>
  center: DispatchBoard
  strip: Extract<FilterDef, { type: "strip" }>
  onDay: (day: string) => void
  onStep: (dir: -1 | 1) => void
}) {
  // Mientras se mira la semana, el menú lateral queda en íconos (como la atención en odentIA).
  useIconSidebarWhileMounted()
  // Un pedido una vez, aunque en la semana salga en dos días (atrasado, o no se entregó y se pasó).
  const toca = [...new Map(center.deliveries.filter(needsSomeone).map((d) => [d.id, d])).values()]
  return (
    <>
      <FilterStrip filter={strip} />
      {toca.length ? (
        <Button
          variant="outline"
          className="h-11 self-start border-warning/50 bg-warning-soft/60"
          onClick={() =>
            document.getElementById("te-toca-semana")?.scrollIntoView({ behavior: "smooth" })
          }
        >
          <UserRound aria-hidden className="text-warning" />
          Te toca esta semana: {toca.length}
        </Button>
      ) : null}
      <ScheduleSnapPager
        aria-label="Semanas: desliza a la izquierda para la siguiente"
        position={monday}
        onStep={onStep}
        paneClassName="relative"
        renderPane={(offset) => (
          <WeekPane
            monday={addDays(monday, 7 * offset)}
            filters={filters}
            center={offset === 0 ? center : undefined}
            onDay={onDay}
          />
        )}
      />
      <p className="text-xs text-muted-foreground">
        Arrastra una entrega a otro día o franja: se abre su cajón con «Pasar a…» ya lleno. Toca el
        día para verlo por repartidor.
      </p>
      {toca.length ? (
        <ToDoSection
          id="te-toca-semana"
          title={`Te toca esta semana · ${toca.length}`}
          listClassName="grid grid-cols-[repeat(auto-fill,minmax(22rem,1fr))]"
        >
          {toca.map((d) => (
            <DeliveryCard key={`${d.id}/${d.day}`} d={d} today={center.today} openOrder={null} />
          ))}
        </ToDoSection>
      ) : null}
    </>
  )
}

function WeekPane({
  monday,
  filters,
  center,
  onDay,
}: {
  monday: string
  filters: Record<string, string>
  center?: DispatchBoard
  onDay: (day: string) => void
}) {
  const own = useBoard(monday, "week", filters, false, !center)
  const data = center ?? own.data
  // Cada entrega en su día y en su franja, en una sola pasada.
  const byCell = useMemo(
    () => Map.groupBy(data?.deliveries ?? [], (d) => `${d.day}/${slotKeyOf(d.slot) ?? "sin"}`),
    [data?.deliveries],
  )
  const byDay = useMemo(() => Map.groupBy(data?.deliveries ?? [], (d) => d.day), [data?.deliveries])
  if (!data) return <LoadingState message="Cargando la semana…" />
  const days = weekOf(monday)
  const holidayOf = (day: string) => data.days.find((x) => x.day === day)?.holiday ?? null
  const storeSlots = new Set(data.slots.map(slotKeyOf))
  const rows: { key: string; title: string; slot: Slot | null; drop: boolean }[] = [
    ...boardSlots(data.deliveries, data.slots).map((slot) => ({
      key: slotKeyOf(slot) ?? "",
      title: slot.label,
      slot,
      // Una franja que la tienda quitó se ve por lo que todavía tiene, pero no se suelta ahí.
      drop: storeSlots.has(slotKeyOf(slot)),
    })),
    { key: "sin", title: "Agencia o sin franja", slot: null, drop: true },
  ]
  return (
    <section
      aria-label="La semana por franja"
      className="grid grid-cols-[4.5rem_repeat(7,minmax(0,1fr))] gap-1.5"
    >
      <div className="contents">
        <span />
        {days.map((d) => (
          <DayHeader
            key={d}
            day={d}
            today={data.today}
            list={byDay.get(d) ?? []}
            holiday={holidayOf(d)}
            onDay={onDay}
          />
        ))}
      </div>
      {rows.map((row) => (
        <div key={row.key} className="contents">
          <span className="pt-2 text-xs font-semibold text-muted-foreground">{row.title}</span>
          {days.map((d) => (
            <WeekCell
              key={d}
              day={d}
              data={data}
              title={row.title}
              slot={row.slot}
              drop={row.drop}
              holiday={holidayOf(d)}
              list={byCell.get(`${d}/${row.key}`) ?? []}
            />
          ))}
        </div>
      ))}
    </section>
  )
}

/** La cabeza de un día de la semana: su nombre, cuántas, el feriado y la barra de sus etapas. */
function DayHeader({
  day,
  today,
  list,
  holiday,
  onDay,
}: {
  day: string
  today: string
  list: Delivery[]
  holiday: string | null
  onDay: (day: string) => void
}) {
  const drop = useScheduleDropTarget({ date: day })
  const steps = Map.groupBy(list, (d) => d.step)
  return (
    <button
      type="button"
      {...drop.props}
      onClick={() => onDay(day)}
      aria-label={`Abrir el ${dayTitle(day, today)}: ${holiday ? `feriado, ${holiday}` : summaryOf(list)}`}
      className={cn(
        "flex min-h-14 flex-col items-start justify-center rounded-xl border px-2.5 py-1.5 text-left outline-none hover:border-primary focus-visible:ring-2 focus-visible:ring-ring",
        day === today ? "border-primary bg-primary-soft" : "bg-card",
        holiday && "border-dashed bg-muted/60",
        drop.over && "border-2 border-primary bg-primary-soft",
      )}
    >
      <span className="text-sm font-semibold capitalize">
        {formatDayShort(day)}
        {day === today ? " · hoy" : ""}
      </span>
      <span className="text-xs text-muted-foreground">
        {holiday
          ? "Feriado"
          : list.length
            ? `${list.length} ${list.length === 1 ? "entrega" : "entregas"}`
            : "—"}
      </span>
      {list.length && !holiday ? (
        <span aria-hidden className="mt-1 flex h-1.5 w-full gap-px overflow-hidden rounded-full">
          {STRIP_STEPS.filter((step) => steps.has(step)).map((step) => (
            <span
              key={step}
              style={{ flexGrow: steps.get(step)?.length ?? 0 }}
              className={cn("h-full", toneDot(step))}
            />
          ))}
        </span>
      ) : null}
    </button>
  )
}

function WeekCell({
  day,
  data,
  title,
  slot,
  drop: droppable,
  holiday,
  list,
}: {
  day: string
  data: DispatchBoard
  title: string
  slot: Slot | null
  drop: boolean
  holiday: string | null
  list: Delivery[]
}) {
  const drop = useScheduleDropTarget(droppable ? { date: day, slot: slotKeyOf(slot) } : null)
  const place = placeOf(data, day, slot)
  const full = Boolean(place?.full && day >= data.today)
  return (
    <div
      {...drop.props}
      className={cn(
        // `relative`: el texto para el lector (`sr-only`) se queda en su celda; si no, el de las
        // semanas de al lado ensancharía la página.
        "relative flex min-h-24 flex-col gap-1.5 rounded-xl border border-transparent bg-muted/40 p-1.5 transition-colors",
        day === data.today && "bg-primary-soft/40",
        holiday &&
          "bg-[repeating-linear-gradient(135deg,transparent_0_8px,var(--color-muted)_8px_10px)]",
        drop.active && "border-dashed border-border",
        drop.over && "border-primary bg-primary-soft",
      )}
    >
      {/* Lo que dice la celda, para quien no la ve: el día, la franja y cuántas. */}
      <span className="sr-only">
        {`${dayTitle(day, data.today)}, ${title}: ${list.length}${full ? ", llena" : ""}`}
      </span>
      {full ? (
        <Badge variant="warning" className="self-start">
          Llena
        </Badge>
      ) : null}
      {list.map((d) => (
        <CompactCard key={`${d.id}/${d.day}`} d={d} today={data.today} />
      ))}
    </div>
  )
}

/** «Gabriela S.»: el nombre y la inicial del apellido, para la semana. */
const shortName = (name: string) => {
  const [a = "", b = ""] = name.trim().split(/\s+/)
  return b ? `${a} ${b[0]}.` : a
}

/** Una entrega en la semana: la foto, el nombre corto, su etapa con su punto, su cobro y quién. */
function CompactCard({ d, today }: { d: Delivery; today: string }) {
  const { store } = useStoreContext()
  const { task, charge, drag, open } = useDelivery(d, today)
  return (
    <button
      type="button"
      {...drag}
      onClick={open}
      aria-label={`${d.customerName}, pedido ${d.number}: ${STEP[d.step].label}${charge ? `, ${charge.text}` : ""}. ${task ? task.text : followLine(d)}`}
      className={cn(
        "flex min-h-12 w-full touch-manipulation items-start gap-1.5 rounded-lg border bg-card p-1.5 text-left text-xs outline-none select-none [-webkit-touch-callout:none] hover:border-primary focus-visible:ring-2 focus-visible:ring-ring",
        d.step === "delivered" && "opacity-60",
        task && "border-warning",
        "data-[dragging=true]:opacity-30",
      )}
    >
      <Photo storeId={store.id} photoId={d.photoId} alt="" className="size-8 rounded-md" />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate font-semibold">{shortName(d.customerName)}</span>
        <span className="flex items-center gap-1 truncate">
          <StepDot step={d.step} />
          <span className="truncate">{STEP[d.step].short}</span>
        </span>
        <span className="truncate text-muted-foreground">
          {[charge?.text, d.courierName ?? d.agency].filter(Boolean).join(" · ")}
        </span>
      </span>
    </button>
  )
}
