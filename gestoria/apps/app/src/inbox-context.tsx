import { Badge, Button, cn, Skeleton } from "@shared/ui"
import { ErrorState, SkeletonRegion } from "@shared/ui-patterns"
import { useQuery } from "@tanstack/react-query"
import { Plus, Repeat } from "lucide-react"
import { type ReactNode, useId } from "react"
import {
  ArgosComputes,
  CustomerHistory,
  CustomerOrders,
  contactOf,
  OrderList,
  useCustomerSheets,
  WhatWeKnow,
} from "./customer-sections"
import { api } from "./lib/api"
import { CUSTOMER_KEY, type CustomerDetail, plural, SEGMENTS } from "./lib/customers"
import { money } from "./lib/store"
import { useOrderDrawer } from "./order/drawer"
import { ArgosKnows, CustomerCampaignsCard, ProfileLayoutProvider, WhenToWrite } from "./profile"
import { useStoreContext } from "./stores"

/**
 * La ficha entera de la clienta al lado del chat: el chat es la venta y todo se hace desde aquí.
 * Arriba lo principal (su grupo, lo que debe, sus pedidos en curso y anotarle uno); después los
 * pedidos de este chat (`children`) y, plegados, los mismos apartados que su página de Clientes. Lee
 * la misma ficha (`customerDetail`): una sola verdad. Cada pedido abre su cajón y cada cambio su
 * hoja, sin salir de la Bandeja.
 */
export function CustomerContext({
  customerId,
  chatName,
  chatOrderIds,
  children,
}: {
  customerId: string
  /** El nombre con que llegó el chat: si su ficha dice otro, se muestra el de la ficha. */
  chatName: string | null
  /** Los pedidos de este chat, que van aparte con sus pagos: no se repiten en «En curso». */
  chatOrderIds: string[]
  children?: ReactNode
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
          <Skeleton className="h-24 w-full" />
          <Skeleton className="h-9 w-full" />
          <Skeleton className="h-9 w-full" />
        </SkeletonRegion>
        {children}
      </>
    )
  if (detail.isError)
    return (
      <>
        <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
        {children}
      </>
    )
  return (
    <CustomerFicha customer={detail.data} chatName={chatName} chatOrderIds={chatOrderIds}>
      {children}
    </CustomerFicha>
  )
}

function CustomerFicha({
  customer: c,
  chatName,
  chatOrderIds,
  children,
}: {
  customer: CustomerDetail
  chatName: string | null
  chatOrderIds: string[]
  children?: ReactNode
}) {
  const { store } = useStoreContext()
  const drawer = useOrderDrawer()
  // El panel se arma dos veces en el celular (columna oculta y cajón): ids propios de cada copia.
  const ids = useId()
  // Al crear el pedido se abre su cajón, en la Bandeja; si se une con otra ficha, la consulta ya
  // trae la que quedó (la API sigue la unión): el chat sigue en su lugar.
  const sheets = useCustomerSheets(c, { onOrderCreated: (orderId) => drawer.open(orderId) })
  const computed = c.computed ?? null
  const segment = computed ? SEGMENTS[computed.segment] : null
  const measure = computed?.measures[0]?.[0]
  const likes = computed?.categories
    .slice(0, 2)
    .map(([name]) => name)
    .join(" y ")
  const open = c.orders.filter(
    (o) => o.state !== "delivered" && o.state !== "cancelled" && !chatOrderIds.includes(o.id),
  )
  return (
    <div className="flex flex-col gap-4 text-sm">
      <div className="flex flex-col gap-1.5">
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
        {c.name !== chatName ? (
          <p>
            <span className="text-muted-foreground">En su ficha: </span>
            <span className="font-medium">{c.name}</span>
          </p>
        ) : null}
        {c.whoLine && c.purchases ? <p className="text-pretty">{c.whoLine}</p> : null}
        <p className="text-xs break-words text-muted-foreground">{contactOf(c)}</p>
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
        {measure ? <Figure label="Su medida">{measure}</Figure> : null}
        {likes ? <Figure label="Compra">{likes}</Figure> : null}
      </dl>

      <Button
        variant="outline"
        size="sm"
        className="min-h-11 w-full sm:min-h-8"
        onClick={sheets.order}
      >
        {c.repeat ? <Repeat aria-hidden /> : <Plus aria-hidden />}
        {c.repeat ? "Repetir su último pedido" : "Anotarle un pedido"}
      </Button>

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

      {open.length ? (
        <section aria-labelledby={`${ids}-en-curso`} className="flex flex-col gap-1">
          <h3
            id={`${ids}-en-curso`}
            className="text-xs font-semibold uppercase tracking-wide text-muted-foreground"
          >
            Otros pedidos en curso
          </h3>
          <ProfileLayoutProvider value="panel">
            <OrderList orders={open} campaigns={c.campaigns} onOpenOrder={drawer.open} />
          </ProfileLayoutProvider>
        </section>
      ) : null}

      {children}

      {/* El resto de la ficha, plegado: se abre lo que se necesita, sin salir del chat. */}
      <ProfileLayoutProvider value="panel">
        <div className="flex flex-col">
          <WhatWeKnow customer={c} onEdit={sheets.edit} defaultOpen={Boolean(c.note)} />
          {c.profile ? <ArgosKnows customer={c} profile={c.profile} /> : null}
          {computed ? <ArgosComputes computed={computed} campaigns={c.campaigns ?? null} /> : null}
          <CustomerOrders customer={c} title="Todas sus compras" onOpenOrder={drawer.open} />
          {c.campaigns ? (
            <CustomerCampaignsCard customerName={c.name} campaigns={c.campaigns} />
          ) : null}
          {c.profile ? <WhenToWrite profile={c.profile} campaigns={c.campaigns} /> : null}
          <CustomerHistory customer={c} onPick={sheets.pick} onSeparate={sheets.separate} />
        </div>
      </ProfileLayoutProvider>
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
