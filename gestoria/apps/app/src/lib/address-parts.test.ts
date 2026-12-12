import { describe, expect, it } from "vitest"
import { addressParts } from "./customers"

describe("una dirección con la ubicación de la clienta", () => {
  it("separa el texto del enlace del mapa", () => {
    expect(
      addressParts("Av. Primavera 1250, Surco · https://www.google.com/maps?q=-12.1,-77.0"),
    ).toEqual({
      text: "Av. Primavera 1250, Surco",
      mapUrl: "https://www.google.com/maps?q=-12.1,-77.0",
    })
  })

  it("sin enlace queda igual, y solo el enlace deja el texto vacío", () => {
    expect(addressParts("Jr. Colón 230, Callao")).toEqual({
      text: "Jr. Colón 230, Callao",
      mapUrl: null,
    })
    expect(addressParts("https://maps.app/x").text).toBe("")
  })
})
