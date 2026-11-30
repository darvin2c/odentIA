import { nativeBuildVersion } from "expo-application"
import { randomUUID } from "expo-crypto"
import * as Location from "expo-location"
import * as Notifications from "expo-notifications"
import * as SecureStore from "expo-secure-store"
import { useCallback, useEffect, useRef, useState } from "react"
import { getBatteryLevelAsync } from "expo-battery"
import { AppState, Linking, Platform } from "react-native"
import type { CourierDay } from "../api/src/courier-view"
import { ask } from "./ask"
import { HttpError, request } from "./client"
import {
  clearReminder,
  LOW_BATTERY,
  locationPermission,
  pauseReminder,
  startLocation,
  stopLocation,
} from "./location"
import { bindNotices, disableNotices } from "./notices"
import type { Release } from "./update"

/**
 * Lo del celular mientras reparte: compartir la ubicación (solo con pedidos en la calle, es decir
 * después de «Salí»; con pausa), los avisos de entregas (si el servidor los tiene) y la
 * actualización de la app. Nada de esto frena las entregas. Aquí está la lógica, siempre montada
 * (`useTrip`, `useNotices`, `useRelease`); lo que se ve va en la franja de «Hoy» y en «Yo».
 */

/** `ask`: todavía no se activó en esta salida; se activa sola al tener pedidos en la calle. */
export type TripMode = "ask" | "on" | "paused" | "off" | "other"
export type ServerMode = "on" | "paused" | "off" | "other"
type TripAction = "start" | "refresh" | "end" | "pause" | "resume"
export type Reason = "none" | "lunch" | "personal"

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
export const BUILD = Number(nativeBuildVersion) || 1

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

/** Desde cuándo está en pausa, si se pausó hoy en este celular. */
export function savedSince(raw: string | null, today: string): string | null {
  try {
    const saved = JSON.parse(raw ?? "") as { mode?: TripMode; day?: string; since?: string }
    if (saved.day === today && saved.mode === "paused" && typeof saved.since === "string")
      return saved.since
  } catch {
    // Sin nada guardado.
  }
  return null
}

/** Cambia al pausar, activar o salir: lo que estaba en camino ya no enciende nada. */
let tripTurn = 0
/** Cambia al apagar los avisos o salir de la cuenta: un alta en camino ya no vincula nada. */
let noticeTurn = 0
/** Se salió de la cuenta: nada se vuelve a encender solo. */
let closed = false

/** Con la pantalla de trabajo abierta otra vez, vuelve a funcionar. */
export function openDevice() {
  closed = false
}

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

/* ------------------------------------------------------------------------ ubicación */

/**
 * La primera vez, antes de que Android pregunte, la pantalla «Tu ubicación, solo durante el
 * reparto» dice quién la ve (`asks.tsx`).
 */
function explain(names: string): Promise<boolean> {
  return ask({ kind: "location", names })
}

/** Algunos celulares cortan la ubicación con la pantalla apagada. */
function tellInterrupted() {
  const brand = Platform.OS === "android" ? Platform.constants.Brand : ""
  if (!/xiaomi|redmi|poco|huawei|honor|oppo|vivo|samsung/i.test(brand)) return
  void ask({ kind: "interrupted", brand }).then((yes) => {
    if (yes) void Linking.openSettings()
  })
}

/**
 * Cuando el servidor no abre el viaje (pasadas las 23:00 de la tienda, o sin pedidos en la calle
 * todavía), no se vuelve a pedir en cada vuelta: se espera este rato.
 */
export const TRIP_RETRY_MS = 2 * 60_000

/** Si ya toca volver a pedir el viaje que el servidor no abrió. */
export function mayRetryTrip(refusedAt: number | null, now: number): boolean {
  return refusedAt === null || now - refusedAt >= TRIP_RETRY_MS
}

/** Lee la batería sin frenar nada: sin respuesta, no se dice que está baja. */
async function batteryLow(): Promise<boolean> {
  const level = await getBatteryLevelAsync().catch(() => -1)
  return level >= 0 && level < LOW_BATTERY
}

export interface Trip {
  /** Las tiendas que lo ven ahora («Calzados Rosa y Hoja Viva»); vacío sin pedidos en la calle. */
  names: string
  /** null mientras lee lo guardado. */
  mode: TripMode | null
  offline: boolean
  problem: string
  reason: Reason
  /** Desde cuándo está en pausa (ISO), si se sabe: «en pausa desde las 3:20 p. m.». */
  pausedSince: string | null
  /** Batería bajo el 15 %: el punto va cada 2 minutos y la franja lo dice. */
  lowBattery: boolean
  setReason: (reason: Reason) => void
  pause: () => Promise<void>
  activate: () => Promise<void>
  later: () => Promise<void>
}

/**
 * La ubicación del viaje: se enciende sola con pedidos en la calle y se apaga al terminar. Va
 * siempre montada (aunque se vea otra pestaña): lo que se ve es la franja de «Hoy».
 */
export function useTrip(days: CourierDay[]): Trip {
  const stores = routeStores(days)
  const names = stores.join(" y ")
  const today = days[0]?.today ?? ""
  const [mode, setMode] = useState<TripMode | null>(null)
  const [offline, setOffline] = useState(false)
  const [problem, setProblem] = useState("")
  const [reason, setReason] = useState<Reason>("none")
  const [pausedSince, setPausedSince] = useState<string | null>(null)
  const [lowBattery, setLowBattery] = useState(false)
  /** Lo último, para lo que corre solo (sin esperar a volver a dibujar). */
  const now = useRef({
    names,
    today,
    mode: "ask" as TripMode,
    reason: "none" as Reason,
    since: null as string | null,
    loaded: false,
  })
  now.current.names = names
  now.current.today = today
  const busy = useRef(false)
  /** Cuándo el servidor no abrió el viaje: no se vuelve a pedir en cada vuelta. */
  const refused = useRef<number | null>(null)
  /** Mientras la persona activa, este celular todavía no dice «on»: no se revisa nada. */
  const activating = useRef(false)
  /** Las tiendas que dice el aviso fijo de Android. */
  const shared = useRef<string | null>(null)

  const save = useCallback(
    async (next: TripMode, why: Reason = "none", since: string | null = null) => {
      // La hora de la pausa se queda mientras siga en pausa; otro modo la borra.
      const at = next === "paused" ? (since ?? now.current.since ?? new Date().toISOString()) : null
      now.current.mode = next
      now.current.reason = why
      now.current.since = at
      setMode(next)
      setPausedSince(at)
      await SecureStore.setItemAsync(
        MODE,
        JSON.stringify({ mode: next, day: now.current.today, reason: why, since: at }),
      )
    },
    [],
  )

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
          refused.current = Date.now()
          setProblem(
            "Ahora no se comparte tu ubicación: la tienda la recibe con pedidos en camino y hasta las 11 p. m. Tus entregas siguen disponibles.",
          )
          return
        }
        refused.current = null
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
      /** Desde cuándo la pausa, si el servidor lo dice (la pausa pudo hacerse en otra sesión). */
      let since: string | null = null
      try {
        const status = await timed<{ mode: ServerMode; pausedAt?: string | null }>(
          `/api/courier/trip/status?device=${device}`,
        )
        server = status.mode
        since = status.pausedAt ?? null
      } catch (error) {
        setOffline(error instanceof HttpError && error.status === 0)
        return
      }
      setOffline(false)
      // Con poca batería el punto va cada 2 minutos (`location.ts`): la franja lo dice.
      setLowBattery(server === "on" && (await batteryLow()))
      if (closed || turn !== tripTurn) return
      const step = nextTripStep(now.current.mode, server)
      if (step === "auto") {
        // El servidor no abrió el viaje hace poco: no se insiste en cada vuelta.
        if (!mayRetryTrip(refused.current, Date.now())) return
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
        await save(step.adopt, "none", since)
      } else if (now.current.mode === "paused" && since && !now.current.since)
        await save("paused", now.current.reason, since)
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
        now.current.since = savedSince(raw, today)
        now.current.loaded = true
        setMode(found.mode)
        setPausedSince(now.current.since)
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

  /** «Activar» y «Reanudar»: con el permiso, desde este celular. */
  const activate = useCallback(async () => {
    const turn = ++tripTurn
    activating.current = true
    try {
      setProblem("")
      if (!(await locationPermission())) return await save("off")
      await start(now.current.mode === "paused" ? "resume" : "start", turn)
    } finally {
      activating.current = false
    }
  }, [save, start])

  const pause = useCallback(async () => {
    tripTurn++
    // La pausa queda anotada ya, con su motivo: si no llega al servidor, se vuelve a enviar.
    await Promise.all([save("paused", reason), stopLocation()])
    await pauseReminder().catch(() => undefined)
    setProblem("")
    try {
      await changeTrip("pause", reason)
    } catch {
      setProblem("Dejaste de enviar puntos. Sin señal, la tienda aún no ve la pausa.")
    }
  }, [reason, save])

  const later = useCallback(async () => {
    tripTurn++
    await save("off")
  }, [save])

  return {
    names,
    mode,
    offline,
    problem,
    reason,
    pausedSince,
    lowBattery,
    setReason,
    pause,
    activate,
    later,
  }
}

/* ------------------------------------------------------------------------ versión */

export type Published = Release & { notices: boolean }

export const getRelease = () => timed<Published>("/api/courier/app-version")

/** La versión publicada: se mira al abrir y al volver a la app. */
export function useRelease() {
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

/** Hay un APK nuevo: «antigua» si esta versión ya no comparte la ubicación. */
export function updateState(release: Published | null): "none" | "new" | "old" {
  if (!release?.url || release.latest <= BUILD) return "none"
  return release.minimum > BUILD ? "old" : "new"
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

export interface NoticeState {
  /** Los avisos existen en el servidor o quedó algo de antes que mostrar. */
  shown: boolean
  on: boolean
  problem: string
  enable: () => Promise<void>
  disable: () => Promise<void>
}

/**
 * Los avisos de entregas son opcionales: sin ellos en el servidor, no se ofrecen. Va siempre
 * montado (repite las bajas que no llegaron); el interruptor está en «Yo».
 */
export function useNotices(available: boolean): NoticeState {
  const [state, setState] = useState<{ registered: boolean } | null>(null)
  const [problem, setProblem] = useState("")

  useEffect(() => {
    let alive = true
    void Promise.all([SecureStore.getItemAsync(NOTICE_TOKEN), SecureStore.getItemAsync(NOTICE_OFF)])
      .then(([token, off]) => alive && setState({ registered: Boolean(token) && !off }))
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

  const enable = useCallback(async () => {
    setProblem("")
    try {
      const result = await registerNotices(true)
      if (result === "on") setState({ registered: true })
      else
        setProblem(
          result === "denied"
            ? "Los avisos están apagados. Puedes activarlos en los ajustes de Reparto."
            : "Los avisos todavía no están disponibles.",
        )
    } catch {
      setProblem("No pudimos activar los avisos. Puedes seguir repartiendo.")
    }
  }, [])

  const disable = useCallback(async () => {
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
    setState({ registered: false })
    await SecureStore.setItemAsync(NOTICE_LATER, "1")
  }, [])

  return {
    shown: Boolean(state) && (available || registered || Boolean(problem)),
    on: registered,
    problem,
    enable,
    disable,
  }
}
