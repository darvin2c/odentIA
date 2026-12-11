import { Badge, Button, cn } from "@shared/ui"
import { ErrorState, LoadingState } from "@shared/ui-patterns"
import { useQueries, useQuery } from "@tanstack/react-query"
import { ChevronLeft, ChevronRight, type LucideIcon, Package } from "lucide-react"
import { createContext, type ReactNode, type Ref, useEffect, useRef, useState } from "react"
import { type OrderChat, OrderList } from "./customer-sections"
import { OrderQuickActions, quickActionsOf, useAskPayment } from "./inbox-order-actions"
import { api } from "./lib/api"
import type { CustomerDetail } from "./lib/customers"
import { type Balance, type OrderDetail, type OrderState, stateName } from "./lib/orders"
import { money } from "./lib/store"
import { ORDER_KEY, useOrderDrawer } from "./order/drawer"
import { useStoreContext } from "./stores"

/**
 * El panel derecho de la Bandeja, la ficha de la clienta junto al chat: una lista de ítems y, al
 * tocar uno, su contenido en el mismo panel (con «Volver»), sin acordeones que empujen todo hacia
 * abajo. Lo de este archivo es lo que comparten con y sin ficha: el cambio de vista con su foco, la
 * fila de cada ítem, «Ahora» y «Pedidos».
 */

/**
 * Lo que pasa en el chat lleva a su acción en la ficha: «Confirmar pago» bajo una captura abre
 * «Pedidos» con ese pedido a la vista y su pago para decidir (lienzo de la Bandeja, tablero Enlace).
 * Sin proveedor (fuera de la Bandeja), quien lo usa abre el cajón del pedido.
 */
export const ReviewPaymentContext = createContext<((orderId: string) => void) | null>(null)

/** Un pedido de abrir «Pedidos» en un chat; `n` cambia en cada toque aunque sea el mismo pedido. */
export type PanelRequest = { chatId: string; orderId: string; n: number }

export type PanelView =
  | "orders"
  | "known"
  | "argos"
  | "purchases"
  | "write"
  | "campaigns"
  | "history"

/** Qué vista está abierta y cómo cambiarla; el foco va al título al abrir y al ítem al volver. */
export function usePanelView() {
  const [view, setView] = useState<PanelView | null>(null)
  // El pedido que se quiere ver en «Pedidos» (desde «Ahora»).
  const [focusOrder, setFocusOrder] = useState<string | null>(null)
  const items = useRef(new Map<PanelView, HTMLElement | null>())
  const heading = useRef<HTMLHeadingElement | null>(null)
  const last = useRef<PanelView | null>(null)
  // No se roba el foco al montar: solo cuando la persona abrió o volvió.
  const moved = useRef(false)
  useEffect(() => {
    if (!moved.current) return
    if (view) heading.current?.focus()
    else if (last.current) items.current.get(last.current)?.focus()
  }, [view])
  return {
    view,
    focusOrder,
    open: (next: PanelView, orderId?: string) => {
      moved.current = true
      last.current = next
      setFocusOrder(orderId ?? null)
      setView(next)
    },
    back: () => {
      moved.current = true
      setFocusOrder(null)
      setView(null)
    },
    itemRef: (key: PanelView) => (element: HTMLElement | null) => {
      items.current.set(key, element)
    },
    headingRef: heading as Ref<HTMLHeadingElement>,
  }
}
export type Panel = ReturnType<typeof usePanelView>

/** Un ítem de la lista: toda la fila se toca, con lo principal en una línea. */
export function PanelItem({
  panel,
  view,
  icon: Icon,
  title,
  summary,
}: {
  panel: Panel
  view: PanelView
  icon: LucideIcon
  title: string
  summary: string
}) {
  return (
    <li>
      <button
        type="button"
        ref={panel.itemRef(view)}
        onClick={() => panel.open(view)}
        className="group flex min-h-11 w-full items-center gap-3 rounded-lg border bg-card px-3 py-2 text-left outline-none transition-colors hover:bg-muted/60 focus-visible:ring-3 focus-visible:ring-ring/40"
      >
        <Icon aria-hidden className="size-4 shrink-0 text-muted-foreground" />
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="text-sm font-medium">{title}</span>
          <span className="truncate text-xs text-muted-foreground">{summary}</span>
        </span>
        <ChevronRight
          aria-hidden
          className="size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5"
        />
      </button>
    </li>
  )
}

/** Lo abierto ocupa todo el panel: «‹ Volver», el título y su contenido. */
export function PanelDetail({
  panel,
  title,
  action,
  children,
}: {
  panel: Panel
  title: string
  /** Lo que se hace con lo abierto («Editar»), a la altura del título. */
  action?: ReactNode
  children: ReactNode
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-3">
      <header className="flex flex-col gap-1">
        <Button
          variant="ghost"
          size="sm"
          className="-ml-2 min-h-11 self-start sm:min-h-8"
          onClick={panel.back}
        >
          <ChevronLeft aria-hidden />
          Volver
        </Button>
        <div className="flex items-center justify-between gap-2">
          <h3 ref={panel.headingRef} tabIndex={-1} className="text-base font-semibold outline-none">
            {title}
          </h3>
          {action}
        </div>
      </header>
      {children}
    </section>
  )
}

/** Lo que el pedido espera de la persona, con el único botón que corresponde a su estado. */
export type Waiting = {
  kind: "review" | "ask" | "note" | "courier"
  text: string
  button: string
}

/**
 * Qué espera un pedido, o nada: la captura por confirmar, el pago que se le pide, el repartidor
 * que falta. Sale de `quickActionsOf`, con los mismos permisos que mira el cajón.
 */
export function nowOf(
  order: OrderDetail,
  can: (permission: string) => boolean,
  chat: OrderChat,
): Waiting | null {
  if (order.test || order.state === "cancelled") return null
  const actions = quickActionsOf(order, can, chat)
  if (actions.confirm?.paymentId) {
    const payment = order.payments.find((p) => p.id === actions.confirm?.paymentId)
    return {
      kind: "review",
      text: `Llegó su ${payment?.methodName ?? "pago"} · por confirmar`,
      button: "Revisar el pago",
    }
  }
  if (order.state === "to_pay") {
    if (actions.askPayment) return { kind: "ask", text: "Por pagar", button: "Pedirle el pago" }
    if (actions.confirm) return { kind: "note", text: "Por pagar", button: "Anotar un pago" }
  }
  if (order.state === "to_ship" && actions.courier && !order.courierName)
    return { kind: "courier", text: "Sin repartidor", button: actions.courier }
  return null
}

export type OrderSummary = {
  id: string
  number: string
  state: OrderState
  paymentCollection: OrderDetail["paymentCollection"]
  totalCents: number
  currency: string | null
  balance: Balance
}

/** «Ahora»: cada pedido que espera algo de la persona, resaltado y con su botón. */
export function NowSection({
  orders,
  chat,
  panel,
}: {
  orders: OrderSummary[]
  chat: OrderChat
  panel: Panel
}) {
  const { store } = useStoreContext()
  const can = (permission: string) => store.permissions.includes(permission)
  const details = useQueries({
    queries: orders.map((order) => ({
      queryKey: ORDER_KEY(store.id, order.id),
      queryFn: async () =>
        (await api<{ order: OrderDetail }>(`/api/stores/${store.id}/orders/${order.id}`)).order,
    })),
  })
  const rows = orders.flatMap((summary, index) => {
    const detail = details[index]?.data
    const waiting = detail ? nowOf(detail, can, chat) : null
    return detail && waiting ? [{ summary, detail, waiting }] : []
  })
  if (rows.length === 0) return null
  return (
    <section aria-label="Ahora" className="flex flex-col gap-2">
      <h3 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">Ahora</h3>
      {rows.map(({ summary, detail, waiting }) => (
        <NowRow
          key={summary.id}
          summary={summary}
          order={detail}
          waiting={waiting}
          chat={chat}
          panel={panel}
        />
      ))}
    </section>
  )
}

function NowRow({
  summary,
  order,
  waiting,
  chat,
  panel,
}: {
  summary: OrderSummary
  order: OrderDetail
  waiting: Waiting
  chat: OrderChat
  panel: Panel
}) {
  const { store } = useStoreContext()
  const drawer = useOrderDrawer()
  const ask = useAskPayment(order.id, chat.id)
  const onClick = () => {
    if (waiting.kind === "ask") ask.mutate()
    else if (waiting.kind === "note") drawer.open(order.id, "proof")
    else panel.open("orders", order.id)
  }
  return (
    <div className="flex flex-col gap-2 rounded-lg border border-warning/40 bg-warning-soft p-3">
      <div className="flex flex-col">
        <span className="text-sm font-semibold">
          Pedido {summary.number} ·{" "}
          <span className="tabular-nums">
            {money(summary.totalCents, summary.currency ?? store.currency)}
          </span>
        </span>
        <span className="text-sm text-muted-foreground">{waiting.text}</span>
      </div>
      <Button
        size="sm"
        className="min-h-11 self-start sm:min-h-8"
        disabled={ask.isPending}
        onClick={onClick}
      >
        {waiting.kind === "ask" && ask.isPending ? "Enviando…" : waiting.button}
      </Button>
      {ask.isError ? (
        <p role="alert" className="text-xs text-destructive">
          {ask.error.message}
        </p>
      ) : null}
    </div>
  )
}

/** Cuántos pedidos anteriores se ven con sus botones; el resto, en filas que abren el cajón. */
const CARDS_SHOWN = 5

/** «Pedidos»: los de este chat y, en «Anteriores», los demás de la clienta. */
export function OrdersView({
  panel,
  chat,
  chatOrders,
  others,
}: {
  panel: Panel
  chat: OrderChat
  chatOrders: OrderSummary[]
  others: CustomerDetail["orders"]
}) {
  const drawer = useOrderDrawer()
  const cards = others.slice(0, CARDS_SHOWN)
  const rest = others.slice(CARDS_SHOWN)
  return (
    <div className="flex flex-col gap-4">
      <section aria-label="De este chat" className="flex flex-col gap-2.5">
        <h4 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          De este chat
        </h4>
        {chatOrders.length ? (
          chatOrders.map((order) => (
            <OrderCard
              key={order.id}
              order={order}
              chat={chat}
              focused={panel.focusOrder === order.id}
            />
          ))
        ) : (
          <p className="rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">
            Todavía no hay pedidos en este chat.
          </p>
        )}
      </section>
      {others.length ? (
        <section aria-label="Anteriores" className="flex flex-col gap-2.5">
          <h4 className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
            Anteriores
          </h4>
          {cards.map((order) => (
            <OrderCard
              key={order.id}
              order={order}
              chat={chat}
              focused={panel.focusOrder === order.id}
            />
          ))}
          {rest.length ? <OrderList orders={rest} onOpenOrder={drawer.open} /> : null}
        </section>
      ) : null}
    </div>
  )
}

/**
 * Un pedido: su estado y total a la vista, lo que lleva, sus pagos y, debajo, lo que se le puede
 * hacer ahí mismo según cómo va (confirmar el pago, pedírselo, el repartidor, un cambio o devolución).
 */
function OrderCard({
  order: summary,
  chat,
  focused,
}: {
  order: OrderSummary
  chat: OrderChat
  focused: boolean
}) {
  const { store } = useStoreContext()
  const drawer = useOrderDrawer()
  const card = useRef<HTMLElement | null>(null)
  const detail = useQuery({
    queryKey: ORDER_KEY(store.id, summary.id),
    queryFn: async () =>
      (await api<{ order: OrderDetail }>(`/api/stores/${store.id}/orders/${summary.id}`)).order,
  })
  useEffect(() => {
    if (focused) card.current?.scrollIntoView?.({ block: "nearest" })
  }, [focused])
  const state = stateName(summary)
  const settled = summary.state === "delivered" && summary.balance.dueCents === 0
  const can = (permission: string) => store.permissions.includes(permission)
  // La captura por confirmar la muestra su bloque, con todo lo que hay que ver: no se repite aquí.
  const inBlock = detail.data ? quickActionsOf(detail.data, can, chat).confirm?.paymentId : null
  const payments = detail.data?.payments.filter((p) => p.id !== inBlock) ?? []
  return (
    <article
      ref={card}
      className={cn(
        "flex flex-col gap-2 rounded-xl border bg-card p-3 shadow-xs",
        focused && "ring-2 ring-warning/50",
      )}
    >
      <header className="flex items-start justify-between gap-2">
        <button
          type="button"
          className="group flex min-h-11 items-center gap-1.5 rounded-md text-left font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring sm:min-h-0"
          onClick={() => drawer.open(summary.id)}
        >
          <Package className="size-4 text-muted-foreground" aria-hidden />
          Pedido {summary.number}
          <ChevronRight
            className="size-4 text-muted-foreground transition-transform group-hover:translate-x-0.5"
            aria-hidden
          />
        </button>
        <span className="text-sm font-semibold tabular-nums">
          {money(summary.totalCents, summary.currency ?? store.currency)}
        </span>
      </header>
      <Badge
        variant={settled ? "secondary" : "outline"}
        className={cn("w-fit", summary.state === "to_confirm" && "border-warning text-warning")}
      >
        {state}
      </Badge>
      {detail.isPending ? (
        <LoadingState message="Cargando pedido" />
      ) : detail.isError ? (
        <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
      ) : (
        <>
          <ul className="flex flex-col gap-0.5 text-sm">
            {detail.data.lines.map((line) => (
              <li key={line.id} className="flex gap-1.5">
                <span className="tabular-nums text-muted-foreground">{line.quantity} ×</span>
                {line.productName}
              </li>
            ))}
          </ul>
          {payments.length ? (
            <ul className="flex flex-col gap-1.5 border-t pt-2">
              {payments.map((payment) => (
                <PaymentRow key={payment.id} order={detail.data} payment={payment} />
              ))}
            </ul>
          ) : null}
          <OrderQuickActions orderId={summary.id} chat={chat} />
        </>
      )}
    </article>
  )
}

/** Un pago del pedido: lo que es y cómo está. */
function PaymentRow({
  order,
  payment,
}: {
  order: OrderDetail
  payment: OrderDetail["payments"][number]
}) {
  const status = { to_confirm: "Por confirmar", confirmed: "Confirmado", mismatch: "No coincide" }[
    payment.status
  ]
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <span className="flex min-w-0 flex-col">
        <span>
          {payment.methodName} · {money(payment.amountCents, order.currency)}
        </span>
        <span
          className={cn(
            "text-xs",
            payment.status === "confirmed"
              ? "text-muted-foreground"
              : payment.status === "mismatch"
                ? "text-destructive"
                : "text-warning",
          )}
        >
          {status}
        </span>
      </span>
    </li>
  )
}
