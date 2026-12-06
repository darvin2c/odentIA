import { describe, expect, it } from "vitest"
import type { Proposal } from "./ai"
import { fillSteps, inSheetOrder, mergeProposals, onlyStep, progressLine } from "./ai-writing"
import { EMPTY_FORM, fillFromProposals, proposalsOf } from "./new-product"

const proposal = (field: string, kind: Proposal["kind"], value: unknown, id = field): Proposal => ({
  id,
  field,
  kind,
  value,
  reason: "",
  state: "proposed",
  productId: null,
  itemId: "item",
  loadId: "load",
  waitsForProduct: false,
  createdBy: null,
  createdAt: "2026-12-06T00:00:00Z",
})

const color = (name: string) =>
  proposal(`color:${name}`, "color", { name, hex: "#000000", hex2: null, photos: [] })

const all = [
  proposal("field:material", "field", "Cuero"),
  color("marrón"),
  proposal("description", "description", "Zapato de *cuero*"),
  proposal("category", "category", "Zapatos"),
  proposal("name", "name", "Zapato de vestir"),
]

describe("la IA escribe campo por campo", () => {
  it("los pasos salen en el orden de la página", () => {
    expect(fillSteps(proposalsOf(all))).toEqual([
      "name",
      "category",
      "description",
      "colors",
      "answer:material",
    ])
  })

  it("un paso llena solo su campo", () => {
    const proposed = proposalsOf(all)
    const first = fillFromProposals(EMPTY_FORM, onlyStep(proposed, "name"))
    expect(first.name).toBe("Zapato de vestir")
    expect(first.description).toBe("")
    expect(first.colors).toEqual([])
    const second = fillFromProposals(first, onlyStep(proposed, "colors"))
    expect(second.colors).toEqual(["marrón"])
    expect(second.category).toBe("")
    const third = fillFromProposals(second, onlyStep(proposed, "answer:material"))
    expect(third.answers.material).toBe("Cuero")
  })

  it("nunca pisa lo que la persona escribió mientras tanto", () => {
    const proposed = proposalsOf(all)
    const writing = { ...EMPTY_FORM, name: "Mi zapato" }
    expect(fillFromProposals(writing, onlyStep(proposed, "name")).name).toBe("Mi zapato")
  })

  it("una segunda mirada suma lo nuevo y deja lo que ya estaba", () => {
    const before = [proposal("name", "name", "Zapato", "n1"), color("marrón")]
    const now = [color("negro")]
    const merged = mergeProposals(before, now)
    expect(merged.map((p) => p.field)).toEqual(["name", "color:marrón", "color:negro"])
  })

  it("lo que dice la nueva mirada de un campo reemplaza lo de antes", () => {
    const merged = mergeProposals(
      [proposal("name", "name", "Zapato", "old")],
      [proposal("name", "name", "Zapato de vestir", "new")],
    )
    expect(merged.map((p) => p.id)).toEqual(["new"])
  })

  it("en la ficha se muestran en el orden en que se ven", () => {
    expect(inSheetOrder(all).map((p) => p.kind)).toEqual([
      "name",
      "category",
      "description",
      "color",
      "field",
    ])
  })

  it("dice cuántos van", () => {
    expect(progressLine(5, 2)).toBe("Ya van 3 de 5.")
    expect(progressLine(5, 5)).toBe("Ya van 0 de 5.")
  })
})
