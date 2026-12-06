import { describe, expect, it } from "vitest"
import { headlineOf, type LevelItem, listWords } from "./readiness"

const item = (id: string, label: string, level: 1 | 2 | 3, ok = false): LevelItem => ({
  id,
  label,
  level,
  ok,
})

describe("las palabras de lo que falta", () => {
  it("lista corto: «a y b», «a, b y c» y «a, b y 2 más»", () => {
    expect(listWords(["Tallas"])).toBe("tallas")
    expect(listWords(["Tallas", "Foto del color negro"])).toBe("tallas y foto del color negro")
    expect(listWords(["A", "B", "C"])).toBe("a, b y c")
    expect(listWords(["A", "B", "C", "D"])).toBe("a, b y 2 más")
  })

  it("el encabezado dice el primer nivel que falta", () => {
    expect(headlineOf([item("precio", "Precio", 1), item("sizes", "Tallas", 2)]).text).toBe(
      "Para venderlo: precio",
    )
    expect(
      headlineOf([
        item("precio", "Precio", 1, true),
        item("sizes", "Tallas", 2),
        item("photo:negro", "Foto del color negro", 2),
      ]).text,
    ).toBe("✓ Para venderlo · Para que Sofi no te pregunte: tallas y foto del color negro")
    expect(
      headlineOf([item("precio", "Precio", 1, true), item("occasions", "Ideal para", 3)]),
    ).toEqual({
      ok: true,
      text: "✓ Para venderlo · ✓ Para que Sofi no te pregunte · Para que venda mejor: ideal para",
    })
    expect(headlineOf([item("precio", "Precio", 1, true)])).toEqual({
      ok: true,
      text: "✓ Lo sabe todo",
    })
  })
})
