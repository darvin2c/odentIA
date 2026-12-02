import { expect, it } from "vitest"
import { allocateCoveredShipping } from "./promotion-profit.js"

it("descuenta el envío una sola vez entre dos promociones y atribuye el resto a la mayor", () => {
  const sales = new Map([
    ["Sandalias", 9520],
    ["Zapatillas", 20640],
  ])
  expect(Object.fromEntries(allocateCoveredShipping(1000, sales))).toEqual({
    Sandalias: 315,
    Zapatillas: 685,
  })
})
