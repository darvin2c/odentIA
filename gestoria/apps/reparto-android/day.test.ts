import { describe, expect, it } from "vitest"
import type { CourierCash, CourierDay, CourierOrder } from "../api/src/courier-view"
import {
  agencyMissing,
  cashInHand,
  cashView,
  doneText,
  doneTitle,
  idleBandText,
  isSaved,
  leaveLabel,
  pausedText,
  quickWithSaid,
  sharingText,
  streetLabel,
  leaveNote,
  lineText,
  changeText,
  chargeText,
  groupsOf,
  isBack,
  mapURL,
  missedChoices,
  nextAfter,
  pendingOf,
  proofNotConfirmed,
  qrRows,
  quickAmounts,
  telURL,
  todayPlan,
  toPick,
  unmarkedText,
  waysOf,
  withPending,
} from "./day"

/**
 * Las cuentas de la pantalla de Reparto (`day.ts`): lo que manda el servidor se agrupa por tienda,
 * se propone la parada de ahora y se dice como el lienzo (tableros 06 a 10).
 */

/** `Intl` separa el símbolo con un espacio que no se parte. */
const plain = (text: string) => text.replace(/\s/g, " ")

function order(id: string, over: Partial<CourierOrder> = {}): CourierOrder {
  return {
    id,
    number: id,
    customerName: "Rocío Paredes",
    phone: "+51987654321",
    address: "Av. Los Ruiseñores 312",
    zone: "Santa Anita",
    notes: "",
    trip: "route",
    agency: null,
    tracking: null,
    day: "2026-11-27",
    slot: null,
    step: "on_the_way",
    atDoor: true,
    totalCents: 15200,
    dueCents: 15200,
    doorCents: 15200,
    paysWithCents: null,
    changeCents: null,
    pendingCents: 0,
    confirmedCents: 0,
    waitingStore: false,
    link: null,
    lines: [],
    doneAt: null,
    pickup: null,
    missed: null,
    failedTrip: null,
    ...over,
  }
}

function day(orders: CourierOrder[], name = "Calzados Rosa"): CourierDay {
  return {
    store: {
      storeId: name,
      courierId: "k",
      name,
      color: "#be185d",
      currency: "PEN",
      payCents: 800,
      team: false,
    },
    today: "2026-11-27",
    methods: [],
    shippedAt: null,
    orders,
    sencilloCents: 0,
    tomorrow: 0,
  }
}

describe("«Hoy»", () => {
  it("agrupa lo de una tienda: por salir, la ruta, la agencia y lo que se empaca", () => {
    const groups = groupsOf(
      day([
        order("1", { step: "to_ship" }),
        order("2"),
        order("3", { step: "delivered" }),
        order("4", { trip: "agency", step: "to_ship", agency: "Olva Courier" }),
        order("5", { step: "preparing" }),
      ]),
    )
    expect(groups.toLeave.map((o) => o.id)).toEqual(["1"])
    expect(groups.route.map((o) => o.id)).toEqual(["2", "3"])
    expect(groups.agency.map((o) => o.id)).toEqual(["4"])
    expect(groups.packing).toBe(1)
  })

  it("«Ahora» propone la primera en la calle; lo demás queda por tienda, sin mezclarlas", () => {
    const rosa = day([
      order("1", { step: "delivered" }),
      order("2"),
      order("3"),
      order("4", { trip: "agency", step: "to_ship", agency: "Shalom" }),
    ])
    const hoja = day([order("5", { step: "to_ship" }), order("6", { step: "to_ship" })], "Hoja Viva")
    const plan = todayPlan([rosa, hoja], null)
    expect(plan.now?.order.id).toBe("2")
    expect(plan.stops).toBe(2)
    expect(plan.total).toBe(6)
    const [first, second] = plan.sections
    expect(first!.street.map((o) => o.id)).toEqual(["3"])
    expect(first!.agency.map((o) => o.id)).toEqual(["4"])
    expect(first!.done.map((o) => o.id)).toEqual(["1"])
    expect(second!.toLeave.map((o) => o.id)).toEqual(["5", "6"])
    expect(second!.street).toEqual([])
  })

  it("se puede tocar cualquier otra parada: pasa a «Ahora» y sale de su lista", () => {
    const plan = todayPlan([day([order("2"), order("3")])], "3")
    expect(plan.now?.order.id).toBe("3")
    expect(plan.sections[0]!.street.map((o) => o.id)).toEqual(["2"])
    // Una ya hecha no vuelve a «Ahora»: se propone la primera que falta.
    expect(todayPlan([day([order("2"), order("3", { step: "delivered" })])], "3").now?.order.id).toBe("2")
  })

  it("sin nada en la calle, «Ahora» es la agencia; sin nada por hacer, no hay «Ahora»", () => {
    const agency = order("4", { trip: "agency", step: "to_ship", agency: "Shalom" })
    expect(todayPlan([day([order("1", { step: "to_ship" }), agency])], null).now?.order.id).toBe("4")
    expect(todayPlan([day([order("1", { step: "to_ship" })])], null).now).toBeNull()
  })

  it("al marcar una, sube la siguiente de la ruta, aunque sea de otra tienda", () => {
    const days = [
      day([order("1", { step: "delivered" }), order("2")]),
      day([order("3")], "Hoja Viva"),
    ]
    expect(nextAfter(days, "1")).toBe("2")
    expect(nextAfter(days, "2")).toBe("3")
    expect(nextAfter(days, "3")).toBe("2")
    // Recién marcada (la cola aún no se puso al día): nunca vuelve a ser la siguiente.
    expect(nextAfter([day([order("1"), order("2", { step: "delivered" })])], "1")).toBeNull()
  })

  it("la franja sin calle: por salir, o nada que llevar (no con todo entregado)", () => {
    expect(idleBandText(2)).toBe("2 por salir. Tu ubicación empieza con «Salí».")
    expect(idleBandText(0)).toBe("No compartes tu ubicación: no llevas pedidos.")
  })

  it("la franja con la lista guardada no dice si comparte ni si falta salir", () => {
    for (const toLeave of [0, 1, 3])
      expect(idleBandText(toLeave, true)).toBe("Tu ubicación se revisa cuando llegue la lista.")
  })

  it("lo marcado sin señal ya se ve hecho", () => {
    const [shown] = withPending(
      [day([order("1", { step: "to_ship" }), order("2"), order("3")])],
      [
        { orderId: "1", kind: "shipped" },
        { orderId: "2", kind: "delivered" },
        { orderId: "3", kind: "proof" },
      ],
    )
    expect(shown!.orders.map((o) => [o.step, o.waitingStore])).toEqual([
      ["on_the_way", false],
      ["delivered", false],
      ["on_the_way", true],
    ])
  })

  it("los recojos van en la ruta; lo que vuelve a la tienda ya no toca", () => {
    const pickup = { kind: "return" as const, said: null, back: [], done: false }
    const days = [
      day([
        order("1", { step: "to_pick_up", pickup }),
        order("2", { step: "picked_up", pickup: { ...pickup, done: true } }),
        order("3", { step: "returning" }),
        order("4"),
      ]),
    ]
    expect(groupsOf(days[0]!).route.map((o) => o.id)).toEqual(["1", "2", "3", "4"])
    expect(pendingOf(days[0]!).map((o) => o.id)).toEqual(["1", "4"])
    expect(toPick(days[0]!.orders[0]!)).toBe(true)
    expect(toPick(days[0]!.orders[1]!)).toBe(false)
  })

  it("lo recogido y lo que no se entregó se ven hechos sin esperar al servidor", () => {
    const pickup = { kind: "return" as const, said: null, back: [], done: false }
    const exchange = { ...pickup, kind: "exchange" as const }
    const [shown] = withPending(
      [day([order("1", { step: "to_pick_up", pickup }), order("2", { pickup: exchange }), order("3")])],
      [
        { orderId: "1", kind: "picked_up" },
        { orderId: "2", kind: "picked_up" },
        { orderId: "3", kind: "not_delivered" },
      ],
    )
    expect(shown!.orders.map((o) => o.step)).toEqual(["picked_up", "on_the_way", "returning"])
    // En un cambio, recoger no entrega lo nuevo: sigue su entrega.
    expect(toPick(shown!.orders[1]!)).toBe(false)
    expect(isBack(shown!.orders[2]!)).toBe(true)
  })

  it("lo que cobra, el mapa y el teléfono", () => {
    expect(plain(chargeText(order("1"), "PEN"))).toBe("S/ 152")
    expect(chargeText(order("1", { dueCents: 0, confirmedCents: 15200 }), "PEN")).toBe("Pagado")
    expect(chargeText(order("1", { dueCents: 0, doorCents: 0 }), "PEN")).toBe("No cobra")
    expect(chargeText(order("1", { waitingStore: true }), "PEN")).toBe("Espera a la tienda")
    expect(mapURL(order("1"))).toBe(
      "https://www.google.com/maps/search/?api=1&query=Av.%20Los%20Ruise%C3%B1ores%20312",
    )
    expect(telURL("+51 987-654-321")).toBe("tel:+51987654321")
  })
})

describe("Salir", () => {
  const orders = [
    order("1", { number: "0163", customerName: "Rocío Paredes" }),
    order("2", { number: "0165", customerName: "María Fernanda del Castillo" }),
    order("3", { number: "0164", customerName: "Jorge Poma" }),
  ]
  it("marcar es opcional: dice cuál falta y que puede salir igual", () => {
    expect(unmarkedText(orders, new Set(["1", "2"]), "Calzados Rosa")).toEqual({
      text: "Sin marcar: 0164 · Jorge P. Puedes salir igual.",
      ready: false,
    })
    expect(unmarkedText(orders, new Set(["1"]), "Calzados Rosa").text).toBe(
      "Sin marcar: 0165 · María F. y 0164 · Jorge P. Puedes salir igual.",
    )
    expect(unmarkedText(orders, new Set(), "Calzados Rosa").text).toBe(
      "No marcaste ninguno. Puedes salir igual.",
    )
  })
  it("cada paquete dice todos sus productos y qué cobra, sin «Cobra Espera…»", () => {
    expect(
      [
        { name: "Sandalia Lima", variant: "37 Camel", quantity: 1, photoId: null },
        { name: "Medias", variant: "Única", quantity: 3, photoId: null },
      ].map(lineText),
    ).toEqual(["Sandalia Lima · 37 Camel ×1", "Medias ×3"])
    expect(leaveNote(order("1", { waitingStore: true }), "PEN")).toBe("Espera a la tienda")
    expect(plain(leaveNote(order("1"), "PEN"))).toBe("Cobra S/ 152")
    expect(leaveNote(order("1", { dueCents: 0, doorCents: 0 }), "PEN")).toBe("Pagado: no cobra")
  })

  it("con todo marcado, dice quién lo verá", () => {
    expect(unmarkedText(orders, new Set(["1", "2", "3"]), "Calzados Rosa")).toEqual({
      text: "Llevas los 3. Al salir, Calzados Rosa puede ver dónde estás.",
      ready: true,
    })
    expect(unmarkedText(orders.slice(0, 1), new Set(), "Hoja Viva").text).toBe(
      "Sin marcar: 0163 · Rocío P. Puedes salir igual.",
    )
  })
})

describe("cobrar en la puerta", () => {
  it("las formas de cobrar van en su orden: el link primero", () => {
    const methods = [
      { id: "y", name: "Yape", kind: "yape" as const },
      { id: "c", name: "Efectivo", kind: "cash" as const },
    ]
    expect(waysOf(order("1", { link: "https://pago.test" }), methods).map((w) => w.value)).toEqual([
      "link",
      "cash",
      "wallet:y",
    ])
  })

  it("cada billetera es una forma con su nombre y su método", () => {
    const methods = [
      { id: "n", name: "Nequi", kind: "yape" as const },
      { id: "c", name: "Efectivo", kind: "cash" as const },
      { id: "y", name: "Yape", kind: "yape" as const },
    ]
    const ways = waysOf(order("1"), methods)
    expect(ways.map((w) => [w.value, w.label, w.method?.id])).toEqual([
      ["cash", "Efectivo", "c"],
      ["wallet:n", "Nequi", "n"],
      ["wallet:y", "Yape", "y"],
    ])
  })

  it("montos rápidos: «Justo», dos con billetes comunes y «Otro»", () => {
    const show = (due: number, currency = "PEN") =>
      quickAmounts(due, currency).map((q) => plain(q.label))
    expect(show(15200)).toEqual(["S/ 152", "S/ 160", "S/ 200", "Otro"])
    expect(show(12900)).toEqual(["S/ 129", "S/ 130", "S/ 150", "Otro"])
    expect(show(4000)).toEqual(["S/ 40", "S/ 50", "S/ 100", "Otro"])
    // Sin billetes conocidos de esa moneda no se inventan.
    expect(quickAmounts(5000, "XAF").map((q) => q.key)).toEqual(["exact", "other"])
    expect(quickAmounts(15200, "PEN")[0]).toMatchObject({ small: "Justo", cents: 15200 })
  })

  it("el vuelto, o lo que falta para completar", () => {
    expect(plain(changeText(20000, 15200, "PEN")!.text)).toBe("Dale de vuelto S/ 48")
    expect(changeText(15200, 15200, "PEN")).toEqual({ ok: true, text: "Justo: no hay vuelto" })
    expect(changeText(10000, 15200, "PEN")).toMatchObject({ ok: false })
    expect(plain(changeText(10000, 15200, "PEN")!.text)).toBe("Faltan S/ 52 para completar el pago.")
    expect(changeText(null, 15200, "PEN")).toBeNull()
  })

  it("la captura no confirmada: el servidor esperaba, ya no espera y todavía falta cobrar", () => {
    const waiting = order("1", { waitingStore: true })
    expect(proofNotConfirmed(waiting, order("1"), false)).toBe(true)
    expect(proofNotConfirmed(waiting, order("1", { dueCents: 0 }), false)).toBe(false)
    expect(proofNotConfirmed(null, order("1"), false)).toBe(false)
    expect(proofNotConfirmed(order("1"), order("1"), false)).toBe(false)
    // Con una captura todavía en la cola (reabrir mientras se envía) no se dice nada.
    expect(proofNotConfirmed(waiting, order("1"), true)).toBe(false)
  })

  it("el rechazo del servidor pide guardar la plata solo si fue en efectivo", () => {
    const methods = [
      { id: "c", name: "Efectivo", kind: "cash" as const },
      { id: "p", name: "POS", kind: "pos" as const },
    ]
    expect(cashInHand({ payments: [{ methodId: "c", amountCents: 15200 }] }, methods)).toBe(15200)
    expect(cashInHand({ payments: [{ methodId: "p", amountCents: 15200 }] }, methods)).toBe(0)
    expect(cashInHand({}, methods)).toBe(0)
  })

  it("la agencia pide el número y la foto", () => {
    expect(agencyMissing("12", null)).toMatch(/y toma la foto/)
    expect(agencyMissing("12", "file:///a.jpg")).toBe("Escribe el N.º de envío.")
    expect(agencyMissing("12345", null)).toBe("Toma la foto del comprobante.")
    expect(agencyMissing("12345", "file:///a.jpg")).toBeNull()
  })

  it("«No pagó» solo si había algo que cobrar", () => {
    expect(missedChoices(order("1", { doorCents: 0 })).map((c) => c.value)).toEqual([
      "no_estaba",
      "no_quiso",
    ])
    expect(missedChoices(order("1"))).toHaveLength(3)
  })

  it("el código del link cubre todo su cuadrado", () => {
    const code = qrRows("https://pago.test/abc")
    expect(code.runs).toHaveLength(code.size)
    for (const row of code.runs)
      expect(row.reduce((total, run) => total + run.length, 0)).toBe(code.size)
  })
})

describe("«Mi plata»", () => {
  function cash(over: Partial<CourierCash> = {}): CourierCash {
    return {
      store: day([]).store,
      today: "2026-11-27",
      collected: [],
      collectedCents: 0,
      toHandOverCents: 0,
      earlierCents: 0,
      receivedCents: 0,
      handovers: [],
      posCents: 0,
      walletCents: 0,
      ...over,
    }
  }
  const at = "2026-11-27T20:10:00Z"

  it("entrega a la tienda = lo de hoy + lo de otros días, cada uno una vez", () => {
    const view = cashView(
      cash({
        collected: [{ orderId: "1", number: "0163", customerName: "Rocío Paredes", cents: 15200, at, received: false }],
        collectedCents: 15200,
        toHandOverCents: 21200,
        earlierCents: 6000,
      }),
    )!
    expect(view.title).toBe("Entrega a Calzados Rosa")
    expect(view.amount).toBe(21200)
    expect(view.rows.map((r) => [r.label, r.cents])).toEqual([
      ["Cobrado hoy", 15200],
      ["De otros días", 6000],
    ])
    expect(view.rows[0]!.detail[0]).toMatch(/^0163 · Rocío P. · /)
  })

  it("una sola parte no repite la cifra de arriba", () => {
    const view = cashView(cash({ toHandOverCents: 6000, earlierCents: 6000 }))!
    expect(view.rows).toEqual([{ label: "De otros días", detail: [], cents: null }])
  })

  it("nada pendiente, con lo que faltó al recibir y sin ceros", () => {
    const view = cashView(
      cash({
        handovers: [{ id: "h", at, expectedCents: 8000, receivedCents: 7500, differenceCents: -500 }],
        receivedCents: 7500,
        walletCents: 8900,
      }),
    )!
    expect(plain(view.title)).toBe("Nada pendiente · faltaron S/ 5")
    expect(view.amount).toBeNull()
    expect(view.rows).toEqual([])
    expect(plain(view.received[0]!)).toMatch(/^La tienda recibió S\/ 75 a las? .*Faltaron S\/ 5: quedó anotado en Caja\.$/)
    expect(plain(view.direct!)).toBe("Con billetera cobraste S/ 89: ya está en la cuenta de la tienda.")
  })

  it("una tienda sin nada hoy no ocupa lugar", () => {
    expect(cashView(cash())).toBeNull()
  })
})

describe("la franja y los rótulos de «Hoy» (tablero 06 y 11)", () => {
  it("compartiendo: nunca «0 paradas», y con la batería baja dice cada cuánto va el punto", () => {
    expect(sharingText(3, "Calzados Rosa", false)).toBe("3 paradas · Calzados Rosa te ve.")
    expect(sharingText(1, "Calzados Rosa", false)).toBe("1 parada · Calzados Rosa te ve.")
    expect(sharingText(0, "Calzados Rosa", false)).toBe("Sin paradas por hacer · Calzados Rosa te ve.")
    expect(sharingText(3, "Calzados Rosa", true)).toBe("Batería baja: mandamos tu punto cada 2 minutos.")
  })

  it("en pausa dice desde qué hora, si se sabe", () => {
    const at = new Date(2026, 10, 30, 15, 20).toISOString()
    expect(plain(pausedText(at))).toMatch(/^Tu ubicación está en pausa desde las 3:20 p\. m\.$/)
    expect(plain(pausedText(new Date(2026, 10, 30, 13, 5).toISOString()))).toMatch(/desde la 1:05/)
    expect(pausedText(null)).toBe("Tu ubicación está en pausa.")
  })

  it("el monto que dijo la clienta va entre los rápidos, sin abrir el teclado", () => {
    const quick = quickAmounts(12900, "PEN")
    const keys = (q: { key: string }[]) => q.map((one) => one.key)
    const withSaid = quickWithSaid(quick, 20000, 12900, "PEN")
    expect(keys(withSaid)).toEqual(["exact", "a", "said", "other"])
    expect(withSaid[2]?.cents).toBe(20000)
    expect(quickWithSaid(quick, 15000, 12900, "PEN")).toBe(quick)
    expect(quickWithSaid(quick, null, 12900, "PEN")).toBe(quick)
    expect(quickWithSaid(quick, 10000, 12900, "PEN")).toBe(quick)
  })

  it("los rótulos no repiten la tienda que ya dice la tarjeta", () => {
    expect(streetLabel(2, "Calzados Rosa", false)).toBe("Después · 2")
    expect(streetLabel(2, "Calzados Rosa", true)).toBe("Después, de Calzados Rosa · 2")
    expect(leaveLabel(3, false)).toBe("Recoge en la tienda")
    expect(leaveLabel(2, true)).toBe("Por salir · 2")
  })

  it("lo hecho dice qué fue y cuándo; lo de la cola, que está guardado", () => {
    const sent = order("1", { step: "delivered", doneAt: "2026-11-30T20:10:00.000Z" })
    const queued = order("2", { step: "delivered" })
    expect(doneTitle(sent)).toBe("Rocío P. · entregado")
    expect(isSaved(sent)).toBe(false)
    expect(isSaved(queued)).toBe(true)
    expect(doneText(queued)).toBe("Guardado en el celular: se envía solo")
    expect(doneTitle(order("3", { step: "returning", missed: { reason: "No estaba", back: false } }))).toBe(
      "Rocío P. · no se entregó",
    )
  })
})
