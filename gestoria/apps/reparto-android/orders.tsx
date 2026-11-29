import { File } from "expo-file-system"
import { ImageManipulator, SaveFormat } from "expo-image-manipulator"
import * as ImagePicker from "expo-image-picker"
import QRCode from "qrcode"
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react"
import { Image, Linking, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native"
import { SafeAreaView } from "react-native-safe-area-context"
import {
  type CourierCash,
  type CourierCashToday,
  type CourierDay,
  type CourierOrder,
  type CourierToday,
  type DoorMethod,
  dayTitle,
  MISSED_CHOICES,
  PICKUP_CONDITIONS,
  shortName,
} from "../api/src/courier-view"
import { currencySymbol, formatMoney, parseMoney } from "../api/src/money"
import { authHeaders, request } from "./client"
import { Action, Field, styles } from "./controls"
import { type NewAction, type Pending, UNDO_MS, useQueueView } from "./queue"
import { API } from "./update"

/**
 * «Hoy» de gestorIA Reparto (tablero 23 del lienzo principal; lienzo de Pedidos, tablero 08): lo de
 * todas sus tiendas, en el orden en que lo recoge. Cada acción abre su pantalla completa y deja lo
 * marcado en la cola (`queue.ts`), que lo envía a la MISMA operación de Despachos. La app no calcula
 * cobros, pasos ni reglas: los recibe hechos del servidor (ADR 0247).
 */

type Enqueue = (action: NewAction) => Promise<Pending>

/* ----------------------------------------------------------- cómo se ordena y se dice */

export const money = (cents: number, currency: string) => formatMoney(cents, currency)

/**
 * Lo marcado que todavía está en la cola ya se ve hecho en la lista (sin esperar al servidor):
 * salió, entregó, la captura espera a la tienda, la agencia lleva su número.
 */
export function withPending(
  days: CourierDay[],
  pending: Pick<Pending, "orderId" | "kind">[],
): CourierDay[] {
  const kinds = new Map<string, Set<string>>()
  for (const item of pending) {
    const set = kinds.get(item.orderId) ?? new Set<string>()
    set.add(item.kind)
    kinds.set(item.orderId, set)
  }
  if (kinds.size === 0) return days
  return days.map((day) => ({
    ...day,
    orders: day.orders.map((order): CourierOrder => {
      const marked = kinds.get(order.id)
      if (!marked) return order
      if (marked.has("delivered")) return { ...order, step: "delivered" }
      // Recogido: el recojo se ve hecho; en un cambio, lo que falta es entregar lo nuevo.
      if (marked.has("picked_up"))
        return {
          ...order,
          pickup: order.pickup ? { ...order.pickup, done: true } : order.pickup,
          step: order.pickup?.kind === "return" ? "picked_up" : order.step,
        }
      // No se entregó: ya no hay nada que hacer en la calle (vuelve a salir o vuelve a la tienda).
      if (marked.has("not_delivered"))
        return {
          ...order,
          step: "returning",
          missed: { reason: "Ya lo anotaste: se envía a la tienda", back: true },
        }
      if (marked.has("agency")) return { ...order, step: "on_the_way" }
      return {
        ...order,
        ...(marked.has("shipped") ? { step: "on_the_way" as const } : {}),
        ...(marked.has("proof") ? { waitingStore: true } : {}),
      }
    }),
  }))
}

export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name

/** Ya está pagado: no cobra nada (nada falta ni espera a una persona). */
export const isPaid = (order: CourierOrder) => order.dueCents === 0 && order.pendingCents === 0

/** Ya lo hizo: entregado, o dejado en la agencia con su número. */
export const isDone = (order: CourierOrder) =>
  order.step === "delivered" ||
  order.step === "picked_up" ||
  (order.trip === "agency" && order.step === "on_the_way")

/** No se entregó y vuelve a la tienda con él (o ya está en ella). */
export const isBack = (order: CourierOrder) =>
  order.step === "returning" || order.step === "at_store"

/** Lo que recoge todavía (un cambio o una devolución): su botón es «Recoger». */
export const toPick = (order: CourierOrder) => Boolean(order.pickup && !order.pickup.done)

export interface DayGroups {
  /** Empacado y por salir: «Salí con los 2». */
  toLeave: CourierOrder[]
  /** En la calle o ya entregado, en el orden de la ruta. */
  route: CourierOrder[]
  /** Por agencia. */
  agency: CourierOrder[]
  /** Lo que todavía se empaca en la tienda. */
  packing: number
}

export function groupsOf(day: CourierDay): DayGroups {
  const own = day.orders.filter((o) => o.trip === "route")
  return {
    toLeave: own.filter((o) => o.step === "to_ship"),
    route: own.filter(
      (o) =>
        o.step === "on_the_way" ||
        o.step === "delivered" ||
        o.step === "to_pick_up" ||
        o.step === "picked_up" ||
        isBack(o),
    ),
    agency: day.orders.filter(
      (o) => o.trip === "agency" && (o.step === "to_ship" || o.step === "preparing" || isDone(o)),
    ),
    packing: own.filter((o) => o.step === "preparing").length,
  }
}

/** Lo que le toca todavía, en el orden en que lo recoge: la ruta y lo de la agencia. */
export function pendingOf(day: CourierDay): CourierOrder[] {
  const { route, agency } = groupsOf(day)
  return [...route, ...agency].filter((o) => !isDone(o) && !isBack(o))
}

/**
 * El siguiente de la ruta después del que acaba de atender, marcado «Sigue»; si era el último,
 * el primero que falta.
 */
export function nextAfter(days: CourierDay[], doneId: string | null): string | null {
  const order = days.flatMap((day) => {
    const { route, agency } = groupsOf(day)
    return [...route, ...agency]
  })
  const pending = new Set(days.flatMap(pendingOf).map((o) => o.id))
  const from = doneId ? order.findIndex((o) => o.id === doneId) : -1
  return (
    order.slice(from + 1).find((o) => pending.has(o.id))?.id ??
    order.find((o) => pending.has(o.id))?.id ??
    null
  )
}

/** «Cobra S/ 152», «Pagado: no cobra», o que espera a la tienda. */
export function chargeText(order: CourierOrder, currency: string): string {
  if (order.waitingStore) return "Espera que la tienda confirme el Yape"
  if (isPaid(order)) return "Pagado: no cobra"
  const charge = `Cobra ${money(order.doorCents || order.pendingCents, currency)}`
  return order.changeCents
    ? `${charge} · lleva vuelto de ${money(order.changeCents, currency)}`
    : charge
}

/** El mapa de la dirección (Google Maps). Solo la dirección. */
export function mapURL(order: Pick<CourierOrder, "address">): string {
  return `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(order.address)}`
}

/** El celular para llamar: solo los dígitos y su «+». */
export function telURL(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`
}

/** «3:10 p. m.», en la hora del celular. */
export function clockText(iso: string): string {
  return new Intl.DateTimeFormat("es-PE", { hour: "numeric", minute: "2-digit" }).format(
    new Date(iso),
  )
}

const amountText = (cents: number, currency: string) =>
  money(cents, currency).replace(currencySymbol(currency), "").trim()

/* ---------------------------------------------------------------------------- «Hoy» */

type Open =
  | { action: "leave"; storeId: string }
  | { action: "deliver" | "agency" | "pickup" | "not_delivered"; orderId: string }
  | { action: "cash" }

/** Lo que vuelve a la lista: el resumen de lo marcado y lo que se puede deshacer. */
interface Done {
  text: string
  keys: string[]
  /** El pedido que se acaba de atender: el siguiente de la ruta va marcado «Sigue». */
  orderId: string | null
}

/** Espera a la tienda (su Yape) o, con la pantalla de cobro abierta, al pago del link. */
function isWatching(days: CourierDay[], open: Open | null): boolean {
  const orders = days.flatMap((day) => day.orders)
  if (orders.some((order) => order.waitingStore)) return true
  if (open?.action !== "deliver") return false
  const order = orders.find((o) => o.id === open.orderId)
  return Boolean(order && (order.link || order.pendingCents))
}

/** Mientras espera a la tienda o al link, mira seguido; al llegar otra lista, vale esa. */
function useFresh(days: CourierDay[], open: Open | null): CourierDay[] {
  const [fresh, setFresh] = useState<{ base: CourierDay[]; days: CourierDay[] } | null>(null)
  const current = fresh?.base === days ? fresh.days : days
  const base = useRef(days)
  base.current = days
  const watching = isWatching(current, open)
  useEffect(() => {
    if (!watching) return
    let alive = true
    const every = setInterval(() => {
      const asked = base.current
      void request<CourierToday>("/api/courier/today")
        .then((today) => alive && setFresh({ base: asked, days: today.days }))
        // Sin señal sigue lo que ya se ve.
        .catch(() => undefined)
    }, 4000)
    return () => {
      alive = false
      clearInterval(every)
    }
  }, [watching])
  return current
}

/** «Mi plata hoy»: las cifras las cuenta el servidor; se mira seguido con la pantalla abierta. */
function useCash(open: boolean, queued: number) {
  const [cash, setCash] = useState<CourierCash[] | null>(null)
  const [failed, setFailed] = useState(false)
  const [again, setAgain] = useState(0)
  useEffect(() => {
    let alive = true
    const load = () =>
      request<CourierCashToday>("/api/courier/money")
        .then((result) => {
          if (!alive) return
          setCash(result.stores)
          setFailed(false)
        })
        .catch(() => alive && setFailed(true))
    void load()
    const every = setInterval(() => void load(), open ? 10_000 : 30_000)
    return () => {
      alive = false
      clearInterval(every)
    }
    // `queued` cambia al marcar y al enviar: las cifras se piden otra vez.
  }, [open, queued, again])
  return { cash, failed, retry: () => setAgain((n) => n + 1) }
}

/**
 * Va dentro del desplazamiento de la app. `days` es lo que mandó el servidor: lo marcado y sin
 * enviar, «Deshacer» y lo rechazado salen aquí de la cola abierta con `useQueue`.
 */
export function Orders({
  days: given,
  enqueue,
  photoHeaders,
}: {
  days: CourierDay[]
  enqueue: Enqueue
  photoHeaders?: Record<string, string>
}) {
  const queue = useQueueView()
  const [open, setOpen] = useState<Open | null>(null)
  const [filter, setFilter] = useState<string | null>(null)
  const [done, setDone] = useState<Done | null>(null)
  const fresh = useFresh(given, open)
  const waiting = useMemo(() => queue.pending.filter((i) => i.rejected === null), [queue.pending])
  const days = useMemo(() => withPending(fresh, waiting), [fresh, waiting])
  const cash = useCash(open?.action === "cash", queue.pending.length)

  const close = () => setOpen(null)
  /** Lo marcado vuelve a la lista con su resumen. */
  const finish = (marked: Done) => {
    setDone(marked)
    close()
  }

  const shown = days.filter((day) => !filter || day.store.storeId === filter)
  const visible = shown.length > 0 ? shown : days
  const next = done ? nextAfter(days, done.orderId) : null
  const total = days.reduce((sum, day) => sum + day.orders.length, 0)
  const rejected = queue.pending.filter((item) => item.rejected !== null)
  // Lo que todavía se puede deshacer de lo que acaba de marcar.
  const undoable = waiting.filter(
    (item) => done?.keys.includes(item.key) && Date.now() - item.at < UNDO_MS,
  )

  return (
    <View style={local.list}>
      {days[0] ? (
        <View>
          <Text accessibilityRole="header" style={styles.heading}>
            {dayTitle(days[0].today)}
          </Text>
          <Text style={local.muted}>{total === 1 ? "1 entrega" : `${total} entregas`}</Text>
        </View>
      ) : (
        <View style={styles.card}>
          <Text style={styles.heading}>Todavía no repartes para ninguna tienda</Text>
          <Text style={styles.body}>
            Muestra tu código de «Mi QR» a quien administra la tienda. Sus entregas aparecen
            aquí.
          </Text>
        </View>
      )}
      {days.length > 1 ? (
        <ScrollView horizontal accessibilityLabel="Tus tiendas" contentContainerStyle={local.row}>
          <Chip label={`Todas · ${total}`} active={!filter} onPress={() => setFilter(null)} />
          {days.map((day) => (
            <Chip
              key={day.store.storeId}
              label={`${day.store.name} · ${day.orders.length}`}
              color={day.store.color}
              active={filter === day.store.storeId}
              onPress={() => setFilter(day.store.storeId)}
            />
          ))}
        </ScrollView>
      ) : null}
      {done ? (
        <DoneBanner
          key={done.keys.join()}
          text={done.text}
          until={Math.max(0, ...undoable.map((item) => item.at + UNDO_MS))}
          onUndo={async () => {
            await queue.undo(done.keys)
            setDone(null)
          }}
        />
      ) : null}
      {waiting.some((item) => item.tries > 0) ? (
        <Text accessibilityLiveRegion="polite" style={local.warning}>
          Todavía no se envía: lo que marcaste está guardado y sale en cuanto haya señal.
        </Text>
      ) : null}
      {rejected.map((item) => (
        <View key={item.key} accessibilityRole="alert" style={local.danger}>
          <Text style={local.strong}>No se pudo: {item.label}</Text>
          <Text style={styles.body}>{item.rejected}</Text>
          <Action label="Entendido" secondary onPress={() => queue.undo([item.key])} />
        </View>
      ))}
      {visible.map((day) => (
        <StoreDay
          key={day.store.storeId}
          day={day}
          next={next}
          photoHeaders={photoHeaders}
          onOpen={setOpen}
        />
      ))}
      <MoneyBar
        stores={(cash.cash ?? []).filter((one) => !filter || one.store.storeId === filter)}
        onOpen={() => setOpen({ action: "cash" })}
      />
      <ActionScreen
        open={open}
        days={days}
        enqueue={enqueue}
        photoHeaders={photoHeaders}
        cash={cash}
        onOpen={setOpen}
        onBack={close}
        onDone={finish}
      />
    </View>
  )
}

/** La pantalla completa de la acción abierta, si hay una y su pedido sigue en la lista. */
function ActionScreen({
  open,
  days,
  enqueue,
  photoHeaders,
  cash,
  onOpen,
  onBack,
  onDone,
}: {
  open: Open | null
  days: CourierDay[]
  enqueue: Enqueue
  photoHeaders?: Record<string, string>
  cash: ReturnType<typeof useCash>
  onOpen: (open: Open) => void
  onBack: () => void
  onDone: (done: Done) => void
}) {
  if (!open) return null
  if (open.action === "cash") return <CashScreen {...cash} onBack={onBack} />
  if (open.action === "leave") {
    const day = days.find((d) => d.store.storeId === open.storeId)
    if (!day) return null
    return (
      <LeaveScreen
        day={day}
        enqueue={enqueue}
        photoHeaders={photoHeaders}
        onBack={onBack}
        onDone={onDone}
      />
    )
  }
  const day = days.find((d) => d.orders.some((o) => o.id === open.orderId))
  const order = day?.orders.find((o) => o.id === open.orderId)
  if (!day || !order) return null
  const props = { day, order, enqueue, photoHeaders, onBack, onDone }
  const missed = () => onOpen({ action: "not_delivered", orderId: order.id })
  const key = `${open.action}-${order.id}`
  if (open.action === "deliver") return <DeliverScreen key={key} {...props} onMissed={missed} />
  if (open.action === "pickup") return <PickupScreen key={key} {...props} onMissed={missed} />
  if (open.action === "agency") return <AgencyScreen key={key} {...props} />
  return <MissedScreen key={key} {...props} />
}

/** El resumen de lo marcado, con «Deshacer» mientras no se envió. */
function DoneBanner({
  text,
  until,
  onUndo,
}: {
  text: string
  until: number
  onUndo: () => Promise<void>
}) {
  const [, setNow] = useState(0)
  useEffect(() => {
    const wait = until - Date.now()
    if (wait <= 0) return
    const timer = setTimeout(() => setNow(until), wait + 10)
    return () => clearTimeout(timer)
  }, [until])
  return (
    <View accessibilityLiveRegion="polite" style={local.success}>
      <Text style={local.strong}>{text}</Text>
      {Date.now() < until ? <Action label="Deshacer" secondary onPress={onUndo} /> : null}
    </View>
  )
}

/** Lo de una tienda: su nombre y su color, «Salí con los N», la ruta y lo de la agencia. */
function StoreDay({
  day,
  next,
  photoHeaders,
  onOpen,
}: {
  day: CourierDay
  next: string | null
  photoHeaders?: Record<string, string>
  onOpen: (open: Open) => void
}) {
  const { toLeave, route, agency, packing } = groupsOf(day)
  return (
    <View style={local.list}>
      <StoreName day={day} extra={` · ${day.orders.length}`} />
      {day.shippedAt ? <Text style={local.muted}>Salió {clockText(day.shippedAt)}</Text> : null}
      {toLeave.length > 0 ? (
        <View style={styles.card}>
          <Text style={local.strong}>Por salir: {toLeave.length}</Text>
          <Text style={local.muted}>
            {toLeave.map((o) => shortName(o.customerName)).join(" · ")}
          </Text>
          <Action
            label={`Salí con ${toLeave.length === 1 ? "el pedido" : `los ${toLeave.length}`}`}
            onPress={() => onOpen({ action: "leave", storeId: day.store.storeId })}
          />
        </View>
      ) : null}
      {route.map((order) => (
        <OrderCard
          key={order.id}
          order={order}
          day={day}
          next={next === order.id}
          photoHeaders={photoHeaders}
          onOpen={() =>
            onOpen({ action: toPick(order) ? "pickup" : "deliver", orderId: order.id })
          }
        />
      ))}
      {agency.map((order) => (
        <AgencyCard
          key={order.id}
          order={order}
          next={next === order.id}
          onOpen={() => onOpen({ action: "agency", orderId: order.id })}
        />
      ))}
      {packing > 0 ? (
        <Text style={local.note}>
          {packing === 1 ? "1 más se está empacando" : `${packing} más se están empacando`} en la
          tienda.
        </Text>
      ) : null}
      {day.orders.length === 0 ? (
        <Text style={local.note}>Hoy no tienes entregas de {day.store.name}.</Text>
      ) : null}
      {day.tomorrow > 0 ? (
        <Text style={local.muted}>
          Mañana: {day.tomorrow === 1 ? "1 entrega" : `${day.tomorrow} entregas`}.
        </Text>
      ) : null}
    </View>
  )
}

function StoreName({ day, extra = "" }: { day: Pick<CourierDay, "store">; extra?: string }) {
  return (
    <View style={local.row}>
      <View style={[local.dot, day.store.color ? { backgroundColor: day.store.color } : null]} />
      <Text accessibilityRole="header" style={local.strong}>
        {day.store.name}
        {extra}
      </Text>
    </View>
  )
}

/** La tarjeta de la lista: el pedido y su botón. No se expande nunca. */
function OrderCard({
  order,
  day,
  next,
  photoHeaders,
  onOpen,
}: {
  order: CourierOrder
  day: CourierDay
  next: boolean
  photoHeaders?: Record<string, string>
  onOpen: () => void
}) {
  const done = isDone(order)
  const back = isBack(order)
  const pick = toPick(order)
  const { currency, storeId } = day.store
  const line = order.lines[0]
  const doneWord = order.pickup ? "Recogido" : "Entregado"
  let state: string
  if (back)
    state =
      order.step === "at_store"
        ? "Ya está en la tienda."
        : `No se entregó: ${order.missed?.reason.toLowerCase() ?? "vuelve a la tienda"}.`
  // Sin su hora, todavía está en la cola: se envía en un momento.
  else if (done)
    state = order.doneAt
      ? `${doneWord} ${clockText(order.doneAt)}`
      : `${doneWord}: se envía a la tienda`
  else if (pick && order.pickup?.kind === "return") state = "No cobras nada: solo recoges."
  else if (pick) state = `Lleva y recoge · ${chargeText(order, currency)}`
  else state = chargeText(order, currency)
  const badge = back ? "Vuelve a la tienda" : done ? doneWord : pick ? "Recoger" : null
  return (
    <View style={[styles.card, next && local.next, (done || back) && local.dimmed]}>
      {next ? <Text style={local.nextText}>Sigue</Text> : null}
      <View style={local.line}>
        {line ? (
          <View>
            <ProductImage
              storeId={storeId}
              photoId={line.photoId}
              label={line.name}
              headers={photoHeaders}
              size={52}
            />
            {order.lines.length > 1 ? (
              <Text style={local.muted}>+{order.lines.length - 1} más</Text>
            ) : null}
          </View>
        ) : null}
        <View style={local.grow}>
          <Text style={local.strong}>
            {order.number} · {shortName(order.customerName)}
          </Text>
          <Text style={local.muted}>{order.address}</Text>
          {badge ? <Text style={local.badge}>{badge}</Text> : null}
        </View>
      </View>
      <Text style={styles.body}>{state}</Text>
      {done || back ? null : (
        <>
          {order.phone ? (
            <Action
              label={`Llamar a ${firstName(order.customerName)}`}
              secondary
              onPress={() => Linking.openURL(telURL(order.phone ?? ""))}
            />
          ) : null}
          <Action
            label={
              pick
                ? "Recoger"
                : isPaid(order) && !order.waitingStore
                  ? "Entregado"
                  : "Cobrar y entregar"
            }
            onPress={onOpen}
          />
        </>
      )}
    </View>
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
    <View style={[styles.card, next && local.next, done && local.dimmed]}>
      {next ? <Text style={local.nextText}>Sigue</Text> : null}
      <Text style={local.strong}>
        {order.number} · {shortName(order.customerName)}
      </Text>
      <Text style={local.muted}>
        {order.zone ? `Va a ${order.zone} por ${agency}` : `Por ${agency}`}
      </Text>
      <Text style={local.badge}>{done ? "En la agencia" : "Agencia"}</Text>
      <Text style={styles.body}>
        {done
          ? `Lo dejaste${order.tracking ? `: N.º ${order.tracking}` : ""}.`
          : "Lo dejas en la agencia de camino. No cobra."}
      </Text>
      {done ? null : <Action label={`Dejar en ${agency}`} onPress={onOpen} />}
    </View>
  )
}

/** Lo que le falta entregar a la tienda. Sin efectivo cobrado ni por entregar, no ocupa lugar. */
function MoneyBar({ stores, onOpen }: { stores: CourierCash[]; onOpen: () => void }) {
  const active = stores.filter((one) => one.collectedCents + one.toHandOverCents > 0)
  const first = active[0]
  if (!first) return null
  const { currency } = first.store
  const same = active.every((one) => one.store.currency === currency)
  const owed = active.reduce((total, one) => total + one.toHandOverCents, 0)
  return (
    <View style={styles.card}>
      <Text style={local.strong}>Mi plata hoy</Text>
      <Text style={styles.body}>
        {same
          ? owed > 0
            ? `Te falta entregar ${money(owed, currency)}`
            : "Ya entregaste todo"
          : "Mira lo que cobraste"}
      </Text>
      <Action label="Ver mi plata" secondary onPress={onOpen} />
    </View>
  )
}

/* ------------------------------------------------------------ las piezas de una acción */

/**
 * Cada acción en su pantalla completa: arriba «Volver», la clienta con «Llamar» y «Abrir el mapa»;
 * en el medio lo que cobra y entrega; abajo, fijo, el botón que confirma. «Atrás» de Android vuelve.
 */
function Screen({
  order,
  title,
  onBack,
  footer,
  children,
}: {
  order?: CourierOrder
  title: string
  onBack: () => void
  footer: ReactNode
  children: ReactNode
}) {
  return (
    <Modal visible animationType="slide" onRequestClose={onBack}>
      <SafeAreaView style={local.screen}>
        <ScrollView contentContainerStyle={styles.page} keyboardShouldPersistTaps="handled">
          <Action label="Volver" secondary onPress={onBack} />
          <Text accessibilityRole="header" style={styles.title}>
            {title}
          </Text>
          {order ? <CustomerBar order={order} /> : null}
          {children}
        </ScrollView>
        <View style={local.footer}>{footer}</View>
      </SafeAreaView>
    </Modal>
  )
}

function CustomerBar({ order }: { order: CourierOrder }) {
  return (
    <View style={styles.card}>
      <Text style={styles.heading}>{order.customerName}</Text>
      <Text style={styles.body}>
        {order.number} · {order.address}
      </Text>
      {order.notes ? <Text style={local.muted}>{order.notes}</Text> : null}
      {order.phone ? (
        <Action label="Llamar" secondary onPress={() => Linking.openURL(telURL(order.phone ?? ""))} />
      ) : null}
      {order.trip === "route" && order.address ? (
        <Action label="Abrir el mapa" secondary onPress={() => Linking.openURL(mapURL(order))} />
      ) : null}
    </View>
  )
}

/** El botón de abajo: se activa solo cuando está todo; si falta algo, lo dice. */
function Confirm({
  label,
  missing,
  onConfirm,
}: {
  label: string
  missing?: string | null
  onConfirm: () => void | Promise<void>
}) {
  return (
    <>
      {missing ? <Text style={local.missing}>{missing}</Text> : null}
      <Action key={label} label={label} disabled={Boolean(missing)} onPress={onConfirm} />
    </>
  )
}

function Chip({
  label,
  active,
  color,
  onPress,
}: {
  label: string
  active: boolean
  color?: string | null
  onPress: () => void
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected: active }}
      onPress={onPress}
      style={[local.choice, active && local.chosen]}
    >
      {color ? <View style={[local.dot, { backgroundColor: color }]} /> : null}
      <Text style={styles.body}>{label}</Text>
    </Pressable>
  )
}

/** Elegir una de pocas opciones, a un dedo. */
export function Choices<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string
  value: T | null
  options: readonly { value: T; label: string }[]
  onChange: (value: T) => void
}) {
  return (
    <View accessibilityRole="radiogroup" accessibilityLabel={label} style={local.choices}>
      <Text style={styles.fieldLabel}>{label}</Text>
      {options.map((option) => (
        <Pressable
          key={option.value}
          accessibilityRole="radio"
          accessibilityState={{ checked: value === option.value }}
          onPress={() => onChange(option.value)}
          style={[local.choice, value === option.value && local.chosen]}
        >
          <Text style={styles.body}>
            {value === option.value ? "● " : "○ "}
            {option.label}
          </Text>
        </Pressable>
      ))}
    </View>
  )
}

/** La foto de un producto (pide sesión). Si el permiso venció, se pide otro una vez. */
function ProductImage({
  storeId,
  photoId,
  label,
  headers: given,
  size,
}: {
  storeId: string
  photoId: string | null
  label: string
  headers?: Record<string, string>
  size: number
}) {
  const [renewed, setRenewed] = useState<Record<string, string> | null>(null)
  const [failed, setFailed] = useState(false)
  const headers = renewed ?? given
  const frame = { width: size, height: size }
  useEffect(() => {
    if (headers) return
    let alive = true
    void authHeaders()
      .then((found) => alive && setRenewed(found))
      .catch(() => alive && setFailed(true))
    return () => {
      alive = false
    }
  }, [headers])
  if (!photoId || failed || !headers)
    return (
      <View style={[local.noPhoto, frame]}>
        <Text style={local.muted}>Sin foto</Text>
      </View>
    )
  return (
    <Image
      key={renewed ? "renewed" : "first"}
      accessibilityLabel={label}
      source={{ uri: `${API}/api/courier/stores/${storeId}/photos/${photoId}`, headers }}
      style={[local.photo, frame]}
      onError={() => {
        if (renewed) return setFailed(true)
        void authHeaders(true)
          .then(setRenewed)
          .catch(() => setFailed(true))
      }}
    />
  )
}

/** Lo que entrega, recoge o deja, con su foto y su talla. */
function Products({
  title,
  storeId,
  lines,
  photoHeaders,
}: {
  title: string
  storeId: string
  lines: CourierOrder["lines"]
  photoHeaders?: Record<string, string>
}) {
  if (lines.length === 0) return null
  return (
    <View style={local.choices}>
      <Text style={styles.fieldLabel}>{title}</Text>
      {lines.map((line, index) => (
        // Las líneas del pedido no cambian de orden.
        <View key={index} style={[styles.card, local.line]}>
          <ProductImage
            storeId={storeId}
            photoId={line.photoId}
            label={`${line.name} · ${line.variant}`}
            headers={photoHeaders}
            size={80}
          />
          <View style={local.grow}>
            <Text style={local.strong}>{line.name}</Text>
            <Text style={styles.body}>
              {[
                line.variant === "Única" ? "" : line.variant,
                `${line.quantity} ${line.quantity === 1 ? "unidad" : "unidades"}`,
              ]
                .filter(Boolean)
                .join(" · ")}
            </Text>
          </View>
        </View>
      ))}
    </View>
  )
}

/** El lado más largo: se lee bien un voucher o un número de envío. */
const MAX_SIDE = 1600
/** Lo más que pesa: por debajo de lo que acepta el servidor para la foto de un pago. */
export const MAX_BYTES = 1_300_000

/**
 * La foto se achica en el celular antes de guardarla en la cola: entra en lo que acepta el servidor,
 * pesa poco con poca señal y, al volver a armarse, sale sin los datos de la cámara.
 */
export async function shrinkPhoto(uri: string, width: number, height: number): Promise<string> {
  const work = ImageManipulator.manipulate(uri)
  if (Math.max(width, height) > MAX_SIDE)
    work.resize(width >= height ? { width: MAX_SIDE } : { height: MAX_SIDE })
  const image = await work.renderAsync()
  for (const compress of [0.82, 0.7, 0.55, 0.4]) {
    const saved = await image.saveAsync({ compress, format: SaveFormat.JPEG })
    if (new File(saved.uri).size <= MAX_BYTES) return saved.uri
  }
  throw new Error("La foto pesa demasiado. Tómala otra vez, un poco más lejos.")
}

/** La foto que hay que tomar: con la cámara o de la galería, y «Volver a tomar». */
function PhotoTaker({
  what,
  photo,
  onPhoto,
}: {
  what: string
  photo: string | null
  onPhoto: (uri: string) => void
}) {
  const [problem, setProblem] = useState("")
  /** La cámara y la galería no se abren a la vez. */
  const busy = useRef(false)
  async function take(from: "camera" | "gallery") {
    if (busy.current) return
    busy.current = true
    setProblem("")
    try {
      if (from === "camera") {
        const permission = await ImagePicker.requestCameraPermissionsAsync()
        if (!permission.granted) {
          setProblem(
            permission.canAskAgain
              ? "Puedes elegir una foto de tu galería."
              : "La cámara está apagada para Reparto. Actívala en los ajustes o elige una foto de tu galería.",
          )
          return
        }
      }
      const open =
        from === "camera" ? ImagePicker.launchCameraAsync : ImagePicker.launchImageLibraryAsync
      const result = await open({ mediaTypes: ["images"], quality: 1 })
      const asset = result.canceled ? null : result.assets[0]
      if (asset) onPhoto(await shrinkPhoto(asset.uri, asset.width, asset.height))
    } catch {
      setProblem("No pudimos abrir la foto. Tómala otra vez.")
    } finally {
      busy.current = false
    }
  }
  return (
    <View style={local.choices}>
      {photo ? (
        <Image
          accessibilityLabel={`La foto ${what}`}
          source={{ uri: photo }}
          resizeMode="contain"
          style={local.preview}
        />
      ) : null}
      <Action
        label={photo ? "Volver a tomar la foto" : `Tomar la foto ${what}`}
        secondary={Boolean(photo)}
        onPress={() => take("camera")}
      />
      <Action label="Elegir de la galería" secondary onPress={() => take("gallery")} />
      {problem ? (
        <>
          <Text accessibilityRole="alert" style={styles.error}>
            {problem}
          </Text>
          <Action label="Abrir ajustes" secondary onPress={() => Linking.openSettings()} />
        </>
      ) : null}
    </View>
  )
}

/** El código del link de pago, para que la clienta lo escanee con su celular. */
function LinkCode({ link, name }: { link: string; name: string }) {
  const rows = useMemo(() => qrRows(link), [link])
  const cell = Math.max(2, Math.floor(240 / rows.size))
  return (
    <View style={[styles.card, local.center]}>
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={`El código del link de pago de ${name}`}
        style={{ backgroundColor: "white", padding: cell * 2 }}
      >
        {rows.runs.map((runs, y) => (
          <View key={y} style={{ flexDirection: "row", height: cell }}>
            {runs.map((run, x) => (
              <View
                key={x}
                style={{ width: run.length * cell, backgroundColor: run.dark ? "black" : "white" }}
              />
            ))}
          </View>
        ))}
      </View>
      <Text style={local.muted}>
        El código del mismo link de {name}. Cuando pague, se confirma solo y se activa «Entregado».
      </Text>
    </View>
  )
}

/** El código como filas de tramos del mismo color (pocas piezas que dibujar). */
export function qrRows(text: string) {
  const { size, data } = QRCode.create(text, { errorCorrectionLevel: "M" }).modules
  const runs = Array.from({ length: size }, (_, y) => {
    const row: { dark: boolean; length: number }[] = []
    for (let x = 0; x < size; x++) {
      const dark = Boolean(data[y * size + x])
      const last = row.at(-1)
      if (last && last.dark === dark) last.length++
      else row.push({ dark, length: 1 })
    }
    return row
  })
  return { size, runs }
}

interface ScreenProps {
  day: CourierDay
  order: CourierOrder
  enqueue: Enqueue
  photoHeaders?: Record<string, string>
  onBack: () => void
  onDone: (done: Done) => void
}

/* ------------------------------------------------------------------------- «Salí» */

function LeaveScreen({
  day,
  enqueue,
  photoHeaders,
  onBack,
  onDone,
}: Omit<ScreenProps, "order">) {
  const orders = groupsOf(day).toLeave
  const n = orders.length
  const { currency } = day.store
  /** Al marcar el primero la lista cambia: el botón no se ofrece otra vez. */
  const marking = useRef(false)
  return (
    <Screen
      title={`Salir · ${day.store.name}`}
      onBack={onBack}
      footer={
        <Action
          label={`Salí con ${n === 1 ? "este pedido" : `los ${n}`}`}
          disabled={n === 0}
          onPress={async () => {
            if (marking.current) return
            marking.current = true
            try {
              const keys: string[] = []
              for (const order of orders) {
                const item = await enqueue({
                  kind: "shipped",
                  storeId: day.store.storeId,
                  orderId: order.id,
                  label: `Salió con el pedido de ${firstName(order.customerName)}`,
                })
                keys.push(item.key)
              }
              onDone({
                text: `Listo: saliste con ${n === 1 ? "1 pedido" : `los ${n}`}.`,
                keys,
                orderId: null,
              })
            } finally {
              marking.current = false
            }
          }}
        />
      }
    >
      <Text style={styles.body}>
        Revisa que llevas {n === 1 ? "este paquete" : `estos ${n} paquetes`}, en el orden de la ruta.
      </Text>
      {day.sencilloCents > 0 ? (
        <View style={local.warningBox}>
          <Text style={local.strong}>
            Sal con {money(day.sencilloCents, currency)} de sencillo
          </Text>
          {orders
            .filter((order) => order.changeCents)
            .map((order) => (
              <Text key={order.id} style={styles.body}>
                {firstName(order.customerName)} paga con{" "}
                {money(order.paysWithCents ?? 0, currency)} · vuelto{" "}
                {money(order.changeCents ?? 0, currency)}
              </Text>
            ))}
        </View>
      ) : null}
      {orders.map((order, index) => (
        <View key={order.id} style={styles.card}>
          <Text style={local.strong}>
            {index + 1}. {order.number} · {shortName(order.customerName)}
          </Text>
          <Text style={local.muted}>
            {[order.zone, order.slot].filter(Boolean).join(" · ") || order.address}
          </Text>
          <Products
            title="Productos"
            storeId={day.store.storeId}
            lines={order.lines}
            photoHeaders={photoHeaders}
          />
          <Text style={styles.body}>{chargeText(order, currency)}</Text>
        </View>
      ))}
    </Screen>
  )
}

/* ------------------------------------------------------------- «Cobrar y entregar» */

export type Way = "link" | "cash" | "pos" | "yape"

/** Las formas de cobrar en la puerta, en su orden (decisión 33): primero el link. */
export function waysOf(order: CourierOrder, methods: DoorMethod[]) {
  const ways: { value: Way; label: string; detail: string; method?: DoorMethod }[] = []
  if (order.link)
    ways.push({
      value: "link",
      label: "Con su link: Yape o tarjeta",
      detail: "Escanea el código. Se confirma solo.",
    })
  const cash = methods.find((m) => m.kind === "cash")
  if (cash)
    ways.push({
      value: "cash",
      label: "Efectivo",
      detail: "Lo confirmas tú al recibirlo.",
      method: cash,
    })
  const pos = methods.find((m) => m.kind === "pos")
  if (pos)
    ways.push({
      value: "pos",
      label: "Tarjeta, con el POS",
      detail: "Tomas la foto del voucher aprobado.",
      method: pos,
    })
  const transfer = methods.find((m) => m.kind === "yape" || m.kind === "plin")
  if (transfer)
    ways.push({
      value: "yape",
      label: "Yape o Plin a la tienda",
      detail: "Tomas la foto de su captura. La confirma la tienda.",
      method: transfer,
    })
  return ways
}

function DeliverScreen({
  day,
  order,
  enqueue,
  photoHeaders,
  onBack,
  onDone,
  onMissed,
}: ScreenProps & { onMissed: () => void }) {
  const { currency, storeId } = day.store
  const name = firstName(order.customerName)
  const paid = isPaid(order)
  /** Hay una captura suya en la cola o esperando a la tienda. */
  const waiting = order.waitingStore
  const ways = waysOf(order, day.methods)
  // Si Sofi ya supo con cuánto paga en efectivo, parte de ahí: lo cambia si en la puerta es otro.
  const said = order.paysWithCents
  const [way, setWay] = useState<Way | null>(
    said && ways.some((w) => w.value === "cash") ? "cash" : null,
  )
  const [given, setGiven] = useState(said ? amountText(said, currency) : "")
  const [photo, setPhoto] = useState<string | null>(null)
  // Lo que cobra en la puerta lo dice el servidor (`doorCentsOf`), no esta pantalla.
  const due = order.doorCents
  const chosen = ways.find((w) => w.value === way)
  const method = chosen?.method
  const received = parseMoney(given, currency) ?? 0
  const deliver = async (
    payments: { methodId: string; amountCents: number }[],
    how: string,
    voucher: string | null = null,
  ) => {
    const item = await enqueue({
      kind: "delivered",
      storeId,
      orderId: order.id,
      data: { payments },
      photo: voucher,
      label: `Entregó el pedido de ${name}`,
    })
    onDone({
      text: `Listo: entregaste el pedido de ${name}${how ? ` · ${how}` : ""}.`,
      keys: [item.key],
      orderId: order.id,
    })
  }

  let footer: ReactNode
  if (paid && !waiting)
    footer = (
      <Confirm
        label="Entregado"
        onConfirm={() =>
          deliver([], order.confirmedCents ? `${money(order.confirmedCents, currency)} pagado` : "")
        }
      />
    )
  else if (waiting || order.pendingCents > 0)
    footer = (
      <Confirm
        label="Entregado"
        missing="Espera que la tienda confirme el Yape."
        onConfirm={() => undefined}
      />
    )
  else if (way === "cash" && method)
    footer = (
      <Confirm
        label={`Recibí ${money(due, currency)} · Entregado`}
        missing={received < due ? `Escribe cuánto te dio: al menos ${money(due, currency)}.` : null}
        onConfirm={() =>
          deliver(
            [{ methodId: method.id, amountCents: due }],
            `${money(due, currency)} en efectivo`,
          )
        }
      />
    )
  else if (way === "pos" && method)
    footer = (
      <Confirm
        label="Voucher aprobado · Entregado"
        missing={photo ? null : "Toma la foto del voucher aprobado."}
        onConfirm={() =>
          deliver(
            [{ methodId: method.id, amountCents: due }],
            `${money(due, currency)} con el POS`,
            photo,
          )
        }
      />
    )
  else if (way === "yape" && method)
    footer = (
      <Confirm
        label="Mandar la captura a la tienda"
        missing={photo ? null : "Toma la foto de su captura."}
        onConfirm={async () => {
          const item = await enqueue({
            kind: "proof",
            storeId,
            orderId: order.id,
            data: { methodId: method.id, amountCents: due },
            photo,
            label: `Mandó la captura de ${name}`,
          })
          onDone({
            text: `Listo: mandaste la captura de ${name}. Cuando la tienda la confirme, se activa «Entregado».`,
            keys: [item.key],
            orderId: order.id,
          })
        }}
      />
    )
  else
    footer = (
      <Confirm
        label="Entregado"
        missing={way === "link" ? "Espera que pague con el código." : "Elige cómo pagó."}
        onConfirm={() => undefined}
      />
    )

  return (
    <Screen
      order={order}
      title={paid ? "Entregar" : "Cobrar y entregar"}
      onBack={onBack}
      footer={footer}
    >
      <View style={local.center}>
        <Text style={local.muted}>{paid ? "Ya está pagado" : "Cobra"}</Text>
        <Text style={local.amount}>
          {money(paid ? order.confirmedCents : due || order.pendingCents, currency)}
        </Text>
        {order.confirmedCents > 0 && !paid ? (
          <Text style={local.muted}>Ya pagó {money(order.confirmedCents, currency)} antes</Text>
        ) : null}
      </View>
      <Products title="Entregas" storeId={storeId} lines={order.lines} photoHeaders={photoHeaders} />
      {paid && !waiting ? (
        <Text style={local.success}>Pago confirmado</Text>
      ) : waiting || order.pendingCents > 0 ? (
        <View style={local.warningBox}>
          <Text style={local.strong}>Esperando a la tienda</Text>
          <Text style={styles.body}>
            La tienda está revisando el Yape en su app. Cuando lo confirme, se activa «Entregado».
          </Text>
        </View>
      ) : (
        <View style={local.choices}>
          {ways.length === 0 ? (
            <Text style={local.note}>
              La tienda no tiene una forma de cobrar en la puerta. Llama a la tienda antes de
              entregar.
            </Text>
          ) : (
            <Choices
              label="¿Cómo pagó?"
              value={way}
              options={ways}
              onChange={(value) => {
                setWay(value)
                setPhoto(null)
              }}
            />
          )}
          {chosen ? <Text style={local.muted}>{chosen.detail}</Text> : null}
          {way === "cash" ? (
            <View style={styles.card}>
              <Field
                label={`¿Cuánto te dio? (${currencySymbol(currency)})`}
                keyboardType="decimal-pad"
                autoComplete="off"
                value={given}
                onChangeText={setGiven}
                placeholder={amountText(due, currency)}
              />
              {said ? (
                <Text style={local.muted}>
                  {name} dijo que paga con {money(said, currency)}.
                </Text>
              ) : null}
              {received > due ? (
                <Text accessibilityLiveRegion="polite" style={styles.heading}>
                  Dale de vuelto {money(received - due, currency)}
                </Text>
              ) : received === due && due > 0 ? (
                <Text style={styles.body}>Justo: no hay vuelto.</Text>
              ) : null}
            </View>
          ) : null}
          {way === "link" && order.link ? <LinkCode link={order.link} name={name} /> : null}
          {way === "pos" || way === "yape" ? (
            <PhotoTaker
              what={way === "pos" ? "del voucher" : "de su captura"}
              photo={photo}
              onPhoto={setPhoto}
            />
          ) : null}
        </View>
      )}
      <Action label="No se entregó" secondary onPress={onMissed} />
    </Screen>
  )
}

/* ------------------------------------------------------------- «Dejar en la agencia» */

/** Qué falta para dejarlo en la agencia; null si está todo. */
export function agencyMissing(tracking: string, photo: string | null): string | null {
  const short = tracking.length < 5
  if (short && !photo) return "Escribe el N.º de envío y toma la foto del comprobante."
  if (short) return "Escribe el N.º de envío."
  return photo ? null : "Toma la foto del comprobante."
}

function AgencyScreen({ day, order, enqueue, photoHeaders, onBack, onDone }: ScreenProps) {
  const agency = order.agency ?? "la agencia"
  const [number, setNumber] = useState("")
  const [photo, setPhoto] = useState<string | null>(null)
  const clean = number.replace(/\s+/g, "")
  const destination = order.zone ?? order.address
  const name = firstName(order.customerName)
  return (
    <Screen
      title={`Dejar en ${agency}`}
      onBack={onBack}
      footer={
        <Confirm
          label={`Lo dejé en ${agency}`}
          missing={agencyMissing(clean, photo)}
          onConfirm={async () => {
            const item = await enqueue({
              kind: "agency",
              storeId: day.store.storeId,
              orderId: order.id,
              data: { tracking: clean },
              photo,
              label: `Dejó en ${agency} el pedido de ${name}`,
            })
            onDone({
              text: `Listo: dejaste el pedido de ${name} en ${agency}, N.º ${clean}.`,
              keys: [item.key],
              orderId: order.id,
            })
          }}
        />
      }
    >
      <Text style={styles.heading}>{order.customerName}</Text>
      <Text style={styles.body}>
        {order.number}
        {destination ? ` · va a ${destination}` : ""}. Lo recoge ella en {agency}.
      </Text>
      <Text style={local.success}>No cobras nada{isPaid(order) ? ": ya está pagado" : ""}</Text>
      <Products
        title="Llevas a la agencia"
        storeId={day.store.storeId}
        lines={order.lines}
        photoHeaders={photoHeaders}
      />
      <View style={styles.card}>
        <Field
          label={`N.º de envío de ${agency}`}
          // Hay agencias con letras: el teclado no las quita.
          autoCapitalize="characters"
          autoComplete="off"
          autoCorrect={false}
          value={number}
          onChangeText={setNumber}
        />
        <Text style={local.muted}>Está en el comprobante que te dan.</Text>
      </View>
      <Text style={styles.fieldLabel}>La foto del comprobante</Text>
      <PhotoTaker what="del comprobante" photo={photo} onPhoto={setPhoto} />
    </Screen>
  )
}

/* ------------------------------------------------------------------------ «Recoger» */

function PickupScreen({
  day,
  order,
  enqueue,
  photoHeaders,
  onBack,
  onDone,
  onMissed,
}: ScreenProps & { onMissed: () => void }) {
  const { storeId } = day.store
  const pickup = order.pickup
  const name = firstName(order.customerName)
  const [photo, setPhoto] = useState<string | null>(null)
  const [condition, setCondition] = useState<(typeof PICKUP_CONDITIONS)[number]["value"] | null>(
    null,
  )
  if (!pickup) return null
  const missing =
    !photo && !condition
      ? "Toma la foto y elige cómo está."
      : !photo
        ? "Toma la foto de cómo está."
        : !condition
          ? "Elige cómo está."
          : null
  return (
    <Screen
      order={order}
      title="Recoger"
      onBack={onBack}
      footer={
        <Confirm
          label="Recogí"
          missing={missing}
          onConfirm={async () => {
            const item = await enqueue({
              kind: "picked_up",
              storeId,
              orderId: order.id,
              data: { condition },
              photo,
              label: `Recogió lo de ${name}`,
            })
            onDone({
              text: `Listo: recogiste lo de ${name}. La tienda lo revisa.`,
              keys: [item.key],
              orderId: order.id,
            })
          }}
        />
      }
    >
      <Text style={local.success}>No cobras nada</Text>
      {pickup.said ? (
        <View style={styles.card}>
          <Text style={local.strong}>Lo que dijo {name}</Text>
          <Text style={styles.body}>{pickup.said}</Text>
        </View>
      ) : null}
      <Products
        title="Recoges"
        storeId={storeId}
        lines={pickup.back}
        photoHeaders={photoHeaders}
      />
      {pickup.kind === "exchange" ? (
        <Products
          title="Dejas"
          storeId={storeId}
          lines={order.lines}
          photoHeaders={photoHeaders}
        />
      ) : null}
      <Text style={styles.fieldLabel}>La foto de cómo está</Text>
      <PhotoTaker what="de cómo está" photo={photo} onPhoto={setPhoto} />
      <Choices
        label="¿Cómo está?"
        value={condition}
        options={PICKUP_CONDITIONS}
        onChange={setCondition}
      />
      <Action label="No se entregó" secondary onPress={onMissed} />
    </Screen>
  )
}

/* ------------------------------------------------------------------ «No se entregó» */

/** Los motivos de Despachos: «No pagó» solo si había algo que cobrar en la puerta. */
export const missedChoices = (order: CourierOrder) =>
  MISSED_CHOICES.filter((choice) => choice.value !== "no_pago" || order.doorCents > 0)

function MissedScreen({ day, order, enqueue, photoHeaders, onBack, onDone }: ScreenProps) {
  const { currency, storeId } = day.store
  const name = firstName(order.customerName)
  const [motive, setMotive] = useState<(typeof MISSED_CHOICES)[number]["value"] | null>(null)
  const [note, setNote] = useState("")
  const away = motive === "no_estaba"
  const trip = order.failedTrip
  return (
    <Screen
      order={order}
      title="No se entregó"
      onBack={onBack}
      footer={
        <Confirm
          label="No se entregó"
          missing={motive ? null : "Elige qué pasó."}
          onConfirm={async () => {
            const text = note.trim()
            const item = await enqueue({
              kind: "not_delivered",
              storeId,
              orderId: order.id,
              data: { motive, ...(text ? { note: text } : {}) },
              label: `No entregó el pedido de ${name}`,
            })
            onDone({
              text: away
                ? `Listo: ${name} no estaba. Vuelve a salir mañana.`
                : `Listo: el pedido de ${name} vuelve a la tienda contigo.`,
              keys: [item.key],
              orderId: order.id,
            })
          }}
        />
      }
    >
      <Products
        title="Lo que llevas"
        storeId={storeId}
        lines={order.lines}
        photoHeaders={photoHeaders}
      />
      <Choices
        label="¿Qué pasó?"
        value={motive}
        options={missedChoices(order)}
        onChange={setMotive}
      />
      {motive ? (
        <View style={styles.card}>
          <Text style={local.strong}>Qué pasa</Text>
          <Text style={styles.body}>
            {away
              ? `Vuelve contigo y sale mañana. Sofi le avisa a ${name}.`
              : `Lo traes de vuelta a la tienda. Sofi le pregunta a ${name} si lo quiere otro día.`}
          </Text>
          {trip ? (
            <Text style={styles.body}>
              {trip.cents > 0
                ? `El viaje (${money(trip.cents, currency)}) se suma a lo que ${name} paga, como dice la regla de la tienda.`
                : "El viaje lo asume la tienda."}
            </Text>
          ) : null}
        </View>
      ) : null}
      <View style={styles.card}>
        <Field
          label={away ? "Nota (opcional)" : `Lo que dijo ${name} (opcional)`}
          autoComplete="off"
          maxLength={300}
          value={note}
          onChangeText={setNote}
        />
        <Text style={local.muted}>Queda en la historia del pedido.</Text>
      </View>
    </Screen>
  )
}

/* ------------------------------------------------------------------- «Mi plata hoy» */

/** El efectivo cobrado, lo que falta entregar y lo ya recibido. Las cifras son del servidor. */
function CashScreen({
  cash,
  failed,
  retry,
  onBack,
}: ReturnType<typeof useCash> & { onBack: () => void }) {
  const all = cash ?? []
  // Con varias tiendas, la que hoy no tiene nada no ocupa lugar.
  const busy = all.filter(
    (one) => one.collected.length > 0 || one.toHandOverCents > 0 || one.handovers.length > 0,
  )
  const shown = busy.length > 0 ? busy : all.slice(0, 1)
  return (
    <Screen title="Mi plata hoy" onBack={onBack} footer={<Action label="Listo" onPress={onBack} />}>
      {!cash && !failed ? <Text style={styles.body}>Contando tu plata…</Text> : null}
      {failed ? (
        <View style={local.warningBox}>
          <Text accessibilityRole="alert" style={styles.body}>
            {cash
              ? "Sin conexión: estas cifras pueden estar atrasadas."
              : "No pudimos contar tu plata. Revisa tu conexión."}
          </Text>
          <Action label="Volver a intentar" secondary onPress={retry} />
        </View>
      ) : null}
      {cash && cash.length === 0 ? (
        <Text style={local.note}>Todavía no repartes para ninguna tienda.</Text>
      ) : null}
      {shown.map((one) => (
        <StoreCash key={one.store.storeId} cash={one} named={all.length > 1} />
      ))}
    </Screen>
  )
}

function StoreCash({ cash, named }: { cash: CourierCash; named: boolean }) {
  const { currency } = cash.store
  const empty = cash.collected.length === 0 && cash.toHandOverCents === 0
  return (
    <View style={local.list}>
      {named ? <StoreName day={cash} /> : null}
      <View style={[styles.card, local.center]}>
        <Text style={local.muted}>Te falta entregar a la tienda</Text>
        <Text style={local.amount}>{money(cash.toHandOverCents, currency)}</Text>
        {cash.toHandOverCents === 0 && !empty ? (
          <Text style={styles.body}>Ya entregaste todo</Text>
        ) : null}
        {cash.earlierCents > 0 ? (
          <Text style={local.muted}>
            Incluye {money(cash.earlierCents, currency)} de otros días.
          </Text>
        ) : null}
      </View>
      <Text style={local.strong}>
        Cobraste en efectivo hoy: {money(cash.collectedCents, currency)}
      </Text>
      {cash.collected.length === 0 ? (
        <Text style={local.note}>Hoy todavía no cobraste en efectivo.</Text>
      ) : (
        cash.collected.map((one) => (
          <View key={`${one.orderId}-${one.at}`} style={styles.card}>
            <Text style={local.strong}>
              {one.number} · {firstName(one.customerName)} · {money(one.cents, currency)}
            </Text>
            <Text style={local.muted}>
              {clockText(one.at)} ·{" "}
              {one.received ? "Ya lo recibió la tienda" : "Falta entregar a la tienda"}
            </Text>
          </View>
        ))
      )}
      <Text style={local.strong}>Ya entregaste hoy: {money(cash.receivedCents, currency)}</Text>
      {cash.handovers.length === 0 ? (
        <Text style={local.note}>La tienda todavía no te ha recibido nada hoy.</Text>
      ) : (
        cash.handovers.map((one) => (
          <View key={one.id} style={styles.card}>
            <Text style={local.strong}>
              La tienda recibió · {clockText(one.at)} · {money(one.receivedCents, currency)}
            </Text>
            {one.differenceCents !== 0 ? (
              <Text style={local.muted}>
                Eran {money(one.expectedCents, currency)}:{" "}
                {one.differenceCents < 0
                  ? `faltaron ${money(-one.differenceCents, currency)}`
                  : `sobraron ${money(one.differenceCents, currency)}`}
                , anotado en Caja.
              </Text>
            ) : null}
          </View>
        ))
      )}
      {cash.posCents + cash.walletCents > 0 ? (
        <Text style={local.note}>
          Con POS cobraste {money(cash.posCents, currency)} y con Yape o Plin{" "}
          {money(cash.walletCents, currency)}: eso va directo a la cuenta de la tienda, no lo
          entregas.
        </Text>
      ) : null}
    </View>
  )
}

const box = { borderRadius: 12, padding: 12, gap: 8 }
const local = StyleSheet.create({
  list: { gap: 12 },
  choices: { gap: 8 },
  row: { flexDirection: "row", alignItems: "center", gap: 8 },
  line: { flexDirection: "row", alignItems: "flex-start", gap: 12 },
  grow: { flex: 1 },
  center: { alignItems: "center" },
  screen: { flex: 1, backgroundColor: "#f8f6f3" },
  footer: { backgroundColor: "white", borderTopWidth: 1, borderColor: "#ded9d5", padding: 12 },
  dot: { width: 12, height: 12, borderRadius: 6, backgroundColor: "#a63e10" },
  strong: { fontSize: 16, fontWeight: "700", color: "#261e19" },
  muted: { fontSize: 14, color: "#655b54" },
  badge: { fontSize: 14, fontWeight: "700", color: "#8a340d" },
  amount: { fontSize: 44, fontWeight: "700", color: "#261e19" },
  missing: { fontSize: 14, color: "#655b54", textAlign: "center", marginBottom: 6 },
  next: { borderWidth: 2, borderColor: "#a63e10" },
  nextText: { fontSize: 13, fontWeight: "700", color: "#a63e10" },
  dimmed: { opacity: 0.7 },
  note: { ...box, borderWidth: 1, borderStyle: "dashed", borderColor: "#ded9d5", color: "#433c37" },
  warning: { ...box, backgroundColor: "#fdf0cf", color: "#3d2f06", fontSize: 15 },
  warningBox: { ...box, backgroundColor: "#fdf0cf" },
  success: { ...box, backgroundColor: "#e1f2e4", color: "#14532d", fontSize: 16 },
  danger: { ...box, backgroundColor: "#fbe3e0" },
  choice: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    minHeight: 48,
    paddingHorizontal: 14,
    borderWidth: 1,
    borderColor: "#978d84",
    borderRadius: 12,
    backgroundColor: "white",
  },
  chosen: { borderWidth: 2, borderColor: "#a63e10", backgroundColor: "#f9ebe3" },
  photo: { borderRadius: 8 },
  noPhoto: { borderRadius: 8, backgroundColor: "#eeeae6", alignItems: "center", justifyContent: "center" },
  preview: { width: "100%", height: 260, borderRadius: 12 },
})
