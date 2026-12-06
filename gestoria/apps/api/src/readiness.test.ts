import { describe, expect, it } from "vitest"
import {
  INDUSTRIES,
  type ReadinessInput,
  readinessOf,
  sizeCountOf,
  sizesLevelOf,
} from "./industries.js"

/** Un producto de calzado que ya se vende: lo justo para que `readinessOf` no pida nada de nivel 1. */
const base = (over: Partial<ReadinessInput> = {}): ReadinessInput => ({
  name: "Zapato de vestir",
  listPriceCents: 17900,
  minPriceCents: 15900,
  stock: 3,
  sellsWithoutStock: false,
  colors: [],
  photoCount: 1,
  rowLabel: "Color",
  industry: "footwear",
  sizeCount: 3,
  template: INDUSTRIES.footwear.fields,
  industryData: {},
  occasionCount: 0,
  offersSomething: false,
  keywordCount: 0,
  ...over,
})

const missing = (input: ReadinessInput) =>
  readinessOf(input)
    .items.filter((i) => !i.ok)
    .map((i) => `${i.level}:${i.id}`)

describe("lo que falta, en tres niveles y con una sola cuenta", () => {
  it("Material (Calzado) y Tela (Ropa) pasan al nivel 3; Medidas (Ropa) sigue en el 2", () => {
    const needed = (industry: "footwear" | "clothing", key: string) =>
      INDUSTRIES[industry].fields.find((f) => f.key === key)?.needed
    expect(needed("footwear", "material")).toBe(false)
    expect(needed("clothing", "tela")).toBe(false)
    expect(needed("clothing", "medidas")).toBe(true)
    expect(needed("footwear", "horma")).toBe(true)
  })

  it("un producto que se vende pero le falta lo de Sofi empieza por el nivel 2", () => {
    const result = readinessOf(base({ industryData: { horma: "Normal" } }))
    expect(result.sellsAlone).toBe(true)
    expect(result.firstLevel).toBe(3)
    // Nada del nivel 1 ni del 2: lo que queda suma.
    const none = readinessOf(base({ industryData: {} }))
    expect(none.firstLevel).toBe(2)
    expect(none.firstMissing).toEqual(["Cómo calza"])
    expect(none.sellsAlone).toBe(false)
    expect(none.level).toBe("falta_poco")
  })

  it("sin foto, nombre, precio o stock falta el nivel 1, aunque haya cosas del 2", () => {
    const result = readinessOf(
      base({ photoCount: 0, stock: 0, sizeCount: 0, minPriceCents: null }),
    )
    expect(result.firstLevel).toBe(1)
    expect(result.firstMissing).toEqual(["Stock por variante", "Una foto"])
    expect(missing(base({ name: " ", listPriceCents: 0 }))).toContain("1:name")
    expect(missing(base({ name: " ", listPriceCents: 0 }))).toContain("1:precio")
  })

  it("por encargo, con cupo o en preventa se vende sin stock", () => {
    expect(missing(base({ stock: 0, sellsWithoutStock: true }))).not.toContain("1:stock")
  })

  it("las tallas piden en Calzado y Ropa (nivel 2) y solo suman en Bebés y Mascotas (nivel 3)", () => {
    expect(sizesLevelOf("footwear")).toBe(2)
    expect(sizesLevelOf("clothing")).toBe(2)
    expect(sizesLevelOf("baby")).toBe(3)
    expect(sizesLevelOf("pets")).toBe(3)
    expect(sizesLevelOf("home")).toBeNull()
    expect(sizesLevelOf(null)).toBeNull()
    expect(missing(base({ sizeCount: 0 }))).toContain("2:sizes")
    expect(missing(base({ industry: "baby", sizeCount: 0, template: [] }))).toContain("3:sizes")
    // Sin rubro con tallas, no hay nada que pedir.
    expect(
      missing(base({ industry: "home", sizeCount: 0, template: [] })).some((i) =>
        i.endsWith(":sizes"),
      ),
    ).toBe(false)
    expect(
      sizeCountOf([
        { name: "Color", values: ["negro"] },
        { name: "Talla", values: ["38", "39"] },
      ]),
    ).toBe(2)
    expect(sizeCountOf([{ name: "Color", values: ["negro"] }])).toBe(0)
  })

  it("una foto de cada color es del nivel 2 y nombra el color que falta", () => {
    const result = readinessOf(
      base({
        colors: [
          { value: "negro", hasPhoto: true },
          { value: "marrón", hasPhoto: false },
        ],
        industryData: { horma: "Normal" },
      }),
    )
    expect(result.items.find((i) => i.id === "photo:marrón")).toMatchObject({
      level: 2,
      ok: false,
      label: "Foto del color marrón",
    })
    expect(result.firstLevel).toBe(2)
    expect(result.firstMissing).toEqual(["Foto del color marrón"])
  })

  it("el mínimo se separa del precio, y los datos suman al nivel de su plantilla", () => {
    expect(missing(base({ minPriceCents: null }))).toContain("2:min")
    const items = readinessOf(base()).items
    expect(items.find((i) => i.id === "dato:horma")?.level).toBe(2)
    expect(items.find((i) => i.id === "dato:material")?.level).toBe(3)
    for (const id of ["occasions", "ofertas", "palabras"])
      expect(items.find((i) => i.id === id)?.level).toBe(3)
  })

  it("con todo respondido no falta nada, y «lista» sale de los niveles 1 y 2", () => {
    const all = readinessOf(
      base({
        industryData: {
          horma: "Normal",
          ancho: "Tu talla de siempre",
          material: "Cuero",
          plantilla: { "38": 24 },
          limpia: "Paño húmedo",
        },
        occasionCount: 1,
        offersSomething: true,
        keywordCount: 2,
      }),
    )
    expect(all.complete).toBe(true)
    expect(all.firstLevel).toBeNull()
    expect(all.firstMissing).toEqual([])
    const few = readinessOf(base({ sizeCount: 0, industryData: { horma: "Normal" } }))
    expect(few.level).toBe("falta_poco")
    const many = readinessOf(base({ photoCount: 0, stock: 0, sizeCount: 0 }))
    expect(many.level).toBe("basica")
  })

  it("un borrador no pide lo que solo tiene un producto ya creado", () => {
    const ids = readinessOf(
      base({ draft: true, colors: [{ value: "marrón", hasPhoto: false }] }),
    ).items.map((i) => i.id)
    for (const id of ["photo:marrón", "occasions", "ofertas", "palabras"])
      expect(ids).not.toContain(id)
    expect(ids).toContain("sizes")
  })
})
