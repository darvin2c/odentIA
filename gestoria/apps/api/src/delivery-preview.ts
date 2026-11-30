import {
  type Db,
  type DeliverySlot,
  type DeliveryZone,
  FAILED_TRIPS,
  type FailedTrip,
  type OpeningHours,
  READY_IN,
  type ReadyIn,
  store,
} from "@gestoria/db"
import { eq } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { clockWords, districtDistances, leadWords, slotWords, weekdaysWords } from "./delivery.js"
import {
  type Adjust,
  cityName,
  type DeliveryConfig,
  deliveryConfigIn,
  type Method,
  type Place,
  type PlaceFacts,
  placeFacts,
  type Reach,
} from "./delivery-facts.js"
import { districtInText, plain } from "./districts.js"
import { districtAt, districtFeature, isPoint, type LngLat, nearOtherDistrict } from "./geo/geo.js"
import { googleMapsLink, type LinkPoint, pointFromLink } from "./maps-link.js"
import { formatMoney } from "./money.js"
import { checkOnDelivery, DEFAULT_ON_DELIVERY } from "./on-delivery.js"
import { inStore } from "./stores.js"

/**
 * Lo que dice Sofi de las entregas, en la pantalla de Entregas (lienzo «Entregas con un mapa real»,
 * tableros 7, 9 y 10): «Así lo dice Sofi» (los ocho temas, con «Por qué» y «Cambiar»), «Así lo
 * dirá Sofi» en cada cajón antes de guardar y «Probar una dirección». Todo sale de `placeFacts`,
 * la misma cuenta que usa su herramienta `ver_envio`. Es una vista previa: en una conversación,
 * la frase la escribe el modelo con esos mismos datos; aquí se dicen los datos en una frase fija.
 */

/* ------------------------------------------------------------------------- las palabras */

const DAY_SHORT = ["lun", "mar", "mié", "jue", "vie", "sáb", "dom"]

function listWords(words: string[]): string {
  return words.length > 1 ? `${words.slice(0, -1).join(", ")} y ${words.at(-1)}` : (words[0] ?? "")
}

/** «de 10 a. m. a 1 p. m.». */
export function rangeWords(start: number, end: number): string {
  return `de ${clockWords(start)} a ${clockWords(end)}`
}

/** «lun a sáb, de 10 a. m. a 7 p. m.». */
export function hoursWords(hours: OpeningHours): string {
  const days = [...hours.days].sort((a, b) => a - b)
  const consecutive = days.every((day, i) => i === 0 || day === (days[i - 1] ?? 0) + 1)
  const name = (day: number) => DAY_SHORT[day - 1] ?? ""
  const dayText =
    days.length > 2 && consecutive
      ? `${name(days[0] ?? 1)} a ${name(days.at(-1) ?? 7)}`
      : listWords(days.map(name))
  return `${dayText}, ${rangeWords(hours.opens, hours.closes)}`
}

export const READY_WORDS: Record<ReadyIn, string> = {
  "1h": "en 1 hora",
  "2h": "en 2 horas",
  next_day: "al día siguiente",
}

/** Cuándo llega una zona, como lo dice Sofi: con la hora de corte si es «hoy». */
function whenWords(zone: DeliveryZone): string {
  if (zone.lead === "today")
    return `hoy mismo si pides antes de la ${clockWords(zone.cutoff ?? 0)}; si no, al día siguiente`
  if (zone.lead === "days") return `los ${weekdaysWords(zone.weekdays)}`
  return "al día siguiente"
}

const slotsWords = (slots: DeliverySlot[]) =>
  slots.map((s) => rangeWords(s.start, s.end)).join(" o ")

/** Lo que dice Sofi de quién paga si la clienta no está, a ella. */
const FAILED_TRIP_SAID: Record<FailedTrip, string> = {
  first_store:
    "Si no hay nadie para recibir, la primera vez la tienda asume el viaje. Si hay que volver otra vez, ese viaje lo pagas tú.",
  customer: "Si no hay nadie para recibir, cada viaje que se repite lo pagas tú.",
  store: "Si no hay nadie para recibir, la tienda asume el viaje que se repite.",
}

/** La regla como la eligió la tienda (Configuración). */
const FAILED_TRIP_RULE: Record<FailedTrip, string> = {
  first_store: "La primera vez lo asumo yo; el siguiente viaje lo paga ella",
  customer: "Cada viaje lo paga ella",
  store: "Lo asumo siempre",
}

const PERSON = "Eso lo confirmo con una persona de la tienda y te escribimos por aquí."

/* ------------------------------------------------------------------------- los temas */

export const TOPICS = [
  "price",
  "when",
  "free",
  "pay_on_delivery",
  "not_home",
  "pickup",
  "agency",
  "no_delivery",
] as const
export type Topic = (typeof TOPICS)[number]

/** El tema de Entregas de una pregunta, en el orden en que se mira. */
export function topicOf(question: string): Exclude<Topic, "no_delivery"> {
  const w = ` ${plain(question)} `
  if (
    / no (estoy|estare|hay nadie|me encuentro|puedo recibir|recibo)|nadie en casa|no esta |viaje fallido/.test(
      w,
    )
  )
    return "not_home"
  if (
    / (reco[gj]\w*|retir\w*|pasar por|paso por|en la tienda|en tienda|tienda fisica|local) /.test(w)
  )
    return "pickup"
  if (
    /pagar al recibir|pago al recibir|contra ?entrega|al recibir|cuando llegue|en efectivo|efectivo|pagar en la puerta/.test(
      w,
    )
  )
    return "pay_on_delivery"
  if (/gratis|sin costo|gratuito|no cobr\w+ el envio/.test(w)) return "free"
  if (/ (agencia|provincia|shalom|olva|marvisur|flete|dni) /.test(w)) return "agency"
  if (
    / (cuando|llega|llegas|llegar|llegaria|demora|tarda|hoy|manana|que dia|horario|franja|hora) /.test(
      w,
    )
  )
    return "when"
  return "price"
}

/** El monto que dijo la clienta («compro S/ 150», «150 soles»), en centavos. */
export function amountOf(text: string): number | null {
  const number = "(\\d{1,3}(?:[.,\\s]\\d{3})+(?:[.,]\\d{1,2})?|\\d+(?:[.,]\\d{1,2})?)"
  const m = new RegExp(`(?:s\\/\\.?\\s*)${number}|${number}\\s*(?:soles|sol)\\b`, "i").exec(text)
  const raw = m ? (m[1] ?? m[2])! : null
  if (!raw) return null
  // Los miles van con punto, coma o espacio cada tres cifras; los céntimos, con una o dos al final.
  const cents = /[.,](\d{1,2})$/.exec(raw)
  const whole = (cents ? raw.slice(0, -cents[0].length) : raw).replace(/[.,\s]/g, "")
  const n = Number(whole) + (cents ? Number(cents[1]!.padEnd(2, "0")) / 100 : 0)
  return Number.isFinite(n) ? Math.round(n * 100) : null
}

/* ------------------------------------------------------------------------- la respuesta */

export interface Reason {
  text: string
  adjust?: Adjust
  /** Cómo se llama el ajuste, para el «Cambiar» que se lee en voz alta. */
  label?: string
}

export interface Answer {
  question: string
  topic: Topic
  text: string
  why: Reason[]
}

const RULES: Pick<Reason, "adjust" | "label"> = { adjust: { kind: "rules" }, label: "Reglas" }
const PICKUP: Pick<Reason, "adjust" | "label"> = {
  adjust: { kind: "pickup" },
  label: "Recojo en tienda",
}
const AGENCY: Pick<Reason, "adjust" | "label"> = {
  adjust: { kind: "agency" },
  label: "Envío por agencia",
}
const SLOTS: Pick<Reason, "adjust" | "label"> = {
  adjust: { kind: "slots" },
  label: "Franjas de entrega",
}
const zoneAdjust = (zone: DeliveryZone): Pick<Reason, "adjust" | "label"> => ({
  adjust: { kind: "zone", zone: zone.name },
  label: `la zona ${zone.name}`,
})

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1)
const upper = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)

function pickupLine(m: Method, canPayOnPickup: boolean): string {
  const hours = m.openingHours.map(hoursWords).join(" y ")
  return [
    `Puedes recogerlo en ${m.details || m.name}${hours ? `, ${hours}` : ""}.`,
    m.readyIn ? `Está listo ${READY_WORDS[m.readyIn]}.` : "",
    canPayOnPickup ? "Puedes pagar al recoger." : "Se paga antes de recoger.",
  ]
    .filter(Boolean)
    .join(" ")
}

function agencyCarry(m: Method, money: (c: number) => string): string {
  if (m.cost === "negotiated") return "lo que cuesta llevarlo a la agencia se acuerda por aquí"
  const carry = m.cost === "fixed" ? (m.priceCents ?? 0) : 0
  return carry ? `llevarlo a la agencia cuesta ${money(carry)}` : "llevarlo a la agencia es gratis"
}

function agencyFreight(m: Method, money: (c: number) => string): string {
  if (m.freight === "upfront")
    return `el flete (${money(m.freightCents ?? 0)}) lo cobramos antes y va en el total`
  if (m.freight === "on_pickup")
    return "el flete lo pagas tú en la agencia al recoger; no sé cuánto cobra la agencia, así que no te doy un monto"
  return "lo del flete te lo confirma una persona"
}

function agencyLine(m: Method, where: string | null, money: (c: number) => string): string {
  const names = m.agencies.length ? `: ${listWords(m.agencies)}` : ""
  return `${where ? `A ${where} te lo enviamos` : "A provincia te lo enviamos"} por agencia${names}. ${upper(agencyCarry(m, money))}; ${agencyFreight(m, money)}.${m.eta ? ` Llega ${lower(m.eta)}.` : ""} Para anotarlo necesito tu ciudad, la agencia de destino y el nombre y DNI de quien recoge. No te pido dirección de calle.`
}

function agencyWhy(m: Method, money: (c: number) => string): string {
  const carry =
    m.cost === "fixed" && m.priceCents
      ? money(m.priceCents)
      : m.cost === "negotiated"
        ? "se acuerda"
        : "free"
  const freight =
    m.freight === "upfront"
      ? `cobrado antes (${money(m.freightCents ?? 0)})`
      : m.freight === "on_pickup"
        ? "pagado al recoger"
        : "sin decir"
  return `Lo dice porque en Envío por agencia pusiste ${m.agencies.length ? listWords(m.agencies) : "sin agencias"}, llevarlo ${carry}, flete ${freight}${m.eta ? ` y «${m.eta}»` : ""}.`
}

/**
 * La respuesta de Sofi a una pregunta de Entregas, con lo configurado y sus datos de
 * `placeFacts`. Sofi no inventa: lo que no está configurado, lo pregunta o lo pasa a una persona.
 */
export function answerOf(config: DeliveryConfig, question: string, currency: string): Answer {
  const money = (cents: number) => formatMoney(cents, currency)
  const topic = topicOf(question)
  const said = districtInText(question, config.city)
  const facts: PlaceFacts | null = said ? placeFacts(config, { district: said.code }) : null
  const home = cityName(config) ?? "tu ciudad"
  const answer = (text: string, why: Reason[], t: Topic = topic): Answer => ({
    question,
    topic: t,
    text: text.replace(/\.\.(?!\.)/g, "."),
    why: why.map((r) => ({ ...r, text: r.text.replace(/\.\.(?!\.)/g, ".") })),
  })
  const general = placeFacts(config, { words: "" })
  const pickups = general.pickups
  const agencies = general.agencies

  if (topic === "not_home")
    return answer(FAILED_TRIP_SAID[config.failedTrip], [
      {
        text: `Lo dice porque en Reglas elegiste: «${FAILED_TRIP_RULE[config.failedTrip]}».`,
        ...RULES,
      },
    ])

  if (topic === "pickup") {
    const pickup = pickups[0]
    if (!pickup)
      return answer(
        `Por ahora no tenemos recojo en tienda. Si me dices tu distrito de ${home}, te digo cuánto cuesta llevártelo.`,
        [
          {
            text: "Lo dice porque el Recojo en tienda está apagado: Sofi no lo ofrece.",
            ...PICKUP,
          },
        ],
      )
    const onDeliveryPolicy = config.onDeliveryPolicy ?? DEFAULT_ON_DELIVERY
    const pickupCheck = checkOnDelivery(
      onDeliveryPolicy,
      {
        deliveryType: "OnSitePickup",
        place: pickup.name,
        placeAccepts: pickup.acceptsPayOnDelivery,
        totalCents: 0,
        deliveryCents: 0,
        purchases: 1,
      },
      currency,
    )
    return answer(pickupLine(pickup, pickupCheck.ok), [
      {
        text: `Lo dice porque en Recojo en tienda pusiste ${pickup.details || pickup.name}${pickup.openingHours.length ? `, ${pickup.openingHours.map(hoursWords).join(" y ")}` : ""}${pickup.readyIn ? `, listo ${READY_WORDS[pickup.readyIn]}` : ""} y ${pickup.acceptsPayOnDelivery ? (pickupCheck.ok ? "pago al recoger" : "pago al recoger (apagado en Cobros)") : "pago antes"}.`,
        ...PICKUP,
      },
    ])
  }

  const elsewhere = said?.kind === "elsewhere" ? said.province || said.name : null
  if (topic === "agency" || elsewhere) {
    const agency = agencies[0]
    if (!agency) {
      const pickup = pickups[0]
      return answer(
        `${elsewhere ? `A ${elsewhere}` : "A provincia"} no enviamos por agencia por ahora. ${pickup ? `Puedes recogerlo en ${pickup.details || pickup.name}. ` : ""}¿Recibes en ${home}? Dime tu distrito y te digo cuánto cuesta.`,
        [
          {
            text: "Lo dice porque el Envío por agencia está apagado: Sofi no lo ofrece.",
            ...AGENCY,
          },
        ],
        "agency",
      )
    }
    return answer(
      agencyLine(agency, elsewhere, money),
      [{ text: agencyWhy(agency, money), ...AGENCY }],
      "agency",
    )
  }

  const fleets = config.methods.filter((m) => m.isActive && m.type === "DeliveryModeOwnFleet")
  if (fleets.length === 0) {
    const offers = offersLine(pickups, agencies)
    return answer(
      offers
        ? `Por ahora no hacemos reparto. Puedes ${offers}.`
        : `Por ahora no hacemos reparto. ${PERSON}`,
      [{ text: "La tienda todavía no armó su reparto: Sofi no da un precio que no existe." }],
    )
  }
  if (general.rings)
    return answer(
      "¿Me mandas tu ubicación por aquí? Con ella te digo el precio del envío y cuándo te llega.",
      [
        {
          text: "Tus zonas son por distancia desde tu tienda: sin el punto de la clienta no hay precio. El distrito no basta.",
        },
      ],
    )
  if (!facts) {
    const fleet = fleets.find((m) => m.cost === "by_zone")
    if (topic === "free" && fleet?.freeFromCents)
      return answer(
        `El envío es gratis desde ${money(fleet.freeFromCents)} de compra, según tu distrito. Dime el tuyo y lo que llevas, y te digo cuánto te falta.`,
        [
          {
            text: `Lo dice porque en Reglas pusiste envío gratis desde ${money(fleet.freeFromCents)}.`,
            ...RULES,
          },
        ],
      )
    if (topic === "free")
      return answer(
        "Por ahora no tenemos envío gratis. Dime tu distrito y te digo cuánto cuesta el envío.",
        [{ text: "Lo dice porque en Reglas elegiste «No doy envío gratis».", ...RULES }],
      )
    return answer(
      "¿En qué distrito recibes? Si quieres, mándame tu ubicación y te digo el precio.",
      [{ text: `No nombró un distrito de ${home}: sin él Sofi no sabe la zona.` }],
    )
  }

  const name = facts.where.name ?? ""
  const reach: Reach | undefined = facts.reach[0]
  if (!reach) {
    if (facts.anywhere.length) {
      const any = facts.anywhere[0]!
      return answer(
        `A ${name} te lo llevamos${any.listCents === null ? "; el precio del envío lo acordamos por aquí" : any.listCents === 0 ? " gratis" : ` por ${money(any.listCents)}`}.`,
        [{ text: `Lo dice porque «${any.method.name}» llega a cualquier distrito.` }],
      )
    }
    const offers = offersLine(facts.pickups, facts.agencies)
    return answer(
      offers
        ? `A ${name} no llegamos con reparto. Puedes ${offers}.`
        : `A ${name} no llegamos con reparto. ${PERSON}`,
      [
        {
          text: `Lo dice porque ${name} está en «No entrego ahí».`,
          adjust: { kind: "district", district: facts.where.code ?? "" },
          label: `Zona de ${name}`,
        },
        ...(offers
          ? []
          : [{ text: "El recojo y la agencia están apagados: no hay nada más que ofrecer." }]),
      ],
      "no_delivery",
    )
  }

  const zone = reach.zone
  const zoneWhy: Reason = {
    text: `Lo dice porque ${name} está en la zona «${zone.name}»: ${money(reach.listCents)}, ${lower(leadWords(zone))}.`,
    ...zoneAdjust(zone),
  }
  if (topic === "pay_on_delivery") {
    const onDeliveryPolicy = config.onDeliveryPolicy ?? DEFAULT_ON_DELIVERY
    const check = checkOnDelivery(
      onDeliveryPolicy,
      {
        deliveryType: "DeliveryModeOwnFleet",
        place: name,
        placeAccepts: reach.payOnDelivery,
        totalCents: 0,
        deliveryCents: reach.listCents,
        purchases: 1,
      },
      currency,
    )
    if (!check.ok && check.code === "apagado")
      return answer("Por ahora la tienda no cobra al recibir: se paga antes de la entrega.", [
        { text: "Lo dice porque el pago al recibir está apagado en Cobros." },
      ])
    const cap = onDeliveryPolicy.maxCents
      ? `, hasta ${money(onDeliveryPolicy.maxCents)}`
      : ""
    const who = onDeliveryPolicy.onlyReturning ? " (solo para clientas que ya compraron)" : ""
    return answer(
      check.ok
        ? `En ${name} sí puedes pagar al recibir${cap}${who}.`
        : `En ${name} se paga antes de la entrega. Si quieres, te paso cómo pagar.`,
      [
        {
          text: `Lo dice porque en Reglas ${reach.payOnDelivery ? "marcaste" : "no marcaste"} la zona «${zone.name}» con pago al recibir, y ${name} está en esa zona.`,
          ...RULES,
        },
      ],
    )
  }
  if (topic === "free") {
    const amount = amountOf(question)
    if (reach.method.freeFromCents === null)
      return answer(
        `Por ahora no tenemos envío gratis: a ${name} cuesta ${money(reach.listCents)}.`,
        [{ text: "Lo dice porque en Reglas elegiste «No doy envío gratis».", ...RULES }, zoneWhy],
      )
    if (reach.freeNotHere)
      return answer(`En ${name} el envío gratis no vale: cuesta ${money(reach.listCents)}.`, [
        {
          text: `Lo dice porque en Reglas la zona «${zone.name}» no cuenta para el envío gratis, y ${name} está en esa zona.`,
          ...RULES,
        },
      ])
    const from = reach.freeFrom ?? 0
    const rule: Reason = {
      text: `Lo dice porque en Reglas pusiste envío gratis desde ${money(from)}, y la zona «${zone.name}» cuenta.`,
      ...RULES,
    }
    if (amount === null)
      return answer(
        `A ${name} el envío es gratis desde ${money(from)} de compra. Si me dices lo que llevas, te digo cuánto te falta.`,
        [rule],
      )
    return answer(
      amount >= from
        ? `¡Ya es gratis! Con ${money(amount)} el envío a ${name} no te cuesta.`
        : `Te faltan ${money(from - amount)} de productos para el envío gratis a ${name}. Hoy cuesta ${money(reach.listCents)}.`,
      [rule],
    )
  }
  if (topic === "when")
    return answer(
      `A ${name} te llega ${whenWords(zone)}. ${zone.slots.length ? `Puedes elegir ${slotsWords(zone.slots)}.` : "Sale sin hora fija."}`,
      [
        {
          text: `Lo dice porque ${name} está en la zona «${zone.name}»: ${lower(leadWords(zone))}.`,
          ...zoneAdjust(zone),
        },
        {
          text: zone.slots.length
            ? `Las franjas ${slotsWords(zone.slots)} son las que marcaste para esa zona.`
            : `La zona «${zone.name}» no tiene franjas.`,
          ...SLOTS,
        },
      ],
    )
  const free = reach.freeFrom !== null
  return answer(
    `A ${name} te llega ${whenWords(zone)}${zone.slots.length ? `, ${slotsWords(zone.slots)}` : ""}, por ${money(reach.listCents)}.${free ? ` Si tu compra pasa de ${money(reach.freeFrom!)}, el envío es gratis.` : ""}`,
    [
      zoneWhy,
      ...(free
        ? [
            {
              text: `Lo dice porque en Reglas pusiste envío gratis desde ${money(reach.freeFrom!)}.`,
              ...RULES,
            },
          ]
        : []),
    ],
  )
}

/** Lo que Sofi ofrece donde no hay reparto: el recojo y la agencia encendidos (S3). */
function offersLine(pickups: Method[], agencies: Method[]): string {
  const offers = [
    pickups[0] ? `recogerlo en ${pickups[0].details || pickups[0].name}` : null,
    agencies[0]
      ? `que te lo enviemos por agencia${agencies[0].agencies.length ? ` (${listWords(agencies[0].agencies)})` : ""}`
      : null,
  ].filter((x): x is string => Boolean(x))
  return offers.join(", o ")
}

/* ------------------------------------------------------------------- las preguntas de ejemplo */

export interface Sample {
  topic: Topic
  question: string
}

/**
 * Las ocho preguntas de ejemplo, una por tema, con distritos de la ciudad de la tienda: la de la
 * segunda zona (o la primera), la de la primera para «cuándo», una donde no entrega y otra ciudad
 * del Perú para la agencia.
 */
export function samplesOf(config: DeliveryConfig, currency: string): Sample[] {
  const fleet = config.methods.find(
    (m) => m.isActive && m.type === "DeliveryModeOwnFleet" && m.cost === "by_zone",
  )
  const byKm = fleet?.zones.some((z) => z.maxKm != null) ?? false
  const zones = byKm ? [] : (fleet?.zones ?? [])
  const nameOf = (code?: string) => (code ? (districtFeature(code)?.properties.n ?? null) : null)
  const second = nameOf(zones[1]?.districts[0] ?? zones[0]?.districts[0])
  const own = config.origin ? (districtAt(config.origin)?.properties.u ?? null) : null
  const first =
    nameOf(zones[0]?.districts.find((d) => d !== own) ?? zones[0]?.districts[0]) ?? second
  const inZones = new Set(zones.flatMap((z) => z.districts))
  // El distrito más cerca de los que no entrega: el que más va a preguntar una clienta.
  const far =
    config.origin && config.city && !config.city.rings
      ? (districtDistances(config.origin, config.city).find((d) => !inZones.has(d.code))?.name ??
        null)
      : null
  const free = fleet?.freeFromCents
  const spent = free ? formatMoney(Math.max(100, free - 5000), currency) : null
  const place = second ?? "tu distrito"
  const otherCity = config.city?.provinces.some((p) => p.code === "1501") ? "Cusco" : "Lima"
  return [
    { topic: "price", question: second ? `¿cuánto a ${second}?` : "¿cuánto cuesta el envío?" },
    { topic: "when", question: first ? `¿cuándo me llega a ${first}?` : "¿cuándo me llega?" },
    {
      topic: "free",
      question:
        spent && second
          ? `Compro ${spent}: ¿el envío a ${second} es gratis?`
          : `¿el envío a ${place} es gratis?`,
    },
    {
      topic: "pay_on_delivery",
      question: second ? `¿puedo pagar al recibir en ${second}?` : "¿puedo pagar al recibir?",
    },
    { topic: "not_home", question: "¿y si no estoy en casa?" },
    { topic: "pickup", question: "¿puedo recogerlo en tienda?" },
    { topic: "agency", question: `¿envían a ${otherCity}?` },
    { topic: "no_delivery", question: far ? `¿llegas a ${far}?` : "¿llegas a provincia?" },
  ]
}

/* ------------------------------------------------------------------------- el borrador */

const minute = z
  .number()
  .int()
  .min(0)
  .max(24 * 60)
const cents = z.number().int().min(0).max(100_000_000)

/** Lo que se está escribiendo en un cajón, todavía sin guardar: Sofi lo dice como quedaría. */
export const deliveryDraft = z
  .object({
    rules: z
      .object({
        failedTrip: z.enum(FAILED_TRIPS),
        freeFromCents: cents.nullable(),
        freeZones: z.array(z.string().max(60)).max(30),
        payZones: z.array(z.string().max(60)).max(30),
      })
      .optional(),
    pickup: z
      .object({
        isActive: z.boolean(),
        details: z.string().max(300),
        openingHours: z
          .array(
            z.object({
              days: z.array(z.number().int().min(1).max(7)).max(7),
              opens: minute,
              closes: minute,
            }),
          )
          .max(7),
        readyIn: z.enum(READY_IN).nullable(),
        acceptsPayOnDelivery: z.boolean(),
      })
      .optional(),
    agency: z
      .object({
        isActive: z.boolean(),
        agencies: z.array(z.string().max(40)).max(10),
        freight: z.enum(["on_pickup", "upfront"]).nullable(),
        freightCents: cents.nullable(),
        cost: z.enum(["free", "fixed", "negotiated"]),
        priceCents: cents.nullable(),
        eta: z.string().max(120),
      })
      .optional(),
    slots: z
      .object({
        slots: z.array(z.object({ start: minute, end: minute })).max(12),
        byZone: z.record(z.string().max(60), z.array(z.string().max(12)).max(12)),
      })
      .optional(),
  })
  .strict()

type Draft = z.infer<typeof deliveryDraft>

function virtual(type: Method["type"], name: string, storeId: string): Method {
  const now = new Date()
  return {
    id: "00000000-0000-0000-0000-000000000000",
    storeId,
    name,
    type,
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
  }
}

/** Lo configurado con el borrador encima, en memoria: nada se guarda. */
export function withDraft(
  config: DeliveryConfig,
  draft: Draft | undefined,
  storeId: string,
): DeliveryConfig {
  if (!draft) return config
  let methods = config.methods.map((m) => ({ ...m, zones: m.zones.map((z) => ({ ...z })) }))
  const fleet = methods.find((m) => m.type === "DeliveryModeOwnFleet" && m.cost === "by_zone")
  let failedTrip = config.failedTrip
  let slots = config.slots
  if (draft.rules) {
    failedTrip = draft.rules.failedTrip
    if (fleet) {
      fleet.freeFromCents = draft.rules.freeFromCents
      fleet.zones = fleet.zones.map((z) => ({
        ...z,
        freeShipping: draft.rules!.freeZones.includes(z.name),
        payOnDelivery: draft.rules!.payZones.includes(z.name),
      }))
    }
  }
  if (draft.pickup) {
    const pickup = methods.find((m) => m.type === "OnSitePickup")
    const next = {
      ...(pickup ?? virtual("OnSitePickup", "Recojo en tienda", storeId)),
      ...draft.pickup,
    }
    methods = pickup ? methods.map((m) => (m === pickup ? next : m)) : [...methods, next]
  }
  if (draft.agency) {
    const agency = methods.find((m) => m.type === "ParcelService")
    const next = {
      ...(agency ?? virtual("ParcelService", "Envío a provincia", storeId)),
      ...draft.agency,
      freightCents: draft.agency.freight === "upfront" ? draft.agency.freightCents : null,
      priceCents: draft.agency.cost === "fixed" ? draft.agency.priceCents : null,
    }
    methods = agency ? methods.map((m) => (m === agency ? next : m)) : [...methods, next]
  }
  if (draft.slots) {
    slots = draft.slots.slots
    const kept = new Map(slots.map((s) => [`${s.start}-${s.end}`, s]))
    if (fleet)
      fleet.zones = fleet.zones.map((z) => ({
        ...z,
        slots: (draft.slots!.byZone[z.name] ?? []).flatMap((k) =>
          kept.has(k) ? [kept.get(k)!] : [],
        ),
      }))
  }
  return { ...config, methods, failedTrip, slots }
}

/* ------------------------------------------------------------------------- las rutas */

export const previewInput = z
  .object({
    /** Las preguntas; sin ellas, las ocho de ejemplo. */
    questions: z.array(z.string().trim().min(1).max(200)).max(12).optional(),
    draft: deliveryDraft.optional(),
  })
  .strict()

export async function deliveryPreview(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof previewInput>,
  now = new Date(),
) {
  return inStore(appDb, person, storeId, "store.view", async (tx) => {
    const saved = await deliveryConfigIn(tx, storeId, now)
    const config = withDraft(saved, input.draft, storeId)
    const currency = await currencyIn(tx, storeId)
    const samples = samplesOf(saved, currency)
    const questions = input.questions ?? samples.map((s) => s.question)
    return { samples, answers: questions.map((q) => answerOf(config, q, currency)) }
  })
}

async function currencyIn(tx: Db, storeId: string): Promise<string> {
  const [row] = await tx
    .select({ currency: store.currency })
    .from(store)
    .where(eq(store.id, storeId))
  return row?.currency ?? "PEN"
}

export const tryInput = z
  .object({
    /** El link de Google Maps o unas coordenadas, como lo pegó la persona. */
    text: z.string().trim().max(2000).optional(),
    /** Un punto ya elegido ([longitud, latitud]). */
    point: z.tuple([z.number(), z.number()]).optional(),
    /** «¿No es ese distrito?»: el distrito de verdad, para esta prueba. */
    district: z
      .string()
      .regex(/^\d{6}$/)
      .optional(),
  })
  .strict()

const LINK_PROBLEMS: Record<Exclude<LinkPoint, { ok: true }>["reason"], string> = {
  no_point: "No encuentro un lugar en ese link. Copia el link de Google Maps entero.",
  unreachable: "No pude abrir ese link corto. Prueba con el link entero o con las coordenadas.",
  not_google: "Ese link no es de Google Maps. Pega el link que compartió la clienta.",
}

/**
 * «Probar una dirección»: el punto del link (o el elegido) y lo que cuesta llevar ahí, con la
 * misma cuenta que usa Sofi. Corregir el distrito vale para esta prueba: no cambia el mapa.
 */
export async function tryAddress(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof tryInput>,
  now = new Date(),
  fetcher: typeof fetch = fetch,
) {
  await inStore(appDb, person, storeId, "store.view", async () => null)
  let point: LngLat | null = input.point && isPoint(input.point) ? input.point : null
  let opened = false
  if (!point && input.text) {
    const read = await pointFromLink(input.text, fetcher)
    if (!read.ok) return { ok: false as const, message: LINK_PROBLEMS[read.reason] }
    point = read.point
    opened = read.opened
  }
  if (!point)
    return { ok: false as const, message: "Pega el link de Google Maps que te mandó la clienta." }
  const found = point
  return inStore(appDb, person, storeId, "store.view", async (tx) => {
    const config = await deliveryConfigIn(tx, storeId, now)
    const currency = await currencyIn(tx, storeId)
    const place: Place = input.district ? { district: input.district } : { point: found }
    const facts = placeFacts(config, place)
    const km = placeFacts(config, { point: found }).where.km
    const inside = districtAt(found)
    const near = inside && !input.district ? nearOtherDistrict(found, inside) : null
    const reach = facts.reach[0]
    const fleet = reach?.method
    const onDeliveryPolicy = config.onDeliveryPolicy ?? DEFAULT_ON_DELIVERY
    // «Probar una dirección» usa la misma regla del servidor que Sofi (`checkOnDelivery`).
    const onDeliveryCheck = reach
      ? checkOnDelivery(
          onDeliveryPolicy,
          {
            deliveryType: "DeliveryModeOwnFleet",
            place: facts.where.name ?? reach.zone.name,
            placeAccepts: reach.payOnDelivery,
            totalCents: 0,
            deliveryCents: reach.listCents,
            purchases: 1,
          },
          currency,
        )
      : facts.where.kind === "elsewhere"
        ? checkOnDelivery(
            onDeliveryPolicy,
            {
              deliveryType: "ParcelService",
              place: facts.where.province ?? facts.where.name,
              placeAccepts: false,
              totalCents: 0,
              deliveryCents: 0,
              purchases: 1,
            },
            currency,
          )
        : null
    return {
      ok: true as const,
      point: found,
      opened,
      km,
      district: facts.where.code ? { code: facts.where.code, name: facts.where.name ?? "" } : null,
      corrected: Boolean(input.district),
      /** De otra ciudad: va por agencia. */
      elsewhere:
        facts.where.kind === "elsewhere" ? (facts.where.province ?? facts.where.name) : null,
      /** El límite es referencial: si queda a menos de 300 m de otro distrito, se dice cuál. */
      near: near ? { code: near.properties.u, name: near.properties.n } : null,
      rings: facts.rings,
      zone: reach
        ? {
            name: reach.zone.name,
            index: fleet ? fleet.zones.findIndex((z) => z.name === reach.zone.name) : -1,
            priceCents: reach.listCents,
            lead: reach.zone.lead,
            cutoff: reach.zone.cutoff,
            weekdays: reach.zone.weekdays,
            slots: reach.zone.slots,
            payOnDelivery: Boolean(onDeliveryCheck?.ok),
            zonePayOnDelivery: reach.payOnDelivery,
            freeFromCents: reach.freeFrom,
            dayText: reach.dayText,
          }
        : null,
      /** El resultado de `checkOnDelivery` (Cobros + Entregas), para que no se duplique en la UI. */
      onDelivery: {
        ok: Boolean(onDeliveryCheck?.ok),
        code: onDeliveryCheck && !onDeliveryCheck.ok ? onDeliveryCheck.code : null,
        rule: onDeliveryCheck?.rule ?? null,
        policyEnabled: onDeliveryPolicy.enabled,
        maxCents: onDeliveryPolicy.maxCents,
        onlyReturning: onDeliveryPolicy.onlyReturning,
      },
      notHere: facts.notHere,
      /** Lo que Sofi le ofrece si no llega el reparto. */
      offers: {
        pickup: facts.pickups[0]?.details || null,
        agency: facts.agencies[0]
          ? listWords(facts.agencies[0].agencies) || facts.agencies[0].name
          : null,
      },
      googleMaps: googleMapsLink(found),
      currency,
      slotText: reach?.zone.slots.length ? reach.zone.slots.map(slotWords).join(" o ") : null,
    }
  })
}
