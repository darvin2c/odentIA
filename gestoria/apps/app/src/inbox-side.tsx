import { Avatar, AvatarFallback, Badge, Button, cn } from "@shared/ui"
import {
  ErrorState,
  LoadingState,
  useAppForm,
  useFormSubmit,
  useFormSubmitError,
} from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useMutation, useQuery } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { ChevronRight, Link2, Package, UserRound } from "lucide-react"
import { useId, useRef } from "react"
import { ChannelIcon, type Chat, channels, initials } from "./inbox-chat"
import { api } from "./lib/api"
import type { CustomerList } from "./lib/customers"
import { type OrderDetail, stateName } from "./lib/orders"
import type { ConversationView } from "./lib/sofi"
import { money } from "./lib/store"
import { useOrderDrawer } from "./order/drawer"
import { useStoreContext } from "./stores"

/**
 * «Clienta y pedido»: con quién se habla y lo que compró en este chat, al lado de la conversación
 * en la computadora y en su cajón en el teléfono. Es lo mismo en los dos.
 */
export function CustomerPanel({
  chat,
  orders,
  base,
  busy,
  onUnlink,
  linked,
}: {
  chat: Chat
  orders: ConversationView["orders"]
  base: string
  busy: boolean
  onUnlink: () => void
  linked: () => void
}) {
  const { store } = useStoreContext()
  // El panel se arma dos veces en el celular (columna oculta y cajón): ids propios de cada copia.
  const ids = useId()
  return (
    <div className="flex flex-col gap-5">
      <section
        aria-labelledby={`${ids}-clienta`}
        className="flex flex-col items-center gap-2 text-center"
      >
        <Avatar className="size-14 text-lg">
          <AvatarFallback className="bg-primary/10 font-semibold text-primary">
            {initials(chat.name, chat.channel)}
          </AvatarFallback>
        </Avatar>
        <div className="flex flex-col items-center gap-0.5">
          <h3 id={`${ids}-clienta`} className="font-semibold">
            {chat.name ?? "Clienta"}
          </h3>
          <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
            <ChannelIcon channel={chat.channel} className="size-3.5" />
            {channels[chat.channel]}
          </span>
        </div>
        {chat.customerId ? (
          <div className="flex flex-wrap justify-center gap-2">
            <Button
              size="sm"
              variant="outline"
              className="min-h-11 sm:min-h-8"
              render={
                <Link
                  to="/s/$id/customers/$customerId"
                  params={{ id: store.id, customerId: chat.customerId }}
                />
              }
            >
              <UserRound className="size-4" aria-hidden />
              Ver ficha de la clienta
            </Button>
            {chat.explicitlyLinked && (
              <Button
                size="sm"
                variant="ghost"
                className="min-h-11 sm:min-h-8"
                disabled={busy}
                onClick={onUnlink}
              >
                Quitar vínculo manual
              </Button>
            )}
          </div>
        ) : (
          <LinkCustomer key={chat.id} base={base} chatId={chat.id} linked={linked} />
        )}
      </section>
      <section aria-labelledby={`${ids}-pedidos`} className="flex flex-col gap-2.5">
        <h3
          id={`${ids}-pedidos`}
          className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"
        >
          Pedidos de este chat
        </h3>
        {orders.length ? (
          orders.map((order) => <OrderCard key={order.id} order={order} />)
        ) : (
          <p className="rounded-xl border border-dashed p-4 text-center text-sm text-muted-foreground">
            Todavía no hay pedidos en este chat.
          </p>
        )}
      </section>
    </div>
  )
}

/** Un pedido del chat: su estado y total a la vista, lo que lleva y sus pagos debajo. */
function OrderCard({ order: summary }: { order: ConversationView["orders"][number] }) {
  const { store } = useStoreContext()
  const drawer = useOrderDrawer()
  const detail = useQuery({
    queryKey: ["pedido", store.id, summary.id],
    queryFn: async () =>
      (await api<{ order: OrderDetail }>(`/api/stores/${store.id}/orders/${summary.id}`)).order,
  })
  const state = stateName(summary)
  const settled = summary.state === "delivered" && summary.balance.dueCents === 0
  return (
    <article className="flex flex-col gap-2 rounded-xl border bg-card p-3 shadow-xs">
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
          {detail.data.payments.length ? (
            <ul className="flex flex-col gap-1.5 border-t pt-2">
              {detail.data.payments.map((payment) => (
                <PaymentRow key={payment.id} order={detail.data} payment={payment} />
              ))}
            </ul>
          ) : null}
        </>
      )}
    </article>
  )
}

/** Un pago del pedido: lo que es y, si espera a una persona, el cajón común para confirmarlo. */
function PaymentRow({
  order,
  payment,
}: {
  order: OrderDetail
  payment: OrderDetail["payments"][number]
}) {
  const drawer = useOrderDrawer()
  const { store } = useStoreContext()
  const canConfirm = store.permissions.includes("payments.confirm")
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
      {payment.status === "to_confirm" && canConfirm ? (
        <Button
          size="sm"
          className="min-h-11 sm:min-h-8"
          onClick={() => drawer.open(order.id, "confirm", { payment: payment.id })}
        >
          Ver y confirmar
        </Button>
      ) : null}
    </li>
  )
}

function LinkCustomer({
  base,
  chatId,
  linked,
}: {
  base: string
  chatId: string
  linked: () => void
}) {
  // Sin lista a la vista, lo que falta se dice en «Buscar clienta»; con la lista, en la ficha.
  const listShown = useRef(false)
  const form = useAppForm({
    defaultValues: { query: "", customerId: "" },
    validators: {
      onSubmit: ({ value }) =>
        value.customerId
          ? undefined
          : {
              fields: {
                [listShown.current ? "customerId" : "query"]:
                  "Busca a la clienta y elige su ficha comprobada.",
              },
            },
    },
    onSubmit: async ({ value }) => {
      await link.mutateAsync(value.customerId)
    },
  })
  const query = useStore(form.store, (state) => state.values.query)
  const people = useQuery({
    queryKey: ["inbox-customers", base, query],
    enabled: query.trim().length >= 2,
    queryFn: () => api<CustomerList>(`${base}/customers?q=${encodeURIComponent(query.trim())}`),
  })
  const link = useMutation({
    mutationFn: (customerId: string) =>
      api(`${base}/inbox/${chatId}`, {
        method: "POST",
        body: { action: "link_customer", customerId },
      }),
    onSuccess: linked,
  })
  listShown.current = Boolean(people.data)
  const submit = useFormSubmit(form, { fieldMap: () => "customerId" })
  const error = useFormSubmitError(form)
  return (
    <details className="group w-full rounded-xl border bg-card text-left text-sm">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-center gap-1.5 rounded-xl px-3 font-medium text-primary hover:bg-muted/60 [&::-webkit-details-marker]:hidden">
        <Link2 className="size-4" aria-hidden />
        Vincular con su ficha
      </summary>
      <div className="flex flex-col gap-3 border-t p-3">
        <p className="text-muted-foreground">
          Comprueba con quién hablas. Sofi podrá consultar los chats y pedidos de esa ficha en esta
          tienda.
        </p>
        <form noValidate onSubmit={submit} className="flex flex-col gap-3">
          <form.AppField
            name="query"
            // Otra búsqueda, otra lista: la ficha elegida de la anterior ya no vale.
            listeners={{ onChange: () => form.setFieldValue("customerId", "") }}
          >
            {(field) => <field.TextField label="Buscar clienta" />}
          </form.AppField>
          {people.isError && (
            <ErrorState error={people.error} onRetry={() => void people.refetch()} />
          )}
          {people.data && (
            <form.AppField name="customerId">
              {(field) => (
                <field.SelectField
                  label="Ficha de la tienda"
                  placeholder="Elige la ficha comprobada"
                  options={[
                    { value: "", label: "Elige la ficha comprobada" },
                    ...people.data.customers.map((c) => ({
                      value: c.id,
                      label: `${c.name} · ${c.phones[0] ?? "Sin celular"}`,
                    })),
                  ]}
                />
              )}
            </form.AppField>
          )}
          {error && (
            <p role="alert" className="text-destructive">
              {error}
            </p>
          )}
          <Button
            type="submit"
            size="sm"
            className="min-h-11 self-start sm:min-h-8"
            disabled={link.isPending}
          >
            Confirmar vínculo
          </Button>
        </form>
      </div>
    </details>
  )
}
