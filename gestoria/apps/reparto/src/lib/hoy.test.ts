import { describe, expect, it } from "vitest"
import type { CourierDay, CourierOrder } from "../../../api/src/reparto-vista"
import { addressText, chargeText, groupsOf, headerText, nextAfter, withPending } from "./hoy"

/**
 * «Hoy» de gestorIA Reparto (`hoy.ts`): lo que manda el servidor se agrupa en el orden en que
 * recoge (por salir, la ruta, la agencia) y se dice como el prototipo (tablero 08).
 */

function order(id: string, over: Partial<CourierOrder> = {}): CourierOrder {
  return {
    id,
    number: id,
    customerName: "Rocío Paredes",
    phone: "+51987654321",
    address: "Av. Los Ruiseñores 312",
    zone: "Santa Anita",
    notes: "",
    trip: "reparto",
    agency: null,
    tracking: null,
    day: "2026-11-27",
    slot: null,
    step: "en_camino",
    atDoor: true,
    totalCents: 15200,
    dueCents: 15200,
    pendingCents: 0,
    confirmedCents: 0,
    waitingStore: false,
    link: null,
    lines: [],
    doneAt: null,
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
    tomorrow: 0,
    money: { cashCents: 0, cardCents: 0, transferCents: 0 },
  }
}

describe("«Hoy»", () => {
  it("agrupa lo de una tienda: por salir, la ruta, la agencia y lo que se empaca", () => {
    const groups = groupsOf(
      day([
        order("1", { step: "por_salir" }),
        order("2"),
        order("3", { step: "entregado" }),
        order("4", { trip: "agencia", step: "por_salir", agency: "Olva Courier" }),
        order("5", { step: "preparando" }),
      ]),
    )
    expect(groups.toLeave.map((o) => o.id)).toEqual(["1"])
    expect(groups.route.map((o) => o.id)).toEqual(["2", "3"])
    expect(groups.agency.map((o) => o.id)).toEqual(["4"])
    expect(groups.packing).toBe(1)
  })

  it("«Sigue»: el siguiente de la ruta que falta, aunque sea de otra tienda", () => {
    const days = [
      day([order("1", { step: "entregado" }), order("2")]),
      day([order("3")], "Hoja Viva"),
    ]
    expect(nextAfter(days, "1")).toBe("2")
    expect(nextAfter(days, "2")).toBe("3")
    expect(nextAfter(days, "3")).toBe("2")
  })

  it("lo marcado sin señal ya se ve hecho", () => {
    const [shown] = withPending(
      [day([order("1", { step: "por_salir" }), order("2"), order("3")])],
      [
        { orderId: "1", kind: "salio" },
        { orderId: "2", kind: "entregado" },
        { orderId: "3", kind: "captura" },
      ],
    )
    expect(shown!.orders.map((o) => [o.step, o.waitingStore])).toEqual([
      ["en_camino", false],
      ["entregado", false],
      ["en_camino", true],
    ])
  })

  it("lo que cobra y la cabecera, como el prototipo", () => {
    // `Intl` separa el símbolo con un espacio que no se parte.
    expect(chargeText(order("1"), "PEN").replace(/\s/g, " ")).toBe("Cobra S/ 152")
    expect(chargeText(order("1", { dueCents: 0 }), "PEN")).toBe("Pagado: no cobra")
    expect(chargeText(order("1", { waitingStore: true }), "PEN")).toBe(
      "Espera que la tienda confirme el Yape",
    )
    expect(
      headerText("Kevin Rojas", [day([order("1"), order("2")]), day([order("3")], "Hoja Viva")]),
    ).toBe("Kevin · 3 entregas de 2 tiendas")
    expect(addressText(order("1"))).toBe("Av. Los Ruiseñores 312, Santa Anita")
    expect(
      addressText(order("1", { address: "Calle Las Gaviotas 155, SURCO", zone: "Surco" })),
    ).toBe("Calle Las Gaviotas 155, SURCO")
  })
})
