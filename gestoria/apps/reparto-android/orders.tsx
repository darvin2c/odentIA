import { File } from "expo-file-system"
import * as Haptics from "expo-haptics"
import { ImageManipulator, SaveFormat } from "expo-image-manipulator"
import * as ImagePicker from "expo-image-picker"
import { Fragment, type ReactNode, type RefObject, useEffect, useMemo, useRef, useState } from "react"
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Image,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Modal,
  Pressable,
  RefreshControl,
  ScrollView,
  View,
} from "react-native"
import { SafeAreaProvider, useSafeAreaInsets } from "react-native-safe-area-context"
import {
  type CourierDay,
  type CourierOrder,
  type CourierToday,
  dayTitle,
  PICKUP_CONDITIONS,
  shortName,
} from "../api/src/courier-view"
import { currencySymbol, parseMoney } from "../api/src/money"
import { authHeaders, request } from "./client"
import {
  Action,
  Amount,
  Bar,
  Card,
  Chip,
  Choices,
  Field,
  Label,
  Missing,
  Note,
  Segments,
  Sheet,
  StoreTag,
  T,
} from "./controls"
import {
  actionOf,
  agencyMissing,
  amountText,
  cashInHand,
  changeText,
  chargeText,
  doneText,
  doneTitle,
  firstName,
  idleBandText,
  isPaid,
  isSaved,
  isWaiting,
  leaveLabel,
  leaveNote,
  lineText,
  mapURL,
  missedChoices,
  money,
  nextAfter,
  pausedText,
  proofNotConfirmed,
  qrRows,
  quickAmounts,
  quickWithSaid,
  sharingText,
  stopLine,
  type StoreSection,
  streetLabel,
  telURL,
  toPick,
  todayPlan,
  unmarkedText,
  type Way,
  waysOf,
  withPending,
} from "./day"
import type { Reason, Trip } from "./device"
import { Icon, type IconName } from "./icons"
import { type NewAction, type Pending, UNDO_MS, useQueueView } from "./queue"
import { BAND, BRAND, INK, mono, ORANGE, useTheme } from "./theme"
import { API } from "./update"

/**
 * «Hoy» de gestorIA Reparto (lienzo «Reparto: la interfaz nueva», tableros 06 a 09): arriba la
 * franja con sus paradas y quién lo ve; abajo, fija, la parada de ahora con «Llamar», «Abrir el
 * mapa» y su acción; encima lo demás, por tienda. Cada acción abre su pantalla completa y deja lo
 * marcado en la cola (`queue.ts`), que lo envía a la MISMA operación de Despachos. La app no
 * calcula cobros, pasos ni reglas: los recibe hechos del servidor (ADR 0247).
 */

type Enqueue = (action: NewAction) => Promise<Pending>

type Open =
  | { action: "leave"; storeId: string }
  | { action: "deliver" | "agency" | "pickup" | "not_delivered"; orderId: string }

/** Lo que vuelve a la lista: el resumen de lo marcado y lo que se puede deshacer. */
interface Done {
  text: string
  keys: string[]
  /** El pedido que se acaba de atender: «Ahora» sube el siguiente. */
  orderId: string | null
  /** El que se queda en «Ahora» (una captura que espera a la tienda). */
  keep?: string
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

const confirmed = () =>
  void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined)

/* ---------------------------------------------------------------- la cabecera de tinta */

export function Logo({ dark }: { dark?: boolean }) {
  return (
    <T
      accessibilityLabel="gestorIA 24"
      size={15}
      color={dark ? INK : "#ffffff"}
      style={mono()}
      maxFontSizeMultiplier={1.2}
    >
      gestorIA<T size={15} color={ORANGE} style={mono()}>[</T>24<T size={15} color={ORANGE} style={mono()}>]</T>
    </T>
  )
}

/** La cabecera de tinta de las pestañas: logo, el día y quién es. */
export function InkTop({
  right,
  initials,
  title,
  children,
}: {
  right?: string
  initials?: string
  /**
   * El título grande en blanco de los estados de «Hoy» (vacío, cargando, sin tiendas, sin señal):
   * la cabecera crece (`.hero`, tablero 06) y lo demás va debajo del título.
   */
  title?: string
  children?: ReactNode
}) {
  const insets = useSafeAreaInsets()
  const hero = Boolean(title)
  return (
    <View
      style={{
        backgroundColor: INK,
        paddingTop: insets.top + 6,
        paddingHorizontal: hero ? 20 : 16,
        paddingBottom: hero ? 20 : 14,
        gap: hero ? 13 : 10,
        borderBottomLeftRadius: hero ? 30 : 24,
        borderBottomRightRadius: hero ? 30 : 24,
      }}
    >
      <Bar onInk />
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
        <Logo />
        <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexShrink: 1 }}>
          {right ? (
            <T size={13} weight={700} color="#a9a9b2" style={{ letterSpacing: 0.6, textTransform: "uppercase", flexShrink: 1 }} numberOfLines={1}>
              {right}
            </T>
          ) : null}
          {initials ? (
            <View
              accessible={false}
              style={{
                width: hero ? 40 : 48,
                height: hero ? 40 : 48,
                borderRadius: 24,
                backgroundColor: "#26262a",
                borderWidth: 2,
                borderColor: ORANGE,
                alignItems: "center",
                justifyContent: "center",
              }}
            >
              <T size={13} weight={700} color="#ffffff" maxFontSizeMultiplier={1}>
                {initials}
              </T>
            </View>
          ) : null}
        </View>
      </View>
      {title ? (
        <T
          accessibilityRole="header"
          size={34}
          weight={700}
          color="#ffffff"
          maxFontSizeMultiplier={1.3}
          style={{ lineHeight: 36, letterSpacing: -1.2 }}
        >
          {title}
        </T>
      ) : null}
      {children}
    </View>
  )
}

/** La franja de arriba: cuántas paradas, quién lo ve y «Pausar» (o lo que toque). */
function TripBand({
  trip,
  stops,
  toLeave,
  outdated,
  onPause,
  onUpdate,
}: {
  trip: Trip
  stops: number
  /** Lo que todavía espera «Salí»: sin eso, no hay nada que compartir. */
  toLeave: number
  outdated: boolean
  onPause: () => void
  onUpdate: () => Promise<void>
}) {
  /** Lo que salió mal al tocar «Actualizar» o «Activar»: se dice, no se traga. */
  const [failed, setFailed] = useState("")
  let tone: keyof typeof BAND = "off"
  let text: string
  let button: { label: string; onPress: () => void | Promise<void> } | null = null
  if (outdated) {
    tone = "paused"
    text = "Tu app es antigua y ya no comparte tu ubicación."
    button = { label: "Actualizar", onPress: onUpdate }
  } else if (!trip.names) {
    text = idleBandText(toLeave)
  } else if (trip.mode === "on" && trip.offline) {
    // Sin señal no se ve si llega: la franja va en gris y sin botón (tablero 06, paso 7).
    text = "Sin señal. La tienda ve tu último punto."
  } else if (trip.mode === "on") {
    tone = "on"
    text = sharingText(stops, trip.names, trip.lowBattery)
    button = { label: "Pausar", onPress: onPause }
  } else if (trip.mode === "paused") {
    tone = "paused"
    text = pausedText(trip.pausedSince)
    button = { label: "Reanudar", onPress: trip.activate }
  } else if (trip.mode === "other") {
    text = "Compartes desde otro celular."
  } else if (trip.mode === "off") {
    text = "No compartes tu ubicación. Tus entregas siguen disponibles."
    button = { label: "Activar", onPress: trip.activate }
  } else {
    text = `Mientras llevas sus pedidos, ${trip.names} puede ver tu ubicación.`
    button = { label: "Activar", onPress: trip.activate }
  }
  const look = BAND[tone]
  return (
    <View style={{ gap: 6 }}>
      <View
        accessibilityLiveRegion="polite"
        style={{
          backgroundColor: look.bg,
          borderRadius: 14,
          minHeight: 56,
          paddingLeft: 12,
          paddingRight: 6,
          paddingVertical: 4,
          flexDirection: "row",
          alignItems: "center",
          gap: 10,
        }}
      >
        <Dot color={look.dot} beating={tone === "on"} />
        <T size={15} weight={500} color={look.text} style={{ flex: 1, lineHeight: 19.5 }}>
          {text}
        </T>
        {button ? (
          // El botón de la franja lleva el color de la franja: el naranja es de la acción principal.
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={button.label}
            onPress={() => {
              setFailed("")
              void Promise.resolve(button.onPress()).catch((e: unknown) =>
                setFailed(e instanceof Error ? e.message : "No se pudo. Vuelve a intentarlo."),
              )
            }}
            style={({ pressed }) => ({
              minHeight: 48,
              borderRadius: 10,
              paddingHorizontal: 14,
              backgroundColor: look.button,
              alignItems: "center",
              justifyContent: "center",
              opacity: pressed ? 0.75 : 1,
            })}
          >
            <T size={15} weight={700} color={INK}>
              {button.label}
            </T>
          </Pressable>
        ) : null}
      </View>
      {failed || trip.problem ? (
        <T accessibilityRole="alert" size={15} color="#fde68a">
          {failed || trip.problem}
        </T>
      ) : null}
    </View>
  )
}

/** «Reducir movimiento» del celular: con él, nada late ni se mueve solo. */
export function useStill(): boolean {
  const [still, setStill] = useState(true)
  useEffect(() => {
    let alive = true
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((reduce) => alive && setStill(reduce))
      .catch(() => undefined)
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", (reduce) => setStill(reduce))
    return () => {
      alive = false
      sub.remove()
    }
  }, [])
  return still
}

/**
 * El punto de la franja: compartiendo, late (su anillo crece y se apaga, como `.loc .dt` con su
 * halo); quieto con «reducir movimiento» o sin compartir.
 */
function Dot({ color, beating }: { color: string; beating: boolean }) {
  const still = useStill()
  const beat = useRef(new Animated.Value(0)).current
  const moving = beating && !still
  useEffect(() => {
    if (!moving) {
      beat.setValue(0)
      return
    }
    const loop = Animated.loop(
      Animated.timing(beat, { toValue: 1, duration: 1600, easing: Easing.out(Easing.quad), useNativeDriver: true }),
    )
    loop.start()
    return () => loop.stop()
  }, [moving, beat])
  return (
    <View accessible={false} style={{ width: 18, height: 18, alignItems: "center", justifyContent: "center" }}>
      {beating ? (
        <Animated.View
          style={{
            position: "absolute",
            width: 18,
            height: 18,
            borderRadius: 9,
            backgroundColor: color,
            opacity: moving ? beat.interpolate({ inputRange: [0, 1], outputRange: [0.45, 0] }) : 0.25,
            transform: [{ scale: moving ? beat.interpolate({ inputRange: [0, 1], outputRange: [0.6, 1.25] }) : 1 }],
          }}
        />
      ) : null}
      <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: color }} />
    </View>
  )
}

/** «¿Pausar tu ubicación?»: con su motivo; la tienda ve el último punto y la hora. */
function PauseSheet({
  trip,
  visible,
  onClose,
}: {
  trip: Trip
  visible: boolean
  onClose: () => void
}) {
  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title="¿Pausar tu ubicación?"
      text="La tienda verá tu último punto y la hora."
    >
      <Choices<Reason>
        label="Motivo"
        value={trip.reason}
        options={[
          { value: "none", label: "Prefiero no decir" },
          { value: "lunch", label: "Almuerzo" },
          { value: "personal", label: "Algo personal" },
        ]}
        onChange={trip.setReason}
      />
      <Action
        label="Confirmar pausa"
        kind="ink"
        onPress={async () => {
          await trip.pause()
          onClose()
        }}
      />
      <Action label="Seguir compartiendo" kind="link" onPress={onClose} />
    </Sheet>
  )
}

/* ---------------------------------------------------------------------------- «Hoy» */

/**
 * `days` es lo que mandó el servidor: lo marcado y sin enviar, «Deshacer» y lo rechazado salen
 * aquí de la cola abierta con `useQueue`.
 */
/** Mientras llega la lista del servidor se ve la guardada, con su hora. */
function Updating({ savedAt }: { savedAt: number }) {
  const at = new Date(savedAt).toLocaleTimeString("es-PE", { hour: "numeric", minute: "2-digit" })
  return (
    <Note icon="clock">
      {`Actualizando… Ves la lista de las ${at.replace(/\.$/, "")}.`}
    </Note>
  )
}

export function Today({
  days: given,
  ready,
  error,
  offline,
  savedAt,
  enqueue,
  photoHeaders,
  trip,
  outdated,
  onUpdate,
  initials,
  hasStores,
  onShowQR,
  refreshing,
  onRefresh,
}: {
  days: CourierDay[]
  ready: boolean
  error: string
  /** El error es la falta de señal; si no, se dice el error de verdad. */
  offline: boolean
  /** De cuándo es la lista guardada que se ve; null si es la del servidor. */
  savedAt?: number | null
  enqueue: Enqueue
  photoHeaders?: Record<string, string>
  trip: Trip
  outdated: boolean
  onUpdate: () => Promise<void>
  initials: string
  hasStores: boolean
  onShowQR: () => void
  refreshing: boolean
  onRefresh: () => void
}) {
  const theme = useTheme()
  const queue = useQueueView()
  const [open, setOpen] = useState<Open | null>(null)
  const [chosen, setChosen] = useState<string | null>(null)
  const [done, setDone] = useState<Done | null>(null)
  const [pausing, setPausing] = useState(false)
  const fresh = useFresh(given, open)
  const waiting = useMemo(() => queue.pending.filter((i) => i.rejected === null), [queue.pending])
  const days = useMemo(() => withPending(fresh, waiting), [fresh, waiting])
  const plan = todayPlan(days, chosen)
  const toLeave = plan.sections.reduce((sum, s) => sum + s.toLeave.length, 0)
  const rejected = queue.pending.filter((item) => item.rejected !== null)
  const undoable = waiting.filter(
    (item) => done?.keys.includes(item.key) && Date.now() - item.at < UNDO_MS,
  )
  const close = () => setOpen(null)
  const finish = (marked: Done) => {
    confirmed()
    // «Ahora» queda fijo: la que sigue en la ruta tras la marcada, o la misma si espera a la tienda.
    // No vuelve a la primera cuando se va el aviso.
    setChosen((old) => marked.keep ?? (marked.orderId ? nextAfter(days, marked.orderId) : old))
    setDone(marked)
    close()
  }
  const title = days[0] ? dayTitle(days[0].today) : "Hoy"
  const band = (
    <TripBand
      trip={trip}
      stops={plan.stops}
      toLeave={toLeave}
      outdated={outdated}
      onPause={() => setPausing(true)}
      onUpdate={onUpdate}
    />
  )
  /** Los estados sin lista: el título grande en blanco dentro de la cabecera (tablero 06). */
  const hero = (text: string, extra?: ReactNode) => (
    <InkTop right={title} initials={initials} title={text}>
      {extra}
    </InkTop>
  )

  if (!hasStores)
    return (
      <Empty top={hero("Todavía no repartes para ninguna tienda")}>
        <T size={17}>
          Muestra tu código de «Mi QR» a quien administra la tienda. Te agrega en el momento y sus
          entregas aparecen aquí.
        </T>
        <View style={{ flex: 1 }} />
        <Action label="Mostrar mi QR" icon="qr" onPress={onShowQR} />
      </Empty>
    )
  if (!ready)
    return error ? (
      <Empty top={hero(offline ? "Sin señal, no hay lista" : "No pudimos traer tu lista")}>
        <T size={17}>
          {offline
            ? "La lista del día no se guarda en el celular: se pide a la tienda cada vez. Busca señal y vuelve a intentar."
            : error}
        </T>
        <Note tone="ok" icon="ok">
          <T size={15} weight={500} color={theme.ok}>
            Lo que ya marcaste{" "}
            <T size={15} weight={700} color={theme.ok}>
              no se pierde
            </T>
            : está guardado y se envía solo.
          </T>
        </Note>
        <View style={{ flex: 1 }} />
        <Action label="Volver a intentar" onPress={onRefresh} />
      </Empty>
    ) : (
      <View style={{ flex: 1 }}>
        {hero("Abriendo tu día…")}
        <View
          accessibilityLabel="Trayendo tus entregas"
          accessibilityLiveRegion="polite"
          style={{ paddingHorizontal: 16, paddingVertical: 12, gap: 10 }}
        >
          <Label>Trayendo tus entregas</Label>
          {[0, 1, 2].map((n) => (
            <Card key={n} style={{ paddingVertical: 13, gap: 10 }}>
              <Bone width="45%" />
              <Bone width="80%" height={22} />
              <Bone width="65%" />
            </Card>
          ))}
        </View>
      </View>
    )

  if (plan.total === 0 && !rejected.length)
    return (
      <View style={{ flex: 1 }}>
        {hero("Hoy no tienes entregas", band)}
        <ScrollView
          contentContainerStyle={{ flexGrow: 1, padding: 22, gap: 14, alignItems: "center", justifyContent: "center" }}
          refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
        >
          {error ? (
            <Note tone="warn" icon={offline ? "nosig" : "warn"}>
              {offline ? "Sin señal: la lista puede estar atrasada." : `${error} La lista puede estar atrasada.`}
            </Note>
          ) : savedAt ? (
            <Updating savedAt={savedAt} />
          ) : null}
          <SofiAttentive size={112} />
          <T size={18} weight={600} style={{ textAlign: "center" }}>
            Cuando una tienda te asigne una entrega, aparece aquí y te avisamos.
          </T>
          {days
            .filter((day) => day.tomorrow > 0)
            .map((day) => (
              <T key={day.store.storeId} size={16} color={theme.muted} style={{ textAlign: "center" }}>
                Mañana: {day.tomorrow === 1 ? "1 entrega" : `${day.tomorrow} entregas`} de {day.store.name}.
              </T>
            ))}
        </ScrollView>
        <PauseSheet trip={trip} visible={pausing} onClose={() => setPausing(false)} />
      </View>
    )

  const onStreet = plan.stops > 0
  const manyStreets = plan.sections.filter((s) => s.street.length > 0).length > 1
  const firstLeave = plan.sections.findIndex((s) => s.toLeave.length > 0)
  const agencyRows = plan.sections.flatMap((s) => s.agency.map((order) => ({ order, day: s.day })))
  return (
    <View style={{ flex: 1 }}>
      <InkTop right={title} initials={initials}>
        {band}
      </InkTop>
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 16, paddingTop: 12, gap: 10 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
      >
        {error ? (
          <Note tone="warn" icon={offline ? "nosig" : "warn"}>
            {offline ? "Sin señal: la lista puede estar atrasada." : `${error} La lista puede estar atrasada.`}
          </Note>
        ) : savedAt ? (
          <Updating savedAt={savedAt} />
        ) : null}
        {waiting.some((item) => item.tries > 0) ? (
          <Note tone="ink" icon="nosig" alert>
            Todavía no se envía: lo que marcaste sale en cuanto haya señal.
          </Note>
        ) : null}
        {rejected.map((item) => (
          <Rejected key={item.key} item={item} days={given} onOk={() => queue.undo([item.key])} />
        ))}
        {plan.sections.map((section, n) => (
          <StoreBlock
            key={section.day.store.storeId}
            section={section}
            onStreet={onStreet}
            manyStreets={manyStreets}
            firstLeave={n === firstLeave}
            lead={!plan.now && n === firstLeave}
            onChoose={(id) => setChosen(id)}
            onOpen={setOpen}
          />
        ))}
        {agencyRows.length ? (
          <View style={{ gap: 8 }}>
            <Label>{`Agencia · ${agencyRows.length}`}</Label>
            {agencyRows.map(({ order, day }) => (
              <Row
                key={order.id}
                color={day.store.color}
                title={`${shortName(order.customerName)} · agencia`}
                sub={`Dejar en ${order.agency ?? "la agencia"}${order.zone ? ` · va a ${order.zone}` : ""}`}
                right="No cobra"
                onPress={() => setChosen(order.id)}
                hint="La pone abajo, en «Ahora»"
              />
            ))}
          </View>
        ) : null}
      </ScrollView>
      {done ? (
        <DoneToast
          key={done.keys.join()}
          text={done.text}
          until={Math.max(0, ...undoable.map((item) => item.at + UNDO_MS))}
          onUndo={async () => {
            await queue.undo(done.keys)
            setDone(null)
          }}
          onGone={() => setDone((old) => (old === done ? null : old))}
        />
      ) : null}
      {plan.now ? (
        <NowCard
          order={plan.now.order}
          day={plan.now.day}
          onOpen={(action) => setOpen({ action, orderId: plan.now!.order.id })}
        />
      ) : null}
      <PauseSheet trip={trip} visible={pausing} onClose={() => setPausing(false)} />
      <ActionScreen
        open={open}
        days={days}
        server={fresh}
        queued={waiting}
        enqueue={enqueue}
        photoHeaders={photoHeaders}
        onOpen={setOpen}
        onBack={close}
        onDone={finish}
      />
    </View>
  )
}

/** Un estado sin lista: la cabecera con su título y, debajo, qué hacer (`.full`). */
function Empty({ top, children }: { top: ReactNode; children: ReactNode }) {
  return (
    <View style={{ flex: 1 }}>
      {top}
      <ScrollView contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 22, paddingTop: 18, paddingBottom: 14, gap: 14 }}>
        {children}
      </ScrollView>
    </View>
  )
}

/** Un renglón de la lista mientras carga (`.sk`): la forma, sin saltos. */
function Bone({ width, height = 16 }: { width: `${number}%`; height?: number }) {
  const theme = useTheme()
  return <View style={{ width, height, borderRadius: 10, backgroundColor: theme.dark ? "#26262a" : "#e4e4e7" }} />
}

/** Sofi atenta: acompaña cuando se espera (sin entregas, el correo). Solo adorno. */
export function SofiAttentive({ size = 68 }: { size?: number }) {
  return (
    <Image
      accessible={false}
      source={require("./assets/sofi-atenta.webp")}
      style={{ width: size, height: size }}
      resizeMode="contain"
    />
  )
}

/** Lo que el servidor rechazó: el monto y el pedido, y qué hacer con la plata cobrada. */
function Rejected({ item, days, onOk }: { item: Pending; days: CourierDay[]; onOk: () => Promise<void> }) {
  const day = days.find((d) => d.store.storeId === item.storeId)
  const payments = (item.data.payments as { amountCents: number }[] | undefined) ?? []
  const cents = payments.reduce((sum, p) => sum + p.amountCents, 0)
  const amount = cents && day ? `, ${money(cents, day.store.currency)}` : ""
  const store = day?.store.name ?? "la tienda"
  const theme = useTheme()
  return (
    <Note tone="bad" alert>
      <T size={15} weight={700} color={theme.bad}>
        No se envió: {item.label}
        {amount}.
      </T>
      <T size={15} color={theme.bad}>
        {item.rejected}
        {/* Solo el efectivo lo tiene él en la mano: POS y Yape ya están en la cuenta de la tienda. */}
        {day && cashInHand(item.data, day.methods) > 0 ? ` Guarda la plata y avisa a ${store}.` : ""}
      </T>
      <Action label="Entendido" kind="ink" compact onPress={onOk} />
    </Note>
  )
}

/** Lo de una tienda: en la calle, por salir, la agencia y lo listo, con los datos de hoy. */
function StoreBlock({
  section,
  onStreet,
  manyStreets,
  firstLeave,
  lead,
  onChoose,
  onOpen,
}: {
  section: StoreSection
  /** Ya hay paradas en la calle: lo que falta salir va como «Por salir · N». */
  onStreet: boolean
  /** Más de una tienda con calle: «Después, de Calzados Rosa · 2». */
  manyStreets: boolean
  /** El primer «por salir» de la lista lleva «Recoge en la tienda». */
  firstLeave: boolean
  lead: boolean
  onChoose: (id: string) => void
  onOpen: (open: Open) => void
}) {
  const theme = useTheme()
  const { day, street, toLeave, done, packing } = section
  const { name, currency } = day.store
  const saved = done.filter(isSaved)
  const listo = done.filter((order) => !isSaved(order))
  // Lo de mañana se dice aunque la única parada de hoy esté en «Ahora» o no haya nada hoy.
  if (!street.length && !toLeave.length && !done.length && !packing && !day.tomorrow) return null
  const doneRows = (orders: CourierOrder[]) =>
    orders.map((order) => (
      <Row key={order.id} color={day.store.color} title={doneTitle(order)} sub={doneText(order)} dim />
    ))
  return (
    <View style={{ gap: 8 }}>
      {saved.length ? (
        <>
          <Label>{`Guardado · ${saved.length}`}</Label>
          {doneRows(saved)}
        </>
      ) : null}
      {street.length ? (
        <>
          <Label>{streetLabel(street.length, name, manyStreets)}</Label>
          {street.map((order) => (
            <Row
              key={order.id}
              color={day.store.color}
              title={`${shortName(order.customerName)}${toPick(order) ? " · recoger" : ""}`}
              sub={[order.zone ?? order.address, order.slot].filter(Boolean).join(" · ")}
              right={chargeText(order, currency)}
              onPress={() => onChoose(order.id)}
              hint="La pone abajo, en «Ahora»"
            />
          ))}
        </>
      ) : null}
      {listo.length ? (
        <>
          <Label>{`Listo · ${listo.length}`}</Label>
          {doneRows(listo)}
        </>
      ) : null}
      {toLeave.length ? (
        <>
          {onStreet || firstLeave ? <Label>{leaveLabel(toLeave.length, onStreet)}</Label> : null}
          <View style={{ flexDirection: "row", backgroundColor: theme.card, borderRadius: 20, borderWidth: 1, borderColor: theme.line, overflow: "hidden" }}>
            <View style={{ width: 8, backgroundColor: day.store.color ?? BRAND }} />
            <View style={{ flex: 1, paddingHorizontal: 14, paddingVertical: 12, gap: 8 }}>
              <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
                <StoreTag name={name} color={day.store.color} />
                <T size={19} weight={700} style={{ letterSpacing: -0.4 }}>
                  {toLeave.length} por salir
                </T>
              </View>
              <T size={15} color={theme.muted}>
                {toLeave.map((o) => shortName(o.customerName)).join(" · ")}
              </T>
              {day.sencilloCents > 0 ? (
                <Chip tone="warn" text={`Sal con ${money(day.sencilloCents, currency)} de sencillo`} />
              ) : null}
              <Action
                label="Revisar y salir"
                icon="box"
                compact
                kind={lead ? "primary" : "outline"}
                onPress={() => onOpen({ action: "leave", storeId: day.store.storeId })}
              />
            </View>
          </View>
        </>
      ) : null}
      {packing > 0 ? (
        <T size={15} color={theme.muted}>
          {packing === 1 ? "1 más se está empacando" : `${packing} más se están empacando`} en {name}.
        </T>
      ) : null}
      {day.tomorrow > 0 ? (
        <T size={15} color={theme.muted}>
          Mañana: {day.tomorrow === 1 ? "1 entrega" : `${day.tomorrow} entregas`} de {name}.
        </T>
      ) : null}
    </View>
  )
}

/** Una fila compacta con la banda de su tienda; tocarla la pone en «Ahora». */
function Row({
  color,
  title,
  sub,
  right,
  onPress,
  hint,
  dim,
}: {
  color: string | null
  title: string
  sub: string
  right?: string
  onPress?: () => void
  hint?: string
  dim?: boolean
}) {
  const theme = useTheme()
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : undefined}
      accessibilityLabel={[title, sub, right].filter(Boolean).join(", ")}
      accessibilityHint={hint}
      disabled={!onPress}
      onPress={onPress}
      style={({ pressed }) => ({
        minHeight: 64,
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        paddingRight: 10,
        backgroundColor: theme.card,
        borderColor: theme.line,
        borderWidth: 1,
        borderRadius: 16,
        overflow: "hidden",
        opacity: dim ? 0.6 : pressed ? 0.75 : 1,
      })}
    >
      <View style={{ width: 8, alignSelf: "stretch", backgroundColor: color ?? BRAND }} />
      <View style={{ flex: 1, paddingVertical: 8 }}>
        <T size={16} weight={700}>
          {title}
        </T>
        {sub ? (
          <T size={15} color={theme.muted}>
            {sub}
          </T>
        ) : null}
      </View>
      {right ? (
        <T size={17} weight={700}>
          {right}
        </T>
      ) : null}
      {onPress ? <Icon name="go" color={theme.muted} /> : null}
    </Pressable>
  )
}

/** La parada de ahora, fija sobre la navegación: ir (llamar, mapa) y después la acción. */
function NowCard({
  order,
  day,
  onOpen,
}: {
  order: CourierOrder
  day: CourierDay
  onOpen: (action: "deliver" | "pickup" | "agency") => void
}) {
  const theme = useTheme()
  const { currency } = day.store
  const { action, label } = actionOf(order)
  const charge = !isPaid(order) && !isWaiting(order) && order.trip === "route"
  const line = stopLine(order, currency)
  return (
    <View style={{ paddingHorizontal: 12, paddingBottom: 10 }}>
      <View
        accessibilityLabel="Ahora"
        style={{
          backgroundColor: theme.card,
          borderRadius: 24,
          flexDirection: "row",
          overflow: "hidden",
          elevation: 10,
          shadowColor: "#000",
          borderWidth: theme.dark ? 1 : 0,
          borderColor: theme.line,
        }}
      >
        <View style={{ width: 8, backgroundColor: day.store.color ?? BRAND }} />
        <View style={{ flex: 1, paddingHorizontal: 14, paddingTop: 12, paddingBottom: 14, gap: 7 }}>
          <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center", gap: 8 }}>
            <StoreTag name={day.store.name} color={day.store.color} />
            {charge ? (
              <Amount
                symbol={currencySymbol(currency)}
                value={amountText(order.doorCents || order.dueCents, currency)}
                size={42}
              />
            ) : (
              <T size={19} weight={700}>
                {chargeText(order, currency)}
              </T>
            )}
          </View>
          <T size={17} weight={600}>
            {order.customerName}
          </T>
          <T size={20} weight={700} style={{ letterSpacing: -0.3 }}>
            {order.trip === "agency" ? `Dejar en ${order.agency ?? "la agencia"}` : order.address}
          </T>
          {line ? (
            <T size={15} weight={500} color={theme.muted}>
              {line}
            </T>
          ) : null}
          {order.trip === "route" ? (
            <View style={{ flexDirection: "row", gap: 10 }}>
              {order.phone ? (
                <Action
                  label="Llamar"
                  icon="tel"
                  kind="outline"
                  compact
                  tight
                  style={{ flex: 1 }}
                  onPress={() => Linking.openURL(telURL(order.phone ?? ""))}
                />
              ) : null}
              {order.address ? (
                <Action
                  label="Abrir el mapa"
                  icon="map"
                  kind="outline"
                  compact
                  tight
                  style={{ flex: 1 }}
                  onPress={() => Linking.openURL(mapURL(order))}
                />
              ) : null}
            </View>
          ) : null}
          <Action label={label} onPress={() => onOpen(action)} />
        </View>
      </View>
    </View>
  )
}

/** El resumen de lo marcado, con «Deshacer» mientras no se envió; la barra se acaba en 5 s. */
function DoneToast({
  text,
  until,
  onUndo,
  onGone,
}: {
  text: string
  until: number
  onUndo: () => Promise<void>
  onGone: () => void
}) {
  const [, setNow] = useState(0)
  const left = useRef(new Animated.Value(Math.max(0, until - Date.now()) / UNDO_MS)).current
  useEffect(() => {
    const wait = until - Date.now()
    Animated.timing(left, { toValue: 0, duration: Math.max(0, wait), useNativeDriver: false }).start()
    if (wait <= 0) {
      const gone = setTimeout(onGone, 4000)
      return () => clearTimeout(gone)
    }
    const timer = setTimeout(() => setNow(until), wait + 10)
    const gone = setTimeout(onGone, wait + 4000)
    return () => {
      clearTimeout(timer)
      clearTimeout(gone)
    }
  }, [until])
  const canUndo = Date.now() < until
  return (
    <View
      accessibilityLiveRegion="polite"
      style={{
        backgroundColor: INK,
        borderRadius: 16,
        marginHorizontal: 12,
        marginBottom: 10,
        minHeight: 58,
        paddingLeft: 14,
        paddingRight: 6,
        flexDirection: "row",
        alignItems: "center",
        gap: 10,
        overflow: "hidden",
      }}
    >
      <T size={15} color="#ffffff" style={{ flex: 1, paddingVertical: 8, lineHeight: 19.5 }}>
        {text}
      </T>
      {/* El botón chico del aviso (`.toast b`): 44 de alto, el toque llega a 48. */}
      {canUndo ? <Action label="Deshacer" small={44} onPress={onUndo} /> : null}
      <Animated.View
        style={{
          position: "absolute",
          left: 0,
          bottom: 0,
          height: 4,
          backgroundColor: ORANGE,
          width: left.interpolate({ inputRange: [0, 1], outputRange: ["0%", "100%"] }),
        }}
      />
    </View>
  )
}

/* ------------------------------------------------------------ la pantalla de una acción */

/** La pantalla completa de la acción abierta, si hay una y su pedido sigue en la lista. */
function ActionScreen({
  open,
  days,
  server,
  queued,
  enqueue,
  photoHeaders,
  onOpen,
  onBack,
  onDone,
}: {
  open: Open | null
  days: CourierDay[]
  /** Lo que dijo el servidor, sin lo marcado en la cola. */
  server: CourierDay[]
  queued: Pending[]
  enqueue: Enqueue
  photoHeaders?: Record<string, string>
  onOpen: (open: Open) => void
  onBack: () => void
  onDone: (done: Done) => void
}) {
  if (!open) return null
  if (open.action === "leave") {
    const day = days.find((d) => d.store.storeId === open.storeId)
    if (!day) return null
    return <LeaveScreen day={day} enqueue={enqueue} photoHeaders={photoHeaders} onBack={onBack} onDone={onDone} />
  }
  const day = days.find((d) => d.orders.some((o) => o.id === open.orderId))
  const order = day?.orders.find((o) => o.id === open.orderId)
  if (!day || !order) return null
  const props = { day, order, enqueue, photoHeaders, onBack, onDone }
  const missed = () => onOpen({ action: "not_delivered", orderId: order.id })
  const key = `${open.action}-${order.id}`
  if (open.action === "deliver")
    return (
      <DeliverScreen
        key={key}
        {...props}
        onMissed={missed}
        served={server.flatMap((d) => d.orders).find((o) => o.id === order.id) ?? null}
        proofQueued={queued.some((item) => item.orderId === order.id && item.kind === "proof")}
      />
    )
  if (open.action === "pickup") return <PickupScreen key={key} {...props} onMissed={missed} />
  if (open.action === "agency") return <AgencyScreen key={key} {...props} />
  return <MissedScreen key={key} {...props} />
}

/** El teclado abierto: la pantalla de cobro se compacta para que el vuelto y el botón se vean. */
function useKeyboard() {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    const show = Keyboard.addListener("keyboardDidShow", () => setOpen(true))
    const hide = Keyboard.addListener("keyboardDidHide", () => setOpen(false))
    return () => {
      show.remove()
      hide.remove()
    }
  }, [])
  return open
}

/**
 * Cada acción en su pantalla completa: arriba, compacto, la clienta con «Llamar» y «Mapa» y la
 * salida («No se entregó») en la barra, lejos del botón; en el medio lo que cobra y entrega; abajo,
 * fijo, lo que falta y el botón que confirma. «Atrás» de Android vuelve.
 */
function Frame({
  head,
  onBack,
  footer,
  children,
  compact,
  scroll,
}: {
  head: ReactNode
  onBack: () => void
  footer: ReactNode
  children: ReactNode
  /** Con el teclado abierto: solo una barra con lo esencial. */
  compact?: ReactNode
  /** El medio, para bajarlo cuando el pie crece y taparía lo elegido. */
  scroll?: RefObject<ScrollView | null>
}) {
  return (
    <Modal visible animationType="slide" onRequestClose={onBack} statusBarTranslucent>
      <SafeAreaProvider>
        <FrameBody head={head} footer={footer} compact={compact} scroll={scroll}>
          {children}
        </FrameBody>
      </SafeAreaProvider>
    </Modal>
  )
}

function FrameBody({
  head,
  footer,
  children,
  compact,
  scroll,
}: {
  head: ReactNode
  footer: ReactNode
  children: ReactNode
  compact?: ReactNode
  scroll?: RefObject<ScrollView | null>
}) {
  const theme = useTheme()
  const insets = useSafeAreaInsets()
  const keyboard = useKeyboard()
  const small = Boolean(compact) && keyboard
  return (
    <KeyboardAvoidingView behavior="padding" style={{ flex: 1, backgroundColor: theme.bg }}>
      <Bar onInk />
      <View key="head" style={{ backgroundColor: INK, paddingTop: insets.top, borderBottomLeftRadius: small ? 0 : 26, borderBottomRightRadius: small ? 0 : 26 }}>
        {small ? compact : head}
      </View>
      {small ? (
        <View key="space" style={{ flex: 1 }} />
      ) : (
        <ScrollView
          key="body"
          ref={scroll}
          style={{ flex: 1 }}
          contentContainerStyle={{ padding: 16, gap: 12 }}
          keyboardShouldPersistTaps="handled"
        >
          {children}
        </ScrollView>
      )}
      <View
        key="dock"
        style={{
          backgroundColor: theme.card,
          borderTopWidth: 1,
          borderColor: theme.line,
          paddingHorizontal: 16,
          paddingTop: 11,
          paddingBottom: (keyboard ? 0 : insets.bottom) + 10,
          gap: 8,
        }}
      >
        {footer}
      </View>
    </KeyboardAvoidingView>
  )
}

/** «‹ Hoy» y, a la derecha, la salida (no se entregó, no se pudo recoger). */
function TopBar({ onBack, alt }: { onBack: () => void; alt?: { label: string; onPress: () => void } }) {
  return (
    <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Volver a Hoy"
        onPress={onBack}
        style={{ minHeight: 56, minWidth: 76, flexDirection: "row", alignItems: "center", gap: 6 }}
      >
        <Icon name="back" color="#d4d4d8" />
        <T size={16} weight={600} color="#d4d4d8">
          Hoy
        </T>
      </Pressable>
      {/* La salida, chica y lejos del botón que confirma (`NOSE` del lienzo: 46 de alto, borde 1,5). */}
      {alt ? <Action label={alt.label} kind="onInk" small={46} onPress={alt.onPress} style={{ flexShrink: 1 }} /> : null}
    </View>
  )
}

function IconButton({ icon, label, onPress, a11y }: { icon: IconName; label: string; onPress: () => void; a11y: string }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={a11y}
      onPress={onPress}
      style={({ pressed }) => ({
        width: 60,
        minHeight: 62,
        borderRadius: 16,
        backgroundColor: "#2c2c31",
        alignItems: "center",
        justifyContent: "center",
        gap: 3,
        opacity: pressed ? 0.7 : 1,
      })}
    >
      <Icon name={icon} color="#ffffff" />
      <T size={13} weight={600} color="#ffffff" maxFontSizeMultiplier={1.2}>
        {label}
      </T>
    </Pressable>
  )
}

/** La clienta arriba, compacta: qué se hace, su tienda, nombre, dirección, referencia. */
function Who({
  label,
  day,
  order,
  onBack,
  alt,
  place,
}: {
  label: string
  day: CourierDay
  order: CourierOrder
  onBack: () => void
  alt?: { label: string; onPress: () => void }
  place?: string
}) {
  const name = firstName(order.customerName)
  return (
    <View style={{ paddingHorizontal: 14, paddingBottom: 14, gap: 8 }}>
      <TopBar onBack={onBack} alt={alt} />
      <View style={{ flexDirection: "row", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <Label color="#ff7a3d">{label}</Label>
        <StoreTag name={day.store.name} color={day.store.color} light />
      </View>
      <View style={{ flexDirection: "row", gap: 10, alignItems: "flex-start" }}>
        <View style={{ flex: 1, gap: 4 }}>
          <T accessibilityRole="header" size={21} weight={700} color="#ffffff">
            {order.customerName}
          </T>
          <T size={15} color="#e4e4e7">
            {place ?? order.address}
          </T>
        </View>
        {order.phone ? (
          <IconButton icon="tel" label="Llamar" a11y={`Llamar a ${name}`} onPress={() => void Linking.openURL(telURL(order.phone ?? ""))} />
        ) : null}
        {order.trip === "route" && order.address ? (
          <IconButton icon="map" label="Mapa" a11y="Abrir el mapa" onPress={() => void Linking.openURL(mapURL(order))} />
        ) : null}
      </View>
      {order.notes ? (
        <T size={16} color="#e4e4e7">
          «{order.notes}»
        </T>
      ) : null}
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
  color,
}: {
  storeId: string
  photoId: string | null
  label: string
  headers?: Record<string, string>
  size: number
  color: string | null
}) {
  const [renewed, setRenewed] = useState<Record<string, string> | null>(null)
  const [failed, setFailed] = useState(false)
  const headers = renewed ?? given
  const frame = { width: size, height: size, borderRadius: 12 }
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
      <View style={[frame, { backgroundColor: color ?? BRAND, alignItems: "center", justifyContent: "center" }]}>
        <Icon name="box" color="#ffffff" />
      </View>
    )
  return (
    <Image
      key={renewed ? "renewed" : "first"}
      accessibilityLabel={label}
      source={{ uri: `${API}/api/courier/stores/${storeId}/photos/${photoId}`, headers }}
      style={frame}
      onError={() => {
        if (renewed) return setFailed(true)
        void authHeaders(true)
          .then(setRenewed)
          .catch(() => setFailed(true))
      }}
    />
  )
}

const variantOf = (line: CourierOrder["lines"][number]) =>
  line.variant === "Única" ? "" : line.variant

/** Lo que entrega, recoge o deja, con su foto y su talla. */
function Products({
  title,
  day,
  lines,
  photoHeaders,
}: {
  title?: string
  day: CourierDay
  lines: CourierOrder["lines"]
  photoHeaders?: Record<string, string>
}) {
  const theme = useTheme()
  if (lines.length === 0) return null
  return (
    <View style={{ gap: 8 }}>
      {title ? <Label>{title}</Label> : null}
      {lines.map((line, index) => (
        // Las líneas del pedido no cambian de orden.
        <View key={index} style={{ flexDirection: "row", alignItems: "center", gap: 11 }}>
          <ProductImage
            storeId={day.store.storeId}
            photoId={line.photoId}
            label={`${line.name} · ${line.variant}`}
            headers={photoHeaders}
            size={48}
            color={day.store.color}
          />
          <View style={{ flex: 1 }}>
            <T size={16} weight={700}>
              {line.name}
            </T>
            {variantOf(line) ? (
              <T size={15} color={theme.muted}>
                {variantOf(line)}
              </T>
            ) : null}
          </View>
          <T size={15} weight={700}>
            ×{line.quantity}
          </T>
        </View>
      ))}
    </View>
  )
}

/**
 * Lo que entrega, debajo del monto: con un producto, una línea; con varios, todos con su talla y
 * cantidad (los tiene que ver antes de entregar).
 */
function ProductLine({ day, order, photoHeaders }: { day: CourierDay; order: CourierOrder; photoHeaders?: Record<string, string> }) {
  const line = order.lines[0]
  if (!line) return null
  if (order.lines.length > 1)
    return <Products title="Entregas" day={day} lines={order.lines} photoHeaders={photoHeaders} />
  return (
    <View style={{ flexDirection: "row", alignItems: "center", gap: 10 }}>
      <ProductImage
        storeId={day.store.storeId}
        photoId={line.photoId}
        label={line.name}
        headers={photoHeaders}
        size={40}
        color={day.store.color}
      />
      <T size={16} weight={600} numberOfLines={1} style={{ flex: 1 }}>
        {[line.name, variantOf(line)].filter(Boolean).join(" · ")}
      </T>
      <T size={15} weight={700}>
        ×{line.quantity}
      </T>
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
  ready,
  sub = "O elegir de la galería",
}: {
  /** «de su captura», «del voucher». */
  what: string
  photo: string | null
  onPhoto: (uri: string) => void
  /** Lo que dice la foto lista. */
  ready: string
  /** Lo de abajo, en chico, antes de tomarla («La tienda lo revisa después»). */
  sub?: string
}) {
  const theme = useTheme()
  const [problem, setProblem] = useState<"camera" | "ask" | "error" | null>(null)
  /** La cámara y la galería no se abren a la vez. */
  const busy = useRef(false)
  async function take(from: "camera" | "gallery") {
    if (busy.current) return
    busy.current = true
    setProblem(null)
    try {
      if (from === "camera") {
        const permission = await ImagePicker.requestCameraPermissionsAsync()
        if (!permission.granted) {
          setProblem(permission.canAskAgain ? "ask" : "camera")
          return
        }
      }
      const open =
        from === "camera" ? ImagePicker.launchCameraAsync : ImagePicker.launchImageLibraryAsync
      const result = await open({ mediaTypes: ["images"], quality: 1 })
      const asset = result.canceled ? null : result.assets[0]
      if (asset) onPhoto(await shrinkPhoto(asset.uri, asset.width, asset.height))
    } catch {
      setProblem("error")
    } finally {
      busy.current = false
    }
  }
  const label = photo ? ready : `Tomar la foto ${what}`
  return (
    <View style={{ gap: 8 }}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={photo ? `${ready}. Volver a tomar la foto` : label}
        onPress={() => void take("camera")}
        style={({ pressed }) => ({
          minHeight: 68,
          borderRadius: 16,
          borderWidth: 2,
          borderStyle: photo ? "solid" : "dashed",
          borderColor: photo ? theme.ok : theme.muted,
          backgroundColor: photo ? theme.okBg : "transparent",
          flexDirection: "row",
          alignItems: "center",
          gap: 12,
          padding: 8,
          opacity: pressed ? 0.75 : 1,
        })}
      >
        {photo ? (
          <Image source={{ uri: photo }} style={{ width: 50, height: 50, borderRadius: 10 }} accessible={false} />
        ) : (
          <View style={{ width: 50, height: 50, borderRadius: 10, backgroundColor: INK, alignItems: "center", justifyContent: "center" }}>
            <Icon name="cam" color="#ffffff" size={28} />
          </View>
        )}
        <View style={{ flex: 1 }}>
          <T size={16} weight={600} color={photo ? theme.ok : theme.text}>
            {label}
          </T>
          <T size={15} color={photo ? theme.ok : theme.muted}>
            {photo ? "Volver a tomar" : sub}
          </T>
        </View>
      </Pressable>
      {problem === "camera" ? null : (
        <Action label="Elegir de la galería" kind="link" onPress={() => take("gallery")} />
      )}
      {problem ? (
        <Note tone="bad" alert>
          <T size={15} weight={500} color={theme.bad}>
            {problem === "camera"
              ? "La cámara está apagada para Reparto. Actívala en los ajustes o elige una foto de tu galería."
              : problem === "ask"
                ? "Puedes elegir una foto de tu galería."
                : "No pudimos abrir la foto. Tómala otra vez."}
          </T>
          {problem === "camera" ? (
            // Los dos caminos, uno al lado del otro (tablero 11, paso 7).
            <View style={{ flexDirection: "row", gap: 10 }}>
              <Action label="Abrir ajustes" kind="ink" compact tight style={{ flex: 1 }} onPress={() => Linking.openSettings()} />
              <Action label="De la galería" kind="outline" compact tight style={{ flex: 1 }} onPress={() => take("gallery")} />
            </View>
          ) : null}
        </Note>
      ) : null}
    </View>
  )
}

/** El código del link de pago, para que la clienta lo escanee con su celular. */
function LinkCode({ link, name }: { link: string; name: string }) {
  const rows = useMemo(() => qrRows(link), [link])
  const cell = Math.max(2, Math.floor(200 / rows.size))
  return (
    <Card style={{ alignItems: "center" }}>
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel={`El código del link de pago de ${name}`}
        style={{ backgroundColor: "white", padding: cell * 2, borderRadius: 12 }}
      >
        {rows.runs.map((runs, y) => (
          <View key={y} style={{ flexDirection: "row", height: cell }}>
            {runs.map((run, x) => (
              <View key={x} style={{ width: run.length * cell, backgroundColor: run.dark ? "black" : "white" }} />
            ))}
          </View>
        ))}
      </View>
      <T size={15} style={{ textAlign: "center" }}>
        El código del mismo link de {name}. Cuando pague, se confirma solo y se activa «Entregado».
      </T>
    </Card>
  )
}

interface ScreenProps {
  day: CourierDay
  order: CourierOrder
  enqueue: Enqueue
  photoHeaders?: Record<string, string>
  onBack: () => void
  onDone: (done: Done) => void
}

/* ------------------------------------------------------------------------- Salir */

function LeaveScreen({
  day,
  enqueue,
  photoHeaders,
  onBack,
  onDone,
}: Omit<ScreenProps, "order">) {
  const theme = useTheme()
  const orders = day.orders.filter((o) => o.trip === "route" && o.step === "to_ship")
  const n = orders.length
  const { currency, name: store } = day.store
  /** Marcar es opcional: solo ayuda a revisar. El botón nunca se apaga por eso. */
  const [marked, setMarked] = useState<ReadonlySet<string>>(new Set())
  /** Al marcar el primero la lista cambia: el botón no se ofrece otra vez. */
  const marking = useRef(false)
  const pie = unmarkedText(orders, marked, store)
  const toggle = (id: string) =>
    setMarked((old) => {
      const next = new Set(old)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
  const head = (
    <View style={{ paddingHorizontal: 14, paddingBottom: 14, gap: 6 }}>
      <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
        <TopBar onBack={onBack} />
        <StoreTag name={store} color={day.store.color} light />
      </View>
      <Label color="#ff7a3d">{`Salir · ${n === 1 ? "1 paquete" : `${n} paquetes`}`}</Label>
      <T accessibilityRole="header" size={24} weight={700} color="#ffffff">
        {n === 1 ? "Revisa que llevas este paquete" : `Revisa que llevas estos ${n} paquetes`}
      </T>
      <T size={15} color="#e4e4e7">
        Márcalos al tenerlos en la mano, si te ayuda. Van en el orden de la ruta.
      </T>
    </View>
  )
  return (
    <Frame
      head={head}
      onBack={onBack}
      footer={
        <>
          <Missing text={pie.text} ready={pie.ready} />
          <Action
            label={n === 1 ? "Salí con el pedido" : `Salí con los ${n}`}
            icon={pie.ready ? "ok" : undefined}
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
                  text: `Listo: saliste con ${n === 1 ? "el pedido" : `los ${n}`}.`,
                  keys,
                  orderId: null,
                })
              } finally {
                marking.current = false
              }
            }}
          />
        </>
      }
    >
      {day.sencilloCents > 0 ? (
        <Note tone="warn" icon="cash">
          {/* Una sola frase, como el lienzo: lo que lleva y por qué. */}
          <T size={15} weight={500} color={theme.amber}>
            <T size={15} weight={700} color={theme.amber}>
              Sal con {money(day.sencilloCents, currency)} de sencillo.
            </T>
            {orders
              .filter((order) => order.changeCents)
              .map(
                (order) =>
                  ` ${firstName(order.customerName)} paga con ${money(order.paysWithCents ?? 0, currency)} · vuelto ${money(order.changeCents ?? 0, currency)}.`,
              )
              .join("")}
          </T>
        </Note>
      ) : null}
      {orders.map((order) => {
        const on = marked.has(order.id)
        const line = order.lines[0]
        // Todos sus productos, con su talla y cantidad: es lo que tiene que tener en la mano.
        const products = order.lines.map(lineText)
        const product = products.join(", ")
        const place = [order.zone, order.slot].filter(Boolean).join(" · ")
        const note = leaveNote(order, currency)
        const tone = toPick(order) ? "bare" : isWaiting(order) ? "warn" : isPaid(order) ? "ok" : "orange"
        return (
          <Pressable
            key={order.id}
            accessibilityRole="checkbox"
            accessibilityState={{ checked: on }}
            accessibilityLabel={`${order.number} · ${shortName(order.customerName)} · ${product}`}
            onPress={() => toggle(order.id)}
            style={{
              backgroundColor: theme.card,
              borderRadius: 20,
              borderWidth: 1,
              borderColor: theme.line,
              paddingHorizontal: 12,
              paddingVertical: 9,
              gap: 8,
            }}
          >
            <View style={{ flexDirection: "row", alignItems: "center", gap: 11 }}>
              <ProductImage
                storeId={day.store.storeId}
                photoId={line?.photoId ?? null}
                label={product}
                headers={photoHeaders}
                size={48}
                color={day.store.color}
              />
              <View style={{ flex: 1 }}>
                <T size={13} color={theme.link} style={mono()} maxFontSizeMultiplier={1.3}>
                  {order.number}
                </T>
                <T size={16} weight={700}>
                  {shortName(order.customerName)}
                </T>
                {products.map((text, index) => (
                  // Las líneas del pedido no cambian de orden.
                  <T key={index} size={15} color={theme.muted}>
                    {text}
                  </T>
                ))}
              </View>
              <View
                style={{
                  width: 48,
                  height: 48,
                  borderRadius: 15,
                  borderWidth: on ? 3 : 2,
                  borderColor: on ? theme.chosenLine : theme.muted,
                  backgroundColor: on ? theme.chosen : "transparent",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {on ? <Icon name="ok" color={theme.chosenLine} /> : null}
              </View>
            </View>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 6 }}>
              {place ? <Chip text={place} /> : null}
              <Chip text={note} tone={tone} />
            </View>
          </Pressable>
        )
      })}
    </Frame>
  )
}

/* ------------------------------------------------------------- «Cobrar y entregar» */

const WAY_ICONS: Record<Way, IconName> = { link: "link", cash: "cash", pos: "pos", yape: "wal" }

function DeliverScreen({
  day,
  order,
  enqueue,
  photoHeaders,
  onBack,
  onDone,
  onMissed,
  served,
  proofQueued,
}: ScreenProps & {
  onMissed: () => void
  /** El pedido como lo dijo el servidor (sin la cola): decide si la captura no se confirmó. */
  served: CourierOrder | null
  proofQueued: boolean
}) {
  const theme = useTheme()
  const { currency, storeId, name: store } = day.store
  const name = firstName(order.customerName)
  const paid = isPaid(order)
  /** Hay una captura suya en la cola o esperando a la tienda. */
  const waiting = isWaiting(order)
  const ways = waysOf(order, day.methods)
  // Lo que cobra en la puerta lo dice el servidor (`doorCentsOf`), no esta pantalla.
  const due = order.doorCents || order.dueCents
  // Si Sofi ya supo con cuánto paga en efectivo, parte de ahí: lo cambia si en la puerta es otro.
  const said = order.paysWithCents
  const quick = quickWithSaid(quickAmounts(due, currency), said, due, currency)
  const saidQuick = quick.find((q) => q.cents !== null && q.cents === said)
  const [way, setWay] = useState<Way | null>(
    (said && ways.some((w) => w.value === "cash")) || (ways.length === 1 && ways[0]?.value === "cash")
      ? "cash"
      : ways[0]?.value === "link"
        ? "link"
        : null,
  )
  const [pick, setPick] = useState<string | null>(said ? (saidQuick?.key ?? "other") : null)
  const [typed, setTyped] = useState(said && !saidQuick ? amountText(said, currency) : "")
  const [photo, setPhoto] = useState<string | null>(null)
  // La captura que la tienda no confirmó: solo con respuestas del servidor (la cola no cuenta), una
  // que esperaba y otra posterior que ya no espera.
  const before = useRef<CourierOrder | null>(null)
  const [refused, setRefused] = useState(false)
  useEffect(() => {
    if (!served) return
    if (proofNotConfirmed(before.current, served, proofQueued)) {
      setRefused(true)
      setWay("yape")
      setPhoto(null)
    }
    // Mientras hay una captura en la cola, lo de antes no sirve para comparar.
    before.current = proofQueued ? null : served
  }, [served, proofQueued])
  const chosen = ways.find((w) => w.value === way)
  const method = chosen?.method
  const quickPick = quick.find((q) => q.key === pick)
  const given = pick === "other" ? parseMoney(typed, currency) : (quickPick?.cents ?? null)
  const change = way === "cash" ? changeText(given, due, currency) : null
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
      text: `Listo: entregaste a ${name}${how ? ` · ${how}` : ""}.`,
      keys: [item.key],
      orderId: order.id,
    })
  }

  let footer: ReactNode
  if (paid && !waiting)
    footer = (
      <>
        <Missing text="Pago confirmado." ready />
        <Action
          label="Entregado"
          icon="ok"
          onPress={() => deliver([], order.confirmedCents ? `${money(order.confirmedCents, currency)} pagado` : "")}
        />
      </>
    )
  else if (waiting)
    footer = (
      <>
        <Missing text="Falta que la tienda confirme el Yape." />
        <Action label="Volver a Hoy" kind="outline" compact onPress={onBack} />
        <Action label="Entregado" disabled onPress={() => undefined} />
      </>
    )
  else if (way === "cash" && method)
    footer = (
      <>
        {/* Una pregunta, no un rótulo: sin mayúsculas (`PREG` del lienzo). */}
        <T accessibilityRole="header" size={15} weight={700}>
          ¿Cuánto te dio?
        </T>
        <Segments
          label="¿Cuánto te dio?"
          value={pick}
          columns={4}
          height={56}
          options={quick.map((q) => ({ value: q.key, label: q.label, small: q.small }))}
          onChange={setPick}
        />
        {pick === "other" ? (
          <Field
            label={`¿Cuánto te dio? (${currencySymbol(currency)})`}
            bare
            prefix={currencySymbol(currency)}
            big
            keyboardType="decimal-pad"
            autoComplete="off"
            autoFocus={!said}
            value={typed}
            onChangeText={setTyped}
            placeholder={amountText(due, currency)}
            placeholderTextColor="#8b8b93"
            invalid={Boolean(change && !change.ok && typed)}
          />
        ) : null}
        {change?.ok ? (
          <View
            accessibilityLiveRegion="polite"
            style={{ backgroundColor: theme.okBg, borderRadius: 14, paddingVertical: 9, paddingHorizontal: 12 }}
          >
            <T size={24} weight={800} color={theme.ok} style={{ textAlign: "center", letterSpacing: -0.5 }}>
              {change.text}
            </T>
          </View>
        ) : null}
        {!change?.ok ? (
          <Missing text={change ? change.text : `Elige con cuánto te pagó: al menos ${money(due, currency)}.`} />
        ) : null}
        <Action
          label={`Recibí ${money(due, currency)} · Entregado`}
          icon={change?.ok ? "ok" : undefined}
          disabled={!change?.ok}
          onPress={() =>
            deliver([{ methodId: method.id, amountCents: due }], `${money(due, currency)} en efectivo`)
          }
        />
      </>
    )
  else if (way === "pos" && method)
    footer = (
      <>
        <Missing
          text={
            photo
              ? "Voucher con foto. Al confirmar queda entregado."
              : "Toma primero la foto del voucher aprobado. Si no puedes, entrega sin foto y Caja lo revisa con el POS."
          }
          ready={Boolean(photo)}
        />
        <Action
          label="Voucher aprobado · Entregado"
          icon={photo ? "ok" : undefined}
          disabled={!photo}
          onPress={() =>
            deliver([{ methodId: method.id, amountCents: due }], `${money(due, currency)} con el POS`, photo)
          }
        />
        {!photo ? (
          <Action
            label="Entregar sin foto del voucher"
            kind="outline"
            compact
            onPress={() =>
              deliver(
                [{ methodId: method.id, amountCents: due }],
                `${money(due, currency)} con el POS · Sin foto del voucher`,
                null,
              )
            }
          />
        ) : null}
      </>
    )
  else if (way === "yape" && method)
    footer = (
      <>
        <Missing
          text={photo ? "Captura lista. La tienda la confirma en su app." : refused ? "Falta una captura nueva u otra forma de pago." : "Toma la foto de su captura."}
          ready={Boolean(photo)}
        />
        <Action
          label="Mandar la captura a la tienda"
          disabled={!photo}
          onPress={async () => {
            const item = await enqueue({
              kind: "proof",
              storeId,
              orderId: order.id,
              data: { methodId: method.id, amountCents: due },
              photo,
              label: `Mandó la captura de ${name}`,
            })
            setRefused(false)
            onDone({
              text: `Listo: mandaste la captura de ${name}. Cuando ${store} la confirme, se activa «Entregado».`,
              keys: [item.key],
              orderId: null,
              keep: order.id,
            })
          }}
        />
      </>
    )
  else
    footer = (
      <>
        <Missing text={way === "link" ? "Espera que pague con el código." : "Elige cómo pagó."} />
        <Action label="Entregado" disabled onPress={() => undefined} />
      </>
    )

  const compact = (
    <View style={{ minHeight: 60, flexDirection: "row", alignItems: "center", gap: 10, paddingHorizontal: 14 }}>
      <Pressable accessibilityRole="button" accessibilityLabel="Cerrar el teclado" onPress={Keyboard.dismiss} style={{ minHeight: 56, flexDirection: "row", alignItems: "center", gap: 6 }}>
        <Icon name="back" color="#ffffff" />
        <T size={16} weight={600} color="#ffffff">
          {shortName(order.customerName)}
        </T>
      </Pressable>
      <T size={22} weight={800} color="#ffffff" style={{ marginLeft: "auto" }}>
        Cobra {money(due, currency)}
      </T>
    </View>
  )

  return (
    <Frame
      onBack={onBack}
      compact={compact}
      head={
        <Who
          label={`${paid ? "Entregar" : "Cobrar"} · ${order.number}`}
          day={day}
          order={order}
          onBack={onBack}
          alt={{ label: "No se entregó", onPress: onMissed }}
        />
      }
      // Cada forma de pago y estado monta sus botones de nuevo: reusar uno dejaba el botón
      // apagado sin rayado ni texto al volver de «por confirmar».
      footer={<Fragment key={`${way ?? "none"}-${paid}-${Boolean(waiting)}-${refused}`}>{footer}</Fragment>}
    >
      <View style={{ gap: 4 }}>
        <Label>{paid && !waiting ? "Ya está pagado" : waiting ? "Por confirmar" : "Cobra"}</Label>
        <Amount
          symbol={currencySymbol(currency)}
          value={amountText(paid && !waiting ? order.confirmedCents : due || order.pendingCents, currency)}
        />
        {order.confirmedCents > 0 && !paid ? (
          <T size={15} color={theme.muted}>
            Ya pagó {money(order.confirmedCents, currency)} antes.
          </T>
        ) : null}
      </View>
      {paid && !waiting ? (
        <>
          <Note tone="ok">
            {order.confirmedCents > 0
              ? `Ya está pagado. Pagó ${money(order.confirmedCents, currency)} antes.`
              : "Ya está pagado."}
          </Note>
          <Products title="Entregas" day={day} lines={order.lines} photoHeaders={photoHeaders} />
        </>
      ) : waiting ? (
        <>
          <ProductLine day={day} order={order} photoHeaders={photoHeaders} />
          <View style={{ backgroundColor: theme.amberBg, borderRadius: 20, padding: 16, gap: 8 }} accessibilityLiveRegion="polite">
            <T size={21} weight={700} color={theme.amber}>
              Esperando a {store}
            </T>
            <T size={16} color={theme.amber}>
              Cuando confirme el Yape, aquí se activa «Entregado». Puedes volver a Hoy mientras tanto.
            </T>
          </View>
        </>
      ) : (
        <>
          {refused ? (
            <Note tone="bad" alert>
              No se confirmó el Yape. Toma otra foto o cobra de otra forma.
            </Note>
          ) : null}
          {ways.length === 0 ? (
            <Note tone="warn">La tienda no tiene una forma de cobrar en la puerta. Avísale antes de entregar.</Note>
          ) : (
            <Segments
              label="¿Cómo pagó?"
              value={way}
              options={ways.map((w) => ({ value: w.value, label: w.label, icon: WAY_ICONS[w.value] }))}
              onChange={(value) => {
                setWay(value)
                setPhoto(null)
              }}
            />
          )}
          {/* Arriba el monto y las formas de pago, siempre a la vista sobre el pie (que crece al
              elegir); lo que entrega, debajo: queda un deslizamiento más abajo en un celular chico. */}
          <ProductLine day={day} order={order} photoHeaders={photoHeaders} />
          {way === "cash" && said ? (
            <T size={15} color={theme.muted}>
              {name} dijo que paga con {money(said, currency)}.
            </T>
          ) : null}
          {way === "link" && order.link ? <LinkCode link={order.link} name={name} /> : null}
          {way === "pos" ? (
            <>
              <Note icon="pos">{`Pasa la tarjeta por ${money(due, currency)} en el POS de la tienda.`}</Note>
              <PhotoTaker what="del voucher" ready="Foto del voucher lista" photo={photo} onPhoto={setPhoto} />
            </>
          ) : null}
          {way === "yape" ? (
            <>
              <Note icon="wal">{`${name} yapea al número de ${store}. Tú no recibes esa plata: solo tomas la foto de su captura.`}</Note>
              <PhotoTaker
                what={refused ? "nueva de su captura" : "de su captura"}
                ready="Foto de su captura lista"
                photo={photo}
                onPhoto={setPhoto}
              />
            </>
          ) : null}
        </>
      )}
    </Frame>
  )
}

/* ------------------------------------------------------------- «Dejar en la agencia» */

function AgencyScreen({ day, order, enqueue, photoHeaders, onBack, onDone }: ScreenProps) {
  const agency = order.agency ?? "la agencia"
  const [number, setNumber] = useState("")
  const [photo, setPhoto] = useState<string | null>(null)
  const clean = number.replace(/\s+/g, "")
  const destination = order.zone ?? order.address
  const name = firstName(order.customerName)
  const missing = agencyMissing(clean, photo)
  return (
    <Frame
      onBack={onBack}
      head={
        <Who
          label={`Dejar en ${agency} · ${order.number}`}
          day={day}
          order={{ ...order, address: "" }}
          place={`${destination ? `Va a ${destination}. ` : ""}Lo recoge ella en ${agency}.`}
          onBack={onBack}
        />
      }
      footer={
        <>
          <Missing text={missing ?? "N.º de envío y foto listos."} ready={!missing} />
          <Action
            label={`Lo dejé en ${agency}`}
            icon={missing ? undefined : "ok"}
            disabled={Boolean(missing)}
            onPress={async () => {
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
        </>
      }
    >
      <Chip tone="ok" icon="ok" text={isPaid(order) ? "No cobras nada: ya está pagado" : "No cobras nada"} />
      <Products title="Llevas a la agencia" day={day} lines={order.lines} photoHeaders={photoHeaders} />
      <Field
        label={`N.º de envío de ${agency}`}
        // Hay agencias con letras: el teclado no las quita.
        autoCapitalize="characters"
        autoComplete="off"
        autoCorrect={false}
        value={number}
        onChangeText={setNumber}
      />
      <T size={15} color={useTheme().muted}>
        Está en el comprobante que te dan.
      </T>
      <PhotoTaker what="del comprobante" ready="Foto del comprobante lista" photo={photo} onPhoto={setPhoto} />
    </Frame>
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
  const pickup = order.pickup
  const name = firstName(order.customerName)
  const [photo, setPhoto] = useState<string | null>(null)
  const [condition, setCondition] = useState<(typeof PICKUP_CONDITIONS)[number]["value"] | null>(null)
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
    <Frame
      onBack={onBack}
      head={
        <Who
          label={`Recoger · ${order.number}`}
          day={day}
          order={order}
          onBack={onBack}
          alt={{ label: "No se pudo recoger", onPress: onMissed }}
        />
      }
      footer={
        <>
          <Missing text={missing ?? "Foto y estado listos. La tienda lo revisa después."} ready={!missing} />
          <Action
            label="Recogí"
            icon={missing ? undefined : "ok"}
            disabled={Boolean(missing)}
            onPress={async () => {
              const item = await enqueue({
                kind: "picked_up",
                storeId: day.store.storeId,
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
        </>
      }
    >
      <Chip tone="ok" icon="ok" text="No cobras nada" />
      {pickup.said ? (
        <Note>
          <T size={15}>
            <T size={15} weight={700}>
              Lo que dijo {name}:{" "}
            </T>
            «{pickup.said}»
          </T>
        </Note>
      ) : null}
      <Card>
        <Products title="Recoges" day={day} lines={pickup.back} photoHeaders={photoHeaders} />
        {pickup.kind === "exchange" ? (
          <Products title="Dejas" day={day} lines={order.lines} photoHeaders={photoHeaders} />
        ) : null}
      </Card>
      <PhotoTaker
        what="de cómo está"
        ready="Foto de cómo está lista"
        sub="La tienda lo revisa después"
        photo={photo}
        onPhoto={setPhoto}
      />
      <Label>¿Cómo está?</Label>
      <Segments label="¿Cómo está?" value={condition} options={PICKUP_CONDITIONS} onChange={setCondition} />
    </Frame>
  )
}

/* ------------------------------------------------------------------ «No se entregó» */

function MissedScreen({ day, order, enqueue, onBack, onDone }: ScreenProps) {
  const theme = useTheme()
  const { currency, storeId } = day.store
  const name = firstName(order.customerName)
  const pickup = Boolean(order.pickup && !order.pickup.done)
  const [motive, setMotive] = useState<ReturnType<typeof missedChoices>[number]["value"] | null>(null)
  const [note, setNote] = useState("")
  const away = motive === "no_estaba"
  const trip = order.failedTrip
  const chosen = missedChoices(order).find((c) => c.value === motive)
  return (
    <Frame
      onBack={onBack}
      head={
        <Who
          label={`${pickup ? "No se pudo recoger" : "No se entregó"} · ${order.number}`}
          day={day}
          order={order}
          onBack={onBack}
        />
      }
      footer={
        <>
          <Missing
            text={chosen ? `Elegiste «${chosen.label.split(":")[0]}». ${away ? "Vuelve a salir mañana." : "Lo traes de vuelta."}` : "Elige qué pasó."}
            ready={Boolean(chosen)}
          />
          <Action
            label={pickup ? "Confirmar: no se pudo recoger" : "Confirmar: no se entregó"}
            kind="ink"
            disabled={!motive}
            onPress={async () => {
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
        </>
      }
    >
      <Choices label="¿Qué pasó?" value={motive} options={missedChoices(order)} onChange={setMotive} />
      {motive ? (
        <Card style={{ gap: 6 }}>
          <Label>Qué pasa</Label>
          <T size={15}>
            {away
              ? `Vuelve contigo y sale mañana. Sofi le avisa a ${name}.`
              : `Lo traes de vuelta a la tienda. Sofi le pregunta a ${name} si lo quiere otro día.`}
          </T>
          {trip ? (
            <T size={15} color={theme.muted}>
              {trip.cents > 0
                ? `El viaje (${money(trip.cents, currency)}) se suma a lo que ${name} paga, como dice la regla de la tienda.`
                : "El viaje lo asume la tienda."}
            </T>
          ) : null}
        </Card>
      ) : null}
      <Field
        label={away || !motive ? "Nota (opcional)" : `Lo que dijo ${name} (opcional)`}
        placeholder="Queda en la historia del pedido"
        autoComplete="off"
        maxLength={300}
        value={note}
        onChangeText={setNote}
      />
    </Frame>
  )
}
