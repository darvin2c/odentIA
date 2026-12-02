import { toPlain } from "@odentia/text-format"
import { describe, expect, it } from "vitest"
import { plainMessages } from "./channel-text.js"

const DESCRIPTION =
  "*Botín de taco medio* con lazo y broche. Cierre al costado.\n\n- Para la oficina o para salir\n- Va con jean _o con vestido_\n- ~Solo en negro~\n- Ahora también en marrón y camel"

describe("el texto por Instagram y Messenger", () => {
  it("llega limpio: sin asteriscos ni guiones bajos, con «•» y sin lo tachado", () => {
    expect(plainMessages(DESCRIPTION, "instagram")).toEqual([
      "Botín de taco medio con lazo y broche. Cierre al costado.\n\n• Para la oficina o para salir\n• Va con jean o con vestido\n• Ahora también en marrón y camel",
    ])
    expect(plainMessages(DESCRIPTION, "messenger")).toEqual(plainMessages(DESCRIPTION, "instagram"))
  })

  it("lo que no entra en un mensaje de Instagram va en varios, cortando entre renglones", () => {
    const line = "Paño húmedo, nunca a lavadora y secar a la sombra para que dure más. "
    const text = Array.from({ length: 30 }, (_, i) => `- ${i + 1} ${line}`).join("\n")
    const parts = plainMessages(text, "instagram")
    expect(parts.length).toBeGreaterThan(1)
    for (const part of parts) {
      expect(Buffer.byteLength(part, "utf8")).toBeLessThanOrEqual(1000)
      expect(part.startsWith("•")).toBe(true)
    }
    // No se pierde ni se repite nada.
    expect(parts.join("\n")).toBe(toPlain(text))
  })

  it("un renglón muy largo se corta entre palabras", () => {
    const text = "palabra ".repeat(300).trim()
    const parts = plainMessages(text, "instagram")
    expect(parts.length).toBe(3)
    expect(parts.every((part) => !part.startsWith(" ") && !part.endsWith("palab"))).toBe(true)
    expect(parts.join(" ")).toBe(text)
  })

  it("un texto vacío no manda nada", () => {
    expect(plainMessages("  ", "instagram")).toEqual([])
  })
})
