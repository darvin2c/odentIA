/**
 * La garantía, una sola cuenta (lienzo de productos, tablero 04; decisión D5): cuál vale, cómo se
 * dice y el plazo de un reclamo. Sin base: lo que se copia en la línea vendida y lo que se guarda en
 * la ficha va en `warranty-db.test.ts`.
 */
import { describe, expect, it } from "vitest"
import {
  claimDays,
  DEFAULT_STORE_WARRANTY,
  durationDays,
  durationWords,
  resolveWarranty,
  type StoreWarranty,
  sofiWarrantyWords,
  storefrontWarranty,
  warrantyDetail,
  warrantyLine,
  warrantyWords,
} from "./warranty.js"

const store: StoreWarranty = {
  warranty: "custom",
  warrantyDuration: "P30D",
  warrantyCovers: "Fallas de fábrica.",
}
const own = (warrantyDuration: string | null, warrantyCovers: string | null) => ({
  warranty: "custom" as const,
  warrantyDuration,
  warrantyCovers,
})
const inherit = { warranty: "store" as const, warrantyDuration: null, warrantyCovers: null }
const none = { warranty: "none" as const, warrantyDuration: null, warrantyCovers: null }

describe("la garantía que vale", () => {
  it("es la del producto o, si dice «la de la tienda», la de la tienda", () => {
    expect(resolveWarranty(inherit, store)).toEqual({
      kind: "store",
      duration: "P30D",
      covers: "Fallas de fábrica.",
    })
    expect(resolveWarranty(own("P18M", "Fallas de fábrica. No golpes ni agua."), store)).toEqual({
      kind: "custom",
      duration: "P18M",
      covers: "Fallas de fábrica. No golpes ni agua.",
    })
    expect(resolveWarranty(none, store)).toEqual({ kind: "none", duration: null, covers: null })
  })

  it("una tienda sin garantía no da plazo a los productos que dicen «la de la tienda»", () => {
    const sin: StoreWarranty = { warranty: "none", warrantyDuration: null, warrantyCovers: null }
    const resolved = resolveWarranty(inherit, sin)
    expect(resolved).toEqual({ kind: "store", duration: null, covers: null })
    expect(claimDays(resolved)).toBe(0)
    // Pero un producto con la suya la conserva.
    expect(resolveWarranty(own("P1Y", null), sin)?.duration).toBe("P1Y")
  })

  it("la tienda que no eligió no afirma garantía: sin dato, ni la recomendada", () => {
    expect(resolveWarranty(inherit, null)).toBeNull()
    // Lo del producto sí vale: su propia garantía o «sin garantía».
    expect(resolveWarranty(own("P1Y", null), null)?.duration).toBe("P1Y")
    expect(resolveWarranty(none, null)).toEqual({ kind: "none", duration: null, covers: null })
    // Cómo se dice: la vitrina no pone línea, Sofi lo consulta con la tienda y no promete.
    expect(storefrontWarranty(null)).toBeNull()
    expect(sofiWarrantyWords(null)).toMatch(/no prometas ninguna.*consultas con la tienda/)
    expect(sofiWarrantyWords(null)).not.toMatch(/Sí:|sin garantía/i)
    expect(warrantyLine(null)).toBe("La tienda aún no eligió su garantía")
    expect(claimDays(null)).toBeNull()
    // La recomendada solo es la propuesta del formulario de la política.
    expect(resolveWarranty(inherit, DEFAULT_STORE_WARRANTY)?.duration).toBe("P3M")
  })
})

describe("cómo se dice", () => {
  it("el plazo en palabras y en días", () => {
    expect(durationWords("P7D")).toBe("7 días")
    expect(durationWords("P1M")).toBe("1 mes")
    expect(durationWords("P18M")).toBe("18 meses")
    expect(durationWords("P1Y")).toBe("1 año")
    expect(durationWords("P2W")).toBe("2 semanas")
    expect(durationDays("P18M")).toBe(540)
    expect(durationDays("P1Y")).toBe(365)
    expect(durationDays("30 días")).toBe(0)
  })

  it("«18 meses por fallas de fábrica», y lo que no cubre se dice aparte, tal cual", () => {
    const w = resolveWarranty(own("P18M", "Fallas de fábrica. No golpes ni agua."), store)
    expect(warrantyWords(w)).toBe("18 meses por fallas de fábrica")
    expect(sofiWarrantyWords(w)).toBe("Sí: 18 meses por fallas de fábrica. No golpes ni agua.")
    expect(storefrontWarranty(w)).toBe("Garantía: 18 meses")
    expect(warrantyLine(w)).toBe(
      "Otra para este producto (18 meses, Fallas de fábrica. No golpes ni agua)",
    )
  })

  it("lo que la tienda escribe con otra forma va entre paréntesis y no se inventa nada", () => {
    const w = resolveWarranty(own("P6M", "Solo el motor"), store)
    expect(warrantyWords(w)).toBe("6 meses (Solo el motor)")
    expect(sofiWarrantyWords(w)).toBe("Sí: 6 meses. Solo el motor.")
    expect(sofiWarrantyWords(resolveWarranty(own("P6M", null), store))).toBe("Sí: 6 meses.")
  })

  it("la de la tienda y la ficha", () => {
    const w = resolveWarranty(inherit, store)
    expect(warrantyLine(w)).toBe("La de la tienda (30 días, Fallas de fábrica)")
    expect(warrantyDetail(w)).toBe("30 días, Fallas de fábrica")
    expect(sofiWarrantyWords(w)).toBe("Sí: 30 días por fallas de fábrica.")
  })

  it("sin garantía: Sofi no promete nada y la vitrina no dice nada", () => {
    const w = resolveWarranty(none, store)
    expect(sofiWarrantyWords(w)).toBe("Este producto se vende sin garantía.")
    expect(warrantyWords(w)).toBe("Sin garantía")
    expect(warrantyLine(w)).toBe("Sin garantía")
    expect(storefrontWarranty(w)).toBeNull()
  })
})

describe("el plazo de un reclamo", () => {
  it("sale de la copia en la línea vendida, en días", () => {
    expect(claimDays({ kind: "custom", duration: "P18M", covers: null })).toBe(540)
    expect(claimDays({ kind: "none", duration: null, covers: null })).toBe(0)
    // Sin copia (un pedido anterior): quien llama usa la de la tienda de hoy.
    expect(claimDays(null)).toBeNull()
  })
})
