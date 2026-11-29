import { describe, expect, it } from "vitest"
import type { CourierDay, CourierOrder } from "../../../api/src/courier-view"
import {
  chargeText,
  groupsOf,
  headerText,
  isBack,
  mapURL,
  nextAfter,
  pendingOf,
  toPick,
  withPending,
} from "./today"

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
        order("4", { trip: "agencia", step: "to_ship", agency: "Olva Courier" }),
        order("5", { step: "preparing" }),
      ]),
    )
    expect(groups.toLeave.map((o) => o.id)).toEqual(["1"])
    expect(groups.route.map((o) => o.id)).toEqual(["2", "3"])
    expect(groups.agency.map((o) => o.id)).toEqual(["4"])
    expect(groups.packing).toBe(1)
  })

  it("«Sigue»: el siguiente de la ruta que falta, aunque sea de otra tienda", () => {
    const days = [
      day([order("1", { step: "delivered" }), order("2")]),
      day([order("3")], "Hoja Viva"),
    ]
    expect(nextAfter(days, "1")).toBe("2")
    expect(nextAfter(days, "2")).toBe("3")
    expect(nextAfter(days, "3")).toBe("2")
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
    const cambio = { ...pickup, kind: "exchange" as const }
    const [shown] = withPending(
      [
        day([
          order("1", { step: "to_pick_up", pickup }),
          order("2", { pickup: cambio }),
          order("3"),
        ]),
      ],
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

  it("lo que cobra y la cabecera, como el prototipo", () => {
    // `Intl` separa el símbolo con un espacio que no se parte.
    expect(chargeText(order("1"), "PEN").replace(/\s/g, " ")).toBe("Cobra S/ 152")
    expect(chargeText(order("1", { dueCents: 0 }), "PEN")).toBe("Pagado: no cobra")
    expect(
      chargeText(
        order("1", { doorCents: 22900, paysWithCents: 30000, changeCents: 7100 }),
        "PEN",
      ).replace(/\s/g, " "),
    ).toBe("Cobra S/ 229 · lleva vuelto de S/ 71")
    expect(chargeText(order("1", { waitingStore: true }), "PEN")).toBe(
      "Espera que la tienda confirme el Yape",
    )
    expect(
      headerText("Kevin Rojas", [day([order("1"), order("2")]), day([order("3")], "Hoja Viva")]),
    ).toBe("Kevin · 3 entregas de 2 tiendas")
    expect(mapURL(order("1"))).toBe(
      "https://www.google.com/maps/search/?api=1&query=Av.%20Los%20Ruise%C3%B1ores%20312",
    )
  })
})
