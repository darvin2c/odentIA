import { Badge, Button, cn } from "@odentia/ui"
import { ErrorState, PageHeader } from "@odentia/ui-patterns"
import { Link, useParams } from "@tanstack/react-router"
import {
  ArrowLeft,
  Ban,
  Bike,
  CalendarClock,
  Check,
  PencilLine,
  Repeat,
  RotateCcw,
  UserRound,
} from "lucide-react"
import { OrderPageSkeleton } from "../components/skeletons/order"
import { ApiError } from "../lib/api"
import { followText, type OrderAction, taskOf } from "../lib/my-turn"
import { CHANNELS, type OrderDetail, storeToday } from "../lib/orders"
import { money } from "../lib/store"
import { ordersListSearch } from "../orders"
import { StepBadge } from "../parts"
import { useStoreContext } from "../stores"
import { correctionsOf, useOrder, useOrderDrawer } from "./drawer"
import { InvoiceBlock } from "./invoice"
import {
  Balance,
  Cart,
  Customer,
  Delivery,
  FollowUp,
  Links,
  Origin,
  Steps,
  showBalance,
  stamp,
  TestOrderBody,
} from "./parts"
import { CaseBlocks, useFollowCase } from "./return-case"

/**
 * La página del pedido (lienzo de Pedidos, tablero 4; decisiones 23, 27 y 28), en
 * `/s/$id/orders/$orderId`: arriba qué pasa ahora («Te toca: …» con su único botón, solo si
 * le toca a quien mira; si no, «Sigue solo: …»), los pasos a lo ancho con quién y cuándo y, en dos
 * columnas, a la izquierda el carrito, el saldo y la entrega; a la derecha, más ancho, el
 * seguimiento siempre a la vista y, debajo, la clienta y de dónde vino. En el celular, una columna:
 * el pedido, el seguimiento y lo demás. Las correcciones a mano van en el ⋯ del encabezado; todo lo
 * que cambia algo se confirma en el cajón «pedido + lo que toca».
 */
export function OrderPage() {
  const { orderId } = useParams({ strict: false }) as { orderId: string }
  const detail = useOrder(orderId)
  const order = detail.data
  if (detail.isPending) return <OrderPageSkeleton />
  if (!order)
    return (
      <div className="flex flex-col gap-4">
        <BackToList />
        <ErrorState
          title={
            detail.error instanceof ApiError && detail.error.status === 404
              ? "Ese pedido ya no está"
              : undefined
          }
          error={detail.error ?? "No se pudo abrir el pedido"}
          onRetry={() => void detail.refetch()}
        />
      </div>
    )
  // Un pedido de prueba («Probar como clienta») no es una venta: lo que lleva, sin pasos ni acciones.
  if (order.test)
    return (
      <div className="flex flex-col gap-4">
        <BackToList />
        <PageHeader title={`Prueba ${order.number} · ${order.customerName}`} />
        <TestOrderBody order={order} />
      </div>
    )
  return <OrderView order={order} />
}

/** «Volver a Pedidos», a la lista como estaba (su etapa y sus filtros). */
function BackToList() {
  const { store } = useStoreContext()
  return (
    <Link
      to="/s/$id/orders"
      params={{ id: store.id }}
      search={ordersListSearch()}
      className="inline-flex min-h-11 w-fit items-center gap-1.5 self-start rounded-md text-sm font-medium text-primary hover:underline focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30 md:min-h-0"
    >
      <ArrowLeft aria-hidden className="size-4" />
      Volver a Pedidos
    </Link>
  )
}

const ICONS: Partial<Record<OrderAction, typeof Ban>> = {
  change: PencilLine,
  reschedule: CalendarClock,
  courier: Bike,
  cancel: Ban,
  not_delivered: RotateCcw,
  delivered: Check,
  request_return: Repeat,
}

function OrderView({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
  const can = (p: string) => store.permissions.includes(p)
  const drawer = useOrderDrawer()
  const cur = order.currency
  const today = storeToday(store.timeZone)
  const task = order.toDo ? taskOf(order.toDo, (c) => money(c, cur), today) : null
  // El caso del pedido, para decir su paso siguiente cuando no le toca nada a quien mira.
  const followCase = useFollowCase(order)
  const corrections = correctionsOf(order, can)
  const { balance } = order
  const left = (
    <>
      <CaseBlocks order={order} />
      <Cart order={order} />
      {showBalance(order) ? (
        <Balance
          order={order}
          onUndo={(payment) => drawer.open(order.id, "undo", { payment })}
          onWaive={(charge) => drawer.open(order.id, "waive", { charge })}
          onRefund={() => drawer.open(order.id, "money_refund")}
        />
      ) : null}
      <InvoiceBlock order={order} onIssue={() => drawer.open(order.id, "invoice")} />
      <Delivery order={order} />
    </>
  )
  const extras = (
    <>
      <Customer order={order} />
      <Origin order={order} />
    </>
  )
  return (
    <div className="flex min-w-0 flex-col gap-4">
      <BackToList />
      <div className="flex min-w-0 flex-col gap-1.5">
        <PageHeader
          title={`Pedido ${order.number} · ${order.customerName}`}
          menu={corrections.map((c) => {
            const Icon = ICONS[c.action] ?? PencilLine
            return {
              label: c.label,
              icon: <Icon aria-hidden />,
              onSelect: () => drawer.open(order.id, c.action),
            }
          })}
        />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 text-sm text-muted-foreground">
          <span>
            {CHANNELS[order.channel].replace(/ \(.*\)$/, "")} ·{" "}
            {stamp(order.createdAt, store.timeZone)}
          </span>
          <StepBadge step={order.step} />
          {order.test ? <Badge variant="outline">Prueba</Badge> : null}
          {order.origin.kind === "campaign" ? <Badge variant="secondary">Campaña</Badge> : null}
          {order.step === "cancelled" ? null : balance.paid ? (
            <Badge variant="success">Pagado</Badge>
          ) : balance.dueCents > 0 && (order.step !== "to_pay" || balance.confirmedCents > 0) ? (
            <Badge variant="warning">Falta cobrar {money(balance.dueCents, cur)}</Badge>
          ) : null}
          <span className="font-semibold text-foreground tabular-nums">
            {money(order.totalCents, cur)}
          </span>
        </div>
      </div>
      {/* Lo que pasa ahora: el botón principal solo cuando le toca a quien mira. */}
      <div
        role="status"
        className={cn(
          "flex flex-col gap-3 rounded-xl px-4 py-3 text-sm sm:flex-row sm:items-center",
          task ? "bg-warning-soft" : "bg-success-soft/60",
        )}
      >
        <span className="flex min-w-0 flex-1 items-start gap-2.5">
          {task ? (
            <UserRound aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
          ) : (
            <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
          )}
          <span>
            <b>{task ? "Te toca" : followText(order, followCase).label}: </b>
            {task ? task.text : followText(order, followCase).text}
          </span>
        </span>
        {task ? (
          <Button
            className="min-h-11 shrink-0 self-start sm:min-h-10 sm:self-auto"
            onClick={() => order.toDo && drawer.openItem(order.toDo, task.action ?? undefined)}
          >
            {task.button}
          </Button>
        ) : null}
      </div>
      <Steps order={order} />
      <Links order={order} />
      {/* A la derecha, el seguimiento y lo demás, con más ancho; en el celular, después del pedido. */}
      <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,30rem)] lg:gap-5">
        <div className="flex min-w-0 flex-col gap-4">{left}</div>
        <div className="flex min-w-0 flex-col gap-4">
          <FollowUp order={order} />
          {extras}
        </div>
      </div>
    </div>
  )
}
