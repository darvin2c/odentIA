import { Badge, Button, cn, Skeleton } from "@shared/ui"
import { ErrorState, SkeletonRegion } from "@shared/ui-patterns"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import {
  BookOpen,
  Megaphone,
  MessageSquareText,
  NotebookText,
  Package,
  Plus,
  Repeat,
  ShoppingBag,
  Sparkles,
} from "lucide-react"
import type { ReactNode } from "react"
import {
  ArgosComputes,
  CustomerHistory,
  CustomerOrders,
  type OrderChat,
  useCustomerSheets,
  WhatWeKnow,
} from "./customer-sections"
import {
  NowSection,
  type OrderSummary,
  OrdersView,
  type Panel,
  PanelDetail,
  PanelItem,
  type PanelView,
} from "./inbox-panel"
import { api } from "./lib/api"
import {
  addressParts,
  CUSTOMER_KEY,
  type CustomerDetail,
  dayOf,
  plural,
  SEGMENTS,
} from "./lib/customers"
import { consentBadge } from "./lib/profile"
import { money } from "./lib/store"
import { useOrderDrawer } from "./order/drawer"
import { ArgosKnows, CustomerCampaignsCard, ProfileLayoutProvider, WhenToWrite } from "./profile"
import { useStoreContext } from "./stores"

/**
 * La ficha de la clienta al lado del chat: el chat es la venta y todo se hace desde aquí. Arriba, lo
 * que es (su grupo, desde cuándo, su zona) y lo que debe; «Ahora», con lo que sus pedidos esperan de
 * la persona; y una lista de ítems con lo principal de cada uno. Tocar un ítem lo abre en el mismo
 * panel, con «Volver» (`panel`). Lee la misma ficha (`customerDetail`): una sola verdad. Cada pedido
 * abre su cajón y cada cambio su hoja, sin salir de la Bandeja.
 */
export function CustomerContext({
  customerId,
  chat,
  chatName,
  chatOrders,
  panel,
  top,
  windowText,
  fallback,
}: {
  customerId: string
  /** El chat abierto: el pedido que se anota aquí nace con su canal y queda ligado a él. */
  chat: OrderChat
  /** El nombre con que llegó el chat: si su ficha dice otro, se muestra el de la ficha. */
  chatName: string | null
  /** Los pedidos de este chat: van primero en «Pedidos» y en «Ahora». */
  chatOrders: OrderSummary[]
  panel: Panel
  /** Lo que va arriba de la lista (el vínculo manual). */
  top?: ReactNode
  /** Hasta cuándo se le puede escribir por este chat, si el canal lo limita. */
  windowText: string | null
  /** Lo que se ve mientras llega la ficha o si no llegó: el chat sin ficha. */
  fallback: ReactNode
}) {
  const { store } = useStoreContext()
  const detail = useQuery({
    queryKey: CUSTOMER_KEY(store.id, customerId),
    queryFn: async () =>
      (await api<{ customer: CustomerDetail }>(`/api/stores/${store.id}/customers/${customerId}`))
        .customer,
  })
  if (detail.isPending)
    return (
      <>
        <SkeletonRegion message="Trayendo su ficha…" className="flex flex-col gap-3">
          <Skeleton className="h-4 w-3/4" />
          <div className="grid grid-cols-2 gap-2">
            <Skeleton className="h-14" />
            <Skeleton className="h-14" />
          </div>
          <Skeleton className="h-11 w-full" />
          <Skeleton className="h-11 w-full" />
        </SkeletonRegion>
        {fallback}
      </>
    )
  if (detail.isError)
    return (
      <>
        <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
        {fallback}
      </>
    )
  return (
    <CustomerFicha
      customer={detail.data}
      chat={chat}
      chatName={chatName}
      chatOrders={chatOrders}
      panel={panel}
      top={top}
      windowText={windowText}
    />
  )
}

/** Lo que se ve mientras no se abre nada, y lo que sirve de resumen de cada ítem. */
function CustomerFicha({
  customer: c,
  chat,
  chatName,
  chatOrders,
  panel,
  top,
  windowText,
}: {
  customer: CustomerDetail
  chat: OrderChat
  chatName: string | null
  chatOrders: OrderSummary[]
  panel: Panel
  top?: ReactNode
  windowText: string | null
}) {
  const { store } = useStoreContext()
  const drawer = useOrderDrawer()
  const queryClient = useQueryClient()
  // Al crear el pedido se abre su cajón, en la Bandeja, y el chat lo muestra en «Pedidos»; si se une
  // con otra ficha, la consulta ya trae la que quedó (la API sigue la unión): el chat sigue en su
  // lugar. Las hojas van encima: no aprietan el chat ni el panel.
  const sheets = useCustomerSheets(c, {
    chat,
    overlay: true,
    onOrderCreated: (orderId) => {
      void queryClient.invalidateQueries({ queryKey: ["inbox-thread", store.id] })
      drawer.open(orderId)
    },
  })
  const computed = c.computed ?? null
  const segment = computed
    ? SEGMENTS[computed.segment]
    : c.purchases === 0
      ? SEGMENTS.no_purchases
      : null
  const chatIds = new Set(chatOrders.map((order) => order.id))
  // Los demás pedidos de la clienta, el más nuevo primero.
  const others = c.orders
    .filter((order) => !chatIds.has(order.id))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
  const inCourse = [...chatOrders, ...others].filter(
    (o) => o.state !== "delivered" && o.state !== "cancelled",
  )
  const waiting: OrderSummary[] = [
    ...chatOrders,
    ...others.filter((o) => o.state !== "delivered" && o.state !== "cancelled"),
  ]
  const profile = c.profile ?? null
  const zone = c.addresses[0]?.zone ?? profile?.facts.district?.value ?? null

  const titles: Record<PanelView, string> = {
    orders: "Pedidos",
    known: "Lo que sabemos",
    argos: "Lo que Argos sabe y calcula",
    purchases: "Todas sus compras",
    write: "Cuándo se le puede escribir",
    campaigns: "Sus campañas",
    history: "Historia",
  }

  if (panel.view) {
    const view = panel.view
    return (
      <>
        <PanelDetail
          panel={panel}
          title={titles[view]}
          action={
            view === "known" ? (
              <Button
                variant="outline"
                size="sm"
                className="min-h-11 sm:min-h-8"
                onClick={sheets.edit}
              >
                Editar
              </Button>
            ) : undefined
          }
        >
          {view === "orders" ? (
            <OrdersView panel={panel} chat={chat} chatOrders={chatOrders} others={others} />
          ) : (
            <ProfileLayoutProvider value={view === "argos" ? "stacked" : "open"}>
              {view === "known" ? <WhatWeKnow customer={c} /> : null}
              {view === "argos" ? (
                <>
                  {profile ? <ArgosKnows customer={c} profile={profile} /> : null}
                  {computed ? (
                    <ArgosComputes computed={computed} campaigns={c.campaigns ?? null} />
                  ) : null}
                </>
              ) : null}
              {view === "purchases" ? (
                c.orders.length ? (
                  <CustomerOrders
                    customer={c}
                    title="Todas sus compras"
                    onOpenOrder={drawer.open}
                  />
                ) : (
                  <p className="text-sm text-muted-foreground">Todavía no compró.</p>
                )
              ) : null}
              {view === "write" && profile ? (
                <WhenToWrite profile={profile} campaigns={c.campaigns} />
              ) : null}
              {view === "campaigns" && c.campaigns ? (
                <CustomerCampaignsCard customerName={c.name} campaigns={c.campaigns} />
              ) : null}
              {view === "history" ? (
                <CustomerHistory customer={c} onPick={sheets.pick} onSeparate={sheets.separate} />
              ) : null}
            </ProfileLayoutProvider>
          )}
        </PanelDetail>
        {sheets.sheets}
      </>
    )
  }

  const measure = profile?.facts.measure
    ? `${profile.measureLabel} ${profile.facts.measure.value}`
    : (computed?.measures[0]?.[0] ?? null)
  const known = [measure, computed?.categories[0]?.[0] ?? null, firstAddress(c)]
    .filter(Boolean)
    .join(" · ")
  const consent = profile ? `Promociones: ${consentBadge(profile.consent.state).label}` : null
  return (
    <div className="flex flex-col gap-4 text-sm">
      <div className="flex flex-col gap-1.5">
        <p className="text-xs font-semibold tracking-wide text-muted-foreground uppercase">
          La clienta
        </p>
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {segment ? (
            <Badge
              variant="outline"
              className={cn("w-fit gap-1.5 border-transparent", segment.className)}
              title={computed?.why}
            >
              <span aria-hidden className="size-1.5 rounded-full bg-current" />
              {segment.label}
            </Badge>
          ) : null}
          <span className="text-muted-foreground">
            clienta desde {dayOf(c.since, store.timeZone)}
            {zone ? ` · ${zone}` : ""}
          </span>
        </p>
        {c.name !== chatName ? (
          <p>
            <span className="text-muted-foreground">En su ficha: </span>
            <span className="font-medium">{c.name}</span>
          </p>
        ) : null}
        {top}
      </div>

      <dl className="grid grid-cols-2 gap-2">
        {/* Sus pedidos, también los por pagar; su grupo cuenta solo los pagados. */}
        <Figure label="Pedidos">
          {c.purchases ? plural(c.purchases, "pedido", "pedidos") : "Ninguno"}
        </Figure>
        <Figure label="Debe" tone={c.dueCents > 0 ? "warning" : undefined}>
          {c.dueCents > 0
            ? `${money(c.dueCents, store.currency)}${c.dueOnDelivery ? " al entregar" : ""}`
            : "Nada"}
        </Figure>
      </dl>

      {c.similar.map((other) => (
        <div
          key={other.id}
          className="flex flex-col gap-2 rounded-lg border border-dashed px-3 py-2 text-xs text-muted-foreground"
        >
          <p>
            <span className="font-medium text-foreground">
              «{[other.name, other.phone].filter(Boolean).join(" · ")}»
            </span>{" "}
            podría ser ella. Si la unes, sus chats y compras quedan juntos.
          </p>
          <Button
            size="sm"
            variant="outline"
            className="min-h-11 self-start sm:min-h-8"
            onClick={() => sheets.compare(other.id)}
          >
            Comparar
          </Button>
        </div>
      ))}

      <NowSection orders={waiting} chat={chat} panel={panel} />

      <ul className="flex flex-col gap-2">
        <PanelItem
          panel={panel}
          view="orders"
          icon={Package}
          title="Pedidos"
          summary={`${inCourse.length ? `${inCourse.length} en curso` : "Ninguno en curso"} · ${
            c.dueCents > 0 ? `debe ${money(c.dueCents, store.currency)}` : "no debe nada"
          }`}
        />
        <PanelItem
          panel={panel}
          view="known"
          icon={NotebookText}
          title="Lo que sabemos"
          summary={known || (c.note ? c.note : "Solo su contacto")}
        />
        {profile || computed ? (
          <PanelItem
            panel={panel}
            view="argos"
            icon={Sparkles}
            title="Lo que Argos sabe y calcula"
            summary={
              computed
                ? `${SEGMENTS[computed.segment].label}${computed.why ? ` · ${computed.why}` : ""}`
                : "Argos todavía no la conoce"
            }
          />
        ) : null}
        <PanelItem
          panel={panel}
          view="purchases"
          icon={ShoppingBag}
          title="Todas sus compras"
          summary={
            c.orders.length === 0
              ? "Todavía ninguna"
              : computed && computed.ordersCount > 0
                ? `${plural(computed.ordersCount, "compra", "compras")} · ${money(computed.totalCents, store.currency)}`
                : plural(c.orders.length, "pedido", "pedidos")
          }
        />
        {profile ? (
          <PanelItem
            panel={panel}
            view="write"
            icon={MessageSquareText}
            title="Cuándo se le puede escribir"
            summary={[windowText, consent].filter(Boolean).join(" · ")}
          />
        ) : null}
        {c.campaigns ? (
          <PanelItem
            panel={panel}
            view="campaigns"
            icon={Megaphone}
            title="Sus campañas"
            summary={
              c.campaigns.items.length
                ? plural(c.campaigns.items.length, "campaña", "campañas")
                : "Ninguna todavía"
            }
          />
        ) : null}
        <PanelItem
          panel={panel}
          view="history"
          icon={BookOpen}
          title="Historia"
          summary={
            c.history.length ? plural(c.history.length, "movimiento", "movimientos") : "Sin cambios"
          }
        />
      </ul>

      {/* Anotarle uno siempre; repetir el último, al lado, si tiene uno que repetir. */}
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          className="min-h-11 min-w-0 flex-1 basis-36 sm:min-h-8"
          onClick={sheets.newOrder}
        >
          <Plus aria-hidden />
          Anotarle un pedido
        </Button>
        {c.repeat ? (
          <Button
            variant="outline"
            size="sm"
            className="min-h-11 min-w-0 flex-1 basis-36 sm:min-h-8"
            onClick={sheets.order}
          >
            <Repeat aria-hidden />
            Repetir el último
          </Button>
        ) : null}
      </div>
      {sheets.sheets}
    </div>
  )
}

function Figure({
  label,
  children,
  tone,
}: {
  label: string
  children: ReactNode
  tone?: "warning"
}) {
  return (
    <div className="rounded-lg bg-muted/60 px-3 py-2">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className={cn("font-medium", tone === "warning" && "text-warning")}>{children}</dd>
    </div>
  )
}

/** La última dirección en una línea: el texto, y «en el mapa» si trae la ubicación. */
function firstAddress(c: CustomerDetail): string | null {
  const address = c.addresses[0]?.address
  if (!address) return null
  const { text, mapUrl } = addressParts(address)
  return mapUrl ? [text, "en el mapa"].filter(Boolean).join(" · ") : text
}
