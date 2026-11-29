import { describe, expect, it } from "vitest"
import {
  type BoardCourier,
  boardCharge,
  courierGroups,
  type Delivery,
  dayTitle,
  dispatchSearch,
  followLine,
  itemLine,
  mondayOf,
  noticeLink,
  noticeText,
  pickupLine,
  slotSections,
  weekOf,
  weekRange,
  whereText,
} from "./despachos"
import { chargeLabel } from "./pedidos"

const paid = {
  confirmedCents: 15200,
  pendingCents: 0,
  dueCents: 0,
  overCents: 0,
  paid: true,
  refundedCents: 0,
}
const due = (cents: number, confirmed = 0) => ({
  confirmedCents: confirmed,
  pendingCents: 0,
  dueCents: cents,
  overCents: 0,
  paid: false,
  refundedCents: 0,
})

const TODAY = "2026-11-26"

const delivery = (over: Partial<Delivery> = {}): Delivery => ({
  id: over.number ?? "0150",
  day: TODAY,
  number: "0150",
  state: "por_salir",
  step: "preparando",
  customerName: "Valeria Soto",
  deliveryType: "DeliveryModeOwnFleet",
  deliveryZone: "Lima Sur",
  deliverOn: TODAY,
  slot: { start: 540, end: 780, label: "9–13 h" },
  courierId: "kevin",
  courierName: "Kevin",
  agency: null,
  tracking: null,
  totalCents: 15200,
  paymentCollection: "comprobante",
  balance: paid,
  charge: "pagado",
  doorCents: 0,
  change: null,
  tripCents: 0,
  pickup: null,
  movable: true,
  item: { productName: "Zapatilla urbana", variantName: "38", quantity: 1, more: 0 },
  photoId: null,
  missed: null,
  toDo: null,
  next: null,
  ...over,
})

const courier = (over: Partial<BoardCourier> = {}): BoardCourier => ({
  id: "kevin",
  name: "Kevin",
  absent: [],
  doorCents: 0,
  ...over,
})

const money = (cents: number) => `S/ ${cents / 100}`
const MORNING = { start: 540, end: 780, label: "9–13 h" }
const EVENING = { start: 1080, end: 1260, label: "18–21 h" }

describe("el día por franja", () => {
  it("primero «No se entregó», cada franja de la tienda (también vacía) y al final la agencia", () => {
    const list = [
      delivery({ number: "0156", slot: EVENING }),
      delivery({ number: "0155", slot: null, deliveryType: "ParcelService" }),
      delivery({ number: "0150" }),
      delivery({
        number: "0142",
        missed: { reason: "No contestó", at: null, resolved: false },
      }),
      // Una franja que la tienda ya quitó sigue con lo que la tiene.
      delivery({ number: "0160", slot: { start: 600, end: 700, label: "10–11:40 h" } }),
    ]
    expect(
      slotSections(list, [MORNING, { start: 840, end: 1080, label: "14–18 h" }, EVENING]).map(
        (s) => [s.title, s.deliveries.map((d) => d.number)],
      ),
    ).toEqual([
      ["No se entregó", ["0142"]],
      ["9–13 h", ["0150"]],
      ["10–11:40 h", ["0160"]],
      ["14–18 h", []],
      ["18–21 h", ["0156"]],
      ["Por agencia o sin franja", ["0155"]],
    ])
  })
})

describe("el día por repartidor", () => {
  it("cada uno con lo suyo; los que salen ese día aunque no lleven nada; la agencia y sin repartidor", () => {
    const list = [
      delivery({ number: "1" }),
      delivery({ number: "2", courierId: null, courierName: null }),
      delivery({ number: "3", courierId: null, courierName: null, deliveryType: "ParcelService" }),
    ]
    const couriers = [courier(), courier({ id: "jhon", name: "Jhon" })]
    expect(
      courierGroups(list, couriers, TODAY, TODAY).map((g) => [g.title, g.deliveries.length]),
    ).toEqual([
      ["Kevin", 1],
      ["Jhon", 0],
      ["Por agencia", 1],
      ["Sin repartidor", 1],
    ])
    // Hoy sale también quien no vino (para deshacerlo); otro día, quien no viene y no lleva nada no
    // sale; un día que pasó, solo quien llevó algo.
    const away = [courier(), courier({ id: "jhon", name: "Jhon", absent: [TODAY, "2026-11-28"] })]
    expect(courierGroups([], away, TODAY, TODAY).map((g) => g.title)).toEqual(["Kevin", "Jhon"])
    expect(courierGroups([], away, "2026-11-28", TODAY).map((g) => g.title)).toEqual(["Kevin"])
    expect(courierGroups([], couriers, "2026-11-20", TODAY)).toEqual([])
  })
})

describe("la tarjeta", () => {
  it("el cobro va aparte de la etapa y no repite «Pagado»", () => {
    expect(chargeLabel(delivery(), money)).toEqual({ text: "Pagado", tone: "ok" })
    expect(chargeLabel(delivery({ step: "pagado" }), money)).toBeNull()
    expect(
      chargeLabel(
        delivery({ balance: due(22900), charge: "al_recibir", paymentCollection: "al_recibir" }),
        money,
      ),
    ).toEqual({ text: "Al recibir S/ 229", tone: "due" })
    expect(chargeLabel(delivery({ balance: due(2700, 7400), charge: "falta" }), money)).toEqual({
      text: "Falta S/ 27",
      tone: "due",
    })
    expect(
      chargeLabel(delivery({ balance: { ...due(0), pendingCents: 7400 }, charge: "falta" }), money),
    ).toEqual({ text: "Por confirmar S/ 74", tone: "due" })
  })

  it("lo que lleva y dónde: la franja, quién y la zona; la agencia con su número", () => {
    expect(itemLine(delivery())).toBe("Zapatilla urbana · 38")
    expect(
      itemLine(
        delivery({ item: { productName: "Botín", variantName: "Única", quantity: 2, more: 1 } }),
      ),
    ).toBe("Botín × 2 · +1")
    expect(whereText(delivery())).toBe("9–13 h · Kevin · Lima Sur")
    expect(whereText(delivery({ courierName: null }))).toBe("9–13 h · sin repartidor · Lima Sur")
    expect(
      whereText(
        delivery({ deliveryType: "ParcelService", agency: "Olva Courier", tracking: "8841207" }),
      ),
    ).toBe("Olva Courier · N.º 8841207")
  })

  it("lo que sigue solo dice quién lo hace y cuándo", () => {
    expect(followLine(delivery({ step: "entregado" }))).toBe("Entregado por Kevin.")
    expect(
      followLine(
        delivery({
          step: "por_salir",
          next: {
            actor: "repartidor",
            name: "Kevin",
            when: "Al salir",
            at: null,
            text: "Marca «Salió» y queda el aviso para Valeria.",
            step: "en_camino",
          },
        }),
      ),
    ).toBe("Sigue solo: Kevin marca «Salió» y queda el aviso para Valeria.")
    expect(
      followLine(
        delivery({
          step: "pagado",
          next: {
            actor: "gestoria",
            name: "gestorIA",
            when: "El viernes 28 a las 8 a. m.",
            at: "2026-11-28T13:00:00.000Z",
            text: "Pasa a Preparando. Ya tiene a Kevin.",
            step: "preparando",
          },
        }),
      ),
    ).toBe("Sigue solo: el viernes 28 a las 8 a. m., gestorIA pasa a Preparando. Ya tiene a Kevin.")
    // Si el texto ya dice quién, no se repite.
    expect(
      followLine(
        delivery({
          step: "por_pagar",
          next: {
            actor: "clienta",
            name: "Valeria",
            when: "Cuando pague",
            at: null,
            text: "Valeria paga y manda su captura.",
            step: "por_confirmar",
          },
        }),
      ),
    ).toBe("Sigue solo: Valeria paga y manda su captura.")
  })
})

describe("los días y la dirección", () => {
  it("la semana va de lunes a domingo", () => {
    expect(mondayOf("2026-11-26")).toBe("2026-11-23")
    expect(mondayOf("2026-11-29")).toBe("2026-11-23")
    expect(mondayOf("2026-11-30")).toBe("2026-11-30")
    expect(weekOf("2026-11-26")).toHaveLength(7)
    expect(weekRange("2026-11-23").toLowerCase()).toBe("23 – 29 nov")
    expect(weekRange("2026-11-30").toLowerCase()).toBe("30 nov – 6 dic")
    expect(dayTitle("2026-11-26", TODAY)).toBe("Jueves 26 de noviembre · hoy")
  })

  it("lee de la dirección solo lo que entiende", () => {
    expect(
      dispatchSearch({ dia: "2026-11-27", ver: "mes", orden: "repartidor", rep: "sin", x: "1" }),
    ).toEqual({ dia: "2026-11-27", orden: "repartidor", rep: "sin" })
    expect(dispatchSearch({ dia: "mañana" })).toEqual({})
  })
})

describe("«Avisar»", () => {
  it("escribe cuándo sale, quién lo lleva y lo que paga al recibir", () => {
    const jorge = delivery({
      customerName: "Jorge Paredes",
      number: "0142",
      balance: due(20400),
    })
    expect(noticeText(jorge, TODAY, money)).toBe(
      "Hola Jorge, tu pedido 0142 sale hoy entre 9 y 13 h. Te lo lleva Kevin. Al recibir pagas S/ 204.",
    )
    const mariela = delivery({
      customerName: "Mariela Ríos",
      number: "0156",
      state: "en_camino",
      deliveryType: "ParcelService",
      agency: "Shalom",
      tracking: "77812",
    })
    expect(noticeText(mariela, TODAY, money)).toBe(
      "Hola Mariela, tu pedido 0156 va en camino por Shalom. Número de envío: 77812.",
    )
  })

  it("abre el WhatsApp con el texto; sin un número que se pueda leer, no hay enlace", () => {
    expect(noticeLink("987 654 321", "Hola", "PE")).toBe("https://wa.me/51987654321?text=Hola")
    expect(noticeLink("987 654 321", "Hola", null)).toBeNull()
    expect(noticeLink(null, "Hola", "PE")).toBeNull()
  })
})

describe("el pago contra entrega y los recojos", () => {
  it("lo que vuelve dice el viaje a su saldo; un recojo sin cobro, «Sin cobro»", () => {
    expect(boardCharge(delivery({ step: "vuelve", tripCents: 1000 }), money)).toEqual({
      text: "Viaje S/ 10 a su saldo",
      tone: "danger",
    })
    expect(boardCharge(delivery({ step: "en_tienda", tripCents: 0 }), money)).toBeNull()
    const kiara = delivery({
      step: "por_recoger",
      pickup: { kind: "devolucion", back: "Zapatilla de lona negra 39", reason: "Me quedó grande" },
    })
    expect(boardCharge(kiara, money)).toEqual({ text: "Sin cobro", tone: "ok" })
    expect(pickupLine(kiara)).toBe("Devolución · Zapatilla de lona negra 39")
    expect(
      pickupLine(
        delivery({ pickup: { kind: "cambio", back: "Sandalia dorado 37", reason: null } }),
      ),
    ).toBe("Lleva una y recoge otra: Sandalia dorado 37")
    // Ya hecho el viaje, el cambio dice lo que recogió; el recojo de hoy, quién y cuándo.
    expect(
      pickupLine(
        delivery({
          step: "entregado",
          pickup: { kind: "cambio", back: "Sandalia dorado 37", reason: null },
        }),
      ),
    ).toBe("Cambio · recogió Sandalia dorado 37")
    expect(followLine(kiara)).toBe("Sigue solo: Kevin lo recoge de 9–13 h y le toma una foto.")
    // Lo demás, como en Pedidos.
    expect(boardCharge(delivery(), money)).toEqual({ text: "Pagado", tone: "ok" })
  })
})
