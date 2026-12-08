import { describe, expect, it } from "vitest"
import { projectEarnings } from "./partner-projection"

describe("projectEarnings", () => {
  it("calcula el ejemplo: 3 ventas al mes y 2 partners", () => {
    const { months, yearCents } = projectEarnings({
      priceCents: 5900,
      sellsPerMonth: 3,
      recruits: 2,
      firstPaymentBps: 10000,
      rates: [2000, 1000],
    })
    expect(months).toHaveLength(12)
    expect(months[0]).toMatchObject({ ownCents: 17700, teamCents: 0 })
    expect(months[11]?.ownCents).toBe(56640)
    expect(months[11]?.teamCents).toBe(23600)
    expect(yearCents).toBe(months.reduce((sum, item) => sum + item.totalCents, 0))
  })

  it("sin partners no hay ganancia de equipo", () => {
    const { months } = projectEarnings({ priceCents: 5900, sellsPerMonth: 1, recruits: 0, firstPaymentBps: 10000, rates: [2000, 1000] })
    expect(months.every((item) => item.teamCents === 0)).toBe(true)
  })
})
