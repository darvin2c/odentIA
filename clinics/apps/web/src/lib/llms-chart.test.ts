import { afterEach, describe, expect, it, vi } from "vitest"

/** El /llms.txt cuenta el odontograma y el periodontograma con hechos, solo en odentIA. */
async function textOf(product: "dental" | "medical" | "optical", domain: string) {
  vi.stubEnv("VITE_PRODUCT", product)
  const { llmsText } = await import("./llms")
  return llmsText(new URL(`https://${domain}`))
}

describe("llms.txt: odontograma y periodontograma", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it("odentIA: las tres páginas, con la norma de Perú y lo que se dicta", async () => {
    const text = await textOf("dental", "odentia32.com")
    for (const path of [
      "/odontograma-digital",
      "/pe/odontograma-nts-188",
      "/periodontograma-digital",
    ])
      expect(text, path).toContain(`](https://odentia32.com${path}): `)
    for (const fact of [
      "NTS 188-MINSA/DGIESP-2022",
      "FDI",
      "25 hallazgos",
      "AAP/EFP 2017",
      "Seis por pieza",
    ])
      expect(text, fact).toContain(fact)
    // Cada línea de lista es un enlace con sus hechos, como pide el formato.
    for (const line of text.split("\n").filter((each) => each.startsWith("- ")))
      expect(line).toMatch(/^- \[[^\]]+\]\(https:\/\/odentia32\.com\/[^)]*\): \S/)
  })

  it("latidIA y vistIA no hablan de odontograma", async () => {
    for (const [product, domain] of [
      ["medical", "latidia72.com"],
      ["optical", "vistia.example"],
    ] as const) {
      expect(await textOf(product, domain), product).not.toMatch(
        /odontograma|periodontograma|NTS 188|odentIA/i,
      )
      vi.resetModules()
    }
  })
})
