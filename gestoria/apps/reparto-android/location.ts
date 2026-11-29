import { nativeBuildVersion } from "expo-application"
import { getBatteryLevelAsync, isBatteryOptimizationEnabledAsync } from "expo-battery"
import { startActivityAsync } from "expo-intent-launcher"
import * as Location from "expo-location"
import * as Notifications from "expo-notifications"
import * as SecureStore from "expo-secure-store"
import * as TaskManager from "expo-task-manager"
import { Alert, AppState, Linking } from "react-native"
import { HttpError, request } from "./client"
import { API } from "./update"

const TASK = "courier-location"
const KEY = "courier.trip"
interface Trip {
  token: string
  expires: string
  stores: string[]
}

/** Cambia al activar o apagar: una renovación que venía en camino ya no guarda ni apaga nada. */
let turn = 0

export async function stopLocation() {
  turn++
  await SecureStore.deleteItemAsync(KEY)
  if (await Location.hasStartedLocationUpdatesAsync(TASK))
    await Location.stopLocationUpdatesAsync(TASK)
}

async function options(low: boolean, stores: string[]) {
  await Location.startLocationUpdatesAsync(TASK, {
    accuracy: low ? Location.Accuracy.Balanced : Location.Accuracy.High,
    timeInterval: low ? 120000 : 30000,
    distanceInterval: 50,
    foregroundService: {
      notificationTitle: "Compartes tu ubicación con " + stores.join(" y "),
      notificationBody: "Hasta tu última entrega. Abre Reparto para pausar.",
      killServiceOnDestroy: true,
    },
  })
}
/**
 * El token del viaje solo manda puntos y vence pronto: otro se pide con la sesión de la cuenta.
 * Sin señal o con el servidor caído se sigue y se vuelve a intentar con el próximo punto.
 */
async function renew(trip: Trip, owner: number): Promise<string | undefined> {
  // El identificador de este celular lo guarda `device.tsx`.
  const device = await SecureStore.getItemAsync("reparto.device")
  try {
    const next = await request<{ active: boolean; token?: string; stores?: string[] }>(
      "/api/courier/trip",
      {
        method: "POST",
        body: JSON.stringify({ action: "refresh", device, version: Number(nativeBuildVersion) }),
      },
    )
    if (owner !== turn) return
    if (!next.active || !next.token) {
      await stopLocation()
      return
    }
    // `expires` no cambia: el cierre del viaje nunca se alarga.
    const renewed = { ...trip, token: next.token, stores: next.stores ?? trip.stores }
    await SecureStore.setItemAsync(KEY, JSON.stringify(renewed))
    return next.token
  } catch (error) {
    if (owner !== turn) return
    if (error instanceof HttpError && [401, 403, 409].includes(error.status)) await stopLocation()
  }
}

let lastSent = 0
let lowMode = false
async function sendPoint(point: Location.LocationObject | undefined, owner: number) {
  if (owner !== turn) return
  const raw = await SecureStore.getItemAsync(KEY)
  const trip: Trip | null = raw ? JSON.parse(raw) : null
  if (!trip || Date.parse(trip.expires) <= Date.now()) return stopLocation()
  if (!point || Date.now() - point.timestamp > 60000 || point.coords.accuracy == null) return
  const battery = await getBatteryLevelAsync().catch(() => -1)
  const low = battery >= 0 && battery < 0.15
  if (low !== lowMode && AppState.currentState === "active") {
    lowMode = low
    await options(low, trip.stores)
  }
  if (point.timestamp - lastSent < (low ? 120000 : 30000)) return
  if (owner !== turn) return
  lastSent = point.timestamp
  const body = JSON.stringify({
    lat: point.coords.latitude,
    lng: point.coords.longitude,
    accuracy: point.coords.accuracy,
    batteryLow: low,
    mocked: point.mocked ?? false,
    recordedAt: new Date(point.timestamp).toISOString(),
    version: Number(nativeBuildVersion),
  })
  const send = (token: string) =>
    fetch(API + "/api/courier/location", {
      method: "POST",
      headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" },
      body,
    }).catch(() => null)
  const response = await send(trip.token)
  if (response?.status !== 403) return
  const refused = await response.json().catch(() => null)
  if (owner !== turn) return
  if (refused?.error?.code === "UPDATE_REQUIRED" || refused?.code === "UPDATE_REQUIRED")
    return stopLocation()
  const token = await renew(trip, owner)
  // Una sola vez: si el token nuevo tampoco sirve, el próximo punto vuelve a preguntar.
  if (token && owner === turn) await send(token)
}

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(TASK, async ({ data }) =>
  sendPoint(data?.locations.at(-1), turn),
)

export async function locationPermission() {
  const result = await Location.requestForegroundPermissionsAsync()
  if (!result.granted) {
    if (!result.canAskAgain)
      Alert.alert("Ubicación apagada", "Puedes activarla en los ajustes de Reparto.", [
        { text: "Ahora no" },
        { text: "Abrir ajustes", onPress: () => void Linking.openSettings() },
      ])
    return false
  }
  if (
    !(await SecureStore.getItemAsync("courier.backgroundAsked")) &&
    !(await Location.getBackgroundPermissionsAsync()).granted
  ) {
    await SecureStore.setItemAsync("courier.backgroundAsked", "1")
    await new Promise<void>((resolve) =>
      Alert.alert(
        "Para seguir con el celular en el bolsillo",
        "En Ajustes puedes permitir la ubicación todo el tiempo durante tu reparto.",
        [
          { text: "Ahora no", onPress: () => resolve() },
          {
            text: "Ir a Ajustes",
            onPress: () => {
              void Location.requestBackgroundPermissionsAsync().finally(resolve)
            },
          },
        ],
      ),
    )
  }
  if (
    !(await SecureStore.getItemAsync("courier.batteryAsked")) &&
    (await isBatteryOptimizationEnabledAsync())
  ) {
    await SecureStore.setItemAsync("courier.batteryAsked", "1")
    Alert.alert(
      "Batería durante el reparto",
      "Para que Android siga compartiendo con la pantalla apagada, puedes ajustar el ahorro de batería de Reparto.",
      [
        { text: "Ahora no" },
        {
          text: "Abrir ajustes",
          onPress: () =>
            void startActivityAsync("android.settings.IGNORE_BATTERY_OPTIMIZATION_SETTINGS").catch(
              () => Linking.openSettings(),
            ),
        },
      ],
    )
  }
  return true
}

export async function startLocation(trip: Trip) {
  if (
    !/^[\w-]{43}$/.test(trip.token) ||
    !Array.isArray(trip.stores) ||
    !(Date.parse(trip.expires) > Date.now())
  )
    return
  turn++
  await SecureStore.setItemAsync(KEY, JSON.stringify(trip))
  try {
    await options(lowMode, trip.stores)
    // Marca también el punto de partida si el repartidor todavía no se movió.
    const owner = turn
    void Location.getCurrentPositionAsync({
      accuracy: lowMode ? Location.Accuracy.Balanced : Location.Accuracy.High,
    })
      .then((point) => sendPoint(point, owner))
      .catch(() => undefined)
  } catch (error) {
    await stopLocation()
    throw error
  }
}
export async function pauseReminder() {
  const old = await SecureStore.getItemAsync("courier.reminder")
  if (old) await Notifications.cancelScheduledNotificationAsync(old)
  const id = await Notifications.scheduleNotificationAsync({
    content: {
      title: "Tu ubicación sigue en pausa",
      body: "Abre Reparto cuando quieras reanudarla.",
    },
    trigger: { type: Notifications.SchedulableTriggerInputTypes.TIME_INTERVAL, seconds: 1800 },
  })
  await SecureStore.setItemAsync("courier.reminder", id)
}

export async function clearReminder() {
  const id = await SecureStore.getItemAsync("courier.reminder")
  if (id) {
    await Notifications.cancelScheduledNotificationAsync(id)
    await SecureStore.deleteItemAsync("courier.reminder")
  }
}
