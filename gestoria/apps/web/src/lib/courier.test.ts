import { describe, expect, it } from "vitest"
import { readRelease, readTracking, trackingKey } from "./courier"

const API = "https://servidor.gestoria24.com"
const KEY = "a".repeat(64)
const answer = (body: unknown, status = 200) =>
  (async () => Response.json(body, { status })) as unknown as typeof fetch
const offline = (async () => {
  throw new TypeError("sin señal")
}) as unknown as typeof fetch

describe("la descarga de la app del repartidor", () => {
  it("sin una versión publicada no hay enlace", async () => {
    expect(await readRelease(API, answer({ url: null, latest: 1 }))).toEqual({
      state: "unavailable",
    })
    expect(await readRelease(API, answer({ url: "javascript:alert(1)" }))).toEqual({
      state: "unavailable",
    })
  })

  it("con la versión publicada ofrece su archivo", async () => {
    const url = "https://bucket.test/reparto-2.apk?firma=1"
    expect(await readRelease(API, answer({ url, latest: 2 }))).toEqual({ state: "available", url })
  })

  it("si no se pudo preguntar, lo dice: no es lo mismo que no haber versión", async () => {
    expect(await readRelease(API, offline)).toEqual({ state: "error" })
    expect(await readRelease(API, answer({}, 500))).toEqual({ state: "error" })
  })
})

describe("el seguimiento de la clienta", () => {
  it("la clave sale solo de lo que va después de #", () => {
    expect(trackingKey(`#${KEY}`)).toBe(KEY)
    expect(trackingKey("#abc")).toBeNull()
    expect(trackingKey("")).toBeNull()
  })

  it("trae la marca de la tienda, quien reparte y si está cerca", async () => {
    const body = {
      name: "Kevin",
      near: true,
      store: { name: "Calzados Rosa", color: "#be185d", logo: null },
    }
    expect(await readTracking(API, KEY, answer(body))).toEqual({ state: "on_the_way", ...body })
  })

  it("distingue lo que terminó de lo que no se pudo consultar", async () => {
    expect(await readTracking(API, null, offline)).toEqual({ state: "ended" })
    expect(await readTracking(API, KEY, answer({}, 404))).toEqual({ state: "ended" })
    expect(await readTracking(API, KEY, answer({}, 429))).toEqual({ state: "error" })
    expect(await readTracking(API, KEY, offline)).toEqual({ state: "error" })
  })
})

describe("un teléfono sin AbortSignal.timeout", () => {
  it("igual pregunta, con su espera", async () => {
    const original = AbortSignal.timeout
    Object.defineProperty(AbortSignal, "timeout", { configurable: true, value: undefined })
    try {
      let signal: AbortSignal | null | undefined
      const send = (async (_: unknown, init?: RequestInit) => {
        signal = init?.signal
        return Response.json({ url: null })
      }) as typeof fetch
      expect(await readRelease(API, send)).toEqual({ state: "unavailable" })
      expect(signal?.aborted).toBe(false)
    } finally {
      Object.defineProperty(AbortSignal, "timeout", { configurable: true, value: original })
    }
  })
})
