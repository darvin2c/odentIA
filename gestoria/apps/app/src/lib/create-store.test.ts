import { describe, expect, it } from "vitest"
import { suggestedLinkFromStoreName } from "./create-store"

describe("la dirección que se propone al escribir el nombre (tablero 06)", () => {
  it("va junta, sin tildes, eñes ni signos", () => {
    expect(suggestedLinkFromStoreName("Calzados Ñusta ♥")).toBe("calzadosnusta")
    expect(suggestedLinkFromStoreName("Tortas Carmen")).toBe("tortascarmen")
  })
  it("si queda en menos de 3 letras, el campo sale vacío", () => {
    expect(suggestedLinkFromStoreName("♥ ñ")).toBe("")
  })
})
