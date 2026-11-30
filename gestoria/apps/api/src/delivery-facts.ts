import {
  type Db,
  type DeliverySlot,
  type DeliveryZone,
  type FailedTrip,
  store,
  storeDeliveryMethod,
} from "@gestoria/db"
import { asc, eq } from "drizzle-orm"
import { holidaysIn } from "./courier-availability.js"
import { storeSlotsIn } from "./couriers.js"
import {
  arrivalDay,
  dayWords,
  deliveryPriceOf,
  freeFromOf,
  payOnDeliveryOf,
  shipPointOf,
} from "./delivery.js"
import { type DistrictRead, districtFromWords } from "./districts.js"
import {
  type CityArea,
  cityArea,
  districtAt,
  districtNameOf,
  isDistrictCode,
  kmBetween,
  type LngLat,
  provinceOf,
} from "./geo/geo.js"
import { type OnDeliveryPolicy, onDeliveryPolicyIn } from "./on-delivery.js"
import { addDays, storeClockIn } from "./time.js"

/**
 * Lo que cuesta y cómo llega un pedido a un lugar (lienzo «Entregas con un mapa real», tablero 10
 * y «Para programar» S1–S7): la misma cuenta para la herramienta de Sofi (`ver_envio`), «Probar
 * una dirección» y «Así lo dice Sofi» de Configuración › Entregas. El precio sale solo de
 * `deliveryPriceOf`; aquí se junta lo que llega a ese lugar con el recojo y la agencia, y el
 * ajuste de la tienda que produjo cada dato, para que la pantalla ponga su «Cambiar».
 */

export type Method = typeof storeDeliveryMethod.$inferSelect

/** El ajuste de Entregas que produjo un dato: lo que abre «Cambiar». */
export type Adjust =
  | { kind: "rules" | "pickup" | "agency" | "slots" }
  | { kind: "zone"; zone: string }
  | { kind: "district"; district: string }

/** Lo configurado en Entregas: lo guardado, o un borrador que todavía no se guarda. */
export interface DeliveryConfig {
  methods: Method[]
  slots: DeliverySlot[]
  failedTrip: FailedTrip
  /** Desde dónde despacha: su punto, o la plaza de su distrito si no lo confirmó. */
  origin: LngLat | null
  city: CityArea | null
  timeZone: string
  today: string
  now: Date
  /** Los feriados de la tienda (desde hoy, unos 90 días): ese día no reparte y Sofi no lo ofrece. */
  holidays: Map<string, string>
  /** La política de pago al recibir (de Cobros): la misma regla que usa Sofi (`checkOnDelivery`). */
  onDeliveryPolicy?: OnDeliveryPolicy
}

export async function deliveryConfigIn(
  tx: Db,
  storeId: string,
  now: Date,
): Promise<DeliveryConfig> {
  const [shop] = await tx
    .select({
      shipFrom: store.shipFrom,
      shipFromLat: store.shipFromLat,
      shipFromLng: store.shipFromLng,
      failedTrip: store.failedTrip,
    })
    .from(store)
    .where(eq(store.id, storeId))
  const methods = await tx
    .select()
    .from(storeDeliveryMethod)
    .where(eq(storeDeliveryMethod.storeId, storeId))
    .orderBy(asc(storeDeliveryMethod.createdAt))
  const { timeZone, today } = await storeClockIn(tx, storeId, now)
  const origin = shop ? (shipPointOf(shop)?.point ?? null) : null
  const { policy: onDeliveryPolicy } = await onDeliveryPolicyIn(tx, storeId)
  return {
    methods,
    slots: await storeSlotsIn(tx, storeId),
    failedTrip: shop?.failedTrip ?? "first_store",
    origin,
    city: origin ? cityArea(origin) : (cityOfZones(methods) ?? limaCity()),
    timeZone,
    today,
    now,
    holidays: await holidaysIn(tx, storeId, today, addDays(today, 90)),
    onDeliveryPolicy,
  }
}

/** La Plaza de Armas de Lima. */
const LIMA: LngLat = [-77.0301, -12.0464]

/**
 * La ciudad de una tienda que todavía no puso su punto ni tiene zonas con distritos: Lima y el
 * Callao, como antes del mapa (los distritos eran solo los de Lima y el Callao). Así un reparto de
 * precio único sigue llegando a Lince.
 */
export function limaCity(): CityArea {
  return cityArea(LIMA)
}

/**
 * Sin punto ni distrito de despacho, la ciudad de la tienda es la de los distritos de sus zonas:
 * una tienda con zonas en Lima es de Lima aunque todavía no haya puesto su punto.
 */
export function cityOfZones(methods: Pick<Method, "zones">[]): CityArea | null {
  const codes = [...new Set(methods.flatMap((m) => m.zones.flatMap((z) => z.districts ?? [])))]
  const found = [...new Set(codes.map((code) => code.slice(0, 4)))]
    .map((code) => provinceOf(code))
    .filter((p): p is NonNullable<typeof p> => Boolean(p?.shapes))
  return found.length ? { home: found[0]!, provinces: found, rings: false } : null
}

/** La ciudad de la tienda, para leer el distrito que nombra una clienta (Sofi). */
export async function storeCityIn(tx: Db, storeId: string): Promise<CityArea | null> {
  const [shop] = await tx
    .select({
      shipFrom: store.shipFrom,
      shipFromLat: store.shipFromLat,
      shipFromLng: store.shipFromLng,
    })
    .from(store)
    .where(eq(store.id, storeId))
  const where = shop ? shipPointOf(shop) : null
  if (where) return cityArea(where.point)
  const methods = await tx
    .select({ zones: storeDeliveryMethod.zones })
    .from(storeDeliveryMethod)
    .where(eq(storeDeliveryMethod.storeId, storeId))
  return cityOfZones(methods) ?? limaCity()
}

/** Dónde está la clienta: lo que dijo, un punto (su ubicación o un link) o el distrito ya elegido. */
export type Place = { words: string } | { point: LngLat } | { district: string }

export interface Where {
  /** De la ciudad de la tienda, de otra ciudad del Perú, o no se sabe. */
  kind: "local" | "elsewhere" | "unknown"
  code: string | null
  name: string | null
  /** La provincia, si es de otra ciudad. */
  province: string | null
  point: LngLat | null
  /** A cuántos km del punto de despacho, si se sabe el punto. */
  km: number | null
}

function localTo(city: CityArea | null, code: string): boolean {
  return (city?.provinces ?? []).some((p) => p.code === code.slice(0, 4))
}

/** El lugar, leído con los distritos de la ciudad de la tienda. */
export function whereOf(config: DeliveryConfig, place: Place): Where {
  const km = (p: LngLat) =>
    config.origin ? Math.round(kmBetween(config.origin, p) * 10) / 10 : null
  if ("point" in place) {
    const district = districtAt(place.point)
    const code = district?.properties.u ?? null
    // Con anillos, lo que cuenta es la distancia: el punto es «de aquí» aunque caiga en otra provincia.
    const local = config.city?.rings ? true : code ? localTo(config.city, code) : false
    return {
      kind: local ? "local" : code ? "elsewhere" : "unknown",
      code,
      name: district?.properties.n ?? null,
      province: code && !local ? (provinceOf(code)?.name ?? null) : null,
      point: place.point,
      km: km(place.point),
    }
  }
  if ("district" in place) {
    const code = isDistrictCode(place.district) ? place.district : null
    const local = code ? localTo(config.city, code) : false
    return {
      kind: code ? (local ? "local" : "elsewhere") : "unknown",
      code,
      name: code ? districtNameOf(code) : null,
      province: code && !local ? (provinceOf(code)?.name ?? null) : null,
      point: null,
      km: null,
    }
  }
  const read: DistrictRead | null = districtFromWords(place.words, config.city)
  if (!read)
    return { kind: "unknown", code: null, name: null, province: null, point: null, km: null }
  return {
    kind: read.kind,
    code: read.code,
    name: read.name,
    province: read.kind === "elsewhere" ? read.province : null,
    point: null,
    km: null,
  }
}

export interface Reach {
  method: Method
  zone: DeliveryZone
  /** El precio de lista del envío (`deliveryPriceOf`). */
  listCents: number
  /** Desde qué compra es gratis aquí, o null. */
  freeFrom: number | null
  /** Si la tienda da envío gratis pero esta zona no cuenta (S4). */
  freeNotHere: boolean
  payOnDelivery: boolean
  day: string
  dayText: string
}

export interface PlaceFacts {
  where: Where
  /** Sus zonas van por distancia: sin el punto de la clienta no hay precio. */
  rings: boolean
  /** Lo que llega ahí con cada reparto por zona encendido. */
  reach: Reach[]
  /** Un reparto sin zonas (un precio para todo, gratis o se acuerda): llega a cualquier distrito. */
  anywhere: { method: Method; listCents: number | null; payOnDelivery: boolean }[]
  /** Ningún reparto encendido llega ahí (o la tienda no reparte): «No entrego ahí». */
  notHere: boolean
  /** Sin el punto: con anillos, el distrito no basta. */
  needsPoint: boolean
  pickups: Method[]
  agencies: Method[]
  failedTrip: FailedTrip
}

const zoned = (m: Method) => m.isActive && m.type === "DeliveryModeOwnFleet" && m.cost === "by_zone"

/**
 * Lo que la tienda tiene para ese lugar, con lo configurado ahora: el reparto que llega (precio,
 * día, franjas, pago al recibir y envío gratis), el recojo y la agencia encendidos (siempre: S2 y
 * S3) y quién paga el viaje fallido.
 */
export function placeFacts(config: DeliveryConfig, place: Place): PlaceFacts {
  const where = whereOf(config, place)
  const active = config.methods.filter((m) => m.isActive)
  const fleets = active.filter(zoned)
  const rings = fleets.some((m) => m.zones.some((z) => z.maxKm != null))
  const reach: Reach[] = []
  const atHome = where.kind === "local"
  if (atHome)
    for (const method of fleets) {
      const byKm = method.zones.some((z) => z.maxKm != null)
      if (byKm && !where.point) continue
      const price = deliveryPriceOf(method, {
        zone: null,
        district: byKm ? null : where.code,
        point: byKm ? where.point : null,
        origin: config.origin,
      })
      if (!price.ok || !price.zone) continue
      const zone = price.zone
      const day = arrivalDay(zone, config.timeZone, config.now, config.holidays)
      reach.push({
        method,
        zone,
        listCents: price.listCents,
        freeFrom: freeFromOf(method, zone),
        freeNotHere: method.freeFromCents !== null && freeFromOf(method, zone) === null,
        payOnDelivery: payOnDeliveryOf(method, zone),
        day,
        dayText: dayWords(day, config.today),
      })
    }
  const anywhere = atHome
    ? active
        .filter((m) => m.type === "DeliveryModeOwnFleet" && m.cost !== "by_zone")
        .map((method) => {
          const price = deliveryPriceOf(method, { zone: null, listCents: null })
          return {
            method,
            listCents: method.cost === "negotiated" || !price.ok ? null : price.listCents,
            payOnDelivery: method.acceptsPayOnDelivery,
          }
        })
    : []
  const needsPoint = atHome && rings && !where.point
  return {
    where,
    rings,
    reach,
    anywhere,
    notHere: atHome && !needsPoint && reach.length === 0 && anywhere.length === 0,
    needsPoint,
    pickups: active.filter((m) => m.type === "OnSitePickup"),
    agencies: active.filter((m) => m.type === "ParcelService"),
    failedTrip: config.failedTrip,
  }
}

/** El nombre de la ciudad de la tienda, para decirlo («Lima», «Arequipa»). */
export function cityName(config: DeliveryConfig): string | null {
  return config.city?.home?.name ?? null
}
