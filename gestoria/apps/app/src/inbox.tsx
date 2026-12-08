import { Button, Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@shared/ui"
import {
  DetailDrawer,
  EmptyState,
  ErrorState,
  LoadingState,
  useAppForm,
  useFormSubmit,
  useFormSubmitError,
} from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { MessageCircle } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { SofiWaits } from "./inbox-questions"
import { api } from "./lib/api"
import type { CustomerList } from "./lib/customers"
import { receiptWords } from "./lib/message-delivery"
import type { OrderDetail } from "./lib/orders"
import type { ConversationView, WhatsAppBit } from "./lib/sofi"
import { money } from "./lib/store"
import { useOrderDrawer } from "./order/drawer"
import { CustomerPhoto } from "./storefront/chat"
import { StoreHeader, useStoreContext } from "./stores"

type Chat = {
  explicitlyLinked: boolean
  customerId: string | null
  canReply: boolean
  lastCustomerAt: string | null
  id: string
  channel: "whatsapp" | "instagram" | "messenger" | "web"
  name: string | null
  handler: "sofi" | "person"
  preview: string | null
  updatedAt: string
  assignedToMe: boolean
  assignedTo: string | null
  reason: string | null
  closedAt: string | null
}
const channels = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  messenger: "Messenger",
  web: "Web",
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
  const [files, setFiles] = useState<Record<string, { id: string; file: File }>>({})
  const [drafts, setDrafts] = useState<
    Record<string, { text: string; id: string; template?: { name: string; language: string } }>
  >({})
  const introKey = `inbox-intro:${store.id}:${meId}`
  const [intro, showIntro] = useState(() => {
    try {
      return localStorage.getItem(introKey) !== "seen"
    } catch {
      // Con el almacenamiento bloqueado la Bandeja abre igual.
      return true
    }
  })
  const list = useQuery({
    queryKey: listKey,
    queryFn: () =>
      api<{ chats: Chat[]; connected: boolean; whatsappLostAt?: string | null }>(base + "/inbox"),
    refetchInterval: 4000,
  })
  const chat = list.data?.chats.find((row) => row.id === selected)
  const attachment = chat && files[chat.id]
  const upload = useMutation({
    mutationFn: async ({ chatId, id, file }: { chatId: string; id: string; file: File }) => {
      const form = new FormData()
      form.set("file", file)
      await api(`${base}/inbox/${chatId}/attachments/${id}`, { method: "POST", form })
    },
    onSuccess: async (_, input) => {
      setFiles((previous) => {
        if (previous[input.chatId]?.id !== input.id) return previous
        const next = { ...previous }
        delete next[input.chatId]
        return next
      })
      await client.invalidateQueries({ queryKey: listKey })
      await client.invalidateQueries({ queryKey: ["inbox-thread", store.id, meId, input.chatId] })
    },
  })
  const outsideWindow =
    chat && (!chat.lastCustomerAt || Date.now() - Date.parse(chat.lastCustomerAt) >= 86_400_000)
  const needsTemplate =
    outsideWindow && (!chat || chat.channel !== "whatsapp" || !drafts[chat.id]?.template)
  const related = chat?.customerId
    ? list.data?.chats.filter((row) => row.customerId === chat.customerId)
    : []
  const visible = (list.data?.chats ?? []).filter((row) => groupOf(row) === group)
  const seen = new Set<string>()
  const attentions = visible.filter((row) => {
    const key = row.customerId ?? row.id
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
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
  // «Enviar el pedido» y «Pedir ubicación» (decisión 12): una respuesta del equipo.
  const shortcut = useMutation({
    mutationFn: (input: { chatId: string; kind: "order" | "location" }) =>
      api(base + "/inbox/" + input.chatId + "/shortcut", {
        method: "POST",
        body: { id: crypto.randomUUID(), kind: input.kind },
      }),
    onSuccess: async (_, input) => {
      await client.invalidateQueries({ queryKey: listKey })
      await client.invalidateQueries({ queryKey: ["inbox-thread", store.id, meId, input.chatId] })
    },
  })
  const action = useMutation({
    mutationFn: (input: { chatId: string; action: string }) =>
      api(base + "/inbox/" + input.chatId, { method: "POST", body: input }),
    onSuccess: async (_, input) => {
      await Promise.all([
        client.invalidateQueries({ queryKey: listKey }),
        client.invalidateQueries({ queryKey: ["inbox-thread", store.id, meId, input.chatId] }),
      ])
    },
  })
  // La respuesta tiene su propia mutación: su error sale junto a «Responder», no en el aviso de «Atender yo».
  const reply = useMutation({
    mutationFn: (input: {
      chatId: string
      id: string
      text: string
      template?: { name: string; language: string }
    }) =>
      api(base + "/inbox/" + input.chatId, { method: "POST", body: { action: "reply", ...input } }),
    onSuccess: async (_, input) => {
      // Solo se limpia si no se escribió nada más mientras salía: el `id` cambia con cada tecla.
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
        {chat.explicitlyLinked && (
          <Button
            size="sm"
            variant="outline"
            disabled={action.isPending}
            onClick={() => action.mutate({ chatId: chat.id, action: "unlink_customer" })}
          >
            Quitar vínculo manual
          </Button>
        )}
        {chat.customerId ? (
          <a className="text-sm underline" href={`/s/${store.id}/customers/${chat.customerId}`}>
            Ver ficha de la clienta
          </a>
        ) : (
          <LinkCustomer
            key={chat.id}
            base={base}
            chatId={chat.id}
            linked={() => {
              void list.refetch()
              void thread.refetch()
            }}
          />
        )}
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
      {list.data?.whatsappLostAt ? (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-destructive/40 bg-destructive/5 px-4 py-3 text-sm"
        >
          <p>
            <b>WhatsApp está desconectado</b> desde {untilWords(list.data.whatsappLostAt, 0)}. Los
            chats nuevos no están llegando.
            {store.permissions.includes("settings") ? "" : " Avísale al dueño."}
          </p>
          {store.permissions.includes("settings") ? (
            <Link
              className="inline-flex min-h-11 items-center font-medium text-primary hover:underline"
              to="/s/$id/settings/integrations/whatsapp"
              params={{ id: store.id }}
            >
              Volver a conectar
            </Link>
          ) : null}
        </div>
      ) : null}
      <fieldset
        className={`mb-3 flex w-fit flex-wrap gap-1 rounded-full bg-muted p-1 ${chat ? "hidden lg:flex" : ""}`}
        aria-label="Filtrar chats"
      >
        {groups.map((g) => (
          <Button
            className="min-h-11"
            key={g}
            size="sm"
            variant={group === g ? "default" : "ghost"}
            aria-pressed={group === g}
            onClick={() => setGroup(g)}
          >
            {g}
          </Button>
        ))}
      </fieldset>
      <SofiWaits />
      {intro && (
        <section
          className={`mb-3 flex flex-wrap items-center gap-3 rounded-xl border bg-card p-3 text-sm ${chat ? "hidden lg:flex" : ""}`}
        >
          <h2 className="font-semibold">Te presentamos a Sofi</h2>
          <p>Responde preguntas y anota pedidos. Tu equipo confirma los pagos.</p>
          <Button
            size="sm"
            className="min-h-11"
            variant="outline"
            onClick={() => {
              showIntro(false)
              try {
                localStorage.setItem(introKey, "seen")
              } catch {
                // Sin almacenamiento vuelve a salir la próxima vez.
              }
            }}
          >
            Entendido
          </Button>
        </section>
      )}
      <div className="grid overflow-hidden rounded-xl border bg-card lg:grid-cols-[minmax(15rem,23%)_minmax(0,1fr)_minmax(16rem,24%)] [&_button]:min-h-11">
        <aside className={`min-w-0 lg:block lg:border-r ${chat ? "hidden" : ""}`}>
          {list.isPending ? (
            <LoadingState message="Cargando chats" />
          ) : list.isError ? (
            <ErrorState error={list.error} onRetry={() => void list.refetch()} />
          ) : (
            <>
              {attentions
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
                    {!drafts[row.id]?.text && row.preview && (
                      <span className="block truncate text-sm text-muted-foreground">
                        {row.preview}
                      </span>
                    )}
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
                {related && related.length > 1 && (
                  <div className="text-sm">
                    Responder en{" "}
                    <Select
                      items={Object.fromEntries(
                        related.map((row) => [
                          row.id,
                          channels[row.channel] + (row.canReply ? "" : " · historial"),
                        ]),
                      )}
                      value={chat.id}
                      onValueChange={(next) => next && select(String(next))}
                    >
                      <SelectTrigger aria-label="Canal de respuesta" className="inline-flex w-auto">
                        <SelectValue />
                      </SelectTrigger>
                      <SelectContent>
                        {related.map((row) => (
                          <SelectItem key={row.id} value={row.id} data-value={row.id}>
                            {channels[row.channel]}
                            {row.canReply ? "" : " · historial"}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>
              <Button
                disabled={action.isPending}
                size="sm"
                variant="outline"
                onClick={() =>
                  action.mutate({
                    chatId: chat.id,
                    action: !chat.assignedToMe || chat.closedAt ? "take" : "return",
                  })
                }
              >
                {!chat.assignedToMe || chat.closedAt ? "Atender yo" : "Devolver a Sofi"}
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
            <section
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
                    {m.whatsapp?.kind === "order_button" ? (
                      <p className="whitespace-pre-wrap break-words">{m.whatsapp.body}</p>
                    ) : m.whatsapp?.kind === "location" ||
                      m.whatsapp?.kind === "cart" ||
                      m.whatsapp?.kind === "tapped" ? null : (
                      <p className="whitespace-pre-wrap break-words">{m.text}</p>
                    )}
                    {m.whatsapp ? (
                      <WhatsAppPiece bit={m.whatsapp} currency={store.currency} />
                    ) : null}
                    {m.hasPhoto && (
                      <CustomerPhoto
                        storeId={store.id}
                        conversationId={m.sourceChatId ?? chat.id}
                        messageId={m.id}
                      />
                    )}
                    {m.attachment && (
                      <Attachment
                        path={
                          base +
                          "/conversations/" +
                          (m.sourceChatId ?? chat.id) +
                          "/attachments/" +
                          m.id
                        }
                        file={m.attachment}
                      />
                    )}
                    <small>
                      {m.channel && m.channel !== "test" && channels[m.channel] + " · "}
                      {new Date(m.createdAt).toLocaleTimeString("es", {
                        hour: "2-digit",
                        minute: "2-digit",
                      })}
                      {m.author !== "customer" &&
                        ` · ${m.delivery === "web" ? "Respondido en la web" : m.delivery === "sent_externally" ? "Enviado desde el canal" : m.receipt ? receiptWords[m.receipt] : "Pendiente de envío"}`}
                    </small>
                  </article>
                ))
              )}
            </section>
            {action.error && (
              <p role="alert" className="p-3">
                {action.error.message}
              </p>
            )}
            {!chat.closedAt && !chat.canReply && (
              <p className="p-3 text-sm">
                {chat.channel === "web"
                  ? "Es del chat de la web: desde aquí no se responde. La clienta sigue por tu WhatsApp."
                  : "Este chat conserva el historial. Para responder, abre el chat de la cuenta conectada."}
              </p>
            )}
            {!chat.closedAt && chat.canReply && outsideWindow && (
              <p className="p-3 text-sm">
                {chat.channel === "whatsapp"
                  ? "Pasaron 24 horas desde su último mensaje. Elige un mensaje aprobado para escribirle."
                  : "Pasaron 24 horas desde su último mensaje. Podrás responder cuando la clienta vuelva a escribir."}
              </p>
            )}
            {chat.channel === "whatsapp" && chat.canReply && !chat.closedAt && (
              <TemplatePicker
                key={chat.id}
                path={base + "/inbox/" + chat.id + "/templates"}
                choose={(text, name, language) =>
                  setDrafts((old) => ({
                    ...old,
                    [chat.id]: { text, template: { name, language }, id: crypto.randomUUID() },
                  }))
                }
              />
            )}
            {chat.canReply && !chat.closedAt && (
              <ReplyForm
                key={chat.id}
                chat={chat}
                draft={drafts[chat.id]}
                needsTemplate={!!needsTemplate}
                onDraft={(draft) => setDrafts((old) => ({ ...old, [chat.id]: draft }))}
                send={(input) => reply.mutateAsync(input)}
                busy={reply.isPending}
              />
            )}
            {chat.canReply && !chat.closedAt && !outsideWindow && (
              <div className="flex flex-wrap items-center gap-2 p-3">
                {chat.channel === "whatsapp" ? (
                  <>
                    <Button
                      variant="outline"
                      className="min-h-11"
                      disabled={shortcut.isPending}
                      onClick={() => shortcut.mutate({ chatId: chat.id, kind: "order" })}
                    >
                      Enviar el pedido
                    </Button>
                    <Button
                      variant="outline"
                      className="min-h-11"
                      disabled={shortcut.isPending}
                      onClick={() => shortcut.mutate({ chatId: chat.id, kind: "location" })}
                    >
                      Pedir ubicación
                    </Button>
                  </>
                ) : null}
                {chat.lastCustomerAt ? (
                  <span className="text-sm text-muted-foreground">
                    Puedes escribirle hasta {untilWords(chat.lastCustomerAt)}
                  </span>
                ) : null}
                <label className="inline-flex min-h-11 cursor-pointer items-center rounded border px-3 py-2 text-sm focus-within:outline">
                  Adjuntar archivo
                  <input
                    className="sr-only"
                    type="file"
                    accept="image/jpeg,image/png,image/webp,audio/ogg,audio/mpeg,audio/wav,audio/mp4,application/pdf"
                    onChange={(e) => {
                      const file = e.currentTarget.files?.[0]
                      if (file)
                        setFiles((previous) => ({
                          ...previous,
                          [chat.id]: { file, id: crypto.randomUUID() },
                        }))
                      e.currentTarget.value = ""
                      upload.reset()
                    }}
                  />
                </label>
                {attachment && (
                  <>
                    <span className="max-w-full truncate text-sm">{attachment.file.name}</span>
                    <Button
                      disabled={upload.isPending}
                      onClick={() => upload.mutate({ chatId: chat.id, ...attachment })}
                    >
                      Enviar archivo
                    </Button>
                    <Button
                      variant="ghost"
                      disabled={upload.isPending}
                      onClick={() =>
                        setFiles((previous) => {
                          const next = { ...previous }
                          delete next[chat.id]
                          return next
                        })
                      }
                    >
                      Quitar
                    </Button>
                  </>
                )}
                {upload.isError && upload.variables.chatId === chat.id && (
                  <p role="alert">{upload.error.message}</p>
                )}
                {shortcut.isError && shortcut.variables.chatId === chat.id && (
                  <p role="alert" className="w-full text-sm text-destructive">
                    {shortcut.error.message}
                  </p>
                )}
              </div>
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

type Draft = { text: string; id: string; template?: { name: string; language: string } }

/**
 * Responder a la clienta. El borrador vive en la Bandeja (por chat, para que sobreviva al cambiar de
 * chat) y este formulario lo muestra: cada tecla le da un `id` nuevo, y un reintento tras un fallo
 * conserva el mismo `id` para que el mensaje no salga dos veces.
 */
export function ReplyForm({
  chat,
  draft,
  needsTemplate,
  onDraft,
  send,
  busy,
}: {
  chat: Chat
  draft: Draft | undefined
  needsTemplate: boolean
  onDraft: (draft: Draft) => void
  send: (input: Draft & { chatId: string }) => Promise<unknown>
  busy: boolean
}) {
  const latest = useRef({ draft, needsTemplate, busy })
  latest.current = { draft, needsTemplate, busy }
  const form = useAppForm({
    defaultValues: { text: draft?.text ?? "" },
    validators: {
      onSubmit: ({ value }) => {
        if (!value.text.trim()) return { fields: { text: "Escribe la respuesta." } }
        if (latest.current.needsTemplate)
          return {
            fields: {
              text:
                chat.channel === "whatsapp"
                  ? "Pasaron 24 horas desde su último mensaje: elige un mensaje aprobado para escribirle."
                  : "Pasaron 24 horas desde su último mensaje: podrás responder cuando la clienta vuelva a escribir.",
            },
          }
        return undefined
      },
    },
    onSubmit: async ({ value }) => {
      const { draft: current, busy: sending } = latest.current
      if (sending) return
      await send({
        chatId: chat.id,
        text: value.text,
        id: current?.id ?? crypto.randomUUID(),
        ...(current?.template ? { template: current.template } : {}),
      })
    },
  })
  // Un mensaje aprobado elegido o el envío ya hecho cambian el borrador desde fuera: el campo lo sigue.
  const outside = draft?.text ?? ""
  useEffect(() => {
    if (form.state.values.text !== outside)
      form.setFieldValue("text", outside, { dontRunListeners: true })
  }, [form, outside])
  const submit = useFormSubmit(form)
  const error = useFormSubmitError(form)
  const sending = useStore(form.store, (state) => state.isSubmitting)
  return (
    <form noValidate className="flex flex-col gap-2 border-t p-3" onSubmit={submit}>
      <div className="flex items-end gap-2">
        <form.AppField
          name="text"
          // Otro texto, otro mensaje: el `id` nuevo y sin la plantilla que se había elegido.
          listeners={{
            onChange: ({ value }) => onDraft({ text: value, id: crypto.randomUUID() }),
          }}
        >
          {(field) => (
            <field.TextareaField
              label="Respuesta"
              hideLabel
              className="flex-1"
              placeholder="Escribe una respuesta…"
              maxLength={4000}
            />
          )}
        </form.AppField>
        <Button type="submit" disabled={sending || busy}>
          Responder por {channels[chat.channel]}
        </Button>
      </div>
      {error && <p role="alert">{error}</p>}
    </form>
  )
}

function TemplatePicker({
  path,
  choose,
}: {
  path: string
  choose: (text: string, name: string, language: string) => void
}) {
  const [open, setOpen] = useState(false)
  const query = useQuery({
    queryKey: ["templates", path],
    enabled: open,
    queryFn: () =>
      api<
        { name: string; language: string; body: string; variables: number; link?: string | null }[]
      >(path),
  })
  const rows = useRef(query.data)
  rows.current = query.data
  const form = useAppForm({
    defaultValues: { template: "", values: [] as string[] },
    validators: {
      onSubmit: ({ value }) => {
        const row = rows.current?.find((t) => t.name + "/" + t.language === value.template)
        if (!row) return { fields: { template: "Elige un mensaje." } }
        for (let i = 0; i < row.variables; i++)
          if (!value.values[i]?.trim())
            return { fields: { [`values[${i}]`]: `Escribe el dato ${i + 1}.` } }
        return undefined
      },
    },
    onSubmit: ({ value }) => {
      const row = rows.current?.find((t) => t.name + "/" + t.language === value.template)
      if (row) choose(fill(row.body, value.values), row.name, row.language)
    },
  })
  const submit = useFormSubmit(form)
  const selected = useStore(form.store, (state) => state.values.template)
  const values = useStore(form.store, (state) => state.values.values)
  const row = query.data?.find((t) => t.name + "/" + t.language === selected)
  const preview = row ? fill(row.body, values) : undefined
  return (
    <details className="border-t p-3 text-sm" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="cursor-pointer">Mensajes aprobados de WhatsApp</summary>
      {open &&
        (query.isPending ? (
          <LoadingState message="Consultando WhatsApp" />
        ) : query.isError ? (
          <ErrorState error={query.error} onRetry={() => void query.refetch()} />
        ) : !query.data.length ? (
          <p>La cuenta aún no tiene mensajes aprobados disponibles.</p>
        ) : (
          <form noValidate onSubmit={submit} className="mt-2 grid gap-2">
            <form.AppField
              name="template"
              listeners={{ onChange: () => form.setFieldValue("values", []) }}
            >
              {(field) => (
                <field.SelectField
                  label="Plantilla"
                  placeholder="Elige un mensaje"
                  options={[
                    { value: "", label: "Elige un mensaje" },
                    ...query.data.map((t) => ({
                      value: t.name + "/" + t.language,
                      label: `${t.name} · ${t.language}`,
                    })),
                  ]}
                />
              )}
            </form.AppField>
            {row && (
              <>
                {Array.from({ length: row.variables }, (_, i) => i).map((index) => (
                  <form.AppField key={index} name={`values[${index}]`}>
                    {(field) => <field.TextField label={`Dato ${index + 1}`} maxLength={180} />}
                  </form.AppField>
                ))}
                <p>{preview}</p>
                {row.link ? (
                  <p className="font-medium text-primary">
                    {row.link} · abre la página del último pedido de este chat
                  </p>
                ) : null}
                <Button type="submit" size="sm" className="self-start">
                  Usar en la respuesta
                </Button>
              </>
            )}
          </form>
        ))}
    </details>
  )
}

/** La plantilla con sus datos puestos; lo que falta queda como `{{n}}`. */
function fill(body: string, values: readonly string[]): string {
  return body.replace(
    /\{\{(\d+)\}\}/g,
    (placeholder, n: string) => values[Number(n) - 1]?.trim() || placeholder,
  )
}

function Attachment({ path, file }: { path: string; file: { type: string; name: string } }) {
  const [opened, open] = useState(false)
  const [url, setUrl] = useState("")
  const data = useQuery({
    queryKey: ["attachment", path],
    enabled: opened,
    queryFn: () => api<Blob>(path, { as: "blob" }),
    staleTime: Infinity,
  })
  useEffect(() => {
    if (!data.data) return
    const value = URL.createObjectURL(data.data)
    setUrl(value)
    return () => URL.revokeObjectURL(value)
  }, [data.data])
  if (data.isError) return <ErrorState error={data.error} onRetry={() => void data.refetch()} />
  if (!url)
    return (
      <Button size="sm" variant="outline" disabled={opened} onClick={() => open(true)}>
        {opened ? "Cargando…" : file.type.startsWith("audio/") ? "Abrir audio" : "Abrir adjunto"}
      </Button>
    )
  return file.type.startsWith("audio/") ? (
    // biome-ignore lint/a11y/useMediaCaption: es una nota de voz recibida sin transcripción.
    <audio controls src={url} aria-label="Audio de la clienta" className="max-w-full" />
  ) : file.type.startsWith("image/") ? (
    <img src={url} alt={file.name} className="max-h-64 max-w-full rounded" />
  ) : (
    <a href={url} download={file.name} className="underline">
      Descargar {file.name}
    </a>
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
    queryFn: () => api<CustomerList>(base + "/customers?q=" + encodeURIComponent(query.trim())),
  })
  const link = useMutation({
    mutationFn: (customerId: string) =>
      api(base + "/inbox/" + chatId, {
        method: "POST",
        body: { action: "link_customer", customerId },
      }),
    onSuccess: linked,
  })
  listShown.current = Boolean(people.data)
  const submit = useFormSubmit(form, { fieldMap: () => "customerId" })
  const error = useFormSubmitError(form)
  return (
    <details className="text-sm">
      <summary className="cursor-pointer">Vincular con su ficha</summary>
      <p className="my-2">
        Comprueba con quién hablas. Sofi podrá consultar los chats y pedidos de esa ficha en esta
        tienda.
      </p>
      <form noValidate onSubmit={submit} className="flex flex-col gap-2">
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
        {error && <p role="alert">{error}</p>}
        <Button type="submit" size="sm" className="self-start" disabled={link.isPending}>
          Confirmar vínculo
        </Button>
      </form>
    </details>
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
    <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
      <span>
        {payment.methodName} · {money(payment.amountCents, order.currency)} · {status}
      </span>
      {payment.status === "to_confirm" && canConfirm ? (
        <Button
          size="sm"
          variant="outline"
          onClick={() => drawer.open(order.id, "confirm", { payment: payment.id })}
        >
          Ver y confirmar
        </Button>
      ) : null}
    </div>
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
        <PaymentRow key={payment.id} order={order} payment={payment} />
      ))}
    </section>
  )
}

/**
 * Hasta cuándo se le puede escribir sin mensaje aprobado (24 horas desde su último mensaje), o
 * con `plus` 0 la hora misma, dicha como se dice: «hoy, 5:03 p. m.», «mañana, …».
 */
function untilWords(iso: string, plus = 86_400_000) {
  const at = new Date(Date.parse(iso) + plus)
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const diff = Math.round((day(at) - day(new Date())) / 86_400_000)
  const time = at.toLocaleTimeString("es", { hour: "numeric", minute: "2-digit" })
  const label =
    diff === 0
      ? "hoy"
      : diff === 1
        ? "mañana"
        : diff === -1
          ? "ayer"
          : at.toLocaleDateString("es", { day: "numeric", month: "long" })
  return `${label}, ${time}`
}

/** Lo que solo existe en WhatsApp, dibujado como lo que es (tablero 05). */
function WhatsAppPiece({ bit, currency }: { bit: WhatsAppBit; currency: string }) {
  if (bit.kind === "tapped")
    return (
      <p>
        <span className="text-muted-foreground">Tocó</span> «{bit.title}»
        {bit.product ? ` · ${bit.product}` : ""}
      </p>
    )
  if (bit.kind === "location")
    return (
      <p className="flex flex-wrap items-center gap-2">
        <span aria-hidden>📍</span> Ubicación
        <a
          className="inline-flex min-h-11 items-center font-medium text-primary hover:underline"
          href={bit.mapUrl}
          target="_blank"
          rel="noreferrer noopener"
        >
          Abrir en el mapa
        </a>
      </p>
    )
  if (bit.kind === "cart")
    return (
      <div className="mt-1 flex flex-col gap-1">
        <p className="font-medium">🛒 Carrito de WhatsApp</p>
        <ul className="flex flex-col gap-0.5">
          {bit.lines.map((line) => (
            <li key={line.code}>
              {line.quantity} × {line.name ?? `Código «${line.code}» que no está en tu catálogo`}
              {line.soldOut ? " · se agotó" : ""}
            </li>
          ))}
        </ul>
        <p className="text-muted-foreground">
          Pasó a tu carrito: {bit.kept} de {bit.lines.length}{" "}
          {bit.lines.length === 1 ? "producto" : "productos"}.
        </p>
      </div>
    )
  if (bit.kind === "products")
    return (
      <div className="mt-1">
        <p className="text-muted-foreground">
          Carrusel · {bit.cards.length} {bit.cards.length === 1 ? "producto" : "productos"} · botón
          «Lo quiero»
        </p>
        <ul className="mt-1 flex gap-2 overflow-x-auto pb-1">
          {bit.cards.map((card) => (
            <li key={card.name} className="min-w-28 shrink-0 rounded-lg border bg-card px-2 py-1">
              <span className="block truncate">{card.name}</span>
              <span className="font-medium">{money(card.priceCents, currency)}</span>
            </li>
          ))}
        </ul>
      </div>
    )
  if (bit.kind === "choices")
    return (
      <div className="mt-1">
        <p className="text-muted-foreground">Lista · {bit.button}</p>
        <p>{bit.options.map((o) => (o.note ? `${o.title} (${o.note})` : o.title)).join(" · ")}</p>
      </div>
    )
  if (bit.kind === "location_request")
    return <p className="mt-1 font-medium text-primary">Enviar ubicación</p>
  return <p className="mt-1 font-medium text-primary">Ver mi pedido · abre la página del pedido</p>
}
