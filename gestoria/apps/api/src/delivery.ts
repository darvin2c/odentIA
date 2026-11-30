import {
  type Db,
  type DeliverySlot,
  type DeliveryZone,
  FAILED_TRIPS,
  type FailedTrip,
  MAX_DELIVERY_SLOTS,
  store,
  storeDeliveryMethod,
  storeEvent,
  storeHoliday,
  storeOnDeliveryPolicy,
  storePaymentMethod,
  ZONE_LEADS,
} from "@gestoria/db"
import { and, asc, eq, gte, inArray, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { holidaysIn, openDayFrom } from "./courier-availability.js"
import { slotLabel, sortSlots, storeSlotsIn } from "./couriers.js"
import {
  areaDistricts,
  CITY_KM,
  type CityArea,
  cityArea,
  districtAt,
  districtFeature,
  districtNameOf,
  geoAttribution,
  geoVersion,
  isDistrictCode,
  kmBetween,
  type LngLat,
} from "./geo/geo.js"
import { inStore, StoreError } from "./stores.js"
import { addDays, dayIn, storeClockIn, weekdayOf } from "./time.js"

/**
 * Entregas por distrito (lienzo «gestorIA · Configuración, de nuevo», tablero 7; ADR 0233). Las
 * formas de entrega siguen siendo `DeliveryMethod` de Schema.org; lo nuevo:
 *
 * - Cada zona del reparto guarda sus distritos por su código UBIGEO del INEI (`districts.ts`):
 *   nadie los escribe. Un distrito está en una sola zona en toda la tienda (`checkZonesIn`).
 * - La zona tiene precio, cuándo llega (hoy antes de la hora de corte, al día siguiente o en
 *   días fijos, en la hora de la tienda), sus franjas (de las de la tienda, las de Despachos), si
 *   acepta pago al recibir y si le alcanza el envío gratis.
 * - El precio de un envío sale de una sola regla (`deliveryPriceOf`), la misma para «Anotar un
 *   pedido», «Cambiar», un cambio o devolución y Sofi.
 */

/* ------------------------------------------------------------------------- las zonas */

const minute = z
  .number()
  .int("Elige una hora")
  .min(0)
  .max(24 * 60)
const slot = z
  .object({ start: minute, end: minute })
  .refine((s) => s.start < s.end, { message: "La franja termina después de empezar" })
const weekday = z.number().int().min(1).max(7)

/**
 * Una zona, como llega del navegador. Lo de antes (solo nombre y precio) sigue valiendo: el
 * resto toma su valor de siempre (sin distritos, al día siguiente, con envío gratis). El pago al
 * recibir, si no viene, es el de su forma de entrega (`deliveryInput` lo completa).
 */
export const zoneInput = z
  .object({
    name: z.string().trim().min(1, "Escribe el nombre de la zona").max(60),
    priceCents: z.number().int("Escribe un monto válido").min(0).max(100_000_000),
    districts: z
      .array(z.string().refine(isDistrictCode, "Ese distrito no está en la lista oficial"))
      .max(60)
      .optional(),
    lead: z.enum(ZONE_LEADS).default("tomorrow"),
    cutoff: minute.nullable().default(null),
    weekdays: z.array(weekday).max(7).default([]),
    slots: z.array(slot).max(MAX_DELIVERY_SLOTS).default([]),
    payOnDelivery: z.boolean().optional(),
    freeShipping: z.boolean().default(true),
    /** Con anillos: hasta cuántos km del punto de despacho. */
    maxKm: z
      .number()
      .positive("Escribe cuántos km")
      .max(200, "Hasta 200 km")
      .nullable()
      .default(null),
  })
  .superRefine((zone, ctx) => {
    if (zone.lead === "today" && zone.cutoff === null)
      ctx.addIssue({ code: "custom", path: ["cutoff"], message: "Elige hasta qué hora es hoy" })
    if (zone.lead === "days" && zone.weekdays.length === 0)
      ctx.addIssue({ code: "custom", path: ["weekdays"], message: "Elige qué días vas" })
  })
  .transform((zone) => ({
    ...zone,
    cutoff: zone.lead === "today" ? zone.cutoff : null,
    weekdays: zone.lead === "days" ? [...new Set(zone.weekdays)].sort() : [],
    slots: sortSlots(zone.slots),
  }))

/**
 * Las zonas de una forma de entrega: nombres distintos y cada distrito una sola vez. Con anillos,
 * todas son anillos, sin distritos y de km distintos.
 */
export function zonesProblem(
  zones: { name: string; districts?: string[]; maxKm?: number | null }[],
): {
  path: (string | number)[]
  message: string
} | null {
  const names = new Set<string>()
  const seen = new Map<string, string>()
  const byKm = zones.some((zone) => zone.maxKm != null)
  const kms = new Set<number>()
  for (const [i, zone] of zones.entries()) {
    if (byKm && zone.maxKm == null)
      return { path: ["zones", i, "maxKm"], message: "Escribe hasta cuántos km llega esta zona" }
    if (byKm && zone.districts?.length)
      return {
        path: ["zones", i, "districts"],
        message: "Una zona por distancia no lleva distritos",
      }
    if (zone.maxKm != null) {
      if (kms.has(zone.maxKm))
        return { path: ["zones", i, "maxKm"], message: "Ya hay una zona hasta esos km" }
      kms.add(zone.maxKm)
    }
    const key = zone.name.toLocaleLowerCase("es")
    if (names.has(key))
      return { path: ["zones", i, "name"], message: "Ya hay una zona con ese nombre" }
    names.add(key)
    for (const code of zone.districts ?? []) {
      const other = seen.get(code)
      if (other)
        return {
          path: ["zones", i, "districts"],
          message: `${districtNameOf(code)} ya está en «${other}»`,
        }
      seen.set(code, zone.name)
    }
  }
  return null
}

/**
 * Antes de guardar las zonas de una forma de entrega: ningún distrito suyo está en otra forma de
 * la tienda. Devuelve las zonas listas para guardar: lo que no trae una zona de antes (una pantalla
 * vieja que manda solo nombre y precio) se queda como estaba guardado en la zona del mismo nombre,
 * y las franjas que la tienda ya no tiene se quitan. Bloquea la tienda mientras dura la
 * transacción: dos cambios a la vez no dejan un distrito en dos zonas.
 */
export async function checkZonesIn(
  tx: Db,
  storeId: string,
  methodId: string | null,
  sent: ZoneSent[],
): Promise<DeliveryZone[]> {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`entregas:${storeId}`}))`)
  const methods = await tx
    .select({
      id: storeDeliveryMethod.id,
      name: storeDeliveryMethod.name,
      zones: storeDeliveryMethod.zones,
    })
    .from(storeDeliveryMethod)
    .where(eq(storeDeliveryMethod.storeId, storeId))
  const saved = new Map(
    (methods.find((m) => m.id === methodId)?.zones ?? []).map((zone) => [zone.name, zone]),
  )
  const mine = new Set((await storeSlotsIn(tx, storeId)).map((s) => `${s.start}-${s.end}`))
  const zones: DeliveryZone[] = sent.map((zone) => {
    const before = saved.get(zone.name)
    return {
      ...zone,
      districts: zone.districts ?? before?.districts ?? [],
      slots: zone.slots.filter((s) => mine.has(`${s.start}-${s.end}`)),
      payOnDelivery: zone.payOnDelivery,
    }
  })
  const taken = new Map<string, string>()
  for (const other of methods)
    if (other.id !== methodId)
      for (const zone of other.zones)
        for (const code of zone.districts ?? []) taken.set(code, other.name)
  for (const [i, zone] of zones.entries())
    for (const code of zone.districts) {
      const owner = taken.get(code)
      if (owner) {
        const message = `${districtNameOf(code)} ya está en «${owner}»`
        throw new StoreError(409, "DISTRICT_TAKEN", message, { [`zones.${i}.districts`]: message })
      }
    }
  const problem = zonesProblem(zones)
  if (problem) throw new StoreError(400, "VALIDATION_ERROR", problem.message)
  // Con anillos, de la más cerca a la más lejos: la lista dice «de 6 a 11 km» en orden.
  return zones.some((zone) => zone.maxKm != null)
    ? [...zones].sort((a, b) => (a.maxKm ?? 0) - (b.maxKm ?? 0))
    : zones
}

/** Una zona como llega, ya revisada: sin distritos si no los trae (los guarda `checkZonesIn`). */
export type ZoneSent = Omit<DeliveryZone, "districts"> & { districts?: string[] }

/** Una zona con lo de siempre: al día siguiente, sin franjas, con pago al recibir y envío gratis. */
export function plainZone(
  name: string,
  priceCents: number,
  districts: string[] = [],
): DeliveryZone {
  return {
    name,
    priceCents,
    districts,
    lead: "tomorrow",
    cutoff: null,
    weekdays: [],
    slots: [],
    payOnDelivery: true,
    freeShipping: true,
  }
}

/* --------------------------------------------------------------- el precio del envío */

type Method = typeof storeDeliveryMethod.$inferSelect

export interface DeliveryChoice {
  /** El nombre de la zona, como se eligió en la lista. */
  zone: string | null
  /** El distrito (UBIGEO), si se sabe: manda sobre el nombre de la zona. */
  district?: string | null
  /** Con anillos: dónde está la clienta y desde dónde despacha la tienda ([longitud, latitud]). */
  point?: LngLat | null
  origin?: LngLat | null
  /** Con «se acuerda en el chat»: cuánto cuesta. */
  listCents?: number | null
}

export type DeliveryPrice =
  | { ok: true; listCents: number; zone: DeliveryZone | null }
  | { ok: false; field: string; message: string }

/** La zona de un anillo: la primera (la de menos km) que alcanza esa distancia. */
export function ringZoneOf(zones: DeliveryZone[], km: number): DeliveryZone | null {
  return (
    [...zones]
      .filter((z) => z.maxKm != null)
      .sort((a, b) => (a.maxKm ?? 0) - (b.maxKm ?? 0))
      .find((z) => km <= (z.maxKm ?? 0)) ?? null
  )
}

/**
 * Lo que cuesta un envío antes de negociar: la única regla, para el equipo y para Sofi. Por
 * zona, la del distrito (o la elegida por su nombre); con anillos, la de la distancia de la
 * tienda a la clienta, si se sabe su punto; por agencia, llevarlo a la agencia más el flete, si la
 * tienda lo cobra antes.
 */
export function deliveryPriceOf(method: Method, choice: DeliveryChoice): DeliveryPrice {
  const freight = method.freight === "upfront" ? (method.freightCents ?? 0) : 0
  switch (method.cost) {
    case "free":
      return { ok: true, listCents: freight, zone: null }
    case "fixed":
      return { ok: true, listCents: (method.priceCents ?? 0) + freight, zone: null }
    case "by_zone": {
      const byKm = method.zones.some((z) => z.maxKm != null)
      if (byKm && choice.point && choice.origin) {
        const km = kmBetween(choice.origin, choice.point)
        const zone = ringZoneOf(method.zones, km)
        if (!zone)
          return {
            ok: false,
            field: "zone",
            message: `A ${km.toLocaleString("es-PE", { maximumFractionDigits: 1 })} km de tu tienda: no entregas tan lejos con «${method.name}»`,
          }
        return { ok: true, listCents: zone.priceCents, zone }
      }
      if (choice.district && !byKm) {
        const zone = method.zones.find((z) => z.districts?.includes(choice.district ?? ""))
        if (!zone)
          return {
            ok: false,
            field: "zone",
            message: `${isDistrictCode(choice.district) ? districtNameOf(choice.district) : "Ese distrito"}: no entregas ahí con «${method.name}»`,
          }
        return { ok: true, listCents: zone.priceCents, zone }
      }
      const zone = method.zones.find((z) => z.name === choice.zone)
      if (!zone) return { ok: false, field: "zone", message: "Elige la zona" }
      return { ok: true, listCents: zone.priceCents, zone }
    }
    default:
      if (choice.listCents == null)
        return { ok: false, field: "deliveryListCents", message: "Escribe cuánto cuesta el envío" }
      return { ok: true, listCents: choice.listCents, zone: null }
  }
}

/** Si se puede pagar al recibir: por zona, lo de su zona; si no, lo de la forma de entrega. */
export function payOnDeliveryOf(method: Method, zone: DeliveryZone | null): boolean {
  if (method.cost === "by_zone" && zone) return zone.payOnDelivery ?? method.acceptsPayOnDelivery
  return method.acceptsPayOnDelivery
}

/** Desde qué compra es gratis: por zona, solo en las zonas que lo tienen. */
export function freeFromOf(method: Method, zone: DeliveryZone | null): number | null {
  if (method.cost === "by_zone" && zone && zone.freeShipping === false) return null
  return method.freeFromCents
}

/* ------------------------------------------------------------- cuándo llega, en palabras */

const pad = (n: number) => String(n).padStart(2, "0")

/** Los minutos desde las 00:00 en la hora de la tienda. */
function minutesIn(timeZone: string, at: Date): number {
  const parts = new Intl.DateTimeFormat("en-GB", {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(at)
  const of = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0)
  return of("hour") * 60 + of("minute")
}

/** «1 p. m.», «10:30 a. m.»: como se dice la hora en el Perú. */
export function clockWords(minutes: number): string {
  const h = Math.floor(minutes / 60) % 24
  const m = minutes % 60
  const hour = h % 12 === 0 ? 12 : h % 12
  return `${hour}${m ? `:${pad(m)}` : ""} ${h < 12 ? "a. m." : "p. m."}`
}

/** «entre 2 y 6 p. m.», «entre 10 a. m. y 1 p. m.». */
export function slotWords(slot: DeliverySlot): string {
  const from = clockWords(slot.start)
  const to = clockWords(slot.end)
  const sameHalf = from.slice(-5) === to.slice(-5)
  return `entre ${sameHalf ? from.slice(0, -6) : from} y ${to}`
}

const WEEKDAYS = ["lunes", "martes", "miércoles", "jueves", "viernes", "sábado", "domingo"]

/** «martes y viernes». */
export function weekdaysWords(days: number[]): string {
  const names = days.map((day) => WEEKDAYS[day - 1] ?? "")
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} y ${names.at(-1)}` : (names[0] ?? "")
}

/** Cuándo llega lo de una zona, como regla: «hoy si pide antes de la 1 p. m.». */
export function leadWords(zone: Pick<DeliveryZone, "lead" | "cutoff" | "weekdays">): string {
  if (zone.lead === "today") return `hoy si pide antes de la ${clockWords(zone.cutoff ?? 0)}`
  if (zone.lead === "days") return `los ${weekdaysWords(zone.weekdays)}`
  return "al día siguiente"
}

/**
 * El día en que llega un pedido hecho ahora, en la hora de la tienda: hoy antes de la hora de
 * corte; si no, mañana; en días fijos, el primero de ellos desde mañana.
 */
export function arrivalDay(
  zone: Pick<DeliveryZone, "lead" | "cutoff" | "weekdays">,
  timeZone: string,
  now: Date,
  /** Los feriados de la tienda (decisión 21 del lienzo de Despachos): ese día no reparte. */
  holidays: ReadonlyMap<string, string> = new Map(),
): string {
  const today = dayIn(timeZone, now)
  if (
    zone.lead === "today" &&
    minutesIn(timeZone, now) < (zone.cutoff ?? 0) &&
    !holidays.has(today)
  )
    return today
  if (zone.lead === "days" && zone.weekdays.length > 0)
    for (let i = 1; i <= 60; i++) {
      const day = addDays(today, i)
      if (zone.weekdays.includes(weekdayOf(day) + 1) && !holidays.has(day)) return day
    }
  return openDayFrom(addDays(today, 1), holidays)
}

/** «hoy», «mañana» o «el viernes 28». */
export function dayWords(day: string, today: string): string {
  if (day === today) return "hoy"
  if (day === addDays(today, 1)) return "mañana"
  const [, , d] = day.split("-").map(Number)
  return `el ${WEEKDAYS[weekdayOf(day)]} ${d}`
}

/* ------------------------------------------------------------- la propuesta por cercanía */

const MORNING: DeliverySlot = { start: 10 * 60, end: 13 * 60 }
const AFTERNOON: DeliverySlot = { start: 14 * 60, end: 18 * 60 }

/**
 * Las cuatro zonas de partida (lienzo «Entregas con un mapa real», decisiones 5 y 6): hasta cuántos
 * km de la tienda queda la plaza de cada distrito (su capital, no el centro del dibujo: Cayma o
 * Carabayllo se estiran hacia el campo y el centro cae lejos de la gente) y su precio de partida en
 * soles. No hay un tarifario oficial que citar: la tienda los cambia antes de confirmar. Más lejos
 * de la última, «No entrego ahí».
 */
export const PROPOSED_ZONES: readonly (Omit<DeliveryZone, "districts"> & { maxKm: number })[] = [
  {
    name: "Cerca",
    maxKm: 6,
    priceCents: 800,
    lead: "today",
    cutoff: 13 * 60,
    weekdays: [],
    slots: [MORNING, AFTERNOON],
    payOnDelivery: true,
    freeShipping: true,
  },
  {
    name: "Media",
    maxKm: 11,
    priceCents: 1200,
    lead: "tomorrow",
    cutoff: null,
    weekdays: [],
    slots: [AFTERNOON],
    payOnDelivery: true,
    freeShipping: true,
  },
  {
    name: "Lejos",
    maxKm: 20,
    priceCents: 1500,
    lead: "tomorrow",
    cutoff: null,
    weekdays: [],
    slots: [AFTERNOON],
    payOnDelivery: true,
    freeShipping: true,
  },
  {
    name: "Muy lejos",
    maxKm: CITY_KM,
    priceCents: 2000,
    lead: "days",
    cutoff: null,
    weekdays: [2, 5],
    slots: [],
    payOnDelivery: false,
    freeShipping: false,
  },
]

const km1 = (km: number) => Math.round(km * 10) / 10

/** Cada distrito de la ciudad con la distancia de la tienda a su plaza; el del punto, a 0 km. */
export function districtDistances(point: LngLat, area: CityArea) {
  const home = districtAt(point)?.properties.u ?? null
  return areaDistricts(area)
    .map((f) => ({
      code: f.properties.u,
      name: f.properties.n,
      km: f.properties.u === home ? 0 : km1(kmBetween(point, f.properties.k)),
    }))
    .sort((a, b) => a.km - b.km || a.name.localeCompare(b.name, "es"))
}

export interface ProposedZone extends Omit<DeliveryZone, "priceCents"> {
  /** El de partida, en soles; null si la tienda vende en otra moneda (lo escribe ella). */
  priceCents: number | null
  maxKm: number
}

export interface Proposal {
  home: { code: string; name: string } | null
  /** La ciudad del punto: las provincias que se dibujan, o anillos. */
  city: { name: string | null; provinces: { code: string; name: string }[]; rings: boolean }
  /** Sin distritos que usar en su ciudad: las zonas son anillos de km desde el punto. */
  rings: boolean
  zones: ProposedZone[]
  /** Los distritos más lejos que la última zona: «No entrego ahí». */
  outside: { code: string; name: string; km: number }[]
}

/**
 * Lo que propone gestorIA desde el punto de despacho: cada distrito de su ciudad a la primera zona
 * que lo alcanza; más lejos, «No entrego ahí». Sin distritos que usar, las mismas cuatro zonas
 * como anillos de km. Es una función pura: la pantalla la muestra y `confirmProposal` la vuelve a
 * calcular en el servidor, nunca toma los distritos del navegador.
 */
export function proposeZones(point: LngLat, currency: string): Proposal {
  const area = cityArea(point)
  const soles = currency === "PEN"
  const homeFeature = districtAt(point)
  const home = homeFeature
    ? { code: homeFeature.properties.u, name: homeFeature.properties.n }
    : null
  const zones: ProposedZone[] = PROPOSED_ZONES.map((zone) => ({
    ...zone,
    priceCents: soles ? zone.priceCents : null,
    slots: zone.slots.map((s) => ({ ...s })),
    weekdays: [...zone.weekdays],
    districts: [],
  }))
  const city = {
    name: area.home?.name ?? null,
    provinces: area.provinces.map((p) => ({ code: p.code, name: p.name })),
    rings: area.rings,
  }
  if (area.rings) return { home, city, rings: true, zones, outside: [] }
  const outside: Proposal["outside"] = []
  for (const district of districtDistances(point, area)) {
    const zone = zones.find((z) => district.km <= z.maxKm)
    if (zone) zone.districts.push(district.code)
    else outside.push(district)
  }
  return { home, city, rings: false, zones, outside }
}

/* ----------------------------------------------------------------- lo de la pantalla */

type ShopPoint = { shipFromLat: number | null; shipFromLng: number | null; shipFrom: string | null }

/** El punto de despacho guardado, o null. */
export function pointOf(shop: Omit<ShopPoint, "shipFrom">): LngLat | null {
  return shop.shipFromLat !== null && shop.shipFromLng !== null
    ? [Number(shop.shipFromLng), Number(shop.shipFromLat)]
    : null
}

/**
 * Desde dónde despacha la tienda: su punto, o (las tiendas de antes del mapa) la plaza de su
 * distrito, «por confirmar». Null si no dijo ninguno.
 */
export function shipPointOf(shop: ShopPoint): { point: LngLat; confirmed: boolean } | null {
  const point = pointOf(shop)
  if (point) return { point, confirmed: true }
  const capital = shop.shipFrom ? districtFeature(shop.shipFrom)?.properties.k : undefined
  return capital ? { point: capital, confirmed: false } : null
}

/** La ciudad de la tienda: la de su punto (el mismo cálculo para la pantalla, la prueba y Sofi). */
export function storeCityOf(shop: ShopPoint): CityArea | null {
  const where = shipPointOf(shop)
  return where ? cityArea(where.point) : null
}

/** Lo que lleva la pantalla de Entregas: las formas, las franjas, las reglas, el punto y su ciudad. */
export async function deliverySetup(appDb: Db, person: Person, storeId: string) {
  return inStore(appDb, person, storeId, "store.view", async (tx) => {
    const [shop] = await tx
      .select({
        currency: store.currency,
        shipFrom: store.shipFrom,
        shipFromLat: store.shipFromLat,
        shipFromLng: store.shipFromLng,
        failedTrip: store.failedTrip,
      })
      .from(store)
      .where(eq(store.id, storeId))
    const deliveries = await tx
      .select()
      .from(storeDeliveryMethod)
      .where(eq(storeDeliveryMethod.storeId, storeId))
      .orderBy(asc(storeDeliveryMethod.createdAt))
    const [policy] = await tx
      .select({
        enabled: storeOnDeliveryPolicy.enabled,
        maxCents: storeOnDeliveryPolicy.maxCents,
        advance: storeOnDeliveryPolicy.advance,
        advancePercent: storeOnDeliveryPolicy.advancePercent,
        onlyReturning: storeOnDeliveryPolicy.onlyReturning,
      })
      .from(storeOnDeliveryPolicy)
      .where(eq(storeOnDeliveryPolicy.storeId, storeId))
    const doorMethods = await tx
      .select({ id: storePaymentMethod.id })
      .from(storePaymentMethod)
      .where(
        and(
          eq(storePaymentMethod.storeId, storeId),
          eq(storePaymentMethod.isActive, true),
          eq(storePaymentMethod.collection, "on_delivery"),
          inArray(storePaymentMethod.typeCode, ["10", "48"]),
        ),
      )
      .limit(1)
    const { timeZone } = await storeClockIn(tx, storeId)
    const where = shop ? shipPointOf(shop) : null
    const area = where ? cityArea(where.point) : null
    return {
      deliveries: deliveries.map(({ storeId: _, ...m }) => m),
      slots: (await storeSlotsIn(tx, storeId)).map((s) => ({ ...s, label: slotLabel(s) })),
      shipFrom: shop?.shipFrom ?? null,
      /** El punto de despacho ([longitud, latitud]); sin confirmar, el de la plaza de su distrito. */
      point: where?.point ?? null,
      pointConfirmed: where?.confirmed ?? false,
      home: shop?.shipFrom ? { code: shop.shipFrom, name: districtNameOf(shop.shipFrom) } : null,
      /** Su ciudad: las provincias que se dibujan, o anillos si no hay distritos que usar. */
      city: area
        ? {
            name: area.home?.name ?? null,
            provinces: area.provinces.map((p) => ({ code: p.code, name: p.name })),
            rings: area.rings,
          }
        : null,
      /** Los distritos de su ciudad, con la distancia de la tienda a la plaza de cada uno. */
      districts: where && area ? districtDistances(where.point, area) : [],
      failedTrip: shop?.failedTrip ?? "first_store",
      /** Lo decidido en Cobros sobre el pago al recibir, para que Entregas muestre el mismo resultado. */
      onDelivery: {
        enabled: policy?.enabled ?? true,
        maxCents: policy?.maxCents ?? null,
        advance: policy?.advance ?? ("none" as const),
        advancePercent: policy?.advancePercent ?? null,
        onlyReturning: policy?.onlyReturning ?? false,
        /** Si hay efectivo o POS encendido en Cobros. */
        hasDoorMethod: doorMethods.length > 0,
      },
      timeZone,
      currency: shop?.currency ?? "PEN",
      geo: { version: geoVersion(), attribution: geoAttribution() },
      /** Los feriados de la tienda desde hoy: no reparte y Sofi no ofrece ese día. */
      holidays: await upcomingHolidaysIn(tx, storeId),
    }
  })
}

/* --------------------------------------------------------------------- los feriados */

/** Los feriados de la tienda desde hoy, en orden, para la pantalla y «Pasar a…». */
export async function upcomingHolidaysIn(tx: Db, storeId: string) {
  const { today } = await storeClockIn(tx, storeId)
  const rows = await tx
    .select({ day: storeHoliday.day, name: storeHoliday.name })
    .from(storeHoliday)
    .where(and(eq(storeHoliday.storeId, storeId), gte(storeHoliday.day, today)))
    .orderBy(asc(storeHoliday.day))
  return rows
}

export const holidayInput = z
  .object({
    day: z.iso.date("Elige el día"),
    name: z.string().trim().min(1, "Escribe qué feriado es").max(60, "Máximo 60 caracteres"),
  })
  .strict()

/**
 * Marcar un feriado (decisión 21 del lienzo de Despachos): ese día la tienda no reparte, Sofi no lo
 * ofrece y lo que ya salía ese día queda en «Te toca» para pasarlo a otro día. Nada se mueve solo.
 */
export async function addHoliday(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof holidayInput>,
) {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const { today } = await storeClockIn(tx, storeId)
    if (input.day < today)
      throw new StoreError(400, "VALIDATION_ERROR", "Elige hoy o un día que viene", {
        day: "Elige hoy o un día que viene",
      })
    const added = await tx
      .insert(storeHoliday)
      .values({ storeId, day: input.day, name: input.name, createdBy: person.userId })
      .onConflictDoNothing()
      .returning({ day: storeHoliday.day })
    if (added.length === 0)
      throw new StoreError(409, "TAKEN", "Ese día ya es feriado", { day: "Ese día ya es feriado" })
    await tx.insert(storeEvent).values({
      storeId,
      actorUserId: person.userId,
      action: "settings.delivery",
      subject: "Feriados",
      detail: { holiday: input.day, name: input.name },
    })
    return { holidays: await upcomingHolidaysIn(tx, storeId) }
  })
}

/** Quitar un feriado: ese día vuelve a repartir y Sofi lo vuelve a ofrecer. */
export async function removeHoliday(appDb: Db, person: Person, storeId: string, day: string) {
  // Un día que no existe no es un feriado de la tienda (y Postgres no lo leería).
  if (!z.iso.date().safeParse(day).success)
    throw new StoreError(404, "NOT_FOUND", "Ese feriado ya no está")
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const gone = await tx
      .delete(storeHoliday)
      .where(and(eq(storeHoliday.storeId, storeId), eq(storeHoliday.day, day)))
      .returning({ day: storeHoliday.day, name: storeHoliday.name })
    if (gone.length === 0) throw new StoreError(404, "NOT_FOUND", "Ese feriado ya no está")
    await tx.insert(storeEvent).values({
      storeId,
      actorUserId: person.userId,
      action: "settings.delivery",
      subject: "Feriados",
      detail: { removed: day, name: gone[0]!.name },
    })
    return { holidays: await upcomingHolidaysIn(tx, storeId) }
  })
}

const pointInput = z
  .tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])
  .describe("[longitud, latitud]")

export const deliveryRulesInput = z.object({ failedTrip: z.enum(FAILED_TRIPS).optional() }).strict()

/** Quién paga el viaje fallido (decisión 6 del lienzo de Configuración). */
export async function setDeliveryRules(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof deliveryRulesInput>,
) {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const set: { failedTrip?: FailedTrip } = {}
    if (input.failedTrip) set.failedTrip = input.failedTrip
    if (Object.keys(set).length === 0) return { ok: true }
    await tx.update(store).set(set).where(eq(store.id, storeId))
    await tx.insert(storeEvent).values({
      storeId,
      actorUserId: person.userId,
      action: "settings.delivery",
      subject: "Reglas de entrega",
      detail: set,
    })
    return { ok: true }
  })
}

const rounded = (p: LngLat): LngLat => [Math.round(p[0] * 1e6) / 1e6, Math.round(p[1] * 1e6) / 1e6]

export const shipFromInput = z.object({ point: pointInput }).strict()

/**
 * Guarda el punto de despacho sin tocar las zonas («Guardar solo el punto»): el distrito de la
 * tienda sale del punto, en el servidor.
 */
export async function setShipFrom(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof shipFromInput>,
) {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const home = districtAt(input.point)?.properties.u ?? null
    const [lng, lat] = rounded(input.point)
    await tx
      .update(store)
      .set({ shipFromLat: lat, shipFromLng: lng, shipFrom: home })
      .where(eq(store.id, storeId))
    await tx.insert(storeEvent).values({
      storeId,
      actorUserId: person.userId,
      action: "settings.delivery",
      subject: "Desde dónde despachas",
      detail: { point: [lng, lat], district: home },
    })
    return { home: home ? { code: home, name: districtNameOf(home) } : null }
  })
}

export const proposalInput = z.object({ point: pointInput }).strict()

/** Lo que propone gestorIA desde un punto, sin guardar nada. */
export async function deliveryProposal(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof proposalInput>,
) {
  return inStore(appDb, person, storeId, "store.view", async (tx) => {
    const { shop, fleet } = await fleetAndShopIn(tx, storeId)
    const proposal = proposeZones(input.point, shop?.currency ?? "PEN")
    const fitted = fitToStore(proposal.zones, fleet, shop?.slots ?? [])
    return { ...proposal, zones: fitted.zones, addsSlots: fitted.addsSlots }
  })
}

/**
 * El reparto que se arma con la propuesta: el primero por zona (el que muestra la pantalla) o, si no
 * hay, el primer reparto propio; y la tienda, con su moneda y sus franjas.
 */
async function fleetAndShopIn(tx: Db, storeId: string) {
  const [shop] = await tx
    .select({ currency: store.currency, slots: store.deliverySlots })
    .from(store)
    .where(eq(store.id, storeId))
  const fleets = await tx
    .select()
    .from(storeDeliveryMethod)
    .where(
      and(
        eq(storeDeliveryMethod.storeId, storeId),
        eq(storeDeliveryMethod.type, "DeliveryModeOwnFleet"),
      ),
    )
    .orderBy(asc(storeDeliveryMethod.createdAt))
  return { shop, fleet: fleets.find((m) => m.cost === "by_zone") ?? fleets[0] ?? null }
}

/**
 * La propuesta, ajustada a lo que la tienda ya decidió: si nunca aceptó pago al recibir, las zonas
 * nuevas tampoco; si daba envío gratis solo en algunas zonas o en ninguna, las nuevas no cuentan.
 * Las franjas son las de la tienda; solo si no tiene ninguna se suman las de la propuesta. La
 * pantalla lo muestra antes de confirmar, zona por zona.
 */
export function fitToStore(
  zones: ProposedZone[],
  fleet: typeof storeDeliveryMethod.$inferSelect | null,
  slots: DeliverySlot[],
): { zones: ProposedZone[]; addsSlots: DeliverySlot[] } {
  const before = fleet?.cost === "by_zone" ? fleet.zones : []
  const pays = before.length === 0 || before.some((z) => z.payOnDelivery)
  const free =
    before.length === 0 || fleet?.freeFromCents == null || before.every((z) => z.freeShipping)
  const addsSlots = slots.length ? [] : [MORNING, AFTERNOON]
  const mine = new Set([...slots, ...addsSlots].map((s) => `${s.start}-${s.end}`))
  return {
    zones: zones.map((zone) => ({
      ...zone,
      payOnDelivery: zone.payOnDelivery && pays,
      freeShipping: zone.freeShipping && free,
      slots: zone.slots.filter((s) => mine.has(`${s.start}-${s.end}`)),
    })),
    addsSlots,
  }
}

export const confirmProposalInput = z
  .object({
    point: pointInput,
    /** El precio de cada zona propuesta, en su orden, como lo dejó la tienda. */
    prices: z
      .array(z.number().int("Escribe un monto válido").min(0).max(100_000_000))
      .length(PROPOSED_ZONES.length, "Falta el precio de una zona"),
  })
  .strict()

/**
 * «Confirmar mis zonas»: guarda el punto y el reparto de la tienda (el primero, o uno nuevo
 * «Reparto propio») pasa a las zonas propuestas, que el servidor vuelve a calcular desde el punto
 * con los precios que dejó la tienda. Las franjas de la propuesta se suman a las de la tienda si
 * caben. El envío gratis no se inventa: queda el que tenía el reparto, o ninguno. Ningún distrito
 * puede quedar en otra forma de entrega: si otra lo tiene, lo dice.
 */
export async function confirmProposal(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof confirmProposalInput>,
) {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const { shop, fleet } = await fleetAndShopIn(tx, storeId)
    const proposal = proposeZones(input.point, shop?.currency ?? "PEN")
    const fitted = fitToStore(proposal.zones, fleet, shop?.slots ?? [])
    const slots = [...(shop?.slots ?? []), ...fitted.addsSlots].slice(0, MAX_DELIVERY_SLOTS)
    const zones: DeliveryZone[] = fitted.zones.map(({ maxKm, ...zone }, i) => ({
      ...zone,
      priceCents: input.prices[i]!,
      // Con distritos, la zona es la de sus distritos; sin ellos, su anillo de km.
      ...(proposal.rings ? { maxKm } : {}),
    }))
    const [lng, lat] = rounded(input.point)
    await tx
      .update(store)
      .set({
        shipFrom: proposal.home?.code ?? null,
        shipFromLat: lat,
        shipFromLng: lng,
        deliverySlots: sortSlots(slots),
      })
      .where(eq(store.id, storeId))
    const checked = await checkZonesIn(tx, storeId, fleet?.id ?? null, zones)
    // Encendido o apagado, como estaba: confirmar las zonas no enciende un reparto apagado.
    const values = {
      cost: "by_zone" as const,
      priceCents: null,
      zones: checked,
      eta: "",
      acceptsPayOnDelivery: checked.some((z) => z.payOnDelivery),
      freeFromCents: fleet?.freeFromCents ?? null,
      isActive: fleet?.isActive ?? true,
    }
    const [row] = fleet
      ? await tx
          .update(storeDeliveryMethod)
          .set({ ...values, updatedAt: new Date() })
          .where(eq(storeDeliveryMethod.id, fleet.id))
          .returning()
      : await tx
          .insert(storeDeliveryMethod)
          .values({ storeId, name: "Reparto propio", type: "DeliveryModeOwnFleet", ...values })
          .returning()
    await tx.insert(storeEvent).values({
      storeId,
      actorUserId: person.userId,
      action: "settings.delivery",
      subject: row!.name,
      detail: {
        proposal: proposal.rings ? "rings" : "districts",
        from: proposal.home?.code ?? null,
        prices: input.prices,
      },
    })
    return row!
  })
}

/* --------------------------------------------------------------- lo que le dice Sofi */

/** Lo que dice Sofi de quién paga si la clienta no está, antes de que pague. */
export const FAILED_TRIP_WORDS: Record<FailedTrip, string> = {
  first_store:
    "Si no hay nadie para recibir, no lo recibe o no paga en la puerta, la primera vez la tienda asume el viaje; el siguiente viaje se suma a lo que paga la clienta.",
  customer:
    "Si no hay nadie para recibir, no lo recibe o no paga en la puerta, ese viaje se suma a lo que paga la clienta.",
  store:
    "Si no hay nadie para recibir, no lo recibe o no paga en la puerta, la tienda asume el viaje.",
}
