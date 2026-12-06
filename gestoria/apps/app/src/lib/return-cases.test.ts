import { describe, expect, it } from "vitest"
import {
  afterReviewText,
  caseEventText,
  caseName,
  caseRows,
  caseTone,
  faultKindOptions,
  type ReturnCase,
  requestBody,
  warrantyWords,
} from "./return-cases"

/** Cómo se dice un cambio o una devolución: todo viene evaluado del servidor, aquí solo se nombra. */
const money = (cents: number) => `S/ ${cents / 100}`
const today = "2026-11-28"
const LIMA = "America/Lima"

const andrea: ReturnCase = {
  id: "c-1",
  kind: "exchange",
  title: "Cambio",
  stage: "Cambio por aprobar",
  state: "requested",
  motive: "too_small",
  motiveText: "Le queda chica",
  said: "me quedó chica, ¿la puedo cambiar por una talla más?",
  notChangeable: null,
  order: { id: "o-7", number: "0147" },
  exchange: null,
  customer: { id: "k-1", name: "Andrea Castillo" },
  conversationId: null,
  returns: [
    {
      variantId: "v-37",
      name: "Sandalia de tiras dorado · 37",
      quantity: 1,
      unitCents: 8900,
      outcome: null,
      outcomeNote: null,
      photoId: null,
    },
  ],
  takes: [
    {
      variantId: "v-38",
      name: "Sandalia de tiras dorado · 38",
      quantity: 1,
      unitCents: 8900,
      short: false,
      photoId: null,
    },
  ],
  way: "pickup",
  agency: null,
  agencyCity: null,
  tracking: null,
  pickup: { on: "2026-11-29", courierName: "Kevin", slot: "2 a 6 p. m." },
  check: {
    inside: true,
    outside: null,
    days: 2,
    limitDays: 7,
    fault: false,
    shippingPayer: "store",
    shippingCents: 0,
    chargedCents: 0,
    differenceCents: 0,
    dueCents: 0,
    moneyCents: 0,
    money: null,
    moneyChoice: false,
    moneyWhen: "on_review",
    noStock: null,
    creditMonths: 6,
  },
  problems: null,
  sofi: null,
  card: null,
  insists: false,
  exception: false,
  decisionNote: null,
  receivedNote: null,
  photos: [],
  path: [],
  toDo: { kind: "approve", label: "Aprobar" },
  currency: "PEN",
  approver: "persona",
  policy: [],
  credit: null,
  refund: null,
  paymentName: "Plin",
  paymentMethodId: null,
}

describe("el caso, como lo dice el cajón", () => {
  it("dice por qué, la política, lo que vuelve y sale, cómo vuelve y quién paga el envío", () => {
    expect(caseName(andrea)).toBe("Cambio C-0147")
    expect(caseRows(andrea, money, today, LIMA)).toEqual([
      ["Por qué", "Le queda chica · «me quedó chica, ¿la puedo cambiar por una talla más?»"],
      ["Política", "Dentro: 2 días de 7."],
      ["Vuelve", "Sandalia de tiras dorado · 37 (S/ 89)"],
      ["Sale", "Sandalia de tiras dorado · 38 (S/ 89)"],
      ["Cómo vuelve", "Kevin lo recoge en el mismo viaje del cambio · mañana, 2 a 6 p. m."],
      ["Envío de vuelta", "Lo pone la tienda"],
    ])
  })

  it("fuera de la política dice por qué, y la excepción con su motivo", () => {
    const outside = {
      ...andrea,
      exception: true,
      decisionNote: "Clienta frecuente",
      check: andrea.check && {
        ...andrea.check,
        inside: false,
        outside: { code: "past_deadline", text: "Pasó el plazo: 12 días de 7" },
      },
    }
    expect(caseRows(outside, money, today, LIMA)[1]).toEqual([
      "Política",
      "Pasó el plazo: 12 días de 7. Excepción: «Clienta frecuente».",
    ])
  })

  it("una devolución por agencia dice lo que se devuelve, por dónde y lo que paga ella", () => {
    const renata: ReturnCase = {
      ...andrea,
      kind: "return",
      title: "Devolución",
      takes: [],
      way: "agency",
      agency: "Shalom",
      agencyCity: "Arequipa",
      tracking: "8830-1175",
      customer: { id: "k-2", name: "Renata Gil" },
      paymentName: "En línea",
      check: andrea.check && {
        ...andrea.check,
        shippingPayer: "customer",
        shippingCents: 1500,
        moneyCents: 12900,
        money: "original_method",
      },
    }
    const rows = Object.fromEntries(caseRows(renata, money, today, LIMA))
    expect(rows["Se le devuelve"]).toBe("S/ 129 · en línea, después de recibir y revisar")
    expect(rows["Cómo vuelve"]).toBe("Por Shalom desde Arequipa, N.º 8830-1175")
    expect(rows["Envío de vuelta"]).toBe("Lo paga Renata (S/ 15)")
    expect(afterReviewText(renata, money)).toBe("Después toca devolverle S/ 129 en línea.")
    expect(
      afterReviewText(
        { ...renata, check: renata.check && { ...renata.check, money: "store_credit" } },
        money,
      ),
    ).toBe("gestorIA deja S/ 129 a favor de Renata: se descuenta solo en su próxima compra.")
  })

  it("lo revisado dice lo que pasó en el kardex", () => {
    const reviewed: ReturnCase = {
      ...andrea,
      state: "reviewed",
      returns: [
        {
          ...(andrea.returns[0] as ReturnCase["returns"][number]),
          outcome: "warranty",
          outcomeNote: "Suela despegada en el talón",
        },
      ],
    }
    expect(Object.fromEntries(caseRows(reviewed, money, today, LIMA)).Revisión).toBe(
      "Garantía con el proveedor · Suela despegada en el talón. No vuelve al stock: sale como «garantía con el proveedor» en el kardex.",
    )
  })

  it("el tono: abierto en ámbar, terminado en verde, lo que no se hizo en gris", () => {
    expect(caseTone("requested")).toBe("warning")
    expect(caseTone("reviewed")).toBe("warning")
    expect(caseTone("closed")).toBe("success")
    expect(caseTone("rejected")).toBe("outline")
  })

  it("la historia nombra cada paso del caso", () => {
    expect(caseEventText({ step: "requested", kind: "exchange" })).toBe("Pidió un cambio")
    expect(caseEventText({ step: "approved", kind: "return", alone: true })).toBe(
      "Aprobó la devolución sola, dentro de tu política",
    )
    expect(caseEventText({ step: "reviewed", kind: "exchange" })).toBe("Revisó lo que volvió")
    expect(
      caseEventText({
        step: "topic_closed",
        topic: "La caja llegó aplastada",
        resolution: "Le mandamos una caja nueva",
      }),
    ).toBe("Cerró el reclamo: La caja llegó aplastada — Le mandamos una caja nueva")
  })
})

describe("pedir un cambio o una devolución", () => {
  const values = {
    kind: "exchange" as const,
    motive: "too_small" as const,
    said: "  ",
    notChangeable: "no",
    back: [
      { variantId: "v-37", checked: true, quantity: "1" },
      { variantId: "v-med", checked: false, quantity: "2" },
    ],
    takes: [
      { variantId: "v-38", quantity: "1" },
      { variantId: "", quantity: "1" },
    ],
    way: "pickup" as const,
    agency: "Shalom",
    agencyCity: "Arequipa",
    wants: "",
    pickupOn: "2026-11-29",
  }

  it("manda solo lo marcado, sin campos vacíos ni lo que no aplica a cómo vuelve", () => {
    expect(requestBody(values)).toEqual({
      kind: "exchange",
      motive: "too_small",
      said: null,
      notChangeable: null,
      returns: [{ variantId: "v-37", quantity: 1 }],
      takes: [{ variantId: "v-38", quantity: 1 }],
      way: "pickup",
      agency: null,
      agencyCity: null,
      wants: null,
      pickupOn: "2026-11-29",
    })
  })

  it("una devolución no se lleva nada; por agencia lleva su agencia y no el día del recojo", () => {
    const body = requestBody({
      ...values,
      kind: "return",
      way: "agency",
      wants: "store_credit",
      notChangeable: "underwear",
    })
    expect(body.takes).toEqual([])
    expect(body.agency).toBe("Shalom")
    expect(body.pickupOn).toBeNull()
    expect(body.wants).toBe("store_credit")
    expect(body.notChangeable).toBe("underwear")
    // Si vino fallado, lo que no se cambia no aplica.
    expect(
      requestBody({ ...values, motive: "fault", notChangeable: "underwear" }).notChangeable,
    ).toBe(null)
  })
})

describe("pedir por garantía", () => {
  it("dice qué se le da, restringido por la oferta de la tienda", () => {
    expect(faultKindOptions("exchange_only").map((o) => o.value)).toEqual(["exchange"])
    expect(faultKindOptions("choice").map((o) => o.value)).toEqual(["exchange", "return"])
    expect(faultKindOptions("review").map((o) => o.label)).toEqual([
      "Se lo cambias",
      "Le devuelves su dinero",
    ])
    expect(faultKindOptions(undefined)).toHaveLength(2)
  })

  it("dice el plazo de la garantía", () => {
    expect(warrantyWords(365)).toBe("1 año")
    expect(warrantyWords(730)).toBe("2 años")
    expect(warrantyWords(180)).toBe("6 meses")
    expect(warrantyWords(30)).toBe("30 días")
    expect(warrantyWords(45)).toBe("45 días")
    expect(warrantyWords(1)).toBe("1 día")
  })
})
