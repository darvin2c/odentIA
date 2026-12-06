import {
  EXCHANGE_COSTS,
  FAULT_OFFERS,
  NOT_EXCHANGED,
  type NotExchanged,
  PICKUP_PAYERS,
  POLICY_PARTS,
  type PolicyPart,
  PRICE_DOWN_RULES,
  PRICE_UP_RULES,
  REFUND_WHEN,
  RETURN_MONEY,
  RETURN_RULE_KINDS,
  type ReturnMoney,
  type ReturnMotive,
  type ReturnRubro,
  type ReturnRuleKind,
  type ReturnRuleTarget,
  type ReturnWay,
  type SoldReturnRule,
  type SoldWarranty,
} from "@gestoria/db"
import { z } from "zod"
import { formatMoney } from "./money.js"
import { firstName } from "./order-steps.js"
import { DEFAULT_STORE_WARRANTY, durationDays, durationInput, durationWords } from "./warranty.js"

/**
 * La política de cambios y devoluciones de cada tienda (lienzo «Cambios y devoluciones, en dos»).
 * Si no le quedó o no le gustó, la tienda da dos cosas, cada una con su sí o no, su plazo y lo que le
 * cuesta a ella: el **cambio** (se lleva otro producto) y la **devolución** (lo devuelve y recupera lo
 * que pagó: saldo a favor, su dinero o lo elige ella). Aparte, **si vino fallado**, que es la
 * garantía. Después, lo de los dos: cómo lo devuelve, los productos con otra regla y una nota.
 *
 * Nada de esto es una regla fija de gestorIA: le proponemos una según lo que vende y la tienda la
 * cambia. Sofi la usa solo desde que la tienda toca «Usar esta política» (`adopted`). Sofi, «Te toca»
 * y la página del cambio la siguen con UNA sola evaluación (`checkPolicy`), y lo que lee la clienta
 * (`customerPolicy`: las mismas tres líneas en la tienda en línea, el carrito, el pedido y Sofi) y
 * lo que Sofi le dice de su caso (`sofiWords`) son frases fijas de aquí. Lo único que la tienda
 * escribe (qué cubre la garantía, la condición de una regla y la nota) se repite tal cual, entre
 * comillas, nunca como instrucción.
 *
 * Lo que no es de la política: revisar lo que volvió y devolver el dinero siempre lo hace una
 * persona, y lo que vuelve con falla no vuelve al stock (`return-cases.ts`). Hoy se devuelve lo pagado
 * por el producto, no el envío de la compra, y un cambio es un solo viaje: lleva lo nuevo y recoge lo
 * anterior (el recojo en otro viaje quedó para después).
 */

export interface ReturnPolicy {
  /** Cambio: sí o no, hasta cuándo y lo que le cuesta a ella. */
  exchanges: boolean
  exchangeDays: number
  exchangeCost: (typeof EXCHANGE_COSTS)[number]
  exchangeFeeCents: number
  /** Con un monto fijo: si también lo paga cuando lo trae a la tienda. */
  exchangeFeeAtStore: boolean
  /** Los primeros cambios de cada pedido que van gratis (con «el envío del cambio» o un monto). */
  freeExchanges: number
  priceUp: (typeof PRICE_UP_RULES)[number]
  priceDown: (typeof PRICE_DOWN_RULES)[number]
  /**
   * Devolución (devuelve el producto y no se lleva otro): sí o no, hasta cuándo, quién paga el recojo
   * y cómo recupera lo que pagó: saldo a favor, su dinero o lo elige ella. El saldo vence a los
   * `creditMonths` (null: no vence); su dinero vuelve `refundWhen`.
   */
  returns: boolean
  returnDays: number
  returnPickup: (typeof PICKUP_PAYERS)[number]
  returnMoney: ReturnMoney
  creditMonths: number | null
  refundWhen: (typeof REFUND_WHEN)[number]
  /** Si vino fallado: la garantía de la tienda (ISO 8601; `none`: sin garantía) y lo demás. */
  warranty: "custom" | "none"
  warrantyDuration: string | null
  warrantyCovers: string | null
  faultOffer: (typeof FAULT_OFFERS)[number]
  faultShipping: (typeof PICKUP_PAYERS)[number]
  faultWhen: (typeof REFUND_WHEN)[number]
  /** Cómo lo devuelve: cómo tiene que estar y por dónde vuelve. */
  unused: boolean
  withTag: boolean
  withBox: boolean
  byCourier: boolean
  atStore: boolean
  byAgency: boolean
  /** La nota para la clienta, tal cual. */
  note: string | null
}

/** Cómo recupera lo que pagó en una devolución: saldo a favor, su dinero o lo elige ella. */
export { RETURN_MONEY, type ReturnMoney }

/** Si la devolución deja saldo a favor (solo, o porque ella elige). */
export const givesCredit = (policy: Pick<ReturnPolicy, "returns" | "returnMoney">) =>
  policy.returns && policy.returnMoney !== "refund"
/** Si la devolución devuelve su dinero (solo, o porque ella elige). */
export const givesRefund = (policy: Pick<ReturnPolicy, "returns" | "returnMoney">) =>
  policy.returns && policy.returnMoney !== "credit"

/**
 * La base guarda la devolución en las columnas de antes (`credit_*` y `refund_*`, con el mismo plazo
 * y el mismo recojo en las dos) y, aparte, cómo recupera lo que pagó (`return_money`): apagada, las
 * dos de antes quedan en falso y sin `return_money` se perdía lo elegido al volver a encenderla.
 */
export interface StoredReturnLines {
  returnMoney: ReturnMoney
  creditOn: boolean
  creditDays: number
  creditPickup: (typeof PICKUP_PAYERS)[number]
  refundOn: boolean
  refundDays: number
  refundPickup: (typeof PICKUP_PAYERS)[number]
}

/** De las columnas a la devolución: el plazo y el recojo de la que está en «Sí» (la más corta, si las dos). */
export function returnFromStored(row: StoredReturnLines) {
  const returns = row.creditOn || row.refundOn
  // Encendida, lo que dicen las dos columnas de antes (la versión anterior del servidor solo escribe
  // esas); apagada, lo guardado aparte.
  const returnMoney: ReturnMoney = !returns
    ? row.returnMoney
    : row.creditOn && row.refundOn
      ? "choice"
      : row.refundOn
        ? "refund"
        : "credit"
  const returnDays =
    row.creditOn && row.refundOn
      ? Math.min(row.creditDays, row.refundDays)
      : row.refundOn
        ? row.refundDays
        : row.creditDays
  const returnPickup = row.refundOn && !row.creditOn ? row.refundPickup : row.creditPickup
  return { returns, returnMoney, returnDays, returnPickup }
}

/** De la devolución a las columnas. */
export function returnToStored(
  policy: Pick<ReturnPolicy, "returns" | "returnMoney" | "returnDays" | "returnPickup">,
): StoredReturnLines {
  return {
    returnMoney: policy.returnMoney,
    creditOn: givesCredit(policy),
    creditDays: policy.returnDays,
    creditPickup: policy.returnPickup,
    refundOn: givesRefund(policy),
    refundDays: policy.returnDays,
    refundPickup: policy.returnPickup,
  }
}

/** La política en las columnas de `store_return_policy`: la devolución va en las de siempre. */
export function policyColumns(policy: ReturnPolicy) {
  const {
    returns: _on,
    returnDays: _days,
    returnPickup: _pickup,
    returnMoney: _money,
    ...rest
  } = policy
  return { ...rest, ...returnToStored(policy) }
}

/** Una regla de «Productos con otra regla». */
export interface ReturnRule {
  target: ReturnRuleTarget
  category: string | null
  productId: string | null
  /** El nombre del producto (para decirlo), si es de un producto. */
  productName?: string | null
  groupKey: NotExchanged | null
  kind: ReturnRuleKind
  days: number | null
  condition: string | null
}

/** La recomendada: el punto de partida que la tienda revisa y cambia (tablero 03, A). */
export const RECOMMENDED: ReturnPolicy = {
  exchanges: true,
  exchangeDays: 7,
  exchangeCost: "shipping",
  exchangeFeeCents: 0,
  exchangeFeeAtStore: true,
  freeExchanges: 1,
  priceUp: "any",
  priceDown: "credit",
  returns: true,
  returnDays: 7,
  returnPickup: "customer",
  returnMoney: "credit",
  creditMonths: 6,
  refundWhen: "on_review",
  ...DEFAULT_STORE_WARRANTY,
  faultOffer: "choice",
  faultShipping: "store",
  faultWhen: "on_review",
  unused: true,
  withTag: true,
  withBox: false,
  byCourier: true,
  atStore: true,
  byAgency: false,
  note: null,
}

/**
 * Las políticas de las tiendas de demo y de la semilla, por rubro: la zapatería cobra el envío del
 * cambio desde el segundo y da saldo a favor o su dinero; la de ropa, la recomendada; la de belleza
 * no recibe devoluciones sin falla.
 */
export const DEMO_POLICIES: Record<ReturnRubro, ReturnPolicy> = {
  footwear: {
    ...RECOMMENDED,
    withTag: false,
    withBox: true,
    byAgency: true,
    returnMoney: "choice",
  },
  clothing: { ...RECOMMENDED, byAgency: true },
  cosmetics: {
    ...RECOMMENDED,
    withTag: false,
    withBox: true,
    returns: false,
    freeExchanges: 0,
    warrantyDuration: "P30D",
  },
  technology: { ...RECOMMENDED, withTag: false, withBox: true, returns: false },
  home: { ...RECOMMENDED, exchangeDays: 15, returnDays: 15, withTag: false, freeExchanges: 0 },
}

/** Lo que la tienda tiene en Entregas: solo se ofrecen las formas de devolver que existen. */
export interface StoreWays {
  courier: boolean
  store: boolean
  parcel: boolean
}

/**
 * La que le proponemos a una tienda según lo que vende y cómo entrega: por dónde vuelve sale de
 * Entregas, y «en su empaque original» si vende calzado o tecnología (por sus categorías).
 */
export function proposalFor(ways: StoreWays, categories: string[]): ReturnPolicy {
  const boxed = categories.some((c) => /calzad|zapat|zapatill|tecnolog|celular|electr/i.test(c))
  const anyWay = ways.courier || ways.store || ways.parcel
  return {
    ...RECOMMENDED,
    withTag: !boxed,
    withBox: boxed,
    byCourier: anyWay ? ways.courier : true,
    atStore: anyWay ? ways.store : true,
    byAgency: ways.parcel,
  }
}

export const NOT_EXCHANGED_NAMES: Record<NotExchanged, string> = {
  opened: "Cosmética abierta o usada",
  underwear: "Ropa interior y de baño",
  custom_made: "Lo hecho a medida",
  broken_seal: "Lo que tiene el sello roto",
}

export const MOTIVE_NAMES: Record<ReturnMotive, string> = {
  too_small: "Le queda chica",
  too_big: "Le queda grande",
  fault: "Vino fallado",
  unwanted: "Ya no lo quiere",
  other_model: "Prefiere otro modelo",
  color: "Prefiere otro color",
}

/** Lo que dice cada regla, con las mismas palabras de la política. */
export const RULE_WORDS: Record<Exclude<ReturnRuleKind, "days" | "condition">, string> = {
  none: "no tiene cambio ni devolución",
  exchange_only: "solo cambio",
  exchange_or_credit: "cambio, o devolución con saldo a favor",
}

const days = z.number().int().min(1, "Al menos 1 día").max(365, "Hasta 365 días")
const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Máximo ${max} caracteres`)
    .nullish()
    .transform((v) => v || null)

/** Los días de la garantía de la tienda (0: sin garantía), para comparar con un reclamo. */
export const policyFaultDays = (policy: Pick<ReturnPolicy, "warranty" | "warrantyDuration">) =>
  policy.warranty === "none" || !policy.warrantyDuration ? 0 : durationDays(policy.warrantyDuration)

/**
 * La copia en días que sigue en `fault_days` mientras la versión anterior del servidor la lee
 * (durante el despliegue): entre 1 y 730, que es lo que acepta su regla.
 */
export const faultDaysCopy = (policy: Pick<ReturnPolicy, "warranty" | "warrantyDuration">) =>
  Math.min(Math.max(policyFaultDays(policy), 1), 730)

/** Lo que guarda la pantalla: cada cosa elegida; lo escrito, solo en tres textos opcionales. */
export const policyInput = z.object({
  exchanges: z.boolean(),
  exchangeDays: days,
  exchangeCost: z.enum(EXCHANGE_COSTS),
  exchangeFeeCents: z.number().int().min(0).max(100_000_000),
  exchangeFeeAtStore: z.boolean(),
  freeExchanges: z.number().int().min(0).max(3),
  priceUp: z.enum(PRICE_UP_RULES),
  priceDown: z.enum(PRICE_DOWN_RULES),
  returns: z.boolean(),
  returnDays: days,
  returnPickup: z.enum(PICKUP_PAYERS),
  returnMoney: z.enum(RETURN_MONEY),
  creditMonths: z.union([z.literal(6), z.literal(12)]).nullable(),
  refundWhen: z.enum(REFUND_WHEN),
  warranty: z.enum(["custom", "none"]),
  warrantyDuration: durationInput.nullable().default(null),
  warrantyCovers: optionalText(300),
  faultOffer: z.enum(FAULT_OFFERS),
  faultShipping: z.enum(PICKUP_PAYERS),
  faultWhen: z.enum(REFUND_WHEN),
  unused: z.boolean(),
  withTag: z.boolean(),
  withBox: z.boolean(),
  byCourier: z.boolean(),
  atStore: z.boolean(),
  byAgency: z.boolean(),
  note: optionalText(300),
})

/** Guardar la política: toda, la parte que se revisó y si desde ahora la usa Sofi. */
export const policySaveInput = z.object({
  policy: policyInput,
  part: z.enum(POLICY_PARTS).nullish(),
  adopt: z.boolean().optional(),
})

/** Una regla de «Productos con otra regla», como la manda la pantalla. */
export const ruleInput = z
  .object({
    target: z.enum(["category", "product", "on_sale", "group"]),
    category: optionalText(60),
    productId: z.uuid("Elige el producto").nullish().transform((v) => v ?? null),
    groupKey: z
      .enum(NOT_EXCHANGED)
      .nullish()
      .transform((v) => v ?? null),
    kind: z.enum(RETURN_RULE_KINDS),
    days: days.nullish().transform((v) => v ?? null),
    condition: optionalText(200),
  })
  .superRefine((rule, ctx) => {
    if (rule.target === "category" && !rule.category)
      ctx.addIssue({ code: "custom", path: ["category"], message: "Elige la categoría" })
    if (rule.target === "product" && !rule.productId)
      ctx.addIssue({ code: "custom", path: ["productId"], message: "Elige el producto" })
    if (rule.target === "group" && !rule.groupKey)
      ctx.addIssue({ code: "custom", path: ["groupKey"], message: "Elige a qué aplica" })
    if (rule.kind === "days" && !rule.days)
      ctx.addIssue({ code: "custom", path: ["days"], message: "Elige el plazo" })
    if (rule.kind === "condition" && (rule.condition?.length ?? 0) < 3)
      ctx.addIssue({ code: "custom", path: ["condition"], message: "Escribe la condición" })
  })
  .transform((rule) => ({
    ...rule,
    category: rule.target === "category" ? rule.category : null,
    productId: rule.target === "product" ? rule.productId : null,
    groupKey: rule.target === "group" ? rule.groupKey : null,
    days: rule.kind === "days" ? rule.days : null,
    condition: rule.kind === "condition" ? rule.condition : null,
  }))

/** A quién se aplica una regla, para no guardar dos para lo mismo. */
const ruleTargetKey = (rule: Pick<ReturnRule, "target" | "category" | "productId" | "groupKey">) =>
  rule.target === "category"
    ? `category:${normal(rule.category)}`
    : rule.target === "product"
      ? `product:${rule.productId}`
      : rule.target === "group"
        ? `group:${rule.groupKey}`
        : "on_sale"

/**
 * Las reglas que se guardan: una por destino. Si llegan dos para lo mismo, queda la primera, que es
 * la que valía (`soldRuleOf` y `caseRuleOf` toman la primera): no se rechaza, para que una tienda que
 * ya tenga repetidas pueda seguir guardando.
 */
export const rulesInput = z.object({
  rules: z
    .array(ruleInput)
    .max(50, "Hasta 50 reglas")
    .transform((rules) => {
      const seen = new Set<string>()
      return rules.filter((rule) => {
        const key = ruleTargetKey(rule)
        if (seen.has(key)) return false
        seen.add(key)
        return true
      })
    }),
})

/** Lo que no se puede guardar, campo por campo. */
export function policyProblem(policy: ReturnPolicy): Record<string, string> | null {
  if (!policy.byCourier && !policy.atStore && !policy.byAgency)
    return { byCourier: "Elige al menos una forma en que lo devuelve" }
  if (policy.warranty === "custom" && !policy.warrantyDuration)
    return { warrantyDuration: "Elige hasta cuándo puede avisar" }
  // También apagado: la base lo exige siempre, y «Editar» en la tarjeta apagada guarda lo elegido.
  if (policy.exchangeCost === "fee" && policy.exchangeFeeCents <= 0)
    return { exchangeFeeCents: "Escribe cuánto cuesta cada cambio" }
  return null
}

/**
 * Si la nota dice algo que la política no da (ofrece devolver dinero con «Devolución de su dinero»
 * en «No», o cambios sin cambio): se avisa, guardar no se traba, vale lo elegido y esa nota no se
 * muestra ni la dice Sofi hasta que se arregle (tablero 03, P).
 */
export function noteProblem(policy: ReturnPolicy): string | null {
  const note = policy.note?.toLocaleLowerCase("es") ?? ""
  if (!note) return null
  if (!givesRefund(policy) && /devol\w*\s+(?:\w+\s+){0,2}(dinero|plata)|reembols/.test(note))
    return "Tu nota ofrece devolver dinero, y tu devolución no devuelve dinero. Mientras tanto, esta nota no se muestra."
  if (
    !policy.exchanges &&
    /\bcambi(o|os|amos|ar|arlo|arla)\b/.test(note) &&
    !/no (hacemos|aceptamos) cambios/.test(note)
  )
    return "Tu nota habla de cambios, y «Cambio» está en «No». Mientras tanto, esta nota no se muestra."
  return null
}

/* ------------------------------------------------------------------- las reglas */

/** Cómo la nombra la tienda: «Ropa interior», «Lo que se vendió en oferta». */
export function ruleLabel(rule: ReturnRule): string {
  if (rule.target === "on_sale") return "Lo que se vendió en oferta"
  if (rule.target === "group" && rule.groupKey) return NOT_EXCHANGED_NAMES[rule.groupKey]
  if (rule.target === "product") return rule.productName ?? "Un producto"
  return rule.category ?? ""
}

/** Lo que dice la regla: «no tiene cambio ni devolución», «solo cambio», «hasta 15 días». */
export function ruleWords(
  rule: Pick<ReturnRule, "kind" | "days" | "condition">,
  policy?: Pick<ReturnPolicy, "returns" | "returnMoney">,
): string {
  // Otro plazo para lo que la política ya da (cambio, saldo a favor o su dinero): no suma líneas.
  if (rule.kind === "days") return `su plazo es de ${rule.days} días`
  if (rule.kind === "condition") return `«${rule.condition}»`
  // Si la devolución no deja saldo a favor, la regla no lo promete: `checkPolicy` solo da el cambio.
  if (rule.kind === "exchange_or_credit" && policy && !givesCredit(policy))
    return RULE_WORDS.exchange_only
  return RULE_WORDS[rule.kind]
}

const normal = (text: string | null | undefined) =>
  (text ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("es").trim()

/**
 * La regla de un producto el día que se vende (la que se copia en la línea): la suya, o la de su
 * categoría. La de oferta y las de antes se miran en el caso.
 */
export function soldRuleOf(
  rules: ReturnRule[],
  item: { productId: string; productName: string; category: string | null },
): SoldReturnRule {
  const own = rules.find((r) => r.target === "product" && r.productId === item.productId)
  const ofCategory = item.category
    ? rules.find((r) => r.target === "category" && normal(r.category) === normal(item.category))
    : undefined
  const rule = own ?? ofCategory
  if (!rule) return { kind: "store" }
  return {
    kind: rule.kind,
    days: rule.days,
    condition: rule.condition,
    label: own ? item.productName : rule.category,
  }
}

/** La regla que vale en un caso: la de la venta, o la de hoy si se vendió antes; después oferta y grupo. */
export function caseRuleOf(
  rules: ReturnRule[],
  sold: SoldReturnRule | null,
  facts: { onSale: boolean; notChangeable: NotExchanged | null },
): AppliedRule | null {
  if (sold && sold.kind !== "store")
    return {
      kind: sold.kind,
      days: sold.days ?? null,
      condition: sold.condition ?? null,
      label: sold.label ?? "Este producto",
    }
  const onSale = facts.onSale ? rules.find((r) => r.target === "on_sale") : undefined
  if (onSale) return { ...onSale, label: ruleLabel(onSale) }
  const group = facts.notChangeable
    ? rules.find((r) => r.target === "group" && r.groupKey === facts.notChangeable)
    : undefined
  if (group) return { ...group, label: ruleLabel(group) }
  return null
}

/** La regla que se aplica a un caso, ya resuelta. */
export interface AppliedRule {
  kind: ReturnRuleKind
  days: number | null
  condition: string | null
  label: string
}

const STRICT: Record<ReturnRuleKind, number> = {
  none: 0,
  exchange_only: 1,
  exchange_or_credit: 2,
  days: 3,
  condition: 4,
}

/** Si vuelven varios productos con reglas distintas, vale la más estricta. */
export function strictest(rules: (AppliedRule | null)[]): AppliedRule | null {
  const list = rules.filter((r): r is AppliedRule => r !== null)
  if (list.length === 0) return null
  return list.reduce((a, b) =>
    STRICT[b.kind] < STRICT[a.kind] ||
    (a.kind === "days" && b.kind === "days" && (b.days ?? 0) < (a.days ?? 0))
      ? b
      : a,
  )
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
  way: ReturnWay
  /** Lo que vuelve, a lo que se pagó. */
  backCents: number
  /** Lo que se lleva, al precio del cambio (0 en una devolución). */
  takesCents: number
  /** Lo que cuesta el viaje (el mismo del envío de ida); 0 si lo trae a la tienda. */
  tripCents: number
  /** Cuántos cambios tuvo ya este pedido (los primeros pueden ir gratis). */
  exchangesBefore: number
  /** Lo que pidió llevarse y no hay (en palabras). */
  short: string[]
  /** La regla de «Productos con otra regla» que vale para lo que vuelve (sin falla). */
  rule?: AppliedRule | null
  /**
   * El plazo de la garantía con que se vendió lo que vuelve, en días (copiada en su línea: 0 es que se
   * vendió sin garantía). Nulo: el pedido es anterior y vale la de la tienda de hoy.
   */
  warrantyDays?: number | null
  /** La clienta tiene ficha: el saldo a favor va en ella. */
  hasCustomer: boolean
  /** Lo que eligió: saldo a favor o su dinero. */
  wants: "original_method" | "store_credit" | null
}

export type OutsideCode =
  | "no_policy"
  | "past_deadline"
  | "no_warranty"
  | "no_exchanges"
  | "no_returns"
  | "not_exchangeable"
  | "rule_exchange_only"
  | "lower_value"
  | "fault_exchange_only"
  | "fault_review"
  | "no_customer_credit"
  | "way_not_allowed"

export interface PolicyCheck {
  inside: boolean
  /** Por qué queda fuera, con sus números: «Pasó el plazo: 12 días de 7». */
  outside: { code: OutsideCode; text: string } | null
  days: number
  /** El plazo que aplica: el del cambio, el del saldo, el de su dinero o el de la garantía. */
  limitDays: number
  fault: boolean
  /** La línea de la política que vale: cambio, saldo a favor o su dinero (null: con falla o fuera). */
  line?: "exchange" | "credit" | "refund" | null
  /** Quién paga el envío (o el recojo). */
  shippingPayer: "store" | "customer"
  /** Lo que paga la clienta de envío: en un cambio se cobra; en una devolución se descuenta. */
  shippingCents: number
  /** El envío que entra en el pedido del cambio (0: lo pone la tienda o lo paga ella a la empresa). */
  chargedCents: number
  /** El monto fijo por cambio que entra en el pedido del cambio. */
  feeCents?: number
  /** Lo que se lleva menos lo que vuelve: más de 0 se cobra, menos de 0 es a favor de ella. */
  differenceCents: number
  /** Lo que la clienta paga: la diferencia, su envío y el monto por cambio. */
  dueCents: number
  /** Lo que vuelve a la clienta: la devolución (menos su recojo) o lo que cuesta menos. */
  moneyCents: number
  /** Lo que cuesta menos y la tienda eligió no devolver. */
  keptCents?: number
  /** Cómo vuelve, si vuelve algo: su dinero o saldo a favor. */
  money: "original_method" | "store_credit" | null
  /** Saldo a favor y su dinero están en «Sí» y ella no eligió: Sofi le ofrece las dos. */
  moneyChoice: boolean
  /** Pidió lo que la tienda no da (su dinero) y se le ofrece lo que sí (saldo a favor). */
  wantRefused?: boolean
  /** Cuándo vuelve el dinero en este caso. */
  moneyWhen: (typeof REFUND_WHEN)[number]
  /** Lo que pidió no está: lo que Sofi ofrece, en el orden de la pantalla. */
  noStock: NoStockOffer[] | null
  creditMonths: number | null
  /** La condición de la regla del producto, tal cual: la mira una persona al revisar. */
  condition?: string | null
  ruleLabel?: string | null
}

export type NoStockOffer = "other" | "store_credit" | "return"

const WAY_ALLOWED: Record<ReturnWay, keyof ReturnPolicy> = {
  pickup: "byCourier",
  store: "atStore",
  agency: "byAgency",
}

/**
 * Evalúa un caso con la política: si está dentro o fuera (y por qué, con números), qué línea vale,
 * quién paga el envío, el monto por cambio, la diferencia, lo que vuelve a la clienta y cómo, y qué
 * se ofrece si no hay stock. Es la única cuenta: la usan Sofi, «Te toca» y la página del caso.
 * `adopted` falso: la tienda todavía no tocó «Usar esta política» y nada se promete.
 */
export function checkPolicy(
  policy: ReturnPolicy,
  facts: CaseFacts,
  adopted = true,
): PolicyCheck {
  const fault = facts.motive === "fault"
  const rule = fault ? null : (facts.rule ?? null)
  const ruleDays = rule?.kind === "days" ? rule.days : null
  const canCredit = facts.hasCustomer
  // Una devolución sin falla: saldo a favor o su dinero, según lo que da la tienda, la regla y el plazo.
  const creditOk = givesCredit(policy) && (!rule || !["none", "exchange_only"].includes(rule.kind))
  const refundOk =
    givesRefund(policy) &&
    (!rule || !["none", "exchange_only", "exchange_or_credit"].includes(rule.kind))
  const creditDays = ruleDays ?? policy.returnDays
  const refundDays = ruleDays ?? policy.returnDays
  const creditOpen = creditOk && facts.days <= creditDays
  const refundOpen = refundOk && facts.days <= refundDays
  let line: PolicyCheck["line"] = null
  let wantRefused = false
  if (!fault && facts.kind === "exchange") line = "exchange"
  else if (!fault) {
    if (facts.wants === "original_method" && refundOpen) line = "refund"
    else if (facts.wants === "store_credit" && creditOpen) line = "credit"
    else if (creditOpen && refundOpen) line = facts.wants === "original_method" ? "refund" : "credit"
    else if (creditOpen) line = "credit"
    else if (refundOpen) line = "refund"
    // Pidió su dinero y lo que vale es el saldo a favor: Sofi le dice que el dinero no.
    wantRefused = facts.wants === "original_method" && line === "credit"
  }
  const limitDays = fault
    ? (facts.warrantyDays ?? policyFaultDays(policy))
    : facts.kind === "exchange"
      ? (ruleDays ?? policy.exchangeDays)
      : line === "refund"
        ? refundDays
        : line === "credit"
          ? creditDays
          : Math.max(creditOk ? creditDays : 0, refundOk ? refundDays : 0)
  const outside = adopted
    ? outsideOf(policy, facts, { fault, rule, line, limitDays, creditOk, refundOk, canCredit })
    : { code: "no_policy" as const, text: "La tienda todavía no eligió su política de cambios" }
  // El costo de un cambio sin falla: gratis, el envío del cambio o un monto fijo; los primeros de
  // cada pedido pueden ir gratis.
  const firstFree = facts.exchangesBefore < policy.freeExchanges
  const trip = facts.way === "store" ? 0 : facts.tripCents
  let storePays: boolean
  let feeCents = 0
  if (fault) storePays = policy.faultShipping === "store"
  else if (facts.kind === "exchange") {
    storePays =
      policy.exchangeCost === "free" || policy.exchangeCost === "fee" || firstFree
    if (policy.exchangeCost === "fee" && !firstFree)
      feeCents = facts.way === "store" && !policy.exchangeFeeAtStore ? 0 : policy.exchangeFeeCents
  } else storePays = policy.returnPickup === "store"
  const shippingCents = storePays ? 0 : trip
  // Lo que entra en la cuenta del cambio: el envío por una empresa de envíos de una devolución lo
  // paga ella a la empresa, no a la tienda.
  const charged = facts.way === "agency" && facts.kind === "return" ? 0 : shippingCents
  const takes = facts.kind === "exchange" ? facts.takesCents : 0
  const differenceCents = facts.kind === "exchange" ? facts.takesCents - facts.backCents : 0
  // Una sola cifra, la misma que el total del pedido del cambio: lo que se lleva, el envío que paga
  // ella y el monto por cambio, menos lo que vuelve. Más de 0 lo paga; menos de 0 es a favor de ella.
  let net = takes + charged + feeCents - facts.backCents
  let keptCents = 0
  if (facts.kind === "exchange" && !fault && net < 0 && policy.priceDown === "keep") {
    keptCents = -net
    net = 0
  }
  const moneyCents = Math.max(-net, 0)
  // Adónde va lo que vuelve: en un cambio más barato, como eligió la tienda; en una devolución, la
  // línea que vale (o lo que eligió ella si vino fallado).
  let money: PolicyCheck["money"] = null
  if (moneyCents > 0) {
    const wanted: "original_method" | "store_credit" =
      facts.kind === "exchange" && !fault
        ? policy.priceDown === "refund"
          ? "original_method"
          : "store_credit"
        : fault
          ? (facts.wants ?? "original_method")
          : line === "credit"
            ? "store_credit"
            : "original_method"
    // Sin ficha no hay dónde guardar el saldo: lo que cuesta menos vuelve por su medio (una
    // devolución sin ficha y solo con saldo queda fuera: la ve una persona).
    money = wanted === "store_credit" && !canCredit ? "original_method" : wanted
  }
  const moneyChoice =
    moneyCents > 0 &&
    !fault &&
    facts.kind === "return" &&
    creditOpen &&
    refundOpen &&
    !facts.wants &&
    canCredit
  const when = fault ? policy.faultWhen : policy.refundWhen
  const moneyWhen = when === "fault_photo" && !(fault && facts.photo) ? "on_review" : when
  const lacking = facts.kind === "exchange" && facts.short.length > 0
  return {
    inside: outside === null,
    outside,
    days: facts.days,
    limitDays,
    fault,
    line,
    shippingPayer: storePays || trip === 0 ? "store" : "customer",
    shippingCents,
    chargedCents: charged,
    feeCents,
    differenceCents,
    dueCents: Math.max(net, 0),
    moneyCents,
    keptCents,
    money,
    moneyChoice,
    wantRefused,
    moneyWhen,
    noStock: lacking
      ? (
          [
            "other",
            creditOk && canCredit ? "store_credit" : null,
            refundOk ? "return" : null,
          ] as (NoStockOffer | null)[]
        ).filter((o): o is NoStockOffer => o !== null)
      : null,
    creditMonths: policy.creditMonths,
    condition: rule?.kind === "condition" ? rule.condition : null,
    ruleLabel: rule?.label ?? null,
  }
}

function outsideOf(
  policy: ReturnPolicy,
  facts: CaseFacts,
  ctx: {
    fault: boolean
    rule: AppliedRule | null
    line: PolicyCheck["line"]
    limitDays: number
    creditOk: boolean
    refundOk: boolean
    canCredit: boolean
  },
): PolicyCheck["outside"] {
  const { fault, rule, line, limitDays } = ctx
  if (!policy[WAY_ALLOWED[facts.way]] as boolean)
    return { code: "way_not_allowed", text: WAY_REFUSED[facts.way] }
  if (fault) {
    if (limitDays === 0) return { code: "no_warranty", text: "Este producto se vende sin garantía" }
    if (facts.days > limitDays)
      return { code: "past_deadline", text: `Pasó la garantía: ${facts.days} días de ${limitDays}` }
    if (policy.faultOffer === "review")
      return { code: "fault_review", text: "Si vino fallado, lo revisa una persona de la tienda" }
    if (policy.faultOffer === "exchange_only" && facts.kind === "return")
      return { code: "fault_exchange_only", text: "Si vino fallado, la tienda lo cambia" }
    return null
  }
  if (rule?.kind === "none")
    return { code: "not_exchangeable", text: `${rule.label}: no tiene cambio ni devolución` }
  if (facts.kind === "exchange") {
    if (!policy.exchanges) return { code: "no_exchanges", text: "La tienda no hace cambios" }
    if (facts.days > limitDays)
      return { code: "past_deadline", text: `Pasó el plazo: ${facts.days} días de ${limitDays}` }
    if (policy.priceUp === "same_or_more" && facts.takesCents < facts.backCents)
      return {
        code: "lower_value",
        text: "El cambio es por uno de igual o mayor valor",
      }
    return null
  }
  if (rule?.kind === "exchange_only")
    return { code: "rule_exchange_only", text: `${rule.label}: solo cambio` }
  if (!ctx.creditOk && !ctx.refundOk)
    return {
      code: "no_returns",
      text: "La tienda no devuelve dinero ni da saldo a favor por devolverlo",
    }
  if (line === null)
    return { code: "past_deadline", text: `Pasó el plazo: ${facts.days} días de ${limitDays}` }
  if (line === "credit" && !ctx.canCredit)
    return {
      code: "no_customer_credit",
      text: "Sin ficha de la clienta no hay dónde dejar su saldo a favor",
    }
  return null
}

const WAY_REFUSED: Record<ReturnWay, string> = {
  pickup: "La tienda no recoge: lo traen a la tienda o por una empresa de envíos",
  store: "La tienda no recibe en su local",
  agency: "La tienda no recibe por una empresa de envíos",
}

/* ---------------------------------------------------------- lo que lee la clienta */

export interface CustomerLine {
  key: "exchange" | "return" | "fault"
  on: boolean
  /** «Cambio», «Devolución», «Si vino fallado». */
  title: string
  /** «hasta 7 días», «hasta 3 meses»; null si está en «No». */
  until: string | null
  /** La frase, con lo que cuesta entre `**`. */
  text: string
  /** La segunda línea, más chica (la diferencia de precio). */
  more: string | null
}

/**
 * La garantía de un producto como la lee la clienta (tablero 04): su nombre, su plazo (la suya o, si
 * dice «la de la tienda», la de la tienda) y qué le ofrecen. `on` falso: se vende sin garantía.
 */
export interface CustomerWarranty {
  name: string
  on: boolean
  until: string | null
  text: string
  more: string | null
}

export interface CustomerPolicy {
  /** El titular de la tienda en línea y del carrito: «Cambio hasta 7 días · el primero, gratis». */
  headline: string | null
  lines: CustomerLine[]
  /**
   * La garantía producto por producto: en el pedido y en la ficha, la de lo que compró (reemplaza la
   * línea de la tienda); en la página «Garantía», los que tienen otra. Nulo: solo la de la tienda.
   */
  warranties: CustomerWarranty[] | null
  how: string
  rules: string | null
  note: string | null
  footer: string
}

/** Lo que se sabe del envío al decirlo: en el pedido, su número; en la tienda en línea, nada. */
export interface ShippingKnown {
  currency: string
  /** El envío normal de este pedido; null: aún no se sabe su zona. */
  tripCents: number | null
}

const ORDINALS = ["primero", "segundo", "tercero", "cuarto"]

function exchangeCostText(policy: ReturnPolicy, known: ShippingKnown): string {
  const money = (cents: number) => formatMoney(cents, known.currency)
  const trip = known.tripCents ? ` (${money(known.tripCents)})` : ""
  const free = policy.freeExchanges
  const first =
    free === 1
      ? "El primer cambio de cada pedido es gratis."
      : `Los primeros ${free} cambios de cada pedido son gratis.`
  const fromNext = `Desde el ${ORDINALS[free] ?? `${free + 1}.º`},`
  if (policy.exchangeCost === "free") return "**Cambiar es gratis**: el envío lo ponemos nosotros."
  if (policy.exchangeCost === "fee") {
    const fee = `**${money(policy.exchangeFeeCents)}**`
    const store = policy.atStore && !policy.exchangeFeeAtStore ? " Si lo traes a la tienda, no pagas nada." : ""
    return free > 0
      ? `${first} ${fromNext} cada cambio cuesta ${fee}; no pagas envío aparte.${store}`
      : `Cada cambio cuesta ${fee}; no pagas envío aparte.${store}`
  }
  const store = policy.atStore ? " Si lo traes a la tienda, no pagas nada." : ""
  return free > 0
    ? `${first} ${fromNext} pagas el envío del cambio: lo mismo que tu envío normal${trip}.`
    : `El envío del cambio lo pagas **tú**: lo mismo que tu envío normal${trip}.${store}`
}

function priceText(policy: ReturnPolicy): string {
  if (policy.priceUp === "same_or_more")
    return "Lo cambias por uno de igual o mayor valor; si cuesta más, pagas la diferencia."
  const down = {
    credit: "si cuesta menos, te queda saldo a favor",
    refund: "si cuesta menos, te devolvemos la diferencia",
    keep: "si cuesta menos, la diferencia no se devuelve",
  }[policy.priceDown]
  return `Si lo nuevo cuesta más, pagas la diferencia; ${down}.`
}

function pickupText(
  policy: ReturnPolicy,
  payer: ReturnPolicy["returnPickup"],
  known: ShippingKnown,
  of: string,
): string {
  if (!policy.byCourier) return ""
  if (payer === "store") return " Si lo recogemos en tu casa, el recojo es gratis."
  const trip = known.tripCents ? ` (${formatMoney(known.tripCents, known.currency)})` : ""
  return ` Si lo recogemos en tu casa, el envío del recojo${trip} se descuenta${of}.`
}

/** La devolución: lo que recupera (saldo a favor, su dinero o ella elige) y el recojo. */
function returnText(policy: ReturnPolicy, known: ShippingKnown): string {
  const months = policy.creditMonths ? `vale ${policy.creditMonths} meses` : "no vence"
  const back =
    policy.returnMoney === "credit"
      ? `te queda lo que pagaste por el producto como **saldo a favor** para otra compra (${months})`
      : policy.returnMoney === "refund"
        ? "te devolvemos **lo que pagaste por el producto**"
        : `recuperas lo que pagaste por el producto: tú eliges **saldo a favor** para otra compra (${months}) o **tu dinero**`
  const shipping = policy.returnMoney === "credit" ? "" : " El envío de tu compra no se devuelve."
  const of = policy.returnMoney === "credit" ? " de tu saldo" : " de lo que recuperas"
  return `Nos lo devuelves y ${back}.${shipping}${pickupText(policy, policy.returnPickup, known, of)}`
}

/** «sin uso», «con su etiqueta», «en su empaque original». */
function conditionsOf(policy: ReturnPolicy): string[] {
  return [
    policy.unused ? "sin uso" : null,
    policy.withTag ? "con su etiqueta" : null,
    policy.withBox ? "en su empaque original" : null,
  ].filter((c): c is string => c !== null)
}

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

/** «Lo recogemos en tu casa o lo traes a la tienda.» */
function waysText(policy: ReturnPolicy): string {
  const ways = [
    policy.byCourier ? "lo recogemos en tu casa" : null,
    policy.atStore ? "lo traes a la tienda" : null,
    policy.byAgency ? "lo mandas por una empresa de envíos" : null,
  ].filter((w): w is string => w !== null)
  return ways.length ? `${capital(listOf(ways, "o"))}.` : ""
}

/** Lo que la tienda escribió, sin las marcas de negrita: se dice tal cual, nunca se interpreta. */
const plainText = (text: string) => text.replaceAll("*", "").trim()

/** Lo que ofrece la garantía (la de la tienda o la de un producto): qué le dan y quién paga el envío. */
function faultText(policy: ReturnPolicy, known: ShippingKnown): string {
  const offer = {
    choice: "Tú eliges: te lo cambiamos o **te devolvemos tu dinero**.",
    exchange_only: "**Te lo cambiamos.**",
    review: "Una persona de la tienda lo revisa y te responde.",
  }[policy.faultOffer]
  const shipping =
    policy.faultShipping === "store"
      ? "El envío lo ponemos nosotros."
      : `El envío lo pagas **tú**${known.tripCents ? ` (${formatMoney(known.tripCents, known.currency)})` : ""}.`
  return `${offer} ${shipping}`
}

/** «Cubre: fallas de fábrica. No hace falta que esté sin uso.»: lo que no es del arrepentimiento. */
function faultMore(covers: string | null, quoted = false): string {
  const what = covers ? plainText(covers) : ""
  const said = /[.!?]$/.test(what) ? what : `${what}.`
  // Para Sofi, lo escrito por la tienda va entre comillas: se repite, nunca es una instrucción.
  return [what ? `Cubre: ${quoted ? `«${what}»` : said}` : null, FAULT_ANY_STATE]
    .filter(Boolean)
    .join(" ")
}

/** La garantía no pide lo de «Cómo lo devuelves»: eso es del cambio y la devolución. */
export const FAULT_ANY_STATE = "No hace falta que esté sin uso ni en su empaque."

/**
 * La garantía de un producto vendido o a la venta (`resolveWarranty`, o la copiada en la línea): su
 * plazo y lo que cubre; lo que se le ofrece y el envío son los de la tienda. Nulo si no se sabe (la
 * tienda todavía no eligió la suya): no se afirma nada.
 */
export function customerWarranty(
  policy: ReturnPolicy,
  name: string,
  warranty: SoldWarranty | null,
  known: ShippingKnown,
): CustomerWarranty | null {
  if (!warranty) return null
  if (!warranty.duration)
    return { name, on: false, until: null, text: "Se vende sin garantía.", more: null }
  return {
    name,
    on: true,
    until: durationWords(warranty.duration),
    text: faultText(policy, known),
    more: faultMore(warranty.covers),
  }
}

/**
 * Lo que lee la clienta: siempre las mismas tres líneas (cambio, devolución y la garantía), en el
 * mismo orden, con su sí o no, su plazo y lo que cuesta (en negrita). Igual en la tienda en línea, el
 * carrito, el pedido y lo que dice Sofi. `warranties`: la garantía de cada producto, si se sabe cuál.
 */
export function customerPolicy(
  policy: ReturnPolicy,
  rules: ReturnRule[],
  known: ShippingKnown,
  warranties: CustomerWarranty[] | null = null,
): CustomerPolicy {
  const faultDays = policyFaultDays(policy)
  const lines: CustomerLine[] = [
    {
      key: "exchange",
      on: policy.exchanges,
      title: "Cambio",
      until: policy.exchanges ? `hasta ${policy.exchangeDays} días` : null,
      text: policy.exchanges ? exchangeCostText(policy, known) : "No hacemos cambios.",
      more: policy.exchanges ? priceText(policy) : null,
    },
    {
      key: "return",
      on: policy.returns,
      title: "Devolución",
      until: policy.returns ? `hasta ${policy.returnDays} días` : null,
      text: policy.returns ? returnText(policy, known) : "No hacemos devoluciones.",
      more: null,
    },
    {
      key: "fault",
      on: faultDays > 0,
      title: "Garantía",
      until:
        faultDays > 0 && policy.warrantyDuration ? durationWords(policy.warrantyDuration) : null,
      text:
        faultDays > 0
          ? faultText(policy, known)
          : "Estos productos no tienen garantía de la tienda.",
      more: faultDays > 0 ? faultMore(policy.warrantyCovers) : null,
    },
  ]
  const conditions = conditionsOf(policy)
  const how = [
    conditions.length ? `${capital(listOf(conditions))}.` : "",
    waysText(policy),
    policy.exchanges && policy.byCourier
      ? "En un cambio, recogemos lo anterior cuando te llevamos lo nuevo."
      : "",
  ]
    .filter(Boolean)
    .join(" ")
  const ruleList = rules.map((r) => `${ruleLabel(r)}: ${ruleWords(r, policy)}.`)
  const free = policy.freeExchanges
  const headline = policy.exchanges
    ? `Cambio hasta ${policy.exchangeDays} días${
        policy.exchangeCost === "free"
          ? " · gratis"
          : free === 1
            ? " · el primero, gratis"
            : free > 1
              ? ` · los primeros ${free}, gratis`
              : ""
      }`
    : null
  return {
    headline,
    lines,
    warranties: warranties && warranties.length > 0 ? warranties : null,
    how,
    rules: ruleList.length ? ruleList.join(" ") : null,
    note: policy.note && !noteProblem(policy) ? policy.note : null,
    footer: "Los días cuentan desde que recibes tu pedido.",
  }
}

/** Las tres líneas en texto, sin negritas: lo que cita Sofi cuando le preguntan. */
export function policyLines(policy: ReturnPolicy, rules: ReturnRule[], currency: string): string[] {
  const read = customerPolicy(policy, rules, { currency, tripCents: null })
  const plain = (text: string) => text.replaceAll("**", "")
  const said = (l: CustomerLine) =>
    `${l.on ? "✓" : "✕"} ${l.title}${l.until ? ` · ${l.until}` : ""}. ${plain(l.text)}${l.more ? ` ${l.more}` : ""}`
  // La garantía va aparte: es si le llegó fallado, y «Cómo lo devuelves» no la toca (tablero 03).
  return [
    "Si no te quedó o no te gustó:",
    ...read.lines.filter((l) => l.key !== "fault").map(said),
    read.how ? `Cómo lo devuelves: ${read.how}` : null,
    read.rules ? `Productos con otra regla: ${read.rules}` : null,
    "Si te llegó fallado:",
    ...read.lines
      .filter((l) => l.key === "fault")
      .map((l) => said(l.on ? { ...l, more: faultMore(policy.warrantyCovers, true) } : l)),
    read.footer,
    read.note ? `Nota de la tienda: «${read.note}»` : null,
  ].filter((line): line is string => line !== null)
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
  /** Cómo le devuelve el dinero por su medio: «Yape», «tu tarjeta». */
  medium: string
  /** El viaje, si lo recoge el repartidor: quién, qué día y la franja. */
  pickup: { courier: string | null; day: string | null; slot: string | null } | null
  /** Por una empresa de envíos: cuál (si se sabe). */
  agency: string | null
  /** La casilla de Configuración › Sofi: marcada, una persona lo confirma. */
  personApproves: boolean
}

/** «Pasó el plazo…» → «pasó el plazo…», para seguir una frase. */
export const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)

/** Cómo termina lo que Sofi le dice: lo aprueba una persona, o ya quedó (Sofi sola). */
export const PERSON_WORDS = "Una persona del equipo lo confirma y te aviso por aquí."
export const DONE_WORDS = "¡Listo, ya quedó!"

export const listOf = (items: string[], joiner = "y") =>
  items.length <= 1
    ? (items[0] ?? "")
    : `${items.slice(0, -1).join(", ")} ${joiner} ${items.at(-1)}`

const NO_STOCK_WORDS: Record<NoStockOffer, string> = {
  other: "otra talla, otro color u otro producto",
  store_credit: "dejarte lo que pagaste como saldo a favor",
  return: "la devolución de tu dinero",
}

/** Lo que Sofi dice cuando queda fuera, con las palabras de la línea que no se da. */
function outsideWords(policy: ReturnPolicy, check: PolicyCheck, ctx: WordsContext): string {
  const n = firstName(ctx.customerName)
  const code = check.outside?.code
  if (code === "no_policy")
    return `Gracias, ${n}. Lo consulto con la tienda y te aviso por aquí.`
  if (code === "fault_review")
    return `Qué pena, ${n}. Gracias por avisarnos. Una persona de la tienda lo revisa y te responde por aquí.`
  // Lo que sí da la tienda, con las palabras de su política (tablero 06, chats 6 y 10).
  const offers: string[] = []
  if (code === "no_returns" || code === "no_customer_credit" || code === "rule_exchange_only")
    if (policy.exchanges) offers.push("Sí te lo puedo cambiar.")
  if (code === "no_exchanges") {
    const give = [
      givesCredit(policy) ? "dejarte lo que pagaste como saldo a favor para otra compra" : null,
      givesRefund(policy) ? "devolverte tu dinero" : null,
    ].filter((o): o is string => o !== null)
    if (give.length) offers.push(`Si lo devuelves, te puedo ${listOf(give, "o")}.`)
  }
  const why =
    code === "past_deadline"
      ? `${check.fault ? "la garantía es" : "el plazo es"} hasta ${check.limitDays} días después de la entrega, y ya pasaron ${check.days}`
      : code === "no_returns"
        ? "no devolvemos dinero ni damos saldo a favor por devolverlo"
        : code === "no_exchanges"
          ? "no hacemos cambios"
          : lowerFirst(check.outside?.text ?? "")
  return [
    `Te entiendo, ${n}. En ${ctx.storeName} ${why}.`,
    offers.join(" "),
    "Si quieres, le paso tu caso a una persona del equipo para que lo vea.",
  ]
    .filter(Boolean)
    .join(" ")
}

/**
 * Lo que Sofi le dice a la clienta de su caso, según la política: frases fijas con los números de
 * la evaluación, con las mismas palabras que lee en la tienda (cambio, saldo a favor, devolución de
 * tu dinero, si vino fallado). Sofi lo dice con su tono, pero no agrega nada que no esté aquí.
 */
export function sofiWords(policy: ReturnPolicy, check: PolicyCheck, ctx: WordsContext): string {
  const n = firstName(ctx.customerName)
  const money = (cents: number) => formatMoney(cents, ctx.currency)
  if (check.outside) return outsideWords(policy, check, ctx)
  const parts: string[] = []
  parts.push(check.fault ? `Qué pena, ${n}. Gracias por avisarnos.` : `¡Claro, ${n}!`)
  if (check.wantRefused)
    parts.push(`En ${ctx.storeName} no devolvemos dinero, pero te queda como saldo a favor.`)
  parts.push(
    check.fault
      ? `Vino fallado y estás dentro de los ${check.limitDays} días de la garantía.`
      : `Estás dentro de los ${check.limitDays} días.`,
  )
  if (check.fault && policy.warrantyCovers)
    parts.push(`La garantía de la tienda cubre: «${policy.warrantyCovers}»`)
  const conditions = conditionsOf(policy)
  if (conditions.length && !check.fault) parts.push(`Tiene que estar ${listOf(conditions)}.`)
  if (check.condition)
    parts.push(
      `${check.ruleLabel ?? "Este producto"} se cambia así: «${check.condition}». Una persona lo revisa cuando llegue.`,
    )
  // Sin stock no se promete el viaje ni el costo de algo que no hay: ofrece lo que da la política.
  if (check.noStock) {
    parts.push(
      `No me queda lo que pediste. Te puedo ofrecer ${listOf(check.noStock.map((o) => NO_STOCK_WORDS[o]), "o")}. ¿Qué prefieres?`,
    )
    return parts.join(" ")
  }
  const fee = check.feeCents ?? 0
  const cheaper = Math.max(0, -check.differenceCents)
  const keep = policy.priceDown === "keep"
  const moneyWords = (): string => {
    const back =
      check.moneyWhen === "on_review"
        ? "cuando lo recibamos y lo revisemos"
        : check.moneyWhen === "on_pickup"
          ? "al recogerlo"
          : "al aprobarlo"
    const credit = `${money(check.moneyCents)} como saldo a favor para otra compra${check.creditMonths ? ` (vale ${check.creditMonths} meses)` : ""}`
    if (check.moneyChoice)
      return `Tú eliges: te quedan ${credit}, o te devolvemos ${money(check.moneyCents)} por ${ctx.medium}. ¿Qué prefieres?`
    return check.money === "store_credit"
      ? `Te quedan ${credit}.`
      : `Te devolvemos ${money(check.moneyCents)} por ${ctx.medium} ${back}.`
  }
  if (check.differenceCents > 0)
    parts.push(
      `Cuesta ${money(check.differenceCents)} más${check.dueCents > check.differenceCents ? ` y ${money(check.dueCents - check.differenceCents)} ${fee > 0 ? "del cambio" : "del envío"}` : ""}: te mando tu enlace de pago por ${money(check.dueCents)}.`,
    )
  else if (cheaper > 0 && (fee > 0 || keep)) {
    // Lo nuevo cuesta menos y hay monto por cambio, o la diferencia no se devuelve: se dicen los dos
    // números, para que cuadre con lo que vuelve o con su enlace.
    const head = `Lo nuevo cuesta ${money(cheaper)} menos${fee > 0 ? ` y el cambio cuesta ${money(fee)}` : ""}`
    if (check.dueCents > 0)
      parts.push(`${head}: te mando tu enlace de pago por ${money(check.dueCents)}.`)
    else if (keep) parts.push(`${head}: ${fee > 0 ? "lo que sobra" : "esa diferencia"} no se devuelve.`)
    else parts.push(`${head}.`)
    if (!keep && check.moneyCents > 0) parts.push(moneyWords())
  } else if (check.moneyCents > 0) parts.push(moneyWords())
  else if (check.differenceCents === 0 && ctx.takes) parts.push("Cuesta lo mismo.")
  if (fee > 0 && check.differenceCents === 0 && check.dueCents > 0)
    parts.push(`El cambio cuesta ${money(fee)}: lo pagas en tu enlace de pago.`)
  else if (ctx.takes && !check.fault && check.shippingCents === 0 && fee === 0 && check.differenceCents <= 0)
    parts.push(
      check.line === "exchange" && policy.exchangeCost !== "free"
        ? "Es tu primer cambio de este pedido: es gratis."
        : "Cambiar es gratis.",
    )
  if (check.shippingPayer === "store") {
    if (check.fault && (ctx.pickup || ctx.agency !== null))
      parts.push("El envío lo ponemos nosotros.")
    else if (ctx.agency !== null && !ctx.takes)
      parts.push("El envío lo ponemos nosotros: mándalo con pago en destino.")
  } else if (ctx.agency !== null)
    parts.push(
      `El envío${ctx.agency ? ` por ${ctx.agency}` : ""} lo pagas tú (unos ${money(check.shippingCents)}).`,
    )
  else if (check.differenceCents <= 0 && fee === 0)
    parts.push(
      ctx.takes && check.moneyCents === 0
        ? `El envío del cambio cuesta ${money(check.shippingCents)}: lo pagas en tu enlace de pago.`
        : `El envío del recojo cuesta ${money(check.shippingCents)}: se descuenta de lo que vuelve.`,
    )
  if (ctx.pickup) {
    const when = [
      ctx.pickup.day ? `el ${ctx.pickup.day}` : null,
      ctx.pickup.slot ? `de ${ctx.pickup.slot}` : null,
    ]
      .filter(Boolean)
      .join(", ")
    const who = ctx.pickup.courier ?? "Nuestro repartidor"
    // Sin día ni franja (la tienda no tiene reparto con horarios), Sofi no inventa una fecha.
    parts.push(
      ctx.takes
        ? `${who} te lleva ${ctx.takes} y recoge ${ctx.back} en el mismo viaje${when ? `, ${when}` : ""}.`
        : when
          ? `${who} pasa a recogerlo ${when}.`
          : "Pasamos a recogerlo.",
    )
    if (!when) parts.push("Te escribimos para coordinar el recojo.")
  } else if (ctx.agency !== null)
    parts.push(
      `Mándalo por ${ctx.agency || "una empresa de envíos"} a nombre de ${ctx.storeName} y pásame el número de envío.`,
    )
  else parts.push("Puedes traerlo a la tienda.")
  parts.push(ctx.personApproves ? PERSON_WORDS : DONE_WORDS)
  return parts.filter(Boolean).join(" ").replace(/\s+/g, " ").replace(/\.\./g, ".").trim()
}

/** Las partes de la pantalla que ya se revisaron, sin repetir y en su orden. */
export const reviewedWith = (before: PolicyPart[], part: PolicyPart | null | undefined) =>
  POLICY_PARTS.filter((p) => before.includes(p) || p === part)
