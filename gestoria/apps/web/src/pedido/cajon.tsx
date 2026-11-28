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
import { STEP } from "../lib/pasos"
import { NOT_SHIPPED, type OrderDetail, storeToday } from "../lib/pedidos"
import { followText, ORDER_ACTIONS, type OrderAction, taskOf } from "../lib/tetoca"
import { money } from "../lib/tienda"
import { useStoreContext } from "../tiendas"
import { ActionPanel } from "./acciones"
import { Balance, Cart, Customer, Delivery, Origin, Steps } from "./partes"

/**
 * El cajón «pedido + lo que toca» (lienzo de Pedidos, decisiones 12, 13 y 30): UNO para toda la
 * app. Lo abren la lista y su «Te toca · N», la página del pedido y su ⋯, Inicio y Despachos.
 * Ningún botón actúa en un toque: cada uno abre este cajón y aquí se confirma, con el pedido a la
 * vista. Cada acción llama a la operación de siempre del pedido (`apps/api/src/pedidos.ts`, la
 * misma de Despachos y de Sofi): el cajón no repite reglas ni recalcula el saldo.
 *
 * - Se abre desde cualquier pantalla de la tienda con `useOrderDrawer().open(id, acción?)`, que
 *   lo deja en la dirección (`?pedido=…&hacer=…`): «Atrás» lo cierra y al cerrarlo se vuelve a
 *   lo que había debajo (la lista de «Te toca», con la siguiente). Ir a otra pantalla lo cierra.
 * - En escritorio, dos columnas (`DetailSplit`): a la izquierda el pedido; a la derecha lo que
 *   toca, con su imagen grande y sus botones. En el celular, primero la acción y los botones
 *   fijos abajo (el pie del cajón).
 * - Una acción nueva se suma en `ORDER_ACTIONS` (`lib/tetoca.ts`), en `ActionPanel`
 *   (`acciones.tsx`) y, si es una corrección a mano, en `correctionsOf`.
 */

const KEYS = ["pedido", "hacer", "pago", "luego", "destino"] as const

export interface OrderDrawerSearch {
  pedido?: string
  hacer?: OrderAction
  pago?: string
  /** Lo que se vuelve a abrir al terminar (confirmar un pago desde «Entregado»). */
  luego?: OrderAction
  /**
   * Adónde se soltó la entrega en Despachos: «Pasar a…» ya lleno (`día~franja~repartidor`, lo que
   * no se dice queda como está; `parseDestination`).
   */
  destino?: string
  /** «Kevin no viene hoy»: el repartidor cuyo reparto propone gestorIA (`pedido/no-viene.tsx`). */
  noviene?: string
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
  const hacer = text(search.hacer)
  return {
    ...(text(search.pedido) ? { pedido: text(search.pedido) } : {}),
    ...(hacer && ORDER_ACTIONS.includes(hacer as OrderAction)
      ? { hacer: hacer as OrderAction }
      : {}),
    ...(text(search.pago) ? { pago: text(search.pago) } : {}),
    ...(ORDER_ACTIONS.includes(text(search.luego) as OrderAction)
      ? { luego: text(search.luego) as OrderAction }
      : {}),
    ...(text(search.destino) ? { destino: text(search.destino) } : {}),
    ...(text(search.noviene) ? { noviene: text(search.noviene) } : {}),
  }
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
  type Extra = Pick<OrderDrawerSearch, "pago" | "luego" | "destino">
  return {
    open: (orderId: string, action?: OrderAction, extra: Extra = {}) => {
      // Con uno ya abierto (otra tarjeta del día, soltar otra vez), se cambia en su lugar: «Cerrar»
      // no vuelve a los que se miraron antes.
      const already =
        typeof (router.state.location.search as Record<string, unknown>).pedido === "string"
      if (!already) openedHere = true
      go({ pedido: orderId, ...(action ? { hacer: action } : {}), ...extra }, already)
    },
    /** Otra acción del mismo pedido (del ⋯, «Deshacer» un pago): sin otro paso en el historial. */
    switchTo: (orderId: string, action: OrderAction | undefined, extra: Extra = {}) =>
      go({ pedido: orderId, ...(action ? { hacer: action } : {}), ...extra }, true),
    /** «Kevin no viene hoy»: cierra el cajón y abre lo que propone gestorIA, en su lugar. */
    noShow: (courierId: string) => {
      openedHere = false
      go({ noviene: courierId }, true)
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
export function useOrder(orderId: string) {
  const { store } = useStoreContext()
  return useQuery({
    queryKey: ORDER_KEY(store.id, orderId),
    queryFn: async () =>
      (await api<{ order: OrderDetail }>(`/api/tiendas/${store.id}/pedidos/${orderId}`)).order,
  })
}

/** El cajón de la tienda: lo monta el armazón una vez y se abre con la dirección. */
export function OrderDrawerHost() {
  const search = orderDrawerSearch(useSearch({ strict: false }) as Record<string, unknown>)
  // En la página de un pedido, «?hacer=…» basta: es el de la página.
  const { orderId: page } = useParams({ strict: false }) as { orderId?: string }
  const drawer = useOrderDrawer()
  const docked = useBeside()
  const orderId = search.pedido ?? (search.hacer ? page : undefined)
  if (!orderId) return null
  return (
    <OrderDrawer
      // El cajón decide al abrirse si va al lado o encima: si la pantalla lo pide después (al
      // cargar Despachos con un pedido abierto, o al pasar de la semana al día), se abre de nuevo.
      key={`${orderId}-${docked ? "lado" : "encima"}`}
      orderId={orderId}
      action={search.hacer}
      paymentId={search.pago}
      then={search.luego}
      destination={parseDestination(search.destino)}
      beside={docked}
      onClose={drawer.close}
    />
  )
}

/** Sale hoy (o ya debía salir) y todavía no salió: lo de hoy de su repartidor. */
function leavesToday(order: OrderDetail, today: string): boolean {
  if (!NOT_SHIPPED.includes(order.state)) return false
  return order.deliverOn === null ? order.state === "por_salir" : order.deliverOn <= today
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
  const going = order.state === "por_salir" || order.state === "en_camino"
  const pickup = order.deliveryType === "OnSitePickup"
  const parcel = order.deliveryType === "ParcelService"
  const deliveries = can("entregas")
  const exchange = order.exchangeOf !== null
  add("cambiar", "Cambiar el pedido", notShipped && !exchange && can("ventas.atender"))
  add("pasar", "Pasar a…", notShipped && deliveries)
  add(
    "repartidor",
    order.courierName ? "Cambiar repartidor" : "Elegir repartidor",
    going && !pickup && !parcel && deliveries,
  )
  add("empacar", "Empacar", order.state === "por_salir" && !order.packedAt && deliveries)
  add(
    "salio",
    parcel ? `Anotar el N.º de ${order.agency ?? "la agencia"}` : "Salió",
    order.state === "por_salir" && !pickup && deliveries,
  )
  add("envio", "Agencia y N.º de envío", order.state === "en_camino" && parcel && deliveries)
  add(
    "entregado",
    order.balance.dueCents > 0 ? "Cobrar y entregar" : "Marcar entregado",
    going && deliveries,
  )
  add("no_entregado", "No se entregó", order.state === "en_camino" && deliveries)
  add("avisar", "Avisarle desde tu WhatsApp", going && deliveries)
  add("link", "Crear link de pago", order.state === "por_pagar" && order.linkConnected)
  add(
    "captura",
    order.payments.length > 0 ? "Anotar otro pago" : "Anotar una captura",
    order.state !== "anulado" &&
      order.state !== "entregado" &&
      order.balance.dueCents > 0 &&
      can("ventas.atender"),
  )
  // Un pedido con dinero devuelto ya no se anula; uno con un pago, solo quien confirma pagos.
  add(
    "anular",
    "Anular…",
    !["entregado", "anulado"].includes(order.state) &&
      order.refunds.length === 0 &&
      (!order.moneyIn || can("pagos.confirmar")),
  )
  return out
}

/* ------------------------------------------------------------------------ el cajón */

interface DrawerContext {
  orderId: string
  /** Donde van los botones de la acción: el pie fijo (celular) o bajo la acción (escritorio). */
  buttons: HTMLElement | null
  /** Volver a lo que toca; null si la acción abierta ya es lo que toca. */
  back: (() => void) | null
  /** Pasar a otra acción del mismo pedido. */
  go: (action: OrderAction, extra?: Pick<OrderDrawerSearch, "pago" | "luego">) => void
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
    <div className="flex w-full flex-wrap gap-2 [&>button]:min-h-11 [&>button]:min-w-0 [&>button]:flex-1 sm:[&>button]:min-h-10">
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
                to: "/tiendas/$id/pedidos/$orderId",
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
  then,
  destination,
  beside = false,
  onClose,
}: {
  orderId: string
  action?: OrderAction
  paymentId?: string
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
  const first = useRef(`${asked ?? ""}-${paymentId ?? ""}`)
  const order = detail.data
  const m = (cents: number) => money(cents, store.currency)
  const task = order?.toDo ? taskOf(order.toDo, m, storeToday(store.timeZone)) : null
  const main = task?.action ?? undefined
  const action = asked ?? main
  const corrections = order ? correctionsOf(order, can) : []
  const context: DrawerContext = {
    orderId,
    buttons,
    back: action && action !== main ? () => drawer.switchTo(orderId, main) : null,
    go: (next, extra) => drawer.switchTo(orderId, next, extra),
    done: then ? () => drawer.switchTo(orderId, then) : onClose,
    switched: first.current !== `${asked ?? ""}-${paymentId ?? ""}`,
    setDirty,
  }
  const title = order ? `${order.customerName} · ${order.number}` : "Pedido"
  const description = order
    ? [
        order.deliveryZone ?? order.deliveryName,
        order.slot?.label,
        order.courierName ?? order.agency,
        `${STEP[order.step].label} · ${m(order.totalCents)}`,
      ]
        .filter(Boolean)
        .join(" · ")
    : undefined
  // Lo que le toca a quien mira se dice siempre, aunque se haya abierto otra acción (del ⋯). Al
  // soltar una entrega, lo que toca es pasarla a donde se soltó.
  const dropped = Boolean(destination) && action === "pasar"
  const person = Boolean(task) || dropped

  const aside = order ? (
    <>
      <TaskLine
        order={order}
        person={person}
        label={dropped || task ? "Te toca" : followText(order).label}
        text={
          dropped
            ? "Pasar esta entrega a donde la soltaste. Revísalo y confírmalo abajo."
            : task
              ? task.text
              : followText(order).text
        }
        corrections={corrections}
        onPick={(next) => drawer.switchTo(orderId, next)}
        onNoShow={
          can("entregas") && order.courierId && leavesToday(order, storeToday(store.timeZone))
            ? () => drawer.noShow(order.courierId as string)
            : undefined
        }
      />
      {action ? (
        <ActionPanel
          // Soltarla otra vez en otro lado vuelve a llenar «Pasar a…» con lo nuevo.
          key={`${action}-${paymentId ?? ""}-${action === "pasar" && destination ? JSON.stringify(destination) : ""}`}
          order={order}
          action={action}
          paymentId={paymentId}
          destination={action === "pasar" ? destination : undefined}
        />
      ) : null}
      {/* En escritorio, los botones van aquí, bajo la acción; en el celular, fijos al pie. */}
      {isMobile ? null : <div ref={setButtons} className="empty:hidden" />}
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
        {order ? (
          <DetailSplit aside={aside} asideLabel="Lo que toca">
            <OrderSide order={order} />
          </DetailSplit>
        ) : null}
      </Drawer.Provider>
    </DetailDrawer>
  )
}

/** El pedido, a la izquierda del cajón: los pasos, el carrito, el saldo, la entrega y la clienta. */
function OrderSide({ order }: { order: OrderDetail }) {
  const { store } = useStoreContext()
  const drawer = useInDrawer()
  return (
    <>
      <Steps order={order} compact />
      <Cart order={order} />
      {order.state !== "anulado" ? (
        <Balance order={order} onUndo={(pago) => drawer.go("deshacer", { pago })} />
      ) : null}
      <Delivery order={order} />
      <Customer order={order} />
      <Origin order={order} />
      <Button
        variant="outline"
        className="min-h-11 self-start sm:min-h-10"
        render={
          <Link to="/tiendas/$id/pedidos/$orderId" params={{ id: store.id, orderId: order.id }} />
        }
      >
        Ver la página del pedido
      </Button>
    </>
  )
}
