/**
 * Entregas (lienzos «gestorIA · Configuración, de nuevo», tablero 7, y «Entregas con un mapa
 * real»), sin base: el distrito que nombra la clienta en la ciudad de la tienda, la propuesta por
 * cercanía, el precio de un envío (también por distancia) y cuándo llega.
 */
import { describe, expect, it } from "vitest"
import {
  arrivalDay,
  deliveryPriceOf,
  fitToStore,
  plainZone,
  proposeZones,
  ringZoneOf,
  slotWords,
  zonesProblem,
} from "./delivery.js"
import { districtFromWords, districtInText } from "./districts.js"
import { cityArea, type LngLat } from "./geo/geo.js"

const GAMARRA: LngLat = [-77.015, -12.0655]
const CAYMA: LngLat = [-71.544, -16.385]
const lima = cityArea(GAMARRA)
const arequipa = cityArea(CAYMA)

describe("el distrito que nombra la clienta, en la ciudad de la tienda", () => {
  it("entiende cómo lo dice la clienta, y si puede ser más de uno no adivina", () => {
    expect(districtFromWords("SJL", lima)).toMatchObject({ kind: "local", code: "150132" })
    expect(districtFromWords("surco", lima)).toMatchObject({ kind: "local", code: "150140" })
    expect(districtFromWords("Jesus Maria", lima)).toMatchObject({ code: "150113" })
    expect(districtFromWords("Chosica", lima)).toMatchObject({ code: "150118" })
    expect(districtFromWords("Bellavista", lima)).toMatchObject({ kind: "local", code: "070102" })
    expect(districtFromWords("san juan", lima)).toBeNull()
    // «Lima» a secas en Lima es la ciudad, no el Cercado.
    expect(districtFromWords("Lima", lima)).toBeNull()
    expect(districtFromWords("Cercado", lima)).toMatchObject({ code: "150101" })
    // «Callao» en Lima sí es el Callao: solo el nombre de su propia ciudad es la ciudad.
    expect(districtFromWords("Callao", lima)).toMatchObject({ kind: "local", code: "070101" })
  })

  it("en Arequipa, «Miraflores» es el de Arequipa; Lima y Cusco son otra ciudad", () => {
    expect(districtFromWords("Miraflores", arequipa)).toMatchObject({
      kind: "local",
      code: "040110",
    })
    expect(districtFromWords("Miraflores", lima)).toMatchObject({ kind: "local", code: "150122" })
    expect(districtFromWords("Cerro Colorado", arequipa)).toMatchObject({ code: "040104" })
    expect(districtFromWords("Lima", arequipa)).toMatchObject({ kind: "elsewhere", code: "150101" })
    expect(districtFromWords("Cusco", lima)).toMatchObject({ kind: "elsewhere" })
    // Surco no es de Arequipa: es de Lima, y lo dice.
    expect(districtFromWords("Santiago de Surco", arequipa)).toMatchObject({
      kind: "elsewhere",
      code: "150140",
    })
  })

  it("dentro de una frase, el nombre más largo de su ciudad gana", () => {
    expect(districtInText("¿cuánto a San Juan de Miraflores?", lima)).toMatchObject({
      code: "150133",
    })
    expect(districtInText("¿envían a Cusco?", lima)).toMatchObject({ kind: "elsewhere" })
    expect(districtInText("¿y si no estoy en casa?", lima)).toBeNull()
    // Una calle con nombre de provincia no es otra ciudad.
    expect(districtInText("¿llegan a la Av. Grau?", lima)).toBeNull()
  })
})

describe("la propuesta por cercanía", () => {
  it("desde Gamarra: cuatro zonas de partida, cada distrito una vez, y lo más lejos fuera", () => {
    const proposal = proposeZones(GAMARRA, "PEN")
    expect(proposal.home).toMatchObject({ code: "150115" })
    expect(proposal.rings).toBe(false)
    expect(proposal.zones.map((z) => [z.name, z.maxKm, z.priceCents])).toEqual([
      ["Cerca", 6, 800],
      ["Media", 11, 1200],
      ["Lejos", 20, 1500],
      ["Muy lejos", 30, 2000],
    ])
    const all = proposal.zones.flatMap((z) => z.districts)
    expect(new Set(all).size).toBe(all.length)
    expect(all.length + proposal.outside.length).toBe(50)
    // La Victoria y Lince quedan cerca; Ancón, más allá de 30 km, no entra.
    expect(proposal.zones[0]!.districts).toEqual(expect.arrayContaining(["150115", "150116"]))
    expect(proposal.outside.map((d) => d.code)).toContain("150102")
    // La última zona va en días fijos, sin pago al recibir ni envío gratis.
    expect(proposal.zones[3]).toMatchObject({
      lead: "days",
      weekdays: [2, 5],
      payOnDelivery: false,
      freeShipping: false,
    })
  })

  it("desde Cayma, con los distritos de Arequipa; en otra moneda, sin precio de partida", () => {
    const proposal = proposeZones(CAYMA, "USD")
    expect(proposal.home).toMatchObject({ code: "040103" })
    expect(proposal.zones[0]!.districts).toContain("040103")
    expect(proposal.zones.every((z) => z.priceCents === null)).toBe(true)
  })

  it("donde no hay distritos que usar (fuera del Perú), anillos de km sin distritos", () => {
    const proposal = proposeZones([-74.08, 4.6], "COP")
    expect(proposal.rings).toBe(true)
    expect(proposal.zones.every((z) => z.districts.length === 0)).toBe(true)
  })
})

describe("la propuesta, sobre lo que la tienda ya decidió", () => {
  const zones = proposeZones(GAMARRA, "PEN").zones
  const fleet = (over: Partial<Parameters<typeof fitToStore>[1] & object>) =>
    ({
      cost: "by_zone",
      freeFromCents: 15000,
      zones: [
        { ...plainZone("Centro", 1000, ["150116"]), payOnDelivery: false, freeShipping: false },
      ],
      ...over,
    }) as Parameters<typeof fitToStore>[1]

  it("una tienda nueva toma la propuesta y sus franjas", () => {
    const fitted = fitToStore(zones, null, [])
    expect(fitted.zones.map((z) => z.payOnDelivery)).toEqual([true, true, true, false])
    expect(fitted.addsSlots).toHaveLength(2)
  })

  it("si nunca aceptó pago al recibir ni dio envío gratis en todas, las zonas nuevas tampoco", () => {
    const fitted = fitToStore(zones, fleet({}), [{ start: 840, end: 1080 }])
    expect(fitted.zones.every((z) => !z.payOnDelivery && !z.freeShipping)).toBe(true)
    // Con franjas propias no se suman otras: cada zona se queda con las de la tienda que tenía.
    expect(fitted.addsSlots).toEqual([])
    expect(fitted.zones[0]!.slots).toEqual([{ start: 840, end: 1080 }])
  })
})

describe("las zonas por distancia (anillos)", () => {
  const ring = (name: string, priceCents: number, maxKm: number) => ({
    ...plainZone(name, priceCents),
    maxKm,
  })

  it("todas son anillos, sin distritos y de km distintos", () => {
    expect(zonesProblem([ring("Cerca", 800, 6), ring("Media", 1200, 11)])).toBeNull()
    expect(zonesProblem([ring("Cerca", 800, 6), plainZone("Otra", 900)])).toMatchObject({
      message: expect.stringContaining("km"),
    })
    expect(zonesProblem([ring("Cerca", 800, 6), ring("Media", 1200, 6)])).toMatchObject({
      message: "Ya hay una zona hasta esos km",
    })
    expect(zonesProblem([{ ...ring("Cerca", 800, 6), districts: ["150116"] }])).toMatchObject({
      message: "Una zona por distancia no lleva distritos",
    })
  })

  it("la zona es la primera que alcanza la distancia", () => {
    const zones = [ring("Lejos", 1500, 20), ring("Cerca", 800, 6), ring("Media", 1200, 11)]
    expect(ringZoneOf(zones, 2)?.name).toBe("Cerca")
    expect(ringZoneOf(zones, 6)?.name).toBe("Cerca")
    expect(ringZoneOf(zones, 6.1)?.name).toBe("Media")
    expect(ringZoneOf(zones, 25)).toBeNull()
  })
})

describe("el precio y el día de un envío", () => {
  const method = {
    id: "m",
    storeId: "s",
    name: "Reparto",
    type: "DeliveryModeOwnFleet" as const,
    details: "",
    cost: "by_zone" as const,
    priceCents: null,
    zones: [plainZone("Centro", 1000, ["150116"]), plainZone("Sin distritos", 1500)],
    eta: "",
    acceptsPayOnDelivery: true,
    maxDiscountCents: null,
    freeFromCents: null,
    openingHours: [],
    readyIn: null,
    agencies: [],
    freight: null,
    freightCents: null,
    isActive: true,
    createdAt: new Date(),
    updatedAt: new Date(),
  }

  it("por distrito, por nombre de zona, y lo dice si no llega ahí", () => {
    expect(
      deliveryPriceOf(method, { zone: null, district: "150116", listCents: null }),
    ).toMatchObject({ ok: true, listCents: 1000 })
    expect(deliveryPriceOf(method, { zone: "Sin distritos", listCents: null })).toMatchObject({
      ok: true,
      listCents: 1500,
    })
    expect(
      deliveryPriceOf(method, { zone: null, district: "150119", listCents: null }),
    ).toMatchObject({ ok: false, field: "zone" })
  })

  it("con anillos: por la distancia de la tienda a la clienta; sin su punto, por el nombre", () => {
    const rings = {
      ...method,
      zones: [
        { ...plainZone("Cerca", 800), maxKm: 6 },
        { ...plainZone("Media", 1200), maxKm: 11 },
      ],
    }
    const origin: LngLat = [-71.544, -16.385]
    // A unos 2,5 km: Cerca.
    expect(deliveryPriceOf(rings, { zone: null, point: [-71.52, -16.39], origin })).toMatchObject({
      ok: true,
      listCents: 800,
    })
    // A unos 9 km: Media.
    expect(deliveryPriceOf(rings, { zone: null, point: [-71.465, -16.39], origin })).toMatchObject({
      ok: true,
      listCents: 1200,
    })
    // Más lejos que la última: no entrega, y lo dice en km.
    expect(deliveryPriceOf(rings, { zone: null, point: [-71.3, -16.4], origin })).toMatchObject({
      ok: false,
      message: expect.stringContaining("km de tu tienda"),
    })
    // Sin el punto de la clienta, la zona elegida por su nombre, como siempre.
    expect(deliveryPriceOf(rings, { zone: "Media" })).toMatchObject({ ok: true, listCents: 1200 })
    // Un distrito no cuenta con anillos.
    expect(deliveryPriceOf(rings, { zone: null, district: "040103" })).toMatchObject({ ok: false })
  })

  it("por agencia: llevarlo más el flete si se cobra antes", () => {
    const agency = {
      ...method,
      type: "ParcelService" as const,
      cost: "fixed" as const,
      priceCents: 800,
      zones: [],
      freight: "upfront" as const,
      freightCents: 2000,
    }
    expect(deliveryPriceOf(agency, { zone: null, listCents: null })).toMatchObject({
      listCents: 2800,
    })
    expect(
      deliveryPriceOf(
        { ...agency, freight: "on_pickup", freightCents: null },
        { zone: null, listCents: null },
      ),
    ).toMatchObject({ listCents: 800 })
  })

  it("hoy antes de la hora de corte, en la hora de la tienda; si no, mañana; en días fijos, el próximo", () => {
    const zone = { lead: "today" as const, cutoff: 13 * 60, weekdays: [] }
    // 17:00 UTC son las 12:00 en Lima; 19:00 UTC, las 14:00. Miércoles 25 de noviembre de 2026.
    expect(arrivalDay(zone, "America/Lima", new Date("2026-11-25T17:00:00Z"))).toBe("2026-11-25")
    expect(arrivalDay(zone, "America/Lima", new Date("2026-11-25T19:00:00Z"))).toBe("2026-11-26")
    const fixed = { lead: "days" as const, cutoff: null, weekdays: [2, 5] }
    expect(arrivalDay(fixed, "America/Lima", new Date("2026-11-25T17:00:00Z"))).toBe("2026-11-27")
    expect(slotWords({ start: 14 * 60, end: 18 * 60 })).toBe("entre 2 y 6 p. m.")
    expect(slotWords({ start: 10 * 60, end: 13 * 60 })).toBe("entre 10 a. m. y 1 p. m.")
  })
})
