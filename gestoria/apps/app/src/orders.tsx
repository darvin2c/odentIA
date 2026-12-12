import {
  Badge,
  Button,
  cn,
  FieldDescription,
  FieldGroup,
  FieldLegend,
  FieldSet,
  toast,
  useIsMobile,
} from "@shared/ui"
import {
  addSubmitErrors,
  clearSubmitErrors,
  DataTable,
  DataTableSkeleton,
  DatePickerButton,
  DetailDrawer,
  EmptyState,
  ErrorState,
  FilterBar,
  type FilterDef,
  FormDrawer,
  PersonAvatar,
  RadioChips,
  TaskCard,
  useAppForm,
  useFormSurface,
  ViewTabs,
} from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { keepPreviousData, useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate, useSearch } from "@tanstack/react-router"
import { type ColumnDef, getCoreRowModel, useReactTable } from "@tanstack/react-table"
import {
  Banknote,
  CalendarDays,
  Check,
  MessageCircle,
  Plus,
  ReceiptText,
  ScrollText,
  Sparkles,
  Trash2,
  Truck,
  UserRound,
} from "lucide-react"
import { useEffect, useId, useMemo, useRef, useState } from "react"
import { z } from "zod"
import { MoneyInput } from "./fields"
import { api } from "./lib/api"
import {
  CUSTOMER_KEY,
  CUSTOMERS_KEY,
  type CustomerList,
  channelsText,
  purchasesText,
} from "./lib/customers"
import { type CardToDo, HOME_KEY, type OrderToDo, type TopicToDo } from "./lib/home"
import { receiptWords } from "./lib/message-delivery"
import { type OrderAction, taskOf } from "./lib/my-turn"
import { STEP } from "./lib/order-steps"
import {
  CHANNELS,
  CHARGE_LABELS,
  type ChangePreview,
  canPick,
  chargeLabel,
  dayName,
  facetOptions,
  joinLines,
  type OnDeliveryCheck,
  type OrderChannel,
  type OrderDetail,
  type OrderFacet,
  type OrderList,
  type OrderRow,
  type OrderView,
  type Quote,
  REP_LABELS,
  type SellableVariant,
  sellableLabel,
  storeToday,
  VIEWS,
} from "./lib/orders"
import { caseOpen } from "./lib/return-cases"
import { sectionById, seesSection } from "./lib/settings"
import {
  cashOnDoor,
  type DeliveryMethod,
  money,
  moneyInput,
  type PaymentMethod,
  readMoney,
} from "./lib/store"
import { readUrl } from "./lib/url-params"
import { OnDeliveryWarning } from "./order/door"
import { useOrder, useOrderDrawer } from "./order/drawer"
import { NOTICE_HELP, NOTICE_LABEL, NoticeText } from "./order/notice"
import { Row } from "./order/parts"
import { CaseBadge, ChargeText, Photo, StepBadge } from "./parts"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * Pedidos (lienzo de Pedidos, tableros 4 y 6; decisiones 3, 11, 14 y 32): la lista de los pedidos
 * por etapa, con sus filtros en la dirección y sin tarjetas de cifras. Lo que necesita a una
 * persona va en «Te toca · N», en el encabezado (en el celular, bajo el título): abre las tarjetas
 * de dos filas y cada una abre el cajón de su pedido; al cerrarlo, vuelve a «Te toca». Tocar una
 * fila abre la página del pedido; el botón de una fila abre el cajón, donde se confirma.
 *
 * Las etapas, los filtros y cuántos hay en cada uno los cuenta el servidor (`listOrders`, con las
 * definiciones de `apps/api/src/order-steps.ts` que usa también Despachos). La pantalla no cuenta nada.
 * «Anotar un pedido» es para la venta que llega por otro lado.
 */

export const ORDERS_KEY = (storeId: string) => ["pedidos", storeId]

/** La búsqueda de la lista, para volver a ella como estaba («Volver a Pedidos»). */
let lastListSearch: Record<string, string> = {}
export const ordersListSearch = () => lastListSearch

const LIST_KEYS = ["view", "day", "channel", "origin", "courier", "charge", "q"] as const

/** Lo que la lista lee de la dirección (`validateSearch` de la ruta). */
export function ordersSearch(search: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {}
  for (const key of [...LIST_KEYS, "my_turn", "filter"] as const) {
    const value = search[key]
    // Lo que se escribe solo con números («0164» o «164») puede llegar como número.
    if ((typeof value === "string" && value) || typeof value === "number") out[key] = String(value)
  }
  // La lista de antes abría por estado (`?filter=`): las que existen pasan a su etapa.
  const before: Record<string, OrderView> = {
    por_pagar: "to_collect",
    por_confirmar: "to_collect",
    para_entregar: "to_prepare",
    hoy: "to_prepare",
    entregados: "delivered",
    anulados: "cancelled",
  }
  const filter = readUrl("filter", out.filter)
  if (filter && !out.view && before[filter]) out.view = before[filter] as string
  delete out.filter
  if (out.view && !VIEWS.some((v) => v.value === out.view)) delete out.view
  return out
}

/** «Sandalia de tiras dorado · 38 + 1 más». */
function lineSummary(
  lines: Pick<OrderRow["lines"][number], "productName" | "variantName" | "quantity" | "gift">[],
): string {
  const sold = lines.filter((l) => !l.gift)
  const first = sold[0] ?? lines[0]
  if (!first) return ""
  const text = `${first.productName}${first.variantName === "Única" ? "" : ` ${first.variantName}`}${first.quantity > 1 ? ` × ${first.quantity}` : ""}`
  return sold.length > 1 ? `${text} + ${sold.length - 1} más` : text
}

/** «Vie 28 · 2 a 6 p. m. · Kevin», «Shalom · N.º 77812», «Lo recoge en la tienda». */
export function deliveryText(
  order: Pick<
    OrderRow,
    "deliveryType" | "agency" | "tracking" | "deliverOn" | "slot" | "courierName"
  >,
  today: string,
): string {
  if (order.deliveryType === "ParcelService")
    return [order.agency ?? "Por agencia", order.tracking ? `N.º ${order.tracking}` : null]
      .filter(Boolean)
      .join(" · ")
  const day = order.deliverOn
    ? dayName(order.deliverOn, today).replace(/^./, (c) => c.toUpperCase())
    : "Sin día"
  if (order.deliveryType === "OnSitePickup") return `${day} · lo recoge en la tienda`
  return [day, order.slot?.label, order.courierName ?? "sin repartidor"].filter(Boolean).join(" · ")
}

/** El cobro de la fila: el total y «pagado», «al recibir» o «falta S/ …», del saldo único. */
function Charge({ order }: { order: OrderRow }) {
  const { store } = useStoreContext()
  const m = (cents: number) => money(cents, order.currency ?? store.currency)
  if (order.step === "cancelled" || order.charge === null)
    return <span className="text-muted-foreground">—</span>
  return (
    <span className="whitespace-nowrap tabular-nums">
      {m(order.totalCents)}{" "}
      {order.charge === "paid" ? (
        <span className="text-success">· pagado</span>
      ) : order.charge === "on_delivery" && order.balance.confirmedCents === 0 ? (
        <span className="text-muted-foreground">· al recibir</span>
      ) : order.balance.dueCents > 0 ? (
        <span className="text-warning">· falta {m(order.balance.dueCents)}</span>
      ) : (
        <span className="text-warning">· por confirmar {m(order.balance.pendingCents)}</span>
      )}
    </span>
  )
}

/**
 * La etapa de la fila: la de su cambio o devolución mientras sigue abierto («Cambio por aprobar»),
 * o el paso del pedido.
 */
function Stage({ order }: { order: OrderRow }) {
  const kase = order.returnCase
  return kase && caseOpen(kase.state) ? (
    <CaseBadge stage={kase.stage} state={kase.state} />
  ) : (
    <StepBadge step={order.step} />
  )
}

/** El botón de lo que toca en una fila: abre el cajón del pedido, nunca actúa solo. */
function TaskButton({ order, row }: { order: OrderRow; row?: boolean }) {
  const { store } = useStoreContext()
  const drawer = useOrderDrawer()
  const today = storeToday(store.timeZone)
  if (!order.toDo) return null
  const task = taskOf(order.toDo, (c) => money(c, store.currency), today)
  const button = (
    <Button
      size={row ? "default" : "sm"}
      className={cn("shrink-0 whitespace-nowrap touch:min-h-11", row && "min-h-11")}
      aria-label={`${task.button}: ${order.customerName}, pedido ${order.number}`}
      onClick={(event) => {
        event.stopPropagation()
        if (order.toDo) drawer.openItem(order.toDo, task.action ?? undefined)
      }}
    >
      {task.button}
    </Button>
  )
  if (!row) return button
  return (
    <span className="mt-1 flex items-center gap-2 rounded-lg bg-warning-soft/60 px-2 py-1.5 text-xs font-normal">
      <span className="min-w-0 flex-1 leading-snug">{task.text}</span>
      {button}
    </span>
  )
}

export function OrdersPage() {
  const { store } = useStoreContext()
  const isMobile = useIsMobile()
  const navigate = useNavigate()
  const drawer = useOrderDrawer()
  const raw = useSearch({ strict: false }) as Record<string, unknown>
  const search = ordersSearch(raw)
  const view = (search.view as OrderView | undefined) ?? "open"
  const [adding, setAdding] = useState(false)
  const query = new URLSearchParams({ view })
  for (const key of LIST_KEYS)
    if (key !== "view" && search[key]) query.set(key, search[key] as string)
  const list = useQuery({
    queryKey: [...ORDERS_KEY(store.id), query.toString()],
    queryFn: () => api<OrderList>(`/api/stores/${store.id}/orders?${query.toString()}`),
    placeholderData: keepPreviousData,
    refetchInterval: 60_000,
  })
  // «Volver a Pedidos» desde la página del pedido regresa a la lista como estaba.
  const listKey = query.toString()
  useEffect(() => {
    const { view, ...rest } = Object.fromEntries(new URLSearchParams(listKey))
    lastListSearch = view && view !== "open" ? { view, ...rest } : rest
  }, [listKey])
  const today = list.data?.today ?? storeToday(store.timeZone)
  const orders = list.data?.orders ?? []
  const toDo = list.data?.toDo ?? []
  const facets = list.data?.facets ?? {}
  const views = list.data?.views
  const setSearch = (patch: Record<string, string | undefined>, replace = false) =>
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
  const teToca = search.my_turn === "yes" && !raw.order && !raw.topic
  const count = (facet: OrderFacet, value: string) =>
    facets[facet]?.find((o) => o.value === value)?.count
  const options = (facet: OrderFacet, labels: Record<string, string>) =>
    facetOptions(facets[facet], labels)
  const filters: FilterDef[] = [
    {
      key: "day",
      label: "Día",
      icon: CalendarDays,
      type: "select",
      options: options("day", DAY_LABELS),
    },
    {
      key: "courier",
      label: "Repartidor",
      icon: Truck,
      type: "select",
      options: options("courier", REP_LABELS),
    },
    {
      key: "charge",
      label: "Cobro",
      icon: Banknote,
      type: "select",
      options: options("charge", CHARGE_LABELS),
    },
    {
      key: "channel",
      label: "Canal",
      icon: MessageCircle,
      type: "select",
      options: options("channel", CHANNEL_LABELS),
      placement: "overflow",
    },
    {
      key: "origin",
      label: "Origen",
      icon: Sparkles,
      type: "select",
      options: options("origin", ORIGIN_LABELS),
      placement: "overflow",
    },
  ]
  const columns = useMemo<ColumnDef<OrderRow>[]>(
    () => [
      {
        id: "foto",
        header: "Foto",
        // En el celular la foto va dentro de la tarjeta (el título), no aparte.
        meta: { view: isMobile ? { tableOnly: true } : { role: "media" } },
        cell: ({ row }) => (
          <Photo storeId={store.id} photoId={row.original.photoId} alt="" className="size-12" />
        ),
      },
      {
        id: "pedido",
        header: "Pedido",
        meta: { view: { role: "title" } },
        cell: ({ row }) => {
          const o = row.original
          // En el celular, la tarjeta entera va en el título: la foto al lado y, debajo, la etapa,
          // el cobro, la entrega y, si algo toca, lo que toca con su botón.
          if (isMobile)
            return (
              <span className="flex min-w-0 items-start gap-3">
                <Photo storeId={store.id} photoId={o.photoId} alt="" className="size-12" />
                <span className="flex min-w-0 flex-1 flex-col gap-1">
                  <span className="truncate font-semibold">
                    {o.number} · {o.customerName}
                  </span>
                  <span className="truncate text-xs font-normal text-muted-foreground">
                    {lineSummary(o.lines)}
                  </span>
                  <span className="flex flex-wrap items-center gap-1.5 pt-0.5">
                    <Stage order={o} />
                    <span className="text-sm font-normal">
                      <Charge order={o} />
                    </span>
                  </span>
                  {o.step !== "cancelled" ? (
                    <span className="truncate text-xs font-normal text-muted-foreground">
                      {deliveryText(o, today)}
                    </span>
                  ) : null}
                  <TaskButton order={o} row />
                </span>
              </span>
            )
          return (
            <span className="flex min-w-0 flex-col">
              <span className="truncate font-semibold">
                {o.number} · {o.customerName}
                {o.test ? (
                  <Badge variant="outline" className="ml-2">
                    Prueba
                  </Badge>
                ) : null}
              </span>
              <span className="truncate text-xs text-muted-foreground">
                {lineSummary(o.lines)}
                {o.exchangeOf ? ` · cambio del ${o.exchangeOf}` : ""}
              </span>
            </span>
          )
        },
      },
      {
        id: "estado",
        header: "Estado",
        meta: { view: { primary: true, tableOnly: isMobile } },
        cell: ({ row }) => <Stage order={row.original} />,
      },
      {
        id: "toca",
        header: "Te toca",
        meta: { view: { tableOnly: true } },
        cell: ({ row }) => <TaskButton order={row.original} />,
      },
      {
        id: "charge",
        header: "Cobro",
        meta: { view: { primary: true, tableOnly: isMobile } },
        cell: ({ row }) => <Charge order={row.original} />,
      },
      {
        id: "entrega",
        header: "Entrega",
        meta: { view: { primary: true, tableOnly: isMobile } },
        cell: ({ row }) => (
          <span className="truncate text-sm">
            {row.original.step === "cancelled" ? "—" : deliveryText(row.original, today)}
          </span>
        ),
      },
    ],
    [isMobile, store.id, today],
  )
  const table = useReactTable({ data: orders, columns, getCoreRowModel: getCoreRowModel() })
  const filtered = LIST_KEYS.some((key) => key !== "view" && search[key])
  const open = (id: string) =>
    void navigate({ to: "/s/$id/orders/$orderId", params: { id: store.id, orderId: id } })
  const teTocaButton = toDo.length
    ? {
        label: `Te toca · ${toDo.length}`,
        icon: <UserRound aria-hidden />,
        onClick: () => setSearch({ my_turn: "yes" }),
      }
    : undefined
  const subtitle = views ? `${views.open} abiertos · ${count("day", "today") ?? 0} salen hoy` : null
  // La política de cambios y devoluciones, para quien la puede cambiar (Configuración › Vender).
  const policy = sectionById("politica")

  return (
    <>
      <StoreHeader
        title="Pedidos"
        subtitle={
          isMobile && teTocaButton ? (
            <span className="flex items-center justify-between gap-3">
              <span>{subtitle}</span>
              <Button className="min-h-11 shrink-0 px-4" onClick={teTocaButton.onClick}>
                {teTocaButton.icon}
                {teTocaButton.label}
              </Button>
            </span>
          ) : (
            subtitle
          )
        }
        primary={{
          label: "Anotar un pedido",
          icon: <Plus aria-hidden />,
          onClick: () => setAdding(true),
        }}
        secondary={isMobile ? undefined : teTocaButton}
        menu={[
          {
            label: "Ir a Despachos",
            icon: <Truck aria-hidden />,
            onSelect: () => void navigate({ to: "/s/$id/dispatch", params: { id: store.id } }),
          },
          ...(seesSection(store, policy)
            ? [
                {
                  label: "Política de cambios y devoluciones",
                  icon: <ScrollText aria-hidden />,
                  onSelect: () => void navigate({ to: `/s/${store.id}${policy.path}` }),
                },
              ]
            : []),
        ]}
      />
      <div className="flex flex-col gap-3">
        <ViewTabs
          label="Qué pedidos ver"
          value={view}
          onValueChange={(next) => setSearch({ view: next === "open" ? undefined : next })}
          options={VIEWS.map((v) => ({ ...v, count: views?.[v.value] }))}
        />
        <FilterBar
          filters={filters}
          sortOptions={[]}
          searchLabel="Buscar en pedidos"
          searchPlaceholder="Nombre, número o teléfono"
          searchPending={list.isFetching && !list.isPending}
          resetKeys={["day", "courier", "charge", "channel", "origin", "q"]}
        />
        {list.isPending ? <OrdersSkeleton /> : null}
        {list.isError ? (
          <ErrorState error={list.error} onRetry={() => void list.refetch()} />
        ) : null}
        {list.data && orders.length === 0 ? (
          <EmptyState
            icon={ReceiptText}
            title={filtered ? "No hay pedidos con estos filtros" : "No hay pedidos aquí"}
            description={
              filtered
                ? "Quita un filtro o usa «Limpiar» para ver los demás."
                : view === "open"
                  ? "Los pedidos que arma Sofi en la conversación aparecerán aquí. Mientras tanto, anota la venta que te llega por otro lado."
                  : "Cambia de pestaña para ver los demás."
            }
          />
        ) : null}
        {orders.length > 0 ? (
          <DataTable
            table={table}
            onRowClick={(o) => open(o.id)}
            isFetching={list.isFetching && !list.isPending}
          />
        ) : null}
      </div>
      {teToca ? (
        <ToDoDrawer
          items={toDo}
          today={today}
          onClose={() => setSearch({ my_turn: undefined }, true)}
          onOpen={(item, action) => drawer.openItem(item, action)}
        />
      ) : null}
      {adding ? (
        <NewOrderSheet
          onClose={() => setAdding(false)}
          onCreated={(id) => {
            setAdding(false)
            open(id)
          }}
        />
      ) : null}
    </>
  )
}

const DAY_LABELS: Record<string, string> = {
  today: "Sale hoy",
  tomorrow: "Sale mañana",
  past: "Días pasados",
  later: "Más adelante",
  none: "Sin día",
}
const CHANNEL_LABELS: Record<string, string> = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  messenger: "Messenger",
  other: "Otro",
}
const ORIGIN_LABELS: Record<string, string> = {
  campaign: "Campaña de Argos",
  sofi: "Sofi",
  team: "El equipo",
}

/** El esqueleto de la lista: la misma tabla, mientras llegan los pedidos. */
function OrdersSkeleton() {
  return <DataTableSkeleton columnCount={5} rowCount={8} label="Cargando pedidos" />
}

/**
 * «Te toca · N» de Pedidos: las tarjetas de dos filas (`TaskCard`), una por pedido. Cada una abre
 * el cajón de su pedido; al cerrarlo, se vuelve aquí con la siguiente.
 */
function ToDoDrawer({
  items,
  today,
  onClose,
  onOpen,
}: {
  items: CardToDo[]
  today: string
  onClose: () => void
  onOpen: (item: CardToDo, action: OrderAction | undefined) => void
}) {
  return (
    <DetailDrawer
      open
      dock={false}
      size="lg"
      onClose={onClose}
      title={`Te toca · ${items.length}`}
      description="Lo que necesita a una persona. Lo demás avanza solo. Cada tarjeta abre su pedido con lo que toca."
    >
      <ToDoCards items={items} today={today} onOpen={onOpen} />
    </DetailDrawer>
  )
}

/** Las tarjetas de «Te toca» de los pedidos y los reclamos: las mismas en Inicio y en Pedidos. */
export function ToDoCards({
  items,
  today,
  onOpen,
  className,
}: {
  items: CardToDo[]
  today: string
  onOpen: (item: CardToDo, action: OrderAction | undefined) => void
  className?: string
}) {
  const { store } = useStoreContext()
  const m = (cents: number) => money(cents, store.currency)
  if (items.length === 0)
    return (
      <p className="flex items-center gap-2 rounded-2xl bg-success-soft px-4 py-3 text-sm text-success">
        <Check aria-hidden className="size-4" />
        Nada te espera. Lo demás avanza solo.
      </p>
    )
  return (
    <ul className={cn("grid gap-3", className)}>
      {items.map((item) =>
        item.kind === "topic" ? (
          <TopicCard
            key={`tema-${item.topicId}`}
            item={item}
            task={taskOf(item, m, today)}
            onOpen={onOpen}
          />
        ) : (
          <ToDoCard
            key={`${item.kind}-${item.orderId}-${item.kind === "payment" ? item.paymentId : item.kind === "return_case" ? item.caseId : ""}`}
            item={item}
            task={taskOf(item, m, today)}
            today={today}
            onOpen={onOpen}
          />
        ),
      )}
    </ul>
  )
}

/**
 * Una tarjeta de «Te toca»: arriba el pedido (la foto, la etapa y el cobro, lo que lleva y la
 * entrega), abajo lo que toca con su botón. Pide el pedido, que queda listo para su cajón.
 */
function ToDoCard({
  item,
  task,
  today,
  onOpen,
}: {
  item: OrderToDo
  task: ReturnType<typeof taskOf>
  today: string
  onOpen: (item: CardToDo, action: OrderAction | undefined) => void
}) {
  const { store } = useStoreContext()
  const order = useOrder(item.orderId).data
  const m = (cents: number) => money(cents, store.currency)
  // Un cambio o una devolución dice cómo va su caso; la foto es la de lo que vuelve.
  const kase =
    item.kind === "return_case" ? order?.cases.find((c) => c.id === item.caseId) : undefined
  return (
    <TaskCard
      title={item.customer}
      reference={item.number}
      media={
        <Photo
          storeId={store.id}
          photoId={item.kind === "return_case" ? item.photoId : (order?.lines[0]?.photoId ?? null)}
          alt=""
          className="size-12"
        />
      }
      status={
        kase ? (
          <CaseBadge stage={kase.stage} state={kase.state} />
        ) : order ? (
          <>
            <StepBadge step={order.step} />
            <ChargeText charge={chargeLabel(order, m)} />
          </>
        ) : undefined
      }
      details={order ? [lineSummary(order.lines), deliveryText(order, today)] : []}
      task={task.text}
      actionLabel={task.button}
      label={`${item.customer}, pedido ${item.number}${order ? `: ${STEP[order.step].label}` : ""}`}
      onOpen={() => onOpen(item, task.action ?? undefined)}
    />
  )
}

/**
 * Un reclamo de «Te toca»: la foto del producto de su pedido (si tiene), el motivo y su botón. Abre
 * su cajón, con el pedido si tiene.
 */
function TopicCard({
  item,
  task,
  onOpen,
}: {
  item: TopicToDo
  task: ReturnType<typeof taskOf>
  onOpen: (item: CardToDo, action: OrderAction | undefined) => void
}) {
  const { store } = useStoreContext()
  const title = item.customer ?? "Reclamo"
  return (
    <TaskCard
      title={title}
      reference={item.number ?? undefined}
      media={<Photo storeId={store.id} photoId={item.photoId} alt="" className="size-12" />}
      status={<Badge variant="warning">Reclamo</Badge>}
      details={[item.reason]}
      task={task.text}
      actionLabel={task.button}
      label={`Reclamo de ${title}${item.number ? `, pedido ${item.number}` : ""}`}
      onOpen={() => onOpen(item, task.action ?? undefined)}
    />
  )
}

/* ------------------------------------------------------------------- anotar un pedido */

interface LineDraft {
  key: number
  variantId: string
  quantity: string
  price: string
  gift: boolean
  /** «Repetir pedido»: lo que llevó la vez anterior en esta línea. */
  before?: string
}

/** La clienta elegida: su ficha (entrega 4). */
export interface ChosenCustomer {
  id: string
  name: string
  phone: string | null
}

/**
 * Un pedido que se abre desde la ficha de la clienta: con ella elegida y, en «Repetir pedido»,
 * lo de su última compra (`number` en adelante), con los precios de hoy.
 */
export interface OrderDraft {
  customer: ChosenCustomer
  number?: string
  channel?: OrderChannel
  lines?: { variantId: string; quantity: number; text: string }[]
  deliveryMethodId?: string | null
  zone?: string | null
  address?: string
  paymentMethodId?: string | null
  /** El chat de la Bandeja desde donde se anota: el pedido queda ligado a él. */
  conversationId?: string
  /**
   * «Anotar este carrito»: el mensaje con el carrito de WhatsApp de donde sale. El servidor lo
   * comprueba y lo deja en la historia del pedido; las líneas traen lo que pidió (`text`).
   */
  cartMessageId?: string
}

/** Lo que se llena al anotar o cambiar un pedido. */
interface OrderValues {
  chosen: ChosenCustomer | null
  customerName: string
  customerPhone: string
  channel: OrderChannel
  lines: LineDraft[]
  deliveryId: string
  zone: string
  deliveryCost: string
  deliveryCharged: string
  address: string
  deliverOn: string
  paymentId: string
  /** Al recibir en efectivo: con cuánto paga, para el vuelto (opcional). */
  paysWith: string
  notes: string
  /** «Que Sofi le avise» del total nuevo, al cambiar (decisión 31). */
  notify: boolean
}

/**
 * Lo que falta antes de mandarlo (el resto, como el precio mínimo o el stock, lo dice el servidor
 * al calcular el resumen y al guardar).
 */
function orderSchema(editing: boolean, currency: string) {
  return z
    .object({
      chosen: z.custom<ChosenCustomer | null>(),
      customerName: z.string(),
      customerPhone: z.string(),
      channel: z.custom<OrderChannel>(),
      lines: z.array(
        z.object({
          key: z.number(),
          variantId: z.string(),
          quantity: z.string(),
          price: z.string(),
          gift: z.boolean(),
          before: z.string().optional(),
        }),
      ),
      deliveryId: z.string(),
      zone: z.string(),
      deliveryCost: z.string(),
      deliveryCharged: z.string(),
      address: z.string(),
      deliverOn: z.string(),
      paymentId: z.string(),
      paysWith: z.string(),
      notes: z.string(),
      notify: z.boolean(),
    })
    .superRefine((value, ctx) => {
      const say = (path: (string | number)[], message: string) =>
        ctx.addIssue({ code: "custom", path, message })
      if (!editing && !value.chosen && !value.customerName.trim())
        say(["customerName"], "Escribe el nombre de la clienta")
      if (!value.lines.some((line) => line.variantId)) say(["lines"], "Agrega al menos un producto")
      if (!value.deliveryId) say(["deliveryId"], "Elige cómo se entrega")
      if (!editing && !value.paymentId) say(["paymentId"], "Elige cómo paga")
      value.lines.forEach((line, i) => {
        if (line.variantId && !(Number(line.quantity) >= 1))
          say(["lines", i, "quantity"], "Al menos 1")
        if (!line.gift && line.price.trim() && readMoney(line.price, currency) === null)
          say(["lines", i, "price"], "Escribe un monto válido")
      })
      if (value.paysWith.trim() && !readMoney(value.paysWith, currency))
        say(["paysWith"], "Escribe un monto válido, como 300")
    })
}

/** El nombre en el formulario de un dato que el servidor nombra como en el cuerpo. */
const ORDER_FIELDS: Record<string, string> = {
  deliveryMethodId: "deliveryId",
  paymentMethodId: "paymentId",
  deliveryListCents: "deliveryCost",
  deliveryCents: "deliveryCharged",
  paysWithCents: "paysWith",
}

/**
 * «Anotar un pedido» y, con `editing`, «Cambiar» uno que todavía no salió: el mismo formulario, con
 * lo que ya tiene. Al cambiar, la clienta, el canal y el medio de pago siguen siendo los suyos; el
 * resumen lo calcula el servidor con la misma operación que al guardar (el total nuevo, lo pagado
 * y lo que falta o sobra).
 */
export function NewOrderSheet({
  onClose,
  onCreated,
  draft,
  editing,
  dock = true,
}: {
  onClose: () => void
  onCreated: (id: string) => void
  /** Desde la ficha de la clienta: ella elegida y, al repetir, lo de su última compra. */
  draft?: OrderDraft
  editing?: OrderDetail
  /** `false`: encima, sin ceder ancho (la Bandeja ya reparte el suyo). */
  dock?: boolean
}) {
  const { store } = useStoreContext()
  const cur = store.currency
  const queryClient = useQueryClient()
  const sellable = useQuery({
    queryKey: ["para-vender", store.id],
    queryFn: () => api<{ variants: SellableVariant[] }>(`/api/stores/${store.id}/orders/sellable`),
  })
  const lists = useQuery({
    queryKey: ["pagos-y-entregas", store.id],
    queryFn: () =>
      api<{ payments: PaymentMethod[]; deliveries: DeliveryMethod[] }>(
        `/api/stores/${store.id}/payments-and-delivery`,
      ),
  })
  const variants = sellable.data?.variants ?? []
  const deliveries = (lists.data?.deliveries ?? []).filter((d) => d.isActive)
  const payments = (lists.data?.payments ?? []).filter((p) => p.isActive)

  const editingLines = editing ? joinLines(editing.lines) : []
  const nextKey = useRef(editing ? editingLines.length : draft?.lines?.length || 1)
  // Lo que trae al abrirse, una sola vez: el pedido que se cambia o lo de la ficha.
  const [initial] = useState<OrderValues>(() => ({
    chosen: draft?.customer ?? null,
    customerName: "",
    customerPhone: "",
    channel: draft?.channel ?? "other",
    // Al cambiar, una línea negociada guarda su precio acordado; la que iba a su precio, o la que
    // cambia de variante, toma el de hoy.
    lines: editing
      ? editingLines.map((l, i) => ({
          key: i,
          variantId: l.variantId,
          quantity: String(l.quantity),
          // Una variante en dos líneas va sin precio: el servidor conserva el de cada una.
          price:
            l.gift || l.parts > 1 || l.unitCents >= l.autoUnitCents
              ? ""
              : moneyInput(l.unitCents, cur),
          gift: l.gift,
        }))
      : draft?.lines?.length
        ? draft.lines.map((l, key) => ({
            key,
            variantId: l.variantId,
            quantity: String(l.quantity),
            price: "",
            gift: false,
            before: l.text,
          }))
        : [{ key: 0, variantId: "", quantity: "1", price: "", gift: false }],
    deliveryId: editing?.deliveryMethodId ?? draft?.deliveryMethodId ?? "",
    zone: editing?.deliveryZone ?? draft?.zone ?? "",
    deliveryCost: editing ? moneyInput(editing.deliveryListCents, cur) : "",
    deliveryCharged:
      editing &&
      !editing.deliveryFreeByPolicy &&
      editing.deliveryCents !== editing.deliveryListCents
        ? moneyInput(editing.deliveryCents, cur)
        : "",
    address: editing?.address ?? draft?.address ?? "",
    deliverOn: editing ? (editing.deliverOn ?? "") : storeToday(store.timeZone),
    paymentId: draft?.paymentMethodId ?? "",
    paysWith: "",
    notes: "",
    notify: true,
  }))

  const create = useMutation({
    mutationFn: (sentBody: unknown) =>
      api<{ order: OrderDetail }>(
        editing
          ? `/api/stores/${store.id}/orders/${editing.id}/change`
          : `/api/stores/${store.id}/orders`,
        { method: "POST", body: sentBody },
      ),
    onSuccess: async (data) => {
      queryClient.setQueryData(["pedido", store.id, data.order.id], data.order)
      await queryClient.invalidateQueries({ queryKey: ["pedido", store.id, data.order.id] })
      await queryClient.invalidateQueries({ queryKey: ORDERS_KEY(store.id) })
      await queryClient.invalidateQueries({ queryKey: HOME_KEY(store.id) })
      await queryClient.invalidateQueries({ queryKey: ["para-vender", store.id] })
      await queryClient.invalidateQueries({ queryKey: CUSTOMERS_KEY(store.id) })
      await queryClient.invalidateQueries({ queryKey: CUSTOMER_KEY(store.id) })
      toast.success(
        editing ? `Pedido ${data.order.number} cambiado` : `Pedido ${data.order.number} anotado`,
      )
      onCreated(data.order.id)
    },
  })
  const form = useAppForm({
    defaultValues: initial,
    validators: { onSubmit: orderSchema(Boolean(editing), cur) },
    onSubmit: async ({ value }) => {
      await create.mutateAsync(bodyOf(value).sentBody)
    },
  })
  const values = useStore(form.store, (s) => s.values)

  // «Repetir pedido» y «Anotar este carrito»: lo que ya no se vende, se agotó o ya no está
  // encendido queda por elegir, con lo que llevó (o pidió) a la vista. No cuenta como algo escrito.
  const fromCart = Boolean(draft?.cartMessageId)
  const repeating = Boolean(draft?.number) || fromCart
  useEffect(() => {
    if (!repeating || !sellable.data) return
    const ids = new Set(sellable.data.variants.filter(canPick).map((v) => v.id))
    form.setFieldValue(
      "lines",
      form
        .getFieldValue("lines")
        .map((l) => (l.variantId && !ids.has(l.variantId) ? { ...l, variantId: "" } : l)),
      { dontUpdateMeta: true },
    )
  }, [repeating, sellable.data, form])
  useEffect(() => {
    if (!repeating || !lists.data) return
    const on = <T extends { id: string; isActive: boolean }>(rows: T[], id: string) =>
      rows.some((row) => row.id === id && row.isActive)
    const deliveryId = form.getFieldValue("deliveryId")
    if (deliveryId && !on(lists.data.deliveries, deliveryId))
      form.setFieldValue("deliveryId", "", { dontUpdateMeta: true })
    const paymentId = form.getFieldValue("paymentId")
    if (paymentId && !on(lists.data.payments, paymentId))
      form.setFieldValue("paymentId", "", { dontUpdateMeta: true })
  }, [repeating, lists.data, form])

  const delivery = deliveries.find((d) => d.id === values.deliveryId)
  const payment = payments.find((p) => p.id === values.paymentId)

  const money_ = (text: string) => (text.trim() === "" ? null : readMoney(text, cur))
  /**
   * Lo que se manda. Solo van las líneas con producto; `sent[i]` es la posición en pantalla de la
   * línea i que se envía, para poner cada error y cada precio en su línea.
   */
  function bodyOf(v: OrderValues) {
    const sent = v.lines.flatMap((l, i) => (l.variantId ? [i] : []))
    const chosenDelivery = deliveries.find((d) => d.id === v.deliveryId)
    const body = {
      // Con su ficha elegida, el pedido copia su nombre y su teléfono; si no, abre la suya.
      customerId: v.chosen?.id ?? null,
      customerName: v.chosen ? "" : v.customerName,
      customerPhone: v.chosen ? (v.chosen.phone ?? "") : v.customerPhone,
      channel: v.channel,
      address: v.address,
      notes: v.notes,
      lines: v.lines
        .filter((l) => l.variantId)
        .map((l) => ({
          variantId: l.variantId,
          quantity: Number(l.quantity) || 0,
          unitCents: l.gift ? null : money_(l.price),
          gift: l.gift,
        })),
      deliveryMethodId: v.deliveryId,
      zone: chosenDelivery?.cost === "by_zone" ? v.zone || null : null,
      deliveryListCents: chosenDelivery?.cost === "negotiated" ? money_(v.deliveryCost) : null,
      deliveryCents: money_(v.deliveryCharged),
      paymentMethodId: v.paymentId,
      // Solo al recibir en efectivo: con cuánto paga, para el vuelto.
      paysWithCents: cashOnDoor(payments.find((p) => p.id === v.paymentId))
        ? money_(v.paysWith)
        : null,
      deliverOn: v.deliverOn || null,
      // Anotado desde un chat de la Bandeja: queda ligado a ese chat.
      conversationId: draft?.conversationId ?? null,
      // Anotado de su carrito de WhatsApp: el pedido queda ligado a ese mensaje.
      cartMessageId: draft?.cartMessageId ?? null,
    }
    // Lo que se manda al cambiar: lo que se puede cambiar, nada más.
    const changeBody = {
      lines: body.lines,
      deliveryMethodId: body.deliveryMethodId,
      zone: body.zone,
      deliveryListCents: body.deliveryListCents,
      deliveryCents: body.deliveryCents,
      address: body.address,
      deliverOn: body.deliverOn,
      notify: v.notify,
    }
    return { sent, body, sentBody: editing ? changeBody : body }
  }
  const built = bodyOf(values)
  const sent = built.sent
  const sentBody = built.sentBody
  // El resumen lo calcula el servidor, con la misma regla que al guardar.
  const ready =
    built.body.lines.length > 0 && values.deliveryId !== "" && (editing || values.paymentId !== "")
  // Con cuánto paga no cambia el total: escribirlo no vuelve a calcular el resumen.
  const { paysWithCents: _paysWith, ...forQuote } = sentBody as Record<string, unknown>
  const quoteKey = JSON.stringify(forQuote)
  const [debounced, setDebounced] = useState(quoteKey)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(quoteKey), 300)
    return () => clearTimeout(timer)
  }, [quoteKey])
  const quote = useQuery({
    queryKey: ["calcular", store.id, debounced],
    queryFn: () =>
      api<{
        quote: Quote | null
        fields: Record<string, string>
        onDelivery: OnDeliveryCheck | null
      }>(`/api/stores/${store.id}/orders/quote`, {
        method: "POST",
        body: JSON.parse(debounced),
      }),
    enabled: !editing && ready && debounced === quoteKey,
    placeholderData: (previous) => previous,
  })
  // Al cambiar: cómo quedaría, con la misma operación que al guardar (no guarda nada).
  const preview = useQuery({
    queryKey: ["change", store.id, editing?.id, debounced],
    queryFn: () =>
      api<ChangePreview>(`/api/stores/${store.id}/orders/${editing?.id}/change/quote`, {
        method: "POST",
        body: JSON.parse(debounced),
      }),
    enabled: Boolean(editing) && ready && debounced === quoteKey,
    placeholderData: (previous) => previous,
  })

  // Los errores de `lines.N` vuelven a la línea de la pantalla; los demás, a su campo.
  const fieldOf = (key: string): string | undefined => {
    const line = /^lines\.(\d+)\.(\w+)$/.exec(key)
    if (line) {
      const at = sent[Number(line[1])] ?? Number(line[1])
      return `lines[${at}].${line[2] === "unitCents" ? "price" : line[2]}`
    }
    return ORDER_FIELDS[key]
  }
  const surface = useFormSurface(form, { fieldMap: fieldOf })

  // Lo que dice el resumen de un dato (un precio bajo el mínimo, la zona) se dice en su campo,
  // como lo que dice el servidor al guardar; se va al corregirlo o cuando el resumen ya no lo dice.
  const quoted = editing ? preview.data?.fields : quote.data?.fields
  const shownQuote = useRef(new Set<string>())
  // `fieldOf` cambia con cada línea; lo que manda es que llegó otro resumen.
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo cuando llega otro resumen
  useEffect(() => {
    const next: Record<string, string> = {}
    for (const [key, message] of Object.entries(quoted ?? {})) next[fieldOf(key) ?? key] = message
    const gone = shownQuote.current
    clearSubmitErrors(form, (name) => gone.has(name) && !(name in next))
    if (Object.keys(next).length > 0) addSubmitErrors(form, next)
    shownQuote.current = new Set(Object.keys(next))
  }, [quoted, form])

  const q = editing ? undefined : quote.data?.quote
  const quotedLine = (i: number) => q?.lines[sent.indexOf(i)]
  const absorbed = q ? q.deliveryListCents - q.deliveryCents : 0
  const change = editing ? preview.data : undefined
  const changeBalance = change?.balance
  // Al recibir: la regla de la tienda (lo que adelanta, o la que no se cumple), del servidor.
  const onDoor = editing ? null : quote.data?.onDelivery

  return (
    <FormDrawer
      {...surface}
      open
      dock={dock}
      className="data-[swipe-axis=x]:sm:[--drawer-content-width:min(42rem,calc(100vw-2rem))]"
      title={
        editing
          ? `Cambiar el pedido ${editing.number}`
          : draft
            ? `Nuevo pedido para ${draft.customer.name}`
            : "Anotar un pedido"
      }
      description={
        editing
          ? "El mismo pedido, con su número y sus pagos. Lo que cambies queda en su historia, y lo que falte o sobre, en lo que falta cobrar."
          : draft?.number
            ? `Lo mismo de su pedido ${draft.number}, con los precios de hoy. Cambia lo que haga falta.`
            : fromCart
              ? "Lo de su carrito de WhatsApp, con los precios de hoy. Cambia lo que haga falta."
              : draft
                ? "Va a su ficha. Se arma con los mismos precios y límites que usa Sofi."
                : "Para la venta que llegó por otro lado, como una llamada o la tienda. Se arma con los mismos precios y límites que usa Sofi."
      }
      submitLabel={editing ? "Guardar cambios" : "Anotar pedido"}
      onClose={onClose}
    >
      {sellable.isError || lists.isError ? (
        <ErrorState error={sellable.error ?? lists.error} />
      ) : null}
      <FieldGroup>
        {editing ? (
          <p className="text-sm text-muted-foreground">
            {editing.customerName} · paga con {editing.paymentName}. La clienta y el medio de pago
            no cambian aquí.
          </p>
        ) : (
          <FieldSet>
            <FieldLegend>Clienta</FieldLegend>
            {values.chosen ? (
              <ChosenCustomerRow
                customer={values.chosen}
                onChange={() => form.setFieldValue("chosen", null)}
              />
            ) : (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <form.AppField name="customerName">
                    {(field) => <field.TextField label="Nombre" maxLength={120} autoFocus />}
                  </form.AppField>
                  <form.AppField name="customerPhone">
                    {(field) => (
                      <field.TextField
                        label="Teléfono (opcional)"
                        maxLength={30}
                        inputMode="text"
                        placeholder="+51 987 654 321"
                      />
                    )}
                  </form.AppField>
                </div>
                <CustomerMatches
                  name={values.customerName}
                  phone={values.customerPhone}
                  onChoose={(customer) =>
                    // Si su ficha no tiene teléfono, el pedido lleva el que se escribió.
                    form.setFieldValue("chosen", {
                      ...customer,
                      phone: customer.phone ?? (values.customerPhone.trim() || null),
                    })
                  }
                />
              </>
            )}
            <form.AppField name="channel">
              {(field) => (
                <field.Group legend="Por dónde llegó">
                  {(control) => (
                    <RadioChips
                      aria-label="Por dónde llegó"
                      aria-describedby={control.describedBy}
                      invalid={control.invalid}
                      onBlur={control.onBlur}
                      value={field.state.value}
                      onChange={(channel) => field.handleChange(channel)}
                      options={(Object.keys(CHANNELS) as OrderChannel[]).map((value) => ({
                        value,
                        label: CHANNELS[value],
                      }))}
                    />
                  )}
                </field.Group>
              )}
            </form.AppField>
          </FieldSet>
        )}

        <form.AppField name="lines" mode="array">
          {(linesField) => (
            <linesField.Group legend="Productos">
              {() => (
                <>
                  {linesField.state.value.map((line, i) => {
                    const v = variants.find((x) => x.id === line.variantId)
                    const negotiable = v && v.floorUnitCents < v.autoUnitCents
                    return (
                      <div key={line.key} className="flex flex-col gap-3 rounded-lg border p-3">
                        <div className="flex items-start gap-2">
                          <form.AppField
                            name={`lines[${i}].variantId`}
                            listeners={{
                              // Otra variante toma su precio de hoy.
                              onChange: () => form.setFieldValue(`lines[${i}].price`, ""),
                            }}
                          >
                            {(field) => (
                              <field.SelectField
                                className="flex-1"
                                label={`Producto ${i + 1}`}
                                placeholder={
                                  sellable.isPending ? "Cargando el catálogo…" : "Elige el producto"
                                }
                                options={variants.map((x) => ({
                                  value: x.id,
                                  label: sellableLabel(x, money(x.autoUnitCents, cur)),
                                  // Al cambiar se puede: se guarda y no sale hasta que entre.
                                  // Por encargo, con cupo o en preventa se vende sin stock.
                                  disabled: !canPick(x) && !editing,
                                }))}
                              />
                            )}
                          </form.AppField>
                          {linesField.state.value.length > 1 ? (
                            <Button
                              variant="ghost"
                              size="icon"
                              type="button"
                              className="mt-6"
                              aria-label={`Quitar el producto ${i + 1}`}
                              onClick={() => linesField.removeValue(i)}
                            >
                              <Trash2 aria-hidden />
                            </Button>
                          ) : null}
                        </div>
                        {line.before ? (
                          <p className="-mt-1 text-xs text-muted-foreground">
                            {fromCart ? "En su carrito" : "La vez anterior"}: {line.before}.
                            {line.variantId
                              ? ""
                              : fromCart
                                ? " No está en tu catálogo, ya no se vende o se agotó: elige otro."
                                : " Ya no está a la venta o se agotó: elige otro."}
                          </p>
                        ) : null}
                        <div className="grid gap-3 sm:grid-cols-[6rem_minmax(0,1fr)]">
                          <form.AppField name={`lines[${i}].quantity`}>
                            {(field) => <field.TextField label="Cantidad" inputMode="numeric" />}
                          </form.AppField>
                          {line.gift ? (
                            <p className="self-end pb-2 text-sm text-muted-foreground">
                              Va de regalo: sale del margen de lo que compra.
                            </p>
                          ) : (
                            <form.AppField name={`lines[${i}].price`}>
                              {(field) => (
                                <field.Control
                                  label="Precio acordado por unidad"
                                  description={
                                    v
                                      ? negotiable
                                        ? `Vacío: ${money(v.autoUnitCents, cur)}${v.promotion ? ` (${v.promotion})` : ""}. Se negocia hasta ${money(v.floorUnitCents, cur)}.`
                                        : `${money(v.autoUnitCents, cur)}${v.promotion ? ` (${v.promotion})` : ""}. No se negocia.`
                                      : undefined
                                  }
                                >
                                  {(control) => (
                                    <MoneyInput
                                      control={control}
                                      currency={cur}
                                      value={field.state.value}
                                      onChange={field.handleChange}
                                      placeholder={
                                        v
                                          ? moneyInput(
                                              quotedLine(i)?.autoUnitCents ?? v.autoUnitCents,
                                              cur,
                                            )
                                          : ""
                                      }
                                    />
                                  )}
                                </field.Control>
                              )}
                            </form.AppField>
                          )}
                        </div>
                        <form.AppField name={`lines[${i}].gift`}>
                          {(field) => <field.CheckboxField label="De regalo" />}
                        </form.AppField>
                      </div>
                    )
                  })}
                  <Button
                    variant="outline"
                    type="button"
                    className="self-start"
                    onClick={() =>
                      linesField.pushValue({
                        key: nextKey.current++,
                        variantId: "",
                        quantity: "1",
                        price: "",
                        gift: false,
                      })
                    }
                  >
                    <Plus aria-hidden />
                    Agregar otro producto
                  </Button>
                </>
              )}
            </linesField.Group>
          )}
        </form.AppField>

        <FieldSet>
          <FieldLegend>Entrega</FieldLegend>
          <form.AppField
            name="deliveryId"
            listeners={{
              onChange: ({ value }) => {
                form.setFieldValue("zone", "")
                form.setFieldValue("deliveryCharged", "")
                // Por agencia no se paga al recibir: lo elegido así se vuelve a elegir.
                const chosen = payments.find((p) => p.id === form.getFieldValue("paymentId"))
                if (
                  chosen?.collection === "on_delivery" &&
                  deliveries.find((d) => d.id === value)?.type === "ParcelService"
                )
                  form.setFieldValue("paymentId", "")
              },
            }}
          >
            {(field) => (
              <field.SelectField
                label="Forma de entrega"
                placeholder="Elige cómo se entrega"
                // Por agencia nunca se paga al recibir: uno que se paga al recibir no pasa a agencia.
                options={deliveries.map((d) => {
                  const off =
                    editing?.paymentCollection === "on_delivery" && d.type === "ParcelService"
                  return {
                    value: d.id,
                    label: off ? `${d.name} (no, si paga al recibir)` : d.name,
                    disabled: off,
                  }
                })}
              />
            )}
          </form.AppField>
          {delivery?.cost === "by_zone" ? (
            <form.AppField
              name="zone"
              listeners={{ onChange: () => form.setFieldValue("deliveryCharged", "") }}
            >
              {(field) => (
                <field.SelectField
                  label="Zona"
                  placeholder="Elige la zona"
                  options={delivery.zones.map((z) => ({
                    value: z.name,
                    label: `${z.name} — ${money(z.priceCents, cur)}`,
                  }))}
                />
              )}
            </form.AppField>
          ) : null}
          {delivery?.cost === "negotiated" ? (
            <form.AppField name="deliveryCost">
              {(field) => (
                <field.Control
                  label="Cuánto cuesta el envío"
                  description="Se acuerda con el cliente."
                >
                  {(control) => (
                    <MoneyInput
                      control={control}
                      currency={cur}
                      value={field.state.value}
                      onChange={field.handleChange}
                    />
                  )}
                </field.Control>
              )}
            </form.AppField>
          ) : null}
          {delivery && (delivery.cost === "fixed" || delivery.cost === "by_zone") ? (
            <form.AppField name="deliveryCharged">
              {(field) => (
                <field.Control
                  label="Lo que paga de envío (opcional)"
                  description={
                    delivery.maxDiscountCents
                      ? `Vacío: lo que corresponde. Se puede rebajar hasta ${money(delivery.maxDiscountCents, cur)}, del margen.`
                      : "Vacío: lo que corresponde. Este envío no se rebaja."
                  }
                >
                  {(control) => (
                    <MoneyInput
                      control={control}
                      currency={cur}
                      value={field.state.value}
                      onChange={field.handleChange}
                      placeholder={q ? moneyInput(q.deliveryCents, cur) : ""}
                    />
                  )}
                </field.Control>
              )}
            </form.AppField>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_11rem]">
            <form.AppField name="address">
              {(field) => <field.TextField label="Dirección (opcional)" maxLength={300} />}
            </form.AppField>
            <form.AppField name="deliverOn">
              {(field) => (
                <field.Control label="Día de entrega">
                  {(control) => (
                    <DatePickerButton
                      {...control.props}
                      value={field.state.value}
                      onChange={field.handleChange}
                      emptyLabel="Sin día"
                      className="w-full"
                    />
                  )}
                </field.Control>
              )}
            </form.AppField>
          </div>
        </FieldSet>

        {editing ? null : (
          <FieldSet>
            <FieldLegend>Pago</FieldLegend>
            <form.AppField name="paymentId">
              {(field) => (
                <field.SelectField
                  label="Medio de pago"
                  placeholder="Elige cómo paga"
                  description={
                    payment?.collection === "on_delivery" && onDoor?.ok
                      ? onDoor.advanceCents > 0
                        ? `Adelanta ${money(onDoor.advanceCents, cur)} en línea y el resto se cobra en la puerta.`
                        : "Se cobra en la puerta: el pedido queda listo para salir."
                      : undefined
                  }
                  // Por agencia nunca se paga al recibir (gestorIA no puede seguir ese cobro): no se
                  // ofrece. Lo demás de la regla de la tienda avisa abajo y la persona decide.
                  options={payments.map((p) => {
                    const off = p.collection === "on_delivery" && delivery?.type === "ParcelService"
                    return {
                      value: p.id,
                      label: off ? `${p.name} (por agencia se paga antes)` : p.name,
                      disabled: off,
                    }
                  })}
                />
              )}
            </form.AppField>
            {payment?.collection === "on_delivery" && onDoor && !onDoor.ok ? (
              onDoor.code === "agencia" ? (
                <p className="text-sm text-danger">{onDoor.rule} Elige otro medio de pago.</p>
              ) : (
                <OnDeliveryWarning rule={onDoor.rule} />
              )
            ) : null}
            {cashOnDoor(payment) ? (
              <form.AppField name="paysWith">
                {(field) => (
                  <field.Control
                    label="¿Con cuánto paga? (opcional)"
                    description="Si lo dice, quien lo entrega lleva el vuelto."
                    className="max-w-52"
                  >
                    {(control) => (
                      <MoneyInput
                        control={control}
                        currency={cur}
                        value={field.state.value}
                        onChange={field.handleChange}
                      />
                    )}
                  </field.Control>
                )}
              </form.AppField>
            ) : null}
            <form.AppField name="notes">
              {(field) => <field.TextField label="Nota (opcional)" maxLength={500} />}
            </form.AppField>
          </FieldSet>
        )}

        <section
          aria-live="polite"
          className="flex flex-col gap-1 rounded-lg bg-surface-muted px-4 py-3"
        >
          <h3 className="text-sm font-semibold">Resumen</h3>
          {editing ? (
            !ready ? (
              <p className="text-sm text-muted-foreground">
                Elige los productos y la entrega para ver el total nuevo.
              </p>
            ) : change && change.totalCents !== null && changeBalance ? (
              <>
                <Row label="Total nuevo" strong>
                  {money(change.totalCents, cur)}
                </Row>
                {change.totalCents !== editing.totalCents ? (
                  <Row label="Antes">{money(editing.totalCents, cur)}</Row>
                ) : null}
                {changeBalance.confirmedCents > 0 ? (
                  <Row label="Cobrado">{money(changeBalance.confirmedCents, cur)}</Row>
                ) : null}
                {changeBalance.pendingCents > 0 ? (
                  <Row label="Por confirmar">{money(changeBalance.pendingCents, cur)}</Row>
                ) : null}
                {changeBalance.dueCents > 0 &&
                changeBalance.confirmedCents + changeBalance.pendingCents > 0 ? (
                  <Row label="Falta cobrar" strong>
                    {money(changeBalance.dueCents, cur)}
                  </Row>
                ) : null}
                {changeBalance.overCents > 0 ? (
                  <p className="text-xs text-warning">
                    Sobra {money(changeBalance.overCents, cur)} de lo pagado: queda anotado para
                    revisar si se devuelve.
                  </p>
                ) : null}
                {change.stockPending ? (
                  <p className="text-xs text-warning">
                    No alcanza el stock de lo nuevo: se guarda igual y no sale hasta que entre.
                  </p>
                ) : null}
                <p className="text-xs text-muted-foreground">
                  Queda en su historia: {change.changes.join(" · ")}.
                </p>
                {change.onDeliveryWarning ? (
                  <OnDeliveryWarning rule={change.onDeliveryWarning} />
                ) : null}
                {change.totalCents !== editing.totalCents ? (
                  <div className="mt-2 flex flex-col gap-2 rounded-xl border bg-card p-3">
                    <form.AppField name="notify">
                      {(field) => (
                        <field.CheckboxField label={NOTICE_LABEL} description={NOTICE_HELP} />
                      )}
                    </form.AppField>
                    <NoticeText on={values.notify} text={change.notice} />
                  </div>
                ) : null}
              </>
            ) : preview.isFetching || debounced !== quoteKey ? (
              <p className="text-sm text-muted-foreground">Calculando…</p>
            ) : change && Object.keys(change.fields).length > 0 ? (
              <p className="text-sm text-warning">Revisa lo marcado arriba para ver el total.</p>
            ) : (
              <p className="text-sm text-muted-foreground">
                Todavía no cambiaste nada: el total es {money(editing.totalCents, cur)}.
              </p>
            )
          ) : !ready ? (
            <p className="text-sm text-muted-foreground">
              Elige los productos, la entrega y el pago para ver el total.
            </p>
          ) : q ? (
            <>
              <Row label="Productos">{money(q.subtotalCents, cur)}</Row>
              <Row label="Envío">
                {q.deliveryCents === 0 ? "Gratis" : money(q.deliveryCents, cur)}
                {absorbed > 0 ? ` (cuesta ${money(q.deliveryListCents, cur)})` : ""}
              </Row>
              <Row label="Total" strong>
                {money(q.totalCents, cur)}
              </Row>
              {q.marginUsedCents > 0 ? (
                <p className="text-xs text-muted-foreground">
                  Cedes {money(q.marginUsedCents, cur)} de {money(q.marginCents, cur)} de margen
                  {q.discountCents ? `: ${money(q.discountCents, cur)} de descuento` : ""}
                  {absorbed > 0 && !q.deliveryFreeByPolicy
                    ? `, ${money(absorbed, cur)} del envío`
                    : ""}
                  {q.giftCents ? `, ${money(q.giftCents, cur)} en regalo` : ""}. El precio acordado
                  vale 24 horas.
                </p>
              ) : null}
              {q.deliveryFreeByPolicy ? (
                <p className="text-xs text-muted-foreground">
                  Envío gratis: la compra llega al monto de esta forma de entrega.
                </p>
              ) : null}
            </>
          ) : quote.isFetching || debounced !== quoteKey ? (
            <p className="text-sm text-muted-foreground">Calculando…</p>
          ) : (
            <p className="text-sm text-warning">Revisa lo marcado arriba para ver el total.</p>
          )}
        </section>
      </FieldGroup>
    </FormDrawer>
  )
}

/** La clienta elegida: el pedido usa su ficha. «Cambiar» vuelve a buscarla o a escribirla. */
function ChosenCustomerRow({
  customer,
  onChange,
}: {
  customer: ChosenCustomer
  onChange: () => void
}) {
  return (
    <div className="flex items-center gap-3 rounded-lg border p-3">
      <PersonAvatar name={customer.name} className="size-9" decorative />
      <span className="flex min-w-0 flex-1 flex-col text-sm">
        <span className="truncate font-medium">{customer.name}</span>
        <span className="text-xs text-muted-foreground">
          {customer.phone ?? "Sin teléfono"} · el pedido va a su ficha
        </span>
      </span>
      <Button variant="ghost" size="sm" type="button" onClick={onChange}>
        Cambiar
      </Button>
    </div>
  )
}

/**
 * Las clientas que ya están en Clientes y coinciden con lo escrito (tablero 8). Tocar una usa su
 * ficha; si no es ninguna, su ficha se abre al anotar el pedido, en este mismo cajón. Solo
 * sugiere: nunca la elige sola por el nombre o el teléfono.
 */
function CustomerMatches({
  name,
  phone,
  onChoose,
}: {
  name: string
  phone: string
  onChoose: (customer: ChosenCustomer) => void
}) {
  const { store } = useStoreContext()
  const titleId = useId()
  const digits = phone.replace(/\D/g, "")
  const text = digits.length >= 6 ? digits : name.trim().length >= 2 ? name.trim() : ""
  const [debounced, setDebounced] = useState(text)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(text), 300)
    return () => clearTimeout(timer)
  }, [text])
  const found = useQuery({
    queryKey: [...CUSTOMERS_KEY(store.id), debounced],
    queryFn: () =>
      api<CustomerList>(
        `/api/stores/${store.id}/customers?buscar=${encodeURIComponent(debounced)}`,
      ),
    enabled: debounced !== "",
    staleTime: 30_000,
  })
  const matches = debounced ? (found.data?.customers ?? []).slice(0, 5) : []
  return (
    <div aria-live="polite" className="flex flex-col gap-2">
      {matches.length > 0 ? (
        <>
          <p id={titleId} className="text-sm font-medium">
            ¿Es una de ellas?
          </p>
          <ul
            aria-labelledby={titleId}
            className="flex flex-col divide-y overflow-hidden rounded-lg border"
          >
            {matches.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => onChoose({ id: c.id, name: c.name, phone: c.phones[0] ?? null })}
                  className="flex w-full flex-col items-start px-3 py-2 text-left text-sm transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset"
                >
                  <span className="font-medium">{c.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {/* Por dónde llegó la distingue de otra con el mismo nombre y sin teléfono. */}
                    {[
                      channelsText(c.channels),
                      c.phones[0],
                      c.lastZone,
                      purchasesText(c.purchases, c.lastPurchaseAt, store.timeZone),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <FieldDescription>
            Si no es ninguna, su ficha se abre al anotar el pedido.
          </FieldDescription>
        </>
      ) : debounced && found.data ? (
        <FieldDescription>
          No está en Clientes: su ficha se abre al anotar el pedido.
        </FieldDescription>
      ) : null}
    </div>
  )
}
