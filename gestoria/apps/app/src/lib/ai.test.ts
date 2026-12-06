import { describe, expect, it } from "vitest"
import { addHint, noteHints, usedLine } from "./ai"

const item = (id: string, label: string, ok: boolean, level: 1 | 2 | 3 = 3) => ({
  id,
  label,
  ok,
  level,
})

describe("«Escribir de nuevo con IA»: lo que se le cuenta", () => {
  it("los botones rápidos son datos que faltan, nunca precio, tallas ni stock", () => {
    const readiness = {
      items: [
        item("name", "Nombre", true, 1),
        item("precio", "Precio", false, 1),
        item("stock", "Stock", false, 1),
        item("sizes", "Tallas", false, 2),
        item("min", "Precio mínimo", false, 2),
        item("photo:negro", "Foto del color negro", false, 2),
        item("dato:horma", "Cómo calza", false, 2),
        item("dato:material", "Material", false),
        item("dato:limpia", "Cómo se limpia", true),
        item("occasions", "Ideal para", false),
        item("ofertas", "Lo que puede ofrecer", false),
        item("palabras", "Cómo la buscan", false),
      ],
    } as Parameters<typeof noteHints>[0]["readiness"]
    expect(noteHints({ readiness })).toEqual([
      "Cómo calza",
      "Material",
      "Ideal para",
      "Cómo la buscan",
    ])
  })

  it("«+ dato» agrega «dato: » en su renglón y no repite", () => {
    expect(addHint("", "Material")).toBe("Material: ")
    expect(addHint("cuero legítimo", "Material")).toBe("cuero legítimo\nMaterial: ")
    expect(addHint("Material: cuero", "material")).toBe("Material: cuero")
  })
})

describe("«Mejorar» con la ficha", () => {
  it("dice lo que usó de la ficha, o nada si no usó nada", () => {
    expect(usedLine(["cuero", "calza normal", "tallas 38 a 42"])).toBe(
      "Usé lo de tu ficha: cuero, calza normal, tallas 38 a 42",
    )
    expect(usedLine([])).toBeNull()
  })
})
