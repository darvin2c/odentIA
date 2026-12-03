import { describe, expect, it } from "vitest"
import { INDUSTRIES } from "./industries.js"
import { showcaseSections } from "./storefront-sections.js"

describe("cada dato en un solo lugar de la vitrina", () => {
  it("calzado: cómo calza bajo las tallas, la plantilla en la guía, la limpieza en «Cuidados»", () => {
    const sections = showcaseSections(
      INDUSTRIES.footwear.fields,
      {
        horma: "Normal",
        ancho: "Una talla más",
        material: "Cuero",
        plantilla: { "35": 22.5, "36": 23 },
        limpia: "- Paño húmedo\n- *No va* a lavadora",
      },
      ["35", "36", "37"],
    )
    expect(sections.fit).toBe("Calza normal: pide tu talla de siempre. Pie ancho: una talla más.")
    expect(sections.sizeGuide).toEqual({
      sizes: ["35", "36", "37"],
      rows: [{ label: "Plantilla", unit: "cm", values: [22.5, 23, null] }],
    })
    expect(sections.care).toEqual(["Paño húmedo", "No va a lavadora"])
    expect(sections.details).toEqual([{ label: "Material", value: "Cuero" }])
  })

  it("una crema sin tallas: sin guía ni cuidados; «No aplica» no sale", () => {
    const sections = showcaseSections(
      INDUSTRIES.cosmetics.fields,
      { contenido: "30 ml", piel: { noAplica: true }, ingredientes: "Karité\nVitamina E" },
      [],
    )
    expect(sections.sizeGuide).toBeNull()
    expect(sections.care).toEqual([])
    expect(sections.fit).toBeNull()
    expect(sections.details).toEqual([
      { label: "Contenido", value: "30 ml" },
      { label: "Ingredientes clave", value: "Karité · Vitamina E" },
    ])
  })

  it("la tabla de medidas de ropa: una fila por columna", () => {
    const sections = showcaseSections(
      INDUSTRIES.clothing.fields,
      { medidas: { S: [48, 68], M: [50, null] } },
      ["S", "M"],
    )
    expect(sections.sizeGuide?.rows).toEqual([
      { label: "Pecho", unit: "cm", values: [48, 50] },
      { label: "Largo", unit: "cm", values: [68, null] },
    ])
  })
})
