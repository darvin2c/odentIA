/**
 * Los distritos del Perú en el mapa (lienzo «Entregas con un mapa real», «Para programar» 1 a 3):
 * la lista del INEI está completa y cada provincia que lleva formas tiene la de cada uno de sus
 * distritos, con su UBIGEO y su capital. Lee los archivos de `geo/peru/`, sin base ni red.
 */
import { readdirSync, readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import {
  allDistricts,
  cityArea,
  contains,
  districtAt,
  geoAttribution,
  kmBetween,
  provinceShapes,
  provinces,
} from "./geo.js"

const DIR = join(dirname(fileURLToPath(import.meta.url)), "../../geo/peru")
const inei = readFileSync(join(DIR, "inei.csv"), "utf8")
  .trim()
  .split("\n")
  .slice(1)
  .map((line) => line.split(","))

describe("la lista del INEI", () => {
  it("son los 1892 distritos del censo de 2025, en 196 provincias, sin repetirse", () => {
    expect(inei).toHaveLength(1892)
    expect(new Set(inei.map(([code]) => code)).size).toBe(1892)
    expect(new Set(inei.map(([code]) => code!.slice(0, 4))).size).toBe(196)
    expect(allDistricts().map((d) => d.u)).toEqual(inei.map(([code]) => code))
    expect(provinces()).toHaveLength(196)
    // Lima tiene sus 43 distritos y el Callao sus 7 (Mi Perú, de 2014).
    expect(inei.filter(([code]) => code!.startsWith("1501"))).toHaveLength(43)
    expect(inei.filter(([code]) => code!.startsWith("0701"))).toHaveLength(7)
  })

  it("los datos dicen de dónde son (ODbL)", () => {
    expect(geoAttribution()).toContain("© OpenStreetMap")
  })
})

describe("las formas de cada provincia", () => {
  it("una provincia con formas tiene la de cada distrito del INEI, con su UBIGEO y su capital", () => {
    const files = new Set(readdirSync(DIR).filter((f) => /^\d{4}\.json$/.test(f)))
    for (const province of provinces()) {
      const codes = inei.filter(([code]) => code!.startsWith(province.code)).map(([code]) => code)
      expect(province.districts, province.code).toBe(codes.length)
      if (!province.shapes) {
        expect(files.has(`${province.code}.json`), province.code).toBe(false)
        continue
      }
      const shapes = provinceShapes(province.code)
      expect(shapes, province.code).not.toBeNull()
      const mine = shapes!.features.map((f) => f.properties.u)
      expect(mine.sort(), province.code).toEqual([...codes].sort())
      for (const f of shapes!.features) {
        expect(f.geometry.coordinates.length, f.properties.u).toBeGreaterThan(0)
        expect(f.properties.n.length, f.properties.u).toBeGreaterThan(0)
        // El punto de su nombre cae dentro de su forma.
        expect(contains(f, f.properties.c), `${f.properties.u} ${f.properties.n}`).toBe(true)
      }
    }
  })

  it("Lima y el Callao, y Arequipa, tienen todas sus formas", () => {
    for (const code of ["1501", "0701", "0401"])
      expect(provinces().find((p) => p.code === code)?.shapes, code).toBe(true)
  })
})

describe("el distrito de un punto", () => {
  it("cae en el distrito de verdad: Gamarra en La Victoria, la plaza de Cayma en Cayma", () => {
    expect(districtAt([-77.015, -12.0655])?.properties.u).toBe("150115")
    // El Parque Kennedy, en Miraflores de Lima.
    expect(districtAt([-77.0297, -12.1211])?.properties.u).toBe("150122")
    // El mar no es un distrito.
    expect(districtAt([-77.4, -12.2])).toBeNull()
  })

  it("la ciudad de Lima junta Lima y el Callao; la de Arequipa, solo su provincia", () => {
    const lima = cityArea([-77.015, -12.0655])
    expect(lima.rings).toBe(false)
    expect(lima.provinces.map((p) => p.code).sort()).toEqual(["0701", "1501"])
    const arequipa = cityArea([-71.544, -16.385])
    expect(arequipa.provinces.map((p) => p.code)).toEqual(["0401"])
  })

  it("mide en km en línea recta", () => {
    // De Gamarra a la Plaza de Armas de Lima, unos 2,5 km.
    expect(kmBetween([-77.015, -12.0655], [-77.0301, -12.0464])).toBeCloseTo(2.7, 0)
  })
})
