import { describe, expect, it } from "vitest"
import { autoUnit, floorOf, lowestQuote, type PricedVariant, quote } from "./precio.js"
import { priceAlert, promotionAlert } from "./precio-aviso.js"

/**
 * La tienda puede poner un precio bajo el mínimo o bajo el costo (ADR 0207, decisión del 28 nov):
 * la ficha avisa y nada frena. El mínimo es el piso de lo que negocia Sofi.
 */
describe("el aviso de un precio que pone la tienda", () => {
  const floors = { minPriceCents: 10000, costCents: 6800 }

  it("avisa bajo el mínimo y bajo el costo, y nada a partir del mínimo", () => {
    expect(priceAlert(12900, floors)).toBeNull()
    expect(priceAlert(10000, floors)).toBeNull()
    expect(priceAlert(8900, floors)).toEqual({
      kind: "minimo",
      belowCents: 1100,
      minPriceCents: 10000,
    })
    expect(priceAlert(6800, floors)).toEqual({
      kind: "minimo",
      belowCents: 3200,
      minPriceCents: 10000,
    })
    // Bajo los dos, dice el costo: vender a pérdida pesa más.
    expect(priceAlert(6500, floors)).toEqual({ kind: "costo", belowCents: 300, costCents: 6800 })
  })

  it("sin el costo (quien no ve costos) nunca dice «costo»: el aviso no deja adivinarlo", () => {
    const sales = { minPriceCents: 10000, costCents: null }
    expect(priceAlert(6500, sales)).toEqual({
      kind: "minimo",
      belowCents: 3500,
      minPriceCents: 10000,
    })
    // Sobre el mínimo y bajo un costo que no ve: no hay aviso, igual que sobre el costo.
    expect(priceAlert(9000, { minPriceCents: 8000, costCents: null })).toBeNull()
    expect(priceAlert(9000, { minPriceCents: 8000, costCents: 9500 })?.kind).toBe("costo")
  })

  it("sin mínimo (o en liquidación) solo avisa el costo", () => {
    expect(priceAlert(5000, { minPriceCents: null, costCents: null })).toBeNull()
    expect(priceAlert(5000, { minPriceCents: null, costCents: 6800 })?.kind).toBe("costo")
  })

  it("una promoción avisa con la variante que queda más barata", () => {
    // −30 %: la blanca a S/ 129 queda en 90,30 (bajo el mínimo); la negra a S/ 89, en 62,30.
    expect(promotionAlert(30, [12900], floors)).toEqual({
      kind: "minimo",
      belowCents: 970,
      minPriceCents: 10000,
    })
    expect(promotionAlert(30, [12900, 8900], floors)?.kind).toBe("costo")
    expect(promotionAlert(30, [12900, 8900], { minPriceCents: 10000, costCents: null })?.kind).toBe(
      "minimo",
    )
    expect(promotionAlert(10, [12900], floors)).toBeNull()
    expect(promotionAlert(30, [], floors)).toBeNull()
  })
})

describe("el mínimo frena solo lo que se negocia", () => {
  const zapatilla: PricedVariant = {
    listUnitCents: 12900,
    minPriceCents: 10000,
    percentOff: 30,
    quantityPrices: [],
  }

  it("una promoción bajo el mínimo vale: es el precio, y Sofi no rebaja más", () => {
    const auto = autoUnit(zapatilla, 1)
    expect(auto).toEqual({ cents: 9030, reason: "promocion" })
    const floor = floorOf(zapatilla, auto.cents)
    expect(floor).toBe(9030)
    const line = { quantity: 1, listUnitCents: 12900, autoUnitCents: 9030, floorUnitCents: floor }
    const ok = quote([{ ...line, unitCents: null, gift: false }], noDelivery, "PEN", {
      byAgent: true,
    })
    expect(ok.ok && ok.quote.totalCents).toBe(9030)
    const lower = quote([{ ...line, unitCents: 9000, gift: false }], noDelivery, "PEN", {
      byAgent: true,
    })
    expect(lower.ok).toBe(false)
    const lowest = lowestQuote(
      line,
      { listCents: 0, maxDiscountCents: null, freeFromCents: null },
      "PEN",
    )
    expect(lowest.ok && lowest.quote.totalCents).toBe(9030)
  })

  it("con el precio sobre el mínimo, Sofi baja hasta el mínimo y nunca de ahí", () => {
    const line = { quantity: 1, listUnitCents: 12900, autoUnitCents: 12900, floorUnitCents: 10000 }
    const lowest = lowestQuote(
      line,
      { listCents: 0, maxDiscountCents: null, freeFromCents: null },
      "PEN",
    )
    expect(lowest.ok && lowest.quote.totalCents).toBe(10000)
    const below = quote([{ ...line, unitCents: 9999, gift: false }], noDelivery, "PEN", {
      byAgent: true,
    })
    expect(below.ok).toBe(false)
  })
})

const noDelivery = { listCents: 0, maxDiscountCents: null, freeFromCents: null, chargedCents: null }
