/**
 * La política de cambios y devoluciones, sin base (lienzo «Cambios y devoluciones, de nuevo»): la
 * recomendada, la única evaluación (dentro o fuera, qué línea vale, quién paga, el monto por cambio,
 * la diferencia y lo que vuelve), las cuatro líneas que lee la clienta y lo que dice Sofi. Los casos
 * llevan el número del tablero 08; las tiendas A a E son las del tablero 11.
 */
import { describe, expect, it } from "vitest"
import {
  type AppliedRule,
  type CaseFacts,
  caseRuleOf,
  checkPolicy,
  customerPolicy,
  DEMO_POLICIES,
  faultDaysCopy,
  noteProblem,
  policyFaultDays,
  policyInput,
  policyLines,
  policyProblem,
  proposalFor,
  RECOMMENDED,
  type ReturnPolicy,
  type ReturnRule,
  returnFromStored,
  returnToStored,
  reviewedWith,
  RULE_WORDS,
  ruleWords,
  soldRuleOf,
  sofiWords,
  strictest,
  type WordsContext,
} from "./return-policy.js"

/** La recomendada, con 30 días si vino fallado (como en el lienzo). */
const lia: ReturnPolicy = { ...RECOMMENDED, warrantyDuration: "P30D" }

/** Andrea: la S le quedó chica, quiere la M al mismo precio, al día 3, con recojo. */
const andrea: CaseFacts = {
  kind: "exchange",
  motive: "too_small",
  photo: false,
  days: 3,
  way: "pickup",
  backCents: 8900,
  takesCents: 8900,
  tripCents: 1200,
  exchangesBefore: 0,
  short: [],
  hasCustomer: true,
  wants: null,
}
const words: WordsContext = {
  customerName: "Andrea Salas",
  storeName: "Moda Lía",
  currency: "PEN",
  takes: "la M",
  back: "la S",
  medium: "Yape",
  pickup: { courier: null, day: "viernes", slot: "2 a 6 p. m." },
  agency: null,
  personApproves: true,
}
const devolver: CaseFacts = { ...andrea, kind: "return", motive: "unwanted", takesCents: 0 }
/** El dinero sale con un espacio que no se parte: en las pruebas se lee como uno normal. */
const sp = (text: string) => text.replace(/ /g, " ")
const read = (policy: ReturnPolicy, rules: ReturnRule[] = []) => {
  const c = customerPolicy(policy, rules, { currency: "PEN", tripCents: null })
  return { ...c, lines: c.lines.map((l) => ({ ...l, text: sp(l.text) })) }
}
const plain = (policy: ReturnPolicy) =>
  read(policy).lines.map((l) => `${l.on ? "✓" : "✕"} ${l.title}${l.until ? ` · ${l.until}` : ""}. ${l.text.replaceAll("**", "")}`)

describe("la recomendada", () => {
  it("cambio 7 días con el primero gratis, devolución con saldo a favor, y se puede guardar", () => {
    expect(RECOMMENDED).toMatchObject({
      exchanges: true,
      exchangeDays: 7,
      exchangeCost: "shipping",
      freeExchanges: 1,
      returns: true,
      returnDays: 7,
      returnMoney: "credit",
      faultOffer: "choice",
      faultShipping: "store",
    })
    for (const policy of [RECOMMENDED, ...Object.values(DEMO_POLICIES)]) {
      expect(policyInput.parse(policy)).toEqual(policy)
      expect(policyProblem(policy)).toBeNull()
    }
  })

  it("por dónde vuelve sale de Entregas; el empaque, de lo que vende", () => {
    expect(proposalFor({ courier: true, store: false, parcel: false }, ["Blusas"])).toMatchObject({
      byCourier: true,
      atStore: false,
      byAgency: false,
      withTag: true,
      withBox: false,
    })
    expect(proposalFor({ courier: false, store: true, parcel: true }, ["Zapatillas"])).toMatchObject({
      byCourier: false,
      atStore: true,
      byAgency: true,
      withBox: true,
    })
  })

  it("la copia de días para la versión anterior y lo que no se puede guardar", () => {
    expect(policyFaultDays({ warranty: "none", warrantyDuration: null })).toBe(0)
    expect(faultDaysCopy({ warranty: "custom", warrantyDuration: "P3M" })).toBe(90)
    expect(policyProblem({ ...lia, byCourier: false, atStore: false, byAgency: false })).toEqual({
      byCourier: "Elige al menos una forma en que lo devuelve",
    })
    expect(policyProblem({ ...lia, exchangeCost: "fee", exchangeFeeCents: 0 })).toEqual({
      exchangeFeeCents: "Escribe cuánto cuesta cada cambio",
    })
  })
})

describe("los casos con la recomendada (tablero 08, 1 a 16)", () => {
  it("1 · talla equivocada: se cambia, gratis por ser el primero, un solo viaje", () => {
    const check = checkPolicy(lia, andrea)
    expect(check).toMatchObject({ inside: true, line: "exchange", shippingCents: 0, dueCents: 0 })
    const text = sofiWords(lia, check, words)
    expect(text).toContain("Estás dentro de los 7 días.")
    expect(text).toContain("Tiene que estar sin uso y con su etiqueta.")
    expect(text).toContain("Es tu primer cambio de este pedido: es gratis.")
    expect(text).toContain("te lleva la M y recoge la S en el mismo viaje, el viernes, de 2 a 6 p. m.")
  })

  it("2 · el segundo cambio del mismo pedido paga el envío, con su enlace de pago", () => {
    const check = checkPolicy(lia, { ...andrea, exchangesBefore: 1 })
    expect(check).toMatchObject({ inside: true, shippingCents: 1200, dueCents: 1200 })
    expect(sofiWords(lia, check, words)).toContain(
      "El envío del cambio cuesta S/ 12: lo pagas en tu enlace de pago.",
    )
  })

  it("3 · dañado al día 10: por «Si vino fallado» (30 días), elige ella, el envío lo pone la tienda", () => {
    const check = checkPolicy(lia, { ...devolver, motive: "fault", days: 10 })
    expect(check).toMatchObject({ inside: true, fault: true, limitDays: 30, shippingCents: 0 })
    expect(check.money).toBe("original_method")
  })

  it("4 · quiere su dinero sin falla: no se promete dinero; se ofrece saldo a favor", () => {
    const check = checkPolicy(lia, { ...devolver, wants: "original_method" })
    expect(check).toMatchObject({ inside: true, line: "credit", money: "store_credit", wantRefused: true })
    const text = sofiWords(lia, check, { ...words, takes: null })
    expect(text).toContain("En Moda Lía no devolvemos dinero")
    expect(text).toContain("como saldo a favor")
  })

  it("5 y 6 · más caro paga la diferencia en un solo enlace; más barato le queda saldo", () => {
    const up = checkPolicy(lia, { ...andrea, backCents: 9900, takesCents: 12900 })
    expect(up).toMatchObject({ differenceCents: 3000, dueCents: 3000 })
    expect(sofiWords(lia, up, words)).toContain("te mando tu enlace de pago por S/ 30")
    const down = checkPolicy(lia, { ...andrea, way: "store", backCents: 14900, takesCents: 11900 })
    expect(down).toMatchObject({ moneyCents: 3000, money: "store_credit", shippingCents: 0 })
  })

  it("7 y 8 · la regla del producto: la condición la ve una persona; ropa interior no entra", () => {
    const crema: AppliedRule = {
      kind: "condition",
      days: null,
      condition: "Solo cerrada y con su sello.",
      label: "Cosmética",
    }
    const check = checkPolicy(lia, { ...andrea, rule: crema })
    expect(check).toMatchObject({ inside: true, condition: "Solo cerrada y con su sello." })
    expect(sofiWords(lia, check, words)).toContain("«Solo cerrada y con su sello.»")
    const interior: AppliedRule = { kind: "none", days: null, condition: null, label: "Ropa interior" }
    expect(checkPolicy(lia, { ...andrea, rule: interior }).outside?.code).toBe("not_exchangeable")
    // Si vino fallada, vale «Si vino fallado», no la regla.
    expect(checkPolicy(lia, { ...andrea, motive: "fault", rule: interior }).inside).toBe(true)
  })

  it("9 · lo de oferta: solo cambio o saldo a favor; su dinero, no", () => {
    const oferta: AppliedRule = {
      kind: "exchange_or_credit",
      days: null,
      condition: null,
      label: "Lo que se vendió en oferta",
    }
    const refund = { ...lia, returnMoney: "choice" as const }
    const check = checkPolicy(refund, { ...devolver, rule: oferta, wants: "original_method" })
    expect(check).toMatchObject({ inside: true, line: "credit" })
  })

  it("11 · fuera de plazo, con los números, y ofrece pasarlo a una persona", () => {
    const check = checkPolicy(lia, { ...andrea, days: 12 })
    expect(check.outside).toEqual({ code: "past_deadline", text: "Pasó el plazo: 12 días de 7" })
    const text = sofiWords(lia, check, words)
    expect(text).toContain("hasta 7 días después de la entrega, y ya pasaron 12")
    expect(text).toContain("le paso tu caso a una persona del equipo")
  })

  it("12 · tienda que todavía no usa su política: nada se promete, se consulta", () => {
    const check = checkPolicy(lia, andrea, false)
    expect(check.outside?.code).toBe("no_policy")
    expect(sofiWords(lia, check, words)).toBe(
      "Gracias, Andrea. Lo consulto con la tienda y te aviso por aquí.",
    )
  })

  it("13 · una nota que contradice lo elegido se avisa y no se muestra", () => {
    const policy = { ...lia, note: "Si no te gusta, te devolvemos tu dinero sin preguntas." }
    expect(noteProblem(policy)).toContain("tu devolución no devuelve dinero")
    expect(read(policy).note).toBeNull()
    expect(noteProblem({ ...policy, returnMoney: "choice" })).toBeNull()
    expect(read({ ...policy, returnMoney: "choice" }).note).toBe(policy.note)
  })
})

describe("la tienda que eligió distinto (17 a 22)", () => {
  it("17 · solo por uno de igual o mayor valor", () => {
    const policy = { ...lia, priceUp: "same_or_more" as const }
    const check = checkPolicy(policy, { ...andrea, backCents: 14900, takesCents: 11900 })
    expect(check.outside?.code).toBe("lower_value")
  })

  it("18 · con falla, el envío lo paga ella: se cobra", () => {
    const policy = { ...lia, faultShipping: "customer" as const }
    const check = checkPolicy(policy, { ...andrea, motive: "fault" })
    expect(check).toMatchObject({ inside: true, shippingCents: 1200, dueCents: 1200 })
    expect(read(policy).lines[2]!.text).toContain("El envío lo pagas **tú**")
  })

  it("19 y 20 · con falla solo cambio, o lo revisa una persona", () => {
    const only = { ...lia, faultOffer: "exchange_only" as const }
    expect(checkPolicy(only, { ...devolver, motive: "fault" }).outside?.code).toBe(
      "fault_exchange_only",
    )
    expect(checkPolicy(only, { ...andrea, motive: "fault" }).inside).toBe(true)
    const review = { ...lia, faultOffer: "review" as const }
    const check = checkPolicy(review, { ...andrea, motive: "fault" })
    expect(check.outside?.code).toBe("fault_review")
    expect(sofiWords(review, check, words)).toContain("Una persona de la tienda lo revisa")
  })

  it("21 · la diferencia no se devuelve: se avisa y el total queda en cero", () => {
    const policy = { ...lia, priceDown: "keep" as const }
    const check = checkPolicy(policy, { ...andrea, way: "store", backCents: 14900, takesCents: 11900 })
    expect(check).toMatchObject({ moneyCents: 0, keptCents: 3000, dueCents: 0 })
    expect(sofiWords(policy, check, words)).toContain("esa diferencia no se devuelve")
  })

  it("24 · sin reparto con horarios Sofi no inventa la fecha", () => {
    const text = sofiWords(lia, checkPolicy(lia, andrea), {
      ...words,
      pickup: { courier: null, day: null, slot: null },
    })
    expect(text).toContain("en el mismo viaje.")
    expect(text).toContain("Te escribimos para coordinar el recojo.")
  })

  it("25 · «Nada: cambiar es gratis»: el segundo del mismo pedido tampoco se cobra", () => {
    const policy = { ...lia, exchangeCost: "free" as const }
    expect(checkPolicy(policy, { ...andrea, exchangesBefore: 1 }).dueCents).toBe(0)
    expect(read(policy).lines[0]!.text).toBe("**Cambiar es gratis**: el envío lo ponemos nosotros.")
    expect(read(policy).headline).toBe("Cambio hasta 7 días · gratis")
  })
})

describe("las cinco tiendas (tablero 11) y lo que lee su clienta", () => {
  it("A · solo cambios y el envío lo paga ella", () => {
    const a: ReturnPolicy = {
      ...lia,
      returns: false,
      freeExchanges: 0,
      withTag: false,
      withBox: true,
    }
    expect(plain(a)).toEqual([
      "✓ Cambio · hasta 7 días. El envío del cambio lo pagas tú: lo mismo que tu envío normal. Si lo traes a la tienda, no pagas nada.",
      "✕ Devolución. No hacemos devoluciones.",
      "✓ Garantía · 30 días. Tú eliges: te lo cambiamos o te devolvemos tu dinero. El envío lo ponemos nosotros.",
    ])
    expect(read(a).headline).toBe("Cambio hasta 7 días")
    // 28 · pide la 38 con recojo: paga S/ 12 en el enlace; si lo trae, nada; su dinero, no.
    expect(checkPolicy(a, andrea).dueCents).toBe(1200)
    expect(checkPolicy(a, { ...andrea, way: "store" }).dueCents).toBe(0)
    const money = checkPolicy(a, { ...devolver, wants: "original_method" })
    expect(money.outside?.code).toBe("no_returns")
    expect(sofiWords(a, money, { ...words, takes: null })).toContain(
      "no devolvemos dinero ni damos saldo a favor por devolverlo. Sí te lo puedo cambiar.",
    )
  })

  it("B · cambios gratis y su dinero en 3 días, descontando el recojo", () => {
    const b: ReturnPolicy = { ...lia, exchangeCost: "free", returnMoney: "refund", returnDays: 3 }
    expect(plain(b)[1]).toBe(
      "✓ Devolución · hasta 3 días. Nos lo devuelves y te devolvemos lo que pagaste por el producto. El envío de tu compra no se devuelve. Si lo recogemos en tu casa, el envío del recojo se descuenta de lo que recuperas.",
    )
    // 29 · día 2 pide su dinero con recojo: S/ 89 menos S/ 12; el día 5 pasó el plazo de la devolución.
    const day2 = checkPolicy(b, { ...devolver, days: 2, wants: "original_method" })
    expect(day2).toMatchObject({ inside: true, line: "refund", moneyCents: 7700, money: "original_method" })
    const day5 = checkPolicy(b, { ...devolver, days: 5, wants: "original_method" })
    expect(day5.outside).toEqual({ code: "past_deadline", text: "Pasó el plazo: 5 días de 3" })
    // Y si lo da como saldo a favor, la que pide su dinero recibe saldo.
    const credit = checkPolicy(
      { ...b, returnMoney: "credit" },
      { ...devolver, days: 2, wants: "original_method" },
    )
    expect(credit).toMatchObject({ inside: true, line: "credit", wantRefused: true })
  })

  it("C · ni cambios ni devoluciones, salvo fallado", () => {
    const c: ReturnPolicy = { ...lia, exchanges: false, returns: false }
    expect(read(c).headline).toBeNull()
    expect(checkPolicy(c, andrea).outside?.code).toBe("no_exchanges")
    expect(checkPolicy(c, devolver).outside?.code).toBe("no_returns")
    expect(checkPolicy(c, { ...andrea, motive: "fault" }).inside).toBe(true)
  })

  it("D · S/ 10 por cambio, el primero gratis; con falla no se cobra", () => {
    const d: ReturnPolicy = { ...lia, exchangeCost: "fee", exchangeFeeCents: 1000 }
    expect(read(d).lines[0]!.text).toBe(
      "El primer cambio de cada pedido es gratis. Desde el segundo, cada cambio cuesta **S/ 10**; no pagas envío aparte.",
    )
    expect(checkPolicy(d, andrea)).toMatchObject({ feeCents: 0, dueCents: 0 })
    const second = checkPolicy(d, { ...andrea, exchangesBefore: 1 })
    expect(second).toMatchObject({ feeCents: 1000, shippingCents: 0, dueCents: 1000 })
    expect(sofiWords(d, second, words)).toContain("El cambio cuesta S/ 10: lo pagas en tu enlace de pago.")
    expect(checkPolicy(d, { ...andrea, exchangesBefore: 1, motive: "fault" }).feeCents).toBe(0)
  })

  it("D · con monto y lo nuevo más barato: se dicen los dos números y cuadran con lo que vuelve", () => {
    const d: ReturnPolicy = { ...lia, exchangeCost: "fee", exchangeFeeCents: 1000, freeExchanges: 0 }
    const store = { ...andrea, way: "store" as const }
    // Vuelve 100, se lleva 80: le quedan 10 de saldo.
    const credit = checkPolicy(d, { ...store, backCents: 10000, takesCents: 8000 })
    expect(credit).toMatchObject({ moneyCents: 1000, dueCents: 0, feeCents: 1000 })
    const said = sp(sofiWords(d, credit, words))
    expect(said).toContain("Lo nuevo cuesta S/ 20 menos y el cambio cuesta S/ 10.")
    expect(said).toContain("Te quedan S/ 10 como saldo a favor")
    // Vuelve 100, se lleva 98: paga 8 en su enlace.
    const pay = checkPolicy(d, { ...store, backCents: 10000, takesCents: 9800 })
    expect(pay.dueCents).toBe(800)
    expect(sp(sofiWords(d, pay, words))).toContain(
      "Lo nuevo cuesta S/ 2 menos y el cambio cuesta S/ 10: te mando tu enlace de pago por S/ 8.",
    )
    // La diferencia no se devuelve: lo que sobra se queda.
    const keep = { ...d, priceDown: "keep" as const }
    const kept = checkPolicy(keep, { ...store, backCents: 10000, takesCents: 8000 })
    expect(kept).toMatchObject({ moneyCents: 0, dueCents: 0 })
    expect(sp(sofiWords(keep, kept, words))).toContain(
      "Lo nuevo cuesta S/ 20 menos y el cambio cuesta S/ 10: lo que sobra no se devuelve.",
    )
  })

  it("pide saldo y vale su dinero: no le dice que el dinero no se devuelve", () => {
    const p: ReturnPolicy = { ...lia, returnMoney: "refund" }
    const check = checkPolicy(p, { ...devolver, wants: "store_credit" })
    expect(check).toMatchObject({ line: "refund", wantRefused: false })
    expect(sofiWords(p, check, { ...words, takes: null })).not.toContain("no devolvemos dinero")
  })

  it("35 · monto fijo y lo trae a la tienda: «No paga nada»", () => {
    const d: ReturnPolicy = {
      ...lia,
      exchangeCost: "fee",
      exchangeFeeCents: 1000,
      exchangeFeeAtStore: false,
      freeExchanges: 0,
    }
    expect(checkPolicy(d, andrea).dueCents).toBe(1000)
    expect(checkPolicy(d, { ...andrea, way: "store" }).dueCents).toBe(0)
    expect(read(d).lines[0]!.text).toContain("Si lo traes a la tienda, no pagas nada.")
  })

  it("E · solo saldo a favor, nunca dinero: así viene", () => {
    const check = checkPolicy(lia, devolver)
    expect(check).toMatchObject({ inside: true, line: "credit", moneyCents: 7700, money: "store_credit" })
  })

  it("33 · «ella elige»: saldo a favor o su dinero, con un solo plazo", () => {
    const both: ReturnPolicy = { ...lia, returnMoney: "choice", returnDays: 3 }
    expect(checkPolicy(both, devolver).moneyChoice).toBe(true)
    expect(sofiWords(both, checkPolicy(both, devolver), { ...words, takes: null })).toContain(
      "Tú eliges",
    )
    expect(plain(both)[1]).toBe(
      "✓ Devolución · hasta 3 días. Nos lo devuelves y recuperas lo que pagaste por el producto: tú eliges saldo a favor para otra compra (vale 6 meses) o tu dinero. El envío de tu compra no se devuelve. Si lo recogemos en tu casa, el envío del recojo se descuenta de lo que recuperas.",
    )
    expect(checkPolicy(both, { ...devolver, days: 5 }).outside?.code).toBe("past_deadline")
  })

  it("34 · no acepta cambios pero sí saldo: Sofi ofrece devolverlo con saldo", () => {
    const p: ReturnPolicy = { ...lia, exchanges: false }
    const check = checkPolicy(p, andrea)
    expect(check.outside?.code).toBe("no_exchanges")
    expect(sofiWords(p, check, words)).toContain(
      "Si lo devuelves, te puedo dejarte lo que pagaste como saldo a favor para otra compra",
    )
  })
})

describe("las reglas de «Productos con otra regla»", () => {
  const rules: ReturnRule[] = [
    { target: "category", category: "Ropa interior", productId: null, groupKey: null, kind: "none", days: null, condition: null },
    { target: "product", category: null, productId: "p1", productName: "Crema 50 ml", groupKey: null, kind: "condition", days: null, condition: "Solo cerrada." },
    { target: "on_sale", category: null, productId: null, groupKey: null, kind: "exchange_or_credit", days: null, condition: null },
    { target: "group", category: null, productId: null, groupKey: "custom_made", kind: "none", days: null, condition: null },
  ]

  it("la del producto manda sobre su categoría; se copia al vender", () => {
    expect(soldRuleOf(rules, { productId: "p1", productName: "Crema 50 ml", category: "Ropa interior" })).toEqual({
      kind: "condition",
      days: null,
      condition: "Solo cerrada.",
      label: "Crema 50 ml",
    })
    expect(soldRuleOf(rules, { productId: "p2", productName: "Bóxer", category: "ropa  interior" })).toEqual({ kind: "store" })
    expect(soldRuleOf(rules, { productId: "p2", productName: "Bóxer", category: "Ropa interior" }).kind).toBe("none")
  })

  it("en el caso: la de la venta, luego oferta, luego la de antes; vale la más estricta", () => {
    expect(caseRuleOf(rules, { kind: "store" }, { onSale: true, notChangeable: null })?.kind).toBe("exchange_or_credit")
    expect(caseRuleOf(rules, null, { onSale: false, notChangeable: "custom_made" })?.label).toBe("Lo hecho a medida")
    expect(caseRuleOf(rules, { kind: "store" }, { onSale: false, notChangeable: null })).toBeNull()
    const a: AppliedRule = { kind: "condition", days: null, condition: "x", label: "a" }
    const b: AppliedRule = { kind: "exchange_only", days: null, condition: null, label: "b" }
    expect(strictest([a, null, b])?.label).toBe("b")
  })

  it("se leen con las mismas palabras de la política", () => {
    expect(read(lia, rules).rules).toBe(
      "Ropa interior: no tiene cambio ni devolución. Crema 50 ml: «Solo cerrada.». Lo que se vendió en oferta: cambio, o devolución con saldo a favor. Lo hecho a medida: no tiene cambio ni devolución.",
    )
  })
})

describe("lo que cita Sofi y lo que lee la clienta", () => {
  it("las tres líneas, en el mismo orden, con «enlace» y sin «agencia»", () => {
    const lines = policyLines({ ...lia, byAgency: true }, [], "PEN")
    expect(lines[0]).toBe("Si no te quedó o no te gustó:")
    expect(lines[1]).toMatch(
      /^✓ Cambio · hasta 7 días\. El primer cambio de cada pedido es gratis\./,
    )
    expect(lines[2]).toBe(
      "✓ Devolución · hasta 7 días. Nos lo devuelves y te queda lo que pagaste por el producto como saldo a favor para otra compra (vale 6 meses). Si lo recogemos en tu casa, el envío del recojo se descuenta de tu saldo.",
    )
    const fault = lines.indexOf("Si te llegó fallado:")
    expect(fault).toBeGreaterThan(2)
    expect(lines[fault + 1]).toMatch(/^✓ Garantía · 30 días\./)
    const all = lines.join(" ")
    expect(all).toContain("lo mandas por una empresa de envíos")
    expect(all).not.toMatch(/\blink\b|agencia|provincia/i)
  })

  it("en el pedido dice el envío con su número", () => {
    const order = customerPolicy(lia, [], { currency: "PEN", tripCents: 1200 })
    expect(sp(order.lines[0]!.text)).toContain("lo mismo que tu envío normal (S/ 12)")
    expect(sp(order.lines[1]!.text)).toContain("el envío del recojo (S/ 12) se descuenta de tu saldo")
  })

  it("la devolución se guarda en las columnas de siempre y vuelve igual", () => {
    for (const returnMoney of ["credit", "refund", "choice"] as const) {
      const p = { ...lia, returnMoney, returnDays: 15, returnPickup: "store" as const }
      expect(returnFromStored(returnToStored(p))).toEqual({
        returns: true,
        returnMoney,
        returnDays: 15,
        returnPickup: "store",
      })
    }
    expect(returnToStored({ ...lia, returns: false })).toMatchObject({
      creditOn: false,
      refundOn: false,
    })
    // Lo de antes con dos plazos: vale el más corto.
    expect(
      returnFromStored({
        creditOn: true,
        creditDays: 7,
        creditPickup: "customer",
        refundOn: true,
        refundDays: 15,
        refundPickup: "customer",
        returnMoney: "credit",
      }),
    ).toMatchObject({ returnMoney: "choice", returnDays: 7 })
  })

  it("«Revisada» se suma sin repetir", () => {
    expect(reviewedWith(["fault"], "lines")).toEqual(["lines", "fault"])
    expect(reviewedWith(["lines"], "lines")).toEqual(["lines"])
  })
})

describe("una regla no promete lo que la devolución no da", () => {
  it("«cambio, o devolución con saldo a favor» se lee «solo cambio» si la devolución no deja saldo", () => {
    const rule = { kind: "exchange_or_credit" as const, days: null, condition: null }
    expect(ruleWords(rule, { returns: true, returnMoney: "choice" })).toBe(RULE_WORDS.exchange_or_credit)
    expect(ruleWords(rule, { returns: true, returnMoney: "refund" })).toBe(RULE_WORDS.exchange_only)
    expect(ruleWords(rule, { returns: false, returnMoney: "credit" })).toBe(RULE_WORDS.exchange_only)
  })
})
