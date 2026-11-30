/**
 * Lo que dice Sofi de las entregas en la pantalla (lienzo «Entregas con un mapa real», tablero 10),
 * sin base: con lo configurado, las ocho preguntas de ejemplo, el «Por qué» con su ajuste y la vista
 * previa de un cajón, que cambia sin guardar. Es la misma cuenta que usa `ver_envio`.
 */
import { describe, expect, it } from "vitest"
import { proposeZones } from "./delivery.js"
import { type DeliveryConfig, limaCity, type Method, placeFacts } from "./delivery-facts.js"
import { amountOf, answerOf, samplesOf, topicOf, withDraft } from "./delivery-preview.js"
import { cityArea, type LngLat } from "./geo/geo.js"
import { DEFAULT_ON_DELIVERY } from "./on-delivery.js"

const GAMARRA: LngLat = [-77.015, -12.0655]

function method(over: Partial<Method>): Method {
  const now = new Date("2026-11-25T12:00:00Z")
  return {
    id: crypto.randomUUID(),
    storeId: "tienda",
    name: "Reparto",
    type: "DeliveryModeOwnFleet",
    details: "",
    cost: "free",
    priceCents: null,
    zones: [],
    eta: "",
    acceptsPayOnDelivery: false,
    maxDiscountCents: null,
    freeFromCents: null,
    openingHours: [],
    readyIn: null,
    agencies: [],
    freight: null,
    freightCents: null,
    isActive: true,
    createdAt: now,
    updatedAt: now,
    ...over,
  }
}

const zones = proposeZones(GAMARRA, "PEN").zones.map(({ maxKm: _, ...zone }) => ({
  ...zone,
  priceCents: zone.priceCents ?? 0,
}))
const fleet = method({
  name: "Reparto en Lima",
  cost: "by_zone",
  zones,
  freeFromCents: 20000,
  acceptsPayOnDelivery: true,
})
const pickup = method({
  name: "Recojo en la tienda",
  type: "OnSitePickup",
  details: "Jr. Gamarra 650, La Victoria",
  openingHours: [{ days: [1, 2, 3, 4, 5, 6], opens: 600, closes: 1140 }],
  readyIn: "2h",
  acceptsPayOnDelivery: true,
})
const agency = method({
  name: "Envío a provincia",
  type: "ParcelService",
  cost: "fixed",
  priceCents: 800,
  agencies: ["Shalom", "Olva Courier"],
  freight: "on_pickup",
  eta: "De 2 a 4 días",
})

const config: DeliveryConfig = {
  methods: [fleet, pickup, agency],
  slots: [
    { start: 600, end: 780 },
    { start: 840, end: 1080 },
  ],
  failedTrip: "first_store",
  origin: GAMARRA,
  city: cityArea(GAMARRA),
  timeZone: "America/Lima",
  today: "2026-11-25",
  now: new Date("2026-11-25T15:00:00Z"),
  holidays: new Map<string, string>(),
}
/** Lo que dice, con espacios comunes en lugar del espacio fijo de los montos («S/ 8»). */
const say = (q: string, c = config) => {
  const answer = answerOf(c, q, "PEN")
  return { ...answer, text: answer.text.replace(/\s/g, " ") }
}

describe("«Así lo dice Sofi»", () => {
  it("elige el tema de la pregunta", () => {
    expect(topicOf("¿y si no estoy en casa?")).toBe("not_home")
    expect(topicOf("¿puedo recogerlo en tienda?")).toBe("pickup")
    expect(topicOf("¿puedo pagar al recibir en Surco?")).toBe("pay_on_delivery")
    expect(topicOf("Compro S/ 150: ¿el envío a Surco es gratis?")).toBe("free")
    expect(topicOf("¿envían a Cusco por agencia?")).toBe("agency")
    expect(topicOf("¿cuándo me llega a Lince?")).toBe("when")
    expect(topicOf("¿cuánto a Surco?")).toBe("price")
  })

  it("lee el monto como lo escribe la clienta, también con miles", () => {
    expect(amountOf("Compro S/ 150")).toBe(15000)
    expect(amountOf("compro S/ 1,450 en total")).toBe(145000)
    expect(amountOf("son 1.450,50 soles")).toBe(145050)
    expect(amountOf("S/ 12.50")).toBe(1250)
    expect(amountOf("¿y el envío?")).toBeNull()
  })

  it("una tienda sin punto ni zonas con distritos se lee en Lima, como antes", () => {
    const flat = method({ cost: "fixed", priceCents: 1000, acceptsPayOnDelivery: true })
    const old = { ...config, origin: null, city: limaCity(), methods: [flat] }
    const facts = placeFacts(old, { words: "Lince" })
    expect(facts.where.kind).toBe("local")
    expect(facts.anywhere[0]?.listCents).toBe(1000)
  })

  it("con el reparto apagado no promete reparto: «No entrego ahí» con el recojo y la agencia", () => {
    const off = { ...config, methods: [{ ...fleet, isActive: false }, pickup, agency] }
    const facts = placeFacts(off, { words: "Lince" })
    expect(facts.notHere).toBe(true)
    expect(facts.pickups).toHaveLength(1)
  })

  it("con el pago al recibir apagado en Cobros, Sofi lo dice y el recojo no promete pago al recoger", () => {
    const off: DeliveryConfig = {
      ...config,
      onDeliveryPolicy: { ...DEFAULT_ON_DELIVERY, enabled: false },
    }
    const door = say("¿puedo pagar al recibir en Lince?", off)
    expect(door.text).toContain("no cobra al recibir")
    expect(door.why[0]?.text).toContain("apagado en Cobros")
    const pick = say("¿puedo recogerlo en tienda?", off)
    expect(pick.text).toContain("Se paga antes de recoger")
  })

  it("las ocho preguntas de ejemplo salen de la ciudad y las zonas de la tienda", () => {
    const samples = samplesOf(config, "PEN")
    expect(samples.map((s) => s.topic)).toEqual([
      "price",
      "when",
      "free",
      "pay_on_delivery",
      "not_home",
      "pickup",
      "agency",
      "no_delivery",
    ])
    expect(samples.find((s) => s.topic === "agency")?.question).toBe("¿envían a Cusco?")
  })

  it("el precio y la zona, con el envío gratis, y «Cambiar» abre esa zona", () => {
    const answer = say("¿cuánto a Lince?")
    expect(answer.text).toContain("Lince")
    expect(answer.text).toContain("S/ 8")
    expect(answer.text).toContain("Si tu compra pasa de S/ 200")
    expect(answer.why[0]).toMatchObject({ adjust: { kind: "zone", zone: "Cerca" } })
    expect(answer.why[1]).toMatchObject({ adjust: { kind: "rules" } })
  })

  it("cuánto falta para el envío gratis, y donde no vale lo dice", () => {
    expect(say("Compro S/ 150: ¿el envío a Lince es gratis?").text).toContain("Te faltan S/ 50")
    expect(say("Compro S/ 250: ¿el envío a Lince es gratis?").text).toContain("¡Ya es gratis!")
    // La última zona no cuenta para el envío gratis (S4).
    const far = config.methods[0]!.zones.at(-1)!.districts[0]!
    const facts = placeFacts(config, { district: far })
    expect(facts.reach[0]?.freeNotHere).toBe(true)
  })

  it("si no está, el recojo con su horario y la agencia sin inventar el flete", () => {
    expect(say("¿y si no estoy en casa?").text).toContain("la primera vez la tienda asume el viaje")
    const pick = say("¿puedo recogerlo en tienda?")
    expect(pick.text).toContain("Jr. Gamarra 650")
    expect(pick.text).toContain("lun a sáb")
    expect(pick.text).toContain("Está listo en 2 horas")
    expect(pick.why[0]).toMatchObject({ adjust: { kind: "pickup" } })
    const parcel = say("¿envían a Cusco?")
    expect(parcel.text).toContain("Shalom y Olva Courier")
    expect(parcel.text).toContain("no te doy un monto")
    expect(parcel.text).toContain("DNI")
  })

  it("donde no entrega ofrece el recojo y la agencia; sin ninguno, lo pasa a una persona", () => {
    const answer = say("¿llegas a Ancón?")
    expect(answer.topic).toBe("no_delivery")
    expect(answer.text).toContain("no llegamos con reparto")
    expect(answer.text).toContain("Jr. Gamarra 650")
    expect(answer.text).toContain("por agencia")
    expect(answer.why[0]).toMatchObject({ adjust: { kind: "district", district: "150102" } })
    const alone = { ...config, methods: [fleet] }
    expect(say("¿llegas a Ancón?", alone).text).toContain("lo confirmo con una persona")
  })

  it("con el borrador del cajón responde distinto, sin guardar nada", () => {
    const draft = withDraft(
      config,
      {
        rules: {
          failedTrip: "customer",
          freeFromCents: 12000,
          freeZones: zones.map((z) => z.name),
          payZones: [],
        },
      },
      "tienda",
    )
    expect(say("Compro S/ 150: ¿el envío a Lince es gratis?", draft).text).toContain(
      "¡Ya es gratis!",
    )
    expect(say("¿puedo pagar al recibir en Lince?", draft).text).toContain("se paga antes")
    expect(say("¿y si no estoy en casa?", draft).text).toContain(
      "cada viaje que se repite lo pagas",
    )
    // Lo guardado no cambió.
    expect(say("Compro S/ 150: ¿el envío a Lince es gratis?").text).toContain("Te faltan")
    // Con el recojo apagado, Sofi no lo ofrece.
    const off = withDraft(
      config,
      {
        pickup: {
          isActive: false,
          details: "Jr. Gamarra 650",
          openingHours: [],
          readyIn: null,
          acceptsPayOnDelivery: true,
        },
      },
      "tienda",
    )
    expect(say("¿puedo recogerlo en tienda?", off).text).toContain("no tenemos recojo")
  })

  it("con anillos, el distrito no basta: pide la ubicación", () => {
    const rings = {
      ...config,
      methods: [
        method({
          cost: "by_zone",
          zones: zones.map((z, i) => ({ ...z, districts: [], maxKm: [6, 11, 20, 30][i]! })),
        }),
      ],
    }
    expect(say("¿cuánto a Lince?", rings).text).toContain("ubicación")
    // Con el punto, sí: a unos 3 km, Cerca.
    const facts = placeFacts(rings, { point: [-77.036, -12.085] })
    expect(facts.reach[0]?.zone.name).toBe("Cerca")
  })
})
