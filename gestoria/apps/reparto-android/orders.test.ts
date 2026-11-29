import { describe, expect, it, vi } from "vitest"

/**
 * «Hoy» de gestorIA Reparto (`orders.tsx`): lo que manda el servidor se agrupa en el orden en que
 * recoge (por salir, la ruta, la agencia) y se dice como el prototipo (tablero 08).
 */

// Solo se prueban las cuentas: lo del celular no se dibuja.
vi.mock("react-native", () => ({ StyleSheet: { create: <T>(styles: T) => styles } }))
vi.mock("react-native-safe-area-context", () => ({}))
vi.mock("expo-file-system", () => ({}))
vi.mock("expo-image-manipulator", () => ({}))
vi.mock("expo-image-picker", () => ({}))
vi.mock("./client", () => ({}))
vi.mock("./controls", () => ({ styles: {} }))
vi.mock("./queue", () => ({ UNDO_MS: 5000 }))
vi.mock("./update", () => ({ API: "" }))

import type { CourierDay, CourierOrder } from "../api/src/courier-view"
import {
  agencyMissing,
  chargeText,
  groupsOf,
  isBack,
  mapURL,
  missedChoices,
  nextAfter,
  pendingOf,
  qrRows,
  telURL,
  toPick,
  waysOf,
  withPending,
} from "./orders"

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
    const exchange = { ...pickup, kind: "exchange" as const }
    const [shown] = withPending(
      [
        day([
          order("1", { step: "to_pick_up", pickup }),
          order("2", { pickup: exchange }),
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

  it("lo que cobra, el mapa y el teléfono", () => {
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
    expect(mapURL(order("1"))).toBe(
      "https://www.google.com/maps/search/?api=1&query=Av.%20Los%20Ruise%C3%B1ores%20312",
    )
    expect(telURL("+51 987-654-321")).toBe("tel:+51987654321")
  })
})

describe("las acciones", () => {
  it("las formas de cobrar van en su orden: el link primero", () => {
    const methods = [
      { id: "y", name: "Yape", kind: "yape" as const },
      { id: "c", name: "Efectivo", kind: "cash" as const },
    ]
    expect(waysOf(order("1", { link: "https://pago.test" }), methods).map((w) => w.value)).toEqual([
      "link",
      "cash",
      "yape",
    ])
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
