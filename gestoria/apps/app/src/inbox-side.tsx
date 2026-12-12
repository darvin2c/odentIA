import { Button } from "@shared/ui"
import { ErrorState, useAppForm, useFormSubmit, useFormSubmitError } from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useMutation, useQuery } from "@tanstack/react-query"
import { Link2, Package } from "lucide-react"
import { useEffect, useRef } from "react"
import type { Chat } from "./inbox-chat"
import { CustomerContext } from "./inbox-context"
import {
  NowSection,
  OrdersView,
  PanelDetail,
  PanelItem,
  type PanelRequest,
  usePanelView,
} from "./inbox-panel"
import { api } from "./lib/api"
import type { CustomerList } from "./lib/customers"
import { dayName, storeToday } from "./lib/orders"
import type { ConversationView } from "./lib/sofi"
import { useStoreContext } from "./stores"

/**
 * «Clienta y pedido»: con quién se habla y lo que compró, al lado de la conversación en la
 * computadora y en su cajón en el teléfono. Es lo mismo en los dos. Arriba lo que espera una
 * persona («Ahora»), y debajo una lista de ítems: cada uno se abre en este mismo panel, con
 * «Volver». Al cambiar de chat vuelve a la lista.
 */
export function CustomerPanel(props: {
  chat: Chat
  orders: ConversationView["orders"]
  base: string
  busy: boolean
  onUnlink: () => void
  linked: () => void
  /** «Confirmar pago» en el chat: abre «Pedidos» con ese pedido. */
  request?: PanelRequest | null
}) {
  return <PanelBody key={props.chat.id} {...props} />
}

/** Hasta cuándo se le puede escribir por WhatsApp, que solo deja 24 horas desde su último mensaje. */
function windowTextOf(chat: Chat, timeZone: string): string | null {
  if (chat.channel !== "whatsapp" || !chat.lastCustomerAt) return null
  const end = new Date(new Date(chat.lastCustomerAt).getTime() + 24 * 3_600_000)
  if (end.getTime() <= Date.now()) return "Pasaron 24 h: solo con un mensaje aprobado"
  const day = dayName(storeToday(timeZone, end), storeToday(timeZone))
  const time = new Intl.DateTimeFormat("es", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(end)
  return `Puedes escribirle hasta ${day} ${time}`
}

function PanelBody({
  chat,
  orders,
  base,
  busy,
  onUnlink,
  linked,
  request,
}: {
  chat: Chat
  orders: ConversationView["orders"]
  base: string
  busy: boolean
  onUnlink: () => void
  linked: () => void
  request?: PanelRequest | null
}) {
  const { store } = useStoreContext()
  const panel = usePanelView()
  const { open } = panel
  const asked = request?.chatId === chat.id ? request : null
  // biome-ignore lint/correctness/useExhaustiveDependencies: cada toque (`n`) abre otra vez, aunque sea el mismo pedido.
  useEffect(() => {
    if (asked) open("orders", asked.orderId)
  }, [asked?.n])
  const orderChat = { id: chat.id, channel: chat.channel }
  // Lo que se hace con el vínculo: quitar el manual o, sin ficha, vincularla.
  const top = (
    <>
      {chat.customerId && chat.explicitlyLinked ? (
        <Button
          size="sm"
          variant="ghost"
          className="-ml-2 min-h-11 self-start sm:min-h-8"
          disabled={busy}
          onClick={onUnlink}
        >
          Quitar vínculo manual
        </Button>
      ) : null}
      {chat.customerId ? null : (
        <LinkCustomer key={chat.id} base={base} chatId={chat.id} linked={linked} />
      )}
    </>
  )
  // El chat solo, sin ficha (o mientras llega): sus pedidos y nada más.
  const chatOnly = panel.view ? (
    <PanelDetail panel={panel} title="Pedidos">
      <OrdersView panel={panel} chat={orderChat} chatOrders={orders} others={[]} />
    </PanelDetail>
  ) : (
    <div className="flex flex-col gap-4 text-sm">
      <div className="flex flex-col gap-1.5">
        <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          La clienta
        </p>
        {chat.customerId ? null : (
          <p className="text-muted-foreground">Sin ficha vinculada todavía</p>
        )}
        {top}
      </div>
      <NowSection orders={orders} chat={orderChat} panel={panel} />
      <ul className="flex flex-col gap-2">
        <PanelItem
          panel={panel}
          view="orders"
          icon={Package}
          title="Pedidos"
          summary={
            orders.length
              ? `${orders.filter((o) => o.state !== "delivered" && o.state !== "cancelled").length} en curso`
              : "Todavía no hay pedidos en este chat"
          }
        />
      </ul>
    </div>
  )
  if (!chat.customerId) return chatOnly
  return (
    <CustomerContext
      customerId={chat.customerId}
      chat={orderChat}
      chatName={chat.name}
      chatOrders={orders}
      panel={panel}
      top={top}
      windowText={windowTextOf(chat, store.timeZone)}
      fallback={chatOnly}
    />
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
