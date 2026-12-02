import {
  Button,
  cn,
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
  useIsMobile,
} from "@odentia/ui"
import {
  DetailDrawer,
  DetailSplit,
  ErrorState,
  LoadingState,
  SubmitButton,
} from "@odentia/ui-patterns"
import { useQuery } from "@tanstack/react-query"
import { Link, useNavigate, useParams, useRouter, useSearch } from "@tanstack/react-router"
import { Check, MoreHorizontal, UserRound } from "lucide-react"
import {
  createContext,
  type FormEvent,
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react"
import { createPortal } from "react-dom"
import { api } from "../lib/api"
import type { CardToDo } from "../lib/home"
import { followText, ORDER_ACTIONS, type OrderAction, taskOf } from "../lib/my-turn"
import { STEP } from "../lib/order-steps"
import { dayName, isBack, NOT_SHIPPED, type OrderDetail, storeToday } from "../lib/orders"
import { caseOpen } from "../lib/return-cases"
import { money } from "../lib/store"
import { useStoreContext } from "../stores"
import { ActionPanel } from "./actions"
import { DoorBlock, PickupBlock } from "./door"
import { InvoiceBlock } from "./invoice"
import { TaxOrder } from "./tax"
import {
  Balance,
  Cart,
  Customer,
  Delivery,
  Origin,
  Steps,
  showBalance,
  TestOrderBody,
} from "./parts"
import { CaseBlocks, CaseFollowOf, useFollowCase } from "./return-case"
import { TopicPanel, useTopic } from "./topic"

/**
 * El cajón «pedido + lo que toca» (lienzo de Pedidos, decisiones 12, 13 y 30): UNO para toda la
 * app. Lo abren la lista y su «Te toca · N», la página del pedido y su ⋯, Inicio y Despachos.
 * Ningún botón actúa en un toque: cada uno abre este cajón y aquí se confirma, con el pedido a la
 * vista. Cada acción llama a la operación de siempre del pedido (`apps/api/src/pedidos.ts`, la
 * misma de Despachos y de Sofi): el cajón no repite reglas ni recalcula el saldo.
 *
 * - Se abre desde cualquier pantalla de la tienda con `useOrderDrawer().open(id, acción?)`, que
 *   lo deja en la dirección (`?order=…&action=…`): «Atrás» lo cierra y al cerrarlo se vuelve a
 *   lo que había debajo (la lista de «Te toca», con la siguiente). Ir a otra pantalla lo cierra.
 * - En escritorio, dos columnas (`DetailSplit`): a la izquierda el pedido; a la derecha lo que
 *   toca, con su imagen grande y sus botones. En el celular, primero la acción y los botones
 *   fijos abajo (el pie del cajón).
 * - Una acción nueva se suma en `ORDER_ACTIONS` (`lib/my-turn.ts`), en `ActionPanel`
 *   (`acciones.tsx`) y, si es una corrección a mano, en `correctionsOf`.
 * - Un cambio o una devolución va con su caso (`?case=`), y un reclamo con su tema (`?topic=`); un
 *   reclamo sin pedido abre el cajón solo con el tema.
 */

const KEYS = [
  "order",
  "action",
  "payment",
  "next",
  "case",
  "topic",
  "charge",
  "destination",
] as const

export interface OrderDrawerSearch {
  order?: string
  action?: OrderAction
  payment?: string
  /** Lo que se vuelve a abrir al terminar (confirmar un pago desde «Entregado»). */
  next?: OrderAction
  /** El cambio o la devolución de la acción (aprobar, decidir, «Ya llegó», revisar, devolver). */
  case?: string
  /** El reclamo. */
  topic?: string
  /** El cargo del viaje que se perdona (el de su renglón en el saldo). */
  charge?: string
  /**
   * Adónde se soltó la entrega en Despachos: «Pasar a…» ya lleno (`día~franja~repartidor`, lo que
   * no se dice queda como está; `parseDestination`).
   */
  destination?: string
  /** «Kevin no viene hoy»: el repartidor cuyo reparto propone gestorIA (`order/not-coming.tsx`). */
  not_coming?: string
  /** Al llegar desde «Lo que falta» del menú, muestra el paso en la cabecera (`SetupStepHint`). */
  setup?: string
  /** Tras crear la tienda, Inicio muestra el saludo de bienvenida y la dirección de la vitrina. */
  created?: number
}

/** Adónde se soltó una entrega: el día, la franja («sin»: sin franja) y el repartidor («sin»). */
export interface Destination {
  day?: string
  slot?: { start: number; end: number } | null
  courierId?: string | null
}

/**
 * `día~franja~repartidor`, como va en la dirección, de donde se soltó (`ScheduleDropTarget`: la
 * franja como «840-1080»; null es «sin»; lo que no dice queda como está).
 */
export function destinationText(to: {
  date?: string
  slot?: string | null
  resourceId?: string | null
}): string {
  const said = (value: string | null | undefined) => (value === undefined ? "" : (value ?? "sin"))
  return `${to.date ?? ""}~${said(to.slot)}~${said(to.resourceId)}`
}

export function parseDestination(text: string | undefined): Destination | undefined {
  if (!text) return undefined
  const [day = "", slot = "", courier = ""] = text.split("~")
  const [start, end] = slot.split("-").map(Number)
  return {
    ...(/^\d{4}-\d{2}-\d{2}$/.test(day) ? { day } : {}),
    ...(slot === "sin"
      ? { slot: null }
      : start !== undefined && end !== undefined && !Number.isNaN(start) && !Number.isNaN(end)
        ? { slot: { start, end } }
        : {}),
    ...(courier === "sin" ? { courierId: null } : courier ? { courierId: courier } : {}),
  }
}

/** Lo que el cajón lee de la dirección (`validateSearch` de la tienda). */
export function orderDrawerSearch(search: Record<string, unknown>): OrderDrawerSearch {
  const text = (value: unknown) => (typeof value === "string" && value ? value : undefined)
  const action = text(search.action)
  return {
    ...(text(search.order) ? { order: text(search.order) } : {}),
    ...(action && ORDER_ACTIONS.includes(action as OrderAction)
      ? { action: action as OrderAction }
      : {}),
    ...(text(search.payment) ? { payment: text(search.payment) } : {}),
    ...(ORDER_ACTIONS.includes(text(search.next) as OrderAction)
      ? { next: text(search.next) as OrderAction }
      : {}),
    ...(text(search.case) ? { case: text(search.case) } : {}),
    ...(text(search.topic) ? { topic: text(search.topic) } : {}),
    ...(text(search.charge) ? { charge: text(search.charge) } : {}),
    ...(text(search.destination) ? { destination: text(search.destination) } : {}),
    ...(text(search.not_coming) ? { not_coming: text(search.not_coming) } : {}),
    ...(text(search.setup) ? { setup: text(search.setup) } : {}),
    ...(String(search.created) === "1" ? { created: 1 } : {}),
  }
}

type Extra = Pick<
  OrderDrawerSearch,
  "payment" | "next" | "case" | "topic" | "charge" | "destination"
>

/** Lo que una línea de «Te toca» abre además de su pedido: su pago, su caso o su reclamo. */
export function extraOf(item: CardToDo | null): Extra {
  if (item?.kind === "payment") return { payment: item.paymentId }
  if (item?.kind === "return_case") return { case: item.caseId }
  if (item?.kind === "topic") return { topic: item.topicId }
  return {}
}

/**
 * En «El día» de Despachos, en una ventana ancha, el cajón va en la columna lateral y el día pasa a
 * una columna (decisión 15 del lienzo de Despachos); en las demás pantallas, encima. La pantalla lo
 * pide mientras está montada (`useOrderDrawerBeside`), sin pisar a otra.
 */
const beside = {
  on: 0,
  listeners: new Set<() => void>(),
  set(delta: number) {
    this.on += delta
    for (const listener of this.listeners) listener()
  },
}

export function useOrderDrawerBeside(on: boolean) {
  useEffect(() => {
    if (!on) return
    beside.set(1)
    return () => beside.set(-1)
  }, [on])
}

function useBeside(): boolean {
  return useSyncExternalStore(
    (listener) => {
      beside.listeners.add(listener)
      return () => beside.listeners.delete(listener)
    },
    () => beside.on > 0,
    () => false,
  )
}

/** Si el cajón lo abrió esta pantalla (agregó un paso al historial): al cerrar, se vuelve atrás. */
let openedHere = false

/**
 * Abrir y cerrar el cajón desde cualquier pantalla de la tienda. Abrir agrega un paso al
 * historial (así «Atrás» lo cierra); cambiar de acción, abrir otro con uno abierto o cerrarlo, no.
 */
export function useOrderDrawer() {
  const navigate = useNavigate()
  const router = useRouter()
  const go = (patch: OrderDrawerSearch, replace: boolean) =>
    void navigate({
      to: ".",
      replace,
      search: (previous: Record<string, unknown>) => {
        const next = { ...previous }
        for (const key of KEYS) delete next[key]
        return { ...next, ...patch }
      },
    } as Parameters<typeof navigate>[0])
  const open = (orderId: string, action?: OrderAction, extra: Extra = {}) => {
    // Con uno ya abierto (otra tarjeta del día, soltar otra vez), se cambia en su lugar: «Cerrar»
    // no vuelve a los que se miraron antes.
    const already =
      typeof (router.state.location.search as Record<string, unknown>).order === "string"
    if (!already) openedHere = true
    go({ order: orderId, ...(action ? { action: action } : {}), ...extra }, already)
  }
  return {
    open,
    /**
     * Lo que abre una línea de «Te toca»: su pedido con lo que toca (su pago, su caso o su
     * reclamo); un reclamo sin pedido, solo con el tema.
     */
    openItem: (item: CardToDo, action: OrderAction | undefined) => {
      if (item.orderId) open(item.orderId, action, extraOf(item))
      else if (item.kind === "topic") {
        openedHere = true
        go({ topic: item.topicId }, false)
      }
    },
    /** Otra acción del mismo pedido (del ⋯, «Deshacer» un pago): sin otro paso en el historial. */
    switchTo: (orderId: string, action: OrderAction | undefined, extra: Extra = {}) =>
      go({ order: orderId, ...(action ? { action: action } : {}), ...extra }, true),
    /** «Kevin no viene hoy»: cierra el cajón y abre lo que propone gestorIA, en su lugar. */
    noShow: (courierId: string) => {
      openedHere = false
      go({ not_coming: courierId }, true)
    },
    /**
     * Cerrar: si se abrió aquí, «Atrás» (el paso que agregó abrirlo), así el historial no se llena
     * de pasos repetidos; si se llegó con la dirección, se quita de ella.
     */
    close: () => {
      if (openedHere) {
        openedHere = false
        router.history.back()
      } else go({}, true)
    },
  }
}

export const ORDER_KEY = (storeId: string, orderId: string) => ["pedido", storeId, orderId]

/** El pedido, con su paso, su camino, lo que falta y lo que le toca a quien lo mira. */
export function useOrder(orderId: string, options: { enabled?: boolean } = {}) {
  const { store } = useStoreContext()
  return useQuery({
    queryKey: ORDER_KEY(store.id, orderId),
    queryFn: async () =>
      (await api<{ order: OrderDetail }>(`/api/stores/${store.id}/orders/${orderId}`)).order,
    enabled: options.enabled ?? true,
  })
}

/** El cajón de la tienda: lo monta el armazón una vez y se abre con la dirección. */
export function OrderDrawerHost() {
  const search = orderDrawerSearch(useSearch({ strict: false }) as Record<string, unknown>)
  // En la página de un pedido, «?action=…» basta: es el de la página.
  const { orderId: page } = useParams({ strict: false }) as { orderId?: string }
  const drawer = useOrderDrawer()
  const docked = useBeside()
  const orderId = search.order ?? (search.action ? page : undefined)
  if (!orderId)
    return search.topic ? (
      <TopicDrawer key={search.topic} topicId={search.topic} onClose={drawer.close} />
    ) : null
  return (
    <OrderDrawer
      // El cajón decide al abrirse si va al lado o encima: si la pantalla lo pide después (al
      // cargar Despachos con un pedido abierto, o al pasar de la semana al día), se abre de nuevo.
      key={`${orderId}-${docked ? "lado" : "encima"}`}
      orderId={orderId}
      action={search.action}
      paymentId={search.payment}
      caseId={search.case}
      topicId={search.topic}
      chargeId={search.charge}
      then={search.next}
      destination={parseDestination(search.destination)}
      beside={docked}
      onClose={drawer.close}
    />
  )
}

/** Sale hoy (o ya debía salir) y todavía no salió: lo de hoy de su repartidor. */
function leavesToday(order: OrderDetail, today: string): boolean {
  if (!NOT_SHIPPED.includes(order.state)) return false
  return order.deliverOn === null ? order.state === "to_ship" : order.deliverOn <= today
}

/* ------------------------------------------------------------------ las correcciones */

export interface Correction {
  action: OrderAction
  label: string
}

/**
 * Las correcciones a mano (decisión 27), según el paso del pedido y lo que puede quien mira: van en
 * el ⋯ de la página y del cajón, y cada una abre su acción en el cajón. El servidor las vuelve a
 * comprobar al confirmar.
 */
export function correctionsOf(order: OrderDetail, can: (permission: string) => boolean) {
  const out: Correction[] = []
  const add = (action: OrderAction, label: string, when: boolean) => {
    if (when) out.push({ action, label })
  }
  const notShipped = NOT_SHIPPED.includes(order.state)
  const going = order.state === "to_ship" || order.state === "on_the_way"
  const pickup = order.deliveryType === "OnSitePickup"
  const parcel = order.deliveryType === "ParcelService"
  const deliveries = can("deliveries")
  const exchange = order.exchangeOf !== null
  add("change", "Cambiar el pedido", notShipped && !exchange && can("sales.handle"))
  // Entregado no se corrige: se pide un cambio o una devolución, con la política de la tienda.
  add(
    "request_return",
    "Pedir un cambio o devolución",
    order.state === "delivered" &&
      !exchange &&
      !order.test &&
      order.returnable.length > 0 &&
      can("sales.handle"),
  )
  add("reschedule", "Pasar a…", notShipped && deliveries)
  add(
    "courier",
    order.courierName ? "Cambiar repartidor" : "Elegir repartidor",
    going && !pickup && !parcel && deliveries,
  )
  add("pack", "Empacar", order.state === "to_ship" && !order.packedAt && deliveries)
  add(
    "shipped",
    parcel ? `Anotar el N.º de ${order.agency ?? "la agencia"}` : "Salió",
    order.state === "to_ship" && !pickup && deliveries,
  )
  add("shipping", "Agencia y N.º de envío", order.state === "on_the_way" && parcel && deliveries)
  add(
    "delivered",
    order.balance.dueCents > 0 ? "Cobrar y entregar" : "Marcar entregado",
    going && deliveries,
  )
  add("not_delivered", "No se entregó", order.state === "on_the_way" && deliveries)
  add("notify", "Avisarle desde tu WhatsApp", going && deliveries)
  add("link", "Copiar enlace del pedido", order.state === "to_pay" && order.linkConnected)
  add(
    "proof",
    order.payments.length > 0 ? "Anotar otro pago" : "Anotar una captura",
    order.state !== "cancelled" &&
      order.state !== "delivered" &&
      order.balance.dueCents > 0 &&
      can("sales.handle"),
  )
  // La factura de la clienta (lienzo de pasarelas, tablero 14): pedirla si la tienda la da y, con la
  // pendiente, corregirla o volver a boleta.
  const invoicing = !order.test && order.state !== "cancelled" && can("sales.handle")
  add("invoice_request", "Pide factura", invoicing && order.issuesInvoices && !order.invoice)
  add("invoice_request", "Corregir la factura", invoicing && order.invoice?.status === "pending")
  add("invoice_drop", "Volver a boleta", invoicing && order.invoice?.status === "pending")
  // Un pedido con dinero devuelto ya no se anula; uno con un pago, solo quien confirma pagos.
  add(
    "cancel",
    "Anular…",
    !["delivered", "cancelled"].includes(order.state) &&
      order.refunds.length === 0 &&
      (!order.moneyIn || can("payments.confirm")),
  )
  // Culqi no dijo si el pago con tarjeta entró: quien confirma pagos dice lo que vio en CulqiPanel.
  add(
    "settle_card",
    "Revisé el pago con tarjeta",
    order.cardInDoubt !== null && can("payments.confirm"),
  )
  return out
}

/* ------------------------------------------------------------------------ el cajón */

interface DrawerContext {
  /** Null: un reclamo sin pedido. */
  orderId: string | null
  /** Donde van los botones de la acción: el pie fijo (celular) o bajo la acción (escritorio). */
  buttons: HTMLElement | null
  /** Volver a lo que toca; null si la acción abierta ya es lo que toca. */
  back: (() => void) | null
  /** Pasar a otra acción del mismo pedido. */
  go: (action: OrderAction, extra?: Extra) => void
  /** Hecho: se cierra el cajón y se vuelve a donde estaba (o a lo que seguía, `luego`). */
  done: () => void
  /** Se cambió de acción dentro del cajón: la nueva lleva el foco a su título. */
  switched: boolean
  setDirty: (dirty: boolean) => void
}

const Drawer = createContext<DrawerContext | null>(null)

/** Lo que una acción sabe del cajón que la muestra. */
export function useInDrawer(): DrawerContext {
  const context = useContext(Drawer)
  if (!context) throw new Error("Esta acción va dentro del cajón del pedido")
  return context
}

/** Los botones de una acción, en el lugar fijo del cajón. */
export function ActionButtons({ children }: { children: ReactNode }) {
  const { buttons } = useInDrawer()
  const row = (
    <div className="flex w-full flex-wrap gap-2 [&>*]:min-h-10 [&>*]:min-w-0 [&>*]:flex-1 touch:[&>*]:min-h-11">
      {children}
    </div>
  )
  return buttons ? createPortal(row, buttons) : null
}

export interface ActionFormProps {
  title: string
  description?: ReactNode
  children?: ReactNode
  onSubmit: (event: FormEvent) => void
  isSubmitting?: boolean
  isDirty?: boolean
  error?: string | null
  submitLabel: string
  submitDisabled?: boolean
  isLoading?: boolean
  /** Una acción más entre «Volver» y la principal («No coincide»). */
  secondaryAction?: { label: string; onClick: () => void; disabled?: boolean }
  /** Lleva el foco a su título al aparecer (al pasar de «Confirmar» a «No coincide»). */
  focusTitle?: boolean
  /** Lo que pasa los props de `FormDrawer` también los acepta (no se usan aquí). */
  open?: boolean
  dock?: boolean
  cancelLabel?: string
  onClose?: () => void
}

/**
 * Un formulario de acción dentro del cajón (`useAppForm` con `useFormSurface`, o `useFormSubmit`):
 * su título, sus campos y, abajo, «Volver» (si se llegó desde el ⋯), la secundaria y la principal,
 * en el lugar fijo del cajón. Lo escrito cuenta como cambio: cerrar con algo escrito pregunta.
 */
export function ActionForm({
  title,
  description,
  children,
  onSubmit,
  isSubmitting = false,
  isDirty = false,
  error,
  submitLabel,
  submitDisabled,
  isLoading,
  secondaryAction,
  focusTitle = false,
}: ActionFormProps) {
  const drawer = useInDrawer()
  const heading = useRef<HTMLHeadingElement>(null)
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo al aparecer.
  useEffect(() => {
    if (drawer.switched || focusTitle) heading.current?.focus()
  }, [])
  // Los botones van en el lugar fijo del cajón, fuera del `<form>`: la principal lo envía.
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    drawer.setDirty(isDirty && !isSubmitting)
  }, [drawer.setDirty, isDirty, isSubmitting])
  useEffect(() => () => drawer.setDirty(false), [drawer.setDirty])
  return (
    <form ref={form} className="flex flex-col gap-4" onSubmit={onSubmit} noValidate>
      <div className="flex flex-col gap-0.5">
        <h3
          ref={heading}
          tabIndex={-1}
          className="font-heading text-base font-semibold outline-none"
        >
          {title}
        </h3>
        {description ? <p className="text-sm text-muted-foreground">{description}</p> : null}
      </div>
      {isLoading ? <LoadingState message="Cargando…" /> : children}
      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <ActionButtons>
        {drawer.back ? (
          <Button type="button" variant="outline" onClick={drawer.back}>
            Volver
          </Button>
        ) : null}
        {secondaryAction ? (
          <Button
            type="button"
            variant="outline"
            disabled={secondaryAction.disabled}
            onClick={secondaryAction.onClick}
          >
            {secondaryAction.label}
          </Button>
        ) : null}
        <SubmitButton
          onClick={() => form.current?.requestSubmit()}
          pending={isSubmitting}
          disabled={submitDisabled || isLoading}
          className="basis-40 grow-[2]"
        >
          {submitLabel}
        </SubmitButton>
      </ActionButtons>
    </form>
  )
}

/** Lo que toca (o «Sigue solo»), en una línea, con el ⋯ de las correcciones al lado. */
function TaskLine({
  order,
  person,
  label,
  text,
  corrections,
  onPick,
  onNoShow,
}: {
  order: OrderDetail
  person: boolean
  label: string
  text: string
  corrections: Correction[]
  onPick: (action: OrderAction) => void
  /** «Kevin no viene hoy»: el repartidor de esta entrega de hoy no vino (decisión 20). */
  onNoShow?: () => void
}) {
  const { store } = useStoreContext()
  const navigate = useNavigate()
  return (
    <div className="flex items-start gap-2">
      <p
        className={cn(
          "flex min-w-0 flex-1 items-start gap-2 rounded-xl px-3 py-2.5 text-sm",
          person ? "bg-warning-soft" : "bg-muted/70",
        )}
      >
        {person ? (
          <UserRound aria-hidden className="mt-0.5 size-4 shrink-0 text-warning" />
        ) : (
          <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-success" />
        )}
        <span>
          <b>{label}: </b>
          {text}
          {!person && corrections.length ? (
            <span className="block text-xs text-muted-foreground">
              Si hay que corregir algo, está en ⋯.
            </span>
          ) : null}
        </span>
      </p>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              variant="ghost"
              size="icon"
              className="size-11 shrink-0"
              aria-label={`Más: corregir el pedido ${order.number}`}
            />
          }
        >
          <MoreHorizontal aria-hidden />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-56">
          {corrections.map((c) => (
            <DropdownMenuItem key={c.action} className="min-h-11" onClick={() => onPick(c.action)}>
              {c.label}
            </DropdownMenuItem>
          ))}
          {onNoShow && order.courierName ? (
            <DropdownMenuItem className="min-h-11" onClick={onNoShow}>
              {order.courierName} no viene hoy
            </DropdownMenuItem>
          ) : null}
          <DropdownMenuItem
            className="min-h-11"
            onClick={() =>
              void navigate({
                to: "/s/$id/orders/$orderId",
                params: { id: store.id, orderId: order.id },
              })
            }
          >
            Ver la página del pedido
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  )
}

export function OrderDrawer({
  orderId,
  action: asked,
  paymentId,
  caseId: askedCase,
  topicId,
  chargeId,
  then,
  destination,
  beside = false,
  onClose,
}: {
  orderId: string
  action?: OrderAction
  paymentId?: string
  caseId?: string
  topicId?: string
  chargeId?: string
  then?: OrderAction
  /** Soltada en Despachos: «Pasar a…» ya lleno con adónde se soltó. */
  destination?: Destination
  /** En la columna lateral (el día de Despachos, en una ventana ancha); si no, encima. */
  beside?: boolean
  onClose: () => void
}) {
  const { store } = useStoreContext()
  const can = (p: string) => store.permissions.includes(p)
  const isMobile = useIsMobile()
  const detail = useOrder(orderId)
  const drawer = useOrderDrawer()
  const [buttons, setButtons] = useState<HTMLElement | null>(null)
  const [dirty, setDirty] = useState(false)
  // Lo que se abrió primero: al cambiar de acción, la nueva lleva el foco a su título.
  const opened = `${asked ?? ""}-${paymentId ?? ""}-${askedCase ?? ""}-${topicId ?? ""}`
  const first = useRef(opened)
  const order = detail.data
  const m = (cents: number) => money(cents, order?.currency ?? store.currency)
  const task = order?.toDo ? taskOf(order.toDo, m, storeToday(store.timeZone)) : null
  // Lo que toca se decide al abrir: al terminarlo (cerrar un reclamo), el cajón sigue en eso aunque
  // el pedido ya no tenga nada que hacer, y dice cómo quedó.
  const openedWith = useRef<{ action?: OrderAction; topic?: string } | null>(null)
  if (order && openedWith.current === null)
    openedWith.current = {
      action: task?.action ?? undefined,
      topic: order.toDo?.kind === "topic" ? order.toDo.topicId : undefined,
    }
  const main = task?.action ?? openedWith.current?.action
  const action = asked ?? main
  const topic = topicId ?? openedWith.current?.topic
  // El caso del pedido, para decir su paso siguiente cuando no le toca nada a quien mira.
  const followCase = useFollowCase(order)
  // El caso de la acción: el de la dirección, el de lo que toca o el que sigue abierto.
  const caseId =
    askedCase ??
    (order?.toDo?.kind === "return_case" ? order.toDo.caseId : undefined) ??
    order?.cases.find((c) => caseOpen(c.state))?.id
  const corrections = order ? correctionsOf(order, can) : []
  const context: DrawerContext = {
    orderId,
    buttons,
    back: action && action !== main ? () => drawer.switchTo(orderId, main) : null,
    go: (next, extra) => drawer.switchTo(orderId, next, extra),
    done: then ? () => drawer.switchTo(orderId, then) : onClose,
    switched: first.current !== opened,
    setDirty,
  }
  const title = order
    ? order.test
      ? `Prueba ${order.number} · ${order.customerName}`
      : `${order.customerName} · ${order.number}`
    : "Pedido"
  // El entregado con su reclamo, su cambio o su devolución dice eso; los demás, su entrega y su paso.
  const delivered = order?.state === "delivered"
  const returned = delivered ? order?.cases[0] : undefined
  const description = !order
    ? undefined
    : delivered && action === "topic"
      ? `Reclamo de un pedido entregado · ${m(order.totalCents)}`
      : returned
        ? `${returned.kind === "exchange" ? "Cambio" : "Devolución"} de un pedido entregado · ${m(order.totalCents)}`
        : order.returnStage === "to_pick_up" ||
            (order.exchangeOf && order.returns.length && !delivered)
          ? // Un recojo (lienzo de Despachos, decisión 17): qué viaje es, cuándo y con quién.
            [
              order.cases[0]?.kind === "return" ? "Recojo de la devolución" : "Recojo del cambio",
              order.deliverOn ? dayName(order.deliverOn, storeToday(store.timeZone)) : null,
              order.slot?.label,
              order.courierName,
            ]
              .filter(Boolean)
              .join(" · ")
          : [
              order.deliveryZone ?? order.deliveryName,
              order.slot?.label,
              order.courierName ?? order.agency,
              `${STEP[order.step].label} · ${m(order.totalCents)}`,
            ]
              .filter(Boolean)
              .join(" · ")
  // Sin nada que hacer, el caso del pedido dice lo que sigue.
  const following = caseId ?? order?.cases[0]?.id
  // Lo que le toca a quien mira se dice siempre, aunque se haya abierto otra acción (del ⋯). Al
  // soltar una entrega, lo que toca es pasarla a donde se soltó.
  const dropped = Boolean(destination) && action === "reschedule"
  const person = Boolean(task) || dropped

  const aside = order ? (
    <>
      <TaskLine
        order={order}
        person={person}
        label={dropped || task ? "Te toca" : followText(order, followCase).label}
        text={
          dropped
            ? "Pasar esta entrega a donde la soltaste. Revísalo y confírmalo abajo."
            : task
              ? task.text
              : followText(order, followCase).text
        }
        corrections={corrections}
        onPick={(next) => drawer.switchTo(orderId, next)}
        onNoShow={
          can("deliveries") && order.courierId && leavesToday(order, storeToday(store.timeZone))
            ? () => drawer.noShow(order.courierId as string)
            : undefined
        }
      />
      {/* Lo que vuelve a la tienda dice primero qué pasó, antes de elegir su día. */}
      {action === "reschedule" && isBack(order) ? <DoorBlock order={order} /> : null}
      {action ? (
        <ActionPanel
          // Soltarla otra vez en otro lado vuelve a llenar «Pasar a…» con lo nuevo.
          key={`${action}-${paymentId ?? ""}-${caseId ?? ""}-${topic ?? ""}-${action === "reschedule" && destination ? JSON.stringify(destination) : ""}`}
          order={order}
          action={action}
          paymentId={paymentId}
          caseId={caseId}
          topicId={topic}
          chargeId={chargeId}
          destination={action === "reschedule" ? destination : undefined}
        />
      ) : following ? (
        <CaseFollowOf caseId={following} order={order} />
      ) : null}
      {/* Lo de la puerta (el pago al recibir, o qué pasó si no se entregó), con lo que toca. */}
      {!action || action === "pack" ? (
        <>
          <PickupBlock order={order} />
          <DoorBlock order={order} />
        </>
      ) : null}
      {/* Los botones, fijos al pie: en escritorio, de esta columna; en el celular, del cajón. */}
      {isMobile ? null : (
        <div
          ref={setButtons}
          className="sticky bottom-0 z-10 border-t bg-card py-3 empty:hidden @3xl:-mx-4 @3xl:-mb-4 @3xl:rounded-b-xl @3xl:px-4"
        />
      )}
    </>
  ) : null

  return (
    <DetailDrawer
      open
      // Lo que se confirma aquí se decide antes de seguir: cajón encima de la pantalla, salvo en el
      // día de Despachos, donde va al lado para seguir viendo lo que viene.
      dock={beside}
      size="split"
      title={title}
      description={description}
      isLoading={detail.isPending}
      isDirty={dirty}
      onClose={onClose}
      footer={isMobile && action ? <div ref={setButtons} className="w-full" /> : undefined}
    >
      <Drawer.Provider value={context}>
        {detail.isError ? (
          <ErrorState error={detail.error} onRetry={() => void detail.refetch()} />
        ) : null}
        {/* Un pedido de prueba no es una venta: se ve lo que lleva, sin pasos ni acciones. */}
        {order?.test ? <TestOrderBody order={order} /> : null}
        {order && !order.test ? (
          <DetailSplit aside={aside} asideLabel="Lo que toca">
            <OrderSide order={order} />
          </DetailSplit>
        ) : null}
      </Drawer.Provider>
    </DetailDrawer>
  )
}

/**
 * El pedido, a la izquierda del cajón: los pasos, su cambio o devolución (si tiene), el carrito, el
 * saldo, la entrega y la clienta.
 */
function OrderSide({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
  const drawer = useInDrawer()
  return (
    <>
      <Steps order={order} compact />
      <CaseBlocks order={order} />
      <Cart order={order} />
      {showBalance(order) ? (
        <Balance
          order={order}
          onUndo={(payment) => drawer.go("undo", { payment })}
          onWaive={(charge) => drawer.go("waive", { charge })}
          onRefund={() => drawer.go("money_refund")}
        />
      ) : null}
      <InvoiceBlock order={order} onIssue={() => drawer.go("invoice")} />
      <TaxOrder order={order} />
      <Delivery order={order} />
      <Customer order={order} />
      <Origin order={order} />
      <Button
        variant="outline"
        className="min-h-11 self-start sm:min-h-10"
        render={<Link to="/s/$id/orders/$orderId" params={{ id: store.id, orderId: order.id }} />}
      >
        Ver la página del pedido
      </Button>
    </>
  )
}

/**
 * Un reclamo sin pedido (lo anotó Sofi en una conversación sin compra): el mismo cajón, solo con el
 * tema, su historia y «Cerrar el tema».
 */
function TopicDrawer({ topicId, onClose }: { topicId: string; onClose: () => void }) {
  const isMobile = useIsMobile()
  const topic = useTopic(topicId).data
  const [buttons, setButtons] = useState<HTMLElement | null>(null)
  const [dirty, setDirty] = useState(false)
  const context: DrawerContext = {
    orderId: null,
    buttons,
    back: null,
    go: () => {},
    done: onClose,
    switched: false,
    setDirty,
  }
  return (
    <DetailDrawer
      open
      dock={false}
      size="lg"
      title={topic?.customer ? `Reclamo · ${topic.customer}` : "Reclamo"}
      description={topic ? topic.reason : undefined}
      isDirty={dirty}
      onClose={onClose}
      footer={isMobile && !topic?.closed ? <div ref={setButtons} className="w-full" /> : undefined}
    >
      <Drawer.Provider value={context}>
        <div className="flex flex-col gap-4">
          <TopicPanel topicId={topicId} />
          {isMobile ? null : (
            <div
              ref={setButtons}
              className="sticky bottom-0 z-10 border-t bg-card py-3 empty:hidden"
            />
          )}
        </div>
      </Drawer.Provider>
    </DetailDrawer>
  )
}
