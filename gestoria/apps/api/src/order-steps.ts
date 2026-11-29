import type { DeliveryType, OrderState, PaymentCollection } from "@gestoria/db"
import { type SQL, sql } from "drizzle-orm"
import { ARGOS_ACTOR, GESTORIA_ACTOR, SOFI_ACTOR } from "./agent.js"
import { dayWords } from "./delivery.js"
import { formatMoney } from "./money.js"
import { addDays, momentWords, startOfDay } from "./time.js"

/**
 * El paso que ve la tienda (lienzo de Pedidos, tableros 5 y 14; ADR 0241). La base guarda pocos
 * estados (`sale_order.state`) y no se le agregan: lo que ve la tienda sale del estado, del día de la
 * entrega en la hora de la tienda (`hora.ts`), de «Se lo di a…» (`packed_at`) y de su historia. Lo
 * calcula siempre el servidor, en un solo lugar: esta expresión para listas, filtros y conteos
 * (`stepSql`) y su gemela para un pedido (`stepOf`), que una prueba compara. La pantalla no lo
 * calcula.
 *
 * - «Por pagar»: todavía debe y su día no llega: espera su pago, o el resto de un pago en partes.
 *   Uno que se paga al recibir, antes de su día, también: el cobro «Al recibir» se dice aparte.
 * - «Pago por confirmar»: una captura (o un link que no coincide) espera a una persona.
 * - «Pagado»: no debe nada, con todo confirmado (`order_balance.paid`, el mismo saldo de siempre),
 *   y su día todavía no llega. Nunca «Pagado» con algo por cobrar (dinero).
 * - «Preparando»: su día llegó (hoy o ya pasó), o no tiene día (sale apenas esté, como lo muestra
 *   Despachos hoy), y nadie lo entregó todavía a quien lo lleva. Si falta cobrar, se dice aparte
 *   («Falta cobrar S/ …») y sin pago confirmado no se entrega.
 * - «Por salir»: con «Se lo di a…»: lo tiene el repartidor, o está listo para la agencia o para que lo
 *   recojan.
 * - «En camino», «Entregado» y «Anulado»: los de la base.
 * - «No se entregó» (una salida del camino): volvió sin entregar, no salió otra vez y su nuevo día
 *   todavía no llega; ese día vuelve a «Preparando».
 * - «Por recoger» y «Recogido» (cambios y devoluciones con la política, `return-cases.ts`): salen del
 *   caso. El viaje de una devolución (no lleva nada) está «Por recoger» hasta que vuelve; el pedido de
 *   un cambio o una devolución que ya volvió está «Recogido» hasta que una persona lo revisa.
 *   Despachos suma así los recojos como paradas del día, con su día, su repartidor y su franja.
 * - «Vuelve a la tienda» y «De vuelta en la tienda» (el pago contra entrega, lienzo de Pedidos,
 *   tablero 12): no lo quiso recibir o no pagó en la puerta. Vuelve con quien lo llevaba hasta que
 *   Caja lo recibe con su plata (`en_tienda` en su historia); ahí queda en la tienda hasta que una
 *   persona lo pasa a otro día («Pasar a…») o lo anula.
 */
export const ORDER_STEPS = [
  "por_pagar",
  "por_confirmar",
  "pagado",
  "preparando",
  "por_salir",
  "en_camino",
  "entregado",
  "anulado",
  "no_entregado",
  "por_recoger",
  "recogido",
  "vuelve",
  "en_tienda",
] as const
export type OrderStep = (typeof ORDER_STEPS)[number]

/** El camino normal, en orden: los siete pasos que ve la tienda. Las salidas van aparte. */
export const PATH = [
  "por_pagar",
  "por_confirmar",
  "pagado",
  "preparando",
  "por_salir",
  "en_camino",
  "entregado",
] as const satisfies readonly OrderStep[]
export type PathStep = (typeof PATH)[number]

/** Lo que hace falta saber de un pedido para decir su paso. */
export interface StepFacts {
  state: OrderState
  deliverOn: string | null
  packedAt: Date | string | null
  /** Volvió sin entregar y todavía no sale otra vez (`missedSql`). */
  missed: boolean
  /** No debe nada, con todo confirmado (`order_balance.paid`): también un cambio que no cuesta. */
  paid: boolean
  /** Una captura (o un link que no coincide) espera a una persona. */
  waiting: boolean
  /** Del caso de un cambio o una devolución (`returnStageSql`); null si no lo tiene. */
  returnStage?: "por_recoger" | "recogido" | null
  /** No lo quiso o no pagó: vuelve a la tienda o ya está en ella (`backSql`); null si no. */
  back?: "vuelve" | "en_tienda" | null
}

/** El paso de un pedido, con «hoy» de la tienda. Es la gemela de `stepSql`. */
export function stepOf(facts: StepFacts, today: string): OrderStep {
  if (facts.returnStage) return facts.returnStage
  if (facts.state !== "por_salir") return facts.state
  if (facts.back) return facts.back
  if (facts.packedAt) return "por_salir"
  // Sin día sale apenas esté: Despachos lo muestra hoy.
  const arrived = facts.deliverOn === null || facts.deliverOn <= today
  if (facts.missed && !arrived) return "no_entregado"
  if (arrived) return "preparando"
  if (facts.paid) return "pagado"
  return facts.waiting ? "por_confirmar" : "por_pagar"
}

/**
 * Si un pedido (`o`, el alias de `sale_order`) volvió sin entregar y todavía no sale otra vez: está
 * «Por salir» y lo último entre «Salió» y «No se entregó» de su historia es «No se entregó». Lo
 * usan el paso, Inicio y su cifra «Sale hoy».
 */
export function missedSql(o: string): SQL {
  const a = sql.raw(o)
  // Sin «Salió» ni «No se entregó» la subconsulta da null: `coalesce` deja siempre sí o no, para
  // que `not missedSql(…)` cuente los que nunca salieron.
  return sql`(${a}.state = 'por_salir' and coalesce((
    select e.action from order_event e
    where e.order_id = ${a}.id and e.action in ('salio', 'no_entregado')
    order by e.seq desc limit 1), '') = 'no_entregado')`
}

/**
 * Lo que volvió sin entregarse porque no lo quiso o no pagó en la puerta (`o`, el alias de
 * `sale_order`): «vuelve» mientras lo trae quien lo llevaba y «en_tienda» desde que Caja lo recibe.
 * Es lo último entre «Salió», «No se entregó» y «Pasar a…» de su historia: después de «Pasar a…»
 * sigue su camino otra vez. Null en todo lo demás.
 */
export function backSql(o: string): SQL {
  const a = sql.raw(o)
  return sql`(case when ${a}.state = 'por_salir' then (
    select case when e.detail->>'vuelve' = 'true' then
      case when exists (select 1 from order_event t where t.order_id = ${a}.id
        and t.action = 'en_tienda' and t.seq > e.seq) then 'en_tienda' else 'vuelve' end end
    from order_event e
    where e.order_id = ${a}.id and e.action in ('salio', 'no_entregado', 'reprogramado')
    order by e.seq desc limit 1) end)`
}

/** La gemela de `backSql` con la historia de un pedido (en su orden). */
export function backOf(
  state: OrderState,
  events: { action: string; detail: Record<string, unknown> }[],
): StepFacts["back"] {
  if (state !== "por_salir") return null
  const at = events.findLastIndex(
    (e) => e.action === "salio" || e.action === "no_entregado" || e.action === "reprogramado",
  )
  const last = events[at]
  if (!last || last.action !== "no_entregado" || last.detail.vuelve !== true) return null
  return events.slice(at + 1).some((e) => e.action === "en_tienda") ? "en_tienda" : "vuelve"
}

/**
 * La clave con que gestorIA anota «Preparando» en un pedido (`o`): una vez por día de entrega, o una
 * sola vez si no tiene día.
 */
export function preparedKeySql(o: string): SQL {
  const a = sql.raw(o)
  return sql`('preparando:' || coalesce(${a}.deliver_on::text, 'sin-dia'))`
}

/**
 * Si un pedido (`o`, el alias de `sale_order`) no debe nada, con todo confirmado: el saldo único
 * (`order_balance.paid`), el mismo que dice «Pagado» en el cobro.
 */
export function paidSql(o: string): SQL {
  const a = sql.raw(o)
  return sql`coalesce((select b.paid from order_balance b where b.order_id = ${a}.id), false)`
}

/** Si un pedido (`o`) tiene una captura (o un link que no coincide) que espera a una persona. */
export function waitingSql(o: string): SQL {
  const a = sql.raw(o)
  return sql`exists (
    select 1 from order_payment p where p.order_id = ${a}.id and p.status = 'por_confirmar')`
}

/**
 * Lo que dice el caso de un pedido de cambio o devolución (`o`): «Por recoger» el viaje de una
 * devolución (no lleva nada) mientras no vuelve, y «Recogido» lo que ya volvió y espera su revisión.
 * Null si no es de un caso.
 */
export function returnStageSql(o: string): SQL {
  const a = sql.raw(o)
  // Solo un pedido de cambio o devolución tiene caso: los demás no pagan la consulta.
  return sql`(case when ${a}.exchange_of_id is not null then (select case
      when c.state = 'recibido' and (${a}.state = 'entregado' or c.kind = 'devolucion')
        and ${a}.state <> 'anulado' then 'recogido'
      when c.state = 'aprobado' and c.kind = 'devolucion'
        and ${a}.state in ('por_salir', 'en_camino') then 'por_recoger'
    end
    from return_case c where c.exchange_order_id = ${a}.id) end)`
}

/**
 * La gemela de `returnStageSql` para un pedido con el caso que lo armó: «Recogido» si lo que volvió
 * espera su revisión y el pedido ya se entregó (en un cambio, lo nuevo todavía sale si no); «Por
 * recoger» si es el viaje de una devolución (no lleva nada, solo recoge).
 */
export function returnStageOf(
  kase: { state: string; kind: "cambio" | "devolucion" } | null,
  orderState: OrderState,
): StepFacts["returnStage"] {
  if (
    kase?.state === "recibido" &&
    orderState !== "anulado" &&
    (orderState === "entregado" || kase.kind === "devolucion")
  )
    return "recogido"
  if (
    kase?.state === "aprobado" &&
    kase.kind === "devolucion" &&
    (orderState === "por_salir" || orderState === "en_camino")
  )
    return "por_recoger"
  return null
}

/**
 * El paso de cada pedido (`o`, el alias de `sale_order`) en una consulta: para listas, filtros y
 * conteos. Es la gemela de `stepOf`.
 */
export function stepSql(o: string, today: string): SQL {
  const a = sql.raw(o)
  return sql`coalesce(${returnStageSql(o)}, case
    when ${a}.state <> 'por_salir' then ${a}.state
    when ${backSql(o)} is not null then ${backSql(o)}
    when ${a}.packed_at is not null then 'por_salir'
    when ${missedSql(o)} and ${a}.deliver_on > ${today}::date then 'no_entregado'
    when ${a}.deliver_on is null or ${a}.deliver_on <= ${today}::date then 'preparando'
    when ${paidSql(o)} then 'pagado'
    when ${waitingSql(o)} then 'por_confirmar'
    else 'por_pagar' end)`
}

/* --------------------------------------------------------------- los filtros de la lista */

/**
 * Los filtros que comparten Pedidos y Despachos (decisión 3 del lienzo de Pedidos): el día, el
 * canal, el origen, el repartidor y el cobro, además de la etapa. Cada uno es una expresión sobre
 * `o` (el alias de `sale_order`), así la lista filtra y cuenta con la misma regla.
 */
export const DAY_OPTIONS = ["hoy", "manana", "antes", "despues", "sin"] as const
export type DayOption = (typeof DAY_OPTIONS)[number]

/** El día de la entrega contado desde hoy (el de la tienda): hoy, mañana, ya pasó, más adelante o sin día. */
export function daySql(o: string, today: string): SQL {
  const a = sql.raw(o)
  return sql`(case
    when ${a}.deliver_on is null then 'sin'
    when ${a}.deliver_on = ${today}::date then 'hoy'
    when ${a}.deliver_on = ${addDays(today, 1)}::date then 'manana'
    when ${a}.deliver_on < ${today}::date then 'antes'
    else 'despues' end)`
}

export const ORIGIN_OPTIONS = ["campana", "sofi", "equipo"] as const
export type OriginOption = (typeof ORIGIN_OPTIONS)[number]

/**
 * De dónde vino (solo información, decisión 1: el 1 % no lo mira): una campaña de Argos (lo armó
 * Sofi en la conversación de su encargo: `argos_brief_id`), Sofi o el equipo. El catálogo se suma
 * aquí cuando exista, con su marca en el pedido.
 */
export function originSql(o: string): SQL {
  const a = sql.raw(o)
  return sql`(case
    when ${a}.argos_brief_id is not null then 'campana'
    when ${a}.created_by = ${SOFI_ACTOR} then 'sofi'
    else 'equipo' end)`
}

/** Quién lo lleva, para filtrar: el repartidor, «por agencia» o «sin repartidor». Un recojo, nada. */
export function courierSql(o: string): SQL {
  const a = sql.raw(o)
  return sql`(case
    when ${a}.courier_id is not null then ${a}.courier_id::text
    when ${a}.delivery_type = 'DeliveryModeOwnFleet' then 'sin'
    when ${a}.delivery_type = 'OnSitePickup' then null
    else 'agencia' end)`
}

/**
 * Lo que se busca en Pedidos y en Despachos: el número («0164» o «164»), el nombre o los dígitos del
 * teléfono de la clienta. Sin búsqueda, todo.
 */
export function searchSql(o: string, q: string | undefined): SQL {
  const a = sql.raw(o)
  if (!q) return sql`true`
  const like = `%${q.replace(/[%_\\]/g, "")}%`
  const digits = q.replace(/[^0-9]/g, "") || "-"
  return sql`(lpad(${a}.number::text, 4, '0') like ${like} or ${a}.customer_name ilike ${like}
    or regexp_replace(coalesce(${a}.customer_phone, ''), '[^0-9]', '', 'g') like ${`%${digits}%`})`
}

/**
 * La zona del reparto, como la guardó el pedido al cotizarse (una de las zonas de la tienda, con
 * sus distritos: `entregas.ts`). Por agencia, el recojo o un reparto sin zonas: nada. Despachos
 * filtra y cuenta con ella.
 */
export function zoneSql(o: string): SQL {
  return sql`${sql.raw(o)}.delivery_zone`
}

export const CHARGE_OPTIONS = ["al_recibir", "pagado", "falta"] as const
export type ChargeOption = (typeof CHARGE_OPTIONS)[number]

/**
 * El cobro, del saldo único (`order_balance`): «Pagado» si no debe nada con todo confirmado, «Al
 * recibir» si lo cobra quien lo entrega y, si no, «Falta cobrar». Un anulado, nada.
 */
export function chargeSql(o: string): SQL {
  const a = sql.raw(o)
  return sql`(case
    when ${a}.state = 'anulado' then null
    when ${paidSql(o)} then 'pagado'
    when ${a}.payment_collection = 'al_recibir' then 'al_recibir'
    else 'falta' end)`
}

/**
 * Las etapas de la lista (las pestañas, decisión 11): cada una es un grupo de pasos. «Cambios y
 * devoluciones» son los pedidos que salieron de uno entregado, o que tienen uno.
 */
export const ORDER_VIEWS = {
  abiertos: [
    "por_pagar",
    "por_confirmar",
    "pagado",
    "preparando",
    "por_salir",
    "en_camino",
    "no_entregado",
    "por_recoger",
    "recogido",
    "vuelve",
    "en_tienda",
  ],
  por_cobrar: ["por_pagar", "por_confirmar"],
  por_preparar: ["pagado", "preparando", "por_salir", "no_entregado"],
  en_camino: ["en_camino"],
  entregados: ["entregado"],
  anulados: ["anulado"],
  vueltas: null,
  todos: null,
} as const satisfies Record<string, readonly OrderStep[] | null>
export type OrderView = keyof typeof ORDER_VIEWS

export function viewSql(o: string, view: OrderView, today: string): SQL {
  const a = sql.raw(o)
  if (view === "todos") return sql`true`
  if (view === "vueltas")
    // Una fila por cambio o devolución con la política: la del pedido entregado.
    return sql`exists (select 1 from return_case c where c.order_id = ${a}.id)`
  return sql`${stepSql(o, today)} in (${sql.join(
    ORDER_VIEWS[view].map((step) => sql`${step}`),
    sql`, `,
  )})`
}

/* --------------------------------------------------------- quién y cuándo de cada paso */

/** Quién hizo o hará cada cosa, siempre con su nombre (tablero 5). */
export type StepActor =
  | "sofi"
  | "argos"
  | "pasarela"
  | "repartidor"
  | "persona"
  | "clienta"
  | "gestoria"

export interface StepWho {
  actor: StepActor
  /** «Sofi», «gestorIA», «Rosa Quispe», «Carla», «La pasarela». */
  name: string
}

/** Un paso hecho: quién y cuándo. */
export interface StepDone extends StepWho {
  at: string
}

/** Lo que falta: quién lo moverá, cuándo (en palabras y, si es una hora exacta, la hora) y qué. */
export interface StepNext extends StepWho {
  when: string
  at: string | null
  text: string
  /** El paso del camino que mueve. */
  step: PathStep | null
}

export interface PathItem {
  step: PathStep
  /** Hecho, el de ahora, lo que falta, o lo que no llegó (un anulado). */
  status: "hecho" | "ahora" | "falta" | "no_llego"
  done: StepDone | null
  next: StepNext | null
}

/** Lo que el pedido sabe de sí para decir sus pasos y lo que falta. */
export interface PathInput {
  step: OrderStep
  number: string
  customerName: string
  createdAt: Date
  deliverOn: string | null
  deliveryType: DeliveryType
  deliveryZone: string | null
  slotLabel: string | null
  courierName: string | null
  agency: string | null
  paymentCollection: PaymentCollection
  /** Al recibir con adelanto: lo que paga antes con su link (0: nada). */
  advanceCents?: number
  heldUntil: Date | null
  linkUrl: string | null
  linkExpiresAt: Date | null
  /** Lo que falta cobrar, lo que espera a una persona, lo cobrado y si no debe nada (`order_balance`). */
  dueCents: number
  pendingCents: number
  confirmedCents: number
  paid: boolean
  currency: string
  /** Hubo una captura (o un link que no coincidió): el paso «Pago por confirmar» aplica. */
  hadReceipt: boolean
  /** Algún pago, de lo que sea. */
  anyPayment: boolean
  events: {
    action: string
    detail: Record<string, unknown>
    createdAt: Date
    actorUserId: string | null
    actorName: string | null
  }[]
  today: string
  timeZone: string
  now: Date
  /** El feriado de la tienda en su día, si cae en uno: ese día gestorIA no lo prepara. */
  holiday?: string | null
}

/** La hora de la tienda a la que gestorIA pasa a «Preparando» lo que sale ese día. */
export const PREPARE_HOUR = 8
/** Cuánto antes de que venza el link lo recuerda Sofi (decisión 34). */
export const REMIND_BEFORE_MS = 3 * 3_600_000
/** Un link recién creado no se recuerda: la clienta lo acaba de recibir. */
export const FRESH_LINK_MS = 3_600_000

/** El primer nombre, para los textos: «Carla» de «Carla Mendoza». */
export const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name
const upper = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** «Mañana a las 8 a. m.», «El viernes 28 a las 8 a. m.»: cuándo pasa a «Preparando». */
export function prepareAt(timeZone: string, day: string): Date {
  return new Date(startOfDay(timeZone, day).getTime() + PREPARE_HOUR * 3_600_000)
}

/** Quién hizo un paso de la historia, con su nombre (también cada línea del seguimiento). */
export function whoOf(
  event: PathInput["events"][number],
  input: Pick<PathInput, "customerName">,
): StepWho {
  if (event.actorUserId === null) return { actor: "pasarela", name: "La pasarela" }
  if (event.actorUserId === GESTORIA_ACTOR) return { actor: "gestoria", name: "gestorIA" }
  if (event.actorUserId === ARGOS_ACTOR) return { actor: "argos", name: "Argos" }
  if (event.actorUserId === SOFI_ACTOR)
    // La captura la manda la clienta; Sofi solo la anota.
    return event.action === "comprobante"
      ? { actor: "clienta", name: firstName(input.customerName) }
      : { actor: "sofi", name: "Sofi" }
  return { actor: "persona", name: event.actorName ?? "Alguien del equipo" }
}

/** Lo que completa cada paso en la historia. */
function completes(step: PathStep, event: PathInput["events"][number]): boolean {
  switch (step) {
    case "por_pagar":
      return event.action === "creado"
    case "por_confirmar":
      return (
        event.action === "comprobante" ||
        (event.action === "pago_link" && typeof event.detail.porRevisar === "string")
      )
    case "pagado":
      // Una confirmación que dejó algo por cobrar (`falta`) no lo deja pagado: lo completa la que
      // cubre lo que faltaba.
      return (
        (event.action === "pago_confirmado" && event.detail.falta === undefined) ||
        (event.action === "pago_link" && typeof event.detail.porRevisar !== "string")
      )
    case "preparando":
      return event.action === "preparando"
    case "por_salir":
      return event.action === "empacado"
    case "en_camino":
      return event.action === "salio"
    case "entregado":
      return event.action === "entregado"
  }
}

/** El paso del camino que completó una línea de la historia, si completó alguno («Pagado»). */
export function stepOfEvent(event: PathInput["events"][number]): PathStep | null {
  return PATH.find((step) => completes(step, event)) ?? null
}

/**
 * Los pasos que aplican a este pedido (como `caminoDe` del prototipo): sin «Pago por confirmar» si
 * no hubo captura, sin «Pagado» ni «Pago por confirmar» en uno que se paga al recibir sin pagos, y
 * sin «En camino» en un recojo en la tienda (no sale).
 */
export function pathStepsOf(input: PathInput): PathStep[] {
  return PATH.filter((step) => {
    if (step === "por_confirmar")
      return input.hadReceipt || input.paymentCollection === "comprobante"
    if (step === "pagado") return !(input.paymentCollection === "al_recibir" && !input.anyPayment)
    if (step === "en_camino") return input.deliveryType !== "OnSitePickup"
    return true
  })
}

/** El paso del camino en que está: una salida se ve en el paso al que volvió. */
function placeOf(input: PathInput, path: PathStep[]): number {
  if (input.step === "anulado") return -1
  // El recojo de una devolución no sigue el camino de una entrega: se ve en su caso (`return-cases.ts`).
  if (input.step === "por_recoger") return path.indexOf("preparando")
  if (input.step === "recogido") return path.length - 1
  // Lo que no quiso recibir o no pagó salió y volvió: se ve en «En camino», hasta donde llegó (como
  // el prototipo); lo que vuelve a la tienda lo dice su etapa.
  if ((input.step === "vuelve" || input.step === "en_tienda") && path.includes("en_camino"))
    return path.indexOf("en_camino")
  let step: PathStep =
    input.step === "no_entregado" || input.step === "vuelve" || input.step === "en_tienda"
      ? input.paid && path.includes("pagado")
        ? "pagado"
        : "por_pagar"
      : input.step
  // Con una parte ya confirmada, lo que falta es el resto: «Pagado» es lo de ahora.
  if (step === "por_pagar" && input.confirmedCents > 0 && path.includes("pagado")) step = "pagado"
  const at = path.indexOf(step)
  // Un paso que no aplica a este pedido (un recojo que de algún modo salió) cae en el siguiente.
  return at >= 0 ? at : path.findIndex((s) => PATH.indexOf(s) > PATH.indexOf(step))
}

/**
 * Lo que falta, en orden: quién lo va a mover y cuándo (`loQueFalta` del prototipo), sin lo que no
 * aplica. Casi todo lo hace gestorIA o Sofi; a una persona le quedan confirmar una captura y
 * empacar. Un anulado o un entregado no tienen nada por hacer.
 */
export function missingOf(input: PathInput): StepNext[] {
  const { step } = input
  // Lo que falta de un recojo lo dice su caso (`return-cases.ts`).
  if (step === "anulado" || step === "entregado" || step === "por_recoger" || step === "recogido")
    return []
  const n = firstName(input.customerName)
  // No lo quiso o no pagó: vuelve con quien lo llevaba; en la tienda, una persona decide con ella.
  if (step === "vuelve" || step === "en_tienda")
    return [
      ...(step === "vuelve"
        ? [
            {
              actor: "repartidor" as const,
              name: input.courierName ?? "Quien lo llevaba",
              at: null,
              when: "Al volver",
              text: "Lo trae de vuelta y lo entrega en Caja con su plata: ahí queda «De vuelta en la tienda».",
              step: null,
            },
          ]
        : []),
      {
        actor: "persona",
        name: "Una persona",
        at: null,
        when: `Cuando ${n} diga`,
        text: `Si ${n} lo quiere otro día, «Pasar a…» con su día; si no, se anula.`,
        step: null,
      },
    ]
  const out: StepNext[] = []
  const path = pathStepsOf(input)
  const at = placeOf(input, path)
  const before = (s: PathStep) => path.includes(s) && at < path.indexOf(s)
  const money = (cents: number) => formatMoney(cents, input.currency)
  const moto = input.deliveryType === "DeliveryModeOwnFleet"
  const pickup = input.deliveryType === "OnSitePickup"
  const rider = input.courierName
  const slot = input.slotLabel ? `, ${input.slotLabel}` : ""
  const where = input.deliveryZone ? ` (${input.deliveryZone}${slot})` : ""
  const today = input.deliverOn === input.today
  const day = input.deliverOn
  const words = (at: Date) => upper(momentWords(input.timeZone, at, input.now))
  // Ya pagó una parte y lo que falta no se cobra al recibir: quien mueve «Pagado» es la clienta con
  // el resto (en su link, o con otra captura que una persona confirma).
  const rest =
    !input.paid &&
    input.confirmedCents > 0 &&
    input.dueCents > 0 &&
    input.paymentCollection !== "al_recibir"

  // Al recibir con adelanto, espera ese pago como cualquier pedido por pagar.
  const advance = input.paymentCollection === "al_recibir" ? (input.advanceCents ?? 0) : 0
  if (rest && step !== "por_confirmar") {
    const asked = input.events.findLast((e) => e.action === "cobro_resto")
    const by = typeof asked?.detail.medio === "string" ? asked.detail.medio : null
    const due = money(input.dueCents)
    const until = input.linkUrl ? input.linkExpiresAt : null
    out.push({
      actor: input.linkUrl ? "pasarela" : "clienta",
      name: input.linkUrl ? `${n} y la pasarela` : n,
      at: until?.toISOString() ?? null,
      when: until ? `Hasta ${momentWords(input.timeZone, until, input.now)}` : "Cuando pague",
      text: input.linkUrl
        ? `${n} paga los ${due} que faltan en su link y la pasarela lo confirma sola.`
        : `${asked ? `Sofi se los pidió${by ? ` por ${by}` : ""}: ` : ""}${n} paga los ${due} que faltan y manda su captura; una persona la confirma.`,
      step: "pagado",
    })
  }
  if (step === "por_pagar" && (input.paymentCollection !== "al_recibir" || advance > 0) && !rest) {
    const until = input.linkUrl ? input.linkExpiresAt : input.heldUntil
    // Cuándo lo recuerda de verdad (`remindLinksIn`): 3 horas antes de que venza, y no antes de
    // una hora de haberlo recibido. Si eso ya no cabe antes de que venza, no lo recuerda. Cada link
    // se recuerda una vez: uno nuevo, otra vez.
    const linked = input.events.findLast((e) => e.action === "link")?.createdAt ?? input.createdAt
    const reminded = input.events.some(
      (e) => e.action === "aviso" && e.detail.tipo === "recordatorio" && e.createdAt >= linked,
    )
    const remindAt =
      input.linkExpiresAt &&
      new Date(
        Math.max(
          input.linkExpiresAt.getTime() - REMIND_BEFORE_MS,
          linked.getTime() + FRESH_LINK_MS,
        ),
      )
    if (
      input.linkUrl &&
      input.linkExpiresAt &&
      remindAt &&
      remindAt < input.linkExpiresAt &&
      !reminded
    )
      out.push({
        actor: "sofi",
        name: "Sofi",
        at: remindAt.toISOString(),
        when: words(remindAt),
        text: "Le recuerda el link una sola vez, 3 horas antes de que venza.",
        step: null,
      })
    out.push({
      actor: input.linkUrl ? "pasarela" : "clienta",
      name: input.linkUrl ? `${n} y la pasarela` : n,
      at: until?.toISOString() ?? null,
      when: until ? `Hasta ${momentWords(input.timeZone, until, input.now)}` : "Cuando pague",
      text: `${
        advance > 0
          ? input.linkUrl
            ? `${n} adelanta ${money(advance)} en su link y la pasarela lo confirma sola; el resto, en la puerta.`
            : `${n} adelanta ${money(advance)} y manda su captura; el resto, en la puerta.`
          : input.linkUrl
            ? `${n} paga en su link y la pasarela lo confirma sola.`
            : `${n} paga y manda su captura.`
      }${(input.linkUrl ? until : input.heldUntil) ? " Si no paga, se libera el producto y se anula solo." : ""}`,
      step: input.linkUrl ? "pagado" : "por_confirmar",
    })
  }
  if (step === "por_confirmar")
    out.push({
      actor: "persona",
      name: "Una persona",
      at: null,
      when: "Ahora",
      text: "Mira su app de Yape o Plin y confirma lo que llegó. Si falta algo, Sofi le cobra el resto.",
      step: "pagado",
    })
  if (before("preparando") && day && input.holiday && day >= input.today)
    // Ese día la tienda no reparte (`prepareDueIn` no lo prepara): lo pasa una persona.
    out.push({
      actor: "persona",
      name: "Una persona",
      at: null,
      when: "Antes de ese día",
      text: `Quedó en un feriado (${input.holiday}): pásalo a otro día.`,
      step: "preparando",
    })
  else if (before("preparando")) {
    const when =
      !day || today
        ? input.dueCents > 0 && input.paymentCollection !== "al_recibir"
          ? "Al confirmar el pago"
          : "Hoy"
        : words(prepareAt(input.timeZone, day))
    out.push({
      actor: "gestoria",
      name: "gestorIA",
      at: day && !today ? prepareAt(input.timeZone, day).toISOString() : null,
      when,
      text: !moto
        ? "Pasa a Preparando."
        : rider
          ? `Pasa a Preparando. Ya tiene a ${rider}${where}.`
          : `Pasa a Preparando y asigna al repartidor de siempre${input.deliveryZone ? ` de ${input.deliveryZone}` : ""}${slot}.`,
      step: "preparando",
    })
  }
  if (before("por_salir"))
    out.push({
      actor: "persona",
      name: "Una persona",
      at: null,
      when: `${!day || day <= input.today ? "Hoy" : upper(dayWords(day, input.today))}, antes de la franja`,
      text: pickup
        ? `Lo empaca y lo deja listo para que ${n} lo recoja.`
        : !moto
          ? `Lo empaca y lo deja listo para ${input.agency ?? "la agencia"}.`
          : rider
            ? `Lo empaca: «Empacar» abre lo que va en el paquete y ahí confirma «Listo: se lo di a ${rider}».`
            : "Lo empaca y confirma «Listo» cuando se lo da al repartidor.",
      step: "por_salir",
    })
  if (before("en_camino"))
    out.push(
      moto
        ? {
            actor: "repartidor",
            name: rider ?? "El repartidor",
            at: null,
            when: "Al salir",
            text: `Marca «Salió» y queda el aviso para ${n} con la franja y quién lo lleva.`,
            step: "en_camino",
          }
        : {
            actor: "persona",
            name: "Una persona",
            at: null,
            when: "Al dejarlo en la agencia",
            text: `Anota el número de ${input.agency ?? "la agencia"} y queda el aviso para ${n}.`,
            step: "en_camino",
          },
    )
  if (before("entregado") || step === "en_camino") {
    // Se cobra en la puerta lo que falta de un pedido al recibir; si es de otro cobro y todavía
    // falta, también se puede cobrar ahí. Sin pago confirmado no se entrega.
    const charge = input.dueCents > 0 && input.paymentCollection === "al_recibir"
    out.push(
      pickup
        ? {
            actor: "clienta",
            name: n,
            at: null,
            when: "Al recogerlo en la tienda",
            text: charge
              ? `Paga ${money(input.dueCents)} al recogerlo y una persona marca «Entregado».`
              : "Lo recoge y una persona marca «Entregado».",
            step: "entregado",
          }
        : !moto
          ? {
              actor: "clienta",
              name: n,
              at: null,
              when: "Al recogerlo",
              text: "Lo recoge en la agencia y se marca «Entregado».",
              step: "entregado",
            }
          : {
              actor: "repartidor",
              name: rider ?? "El repartidor",
              at: null,
              when: input.slotLabel ? `En la puerta, ${input.slotLabel}` : "En la puerta",
              text: charge
                ? `Cobra ${money(input.dueCents)} y marca «Entregado». Sin pago confirmado no se entrega.`
                : input.dueCents > 0
                  ? `Si todavía falta, cobra ${money(input.dueCents)} y marca «Entregado». Sin pago confirmado no se entrega.`
                  : "Marca «Entregado».",
              step: "entregado",
            },
    )
  }
  return out
}

/**
 * Los pasos del camino de un pedido, a lo ancho: el hecho, con quién y a qué hora (de su historia);
 * el que falta, con quién lo va a mover y cuándo (`missingOf`). Lo de un anulado que nunca pasó,
 * «no llegó».
 */
export function pathOf(input: PathInput): { steps: PathItem[]; missing: StepNext[] } {
  const path = pathStepsOf(input)
  const at = placeOf(input, path)
  const missing = missingOf(input)
  const cancelled = input.step === "anulado"
  const delivered = input.step === "entregado" || input.step === "recogido"
  const steps = path.map((step, i): PathItem => {
    const event = input.events.findLast((e) => completes(step, e))
    const done = event ? { ...whoOf(event, input), at: event.createdAt.toISOString() } : null
    // Mientras falte cobrar, «Pagado» no queda hecho (dinero): queda «ahora» o «falta», con quién
    // lo mueve. En uno al recibir lo mueve quien lo entrega, al cobrar en la puerta.
    const owed = step === "pagado" && !input.paid && !delivered && !cancelled
    const next =
      missing.find((m) => m.step === step) ??
      (owed && input.paymentCollection === "al_recibir"
        ? (missing.find((m) => m.step === "entregado") ?? null)
        : null)
    if (cancelled) return { step, status: done ? "hecho" : "no_llego", done, next: null }
    if (owed) return { step, status: i === at ? "ahora" : "falta", done: null, next }
    if (i < at || (delivered && i === at)) return { step, status: "hecho", done, next: null }
    if (i === at) return { step, status: "ahora", done, next }
    return { step, status: "falta", done: null, next }
  })
  return { steps, missing }
}
