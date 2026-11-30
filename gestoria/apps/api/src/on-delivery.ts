import {
  ADVANCE_ON_FAILURE,
  type AdvanceOnFailure,
  customer,
  type Db,
  type DeliveryType,
  type DeliveryZone,
  FAILED_TRIPS,
  type FailedTrip,
  ON_DELIVERY_ADVANCES,
  type OnDeliveryAdvance,
  saleOrder,
  store,
  storeDeliveryMethod,
  storeEvent,
  storeOnDeliveryPolicy,
  storePaymentMethod,
} from "@gestoria/db"
import { and, asc, eq, inArray, isNull, or, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { conversationCustomerIn } from "./customers.js"
import { payOnDeliveryOf } from "./delivery.js"
import { districtNameOf } from "./geo/geo.js"
import { formatMoney, fractionDigits } from "./money.js"
import { chargesOrders, linkStateIn } from "./payment-gateway.js"
import { inStore, StoreError } from "./stores.js"

/**
 * El pago contra entrega (lienzo de Pedidos, tablero 12; decisiones 4, 5 y 10). La tienda decide si
 * lo acepta, hasta cuánto, si pide adelantar algo con el link y si es solo para clientas con compras
 * (`store_on_delivery_policy`); en qué zonas es lo de cada zona de Entregas (`payOnDeliveryOf`) y
 * quién paga el viaje que no se entregó, `store.failed_trip`. Por agencia, nunca, tampoco para el
 * equipo (decisión 10): gestorIA no tiene cómo seguir un cobro que hace la agencia.
 *
 * Una sola función responde «¿se puede al recibir?» con la regla que aplica (`checkOnDelivery`): la
 * usan Sofi, el pedido que anota el equipo (`createOrderIn`, `changeOrderIn`) y «Así lo dice Sofi» en
 * Configuración › Cobros. Si no se puede, Sofi dice la regla y deja la otra forma de pagar (el link, o
 * la captura): nunca deja a la clienta sin cómo pagar. El equipo puede anotarlo igual (salvo por
 * agencia): el sistema avisa la regla y la persona decide. Lo que dice Sofi son frases fijas de aquí (`onDeliveryWords`):
 * nada que escriba la tienda llega a Sofi como instrucción (como el ADR 0234).
 */

export interface OnDeliveryPolicy {
  /** Si la tienda acepta pagar al recibir. */
  enabled: boolean
  /** El monto máximo de un pedido al recibir; null: sin tope. */
  maxCents: number | null
  /** Lo que pide adelantar antes de que salga: nada, el envío, la mitad o un porcentaje. */
  advance: OnDeliveryAdvance
  /** El porcentaje del total que adelanta (1 a 99), solo con `advance` «percent». */
  advancePercent: number | null
  /**
   * Qué pasa con el adelanto si no lo recibe o no paga en la puerta y se anula: cubrir el viaje y
   * devolver el resto (por defecto), quedárselo o devolverlo todo (`keptOnCancelOf`).
   */
  advanceOnFailure: AdvanceOnFailure
  /** Solo para clientas con compras anteriores. */
  onlyReturning: boolean
}

/** Sin guardarla vale la de siempre: lo acepta donde la zona lo acepta, sin tope ni adelanto. */
export const DEFAULT_ON_DELIVERY: OnDeliveryPolicy = {
  enabled: true,
  maxCents: null,
  advance: "none",
  advancePercent: null,
  advanceOnFailure: "cover_trip",
  onlyReturning: false,
}

/** La política guardada de la tienda, o la de siempre. */
export async function onDeliveryPolicyIn(
  tx: Db,
  storeId: string,
): Promise<{ policy: OnDeliveryPolicy; saved: boolean }> {
  const [row] = await tx
    .select()
    .from(storeOnDeliveryPolicy)
    .where(eq(storeOnDeliveryPolicy.storeId, storeId))
  if (!row) return { policy: DEFAULT_ON_DELIVERY, saved: false }
  return {
    policy: {
      enabled: row.enabled,
      maxCents: row.maxCents,
      advance: row.advance,
      advancePercent: row.advancePercent,
      advanceOnFailure: row.advanceOnFailure,
      onlyReturning: row.onlyReturning,
    },
    saved: true,
  }
}

/* ------------------------------------------------------------------------ la regla */

/** Lo que se sabe de un pedido (o de lo que pide) para decir si se paga al recibir. */
export interface OnDeliveryFacts {
  deliveryType: DeliveryType
  /** Dónde, como se dice: el distrito («Carabayllo») o la zona; null si no tiene. */
  place: string | null
  /** Si esa zona (o la forma de entrega) acepta pago al recibir (`payOnDeliveryOf`). */
  placeAccepts: boolean
  /** Lo que paga: el total del pedido. */
  totalCents: number
  /** Lo que paga de envío. */
  deliveryCents: number
  /** Cuántas compras entregadas tiene la clienta (su ficha y las unidas a ella). */
  purchases: number
}

/** Por qué no se puede al recibir: la regla de la tienda que aplica. */
export type OnDeliveryRule = "apagado" | "agencia" | "zona" | "monto" | "compras"

export type OnDeliveryCheck =
  | { ok: true; advanceCents: number; rule: string }
  | { ok: false; code: OnDeliveryRule; rule: string }

/**
 * Si la regla frena el pedido para quien lo anota: a Sofi, siempre; al equipo, solo por agencia
 * (gestorIA no tiene cómo seguir ese cobro). Lo demás al equipo le avisa y la persona decide.
 */
export function onDeliveryBlocks(
  check: Extract<OnDeliveryCheck, { ok: false }>,
  byAgent: boolean,
): boolean {
  return byAgent || check.code === "agencia"
}

/**
 * Lo que pide adelantar: el envío, o la mitad o su porcentaje del total, redondeados hacia arriba a
 * la unidad de la moneda (20 % de S/ 189 es S/ 38). Nunca más que el total.
 */
export function advanceOf(
  advance: OnDeliveryAdvance,
  facts: Pick<OnDeliveryFacts, "totalCents" | "deliveryCents">,
  currency: string,
  percent: number | null = null,
): number {
  const unit = 10 ** fractionDigits(currency)
  const share = (part: number) => Math.ceil((facts.totalCents * part) / 100 / unit) * unit
  const cents =
    advance === "shipping"
      ? facts.deliveryCents
      : advance === "half"
        ? share(50)
        : advance === "percent" && percent
          ? share(percent)
          : 0
  return Math.max(0, Math.min(cents, facts.totalCents))
}

/** Cómo se dice lo que adelanta: «el envío», «la mitad», «el 20 %». */
export function advanceWords(policy: Pick<OnDeliveryPolicy, "advance" | "advancePercent">) {
  return policy.advance === "shipping"
    ? "el envío"
    : policy.advance === "half"
      ? "la mitad"
      : `el ${policy.advancePercent ?? 0} %`
}

/**
 * Lo que la tienda se queda al anular un pedido (dinero; lienzo de pasarelas, tablero 16): solo el
 * adelanto de un pedido al recibir que volvió porque no lo quiso o no pagó, según su regla. Cubrir el
 * viaje es quedarse lo que vale el cargo del viaje que dejó «No se entregó» (sin los perdonados), sin
 * pasar de lo pagado; si la regla de la tienda dice que el viaje lo pone ella, no hay cargo y se
 * devuelve todo. Lo demás de lo pagado falta devolverlo. Con «Devolverle todo» se devuelve todo.
 */
export function keptOnCancelOf(args: {
  rule: AdvanceOnFailure
  /** Si vuelve porque no lo quiso o no pagó, con un adelanto que la clienta pagó. */
  failed: boolean
  /** Lo pagado que queda: lo confirmado menos lo devuelto y lo que está en curso. */
  paidCents: number
  /** El adelanto que pedía la regla al anotarlo. */
  advanceCents: number
  /** Los cargos del viaje que no se perdonaron. */
  tripCents: number
  refundAll?: boolean
}): number {
  if (!args.failed || args.refundAll || args.advanceCents <= 0 || args.paidCents <= 0) return 0
  const advance = Math.min(args.advanceCents, args.paidCents)
  if (args.rule === "keep") return advance
  if (args.rule === "cover_trip") return Math.min(advance, args.tripCents)
  return 0
}

/**
 * ¿Se puede pagar al recibir? La única regla, en este orden: nunca por agencia (tampoco para el
 * equipo, `onDeliveryBlocks`), si la tienda lo acepta, la zona, el monto máximo y si es solo para
 * clientas con compras. Si se puede, cuánto pide adelantar.
 */
export function checkOnDelivery(
  policy: OnDeliveryPolicy,
  facts: OnDeliveryFacts,
  currency: string,
): OnDeliveryCheck {
  if (facts.deliveryType === "ParcelService")
    return {
      ok: false,
      code: "agencia",
      rule: "Por agencia no hay pago al recibir: se paga antes de que salga.",
    }
  if (!policy.enabled)
    return { ok: false, code: "apagado", rule: "La tienda no acepta pago al recibir." }
  if (!facts.placeAccepts)
    return {
      ok: false,
      code: "zona",
      rule: facts.place
        ? `En ${facts.place} la tienda no acepta pago al recibir.`
        : "Esa forma de entrega no acepta pago al recibir.",
    }
  if (policy.maxCents !== null && facts.totalCents > policy.maxCents)
    return {
      ok: false,
      code: "monto",
      rule: `Al recibir, hasta ${formatMoney(policy.maxCents, currency)}.`,
    }
  if (policy.onlyReturning && facts.purchases === 0)
    return { ok: false, code: "compras", rule: "Al recibir, solo para clientas que ya compraron." }
  const advanceCents = advanceOf(policy.advance, facts, currency, policy.advancePercent)
  return {
    ok: true,
    advanceCents,
    rule:
      advanceCents > 0
        ? `Al recibir, adelantando ${advanceWords(policy)} (en línea o con captura).`
        : "Al recibir, todo en la puerta.",
  }
}

/* --------------------------------------------------------------- lo que dice Sofi */

/** Con qué cobra la tienda, para decirlo: en la puerta y, si no se puede, antes. */
export interface OnDeliveryWays {
  /** En la puerta: «en efectivo o con tarjeta». Vacío si la tienda no tiene medio al recibir. */
  door: string
  /** Hay efectivo al recibir: Sofi pregunta con cuánto paga, para el vuelto. */
  cash: boolean
  /** La pasarela cobra de verdad: hay link. */
  link: boolean
  /** Los medios de captura encendidos («Yape», «Plin»). */
  captures: string[]
}

const listOf = (items: string[]) =>
  items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} o ${items.at(-1)}`
const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)

/** Cómo paga antes si no se puede al recibir: su link, o la captura, o lo que diga una persona. */
export function payBeforeWords(ways: Pick<OnDeliveryWays, "link" | "captures">): string {
  if (ways.link)
    return "Te dejo tu link de pago: pagas con Yape, Plin o tarjeta y tu pedido sale igual en su día."
  if (ways.captures.length > 0)
    return `Puedes pagarlo antes por ${listOf(ways.captures)} y me mandas la captura: tu pedido sale igual en su día.`
  return "Una persona de la tienda te dice cómo pagarlo antes, y tu pedido sale igual en su día."
}

/**
 * Lo que le dice Sofi a la clienta, con frases fijas: si se puede, cómo paga en la puerta, lo que
 * adelanta y «¿con cuánto vas a pagar?» si hay efectivo; si no, la regla y la otra forma de pagar.
 */
export function onDeliveryWords(
  check: OnDeliveryCheck,
  facts: Pick<OnDeliveryFacts, "place" | "totalCents" | "deliveryType">,
  ctx: { customerName: string | null; currency: string; policy: OnDeliveryPolicy },
  ways: OnDeliveryWays,
): string {
  const money = (cents: number) => formatMoney(cents, ctx.currency)
  const name = ctx.customerName?.trim().split(/\s+/)[0] ?? ""
  const hi = name ? `${name}, ` : ""
  const before = payBeforeWords(ways)
  const pickup = facts.deliveryType === "OnSitePickup"
  if (!check.ok) {
    switch (check.code) {
      case "apagado":
        return `${upper(hi)}por ahora la tienda no cobra al recibir. ${before}`
      case "agencia":
        return `${upper(hi)}los envíos por agencia se pagan antes de salir. ${before}`
      case "zona":
        return facts.place
          ? `${upper(hi)}en ${facts.place} la tienda no cobra al recibir. ${before}`
          : `${upper(hi)}con esa forma de entrega la tienda no cobra al recibir. ${before}`
      case "monto":
        return `${upper(hi)}al recibir la tienda cobra pedidos de hasta ${money(ctx.policy.maxCents ?? 0)}, y el tuyo es de ${money(facts.totalCents)}. ${before}`
      case "compras":
        return `${upper(hi)}el pago al recibir es para clientas que ya compraron antes. Esta primera vez, ${lowerFirst(before)}`
    }
  }
  const where = pickup ? "al recoger" : "en la puerta"
  const door = ways.door ? `, ${ways.door}` : ""
  const advance =
    check.advanceCents > 0
      ? ` La tienda pide adelantar ${money(check.advanceCents)} ${ways.link ? "con tu link" : ways.captures.length ? `por ${listOf(ways.captures)}` : "antes de que salga"}; el resto (${money(facts.totalCents - check.advanceCents)}) lo pagas ${where}.`
      : ""
  const change = ways.cash
    ? pickup
      ? " ¿Con cuánto vas a pagar, para tener tu vuelto listo?"
      : " ¿Con cuánto vas a pagar, para que el repartidor lleve tu vuelto?"
    : ""
  return `Sí${name ? `, ${name}` : ""}: puedes pagar ${pickup ? "al recoger" : "al recibir"}${door}.${advance}${change}`
}

const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** Cómo se dice cada medio que se cobra en la puerta: por su tipo de UN/CEFACT 4461. */
const DOOR_WORDS: Record<string, string> = {
  "10": "en efectivo",
  "48": "con tarjeta",
  "68": "con Yape o Plin",
}

/** Con qué cobra la tienda hoy: sus medios encendidos y si la pasarela cobra de verdad. */
export async function onDeliveryWaysIn(tx: Db, storeId: string): Promise<OnDeliveryWays> {
  const methods = await tx
    .select({
      name: storePaymentMethod.name,
      typeCode: storePaymentMethod.typeCode,
      collection: storePaymentMethod.collection,
    })
    .from(storePaymentMethod)
    .where(and(eq(storePaymentMethod.storeId, storeId), eq(storePaymentMethod.isActive, true)))
    .orderBy(asc(storePaymentMethod.createdAt))
  const door = [
    ...new Set(
      methods
        .filter((m) => m.collection === "on_delivery")
        .map((m) => DOOR_WORDS[m.typeCode] ?? `con ${m.name.toLowerCase()}`),
    ),
  ]
  return {
    door: listOf(door),
    cash: methods.some((m) => m.collection === "on_delivery" && m.typeCode === "10"),
    link: chargesOrders(await linkStateIn(tx, storeId)),
    captures: [...new Set(methods.filter((m) => m.collection === "proof").map((m) => m.name))],
  }
}

/* ------------------------------------------------------------ los hechos de un pedido */

/**
 * Las compras entregadas de la clienta: las de su ficha y las fichas unidas a ella, sin las de prueba
 * ni los cambios. Por la conversación (Sofi), la ficha de ese chat. Sin ficha, ninguna: nunca por el
 * teléfono.
 */
export async function purchasesIn(
  tx: Db,
  storeId: string,
  who: { customerId?: string | null; conversationId?: string | null },
): Promise<number> {
  let head: string | null = null
  if (who.customerId) {
    const [row] = await tx
      .select({ id: customer.id, mergedInto: customer.mergedInto })
      .from(customer)
      .where(and(eq(customer.storeId, storeId), eq(customer.id, who.customerId)))
    head = row ? (row.mergedInto ?? row.id) : null
  } else if (who.conversationId)
    head = (await conversationCustomerIn(tx, storeId, who.conversationId))?.id ?? null
  if (!head) return 0
  const [row] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(saleOrder)
    .innerJoin(customer, eq(customer.id, saleOrder.customerId))
    .where(
      and(
        eq(saleOrder.storeId, storeId),
        eq(saleOrder.state, "delivered"),
        eq(saleOrder.test, false),
        isNull(saleOrder.exchangeOfId),
        or(eq(customer.id, head), eq(customer.mergedInto, head)),
      ),
    )
  return Number(row?.n ?? 0)
}

/** Dónde, como lo dice Sofi: el distrito si se sabe, si no la zona. */
export function placeOf(zone: Pick<DeliveryZone, "name"> | null, district?: string | null) {
  return (district ? districtNameOf(district) : null) ?? zone?.name ?? null
}

type Method = typeof storeDeliveryMethod.$inferSelect

/**
 * «¿Se puede al recibir?» para lo que se está armando: con la política de la tienda, la forma de
 * entrega y su zona, el total y las compras de la clienta. Lo llaman cotizar y armar el pedido.
 */
export async function onDeliveryCheckIn(
  tx: Db,
  storeId: string,
  args: {
    delivery: Method
    zone: DeliveryZone | null
    district?: string | null
    totalCents: number
    deliveryCents: number
    currency: string
    customerId?: string | null
    conversationId?: string | null
  },
): Promise<{ check: OnDeliveryCheck; facts: OnDeliveryFacts; policy: OnDeliveryPolicy }> {
  const { policy } = await onDeliveryPolicyIn(tx, storeId)
  const facts: OnDeliveryFacts = {
    deliveryType: args.delivery.type,
    place: placeOf(args.zone, args.district),
    placeAccepts: payOnDeliveryOf(args.delivery, args.zone),
    totalCents: args.totalCents,
    deliveryCents: args.deliveryCents,
    purchases:
      policy.onlyReturning && policy.enabled
        ? await purchasesIn(tx, storeId, {
            customerId: args.customerId,
            conversationId: args.conversationId,
          })
        : 0,
  }
  return { check: checkOnDelivery(policy, facts, args.currency), facts, policy }
}

/* ------------------------------------------------------------------------ el vuelto */

/**
 * Lo que se cobra en la puerta (decisiones 5 y 6): lo que falta cobrar, menos el adelanto que todavía
 * no pagó con su link (un pedido al recibir que espera su adelanto está «por pagar»). La misma cuenta
 * para el pedido, la lista y «con cuánto paga»: el vuelto sale de aquí.
 */
export function doorCentsOf(
  order: { state: string; advanceCents: number },
  dueCents: number,
): number {
  return Math.max(0, dueCents - (order.state === "to_pay" ? order.advanceCents : 0))
}

/**
 * El vuelto que lleva quien entrega (decisión 5): con cuánto dijo que paga menos lo que falta cobrar,
 * del saldo único. Null si no lo dijo o si ya no debe nada; `changeCents` null si lo que dijo no
 * alcanza (lo que falta subió después, con un cargo o un cambio).
 */
export function changeOf(
  paysWithCents: number | null,
  dueCents: number,
): { paysWithCents: number; changeCents: number | null } | null {
  if (!paysWithCents || dueCents <= 0) return null
  return {
    paysWithCents,
    changeCents: paysWithCents >= dueCents ? paysWithCents - dueCents : null,
  }
}

/* --------------------------------------------------------- Configuración › Cobros */

/** Un lugar de la tienda con su marca de hoy: una zona de su reparto, o una forma sin zonas. */
export interface OnDeliveryPlace {
  methodId: string
  method: string
  type: DeliveryType
  /** El nombre de la zona; null: la forma de entrega entera (sin zonas). */
  zone: string | null
  /** Sus distritos, como se dicen. */
  districts: string[]
  accepts: boolean
}

/** Las zonas de Entregas (y las formas sin zonas) con su pago al recibir de hoy. Por agencia, no. */
export async function onDeliveryPlacesIn(tx: Db, storeId: string): Promise<OnDeliveryPlace[]> {
  const methods = await tx
    .select()
    .from(storeDeliveryMethod)
    .where(eq(storeDeliveryMethod.storeId, storeId))
    .orderBy(asc(storeDeliveryMethod.createdAt))
  return methods
    .filter((m) => m.isActive && m.type !== "ParcelService")
    .flatMap((m): OnDeliveryPlace[] =>
      m.cost === "by_zone" && m.zones.length > 0
        ? m.zones.map((zone) => ({
            methodId: m.id,
            method: m.name,
            type: m.type,
            zone: zone.name,
            districts: (zone.districts ?? []).map((code) => districtNameOf(code)),
            accepts: payOnDeliveryOf(m, zone),
          }))
        : [
            {
              methodId: m.id,
              method: m.name,
              type: m.type,
              zone: null,
              districts: [],
              accepts: m.acceptsPayOnDelivery,
            },
          ],
    )
}

/**
 * Los cuatro ejemplos de «Así lo dice Sofi» (tablero 12), con las zonas de la tienda: una clienta de
 * una zona que acepta, una de una que no, una nueva con un pedido grande y una por agencia. Son
 * casos inventados, con las mismas frases que usará Sofi.
 */
export function onDeliveryExamples(
  policy: OnDeliveryPolicy,
  places: OnDeliveryPlace[],
  ways: OnDeliveryWays,
  currency: string,
) {
  const unit = 10 ** fractionDigits(currency)
  const fleet = places.filter((p) => p.type === "DeliveryModeOwnFleet")
  const said = (p: OnDeliveryPlace | undefined) => p?.districts[0] ?? p?.zone ?? p?.method ?? null
  const yes = fleet.find((p) => p.accepts) ?? fleet[0]
  const no = fleet.find((p) => !p.accepts) ?? fleet.find((p) => p !== yes) ?? yes
  const big = policy.maxCents !== null ? policy.maxCents + 50 * unit : 450 * unit
  const cases = [
    { id: "zona_si", customer: "Lorena", place: yes, totalCents: 139 * unit, purchases: 2 },
    { id: "zona_no", customer: "Pilar", place: no, totalCents: 189 * unit, purchases: 0 },
    { id: "monto", customer: "Andrea", place: yes, totalCents: big, purchases: 0 },
    { id: "agencia", customer: "Sofía", place: undefined, totalCents: 167 * unit, purchases: 1 },
  ] as const
  return cases.map((c) => {
    const agency = c.id === "agencia"
    const facts: OnDeliveryFacts = {
      deliveryType: agency ? "ParcelService" : (c.place?.type ?? "DeliveryModeOwnFleet"),
      place: agency ? "Trujillo" : said(c.place),
      placeAccepts: agency ? false : (c.place?.accepts ?? true),
      totalCents: c.totalCents,
      deliveryCents: 10 * unit,
      purchases: c.purchases,
    }
    const check = checkOnDelivery(policy, facts, currency)
    return {
      id: c.id,
      customer: c.customer,
      /** «Lorena · Ate», «Una clienta nueva · Surco, S/ 450», «Sofía · Trujillo, por agencia». */
      who:
        c.id === "monto"
          ? `Una clienta nueva · ${facts.place ?? "Lima"}, ${formatMoney(c.totalCents, currency)}`
          : agency
            ? "Sofía · Trujillo, por agencia"
            : `${c.customer} · ${facts.place ?? "Lima"}`,
      ok: check.ok,
      rule: check.rule,
      sofi: onDeliveryWords(check, facts, { customerName: c.customer, currency, policy }, ways),
    }
  })
}

const placeInput = z.object({
  methodId: z.uuid(),
  zone: z.string().max(60).nullable(),
  accepts: z.boolean(),
})

/** Lo que guarda la pantalla: todo se elige, nada escrito a mano. */
export const onDeliveryInput = z.object({
  enabled: z.boolean(),
  maxCents: z.number().int().min(1, "Elige un monto").max(100_000_000).nullable(),
  advance: z.enum(ON_DELIVERY_ADVANCES),
  /** Con «Un porcentaje»: de 1 a 99. */
  advancePercent: z
    .number()
    .int()
    .min(1, "De 1 a 99 %")
    .max(99, "De 1 a 99 %")
    .nullable()
    .default(null),
  advanceOnFailure: z.enum(ADVANCE_ON_FAILURE).default("cover_trip"),
  onlyReturning: z.boolean(),
  /** Quién paga el viaje se cambia en Entregas; si no viene desde Cobros, se conserva el guardado. */
  failedTrip: z.enum(FAILED_TRIPS).optional(),
  /** El pago al recibir de cada zona se cambia en Entregas; se conserva solo si viene. */
  places: z.array(placeInput).max(120).default([]),
})
export type OnDeliveryInput = z.infer<typeof onDeliveryInput>

const policyOf = (input: OnDeliveryInput): OnDeliveryPolicy => {
  if (input.advance === "percent" && input.advancePercent === null)
    throw new StoreError(400, "VALIDATION_ERROR", "Escribe el porcentaje que adelanta", {
      advancePercent: "Escribe el porcentaje que adelanta",
    })
  return {
    enabled: input.enabled,
    maxCents: input.maxCents,
    advance: input.advance,
    advancePercent: input.advance === "percent" ? input.advancePercent : null,
    advanceOnFailure: input.advanceOnFailure,
    onlyReturning: input.onlyReturning,
  }
}

/** Lo que muestra la pantalla: la política, las zonas con su marca, quién paga el viaje y Sofi. */
async function screenOf(
  tx: Db,
  storeId: string,
  policy: OnDeliveryPolicy,
  saved: boolean,
  failedTrip: FailedTrip,
  places: OnDeliveryPlace[],
) {
  const [shop] = await tx
    .select({ currency: store.currency })
    .from(store)
    .where(eq(store.id, storeId))
  const currency = shop?.currency ?? "PEN"
  const ways = await onDeliveryWaysIn(tx, storeId)
  return {
    policy,
    saved,
    failedTrip,
    places,
    /** Con qué se cobra en la puerta hoy; vacío: la tienda no tiene un medio al recibir encendido. */
    door: ways.door,
    examples: onDeliveryExamples(policy, places, ways, currency),
  }
}

/** Configuración › Cobros: la política de pago al recibir, con sus zonas y lo que dice Sofi. */
export async function onDeliveryScreen(appDb: Db, person: Person, storeId: string) {
  return inStore(appDb, person, storeId, "payments.view", async (tx) => {
    const { policy, saved } = await onDeliveryPolicyIn(tx, storeId)
    const [shop] = await tx
      .select({ failedTrip: store.failedTrip })
      .from(store)
      .where(eq(store.id, storeId))
    return screenOf(
      tx,
      storeId,
      policy,
      saved,
      shop?.failedTrip ?? "first_store",
      await onDeliveryPlacesIn(tx, storeId),
    )
  })
}

/** «Así lo dice Sofi» mientras se edita: lo que diría con esa política y esas zonas, sin guardar. */
export async function previewOnDelivery(
  appDb: Db,
  person: Person,
  storeId: string,
  input: OnDeliveryInput,
) {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const current = await onDeliveryPlacesIn(tx, storeId)
    const places = current.map((place) => {
      const sent = input.places.find((p) => p.methodId === place.methodId && p.zone === place.zone)
      return sent ? { ...place, accepts: sent.accepts } : place
    })
    const failedTrip =
      input.failedTrip ??
      (
        await tx
          .select({ failedTrip: store.failedTrip })
          .from(store)
          .where(eq(store.id, storeId))
      )[0]?.failedTrip ??
      "first_store"
    return screenOf(tx, storeId, policyOf(input), false, failedTrip, places)
  })
}

/**
 * Guarda la política de pago al recibir en una transacción: Sofi la usa desde ya. Las zonas y
 * quién paga el viaje se cambian en Entregas; si vienen explícitamente (llamadas anteriores),
 * siguen funcionando sobre lo guardado ahora.
 */
export async function saveOnDelivery(
  appDb: Db,
  person: Person,
  storeId: string,
  input: OnDeliveryInput,
) {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const policy = policyOf(input)
    const values = { ...policy, updatedBy: person.userId, updatedAt: new Date() }
    await tx
      .insert(storeOnDeliveryPolicy)
      .values({ storeId, ...values })
      .onConflictDoUpdate({ target: storeOnDeliveryPolicy.storeId, set: values })
    let failedTrip: FailedTrip
    if (input.failedTrip !== undefined) {
      await tx.update(store).set({ failedTrip: input.failedTrip }).where(eq(store.id, storeId))
      failedTrip = input.failedTrip
    } else {
      const [shop] = await tx
        .select({ failedTrip: store.failedTrip })
        .from(store)
        .where(eq(store.id, storeId))
      failedTrip = shop?.failedTrip ?? "first_store"
    }
    const byMethod = Map.groupBy(input.places, (p) => p.methodId)
    if (byMethod.size > 0) {
      // Como Entregas (`checkZonesIn`): una sola persona a la vez cambia las zonas de la tienda.
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`entregas:${storeId}`}))`)
      const methods = await tx
        .select()
        .from(storeDeliveryMethod)
        .where(
          and(
            eq(storeDeliveryMethod.storeId, storeId),
            inArray(storeDeliveryMethod.id, [...byMethod.keys()]),
          ),
        )
        .for("update")
      for (const [methodId, sent] of byMethod) {
        const method = methods.find((m) => m.id === methodId)
        if (!method)
          throw new StoreError(409, "STALE", "Una forma de entrega ya no está. Recarga para verla.")
        const withZones = method.cost === "by_zone" && method.zones.length > 0
        if (!withZones) {
          const one = sent.find((p) => p.zone === null)
          if (!one || one.accepts === method.acceptsPayOnDelivery) continue
          await tx
            .update(storeDeliveryMethod)
            .set({ acceptsPayOnDelivery: one.accepts, updatedAt: new Date() })
            .where(eq(storeDeliveryMethod.id, methodId))
          continue
        }
        const names = new Set(method.zones.map((zone) => zone.name))
        if (sent.some((p) => p.zone === null || !names.has(p.zone)))
          throw new StoreError(
            409,
            "STALE",
            "Una zona cambió en Entregas mientras tanto. Recarga para ver la de ahora: lo tuyo no se guardó.",
          )
        // Cada zona con su marca explícita (la de antes, si no la trae, es la de su forma de entrega:
        // `payOnDeliveryOf`), así ninguna cambia sin que nadie la toque.
        const zones = method.zones.map((zone) => {
          const one = sent.find((p) => p.zone === zone.name)
          return { ...zone, payOnDelivery: one ? one.accepts : payOnDeliveryOf(method, zone) }
        })
        if (zones.every((zone, i) => zone.payOnDelivery === method.zones[i]?.payOnDelivery))
          continue
        await tx
          .update(storeDeliveryMethod)
          .set({
            zones,
            acceptsPayOnDelivery: zones.some((zone) => zone.payOnDelivery),
            updatedAt: new Date(),
          })
          .where(eq(storeDeliveryMethod.id, methodId))
      }
    }
    await tx.insert(storeEvent).values({
      storeId,
      actorUserId: person.userId,
      action: "settings.payment",
      subject: "Pago al recibir",
      detail: { ...policy, failedTrip },
    })
    return screenOf(
      tx,
      storeId,
      policy,
      true,
      failedTrip,
      await onDeliveryPlacesIn(tx, storeId),
    )
  })
}
