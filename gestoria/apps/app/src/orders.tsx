import {
  Badge,
  Button,
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
  Input,
  toast,
} from "@odentia/ui"
import { Textarea } from "@odentia/ui/components/textarea"
import {
  addSubmitErrors,
  ConfirmDialog,
  clearSubmitErrors,
  DatePickerButton,
  DetailDrawer,
  EmptyState,
  ErrorState,
  FormDrawer,
  PageNotice,
  PersonAvatar,
  RadioChips,
  SubmitButton,
  useAppForm,
  useFormSurface,
  ViewTabs,
} from "@odentia/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { Link, useSearch } from "@tanstack/react-router"
import {
  CalendarClock,
  Copy,
  Link2,
  PackageCheck,
  PackageX,
  Pencil,
  Plus,
  ReceiptText,
  Trash2,
  Truck,
  UserRound,
} from "lucide-react"
import { type ReactNode, useEffect, useId, useRef, useState } from "react"
import { z } from "zod"
import { type DeliveryStep, DeliveryStepDialog, targetOf } from "./deliveries"
import { ExchangeAction, ExchangeLinks, RefundAction, RefundLines, ReturnLines } from "./exchanges"
import { MoneyInput } from "./fields"
import { api } from "./lib/api"
import {
  CUSTOMER_KEY,
  CUSTOMERS_KEY,
  type CustomerList,
  channelsText,
  purchasesText,
} from "./lib/customers"
import { HOME_KEY } from "./lib/home"
import { receiptWords } from "./lib/message-delivery"
import {
  CHANNELS,
  type ChangePreview,
  canPick,
  dayName,
  FILTERS,
  missedReason,
  NOT_SHIPPED,
  type OrderChannel,
  type OrderDetail,
  type OrderFilter,
  type OrderList,
  type OrderPayment,
  type OrderRow,
  type Quote,
  type SellableVariant,
  STATE_TONE,
  sellableLabel,
  stateName,
  storeToday,
  when,
} from "./lib/orders"
import { type DeliveryMethod, money, moneyInput, type PaymentMethod, readMoney } from "./lib/store"
import { fromUrl, toUrl } from "./lib/url-params"
import { agencySite } from "./lib/zones"
import { Photo, ReceiptCheckNote, ReceiptImage, shrinkPhoto } from "./parts"
import { StoreHeader, useStoreContext } from "./stores"

/**
 * «Pedidos» (lienzo B, tablero 5): qué falta cobrar y qué sale hoy. Una lista con filtros por
 * estado; cada fila abre su pedido, con lo que toca hacer según su estado: cobrar (link de
 * pago, captura que confirma una persona o al recibir), salir, entregar o anular con motivo.
 * «Anotar un pedido» es para la venta que llega por otro lado. Los avisos al cliente quedan
 * escritos en el pedido: salen cuando se conecte WhatsApp.
 *
 * Un pedido acepta varios pagos, cada uno con su medio; lo que falta cobrar lo dice el servidor
 * (el mismo saldo en el pedido, la lista y Reportes). «Hoy» es el de la tienda, con su hora.
 *
 * Un pedido se corrige sin anularlo: «Cambiar» (productos, entrega, dirección y día, con su
 * número y sus pagos), «No se entregó» y «Pasar a…». La confirmación de una captura se deshace
 * con su motivo.
 */

export const ORDERS_KEY = (storeId: string) => ["pedidos", storeId]

function lineSummary(lines: OrderRow["lines"]): string {
  const sold = lines.filter((l) => !l.gift)
  const first = sold[0] ?? lines[0]
  if (!first) return ""
  const text = `${first.productName} ${first.variantName === "Única" ? "" : `· ${first.variantName}`}${first.quantity > 1 ? `, ${first.quantity} unidades` : ""}`
  return lines.length > 1 ? `${text} y ${lines.length - 1} más` : text
}

function StateBadge({
  order,
}: {
  order: Pick<OrderRow, "state" | "paymentCollection" | "balance" | "totalCents">
}) {
  return <Badge variant={STATE_TONE[order.state]}>{stateName(order)}</Badge>
}

export function OrdersPage() {
  const { store } = useStoreContext()
  // «?order=…» llega desde la conversación de prueba: abre ese pedido. «?filter=…» abre en ese
  // filtro.
  const search = useSearch({ strict: false }) as { order?: string; filter?: string }
  const wanted = search.filter ? (fromUrl("filter", search.filter) as OrderFilter) : undefined
  const [filter, setFilter] = useState<OrderFilter>(wanted ?? "open")
  const [open, setOpen] = useState<string | null>(search.order ?? null)
  useEffect(() => {
    if (search.order) setOpen(search.order)
  }, [search.order])
  useEffect(() => {
    if (wanted) setFilter(wanted)
  }, [wanted])
  const [adding, setAdding] = useState(false)
  const list = useQuery({
    queryKey: [...ORDERS_KEY(store.id), filter],
    queryFn: () =>
      api<OrderList>(`/api/stores/${store.id}/orders?filter=${toUrl("filter", filter)}`),
    refetchInterval: 60_000,
  })
  // El día de la tienda: «hoy», «mañana» o «ayer» se cuentan con su hora, no con la del equipo.
  const today = list.data?.today ?? storeToday(store.timeZone)
  const orders = list.data?.orders ?? []
  const counts = list.data?.counts

  return (
    <>
      <StoreHeader
        title="Pedidos"
        subtitle="Qué falta cobrar y qué sale hoy."
        primary={{
          label: "Anotar un pedido",
          icon: <Plus aria-hidden />,
          onClick: () => setAdding(true),
        }}
      />
      <ViewTabs
        label="Qué pedidos ver"
        value={filter}
        onValueChange={setFilter}
        options={FILTERS.map((f) => ({
          ...f,
          count:
            counts && !["delivered", "cancelled"].includes(f.value) ? counts[f.value] : undefined,
        }))}
      />
      {list.isPending ? <p className="text-sm text-muted-foreground">Cargando pedidos…</p> : null}
      {list.isError ? <ErrorState error={list.error} onRetry={() => void list.refetch()} /> : null}
      {list.data && orders.length === 0 ? (
        <EmptyState
          icon={filter === "today" ? Truck : ReceiptText}
          title={
            filter === "today"
              ? "Nada para entregar hoy"
              : filter === "to_confirm"
                ? "No hay pagos por confirmar"
                : "No hay pedidos aquí"
          }
          description={
            filter === "open"
              ? "Los pedidos que arma Sofi en la conversación aparecerán aquí. Mientras tanto, anota la venta que te llega por otro lado."
              : "Cambia de filtro para ver los demás."
          }
        />
      ) : null}
      {orders.length > 0 ? (
        // La tabla pide su ancho, no el de la ventana: con la Ayuda abierta al lado, si no cabe,
        // pasa a tarjetas.
        <div className="@container elevated overflow-hidden rounded-xl border bg-card">
          <div className="hidden grid-cols-[3.5rem_minmax(0,1.1fr)_minmax(0,1.8fr)_5.5rem_minmax(0,1fr)_minmax(0,1fr)_9.5rem] gap-4 border-b bg-surface-muted px-4 py-2.5 text-xs font-semibold text-muted-foreground @3xl:grid">
            <span>Pedido</span>
            <span>Cliente</span>
            <span>Productos</span>
            <span className="text-right">Total</span>
            <span>Pago</span>
            <span>Entrega</span>
            <span>Estado</span>
          </div>
          <ul className="flex flex-col divide-y">
            {orders.map((order) => (
              <li key={order.id}>
                <button
                  type="button"
                  onClick={() => setOpen(order.id)}
                  className="grid w-full grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-1 px-4 py-3 text-left transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset @3xl:grid-cols-[3.5rem_minmax(0,1.1fr)_minmax(0,1.8fr)_5.5rem_minmax(0,1fr)_minmax(0,1fr)_9.5rem] @3xl:items-center"
                >
                  <span className="hidden font-mono text-sm tabular-nums @3xl:block">
                    {order.number}
                  </span>
                  <span className="flex min-w-0 flex-col">
                    <span className="truncate font-semibold">
                      <span className="font-mono font-normal text-muted-foreground @3xl:hidden">
                        {order.number} ·{" "}
                      </span>
                      {order.customerName}
                    </span>
                    <span className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      {CHANNELS[order.channel].replace(/ \(.*\)$/, "")}
                      {order.bySofi ? " · lo armó Sofi" : ""}
                      {order.exchangeOf ? ` · cambio del ${order.exchangeOf}` : ""}
                      {order.test ? <Badge variant="outline">Prueba</Badge> : null}
                    </span>
                  </span>
                  <span className="col-start-1 min-w-0 text-sm @3xl:col-start-auto @3xl:line-clamp-2">
                    {lineSummary(order.lines)}
                  </span>
                  <span className="col-start-2 row-start-1 flex flex-col text-right tabular-nums @3xl:col-start-auto @3xl:row-start-auto">
                    <span className="font-semibold">
                      {money(order.totalCents, order.currency ?? store.currency)}
                    </span>
                    {order.balance.dueCents > 0 && order.balance.dueCents < order.totalCents ? (
                      <span className="text-xs text-warning">
                        falta {money(order.balance.dueCents, order.currency ?? store.currency)}
                      </span>
                    ) : null}
                  </span>
                  <span className="col-start-1 min-w-0 text-sm @3xl:col-start-auto">
                    {order.paymentName}
                    {order.confirmedBy ? (
                      <span className="text-muted-foreground">
                        {" "}
                        · confirmado por {order.confirmedBy}
                      </span>
                    ) : null}
                  </span>
                  <span className="col-start-1 min-w-0 text-sm text-muted-foreground @3xl:col-start-auto">
                    {order.deliveryName}
                    {order.deliverOn ? ` · ${dayName(order.deliverOn, today)}` : ""}
                  </span>
                  <span className="col-start-2 row-start-2 justify-self-end @3xl:col-start-auto @3xl:row-start-auto @3xl:justify-self-start">
                    <StateBadge order={order} />
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {/* Otro pedido es otra superficie: lo tocado en el anterior no viaja al nuevo. */}
      {open ? <OrderSheet key={open} orderId={open} onClose={() => setOpen(null)} /> : null}
      {adding ? (
        <NewOrderSheet
          onClose={() => setAdding(false)}
          onCreated={(id) => {
            setAdding(false)
            setOpen(id)
          }}
        />
      ) : null}
    </>
  )
}

/* ------------------------------------------------------------------- el pedido abierto */

export function useOrderAction(storeId: string, orderId: string, onDone?: () => void) {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown; done?: string }) =>
      api<{ order: OrderDetail }>(`/api/stores/${storeId}/orders/${orderId}/${path}`, {
        method: "POST",
        body: body ?? {},
      }),
    onSuccess: async (data, vars) => {
      queryClient.setQueryData(["pedido", storeId, orderId], data.order)
      // La lista y lo que le toca a cada uno en Inicio.
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ORDERS_KEY(storeId) }),
        queryClient.invalidateQueries({ queryKey: HOME_KEY(storeId) }),
      ])
      if (vars.done) toast.success(vars.done)
      onDone?.()
    },
  })
}

/** El pedido abierto, al lado: sus datos, sus pagos con su captura y lo que se puede hacer. */
export function OrderSheet({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const { store } = useStoreContext()
  const detail = useQuery({
    queryKey: ["pedido", store.id, orderId],
    queryFn: async () =>
      (await api<{ order: OrderDetail }>(`/api/stores/${store.id}/orders/${orderId}`)).order,
  })
  const order = detail.data
  return (
    <DetailDrawer
      open
      size="xl"
      // Un pedido de prueba lleva su numeración: se dice «Prueba», nunca como una venta.
      title={
        order
          ? `${order.test ? "Prueba" : "Pedido"} ${order.number} · ${order.customerName}`
          : "Pedido"
      }
      headerContent={
        order ? (
          <span className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            <StateBadge order={order} />
            {order.test ? <Badge variant="outline">Prueba</Badge> : null}
            <span>
              {CHANNELS[order.channel].replace(/ \(.*\)$/, "")} · anotado el {when(order.createdAt)}
              {order.bySofi ? " · lo armó Sofi" : ""}
            </span>
            {order.campaign ? (
              <span className="basis-full break-words text-primary">
                Venta de la campaña «{order.campaign.title}» · porque {order.campaign.reason}
              </span>
            ) : null}
          </span>
        ) : null
      }
      isLoading={detail.isPending}
      onClose={onClose}
    >
      {detail.isError ? (
        <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
      ) : null}
      {order ? <OrderBody order={order} /> : null}
    </DetailDrawer>
  )
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2 border-t py-4 first:border-t-0">
      <h3 id={id} className="text-sm font-semibold">
        {title}
      </h3>
      {children}
    </section>
  )
}

export function Row({
  label,
  children,
  strong,
}: {
  label: ReactNode
  children: ReactNode
  strong?: boolean
}) {
  return (
    <div className={`flex justify-between gap-4 text-sm ${strong ? "font-semibold" : ""}`}>
      <span className={strong ? "" : "text-muted-foreground"}>{label}</span>
      <span className="text-right tabular-nums">{children}</span>
    </div>
  )
}

/** El total sin IGV y su IGV, encima del total: solo con un régimen que lo separa. */
function TaxRows({ order }: { order: Pick<OrderDetail, "tax" | "currency"> }) {
  const { tax, currency } = order
  if (!tax) return null
  return (
    <>
      <Row label="Sin IGV">{money(tax.baseCents, currency)}</Row>
      <Row label={`IGV (${tax.percent} %)`}>{money(tax.taxCents, currency)}</Row>
    </>
  )
}

/** Un pedido de prueba, abierto por un enlace: lo que lleva, sin pasos de cobro ni de entrega. */
function TestOrderBody({ order }: { order: OrderDetail }) {
  const cur = order.currency
  return (
    <div className="flex flex-col gap-4">
      <PageNotice tone="aviso" label="Es una prueba">
        Es de «Probar como clienta»: no es una venta. No se cobró, no movió el stock, no se entrega
        ni se le avisa a nadie, y no entra a Pedidos.
      </PageNotice>
      <ul className="flex flex-col gap-2 text-sm">
        {order.lines.map((line) => (
          <li key={line.id} className="flex justify-between gap-4">
            <span>
              {line.quantity} × {line.productName}
              {line.variantName === "Única" ? "" : ` · ${line.variantName}`}
            </span>
            <span className="tabular-nums">
              {line.gift ? "regalo" : money(line.unitCents * line.quantity, cur)}
            </span>
          </li>
        ))}
      </ul>
      <div className="flex flex-col gap-1">
        <TaxRows order={order} />
        <Row label="Total" strong>
          {money(order.totalCents, cur)}
        </Row>
      </div>
    </div>
  )
}

function OrderBody({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
  const can = (p: string) => store.permissions.includes(p)
  const cur = order.currency
  const absorbed = order.deliveryListCents - order.deliveryCents
  const open = !["delivered", "cancelled"].includes(order.state)
  // Con dinero devuelto, el pedido ya no se anula (lo devuelto salió de la caja).
  const cancelAllowed =
    open && order.refunds.length === 0 && (!order.moneyIn || can("payments.confirm"))
  const notShipped = NOT_SHIPPED.includes(order.state)
  const [changing, setChanging] = useState(false)
  const { balance } = order
  // Un cambio (tablero 17): lo que vuelve se descuenta; un total bajo cero es lo que se devuelve.
  const exchange = order.exchangeOf !== null

  // Un pedido de prueba no es una venta: no entra a Pedidos, no sale ni se entrega (el servidor
  // también lo frena). Si se abre por un enlace, se ve sin sus pasos.
  if (order.test) return <TestOrderBody order={order} />

  return (
    <div className="flex flex-col">
      <NextStep order={order} />
      <ExchangeLinks order={order} />
      {order.state === "delivered" && order.returnable.length > 0 && can("sales.handle") ? (
        <ExchangeAction order={order} />
      ) : null}
      {notShipped && !exchange && can("sales.handle") ? (
        <div className="flex flex-wrap gap-2 pb-2">
          <Button variant="outline" onClick={() => setChanging(true)}>
            <Pencil aria-hidden />
            Cambiar
          </Button>
        </div>
      ) : null}
      {changing ? (
        <NewOrderSheet
          editing={order}
          onClose={() => setChanging(false)}
          onCreated={() => setChanging(false)}
        />
      ) : null}
      <Block title="Productos">
        <ul className="flex flex-col gap-3">
          {order.lines.map((line) => (
            <li key={line.id} className="flex items-center gap-3">
              <Photo storeId={store.id} photoId={line.photoId} alt="" className="size-10" />
              <div className="flex min-w-0 flex-1 flex-col text-sm">
                <span className="truncate font-medium">
                  {line.productName}
                  {line.variantName === "Única" ? "" : ` · ${line.variantName}`}
                </span>
                <span className="text-xs text-muted-foreground">
                  {line.quantity} × {line.gift ? "regalo" : money(line.unitCents, cur)}
                  {!line.gift && line.unitCents < line.listUnitCents
                    ? ` (lista ${money(line.listUnitCents, cur)})`
                    : ""}
                  {" · "}
                  {line.sku}
                </span>
              </div>
              <span className="text-sm tabular-nums">
                {line.gift ? "—" : money(line.unitCents * line.quantity, cur)}
              </span>
            </li>
          ))}
        </ul>
        {order.lines.length === 0 && exchange ? (
          <p className="text-sm text-muted-foreground">Es una devolución: no se lleva nada.</p>
        ) : null}
        <ReturnLines order={order} />
        <div className="mt-1 flex flex-col gap-1 border-t pt-2">
          <Row label="Productos">{money(order.subtotalCents, cur)}</Row>
          {exchange ? <Row label="Vuelve">− {money(order.returnCreditCents, cur)}</Row> : null}
          <Row
            label={`${exchange ? "Envío del cambio" : "Envío"} · ${order.deliveryName}${order.deliveryZone ? ` (${order.deliveryZone})` : ""}`}
          >
            {order.deliveryListCents === 0
              ? "Gratis"
              : order.deliveryCents === 0 && exchange
                ? `Lo paga la tienda (${money(order.deliveryListCents, cur)})`
                : order.deliveryCents === 0
                  ? "Gratis"
                  : money(order.deliveryCents, cur)}
          </Row>
          <TaxRows order={order} />
          {order.totalCents < 0 ? (
            <Row label="A devolver" strong>
              {money(-order.totalCents, cur)}
            </Row>
          ) : (
            <Row label="Total" strong>
              {money(order.totalCents, cur)}
            </Row>
          )}
        </div>
        {!exchange && (order.marginUsedCents > 0 || order.deliveryFreeByPolicy) ? (
          <p className="rounded-lg bg-surface-muted px-3 py-2 text-xs text-muted-foreground">
            {[
              order.discountCents > 0 ? `descuento de ${money(order.discountCents, cur)}` : null,
              absorbed > 0
                ? order.deliveryFreeByPolicy
                  ? `envío gratis por compra desde el mínimo de la forma de entrega`
                  : `la tienda pone ${money(absorbed, cur)} del envío`
                : null,
              order.giftCents > 0 ? `regalo de ${money(order.giftCents, cur)} (a su mínimo)` : null,
            ]
              .filter(Boolean)
              .join(", ")
              .replace(/^./, (c) => `Se cedió: ${c}`)}
            .
            {order.marginUsedCents > 0
              ? ` Usó ${money(order.marginUsedCents, cur)} de ${money(order.marginCents, cur)} de margen.`
              : ""}
            {order.priceExpiresAt && open && !order.moneyIn
              ? order.priceExpired
                ? " El precio acordado ya venció."
                : ` El precio vale hasta el ${when(order.priceExpiresAt)}`
              : ""}
          </p>
        ) : null}
      </Block>

      <Block title="Cobro">
        {order.totalCents > 0 || !exchange ? (
          <Row label="Medio de pago">{order.paymentName}</Row>
        ) : null}
        {order.payments.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {exchange && order.totalCents <= 0
              ? "No hay nada que cobrar."
              : order.paymentCollection === "on_delivery"
                ? "Se cobra al entregar."
                : "Todavía no hay pagos anotados."}
          </p>
        ) : (
          <ul className="flex flex-col gap-2">
            {order.payments.map((p) => (
              <PaymentItem key={p.id} order={order} payment={p} />
            ))}
          </ul>
        )}
        {order.payments.length > 0 && order.state !== "cancelled" ? (
          <div className="flex flex-col gap-1 border-t pt-2">
            {balance.confirmedCents > 0 ? (
              <Row label="Cobrado">{money(balance.confirmedCents, cur)}</Row>
            ) : null}
            {balance.pendingCents > 0 ? (
              <Row label="Por confirmar">{money(balance.pendingCents, cur)}</Row>
            ) : null}
            {balance.dueCents > 0 ? (
              <Row label="Falta cobrar" strong>
                {money(balance.dueCents, cur)}
              </Row>
            ) : balance.paid ? (
              <Row label="Falta cobrar">Nada: está pagado</Row>
            ) : null}
          </div>
        ) : null}
        <RefundLines order={order} />
        {balance.overCents > 0 && order.state !== "cancelled" ? (
          <p className="text-sm text-warning">
            {exchange
              ? `Falta devolver ${money(balance.overCents, cur)}.`
              : `Sobra ${money(balance.overCents, cur)} de lo pagado: revisa si hay que devolverlo.`}
          </p>
        ) : null}
        {balance.overCents > 0 && order.state !== "cancelled" && can("payments.confirm") ? (
          <RefundAction order={order} />
        ) : null}
        {order.state === "to_pay" ? (
          <CollectActions order={order} />
        ) : order.state !== "cancelled" && balance.dueCents > 0 ? (
          <OtherPayment order={order} />
        ) : null}
      </Block>

      <Block title="Entrega">
        {order.customerId ? (
          <Row label="Clienta">
            <Link
              className="underline"
              to="/s/$id/customers/$customerId"
              params={{ id: store.id, customerId: order.customerId }}
            >
              Ver su ficha
            </Link>
          </Row>
        ) : null}
        <Row label="Forma">{order.deliveryName}</Row>
        {order.deliverOn ? (
          <Row label="Día">{dayName(order.deliverOn, storeToday(store.timeZone))}</Row>
        ) : null}
        {order.address ? <Row label="Dirección">{order.address}</Row> : null}
        {order.customerPhone ? (
          <Row label="Teléfono">
            <a className="underline" href={`tel:${order.customerPhone.replace(/[^+\d]/g, "")}`}>
              {order.customerPhone}
            </a>
          </Row>
        ) : null}
        {order.slot ? <Row label="Franja">{order.slot.label}</Row> : null}
        {order.courierName ? <Row label="Lo lleva">{order.courierName}</Row> : null}
        {order.agency ? <Row label="Agencia">{order.agency}</Row> : null}
        {order.tracking ? (
          <Row label="Número de envío">
            {order.tracking}
            {agencySite(order.agency) ? (
              <>
                {" · "}
                <a
                  className="underline"
                  href={agencySite(order.agency) ?? ""}
                  target="_blank"
                  rel="noopener noreferrer"
                >
                  Seguir en la web de {order.agency}
                </a>
              </>
            ) : null}
          </Row>
        ) : null}
        {order.notes ? <p className="text-sm">{order.notes}</p> : null}
        {(order.state === "to_ship" || order.state === "on_the_way") && can("deliveries") ? (
          <DeliveryActions order={order} />
        ) : null}
        {notShipped && can("deliveries") ? (
          <div className="flex flex-wrap gap-2 pt-1">
            <MoveToDay order={order} />
          </div>
        ) : null}
      </Block>

      <Block title="Lo que pasó">
        <History order={order} />
      </Block>

      {cancelAllowed ? <CancelOrder order={order} /> : null}
      {open && order.moneyIn && !can("payments.confirm") ? (
        <p className="pt-2 text-xs text-muted-foreground">
          Un pedido que ya tiene un pago lo anula quien confirma pagos.
        </p>
      ) : null}
    </div>
  )
}

/** Lo que toca ahora, en una línea, arriba de todo. */
function NextStep({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
  const due = order.balance.dueCents
  const dueText = money(due, order.currency)
  const text: Record<OrderDetail["state"], string | null> = {
    to_pay: order.priceExpired
      ? "El precio acordado venció: si sigue en pie, usa «Cambiar» para volver a acordarlo."
      : order.linkConnected
        ? "Falta que pague. Mándale el link de pago o anota su captura cuando llegue."
        : order.linkTestMode
          ? "Falta que pague. Mercado Pago está en modo prueba: este pedido se cobra con captura o al recibir."
          : "Falta que pague. Anota su captura cuando llegue.",
    to_confirm: "Revisa la cuenta de la tienda y confirma el pago, o di que no coincide.",
    to_ship: order.stockPending
      ? "Ya pagó, pero no alcanza el stock de lo que lleva: registra la entrada en el catálogo antes de que salga."
      : due > 0
        ? `Listo para salir. Falta cobrar ${dueText}: se cobra al entregar.`
        : order.balance.paid
          ? "Pagado. Listo para salir."
          : "Listo para salir. Falta confirmar un pago.",
    on_the_way:
      due > 0
        ? `Va en camino. Al entregar, cobra ${dueText}.`
        : "Va en camino. Márcalo como entregado cuando llegue.",
    delivered: due > 0 ? `Entregado, pero falta cobrar ${dueText}.` : null,
    cancelled: order.cancelReason ? `Anulado: ${order.cancelReason}` : null,
  }
  const missed = missedReason(order)
  // Un cambio que cuesta menos o una devolución: lo que sobra se devuelve y se anota. Sin nada que
  // cobrar, el cambio no dice «Pagado»: lo que importa es recoger lo que vuelve.
  const noCharge = order.exchangeOf !== null && order.totalCents <= 0
  const refund =
    order.exchangeOf && order.balance.overCents > 0 && order.state !== "cancelled"
      ? `Falta devolver ${money(order.balance.overCents, order.currency)}: cuando lo devuelvas desde tu app, usa «Anotar la devolución».`
      : null
  const exchangeText: Partial<Record<OrderDetail["state"], string>> = {
    to_ship: order.stockPending
      ? (text.to_ship ?? "")
      : `Listo para salir: recoge lo que vuelve. ${refund ?? ""}`.trim(),
    on_the_way: `Va en camino: al entregar, recoge lo que vuelve. ${refund ?? ""}`.trim(),
    delivered: refund ?? "",
  }
  const message =
    missed !== null && !order.stockPending
      ? `Volvió sin entregar («${missed}»). Sale ${order.deliverOn ? dayName(order.deliverOn, storeToday(store.timeZone)) : "cuando elijas"}${due > 0 ? `; al entregar, cobra ${dueText}` : ""}.`
      : refund || noCharge
        ? exchangeText[order.state] || text[order.state]
        : text[order.state]
  if (!message) return null
  const warn =
    order.priceExpired ||
    order.stockPending ||
    order.state === "to_confirm" ||
    (order.state === "delivered" && due > 0)
  return (
    <p
      className={`mb-2 rounded-lg px-3 py-2 text-sm ${warn ? "bg-warning-soft text-warning" : "bg-surface-muted"}`}
    >
      {message}
    </p>
  )
}

const PAYMENT_KINDS: Record<OrderPayment["kind"], string> = {
  link: "Por el link",
  proof: "Captura",
  on_delivery: "Al recibir",
}

export function PaymentItem({ order, payment }: { order: OrderDetail; payment: OrderPayment }) {
  const { store } = useStoreContext()
  const cur = order.currency
  const canConfirm = store.permissions.includes("payments.confirm")
  const [rejecting, setRejecting] = useState(false)
  const [undoing, setUndoing] = useState(false)
  const [correcting, setCorrecting] = useState(false)
  const checkId = useId()
  const [reason, setReason] = useState("")
  const action = useOrderAction(store.id, order.id, () => {
    setRejecting(false)
    setUndoing(false)
  })
  // Deshacer: solo una captura confirmada, de un pedido que no se entregó ni se anuló.
  const undoable =
    canConfirm &&
    payment.kind === "proof" &&
    payment.status === "confirmed" &&
    !["delivered", "cancelled"].includes(order.state)
  const onlyConfirmed =
    order.payments.filter((p) => p.status === "confirmed").length === 1 &&
    order.state === "to_ship" &&
    order.paymentCollection !== "on_delivery"
  const review = (body: { decision: "confirmar" } | { decision: "mismatch"; reason: string }) =>
    action.mutate({
      path: `payments/${payment.id}/review`,
      body,
      done: body.decision === "confirmar" ? "Pago confirmado" : "Anotado: el pago no coincide",
    })
  const status = {
    to_confirm: <Badge variant="warning">Por confirmar</Badge>,
    confirmed: <Badge variant="success">Confirmado</Badge>,
    mismatch: <Badge variant="destructive">No coincide</Badge>,
  }[payment.status]
  return (
    <li className="flex flex-col gap-2 rounded-lg border px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
        <span className="font-medium">
          {payment.methodName} · {money(payment.amountCents, cur)}
          {payment.operation ? (
            <span className="font-normal text-muted-foreground"> · op. {payment.operation}</span>
          ) : null}
        </span>
        {status}
      </div>
      <p className="text-xs text-muted-foreground">
        {PAYMENT_KINDS[payment.kind]} ·{" "}
        {payment.byLink
          ? `llegó por el link el ${when(payment.createdAt)}`
          : `anotado por ${payment.createdByName ?? "alguien del equipo"} el ${when(payment.createdAt)}`}
        {payment.reviewedAt && payment.reviewedByName
          ? `; ${payment.status === "confirmed" ? "confirmed" : "revisado"} por ${payment.reviewedByName} el ${when(payment.reviewedAt)}`
          : ""}
      </p>
      {payment.note ? <p className="text-sm">{payment.note}</p> : null}
      {undoable ? (
        <Button variant="ghost" size="sm" className="self-start" onClick={() => setUndoing(true)}>
          Deshacer
        </Button>
      ) : null}
      {payment.hasPhoto ? (
        <ReceiptImage storeId={store.id} orderId={order.id} paymentId={payment.id} />
      ) : null}
      {payment.status === "to_confirm" ? (
        <ReceiptCheckNote id={checkId} payment={payment} currency={cur} />
      ) : null}
      {payment.status === "to_confirm" ? (
        canConfirm ? (
          <>
            {order.state === "cancelled" ? (
              <p className="text-sm text-warning">
                El pedido está anulado: si lo confirmas, queda anotado para ver si hay que
                devolverlo.
              </p>
            ) : payment.overIfConfirmedCents > 0 ? (
              <p className="text-sm text-warning">
                Con este pago se cobra {money(payment.overIfConfirmedCents, cur)} más que el total (
                {money(order.totalCents, cur)}): si lo confirmas, queda como pago doble para
                revisar.
              </p>
            ) : order.balance.dueCents > 0 ? (
              <p className="text-sm text-muted-foreground">
                Es una parte del total: después de confirmarlo, faltan{" "}
                {money(order.balance.dueCents, cur)}.
              </p>
            ) : null}
            {order.priceExpiresAt && payment.createdAt > order.priceExpiresAt ? (
              <p className="text-sm text-warning">El precio acordado venció antes de este pago.</p>
            ) : null}
            <div className="flex flex-wrap gap-2">
              <SubmitButton
                pending={
                  action.isPending && action.variables?.path.endsWith("review") && !rejecting
                }
                onClick={() => review({ decision: "confirmar" })}
                aria-describedby={payment.check || payment.repeated.length ? checkId : undefined}
              >
                Confirmar pago
              </SubmitButton>
              <Button variant="outline" onClick={() => setRejecting(true)}>
                No coincide
              </Button>
              {payment.kind === "proof" ? (
                <Button variant="ghost" onClick={() => setCorrecting(true)}>
                  Corregir lo anotado
                </Button>
              ) : null}
            </div>
            {action.isError && !rejecting && !undoing ? (
              <p role="alert" className="text-sm text-danger">
                {action.error.message}
              </p>
            ) : null}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            Lo confirma alguien del equipo que puede confirmar pagos.
          </p>
        )
      ) : null}
      <ConfirmDialog
        open={rejecting}
        title="El pago no coincide"
        description={
          order.state === "to_confirm" &&
          order.payments.filter((p) => p.status === "to_confirm").length === 1
            ? "El pedido vuelve a «Por pagar». Pídele al cliente que lo revise: el aviso queda escrito en el pedido, pero todavía no se envía solo."
            : "Queda anotado con tu motivo, y el pedido sigue como está."
        }
        confirmLabel="Anotar que no coincide"
        cancelLabel="Volver"
        pending={action.isPending}
        confirmDisabled={reason.trim().length < 3}
        error={action.isError ? action.error.message : null}
        onConfirm={() => review({ decision: "mismatch", reason })}
        onClose={() => setRejecting(false)}
      >
        <ReasonField
          value={reason}
          onChange={setReason}
          placeholder="Por ejemplo: no aparece en la cuenta, el monto es otro"
        />
      </ConfirmDialog>
      <ConfirmDialog
        open={undoing}
        variant="default"
        title="Deshacer la confirmación"
        description={
          onlyConfirmed
            ? "El pago vuelve a «Por confirmar» y el pedido espera su pago: lo que salió del stock vuelve hasta que se confirme otra vez."
            : "El pago vuelve a «Por confirmar» para revisarlo otra vez."
        }
        confirmLabel="Deshacer"
        cancelLabel="Volver"
        pending={action.isPending}
        confirmDisabled={reason.trim().length < 3}
        error={action.isError && undoing ? action.error.message : null}
        onConfirm={() =>
          action.mutate({
            path: `payments/${payment.id}/undo`,
            body: { reason },
            done: "Confirmación deshecha: el pago queda por confirmar",
          })
        }
        onClose={() => setUndoing(false)}
      >
        <ReasonField
          value={reason}
          onChange={setReason}
          placeholder="Por ejemplo: lo confirmé en el pedido equivocado"
        />
      </ConfirmDialog>
      {correcting ? (
        <CorrectSheet order={order} payment={payment} onClose={() => setCorrecting(false)} />
      ) : null}
    </li>
  )
}

/**
 * «Corregir lo anotado» (mesa «Imágenes en gestorIA»): el monto o el número de operación que se
 * tecleó mal. El pago sigue por confirmar, sin «No coincide» y sin avisarle a la clienta; queda en
 * la historia con lo de antes.
 */
function CorrectSheet({
  order,
  payment,
  onClose,
}: {
  order: OrderDetail
  payment: OrderPayment
  onClose: () => void
}) {
  const { store } = useStoreContext()
  const cur = order.currency
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: (sent: { amountCents: number; operation: string }) =>
      api<{ order: OrderDetail }>(
        `/api/stores/${store.id}/orders/${order.id}/payments/${payment.id}/correct`,
        { method: "POST", body: sent },
      ),
    onSuccess: async (data) => {
      queryClient.setQueryData(["pedido", store.id, order.id], data.order)
      await queryClient.invalidateQueries({ queryKey: ORDERS_KEY(store.id) })
      toast.success("Corregido: el pago sigue por confirmar")
      onClose()
    },
  })
  const form = useAppForm({
    defaultValues: {
      amount: moneyInput(payment.amountCents, cur),
      operation: payment.operation ?? "",
    },
    validators: {
      onSubmit: z.object({
        amount: z
          .string()
          .refine(
            (text) => Boolean(readMoney(text, cur)),
            "Escribe el monto que se ve en la captura",
          ),
        operation: z.string(),
      }),
    },
    onSubmit: async ({ value }) => {
      await save.mutateAsync({
        amountCents: readMoney(value.amount, cur) ?? 0,
        operation: value.operation.trim(),
      })
    },
  })
  const surface = useFormSurface(form, { fieldMap: { amountCents: "amount" } })
  return (
    <FormDrawer
      {...surface}
      open
      title={`Corregir lo anotado · pedido ${order.number}`}
      description="Arregla lo que se tecleó mal. El pago sigue por confirmar y a la clienta no le llega ningún aviso."
      submitLabel="Guardar"
      onClose={onClose}
    >
      <FieldGroup>
        {payment.hasPhoto ? (
          <ReceiptImage storeId={store.id} orderId={order.id} paymentId={payment.id} />
        ) : null}
        <form.AppField name="amount">
          {(field) => (
            <field.Control
              label="Monto"
              description={`Anotado: ${money(payment.amountCents, cur)}. Escribe el que se ve en la captura.`}
            >
              {(control) => (
                <MoneyInput
                  control={control}
                  currency={cur}
                  value={field.state.value}
                  onChange={field.handleChange}
                  autoFocus
                />
              )}
            </field.Control>
          )}
        </form.AppField>
        <form.AppField name="operation">
          {(field) => <field.TextField label="Número de operación (opcional)" maxLength={60} />}
        </form.AppField>
      </FieldGroup>
    </FormDrawer>
  )
}

function ReasonField({
  value,
  onChange,
  placeholder,
}: {
  value: string
  onChange: (value: string) => void
  placeholder: string
}) {
  const id = useId()
  return (
    <Field>
      <FieldLabel htmlFor={id}>Motivo</FieldLabel>
      <Textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        maxLength={300}
        rows={3}
      />
      <FieldDescription>Queda escrito en el pedido, con tu nombre.</FieldDescription>
    </Field>
  )
}

/** Por pagar: el link de pago (primero) o la captura del pago. */
function CollectActions({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const [capturing, setCapturing] = useState(false)
  const link = useMutation({
    mutationFn: () =>
      api<{ url: string }>(`/api/stores/${store.id}/orders/${order.id}/link`, { method: "POST" }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ["pedido", store.id, order.id] })
    },
  })
  const url = link.data?.url ?? order.linkUrl
  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success("Link copiado. Pégalo en la conversación con el cliente.")
    } catch {
      toast.error("No se pudo copiar: selecciona el link y cópialo.")
    }
  }
  return (
    <div className="flex flex-col gap-3">
      {url ? (
        <div className="flex flex-col gap-1.5 rounded-lg bg-surface-muted px-3 py-2.5">
          <span className="text-xs font-semibold">
            Link de pago por {money(order.totalCents, order.currency)}
          </span>
          <div className="flex items-center gap-2">
            <Input
              readOnly
              value={url}
              aria-label="Link de pago"
              onFocus={(e) => e.target.select()}
            />
            <Button
              variant="outline"
              size="icon"
              onClick={() => void copy(url)}
              aria-label="Copiar el link"
            >
              <Copy aria-hidden />
            </Button>
          </div>
          <span className="text-xs text-muted-foreground">
            Cuando pague con el link, el pedido pasa a pagado solo.
          </span>
        </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        {!url && order.linkConnected && !order.priceExpired ? (
          <SubmitButton pending={link.isPending} onClick={() => link.mutate()}>
            <Link2 aria-hidden />
            Crear link de pago
          </SubmitButton>
        ) : null}
        <Button
          variant={url || order.linkConnected ? "outline" : "default"}
          onClick={() => setCapturing(true)}
        >
          <ReceiptText aria-hidden />
          Anotar captura del pago
        </Button>
      </div>
      {!order.linkConnected ? (
        <p className="text-xs text-muted-foreground">
          {order.linkBroken
            ? "Mercado Pago ya no deja cobrar con la cuenta de la tienda: hay que volver a conectarla en Configuración › Integraciones › Mercado Pago."
            : order.linkTestMode
              ? "Mercado Pago está en modo prueba: con dinero de prueba no se cobra un pedido. Se pasa a «Cobrar de verdad» en Configuración › Integraciones › Mercado Pago."
              : store.permissions.includes("settings")
                ? "Para cobrar con link de pago, conecta Mercado Pago en Configuración › Integraciones › Mercado Pago."
                : "El link de pago se usa cuando el Dueño lo conecte."}
        </p>
      ) : null}
      {link.isError ? (
        <p role="alert" className="text-sm text-danger">
          {link.error.message}
        </p>
      ) : null}
      {capturing ? <ReceiptSheet order={order} onClose={() => setCapturing(false)} /> : null}
    </div>
  )
}

/**
 * Los medios de la tienda con que se puede anotar un pago de una forma (una captura, o en la
 * puerta), con el del pedido primero si se cobra así. El servidor los vuelve a comprobar.
 */
function useMethodsFor(order: OrderDetail, collection: PaymentMethod["collection"]) {
  const { store } = useStoreContext()
  const lists = useQuery({
    queryKey: ["pagos-y-entregas", store.id],
    queryFn: () =>
      api<{ payments: PaymentMethod[]; deliveries: DeliveryMethod[] }>(
        `/api/stores/${store.id}/payments-and-delivery`,
      ),
  })
  const methods = (lists.data?.payments ?? []).filter(
    (m) => m.collection === collection && (m.isActive || m.name === order.paymentName),
  )
  const own = methods.find((m) => m.name === order.paymentName)
  return own ? [own, ...methods.filter((m) => m !== own)] : methods
}

/**
 * Ya sale (o salió) y falta cobrar: un pago más antes de la puerta, como el resto por Yape o un
 * adelanto de un pedido que se paga al recibir.
 */
function OtherPayment({ order }: { order: OrderDetail }) {
  const [capturing, setCapturing] = useState(false)
  return (
    <div className="flex flex-wrap gap-2 pt-1">
      <Button variant="outline" onClick={() => setCapturing(true)}>
        <ReceiptText aria-hidden />
        {order.payments.length > 0 ? "Anotar otro pago" : "Anotar un pago"}
      </Button>
      {capturing ? <ReceiptSheet order={order} onClose={() => setCapturing(false)} /> : null}
    </div>
  )
}

function ReceiptSheet({ order, onClose }: { order: OrderDetail; onClose: () => void }) {
  const { store } = useStoreContext()
  const cur = order.currency
  const queryClient = useQueryClient()
  const due = order.balance.dueCents
  const methods = useMethodsFor(order, "proof")
  const fileInput = useRef<HTMLInputElement>(null)
  const save = useMutation({
    mutationFn: async (sent: {
      amountCents: number
      operation: string
      methodId: string
      file: File | null
    }) => {
      const form = new FormData()
      form.set("amountCents", String(sent.amountCents))
      form.set("operation", sent.operation)
      if (sent.methodId) form.set("methodId", sent.methodId)
      if (sent.file) form.set("captura", await shrinkPhoto(sent.file), "captura")
      return api<{ order: OrderDetail }>(`/api/stores/${store.id}/orders/${order.id}/receipt`, {
        method: "POST",
        form,
      })
    },
    onSuccess: async (data) => {
      queryClient.setQueryData(["pedido", store.id, order.id], data.order)
      await queryClient.invalidateQueries({ queryKey: ORDERS_KEY(store.id) })
      toast.success("Captura anotada: queda por confirmar")
      onClose()
    },
  })
  const form = useAppForm({
    // El medio del pedido llega con los de la tienda: sin tocar nada, el formulario lo toma.
    defaultValues: {
      methodId: methods[0]?.id ?? "",
      amount: moneyInput(due || order.totalCents, cur),
      operation: "",
      file: null as File | null,
    },
    validators: {
      onSubmit: z.object({
        methodId: z.string(),
        amount: z
          .string()
          .refine(
            (text) => Boolean(readMoney(text, cur)),
            "Escribe el monto que se ve en la captura",
          ),
        operation: z.string(),
        file: z.custom<File | null>(),
      }),
    },
    onSubmit: async ({ value }) => {
      await save.mutateAsync({
        amountCents: readMoney(value.amount, cur) ?? 0,
        operation: value.operation.trim(),
        methodId: value.methodId || methods[0]?.id || "",
        file: value.file,
      })
    },
  })
  const surface = useFormSurface(form, {
    fieldMap: { amountCents: "amount", captura: "file" },
  })
  const file = useStore(form.store, (s) => s.values.file)
  const [preview, setPreview] = useState<string | null>(null)
  useEffect(() => {
    if (!file) return setPreview(null)
    const next = URL.createObjectURL(file)
    setPreview(next)
    return () => URL.revokeObjectURL(next)
  }, [file])
  return (
    <FormDrawer
      {...surface}
      open
      title={`Captura del pago · pedido ${order.number}`}
      description="Anota lo que se ve en la captura. Alguien que puede confirmar pagos revisa la cuenta y lo confirma."
      submitLabel="Anotar captura"
      onClose={onClose}
    >
      <FieldGroup>
        {methods.length > 1 ? (
          <form.AppField name="methodId">
            {(field) => (
              <field.SelectField
                label="Medio"
                options={methods.map((m) => ({ value: m.id, label: m.name }))}
              />
            )}
          </form.AppField>
        ) : null}
        <form.AppField name="amount">
          {(field) => (
            <field.Control
              label="Monto"
              description={
                due < order.totalCents
                  ? `Falta cobrar ${money(due, cur)} de ${money(order.totalCents, cur)}.`
                  : `El total del pedido es ${money(order.totalCents, cur)}. Si paga una parte, anota lo que pagó.`
              }
            >
              {(control) => (
                <MoneyInput
                  control={control}
                  currency={cur}
                  value={field.state.value}
                  onChange={field.handleChange}
                  autoFocus
                />
              )}
            </field.Control>
          )}
        </form.AppField>
        <form.AppField name="operation">
          {(field) => <field.TextField label="Número de operación (opcional)" maxLength={60} />}
        </form.AppField>
        <form.AppField name="file">
          {(field) => (
            <field.Control
              label="Imagen de la captura (opcional)"
              description="Queda guardada con el pedido para revisarla después."
            >
              {(control) => (
                <>
                  <input
                    ref={fileInput}
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    className="sr-only"
                    tabIndex={-1}
                    aria-hidden
                    onChange={(e) => field.handleChange(e.target.files?.[0] ?? null)}
                  />
                  {preview ? (
                    <img
                      src={preview}
                      alt="La captura elegida"
                      className="max-h-56 w-fit rounded-lg border object-contain"
                    />
                  ) : null}
                  <div className="flex gap-2">
                    <Button
                      {...control.props}
                      variant="outline"
                      type="button"
                      onClick={() => fileInput.current?.click()}
                    >
                      {field.state.value ? "Elegir otra" : "Elegir la imagen"}
                    </Button>
                    {field.state.value ? (
                      <Button
                        variant="ghost"
                        type="button"
                        onClick={() => {
                          field.handleChange(null)
                          if (fileInput.current) fileInput.current.value = ""
                        }}
                      >
                        Quitar
                      </Button>
                    ) : null}
                  </div>
                </>
              )}
            </field.Control>
          )}
        </form.AppField>
      </FieldGroup>
    </FormDrawer>
  )
}

/** Por salir o en camino: «Salió» y «Entregado» (o «Entregado y cobrado»). */
function DeliveryActions({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
  const [step, setStep] = useState<DeliveryStep | null>(null)
  const due = order.balance.dueCents
  const pickup = order.deliveryType === "OnSitePickup"
  return (
    <div className="flex flex-col gap-2 pt-1">
      <div className="flex flex-wrap gap-2">
        {order.state === "to_ship" && !pickup ? (
          <Button onClick={() => setStep("shipped")}>
            <Truck aria-hidden />
            Salió
          </Button>
        ) : null}
        <Button
          variant={order.state === "on_the_way" || pickup ? "default" : "outline"}
          onClick={() => setStep("delivered")}
        >
          <PackageCheck aria-hidden />
          {due > 0 ? `Entregado y cobrado · ${money(due, order.currency)}` : "Entregado"}
        </Button>
        {order.state === "on_the_way" ? (
          <Button variant="ghost" onClick={() => setStep("no_entregado")}>
            <PackageX aria-hidden />
            No se entregó
          </Button>
        ) : null}
        {order.deliveryType === "ParcelService" && order.state === "on_the_way" ? (
          <Button variant="ghost" onClick={() => setStep("envio")}>
            Anotar el envío
          </Button>
        ) : null}
        {!pickup ? (
          <Button variant="ghost" onClick={() => setStep("repartidor")}>
            <UserRound aria-hidden />
            Cambiar repartidor
          </Button>
        ) : null}
      </div>
      <DeliveryStepDialog target={targetOf(order)} step={step} onClose={() => setStep(null)} />
    </div>
  )
}

/**
 * «Pasar a…»: otro día de entrega (y su franja y quién lo lleva), sin anular nada. También desde
 * «Te toca» de Inicio, que solo sabe el número del pedido: lo abre antes, para no cambiar sin ver
 * la franja ni quién lo lleva.
 */
export function MoveToDay({
  order,
  size,
}: {
  order: OrderDetail | Pick<OrderDetail, "id" | "number" | "deliverOn">
  size?: "sm"
}) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const [target, setTarget] = useState<OrderDetail | null>(null)
  const opening = useMutation({
    mutationFn: () =>
      "balance" in order
        ? Promise.resolve(order)
        : queryClient.fetchQuery({
            queryKey: ["pedido", store.id, order.id],
            queryFn: async () =>
              (await api<{ order: OrderDetail }>(`/api/stores/${store.id}/orders/${order.id}`))
                .order,
          }),
    onSuccess: setTarget,
    onError: (error) => toast.error(error.message),
  })
  return (
    <>
      <Button
        variant="outline"
        size={size}
        disabled={opening.isPending}
        onClick={() => opening.mutate()}
      >
        <CalendarClock aria-hidden />
        Pasar a…
      </Button>
      {target ? (
        <DeliveryStepDialog
          target={targetOf(target)}
          step="pasar"
          onClose={() => setTarget(null)}
        />
      ) : null}
    </>
  )
}

function CancelOrder({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
  const [asking, setAsking] = useState(false)
  const [reason, setReason] = useState("")
  const action = useOrderAction(store.id, order.id, () => setAsking(false))
  return (
    <div className="border-t pt-4">
      <Button variant="ghost" className="text-destructive" onClick={() => setAsking(true)}>
        <Trash2 aria-hidden />
        Anular pedido
      </Button>
      <ConfirmDialog
        open={asking}
        variant="destructive"
        title={`Anular el pedido ${order.number}`}
        description={
          order.moneyIn
            ? "Ya pagó: el stock vuelve, pero la devolución del dinero la haces tú, fuera de gestorIA."
            : "Lo que salió del stock vuelve con su movimiento."
        }
        confirmLabel="Anular pedido"
        cancelLabel="Volver"
        pending={action.isPending}
        confirmDisabled={reason.trim().length < 3}
        error={action.isError ? action.error.message : null}
        onConfirm={() =>
          action.mutate({ path: "cancel", body: { reason }, done: "Pedido anulado" })
        }
        onClose={() => setAsking(false)}
      >
        <ReasonField
          value={reason}
          onChange={setReason}
          placeholder="Por ejemplo: el cliente se arrepintió, no había su talla"
        />
      </ConfirmDialog>
    </div>
  )
}

const EVENT_TEXT: Record<Exclude<OrderDetail["events"][number]["action"], "notice">, string> = {
  created: "Anotó el pedido",
  link: "Creó el link de pago",
  proof: "Anotó una captura del pago",
  payment_confirmed: "Confirmó el pago",
  payment_mismatch: "Anotó que el pago no coincide",
  payment_link: "Pago por el link",
  shipped: "Salió",
  delivered: "Entregado",
  cancelled: "Anuló el pedido",
  changed: "Cambió el pedido",
  not_delivered: "No se entregó",
  rescheduled: "Lo pasó a otro día",
  payment_undone: "Deshizo la confirmación del pago",
  courier: "Cambió quién lo lleva",
  shipping: "Anotó el envío por agencia",
  exchange: "Creó un cambio",
  money_refunded: "Anotó lo que devolvió",
  payment_corrected: "Corrigió lo anotado del pago",
}

/** Lo que decía la lectura de la captura cuando se confirmó (la constancia en la historia). */
const CHECK_WORDS: Record<string, string> = {
  not_payment: "no parecía un pago",
  amount: "el monto",
  holder: "el titular",
  date: "la fecha",
  unreadable: "no se pudo revisar",
  duplicate: "ya anotada en otro pedido",
}

function History({ order }: { order: OrderDetail }) {
  return (
    <ol className="flex flex-col gap-2.5">
      {order.events.map((event) => {
        const d = event.detail as Record<string, string | number | boolean | null>
        if (event.action === "notice")
          return (
            <li key={event.id} className="flex flex-col gap-0.5 text-sm">
              <span className="text-xs text-muted-foreground">
                {d.sentByYou
                  ? `Aviso a la clienta · ${when(event.createdAt)} · enviado por usted desde su WhatsApp, por ${event.actorName ?? "alguien del equipo"}`
                  : d.opened
                    ? `Aviso al cliente · ${when(event.createdAt)} · se abrió en el WhatsApp del celular para enviarlo`
                    : `Aviso al cliente · ${when(event.createdAt)} · ${event.deliveryStatus ? receiptWords[event.deliveryStatus] : "Sin enviar"}`}
              </span>
              <span className="w-fit max-w-full rounded-lg bg-surface-muted px-3 py-1.5 break-words">
                {String(d.text ?? "")}
              </span>
            </li>
          )
        const changes = event.detail.changes
        const list = (value: unknown) =>
          Array.isArray(value) && value.length ? value.join(", ") : null
        const extra = [
          Array.isArray(changes) ? changes.join(" · ") : null,
          typeof d.exchangeOf === "string" ? `cambio del ${d.exchangeOf}` : null,
          typeof d.order === "string" ? `pedido ${d.order}` : null,
          list(event.detail.incoming) ? `vuelve ${list(event.detail.incoming)}` : null,
          list(event.detail.outgoing) ? `sale ${list(event.detail.outgoing)}` : null,
          list(event.detail.returned) ? `volvió ${list(event.detail.returned)}` : null,
          typeof d.reason === "string" ? `«${d.reason}»` : null,
          typeof d.day === "string"
            ? event.action === "not_delivered"
              ? `sale el ${d.day}`
              : d.day
            : null,
          d.completed ? "al marcar «Entregado»" : null,
          d.previousLink ? "el link de pago de antes ya no vale" : null,
          typeof d.before === "number" ? `antes ${money(d.before, order.currency)}` : null,
          typeof d.amountCents === "number" ? money(d.amountCents, order.currency) : null,
          typeof d.methodName === "string" ? d.methodName : null,
          typeof d.collectedCents === "number" ? `cobró ${money(d.collectedCents, order.currency)}` : null,
          typeof d.dueCents === "number" ? `faltan ${money(d.dueCents, order.currency)}` : null,
          typeof d.refundDueCents === "number"
            ? `falta devolver ${money(d.refundDueCents, order.currency)}`
            : null,
          typeof d.agency === "string" ? `por ${d.agency}` : null,
          typeof d.tracking === "string" ? `envío ${d.tracking}` : null,
          typeof d.slot === "string" ? d.slot : null,
          typeof d.courier === "string" ? `lo lleva ${d.courier}` : null,
          typeof d.reviewNote === "string" ? d.reviewNote : null,
          d.stockPending ? "no alcanzaba el stock" : null,
          list(event.detail.proofWarnings)
            ? `con el aviso de la captura a la vista (${(event.detail.proofWarnings as string[])
                .map((w) => CHECK_WORDS[w] ?? w)
                .join(", ")})`
            : null,
          typeof d.returnedStock === "number" ? "el stock volvió" : null,
        ].filter(Boolean)
        return (
          <li key={event.id} className="text-sm">
            <span className="font-medium">{EVENT_TEXT[event.action]}</span>
            {extra.length ? ` · ${extra.join(" · ")}` : ""}
            <span className="block text-xs text-muted-foreground">
              {event.byLink ? "El link de pago" : (event.actorName ?? "Alguien del equipo")} ·{" "}
              {when(event.createdAt)}
            </span>
          </li>
        )
      })}
    </ol>
  )
}

/* ------------------------------------------------------------------- anotar un pedido */

interface LineDraft {
  key: number
  variantId: string
  quantity: string
  price: string
  gift: boolean
  /** «Repetir pedido»: lo que llevó la vez anterior en esta línea. */
  before?: string
}

/** La clienta elegida: su ficha (entrega 4). */
export interface ChosenCustomer {
  id: string
  name: string
  phone: string | null
}

/**
 * Un pedido que se abre desde la ficha de la clienta: con ella elegida y, en «Repetir pedido»,
 * lo de su última compra (`number` en adelante), con los precios de hoy.
 */
export interface OrderDraft {
  customer: ChosenCustomer
  number?: string
  channel?: OrderChannel
  lines?: { variantId: string; quantity: number; text: string }[]
  deliveryMethodId?: string | null
  zone?: string | null
  address?: string
  paymentMethodId?: string | null
}

/** Lo que se llena al anotar o cambiar un pedido. */
interface OrderValues {
  chosen: ChosenCustomer | null
  customerName: string
  customerPhone: string
  channel: OrderChannel
  lines: LineDraft[]
  deliveryId: string
  zone: string
  deliveryCost: string
  deliveryCharged: string
  address: string
  deliverOn: string
  paymentId: string
  notes: string
}

/**
 * Lo que falta antes de mandarlo (el resto, como el precio mínimo o el stock, lo dice el servidor
 * al calcular el resumen y al guardar).
 */
function orderSchema(editing: boolean, currency: string) {
  return z
    .object({
      chosen: z.custom<ChosenCustomer | null>(),
      customerName: z.string(),
      customerPhone: z.string(),
      channel: z.custom<OrderChannel>(),
      lines: z.array(
        z.object({
          key: z.number(),
          variantId: z.string(),
          quantity: z.string(),
          price: z.string(),
          gift: z.boolean(),
          before: z.string().optional(),
        }),
      ),
      deliveryId: z.string(),
      zone: z.string(),
      deliveryCost: z.string(),
      deliveryCharged: z.string(),
      address: z.string(),
      deliverOn: z.string(),
      paymentId: z.string(),
      notes: z.string(),
    })
    .superRefine((value, ctx) => {
      const say = (path: (string | number)[], message: string) =>
        ctx.addIssue({ code: "custom", path, message })
      if (!editing && !value.chosen && !value.customerName.trim())
        say(["customerName"], "Escribe el nombre de la clienta")
      if (!value.lines.some((line) => line.variantId)) say(["lines"], "Agrega al menos un producto")
      if (!value.deliveryId) say(["deliveryId"], "Elige cómo se entrega")
      if (!editing && !value.paymentId) say(["paymentId"], "Elige cómo paga")
      value.lines.forEach((line, i) => {
        if (line.variantId && !(Number(line.quantity) >= 1))
          say(["lines", i, "quantity"], "Al menos 1")
        if (!line.gift && line.price.trim() && readMoney(line.price, currency) === null)
          say(["lines", i, "price"], "Escribe un monto válido")
      })
    })
}

/** El nombre en el formulario de un dato que el servidor nombra como en el cuerpo. */
const ORDER_FIELDS: Record<string, string> = {
  deliveryMethodId: "deliveryId",
  paymentMethodId: "paymentId",
  deliveryListCents: "deliveryCost",
  deliveryCents: "deliveryCharged",
}

/**
 * «Anotar un pedido» y, con `editing`, «Cambiar» uno que todavía no salió: el mismo formulario, con
 * lo que ya tiene. Al cambiar, la clienta, el canal y el medio de pago siguen siendo los suyos; el
 * resumen lo calcula el servidor con la misma operación que al guardar (el total nuevo, lo pagado
 * y lo que falta o sobra).
 */
export function NewOrderSheet({
  onClose,
  onCreated,
  draft,
  editing,
}: {
  onClose: () => void
  onCreated: (id: string) => void
  /** Desde la ficha de la clienta: ella elegida y, al repetir, lo de su última compra. */
  draft?: OrderDraft
  editing?: OrderDetail
}) {
  const { store } = useStoreContext()
  const cur = store.currency
  const queryClient = useQueryClient()
  const sellable = useQuery({
    queryKey: ["para-vender", store.id],
    queryFn: () => api<{ variants: SellableVariant[] }>(`/api/stores/${store.id}/orders/sellable`),
  })
  const lists = useQuery({
    queryKey: ["pagos-y-entregas", store.id],
    queryFn: () =>
      api<{ payments: PaymentMethod[]; deliveries: DeliveryMethod[] }>(
        `/api/stores/${store.id}/payments-and-delivery`,
      ),
  })
  const variants = sellable.data?.variants ?? []
  const deliveries = (lists.data?.deliveries ?? []).filter((d) => d.isActive)
  const payments = (lists.data?.payments ?? []).filter((p) => p.isActive)

  const nextKey = useRef(editing ? editing.lines.length : draft?.lines?.length || 1)
  // Lo que trae al abrirse, una sola vez: el pedido que se cambia o lo de la ficha.
  const [initial] = useState<OrderValues>(() => ({
    chosen: draft?.customer ?? null,
    customerName: "",
    customerPhone: "",
    channel: draft?.channel ?? "other",
    // Al cambiar, una línea negociada guarda su precio acordado; la que iba a su precio, o la que
    // cambia de variante, toma el de hoy.
    lines: editing
      ? editing.lines.map((l, i) => ({
          key: i,
          variantId: l.variantId,
          quantity: String(l.quantity),
          price: l.gift || l.unitCents >= l.autoUnitCents ? "" : moneyInput(l.unitCents, cur),
          gift: l.gift,
        }))
      : draft?.lines?.length
        ? draft.lines.map((l, key) => ({
            key,
            variantId: l.variantId,
            quantity: String(l.quantity),
            price: "",
            gift: false,
            before: l.text,
          }))
        : [{ key: 0, variantId: "", quantity: "1", price: "", gift: false }],
    deliveryId: editing?.deliveryMethodId ?? draft?.deliveryMethodId ?? "",
    zone: editing?.deliveryZone ?? draft?.zone ?? "",
    deliveryCost: editing ? moneyInput(editing.deliveryListCents, cur) : "",
    deliveryCharged:
      editing &&
      !editing.deliveryFreeByPolicy &&
      editing.deliveryCents !== editing.deliveryListCents
        ? moneyInput(editing.deliveryCents, cur)
        : "",
    address: editing?.address ?? draft?.address ?? "",
    deliverOn: editing ? (editing.deliverOn ?? "") : storeToday(store.timeZone),
    paymentId: draft?.paymentMethodId ?? "",
    notes: "",
  }))

  const create = useMutation({
    mutationFn: (sentBody: unknown) =>
      api<{ order: OrderDetail }>(
        editing
          ? `/api/stores/${store.id}/orders/${editing.id}/change`
          : `/api/stores/${store.id}/orders`,
        { method: "POST", body: sentBody },
      ),
    onSuccess: async (data) => {
      queryClient.setQueryData(["pedido", store.id, data.order.id], data.order)
      await queryClient.invalidateQueries({ queryKey: ORDERS_KEY(store.id) })
      await queryClient.invalidateQueries({ queryKey: ["para-vender", store.id] })
      await queryClient.invalidateQueries({ queryKey: CUSTOMERS_KEY(store.id) })
      await queryClient.invalidateQueries({ queryKey: CUSTOMER_KEY(store.id) })
      toast.success(
        editing ? `Pedido ${data.order.number} cambiado` : `Pedido ${data.order.number} anotado`,
      )
      onCreated(data.order.id)
    },
  })
  const form = useAppForm({
    defaultValues: initial,
    validators: { onSubmit: orderSchema(Boolean(editing), cur) },
    onSubmit: async ({ value }) => {
      await create.mutateAsync(bodyOf(value).sentBody)
    },
  })
  const values = useStore(form.store, (s) => s.values)

  // «Repetir pedido»: lo que ya no se vende o ya no está encendido queda por elegir, con lo que
  // llevó la vez anterior a la vista. No cuenta como algo escrito.
  const repeating = Boolean(draft?.number)
  useEffect(() => {
    if (!repeating || !sellable.data) return
    const ids = new Set(sellable.data.variants.filter(canPick).map((v) => v.id))
    form.setFieldValue(
      "lines",
      form
        .getFieldValue("lines")
        .map((l) => (l.variantId && !ids.has(l.variantId) ? { ...l, variantId: "" } : l)),
      { dontUpdateMeta: true },
    )
  }, [repeating, sellable.data, form])
  useEffect(() => {
    if (!repeating || !lists.data) return
    const on = <T extends { id: string; isActive: boolean }>(rows: T[], id: string) =>
      rows.some((row) => row.id === id && row.isActive)
    const deliveryId = form.getFieldValue("deliveryId")
    if (deliveryId && !on(lists.data.deliveries, deliveryId))
      form.setFieldValue("deliveryId", "", { dontUpdateMeta: true })
    const paymentId = form.getFieldValue("paymentId")
    if (paymentId && !on(lists.data.payments, paymentId))
      form.setFieldValue("paymentId", "", { dontUpdateMeta: true })
  }, [repeating, lists.data, form])

  const delivery = deliveries.find((d) => d.id === values.deliveryId)
  const payment = payments.find((p) => p.id === values.paymentId)

  const money_ = (text: string) => (text.trim() === "" ? null : readMoney(text, cur))
  /**
   * Lo que se manda. Solo van las líneas con producto; `sent[i]` es la posición en pantalla de la
   * línea i que se envía, para poner cada error y cada precio en su línea.
   */
  function bodyOf(v: OrderValues) {
    const sent = v.lines.flatMap((l, i) => (l.variantId ? [i] : []))
    const chosenDelivery = deliveries.find((d) => d.id === v.deliveryId)
    const body = {
      // Con su ficha elegida, el pedido copia su nombre y su teléfono; si no, abre la suya.
      customerId: v.chosen?.id ?? null,
      customerName: v.chosen ? "" : v.customerName,
      customerPhone: v.chosen ? (v.chosen.phone ?? "") : v.customerPhone,
      channel: v.channel,
      address: v.address,
      notes: v.notes,
      lines: v.lines
        .filter((l) => l.variantId)
        .map((l) => ({
          variantId: l.variantId,
          quantity: Number(l.quantity) || 0,
          unitCents: l.gift ? null : money_(l.price),
          gift: l.gift,
        })),
      deliveryMethodId: v.deliveryId,
      zone: chosenDelivery?.cost === "by_zone" ? v.zone || null : null,
      deliveryListCents: chosenDelivery?.cost === "negotiated" ? money_(v.deliveryCost) : null,
      deliveryCents: money_(v.deliveryCharged),
      paymentMethodId: v.paymentId,
      deliverOn: v.deliverOn || null,
    }
    // Lo que se manda al cambiar: lo que se puede cambiar, nada más.
    const changeBody = {
      lines: body.lines,
      deliveryMethodId: body.deliveryMethodId,
      zone: body.zone,
      deliveryListCents: body.deliveryListCents,
      deliveryCents: body.deliveryCents,
      address: body.address,
      deliverOn: body.deliverOn,
    }
    return { sent, body, sentBody: editing ? changeBody : body }
  }
  const built = bodyOf(values)
  const sent = built.sent
  const sentBody = built.sentBody
  // El resumen lo calcula el servidor, con la misma regla que al guardar.
  const ready =
    built.body.lines.length > 0 && values.deliveryId !== "" && (editing || values.paymentId !== "")
  const quoteKey = JSON.stringify(sentBody)
  const [debounced, setDebounced] = useState(quoteKey)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(quoteKey), 300)
    return () => clearTimeout(timer)
  }, [quoteKey])
  const quote = useQuery({
    queryKey: ["calcular", store.id, debounced],
    queryFn: () =>
      api<{ quote: Quote | null; fields: Record<string, string> }>(
        `/api/stores/${store.id}/orders/quote`,
        { method: "POST", body: JSON.parse(debounced) },
      ),
    enabled: !editing && ready && debounced === quoteKey,
    placeholderData: (previous) => previous,
  })
  // Al cambiar: cómo quedaría, con la misma operación que al guardar (no guarda nada).
  const preview = useQuery({
    queryKey: ["cambiar", store.id, editing?.id, debounced],
    queryFn: () =>
      api<ChangePreview>(`/api/stores/${store.id}/orders/${editing?.id}/change/quote`, {
        method: "POST",
        body: JSON.parse(debounced),
      }),
    enabled: Boolean(editing) && ready && debounced === quoteKey,
    placeholderData: (previous) => previous,
  })

  // Los errores de `lines.N` vuelven a la línea de la pantalla; los demás, a su campo.
  const fieldOf = (key: string): string | undefined => {
    const line = /^lines\.(\d+)\.(\w+)$/.exec(key)
    if (line) {
      const at = sent[Number(line[1])] ?? Number(line[1])
      return `lines[${at}].${line[2] === "unitCents" ? "price" : line[2]}`
    }
    return ORDER_FIELDS[key]
  }
  const surface = useFormSurface(form, { fieldMap: fieldOf })

  // Lo que dice el resumen de un dato (un precio bajo el mínimo, la zona) se dice en su campo,
  // como lo que dice el servidor al guardar; se va al corregirlo o cuando el resumen ya no lo dice.
  const quoted = editing ? preview.data?.fields : quote.data?.fields
  const shownQuote = useRef(new Set<string>())
  // `fieldOf` cambia con cada línea; lo que manda es que llegó otro resumen.
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo cuando llega otro resumen
  useEffect(() => {
    const next: Record<string, string> = {}
    for (const [key, message] of Object.entries(quoted ?? {})) next[fieldOf(key) ?? key] = message
    const gone = shownQuote.current
    clearSubmitErrors(form, (name) => gone.has(name) && !(name in next))
    if (Object.keys(next).length > 0) addSubmitErrors(form, next)
    shownQuote.current = new Set(Object.keys(next))
  }, [quoted, form])

  const q = editing ? undefined : quote.data?.quote
  const quotedLine = (i: number) => q?.lines[sent.indexOf(i)]
  const absorbed = q ? q.deliveryListCents - q.deliveryCents : 0
  const change = editing ? preview.data : undefined
  const changeBalance = change?.balance

  return (
    <FormDrawer
      {...surface}
      open
      className="data-[swipe-axis=x]:sm:[--drawer-content-width:min(42rem,calc(100vw-2rem))]"
      title={
        editing
          ? `Cambiar el pedido ${editing.number}`
          : draft
            ? `Nuevo pedido para ${draft.customer.name}`
            : "Anotar un pedido"
      }
      description={
        editing
          ? "El mismo pedido, con su número y sus pagos. Lo que cambies queda en su historia, y lo que falte o sobre, en lo que falta cobrar."
          : draft?.number
            ? `Lo mismo de su pedido ${draft.number}, con los precios de hoy. Cambia lo que haga falta.`
            : draft
              ? "Va a su ficha. Se arma con los mismos precios y límites que usa Sofi."
              : "Para la venta que llegó por otro lado, como una llamada o la tienda. Se arma con los mismos precios y límites que usa Sofi."
      }
      submitLabel={editing ? "Guardar cambios" : "Anotar pedido"}
      onClose={onClose}
    >
      {sellable.isError || lists.isError ? (
        <ErrorState error={sellable.error ?? lists.error} />
      ) : null}
      <FieldGroup>
        {editing ? (
          <p className="text-sm text-muted-foreground">
            {editing.customerName} · paga con {editing.paymentName}. La clienta y el medio de pago
            no cambian aquí.
          </p>
        ) : (
          <FieldSet>
            <FieldLegend>Clienta</FieldLegend>
            {values.chosen ? (
              <ChosenCustomerRow
                customer={values.chosen}
                onChange={() => form.setFieldValue("chosen", null)}
              />
            ) : (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <form.AppField name="customerName">
                    {(field) => <field.TextField label="Nombre" maxLength={120} autoFocus />}
                  </form.AppField>
                  <form.AppField name="customerPhone">
                    {(field) => (
                      <field.TextField
                        label="Teléfono (opcional)"
                        maxLength={30}
                        inputMode="text"
                        placeholder="+51 987 654 321"
                      />
                    )}
                  </form.AppField>
                </div>
                <CustomerMatches
                  name={values.customerName}
                  phone={values.customerPhone}
                  onChoose={(customer) =>
                    // Si su ficha no tiene teléfono, el pedido lleva el que se escribió.
                    form.setFieldValue("chosen", {
                      ...customer,
                      phone: customer.phone ?? (values.customerPhone.trim() || null),
                    })
                  }
                />
              </>
            )}
            <form.AppField name="channel">
              {(field) => (
                <field.Group legend="Por dónde llegó">
                  {(control) => (
                    <RadioChips
                      aria-label="Por dónde llegó"
                      aria-describedby={control.describedBy}
                      invalid={control.invalid}
                      onBlur={control.onBlur}
                      value={field.state.value}
                      onChange={(channel) => field.handleChange(channel)}
                      options={(Object.keys(CHANNELS) as OrderChannel[]).map((value) => ({
                        value,
                        label: CHANNELS[value],
                      }))}
                    />
                  )}
                </field.Group>
              )}
            </form.AppField>
          </FieldSet>
        )}

        <form.AppField name="lines" mode="array">
          {(linesField) => (
            <linesField.Group legend="Productos">
              {() => (
                <>
                  {linesField.state.value.map((line, i) => {
                    const v = variants.find((x) => x.id === line.variantId)
                    const negotiable = v && v.floorUnitCents < v.autoUnitCents
                    return (
                      <div key={line.key} className="flex flex-col gap-3 rounded-lg border p-3">
                        <div className="flex items-start gap-2">
                          <form.AppField
                            name={`lines[${i}].variantId`}
                            listeners={{
                              // Otra variante toma su precio de hoy.
                              onChange: () => form.setFieldValue(`lines[${i}].price`, ""),
                            }}
                          >
                            {(field) => (
                              <field.SelectField
                                className="flex-1"
                                label={`Producto ${i + 1}`}
                                placeholder={
                                  sellable.isPending ? "Cargando el catálogo…" : "Elige el producto"
                                }
                                options={variants.map((x) => ({
                                  value: x.id,
                                  label: sellableLabel(x, money(x.autoUnitCents, cur)),
                                  // Al cambiar se puede: se guarda y no sale hasta que entre.
                                  // Por encargo, con cupo o en preventa se vende sin stock.
                                  disabled: !canPick(x) && !editing,
                                }))}
                              />
                            )}
                          </form.AppField>
                          {linesField.state.value.length > 1 ? (
                            <Button
                              variant="ghost"
                              size="icon"
                              type="button"
                              className="mt-6"
                              aria-label={`Quitar el producto ${i + 1}`}
                              onClick={() => linesField.removeValue(i)}
                            >
                              <Trash2 aria-hidden />
                            </Button>
                          ) : null}
                        </div>
                        {line.before ? (
                          <p className="-mt-1 text-xs text-muted-foreground">
                            La vez anterior: {line.before}.
                            {line.variantId ? "" : " Ya no está a la venta o se agotó: elige otro."}
                          </p>
                        ) : null}
                        <div className="grid gap-3 sm:grid-cols-[6rem_minmax(0,1fr)]">
                          <form.AppField name={`lines[${i}].quantity`}>
                            {(field) => <field.TextField label="Cantidad" inputMode="numeric" />}
                          </form.AppField>
                          {line.gift ? (
                            <p className="self-end pb-2 text-sm text-muted-foreground">
                              Va de regalo: sale del margen de lo que compra.
                            </p>
                          ) : (
                            <form.AppField name={`lines[${i}].price`}>
                              {(field) => (
                                <field.Control
                                  label="Precio acordado por unidad"
                                  description={
                                    v
                                      ? negotiable
                                        ? `Vacío: ${money(v.autoUnitCents, cur)}${v.promotion ? ` (${v.promotion})` : ""}. Se negocia hasta ${money(v.floorUnitCents, cur)}.`
                                        : `${money(v.autoUnitCents, cur)}${v.promotion ? ` (${v.promotion})` : ""}. No se negocia.`
                                      : undefined
                                  }
                                >
                                  {(control) => (
                                    <MoneyInput
                                      control={control}
                                      currency={cur}
                                      value={field.state.value}
                                      onChange={field.handleChange}
                                      placeholder={
                                        v
                                          ? moneyInput(
                                              quotedLine(i)?.autoUnitCents ?? v.autoUnitCents,
                                              cur,
                                            )
                                          : ""
                                      }
                                    />
                                  )}
                                </field.Control>
                              )}
                            </form.AppField>
                          )}
                        </div>
                        <form.AppField name={`lines[${i}].gift`}>
                          {(field) => <field.CheckboxField label="De regalo" />}
                        </form.AppField>
                      </div>
                    )
                  })}
                  <Button
                    variant="outline"
                    type="button"
                    className="self-start"
                    onClick={() =>
                      linesField.pushValue({
                        key: nextKey.current++,
                        variantId: "",
                        quantity: "1",
                        price: "",
                        gift: false,
                      })
                    }
                  >
                    <Plus aria-hidden />
                    Agregar otro producto
                  </Button>
                </>
              )}
            </linesField.Group>
          )}
        </form.AppField>

        <FieldSet>
          <FieldLegend>Entrega</FieldLegend>
          <form.AppField
            name="deliveryId"
            listeners={{
              onChange: () => {
                form.setFieldValue("zone", "")
                form.setFieldValue("deliveryCharged", "")
              },
            }}
          >
            {(field) => (
              <field.SelectField
                label="Forma de entrega"
                placeholder="Elige cómo se entrega"
                options={deliveries.map((d) => ({ value: d.id, label: d.name }))}
              />
            )}
          </form.AppField>
          {delivery?.cost === "by_zone" ? (
            <form.AppField
              name="zone"
              listeners={{ onChange: () => form.setFieldValue("deliveryCharged", "") }}
            >
              {(field) => (
                <field.SelectField
                  label="Zona"
                  placeholder="Elige la zona"
                  options={delivery.zones.map((z) => ({
                    value: z.name,
                    label: `${z.name} — ${money(z.priceCents, cur)}`,
                  }))}
                />
              )}
            </form.AppField>
          ) : null}
          {delivery?.cost === "negotiated" ? (
            <form.AppField name="deliveryCost">
              {(field) => (
                <field.Control
                  label="Cuánto cuesta el envío"
                  description="Se acuerda con el cliente."
                >
                  {(control) => (
                    <MoneyInput
                      control={control}
                      currency={cur}
                      value={field.state.value}
                      onChange={field.handleChange}
                    />
                  )}
                </field.Control>
              )}
            </form.AppField>
          ) : null}
          {delivery && (delivery.cost === "fixed" || delivery.cost === "by_zone") ? (
            <form.AppField name="deliveryCharged">
              {(field) => (
                <field.Control
                  label="Lo que paga de envío (opcional)"
                  description={
                    delivery.maxDiscountCents
                      ? `Vacío: lo que corresponde. Se puede rebajar hasta ${money(delivery.maxDiscountCents, cur)}, del margen.`
                      : "Vacío: lo que corresponde. Este envío no se rebaja."
                  }
                >
                  {(control) => (
                    <MoneyInput
                      control={control}
                      currency={cur}
                      value={field.state.value}
                      onChange={field.handleChange}
                      placeholder={q ? moneyInput(q.deliveryCents, cur) : ""}
                    />
                  )}
                </field.Control>
              )}
            </form.AppField>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_11rem]">
            <form.AppField name="address">
              {(field) => <field.TextField label="Dirección (opcional)" maxLength={300} />}
            </form.AppField>
            <form.AppField name="deliverOn">
              {(field) => (
                <field.Control label="Día de entrega">
                  {(control) => (
                    <DatePickerButton
                      {...control.props}
                      value={field.state.value}
                      onChange={field.handleChange}
                      emptyLabel="Sin día"
                      className="w-full"
                    />
                  )}
                </field.Control>
              )}
            </form.AppField>
          </div>
        </FieldSet>

        {editing ? null : (
          <FieldSet>
            <FieldLegend>Pago</FieldLegend>
            <form.AppField name="paymentId">
              {(field) => (
                <field.SelectField
                  label="Medio de pago"
                  placeholder="Elige cómo paga"
                  description={
                    payment?.collection === "on_delivery"
                      ? "Se cobra en la puerta: el pedido queda listo para salir."
                      : undefined
                  }
                  options={payments.map((p) => ({
                    value: p.id,
                    label:
                      p.collection === "on_delivery" && delivery && !delivery.acceptsPayOnDelivery
                        ? `${p.name} (esta entrega no acepta pago al recibir)`
                        : p.name,
                    disabled:
                      p.collection === "on_delivery" &&
                      delivery !== undefined &&
                      !delivery.acceptsPayOnDelivery,
                  }))}
                />
              )}
            </form.AppField>
            <form.AppField name="notes">
              {(field) => <field.TextField label="Nota (opcional)" maxLength={500} />}
            </form.AppField>
          </FieldSet>
        )}

        <section
          aria-live="polite"
          className="flex flex-col gap-1 rounded-lg bg-surface-muted px-4 py-3"
        >
          <h3 className="text-sm font-semibold">Resumen</h3>
          {editing ? (
            !ready ? (
              <p className="text-sm text-muted-foreground">
                Elige los productos y la entrega para ver el total nuevo.
              </p>
            ) : change && change.totalCents !== null && changeBalance ? (
              <>
                <Row label="Total nuevo" strong>
                  {money(change.totalCents, cur)}
                </Row>
                {change.totalCents !== editing.totalCents ? (
                  <Row label="Antes">{money(editing.totalCents, cur)}</Row>
                ) : null}
                {changeBalance.confirmedCents > 0 ? (
                  <Row label="Pagado">{money(changeBalance.confirmedCents, cur)}</Row>
                ) : null}
                {changeBalance.pendingCents > 0 ? (
                  <Row label="Por confirmar">{money(changeBalance.pendingCents, cur)}</Row>
                ) : null}
                {changeBalance.dueCents > 0 &&
                changeBalance.confirmedCents + changeBalance.pendingCents > 0 ? (
                  <Row label="Falta cobrar" strong>
                    {money(changeBalance.dueCents, cur)}
                  </Row>
                ) : null}
                {changeBalance.overCents > 0 ? (
                  <p className="text-xs text-warning">
                    Sobra {money(changeBalance.overCents, cur)} de lo pagado: queda anotado para
                    revisar si se devuelve.
                  </p>
                ) : null}
                {change.stockPending ? (
                  <p className="text-xs text-warning">
                    No alcanza el stock de lo nuevo: se guarda igual y no sale hasta que entre.
                  </p>
                ) : null}
                <p className="text-xs text-muted-foreground">
                  Queda en su historia: {change.changes.join(" · ")}.
                </p>
              </>
            ) : preview.isFetching || debounced !== quoteKey ? (
              <p className="text-sm text-muted-foreground">Calculando…</p>
            ) : change && Object.keys(change.fields).length > 0 ? (
              <p className="text-sm text-warning">Revisa lo marcado arriba para ver el total.</p>
            ) : (
              <p className="text-sm text-muted-foreground">
                Todavía no cambiaste nada: el total es {money(editing.totalCents, cur)}.
              </p>
            )
          ) : !ready ? (
            <p className="text-sm text-muted-foreground">
              Elige los productos, la entrega y el pago para ver el total.
            </p>
          ) : q ? (
            <>
              <Row label="Productos">{money(q.subtotalCents, cur)}</Row>
              <Row label="Envío">
                {q.deliveryCents === 0 ? "Gratis" : money(q.deliveryCents, cur)}
                {absorbed > 0 ? ` (cuesta ${money(q.deliveryListCents, cur)})` : ""}
              </Row>
              <Row label="Total" strong>
                {money(q.totalCents, cur)}
              </Row>
              {q.marginUsedCents > 0 ? (
                <p className="text-xs text-muted-foreground">
                  Cedes {money(q.marginUsedCents, cur)} de {money(q.marginCents, cur)} de margen
                  {q.discountCents ? `: ${money(q.discountCents, cur)} de descuento` : ""}
                  {absorbed > 0 && !q.deliveryFreeByPolicy
                    ? `, ${money(absorbed, cur)} del envío`
                    : ""}
                  {q.giftCents ? `, ${money(q.giftCents, cur)} en regalo` : ""}. El precio acordado
                  vale 24 horas.
                </p>
              ) : null}
              {q.deliveryFreeByPolicy ? (
                <p className="text-xs text-muted-foreground">
                  Envío gratis: la compra llega al monto de esta forma de entrega.
                </p>
              ) : null}
            </>
          ) : quote.isFetching || debounced !== quoteKey ? (
            <p className="text-sm text-muted-foreground">Calculando…</p>
          ) : (
            <p className="text-sm text-warning">Revisa lo marcado arriba para ver el total.</p>
          )}
        </section>
      </FieldGroup>
    </FormDrawer>
  )
}

/** La clienta elegida: el pedido usa su ficha. «Cambiar» vuelve a buscarla o a escribirla. */
function ChosenCustomerRow({
  customer,
  onChange,
}: {
  customer: ChosenCustomer
  onChange: () => void
}) {
  return (
    <div className="flex items-center gap-3 rounded-lg border p-3">
      <PersonAvatar name={customer.name} className="size-9" decorative />
      <span className="flex min-w-0 flex-1 flex-col text-sm">
        <span className="truncate font-medium">{customer.name}</span>
        <span className="text-xs text-muted-foreground">
          {customer.phone ?? "Sin teléfono"} · el pedido va a su ficha
        </span>
      </span>
      <Button variant="ghost" size="sm" type="button" onClick={onChange}>
        Cambiar
      </Button>
    </div>
  )
}

/**
 * Las clientas que ya están en Clientes y coinciden con lo escrito (tablero 8). Tocar una usa su
 * ficha; si no es ninguna, su ficha se abre al anotar el pedido, en este mismo cajón. Solo
 * sugiere: nunca la elige sola por el nombre o el teléfono.
 */
function CustomerMatches({
  name,
  phone,
  onChoose,
}: {
  name: string
  phone: string
  onChoose: (customer: ChosenCustomer) => void
}) {
  const { store } = useStoreContext()
  const titleId = useId()
  const digits = phone.replace(/\D/g, "")
  const text = digits.length >= 6 ? digits : name.trim().length >= 2 ? name.trim() : ""
  const [debounced, setDebounced] = useState(text)
  useEffect(() => {
    const timer = setTimeout(() => setDebounced(text), 300)
    return () => clearTimeout(timer)
  }, [text])
  const found = useQuery({
    queryKey: [...CUSTOMERS_KEY(store.id), debounced],
    queryFn: () =>
      api<CustomerList>(`/api/stores/${store.id}/customers?q=${encodeURIComponent(debounced)}`),
    enabled: debounced !== "",
    staleTime: 30_000,
  })
  const matches = debounced ? (found.data?.customers ?? []).slice(0, 5) : []
  return (
    <div aria-live="polite" className="flex flex-col gap-2">
      {matches.length > 0 ? (
        <>
          <p id={titleId} className="text-sm font-medium">
            ¿Es una de ellas?
          </p>
          <ul
            aria-labelledby={titleId}
            className="flex flex-col divide-y overflow-hidden rounded-lg border"
          >
            {matches.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  onClick={() => onChoose({ id: c.id, name: c.name, phone: c.phones[0] ?? null })}
                  className="flex w-full flex-col items-start px-3 py-2 text-left text-sm transition-colors hover:bg-surface-muted focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/30 focus-visible:ring-inset"
                >
                  <span className="font-medium">{c.name}</span>
                  <span className="text-xs text-muted-foreground">
                    {/* Por dónde llegó la distingue de otra con el mismo nombre y sin teléfono. */}
                    {[
                      channelsText(c.channels),
                      c.phones[0],
                      c.lastZone,
                      purchasesText(c.purchases, c.lastPurchaseAt, store.timeZone),
                    ]
                      .filter(Boolean)
                      .join(" · ")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          <FieldDescription>
            Si no es ninguna, su ficha se abre al anotar el pedido.
          </FieldDescription>
        </>
      ) : debounced && found.data ? (
        <FieldDescription>
          No está en Clientes: su ficha se abre al anotar el pedido.
        </FieldDescription>
      ) : null}
    </div>
  )
}
