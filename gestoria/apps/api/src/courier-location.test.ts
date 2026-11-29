import type { Db } from "@gestoria/db"
import { describe, expect, it } from "vitest"
import { recordLocation, TOKEN_MS, tokenCurrent, tripToken } from "./courier-location.js"

describe("el token de ubicación", () => {
  const now = Date.parse("2026-11-29T15:00:00Z")

  it("tiene la forma que acepta la ruta, es distinto cada vez y vence a su hora", () => {
    const token = tripToken(now + 900_000)
    expect(token).toMatch(/^[\w-]{43}$/)
    expect(tripToken(now + 900_000)).not.toBe(token)
    expect(tokenCurrent(token, now)).toBe(true)
    expect(tokenCurrent(token, now + 899_000)).toBe(true)
    expect(tokenCurrent(token, now + 900_000)).toBe(false)
  })

  it("vale pocos minutos: después hace falta la sesión", () => {
    expect(TOKEN_MS).toBeLessThanOrEqual(5 * 60_000)
  })

  it("no acepta otra forma", () => {
    expect(tokenCurrent("corto", now)).toBe(false)
  })

  it("vencido no escribe el punto: se rechaza sin llegar a la base", async () => {
    const point = {
      lat: -12,
      lng: -77,
      accuracy: 5,
      recordedAt: new Date().toISOString(),
      batteryLow: false,
      mocked: false,
      version: 1,
    }
    await expect(
      recordLocation({} as Db, tripToken(Date.now() - 1000), point),
    ).rejects.toMatchObject({ status: 403, code: "TRIP_ENDED" })
  })
})
