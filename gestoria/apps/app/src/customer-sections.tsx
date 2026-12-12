import { Badge, Button, cn, Field, FieldGroup, FieldLabel, Input, toast } from "@shared/ui"
import {
  ConfirmDialog,
  DetailDrawer,
  ErrorState,
  FormDrawer,
  SubmitButton,
  submitErrorMessage,
  useAppForm,
  useFormSurface,
} from "@shared/ui-patterns"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link } from "@tanstack/react-router"
import { type ReactNode, useEffect, useId, useState } from "react"
import { z } from "zod"
import { api } from "./lib/api"
import {
  boughtBadges,
  CUSTOMER_KEY,
  CUSTOMERS_KEY,
  type CustomerComputed,
  type CustomerDetail,
  type CustomerList,
  type CustomerSummary,
  channelsText,
  dayOf,
  historyText,
  plural,
  priceText,
  purchasesText,
  reasonText,
  SEGMENTS,
  type Segment,
  type SimilarPair,
  sinceText,
  WANTED_KIND,
} from "./lib/customers"
import { HOME_KEY } from "./lib/home"
import type { OrderChannel } from "./lib/orders"
import { type CustomerCampaigns, respondsText, shortDate } from "./lib/profile"
import { money } from "./lib/store"
import { NewOrderSheet, type OrderDraft } from "./orders"
import { AddressText, StepBadge } from "./parts"
import { ProfileCard, useProfileLayout } from "./profile"
import { useStoreContext } from "./stores"

/**
 * Los apartados de la ficha de la clienta, los mismos en su página (Clientes) y al lado del chat
 * (Bandeja): lo que Argos calcula, sus compras, lo que sabemos, su historia y las hojas para
 * editarla, unirla, separarla y anotarle un pedido. Cada apartado es una `ProfileCard`: en la página
 * es una tarjeta; al lado del chat, un apartado que se abre en el panel (`ProfileLayoutProvider`). Lo que cambia
 * entre las dos es adónde lleva un pedido: a su página o a su cajón, sin salir del chat.
 */

const SIMILAR_KEY = (storeId: string) => ["clientes-parecidas", storeId]

/** Lo que muestra «¿Es la misma clienta?» de cada ficha. */
type CompareCard = Pick<
  CustomerSummary,
  "id" | "name" | "phones" | "channels" | "purchases" | "lastOrder" | "lastAddress"
>

function cardOf(customer: CustomerDetail): CompareCard {
  const last = customer.orders[0]
  return {
    id: customer.id,
    name: customer.name,
    phones: customer.phones,
    channels: customer.channels,
    purchases: customer.purchases,
    lastOrder: last ? { number: last.number, createdAt: last.createdAt, text: last.text } : null,
    lastAddress: customer.addresses[0]?.address || null,
  }
}

/** Que todo lo de las clientas se vuelva a pedir: la lista, las fichas y las sugerencias. */
function useRefreshCustomers() {
  const queryClient = useQueryClient()
  const { store } = useStoreContext()
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: CUSTOMERS_KEY(store.id) }),
      queryClient.invalidateQueries({ queryKey: CUSTOMER_KEY(store.id) }),
      queryClient.invalidateQueries({ queryKey: SIMILAR_KEY(store.id) }),
      // «¿Es la misma clienta?» también está en «Te toca» de Inicio.
      queryClient.invalidateQueries({ queryKey: HOME_KEY(store.id) }),
    ])
}

/** El grupo de la clienta, con su color y su nombre escrito. */
export function SegBadge({ segment, className }: { segment: Segment; className?: string }) {
  const seg = SEGMENTS[segment]
  if (!seg) return null
  return (
    <Badge variant="outline" className={cn("gap-1.5 border-transparent", seg.className, className)}>
      <span aria-hidden className="size-1.5 rounded-full bg-current" />
      {seg.label}
    </Badge>
  )
}

/** Canales, teléfonos, zona y desde cuándo: la línea de contacto de la ficha. */
export function contactOf(customer: CustomerDetail): string {
  return [
    channelsText(customer.channels),
    ...customer.phones,
    customer.addresses[0]?.zone,
    sinceText(customer.since),
  ]
    .filter(Boolean)
    .join(" · ")
}

/** El chat de la Bandeja desde donde se anota el pedido: su canal y su id, para ligarlo a él. */
export interface OrderChat {
  id: string
  channel: "whatsapp" | "instagram" | "messenger" | "web"
}

/** El canal del pedido que sale de un chat: la web no es un canal de pedido (como Sofi, «Otro»). */
export function orderChannelOf(channel: OrderChat["channel"]): OrderChannel {
  return channel === "web" ? "other" : channel
}

/**
 * «Repetir pedido» trae lo de su última compra; sin compras (o con `fresh`), el pedido nuevo va a su
 * ficha. Desde un chat, el pedido nace con el canal de ese chat y queda ligado a él.
 */
export function orderDraftOf(
  customer: CustomerDetail,
  { chat, fresh = false }: { chat?: OrderChat | null; fresh?: boolean } = {},
): OrderDraft {
  const chosen = { id: customer.id, name: customer.name, phone: customer.phones[0] ?? null }
  const fromChat = chat ? { channel: orderChannelOf(chat.channel), conversationId: chat.id } : {}
  return customer.repeat && !fresh
    ? {
        customer: chosen,
        number: customer.repeat.number,
        channel: customer.repeat.channel,
        lines: customer.repeat.lines.map((l) => ({
          variantId: l.variantId,
          quantity: l.quantity,
          text: `${l.productName}${l.variantName === "Única" ? "" : ` · ${l.variantName}`}${l.quantity > 1 ? ` × ${l.quantity}` : ""}`,
        })),
        deliveryMethodId: customer.repeat.deliveryMethodId,
        zone: customer.repeat.zone,
        address: customer.repeat.address,
        paymentMethodId: customer.repeat.paymentMethodId,
        ...fromChat,
      }
    : { customer: chosen, ...fromChat }
}

/** Un apartado dentro de una tarjeta de la ficha, con su título. */
function Section({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  // Un nivel debajo del título de su tarjeta: h2 en la página, h3 al lado del chat.
  const Heading = useProfileLayout() === "page" ? "h3" : "h4"
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2 border-t pt-4">
      <Heading
        id={id}
        className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"
      >
        {title}
      </Heading>
      {children}
    </section>
  )
}

/** Una cifra de «Lo que Argos calcula», con lo que la explica debajo. */
function Figure({
  label,
  hint,
  wide,
  children,
}: {
  label: string
  hint?: ReactNode
  wide?: boolean
  children: ReactNode
}) {
  return (
    <div
      className={cn(
        "flex min-w-0 flex-col gap-1 rounded-lg bg-surface-muted p-3",
        wide && "sm:col-span-2",
      )}
    >
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="min-w-0 font-semibold break-words">{children}</dd>
      {hint ? <dd className="text-xs break-words text-muted-foreground">{hint}</dd> : null}
    </div>
  )
}

/**
 * «Lo que Argos calcula»: su grupo con su porqué, lo que gastó, cada cuánto compra, lo que compra,
 * cómo paga y lo que quiso y no compró. Son cuentas fijas sobre sus pedidos pagados, cada noche:
 * nadie la mueve de grupo a mano. Sin compras, solo su grupo y lo que quiso.
 */
export function ArgosComputes({
  computed,
  campaigns,
}: {
  computed: CustomerComputed
  campaigns: CustomerCampaigns | null
}) {
  const { store } = useStoreContext()
  const responds = campaigns ? respondsText(campaigns.items) : null
  const bought = computed.ordersCount > 0
  const price = priceText(computed)
  const badges = boughtBadges(computed)
  const wanted = computed.wanted ?? []
  // Al lado del chat, una columna: la columna es angosta aunque la pantalla sea ancha.
  const panel = useProfileLayout() !== "page"
  return (
    <ProfileCard
      title="Lo que Argos calcula"
      subtitle="Con sus pedidos pagados, cada noche. Nadie la mueve a mano."
    >
      <dl className={cn("grid gap-2.5", !panel && "sm:grid-cols-2")}>
        <Figure label="Su grupo" hint={computed.why} wide>
          <SegBadge segment={computed.segment} />
        </Figure>
        {bought ? (
          <>
            <Figure label="Gasto total" hint={plural(computed.ordersCount, "compra", "compras")}>
              <span className="tabular-nums">{money(computed.totalCents, store.currency)}</span>
            </Figure>
            <Figure
              label="Ticket promedio"
              hint={
                computed.rhythmDays
                  ? `compra cada ${computed.rhythmDays} días`
                  : computed.ordersCount === 1
                    ? "una sola compra"
                    : undefined
              }
            >
              <span className="tabular-nums">{money(computed.avgCents, store.currency)}</span>
            </Figure>
            {badges.length > 0 ? (
              <Figure label="Lo que compra" wide>
                <span className="flex flex-wrap gap-1.5 font-normal">
                  {badges.map((badge) => (
                    <Badge key={badge.key} variant="outline">
                      {badge.text}
                    </Badge>
                  ))}
                </span>
              </Figure>
            ) : null}
            <Figure label="Precio" hint={price.why || undefined}>
              {price.value}
            </Figure>
          </>
        ) : null}
        {responds ? (
          <Figure label="Cómo responde a Sofi" hint={responds.hint}>
            {responds.value}
          </Figure>
        ) : null}
        {wanted.length > 0 ? (
          <Figure label="Lo que quiso y no compró" wide>
            <ul className="flex flex-col gap-0.5 font-normal">
              {wanted.map((item) => (
                <li key={`${item.kind}-${item.at}-${item.text}`}>
                  {[
                    item.text,
                    WANTED_KIND[item.kind],
                    item.orderNumber ? `pedido ${item.orderNumber}` : null,
                    shortDate(item.at, store.timeZone),
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </li>
              ))}
            </ul>
          </Figure>
        ) : null}
      </dl>
    </ProfileCard>
  )
}

type CustomerOrder = CustomerDetail["orders"][number]

/**
 * Una compra de la ficha: número, día, lo que llevó, el total y su paso. Con `onOpen` abre el cajón
 * del pedido donde se está (al lado del chat); sin él, va a la página del pedido.
 */
export function OrderRow({
  order: o,
  soldBy,
  onOpen,
}: {
  order: CustomerOrder
  soldBy?: { title: string; reason: string }
  onOpen?: (orderId: string) => void
}) {
  const { store } = useStoreContext()
  // Al lado del chat la columna es angosta aunque la pantalla sea ancha: el total va debajo.
  const panel = useProfileLayout() !== "page"
  const className = cn(
    "grid w-full grid-cols-[3rem_minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 rounded-md px-2 py-2.5 text-left text-sm transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset",
    panel ? "min-h-11" : "sm:grid-cols-[3rem_minmax(0,1fr)_5.5rem_auto]",
  )
  const content = (
    <>
      <span className="font-mono tabular-nums">{o.number}</span>
      <span className="min-w-0">
        {dayOf(o.createdAt, store.timeZone)} · {o.text}
        {o.priceNote ? (
          <span className="text-muted-foreground">
            {o.priceNote === "discount" ? " · con rebaja" : " · en liquidación"}
          </span>
        ) : null}
        {o.channel !== "other" ? (
          <span className="text-muted-foreground"> · por {channelsText([o.channel])}</span>
        ) : null}
        {soldBy ? (
          <span className="block text-xs text-primary">
            Venta de la campaña «{soldBy.title}» · porque {soldBy.reason}
          </span>
        ) : null}
        {panel ? (
          <span className="block text-xs tabular-nums text-muted-foreground">
            {money(o.totalCents, o.currency ?? store.currency)}
          </span>
        ) : null}
      </span>
      {panel ? null : (
        <span className="hidden text-right tabular-nums sm:block">
          {money(o.totalCents, o.currency ?? store.currency)}
        </span>
      )}
      <StepBadge step={o.step} />
    </>
  )
  return onOpen ? (
    <button type="button" className={className} onClick={() => onOpen(o.id)}>
      {content}
    </button>
  ) : (
    <Link
      to="/s/$id/orders/$orderId"
      params={{ id: store.id, orderId: o.id }}
      className={className}
    >
      {content}
    </Link>
  )
}

/** «Venta de la campaña «…»» en sus compras: el pedido que salió de una campaña. */
function soldByOf(campaigns: CustomerCampaigns | null | undefined) {
  return new Map(
    (campaigns?.items ?? [])
      .filter((item) => item.result === "bought" && item.orderNumber)
      .map((item) => [item.orderNumber as string, item]),
  )
}

/** Sus pedidos, uno por fila, con lo que salió de una campaña. */
export function OrderList({
  orders,
  campaigns,
  onOpenOrder,
  actions,
}: {
  orders: CustomerOrder[]
  campaigns?: CustomerCampaigns | null
  onOpenOrder?: (orderId: string) => void
  /** Lo que se le puede hacer a cada pedido ahí mismo (al lado del chat), debajo de su fila. */
  actions?: (order: CustomerOrder) => ReactNode
}) {
  const soldBy = soldByOf(campaigns)
  return (
    <ul className="-mx-2 flex flex-col divide-y">
      {orders.map((o) => (
        <li key={o.id} className={actions ? "flex flex-col gap-2 pb-2" : undefined}>
          <OrderRow order={o} soldBy={soldBy.get(o.number)} onOpen={onOpenOrder} />
          {actions ? <div className="px-2">{actions(o)}</div> : null}
        </li>
      ))}
    </ul>
  )
}

/** «Compras»: todos sus pedidos. */
export function CustomerOrders({
  customer,
  title = "Compras",
  onOpenOrder,
}: {
  customer: CustomerDetail
  title?: string
  onOpenOrder?: (orderId: string) => void
}) {
  if (customer.orders.length === 0) return null
  return (
    <ProfileCard title={title} subtitle={plural(customer.orders.length, "pedido", "pedidos")}>
      <OrderList
        orders={customer.orders}
        campaigns={customer.campaigns}
        onOpenOrder={onOpenOrder}
      />
    </ProfileCard>
  )
}

/** La nota del equipo y las de las fichas que se le unieron (unir no las mueve ni las borra). */
export function CustomerNotes({ customer }: { customer: CustomerDetail }) {
  const { store } = useStoreContext()
  const joinedNotes = customer.members.filter((m) => m.note)
  return (
    <>
      {customer.note ? (
        <div className="flex flex-col gap-0.5">
          <p className="whitespace-pre-line text-sm">{customer.note}</p>
          <p className="text-xs text-muted-foreground">
            Nota del equipo, la clienta no la ve
            {customer.noteByName && customer.noteAt
              ? ` · escribió ${customer.noteByName.split(" ")[0]} ${dayOf(customer.noteAt, store.timeZone)}`
              : ""}
          </p>
        </div>
      ) : joinedNotes.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Su talla, cómo prefiere recibir, lo que conviene recordar. Es del equipo: la clienta no lo
          ve.
        </p>
      ) : null}
      {joinedNotes.map((m) => (
        <div key={m.id} className="flex flex-col gap-0.5 border-t pt-2">
          <p className="whitespace-pre-line text-sm">{m.note}</p>
          <p className="text-xs text-muted-foreground">
            De la ficha que se le unió
            {m.channels.length > 0 ? `, por ${channelsText(m.channels)}` : ""}
          </p>
        </div>
      ))}
    </>
  )
}

/** Sus direcciones de entrega, la última primero. */
export function CustomerAddresses({ customer }: { customer: CustomerDetail }) {
  return (
    <ul className="flex flex-col gap-1 text-sm">
      {customer.addresses.map((a, i) => (
        <li key={`${a.deliveryName}-${a.zone}-${a.address}`} className="break-words">
          <AddressText address={a.address} />
          {a.zone ? ` · ${a.zone}` : null}
          <span className="text-muted-foreground">
            {" "}
            · {a.deliveryName}
            {i === 0 ? " · la última" : ""}
          </span>
        </li>
      ))}
    </ul>
  )
}

/** «Lo que sabemos»: su contacto, la nota del equipo, sus direcciones y lo que debe. */
export function WhatWeKnow({
  customer,
  onEdit,
}: {
  customer: CustomerDetail
  /** Sin él, «Editar» lo pone quien la muestra (en la Bandeja, junto al título del panel). */
  onEdit?: () => void
}) {
  const { store } = useStoreContext()
  return (
    <ProfileCard
      title="Lo que sabemos"
      action={
        onEdit ? (
          <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-8" onClick={onEdit}>
            Editar
          </Button>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-3">
        <p className="text-sm break-words text-muted-foreground">{contactOf(customer)}</p>
        <CustomerNotes customer={customer} />
      </div>

      {customer.addresses.length > 0 ? (
        <Section title="Direcciones">
          <CustomerAddresses customer={customer} />
        </Section>
      ) : null}

      <Section title="Debe">
        <p className="text-sm">
          {customer.dueCents > 0
            ? `${money(customer.dueCents, store.currency)}${customer.dueOnDelivery ? " · contra entrega" : ""}`
            : "Nada"}
        </p>
      </Section>
    </ProfileCard>
  )
}

/** «Historia»: lo que se unió y separó, con «Separar», y «Es la misma que otra ficha». */
export function CustomerHistory({
  customer,
  onPick,
  onSeparate,
}: {
  customer: CustomerDetail
  onPick: () => void
  onSeparate: (target: { id: string; name: string }) => void
}) {
  const { store } = useStoreContext()
  return (
    <ProfileCard
      title="Historia"
      action={
        <Button variant="ghost" size="sm" className="min-h-11 sm:min-h-8" onClick={onPick}>
          Es la misma que otra ficha
        </Button>
      }
    >
      {customer.history.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          Si llegó por otro canal y tiene otra ficha, únelas: lo decide una persona.
        </p>
      ) : (
        <ul className="flex flex-col gap-2 text-sm">
          {customer.history.map((item) => (
            <li key={item.id} className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-muted-foreground">
                {dayOf(item.createdAt, store.timeZone)} ·
              </span>
              <span className="min-w-0 flex-1">{historyText(item)}</span>
              {item.separates ? (
                <Button
                  variant="link"
                  size="sm"
                  className="h-auto min-h-11 p-0 sm:min-h-0"
                  onClick={() => onSeparate({ id: item.separates as string, name: item.with.name })}
                >
                  Separar
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      )}
    </ProfileCard>
  )
}

/**
 * Las hojas de la ficha y cómo abrirlas: editar, anotarle o repetir un pedido, comparar con otra
 * ficha, buscar la otra y separar. Las mismas en la página y al lado del chat; lo que cambia es qué
 * se hace al crear el pedido (`onOrderCreated`) y al unirla con otra (`onMerged`, con la que quedó).
 */
export function useCustomerSheets(
  customer: CustomerDetail,
  {
    onOrderCreated,
    onMerged,
    chat,
    overlay = false,
  }: {
    onOrderCreated: (orderId: string) => void
    onMerged?: (keptId: string) => void
    /** Desde la Bandeja: el pedido nace con el canal del chat y queda ligado a él. */
    chat?: OrderChat | null
    /**
     * Las hojas se abren encima, sin ceder ancho (la Bandeja ya reparte el suyo entre la lista, el
     * chat y el panel: la columna lateral los apretaría).
     */
    overlay?: boolean
  },
) {
  const { store } = useStoreContext()
  const [editing, setEditing] = useState(false)
  // «repeat»: lo de su última compra; «new»: uno en blanco con ella elegida.
  const [ordering, setOrdering] = useState<"repeat" | "new" | null>(null)
  const [comparing, setComparing] = useState<string | null>(null)
  const [picking, setPicking] = useState(false)
  const [separating, setSeparating] = useState<{ id: string; name: string } | null>(null)
  const refresh = useRefreshCustomers()
  const separate = useMutation({
    mutationFn: (id: string) =>
      api<{ id: string }>(`/api/stores/${store.id}/customers/${id}/split`, { method: "POST" }),
    onSuccess: async () => {
      await refresh()
      setSeparating(null)
      toast.success("Listo: volvió a ser otra ficha, con sus pedidos")
    },
  })
  const sheets = (
    <>
      <ConfirmDialog
        open={separating !== null}
        title={`¿Separar «${separating?.name ?? ""}»?`}
        description="Vuelve a ser otra ficha, con sus pedidos y con las fichas que se le unieron antes. No se vuelve a sugerir como la misma clienta."
        confirmLabel="Separar"
        cancelLabel="Dejarla unida"
        pending={separate.isPending}
        error={separate.isError ? submitErrorMessage(separate.error) : null}
        onConfirm={() => separating && separate.mutate(separating.id)}
        onClose={() => {
          setSeparating(null)
          separate.reset()
        }}
      />
      {editing ? (
        <EditCustomerSheet customer={customer} dock={!overlay} onClose={() => setEditing(false)} />
      ) : null}
      {ordering ? (
        <NewOrderSheet
          draft={orderDraftOf(customer, { chat, fresh: ordering === "new" })}
          dock={!overlay}
          onClose={() => setOrdering(null)}
          onCreated={(orderId) => {
            setOrdering(null)
            onOrderCreated(orderId)
          }}
        />
      ) : null}
      {comparing ? (
        <SimilarQueue
          involving={customer.id}
          first={comparing}
          onClose={() => setComparing(null)}
          onMerged={onMerged}
        />
      ) : null}
      {picking ? (
        <PickOtherSheet customer={customer} onClose={() => setPicking(false)} onMerged={onMerged} />
      ) : null}
    </>
  )
  return {
    edit: () => setEditing(true),
    /** «Repetir pedido» si tiene uno que repetir; si no, «Anotar un pedido». */
    order: () => setOrdering("repeat"),
    /** «Anotarle un pedido» en blanco, aunque tenga compras. */
    newOrder: () => setOrdering("new"),
    compare: (otherId: string) => setComparing(otherId),
    pick: () => setPicking(true),
    separate: (target: { id: string; name: string }) => setSeparating(target),
    sheets,
  }
}

/* ------------------------------------------------------------- ¿es la misma clienta? */

function Card({ card }: { card: CompareCard }) {
  const { store } = useStoreContext()
  const where = [channelsText(card.channels) || "Anotada a mano", ...card.phones].join(" · ")
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-1 rounded-lg border p-3 text-sm">
      <span className="font-semibold">{card.name}</span>
      <span className="text-muted-foreground">{where}</span>
      <span>
        {card.lastOrder
          ? `${card.lastOrder.number} · ${dayOf(card.lastOrder.createdAt, store.timeZone)} · ${card.lastOrder.text}`
          : "Sin compras"}
      </span>
      {card.purchases > 1 ? (
        <span className="text-xs text-muted-foreground">{card.purchases} compras en total</span>
      ) : null}
      {card.lastAddress ? (
        <span className="text-xs text-muted-foreground">{card.lastAddress}</span>
      ) : null}
    </div>
  )
}

/**
 * «¿Es la misma clienta?» (tablero 8): las dos fichas lado a lado, y lo decide la persona. Sí:
 * la más nueva queda dentro de la más antigua y se puede separar desde la ficha. No: queda dicho
 * y no se vuelve a preguntar. Nunca se une sola por el nombre o el teléfono.
 */
function CompareSheet({
  pair,
  remaining = 0,
  onAnswered,
  onClose,
}: {
  pair: { a: CompareCard; b: CompareCard; reason?: SimilarPair["reason"] }
  /** Cuántas parejas quedan por mirar después de esta. */
  remaining?: number
  onAnswered: (answer: "misma" | "distintas", keptId: string | null) => void
  onClose: () => void
}) {
  const { store } = useStoreContext()
  const refresh = useRefreshCustomers()
  const body = { a: pair.a.id, b: pair.b.id }
  const same = useMutation({
    mutationFn: () =>
      api<{ id: string }>(`/api/stores/${store.id}/customers/merge`, { method: "POST", body }),
    onSuccess: async (data) => {
      await refresh()
      toast.success("Listo: ahora es una sola ficha")
      onAnswered("misma", data.id)
    },
  })
  const distinct = useMutation({
    mutationFn: () => api(`/api/stores/${store.id}/customers/distinct`, { method: "POST", body }),
    onSuccess: async () => {
      await refresh()
      toast.success("Anotado: son dos clientas")
      onAnswered("distintas", null)
    },
  })
  const pending = same.isPending || distinct.isPending
  const failed = same.error ?? distinct.error
  // Unir es una decisión: va en un cajón que pide responder antes de seguir, no al lado.
  return (
    <DetailDrawer
      open
      dock={false}
      size="lg"
      title="¿Es la misma clienta?"
      description={`${pair.reason ? `${reasonText(pair.reason)} ` : ""}${
        remaining > 0 ? `Después quedan ${remaining} por mirar.` : "Mira sus compras y decide."
      }`}
      onClose={onClose}
      isSubmitting={pending}
      error={failed ? submitErrorMessage(failed) : null}
      actions={
        <>
          <SubmitButton
            variant="outline"
            className="min-h-11"
            pending={distinct.isPending}
            disabled={pending}
            onClick={() => distinct.mutate()}
          >
            No, son distintas
          </SubmitButton>
          <SubmitButton
            className="min-h-11"
            pending={same.isPending}
            disabled={pending}
            onClick={() => same.mutate()}
          >
            Sí, es la misma
          </SubmitButton>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        <div className="flex flex-col gap-3 sm:flex-row">
          <Card card={pair.a} />
          <Card card={pair.b} />
        </div>
        <p className="text-sm text-muted-foreground">
          Nunca se une sola por el nombre o el teléfono: lo dice una persona. Si es la misma, queda
          la ficha más antigua con todas sus compras; queda quién lo dijo y cuándo, y se puede
          separar desde la ficha. Es un aviso: no frena ninguna venta.
        </p>
      </div>
    </DetailDrawer>
  )
}

/**
 * Las parejas por mirar, de a una, hasta que no quede ninguna. Con `involving`, solo las de esa
 * ficha (desde su aviso), y si quedó dentro de otra se avisa con `onMerged`. También se abre con
 * «Comparar» desde «Te toca» de Inicio y desde la lista de Clientes.
 */
export function SimilarQueue({
  involving,
  first,
  onClose,
  onMerged,
}: {
  involving?: string
  /** La otra ficha del aviso que se tocó: esa pareja va primero. */
  first?: string
  onClose: () => void
  onMerged?: (keptId: string) => void
}) {
  const { store } = useStoreContext()
  const similar = useQuery({
    queryKey: [...SIMILAR_KEY(store.id), involving ?? ""],
    queryFn: () =>
      api<{ pairs: SimilarPair[] }>(
        `/api/stores/${store.id}/customers/similar${involving ? `?customer=${involving}` : ""}`,
      ),
  })
  const has = (p: SimilarPair, id?: string) => Boolean(id) && (p.a.id === id || p.b.id === id)
  const pairs = [...(similar.data?.pairs ?? [])].sort(
    (x, y) => Number(has(y, first)) - Number(has(x, first)),
  )
  const pair = pairs[0]
  // Contestadas todas, se cierra.
  const done = similar.data !== undefined && !similar.isFetching && !pair
  useEffect(() => {
    if (done) onClose()
  }, [done, onClose])
  if (similar.isError)
    return (
      <DetailDrawer open dock={false} size="lg" title="¿Es la misma clienta?" onClose={onClose}>
        <ErrorState error={similar.error} onRetry={() => void similar.refetch()} />
      </DetailDrawer>
    )
  if (!pair) return null
  return (
    <CompareSheet
      key={`${pair.a.id}|${pair.b.id}`}
      pair={pair}
      remaining={pairs.length - 1}
      onClose={onClose}
      onAnswered={(answer, keptId) => {
        if (involving && answer === "misma" && keptId && keptId !== involving) onMerged?.(keptId)
      }}
    />
  )
}

/**
 * «Es la misma que otra ficha»: cuando no hay sugerencia (llegó con otro nombre y sin teléfono)
 * o para volver a unir lo que se separó. Se busca la otra ficha y se compara antes de decidir.
 */
function PickOtherSheet({
  customer,
  onClose,
  onMerged,
}: {
  customer: CustomerDetail
  onClose: () => void
  onMerged?: (keptId: string) => void
}) {
  const { store } = useStoreContext()
  const inputId = useId()
  const [typed, setTyped] = useState("")
  const [debounced, setDebounced] = useState("")
  const [other, setOther] = useState<CustomerSummary | null>(null)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(typed.trim()), 300)
    return () => clearTimeout(timer)
  }, [typed])
  const found = useQuery({
    queryKey: [...CUSTOMERS_KEY(store.id), debounced],
    queryFn: () =>
      api<CustomerList>(`/api/stores/${store.id}/customers?q=${encodeURIComponent(debounced)}`),
    enabled: debounced.length >= 2,
  })
  const results = (found.data?.customers ?? []).filter((c) => c.id !== customer.id).slice(0, 8)
  if (other)
    return (
      <CompareSheet
        pair={{ a: cardOf(customer), b: other }}
        onClose={onClose}
        onAnswered={(answer, keptId) => {
          onClose()
          if (answer === "misma" && keptId && keptId !== customer.id) onMerged?.(keptId)
        }}
      />
    )
  return (
    <DetailDrawer
      open
      dock={false}
      title="¿Es la misma que otra ficha?"
      description={`Busca la otra ficha de ${customer.name.split(" ")[0]}: antes de unirlas, las ves lado a lado.`}
      onClose={onClose}
    >
      <div className="flex flex-col gap-3">
        <Field>
          <FieldLabel htmlFor={inputId}>Su nombre o su teléfono</FieldLabel>
          <Input
            id={inputId}
            type="search"
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            autoFocus
          />
        </Field>
        <div aria-live="polite" className="flex flex-col gap-2">
          {found.isError ? (
            <ErrorState error={found.error} onRetry={() => void found.refetch()} />
          ) : results.length > 0 ? (
            <ul className="flex flex-col divide-y overflow-hidden rounded-lg border">
              {results.map((c) => (
                <li key={c.id}>
                  <button
                    type="button"
                    onClick={() => setOther(c)}
                    className="flex min-h-11 w-full flex-col items-start px-3 py-2 text-left text-sm transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset"
                  >
                    <span className="font-medium">{c.name}</span>
                    <span className="text-xs text-muted-foreground">
                      {[
                        channelsText(c.channels),
                        c.phones[0],
                        purchasesText(c.purchases, c.lastPurchaseAt, store.timeZone),
                      ]
                        .filter(Boolean)
                        .join(" · ")}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : debounced.length >= 2 && found.data ? (
            <p className="text-sm text-muted-foreground">No encontramos otra ficha con eso.</p>
          ) : null}
        </div>
      </div>
    </DetailDrawer>
  )
}

/* ------------------------------------------------------------------------ editar */

function EditCustomerSheet({
  customer,
  dock = true,
  onClose,
}: {
  customer: CustomerDetail
  /** `false`: encima, sin ceder ancho (la Bandeja). */
  dock?: boolean
  onClose: () => void
}) {
  const { store } = useStoreContext()
  const refresh = useRefreshCustomers()
  const save = useMutation({
    mutationFn: (body: { name: string; phone: string; note: string }) =>
      api(`/api/stores/${store.id}/customers/${customer.id}`, { method: "PATCH", body }),
  })
  const form = useAppForm({
    defaultValues: { name: customer.name, phone: customer.phone ?? "", note: customer.note },
    validators: {
      // El largo y el teléfono los revisa el servidor; aquí, que no quede sin nombre.
      onSubmit: z.object({
        name: z.string().trim().min(1, "Escribe su nombre"),
        phone: z.string(),
        note: z.string(),
      }),
    },
    onSubmit: async ({ value }) => {
      await save.mutateAsync(value)
      await refresh()
      toast.success("Ficha guardada")
      onClose()
    },
  })
  const surface = useFormSurface(form)
  return (
    <FormDrawer
      {...surface}
      open
      dock={dock}
      title="Editar la ficha"
      description="Corregir su nombre o su teléfono no cambia los pedidos ya anotados."
      onClose={onClose}
    >
      <FieldGroup>
        <form.AppField name="name">
          {(field) => <field.TextField label="Nombre" maxLength={120} />}
        </form.AppField>
        <form.AppField name="phone">
          {(field) => (
            <field.TextField
              label="Teléfono (opcional)"
              maxLength={30}
              inputMode="tel"
              placeholder="+51 987 654 321"
              description={
                customer.country
                  ? undefined
                  : "Con el código del país, «Escribirle» abre su WhatsApp."
              }
            />
          )}
        </form.AppField>
        <form.AppField name="note">
          {(field) => (
            <field.TextareaField
              label="Lo que sabemos"
              rows={4}
              maxLength={1000}
              placeholder="Talla 38. Prefiere Shalom y paga el envío en destino."
              description="Es del equipo: la clienta no lo ve."
            />
          )}
        </form.AppField>
      </FieldGroup>
    </FormDrawer>
  )
}
