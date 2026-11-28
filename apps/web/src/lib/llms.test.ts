import { afterEach, describe, expect, it, vi } from "vitest"

/** El /llms.txt de cada web: cuenta su inventario con hechos y no nombra lo de otro producto. */
async function textOf(product: "dental" | "medical" | "optical", domain: string) {
  vi.stubEnv("VITE_PRODUCT", product)
  const { llmsText } = await import("./llms")
  return llmsText(new URL(`https://${domain}`))
}

describe("llms.txt", () => {
  afterEach(() => {
    vi.unstubAllEnvs()
    vi.resetModules()
  })

  it("odentIA: lotes, descuento al firmar, sedes, compras, proveedores y Argos", async () => {
    const text = await textOf("dental", "odentia32.com")
    expect(text.startsWith("# odentIA\n\n> ")).toBe(true)
    expect(text).toContain("](https://odentia32.com/inventario-dental): ")
    for (const fact of [
      "Sale primero lo que vence antes.",
      "al firmar la atención",
      "Cada sede con su inventario y su mínimo.",
      "«Pedir lo que falta»",
      "cada proveedor dice si está por pagar, a favor o al día",
      "«Pegar mi lista»",
      "hasta 500",
      "¿Qué productos están por agotarse?",
      "software dental",
      "orden de compra",
    ])
      expect(text, fact).toContain(fact)
    // Cada línea de lista es un enlace con sus hechos, como pide el formato.
    for (const line of text.split("\n").filter((each) => each.startsWith("- ")))
      expect(line).toMatch(/^- \[[^\]]+\]\(https:\/\/odentia32\.com\/[^)]*\): \S/)
  })

  it("latidIA y vistIA cuentan lo suyo, con su dirección", async () => {
    const medical = await textOf("medical", "latidia72.com")
    expect(medical).toContain("# latidIA")
    expect(medical).toContain("https://latidia72.com/inventario-medico")
    expect(medical).not.toMatch(/odentIA|inventario-dental|odontólog/i)

    vi.resetModules()
    const optical = await textOf("optical", "vistia.example")
    expect(optical).toContain("# vistIA")
    expect(optical).toContain("https://vistia.example/inventario-para-opticas")
    expect(optical).not.toMatch(/odentIA|latidIA|Clío|inventario-dental/)
  })
})
