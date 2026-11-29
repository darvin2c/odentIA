import {
  ARGOS_ACTIONS,
  type ArgosAction,
  type ArgosActionMode,
  type ArgosOffer,
  type CustomerFactSource,
} from "@gestoria/db"
import { type Computed, daysBetween, SENSITIVITY_TEXT } from "../customer-metrics.js"
import { birthdayText, type ConsentView, type ProfileChannel } from "../customer-profile.js"
import { formatMoney } from "../money.js"
import { floorUnitCents } from "../pricing.js"
import { addDays, dayIn, startOfDay, weekdayOf } from "../time.js"
import { campaignTitle } from "./assignment.js"
import { messageCostMicros } from "./campaigns-money.js"

/**
 * Las campañas de Argos (lienzo «Clientas bien perfiladas y Argos que hace el marketing solo»,
 * decisiones 5 a 13): el plan de hoy como una FUNCIÓN PURA, sin base, sin red y sin modelo. Con las
 * clientas, el catálogo, las reglas de la tienda, lo ya escrito y el día y la hora de la tienda,
 * dice para cada una de las nueve campañas a quiénes les toca (con su motivo, su oferta, su plazo, lo
 * que Sofi no debe hacer, su texto fijo, su plantilla y su costo) y quiénes quedan fuera y por qué.
 * La vuelta (`campaigns-loop.ts`) solo carga los datos, guarda los encargos y escribe.
 *
 * - Cada clienta entra en la primera campaña que le toca, en el orden de `ARGOS_ACTIONS`, dentro
 *   del tope por clienta (por semana y por mes, en todo Argos). El carrito es un aviso de su pedido,
 *   no una promoción: no cuenta en el tope ni lo frena, no pide su permiso de promociones (sí su
 *   baja) y se estima con la tarifa de utilidad.
 * - Nunca a quien no aceptó promociones o pidió la baja, a quien solo escribió por Instagram o
 *   Messenger (Meta no deja escribir primero), a las perdidas, a quien espera a una persona (un
 *   reclamo abierto) o tiene un pedido en camino.
 * - El mismo producto o la misma promoción no se le ofrece en otra campaña dentro de 14 días.
 * - «Pausar» no la planea; «Pedirme permiso» la deja esperando el sí. El sí del permiso no se salta
 *   el presupuesto: lo que cobra Meta y lo pasa espera otro sí; lo gratis (ella escribió en las
 *   últimas 24 horas) sale igual. Sin tarifa conocida, el costo no se sabe y nunca sale sin el sí
 *   del presupuesto.
 * - Lo que se ofrece sale del precio de hoy y del mínimo de la tienda (`pricing.ts`): nunca más
 *   bajo. Ningún texto para ella nombra a Argos: el mensaje es de Sofi.
 */

const HOUR_MS = 3_600_000
const DAY_MS = 24 * HOUR_MS

/** El carrito sin pagar: desde las 3 horas de anotado, hasta las 24. */
export const CART_FROM_MS = 3 * HOUR_MS
export const CART_UNTIL_MS = DAY_MS
/** «Lo que combina»: de 2 a 7 días después de entregado. */
export const MATCH_FROM_DAYS = 2
export const MATCH_UNTIL_DAYS = 7
/** La recompra: desde 10 días antes de que se acabe hasta 15 después. */
export const REFILL_BEFORE_DAYS = 10
export const REFILL_AFTER_DAYS = 15
/** Lo nuevo: lo que entró al catálogo en los últimos 7 días. */
export const NEW_DAYS = 7
/** La liquidación: la promoción empezó hace 3 días o menos. */
export const SALE_STARTED_DAYS = 3
/** El mismo producto o la misma promoción no se le ofrece otra vez en 14 días. */
export const REOFFER_DAYS = 14
/** Un plazo nunca es de menos de dos días: si la semana se acaba antes, vale hasta la otra. */
const MIN_DEADLINE_MS = 2 * DAY_MS

/* ------------------------------------------------------------------ lo que entra */

export interface CampaignItem {
  productId: string
  productName: string
  category: string | null
  /** La medida de la tienda (talla, tono) de lo que llevó, si el producto la tiene. */
  measure: string | null
  color: string | null
  variantId: string
}

/** Una compra de ella, la más reciente primero. */
export interface CampaignPurchase {
  orderId: string
  /** El día de la compra en la tienda. */
  day: string
  /** Cuándo se entregó; null si todavía no. */
  deliveredAt: Date | null
  items: CampaignItem[]
}

/** Su carrito sin pagar: un pedido por pagar que armó Sofi, con su precio vigente. */
export interface CampaignCart {
  orderId: string
  number: string
  createdAt: Date
  priceExpiresAt: Date | null
  totalCents: number
  /** «Zapatilla urbana · negra 39». */
  items: string
}

export interface CampaignCustomer {
  /** La ficha que se ve (la raíz de su familia). */
  id: string
  name: string
  computed: Computed
  /** Su medida de hoy: la de su perfil o la que más compra. */
  measure: string | null
  /** El último permiso de ella (`lastConsentIn`): sin nada, «sin_preguntar». */
  consent: ConsentView
  /** Por dónde escribió (sin «Probar a Sofi»). */
  channels: ProfileChannel[]
  /** Su conversación de WhatsApp más reciente donde quien escribe es ella. */
  whatsapp: { conversationId: string; lastCustomerAt: Date | null } | null
  /** Una conversación suya espera a una persona: un reclamo abierto. */
  waitingPerson: boolean
  /** Tiene un pedido en camino. */
  onTheWay: boolean
  /**
   * La forma de entrega de su último pedido deja ceder su envío entero del margen (su rebaja máxima
   * llega a lo que cuesta, `pricing.ts`): solo así el cumpleaños promete envío gratis.
   */
  freeDeliveryOk: boolean
  /** Su cumpleaños («--MM-DD») y de dónde salió. */
  birthday: { raw: string; source: CustomerFactSource } | null
  purchases: CampaignPurchase[]
  cart: CampaignCart | null
}

export interface CampaignVariant {
  id: string
  optionValues: string[]
  stock: number
  /** El precio de lista, el de hoy sin negociar (con su promoción) y el más bajo (`pricing.ts`). */
  listCents: number
  autoCents: number
  floorCents: number
  minPriceCents: number | null
  /** El precio sin negociar de mañana, con las promociones de mañana (el adelanto VIP). */
  tomorrowCents: number
}

export interface CampaignPromotion {
  id: string
  name: string
  percentOff: number
  startsOn: string
  endsOn: string
}

export interface CampaignProduct {
  id: string
  name: string
  category: string | null
  createdAt: Date
  lastsDays: number | null
  /** La posición de la medida de la tienda en sus opciones; null si no la tiene. */
  measureIndex: number | null
  variants: CampaignVariant[]
  /** Los productos que combinan con este (`product_link` «combina»). */
  matches: string[]
  promotions: CampaignPromotion[]
}

export interface CampaignRules {
  modes: Record<ArgosAction, ArgosActionMode>
  weekCap: number
  monthCap: number
  /** El presupuesto del mes y lo ya usado, en millonésimas de la moneda. */
  budgetMicros: number
  usedMicros: number
  fromHour: number
  untilHour: number
  /** 1 = lunes … 7 = domingo. */
  days: number[]
}

/** Un encargo que ya existe y sigue abierto (planeado o esperando el sí). */
export interface HeldBrief {
  state: "planned" | "waiting_permission" | "waiting_budget"
  /** Una persona le dio el sí (a lo que fuera): ya no espera el permiso que pidió la tienda. */
  permitted: boolean
  /**
   * Ese sí fue el del presupuesto (esperaba por el presupuesto cuando lo dio): sale aunque lo pase
   * o aunque su costo no se sepa. El del permiso solo no se salta el presupuesto.
   */
  budgetOk: boolean
}

/** Lo que ya se le ofreció a una clienta en los últimos 14 días: no se repite en otra campaña. */
export interface RecentOffers {
  products: Set<string>
  promotions: Set<string>
}

export interface CampaignHistory {
  /** Lo ya escrito esta semana a cada clienta: sus campañas, en orden. */
  weekWritten: Map<string, ArgosAction[]>
  /** Cuántos se le escribieron este mes. */
  monthWritten: Map<string, number>
  /** Lo que ya se escribió alguna vez (clave de `briefKey`): no se repite. */
  written: Set<string>
  /** Lo que una persona quitó: no vuelve. */
  removed: Set<string>
  /** Lo planeado o esperando, por su clave. */
  held: Map<string, HeldBrief>
  /** Lo que se le ofreció en lo escrito de los últimos 14 días, por clienta. */
  offered: Map<string, RecentOffers>
}

export interface PlanInput {
  now: Date
  timeZone: string
  /** El día de hoy en la tienda. */
  today: string
  currency: string
  storeName: string
  /** Cómo llama la tienda a su medida: «Talla», «Tono». */
  measureLabel: string
  customers: CampaignCustomer[]
  products: CampaignProduct[]
  rules: CampaignRules
  history: CampaignHistory
  /** La tarifa de marketing de Meta de hoy para el país y la moneda de la tienda; null sin tarifa. */
  rateMicros: number | null
  /** La de utilidad (el carrito, un aviso de su pedido); null sin tarifa. */
  utilityRateMicros: number | null
}

/* ----------------------------------------------------------------- lo que sale */

/** Sale sola; espera el sí que pidió la tienda; espera el sí por el presupuesto; en pausa. */
export type PlanState = "send" | "waiting_permission" | "waiting_budget" | "paused"

export interface PlanRecipient {
  key: string
  customerId: string
  name: string
  conversationId: string
  action: ArgosAction
  ref: string
  /** Por qué salió, con su dato. */
  reason: string
  offer: ArgosOffer
  deadlineAt: Date
  dont: string[]
  /** El primer mensaje, como de Sofi. */
  text: string
  /** La plantilla de Meta si sale pasadas 24 horas de su último mensaje; null si no hace falta. */
  template: string | null
  /** Lo que cobraría Meta (0 dentro de las 24 horas); null si no se sabe. */
  costMicros: number | null
  state: PlanState
  /** El día en que se escribe (el cumpleaños, ese día). */
  writeOn: string
  /** Su ticket promedio: para la venta estimada. */
  avgCents: number
}

export interface PlanOut {
  customerId: string
  name: string
  why: string
}

export interface PlanCampaign {
  action: ArgosAction
  title: string
  /** A quién va, en palabras de la pantalla. */
  who: string
  mode: ArgosActionMode
  to: PlanRecipient[]
  out: PlanOut[]
}

export interface CampaignPlan {
  /** El lunes de la semana en la tienda. */
  weekOf: string
  /** Si ahora está dentro del horario de la tienda para escribir. */
  inHours: boolean
  campaigns: PlanCampaign[]
  /** Lo del mes: el presupuesto, lo usado y lo que suma lo que sale en este plan. */
  budget: { totalMicros: number; usedMicros: number; plannedMicros: number }
}

/* ------------------------------------------------------------------ utilidades */

const fold = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim()

const plain = (text: string) => text.replace(/[  ]/g, " ")
const lower = (text: string) => text.toLowerCase()
const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`
const firstName = (name: string) => name.trim().split(/\s+/)[0] ?? name

/** La clave de un encargo: una vez por clienta, campaña y referencia (como el índice de la base). */
export const briefKey = (customerId: string, action: ArgosAction, ref: string) =>
  `${customerId}|${action}|${ref}`

/** El lunes de la semana de `day` (ISO 8601). */
export const mondayOf = (day: string) => addDays(day, -weekdayOf(day))

/** Si en ese momento la tienda deja escribir: su día y su hora. */
export function inStoreHours(rules: CampaignRules, timeZone: string, now: Date): boolean {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    hour: "2-digit",
    weekday: "short",
  }).formatToParts(now)
  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0")
  const weekday = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].indexOf(
    parts.find((p) => p.type === "weekday")?.value ?? "",
  )
  return rules.days.includes(weekday + 1) && hour >= rules.fromHour && hour < rules.untilHour
}

const storeWorks = (rules: CampaignRules, day: string) => rules.days.includes(weekdayOf(day) + 1)

/* -------------------------------------------------------------- las campañas */

export const CAMPAIGN_WHO: Record<ArgosAction, string> = {
  cart: "Dejó su carrito sin pagar hace más de 3 horas y menos de 24",
  pairs_with: "Recibió su pedido hace 2 a 7 días y hay algo que combina",
  repurchase: "Lo que compró dura unos días y ya se le acaba",
  birthday: "Cumple esta semana",
  vip: "VIP: la promoción un día antes",
  win_back: "En riesgo: ya pasó su ritmo de compra, y llegó algo en su medida",
  wake_up: "Dormidas: más de 90 días sin comprar, y llegó algo en su medida",
  new: "Compra esa categoría y llegó algo nuevo en su medida",
  clearance: "Pide rebaja o compra en liquidación, y empezó una promoción",
}

/**
 * La plantilla de marketing de Meta de cada campaña (una aprobada por campaña, con su nombre y su
 * medida como variables). Solo hace falta pasadas 24 horas de su último mensaje.
 */
export const CAMPAIGN_TEMPLATES: Record<ArgosAction, string> = {
  cart: "sofi_carrito",
  pairs_with: "sofi_combina",
  repurchase: "sofi_recompra",
  birthday: "sofi_cumpleanos",
  vip: "sofi_vip",
  win_back: "sofi_recuperar",
  wake_up: "sofi_despertar",
  new: "sofi_nuevo",
  clearance: "sofi_liquidacion",
}

/** Lo que Sofi no hace en ninguna campaña. */
export const ALWAYS_DONT = [
  "No escribir de nuevo si no responde: la campaña cierra sola.",
  "Si pide que no le escriban, anotar la baja y no ofrecer nada más.",
]

/* ------------------------------------------------------------ lo que no entra */

/**
 * Por qué no se le escribe a esta clienta en esta campaña: vacío si se puede. En este orden: su
 * permiso, el canal, perdida, un reclamo abierto y un pedido en camino. El carrito es un aviso de su
 * pedido: no pide el permiso de promociones, pero respeta su baja.
 */
export function campaignConsentReason(consent: ConsentView, action?: ArgosAction) {
  if (consent === "unsubscribed") return "Pidió que no le escriban"
  if (consent !== "yes" && action !== "cart") return "No aceptó promociones todavía"
  return ""
}
export function blockOf(c: CampaignCustomer, action?: ArgosAction): string {
  const reason = campaignConsentReason(c.consent, action)
  if (reason) return reason
  if (!c.whatsapp) {
    if (c.channels.includes("instagram"))
      return "Solo escribió por Instagram: ahí no se le puede escribir primero"
    if (c.channels.includes("messenger"))
      return "Solo escribió por Messenger: ahí no se le puede escribir primero"
    return "No tiene un chat de WhatsApp con la tienda"
  }
  if (c.computed.segment === "lost")
    return "Más de un año sin comprar: escribirle arriesga tu número en Meta"
  if (c.waitingPerson) return "Tiene un reclamo abierto: espera a una persona"
  if (c.onTheWay) return "Tiene un pedido en camino"
  return ""
}

/* --------------------------------------------------------- el catálogo para ella */

/** La variante con stock en su medida (o con stock, si el producto no tiene medida). */
function inHerMeasure(p: CampaignProduct, measure: string | null): CampaignVariant | null {
  const withStock = p.variants.filter((v) => v.stock > 0)
  if (p.measureIndex === null) return withStock[0] ?? null
  if (!measure) return null
  const wanted = fold(measure)
  return (
    withStock
      .filter((v) => fold(v.optionValues[p.measureIndex!] ?? "") === wanted)
      .sort((a, b) => b.stock - a.stock)[0] ?? null
  )
}

const isNew = (p: CampaignProduct, input: PlanInput) =>
  input.now.getTime() - p.createdAt.getTime() <= NEW_DAYS * DAY_MS

/** Lo nuevo en su medida, primero de lo que más compra. */
function newForHer(
  c: CampaignCustomer,
  input: PlanInput,
  onlyCategory?: string,
): { product: CampaignProduct; variant: CampaignVariant } | null {
  const ranking = new Map(c.computed.categories.map(([cat], i) => [fold(cat), i]))
  const rank = (p: CampaignProduct) => ranking.get(fold(p.category ?? "")) ?? 999
  const candidates = input.products
    .filter((p) => isNew(p, input))
    .filter((p) => !onlyCategory || fold(p.category ?? "") === fold(onlyCategory))
    .sort((a, b) => rank(a) - rank(b) || b.createdAt.getTime() - a.createdAt.getTime())
  for (const product of candidates) {
    const variant = inHerMeasure(product, c.measure)
    if (variant) return { product, variant }
  }
  return null
}

/* --------------------------------------------------------- el plazo de cada una */

/** El fin de la semana de la tienda (el lunes siguiente a las 00:00), o el de la otra si queda poco. */
function weekDeadline(input: PlanInput): Date {
  const next = startOfDay(input.timeZone, addDays(mondayOf(input.today), 7))
  if (next.getTime() - input.now.getTime() >= MIN_DEADLINE_MS) return next
  return startOfDay(input.timeZone, addDays(mondayOf(input.today), 14))
}

const endOfDay = (input: PlanInput, day: string) => startOfDay(input.timeZone, addDays(day, 1))

/* ---------------------------------------------------------- lo que le toca */

interface Entry {
  ref: string
  reason: string
  offer: ArgosOffer
  deadlineAt: Date
  dont: string[]
  text: string
  writeOn: string
}

interface Words {
  input: PlanInput
  money: (cents: number) => string
  /** «en talla 37». */
  sized: (measure: string | null) => string
}

function variantName(p: CampaignProduct, v: CampaignVariant): string {
  return v.optionValues.length ? `${p.name} ${v.optionValues.join(" ")}` : p.name
}

function variantColor(p: CampaignProduct, v: CampaignVariant): string {
  // El color es lo que no es la medida: «Sandalia blanca», sin la talla.
  const values = v.optionValues.filter((_, i) => i !== p.measureIndex)
  return values.length ? `${p.name} ${values.join(" ")}` : p.name
}

/** Lo nuevo como se ofrece: a su precio de hoy, y una sola rebaja hasta el mínimo si duda. */
function newOffer(
  w: Words,
  p: CampaignProduct,
  v: CampaignVariant,
  measure: string | null,
  rebate: "si_duda" | "si_la_pide",
): Pick<Entry, "offer" | "dont"> {
  const floor = floorUnitCents(v.autoCents, v.minPriceCents)
  const name = `${variantColor(p, v)}${p.measureIndex !== null ? ` ${w.sized(measure)}` : ""}`
  const canRebate = floor < v.autoCents
  const text = canRebate
    ? rebate === "si_duda"
      ? `${name} a ${w.money(v.autoCents)}. Si duda, una sola rebaja hasta ${w.money(floor)}, pagando ese día.`
      : `${name} a ${w.money(v.autoCents)}. Rebaja solo si la pide, hasta ${w.money(floor)}.`
    : `${name} a ${w.money(v.autoCents)}. Este producto no se negocia.`
  return {
    offer: {
      text,
      productId: p.id,
      variantId: v.id,
      priceCents: v.autoCents,
      floorCents: floor,
    },
    dont: canRebate
      ? [
          `No bajar de ${w.money(floor)}: es el mínimo que dejó la tienda.`,
          "Una sola oferta: no mejorarla si insiste.",
        ]
      : ["Sin rebaja: no se negocia."],
  }
}

function entryOf(
  action: ArgosAction,
  c: CampaignCustomer,
  w: Words,
  byId: Map<string, CampaignProduct>,
): Entry | null {
  const { input, money, sized } = w
  const name = firstName(c.name)
  const week = weekDeadline(input)
  const k = c.computed
  const topCategory = k.categories[0]?.[0] ?? null
  switch (action) {
    case "cart": {
      const cart = c.cart
      if (!cart) return null
      const age = input.now.getTime() - cart.createdAt.getTime()
      if (age < CART_FROM_MS || age >= CART_UNTIL_MS) return null
      const expires = cart.priceExpiresAt ?? new Date(cart.createdAt.getTime() + CART_UNTIL_MS)
      if (expires.getTime() <= input.now.getTime()) return null
      const hours = Math.floor(age / HOUR_MS)
      return {
        ref: cart.orderId,
        reason: `dejó en su carrito ${lower(cart.items)} hace ${plural(hours, "hora", "horas")}`,
        offer: {
          text: `El mismo carrito (pedido ${cart.number}), al precio guardado: ${money(cart.totalCents)}. Sin rebaja nueva.`,
          priceCents: cart.totalCents,
          floorCents: cart.totalCents,
        },
        deadlineAt: expires,
        dont: ["No sumar productos que no pidió.", "Sin rebaja nueva: es el precio guardado."],
        text: `Hola, ${name}. Tu carrito sigue aquí: ${lower(cart.items)}, ${money(cart.totalCents)}. ¿Te ayudo a terminar?`,
        writeOn: input.today,
      }
    }
    case "pairs_with": {
      for (const purchase of c.purchases) {
        if (!purchase.deliveredAt) continue
        const days = daysBetween(dayIn(input.timeZone, purchase.deliveredAt), input.today)
        if (days < MATCH_FROM_DAYS || days > MATCH_UNTIL_DAYS) continue
        const bought = new Set(purchase.items.map((i) => i.productId))
        for (const item of purchase.items) {
          const product = byId.get(item.productId)
          for (const matchId of product?.matches ?? []) {
            if (bought.has(matchId)) continue
            const match = byId.get(matchId)
            const variant = match ? inHerMeasure(match, c.measure) : null
            if (!match || !variant) continue
            const offered = `${variantColor(match, variant)}${match.measureIndex !== null ? ` ${sized(c.measure)}` : ""}`
            return {
              ref: purchase.orderId,
              reason: `recibió su ${lower(item.productName)} hace ${plural(days, "día", "días")} y combina con ${lower(match.name)}`,
              offer: {
                text: `${offered} a ${money(variant.autoCents)}, en su próximo pedido. Sin descuento.`,
                productId: match.id,
                variantId: variant.id,
                priceCents: variant.autoCents,
                floorCents: variant.autoCents,
              },
              deadlineAt: week,
              dont: ["Sin descuento: va al precio de hoy."],
              text: `Hola, ${name}. ¿Te llegó bien tu ${lower(item.productName)}? Va muy bien con ${lower(offered)} (${money(variant.autoCents)}). ¿Te lo separo?`,
              writeOn: input.today,
            }
          }
        }
      }
      return null
    }
    case "repurchase": {
      for (const purchase of c.purchases) {
        const days = daysBetween(purchase.day, input.today)
        for (const item of purchase.items) {
          const product = byId.get(item.productId)
          const lasts = product?.lastsDays
          if (!product || !lasts) continue
          if (days < lasts - REFILL_BEFORE_DAYS || days > lasts + REFILL_AFTER_DAYS) continue
          // Si ya lo volvió a comprar después, no se le acaba.
          const again = c.purchases.some(
            (p) => p.day > purchase.day && p.items.some((i) => i.productId === product.id),
          )
          if (again) continue
          const same = product.variants.find((v) => v.id === item.variantId && v.stock > 0)
          const variant = same ?? inHerMeasure(product, item.measure ?? c.measure)
          if (!variant) continue
          return {
            ref: `${purchase.orderId}:${product.id}`,
            reason: `compró ${lower(product.name)} hace ${plural(days, "día", "días")} y dura unos ${lasts}`,
            offer: {
              text: `${variantName(product, variant)}, lo mismo que compró, a ${money(variant.autoCents)} (el precio de hoy).`,
              productId: product.id,
              variantId: variant.id,
              priceCents: variant.autoCents,
              floorCents: variant.autoCents,
            },
            deadlineAt: week,
            dont: ["No cambiarle el producto ni la medida sin preguntar.", "Sin descuento."],
            text: `Hola, ${name}. Tu ${lower(product.name)} ya debe estar por acabarse: lo compraste hace ${plural(days, "día", "días")}. ¿Te mando otro? Cuesta ${money(variant.autoCents)}.`,
            writeOn: input.today,
          }
        }
      }
      return null
    }
    case "birthday": {
      const b = c.birthday
      const match = b ? /^--(\d{2})-(\d{2})$/.exec(b.raw) : null
      if (!b || !match) return null
      const monday = mondayOf(input.today)
      // Su cumpleaños de esta semana (la semana puede cruzar el año).
      const day = [0, 1, 2, 3, 4, 5, 6]
        .map((i) => addDays(monday, i))
        .find((d) => d.slice(5) === `${match[1]}-${match[2]}`)
      if (!day || day < input.today) return null
      // Ese día; si la tienda no escribe ese día, el último que sí antes de él (desde hoy).
      let writeOn: string | null = null
      for (let d = day; d >= input.today; d = addDays(d, -1))
        if (storeWorks(input.rules, d)) {
          writeOn = d
          break
        }
      if (!writeOn) return null
      const said =
        b.source === "store"
          ? "lo anotó la tienda"
          : b.source === "order"
            ? "de su pedido"
            : "lo dijo ella"
      const reason = `cumple el ${birthdayText(b.raw)} (${said})`
      // El envío gratis sale del margen: solo se promete si la forma de entrega de su último pedido
      // deja ceder su envío entero (`pricing.ts`). Si no, es solo el saludo, sin oferta.
      if (!c.freeDeliveryOk)
        return {
          ref: day.slice(0, 4),
          reason,
          offer: {
            text: "Solo el saludo, sin oferta: su forma de entrega no deja regalar el envío.",
          },
          deadlineAt: week,
          dont: ["Sin envío gratis ni rebaja: es solo el saludo."],
          text: `¡Feliz cumpleaños, ${name}! ¿Te muestro lo nuevo?`,
          writeOn,
        }
      return {
        ref: day.slice(0, 4),
        reason,
        offer: {
          text: "Envío gratis en su próxima compra de esta semana (lo pone la tienda, de su margen).",
          freeDelivery: true,
        },
        deadlineAt: week,
        dont: ["No sumar otra rebaja al envío gratis."],
        text: `¡Feliz cumpleaños, ${name}! Esta semana tu envío va gratis en ${input.storeName}. ¿Te muestro lo nuevo?`,
        writeOn,
      }
    }
    case "vip": {
      if (k.segment !== "vip") return null
      const tomorrow = addDays(input.today, 1)
      for (const product of input.products)
        for (const promo of product.promotions) {
          if (promo.startsOn !== tomorrow) continue
          const variant = inHerMeasure(product, c.measure)
          if (!variant) continue
          // El mismo precio que tendrá mañana con la promoción (`autoUnitCents` de mañana), un día
          // antes. Si con la promoción no queda más barato que hoy, no hay adelanto. Tampoco si
          // queda bajo el mínimo de hoy: hasta su día la promoción no rige y Sofi no puede cotizar
          // bajo el mínimo (`pricing.ts`).
          const price = variant.tomorrowCents
          if (price >= variant.autoCents) continue
          if (price < floorUnitCents(variant.autoCents, variant.minPriceCents)) continue
          const offered = `${variantColor(product, variant)}${product.measureIndex !== null ? ` ${sized(c.measure)}` : ""}`
          return {
            ref: promo.id,
            reason: `es VIP (${k.why.replace(/\.$/, "")}) y «${promo.name}» empieza mañana`,
            offer: {
              text: `${offered} a ${money(price)} (hoy cuesta ${money(variant.autoCents)}), el precio de «${promo.name}» un día antes que el resto. Sin rebaja extra.`,
              productId: product.id,
              variantId: variant.id,
              priceCents: price,
              floorCents: price,
              promotionId: promo.id,
            },
            deadlineAt: endOfDay(input, tomorrow),
            dont: ["Sin rebaja extra: el precio de la promoción ya es el más bajo."],
            text: `Hola, ${name}. Por ser de nuestras mejores clientas, «${promo.name}» empieza para ti un día antes: ${lower(offered)} a ${money(price)} en vez de ${money(variant.autoCents)}. ¿Te lo separo?`,
            writeOn: input.today,
          }
        }
      return null
    }
    case "win_back":
    case "wake_up": {
      if (k.segment !== (action === "win_back" ? "at_risk" : "dormant")) return null
      const found = newForHer(c, input)
      if (!found) return null
      const { product, variant } = found
      const offer = newOffer(w, product, variant, c.measure, "si_duda")
      const shown = `${lower(variantColor(product, variant))}${product.measureIndex !== null ? ` ${sized(c.measure)}` : ""}`
      const cat = topCategory ? lower(topCategory) : "en la tienda"
      return {
        ref: product.id,
        reason:
          action === "win_back"
            ? `compró ${cat} hace ${plural(k.lastBoughtDays ?? 0, "día", "días")} y su ritmo es cada ${k.rhythmDays ?? 0} · en riesgo`
            : `no compra hace ${plural(k.lastBoughtDays ?? 0, "día", "días")} y compraba ${cat}${c.measure ? ` ${c.measure}` : ""} · dormida`,
        ...offer,
        deadlineAt: week,
        text:
          action === "win_back"
            ? `Hola, ${name}. ¿Qué tal ${topCategory ? `tus ${lower(topCategory)}` : "tu última compra"}? Llegó ${shown}. ¿Te mando fotos?`
            : `Hola, ${name}. Hace tiempo no te vemos por ${input.storeName}. Llegó ${shown}. ¿Te mando fotos?`,
        writeOn: input.today,
      }
    }
    case "new": {
      for (const [category, times] of k.categories) {
        const found = newForHer(c, input, category)
        if (!found) continue
        const { product, variant } = found
        const offer = newOffer(w, product, variant, c.measure, "si_la_pide")
        const shown = `${lower(variantColor(product, variant))}${product.measureIndex !== null ? ` ${sized(c.measure)}` : ""}`
        return {
          ref: product.id,
          reason: `compró ${lower(category)} ${times === 1 ? "una vez" : `${times} veces`} y llegó ${lower(product.name)}${product.measureIndex !== null ? ` ${sized(c.measure)}` : ""}`,
          ...offer,
          deadlineAt: week,
          text: `Hola, ${name}. Llegó ${shown}. Cuesta ${money(variant.autoCents)}. ¿Te mando fotos?`,
          writeOn: input.today,
        }
      }
      return null
    }
    case "clearance": {
      if (!k.priceSensitivity) return null
      for (const product of input.products)
        for (const promo of product.promotions) {
          const started = daysBetween(promo.startsOn, input.today)
          if (started < 0 || started > SALE_STARTED_DAYS || promo.endsOn < input.today) continue
          const variant = inHerMeasure(product, c.measure)
          if (!variant || variant.autoCents >= variant.listCents) continue
          const offered = `${variantColor(product, variant)}${product.measureIndex !== null ? ` ${sized(c.measure)}` : ""}`
          const ends = endOfDay(input, promo.endsOn)
          return {
            ref: promo.id,
            reason: `${SENSITIVITY_TEXT[k.priceSensitivity]} (${k.sensitivityWhy}) y empezó «${promo.name}»`,
            offer: {
              text: `${offered} a ${money(variant.autoCents)} (antes ${money(variant.listCents)}), mientras dure «${promo.name}». Sin rebaja extra.`,
              productId: product.id,
              variantId: variant.id,
              priceCents: variant.autoCents,
              floorCents: variant.autoCents,
              promotionId: promo.id,
            },
            deadlineAt: ends.getTime() < week.getTime() ? ends : week,
            dont: ["Sin rebaja extra: el precio de la promoción ya es el más bajo."],
            text: `Hola, ${name}. Empezó «${promo.name}»: ${lower(offered)} a ${money(variant.autoCents)} (antes ${money(variant.listCents)}). ¿Te lo separo?`,
            writeOn: input.today,
          }
        }
      return null
    }
  }
}

/* ------------------------------------------------------------------- el plan */

const clip = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 1)}…`

/** Lo que ofrece un encargo, para no repetirlo en otra campaña dentro de 14 días. */
export function offeredOf(offer: ArgosOffer): {
  productId: string | null
  promotionId: string | null
} {
  return { productId: offer.productId ?? null, promotionId: offer.promotionId ?? null }
}

/**
 * El plan de hoy. Cada clienta, en el orden de `ARGOS_ACTIONS`: la primera campaña que le toca
 * gana; después, el tope (el carrito no cuenta), lo que quitó una persona, lo ya ofrecido en 14
 * días, el permiso y el presupuesto.
 */
export function planCampaigns(input: PlanInput): CampaignPlan {
  const money = (cents: number) => plain(formatMoney(cents, input.currency))
  const words: Words = {
    input,
    money,
    sized: (measure) => (measure ? `en ${lower(input.measureLabel)} ${measure}` : ""),
  }
  const byId = new Map(input.products.map((p) => [p.id, p]))
  const { rules, history } = input
  const inHours = inStoreHours(rules, input.timeZone, input.now)
  // Lo que más compró primero: si el presupuesto no alcanza, que alcance para ellas.
  const customers = [...input.customers].sort(
    (a, b) => b.computed.totalCents - a.computed.totalCents || a.name.localeCompare(b.name, "es"),
  )
  const week = new Map<string, number>()
  const weekTitle = new Map<string, string>()
  for (const [id, list] of history.weekWritten) {
    week.set(id, list.length)
    if (list.length) weekTitle.set(id, campaignTitle(list.at(-1)!, input.measureLabel))
  }
  const month = new Map(history.monthWritten)
  // Lo ofrecido en 14 días y lo que ofrece este plan: el mismo producto o promoción, una vez.
  const offered = new Map(
    [...history.offered].map(([id, o]) => [
      id,
      { products: new Set(o.products), promotions: new Set(o.promotions) },
    ]),
  )
  let planned = 0
  const campaigns: PlanCampaign[] = []
  for (const action of ARGOS_ACTIONS) {
    const mode = rules.modes[action] ?? "auto"
    const title = campaignTitle(action, input.measureLabel)
    const campaign: PlanCampaign = {
      action,
      title,
      who: CAMPAIGN_WHO[action],
      mode,
      to: [],
      out: [],
    }
    campaigns.push(campaign)
    for (const c of customers) {
      const entry = entryOf(action, c, words, byId)
      if (!entry) continue
      const key = briefKey(c.id, action, entry.ref)
      // Ya se le escribió por esto mismo: está en «Lo que hizo».
      if (history.written.has(key)) continue
      const blocked = blockOf(c, action)
      if (blocked) {
        campaign.out.push({ customerId: c.id, name: c.name, why: blocked })
        continue
      }
      if (history.removed.has(key)) {
        campaign.out.push({ customerId: c.id, name: c.name, why: "La quitaste tú" })
        continue
      }
      // El carrito es un aviso de su pedido: el tope no lo frena ni lo cuenta.
      const notice = action === "cart"
      const mine = offered.get(c.id)
      const what = offeredOf(entry.offer)
      if (
        (what.productId && mine?.products.has(what.productId)) ||
        (what.promotionId && mine?.promotions.has(what.promotionId))
      ) {
        campaign.out.push({
          customerId: c.id,
          name: c.name,
          why:
            what.promotionId && mine?.promotions.has(what.promotionId)
              ? "Ya se le ofreció esa promoción en los últimos 14 días"
              : "Ya se le ofreció ese producto en los últimos 14 días",
        })
        continue
      }
      if (!notice && (week.get(c.id) ?? 0) >= rules.weekCap) {
        const got = weekTitle.get(c.id)
        campaign.out.push({
          customerId: c.id,
          name: c.name,
          why: got ? `Tope: ya recibe «${got}» esta semana` : "Tope: esta semana no se le escribe",
        })
        continue
      }
      if (!notice && (month.get(c.id) ?? 0) >= rules.monthCap) {
        campaign.out.push({
          customerId: c.id,
          name: c.name,
          why: `Tope: ya recibió ${plural(month.get(c.id) ?? 0, "mensaje", "mensajes")} este mes`,
        })
        continue
      }
      const conversation = c.whatsapp!
      const cost = messageCostMicros(
        conversation.lastCustomerAt,
        input.now,
        notice ? input.utilityRateMicros : input.rateMicros,
      )
      const held = history.held.get(key)
      let state: PlanState = "send"
      if (mode === "paused") state = "paused"
      // El sí del presupuesto (y con él, el del permiso): sale.
      else if (held?.budgetOk) state = "send"
      else if (mode === "permission" && !held?.permitted) state = "waiting_permission"
      // El sí del permiso no se salta el presupuesto; sin tarifa, el costo no se sabe.
      else if (cost === null) state = "waiting_budget"
      else if (cost > 0 && rules.usedMicros + planned + cost > rules.budgetMicros)
        state = "waiting_budget"
      // En pausa no ocupa su tope, el presupuesto ni lo ofrecido; el carrito no ocupa el tope.
      if (state !== "paused") {
        if (!notice) {
          week.set(c.id, (week.get(c.id) ?? 0) + 1)
          weekTitle.set(c.id, title)
          month.set(c.id, (month.get(c.id) ?? 0) + 1)
        }
        const list = offered.get(c.id) ?? {
          products: new Set<string>(),
          promotions: new Set<string>(),
        }
        if (what.productId) list.products.add(what.productId)
        if (what.promotionId) list.promotions.add(what.promotionId)
        offered.set(c.id, list)
      }
      if (state === "send") planned += cost ?? 0
      campaign.to.push({
        key,
        customerId: c.id,
        name: c.name,
        conversationId: conversation.conversationId,
        action,
        ref: entry.ref,
        reason: clip(entry.reason, 300),
        offer: entry.offer,
        deadlineAt: entry.deadlineAt,
        dont: [...entry.dont, ...ALWAYS_DONT].slice(0, 8),
        text: entry.text,
        template: cost !== 0 ? CAMPAIGN_TEMPLATES[action] : null,
        costMicros: cost,
        state,
        writeOn: entry.writeOn,
        avgCents: c.computed.avgCents,
      })
    }
  }
  return {
    weekOf: mondayOf(input.today),
    inHours,
    campaigns,
    budget: {
      totalMicros: rules.budgetMicros,
      usedMicros: rules.usedMicros,
      plannedMicros: planned,
    },
  }
}

/** Las reglas por defecto (sin fila en `argos_settings`): las de la decisión del dueño. */
export const DEFAULT_RULES: Omit<CampaignRules, "budgetMicros" | "usedMicros" | "modes"> & {
  metaBudgetCents: number
} = {
  weekCap: 1,
  monthCap: 4,
  metaBudgetCents: 3000,
  fromHour: 10,
  untilHour: 19,
  days: [1, 2, 3, 4, 5, 6],
}

/** Todas en «Sale solo»: lo que no tiene fila en `argos_action_setting`. */
export const allAutonomous = (): Record<ArgosAction, ArgosActionMode> =>
  Object.fromEntries(ARGOS_ACTIONS.map((a) => [a, "auto"])) as Record<ArgosAction, ArgosActionMode>
