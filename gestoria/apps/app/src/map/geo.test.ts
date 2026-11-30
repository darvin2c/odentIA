import { describe, expect, it } from "vitest"
import type { DistrictCollection } from "../delivery-settings/data"
import type { LngLat } from "../lib/zones"
import { ZONE_TONES } from "../lib/zones"
import { circle, districtFill, hasDistricts, namesThatFit, neighbour, ringTop } from "./geo"

const district = (u: string, c: LngLat) => ({
  type: "Feature" as const,
  properties: { u, n: u, c, k: c },
  geometry: { type: "MultiPolygon" as const, coordinates: [] },
})
const districts: DistrictCollection = {
  type: "FeatureCollection",
  features: [
    district("centro", [-77, -12]),
    district("norte", [-77, -11.9]),
    district("este", [-76.9, -12]),
    district("oeste", [-77.1, -12]),
  ],
}

describe("el teclado en el mapa", () => {
  it("las flechas van al vecino de esa dirección", () => {
    expect(neighbour(districts, "centro", [0, 1], {})).toBe("norte")
    expect(neighbour(districts, "centro", [1, 0], {})).toBe("este")
    expect(neighbour(districts, "centro", [-1, 0], {})).toBe("oeste")
    expect(neighbour(districts, "centro", [0, -1], {})).toBeNull()
  })

  it("solo pasa por los distritos que se pintan", () => {
    expect(neighbour(districts, "centro", [1, 0], { centro: 0, oeste: null })).toBeNull()
    expect(neighbour(districts, null, [1, 0], { oeste: 1 })).toBe("oeste")
  })
})

describe("lo que se dibuja", () => {
  it("un anillo queda a sus km del punto, también en su nombre", () => {
    const center: LngLat = [-77.03, -12.06]
    const kx = 111.32 * Math.cos((center[1] * Math.PI) / 180)
    const points = circle(center, 5)
    expect(points).toHaveLength(65)
    for (const [x, y] of points)
      expect(Math.hypot((x - center[0]) * kx, (y - center[1]) * 110.57)).toBeCloseTo(5, 6)
    expect((ringTop(center, 5)[1] - center[1]) * 110.57).toBeCloseTo(5, 6)
  })

  it("cada distrito con su zona; «No entrego ahí», rayado y no solo de color", () => {
    expect(districtFill(0)).toMatchObject({ color: ZONE_TONES[0], striped: false })
    expect(districtFill(40).color).toBe(ZONE_TONES.at(-1))
    expect(districtFill(null).striped).toBe(true)
    expect(districtFill(undefined).striped).toBe(false)
  })

  it("de dos nombres que se pisan queda el primero", () => {
    const box = (code: string, x: number, y: number) => ({ code, x, y, width: 60, height: 15 })
    expect(
      namesThatFit([box("a", 0, 0), box("b", 30, 5), box("c", 90, 0), box("d", 30, 40)]),
    ).toEqual(new Set(["a", "c", "d"]))
  })
})

describe("hasDistricts", () => {
  it("el aviso de «se ven tus distritos» no sale mientras no haya ninguno dibujado", () => {
    expect(hasDistricts({ type: "FeatureCollection", features: [] })).toBe(false)
    expect(hasDistricts(districts)).toBe(true)
  })
})
