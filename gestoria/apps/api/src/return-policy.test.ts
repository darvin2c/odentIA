/**
 * La política de cambios y devoluciones, sin base (lienzo de Pedidos, tablero 11): la recomendada
 * por rubro, la única evaluación (dentro o fuera, quién paga el envío, lo que vuelve y cómo, qué se
 * ofrece sin stock) y lo que dice Sofi con frases fijas, que cambia con la política.
 */
import { describe, expect, it } from "vitest"
import {
  type CaseFacts,
  checkPolicy,
  faultDaysCopy,
  policyExamples,
  policyFaultDays,
  policyInput,
  policyLines,
  policyProblem,
  RECOMMENDED,
  type ReturnPolicy,
  sofiWords,
  type WordsContext,
} from "./return-policy.js"

const calzado = RECOMMENDED.footwear

/** Andrea: la 37 le quedó chica, quiere la 38, al mismo precio, a los 3 días, con recojo. */
const andrea: CaseFacts = {
  kind: "exchange",
  motive: "too_small",
  photo: false,
  days: 3,
  notChangeable: null,
  onSale: false,
  way: "pickup",
  backCents: 12900,
  takesCents: 12900,
  tripCents: 1200,
  exchangesBefore: 0,
  short: [],
  hasCustomer: true,
  wants: null,
}
const words: WordsContext = {
  customerName: "Andrea Salas",
  storeName: "Calzados Rosa",
  currency: "PEN",
  takes: "la 38",
  back: "la 37",
  medium: "Yape",
  pickup: { courier: "Kevin", day: "vie 28 nov", slot: "2 a 6 p. m." },
  agency: null,
  personApproves: true,
}

describe("lo que prefiere la clienta", () => {
  it("solo cuenta si la política la deja elegir: si la tienda solo da saldo, es saldo", () => {
    const facts = {
      kind: "return" as const,
      motive: "unwanted" as const,
      photo: false,
      days: 2,
      notChangeable: null,
      onSale: false,
      way: "store" as const,
      backCents: 12900,
      takesCents: 0,
      tripCents: 0,
      exchangesBefore: 0,
      short: [],
      hasCustomer: true,
      wants: "original_method" as const,
    }
    expect(checkPolicy({ ...RECOMMENDED.footwear, money: "store_credit" }, facts).money).toBe(
      "store_credit",
    )
    expect(checkPolicy({ ...RECOMMENDED.footwear, money: "customer_choice" }, facts).money).toBe(
      "original_method",
    )
  })
})

describe("la política recomendada por rubro", () => {
  it("Calzado: 7 días, sin uso y con su caja, lo de oferta solo se cambia, el primer cambio sin costo", () => {
    expect(calzado).toMatchObject({
      exchangeDays: 7,
      refundDays: 7,
      unused: true,
      withBox: true,
      onSale: "exchange_only",
      returnShipping: "fault",
      freeExchanges: 1,
      money: "customer_choice",
      offerFirst: "store_credit",
      refundWhen: "on_review",
      noStock: "other_credit_refund",
    })
  })

  it("cada rubro trae lo suyo y todas son una política que se puede guardar", () => {
    expect(RECOMMENDED.clothing).toMatchObject({ withTag: true, notExchanged: ["underwear"] })
    expect(RECOMMENDED.cosmetics).toMatchObject({
      refunds: "fault",
      notExchanged: ["opened"],
      onSale: "no",
      money: "original_method",
    })
    expect(RECOMMENDED.technology).toMatchObject({
      refunds: "fault",
      warrantyDuration: "P6M",
      notExchanged: ["broken_seal"],
    })
    expect(RECOMMENDED.home).toMatchObject({
      exchangeDays: 15,
      returnShipping: "customer",
      notExchanged: ["custom_made"],
    })
    for (const policy of Object.values(RECOMMENDED)) {
      expect(policyInput.parse(policy)).toEqual(policy)
      expect(policyProblem(policy)).toBeNull()
    }
  })

  it("sin ninguna forma de volver, no se guarda", () => {
    expect(
      policyProblem({ ...calzado, byCourier: false, atStore: false, byAgency: false }),
    ).toHaveProperty("byCourier")
  })
})

describe("la evaluación", () => {
  it("Andrea, dentro: mismo precio, el primer cambio sin costo de envío", () => {
    const check = checkPolicy(calzado, andrea)
    expect(check).toMatchObject({
      inside: true,
      outside: null,
      limitDays: 7,
      shippingPayer: "store",
      shippingCents: 0,
      differenceCents: 0,
      dueCents: 0,
      moneyCents: 0,
      money: null,
    })
  })

  it("el segundo cambio lo paga la clienta; si la tienda pone el envío, nunca", () => {
    const second = checkPolicy(calzado, { ...andrea, exchangesBefore: 1 })
    expect(second).toMatchObject({ shippingPayer: "customer", shippingCents: 1200, dueCents: 1200 })
    const store: ReturnPolicy = { ...calzado, returnShipping: "store" }
    expect(checkPolicy(store, { ...andrea, exchangesBefore: 1 }).dueCents).toBe(0)
  })

  it("Jimena, fuera de plazo: 12 días de 7; con 15 días, dentro", () => {
    const jimena = { ...andrea, days: 12 }
    expect(checkPolicy(calzado, jimena).outside).toEqual({
      code: "past_deadline",
      text: "Pasó el plazo: 12 días de 7",
    })
    expect(checkPolicy({ ...calzado, exchangeDays: 15 }, jimena).inside).toBe(true)
  })

  it("la falla usa la garantía y la tienda paga el envío, aunque no haga cambios", () => {
    const gabriela = { ...andrea, motive: "fault" as const, days: 40, exchangesBefore: 3 }
    const check = checkPolicy({ ...calzado, exchanges: false }, gabriela)
    expect(check).toMatchObject({ inside: true, fault: true, limitDays: 90, shippingCents: 0 })
  })

  it("el reclamo por falla se revisa con la garantía copiada en la línea vendida", () => {
    const fault = { ...andrea, motive: "fault" as const }
    // Un audífono vendido con 1 año en una tienda con 30 días: vale el del producto, no hay dos plazos.
    const audifono = { ...fault, days: 100, warrantyDays: 365 }
    expect(checkPolicy({ ...calzado, warrantyDuration: "P30D" }, audifono)).toMatchObject({
      inside: true,
      limitDays: 365,
    })
    // Pasado el año ya no, con el plazo de ese pedido (no el de la tienda de hoy).
    expect(
      checkPolicy({ ...calzado, warrantyDuration: "P5Y" }, { ...audifono, days: 400 }).outside,
    ).toEqual({ code: "past_deadline", text: "Pasó la garantía: 400 días de 365" })
    // Una venta sin garantía no entra, aunque la tienda dé garantía hoy.
    expect(checkPolicy(calzado, { ...fault, warrantyDays: 0 }).outside).toEqual({
      code: "no_warranty",
      text: "Este producto se vende sin garantía",
    })
    // Un pedido anterior (sin copia) vale con la de la tienda de hoy; sin garantía de tienda, no entra.
    expect(checkPolicy(calzado, { ...fault, days: 60, warrantyDays: null }).limitDays).toBe(90)
    expect(
      checkPolicy({ ...calzado, warranty: "none", warrantyDuration: null }, fault).outside?.code,
    ).toBe("no_warranty")
  })

  it("la garantía de la tienda se guarda con plazo, y sin garantía no lleva plazo", () => {
    expect(policyProblem({ ...calzado, warrantyDuration: null })).toHaveProperty("warrantyDuration")
    expect(policyProblem({ ...calzado, warranty: "none", warrantyDuration: null })).toBeNull()
    expect(policyInput.safeParse({ ...calzado, warrantyDuration: "P11Y" }).success).toBe(false)
    expect(policyInput.safeParse({ ...calzado, warrantyDuration: "30 días" }).success).toBe(false)
    expect(policyFaultDays({ ...calzado, warrantyDuration: "P18M" })).toBe(540)
    // La copia en días para la versión anterior del servidor cabe en lo que acepta su regla.
    expect(faultDaysCopy({ ...calzado, warrantyDuration: "P5Y" })).toBe(730)
    expect(faultDaysCopy({ ...calzado, warranty: "none", warrantyDuration: null })).toBe(1)
    expect(policyLines({ ...calzado, warrantyDuration: "P18M" })).toContain(
      "Si vino con falla, la garantía es de 18 meses y el envío lo pone la tienda.",
    )
  })

  it("lo de oferta solo se cambia: la devolución queda fuera", () => {
    const daniela: CaseFacts = { ...andrea, kind: "return", takesCents: 0, onSale: true }
    expect(checkPolicy(calzado, daniela).outside?.code).toBe("sale_exchange_only")
    expect(checkPolicy(calzado, { ...daniela, kind: "exchange", takesCents: 12900 }).inside).toBe(
      true,
    )
  })

  it("lo que la tienda no cambia queda fuera, salvo que vino con falla", () => {
    const crema: CaseFacts = { ...andrea, notChangeable: "opened" }
    expect(checkPolicy(RECOMMENDED.cosmetics, crema).outside?.code).toBe("not_exchangeable")
    expect(checkPolicy(RECOMMENDED.cosmetics, { ...crema, motive: "fault" }).inside).toBe(true)
  })

  it("Sandra cambia por algo S/ 30 más barato: Sofi ofrece primero el saldo a favor", () => {
    const sandra: CaseFacts = { ...andrea, way: "store", backCents: 14900, takesCents: 11900 }
    const check = checkPolicy(calzado, sandra)
    expect(check).toMatchObject({
      moneyCents: 3000,
      money: "store_credit",
      moneyChoice: true,
      dueCents: 0,
    })
    // Si eligió su dinero, o la política devuelve por el medio, vuelve por el medio.
    expect(checkPolicy(calzado, { ...sandra, wants: "original_method" }).money).toBe(
      "original_method",
    )
    expect(checkPolicy({ ...calzado, money: "original_method" }, sandra)).toMatchObject({
      money: "original_method",
      moneyChoice: false,
    })
    // Sin ficha no hay dónde guardar el saldo: vuelve por su medio.
    expect(checkPolicy(calzado, { ...sandra, hasCustomer: false }).money).toBe("original_method")
  })

  it("Patricia cambia por algo S/ 20 más caro: lo cobra con su link", () => {
    const patricia = { ...andrea, takesCents: 14900 }
    expect(checkPolicy(calzado, patricia)).toMatchObject({
      differenceCents: 2000,
      dueCents: 2000,
      moneyCents: 0,
    })
  })

  it("una devolución con recojo que paga la clienta: el recojo se descuenta de lo que vuelve", () => {
    const devolucion: CaseFacts = {
      ...andrea,
      kind: "return",
      takesCents: 0,
      motive: "unwanted",
    }
    expect(checkPolicy({ ...calzado, returnShipping: "customer" }, devolucion)).toMatchObject({
      moneyCents: 12900 - 1200,
      shippingCents: 1200,
    })
    // Por agencia, el envío lo paga ella a la agencia: no se descuenta.
    expect(
      checkPolicy({ ...calzado, returnShipping: "customer" }, { ...devolucion, way: "agency" })
        .moneyCents,
    ).toBe(12900)
  })

  it("sin stock, lo que ofrece va en el orden de la política", () => {
    const kiara = { ...andrea, short: ["Sandalia beige 36"] }
    expect(checkPolicy(calzado, kiara).noStock).toEqual(["other", "store_credit", "return"])
    expect(checkPolicy({ ...calzado, noStock: "credit_other_refund" }, kiara).noStock).toEqual([
      "store_credit",
      "other",
      "return",
    ])
  })

  it("la forma de volver que la tienda no acepta queda fuera", () => {
    expect(
      checkPolicy({ ...calzado, byAgency: false }, { ...andrea, way: "agency" }).outside?.code,
    ).toBe("way_not_allowed")
  })

  it("con la falla clara y su foto, el dinero vuelve al aprobar solo si la política lo dice", () => {
    const falla = {
      ...andrea,
      kind: "return" as const,
      takesCents: 0,
      motive: "fault" as const,
    }
    const policy = { ...calzado, refundWhen: "fault_photo" as const }
    expect(checkPolicy(policy, { ...falla, photo: true }).moneyWhen).toBe("fault_photo")
    expect(checkPolicy(policy, falla).moneyWhen).toBe("on_review")
  })
})

describe("lo que dice Sofi", () => {
  it("Andrea: dentro, mismo precio, en el mismo viaje, y que una persona lo confirma", () => {
    const text = sofiWords(calzado, checkPolicy(calzado, andrea), words)
    expect(text).toContain("Está dentro de los 7 días.")
    expect(text).toContain("Tiene que estar sin uso y con su caja.")
    expect(text).toContain("Cuesta lo mismo.")
    expect(text).toContain("Kevin te lleva la 38 y recoge la 37 en el mismo viaje")
    expect(text).toContain("Una persona del equipo lo confirma")
    expect(
      sofiWords(calzado, checkPolicy(calzado, andrea), { ...words, personApproves: false }),
    ).toContain("¡Listo, ya quedó!")
  })

  it("fuera de plazo lo explica con la regla y ofrece pasarlo a una persona", () => {
    const text = sofiWords(calzado, checkPolicy(calzado, { ...andrea, days: 12 }), words)
    expect(text).toContain("hasta 7 días después de la entrega, y ya pasaron 12")
    expect(text).toContain("le paso tu caso a una persona del equipo")
  })

  it("quién paga el envío cambia lo que dice", () => {
    const second = { ...andrea, exchangesBefore: 1 }
    expect(sofiWords(calzado, checkPolicy(calzado, second), words)).toContain(
      "El envío del cambio es S/ 12: lo pagas en tu link.",
    )
  })

  it("«Así lo dice Sofi» cambia con la política: el plazo, el envío y el dinero", () => {
    const before = policyExamples(calzado, "Calzados Rosa", "PEN")
    expect(before.map((e) => e.id)).toEqual(["envio", "plazo", "dinero"])
    expect(before.find((e) => e.id === "plazo")?.inside).toBe(false)
    expect(before.find((e) => e.id === "envio")?.sofi).toContain("El envío lo pone la tienda.")
    expect(before.find((e) => e.id === "dinero")?.sofi).toContain("Te puedo dejar S/ 30 a favor")
    const after = policyExamples(
      {
        ...calzado,
        exchangeDays: 15,
        money: "original_method",
        returnShipping: "customer",
        freeExchanges: 0,
      },
      "Calzados Rosa",
      "PEN",
    )
    expect(after.find((e) => e.id === "plazo")?.inside).toBe(true)
    expect(after.find((e) => e.id === "dinero")?.sofi).toContain("Te devolvemos S/ 30 por Yape")
    expect(after.find((e) => e.id === "envio")?.sofi).toContain("El envío del cambio es S/ 12")
  })

  it("la política en líneas fijas, la que cita Sofi", () => {
    const lines = policyLines(calzado)
    expect(lines[0]).toBe("Cambios hasta 7 días después de la entrega, sin uso y con su caja.")
    expect(lines).toContain("Lo de oferta o liquidación solo se cambia.")
    expect(lines.join(" ")).toContain("El primer cambio va sin costo de envío.")
    expect(policyLines({ ...calzado, refunds: "no" })).toContain(
      "No devolvemos dinero, salvo por falla.",
    )
  })
})
