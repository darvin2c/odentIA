import {
  MONEY_BACK,
  NO_STOCK_ORDERS,
  NOT_EXCHANGED,
  type NotExchanged,
  ON_SALE_RULES,
  REFUND_RULES,
  REFUND_WHEN,
  RETURN_RUBROS,
  RETURN_SHIPPING,
  type ReturnMotive,
  type ReturnRubro,
  type ReturnWay,
} from "@gestoria/db"
import { z } from "zod"
import { formatMoney, fractionDigits } from "./money.js"
import { firstName } from "./order-steps.js"
import { DEFAULT_STORE_WARRANTY, durationDays, durationInput, durationWords } from "./warranty.js"

/**
 * La política de cambios y devoluciones de cada tienda (lienzo de Pedidos, tableros 10 y 11;
 * decisiones 15 a 22). Nada de esto es una regla fija de gestorIA: gestorIA trae una recomendada por
 * rubro y la tienda la ajusta. Sofi, «Te toca» y la página del cambio la siguen con UNA sola
 * evaluación (`checkPolicy`), y lo que Sofi le dice a la clienta son frases fijas de aquí
 * (`sofiWords`, `policyLines`): nada que escriba la tienda va como instrucción, como las opciones
 * de Sofi (`sofi/opciones.ts`). La pantalla «Así lo dice Sofi» muestra estas mismas frases.
 *
 * Lo que no es de la política: revisar lo que volvió y devolver el dinero siempre lo hace una
 * persona, y lo que vuelve con falla no vuelve al stock (`return-cases.ts`).
 */

export interface ReturnPolicy {
  /** El rubro del que partió la recomendada. */
  rubro: ReturnRubro
  /** Acepta cambios (si no, solo por falla). */
  exchanges: boolean
  /** Devuelve dinero: sí, solo por falla o no. */
  refunds: (typeof REFUND_RULES)[number]
  /** El plazo desde la entrega, en días, para cambiar y para devolver. */
  exchangeDays: number
  refundDays: number
  /**
   * La garantía de la tienda (una sola, decisión D5): la que vale para todo producto que no diga
   * otra. Plazo ISO 8601 (`P30D`); `none`: la tienda no da garantía.
   */
  warranty: "custom" | "none"
  warrantyDuration: string | null
  warrantyCovers: string | null
  /** Las condiciones: sin uso, con su etiqueta, con su caja. */
  unused: boolean
  withTag: boolean
  withBox: boolean
  /** Lo que no se cambia (salvo por falla). */
  notExchanged: NotExchanged[]
  /** Lo de oferta o liquidación: igual que lo demás, solo cambio, o no se cambia. */
  onSale: (typeof ON_SALE_RULES)[number]
  /** Cómo vuelve el dinero: por el mismo medio, como saldo a favor, o que elija la clienta. */
  money: (typeof MONEY_BACK)[number]
  /** Si elige la clienta: lo que Sofi ofrece primero. */
  offerFirst: "store_credit" | "original_method"
  /** Cuántos meses dura el saldo a favor; null: no vence. */
  creditMonths: number | null
  /** Quién paga el envío de vuelta: la tienda, la clienta, o la tienda solo si es falla. */
  returnShipping: (typeof RETURN_SHIPPING)[number]
  /** Cuántos cambios de un pedido van sin costo de envío (cuando el envío no lo pone la tienda). */
  freeExchanges: number
  /** Cómo vuelve el producto: lo recoge el repartidor, lo trae a la tienda, o por agencia. */
  byCourier: boolean
  atStore: boolean
  byAgency: boolean
  /** Cuándo se devuelve el dinero. Recomendado: después de recibir y revisar. */
  refundWhen: (typeof REFUND_WHEN)[number]
  /** Si no hay stock para el cambio, lo que Sofi ofrece, en orden. */
  noStock: (typeof NO_STOCK_ORDERS)[number]
}

const BASE: ReturnPolicy = {
  rubro: "footwear",
  exchanges: true,
  refunds: "yes",
  exchangeDays: 7,
  refundDays: 7,
  ...DEFAULT_STORE_WARRANTY,
  unused: true,
  withTag: false,
  withBox: true,
  notExchanged: [],
  onSale: "exchange_only",
  money: "customer_choice",
  offerFirst: "store_credit",
  creditMonths: 6,
  returnShipping: "fault",
  freeExchanges: 1,
  byCourier: true,
  atStore: true,
  byAgency: true,
  refundWhen: "on_review",
  noStock: "other_credit_refund",
}

/** La recomendada por rubro (la tabla del tablero 11): el punto de partida que la tienda ajusta. */
export const RECOMMENDED: Record<ReturnRubro, ReturnPolicy> = {
  footwear: BASE,
  clothing: {
    ...BASE,
    rubro: "clothing",
    withTag: true,
    withBox: false,
    notExchanged: ["underwear"],
  },
  cosmetics: {
    ...BASE,
    rubro: "cosmetics",
    refunds: "fault",
    withBox: false,
    notExchanged: ["opened"],
    onSale: "no",
    money: "original_method",
    offerFirst: "original_method",
    freeExchanges: 0,
    warrantyDuration: "P30D",
  },
  technology: {
    ...BASE,
    rubro: "technology",
    refunds: "fault",
    notExchanged: ["broken_seal"],
    money: "original_method",
    offerFirst: "original_method",
    freeExchanges: 0,
    warrantyDuration: "P6M",
  },
  home: {
    ...BASE,
    rubro: "home",
    exchangeDays: 15,
    refundDays: 15,
    notExchanged: ["custom_made"],
    returnShipping: "customer",
    freeExchanges: 0,
  },
}

export const RUBRO_NAMES: Record<ReturnRubro, string> = {
  footwear: "Calzado",
  clothing: "Ropa",
  cosmetics: "Cosmética",
  technology: "Tecnología",
  home: "Hogar",
}

export const NOT_EXCHANGED_NAMES: Record<NotExchanged, string> = {
  opened: "Cosmética abierta o usada",
  underwear: "Ropa interior y de baño",
  custom_made: "Lo hecho a medida",
  broken_seal: "Lo que tiene el sello roto (sin falla)",
}

export const MOTIVE_NAMES: Record<ReturnMotive, string> = {
  too_small: "Le queda chica",
  too_big: "Le queda grande",
  fault: "Vino fallado",
  unwanted: "Ya no lo quiere",
  other_model: "Prefiere otro modelo",
  color: "Prefiere otro color",
}

const days = z.number().int().min(1, "Al menos 1 día").max(365, "Hasta 365 días")

/** Los días de la garantía de la tienda (0: sin garantía), para comparar con un reclamo. */
export const policyFaultDays = (policy: Pick<ReturnPolicy, "warranty" | "warrantyDuration">) =>
  policy.warranty === "none" || !policy.warrantyDuration ? 0 : durationDays(policy.warrantyDuration)

/**
 * La copia en días que sigue en `fault_days` mientras la versión anterior del servidor la lee
 * (durante el despliegue): entre 1 y 730, que es lo que acepta su regla.
 */
export const faultDaysCopy = (policy: Pick<ReturnPolicy, "warranty" | "warrantyDuration">) =>
  Math.min(Math.max(policyFaultDays(policy), 1), 730)

/** Lo que guarda la pantalla de la política: cada cosa, elegida; nada escrito a mano. */
export const policyInput = z.object({
  rubro: z.enum(RETURN_RUBROS),
  exchanges: z.boolean(),
  refunds: z.enum(REFUND_RULES),
  exchangeDays: days,
  refundDays: days,
  warranty: z.enum(["custom", "none"]),
  warrantyDuration: durationInput.nullable().default(null),
  warrantyCovers: z
    .string()
    .trim()
    .max(300, "Máximo 300 caracteres")
    .nullish()
    .transform((v) => v || null),
  unused: z.boolean(),
  withTag: z.boolean(),
  withBox: z.boolean(),
  notExchanged: z
    .array(z.enum(NOT_EXCHANGED))
    .max(NOT_EXCHANGED.length)
    .transform((list) => NOT_EXCHANGED.filter((item) => list.includes(item))),
  onSale: z.enum(ON_SALE_RULES),
  money: z.enum(MONEY_BACK),
  offerFirst: z.enum(["store_credit", "original_method"]),
  creditMonths: z.union([z.literal(6), z.literal(12)]).nullable(),
  returnShipping: z.enum(RETURN_SHIPPING),
  freeExchanges: z.number().int().min(0).max(3),
  byCourier: z.boolean(),
  atStore: z.boolean(),
  byAgency: z.boolean(),
  refundWhen: z.enum(REFUND_WHEN),
  noStock: z.enum(NO_STOCK_ORDERS),
})

/** Que el producto pueda volver de alguna forma: sin ninguna, no hay cambio posible. */
export function policyProblem(policy: ReturnPolicy): Record<string, string> | null {
  if (!policy.byCourier && !policy.atStore && !policy.byAgency)
    return { byCourier: "Elige al menos una forma en que vuelve el producto" }
  if (policy.warranty === "custom" && !policy.warrantyDuration)
    return { warrantyDuration: "Elige el plazo de la garantía" }
  return null
}

/* ------------------------------------------------------------------- la evaluación */

/** Lo que se sabe de un caso para evaluarlo con la política. */
export interface CaseFacts {
  kind: "exchange" | "return"
  motive: ReturnMotive
  /** La clienta mandó la foto de la falla. */
  photo: boolean
  /** Días desde la entrega, en la hora de la tienda. */
  days: number
  /** Si lo que vuelve es de lo que la tienda no cambia (lo dice la clienta o la persona). */
  notChangeable: NotExchanged | null
  /** Se vendió con promoción u oferta (su precio de ese día era menor que el de lista). */
  onSale: boolean
  way: ReturnWay
  /** Lo que vuelve, a lo que se pagó. */
  backCents: number
  /** Lo que se lleva, al precio del cambio (0 en una devolución). */
  takesCents: number
  /** Lo que cuesta el viaje de vuelta (el mismo del envío de ida); 0 si lo trae a la tienda. */
  tripCents: number
  /** Cuántos cambios tuvo ya este pedido (los primeros pueden ir sin costo de envío). */
  exchangesBefore: number
  /** Lo que pidió llevarse y no hay (en palabras). */
  short: string[]
  /**
   * El plazo de la garantía con que se vendió lo que vuelve, en días (copiada en su línea: 0 es que se
   * vendió sin garantía). Nulo: el pedido es anterior y vale la de la tienda de hoy.
   */
  warrantyDays?: number | null
  /** La clienta tiene ficha: el saldo a favor va en ella. Sin ficha, el dinero vuelve por el medio. */
  hasCustomer: boolean
  /** Lo que eligió para su dinero, si la política la deja elegir. */
  wants: "original_method" | "store_credit" | null
}

export type OutsideCode =
  | "past_deadline"
  | "no_warranty"
  | "no_exchanges"
  | "no_refunds"
  | "fault_only"
  | "not_exchangeable"
  | "sale_exchange_only"
  | "no_on_sale"
  | "way_not_allowed"

export interface PolicyCheck {
  inside: boolean
  /** Por qué queda fuera, con sus números: «Pasó el plazo: 12 días de 7». */
  outside: { code: OutsideCode; text: string } | null
  days: number
  /** El plazo que aplica: el de cambios, el de devoluciones o el de la garantía. */
  limitDays: number
  fault: boolean
  /** Quién paga el envío de vuelta (o del cambio). */
  shippingPayer: "store" | "customer"
  /** Lo que paga la clienta de envío: en un cambio se cobra; en una devolución se descuenta. */
  shippingCents: number
  /** El envío que entra en el pedido del cambio (0: lo pone la tienda o lo paga ella a la agencia). */
  chargedCents: number
  /** Lo que se lleva menos lo que vuelve: más de 0 se cobra, menos de 0 vuelve a la clienta. */
  differenceCents: number
  /** Lo que la clienta paga: la diferencia y su envío. */
  dueCents: number
  /** Lo que vuelve a la clienta: la devolución (menos su envío) o lo que cuesta menos. */
  moneyCents: number
  /** Cómo vuelve, si vuelve dinero: por su medio o como saldo a favor. */
  money: "original_method" | "store_credit" | null
  /** La política deja elegir y ella todavía no eligió: Sofi le ofrece las dos, primero `money`. */
  moneyChoice: boolean
  /** Cuándo vuelve el dinero en este caso. */
  moneyWhen: (typeof REFUND_WHEN)[number]
  /** Lo que pidió no está: lo que Sofi ofrece, en el orden de la política. */
  noStock: NoStockOffer[] | null
  creditMonths: number | null
}

export type NoStockOffer = "other" | "store_credit" | "return"

const NO_STOCK_ORDER: Record<ReturnPolicy["noStock"], NoStockOffer[]> = {
  other_credit_refund: ["other", "store_credit", "return"],
  credit_other_refund: ["store_credit", "other", "return"],
  other_refund_credit: ["other", "return", "store_credit"],
}

const WAY_ALLOWED: Record<ReturnWay, keyof ReturnPolicy> = {
  pickup: "byCourier",
  store: "atStore",
  agency: "byAgency",
}

/**
 * Evalúa un caso con la política: si está dentro o fuera (y por qué, con números), quién paga el
 * envío, la diferencia, lo que vuelve a la clienta y cómo, y qué ofrece si no hay stock. Es la
 * única cuenta: la usan Sofi, «Te toca», la página del caso y «Así lo dice Sofi».
 */
export function checkPolicy(policy: ReturnPolicy, facts: CaseFacts): PolicyCheck {
  const fault = facts.motive === "fault"
  const limitDays = fault
    ? (facts.warrantyDays ?? policyFaultDays(policy))
    : facts.kind === "exchange"
      ? policy.exchangeDays
      : policy.refundDays
  const outside = outsideOf(policy, facts, fault, limitDays)
  const storePays =
    fault ||
    policy.returnShipping === "store" ||
    (facts.kind === "exchange" && facts.exchangesBefore < policy.freeExchanges)
  // El viaje de vuelta: el repartidor (lo recoge, y en un cambio lleva lo nuevo en el mismo viaje) o
  // la agencia, que la clienta paga directo al mandarlo. Lo que trae a la tienda no tiene viaje.
  const trip = facts.way === "store" ? 0 : facts.tripCents
  const shippingCents = storePays ? 0 : trip
  // Lo que entra en la cuenta del cambio: el envío por agencia de una devolución lo paga ella a la
  // agencia, no a la tienda.
  const charged = facts.way === "agency" && facts.kind === "return" ? 0 : shippingCents
  const differenceCents = facts.kind === "exchange" ? facts.takesCents - facts.backCents : 0
  // Una sola cifra, la misma que el total del pedido del cambio: lo que se lleva más el envío que
  // paga ella, menos lo que vuelve. Más de 0 lo paga; menos de 0 vuelve a ella.
  const net = (facts.kind === "exchange" ? facts.takesCents : 0) + charged - facts.backCents
  const moneyCents = Math.max(-net, 0)
  const lacking = facts.kind === "exchange" && facts.short.length > 0
  // Sin ficha no hay dónde guardar el saldo a favor: el dinero vuelve por su medio.
  const canCredit = facts.hasCustomer
  // Lo que prefiere ella solo cuenta si la política la deja elegir; si no, manda la política.
  const chosen =
    policy.money === "customer_choice" ? (facts.wants ?? policy.offerFirst) : policy.money
  const money: PolicyCheck["money"] =
    moneyCents > 0 ? (chosen === "store_credit" && !canCredit ? "original_method" : chosen) : null
  const moneyChoice =
    moneyCents > 0 && policy.money === "customer_choice" && !facts.wants && canCredit
  const moneyWhen =
    policy.refundWhen === "fault_photo" && !(fault && facts.photo) ? "on_review" : policy.refundWhen
  return {
    inside: outside === null,
    outside,
    days: facts.days,
    limitDays,
    fault,
    shippingPayer: storePays || trip === 0 ? "store" : "customer",
    shippingCents,
    chargedCents: charged,
    differenceCents,
    dueCents: Math.max(net, 0),
    moneyCents,
    money,
    moneyChoice,
    moneyWhen,
    noStock: lacking
      ? NO_STOCK_ORDER[policy.noStock].filter((o) => o !== "store_credit" || canCredit)
      : null,
    creditMonths: policy.creditMonths,
  }
}

function outsideOf(
  policy: ReturnPolicy,
  facts: CaseFacts,
  fault: boolean,
  limitDays: number,
): PolicyCheck["outside"] {
  if (!policy[WAY_ALLOWED[facts.way]] as boolean)
    return { code: "way_not_allowed", text: WAY_REFUSED[facts.way] }
  if (fault && limitDays === 0)
    return { code: "no_warranty", text: "Este producto se vende sin garantía" }
  if (facts.days > limitDays)
    return {
      code: "past_deadline",
      text: `${fault ? "Pasó la garantía" : "Pasó el plazo"}: ${facts.days} días de ${limitDays}`,
    }
  if (fault) return null
  if (facts.kind === "exchange" && !policy.exchanges)
    return { code: "no_exchanges", text: "La tienda no hace cambios, salvo por falla" }
  if (facts.kind === "return" && policy.refunds === "fault")
    return { code: "fault_only", text: "La tienda devuelve dinero solo por falla" }
  if (facts.kind === "return" && policy.refunds === "no")
    return { code: "no_refunds", text: "La tienda no devuelve dinero, salvo por falla" }
  if (facts.notChangeable && policy.notExchanged.includes(facts.notChangeable))
    return {
      code: "not_exchangeable",
      text: `${NOT_EXCHANGED_NAMES[facts.notChangeable]}: no se cambia`,
    }
  if (facts.onSale && policy.onSale === "no")
    return { code: "no_on_sale", text: "Lo de oferta no se cambia" }
  if (facts.onSale && policy.onSale === "exchange_only" && facts.kind === "return")
    return { code: "sale_exchange_only", text: "Lo de oferta solo se cambia" }
  return null
}

const WAY_REFUSED: Record<ReturnWay, string> = {
  pickup: "La tienda no recoge: lo traen a la tienda o por agencia",
  store: "La tienda no recibe en su local",
  agency: "La tienda no recibe por agencia",
}

/* -------------------------------------------------------------- lo que dice Sofi */

/** Lo que Sofi necesita para decirlo con sus palabras: nombres y montos que ya existen. */
export interface WordsContext {
  customerName: string
  storeName: string
  currency: string
  /** «la 38», «la sandalia beige 38»: lo que se lleva, si es un cambio. */
  takes: string | null
  /** «la 37», «lo que vuelve». */
  back: string
  /** Cómo le devuelve el dinero por su medio: «Yape», «su tarjeta». */
  medium: string
  /** El viaje, si lo recoge el repartidor: quién, qué día y la franja. */
  pickup: { courier: string | null; day: string | null; slot: string | null } | null
  /** Por agencia: cuál (si se sabe). */
  agency: string | null
  /** La casilla de Configuración › Sofi: marcada, una persona lo confirma. */
  personApproves: boolean
}

const NO_STOCK_WORDS: Record<NoStockOffer, string> = {
  other: "otra talla u otro color",
  store_credit: "saldo a favor para tu próxima compra",
  return: "la devolución de tu dinero",
}

/** Las condiciones de la política, en palabras: «sin uso y con su caja». */
function conditionsOf(policy: ReturnPolicy): string[] {
  return [
    policy.unused ? "sin uso" : null,
    policy.withTag ? "con su etiqueta" : null,
    policy.withBox ? "con su caja" : null,
  ].filter((c): c is string => c !== null)
}

/** «Pasó el plazo…» → «pasó el plazo…», para seguir una frase. */
export const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)

/** Cómo termina lo que Sofi le dice: lo aprueba una persona, o ya quedó (Sofi sola). */
export const PERSON_WORDS = "Una persona del equipo lo confirma y te aviso por aquí."
export const DONE_WORDS = "¡Listo, ya quedó!"

export const listOf = (items: string[]) =>
  items.length <= 1 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} y ${items.at(-1)}`

/**
 * Lo que Sofi le dice a la clienta de su caso, según la política: frases fijas con los números de
 * la evaluación. Sofi lo dice con su tono, pero no agrega nada que no esté aquí.
 */
export function sofiWords(policy: ReturnPolicy, check: PolicyCheck, ctx: WordsContext): string {
  const n = firstName(ctx.customerName)
  const money = (cents: number) => formatMoney(cents, ctx.currency)
  if (check.outside) {
    const why =
      check.outside.code === "past_deadline"
        ? `${check.fault ? "la garantía es" : "los cambios y devoluciones son"} hasta ${check.limitDays} días después de la entrega, y ya pasaron ${check.days}`
        : lowerFirst(check.outside.text)
    return `Te entiendo, ${n}. En ${ctx.storeName} ${why}. Si quieres, le paso tu caso a una persona del equipo para que lo vea.`
  }
  const parts: string[] = []
  parts.push(check.fault ? `Qué pena, ${n}. Gracias por avisarnos.` : `¡Claro, ${n}!`)
  parts.push(
    check.fault
      ? `Está en garantía (${check.limitDays} días).`
      : `Está dentro de los ${check.limitDays} días.`,
  )
  const conditions = conditionsOf(policy)
  if (conditions.length && !check.fault) parts.push(`Tiene que estar ${listOf(conditions)}.`)
  if (check.noStock)
    parts.push(
      `No me queda lo que pediste. Te puedo ofrecer, en este orden: ${check.noStock.map((o) => NO_STOCK_WORDS[o]).join(", ")}.`,
    )
  if (check.differenceCents > 0)
    parts.push(
      `Cuesta ${money(check.differenceCents)} más${check.dueCents > check.differenceCents ? ` y el envío ${money(check.dueCents - check.differenceCents)}` : ""}: te mando tu link por ${money(check.dueCents)}.`,
    )
  else if (check.moneyCents > 0) {
    const back =
      check.moneyWhen === "on_review"
        ? "cuando lo recibamos y lo revisemos"
        : check.moneyWhen === "on_pickup"
          ? "al recogerlo"
          : "al aprobarlo"
    const credit = `${money(check.moneyCents)} a favor para tu próxima compra${check.creditMonths ? ` (vale ${check.creditMonths} meses)` : ""}`
    if (check.moneyChoice)
      parts.push(
        check.money === "store_credit"
          ? `Te puedo dejar ${credit} o, si prefieres, te los devolvemos por ${ctx.medium}.`
          : `Te devolvemos ${money(check.moneyCents)} por ${ctx.medium} o, si prefieres, te los dejo a favor para tu próxima compra.`,
      )
    else
      parts.push(
        check.money === "store_credit"
          ? `Te quedan ${credit}.`
          : `Te devolvemos ${money(check.moneyCents)} por ${ctx.medium} ${back}.`,
      )
  } else if (check.differenceCents === 0 && ctx.takes) parts.push("Cuesta lo mismo.")
  if (check.shippingPayer === "store") {
    if (check.fault && (ctx.pickup || ctx.agency !== null))
      parts.push("El envío lo pone la tienda: no pagas nada.")
    else if (ctx.agency !== null)
      parts.push("El envío lo pone la tienda: mándalo con pago en destino.")
    else if (ctx.pickup) parts.push("El envío lo pone la tienda.")
  } else if (ctx.agency !== null)
    parts.push(
      `El envío${ctx.agency ? ` por ${ctx.agency}` : ""} lo pagas tú (unos ${money(check.shippingCents)}).`,
    )
  else if (check.differenceCents <= 0)
    parts.push(
      ctx.takes && check.moneyCents === 0
        ? `El envío del cambio es ${money(check.shippingCents)}: lo pagas en tu link.`
        : `El envío cuesta ${money(check.shippingCents)}: se descuenta de lo que vuelve.`,
    )
  if (ctx.pickup) {
    const when = [
      ctx.pickup.day ? `el ${ctx.pickup.day}` : null,
      ctx.pickup.slot ? `de ${ctx.pickup.slot}` : null,
    ]
      .filter(Boolean)
      .join(", ")
    const who = ctx.pickup.courier ?? "Nuestro repartidor"
    parts.push(
      ctx.takes
        ? `${who} te lleva ${ctx.takes} y recoge ${ctx.back} en el mismo viaje${when ? `, ${when}` : ""}.`
        : `${who} pasa a recogerlo${when ? ` ${when}` : ""}.`,
    )
  } else if (ctx.agency !== null)
    parts.push(
      `Mándalo por ${ctx.agency || "agencia"} a nombre de ${ctx.storeName} y pásame el número de envío.`,
    )
  else parts.push("Puedes traerlo a la tienda.")
  parts.push(ctx.personApproves ? PERSON_WORDS : DONE_WORDS)
  return parts.filter(Boolean).join(" ").replace(/\s+/g, " ").replace(/\.\./g, ".").trim()
}

/**
 * La política en pocas líneas: la que cita Sofi cuando le preguntan (también fuera de horario) y la
 * que verá la clienta en su link. Frases fijas por opción.
 */
export function policyLines(policy: ReturnPolicy): string[] {
  const conditions = conditionsOf(policy)
  const ways = [
    policy.byCourier ? "con nuestro repartidor" : null,
    policy.atStore ? "en la tienda" : null,
    policy.byAgency ? "por agencia desde provincia" : null,
  ].filter((w): w is string => w !== null)
  const excluded = [
    ...policy.notExchanged.map((x) => NOT_EXCHANGED_NAMES[x].toLowerCase()),
    policy.onSale === "no" ? "lo de oferta" : null,
  ].filter((x): x is string => x !== null)
  const shipping = {
    store: "lo pone la tienda",
    customer: "lo paga la clienta",
    fault: "lo pone la tienda si es falla; si no, lo paga la clienta",
  }[policy.returnShipping]
  const free =
    policy.returnShipping !== "store" && policy.freeExchanges > 0
      ? policy.freeExchanges === 1
        ? " El primer cambio va sin costo de envío."
        : ` Los primeros ${policy.freeExchanges} cambios van sin costo de envío.`
      : ""
  const money = {
    original_method: "por el mismo medio con que pagaste",
    store_credit: "como saldo a favor para tu próxima compra",
    customer_choice: "como prefieras: saldo a favor para tu próxima compra o por el mismo medio",
  }[policy.money]
  const when = {
    on_review: "después de recibirlo y revisarlo",
    on_pickup: "al recogerlo",
    fault_photo:
      "después de recibirlo y revisarlo (si vino con falla y mandaste la foto, al aprobarlo)",
  }[policy.refundWhen]
  return [
    policy.exchanges
      ? `Cambios hasta ${policy.exchangeDays} días después de la entrega${conditions.length ? `, ${listOf(conditions)}` : ""}.`
      : "No hacemos cambios, salvo por falla.",
    policy.refunds === "yes"
      ? `Devoluciones de dinero hasta ${policy.refundDays} días: ${money}.`
      : policy.refunds === "fault"
        ? "Devolvemos el dinero solo si vino con falla."
        : "No devolvemos dinero, salvo por falla.",
    policy.warranty === "none" || !policy.warrantyDuration
      ? "No damos garantía, salvo lo que diga cada producto."
      : `Si vino con falla, la garantía es de ${durationWords(policy.warrantyDuration)} y el envío lo pone la tienda.`,
    excluded.length
      ? `No se cambia: ${listOf(excluded)}.${policy.onSale === "exchange_only" ? " Lo de oferta solo se cambia." : ""}`
      : policy.onSale === "exchange_only"
        ? "Lo de oferta o liquidación solo se cambia."
        : null,
    `El envío de vuelta ${shipping}.${free}`,
    ways.length ? `Vuelve ${listOf(ways)}.` : null,
    `El dinero vuelve ${when}.`,
    policy.creditMonths ? `El saldo a favor dura ${policy.creditMonths} meses.` : null,
  ].filter((line): line is string => line !== null)
}

/* --------------------------------------------------------------- «Así lo dice Sofi» */

/**
 * Los tres ejemplos de «Así lo dice Sofi» en Configuración (tablero 11): quién paga el envío, el
 * plazo y cómo vuelve el dinero. Son casos inventados, con las mismas frases que usará Sofi.
 */
export function policyExamples(policy: ReturnPolicy, storeName: string, currency: string) {
  const amount = (whole: number) => whole * 10 ** fractionDigits(currency)
  const facts: CaseFacts = {
    kind: "exchange",
    motive: "too_small",
    photo: false,
    days: 3,
    notChangeable: null,
    onSale: false,
    way: "pickup",
    backCents: amount(129),
    takesCents: amount(129),
    tripCents: amount(12),
    exchangesBefore: 0,
    short: [],
    hasCustomer: true,
    wants: null,
  }
  const ctx: WordsContext = {
    customerName: "Andrea",
    storeName,
    currency,
    takes: "la 38",
    back: "la 37",
    medium: "Yape",
    pickup: { courier: "Nuestro repartidor", day: "viernes", slot: "2 a 6 p. m." },
    agency: null,
    personApproves: true,
  }
  const examples = [
    {
      id: "envio" as const,
      title: "Quién paga el envío",
      said: "me quedó chica, ¿la cambio por una 38?",
      facts,
      ctx,
    },
    {
      id: "plazo" as const,
      title: "El plazo",
      said: "las usé una vez dentro de casa, ¿las puedo cambiar?",
      facts: {
        ...facts,
        motive: "too_big" as const,
        days: 12,
        backCents: amount(99),
        takesCents: amount(99),
      },
      ctx: {
        ...ctx,
        customerName: "Jimena",
        takes: "la 36",
        pickup: { courier: "Nuestro repartidor", day: "sábado", slot: null },
      },
    },
    {
      id: "dinero" as const,
      title: "Cómo vuelve el dinero",
      said: "prefiero las sandalias, que cuestan menos",
      facts: {
        ...facts,
        motive: "other_model" as const,
        days: 4,
        way: "store" as const,
        backCents: amount(149),
        takesCents: amount(119),
        tripCents: 0,
      },
      ctx: {
        ...ctx,
        customerName: "Sandra",
        takes: "las sandalias",
        back: "las zapatillas",
        pickup: null,
      },
    },
  ]
  return examples.map((ex) => {
    const check = checkPolicy(policy, ex.facts)
    return {
      id: ex.id,
      title: ex.title,
      customer: ex.ctx.customerName,
      said: ex.said,
      inside: check.inside,
      outside: check.outside?.text ?? null,
      sofi: sofiWords(policy, check, ex.ctx),
    }
  })
}
