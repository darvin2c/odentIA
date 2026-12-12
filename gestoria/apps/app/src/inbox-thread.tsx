import { Button, cn, Marker } from "@shared/ui"
import {
  Attachment as AttachmentChip,
  AttachmentInfo,
  AttachmentPreview,
  Attachments,
} from "@shared/ui/components/ai-elements/attachments"
import {
  AudioPlayer,
  AudioPlayerControlBar,
  AudioPlayerDurationDisplay,
  AudioPlayerElement,
  AudioPlayerPlayButton,
  AudioPlayerTimeRange,
} from "@shared/ui/components/ai-elements/audio-player"
import { Message, MessageContent } from "@shared/ui/components/ai-elements/message"
import {
  MessageScroller,
  MessageScrollerButton,
  MessageScrollerContent,
  MessageScrollerItem,
  MessageScrollerProvider,
  MessageScrollerViewport,
} from "@shared/ui/components/message-scroller"
import { ErrorState, LoadingState } from "@shared/ui-patterns"
import { useQuery } from "@tanstack/react-query"
import {
  AlertCircle,
  Check,
  CheckCheck,
  Clock,
  MapPin,
  MousePointerClick,
  ShoppingCart,
} from "lucide-react"
import { type ReactNode, useContext, useEffect, useState } from "react"
import { AnnotateCartContext } from "./inbox-cart"
import { type Chat, channels, dayWords } from "./inbox-chat"
import { ReviewPaymentContext } from "./inbox-panel"
import { api } from "./lib/api"
import { receiptWords } from "./lib/message-delivery"
import type { ConversationMessage, ConversationView, WhatsAppBit } from "./lib/sofi"
import { money } from "./lib/store"
import { useOrderDrawer } from "./order/drawer"
import { CustomerPhoto } from "./storefront/chat"
import { SofiOrb } from "./storefront/sofi-orb"

/**
 * Un mensaje de la clienta que espera a una persona: lo que Sofi le dejó al equipo o no supo del
 * catálogo. Va pegado a ese mensaje (`anchor`), que queda resaltado, y se responde ahí mismo.
 */
export type ThreadMark = {
  id: string
  at: string
  text: ReactNode
  /** El mensaje de la clienta del que se trata. */
  anchor?: string
  /** Se está respondiendo ahora: el mensaje y la marca se ven activos. */
  active?: boolean
  onAnswer?: () => void
  /** «Ya está resuelto»: se desmarca sin escribirle (lo resolvieron por otro lado). */
  onResolve?: () => void
}

/** El id del mensaje en la página, para llevar la vista a la pregunta que se responde. */
export const messageDomId = (id: string) => `inbox-message-${id}`

type Entry =
  | { kind: "day"; key: string; words: string }
  | { kind: "message"; message: ConversationMessage }
  | { kind: "mark"; mark: ThreadMark }

/**
 * Los mensajes con su separador de día, como se lee un chat, y cada marca en su hora: antes del
 * primer mensaje posterior (la respuesta de Sofi llega después de anotar la pregunta).
 */
function timeline(messages: ConversationMessage[], marks: ThreadMark[]): Entry[] {
  const entries: Entry[] = []
  const ids = new Set(messages.map((m) => m.id))
  // Con su mensaje a la vista, la marca va justo debajo de él; si no, en su hora.
  const anchored = new Map<string, ThreadMark[]>()
  for (const mark of marks)
    if (mark.anchor && ids.has(mark.anchor))
      anchored.set(mark.anchor, [...(anchored.get(mark.anchor) ?? []), mark])
  const pending = marks
    .filter((mark) => !(mark.anchor && ids.has(mark.anchor)))
    .sort((a, b) => a.at.localeCompare(b.at))
  let last = ""
  const day = (iso: string) => {
    const key = new Date(iso).toDateString()
    if (key !== last) {
      entries.push({ kind: "day", key, words: dayWords(iso) })
      last = key
    }
  }
  for (const message of messages) {
    const at = new Date(message.createdAt).getTime()
    for (let mark = pending[0]; mark && new Date(mark.at).getTime() < at; mark = pending[0]) {
      pending.shift()
      day(mark.at)
      entries.push({ kind: "mark", mark })
    }
    day(message.createdAt)
    entries.push({ kind: "message", message })
    for (const mark of anchored.get(message.id) ?? []) entries.push({ kind: "mark", mark })
  }
  for (const mark of pending) {
    day(mark.at)
    entries.push({ kind: "mark", mark })
  }
  return entries
}

/**
 * La conversación: baja sola al último mensaje, sigue abajo cuando llega otro y, si se subió a leer
 * lo anterior, ofrece volver abajo sin moverla (MessageScroller de AI Elements).
 */
export function Thread({
  chat,
  storeId,
  currency,
  base,
  messages,
  orders = [],
  pending,
  error,
  retry,
  marks = [],
}: {
  chat: Chat
  storeId: string
  currency: string
  base: string
  messages: ConversationMessage[] | undefined
  /** Los pedidos de este chat: de ahí salen el número y el total de «Pedido … · lo anotó Sofi». */
  orders?: ConversationView["orders"]
  pending: boolean
  error: Error | null
  retry: () => void
  marks?: ThreadMark[]
}) {
  // Más de un canal en el historial: cada mensaje dice por cuál llegó.
  const multiChannel = new Set((messages ?? []).map((m) => m.channel ?? chat.channel)).size > 1
  const byId = new Map((messages ?? []).map((m) => [m.id, m]))
  return (
    <MessageScrollerProvider autoScroll defaultScrollPosition="end">
      <MessageScroller className="min-h-0 flex-1">
        {/* Una región con nombre y foco: se recorre con el teclado y se encuentra como «Mensajes». */}
        <MessageScrollerViewport
          role="region"
          aria-label="Mensajes"
          tabIndex={0}
          className="bg-canvas/60 px-3 py-4 outline-none focus-visible:ring-2 focus-visible:ring-ring/40 focus-visible:ring-inset sm:px-5"
        >
          {pending ? (
            <LoadingState message="Cargando conversación" />
          ) : error ? (
            <ErrorState error={error} onRetry={retry} />
          ) : (
            <MessageScrollerContent className="gap-2.5">
              {timeline(messages ?? [], marks).map((entry) =>
                entry.kind === "mark" ? (
                  <MessageScrollerItem
                    key={`mark-${entry.mark.id}`}
                    messageId={`mark-${entry.mark.id}`}
                  >
                    <QuestionMark mark={entry.mark} />
                  </MessageScrollerItem>
                ) : entry.kind === "day" ? (
                  <MessageScrollerItem key={`day-${entry.key}`} messageId={`day-${entry.key}`}>
                    <Marker variant="separator" className="justify-center py-1 text-xs font-medium">
                      {entry.words}
                    </Marker>
                  </MessageScrollerItem>
                ) : (
                  <MessageScrollerItem key={entry.message.id} messageId={entry.message.id}>
                    <InboxMessage
                      asked={marks.find((mark) => mark.anchor === entry.message.id)}
                      quoted={entry.message.replyTo ? byId.get(entry.message.replyTo) : undefined}
                      customer={chat.name ?? "la clienta"}
                      message={entry.message}
                      chat={chat}
                      storeId={storeId}
                      currency={currency}
                      orders={orders}
                      base={base}
                      showChannel={multiChannel}
                    />
                  </MessageScrollerItem>
                ),
              )}
            </MessageScrollerContent>
          )}
        </MessageScrollerViewport>
        <MessageScrollerButton
          aria-label="Ir al último mensaje"
          title="Ir al último mensaje"
          className="max-sm:size-11"
        />
      </MessageScroller>
    </MessageScrollerProvider>
  )
}

/** Una marca enviado, dos entregado, dos en color leído; lo demás se dice en palabras. */
function Receipt({ message }: { message: ConversationMessage }) {
  if (message.delivery === "web") return <span>· Respondido en la web</span>
  if (message.delivery === "sent_externally") return <span>· Enviado desde el canal</span>
  const receipt = message.receipt
  if (receipt === "read")
    return <CheckCheck role="img" aria-label="Leído" className="size-3.5 text-primary" />
  if (receipt === "delivered")
    return <CheckCheck role="img" aria-label="Entregado" className="size-3.5" />
  if (receipt === "sent") return <Check role="img" aria-label="Enviado" className="size-3.5" />
  if (receipt === "rejected" || receipt === "out_of_window" || receipt === "in_doubt")
    return (
      <span
        className={cn(
          "inline-flex items-center gap-1 font-medium",
          receipt === "in_doubt" ? "text-warning" : "text-destructive",
        )}
      >
        <AlertCircle className="size-3.5" aria-hidden />
        {receiptWords[receipt]}
      </span>
    )
  return (
    <span className="inline-flex items-center gap-1">
      <Clock className="size-3.5" aria-hidden />
      {receipt ? receiptWords[receipt] : "Pendiente de envío"}
    </span>
  )
}

/**
 * Lo que Sofi no supo, debajo de la pregunta de la clienta: qué falta y quién sigue, con
 * «Responder» ahí mismo. Mientras se responde, se ve activa.
 */
function QuestionMark({ mark }: { mark: ThreadMark }) {
  return (
    <div
      className={cn(
        "flex w-full max-w-[min(100%,40rem)] flex-col gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2.5 text-[13px] text-foreground",
        mark.active && "border-warning ring-2 ring-warning/30",
      )}
    >
      <p className="flex items-start gap-2.5 text-pretty">
        <span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-[2px] bg-warning" />
        <span className="min-w-0 flex-1">{mark.text}</span>
      </p>
      {mark.onAnswer || mark.onResolve ? (
        <div className="flex flex-wrap justify-end gap-2">
          {mark.onResolve ? (
            <Button
              size="sm"
              variant="ghost"
              className="min-h-11 sm:min-h-8"
              onClick={mark.onResolve}
            >
              Ya está resuelto
            </Button>
          ) : null}
          {mark.onAnswer ? (
            <Button
              size="sm"
              variant={mark.active ? "secondary" : "default"}
              className="min-h-11 sm:min-h-8"
              aria-pressed={mark.active}
              onClick={mark.onAnswer}
            >
              {mark.active ? "Respondiendo abajo" : "Responder"}
            </Button>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}

function InboxMessage({
  asked,
  quoted,
  customer,
  message: m,
  chat,
  storeId,
  currency,
  orders,
  base,
  showChannel,
}: {
  /** Lo que espera a una persona y salió de este mensaje: se resalta. */
  asked?: ThreadMark
  /** El mensaje de la clienta que responde: va citado arriba, como en WhatsApp. */
  quoted?: ConversationMessage
  customer: string
  message: ConversationMessage
  chat: Chat
  storeId: string
  currency: string
  orders: ConversationView["orders"]
  base: string
  showChannel: boolean
}) {
  const fromCustomer = m.author === "customer"
  const bySofi = m.author === "sofi"
  const channel = m.channel && m.channel !== "test" ? channels[m.channel] : null
  const text =
    m.whatsapp?.kind === "order_button"
      ? m.whatsapp.body
      : m.whatsapp?.kind === "location" ||
          m.whatsapp?.kind === "cart" ||
          m.whatsapp?.kind === "tapped"
        ? null
        : m.text
  return (
    <Message
      id={messageDomId(m.id)}
      from={fromCustomer ? "assistant" : "user"}
      className="max-w-[min(85%,36rem)] scroll-mt-4"
    >
      <MessageContent
        className={cn(
          "gap-1 px-3.5 py-2 shadow-xs",
          fromCustomer && "rounded-2xl rounded-bl-md border bg-card",
          asked && "border-warning/60 bg-warning/5",
          asked?.active && "border-warning ring-2 ring-warning/30",
          bySofi &&
            "group-[.is-user]:rounded-2xl group-[.is-user]:rounded-br-md group-[.is-user]:border group-[.is-user]:border-agent-border group-[.is-user]:bg-agent-soft",
          m.author === "person" &&
            "group-[.is-user]:rounded-2xl group-[.is-user]:rounded-br-md group-[.is-user]:border group-[.is-user]:border-primary/20 group-[.is-user]:bg-primary/10",
        )}
      >
        {bySofi ? (
          <span className="flex items-center gap-1.5 text-xs font-semibold text-foreground/80">
            <SofiOrb size={16} />
            Sofi
          </span>
        ) : m.author === "person" ? (
          <span className="text-xs font-semibold text-foreground/80">Equipo</span>
        ) : null}
        {m.hasPhoto && (
          <CustomerPhoto
            storeId={storeId}
            conversationId={m.sourceChatId ?? chat.id}
            messageId={m.id}
          />
        )}
        {m.attachment && (
          <FileAttachment
            path={`${base}/conversations/${m.sourceChatId ?? chat.id}/attachments/${m.id}`}
            file={m.attachment}
            from={fromCustomer ? "la clienta" : "la tienda"}
          />
        )}
        {quoted ? (
          <button
            type="button"
            className="flex flex-col rounded-lg border-l-[3px] border-primary/60 bg-background/70 px-2.5 py-1.5 text-left text-xs outline-none hover:bg-background focus-visible:ring-2 focus-visible:ring-ring"
            aria-label={`Responde a ${customer}: ${quoted.text}. Ir a su mensaje`}
            onClick={() =>
              document
                .getElementById(messageDomId(quoted.id))
                ?.scrollIntoView({ block: "center", behavior: "smooth" })
            }
          >
            <span className="font-semibold text-foreground/80">Responde a {customer}</span>
            <span className="line-clamp-2 text-muted-foreground">{quoted.text}</span>
          </button>
        ) : null}
        {text ? <p className="whitespace-pre-wrap break-words">{text}</p> : null}
        {m.whatsapp ? <WhatsAppPiece bit={m.whatsapp} currency={currency} /> : null}
        {m.payment ? <PaymentStrip payment={m.payment} currency={currency} /> : null}
        {fromCustomer ? (
          <CustomerStrip message={m} chat={chat} orders={orders} />
        ) : m.orders?.length ? (
          <NotedOrders ids={m.orders} orders={orders} currency={currency} />
        ) : null}
        <div
          className={cn(
            "flex flex-wrap items-center gap-1 text-xs text-muted-foreground",
            !fromCustomer && "justify-end",
          )}
        >
          {showChannel && channel ? <span>{channel} ·</span> : null}
          <time dateTime={m.createdAt}>
            {new Date(m.createdAt).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" })}
          </time>
          {fromCustomer ? null : <Receipt message={m} />}
        </div>
      </MessageContent>
    </Message>
  )
}

/**
 * Lo que pasó con la captura de un pago, debajo de la foto (lo pendiente en ámbar, con su botón;
 * lo hecho en gris, con su enlace). Solo sale si la huella de la foto es la de un pago del pedido:
 * el servidor lo une, aquí nunca se adivina. «Confirmar pago» abre la ficha en «Pedidos» con ese
 * pago para decidir (fuera de la Bandeja, el cajón del pedido).
 */
function PaymentStrip({
  payment,
  currency,
}: {
  payment: NonNullable<ConversationMessage["payment"]>
  currency: string
}) {
  const drawer = useOrderDrawer()
  const review = useContext(ReviewPaymentContext)
  const amount = money(payment.amountCents, currency)
  if (payment.status === "to_confirm")
    return (
      <div className="flex flex-col gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-[13px] text-foreground">
        <p className="flex items-start gap-2.5 text-pretty">
          <span aria-hidden className="mt-1.5 size-2 shrink-0 rounded-[2px] bg-warning" />
          <span className="min-w-0 flex-1">
            Pago de <strong>{amount}</strong> para {payment.orderNumber} ·{" "}
            <strong>por confirmar</strong>
          </span>
        </p>
        {payment.canConfirm ? (
          <div className="flex justify-end">
            <Button
              size="sm"
              className="min-h-11 sm:min-h-8"
              onClick={() =>
                review
                  ? review(payment.orderId)
                  : drawer.open(payment.orderId, "confirm", { payment: payment.paymentId })
              }
            >
              Confirmar pago
            </Button>
          </div>
        ) : null}
      </div>
    )
  const when = payment.confirmedAt
    ? new Date(payment.confirmedAt).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" })
    : null
  return (
    <GreyStrip
      onOpen={() => drawer.open(payment.orderId)}
      label={`Ver pedido ${payment.orderNumber}`}
    >
      {payment.status === "confirmed" ? (
        <>
          <Check className="size-4 shrink-0 text-success" aria-hidden />
          <span>
            Pago confirmado
            {payment.confirmedBy ? ` por ${payment.confirmedBy}` : ""}
            {when ? ` · ${when}` : ""}
          </span>
        </>
      ) : (
        <span>
          Pago de {amount} para {payment.orderNumber} · no coincide con lo anotado
        </span>
      )}
    </GreyStrip>
  )
}

/** Los pedidos que Sofi anotó con este mensaje: su número, el total y «Ver pedido ›». */
function NotedOrders({
  ids,
  orders,
  currency,
}: {
  ids: string[]
  orders: ConversationView["orders"]
  currency: string
}) {
  const noted = ids.flatMap((id) => orders.find((o) => o.id === id) ?? [])
  return (
    <>
      {noted.map((order) => (
        <NotedOrder key={order.id} order={order} currency={order.currency ?? currency} />
      ))}
    </>
  )
}

function NotedOrder({
  order,
  currency,
}: {
  order: ConversationView["orders"][number]
  currency: string
}) {
  const drawer = useOrderDrawer()
  return (
    <GreyStrip onOpen={() => drawer.open(order.id)} label={`Ver pedido ${order.number}`}>
      <ShoppingCart className="size-4 shrink-0 text-muted-foreground" aria-hidden />
      <span>
        Pedido <strong>{order.number}</strong> · {money(order.totalCents, currency)} · lo anotó Sofi
      </span>
    </GreyStrip>
  )
}

/**
 * Lo que pasó con el carrito de WhatsApp o la ubicación de la clienta, debajo de su mensaje
 * (lienzo de la Bandeja, tablero «Enlace»). El carrito sin pedido lleva «Anotar este carrito» si el
 * servidor lo permite (`canAnnotateCart`) y el chat tiene su ficha; anotado, pasa a gris con su
 * pedido. La ubicación la pone sola en el pedido que todavía no sale: aquí solo se dice dónde
 * quedó. El vínculo lo guarda el servidor; aquí nunca se adivina.
 */
function CustomerStrip({
  message: m,
  chat,
  orders,
}: {
  message: ConversationMessage
  chat: Chat
  orders: ConversationView["orders"]
}) {
  const drawer = useOrderDrawer()
  const annotate = useContext(AnnotateCartContext)
  const bit = m.whatsapp
  if (bit?.kind !== "cart" && bit?.kind !== "location") return null
  const order = m.orders?.length ? orders.find((o) => o.id === m.orders![0]) : undefined
  if (order)
    return (
      <GreyStrip onOpen={() => drawer.open(order.id)} label={`Ver pedido ${order.number}`}>
        {bit.kind === "cart" ? (
          <>
            <ShoppingCart className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span>
              Pedido <strong>{order.number}</strong> · anotado de este carrito
            </span>
          </>
        ) : (
          <>
            <MapPin className="size-4 shrink-0 text-muted-foreground" aria-hidden />
            <span>
              Ubicación guardada en <strong>{order.number}</strong>
            </span>
          </>
        )}
      </GreyStrip>
    )
  if (bit.kind !== "cart" || !m.canAnnotateCart || !annotate) return null
  const count = bit.lines.length
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-xl border border-primary/30 bg-primary/5 px-3 py-2 text-[13px] text-foreground">
      <p className="flex min-w-0 flex-1 items-center gap-1.5 text-pretty">
        <ShoppingCart className="size-4 shrink-0 text-primary" aria-hidden />
        <span>
          Carrito de {count} {count === 1 ? "producto" : "productos"}
        </span>
      </p>
      <Button
        size="sm"
        className="min-h-11 sm:min-h-8"
        onClick={() =>
          annotate({
            messageId: m.id,
            chat: {
              id: m.sourceChatId ?? chat.id,
              channel: m.channel && m.channel !== "test" ? m.channel : chat.channel,
            },
            lines: bit.lines,
          })
        }
      >
        Anotar este carrito
      </Button>
    </div>
  )
}

/** Lo que ya está hecho: una franja gris con un enlace para abrirlo (un botón de verdad). */
function GreyStrip({
  children,
  onOpen,
  label,
}: {
  children: ReactNode
  onOpen: () => void
  label: string
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl border bg-muted/40 px-3 py-2 text-[13px] text-foreground">
      <p className="flex min-w-[12rem] flex-1 items-center gap-1.5 text-pretty [&_strong]:whitespace-nowrap">
        {children}
      </p>
      <button
        type="button"
        aria-label={label}
        onClick={onOpen}
        className="inline-flex min-h-11 items-center rounded-md px-1 font-medium text-primary outline-none hover:underline focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8"
      >
        Ver pedido ›
      </button>
    </div>
  )
}

/**
 * Un archivo del chat: se pide al tocarlo (va con la sesión, no por un enlace abierto) y se ve como
 * lo que es: la foto, el audio con su reproductor o el documento para descargar.
 */
function FileAttachment({
  path,
  file,
  from,
}: {
  path: string
  file: { type: string; name: string }
  from: string
}) {
  const audio = file.type.startsWith("audio/")
  const image = file.type.startsWith("image/")
  // Las fotos y los audios se ven sin tocar nada; un documento se pide al abrirlo.
  const [opened, open] = useState(audio || image)
  const [url, setUrl] = useState("")
  const data = useQuery({
    queryKey: ["attachment", path],
    enabled: opened,
    queryFn: () => api<Blob>(path, { as: "blob" }),
    staleTime: Number.POSITIVE_INFINITY,
  })
  useEffect(() => {
    if (!data.data) return
    const value = URL.createObjectURL(data.data)
    setUrl(value)
    return () => URL.revokeObjectURL(value)
  }, [data.data])
  if (data.isError) return <ErrorState error={data.error} onRetry={() => void data.refetch()} />
  if (audio)
    return url ? (
      <AudioPlayer className="w-64 max-w-full">
        <AudioPlayerElement src={url} aria-label={`Audio de ${from}`} />
        <AudioPlayerControlBar>
          <AudioPlayerPlayButton />
          <AudioPlayerTimeRange className="flex-1" />
          <AudioPlayerDurationDisplay />
        </AudioPlayerControlBar>
      </AudioPlayer>
    ) : (
      <span className="text-xs text-muted-foreground">Cargando audio…</span>
    )
  if (image)
    return url ? (
      <a href={url} target="_blank" rel="noreferrer" className="block">
        <img
          src={url}
          alt={file.name}
          loading="lazy"
          className="max-h-64 max-w-full rounded-lg object-contain"
        />
      </a>
    ) : (
      <span className="block h-32 w-48 animate-pulse rounded-lg bg-muted">
        <span className="sr-only">Cargando foto</span>
      </span>
    )
  const chip = (
    <Attachments variant="list">
      <AttachmentChip
        data={{
          id: path,
          type: "file",
          url,
          mediaType: file.type,
          filename: file.name,
        }}
      >
        <AttachmentPreview />
        <AttachmentInfo showMediaType />
      </AttachmentChip>
    </Attachments>
  )
  return url ? (
    <a href={url} download={file.name} className="block rounded-lg hover:bg-muted/60">
      {chip}
    </a>
  ) : (
    <div className="flex flex-col gap-1.5">
      {chip}
      <Button
        size="sm"
        variant="outline"
        className="min-h-11 self-start sm:min-h-8"
        disabled={opened}
        onClick={() => open(true)}
      >
        {opened ? "Cargando…" : "Abrir documento"}
      </Button>
    </div>
  )
}

/** Lo que solo existe en WhatsApp, dibujado como lo que es (tablero 05). */
export function WhatsAppPiece({ bit, currency }: { bit: WhatsAppBit; currency: string }) {
  if (bit.kind === "tapped")
    return (
      <p className="inline-flex items-center gap-1.5">
        <MousePointerClick className="size-4 text-muted-foreground" aria-hidden />
        <span className="text-muted-foreground">Tocó</span> «{bit.title}»
        {bit.product ? ` · ${bit.product}` : ""}
      </p>
    )
  if (bit.kind === "location")
    return (
      <div className="flex items-center gap-3 rounded-xl border bg-background/70 p-2.5">
        <span className="grid size-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary">
          <MapPin className="size-5" aria-hidden />
        </span>
        <span className="flex min-w-0 flex-col">
          <span className="font-medium">Ubicación</span>
          <a
            className="inline-flex min-h-11 items-center font-medium text-primary hover:underline sm:min-h-0"
            href={bit.mapUrl}
            target="_blank"
            rel="noreferrer noopener"
          >
            Abrir en el mapa
          </a>
        </span>
      </div>
    )
  if (bit.kind === "cart")
    return (
      <div className="flex flex-col gap-2 rounded-xl border bg-background/70 p-3">
        <p className="inline-flex items-center gap-1.5 font-medium">
          <ShoppingCart className="size-4 text-primary" aria-hidden />
          Carrito de WhatsApp
        </p>
        <ul className="flex flex-col gap-1">
          {bit.lines.map((line) => (
            <li key={line.code} className="flex items-baseline gap-2">
              <span className="tabular-nums text-muted-foreground">{line.quantity} ×</span>
              <span className={cn(line.soldOut && "text-muted-foreground line-through")}>
                {line.name ?? `Código «${line.code}» que no está en tu catálogo`}
              </span>
              {line.soldOut ? <span className="text-xs text-destructive">se agotó</span> : null}
            </li>
          ))}
        </ul>
        <p className="border-t pt-2 text-xs text-muted-foreground">
          Pasó a tu carrito: {bit.kept} de {bit.lines.length}{" "}
          {bit.lines.length === 1 ? "producto" : "productos"}.
        </p>
      </div>
    )
  if (bit.kind === "products")
    return (
      <div className="flex flex-col gap-1.5">
        <p className="text-xs text-muted-foreground">
          Carrusel · {bit.cards.length} {bit.cards.length === 1 ? "producto" : "productos"} · botón
          «Lo quiero»
        </p>
        <ul className="flex gap-2 overflow-x-auto pb-1">
          {bit.cards.map((card) => (
            <li
              key={card.name}
              className="flex w-32 shrink-0 flex-col gap-0.5 rounded-xl border bg-background/80 p-2.5"
            >
              <span className="truncate text-sm">{card.name}</span>
              <span className="text-sm font-semibold tabular-nums">
                {money(card.priceCents, currency)}
              </span>
              <span className="mt-1 rounded-md border py-0.5 text-center text-xs text-muted-foreground">
                Lo quiero
              </span>
            </li>
          ))}
        </ul>
      </div>
    )
  if (bit.kind === "choices")
    return (
      <div className="flex flex-col gap-1.5">
        <p className="text-xs text-muted-foreground">Lista · {bit.button}</p>
        <ul className="flex flex-wrap gap-1.5" aria-label="Opciones que recibe la clienta">
          {bit.options.map((o) => (
            <li key={o.title} className="rounded-md border bg-background/70 px-2 py-0.5 text-xs">
              {o.title}
              {o.note ? <span className="text-muted-foreground"> · {o.note}</span> : null}
            </li>
          ))}
        </ul>
      </div>
    )
  if (bit.kind === "location_request") return <ReadOnlyButton>Enviar ubicación</ReadOnlyButton>
  return <ReadOnlyButton>Ver mi pedido · abre la página del pedido</ReadOnlyButton>
}

/** El botón con que salió el mensaje: lo toca la clienta en su teléfono; aquí solo se lee. */
function ReadOnlyButton({ children }: { children: React.ReactNode }) {
  return (
    <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
      <span>Botón para la clienta:</span>
      <span className="rounded-md border bg-background/70 px-2 py-0.5 font-medium text-primary">
        {children}
      </span>
    </p>
  )
}
