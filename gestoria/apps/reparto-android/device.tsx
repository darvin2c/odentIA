import { nativeBuildVersion } from "expo-application"
import { randomUUID } from "expo-crypto"
import * as Location from "expo-location"
import * as Notifications from "expo-notifications"
import * as SecureStore from "expo-secure-store"
import { useCallback, useEffect, useRef, useState } from "react"
import { Alert, AppState, Linking, Platform, Text, View } from "react-native"
import type { CourierDay } from "../api/src/courier-view"
import { HttpError, request } from "./client"
import { Action, styles } from "./controls"
import {
  clearReminder,
  locationPermission,
  pauseReminder,
  startLocation,
  stopLocation,
} from "./location"
import { bindNotices, disableNotices } from "./notices"
import { Choices } from "./orders"
import { installUpdate, type Release } from "./update"

/**
 * Lo del celular mientras reparte: compartir la ubicación (solo con pedidos en la calle, es decir
 * después de «Salí»; con pausa), los avisos de entregas (si el servidor los tiene) y la
 * actualización de la app. Nada de esto frena las entregas.
 */

/** `ask`: todavía no se activó en esta salida; se activa sola al tener pedidos en la calle. */
export type TripMode = "ask" | "on" | "paused" | "off" | "other"
export type ServerMode = "on" | "paused" | "off" | "other"
type TripAction = "start" | "refresh" | "end" | "pause" | "resume"
type Reason = "none" | "lunch" | "personal"

interface TripAnswer {
  active: boolean
  token?: string
  expires?: string
  stores?: string[]
}

const DEVICE = "reparto.device"
const MODE = "reparto.trip-mode"
const NOTICE_TOKEN = "reparto.notice-token"
const NOTICE_LATER = "reparto.notice-later"
/** Avisos apagados, o un alta sin terminar: si queda un token, falta darlo de baja. */
const NOTICE_OFF = "reparto.notice-off"
const NOTICE_PENDING =
  "Ya no verás avisos en este celular. Falta confirmarlo con el servidor; se volverá a intentar."
const LOCATION_TASK = "courier-location"
const BUILD = Number(nativeBuildVersion) || 1

/** Las tiendas que lo pueden ver: las de los pedidos que lleva en la calle (la agencia no). */
export function routeStores(days: CourierDay[]): string[] {
  return days
    .filter((day) => day.orders.some((o) => o.step === "on_the_way" && o.trip !== "agency"))
    .map((day) => day.store.name)
}

/**
 * Qué hacer con pedidos en la calle, según lo de este celular y lo que dice el servidor. «pause» y
 * «end»: lo de este celular no llegó al servidor y se vuelve a enviar.
 */
export function nextTripStep(
  mode: TripMode,
  server: ServerMode,
): { adopt: TripMode } | "auto" | "verify" | "pause" | "end" | null {
  if (server === "other") return mode === "other" ? null : { adopt: "other" }
  if (mode === "on") return server === "on" ? "verify" : { adopt: server }
  if (mode === "ask") return server === "paused" ? { adopt: "paused" } : "auto"
  if (server !== "on") return null
  if (mode === "paused") return "pause"
  return mode === "off" ? "end" : null
}

/** Lo elegido, con el motivo de la pausa, vale por el día: al siguiente se vuelve a empezar. */
export function savedTrip(raw: string | null, today: string): { mode: TripMode; reason: Reason } {
  try {
    const saved = JSON.parse(raw ?? "") as { mode?: TripMode; day?: string; reason?: Reason }
    if (saved.day === today && saved.mode)
      return { mode: saved.mode, reason: saved.reason ?? "none" }
  } catch {
    // Sin nada guardado.
  }
  return { mode: "ask", reason: "none" }
}

/** Cambia al pausar, activar o salir: lo que estaba en camino ya no enciende nada. */
let tripTurn = 0
/** Cambia al apagar los avisos o salir de la cuenta: un alta en camino ya no vincula nada. */
let noticeTurn = 0
/** Se salió de la cuenta: nada se vuelve a encender solo. */
let closed = false

/** Una fila: cada trabajo empieza cuando termina el anterior, aunque ese haya fallado. */
function queue() {
  let last: Promise<unknown> = Promise.resolve()
  return <T,>(work: () => Promise<T>): Promise<T> => {
    const next = last.catch(() => undefined).then(work)
    last = next
    return next
  }
}
/** Los cambios del viaje llegan al servidor en el orden en que se hicieron. */
const tripQueue = queue()
/** Las altas y las bajas de avisos, igual. */
const noticeQueue = queue()

async function deviceId(): Promise<string> {
  const saved = await SecureStore.getItemAsync(DEVICE)
  if (saved) return saved
  const id = randomUUID()
  await SecureStore.setItemAsync(DEVICE, id)
  return id
}

async function timed<T>(path: string, init: RequestInit = {}): Promise<T> {
  const abort = new AbortController()
  let timeout: ReturnType<typeof setTimeout> | undefined
  const late = new Promise<never>((_, reject) => {
    timeout = setTimeout(() => {
      abort.abort()
      reject(new HttpError(0, "El servidor no respondió."))
    }, 20_000)
  })
  try {
    return await Promise.race([request<T>(path, { ...init, signal: abort.signal }), late])
  } finally {
    clearTimeout(timeout)
  }
}

function changeTrip(action: TripAction, reason: Reason = "none"): Promise<TripAnswer> {
  return tripQueue(async () =>
    timed<TripAnswer>("/api/courier/trip", {
      method: "POST",
      body: JSON.stringify({ action, device: await deviceId(), version: BUILD, reason }),
    }),
  )
}

/** La pausa o el cierre que el servidor todavía no tiene; la pausa conserva su motivo. */
export async function resendTrip(step: "pause" | "end", reason: Reason): Promise<void> {
  await changeTrip(step, step === "pause" ? reason : "none")
}

/** Sin sesión no queda nada que avisar al servidor. */
async function unlessSignedOut(work: Promise<unknown>): Promise<void> {
  try {
    await work
  } catch (error) {
    if (!(error instanceof HttpError && error.status === 401)) throw error
  }
}

/** Da de baja en el servidor lo que quedó apagado. Devuelve si había algo y ya se hizo. */
export function removeNotices(): Promise<boolean> {
  return noticeQueue(async () => {
    if (!(await SecureStore.getItemAsync(NOTICE_OFF))) return false
    const token = await SecureStore.getItemAsync(NOTICE_TOKEN)
    if (!token) return false
    await unlessSignedOut(
      timed("/api/courier/native-device", { method: "DELETE", body: JSON.stringify({ token }) }),
    )
    await SecureStore.deleteItemAsync(NOTICE_TOKEN)
    return true
  })
}

export async function forgetNotices(): Promise<void> {
  noticeTurn++
  // Primero la intención y el celular: desde ya no se muestra ningún aviso ni se activan solos.
  await SecureStore.setItemAsync(NOTICE_OFF, "1")
  await disableNotices()
  await removeNotices()
}

/**
 * Antes de salir de la cuenta: deja de compartir y de avisar en este celular, y se lo dice al
 * servidor. Si falla (sin señal), lo del celular ya está apagado y se puede volver a intentar.
 */
export async function disableDevice(): Promise<void> {
  closed = true
  tripTurn++
  // Cada cosa se intenta aunque otra falle.
  const results = await Promise.allSettled([
    stopLocation(),
    clearReminder(),
    unlessSignedOut(changeTrip("end")),
    forgetNotices(),
  ])
  const failed = results.find((result) => result.status === "rejected")
  if (failed) throw failed.reason
  await SecureStore.deleteItemAsync(MODE)
  await SecureStore.deleteItemAsync(NOTICE_LATER)
}

export function DeviceTools({ days }: { days: CourierDay[] }) {
  // Antes que los efectos de adentro: con la pantalla de nuevo abierta, vuelve a funcionar.
  useState(() => {
    closed = false
  })
  const release = useRelease()
  return (
    <View style={{ gap: 12 }}>
      <UpdateNotice release={release} />
      <NoticeSettings available={Boolean(release?.notices)} />
      <Trip days={days} />
    </View>
  )
}

/* ------------------------------------------------------------------------ ubicación */

/** La primera vez, antes de que Android pregunte, se dice quién la ve. */
function explain(names: string): Promise<boolean> {
  return new Promise((resolve) =>
    Alert.alert(
      "Tu ubicación durante el reparto",
      `Mientras llevas sus pedidos, ${names} puede ver tu ubicación. Puedes pausarla cuando quieras.`,
      [
        { text: "Ahora no", onPress: () => resolve(false) },
        { text: "Continuar", onPress: () => resolve(true) },
      ],
    ),
  )
}

/** Algunos celulares cortan la ubicación con la pantalla apagada. */
function tellInterrupted() {
  const brand = Platform.OS === "android" ? Platform.constants.Brand : ""
  if (!/xiaomi|redmi|poco|huawei|honor|oppo|vivo|samsung/i.test(brand)) return
  Alert.alert(
    `Ubicación en tu ${brand}`,
    "Si se cortó con la pantalla apagada, abre los ajustes de Reparto y revisa Batería. Según el modelo puede aparecer «Sin restricciones» o «Inicio automático».",
    [{ text: "Cerrar" }, { text: "Abrir ajustes", onPress: () => void Linking.openSettings() }],
  )
}

function Trip({ days }: { days: CourierDay[] }) {
  const stores = routeStores(days)
  const names = stores.join(" y ")
  const today = days[0]?.today ?? ""
  const [mode, setMode] = useState<TripMode | null>(null)
  const [offline, setOffline] = useState(false)
  const [problem, setProblem] = useState("")
  const [pausing, setPausing] = useState(false)
  const [reason, setReason] = useState<Reason>("none")
  /** Lo último, para lo que corre solo (sin esperar a volver a dibujar). */
  const now = useRef({
    names,
    today,
    mode: "ask" as TripMode,
    reason: "none" as Reason,
    loaded: false,
  })
  now.current.names = names
  now.current.today = today
  const busy = useRef(false)
  /** Mientras la persona activa, este celular todavía no dice «on»: no se revisa nada. */
  const activating = useRef(false)
  /** Las tiendas que dice el aviso fijo de Android. */
  const shared = useRef<string | null>(null)

  const save = useCallback(async (next: TripMode, why: Reason = "none") => {
    now.current.mode = next
    now.current.reason = why
    setMode(next)
    await SecureStore.setItemAsync(
      MODE,
      JSON.stringify({ mode: next, day: now.current.today, reason: why }),
    )
  }, [])

  /** Pide el viaje al servidor y enciende la ubicación; quien llama ya tiene el permiso. */
  const start = useCallback(
    async (action: "start" | "refresh" | "resume", turn: number) => {
      const stale = () => closed || turn !== tripTurn
      if (stale()) return
      try {
        await clearReminder()
        const trip = await changeTrip(action)
        if (stale()) return
        if (!trip.active || !trip.token || !trip.expires || !trip.stores) {
          setProblem("Tu salida está pendiente. La ubicación se activa cuando llegue a la tienda.")
          return
        }
        await startLocation({ token: trip.token, expires: trip.expires, stores: trip.stores })
        if (stale()) return await stopLocation()
        shared.current = now.current.names
        setProblem("")
        await save("on")
      } catch (error) {
        if (stale()) return
        // Sin señal queda como estaba y se vuelve a intentar.
        if (error instanceof HttpError && error.status === 0) {
          setProblem("Sin señal. Tus entregas siguen disponibles.")
          return
        }
        await stopLocation()
        await save("off")
        setProblem("No pudimos activar tu ubicación. Tus entregas siguen disponibles.")
      }
    },
    [save],
  )

  const cycle = useCallback(async () => {
    const current = now.current
    // Sin la lista del día no se sabe si lleva algo: no se enciende ni se apaga.
    if (!current.loaded || !current.today || closed || busy.current || activating.current) return
    if (AppState.currentState !== "active") return
    busy.current = true
    try {
      if (!current.names) {
        if (current.mode === "ask") return
        const sharing = current.mode === "on" || current.mode === "paused"
        tripTurn++
        setPausing(false)
        setProblem("")
        await save("ask")
        if (!sharing) return
        await stopLocation()
        await clearReminder()
        // Sin señal, el servidor lo cierra solo al ver que ya no lleva pedidos.
        await changeTrip("end").catch(() => undefined)
        return
      }
      const turn = tripTurn
      const device = await deviceId()
      // Lo que ya va en camino llega antes de preguntar cómo está.
      await tripQueue(async () => undefined)
      let server: ServerMode
      try {
        server = (await timed<{ mode: ServerMode }>(`/api/courier/trip/status?device=${device}`))
          .mode
      } catch (error) {
        setOffline(error instanceof HttpError && error.status === 0)
        return
      }
      setOffline(false)
      if (closed || turn !== tripTurn) return
      const step = nextTripStep(now.current.mode, server)
      if (step === "auto") {
        const permission = await Location.getForegroundPermissionsAsync()
        const wants = permission.granted || (await explain(now.current.names))
        const granted = wants && (await locationPermission())
        if (closed || turn !== tripTurn) return
        if (granted) await start("start", turn)
        else await save("off")
      } else if (step === "verify") {
        const running = await Location.hasStartedLocationUpdatesAsync(LOCATION_TASK)
        if (!running) {
          tellInterrupted()
          await start("refresh", turn)
        } else if (shared.current !== null && shared.current !== now.current.names)
          await start("refresh", turn)
        else shared.current = now.current.names
      } else if (step === "pause" || step === "end") {
        await stopLocation()
        try {
          await resendTrip(step, now.current.reason)
          if (step === "pause" && turn === tripTurn) setProblem("")
        } catch {
          // Se repite en la próxima vuelta.
        }
      } else if (step) {
        await stopLocation()
        await save(step.adopt)
      }
    } catch {
      setProblem("No pudimos revisar tu ubicación. Tus entregas siguen disponibles.")
    } finally {
      busy.current = false
    }
  }, [save, start])

  useEffect(() => {
    if (!today) return
    let alive = true
    void SecureStore.getItemAsync(MODE)
      .catch(() => null)
      .then((raw) => {
        if (!alive) return
        const found = savedTrip(raw, today)
        now.current.mode = found.mode
        now.current.reason = found.reason
        now.current.loaded = true
        setMode(found.mode)
        void cycle()
      })
    return () => {
      alive = false
    }
  }, [today, cycle])

  useEffect(() => {
    void cycle()
  }, [names, cycle])

  useEffect(() => {
    const every = setInterval(() => void cycle(), 20_000)
    const state = AppState.addEventListener("change", (next) => {
      if (next === "active") void cycle()
    })
    return () => {
      clearInterval(every)
      state.remove()
    }
  }, [cycle])

  /** «Activar ubicación» y «Reanudar»: con el permiso, desde este celular. */
  async function activate() {
    const turn = ++tripTurn
    activating.current = true
    try {
      setProblem("")
      if (!(await locationPermission())) return await save("off")
      await start(now.current.mode === "paused" ? "resume" : "start", turn)
    } finally {
      activating.current = false
    }
  }

  async function pause() {
    tripTurn++
    // La pausa queda anotada ya, con su motivo: si no llega al servidor, se vuelve a enviar.
    await Promise.all([save("paused", reason), stopLocation()])
    await pauseReminder().catch(() => undefined)
    setPausing(false)
    setProblem("")
    try {
      await changeTrip("pause", reason)
    } catch {
      setProblem("Dejaste de enviar puntos. Sin señal, la tienda aún no ve la pausa.")
    }
  }

  if (!names || !mode) return null
  return (
    <View style={styles.card}>
      {mode === "on" ? (
        <>
          <Text accessibilityLiveRegion="polite" style={styles.body}>
            {offline
              ? "Sin señal. La tienda ve tu último punto."
              : `${names} ve dónde estás hasta tu última entrega.`}
          </Text>
          {pausing ? (
            <>
              <Text style={styles.body}>
                ¿Pausar tu ubicación? La tienda verá tu último punto y la hora.
              </Text>
              <Choices<Reason>
                label="Motivo"
                value={reason}
                options={[
                  { value: "none", label: "Prefiero no decir" },
                  { value: "lunch", label: "Almuerzo" },
                  { value: "personal", label: "Algo personal" },
                ]}
                onChange={setReason}
              />
              <Action label="Confirmar pausa" onPress={pause} />
              <Action label="Seguir compartiendo" secondary onPress={() => setPausing(false)} />
            </>
          ) : (
            <Action label="Pausar" secondary onPress={() => setPausing(true)} />
          )}
        </>
      ) : (
        <>
          <Text accessibilityLiveRegion="polite" style={styles.body}>
            {mode === "paused"
              ? "Tu ubicación está en pausa."
              : mode === "other"
                ? "Compartes desde otro celular."
                : mode === "off"
                  ? "No compartes tu ubicación."
                  : `Mientras llevas sus pedidos, ${names} puede ver tu ubicación. Puedes pausarla cuando quieras.`}
          </Text>
          <Action
            label={mode === "paused" ? "Reanudar" : "Activar ubicación"}
            secondary
            onPress={activate}
          />
          {mode === "ask" ? (
            <Action
              label="Ahora no"
              secondary
              onPress={() => {
                tripTurn++
                return save("off")
              }}
            />
          ) : null}
        </>
      )}
      {problem ? (
        <Text accessibilityRole="alert" style={styles.body}>
          {problem}
        </Text>
      ) : null}
    </View>
  )
}

/* ------------------------------------------------------------------------ versión */

type Published = Release & { notices: boolean }

const getRelease = () => timed<Published>("/api/courier/app-version")

/** La versión publicada: se mira al abrir y al volver a la app. */
function useRelease() {
  const [release, setRelease] = useState<Published | null>(null)
  useEffect(() => {
    let alive = true
    const load = () =>
      void getRelease()
        .then((found) => alive && setRelease(found))
        // Sin señal no se ofrece nada.
        .catch(() => undefined)
    load()
    const state = AppState.addEventListener("change", (next) => {
      if (next === "active") load()
    })
    return () => {
      alive = false
      state.remove()
    }
  }, [])
  return release
}

function UpdateNotice({ release }: { release: Published | null }) {
  if (!release?.url || release.latest <= BUILD) return null
  return (
    <View style={styles.card}>
      <Text style={styles.body}>
        {release.minimum > BUILD
          ? "Tu app es antigua y ya no comparte tu ubicación."
          : "Hay una versión nueva de Reparto."}
      </Text>
      {release.notes ? <Text style={styles.body}>{release.notes}</Text> : null}
      {process.env.EXPO_PUBLIC_DISTRIBUTION === "play" ? (
        // La versión de Google Play no se instala sola.
        <Text style={styles.body}>Actualiza Reparto desde Google Play.</Text>
      ) : (
        <Action
          label="Actualizar"
          onPress={async () => {
            const latest = await getRelease()
            if (latest.latest > BUILD) await installUpdate(latest)
          }}
        />
      )}
    </View>
  )
}

/* ------------------------------------------------------------------------ avisos */

/**
 * Anota este celular para los avisos y lo deja vinculado. Devuelve si quedó activo. Con `ask` lo
 * pide la persona y Android pregunta el permiso; sin él, nunca vuelve a activar lo apagado.
 */
export async function registerNotices(ask: boolean): Promise<"on" | "denied" | "unavailable"> {
  const turn = noticeTurn
  const stale = () => closed || turn !== noticeTurn
  if (stale()) return "unavailable"
  await Notifications.setNotificationChannelAsync("deliveries", {
    name: "Entregas",
    importance: Notifications.AndroidImportance.DEFAULT,
  })
  const permission = ask
    ? await Notifications.requestPermissionsAsync()
    : await Notifications.getPermissionsAsync()
  if (!permission.granted) return "denied"
  const { data: token } = await Notifications.getDevicePushTokenAsync()
  return noticeQueue(async () => {
    if (stale()) return "unavailable"
    // Lo que pide la persona queda como apagado hasta que el alta termine: a medias, se da de baja.
    if (ask) await SecureStore.setItemAsync(NOTICE_OFF, "1")
    else if (await SecureStore.getItemAsync(NOTICE_OFF)) return "unavailable"
    // Antes del POST: aunque la respuesta se pierda, siempre se puede dar de baja.
    await SecureStore.setItemAsync(NOTICE_TOKEN, String(token))
    if (stale()) return "unavailable"
    const result = await timed<{ active: boolean; device?: string }>("/api/courier/native-device", {
      method: "POST",
      body: JSON.stringify({ token }),
    })
    if (stale() || !result.active || !result.device) return "unavailable"
    await bindNotices(result.device)
    if (stale()) {
      await disableNotices()
      return "unavailable"
    }
    await SecureStore.deleteItemAsync(NOTICE_OFF)
    return "on"
  })
}

/** Los avisos de entregas son opcionales: sin ellos en el servidor, no se ofrecen. */
function NoticeSettings({ available }: { available: boolean }) {
  const [state, setState] = useState<{ registered: boolean; later: boolean } | null>(null)
  const [problem, setProblem] = useState("")

  useEffect(() => {
    let alive = true
    void Promise.all([
      SecureStore.getItemAsync(NOTICE_TOKEN),
      SecureStore.getItemAsync(NOTICE_LATER),
      SecureStore.getItemAsync(NOTICE_OFF),
    ])
      .then(
        ([token, later, off]) =>
          alive && setState({ registered: Boolean(token) && !off, later: Boolean(later) }),
      )
      .catch(() => undefined)
    return () => {
      alive = false
    }
  }, [])

  // Una baja que no llegó se repite al abrir, al volver a la app y mientras siga abierta.
  useEffect(() => {
    let alive = true
    const retry = () =>
      void removeNotices()
        .then((done) => {
          if (done && alive) setProblem((old) => (old === NOTICE_PENDING ? "" : old))
        })
        .catch(() => undefined)
    retry()
    const every = setInterval(retry, 20_000)
    const app = AppState.addEventListener("change", (next) => {
      if (next === "active") retry()
    })
    return () => {
      alive = false
      clearInterval(every)
      app.remove()
    }
  }, [])

  const registered = state?.registered ?? false
  useEffect(() => {
    // El token puede cambiar: se vuelve a anotar sin preguntar nada.
    if (available && registered) void registerNotices(false).catch(() => undefined)
  }, [available, registered])

  if (!state || (!available && !registered && !problem)) return null

  async function enable() {
    setProblem("")
    try {
      const result = await registerNotices(true)
      if (result === "on") setState({ registered: true, later: false })
      else
        setProblem(
          result === "denied"
            ? "Los avisos están apagados. Puedes activarlos en los ajustes de Reparto."
            : "Los avisos todavía no están disponibles.",
        )
    } catch {
      setProblem("No pudimos activar los avisos. Puedes seguir repartiendo.")
    }
  }

  return (
    <View style={{ gap: 8 }}>
      {registered ? (
        <Action
          label="Apagar avisos de entregas"
          secondary
          onPress={async () => {
            setProblem("")
            try {
              await forgetNotices()
            } catch (error) {
              if (!(error instanceof HttpError)) {
                setProblem("No pudimos apagar los avisos. Vuelve a intentar.")
                return
              }
              setProblem(NOTICE_PENDING)
            }
            setState({ registered: false, later: true })
            await SecureStore.setItemAsync(NOTICE_LATER, "1")
          }}
        />
      ) : (
        <>
          <Action label="Activar avisos de entregas" secondary onPress={enable} />
          {state.later ? null : (
            <Action
              label="Ahora no"
              secondary
              onPress={async () => {
                await SecureStore.setItemAsync(NOTICE_LATER, "1")
                setState({ registered: false, later: true })
              }}
            />
          )}
        </>
      )}
      {problem ? (
        <Text accessibilityRole="alert" style={styles.body}>
          {problem}
        </Text>
      ) : null}
    </View>
  )
}
