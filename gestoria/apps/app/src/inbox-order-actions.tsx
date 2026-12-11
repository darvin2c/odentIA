import { Button, cn, toast } from "@shared/ui"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useId, useState } from "react"
import type { OrderChat } from "./customer-sections"
import { courierPickOf, useDeliveryAction, useDeliveryOptions } from "./deliveries"
import { api } from "./lib/api"
import { plural } from "./lib/customers"
import { dayName, type OrderDetail, storeToday } from "./lib/orders"
import { correctionsOf, useOrder, useOrderDrawer } from "./order/drawer"
import { useStoreContext } from "./stores"

/**
 * Lo que se le puede hacer a un pedido desde el panel de la Bandeja, a la vista (lienzo de la
 * Bandeja, tablero 4): confirmar el pago, pedírselo por el chat, elegir quién lo lleva y pedir un
 * cambio o una devolución. Las reglas son las del cajón del pedido (`correctionsOf`) y cada botón
 * abre su acción en el cajón o llama a la misma operación: aquí no se decide nada nuevo.
 */
export function OrderQuickActions({ orderId, chat }: { orderId: string; chat: OrderChat }) {
  const order = useOrder(orderId).data
  if (!order || order.test) return null
  return <QuickActions order={order} chat={chat} />
}

/** Los canales donde el equipo le escribe a la clienta desde la Bandeja. */
const WRITES = new Set<OrderChat["channel"]>(["whatsapp", "instagram", "messenger"])

/** Qué botones tiene el pedido, con lo que puede quien mira. Lo mismo que dice el cajón. */
export function quickActionsOf(
  order: OrderDetail,
  can: (permission: string) => boolean,
  chat: OrderChat,
) {
  const corrections = correctionsOf(order, can)
  const has = (action: string) => corrections.find((c) => c.action === action)
  // La captura que espera, la más vieja primero (como «Te toca»); al confirmarla sigue la otra.
  const pending = order.payments
    .filter((p) => p.status === "to_confirm")
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))[0]
  const unpaid = order.state === "to_pay" || order.state === "to_confirm"
  return {
    /**
     * «Confirmar pago»: la captura que espera, en cualquier paso (el resto que pagó por adelantado
     * con el pedido ya por salir); sin captura y por pagar, anotarla y confirmarla (`proof` sigue a
     * `confirm`).
     */
    confirm: !can("payments.confirm")
      ? null
      : pending
        ? { paymentId: pending.id }
        : unpaid && has("proof")
          ? { paymentId: null }
          : null,
    /** «Pedirle el pago»: el monto y cómo pagar, por este chat. */
    askPayment:
      order.state === "to_pay" &&
      order.balance.dueCents > 0 &&
      WRITES.has(chat.channel) &&
      can("sales.handle"),
    /** «Elegir repartidor» o «Cambiar repartidor», con su reparto propio. */
    courier: has("courier")?.label ?? null,
    /** «Cambio o devolución»: lo entregado que se puede cambiar o devolver. */
    returns: Boolean(has("request_return")),
  }
}

function QuickActions({ order, chat }: { order: OrderDetail; chat: OrderChat }) {
  const { store } = useStoreContext()
  const can = (permission: string) => store.permissions.includes(permission)
  const drawer = useOrderDrawer()
  const queryClient = useQueryClient()
  const [picking, setPicking] = useState(false)
  const listId = useId()
  const actions = quickActionsOf(order, can, chat)
  // Una respuesta del equipo por el mismo camino que los atajos del chat (el servidor arma el texto
  // con el monto y las formas de cobro de la tienda).
  const ask = useMutation({
    mutationFn: () =>
      api(`/api/stores/${store.id}/inbox/${chat.id}/shortcut`, {
        method: "POST",
        body: { id: crypto.randomUUID(), kind: "payment", orderId: order.id },
      }),
    onSuccess: async () => {
      toast.success("Listo: le escribiste el monto y cómo pagar")
      await queryClient.invalidateQueries({ queryKey: ["inbox-thread", store.id] })
    },
  })
  if (!actions.confirm && !actions.askPayment && !actions.courier && !actions.returns) return null
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        {actions.confirm ? (
          <Button
            size="sm"
            className="min-h-11 sm:min-h-8"
            onClick={() =>
              actions.confirm?.paymentId
                ? drawer.open(order.id, "confirm", { payment: actions.confirm.paymentId })
                : drawer.open(order.id, "proof")
            }
          >
            Confirmar pago
          </Button>
        ) : null}
        {actions.askPayment ? (
          <Button
            size="sm"
            variant="outline"
            className="min-h-11 sm:min-h-8"
            disabled={ask.isPending}
            onClick={() => ask.mutate()}
          >
            {ask.isPending ? "Enviando…" : "Pedirle el pago"}
          </Button>
        ) : null}
        {actions.courier ? (
          <Button
            size="sm"
            variant={order.courierName ? "outline" : "default"}
            className="min-h-11 sm:min-h-8"
            aria-expanded={picking}
            aria-controls={listId}
            onClick={() => setPicking((open) => !open)}
          >
            {actions.courier}
          </Button>
        ) : null}
        {actions.returns ? (
          <Button
            size="sm"
            variant="outline"
            className="min-h-11 sm:min-h-8"
            onClick={() => drawer.open(order.id, "request_return")}
          >
            Cambio o devolución
          </Button>
        ) : null}
      </div>
      {ask.isError ? (
        <p role="alert" className="text-xs text-destructive">
          {ask.error.message}
        </p>
      ) : null}
      {actions.courier && picking ? (
        <CourierPicker id={listId} order={order} onDone={() => setPicking(false)} />
      ) : null}
    </div>
  )
}

/**
 * La lista corta de repartidores, con cuántas entregas lleva cada uno ese día (hoy, si ya debía
 * salir): se elige uno y listo, con la misma operación del cajón (`courier`). Escribir otro nombre
 * sigue en el cajón.
 */
function CourierPicker({
  id,
  order,
  onDone,
}: {
  id: string
  order: OrderDetail
  onDone: () => void
}) {
  const { store } = useStoreContext()
  const drawer = useOrderDrawer()
  const today = storeToday(store.timeZone)
  const day = order.deliverOn && order.deliverOn > today ? order.deliverOn : today
  const { couriers, isPending } = useDeliveryOptions()
  const loads = useQuery({
    queryKey: ["lugar-del-dia", store.id, order.id, day],
    queryFn: () =>
      api<{ couriers: { id: string; dayLoad?: number; absent: boolean }[] }>(
        `/api/stores/${store.id}/dispatch/availability?${new URLSearchParams({ day, order: order.id })}`,
      ),
  })
  const action = useDeliveryAction(order.id, onDone)
  const when = dayName(day, today)
  if (isPending) return <p className="text-xs text-muted-foreground">Trayendo repartidores…</p>
  return (
    <div id={id} className="flex flex-col gap-1 rounded-xl border p-1.5 text-sm">
      {couriers.length === 0 ? (
        <p className="px-2 py-1.5 text-muted-foreground">Todavía no hay repartidores.</p>
      ) : (
        <ul className="flex flex-col gap-0.5" aria-label={`Repartidores · ${when}`}>
          {couriers.map((courier) => {
            const place = loads.data?.couriers.find((c) => c.id === courier.id)
            const current = courier.id !== null && courier.id === order.courierId
            const load = place?.dayLoad ?? 0
            return (
              <li key={courier.id ?? courier.userId ?? courier.name}>
                <button
                  type="button"
                  disabled={action.isPending || current}
                  aria-current={current || undefined}
                  className={cn(
                    "flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-2.5 text-left outline-none hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default sm:min-h-9",
                    current && "bg-primary/10 font-medium",
                  )}
                  onClick={() =>
                    action.mutate({
                      path: "courier",
                      body: { courier: courierPickOf(courier) },
                      done: `Listo: lo lleva ${courier.name}`,
                    })
                  }
                >
                  <span className="min-w-0 truncate">{courier.name}</span>
                  <span className="shrink-0 text-xs text-muted-foreground">
                    {place?.absent
                      ? `no viene ${when}`
                      : loads.data
                        ? `${plural(load, "entrega", "entregas")} ${when}`
                        : ""}
                  </span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
      <Button
        size="sm"
        variant="ghost"
        className="min-h-11 justify-start sm:min-h-8"
        onClick={() => drawer.open(order.id, "courier")}
      >
        Otro: escribir el nombre
      </Button>
      {action.isError ? (
        <p role="alert" className="px-2 text-xs text-destructive">
          {action.error.message}
        </p>
      ) : null}
    </div>
  )
}
