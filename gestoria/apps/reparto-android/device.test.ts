import { beforeEach, describe, expect, it, vi } from "vitest"

/** Lo del celular (`device.tsx`): la ubicación, los avisos y cómo se apaga al salir. */

const saved = vi.hoisted(() => new Map<string, string>())
const send = vi.hoisted(() =>
  vi.fn(async (_path: string, _init?: RequestInit): Promise<object> => ({})),
)
const stop = vi.hoisted(() => vi.fn(async () => undefined))
const silence = vi.hoisted(() => vi.fn(async () => undefined))
const bind = vi.hoisted(() => vi.fn(async (_device: string) => undefined))
const pushToken = vi.hoisted(() => vi.fn(async () => ({ data: "token-del-celular" })))
const HttpError = vi.hoisted(
  () =>
    class extends Error {
      constructor(
        readonly status: number,
        message: string,
      ) {
        super(message)
      }
    },
)

vi.mock("react-native", () => ({}))
vi.mock("expo-application", () => ({ nativeBuildVersion: "7" }))
vi.mock("expo-crypto", () => ({ randomUUID: () => "device" }))
vi.mock("expo-location", () => ({}))
vi.mock("expo-notifications", () => ({
  AndroidImportance: { DEFAULT: 3 },
  setNotificationChannelAsync: async () => undefined,
  getPermissionsAsync: async () => ({ granted: true }),
  requestPermissionsAsync: async () => ({ granted: true }),
  getDevicePushTokenAsync: pushToken,
}))
vi.mock("expo-secure-store", () => ({
  getItemAsync: async (key: string) => saved.get(key) ?? null,
  setItemAsync: async (key: string, value: string) => void saved.set(key, value),
  deleteItemAsync: async (key: string) => void saved.delete(key),
}))
vi.mock("./client", () => ({ HttpError, request: send }))
vi.mock("./controls", () => ({ styles: {} }))
vi.mock("expo-battery", () => ({ getBatteryLevelAsync: async () => 1 }))
vi.mock("./location", () => ({
  LOW_BATTERY: 0.15,
  stopLocation: stop,
  clearReminder: async () => undefined,
}))
vi.mock("./notices", () => ({ disableNotices: silence, bindNotices: bind }))
vi.mock("./orders", () => ({}))
vi.mock("./update", () => ({}))

import type { CourierDay } from "../api/src/courier-view"

// Cada caso empieza con el módulo nuevo: salir de la cuenta lo deja cerrado.
let device: typeof import("./device")

const TOKEN = "reparto.notice-token"
const OFF = "reparto.notice-off"
const days = (...orders: { step: string; trip: string }[]) =>
  [{ store: { name: "Calzados Rosa" }, orders }] as unknown as CourierDay[]
const calls = () => send.mock.calls.map(([path, init]) => `${init?.method} ${path}`)
const bodies = () => send.mock.calls.map(([, init]) => JSON.parse(String(init?.body)))
const offline = () => new HttpError(0, "Sin conexión")
/** Deja el POST del alta esperando hasta que el caso lo suelte. */
function holdRegistration() {
  let release = () => {}
  send.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => resolve({ active: true, device: "d1" })
      }),
  )
  return () => release()
}

beforeEach(async () => {
  saved.clear()
  send.mockReset()
  send.mockResolvedValue({})
  stop.mockClear()
  silence.mockClear()
  bind.mockClear()
  pushToken.mockClear()
  vi.resetModules()
  device = await import("./device")
})

describe("la ubicación", () => {
  it("solo después de «Salí», y nunca por lo de la agencia", () => {
    expect(device.routeStores(days({ step: "to_ship", trip: "route" }))).toEqual([])
    expect(device.routeStores(days({ step: "on_the_way", trip: "agency" }))).toEqual([])
    expect(device.routeStores(days({ step: "on_the_way", trip: "route" }))).toEqual([
      "Calzados Rosa",
    ])
  })

  it("se activa sola; la pausa, el «no» y el otro celular se respetan", () => {
    expect(device.nextTripStep("ask", "off")).toBe("auto")
    expect(device.nextTripStep("paused", "paused")).toBeNull()
    expect(device.nextTripStep("paused", "off")).toBeNull()
    expect(device.nextTripStep("off", "off")).toBeNull()
    expect(device.nextTripStep("off", "paused")).toBeNull()
    expect(device.nextTripStep("ask", "other")).toEqual({ adopt: "other" })
    expect(device.nextTripStep("ask", "paused")).toEqual({ adopt: "paused" })
    expect(device.nextTripStep("on", "on")).toBe("verify")
    expect(device.nextTripStep("on", "off")).toEqual({ adopt: "off" })
  })

  it("lo que no llegó al servidor se vuelve a enviar", () => {
    expect(device.nextTripStep("paused", "on")).toBe("pause")
    expect(device.nextTripStep("off", "on")).toBe("end")
    expect(device.nextTripStep("off", "other")).toEqual({ adopt: "other" })
  })

  it("la pausa se reenvía con su motivo y el cierre sin ninguno", async () => {
    await device.resendTrip("pause", "lunch")
    await device.resendTrip("end", "lunch")
    expect(calls()).toEqual(["POST /api/courier/trip", "POST /api/courier/trip"])
    expect(bodies()).toEqual([
      { action: "pause", device: "device", version: 7, reason: "lunch" },
      { action: "end", device: "device", version: 7, reason: "none" },
    ])
  })

  it("si el reenvío falla, el siguiente sale igual", async () => {
    send.mockRejectedValueOnce(offline())
    await expect(device.resendTrip("pause", "personal")).rejects.toThrow("Sin conexión")
    await device.resendTrip("pause", "personal")
    expect(bodies()[1]).toMatchObject({ action: "pause", reason: "personal" })
  })

  it("lo elegido y el motivo de la pausa valen por el día", () => {
    const raw = JSON.stringify({ mode: "paused", day: "2026-11-27", reason: "lunch" })
    expect(device.savedTrip(raw, "2026-11-27")).toEqual({ mode: "paused", reason: "lunch" })
    expect(device.savedTrip(raw, "2026-11-28")).toEqual({ mode: "ask", reason: "none" })
    expect(device.savedTrip(null, "2026-11-28")).toEqual({ mode: "ask", reason: "none" })
  })

  it("si el servidor no abre el viaje (pasadas las 23:00), no se vuelve a pedir en cada vuelta", () => {
    const at = 1_000_000
    expect(device.mayRetryTrip(null, at)).toBe(true)
    expect(device.mayRetryTrip(at, at + 20_000)).toBe(false)
    expect(device.mayRetryTrip(at, at + device.TRIP_RETRY_MS)).toBe(true)
  })

  it("la hora de la pausa vale solo en pausa y solo ese día", () => {
    const at = "2026-11-27T20:20:00.000Z"
    const paused = JSON.stringify({ mode: "paused", day: "2026-11-27", reason: "none", since: at })
    expect(device.savedSince(paused, "2026-11-27")).toBe(at)
    expect(device.savedSince(paused, "2026-11-28")).toBeNull()
    expect(device.savedSince(JSON.stringify({ mode: "on", day: "2026-11-27", since: at }), "2026-11-27")).toBeNull()
    expect(device.savedSince(null, "2026-11-27")).toBeNull()
  })
})

describe("los avisos", () => {
  it("el token se guarda antes del alta, y al terminar quedan vinculados", async () => {
    send.mockImplementationOnce(async () => {
      expect(saved.get(TOKEN)).toBe("token-del-celular")
      return { active: true, device: "d1" }
    })
    await expect(device.registerNotices(true)).resolves.toBe("on")
    expect(bind).toHaveBeenCalledWith("d1")
    expect(saved.has(OFF)).toBe(false)
  })

  it("apagados sin señal no se reactivan solos y la baja se repite", async () => {
    saved.set(TOKEN, "token-del-celular")
    send.mockRejectedValueOnce(offline())
    await expect(device.forgetNotices()).rejects.toThrow("Sin conexión")
    expect(silence).toHaveBeenCalled()
    await expect(device.registerNotices(false)).resolves.toBe("unavailable")
    expect(bind).not.toHaveBeenCalled()
    await expect(device.removeNotices()).resolves.toBe(true)
    expect(calls()).toEqual([
      "DELETE /api/courier/native-device",
      "DELETE /api/courier/native-device",
    ])
    expect(saved.has(TOKEN)).toBe(false)
  })

  it("activados, no hay ninguna baja pendiente", async () => {
    saved.set(TOKEN, "token-del-celular")
    await expect(device.removeNotices()).resolves.toBe(false)
    expect(send).not.toHaveBeenCalled()
  })

  it("un alta que no terminó se da de baja, no queda activa", async () => {
    send.mockRejectedValueOnce(offline())
    await expect(device.registerNotices(true)).rejects.toThrow("Sin conexión")
    await expect(device.registerNotices(false)).resolves.toBe("unavailable")
    await expect(device.removeNotices()).resolves.toBe(true)
    expect(calls()).toEqual([
      "POST /api/courier/native-device",
      "DELETE /api/courier/native-device",
    ])
  })

  it("se puede volver a activar después de apagarlos", async () => {
    saved.set(OFF, "1")
    send.mockResolvedValue({ active: true, device: "d1" })
    await expect(device.registerNotices(true)).resolves.toBe("on")
    expect(saved.has(OFF)).toBe(false)
  })

  it.each(["forgetNotices", "disableDevice"] as const)(
    "%s durante un alta: no vincula y la baja va después",
    async (action) => {
      const release = holdRegistration()
      const registering = device.registerNotices(true)
      await vi.waitFor(() => expect(send).toHaveBeenCalled())
      const forgetting = device[action]()
      await vi.waitFor(() => expect(silence).toHaveBeenCalled())
      expect(calls()).not.toContain("DELETE /api/courier/native-device")
      release()
      await expect(registering).resolves.toBe("unavailable")
      await forgetting
      expect(bind).not.toHaveBeenCalled()
      expect(calls()).toContain("DELETE /api/courier/native-device")
      expect(saved.has(TOKEN)).toBe(false)
    },
  )

  it("si sale de la cuenta mientras Android da el token, no se anota nada", async () => {
    pushToken.mockImplementationOnce(async () => {
      await device.disableDevice()
      return { data: "token-del-celular" }
    })
    await expect(device.registerNotices(true)).resolves.toBe("unavailable")
    expect(calls()).not.toContain("POST /api/courier/native-device")
    expect(saved.has(TOKEN)).toBe(false)
  })
})

describe("al salir de la cuenta", () => {
  it("apaga la ubicación y los avisos, y se lo dice al servidor", async () => {
    saved.set(TOKEN, "token-del-celular")
    await device.disableDevice()
    expect(stop).toHaveBeenCalled()
    expect(silence).toHaveBeenCalled()
    expect(calls().sort()).toEqual(["DELETE /api/courier/native-device", "POST /api/courier/trip"])
    expect(saved.has(TOKEN)).toBe(false)
  })

  it("sin señal falla para repetirlo, con lo del celular ya apagado", async () => {
    saved.set(TOKEN, "token-del-celular")
    send.mockRejectedValue(offline())
    await expect(device.disableDevice()).rejects.toThrow("Sin conexión")
    expect(stop).toHaveBeenCalled()
    expect(silence).toHaveBeenCalled()
    expect(saved.has(TOKEN)).toBe(true)
  })

  it("sin sesión no queda nada que avisar", async () => {
    send.mockRejectedValue(new HttpError(401, "Entra de nuevo."))
    await expect(device.disableDevice()).resolves.toBeUndefined()
  })
})
