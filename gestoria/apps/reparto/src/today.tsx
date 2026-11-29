import { TripBanner } from "./trip"
import { AndroidTools } from "./android-tools"
import { Badge, Button, buttonVariants, cn } from "@odentia/ui"
import { EmptyState, ErrorState, LoadingState, PersonAvatar } from "@odentia/ui-patterns"
import { useQuery } from "@tanstack/react-query"
import { Link, Navigate, useNavigate, useSearch } from "@tanstack/react-router"
import { Banknote, Check, CloudOff, MapPin, Package, Phone, Store, Undo2 } from "lucide-react"
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react"
import { AgencyScreen, DeliverScreen, type Done, LeaveScreen } from "./actions"
import { CashScreen } from "./cash"
import {
  type CourierCash,
  type CourierDay,
  type CourierOrder,
  getMe,
  getMoney,
  getToday,
  imageURL,
} from "./lib/api"
import { UNDO_MS } from "./lib/queue"
import {
  chargeText,
  clockText,
  dayTitle,
  firstName,
  groupsOf,
  headerText,
  isBack,
  isDone,
  isPaid,
  money,
  nextAfter,
  shortName,
  telURL,
  toPick,
  withPending,
} from "./lib/today"
import { MissedScreen, PickupScreen } from "./pickup"
import { useQueue } from "./queue"
import { ProductImage } from "./screen"

/**
 * «Hoy» de gestorIA Reparto (tablero 23 del lienzo principal; lienzo de Pedidos, tablero 08): lo de
 * todas sus tiendas, cada una con su nombre y su color, en el orden en que lo recoge, con un «Salí»
 * por tienda y un filtro arriba. La tarjeta de la lista no se expande nunca: el pedido y su botón,
 * que abre su pantalla completa. Al confirmar, vuelve aquí con el resumen, «Deshacer» y el siguiente
 * marcado «Sigue». Abajo, lo que cobró hoy.
 */

export interface HomeSearch {
  /** El filtro de arriba: una de sus tiendas. */
  store?: string
  /**
   * La pantalla abierta: «salir» (de una tienda), «entregar», «agencia», «recoger» o «noentrego»
   * (de un pedido).
   */
  action?: "leave" | "deliver" | "agency" | "pickup" | "not_delivered" | "cash"
  order?: string
  from?: string
}

export function homeSearch(search: Record<string, unknown>): HomeSearch {
  const text = (value: unknown) => (typeof value === "string" && value ? value : undefined)
  const action = text(search.action)
  return {
    store: text(search.store),
    action:
      action === "leave" ||
      action === "deliver" ||
      action === "agency" ||
      action === "pickup" ||
      action === "not_delivered" ||
      action === "cash"
        ? action
        : undefined,
    order: text(search.order),
    from: text(search.from),
  }
}

export function HomePage() {
  const search = useSearch({ strict: false }) as HomeSearch
  const navigate = useNavigate()
  const queue = useQueue()
  const [done, setDone] = useState<(Done & { at: number }) | null>(null)
  const me = useQuery({ queryKey: ["yo"], queryFn: getMe })
  const waitingStore = useRef(false)
  const today = useQuery({
    queryKey: ["hoy"],
    queryFn: getToday,
    // Mientras espera a la tienda o al link, mira seguido; si no, cada medio minuto.
    refetchInterval: () => (waitingStore.current ? 4000 : 30_000),
  })
  // «Mi plata hoy»: lo cuenta el servidor; se mira seguido mientras la pantalla está abierta.
  const cash = useQuery({
    queryKey: ["cash"],
    queryFn: getMoney,
    refetchInterval: search.action === "cash" ? 10_000 : 30_000,
  })
  const days = useMemo(
    () =>
      withPending(
        today.data?.days ?? [],
        queue.items.filter((item) => item.rejected === null),
      ),
    [today.data, queue.items],
  )
  const open = (next: Partial<HomeSearch>) =>
    void navigate({
      to: "/",
      search: { ...(search.store ? { store: search.store } : {}), ...next },
    })
  const close = () => open({})
  /** Lo marcado vuelve a la lista con su resumen. */
  const finish = (marked: Done) => {
    setDone({ ...marked, at: Date.now() })
    close()
  }

  const order =
    search.order && search.action && search.action !== "leave" && search.action !== "cash"
      ? days
          .flatMap((day) => day.orders.map((o) => ({ day, o })))
          .find((x) => x.o.id === search.order)
      : undefined
  waitingStore.current =
    Boolean(
      order &&
        search.action === "deliver" &&
        (order.o.waitingStore || order.o.link || order.o.pendingCents),
    ) || days.some((day) => day.orders.some((o) => o.waitingStore))

  if (me.data && me.data.profile === null)
    // La primera vez: su perfil (foto, nombre, moto con placa) antes de su lista.
    return <FirstTime />
  if (today.isPending || me.isPending) return <LoadingState message="Cargando tus entregas" />
  if (today.isError)
    return <ErrorState error={today.error} onRetry={() => void today.refetch()} className="m-4" />
  if (days.length === 0)
    return (
      <Frame name={me.data?.person.name ?? ""} photo={me.data?.profile?.photo ?? false} days={[]}>
        <EmptyState
          icon={Store}
          title="Todavía no repartes para ninguna tienda"
          description="Cuando una tienda te invite, abre el link que te manda por WhatsApp y toca «Aceptar». Sus entregas aparecen aquí."
        />
      </Frame>
    )

  const shown = search.store ? days.filter((day) => day.store.storeId === search.store) : days
  const next = done ? nextAfter(days, done.orderId) : null
  const leaveDay =
    search.action === "leave" ? days.find((d) => d.store.storeId === search.from) : null
  // La pantalla completa de la acción abierta, si hay una.
  const screen =
    search.action === "cash" ? (
      <CashScreen cash={cash.data?.stores ?? []} loading={cash.isPending} onBack={close} />
    ) : leaveDay ? (
      <LeaveScreen
        day={leaveDay}
        orders={groupsOf(leaveDay).toLeave}
        onBack={close}
        onDone={finish}
      />
    ) : order && search.action === "deliver" ? (
      <DeliverScreen
        key={order.o.id}
        day={order.day}
        order={order.o}
        waiting={order.o.waitingStore}
        onBack={close}
        onDone={finish}
        onMissed={() => open({ action: "not_delivered", order: order.o.id })}
      />
    ) : order && search.action === "pickup" ? (
      <PickupScreen
        key={order.o.id}
        day={order.day}
        order={order.o}
        onBack={close}
        onDone={finish}
        onMissed={() => open({ action: "not_delivered", order: order.o.id })}
      />
    ) : order && search.action === "not_delivered" ? (
      <MissedScreen
        key={order.o.id}
        day={order.day}
        order={order.o}
        onBack={close}
        onDone={finish}
      />
    ) : order && search.action === "agency" ? (
      <AgencyScreen
        key={order.o.id}
        day={order.day}
        order={order.o}
        onBack={close}
        onDone={finish}
      />
    ) : null

  return (
    <Frame
      name={me.data?.person.name ?? ""}
      photo={me.data?.profile?.photo ?? false}
      days={days}
      screen={screen}
    >
      {days.length > 1 ? (
        <nav
          aria-label="Tus tiendas"
          className="flex gap-2 overflow-x-auto border-b bg-card px-3 py-2"
        >
          <FilterChip
            active={!search.store}
            label={`Todas · ${days.reduce((total, d) => total + d.orders.length, 0)}`}
            onClick={() => void navigate({ to: "/", search: {} })}
          />
          {days.map((day) => (
            <FilterChip
              key={day.store.storeId}
              active={search.store === day.store.storeId}
              label={`${day.store.name} · ${day.orders.length}`}
              color={day.store.color}
              onClick={() => void navigate({ to: "/", search: { store: day.store.storeId } })}
            />
          ))}
        </nav>
      ) : null}
      {done ? (
        <DoneBanner
          done={done}
          onUndo={async () => {
            await queue.undo(done.keys)
            setDone(null)
          }}
        />
      ) : null}
      {queue.offline ? (
        <p
          role="status"
          className="flex items-center gap-2 border-b bg-warning-soft px-3 py-2 text-sm font-medium"
        >
          <CloudOff className="size-4 shrink-0" aria-hidden />
          Todavía no se envía: lo que marcaste está guardado y sale en cuanto haya señal.
        </p>
      ) : null}
      {queue.items
        .filter((item) => item.rejected !== null)
        .map((item) => (
          <div
            key={item.key}
            role="alert"
            className="flex items-start gap-2 border-b bg-danger-soft px-3 py-2 text-sm"
          >
            <span className="flex-1">
              <b className="block">No se pudo: {item.label}</b>
              {item.rejected}
            </span>
            <Button
              variant="outline"
              className="h-11 shrink-0"
              onClick={() => void queue.dismiss(item.key)}
            >
              Entendido
            </Button>
          </div>
        ))}
      <div className="flex flex-1 flex-col gap-5 overflow-y-auto p-3">
        {shown.map((day) => (
          <StoreDay
            key={day.store.storeId}
            day={day}
            next={next}
            onOpen={(action, id) =>
              open(action === "leave" ? { action, from: id } : { action, order: id })
            }
          />
        ))}
      </div>
      <MoneyBar
        stores={(cash.data?.stores ?? []).filter(
          (one) => !search.store || one.store.storeId === search.store,
        )}
        onOpen={() => open({ action: "cash" })}
      />
    </Frame>
  )
}

/** La cabecera de la app y su lugar: «Hoy · jueves 27», cuántas entregas, y su perfil. */
function Frame({
  name,
  photo,
  days,
  screen = null,
  children,
}: {
  name: string
  photo: boolean
  days: CourierDay[]
  /** La pantalla completa de una acción: lo de atrás queda inerte (ni el dedo ni el teclado). */
  screen?: ReactNode
  children: ReactNode
}) {
  const avatar = useQuery({
    queryKey: ["mi-foto"],
    queryFn: () => imageURL("/api/courier/profile/photo"),
    enabled: photo,
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
  })
  return (
    <div className="relative flex h-full flex-col bg-muted/40">
      <div className="flex min-h-0 flex-1 flex-col" inert={screen ? true : undefined}>
        <header className="flex items-center gap-2 border-b bg-card px-4 pt-[max(0.75rem,env(safe-area-inset-top))] pb-3">
          <span className="min-w-0 flex-1">
            <h1 className="text-[15px] font-bold">{days[0] ? dayTitle(days[0].today) : "Hoy"}</h1>
            <span className="text-xs text-muted-foreground">{headerText(name, days)}</span>
          </span>
          <Badge variant="secondary">gestorIA Reparto</Badge>
          <Link
            to="/profile"
            aria-label="Tu perfil y tus tiendas"
            className="flex size-11 items-center justify-center rounded-full"
          >
            <PersonAvatar name={name} src={avatar.data ?? null} className="size-9" decorative />
          </Link>
        </header>
        <AndroidTools />
        <TripBanner days={days} />
        {children}
      </div>
      {screen}
    </div>
  )
}

function FilterChip({
  active,
  label,
  color,
  onClick,
}: {
  active: boolean
  label: string
  color?: string | null
  onClick: () => void
}) {
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={onClick}
      className={cn(
        "flex min-h-11 shrink-0 items-center gap-2 rounded-full border px-3 text-sm whitespace-nowrap",
        active ? "border-primary bg-primary-soft font-semibold" : "bg-card",
      )}
    >
      {color !== undefined ? (
        <span
          className="size-2.5 rounded-full bg-primary"
          style={color ? { background: color } : undefined}
          aria-hidden
        />
      ) : null}
      {label}
    </button>
  )
}

/** El resumen de lo marcado, con «Deshacer» mientras no se envió. */
function DoneBanner({ done, onUndo }: { done: Done & { at: number }; onUndo: () => void }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const wait = done.at + UNDO_MS - Date.now()
    if (wait <= 0) return
    const timer = setTimeout(() => setNow(Date.now()), wait + 10)
    return () => clearTimeout(timer)
  }, [done.at])
  const undoable = now - done.at < UNDO_MS
  return (
    <div role="status" className="flex items-center gap-2 border-b bg-success-soft px-3 py-2">
      <Check className="size-5 shrink-0 text-success" aria-hidden />
      <span className="flex-1 text-[15px] font-medium">{done.text}</span>
      {undoable ? (
        <Button variant="outline" className="h-11 shrink-0" onClick={onUndo}>
          <Undo2 aria-hidden />
          Deshacer
        </Button>
      ) : null}
    </div>
  )
}

/** Lo de una tienda: su nombre y su color, «Salí con los N», la ruta y lo de la agencia. */
function StoreDay({
  day,
  next,
  onOpen,
}: {
  day: CourierDay
  next: string | null
  onOpen: (action: "leave" | "deliver" | "agency" | "pickup", id: string) => void
}) {
  const { toLeave, route, agency, packing } = groupsOf(day)
  const { currency } = day.store
  return (
    <section className="flex flex-col gap-2" aria-label={day.store.name}>
      <span className="flex items-center gap-2 text-sm font-semibold">
        <span
          className="size-3 rounded-full bg-primary"
          style={day.store.color ? { background: day.store.color } : undefined}
          aria-hidden
        />
        {day.store.name}
        <span className="font-normal text-muted-foreground">· {day.orders.length}</span>
        {day.shippedAt ? (
          <span className="ml-auto font-normal text-muted-foreground">
            Salió {clockText(day.shippedAt)}
          </span>
        ) : null}
      </span>
      {toLeave.length > 0 ? (
        <div className="flex flex-col gap-2 rounded-xl border bg-card p-3">
          <span className="text-[15px]">
            <b>Por salir: {toLeave.length}</b>
            <span className="block text-sm text-muted-foreground">
              {toLeave.map((o) => shortName(o.customerName)).join(" · ")}
            </span>
          </span>
          <Button className="h-11" onClick={() => onOpen("leave", day.store.storeId)}>
            Salí con {toLeave.length === 1 ? "el pedido" : `los ${toLeave.length}`}
          </Button>
        </div>
      ) : null}
      <ul className="flex flex-col gap-2">
        {route.map((order) => (
          <OrderCard
            key={order.id}
            order={order}
            storeId={day.store.storeId}
            currency={currency}
            next={next === order.id}
            onOpen={() => onOpen(toPick(order) ? "pickup" : "deliver", order.id)}
          />
        ))}
        {agency.map((order) => (
          <AgencyCard
            key={order.id}
            order={order}
            next={next === order.id}
            onOpen={() => onOpen("agency", order.id)}
          />
        ))}
        {packing > 0 ? (
          <li className="rounded-xl border border-dashed p-3 text-sm text-muted-foreground">
            {packing === 1 ? "1 más se está empacando" : `${packing} más se están empacando`} en la
            tienda.
          </li>
        ) : null}
        {day.orders.length === 0 ? (
          <li className="rounded-xl border border-dashed p-3 text-sm text-muted-foreground">
            Hoy no tienes entregas de {day.store.name}.
          </li>
        ) : null}
      </ul>
      {day.tomorrow > 0 ? (
        <p className="text-sm text-muted-foreground">
          Mañana: {day.tomorrow === 1 ? "1 entrega" : `${day.tomorrow} entregas`}.
        </p>
      ) : null}
    </section>
  )
}

/** La tarjeta de la lista: el pedido y su botón. No se expande nunca. */
function OrderCard({
  order,
  storeId,
  currency,
  next,
  onOpen,
}: {
  order: CourierOrder
  storeId: string
  currency: string
  next: boolean
  onOpen: () => void
}) {
  const done = isDone(order)
  const back = isBack(order)
  const pick = toPick(order)
  const ref = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (next) ref.current?.scrollIntoView({ block: "center", behavior: "smooth" })
  }, [next])
  const line = order.lines[0]
  return (
    <li
      ref={ref}
      data-order={order.id}
      className={cn(
        "flex scroll-mt-16 flex-col gap-2 rounded-xl border bg-card p-3",
        done && "opacity-60",
        next && "ring-2 ring-primary",
      )}
    >
      {next ? <span className="text-xs font-semibold text-primary">Sigue</span> : null}
      <span className="flex items-start gap-3">
        {line ? (
          <span className="flex shrink-0 flex-col items-center gap-1 text-xs">
            <ProductImage
              storeId={storeId}
              photoId={line.photoId}
              alt=""
              className="size-12 shrink-0"
            />
            {order.lines.length > 1 && <span>+{order.lines.length - 1} más</span>}
          </span>
        ) : null}
        <span className="min-w-0 flex-1">
          <b className="block text-[15px]">
            {order.number} · {shortName(order.customerName)}
          </b>
          <span className="flex items-start gap-1 text-sm text-muted-foreground">
            <MapPin className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            {order.address}
          </span>
        </span>
        {back ? (
          <Badge variant="destructive">Vuelve a la tienda</Badge>
        ) : done ? (
          <Badge variant="success">{order.pickup ? "Recogido" : "Entregado"}</Badge>
        ) : pick ? (
          <Badge variant="soft">Recoger</Badge>
        ) : null}
      </span>
      <span className="text-sm font-medium">
        {back
          ? order.step === "at_store"
            ? "Ya está en la tienda."
            : `No se entregó: ${order.missed?.reason.toLowerCase() ?? "vuelve a la tienda"}.`
          : done
            ? // Sin su hora, todavía está en la cola: se envía en un momento.
              order.doneAt
              ? `${order.pickup ? "Recogido" : "Entregado"} ${clockText(order.doneAt)}`
              : `${order.pickup ? "Recogido" : "Entregado"}: se envía a la tienda`
            : pick && order.pickup?.kind === "return"
              ? "No cobras nada: solo recoges."
              : pick
                ? `Lleva y recoge · ${chargeText(order, currency)}`
                : chargeText(order, currency)}
      </span>
      {done || back ? null : (
        <span className="flex gap-2">
          {order.phone ? (
            <a
              href={telURL(order.phone)}
              className={cn(buttonVariants({ variant: "outline" }), "h-11 w-12")}
              aria-label={`Llamar a ${firstName(order.customerName)}`}
            >
              <Phone aria-hidden />
            </a>
          ) : null}
          <Button className="h-11 flex-1" onClick={onOpen}>
            {pick
              ? "Recoger"
              : isPaid(order) && !order.waitingStore
                ? "Entregado"
                : "Cobrar y entregar"}
          </Button>
        </span>
      )}
    </li>
  )
}

/** Lo que sale por agencia: lo deja de camino, con su número y la foto del comprobante. */
function AgencyCard({
  order,
  next,
  onOpen,
}: {
  order: CourierOrder
  next: boolean
  onOpen: () => void
}) {
  const done = isDone(order)
  const agency = order.agency ?? "la agencia"
  return (
    <li
      data-order={order.id}
      className={cn(
        "flex scroll-mt-16 flex-col gap-2 rounded-xl border bg-card p-3",
        done && "opacity-60",
        next && "ring-2 ring-primary",
      )}
    >
      {next ? <span className="text-xs font-semibold text-primary">Sigue</span> : null}
      <span className="flex items-start gap-3">
        <Package className="mt-0.5 size-6 shrink-0 text-muted-foreground" aria-hidden />
        <span className="min-w-0 flex-1">
          <b className="block text-[15px]">
            {order.number} · {shortName(order.customerName)}
          </b>
          <span className="text-sm text-muted-foreground">
            {order.zone ? `Va a ${order.zone} por ${agency}` : `Por ${agency}`}
          </span>
        </span>
        <Badge variant={done ? "success" : "soft"}>{done ? "En la agencia" : "Agencia"}</Badge>
      </span>
      <span className="text-sm font-medium">
        {done
          ? `Lo dejaste${order.tracking ? `: N.º ${order.tracking}` : ""}.`
          : "Lo dejas en la agencia de camino. No cobra."}
      </span>
      {done ? null : (
        <Button className="h-11" onClick={onOpen}>
          Dejar en {agency}
        </Button>
      )}
    </li>
  )
}

/**
 * Abajo, lo que le falta entregar a la tienda (lo dice el servidor, el mismo efectivo que recibe
 * Caja); al tocarlo abre «Mi plata hoy». Sin efectivo cobrado ni por entregar, no ocupa lugar.
 */
function MoneyBar({ stores, onOpen }: { stores: CourierCash[]; onOpen: () => void }) {
  const active = stores.filter((one) => one.collectedCents + one.toHandOverCents > 0)
  if (active.length === 0) return null
  const currency = active[0]!.store.currency
  const same = active.every((one) => one.store.currency === currency)
  const owed = active.reduce((total, one) => total + one.toHandOverCents, 0)
  return (
    <button
      type="button"
      onClick={onOpen}
      className="flex min-h-14 items-center gap-3 border-t bg-card px-4 py-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))] text-left text-sm"
    >
      <Banknote className="size-5 shrink-0 text-muted-foreground" aria-hidden />
      <span className="flex-1">
        <b className="block text-[15px]">Mi plata hoy</b>
        <span className="text-muted-foreground">
          {same
            ? owed > 0
              ? `Te falta entregar ${money(owed, currency)}`
              : "Ya entregaste todo"
            : "Mira lo que cobraste"}
        </span>
      </span>
      <span className="text-sm font-medium text-primary">Ver</span>
    </button>
  )
}

/** La primera vez que entra: a su perfil. */
function FirstTime() {
  return <Navigate to="/profile" search={{ first: "1" }} replace />
}
