import { beforeEach, describe, expect, it, vi } from "vitest"

/** La tarea de ubicación (`location.ts`): el token corto se renueva con la sesión. */

type Task = (event: { data: { locations: unknown[] } }) => Promise<unknown>

const saved = vi.hoisted(() => new Map<string, string>())
const task = vi.hoisted(() => ({}) as { run: Task })
const renewal = vi.hoisted(() => vi.fn())
const stopUpdates = vi.hoisted(() => vi.fn(async () => undefined))

vi.mock("react-native", () => ({ AppState: { currentState: "background" } }))
vi.mock("expo-application", () => ({ nativeBuildVersion: "7" }))
vi.mock("expo-battery", () => ({
  getBatteryLevelAsync: async () => 1,
  isBatteryOptimizationEnabledAsync: async () => true,
}))
vi.mock("expo-intent-launcher", () => ({}))
vi.mock("expo-notifications", () => ({}))
vi.mock("expo-location", () => ({
  Accuracy: { Balanced: 3 },
  hasStartedLocationUpdatesAsync: async () => true,
  requestForegroundPermissionsAsync: async () => ({ granted: true, canAskAgain: true }),
  getBackgroundPermissionsAsync: async () => ({ granted: false }),
  requestBackgroundPermissionsAsync: async () => ({ granted: true }),
  startLocationUpdatesAsync: async () => undefined,
  stopLocationUpdatesAsync: stopUpdates,
}))
vi.mock("expo-task-manager", () => ({
  defineTask: (_name: string, run: Task) => {
    task.run = run
  },
}))
vi.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => saved.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void saved.set(key, value),
  deleteItemAsync: async (key: string) => void saved.delete(key),
}))
vi.mock("./client", () => ({
  HttpError: class extends Error {
    constructor(
      readonly status: number,
      message: string,
    ) {
      super(message)
    }
  },
  request: renewal,
}))
vi.mock("./update", () => ({ API: "https://api.test" }))

import { HttpError } from "./client"
import { currentAsk, dismissAll } from "./ask"
import { locationPermission, stopLocation } from "./location"

const OLD = "a".repeat(43)
const NEW = "b".repeat(43)
const KEY = "courier.trip"
const expires = new Date(Date.now() + 3_600_000).toISOString()
const send = vi.fn()
const refused = (code = "TRIP_ENDED") => Response.json({ error: { code } }, { status: 403 })
// Cada punto va un minuto después del anterior para no caer en el intervalo mínimo.
let clock = Date.now()
function point() {
  clock += 60_000
  vi.setSystemTime(clock)
  return task.run({
    data: {
      locations: [{ timestamp: clock, coords: { latitude: -12, longitude: -77, accuracy: 5 } }],
    },
  })
}
const sentWith = () => send.mock.calls.map(([, init]) => init.headers.Authorization)
const stored = () => JSON.parse(saved.get(KEY) ?? "null")

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] })
  vi.stubGlobal("fetch", send)
  saved.clear()
  saved.set("reparto.device", "device")
  saved.set(KEY, JSON.stringify({ token: OLD, expires, stores: ["Calzados Rosa"] }))
  send.mockReset()
  renewal.mockReset()
  stopUpdates.mockClear()
})

describe("el token de ubicación", () => {
  it("si venció, pide otro con la sesión y manda el mismo punto, sin alargar el viaje", async () => {
    send.mockResolvedValueOnce(refused()).mockResolvedValue(new Response(null, { status: 204 }))
    renewal.mockResolvedValue({ active: true, token: NEW, expires: "2999-01-01T00:00:00Z" })
    await point()
    expect(renewal).toHaveBeenCalledWith("/api/courier/trip", {
      method: "POST",
      body: JSON.stringify({ action: "refresh", device: "device", version: 7 }),
    })
    expect(sentWith()).toEqual(["Bearer " + OLD, "Bearer " + NEW])
    expect(send.mock.calls[1]![1].body).toBe(send.mock.calls[0]![1].body)
    expect(stored()).toEqual({ token: NEW, expires, stores: ["Calzados Rosa"] })
    expect(stopUpdates).not.toHaveBeenCalled()
  })

  it("mientras el token vale, manda el punto sin pedir otro", async () => {
    send.mockResolvedValue(new Response(null, { status: 204 }))
    await point()
    expect(sentWith()).toEqual(["Bearer " + OLD])
    expect(renewal).not.toHaveBeenCalled()
  })

  it("sin señal al mandar el punto no renueva ni se apaga", async () => {
    send.mockRejectedValue(new TypeError("Network request failed"))
    await point()
    expect(renewal).not.toHaveBeenCalled()
    expect(stored().token).toBe(OLD)
    expect(stopUpdates).not.toHaveBeenCalled()
  })

  it("si el token nuevo tampoco sirve, no insiste con el mismo punto", async () => {
    send.mockImplementation(async () => refused())
    renewal.mockResolvedValue({ active: true, token: NEW })
    await point()
    expect(send).toHaveBeenCalledTimes(2)
    expect(renewal).toHaveBeenCalledTimes(1)
  })

  it("sin señal al renovar sigue encendida para intentarlo después", async () => {
    send.mockResolvedValue(refused())
    renewal.mockRejectedValue(new HttpError(0, "Sin conexión"))
    await point()
    expect(stored().token).toBe(OLD)
    expect(stopUpdates).not.toHaveBeenCalled()
  })

  it.each([401, 403, 409])("si la cuenta o el viaje responden %i, se apaga", async (status) => {
    send.mockResolvedValue(refused())
    renewal.mockRejectedValue(new HttpError(status, "No"))
    await point()
    expect(saved.has(KEY)).toBe(false)
    expect(stopUpdates).toHaveBeenCalled()
  })

  it("sin pedidos en la calle se apaga", async () => {
    send.mockResolvedValue(refused())
    renewal.mockResolvedValue({ active: false })
    await point()
    expect(saved.has(KEY)).toBe(false)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it("una versión antigua se apaga sin renovar", async () => {
    send.mockResolvedValue(refused("UPDATE_REQUIRED"))
    await point()
    expect(renewal).not.toHaveBeenCalled()
    expect(saved.has(KEY)).toBe(false)
  })

  it("si se pausa mientras renueva, no la vuelve a guardar ni manda el punto", async () => {
    send.mockResolvedValue(refused())
    renewal.mockImplementation(async () => {
      await stopLocation()
      return { active: true, token: NEW }
    })
    await point()
    expect(saved.has(KEY)).toBe(false)
    expect(send).toHaveBeenCalledTimes(1)
  })

  it("pasado el cierre del viaje se apaga sin pedir nada", async () => {
    saved.set(KEY, JSON.stringify({ token: OLD, expires: new Date(0).toISOString(), stores: [] }))
    await point()
    expect(send).not.toHaveBeenCalled()
    expect(renewal).not.toHaveBeenCalled()
    expect(saved.has(KEY)).toBe(false)
  })
})

describe("los permisos no frenan compartir", () => {
  it("con la ubicación permitida sigue sin esperar las hojas de «todo el tiempo» y de la batería", async () => {
    saved.clear()
    // Ninguna hoja se responde: igual devuelve que puede compartir.
    expect(await locationPermission()).toBe(true)
    expect(currentAsk()?.kind).toBe("background")
    expect(saved.get("courier.backgroundAsked")).toBe("1")
    expect(saved.get("courier.batteryAsked")).toBe("1")
    dismissAll()
    expect(currentAsk()).toBeNull()
  })
})
