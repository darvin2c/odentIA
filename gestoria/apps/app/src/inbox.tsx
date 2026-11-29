import { Button, Textarea } from "@odentia/ui"
import { DetailDrawer, EmptyState, ErrorState, LoadingState } from "@odentia/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { MessageCircle } from "lucide-react"
import { useState } from "react"
import { api } from "./lib/api"
import type { OrderDetail } from "./lib/orders"
import type { ConversationView } from "./lib/sofi"
import { PaymentItem } from "./orders"
import { CustomerPhoto } from "./storefront/chat"
import { StoreHeader, useStoreContext } from "./stores"

type Chat = {
  canReply: boolean
  id: string
  channel: "whatsapp" | "instagram" | "messenger"
  name: string | null
  handler: "sofi" | "person"
  assignedTo: string | null
  reason: string | null
  closedAt: string | null
}
const channels = { whatsapp: "WhatsApp", instagram: "Instagram", messenger: "Messenger" }
const receiptWords = {
  sending: "Envío sin confirmar",
  sent: "Enviado",
  rejected: "No se entregó",
  in_doubt: "En duda · comprueba el chat antes de volver a escribir",
  out_of_window: "No salió · pasaron las 24 horas",
  delivered: "Entregado",
  read: "Leído",
}
const groups = ["Te esperan", "Sofi atiende", "Cerradas"] as const
const groupOf = (chat: Chat) =>
  chat.closedAt ? "Cerradas" : chat.handler === "sofi" ? "Sofi atiende" : "Te esperan"

export function InboxPage() {
  const { store, meId } = useStoreContext()
  if (!store.permissions.includes("sales.handle"))
    return <EmptyState icon={MessageCircle} title="Tu rol no tiene acceso a los chats" />
  return <Inbox key={store.id + meId} />
}

function Inbox() {
  const { store, meId } = useStoreContext()
  const base = `/api/stores/${store.id}`
  const client = useQueryClient()
  const listKey = ["inbox", store.id, meId]
  const [group, setGroup] = useState<(typeof groups)[number]>("Te esperan")
  const [selected, select] = useState<string | null>(null)
  const [sheet, setSheet] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, { text: string; id: string }>>({})
  const introKey = `inbox-intro:${store.id}:${meId}`
  const [intro, showIntro] = useState(() => localStorage.getItem(introKey) !== "seen")
  const list = useQuery({
    queryKey: listKey,
    queryFn: () => api<{ chats: Chat[]; connected: boolean }>(base + "/inbox"),
    refetchInterval: 4000,
  })
  const chat = list.data?.chats.find((row) => row.id === selected)
  const threadKey = ["inbox-thread", store.id, meId, selected]
  const thread = useQuery({
    queryKey: threadKey,
    enabled: Boolean(chat),
    refetchInterval: 4000,
    queryFn: async () =>
      (
        await api<{ conversation: ConversationView }>(
          base + "/conversations/" + selected + "?history=linked",
        )
      ).conversation,
  })
  const action = useMutation({
    mutationFn: (input: { chatId: string; action: string; text?: string; id?: string }) =>
      api(base + "/inbox/" + input.chatId, { method: "POST", body: input }),
    onSuccess: async (_, input) => {
      if (input.action === "reply")
        setDrafts((old) => {
          if (old[input.chatId]?.id !== input.id) return old
          const next = { ...old }
          delete next[input.chatId]
          return next
        })
      await Promise.all([
        client.invalidateQueries({ queryKey: listKey }),
        client.invalidateQueries({ queryKey: ["inbox-thread", store.id, meId, input.chatId] }),
      ])
    },
  })
  const context =
    chat && thread.data ? (
      <>
        <h3 className="font-semibold">{chat.name ?? "Clienta"}</h3>
        {thread.data.orders.length ? (
          thread.data.orders.map((order) => (
            <OrderContext key={order.id} id={order.id} storeId={store.id} />
          ))
        ) : (
          <p className="text-sm">Todavía no hay pedidos en este chat.</p>
        )}
      </>
    ) : null
  return (
    <>
      <StoreHeader title="Bandeja" />
      <div className="grid overflow-hidden rounded-xl border bg-card lg:grid-cols-[17rem_minmax(0,1fr)_18rem]">
        <aside className={`min-w-0 lg:block lg:border-r ${chat ? "hidden" : ""}`}>
          <div className="flex flex-wrap gap-1 p-3" aria-label="Filtrar chats">
            {groups.map((g) => (
              <Button
                key={g}
                size="sm"
                variant={group === g ? "default" : "ghost"}
                aria-pressed={group === g}
                onClick={() => setGroup(g)}
              >
                {g}
              </Button>
            ))}
          </div>
          {intro && (
            <section className="m-3 rounded-lg bg-muted p-3 text-sm">
              <h2 className="font-semibold">Te presentamos a Sofi</h2>
              <p>
                Responde preguntas y anota pedidos dentro del precio que elegiste. Tu equipo
                confirma los pagos.
              </p>
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  localStorage.setItem(introKey, "seen")
                  showIntro(false)
                }}
              >
                Entendido
              </Button>
            </section>
          )}
          {list.isPending ? (
            <LoadingState message="Cargando chats" />
          ) : list.isError ? (
            <ErrorState error={list.error} onRetry={() => void list.refetch()} />
          ) : (
            <>
              {list.data.chats
                .filter((row) => groupOf(row) === group)
                .map((row) => (
                  <button
                    type="button"
                    key={row.id}
                    aria-current={row.id === selected}
                    onClick={() => {
                      select(row.id)
                      setSheet(false)
                      action.reset()
                    }}
                    className="block w-full border-t p-3 text-left hover:bg-muted aria-current:bg-muted"
                  >
                    <strong>{row.name ?? "Clienta"}</strong>
                    <span className="block text-sm">
                      {channels[row.channel]} · {row.reason ?? row.assignedTo ?? groupOf(row)}
                    </span>
                    {drafts[row.id]?.text && (
                      <span className="block truncate text-sm">
                        Borrador · {drafts[row.id]?.text}
                      </span>
                    )}
                  </button>
                ))}
              {!list.data.chats.some((row) => groupOf(row) === group) && (
                <p className="p-4 text-sm">
                  {list.data.chats.length || list.data.connected
                    ? "No hay chats en esta lista."
                    : "Todavía no hay un canal conectado."}
                </p>
              )}
              {!list.data.connected && store.permissions.includes("settings") && (
                <Link
                  className="m-3 underline"
                  to="/s/$id/settings/integrations"
                  params={{ id: store.id }}
                >
                  Ir a Integraciones
                </Link>
              )}
            </>
          )}
        </aside>
        {chat ? (
          <section className="flex min-w-0 flex-col">
            <header className="flex flex-wrap items-center gap-2 border-b p-3">
              <Button className="lg:hidden" variant="ghost" onClick={() => select(null)}>
                Volver a la lista
              </Button>
              <div className="mr-auto">
                <h2 className="font-semibold">{chat.name ?? "Clienta"}</h2>
                <p className="text-sm">
                  {channels[chat.channel]} · {chat.assignedTo ?? groupOf(chat)}
                </p>
              </div>
              <Button
                disabled={action.isPending}
                size="sm"
                variant="outline"
                onClick={() =>
                  action.mutate({
                    chatId: chat.id,
                    action: chat.handler === "sofi" || chat.closedAt ? "take" : "return",
                  })
                }
              >
                {chat.handler === "sofi" || chat.closedAt ? "Atender yo" : "Devolver a Sofi"}
              </Button>
              {!chat.closedAt && (
                <Button
                  disabled={action.isPending}
                  variant="ghost"
                  size="sm"
                  onClick={() => action.mutate({ chatId: chat.id, action: "close" })}
                >
                  Cerrar chat
                </Button>
              )}
              <Button
                className="lg:hidden"
                variant="outline"
                size="sm"
                onClick={() => setSheet(true)}
              >
                Clienta y pedido
              </Button>
            </header>
            <div
              className="flex h-[48dvh] flex-col gap-3 overflow-y-auto bg-muted/40 p-4"
              aria-label="Mensajes"
            >
              {thread.isPending ? (
                <LoadingState message="Cargando conversación" />
              ) : thread.isError ? (
                <ErrorState error={thread.error} onRetry={() => void thread.refetch()} />
              ) : (
                thread.data.messages.map((m) => (
                  <article
                    key={m.id}
                    className={`max-w-[85%] rounded-xl border p-3 text-sm ${m.author === "customer" ? "self-start bg-card" : "self-end bg-accent"}`}
                  >
                    <strong>
                      {m.author === "sofi"
                        ? "Sofi"
                        : m.author === "person"
                          ? "Equipo"
                          : (chat.name ?? "Clienta")}
                    </strong>
                    <p className="whitespace-pre-wrap break-words">{m.text}</p>
                    {m.hasPhoto && (
                      <CustomerPhoto
                        storeId={store.id}
                        conversationId={m.sourceChatId ?? chat.id}
                        messageId={m.id}
                      />
                    )}
                    <small>
                      {m.channel && m.channel !== "test" && channels[m.channel] + " · "}
                      {new Date(m.createdAt).toLocaleTimeString("es", {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                      {m.author !== "customer" &&
                        ` · ${m.delivery === "sent_externally" ? "Enviado desde el canal" : m.receipt ? receiptWords[m.receipt] : "Pendiente de envío"}`}
                    </small>
                  </article>
                ))
              )}
            </div>
            {action.error && (
              <p role="alert" className="p-3">
                {action.error.message}
              </p>
            )}
            {!chat.canReply && (
              <p className="p-3 text-sm">
                Historial de la tienda. El siguiente mensaje de la clienta aparecerá en el chat de
                su cuenta conectada.
              </p>
            )}
            {chat.canReply && !chat.closedAt && (
              <form
                className="flex items-end gap-2 border-t p-3"
                onSubmit={(e) => {
                  e.preventDefault()
                  const draft = drafts[chat.id]
                  if (draft?.text.trim() && !action.isPending)
                    action.mutate({ chatId: chat.id, action: "reply", ...draft })
                }}
              >
                <Textarea
                  aria-label="Respuesta"
                  placeholder="Escribe una respuesta…"
                  value={drafts[chat.id]?.text ?? ""}
                  maxLength={4000}
                  onChange={(e) => {
                    const text = e.target.value
                    setDrafts((old) => ({ ...old, [chat.id]: { text, id: crypto.randomUUID() } }))
                  }}
                />
                <Button type="submit" disabled={action.isPending || !drafts[chat.id]?.text.trim()}>
                  Responder por {channels[chat.channel]}
                </Button>
              </form>
            )}
          </section>
        ) : (
          <div className="hidden min-h-80 items-center justify-center lg:flex">
            Elige un chat para atenderlo.
          </div>
        )}
        <aside className="hidden space-y-3 border-l p-4 lg:block">{context}</aside>
      </div>
      {sheet && (
        <DetailDrawer open title="Clienta y pedido" onClose={() => setSheet(false)}>
          {context}
        </DetailDrawer>
      )}
    </>
  )
}

function OrderContext({ id, storeId }: { id: string; storeId: string }) {
  const detail = useQuery({
    queryKey: ["pedido", storeId, id],
    queryFn: async () =>
      (await api<{ order: OrderDetail }>(`/api/stores/${storeId}/orders/${id}`)).order,
  })
  if (detail.isPending) return <LoadingState message="Cargando pedido" />
  if (detail.isError)
    return <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
  const order = detail.data
  return (
    <section className="space-y-2 border-t py-3">
      <h4 className="font-semibold">Pedido {order.number}</h4>
      {order.lines.map((line) => (
        <p key={line.id} className="text-sm">
          {line.quantity} × {line.productName}
        </p>
      ))}
      {order.payments.map((payment) => (
        <PaymentItem key={payment.id} order={order} payment={payment} />
      ))}
    </section>
  )
}
