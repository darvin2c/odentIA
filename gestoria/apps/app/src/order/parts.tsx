import { Badge, Button, cn } from "@shared/ui"
import { DetailSection, PageNotice } from "@shared/ui-patterns"
import { Link } from "@tanstack/react-router"
import {
  Ban,
  Bike,
  Bot,
  CalendarClock,
  Check,
  Clock3,
  CreditCard,
  ExternalLink,
  HandCoins,
  Megaphone,
  MessageCircle,
  Package,
  RotateCcw,
  Send,
  Sparkles,
  Store,
  Truck,
  UserRound,
} from "lucide-react"
import type { ReactNode } from "react"
import { receiptWords } from "../lib/message-delivery"
import { followText, taskOf } from "../lib/my-turn"
import { STEP } from "../lib/order-steps"
import {
  CHANNELS,
  dayName,
  isBack,
  itemText,
  lastMissOf,
  type OrderDetail,
  type OrderEvent,
  paidBefore,
  type StepActor,
  storeToday,
} from "../lib/orders"
import { caseEventText, caseOpen } from "../lib/return-cases"
import { money } from "../lib/store"
import { agencySite } from "../lib/zones"
import { AddressText, Photo, ReceiptImage, StepBadge } from "../parts"
import { useStoreContext } from "../stores"

/**
 * Las partes del pedido (lienzo de Pedidos, tablero 4): las mismas en su página y en el cajón
 * «pedido + lo que toca». Todo sale del detalle del servidor: los pasos con quién y cuándo
 * (`path`), lo que falta (`missing`), el saldo único (`balance`) y la historia con su autor. La
 * pantalla no calcula ningún paso ni ningún monto.
 */

/** Una sección del pedido, en su tarjeta (la pieza de detalle común). */
export function Block({
  title,
  actions,
  children,
}: {
  title: string
  actions?: ReactNode
  children: ReactNode
}) {
  return (
    <DetailSection
      title={title}
      actions={actions}
      className="elevated rounded-xl border bg-card p-4"
    >
      {children}
    </DetailSection>
  )
}

/** «Jue 27 · 8:40 a. m.», con la hora de la tienda. */
export function stamp(iso: string, timeZone: string): string {
  const date = new Date(iso)
  const part = (options: Intl.DateTimeFormatOptions) => {
    try {
      return new Intl.DateTimeFormat("es-PE", { ...options, timeZone }).format(date)
    } catch {
      return new Intl.DateTimeFormat("es-PE", options).format(date)
    }
  }
  const day = part({ weekday: "short", day: "numeric" }).replace(/\.|,/g, "")
  return `${day.charAt(0).toUpperCase()}${day.slice(1)} · ${part({ hour: "numeric", minute: "2-digit" })}`
}

/* --------------------------------------------------------------------------- los pasos */

/** Un paso de un camino a lo ancho: el del pedido o el de su cambio o devolución. */
export interface PathCell {
  key: string
  label: string
  status: "done" | "current" | "pending" | "not_reached"
  /** Lo hecho: quién, cuándo y, si hace falta, qué («Se puede vender»). */
  done: { name: string; at: string; text?: string | null } | null
  /** Lo que falta: quién lo moverá y cuándo. */
  next: { name: string; when: string } | null
}

/**
 * Los pasos a lo ancho (decisión 29): el hecho, con quién y a qué hora; el de ahora; el que falta,
 * con quién lo moverá y cuándo. En el celular se desplazan de lado.
 */
export function PathCells({ cells, label }: { cells: PathCell[]; label: string }) {
  const { store } = useStoreContext()
  return (
    // `relative`: lo que es solo para el lector de pantalla (`sr-only`) se queda dentro al desplazar.
    <div className="relative -mx-1 overflow-x-auto px-1 pb-1">
      <ol
        aria-label={label}
        className="grid gap-1.5"
        style={{
          gridTemplateColumns: `repeat(${cells.length}, minmax(0, 1fr))`,
          minWidth: `${cells.length * (cells.length > 5 ? 8.5 : 6.5)}rem`,
        }}
      >
        {cells.map((item, i) => {
          const done = item.status === "done"
          const now = item.status === "current"
          return (
            <li
              key={item.key}
              aria-current={now ? "step" : undefined}
              className={cn(
                "flex min-w-0 flex-col gap-1.5 rounded-xl border p-2.5 text-xs",
                now && "border-primary bg-primary-soft/40",
                !done && !now && "border-dashed",
              )}
            >
              <span className="flex items-center gap-1.5">
                <span
                  aria-hidden
                  className={cn(
                    "flex size-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold",
                    done
                      ? "bg-success text-white"
                      : now
                        ? "bg-primary text-primary-foreground"
                        : "border text-muted-foreground",
                  )}
                >
                  {done ? <Check className="size-3" /> : i + 1}
                </span>
                <span
                  className={cn(
                    "text-[13px] leading-tight font-semibold",
                    !done && !now && "font-medium text-muted-foreground",
                  )}
                >
                  {item.label}
                  <span className="sr-only">
                    {done
                      ? ": hecho"
                      : now
                        ? ": ahora"
                        : item.status === "not_reached"
                          ? ": no llegó"
                          : ": falta"}
                  </span>
                </span>
              </span>
              {item.done ? (
                <span className="leading-snug text-muted-foreground">
                  <b className="font-medium text-foreground">{item.done.name}</b>
                  <span className="block">{stamp(item.done.at, store.timeZone)}</span>
                  {item.done.text && item.done.text !== item.label ? (
                    <span className="block">{item.done.text}</span>
                  ) : null}
                  {now ? <span className="block font-medium text-primary">Ahora</span> : null}
                </span>
              ) : item.next ? (
                <span className="leading-snug text-muted-foreground">
                  {now ? "Ahora: " : "Falta: "}
                  <b className="font-medium text-foreground">{item.next.name}</b>
                  <span className="block">{item.next.when}</span>
                </span>
              ) : (
                <span className="leading-snug text-muted-foreground">
                  {item.status === "not_reached" ? "No llegó" : now ? "Ahora" : "—"}
                </span>
              )}
            </li>
          )
        })}
      </ol>
    </div>
  )
}

/**
 * Los pasos del pedido a lo ancho, con quién y cuándo. Las salidas (anulado, no se entregó) se ven
 * si ocurrieron.
 */
export function Steps({ order, compact = false }: { order: OrderDetail; compact?: boolean }) {
  const { store } = useStoreContext()
  const cur = order.currency
  const { balance } = order
  const lastDone = order.path.filter((p) => p.done).slice(-3)
  const trip = lastMissOf(order)?.charge
  const tripCharge = trip && !trip.waived ? trip.amountCents : 0
  const steps = (
    <PathCells
      label="Pasos del pedido"
      cells={order.path.map((item) => ({
        key: item.step,
        label: STEP[item.step].short,
        status: item.status,
        done: item.done,
        next: item.next,
      }))}
    />
  )
  const exits =
    order.step === "cancelled" || order.step === "not_delivered" ? (
      <div className="flex flex-wrap gap-2 text-xs">
        {order.step === "cancelled" ? (
          <Badge variant="outline">
            <Ban aria-hidden /> Anulado{order.cancelReason ? `: ${order.cancelReason}` : ""}
          </Badge>
        ) : (
          <Badge variant="warning">
            <RotateCcw aria-hidden /> No se entregó
          </Badge>
        )}
      </div>
    ) : null
  if (!compact)
    return (
      <section
        aria-label="Los pasos"
        className="elevated min-w-0 rounded-xl border bg-card p-3 md:p-4"
      >
        <div className="flex flex-col gap-2">
          {steps}
          {exits}
        </div>
      </section>
    )
  return (
    <section
      aria-label="La etapa"
      className="elevated flex flex-col gap-3 rounded-xl border bg-card p-4"
    >
      <div className="flex flex-wrap items-center gap-2">
        <StepBadge step={order.step} />
        {order.step === "cancelled" ? null : balance.paid ? (
          <span className="text-sm font-medium text-success">Pagado</span>
        ) : isBack(order) ? (
          // Lo que vuelve a la tienda: lo que dice es el viaje que va a su saldo (como el prototipo).
          tripCharge ? (
            <span className="text-sm font-medium text-danger">
              Viaje {money(tripCharge, cur)} a su saldo
            </span>
          ) : null
        ) : balance.dueCents > 0 ? (
          <span className="text-sm font-medium text-warning">
            {order.paymentCollection === "on_delivery" && balance.confirmedCents === 0
              ? "Al recibir"
              : "Falta"}{" "}
            {money(balance.dueCents, cur)}
          </span>
        ) : null}
        <span className="ml-auto text-sm font-semibold tabular-nums">
          {money(order.totalCents, cur)}
        </span>
      </div>
      {steps}
      {exits}
      {lastDone.length ? (
        <ol className="flex flex-col gap-1 text-xs text-muted-foreground">
          {lastDone.map((item) => (
            <li key={item.step}>
              <b className="font-medium text-foreground">{STEP[item.step].short}</b> ·{" "}
              {item.done?.name} · {item.done ? stamp(item.done.at, store.timeZone) : ""}
            </li>
          ))}
        </ol>
      ) : null}
    </section>
  )
}

/* -------------------------------------------------------------------------- el carrito */

export function Cart({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
  const cur = order.currency
  const exchange = order.exchangeOf !== null
  const absorbed = order.deliveryListCents - order.deliveryCents
  return (
    <Block title="El carrito">
      <ul className="-my-1 flex flex-col divide-y">
        {order.lines.map((line) => (
          <li key={line.id} className="flex items-center gap-3 py-2.5 text-sm">
            <Photo storeId={store.id} photoId={line.photoId} alt="" className="size-11" />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{line.productName}</span>
              <span className="block truncate text-muted-foreground">
                {line.variantName === "Única" ? "" : `${line.variantName} · `}
                {line.promotionName && !line.gift
                  ? `${line.quantity} × ${money(line.unitCents, cur)} · ${line.promotionName}`
                  : `× ${line.quantity}`}
                {line.gift ? " · regalo" : ""}
              </span>
            </span>
            <span className="tabular-nums">
              {line.gift ? "—" : money(line.unitCents * line.quantity, cur)}
            </span>
          </li>
        ))}
        {order.lines.length === 0 && exchange ? (
          <li className="py-2.5 text-sm text-muted-foreground">
            Es una devolución: no se lleva nada.
          </li>
        ) : null}
        <li className="flex items-center justify-between gap-3 py-2 text-sm">
          <span className="text-muted-foreground">
            Envío · {order.deliveryZone ?? order.deliveryName}
          </span>
          <span className="tabular-nums">
            {order.deliveryCents === 0
              ? exchange && order.deliveryListCents > 0
                ? `Lo paga la tienda (${money(order.deliveryListCents, cur)})`
                : "Gratis"
              : money(order.deliveryCents, cur)}
          </span>
        </li>
        {order.exchangeFeeCents ? (
          <li className="flex items-center justify-between gap-3 py-2 text-sm">
            <span className="text-muted-foreground">Cargo por cambio</span>
            <span className="tabular-nums">{money(order.exchangeFeeCents, cur)}</span>
          </li>
        ) : null}
        {exchange ? (
          <li className="flex items-center justify-between gap-3 py-2 text-sm">
            <span className="text-muted-foreground">Vuelve</span>
            <span className="tabular-nums">− {money(order.returnCreditCents, cur)}</span>
          </li>
        ) : null}
        {order.tax ? (
          <>
            <li className="flex items-center justify-between gap-3 py-2 text-sm">
              <span className="text-muted-foreground">Sin IGV</span>
              <span className="tabular-nums">{money(order.tax.baseCents, cur)}</span>
            </li>
            <li className="flex items-center justify-between gap-3 py-2 text-sm">
              <span className="text-muted-foreground">IGV ({order.tax.percent} %)</span>
              <span className="tabular-nums">{money(order.tax.taxCents, cur)}</span>
            </li>
          </>
        ) : null}
        <li className="flex items-center justify-between py-2 text-sm font-semibold">
          <span>{order.totalCents < 0 ? "A devolver" : "Total"}</span>
          <span className="tabular-nums">{money(Math.abs(order.totalCents), cur)}</span>
        </li>
      </ul>
      <Returns order={order} />
      {!exchange && (order.marginUsedCents > 0 || order.deliveryFreeByPolicy) ? (
        <p className="flex items-start gap-1.5 text-xs text-muted-foreground">
          <Sparkles aria-hidden className="mt-0.5 size-3.5 shrink-0" />
          <span>
            {[
              order.discountCents > 0 ? `descuento de ${money(order.discountCents, cur)}` : null,
              absorbed > 0
                ? order.deliveryFreeByPolicy
                  ? "envío gratis por compra desde el mínimo de la forma de entrega"
                  : `la tienda pone ${money(absorbed, cur)} del envío`
                : null,
              order.giftCents > 0 ? `regalo de ${money(order.giftCents, cur)} (a su mínimo)` : null,
            ]
              .filter(Boolean)
              .join(", ")
              .replace(/^./, (c) => `Se cedió: ${c}`)}
            .
            {order.priceExpiresAt && !order.moneyIn && order.state !== "cancelled"
              ? order.priceExpired
                ? " El precio acordado ya venció."
                : " El precio acordado vale 24 horas."
              : ""}
          </span>
        </p>
      ) : null}
    </Block>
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

/** Lo que vuelve en un cambio, con lo que se descuenta y si ya llegó a la tienda. */
function Returns({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
  if (order.returns.length === 0) return null
  return (
    <ul className="flex flex-col gap-2 border-t pt-2">
      {order.returns.map((r, i) => (
        <li key={`${r.variantId}:${i}`} className="flex items-start justify-between gap-3 text-sm">
          <span className="flex min-w-0 flex-col">
            <span className="font-medium">Vuelve: {itemText(r)}</span>
            <span className="text-xs text-muted-foreground">
              «{r.reason}» ·{" "}
              {r.returnedAt
                ? "ya volvió a la tienda"
                : order.cases.length > 0
                  ? "vuelve a la tienda y se revisa"
                  : "entra a tu stock cuando llegue, al marcar «Entregado»"}
            </span>
          </span>
          <span className="tabular-nums">− {money(r.unitCents * r.quantity, order.currency)}</span>
        </li>
      ))}
    </ul>
  )
}

/* ------------------------------------------------------------------ el saldo y los pagos */

/**
 * Si se puede anotar dinero devuelto de lo que sobra («Anotar la devolución»): un pedido que no es
 * el de un cambio o una devolución abiertos (un pago doble, un cambio de antes o ya terminado), sin
 * otra devolución en curso, para quien confirma pagos. Lo de un caso abierto se devuelve en su caso,
 * como dice el servidor. Un pedido anulado con lo pagado por devolver también se devuelve aquí.
 */
export function refundable(order: OrderDetail, can: (permission: string) => boolean): boolean {
  return (
    order.balance.overCents > 0 &&
    !(order.exchangeOf && order.cases.some((c) => caseOpen(c.state))) &&
    !order.refunds.some((r) => r.status === "in_progress") &&
    can("payments.confirm")
  )
}

/**
 * Si el saldo se ve: siempre, menos en un pedido anulado, que lo muestra solo si queda dinero por
 * devolver o la tienda se quedó con algo por su regla del adelanto.
 */
export function showBalance(order: OrderDetail): boolean {
  return (
    order.state !== "cancelled" ||
    order.balance.overCents > 0 ||
    order.keptCents > 0 ||
    order.refunds.length > 0
  )
}

/** Lo que se puede deshacer: la confirmación de una captura, mientras no se entrega ni se anula. */
export function undoable(order: OrderDetail, payment: OrderDetail["payments"][number]) {
  return (
    payment.kind === "proof" &&
    payment.status === "confirmed" &&
    !["delivered", "cancelled"].includes(order.state)
  )
}

export function Balance({
  order,
  onUndo,
  onWaive,
  onRefund,
}: {
  order: OrderDetail
  /** «Deshacer» un pago: abre el cajón con su captura y su motivo. */
  onUndo: (paymentId: string) => void
  /** «Perdonar el cargo» del viaje de ese renglón: abre el cajón con su motivo (dinero). */
  onWaive: (chargeId: string) => void
  /** «Anotar la devolución» de lo que sobra: abre el cajón con su monto y su medio. */
  onRefund: () => void
}) {
  const { store } = useStoreContext()
  const cur = order.currency
  const m = (cents: number) => money(cents, cur)
  const canConfirm = store.permissions.includes("payments.confirm")
  const { balance } = order
  const onDoor = order.paymentCollection === "on_delivery"
  const back = isBack(order)
  const cancelled = order.state === "cancelled"
  return (
    <Block
      title="El saldo y los pagos"
      actions={
        back && balance.confirmedCents === 0 ? (
          <Badge variant="outline">No se cobró: no lo recibió</Badge>
        ) : balance.paid ? (
          <Badge variant="success">Pagado</Badge>
        ) : balance.dueCents > 0 ? (
          <Badge variant="warning">
            {onDoor && balance.confirmedCents === 0 ? "Al recibir" : "Falta"} {m(balance.dueCents)}
          </Badge>
        ) : balance.pendingCents > 0 ? (
          <Badge variant="warning">Por confirmar {m(balance.pendingCents)}</Badge>
        ) : null
      }
    >
      {cancelled ? (
        <dl className="grid grid-cols-2 gap-2 text-center text-sm">
          {(
            [
              ["Pagó", m(balance.confirmedCents)],
              ...(balance.overCents > 0 ? [["Falta devolver", m(balance.overCents)]] : []),
              ...(order.keptCents > 0 ? [["Te quedaste", m(order.keptCents)]] : []),
            ] as [string, string][]
          ).map(([label, value]) => (
            <div key={label} className="rounded-xl bg-muted/60 px-2 py-2">
              <dt className="text-[11px] text-muted-foreground">{label}</dt>
              <dd className="font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <dl className="grid grid-cols-3 gap-2 text-center text-sm">
          {(
            [
              ["Total", m(order.totalCents)],
              ["Cobrado", m(balance.confirmedCents)],
              [
                back
                  ? "Si lo quiere otro día"
                  : onDoor && balance.dueCents > 0
                    ? "Falta · al recibir"
                    : "Falta",
                m(balance.dueCents),
              ],
            ] as const
          ).map(([label, value]) => (
            <div key={label} className="rounded-xl bg-muted/60 px-2 py-2">
              <dt className="text-[11px] text-muted-foreground">{label}</dt>
              <dd className="font-semibold tabular-nums">{value}</dd>
            </div>
          ))}
        </dl>
      )}
      <ChargeLines order={order} onWaive={onWaive} />
      {order.change && !back && order.state !== "delivered" && order.state !== "cancelled" ? (
        <p className="rounded-lg bg-warning-soft px-2.5 py-1.5 text-[13px]">
          <b>Paga con {m(order.change.paysWithCents)} en efectivo:</b>{" "}
          {order.change.changeCents
            ? `${order.courierName ?? "quien lo entrega"} lleva vuelto de ${m(order.change.changeCents)}.`
            : `no alcanza para lo que cobra en la puerta (${m(order.door?.cents ?? balance.dueCents)}).`}
          {order.bySofi ? " Se lo preguntó Sofi al cerrar el pedido." : ""}
        </p>
      ) : null}
      {order.payments.length ? (
        <ul className="flex flex-col divide-y">
          {order.payments.map((p) => (
            <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
              <span className="min-w-0 flex-1">
                <span className="block font-medium">
                  {p.methodName} · {m(p.amountCents)}
                </span>
                <span className="block text-xs text-muted-foreground">
                  {p.status === "confirmed"
                    ? p.byLink
                      ? `Lo confirmó la pasarela · ${stamp(p.reviewedAt ?? p.createdAt, store.timeZone)}`
                      : `Confirmó ${p.reviewedByName ?? "alguien del equipo"} · ${stamp(p.reviewedAt ?? p.createdAt, store.timeZone)}`
                    : p.status === "to_confirm"
                      ? `Llegó la captura · ${stamp(p.createdAt, store.timeZone)}`
                      : `No coincide${p.note ? `: ${p.note}` : ""}`}
                </span>
                {p.note && p.status === "confirmed" ? (
                  <span className="block text-xs text-muted-foreground">{p.note}</span>
                ) : null}
                {p.missingVoucherPhoto ? (
                  <Badge variant="warning" className="mt-1">
                    Sin foto del voucher
                  </Badge>
                ) : null}
              </span>
              {canConfirm && undoable(order, p) ? (
                <Button size="sm" variant="ghost" onClick={() => onUndo(p.id)}>
                  Deshacer
                </Button>
              ) : (
                <Badge
                  variant={
                    p.status === "confirmed"
                      ? "success"
                      : p.status === "to_confirm"
                        ? "warning"
                        : "outline"
                  }
                >
                  {p.status === "confirmed"
                    ? "Confirmado"
                    : p.status === "to_confirm"
                      ? "Por confirmar"
                      : "No coincide"}
                </Badge>
              )}
            </li>
          ))}
        </ul>
      ) : null}
      {order.refunds.length ? (
        <ul className="flex flex-col gap-1">
          {order.refunds.map((r) => (
            <li key={r.id} className="flex justify-between gap-4 text-sm">
              <span className="text-muted-foreground">
                {r.status === "in_progress" ? "Devolviendo (la pasarela)" : "Devuelto"} ·{" "}
                {r.methodName}
                {r.createdByName ? ` · ${r.createdByName}` : ""}
              </span>
              <span className="tabular-nums">− {m(r.amountCents)}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {balance.overCents > 0 ? (
        <p className="text-sm text-warning">
          {order.exchangeOf || cancelled
            ? `Falta devolver ${m(balance.overCents)}.`
            : `Sobra ${m(balance.overCents)} de lo pagado: revisa si hay que devolverlo.`}
        </p>
      ) : null}
      {cancelled && order.keptCents > 0 ? (
        <p className="text-sm text-muted-foreground">
          Te quedaste {m(order.keptCents)} por tu regla del adelanto.
        </p>
      ) : null}
      {refundable(order, (p) => store.permissions.includes(p)) ? (
        <Button variant="outline" className="min-h-11 self-start sm:min-h-9" onClick={onRefund}>
          <HandCoins aria-hidden />
          Anotar la devolución
        </Button>
      ) : null}
      {cancelled ? null : (
        <p className="text-xs text-muted-foreground">
          {order.exchangeOf && order.totalCents <= 0
            ? "No hay nada que cobrar."
            : onDoor
              ? paidBefore(order)
                ? "Era al recibir y pagó antes en línea: ya no se cobra en la puerta."
                : `Se paga al recibir: quien lo entrega anota lo que cobró y con qué (efectivo, o POS con la foto del voucher). El día de la entrega, Sofi le recuerda el monto${order.linkConnected ? " y le ofrece pagar ya en línea" : ""}.`
              : /link|en línea/i.test(order.paymentName)
                ? "Paga en línea: la pasarela lo confirma sola."
                : `${order.paymentName}: una persona mira la captura y confirma lo que llegó. Si falta algo, queda en el saldo y Sofi deja el aviso para cobrarlo.`}{" "}
          Sin pago confirmado no se entrega.
        </p>
      )}
    </Block>
  )
}

/**
 * Los cargos del pedido en el saldo (como el prototipo): el viaje que no se entregó con su cifra y
 * quién lo paga; si se perdonó, quién, cuándo y por qué. «Perdonar el cargo» abre su acción en el
 * cajón.
 */
function ChargeLines({
  order,
  onWaive,
}: {
  order: OrderDetail
  onWaive: (chargeId: string) => void
}) {
  const { store } = useStoreContext()
  const cur = order.currency
  const canWaive = store.permissions.includes("payments.confirm")
  if (order.charges.length === 0) return null
  return (
    <ul className="flex flex-col divide-y rounded-xl border border-dashed px-3">
      {order.charges.map((c) => (
        <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2 text-sm">
          <span className="min-w-0 flex-1">
            <span className={cn("block font-medium", c.waived ? "line-through" : undefined)}>
              El viaje que no se entregó · {money(c.amountCents, cur)}
            </span>
            <span className="block text-xs text-muted-foreground">
              {c.waived
                ? `Lo perdonó ${c.waived.byName ?? "alguien del equipo"} · ${stamp(c.waived.at, store.timeZone)}: «${c.waived.reason}»`
                : c.paid
                  ? "Lo paga la clienta, como dice la regla de la tienda. Ya lo pagó."
                  : "Lo paga la clienta, como dice la regla de la tienda. Está en lo que falta cobrar."}
            </span>
          </span>
          {c.waived ? (
            <Badge variant="outline">Perdonado</Badge>
          ) : c.paid ? (
            <Badge variant="success">Pagado</Badge>
          ) : canWaive ? (
            <Button
              size="sm"
              variant="outline"
              className="min-h-11 sm:min-h-8"
              onClick={() => onWaive(c.id)}
            >
              Perdonar el cargo
            </Button>
          ) : null}
        </li>
      ))}
    </ul>
  )
}

/* ---------------------------------------------------------------------------- la entrega */

export function Delivery({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
  const today = storeToday(store.timeZone)
  const parcel = order.deliveryType === "ParcelService"
  const pickup = order.deliveryType === "OnSitePickup"
  const site = agencySite(order.agency)
  const Icon = parcel ? Truck : pickup ? Store : Bike
  // Ya entregado, dice quién lo entregó y cuándo (no «sin repartidor»).
  const handed =
    order.state === "delivered" ? order.path.find((p) => p.step === "delivered")?.done : null
  const who = parcel
    ? [order.agency ?? "Por agencia", order.tracking ? `N.º ${order.tracking}` : null]
    : pickup
      ? ["Lo recoge en la tienda"]
      : handed
        ? [`Lo entregó ${handed.name}`, stamp(handed.at, store.timeZone)]
        : [order.courierName ?? "Sin repartidor todavía"]
  return (
    <Block title="La entrega">
      <div className="flex items-start gap-3 text-sm">
        <Icon aria-hidden className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="font-medium">
            {[
              ...who,
              order.deliverOn && !handed
                ? dayName(order.deliverOn, today).replace(/^./, (c) => c.toUpperCase())
                : null,
              handed ? null : order.slot?.label,
            ]
              .filter(Boolean)
              .join(" · ")}
          </span>
          {order.address ? (
            <span className="text-muted-foreground">
              <AddressText address={order.address} />
            </span>
          ) : null}
          {parcel && order.tracking && site ? (
            <a
              className="inline-flex items-center gap-1 text-primary underline-offset-4 hover:underline"
              href={site}
              target="_blank"
              rel="noopener noreferrer"
            >
              Seguir en la web de {order.agency} <ExternalLink aria-hidden className="size-3" />
            </a>
          ) : null}
          {order.notes ? <span className="text-muted-foreground">{order.notes}</span> : null}
        </span>
      </div>
    </Block>
  )
}

/* ---------------------------------------------------------------------- la clienta */

export function Customer({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
  return (
    <Block
      title="La clienta"
      actions={
        order.customerId ? (
          <Button
            size="sm"
            variant="ghost"
            render={
              <Link
                to="/s/$id/customers/$customerId"
                params={{ id: store.id, customerId: order.customerId }}
              />
            }
          >
            <UserRound aria-hidden />
            Su ficha
          </Button>
        ) : undefined
      }
    >
      <div className="flex flex-col gap-0.5 text-sm">
        <span className="font-medium">{order.customerName}</span>
        <span className="text-muted-foreground">
          {order.customerPhone ? (
            <a
              className="underline-offset-4 hover:underline"
              href={`tel:${order.customerPhone.replace(/[^+\d]/g, "")}`}
            >
              {order.customerPhone}
            </a>
          ) : (
            "Sin teléfono"
          )}{" "}
          · escribe por {CHANNELS[order.channel].replace(/ \(.*\)$/, "")}
        </span>
      </div>
    </Block>
  )
}

/** De dónde vino (decisión 32): solo información. */
export function Origin({ order }: { order: OrderDetail }) {
  const { origin } = order
  const channel = CHANNELS[order.channel].replace(/ \(.*\)$/, "")
  // Solo información (el 1 % no lo mira): la campaña de Argos con su motivo, Sofi o el equipo.
  const Icon =
    origin.kind === "campaign" ? Megaphone : origin.kind === "sofi" ? Sparkles : UserRound
  const head =
    origin.kind === "campaign"
      ? `Campaña «${origin.title}»`
      : origin.kind === "sofi"
        ? `Sofi · ${channel}`
        : `Lo anotó ${origin.name ?? "alguien del equipo"}`
  const text =
    origin.kind === "campaign"
      ? `Argos la eligió: ${origin.reason}. Sofi la atendió en el chat.`
      : origin.kind === "sofi"
        ? "Sofi la atendió y cerró la venta en el chat."
        : `Lo anotó a mano, por ${channel}.`
  // La venta de una campaña que mide Argos (pagado dentro de los 7 días de su mensaje), si no
  // salió de su encargo.
  const sale = origin.kind !== "campaign" ? order.campaign : null
  return (
    <Block title="De dónde vino">
      <div className="flex items-start gap-3 text-sm">
        <Icon
          aria-hidden
          className={cn(
            "mt-0.5 size-4 shrink-0",
            origin.kind === "team" ? "text-muted-foreground" : "text-primary",
          )}
        />
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="font-medium [overflow-wrap:anywhere]">{head}</span>
          <span className="text-muted-foreground [overflow-wrap:anywhere]">{text}</span>
          {sale ? (
            <span className="text-primary [overflow-wrap:anywhere]">
              Venta de la campaña «{sale.title}» · porque {sale.reason}
            </span>
          ) : null}
        </span>
      </div>
    </Block>
  )
}

/* ----------------------------------------------------------------------- el seguimiento */

/** Quién hizo cada cosa: su ícono y su color, siempre con su nombre escrito al lado. */
export const ACTOR: Record<StepActor, { Icon: typeof Bot; tone: string }> = {
  sofi: { Icon: Sparkles, tone: "bg-primary-soft text-primary-soft-foreground" },
  argos: { Icon: Megaphone, tone: "bg-primary-soft text-primary-soft-foreground" },
  gateway: { Icon: CreditCard, tone: "bg-success-soft text-success" },
  courier: { Icon: Bike, tone: "bg-secondary text-secondary-foreground" },
  person: { Icon: UserRound, tone: "bg-warning-soft text-warning" },
  customer: { Icon: MessageCircle, tone: "bg-muted text-muted-foreground" },
  gestoria: { Icon: Bot, tone: "bg-muted text-muted-foreground" },
}

function Dot({ actor, future, Icon }: { actor: StepActor; future?: boolean; Icon?: typeof Bot }) {
  const A = ACTOR[actor]
  const I = Icon ?? A.Icon
  return (
    <span
      className={cn(
        "z-10 flex size-8 shrink-0 items-center justify-center rounded-full ring-4 ring-card",
        future ? "border border-dashed bg-card text-muted-foreground" : A.tone,
      )}
    >
      <I aria-hidden className="size-4" />
    </span>
  )
}

/** La factura de la clienta, según el paso (`detail.step`). */
const INVOICE_STEP_TEXT: Record<string, string> = {
  requested: "Pidió factura",
  changed: "Corrigió la factura",
  dropped: "Volvió a boleta",
  issued: "Facturó",
}

const EVENT_TEXT: Record<
  Exclude<OrderEvent["action"], "notice" | "return_case" | "invoice">,
  string
> = {
  created: "Anotó el pedido",
  link: "Envió el pedido para pagar en línea",
  proof: "Mandó la captura de un pago",
  payment_confirmed: "Confirmó el pago",
  payment_mismatch: "Anotó que el pago no coincide",
  payment_link: "Confirmó el pago en línea",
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
  preparing: "Pasó a Preparando",
  packed: "Lo empacó",
  packing_undone: "Deshizo «Se lo di a…»",
  balance_request: "Dejó el aviso para cobrar lo que falta",
  pays_with: "Anotó con cuánto paga",
  back_at_store: "Volvió a la tienda",
  payment_reminder: "Dejó el recordatorio de lo que paga al recibir",
  charge_waived: "Perdonó el cargo del viaje",
  payment_corrected: "Corrigió lo anotado del pago",
  proof_waiting: "La captura espera hace 30 minutos: se lo recordó a quien confirma pagos",
}

/** Lo que decía la lectura de la captura cuando se confirmó (la constancia en la historia). */
const CHECK_WORDS: Record<string, string> = {
  no_es_pago: "no parecía un pago",
  monto: "el monto",
  titular: "el titular",
  fecha: "la fecha",
  no_se_pudo: "no se pudo revisar",
  repetida: "ya anotada en otro pedido",
}

/** Lo que dice una línea de la historia, con sus datos («Confirmó el pago · S/ 74 · Yape»). */
function eventText(event: OrderEvent, currency: string): string {
  const d = event.detail as Record<string, string | number | boolean | null>
  const m = (cents: number) => money(cents, currency)
  const list = (value: unknown) => (Array.isArray(value) && value.length ? value.join(", ") : null)
  const extra = [
    Array.isArray(event.detail.changes) ? event.detail.changes.join(" · ") : null,
    typeof d.exchangeOf === "string" ? `cambio del ${d.exchangeOf}` : null,
    typeof d.cartMessageId === "string" ? "de su carrito de WhatsApp" : null,
    typeof d.order === "string" ? `pedido ${d.order}` : null,
    list(event.detail.incoming) ? `vuelve ${list(event.detail.incoming)}` : null,
    list(event.detail.outgoing) ? `sale ${list(event.detail.outgoing)}` : null,
    list(event.detail.returned) ? `volvió ${list(event.detail.returned)}` : null,
    typeof d.reason === "string" ? `«${d.reason}»` : null,
    typeof d.said === "string" ? `dijo «${d.said}»` : null,
    d.back === true ? "vuelve a la tienda" : null,
    typeof d.quote === "string" ? `«${d.quote}»` : null,
    typeof d.how === "string" ? `llegó: ${d.how}` : null,
    typeof d.day === "string"
      ? event.action === "not_delivered"
        ? `sale el ${d.day}`
        : d.day
      : null,
    d.completed ? "al marcar «Entregado»" : null,
    typeof d.why === "string" ? d.why : null,
    d.noCourier ? "no encontró repartidor libre: lo elige una persona" : null,
    d.unpacked ? "ya no está empacado" : null,
    d.auto ? "lo hizo sola" : null,
    d.rest ? "por lo que falta" : null,
    d.previousLink ? "el enlace de pago de antes ya no vale" : null,
    typeof d.before === "number" ? `antes ${m(d.before)}` : null,
    typeof d.amountCents === "number" ? m(d.amountCents) : null,
    event.action === "pays_with" && d.amountCents === null ? "ya no lo dijo" : null,
    typeof d.paysWith === "number" ? `pagó con ${m(d.paysWith)}` : null,
    typeof d.change === "number" ? `vuelto ${m(d.change)}` : null,
    typeof d.charge === "number"
      ? event.action === "charge_waived"
        ? m(d.charge)
        : `el viaje (${m(d.charge)}) va a su saldo`
      : null,
    typeof d.noted === "number" ? `de ${m(d.noted)} anotados` : null,
    typeof d.methodName === "string" ? d.methodName : null,
    typeof d.collectedCents === "number" ? `cobró ${m(d.collectedCents)}` : null,
    typeof d.dueCents === "number" ? `faltan ${m(d.dueCents)}` : null,
    event.action === "cancelled" && typeof d.keptCents === "number"
      ? `la tienda se queda ${m(d.keptCents)}`
      : null,
    typeof d.refundDueCents === "number" ? `falta devolver ${m(d.refundDueCents)}` : null,
    typeof d.agency === "string" && event.action !== "packed" ? `por ${d.agency}` : null,
    typeof d.tracking === "string" ? `envío ${d.tracking}` : null,
    typeof d.slot === "string" ? d.slot : null,
    typeof d.courier === "string" && event.action !== "packed"
      ? event.action === "back_at_store"
        ? `lo trajo ${d.courier}`
        : `lo lleva ${d.courier}`
      : null,
    typeof d.reviewNote === "string" ? d.reviewNote : null,
    d.stockPending ? "no alcanzaba el stock" : null,
    list(event.detail.proofWarnings)
      ? `con el aviso de la captura a la vista (${(event.detail.proofWarnings as string[])
          .map((w) => CHECK_WORDS[w] ?? w)
          .join(", ")})`
      : null,
    typeof d.returnedStock === "number" ? "el stock volvió" : null,
  ].filter(Boolean)
  const head =
    event.action === "notice"
      ? ""
      : event.action === "return_case"
        ? caseEventText(event.detail)
        : event.action === "packed" && typeof d.text === "string"
          ? d.text
          : event.action === "invoice"
            ? (INVOICE_STEP_TEXT[String(d.step)] ?? "Cambió la factura")
            : EVENT_TEXT[event.action]
  return extra.length ? `${head} · ${extra.join(" · ")}` : head
}

/** Lo que dice un aviso de su envío: lo que dice WhatsApp si hay recibo; si no, que no se envió. */
function noticeState(event: OrderEvent): string {
  const d = event.detail as Record<string, unknown>
  if (d.sentByYou)
    return `enviado por usted desde su WhatsApp, por ${event.actorName ?? "alguien del equipo"}`
  if (d.opened) return "se abrió en el WhatsApp del celular para enviarlo"
  // Si el servidor dice por qué no salió, se muestra eso y no un texto fijo que puede ser falso.
  if (event.deliveryError) return event.deliveryError
  return event.deliveryStatus ? receiptWords[event.deliveryStatus] : "Sin enviar"
}

/** La captura del pago que llegó con esa línea de la historia, si se guardó su imagen. */
function receiptOf(order: OrderDetail, event: OrderEvent) {
  if (event.action !== "proof") return null
  // La captura lleva el id de su pago; las de antes, se buscan por la hora.
  if (typeof event.detail.paymentId === "string")
    return order.payments.find((p) => p.id === event.detail.paymentId && p.hasPhoto) ?? null
  const at = Date.parse(event.createdAt)
  return (
    order.payments.find((p) => p.hasPhoto && Math.abs(Date.parse(p.createdAt) - at) < 60_000) ??
    null
  )
}

/** La miniatura de la captura de esa línea, que se amplía. */
function EventReceipt({ order, event }: { order: OrderDetail; event: OrderEvent }) {
  const { store } = useStoreContext()
  const payment = receiptOf(order, event)
  if (!payment) return null
  return <ReceiptImage storeId={store.id} orderId={order.id} paymentId={payment.id} size="thumb" />
}

/**
 * El seguimiento completo, siempre a la vista (decisión 28): cada cosa que pasó, en orden, con quién
 * y cuándo; el trozo del chat; la captura, que se amplía; cada aviso a la clienta con su texto (sin
 * enviar mientras WhatsApp no esté conectado); lo que pasa ahora y lo que falta.
 */
export function FollowUp({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
  const cur = order.currency
  const first = order.customerName.trim().split(/\s+/)[0] ?? order.customerName
  const notices = order.events.filter((e) => e.action === "notice")
  const things = order.events.length - notices.length
  const task = order.toDo
    ? taskOf(order.toDo, (c) => money(c, cur), storeToday(store.timeZone))
    : null
  return (
    <section
      aria-labelledby="seguimiento"
      className="elevated flex min-w-0 flex-col gap-4 rounded-xl border bg-card p-4 md:p-5"
    >
      <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <h2 id="seguimiento" className="font-heading text-base font-semibold">
          El seguimiento
        </h2>
        <span className="text-xs text-muted-foreground">
          {things} {things === 1 ? "cosa pasó" : "cosas pasaron"} · {notices.length}{" "}
          {notices.length === 1 ? "aviso" : "avisos"} a {first}
        </span>
      </div>
      <ol className="relative flex flex-col gap-4 before:absolute before:top-3 before:bottom-3 before:left-[15px] before:w-px before:bg-border">
        {order.events.map((event) =>
          event.action === "notice" ? (
            <li key={event.id} className="relative flex gap-3">
              <Dot actor="sofi" Icon={Send} />
              <span className="flex min-w-0 flex-1 flex-col gap-1 pt-0.5 text-sm">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <b>Aviso a {first}</b>
                  <span className="text-xs text-muted-foreground">
                    {stamp(event.createdAt, store.timeZone)} · {noticeState(event)}
                  </span>
                </span>
                <span className="max-w-full self-start rounded-2xl rounded-tl-sm bg-primary-soft px-3 py-1.5 text-[13px] text-primary-soft-foreground [overflow-wrap:anywhere]">
                  {String((event.detail as { text?: string }).text ?? "")}
                </span>
              </span>
            </li>
          ) : (
            <li key={event.id} className="relative flex gap-3">
              <Dot actor={event.actor} />
              <span className="flex min-w-0 flex-1 flex-col gap-1 pt-0.5 text-sm">
                <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <b>{event.name}</b>
                  <span className="text-xs text-muted-foreground">
                    {stamp(event.createdAt, store.timeZone)}
                  </span>
                  {event.step ? <StepBadge step={event.step} /> : null}
                </span>
                <span className="break-words">{eventText(event, cur)}</span>
                {event.quote ? (
                  <span className="mt-0.5 flex items-start gap-1.5 self-start rounded-2xl rounded-tl-sm bg-muted px-3 py-1.5 text-[13px]">
                    <MessageCircle
                      aria-hidden
                      className="mt-0.5 size-3.5 shrink-0 text-muted-foreground"
                    />
                    <span>
                      <span className="sr-only">En el chat, {first} escribió: </span>«{event.quote}»
                    </span>
                  </span>
                ) : null}
                <EventReceipt order={order} event={event} />
              </span>
            </li>
          ),
        )}
        <li className="relative flex gap-3">
          <span
            className={cn(
              "z-10 flex size-8 shrink-0 items-center justify-center rounded-full ring-4 ring-card",
              task ? "bg-warning text-white" : "bg-primary text-primary-foreground",
            )}
          >
            {task ? (
              <UserRound aria-hidden className="size-4" />
            ) : (
              <Clock3 aria-hidden className="size-4" />
            )}
          </span>
          <span className="flex min-w-0 flex-col gap-0.5 pt-1 text-sm">
            <b>Ahora</b>
            <span className="text-muted-foreground">
              {task
                ? `Te toca: ${task.text}`
                : `${followText(order).label}: ${followText(order).text}`}
            </span>
          </span>
        </li>
        {order.missing.length ? (
          <li className="relative pl-11 text-xs font-semibold text-muted-foreground">
            Lo que falta
          </li>
        ) : null}
        {order.missing.map((next) => (
          <li
            key={`${next.actor}-${next.step}-${next.when}`}
            className="relative flex gap-3 text-muted-foreground"
          >
            <Dot actor={next.actor} future />
            <span className="flex min-w-0 flex-col gap-0.5 pt-0.5 text-sm">
              <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                <b className="text-foreground">{next.name}</b>
                <span className="inline-flex items-center gap-1 text-xs">
                  <CalendarClock aria-hidden className="size-3" />
                  {next.when}
                </span>
              </span>
              <span>{next.text}</span>
            </span>
          </li>
        ))}
      </ol>
    </section>
  )
}

/**
 * «Cambio del 0147» en el cambio, y «Cambio en el 0171» en el pedido entregado. Los de un caso con la
 * política los dice su caso (`vuelta.tsx`), con sus pasos.
 */
export function Links({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
  if (order.cases.length > 0 || (!order.exchangeOf && order.exchanges.length === 0)) return null
  const go = (id: string, number: string) => (
    <Link
      className="font-medium underline"
      to="/s/$id/orders/$orderId"
      params={{ id: store.id, orderId: id }}
    >
      {number}
    </Link>
  )
  return (
    <p className="rounded-lg bg-surface-muted px-3 py-2 text-sm">
      {order.exchangeOf ? (
        <>
          Cambio del {go(order.exchangeOf.id, order.exchangeOf.number)}. Ese pedido no cambia: su
          total y su pago siguen igual.
        </>
      ) : (
        <>
          {order.exchanges.length === 1 ? "Cambio en el " : "Cambios en el "}
          {order.exchanges.map((e, i) => (
            <span key={e.id}>
              {i > 0 ? (i === order.exchanges.length - 1 ? " y " : ", ") : ""}
              {go(e.id, e.number)}
              {e.state === "cancelled" ? " (anulado)" : ""}
            </span>
          ))}
          . Su total y su pago no cambian.
        </>
      )}
    </p>
  )
}

/** Una línea de datos «Etiqueta · valor» (el resumen de «Cambiar el pedido»). */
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

export { Package }

/**
 * Un pedido de prueba («Probar como clienta»), abierto por un enlace: lo que lleva, sin pasos de
 * cobro ni de entrega. No es una venta: no se cobró, no movió el stock y no entra a Pedidos.
 */
export function TestOrderBody({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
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
