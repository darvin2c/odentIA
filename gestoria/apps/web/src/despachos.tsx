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
  FilterBar,
  type FilterDef,
  FilterStrip,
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
  useMediaQuery,
  useScheduleDraggable,
  useScheduleDropTarget,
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
  Truck,
  UserRound,
  X,
} from "lucide-react"
import { type ReactNode, useId } from "react"
import { api } from "./lib/api"
import {
  addDays,
  type BoardCourier,
  chargeLabel,
  courierGroups,
  type Delivery,
  DISPATCH_KEY,
  type DispatchBoard,
  dayTitle,
  dispatchSearch,
  FILTER_KEYS,
  followLine,
  itemText,
  mondayOf,
  needsSomeone,
  placeOf,
  type Slot,
  slotSections,
  weekOf,
  weekRange,
  whereText,
} from "./lib/despachos"
import { type OrderStep, STEP } from "./lib/pasos"
import { dayName, storeToday } from "./lib/pedidos"
import { taskOf } from "./lib/tetoca"
import { money } from "./lib/tienda"
import { destinationText, useOrderDrawer, useOrderDrawerBeside } from "./pedido/cajon"
import { pagoOf } from "./pedidos"
import { Photo, StepBadge } from "./piezas"
import { StoreHeader, useStoreContext } from "./tiendas"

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

type View = "dia" | "semana"
type Order = "franja" | "repartidor"

/** El orden de la tira de etapas: el camino y después la salida. */
const STRIP_STEPS: OrderStep[] = [
  "por_pagar",
  "por_confirmar",
  "pagado",
  "preparando",
  "por_salir",
  "en_camino",
  "entregado",
  "no_entregado",
]

const REP_LABELS: Record<string, string> = { agencia: "Por agencia", sin: "Sin repartidor" }
const CHARGE_LABELS: Record<string, string> = {
  al_recibir: "Al recibir",
  pagado: "Pagado",
  falta: "Falta cobrar",
}

/** El color de cada tono de etapa, para las barras de la semana (el de su `Badge`). */
const TONE_BG: Record<string, string> = {
  warning: "bg-warning",
  soft: "bg-primary/60",
  success: "bg-success",
  secondary: "bg-muted-foreground/50",
  outline: "bg-foreground/30",
  destructive: "bg-destructive",
}

const slotParam = (slot: Pick<Slot, "start" | "end"> | null) =>
  slot ? `${slot.start}-${slot.end}` : null

/** El tablero de un día o de su semana, con los filtros de la dirección. */
function useBoard(day: string, view: View, filters: Record<string, string>, center: boolean) {
  const { store } = useStoreContext()
  const query = new URLSearchParams({ dia: day, ver: view, ...filters }).toString()
  return useQuery({
    queryKey: [...DISPATCH_KEY(store.id), query],
    queryFn: () => api<DispatchBoard>(`/api/tiendas/${store.id}/despachos?${query}`),
    // El del centro conserva lo de antes mientras llega lo nuevo; los de al lado, no.
    placeholderData: center ? keepPreviousData : undefined,
    refetchInterval: center ? 60_000 : false,
  })
}

export function DispatchPage() {
  const { store } = useStoreContext()
  const navigate = useNavigate()
  const drawer = useOrderDrawer()
  const raw = useSearch({ strict: false }) as Record<string, unknown>
  const search = dispatchSearch(raw)
  const wide = useMediaQuery("(min-width: 1024px)")
  const localToday = storeToday(store.timeZone)
  const day = search.dia ?? localToday
  // En escritorio abre en la semana; en el celular, en el día.
  const view: View = wide && search.ver !== "dia" ? "semana" : "dia"
  const order: Order = search.orden === "repartidor" ? "repartidor" : "franja"
  const filters = Object.fromEntries(
    FILTER_KEYS.filter((key) => search[key]).map((key) => [key, search[key] as string]),
  )
  const board = useBoard(day, view, filters, true)
  const data = board.data
  const today = data?.today ?? localToday
  const monday = mondayOf(day)
  const openOrder = typeof raw.pedido === "string" ? raw.pedido : null
  // En «El día», en una ventana ancha, el cajón del pedido va al lado (decisión 15).
  useOrderDrawerBeside(wide && view === "dia")

  const setSearch = (patch: Record<string, string | undefined>, replace = true) =>
    void navigate({
      to: ".",
      replace,
      search: (previous: Record<string, unknown>) => {
        const next = { ...previous }
        for (const [key, value] of Object.entries(patch))
          if (value === undefined) delete next[key]
          else next[key] = value
        return next
      },
    } as Parameters<typeof navigate>[0])
  const goDay = (next: string) => setSearch({ dia: next === today ? undefined : next })

  const facets = data?.facets
  const options = (
    list: { value: string; label?: string; count?: number }[] | undefined,
    labels: Record<string, string>,
  ) =>
    (
      list ??
      Object.keys(labels).map(
        (value) => ({ value }) as { value: string; label?: string; count?: number },
      )
    ).map((o): { value: string; label: string; count?: number } => ({
      value: o.value,
      label: o.label || labels[o.value] || o.value,
      count: o.count,
    }))
  const strip: Extract<FilterDef, { type: "strip" }> = {
    key: "etapa",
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
      key: "rep",
      label: "Repartidor",
      icon: Truck,
      type: "select",
      options: options(facets?.rep, REP_LABELS),
    },
    {
      key: "cobro",
      label: "Cobro",
      icon: Banknote,
      type: "select",
      options: options(facets?.cobro, CHARGE_LABELS),
    },
    {
      key: "zona",
      label: "Zona",
      icon: MapPin,
      type: "select",
      placement: "overflow",
      options: (facets?.zona ?? []).map((o) => ({
        value: o.value,
        label: o.value,
        count: o.count,
      })),
    },
    strip,
  ]
  const couriers = data?.couriers ?? []
  const describe = (target: ScheduleDropTarget) =>
    [
      target.date ? dayName(target.date, today) : null,
      target.slot === null
        ? "sin franja"
        : target.slot
          ? slotLabelOf(target.slot, data?.slots ?? [])
          : null,
      target.resourceId === null
        ? "sin repartidor"
        : target.resourceId
          ? (couriers.find((c) => c.id === target.resourceId)?.name ?? "otro repartidor")
          : null,
    ]
      .filter(Boolean)
      .join(", ")
  // Soltar no mueve nada: abre el cajón del pedido con «Pasar a…» ya lleno (decisión 8).
  const onDrop = (itemId: string, target: ScheduleDropTarget) => {
    const [orderId] = itemId.split("/")
    if (!orderId) return
    const [start, end] = (target.slot ?? "").split("-").map(Number)
    drawer.open(orderId, "pasar", {
      destino: destinationText({
        day: target.date,
        slot:
          target.slot === undefined
            ? undefined
            : target.slot === null || start === undefined || end === undefined
              ? null
              : { start, end },
        courierId: target.resourceId,
      }),
    })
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
            ...(can("configuracion")
              ? [
                  {
                    label: "Feriados y franjas",
                    icon: <CalendarClock aria-hidden />,
                    onSelect: () =>
                      void navigate({
                        to: "/tiendas/$id/configuracion/entregas",
                        params: { id: store.id },
                      }),
                  },
                ]
              : []),
            ...(can("equipo.gestionar")
              ? [
                  {
                    label: "Cupo de cada repartidor",
                    icon: <UserRound aria-hidden />,
                    onSelect: () =>
                      void navigate({
                        to: "/tiendas/$id/configuracion/equipo",
                        params: { id: store.id },
                      }),
                  },
                ]
              : []),
          ]}
        />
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
            {wide ? (
              <Tabs
                value={view}
                onValueChange={(v) => setSearch({ ver: v === "dia" ? "dia" : undefined })}
                className="ml-3"
              >
                <TabsList aria-label="Qué ver" className="group-data-horizontal/tabs:h-14">
                  <TabsTrigger value="semana">La semana</TabsTrigger>
                  <TabsTrigger value="dia">El día</TabsTrigger>
                </TabsList>
              </Tabs>
            ) : null}
          </div>
          {view === "dia" ? (
            <ScheduleSnapPager
              aria-label="Semanas: desliza a la izquierda para la siguiente"
              position={monday}
              onStep={(dir) => goDay(addDays(day, 7 * dir))}
              paneClassName="px-0.5"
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

        {data && view === "semana" ? (
          <WeekView
            monday={monday}
            filters={filters}
            center={data}
            strip={strip}
            onDay={(d) => setSearch({ dia: d === today ? undefined : d, ver: "dia" })}
            onStep={(dir) => goDay(addDays(day, 7 * dir))}
          />
        ) : null}
        {data && view === "dia" ? (
          <>
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="flex min-w-0 flex-col" aria-live="polite">
                <h2 className="text-lg font-semibold">{dayTitle(day, today)}</h2>
                <p className="text-sm text-muted-foreground">{summaryOf(data.deliveries)}</p>
              </div>
              <Tabs
                value={order}
                onValueChange={(v) =>
                  setSearch({ orden: v === "repartidor" ? "repartidor" : undefined })
                }
                className="w-full sm:w-auto"
              >
                <TabsList
                  aria-label="Ordenar el día"
                  className="w-full group-data-horizontal/tabs:h-14 sm:w-auto"
                >
                  <TabsTrigger value="franja">Por franja</TabsTrigger>
                  <TabsTrigger value="repartidor">Por repartidor</TabsTrigger>
                </TabsList>
              </Tabs>
            </div>
            <FilterStrip filter={strip} />
            <ScheduleSnapPager
              aria-label="Días: desliza a la izquierda para el día siguiente"
              position={day}
              onStep={(dir) => goDay(addDays(day, dir))}
              className="-mx-4 items-start sm:-mx-6"
              paneClassName="px-4 sm:px-6"
              renderPane={(offset) => (
                <DayPane
                  day={addDays(day, offset)}
                  filters={filters}
                  center={offset === 0 ? data : undefined}
                  order={order}
                  narrow={!wide || openOrder !== null}
                  openOrder={openOrder}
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
      </div>
    </ScheduleDropProvider>
  )
}

/** El nombre de una franja por su clave («840-1080»). */
function slotLabelOf(key: string, slots: Slot[]): string {
  return slots.find((s) => slotParam(s) === key)?.label ?? key.replace("-", "–")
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

/* ------------------------------------------------------------------------------- el día */

function DayPane({
  day,
  filters,
  center,
  order,
  narrow,
  openOrder,
}: {
  day: string
  filters: Record<string, string>
  /** El del centro ya llegó con la pantalla; los de al lado se piden solos. */
  center?: DispatchBoard
  order: Order
  /** Una sola columna: el celular, o el cajón abierto al lado. */
  narrow: boolean
  openOrder: string | null
}) {
  const own = useBoard(day, "dia", filters, false)
  const data = center ?? own.data
  const search = useSearch({ strict: false }) as Record<string, unknown>
  const resetFilters = useResetFilters()
  if (!data)
    return own.isError ? (
      <ErrorState error={own.error} onRetry={() => void own.refetch()} />
    ) : (
      <LoadingState message="Cargando el día…" />
    )
  const { today } = data
  const deliveries = data.deliveries
  const toca = deliveries.filter(needsSomeone)
  const holiday = data.days.find((d) => d.day === day)?.holiday ?? null
  const filtered = FILTER_KEYS.some((key) => search[key])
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
            {dayTitle(day, today).split(" · ")[0]}: {holiday}. La tienda no reparte y Sofi no ofrece
            este día.{deliveries.length ? " Lo que se anotó antes, pásalo a otro día." : ""}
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
            <Button variant="outline" className="h-11" onClick={resetFilters}>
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
        {order === "franja" ? (
          <BySlot data={data} day={day} openOrder={openOrder} />
        ) : (
          <ByCourier data={data} day={day} openOrder={openOrder} narrow={narrow} />
        )}
      </div>
    </div>
  )
}

function useResetFilters() {
  const navigate = useNavigate()
  return () =>
    void navigate({
      to: ".",
      replace: true,
      search: (previous: Record<string, unknown>) => {
        const next = { ...previous }
        for (const key of FILTER_KEYS) delete next[key]
        return next
      },
    } as Parameters<typeof navigate>[0])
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
  return (
    <>
      {slotSections(data.deliveries, data.slots).map((section) => {
        const place = placeOf(data, day, section.slot)
        return (
          <DropSection
            key={section.key}
            target={section.missed ? null : { date: day, slot: slotParam(section.slot) }}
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
}: {
  data: DispatchBoard
  day: string
  openOrder: string | null
  narrow: boolean
}) {
  const { store } = useStoreContext()
  const navigate = useNavigate()
  const { today } = data
  const search = useSearch({ strict: false }) as Record<string, unknown>
  const filtered = FILTER_KEYS.some((key) => search[key])
  const m = (cents: number) => money(cents, store.currency)
  const noShow = (courierId: string) =>
    void navigate({
      to: ".",
      search: (previous: Record<string, unknown>) => ({ ...previous, noviene: courierId }),
    } as Parameters<typeof navigate>[0])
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
                    <CourierMenu courier={c} absent={absent} onNoShow={() => noShow(c.id)} />
                  </>
                ) : null
              }
              footer={
                c && c.doorCents > 0 ? (
                  <dl className="flex justify-between gap-3 rounded-xl bg-muted/70 px-3 py-2 text-sm">
                    <dt className="text-muted-foreground">Cobra en la puerta</dt>
                    <dd className="font-semibold tabular-nums">{m(c.doorCents)}</dd>
                  </dl>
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

/** El ⋯ de un repartidor hoy: «Kevin no viene hoy» o, si ya se dijo, «Sí vino». */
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
  const { store } = useStoreContext()
  const drawer = useOrderDrawer()
  const heading = useId()
  const route = data.route
  if (!route) return null
  const m = (cents: number) => money(cents, store.currency)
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
          {data.deliveries.map((d, i) => {
            const charge = chargeLabel(d, m)
            return (
              <li key={`${d.id}/${d.day}`}>
                <button
                  type="button"
                  onClick={() =>
                    drawer.open(
                      d.id,
                      d.toDo ? (taskOf(d.toDo, m, data.today).action ?? undefined) : undefined,
                      pagoOf(d.toDo),
                    )
                  }
                  aria-label={`Parada ${i + 1}: ${d.customerName}, ${STEP[d.step].label}${charge ? `, ${charge.text}` : ""}`}
                  className="flex min-h-12 w-full items-center gap-2.5 px-2.5 py-2 text-left text-sm outline-none hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-inset"
                >
                  <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-bold tabular-nums">
                    {i + 1}
                  </span>
                  <span className="flex min-w-0 flex-1 flex-col">
                    <span className="flex items-center gap-1.5 truncate">
                      <span
                        aria-hidden
                        className={cn(
                          "inline-block size-2 shrink-0 rounded-full",
                          TONE_BG[STEP[d.step].tone],
                        )}
                      />
                      <b className="truncate font-medium">{d.customerName}</b>
                    </span>
                    <span className="truncate text-xs text-muted-foreground">
                      {[d.slot?.label, d.deliveryZone, STEP[d.step].short]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </span>
                  {charge ? (
                    <span
                      className={cn(
                        "shrink-0 text-xs font-medium tabular-nums",
                        charge.tone === "ok" ? "text-success" : "text-warning",
                      )}
                    >
                      {charge.text}
                    </span>
                  ) : null}
                </button>
              </li>
            )
          })}
        </ol>
      ) : (
        <p className="rounded-xl border border-dashed px-3 py-3 text-sm text-muted-foreground">
          {route.name} no tiene paradas con estos filtros.
        </p>
      )}
      {route.doorCents > 0 ? (
        <dl className="flex justify-between gap-3 rounded-xl bg-muted/70 px-3 py-2 text-sm">
          <dt className="text-muted-foreground">Cobra en la puerta</dt>
          <dd className="font-semibold tabular-nums">{m(route.doorCents)}</dd>
        </dl>
      ) : null}
    </section>
  )
}

/** Lo que no se mueve arrastrando: lo que ya salió o se entregó (y lo de un día que pasó). */
const movable = (d: Delivery, today: string) =>
  ["por_pagar", "por_confirmar", "por_salir"].includes(d.state) &&
  !(d.missed?.resolved && d.day < today)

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
  const drawer = useOrderDrawer()
  const m = (cents: number) => money(cents, store.currency)
  const task = d.toDo ? taskOf(d.toDo, m, today) : null
  const charge = chargeLabel(d, m)
  const drag = useScheduleDraggable({
    id: `${d.id}/${d.day}`,
    title: `${d.customerName}, pedido ${d.number}`,
    from: { date: d.day, slot: slotParam(d.slot), resourceId: d.courierId },
    disabled: !movable(d, today),
    ghost: () => (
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
    ),
  })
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
            className={cn("size-12", d.step === "entregado" && "opacity-60")}
          />
        </span>
      }
      status={
        <>
          <StepBadge step={d.step} />
          {charge ? (
            <span
              className={cn(
                "font-medium tabular-nums",
                charge.tone === "ok" ? "text-success" : "text-warning",
              )}
            >
              {charge.text}
            </span>
          ) : null}
        </>
      }
      details={[itemText(d), whereText(d)]}
      task={task ? task.text : followLine(d)}
      owner={task ? "person" : "auto"}
      actionLabel={task?.button}
      label={`${stop ? `Parada ${stop}: ` : ""}${d.customerName}, pedido ${d.number}: ${STEP[d.step].label}${charge ? `, ${charge.text}` : ""}, ${whereText(d)}`}
      selected={openOrder === d.id}
      className={cn(d.step === "entregado" && "bg-card/60")}
      onOpen={() => drawer.open(d.id, task?.action ?? undefined, pagoOf(d.toDo))}
    />
  )
}

/* ----------------------------------------------------------------------- la semana entera */

/** En la semana, el menú lateral queda en íconos mientras se mira (decisión 8 de la v1). */
function IconSidebar() {
  useIconSidebarWhileMounted()
  return null
}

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
  const toca = center.deliveries.filter(needsSomeone)
  return (
    <>
      <IconSidebar />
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
  const own = useBoard(monday, "semana", filters, false)
  const data = center ?? own.data
  if (!data) return <LoadingState message="Cargando la semana…" />
  const days = weekOf(monday)
  const { today } = data
  const rows: { key: string; title: string; slot: Slot | null }[] = [
    ...data.slots.map((slot) => ({ key: slotParam(slot) ?? "", title: slot.label, slot })),
    ...[
      ...new Map(
        data.deliveries
          .filter((d) => d.slot && !data.slots.some((s) => slotParam(s) === slotParam(d.slot)))
          .map((d) => [slotParam(d.slot), d.slot as Slot]),
      ).values(),
    ].map((slot) => ({ key: slotParam(slot) ?? "", title: slot.label, slot })),
    { key: "sin", title: "Agencia o sin franja", slot: null },
  ]
  return (
    <section
      aria-label="La semana por franja"
      className="grid grid-cols-[4.5rem_repeat(7,minmax(0,1fr))] gap-1.5"
    >
      <div className="contents">
        <span />
        {days.map((d) => {
          const list = data.deliveries.filter((x) => x.day === d)
          const holiday = data.days.find((x) => x.day === d)?.holiday ?? null
          return (
            <DayHeader key={d} day={d} today={today} list={list} holiday={holiday} onDay={onDay} />
          )
        })}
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
              list={data.deliveries.filter(
                (x) => x.day === d && slotParam(x.slot) === slotParam(row.slot),
              )}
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
  const name = new Intl.DateTimeFormat("es-PE", {
    weekday: "short",
    day: "numeric",
    timeZone: "UTC",
  })
    .format(new Date(`${day}T12:00:00Z`))
    .replace(".", "")
  const steps = STRIP_STEPS.map((step) => ({
    step,
    n: list.filter((d) => d.step === step).length,
  })).filter((x) => x.n > 0)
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
        {name}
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
          {steps.map(({ step, n }) => (
            <span
              key={step}
              style={{ flexGrow: n }}
              className={cn("h-full", TONE_BG[STEP[step].tone])}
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
  list,
}: {
  day: string
  data: DispatchBoard
  title: string
  slot: Slot | null
  list: Delivery[]
}) {
  const drop = useScheduleDropTarget({ date: day, slot: slotParam(slot) })
  const holiday = data.days.find((x) => x.day === day)?.holiday ?? null
  const place = placeOf(data, day, slot)
  const full = Boolean(place?.full && day >= data.today)
  return (
    <div
      {...drop.props}
      className={cn(
        "flex min-h-24 flex-col gap-1.5 rounded-xl border border-transparent bg-muted/40 p-1.5 transition-colors",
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
  const drawer = useOrderDrawer()
  const m = (cents: number) => money(cents, store.currency)
  const task = d.toDo ? taskOf(d.toDo, m, today) : null
  const charge = chargeLabel(d, m)
  const drag = useScheduleDraggable({
    id: `${d.id}/${d.day}`,
    title: `${d.customerName}, pedido ${d.number}`,
    from: { date: d.day, slot: slotParam(d.slot), resourceId: d.courierId },
    disabled: !movable(d, today),
  })
  return (
    <button
      type="button"
      {...drag}
      onClick={() => drawer.open(d.id, task?.action ?? undefined, pagoOf(d.toDo))}
      aria-label={`${d.customerName}, pedido ${d.number}: ${STEP[d.step].label}${charge ? `, ${charge.text}` : ""}. ${task ? task.text : followLine(d)}`}
      className={cn(
        "flex min-h-12 w-full touch-manipulation items-start gap-1.5 rounded-lg border bg-card p-1.5 text-left text-xs outline-none select-none [-webkit-touch-callout:none] hover:border-primary focus-visible:ring-2 focus-visible:ring-ring",
        d.step === "entregado" && "opacity-60",
        task && "border-warning",
        "data-[dragging=true]:opacity-30",
      )}
    >
      <Photo storeId={store.id} photoId={d.photoId} alt="" className="size-8 rounded-md" />
      <span className="flex min-w-0 flex-col gap-0.5">
        <span className="truncate font-semibold">{shortName(d.customerName)}</span>
        <span className="flex items-center gap-1 truncate">
          <span
            aria-hidden
            className={cn("inline-block size-2 shrink-0 rounded-full", TONE_BG[STEP[d.step].tone])}
          />
          <span className="truncate">{STEP[d.step].short}</span>
        </span>
        <span className="truncate text-muted-foreground">
          {[charge?.text, d.courierName ?? d.agency].filter(Boolean).join(" · ")}
        </span>
      </span>
    </button>
  )
}
