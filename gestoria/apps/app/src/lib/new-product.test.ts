import { describe, expect, it } from "vitest"
import type { Proposal } from "./ai"
import { applyMark } from "./description-format"
import {
  cellsOf,
  createBody,
  draftExtras,
  EMPTY_FORM,
  fillFromProposals,
  fillStock,
  readinessBody,
  missingWords,
  pendingOf,
  proposalCounts,
  proposalsOf,
  totalStock,
} from "./new-product"
import type { IndustryTemplate } from "./product"
import { storeWarrantyDetail, warrantyLine } from "./warranty"

const template: IndustryTemplate = {
  id: "footwear",
  label: "Calzado",
  rowLabel: "Color",
  columnLabel: "Talla",
  unit: "pares",
  unitOne: "par",
  adjusted: false,
  products: 0,
  suggestions: [],
  fields: [
    { key: "horma", label: "Cómo calza", type: "option", options: ["Normal"], needed: true },
    { key: "material", label: "Material", type: "option", options: ["Lona"], needed: true },
    { key: "limpia", label: "Cómo se limpia", type: "text", needed: false },
  ],
}

const proposal = (field: string, value: unknown, kind: Proposal["kind"]): Proposal => ({
  id: field,
  field,
  kind,
  value,
  reason: "Se ve",
  state: "proposed",
  productId: null,
  itemId: "i",
  loadId: "l",
  waitsForProduct: false,
  createdBy: null,
  createdAt: "",
})

const proposals = [
  proposal("name", "Zapatilla urbana", "name"),
  proposal("category", "Zapatillas", "category"),
  proposal("description", "Para la que camina.", "description"),
  proposal("industry", "footwear", "industry"),
  proposal("color", { name: "negra", hex: "#111111", hex2: null, photos: ["a"] }, "color"),
  proposal("field:material", "Lona", "field"),
  proposal("question:horma", null, "question"),
]

describe("lo punteado es lo propuesto que sigue igual y no se aceptó", () => {
  const proposed = proposalsOf(proposals)
  const filled = fillFromProposals(EMPTY_FORM, proposed)

  it("llena lo vacío con lo que vio la IA", () => {
    expect(filled).toMatchObject({
      name: "Zapatilla urbana",
      category: "Zapatillas",
      industry: "footwear",
      colors: ["negra"],
      answers: { material: "Lona" },
    })
  })

  it("lo que la persona ya escribió no se pisa", () => {
    const mine = fillFromProposals({ ...EMPTY_FORM, name: "Mi zapatilla" }, proposed)
    expect(mine.name).toBe("Mi zapatilla")
    expect(pendingOf(mine, proposed, new Set()).has("name")).toBe(false)
  })

  it("aceptar o escribir encima quita el punteado; borrar la propuesta no la deja", () => {
    expect([...pendingOf(filled, proposed, new Set())].sort()).toEqual([
      "answer:material",
      "category",
      "colors",
      "description",
      "industry",
      "name",
    ])
    expect(pendingOf(filled, proposed, new Set(["name", "colors"])).has("name")).toBe(false)
    expect(pendingOf({ ...filled, name: "Otra" }, proposed, new Set()).has("name")).toBe(false)
    expect(pendingOf({ ...filled, category: "" }, proposed, new Set()).has("category")).toBe(false)
    expect(proposalCounts(filled, proposed, new Set())).toEqual({ proposed: 6, questions: 1 })
    expect(
      proposalCounts(
        { ...filled, answers: { ...filled.answers, horma: "Normal" } },
        proposed,
        new Set(),
      ),
    ).toEqual({ proposed: 6, questions: 0 })
  })
})

describe("la cuadrícula de stock", () => {
  it("una celda por color y talla, o por una sola de las dos", () => {
    expect(cellsOf(["negra", "blanca"], ["38", "39"]).map((c) => c.key)).toEqual([
      "negra|38",
      "negra|39",
      "blanca|38",
      "blanca|39",
    ])
    expect(cellsOf([], ["S", "M"]).map((c) => c.values)).toEqual([["S"], ["M"]])
    expect(cellsOf(["roja"], []).map((c) => c.values)).toEqual([["roja"]])
    expect(cellsOf([], []).map((c) => c.values)).toEqual([[]])
  })

  it("«Poner el mismo en todas» llena cada celda", () => {
    const stock = fillStock(["negra"], ["38", "39"], 3)
    expect(totalStock({ ...EMPTY_FORM, colors: ["negra"], sizes: "38, 39", stock })).toBe(6)
  })
})

describe("lo que falta y lo que se envía", () => {
  it("lo que se manda para saber qué falta es lo escrito, en céntimos y números", () => {
    expect(readinessBody(EMPTY_FORM, 0, "PEN")).toEqual({
      name: "",
      listPriceCents: null,
      minPriceCents: null,
      photos: 0,
      industry: null,
      sizes: [],
      stock: 0,
      madeToOrder: false,
      answers: {},
    })
    expect(
      readinessBody(
        {
          ...EMPTY_FORM,
          name: "Zapatilla",
          price: "129",
          min: "110",
          industry: "footwear",
          sizes: "38 a 40",
          colors: ["negra"],
          stock: { "negra|38": "2" },
          mode: "order",
          days: "5",
          answers: { horma: "Normal" },
        },
        3,
        "PEN",
      ),
    ).toEqual({
      name: "Zapatilla",
      listPriceCents: 12900,
      minPriceCents: 11000,
      photos: 3,
      industry: "footwear",
      sizes: ["38", "39", "40"],
      stock: 2,
      madeToOrder: true,
      answers: { horma: "Normal" },
    })
    expect(missingWords(EMPTY_FORM, "PEN")).toEqual(["nombre", "precio", "stock"])
  })

  it("arma el cuerpo con céntimos, el stock de cada celda y solo los datos de la plantilla", () => {
    const body = createBody(
      {
        ...EMPTY_FORM,
        name: " Zapatilla urbana ",
        price: "129.90",
        min: "110",
        cost: "68",
        colors: ["negra"],
        sizes: "38 a 39",
        stock: { "negra|38": "3", "negra|39": "x" },
        industry: "footwear",
        answers: { material: "Lona", horma: "", invento: "x" },
        webVisible: false,
      },
      "PEN",
      template,
      true,
    )
    expect(body).toMatchObject({
      name: "Zapatilla urbana",
      listPriceCents: 12990,
      minPriceCents: 11000,
      costCents: 6800,
      sizes: ["38", "39"],
      stock: [
        { values: ["negra", "38"], stock: 3 },
        { values: ["negra", "39"], stock: 0 },
      ],
      madeToOrderDays: null,
      webVisible: false,
      answers: { material: "Lona" },
    })
    // Sin `costs.view` el costo no sale.
    expect(createBody({ ...EMPTY_FORM, cost: "68" }, "PEN", template, false).costCents).toBeNull()
  })

  it("la garantía nace como la de la tienda y va tal cual en el cuerpo y en el borrador", () => {
    expect(createBody(EMPTY_FORM, "PEN", template, false).warranty).toEqual({
      kind: "store",
      duration: null,
      covers: null,
    })
    const custom = { kind: "custom", duration: "P18M", covers: "Fallas de fábrica" } as const
    const form = { ...EMPTY_FORM, warranty: custom }
    expect(createBody(form, "PEN", template, false).warranty).toEqual(custom)
    expect(draftExtras(form, [], "PEN", false).warranty).toEqual(custom)
  })

  it("sin política guardada la línea dice que la tienda aún no eligió su garantía", () => {
    const store = { kind: "store", duration: null, covers: null } as const
    expect(warrantyLine(store, null, false)).toBe("La tienda aún no eligió su garantía")
    expect(warrantyLine(store, null, true)).toBe("Sin garantía")
    expect(warrantyLine(store, "30 días", true)).toBe("La de la tienda (30 días)")
  })

  it("dice la garantía de la tienda solo si la eligió", () => {
    const policy = {
      warranty: "custom",
      warrantyDuration: "P30D",
      warrantyCovers: "fallas de fábrica.",
    } as const
    expect(storeWarrantyDetail(policy, true)).toBe("30 días, fallas de fábrica")
    expect(storeWarrantyDetail(policy, false)).toBeNull()
    expect(storeWarrantyDetail({ ...policy, warranty: "none" }, true)).toBeNull()
  })
})

describe("la barra de la descripción", () => {
  it("pone y quita negrita y cursiva, y deja los espacios fuera", () => {
    expect(applyMark("hola mundo", 5, 10, "bold")).toEqual({
      text: "hola **mundo**",
      start: 7,
      end: 12,
    })
    expect(applyMark("hola **mundo**", 7, 12, "bold").text).toBe("hola mundo")
    expect(applyMark("hola mundo ", 4, 11, "italic").text).toBe("hola _mundo_ ")
    expect(applyMark("hola _mundo_", 6, 11, "italic").text).toBe("hola mundo")
  })

  it("la lista marca cada línea y la quita si ya está", () => {
    expect(applyMark("uno\ndos\ntres", 0, 7, "list").text).toBe("- uno\n- dos\ntres")
    expect(applyMark("- uno\n- dos", 0, 11, "list").text).toBe("uno\ndos")
  })
})
