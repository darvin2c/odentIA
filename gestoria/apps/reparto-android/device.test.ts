import { beforeEach, describe, expect, it, vi } from "vitest"

/** Lo del celular (`device.tsx`): cuándo se comparte la ubicación y cómo se apaga al salir. */

const saved = vi.hoisted(() => new Map<string, string>())
const send = vi.hoisted(() => vi.fn(async (_path: string, _init?: RequestInit) => ({})))
const stop = vi.hoisted(() => vi.fn(async () => undefined))
const silence = vi.hoisted(() => vi.fn(async () => undefined))

vi.mock("react-native", () => ({}))
vi.mock("expo-application", () => ({ nativeBuildVersion: "7" }))
vi.mock("expo-crypto", () => ({ randomUUID: () => "device" }))
vi.mock("expo-location", () => ({}))
vi.mock("expo-notifications", () => ({}))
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
  request: send,
}))
vi.mock("./controls", () => ({ styles: {} }))
vi.mock("./location", () => ({ stopLocation: stop, clearReminder: async () => undefined }))
vi.mock("./notices", () => ({ disableNotices: silence }))
vi.mock("./orders", () => ({}))
vi.mock("./update", () => ({}))

import type { CourierDay } from "../api/src/courier-view"
import { HttpError } from "./client"
import { disableDevice, nextTripStep, routeStores, savedMode } from "./device"

const days = (...orders: { step: string; trip: string }[]) =>
  [{ store: { name: "Calzados Rosa" }, orders }] as unknown as CourierDay[]

beforeEach(() => {
  saved.clear()
  send.mockReset()
  send.mockResolvedValue({})
  stop.mockClear()
  silence.mockClear()
})

describe("la ubicación", () => {
  it("solo después de «Salí», y nunca por lo de la agencia", () => {
    expect(routeStores(days({ step: "to_ship", trip: "route" }))).toEqual([])
    expect(routeStores(days({ step: "on_the_way", trip: "agency" }))).toEqual([])
    expect(routeStores(days({ step: "on_the_way", trip: "route" }))).toEqual(["Calzados Rosa"])
  })

  it("se activa sola; la pausa, el «no» y el otro celular se respetan", () => {
    expect(nextTripStep("ask", "off")).toBe("auto")
    expect(nextTripStep("paused", "paused")).toBeNull()
    expect(nextTripStep("off", "off")).toBeNull()
    expect(nextTripStep("ask", "other")).toEqual({ adopt: "other" })
    expect(nextTripStep("ask", "paused")).toEqual({ adopt: "paused" })
    expect(nextTripStep("on", "on")).toBe("verify")
    expect(nextTripStep("on", "off")).toEqual({ adopt: "off" })
  })

  it("lo elegido vale por el día", () => {
    const raw = JSON.stringify({ mode: "paused", day: "2026-11-27" })
    expect(savedMode(raw, "2026-11-27")).toBe("paused")
    expect(savedMode(raw, "2026-11-28")).toBe("ask")
    expect(savedMode(null, "2026-11-28")).toBe("ask")
  })
})

describe("al salir de la cuenta", () => {
  it("apaga la ubicación y los avisos, y se lo dice al servidor", async () => {
    saved.set("reparto.notice-token", "token-del-celular")
    await disableDevice()
    expect(stop).toHaveBeenCalled()
    expect(silence).toHaveBeenCalled()
    expect(send.mock.calls.map(([path, init]) => [path, init?.method]).sort()).toEqual([
      ["/api/courier/native-device", "DELETE"],
      ["/api/courier/trip", "POST"],
    ])
    expect(saved.has("reparto.notice-token")).toBe(false)
  })

  it("sin señal falla para repetirlo, con lo del celular ya apagado", async () => {
    saved.set("reparto.notice-token", "token-del-celular")
    send.mockRejectedValue(new HttpError(0, "Sin conexión"))
    await expect(disableDevice()).rejects.toThrow("Sin conexión")
    expect(stop).toHaveBeenCalled()
    expect(silence).toHaveBeenCalled()
    expect(saved.has("reparto.notice-token")).toBe(true)
  })

  it("sin sesión no queda nada que avisar", async () => {
    send.mockRejectedValue(new HttpError(401, "Entra de nuevo."))
    await expect(disableDevice()).resolves.toBeUndefined()
  })
})
