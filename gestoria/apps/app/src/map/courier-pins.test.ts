import { describe, expect, it, vi } from "vitest"
import type { LiveCourier } from "../../../api/src/couriers-live"
import { courierPins } from "./courier-pins"

const doc = {
  createElement: (tag: string) => {
    const attributes: Record<string, string> = {}
    return {
      tagName: tag.toUpperCase(),
      textContent: "",
      className: "",
      type: "",
      onclick: null,
      style: {} as Record<string, string>,
      attributes,
      setAttribute: (name: string, value: string) => {
        attributes[name] = value
      },
    }
  },
} as unknown as Document

const now = Date.parse("2026-11-30T15:00:00Z")
const stop = (code: string, point: [number, number] | null) => ({
  code,
  name: "Rocío",
  zone: null,
  charge: "paid",
  due: 0,
  currency: "PEN",
  point,
})
const courier = (id: string, change: Partial<LiveCourier> = {}): LiveCourier => ({
  id,
  name: id,
  phone: null,
  lat: -12.1,
  lng: -77.02,
  recordedAt: new Date(now).toISOString(),
  pausedAt: null,
  reason: null,
  accuracy: null,
  mocked: false,
  batteryLow: false,
  stops: [],
  ...change,
})
const texts = (pins: ReturnType<typeof courierPins>) => pins.map((p) => p.element.textContent)

describe("courierPins", () => {
  const rows = [
    courier("Kevin", { stops: [stop("1", null), stop("2", [-77.01, -12.11])] }),
    courier("Ana", { stops: [stop("3", [-77.04, -12.08])] }),
  ]

  it("un botón por repartidor, que lo elige", () => {
    const choose = vi.fn()
    const pins = courierPins(rows, null, choose, now, doc)
    expect(texts(pins)).toEqual(["Kevin", "Ana"])
    expect(pins[0]!.point).toEqual([-77.02, -12.1])
    expect(pins[1]!.element.tagName).toBe("BUTTON")
    ;(pins[1]!.element.onclick as unknown as () => void)()
    expect(choose).toHaveBeenCalledWith("Ana")
  })

  it("las paradas solo del elegido, con su número de la lista aunque falte un punto", () => {
    const pins = courierPins(rows, "Kevin", () => {}, now, doc)
    expect(texts(pins)).toEqual(["2", "Kevin", "Ana"])
    expect(pins[0]!.point).toEqual([-77.01, -12.11])
    const pressed = (pins[1]!.element as unknown as { attributes: Record<string, string> })
      .attributes["aria-pressed"]
    expect(pressed).toBe("true")
  })

  it("sin ubicación se ven sus paradas pero no un botón en un lugar inventado", () => {
    const rows = [courier("Luis", { lat: null, lng: null, stops: [stop("4", [-77, -12])] })]
    expect(texts(courierPins(rows, "Luis", () => {}, now, doc))).toEqual(["1"])
  })

  it("distingue al que está en pausa y al que perdió la señal", () => {
    const [paused, silent] = courierPins(
      [
        courier("Pausa", { pausedAt: new Date(now).toISOString() }),
        courier("Lejos", { recordedAt: new Date(now - 200_000).toISOString() }),
      ],
      null,
      () => {},
      now,
      doc,
    )
    expect(paused!.element.style.borderColor).toBe("#b45309")
    expect(silent!.element.style.borderStyle).toBe("dashed")
  })
})
