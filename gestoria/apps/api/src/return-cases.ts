import { joinByVariant } from "./pricing.js"
import {
  type CaseLine,
  customerCredit,
  type Db,
  MAX_PHOTO_BYTES,
  NOT_EXCHANGED,
  orderEvent,
  orderPayment,
  orderRefund,
  type PaymentLinkProvider,
  PHOTO_TYPES,
  type PhotoType,
  type PolicyPageText,
  type PolicyPart,
  product,
  RETURN_CASE_KINDS,
  RETURN_MOTIVES,
  RETURN_OUTCOMES,
  RETURN_WAYS,
  type ReturnCaseState,
  type ReturnOutcome,
  type ReturnPhotoKind,
  returnCase,
  returnCasePhoto,
  type SoldReturnRule,
  type SoldWarranty,
  saleOrder,
  saleOrderLine,
  saleOrderReturn,
  storeAgent,
  storeDeliveryMethod,
  storeReturnPolicy,
  storeReturnRule,
} from "@gestoria/db"
import {
  and,
  asc,
  desc,
  eq,
  inArray,
  isNotNull,
  isNull,
  ne,
  notInArray,
  or,
  sql,
} from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { agentName, GESTORIA_ACTOR, SOFI_ACTOR } from "./agent.js"
import { paymentOwnerOf } from "./attachments.js"
import { balanceIn, balancesIn } from "./balance.js"
import { courierNamesIn, slotLabel } from "./couriers.js"
import { daysBetween } from "./customer-metrics.js"
import { shownCustomerId } from "./customers.js"
import { deliveryPriceOf } from "./delivery.js"
import {
  createExchangeIn,
  priceLinesIn,
  recordRefundIn,
  refundInProgressIn,
  refundMethodIn,
  settleRefundIn,
} from "./exchanges.js"
import type { Storage } from "./files.js"
import { returnCasePhotoKey } from "./keys.js"
import { MediaOff } from "./media.js"
import { formatMoney } from "./money.js"
import { firstName } from "./order-steps.js"
import {
  dayText,
  firstPhotosIn,
  type LinkDeps,
  lineName,
  lockOrder,
  logEvent,
  namesOf,
  notifyCustomer,
  type OrderRow,
  slotOf,
  stockReference,
  storeRow,
  uuidOr404,
  withLinkToken,
} from "./orders.js"
import { linkStateIn, linkTokenIn } from "./payment-gateway.js"
import { LINK_REVOKED, type LinkRefund } from "./payment-link.js"
import { can, type StoreSeat } from "./permissions.js"
import {
  type CaseFacts,
  caseRuleOf,
  checkPolicy,
  customerPolicy,
  faultDaysCopy,
  listOf,
  lowerFirst,
  MOTIVE_NAMES,
  type PolicyCheck,
  noteProblem,
  policyColumns,
  type policyInput,
  policyLines,
  policyProblem,
  type policySaveInput,
  proposalFor,
  type ReturnRule,
  returnFromStored,
  type rulesInput,
  reviewedWith,
  soldRuleOf,
  type StoreWays,
  strictest,
  type ReturnPolicy,
  sofiWords,
  type WordsContext,
} from "./return-policy.js"
import { openSecret } from "./secrets.js"
import { DEFAULT_CHOICES } from "./sofi/options.js"
import { returnRulesIn, soldRulesIn } from "./return-rules.js"
import {
  basisOf,
  missingOf,
  type pageTextInput,
  pagesFailed,
  pagesWriting,
  policyBasisIn,
  policyFacts,
} from "./policy-pages.js"
import { recordReturn } from "./stock.js"
import { creditExpiry, creditWords, leaveCreditIn } from "./store-credit.js"
import { inStore, StoreError } from "./stores.js"
import { dayIn, storeClockIn } from "./time.js"
import { claimDays } from "./warranty.js"

/**
 * Los cambios y devoluciones con la política de la tienda (lienzo de Pedidos, tableros 10 y 11;
 * decisiones 15 a 22 y 26; puntos 8 a 12 de «Para programar»). El pedido entregado no se toca: el
 * caso va enlazado a él y, al aprobarlo, sale el pedido del cambio o de la devolución de siempre
 * (`createExchangeIn`): con lo que se lleva, lo que vuelve, su viaje y su cobro. Así el saldo único,
 * Reportes y Despachos lo leen como cualquier pedido, y el recojo es el viaje de ese pedido.
 *
 * Los pasos: solicitado (Sofi lo deja armado según la política, o lo anota una persona), aprobado
 * (o no se hizo, con su motivo), recibido (recogido, lo trajo a la tienda o llegó por agencia),
 * revisado (siempre una persona: lo que se puede vender vuelve al stock, lo dañado y lo de garantía
 * no) y cerrado (el cambio enviado, el dinero devuelto o el saldo a favor). Cada paso guarda quién y
 * cuándo, y la historia del pedido entregado lo cuenta (`order_event`, «vuelta»).
 *
 * La política se evalúa en un solo lugar (`checkPolicy` de `return-policy.ts`) para Sofi, «Te toca» y la
 * página. Mientras está solicitado, el caso se evalúa con la política de hoy (si la tienda la cambia,
 * se rearma solo); al aprobarlo, queda lo acordado (`terms`).
 */

/* ------------------------------------------------------------------------ la política */

/** La política de la tienda (o la que le proponemos), sus reglas y si Sofi ya la usa. */
export interface StorePolicy {
  policy: ReturnPolicy
  rules: ReturnRule[]
  /** Tocó «Usar esta política»: Sofi la usa y la clienta la lee. */
  adopted: boolean
  /** Hay algo guardado (aunque todavía no la use). */
  saved: boolean
  reviewed: PolicyPart[]
}

/** Lo que la tienda tiene en Entregas (para proponer por dónde vuelve) y sus categorías. */
async function storeWaysIn(tx: Db, storeId: string): Promise<StoreWays> {
  const methods = await tx
    .select({ type: storeDeliveryMethod.type })
    .from(storeDeliveryMethod)
    .where(and(eq(storeDeliveryMethod.storeId, storeId), eq(storeDeliveryMethod.isActive, true)))
  return {
    courier: methods.some((m) => m.type === "DeliveryModeOwnFleet"),
    store: methods.some((m) => m.type === "OnSitePickup"),
    parcel: methods.some((m) => m.type === "ParcelService"),
  }
}

async function categoriesIn(tx: Db, storeId: string) {
  return tx
    .select({ category: product.category, n: sql<number>`count(*)::int` })
    .from(product)
    .where(
      and(
        eq(product.storeId, storeId),
        isNotNull(product.category),
        sql`${product.status} is distinct from 'discontinued'`,
      ),
    )
    .groupBy(product.category)
    .orderBy(asc(product.category))
}

/** Lo guardado de la política, o la que le proponemos si todavía no guardó nada. */
export async function returnPolicyIn(tx: Db, storeId: string): Promise<StorePolicy> {
  const [row] = await tx
    .select()
    .from(storeReturnPolicy)
    .where(eq(storeReturnPolicy.storeId, storeId))
  const rules = await returnRulesIn(tx, storeId)
  if (!row) {
    const [ways, categories] = await Promise.all([
      storeWaysIn(tx, storeId),
      categoriesIn(tx, storeId),
    ])
    return {
      policy: proposalFor(
        ways,
        categories.map((c) => c.category ?? ""),
      ),
      rules,
      adopted: false,
      saved: false,
      reviewed: [],
    }
  }
  return {
    policy: policyOfRow(row),
    rules,
    adopted: row.adoptedAt !== null,
    saved: true,
    reviewed: row.reviewed,
  }
}

/** Solo lo de la forma nueva: las columnas de antes ya no se leen. */
function policyOfRow(row: typeof storeReturnPolicy.$inferSelect): ReturnPolicy {
  return {
    exchanges: row.exchanges,
    exchangeDays: row.exchangeDays,
    exchangeCost: row.exchangeCost,
    exchangeFeeCents: row.exchangeFeeCents,
    exchangeFeeAtStore: row.exchangeFeeAtStore,
    freeExchanges: row.freeExchanges,
    priceUp: row.priceUp,
    priceDown: row.priceDown,
    ...returnFromStored(row),
    creditMonths: row.creditMonths,
    refundWhen: row.refundWhen,
    warranty: row.warranty,
    warrantyDuration: row.warrantyDuration,
    warrantyCovers: row.warrantyCovers,
    faultOffer: row.faultOffer,
    faultShipping: row.faultShipping,
    faultWhen: row.faultWhen,
    unused: row.unused,
    withTag: row.withTag,
    withBox: row.withBox,
    byCourier: row.byCourier,
    atStore: row.atStore,
    byAgency: row.byAgency,
    note: row.note,
  }
}

/** El envío normal de la tienda, de lo más barato a lo más caro (para «hoy, entre S/ 8 y S/ 15»). */
async function shippingRangeIn(tx: Db, storeId: string) {
  const methods = await tx
    .select()
    .from(storeDeliveryMethod)
    .where(and(eq(storeDeliveryMethod.storeId, storeId), eq(storeDeliveryMethod.isActive, true)))
  const prices = methods
    .filter((m) => m.type !== "OnSitePickup")
    .flatMap((m) =>
      m.cost === "fixed"
        ? [m.priceCents ?? 0]
        : m.cost === "by_zone"
          ? m.zones.map((z) => z.priceCents)
          : [],
    )
    .filter((c) => c > 0)
  return prices.length ? { minCents: Math.min(...prices), maxCents: Math.max(...prices) } : null
}

/** La pantalla de la política: lo guardado (o la propuesta), sus reglas y lo que lee la clienta. */
export async function returnPolicyScreen(appDb: Db, person: Person, storeId: string) {
  return inStore(appDb, person, storeId, "settings", (tx) => policyScreenIn(tx, storeId))
}

async function policyScreenIn(tx: Db, storeId: string) {
  const current = await returnPolicyIn(tx, storeId)
  const [{ currency }, ways, categories, range, approver, onSale] = await Promise.all([
    storeRow(tx, storeId),
    storeWaysIn(tx, storeId),
    categoriesIn(tx, storeId),
    shippingRangeIn(tx, storeId),
    personApprovesIn(tx, storeId),
    onSaleCountIn(tx, storeId),
  ])
  const cats = categories.map((c) => ({ name: c.category ?? "", products: Number(c.n) }))
  return {
    ...current,
    recommended: proposalFor(
      ways,
      cats.map((c) => c.name),
    ),
    suggestions: ruleSuggestions(cats, onSale, current.rules),
    categories: cats,
    ways,
    shippingRange: range,
    currency,
    /** Quién aprueba los cambios (Tus agentes › Sofi). */
    approver: approver ? ("person" as const) : ("sofi" as const),
    customer: customerPolicy(current.policy, current.rules, { currency, tripCents: null }),
    noteProblem: noteProblem(current.policy),
    pages: await pagesScreenIn(tx, storeId),
  }
}

/**
 * «Así lo lee tu clienta» (tablero 08): el texto de las dos páginas, si es de la política de hoy, y lo
 * que la clienta va a preguntar y la política no dice.
 */
async function pagesScreenIn(tx: Db, storeId: string) {
  const basis = await policyBasisIn(tx, storeId)
  if (!basis) return { text: null, current: false, missing: [] as string[], failed: false }
  const now = basisOf(policyFacts(basis))
  return {
    text: basis.pageText,
    current: basis.pageText?.basis === now,
    missing: missingOf(basis.policy),
    /** La IA no pudo escribir las de la política de hoy: se reintenta sola en unos minutos. */
    failed: pagesFailed(storeId, now) && !pagesWriting(storeId),
  }
}

/** Cuántos productos tienen hoy un precio de oferta (una promoción vigente). */
async function onSaleCountIn(tx: Db, storeId: string): Promise<number> {
  const [row] = await tx.execute<{ n: number }>(sql`
    select count(distinct i.product_id)::int as n from promotion_item i
    join promotion p on p.id = i.promotion_id
    where p.store_id = ${storeId} and p.ended_at is null and now() between p.starts_at and p.ends_at`)
  return Number(row?.n ?? 0)
}

/**
 * Las reglas que le proponemos por su catálogo: ropa interior y de baño sin cambio ni devolución, y
 * lo de oferta, solo cambio. Solo con las tres que siempre se cumplen (lienzo «Cambios y
 * devoluciones: estudio y propuesta», tablero 06): «cerrado y con su sello» ya lo dice «Cómo lo
 * devuelve». Cada una dice de dónde sale. Las que ya tiene no se proponen.
 */
function ruleSuggestions(
  categories: { name: string; products: number }[],
  onSale: number,
  rules: ReturnRule[],
) {
  const fold = (text: string | null) =>
    (text ?? "").normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("es").trim()
  const has = (name: string) =>
    rules.some((r) => r.target === "category" && fold(r.category) === fold(name))
  const pick = (pattern: RegExp) => categories.filter((c) => pattern.test(c.name) && !has(c.name))
  const out: {
    why: string
    rules: {
      target: "category" | "on_sale"
      category: string | null
      kind: ReturnRule["kind"]
      condition: string | null
    }[]
  }[] = []
  const intimate = pick(/interior|baño|bano|lencer|bikini|traje de baño/i)
  if (intimate.length)
    out.push({
      why: `Tienes ${intimate.reduce((n, c) => n + c.products, 0)} productos en ${listOf(intimate.map((c) => `«${c.name}»`))}`,
      rules: intimate.map((c) => ({
        target: "category" as const,
        category: c.name,
        kind: "none" as const,
        condition: null,
      })),
    })
  if (onSale > 0 && !rules.some((r) => r.target === "on_sale"))
    out.push({
      why: `Tienes ${onSale} ${onSale === 1 ? "producto" : "productos"} con precio de oferta`,
      rules: [{ target: "on_sale", category: null, kind: "exchange_only", condition: null }],
    })
  return out
}

/** Lo que leerá la clienta con lo que se está eligiendo, sin guardarlo. */
export async function previewReturnPolicy(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof policyInput>,
) {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const [{ currency }, rules] = await Promise.all([
      storeRow(tx, storeId),
      returnRulesIn(tx, storeId),
    ])
    return {
      customer: customerPolicy(input, rules, { currency, tripCents: null }),
      fields: policyProblem(input) ?? {},
      noteProblem: noteProblem(input),
    }
  })
}

/**
 * Guarda la política (toda; la pantalla manda una parte cambiada y el resto como estaba). Marca la
 * parte como revisada y, con `adopt`, Sofi la usa desde ya. Apagar o cambiar algo de una política en
 * uso vale al momento; los cambios ya aprobados no cambian (guardan lo acordado) y los que esperan
 * aprobación se vuelven a evaluar con la nueva.
 */
export async function saveReturnPolicy(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof policySaveInput>,
) {
  const policy = input.policy
  const problem = policyProblem(policy)
  if (problem) throw new StoreError(400, "VALIDATION_ERROR", Object.values(problem)[0]!, problem)
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const [before] = await tx
      .select({ reviewed: storeReturnPolicy.reviewed, adoptedAt: storeReturnPolicy.adoptedAt })
      .from(storeReturnPolicy)
      .where(eq(storeReturnPolicy.storeId, storeId))
    const reviewed = reviewedWith(before?.reviewed ?? [], input.part)
    const adoptedAt = before?.adoptedAt ?? (input.adopt ? new Date() : null)
    // La copia para la versión anterior del servidor durante el despliegue: `fault_days` y lo que
    // leía de la forma de antes (con «sin garantía», `fault_days` queda en su último valor).
    const legacy = {
      refunds: policy.returns ? ("yes" as const) : ("no" as const),
      money:
        policy.returnMoney === "choice"
          ? ("customer_choice" as const)
          : policy.returnMoney === "refund"
            ? ("original_method" as const)
            : ("store_credit" as const),
      returnShipping: policy.exchangeCost === "free" ? ("store" as const) : ("fault" as const),
    }
    const values = {
      ...policyColumns(policy),
      ...legacy,
      reviewed,
      adoptedAt,
      updatedBy: person.userId,
      updatedAt: new Date(),
    }
    const faultDays = faultDaysCopy(policy)
    await tx
      .insert(storeReturnPolicy)
      .values({ storeId, ...values, faultDays: policy.warranty === "none" ? 90 : faultDays })
      .onConflictDoUpdate({
        target: storeReturnPolicy.storeId,
        set: policy.warranty === "none" ? values : { ...values, faultDays },
      })
    return policyScreenIn(tx, storeId)
  })
}

/**
 * «Editar el texto» (tablero 08): lo que corrigió la persona queda como suyo, firmado con la política de
 * hoy. Desde ahí no se vuelve a escribir solo; si después cambia la política, la pantalla le avisa.
 */
export async function savePageText(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof pageTextInput>,
) {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const basis = await policyBasisIn(tx, storeId)
    if (!basis)
      throw new StoreError(409, "CONFLICT", "Guarda tu política antes de escribir sus páginas")
    const text: PolicyPageText = {
      returns: input.returns,
      warranty: input.warranty,
      by: "person",
      basis: basisOf(policyFacts(basis)),
      missing: missingOf(basis.policy),
      writtenBy: person.userId,
      writtenAt: new Date().toISOString(),
    }
    await tx
      .update(storeReturnPolicy)
      .set({ pageText: text })
      .where(eq(storeReturnPolicy.storeId, storeId))
    return policyScreenIn(tx, storeId)
  })
}

/**
 * Cambia «Productos con otra regla» (toda la lista, en su orden; una por destino). La de un producto o
 * una categoría se copia en cada venta desde ahora; la de oferta y las de antes se leen al pedir el
 * cambio, así que valen también para lo ya vendido.
 */
export async function saveReturnRules(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof rulesInput>,
) {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const ids = input.rules.map((r) => r.productId).filter((id): id is string => id !== null)
    if (ids.length) {
      const found = await tx
        .select({ id: product.id })
        .from(product)
        .where(and(eq(product.storeId, storeId), inArray(product.id, ids)))
      if (found.length !== new Set(ids).size)
        throw new StoreError(400, "VALIDATION_ERROR", "Ese producto ya no está en el catálogo")
    }
    await tx.delete(storeReturnRule).where(eq(storeReturnRule.storeId, storeId))
    if (input.rules.length)
      await tx.insert(storeReturnRule).values(
        input.rules.map((rule, position) => ({
          storeId,
          position,
          ...rule,
          createdBy: person.userId,
        })),
      )
    // Si todavía no guardó nada, la política que le proponemos queda guardada con la lista revisada.
    const current = await returnPolicyIn(tx, storeId)
    const reviewed = reviewedWith(current.reviewed, "rules")
    if (current.saved)
      await tx
        .update(storeReturnPolicy)
        .set({ reviewed, updatedBy: person.userId, updatedAt: new Date() })
        .where(eq(storeReturnPolicy.storeId, storeId))
    else
      await tx.insert(storeReturnPolicy).values({
        storeId,
        ...policyColumns(current.policy),
        reviewed,
        faultDays: faultDaysCopy(current.policy),
        updatedBy: person.userId,
      })
    return policyScreenIn(tx, storeId)
  })
}

/* ---------------------------------------------------------------------- el caso */

const shortText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Máximo ${max} caracteres`)
    .nullish()
    .transform((v) => v || null)

// Las líneas, como las del cambio (`exchangeInput` de cambios.ts): no se importan porque los dos
// módulos se cargan en ciclo (cambios → configuracion → vueltas) y el esquema aún no existiría.
const line = z.object({
  variantId: z.uuid("Elige el producto"),
  quantity: z.number().int("Escribe un número entero").min(1, "Al menos 1").max(1000),
})

/** Lo que pide la clienta (o anota una persona): qué vuelve, qué se lleva, por qué y cómo vuelve. */
export const caseInput = z.object({
  kind: z.enum(RETURN_CASE_KINDS),
  motive: z.enum(RETURN_MOTIVES),
  said: shortText(500),
  notChangeable: z
    .enum(NOT_EXCHANGED)
    .nullish()
    .transform((v) => v ?? null),
  returns: z.array(line).min(1, "Elige lo que vuelve").max(30),
  takes: z.array(line).max(30).default([]),
  way: z.enum(RETURN_WAYS),
  agency: shortText(60),
  agencyCity: shortText(80),
  wants: z
    .enum(["original_method", "store_credit"])
    .nullish()
    .transform((v) => v ?? null),
  /** El día que propone para el recojo (o el cambio); sin día, lo pone quien lo aprueba. */
  pickupOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Elige una fecha")
    .nullish()
    .transform((v) => v ?? null),
})
export type CaseInput = z.infer<typeof caseInput>

type CaseRow = typeof returnCase.$inferSelect
type ReturnRow = typeof saleOrderReturn.$inferSelect

/** Lo que dice la tienda de una variante: «la 38», o el producto si no tiene opciones. */
function itemWords(productName: string, variantName: string): string {
  if (variantName === "Única") return productName.toLowerCase()
  return `la ${variantName.split(" · ").at(-1)}`
}
const itemName = (productName: string, variantName: string, quantity = 1) =>
  lineName({ productName, variantName, quantity })

/** El caso, en la tienda; con `lock`, tomado hasta terminar. */
async function caseIn(tx: Db, storeId: string, caseId: string, lock = false): Promise<CaseRow> {
  if (!z.uuid().safeParse(caseId).success)
    throw new StoreError(404, "NOT_FOUND", "Ese cambio o devolución ya no está")
  const query = tx
    .select()
    .from(returnCase)
    .where(and(eq(returnCase.id, caseId), eq(returnCase.storeId, storeId)))
  const [row] = await (lock ? query.for("update") : query)
  if (!row) throw new StoreError(404, "NOT_FOUND", "Ese cambio o devolución ya no está")
  return row
}

async function orderIn(tx: Db, storeId: string, orderId: string): Promise<OrderRow> {
  uuidOr404(orderId)
  const [row] = await tx
    .select()
    .from(saleOrder)
    .where(and(eq(saleOrder.id, orderId), eq(saleOrder.storeId, storeId)))
  if (!row) throw new StoreError(404, "NOT_FOUND", "Ese pedido ya no está")
  return row
}

/** Cuándo se entregó un pedido: su último «Entregado». */
async function deliveredAtIn(tx: Db, orderId: string): Promise<Date | null> {
  const [row] = await tx
    .select({ at: orderEvent.createdAt })
    .from(orderEvent)
    .where(and(eq(orderEvent.orderId, orderId), eq(orderEvent.action, "delivered")))
    .orderBy(desc(orderEvent.seq))
    .limit(1)
  return row?.at ?? null
}

/**
 * La forma de entrega del pedido del cambio, según cómo vuelve: el reparto del entregado para el
 * recojo (lleva lo nuevo y recoge lo otro en el mismo viaje), el recojo en la tienda si lo trae, la
 * agencia si viene de provincia. La que esté encendida; si no hay, null.
 */
async function exchangeMethodIn(tx: Db, storeId: string, original: OrderRow, way: CaseRow["way"]) {
  const methods = (
    await tx
      .select()
      .from(storeDeliveryMethod)
      .where(eq(storeDeliveryMethod.storeId, storeId))
      .orderBy(asc(storeDeliveryMethod.createdAt))
  ).filter((m) => m.isActive)
  const own = methods.find((m) => m.id === original.deliveryMethodId)
  const wanted =
    way === "store" ? "OnSitePickup" : way === "agency" ? "ParcelService" : "DeliveryModeOwnFleet"
  if (own?.type === wanted) return own
  return methods.find((m) => m.type === wanted) ?? own ?? null
}

interface PricedCase {
  facts: CaseFacts
  back: {
    variantId: string
    productId: string
    productName: string
    variantName: string
    quantity: number
    unitCents: number
  }[]
  takes: {
    variantId: string
    productId: string
    productName: string
    variantName: string
    quantity: number
    unitCents: number
    short: boolean
  }[]
  method: Awaited<ReturnType<typeof exchangeMethodIn>>
}

/**
 * Lo que la política necesita saber del caso, con lo que la tienda tiene hoy: los días desde la
 * entrega, lo que vuelve (a lo que se pagó), lo que se lleva (al precio de un cambio), el viaje, los
 * cambios que ya tuvo el pedido y lo que no hay. Devuelve lo que falta, campo por campo.
 */
async function priceCase(
  tx: Db,
  storeId: string,
  original: OrderRow,
  input: Pick<
    CaseInput,
    "kind" | "motive" | "notChangeable" | "returns" | "takes" | "way" | "wants"
  >,
  options: { caseId: string | null; photo: boolean; today: string; timeZone: string; now: Date },
): Promise<{ ok: true; priced: PricedCase } | { ok: false; fields: Record<string, string> }> {
  if (original.state !== "delivered" || original.test || original.exchangeOfId)
    throw new StoreError(
      409,
      "ORDER_STATE",
      original.exchangeOfId
        ? `El pedido ${original.code} ya es un cambio: el caso va en el pedido entregado de antes.`
        : `El pedido ${original.code} todavía no se entregó: usa «Cambiar».`,
    )
  // Lo que todavía puede volver: lo entregado menos lo que vuelve en sus cambios y en los casos que
  // esperan su aprobación.
  const waiting = await tx
    .select({ returns: returnCase.returns })
    .from(returnCase)
    .where(
      and(
        eq(returnCase.orderId, original.id),
        eq(returnCase.state, "requested"),
        options.caseId ? ne(returnCase.id, options.caseId) : undefined,
      ),
    )
  const reserved = new Map<string, number>()
  for (const other of waiting)
    for (const r of other.returns)
      reserved.set(r.variantId, (reserved.get(r.variantId) ?? 0) + r.quantity)
  const { fields, lines, ...priced } = await priceLinesIn(tx, storeId, original, input, {
    today: options.today,
    now: options.now,
    reserved,
  })
  if (input.kind === "exchange" && input.takes.length === 0)
    fields.takes = "Elige lo que se lleva, o anótalo como devolución"
  // La regla de «Productos con otra regla» de cada cosa que vuelve: la copiada al venderla (o la de
  // hoy, si se vendió antes de que existieran), después la de oferta (su precio de ese día era menor
  // que el de lista) y la de los grupos de antes. Si vuelven varias, la más estricta.
  const rules = await returnRulesIn(tx, storeId)
  const missing = priced.back
    .map((b) => lines.find((l) => (b.lineId ? l.id === b.lineId : l.variantId === b.variantId)))
    .filter((l) => l && !l.returnRule)
    .map((l) => l!.productId)
  const today = missing.length ? await soldRulesIn(tx, storeId, missing) : new Map()
  const rule = strictest(
    priced.back.map((b) => {
      const line = lines.find((l) => (b.lineId ? l.id === b.lineId : l.variantId === b.variantId))
      const sold: SoldReturnRule | null =
        line?.returnRule ?? (line ? (today.get(line.productId) ?? null) : null)
      return caseRuleOf(rules, sold, {
        onSale: line !== undefined && line.autoUnitCents < line.listUnitCents,
        notChangeable: input.notChangeable,
      })
    }),
  )
  const back = priced.back
  const takes = priced.takes.map((t) => ({ ...t, short: t.stock < t.quantity }))
  const method = await exchangeMethodIn(tx, storeId, original, input.way)
  let tripCents = 0
  if (input.way !== "store") {
    const price = method
      ? deliveryPriceOf(method, {
          zone: original.deliveryZone,
          listCents: original.deliveryListCents,
        })
      : null
    tripCents = price?.ok ? price.listCents : original.deliveryListCents
  }
  const [before] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(saleOrder)
    .where(
      and(
        eq(saleOrder.exchangeOfId, original.id),
        ne(saleOrder.state, "cancelled"),
        sql`exists (select 1 from sale_order_line l where l.order_id = ${saleOrder.id})`,
      ),
    )
  const deliveredAt = await deliveredAtIn(tx, original.id)
  const days = deliveredAt
    ? Math.max(daysBetween(dayIn(options.timeZone, deliveredAt), options.today), 0)
    : 0
  const sum = <T extends { quantity: number; unitCents: number }>(list: T[]) =>
    list.reduce((total, l) => total + l.quantity * l.unitCents, 0)
  if (Object.keys(fields).length > 0) return { ok: false, fields }
  return {
    ok: true,
    priced: {
      back,
      takes,
      method,
      facts: {
        kind: input.kind,
        motive: input.motive,
        photo: options.photo,
        days,
        rule,
        way: input.way,
        backCents: sum(back),
        takesCents: sum(takes),
        tripCents,
        exchangesBefore: Number(before?.n ?? 0),
        short: takes.filter((t) => t.short).map((t) => itemName(t.productName, t.variantName)),
        hasCustomer: original.customerId !== null,
        wants: input.wants,
        warrantyDays: soldWarrantyDays(back, lines),
      },
    },
  }
}

/**
 * El plazo de la garantía con que se vendió lo que vuelve: el de la línea vendida (la copia que se
 * hizo al anotar el pedido). Si vuelven varias, el más corto. Nulo si ninguna trae copia.
 */
function soldWarrantyDays(
  back: { variantId: string }[],
  lines: { variantId: string; warranty: SoldWarranty | null }[],
): number | null {
  const days = back
    .map((b) => claimDays(lines.find((l) => l.variantId === b.variantId)?.warranty ?? null))
    .filter((d): d is number => d !== null)
  return days.length ? Math.min(...days) : null
}

/** Si la tienda tiene marcada la casilla de Configuración › Sofi (como viene). */
async function personApprovesIn(tx: Db, storeId: string): Promise<boolean> {
  const [row] = await tx
    .select({ on: storeAgent.handoffReturns })
    .from(storeAgent)
    .where(eq(storeAgent.storeId, storeId))
  return row?.on ?? DEFAULT_CHOICES.handoffReturns
}

/** Lo de la tienda que usa cada caso: su política, la casilla, su nombre, su moneda y su reloj. */
interface CaseStore {
  policy: ReturnPolicy
  rules: ReturnRule[]
  /** La tienda tocó «Usar esta política»: si no, nada se promete. */
  adopted: boolean
  personApproves: boolean
  name: string
  currency: string
  timeZone: string
  today: string
  couriers: Map<string, string>
}

async function caseStoreIn(tx: Db, storeId: string, now: Date): Promise<CaseStore> {
  const [
    { policy, rules, adopted },
    personApproves,
    { name, currency },
    { timeZone, today },
    couriers,
  ] = await Promise.all([
    returnPolicyIn(tx, storeId),
    personApprovesIn(tx, storeId),
    storeRow(tx, storeId),
    storeClockIn(tx, storeId, now),
    courierNamesIn(tx, storeId),
  ])
  return { policy, rules, adopted, personApproves, name, currency, timeZone, today, couriers }
}

/** Las palabras que necesita Sofi: nombres y montos del caso, nada inventado. */
function wordsContextOf(
  store: CaseStore,
  original: OrderRow,
  kase: Pick<CaseRow, "way" | "agency" | "pickupOn" | "courierId" | "slotStart" | "slotEnd">,
  priced: PricedCase,
  personApproves: boolean,
): WordsContext {
  const { name, currency, couriers } = store
  const courierId = kase.courierId ?? original.courierId
  const slot = slotOf(kase) ?? slotOf(original)
  const first = priced.takes[0]
  const back = priced.back[0]
  const sameProduct =
    first && back && priced.takes.length === 1 && first.productName === back.productName
  return {
    customerName: original.customerName,
    storeName: name,
    currency,
    takes: first
      ? sameProduct
        ? itemWords(first.productName, first.variantName)
        : `${first.productName.toLowerCase()}${first.variantName === "Única" ? "" : ` ${first.variantName}`}`
      : null,
    back: back
      ? sameProduct
        ? itemWords(back.productName, back.variantName)
        : "lo que vuelve"
      : "lo que vuelve",
    medium: mediumWords(original),
    pickup:
      kase.way === "pickup"
        ? {
            courier: courierId ? (couriers.get(courierId) ?? null) : null,
            day: kase.pickupOn ? dayText(kase.pickupOn) : null,
            slot: slot ? slotLabel(slot) : null,
          }
        : null,
    agency: kase.way === "agency" ? (kase.agency ?? "") : null,
    personApproves,
  }
}

/** Por dónde vuelve el dinero si vuelve por su medio: «Yape», «tu tarjeta». */
function mediumWords(original: Pick<OrderRow, "paymentName" | "paymentCollection">): string {
  return original.paymentCollection === "link" ? "tu tarjeta" : original.paymentName
}

/** La frase de la tarjeta de «Te toca»: «Cambio de Andrea: 37 → 38, mismo precio. Dentro de tu política.» */
function cardText(
  kase: Pick<CaseRow, "kind" | "motive" | "way">,
  original: Pick<OrderRow, "customerName">,
  priced: Pick<PricedCase, "back" | "takes">,
  check: PolicyCheck,
  currency: string,
): string {
  const n = firstName(original.customerName)
  const money = (cents: number) => formatMoney(cents, currency)
  const title = titleOf(kase, check)
  const back = priced.back[0]
  const take = priced.takes[0]
  const what =
    take && back
      ? take.productName === back.productName
        ? `${back.variantName.split(" · ").at(-1)} → ${take.variantName.split(" · ").at(-1)}`
        : `${back.productName} → ${take.productName}`
      : joinByVariant(priced.back)
          .map((b) => itemName(b.productName, b.variantName, b.quantity))
          .join(", ")
  const plata =
    check.dueCents > 0
      ? `${money(check.dueCents)} por cobrar`
      : check.moneyCents > 0
        ? check.moneyChoice
          ? `${money(check.moneyCents)} como elija: saldo a favor o su dinero`
          : `${money(check.moneyCents)} ${check.money === "store_credit" ? "a su favor" : "por devolver"}`
        : kase.kind === "exchange"
          ? "mismo precio"
          : "sin dinero que devolver"
  const way = {
    pickup: "lo recoge el repartidor",
    store: `${n} lo trae a la tienda`,
    agency: "vuelve por una empresa de envíos",
  }[kase.way]
  return check.outside
    ? `${title} de ${n}: ${what}. Fuera de tu política: ${lowerFirst(check.outside.text)}.`
    : `${title} de ${n}: ${what}, ${plata}, ${way}. Dentro de tu política.`
}

/**
 * La evaluación de un caso con la política: la de hoy mientras espera su aprobación (si la tienda
 * cambia la política, se rearma sola) y lo acordado (`terms`) desde que se aprobó.
 */
async function evaluateIn(
  tx: Db,
  storeId: string,
  kase: CaseRow,
  original: OrderRow,
  now: Date,
  given?: CaseStore,
) {
  const store = given ?? (await caseStoreIn(tx, storeId, now))
  const { policy, personApproves, currency, timeZone, today } = store
  const agreed = kase.terms as (PolicyCheck & { sofi?: string; card?: string }) | null
  // Desde que se aprobó vale lo acordado; lo que vuelve y lo que se lleva, del pedido del cambio.
  if (kase.state !== "requested")
    return {
      policy,
      priced: null,
      lines: null,
      check: agreed,
      problems: null,
      sofi: agreed?.sofi ?? null,
      card: agreed?.card ?? null,
      personApproves,
      approver: "persona" as const,
    }
  const photo = await hasPhotoIn(tx, kase.id, "fault")
  const result = await priceCase(tx, storeId, original, kase, {
    caseId: kase.id,
    photo,
    today,
    timeZone,
    now,
  })
  if (!result.ok)
    return {
      policy,
      priced: null,
      lines: null,
      check: null,
      problems: result.fields,
      sofi: null,
      card: null,
      personApproves,
      approver: "persona" as const,
    }
  const priced = result.priced
  const check = checkPolicy(policy, priced.facts, store.adopted)
  // Lo aprueba una persona con la casilla marcada, o si Sofi no puede hacerlo sola.
  const approver: "persona" | "sofi" =
    personApproves || !agentMayApprove(kase.kind, check, priced.facts.short) ? "persona" : "sofi"
  const ctx = wordsContextOf(store, original, kase, priced, approver === "persona")
  return {
    policy,
    priced,
    lines: { back: priced.back, takes: priced.takes },
    check,
    problems: null,
    sofi: sofiWords(policy, check, ctx),
    card: cardText(kase, original, priced, check, currency),
    personApproves,
    approver,
  }
}

/** Lo que vuelve y lo que se lleva, del pedido del cambio (desde que se aprobó). */
async function exchangeLinesIn(
  tx: Db,
  exchangeId: string,
): Promise<{
  back: (PricedCase["back"][number] & Pick<ReturnRow, "outcome" | "outcomeNote">)[]
  takes: PricedCase["takes"]
}> {
  const back = await tx
    .select()
    .from(saleOrderReturn)
    .where(eq(saleOrderReturn.orderId, exchangeId))
    .orderBy(asc(saleOrderReturn.position))
  const takes = await tx
    .select()
    .from(saleOrderLine)
    .where(eq(saleOrderLine.orderId, exchangeId))
    .orderBy(asc(saleOrderLine.position))
  return {
    back: back.map((b) => ({
      variantId: b.variantId,
      productId: b.productId,
      productName: b.productName,
      variantName: b.variantName,
      quantity: b.quantity,
      unitCents: b.unitCents,
      outcome: b.outcome,
      outcomeNote: b.outcomeNote,
    })),
    takes: takes.map((t) => ({
      variantId: t.variantId,
      productId: t.productId,
      productName: t.productName,
      variantName: t.variantName,
      quantity: t.quantity,
      unitCents: t.unitCents,
      short: false,
    })),
  }
}

async function hasPhotoIn(tx: Db, caseId: string, kind: ReturnPhotoKind): Promise<boolean> {
  const [row] = await tx
    .select({ id: returnCasePhoto.id })
    .from(returnCasePhoto)
    .where(and(eq(returnCasePhoto.caseId, caseId), eq(returnCasePhoto.kind, kind)))
    .limit(1)
  return Boolean(row)
}

/**
 * Si Sofi puede hacerlo sola con la casilla desmarcada (decisión 17): está dentro de la política,
 * es un cambio, hay stock de lo que se lleva y cuesta lo mismo (nada que cobrar ni devolver). Lo
 * demás lo aprueba una persona; revisar y devolver dinero, siempre.
 */
export function agentMayApprove(kind: CaseRow["kind"], check: PolicyCheck, short: string[]) {
  return (
    check.inside &&
    kind === "exchange" &&
    short.length === 0 &&
    check.dueCents === 0 &&
    check.moneyCents === 0 &&
    // Una condición escrita por la tienda la mira una persona.
    !check.condition
  )
}

/** Lo que el aviso a la clienta necesita del pedido entregado del caso. */
type CaseOriginal = Pick<
  OrderRow,
  "id" | "storeId" | "number" | "code" | "totalCents" | "state" | "test" | "customerName"
>

/**
 * El pedido entregado del caso. En el modo repartidor la base no se lo deja leer (es otro pedido, con
 * la dirección y el cobro de otro día): solo le da, por `courier_case_original` (`0112`), lo que el
 * aviso «Ya recogimos» necesita, y solo si el caso es el de su viaje.
 */
async function originalOfCaseIn(
  tx: Db,
  kase: Pick<CaseRow, "id" | "orderId">,
): Promise<CaseOriginal | undefined> {
  const [original] = await tx.select().from(saleOrder).where(eq(saleOrder.id, kase.orderId))
  if (original) return original
  const rows = await tx.execute<{
    id: string
    store_id: string
    number: number
    code: string
    total_cents: number
    state: OrderRow["state"]
    test: boolean
    customer_name: string
  }>(sql`select * from courier_case_original(${kase.id}::uuid)`)
  const row = [...rows][0]
  return row
    ? {
        id: row.id,
        storeId: row.store_id,
        number: row.number,
        code: row.code,
        totalCents: row.total_cents,
        state: row.state,
        test: row.test,
        customerName: row.customer_name,
      }
    : undefined
}

/** Lo que el caso le cuenta al pedido entregado: cada paso, con quién lo dio. */
async function logStep(
  tx: Db,
  kase: Pick<CaseRow, "id" | "storeId" | "orderId" | "kind">,
  actor: string,
  step: string,
  detail: Record<string, unknown> = {},
) {
  await logEvent(tx, kase.storeId, kase.orderId, actor, "return_case", {
    caseId: kase.id,
    kind: kase.kind,
    step,
    ...detail,
  })
}

/**
 * Un aviso a la clienta del caso: queda en la historia del pedido entregado, sin enviarse (B2). El
 * texto se arma con su primer nombre y la moneda de la tienda.
 */
async function tellCustomer(
  tx: Db,
  original: CaseOriginal,
  actor: string,
  text: (n: string, currency: string) => string,
  /** «Que Sofi le avise» (marcada por omisión): sin marcar, a la clienta no le queda nada. */
  notify = true,
) {
  if (!notify) return
  const { currency } = await storeRow(tx, original.storeId)
  await notifyCustomer(tx, original, actor, currency, "return_case", {
    text: text(firstName(original.customerName), currency),
  })
}

/* ------------------------------------------------------------- los avisos a la clienta */

type CaseWho = Pick<CaseRow, "kind" | "way">

/** Aprobado (o con su excepción): lo que sigue, con el día del recojo. */
function approvedNotice(
  n: string,
  currency: string,
  kase: CaseWho,
  pickupOn: string | null,
  check: PolicyCheck,
  exception: string | null,
) {
  const what = kase.kind === "exchange" ? "exchange" : "devolución"
  return `${exception ? `Buenas noticias, ${n}: la tienda hizo una excepción con tu ${what}.` : `Listo, ${n}: tu ${kase.kind === "exchange" ? "cambio está aprobado" : "devolución está aprobada"}.`} ${approvedWords(kase.way, kase.kind, pickupOn, check, currency)}`
}

/** «No se hizo», con la regla de la política (o lo que escribió la persona). */
function rejectedNotice(n: string, kase: CaseWho, why: string | null) {
  return `${n}, lo revisó una persona del equipo y esta vez no podemos hacer ${kase.kind === "exchange" ? "el cambio" : "la devolución"}${why ? `: ${lowerFirst(why)}` : ""}. Gracias por entenderlo; aquí seguimos para lo que necesites.`
}

function receivedNotice(n: string, kase: CaseWho) {
  return `${kase.way === "pickup" ? "Ya recogimos" : "Ya nos llegó"} lo que vuelve, ${n}. Te avisamos apenas lo revisemos.`
}

/** Revisado: el saldo a favor que quedó, que no queda nada, o lo que se le está devolviendo. */
function reviewedNotice(
  n: string,
  currency: string,
  timeZone: string,
  after: { credit: { cents: number; expiresAt: Date | null } | null; overCents: number },
) {
  if (after.credit)
    return `${n}, ya revisamos lo que volvió. ${creditWords(after.credit.cents, after.credit.expiresAt, currency, timeZone)}`
  if (after.overCents === 0)
    return `${n}, ya revisamos lo que volvió. ¡Todo listo! Gracias por avisarnos.`
  return `${n}, ya revisamos lo que volvió. Estamos devolviéndote ${formatMoney(after.overCents, currency)}; te avisamos apenas salga.`
}

function refundedNotice(
  n: string,
  currency: string,
  cents: number,
  via: { gateway: boolean; method: string },
) {
  return `${n}, te devolvimos ${formatMoney(cents, currency)} por ${via.gateway ? "tu tarjeta" : via.method}.${via.gateway ? " En tu tarjeta puede tardar unos días en verse." : ""} ¡Gracias por tu paciencia!`
}

/**
 * Abre (o completa) un caso, dentro de la transacción de la tienda: lo hace Sofi desde su
 * conversación o una persona. Mientras está solicitado, Sofi puede completarlo (lo que vuelve, lo que
 * se lleva, cómo, si prefiere saldo); queda el tema que tiene una persona, y Sofi sigue contestando.
 * Devuelve el caso con su evaluación.
 */
export async function requestCaseIn(
  tx: Db,
  storeId: string,
  actor: string,
  orderId: string,
  input: CaseInput,
  options: { conversationId?: string | null; now?: Date } = {},
) {
  const now = options.now ?? new Date()
  // Sofi no toma un pedido entregado (la base no la deja tocarlo): lo lee.
  const original = agentName(actor)
    ? await orderIn(tx, storeId, orderId)
    : await lockOrder(tx, storeId, orderId)
  const { timeZone, today } = await storeClockIn(tx, storeId, now)
  if (input.pickupOn && input.pickupOn < today)
    throw new StoreError(400, "VALIDATION_ERROR", "Elige hoy o un día que viene", {
      pickupOn: "Elige hoy o un día que viene",
    })
  // Sofi completa el que ya abrió en su conversación para este pedido.
  const [open] = options.conversationId
    ? await tx
        .select()
        .from(returnCase)
        .where(
          and(
            eq(returnCase.orderId, original.id),
            eq(returnCase.conversationId, options.conversationId),
            eq(returnCase.state, "requested"),
          ),
        )
        .for("update")
    : []
  const result = await priceCase(tx, storeId, original, input, {
    caseId: open?.id ?? null,
    photo: open ? await hasPhotoIn(tx, open.id, "fault") : false,
    today,
    timeZone,
    now,
  })
  if (!result.ok)
    throw new StoreError(
      400,
      "VALIDATION_ERROR",
      Object.values(result.fields)[0] ?? "Revisa el cambio",
      result.fields,
    )
  const values = {
    kind: input.kind,
    motive: input.motive,
    said: input.said,
    notChangeable: input.notChangeable,
    returns: input.returns as CaseLine[],
    takes: (input.kind === "exchange" ? input.takes : []) as CaseLine[],
    way: input.way,
    agency: input.way === "agency" ? input.agency : null,
    agencyCity: input.way === "agency" ? input.agencyCity : null,
    wants: input.wants,
    pickupOn: input.pickupOn,
    updatedAt: new Date(),
  }
  let kase: CaseRow
  if (open) {
    const [row] = await tx
      .update(returnCase)
      .set(values)
      .where(eq(returnCase.id, open.id))
      .returning()
    kase = row!
  } else {
    const [row] = await tx
      .insert(returnCase)
      .values({
        storeId,
        orderId: original.id,
        customerId: original.customerId,
        conversationId: options.conversationId ?? null,
        createdBy: actor,
        ...values,
      })
      .returning()
    kase = row!
    await logStep(tx, kase, actor, "requested", {
      reason: MOTIVE_NAMES[input.motive],
      ...(input.said ? { quote: input.said } : {}),
    })
  }
  return kase
}

/** El caso, como lo ve quien lo abre: sus pasos, lo acordado y lo que le toca (si le toca). */
export async function caseDetailIn(
  tx: Db,
  storeId: string,
  caseId: string,
  seat: StoreSeat | null,
  now = new Date(),
) {
  const kase = await caseIn(tx, storeId, caseId)
  const [original] = await tx.select().from(saleOrder).where(eq(saleOrder.id, kase.orderId))
  if (!original) throw new StoreError(404, "NOT_FOUND", "Ese pedido ya no está")
  const store = await caseStoreIn(tx, storeId, now)
  const evaluation = await evaluateIn(tx, storeId, kase, original, now, store)
  const [exchange] = kase.exchangeOrderId
    ? await tx.select().from(saleOrder).where(eq(saleOrder.id, kase.exchangeOrderId))
    : []
  const caseLines = evaluation.lines ?? (exchange ? await exchangeLinesIn(tx, exchange.id) : null)
  const photos = await tx
    .select({ id: returnCasePhoto.id, kind: returnCasePhoto.kind, at: returnCasePhoto.createdAt })
    .from(returnCasePhoto)
    .where(eq(returnCasePhoto.caseId, kase.id))
    .orderBy(asc(returnCasePhoto.createdAt))
  const people = [
    kase.createdBy,
    kase.decidedBy,
    kase.receivedBy,
    kase.reviewedBy,
    kase.closedBy,
  ].filter((id): id is string => id !== null)
  const names = await namesOf(tx, people)
  const { couriers, currency } = store
  const check = evaluation.check
  // La foto de cada cosa que vuelve y que sale: la del producto, grande en el cajón.
  const photoOf = await firstPhotosIn(tx, storeId, [
    ...new Set([...(caseLines?.back ?? []), ...(caseLines?.takes ?? [])].map((l) => l.productId)),
  ])
  const lines = {
    returns: (caseLines?.back ?? []).map((b) => ({
      variantId: b.variantId,
      name: itemName(b.productName, b.variantName),
      photoId: photoOf.get(b.productId) ?? null,
      quantity: b.quantity,
      unitCents: b.unitCents,
      outcome: "outcome" in b ? b.outcome : null,
      outcomeNote: "outcomeNote" in b ? b.outcomeNote : null,
    })),
    takes: (caseLines?.takes ?? []).map((t) => ({
      variantId: t.variantId,
      name: itemName(t.productName, t.variantName),
      photoId: photoOf.get(t.productId) ?? null,
      quantity: t.quantity,
      unitCents: t.unitCents,
      short: t.short,
    })),
  }
  const balance = exchange ? await balanceIn(tx, exchange) : null
  const overCents = balance?.overCents ?? 0
  const toDo = seat
    ? caseToDoOf(kase, check, seat, original, overCents, balance?.refundingCents ?? 0)
    : null
  // Lo que la pasarela está devolviendo (o no se sabe si devolvió), y el saldo a favor que dejó.
  const pending = exchange && kase.refundAttempt ? await refundInProgressIn(tx, exchange.id) : null
  const [credit] =
    kase.state === "reviewed" || kase.state === "closed"
      ? await tx
          .select({ cents: customerCredit.amountCents, expiresAt: customerCredit.expiresAt })
          .from(customerCredit)
          .where(eq(customerCredit.caseId, kase.id))
      : []
  const courierId = exchange?.courierId ?? kase.courierId
  return {
    id: kase.id,
    kind: kase.kind,
    title: titleOf(kase, check),
    stage: stageOf(kase, check),
    state: kase.state,
    motive: kase.motive,
    motiveText: MOTIVE_NAMES[kase.motive],
    said: kase.said,
    notChangeable: kase.notChangeable,
    order: { id: original.id, number: original.code },
    exchange: exchange ? { id: exchange.id, number: exchange.code, state: exchange.state } : null,
    customer: { id: original.customerId, name: original.customerName },
    conversationId: kase.conversationId,
    ...lines,
    way: kase.way,
    agency: kase.agency,
    agencyCity: kase.agencyCity,
    tracking: kase.tracking ?? exchange?.tracking ?? null,
    pickup: {
      on: exchange?.deliverOn ?? kase.pickupOn,
      courierName: courierId ? (couriers.get(courierId) ?? null) : null,
      slot: (() => {
        const slot = (exchange ? slotOf(exchange) : null) ?? slotOf(kase)
        return slot ? slotLabel(slot) : null
      })(),
    },
    check,
    problems: evaluation.problems,
    sofi: evaluation.sofi,
    card: evaluation.card,
    insists: kase.insists,
    exception: kase.exception,
    decisionNote: kase.decisionNote,
    receivedNote: kase.receivedNote,
    photos: photos.map((p) => ({ ...p, at: p.at.toISOString() })),
    refund: kase.refundAttempt
      ? {
          attempt: kase.refundAttempt,
          note: kase.refundAttemptNote,
          cents: pending?.amountCents ?? overCents,
        }
      : null,
    credit: credit ?? null,
    /** La política de la tienda, en sus frases fijas: «Según tu política…». */
    policy: policyLines(store.policy, store.rules, currency),
    /** Con qué pagó el entregado: lo que dice «Ya lo devolví», y el medio que se propone. */
    paymentName: original.paymentName,
    paymentMethodId: original.paymentMethodId,
    path: casePathOf(kase, check, exchange ?? null, names, {
      customer: original.customerName,
      courier: courierId ? (couriers.get(courierId) ?? null) : null,
      personApproves: evaluation.approver === "persona",
      paidByLink: original.paymentCollection === "link",
    }),
    toDo,
    currency,
    /** Quién lo aprueba: una persona (la casilla marcada, o lo que Sofi no puede sola) o Sofi. */
    approver: evaluation.approver,
  }
}

function titleOf(kase: Pick<CaseRow, "kind">, check: PolicyCheck | null): string {
  if (kase.kind === "return") return "Devolución"
  return check?.fault ? "Cambio por falla" : "Cambio"
}

/**
 * Cómo va el caso, en dos palabras, para la lista y la tarjeta («Cambio por aprobar», «Devolución por
 * revisar»). Sale del servidor: la pantalla no lo calcula.
 */
export function stageOf(
  kase: Pick<CaseRow, "kind" | "state" | "way" | "insists">,
  check: PolicyCheck | null,
): string {
  const what = kase.kind === "exchange" ? "Cambio" : "Devolución"
  switch (kase.state) {
    case "requested":
      return check && !check.inside ? "Fuera de tu política" : `${what} por aprobar`
    case "approved":
      return kase.way === "pickup"
        ? `${what} por recoger`
        : kase.way === "store"
          ? "Lo trae a la tienda"
          : "En camino de vuelta"
    case "received":
      return `${what} por revisar`
    case "reviewed":
      return "Dinero por devolver"
    case "rejected":
      return "No se hizo"
    case "closed":
      return "Terminado"
  }
}

export interface CaseStepItem {
  step: "requested" | "approved" | "returning" | "reviewed" | "final"
  label: string
  status: "done" | "current" | "pending" | "not_reached"
  done: { name: string; at: string; text: string | null } | null
  next: { name: string; when: string } | null
}

/**
 * Los cinco pasos del caso (tablero 10): el hecho con quién y cuándo; el que falta, con quién lo
 * mueve y cuándo. Como `pasosVuelta` del prototipo.
 */
function casePathOf(
  kase: CaseRow,
  check: PolicyCheck | null,
  exchange: OrderRow | null,
  names: Map<string, string>,
  ctx: { customer: string; courier: string | null; personApproves: boolean; paidByLink: boolean },
): CaseStepItem[] {
  const n = firstName(ctx.customer)
  const who = (id: string | null) =>
    id ? (names.get(id) ?? agentName(id) ?? "Alguien del equipo") : ""
  const done = (id: string | null, at: Date | null, text: string | null = null) =>
    id && at ? { name: who(id), at: at.toISOString(), text } : null
  // Con «ella elige» sin respuesta, no se da nada por hecho: se pregunta al revisar.
  const money = check?.moneyCents
    ? check.moneyChoice
      ? "Saldo a favor o su dinero"
      : check.money === "store_credit"
        ? "Saldo a favor"
        : "Dinero devuelto"
    : null
  const final = kase.kind === "exchange" && !money ? "Cambio enviado" : (money ?? "Cerrado")
  const back =
    kase.way === "agency"
      ? "En camino de vuelta"
      : kase.way === "store"
        ? "Lo trae a la tienda"
        : "Por recoger"
  const rejected = kase.state === "rejected"
  // Aprobado y después se anuló su pedido: la decisión fue sí, y no se hizo por la anulación.
  const cancelled = rejected && kase.exchangeOrderId !== null
  const shipped = exchange && (exchange.state === "on_the_way" || exchange.state === "delivered")
  const steps: CaseStepItem[] = [
    {
      step: "requested",
      label: "Solicitado",
      status: "done",
      done: done(kase.createdBy, kase.createdAt, kase.said ? `«${kase.said}»` : null),
      next: null,
    },
    {
      step: "approved",
      label: rejected && !cancelled ? "No se hizo" : "Aprobado",
      status: kase.decidedAt ? "done" : "current",
      done: done(
        kase.decidedBy,
        kase.decidedAt,
        kase.exception ? "Excepción a la política" : cancelled ? null : kase.decisionNote,
      ),
      next: kase.decidedAt
        ? null
        : {
            name:
              check && !check.inside
                ? "Una persona · decide la excepción"
                : ctx.personApproves
                  ? "Una persona · lo aprueba"
                  : "Sofi, sola",
            when: "Ahora",
          },
    },
    {
      step: "returning",
      label: kase.receivedAt
        ? kase.way === "pickup"
          ? "Recogido"
          : kase.way === "store"
            ? "Lo trajo a la tienda"
            : "Llegó por la empresa de envíos"
        : back,
      status: kase.receivedAt ? "done" : "pending",
      done: done(kase.receivedBy, kase.receivedAt, kase.receivedNote),
      next: kase.receivedAt
        ? null
        : kase.way === "agency"
          ? {
              name: kase.agency ?? "La agencia",
              when: kase.tracking ? `N.º ${kase.tracking}` : "Espera el número de envío",
            }
          : kase.way === "store"
            ? { name: n, when: "Cuando lo traiga" }
            : {
                name: ctx.courier ?? "El repartidor",
                when: exchange?.deliverOn
                  ? dayText(exchange.deliverOn)
                  : kase.pickupOn
                    ? dayText(kase.pickupOn)
                    : "Su día",
              },
    },
    {
      step: "reviewed",
      label: "Recibido y revisado",
      status: kase.reviewedAt ? "done" : "pending",
      done: done(kase.reviewedBy, kase.reviewedAt),
      next: kase.reviewedAt ? null : { name: "Una persona", when: "Al llegar" },
    },
    {
      step: "final",
      label: final,
      status: kase.closedAt && !rejected ? "done" : "pending",
      done:
        kase.closedAt && !rejected
          ? done(kase.closedBy, kase.closedAt)
          : final === "Cambio enviado" && shipped
            ? {
                name: ctx.courier ?? "El repartidor",
                at: exchange!.updatedAt.toISOString(),
                text: null,
              }
            : null,
      next:
        kase.closedAt && !rejected
          ? null
          : final === "Cambio enviado"
            ? {
                name: ctx.courier ?? "El repartidor",
                when: kase.way === "pickup" ? "En el mismo viaje" : "Al llegar lo que vuelve",
              }
            : final === "Saldo a favor"
              ? { name: "gestorIA", when: "Al revisar" }
              : final === "Saldo a favor o su dinero"
                ? { name: "Una persona", when: "Al revisar, con lo que elija" }
                : {
                    name: ctx.paidByLink ? "La pasarela" : "Una persona",
                    when:
                      check?.moneyWhen === "fault_photo"
                        ? "Al aprobar"
                        : check?.moneyWhen === "on_pickup"
                          ? "Al recoger"
                          : "Después de revisar",
                  },
    },
  ]
  if (rejected)
    return steps.map((s) =>
      s.step === "requested" || s.step === "approved"
        ? { ...s, status: "done" }
        : cancelled && s.step === "returning"
          ? {
              ...s,
              label: "No se hizo: se anuló su pedido",
              status: "done",
              done: done(kase.closedBy, kase.closedAt),
              next: null,
            }
          : { ...s, status: "not_reached", next: null },
    )
  // El paso de ahora es el primero que falta.
  const at = steps.findIndex((s) => s.status !== "done")
  return steps.map((s, i) => (i === at && s.status === "pending" ? { ...s, status: "current" } : s))
}

/** El caso más nuevo de cada pedido de una lista (el entregado o el del cambio), con su etapa. */
export async function rowCasesIn(tx: Db, orderIds: string[]) {
  const byOrder = new Map<
    string,
    { id: string; kind: CaseRow["kind"]; state: CaseRow["state"]; stage: string }
  >()
  if (orderIds.length === 0) return byOrder
  const rows = await tx
    .select({
      id: returnCase.id,
      kind: returnCase.kind,
      state: returnCase.state,
      way: returnCase.way,
      insists: returnCase.insists,
      orderId: returnCase.orderId,
      exchangeOrderId: returnCase.exchangeOrderId,
    })
    .from(returnCase)
    .where(or(inArray(returnCase.orderId, orderIds), inArray(returnCase.exchangeOrderId, orderIds)))
    .orderBy(desc(returnCase.createdAt))
  for (const r of rows) {
    const shown = {
      id: r.id,
      kind: r.kind,
      state: r.state,
      stage: stageOf(r, null),
    }
    for (const id of [r.orderId, r.exchangeOrderId])
      if (id && !byOrder.has(id)) byOrder.set(id, shown)
  }
  return byOrder
}

/** «987 *** 221»: el número de la clienta, sin mostrarlo entero. */
function maskedPhone(phone: string | null): string | null {
  const digits = (phone ?? "").replace(/\D/g, "").slice(-9)
  return digits.length >= 7 ? `${digits.slice(0, 3)} *** ${digits.slice(-3)}` : null
}

/**
 * La línea de «Te toca» de lo que toca ahora en un caso ya aprobado: que llegó, revisarlo o devolver
 * el dinero. Aprobar o decidir usan la tarjeta del caso (lo que pidió, según la política). Null:
 * la tarjeta.
 */
function toDoText(
  kase: CaseRow,
  toDo: CaseToDo,
  original: Pick<OrderRow, "customerName" | "customerPhone" | "paymentName">,
  currency: string,
  overCents: number,
  nameOf: (variantId: string) => string | null,
): string | null {
  const n = firstName(original.customerName)
  const items = listOf(
    kase.returns.map((r) => nameOf(r.variantId)).filter((x): x is string => x !== null),
  )
  switch (toDo.kind) {
    case "receive":
      return kase.way === "agency"
        ? `Lo de ${n} llega por ${kase.agency ?? "agencia"}${kase.tracking ? ` (N.º ${kase.tracking})` : ""}: anótalo con «Ya llegó» cuando llegue.`
        : `${n} trae ${items || "lo que vuelve"} a la tienda: anótalo con «Ya llegó» cuando llegue.`
    case "review":
      return kase.motive === "fault"
        ? `Revisa lo que volvió de ${n}${items ? `: ${items}` : ""}. Vino por falla.`
        : `Revisa lo que volvió de ${n}${items ? `: ${items}` : ""}. Lo que se puede vender vuelve a tu stock.`
    case "refund": {
      const money = formatMoney(overCents, currency)
      if (toDo.viaPasarela)
        return kase.refundAttempt === "in_doubt"
          ? `No se sabe si la pasarela le devolvió a ${n}: míralo en tu panel.`
          : `Apruébala y la pasarela le devuelve ${money} a ${n}.`
      const phone = maskedPhone(original.customerPhone)
      return `Devuélvele ${money} a ${n} por ${original.paymentName}${phone ? ` al ${phone}` : ""} y toca «Ya lo devolví».`
    }
    default:
      return null
  }
}

/** Lo que le toca a quien mira el caso, si le toca: su único botón. */
export type CaseToDo =
  | { kind: "approve"; label: "Aprobar" }
  | { kind: "decide"; label: "Decidir" }
  | { kind: "receive"; label: "Ya llegó" }
  | { kind: "review"; label: "Revisar" }
  | { kind: "refund"; label: "Aprobar la devolución" | "Ya lo devolví"; viaPasarela: boolean }

function caseToDoOf(
  kase: CaseRow,
  check: PolicyCheck | null,
  seat: StoreSeat,
  original: Pick<OrderRow, "paymentCollection">,
  /** Lo que sobra del pedido del cambio (el saldo único): lo que falta devolver. */
  overCents: number,
  /** Lo que la pasarela está devolviendo (o no se sabe si devolvió): sigue siendo de quien devuelve. */
  refundingCents = 0,
): CaseToDo | null {
  if (kase.state === "requested" && can(seat, "sales.handle")) {
    // Fuera de la política: lo que pidió una persona lo decide ella; lo de Sofi, si la clienta insiste.
    if (check && !check.inside)
      return kase.insists || !agentName(kase.createdBy)
        ? { kind: "decide", label: "Decidir" }
        : null
    return { kind: "approve", label: "Aprobar" }
  }
  // El dinero, cuando la política dice (después de revisar, por omisión), y solo si sobra algo.
  if (
    (overCents > 0 || refundingCents > 0) &&
    moneyDue(kase, check) &&
    can(seat, "payments.confirm")
  ) {
    const viaPasarela = original.paymentCollection === "link"
    return viaPasarela
      ? { kind: "refund", label: "Aprobar la devolución", viaPasarela }
      : { kind: "refund", label: "Ya lo devolví", viaPasarela }
  }
  // Lo trae a la tienda o llega por agencia: quien lo recibe lo anota. El recojo lo marca el viaje.
  // Lo que Sofi aprobó sola espera su pedido del cambio (lo arma gestorIA en su vuelta).
  if (
    kase.state === "approved" &&
    kase.exchangeOrderId &&
    kase.way !== "pickup" &&
    can(seat, "deliveries")
  )
    return { kind: "receive", label: "Ya llegó" }
  if (kase.state === "received" && can(seat, "deliveries"))
    return { kind: "review", label: "Revisar" }
  return null
}

/**
 * Si ya toca devolver el dinero por su medio, según lo acordado (decisión 20): después de recibir y
 * revisar (lo recomendado), al recoger, o al aprobar con la falla clara y su foto. Siempre lo hace
 * una persona.
 */
function moneyDue(kase: Pick<CaseRow, "state">, check: PolicyCheck | null): boolean {
  if (!check?.moneyCents || check.money !== "original_method") return false
  if (kase.state === "reviewed") return true
  if (check.moneyWhen === "on_pickup") return kase.state === "received"
  if (check.moneyWhen === "fault_photo")
    return kase.state === "approved" || kase.state === "received"
  return false
}

/* -------------------------------------------------------------------- aprobar o no */

/** «Que Sofi le avise» de cada paso: marcada por omisión, con el texto a la vista (`…/notice-preview`). */
const notifyInput = z.boolean().optional()

export const caseApproveInput = z.object({
  /** El día del recojo (o del cambio, que va en el mismo viaje); sin día, sale apenas esté. */
  pickupOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Elige una fecha")
    .nullish()
    .transform((v) => v ?? null),
  notify: notifyInput,
})

export const caseDecideInput = z.object({
  decision: z.enum(["yes", "no"]),
  note: z.string().trim().min(3, "Escribe el motivo").max(300, "Máximo 300 caracteres"),
})

/**
 * Aprueba el caso que Sofi dejó listo (o el que anotó una persona): queda lo acordado con la política
 * de hoy y sale el pedido del cambio (o de la devolución), enlazado al entregado, con su viaje. Desde
 * ahí sigue solo: gestorIA asigna el repartidor de siempre el día del viaje, y en un cambio el
 * repartidor lleva lo nuevo y recoge lo otro en el mismo viaje. Fuera de la política solo con una
 * excepción, con su motivo escrito (decisión 18). Lo hace una persona; Sofi, solo con la casilla
 * desmarcada (`agentApproveIn`).
 */
export async function approveCaseIn(
  tx: Db,
  storeId: string,
  actor: string,
  caseId: string,
  input: z.infer<typeof caseApproveInput> & { exception?: string },
  now = new Date(),
) {
  const kase = await caseIn(tx, storeId, caseId, true)
  if (kase.state !== "requested") throw caseStateError(kase)
  const original = await lockOrder(tx, storeId, kase.orderId)
  const evaluation = await evaluateIn(tx, storeId, kase, original, now)
  if (!evaluation.priced || !evaluation.check)
    throw new StoreError(
      400,
      "VALIDATION_ERROR",
      Object.values(evaluation.problems ?? {})[0] ?? "Revisa el cambio",
      evaluation.problems ?? {},
    )
  const check = evaluation.check
  // Lo que está dentro de la política no es una excepción, aunque llegue por «Decidir».
  const exception = check.inside ? null : (input.exception ?? null)
  if (!check.inside && !exception)
    throw new StoreError(
      409,
      "OUTSIDE_POLICY",
      `Fuera de tu política: ${lowerFirst(check.outside?.text ?? "")}. Decide si haces una excepción, con su motivo.`,
    )
  const { today } = await storeClockIn(tx, storeId, now)
  const pickupOn = input.pickupOn ?? kase.pickupOn
  if (pickupOn && pickupOn < today)
    throw new StoreError(400, "VALIDATION_ERROR", "Elige hoy o un día que viene", {
      pickupOn: "Elige hoy o un día que viene",
    })
  const terms = {
    ...check,
    inside: true,
    sofi: evaluation.sofi,
    card: evaluation.card,
  }
  await tx
    .update(returnCase)
    .set({
      state: "approved",
      decidedBy: actor,
      decidedAt: sql`now()`,
      exception: exception !== null,
      decisionNote: input.exception ?? null,
      terms,
      pickupOn,
      updatedAt: new Date(),
    })
    .where(eq(returnCase.id, kase.id))
  const exchange = await openExchangeIn(
    tx,
    storeId,
    actor,
    { ...kase, pickupOn },
    original,
    evaluation.priced,
    check,
    now,
  )
  await logStep(tx, kase, actor, "approved", {
    ...(exception ? { exception: exception } : {}),
    order: exchange.number,
  })
  await tellCustomer(
    tx,
    original,
    actor,
    (n, currency) => approvedNotice(n, currency, kase, pickupOn, check, exception),
    input.notify,
  )
  return { exchangeId: exchange.id, number: exchange.number }
}

function approvedWords(
  way: CaseRow["way"],
  kind: CaseRow["kind"],
  pickupOn: string | null,
  check: PolicyCheck,
  currency: string,
) {
  const day = pickupOn ? ` el ${dayText(pickupOn)}` : ""
  const parts = [
    way === "pickup"
      ? kind === "exchange"
        ? `Pasamos${day}: te llevamos lo nuevo y recogemos lo otro en el mismo viaje.`
        : `Pasamos a recogerlo${day}.`
      : way === "store"
        ? "Te esperamos en la tienda."
        : "Mándalo por una empresa de envíos y pásanos el número de envío.",
    check.dueCents > 0 ? `Falta pagar ${formatMoney(check.dueCents, currency)}.` : "",
    check.moneyChoice && check.moneyCents > 0
      ? `Por lo que pagaste (${formatMoney(check.moneyCents, currency)}), ¿prefieres saldo a favor para otra compra o que te devolvamos tu dinero? Dinos por aquí.`
      : "",
  ]
  return parts.filter(Boolean).join(" ")
}

/**
 * El pedido del cambio (o de la devolución), con la operación de siempre (`createExchangeIn`): lo que
 * se lleva, lo que vuelve, el viaje del recojo y quién paga el envío según lo acordado. El aviso a la
 * clienta lo da el caso.
 */
async function openExchangeIn(
  tx: Db,
  storeId: string,
  actor: string,
  kase: CaseRow,
  original: OrderRow,
  priced: PricedCase,
  check: PolicyCheck,
  now: Date,
) {
  if (!priced.method)
    throw new StoreError(
      409,
      "NO_DELIVERY",
      "Enciende una forma de entrega para el recojo en Configuración › Entregas.",
    )
  const created = await createExchangeIn(
    tx,
    storeId,
    actor,
    original.id,
    {
      returns: kase.returns,
      reason: MOTIVE_NAMES[kase.motive],
      takes: kase.kind === "exchange" ? kase.takes : [],
      deliveryMethodId: priced.method.id,
      zone: original.deliveryZone,
      deliveryListCents: original.deliveryListCents,
      storePaysDelivery: check.chargedCents === 0,
      address: original.address,
      deliverOn: kase.pickupOn,
      paymentMethodId: null,
      whatsapp: false,
    },
    now,
    // El monto fijo por cambio y la diferencia que la tienda eligió no devolver van en su pedido.
    { fromCase: true, feeCents: check.feeCents ?? 0, keepDifference: (check.keptCents ?? 0) > 0 },
  )
  await tx
    .update(returnCase)
    .set({ exchangeOrderId: created.id, updatedAt: new Date() })
    .where(eq(returnCase.id, kase.id))
  return created
}

/**
 * Fuera de la política: una persona decide, con su motivo escrito (decisión 18). Sí: se aprueba como
 * una excepción. No: el caso queda «No se hizo». En los dos casos queda el aviso para la clienta.
 */
export async function decideCaseIn(
  tx: Db,
  storeId: string,
  actor: string,
  caseId: string,
  input: z.infer<typeof caseDecideInput> & z.infer<typeof caseApproveInput>,
  now = new Date(),
) {
  if (input.decision === "yes")
    return approveCaseIn(
      tx,
      storeId,
      actor,
      caseId,
      { pickupOn: input.pickupOn, exception: input.note, notify: input.notify },
      now,
    )
  const kase = await caseIn(tx, storeId, caseId, true)
  if (kase.state !== "requested") throw caseStateError(kase)
  const original = await lockOrder(tx, storeId, kase.orderId)
  const evaluation = await evaluateIn(tx, storeId, kase, original, now)
  await tx
    .update(returnCase)
    .set({
      state: "rejected",
      decidedBy: actor,
      decidedAt: sql`now()`,
      decisionNote: input.note,
      terms: evaluation.check
        ? { ...evaluation.check, sofi: evaluation.sofi, card: evaluation.card }
        : null,
      closedBy: actor,
      closedAt: sql`now()`,
      updatedAt: new Date(),
    })
    .where(eq(returnCase.id, kase.id))
  await logStep(tx, kase, actor, "rejected", { reason: input.note })
  const why = evaluation.check?.outside?.text ?? null
  await tellCustomer(tx, original, actor, (n) => rejectedNotice(n, kase, why), input.notify)
  return { exchangeId: null, number: null }
}

/**
 * Sofi aprueba sola (decisión 17), solo con la casilla de Configuración › Sofi desmarcada y si
 * `agentMayApprove`: lo acordado queda en el caso y el pedido del cambio lo arma gestorIA en su
 * vuelta (`openAgentExchangesIn`), porque la base no deja que Sofi arme cambios ni mueva el stock.
 */
export async function agentApproveIn(tx: Db, storeId: string, caseId: string, now = new Date()) {
  const kase = await caseIn(tx, storeId, caseId, true)
  if (kase.state !== "requested") return false
  if (await personApprovesIn(tx, storeId)) return false
  const original = await orderIn(tx, storeId, kase.orderId)
  const evaluation = await evaluateIn(tx, storeId, kase, original, now)
  if (
    !evaluation.check ||
    !evaluation.priced ||
    !agentMayApprove(kase.kind, evaluation.check, evaluation.priced.facts.short)
  )
    return false
  await tx
    .update(returnCase)
    .set({
      state: "approved",
      decidedBy: SOFI_ACTOR,
      decidedAt: sql`now()`,
      terms: { ...evaluation.check, sofi: evaluation.sofi, card: evaluation.card },
      updatedAt: new Date(),
    })
    .where(eq(returnCase.id, kase.id))
  await logStep(tx, kase, SOFI_ACTOR, "approved", { alone: true })
  return true
}

/**
 * gestorIA arma el pedido del cambio que aprobó Sofi (con el dueño de la base, como lo demás que
 * hace sola): una vez por caso. Si ya no se puede (cambió el pedido o se apagó la forma de entrega),
 * el caso vuelve a «por aprobar» para una persona.
 */
export async function openAgentExchangesIn(ownerDb: Db, now = new Date()): Promise<number> {
  // La red de la vuelta: lo de Sofi se arma apenas lo aprueba (`openAgentExchangeIn`, desde su
  // herramienta); aquí queda lo que no se pudo armar en ese momento.
  const pending = await ownerDb
    .select({ id: returnCase.id, storeId: returnCase.storeId })
    .from(returnCase)
    .where(
      and(
        eq(returnCase.state, "approved"),
        eq(returnCase.decidedBy, SOFI_ACTOR),
        isNull(returnCase.exchangeOrderId),
      ),
    )
  let done = 0
  for (const row of pending)
    try {
      if ((await openAgentExchangeIn(ownerDb, row.storeId, row.id, now)) === "armado") done++
    } catch (error) {
      console.error(`gestoria-api: no se pudo armar el cambio del caso ${row.id}`, error)
    }
  return done
}

/**
 * Arma el pedido del cambio de lo que Sofi aprobó sola, del lado del sistema (el dueño de la base:
 * la base no deja a Sofi mover stock ni armar pedidos), justo después de su transacción. Si la
 * casilla se volvió a marcar o no se puede armar, el caso vuelve a una persona. True si lo armó.
 */
export type AgentExchange = "armado" | "a_persona" | "ya_estaba"

export async function openAgentExchangeIn(
  ownerDb: Db,
  storeId: string,
  caseId: string,
  now = new Date(),
): Promise<AgentExchange> {
  return ownerDb.transaction(async (raw) => {
    const tx = raw as unknown as Db
    const kase = await caseIn(tx, storeId, caseId, true)
    // Ya lo armó la vuelta (o ya lo tomó una persona): no hay nada que hacer.
    if (kase.exchangeOrderId) return "ya_estaba"
    if (kase.state !== "approved" || kase.decidedBy !== SOFI_ACTOR) return "a_persona"
    const backToPerson = async () => {
      await tx
        .update(returnCase)
        .set({
          state: "requested",
          decidedBy: null,
          decidedAt: null,
          terms: null,
          updatedAt: new Date(),
        })
        .where(eq(returnCase.id, kase.id))
      await logStep(tx, kase, GESTORIA_ACTOR, "awaiting_approval", {
        reason: "No se pudo armar el cambio: lo aprueba una persona",
      })
      return "a_persona" as const
    }
    // Con la casilla marcada otra vez, lo aprueba una persona: no hace falta calcularlo.
    if (await personApprovesIn(tx, storeId)) return backToPerson()
    const original = await lockOrder(tx, storeId, kase.orderId)
    const { timeZone, today } = await storeClockIn(tx, storeId, now)
    const result = await priceCase(tx, storeId, original, kase, {
      caseId: kase.id,
      photo: false,
      today,
      timeZone,
      now,
    }).catch(() => null)
    const check = kase.terms as PolicyCheck | null
    if (!result?.ok || !check) return backToPerson()
    const priced = result.priced
    const pickupOn = kase.pickupOn && kase.pickupOn >= today ? kase.pickupOn : null
    // Lo que falle al armarlo (sin una forma de entrega encendida, sin stock) se deshace solo
    // (un punto de guardado) y el caso vuelve a una persona, en vez de quedar aprobado sin pedido.
    const exchange = await raw
      .transaction((inner) =>
        openExchangeIn(
          inner as unknown as Db,
          storeId,
          GESTORIA_ACTOR,
          { ...kase, pickupOn },
          original,
          priced,
          check,
          now,
        ),
      )
      .catch(() => null)
    if (!exchange) return backToPerson()
    await logStep(tx, kase, GESTORIA_ACTOR, "exchange_created", { order: exchange.number })
    await tellCustomer(
      tx,
      original,
      SOFI_ACTOR,
      (n, currency) =>
        `Listo, ${n}: tu cambio quedó confirmado. ${approvedWords(kase.way, kase.kind, pickupOn, check, currency)}`,
    )
    return "armado"
  })
}

/* ------------------------------------------------------------------ recibir y revisar */

export const caseReceiveInput = z.object({
  /** Cómo llegó, en palabras de quien lo recibe («con su caja, sin uso»). */
  note: shortText(300),
  /** Por agencia: el número de envío. */
  tracking: shortText(80),
  notify: notifyInput,
})

/**
 * Llegó lo que vuelve: lo recogió el repartidor, lo trajo a la tienda o llegó por agencia. Queda la
 * hora en que volvió (lo que mide lo que volvió de lo que vendió Sofi) y pasa a «Revisar». Todavía no
 * entra al stock: eso lo decide la revisión. El viaje de una devolución queda entregado.
 */
export async function receiveCaseIn(
  tx: Db,
  storeId: string,
  actor: string,
  caseId: string,
  input: z.infer<typeof caseReceiveInput>,
) {
  const kase = await caseIn(tx, storeId, caseId, true)
  if (kase.state !== "approved" || !kase.exchangeOrderId) throw caseStateError(kase)
  const exchange = await lockOrder(tx, storeId, kase.exchangeOrderId)
  await arrivedIn(tx, kase, exchange, actor, input.note, input.tracking, input.notify)
  // El viaje de una devolución (no lleva nada) es el recojo: con lo recibido, queda entregado.
  if (kase.kind === "return" && (exchange.state === "to_ship" || exchange.state === "on_the_way")) {
    await tx
      .update(saleOrder)
      .set({ state: "delivered", packedAt: null, packedBy: null, updatedAt: new Date() })
      .where(eq(saleOrder.id, exchange.id))
    await logEvent(tx, storeId, exchange.id, actor, "delivered", { pickup: true })
  }
}

/**
 * Lo que vuelve llegó a la tienda (el recojo, o el cambio entregado en el mismo viaje): queda la hora
 * en que volvió y el caso pasa a «Revisar». Lo llama también «Entregado» del pedido del cambio
 * (`pedidos.ts`): en el mismo viaje, el repartidor recogió lo otro. Si el caso ya lo tenía, no hace nada.
 */
export async function arrivedIn(
  tx: Db,
  kase: CaseRow,
  exchange: OrderRow,
  actor: string,
  note: string | null,
  tracking: string | null = null,
  notify = true,
): Promise<boolean> {
  if (kase.state !== "approved") return false
  await tx
    .update(saleOrderReturn)
    .set({ returnedAt: new Date() })
    .where(and(eq(saleOrderReturn.orderId, exchange.id), isNull(saleOrderReturn.returnedAt)))
  await tx
    .update(returnCase)
    .set({
      state: "received",
      receivedBy: actor,
      receivedAt: sql`now()`,
      receivedNote: note,
      ...(tracking ? { tracking } : {}),
      updatedAt: new Date(),
    })
    .where(eq(returnCase.id, kase.id))
  const original = await originalOfCaseIn(tx, kase)
  await logStep(tx, kase, actor, "received", note ? { how: note } : {})
  if (original) {
    await tellCustomer(tx, original, actor, (n) => receivedNotice(n, kase), notify)
  }
  return true
}

/** El caso del pedido de un cambio o una devolución, si lo tiene (los de antes no tienen). */
/**
 * Al anular el pedido de un cambio o de una devolución: si todavía no volvió nada, el caso queda «No
 * se hizo» (y lo que iba a volver puede volver en otro caso). Si ya volvió, no se anula: primero se
 * revisa lo que llegó, que todavía no entró al stock.
 */
export async function cancelCaseOfExchangeIn(
  tx: Db,
  exchange: Pick<OrderRow, "id" | "code">,
  actor: string,
  reason: string,
) {
  const kase = await caseOfExchangeIn(tx, exchange.id)
  if (!kase || kase.state === "closed" || kase.state === "rejected") return
  if (kase.state !== "approved")
    throw new StoreError(
      409,
      "CASE_STATE",
      `Lo que vuelve con el pedido ${exchange.code} ya llegó: revísalo en su caso antes de anularlo.`,
    )
  await tx
    .update(returnCase)
    .set({
      state: "rejected",
      // «No se hizo» lleva su motivo escrito: el de la excepción, o el de la anulación.
      decisionNote: kase.decisionNote ?? reason.trim().slice(0, 300),
      closedBy: actor,
      closedAt: sql`now()`,
      updatedAt: new Date(),
    })
    .where(eq(returnCase.id, kase.id))
  await logStep(tx, kase, actor, "cancelled", { reason: reason })
}

export async function caseOfExchangeIn(tx: Db, exchangeId: string): Promise<CaseRow | null> {
  const [row] = await tx
    .select()
    .from(returnCase)
    .where(eq(returnCase.exchangeOrderId, exchangeId))
    .for("update")
  return row ?? null
}

export const caseReviewInput = z.object({
  lines: z
    .array(
      z
        .object({
          variantId: z.uuid(),
          outcome: z.enum(RETURN_OUTCOMES),
          note: shortText(300),
        })
        .refine((l) => l.outcome === "sellable" || (l.note?.length ?? 0) >= 3, {
          message: "Escribe el motivo: queda en el kardex",
          path: ["note"],
        }),
    )
    .min(1)
    .max(30),
  /** Con «ella elige» sin respuesta: lo que eligió, para darle lo que pagó. */
  wants: z.enum(["original_method", "store_credit"]).nullish(),
  notify: notifyInput,
})

const OUTCOME_WORDS: Record<ReturnOutcome, string> = {
  sellable: "Se puede vender",
  damaged: "Dañado",
  warranty: "Garantía con el proveedor",
}

/**
 * Revisar lo que volvió (decisión 19), siempre una persona: lo que se puede vender entra al stock
 * como «devolución»; lo dañado y lo de garantía entran y salen en el mismo paso como «dañado» o
 * «garantía con el proveedor», con su motivo: no vuelven a lo que se vende. El stock solo cambia con
 * el kardex (ADR 0206). Después sigue el dinero (`settleAfterReviewIn`).
 */
export async function reviewCaseIn(
  tx: Db,
  storeId: string,
  actor: string,
  caseId: string,
  input: z.infer<typeof caseReviewInput>,
) {
  const kase = await caseIn(tx, storeId, caseId, true)
  if (kase.state !== "received" || !kase.exchangeOrderId) throw caseStateError(kase)
  // «Ella elige» y no respondió: gestorIA no elige por ella; la persona anota lo que eligió.
  const terms = kase.terms as PolicyCheck | null
  if (terms?.moneyChoice && terms.moneyCents > 0) {
    if (!input.wants)
      throw new StoreError(400, "VALIDATION_ERROR", "Anota cómo recupera lo que pagó", {
        wants: "¿Saldo a favor o su dinero? Lo que ella eligió",
      })
    await tx
      .update(returnCase)
      .set({ terms: { ...terms, money: input.wants, moneyChoice: false } })
      .where(eq(returnCase.id, kase.id))
  }
  const exchange = await lockOrder(tx, storeId, kase.exchangeOrderId)
  const back = await tx
    .select()
    .from(saleOrderReturn)
    .where(eq(saleOrderReturn.orderId, exchange.id))
    .orderBy(asc(saleOrderReturn.position))
  // La revisión es de cada variante: si volvió en dos filas (dos líneas del pedido), vale para ambas.
  const byVariant = new Map(input.lines.map((l) => [l.variantId, l]))
  const missing = back.find((b) => !byVariant.has(b.variantId))
  if (
    missing ||
    input.lines.length !== byVariant.size ||
    byVariant.size !== new Set(back.map((b) => b.variantId)).size
  )
    throw new StoreError(400, "VALIDATION_ERROR", "Revisa cada cosa que volvió", {
      lines: "Revisa cada cosa que volvió",
    })
  const reference = stockReference(exchange)
  // Primero entra todo lo que volvió; después sale lo que no se puede vender, con su motivo.
  await recordReturn(
    tx,
    storeId,
    actor,
    reference,
    back.map((b) => ({ variantId: b.variantId, quantity: b.quantity, reason: b.reason })),
  )
  const out = back.filter((b) => byVariant.get(b.variantId)!.outcome !== "sellable")
  await recordReturn(
    tx,
    storeId,
    actor,
    reference,
    out.map((b) => {
      const l = byVariant.get(b.variantId)!
      return {
        variantId: b.variantId,
        quantity: b.quantity,
        reason: l.note ?? OUTCOME_WORDS[l.outcome],
        kind: l.outcome as "damaged" | "warranty",
      }
    }),
  )
  for (const b of back) {
    const l = byVariant.get(b.variantId)!
    await tx
      .update(saleOrderReturn)
      .set({
        outcome: l.outcome,
        outcomeNote: l.note,
        reviewedBy: actor,
        reviewedAt: sql`now()`,
      })
      .where(eq(saleOrderReturn.id, b.id))
  }
  await tx
    .update(returnCase)
    .set({ state: "reviewed", reviewedBy: actor, reviewedAt: sql`now()`, updatedAt: new Date() })
    .where(eq(returnCase.id, kase.id))
  await logStep(tx, kase, actor, "reviewed", {
    review: joinByVariant(back).map((b) => ({
      item: itemName(b.productName, b.variantName, b.quantity),
      how: OUTCOME_WORDS[byVariant.get(b.variantId)!.outcome],
      ...(byVariant.get(b.variantId)!.note ? { reason: byVariant.get(b.variantId)!.note } : {}),
    })),
  })
  return settleAfterReviewIn(tx, storeId, actor, kase.id, new Date(), input.notify)
}

/**
 * Lo que sigue a la revisión: si no vuelve dinero (un cambio al mismo precio, o que se cobra), el
 * caso se cierra; si vuelve como saldo a favor, queda en su ficha y se cierra; si vuelve por su medio,
 * espera a quien lo devuelve («Ya lo devolví» o la pasarela).
 */
export async function settleAfterReviewIn(
  tx: Db,
  storeId: string,
  actor: string,
  caseId: string,
  now = new Date(),
  notify = true,
) {
  const kase = await caseIn(tx, storeId, caseId, true)
  const check = kase.terms as PolicyCheck | null
  const original = await orderIn(tx, storeId, kase.orderId)
  const [exchange] = kase.exchangeOrderId
    ? await tx.select().from(saleOrder).where(eq(saleOrder.id, kase.exchangeOrderId))
    : []
  const { timeZone } = await storeClockIn(tx, storeId, now)
  // El saldo a favor queda al revisar (tablero 10): en su ficha, para su próxima compra (dinero).
  if (exchange && check?.money === "store_credit") {
    const left = await leaveCreditIn(
      tx,
      storeId,
      actor,
      {
        caseId: kase.id,
        exchange,
        customerId: original.customerId,
        months: check.creditMonths,
      },
      now,
    )
    if (left.cents > 0) {
      await logStep(tx, kase, actor, "store_credit", { amountCents: left.cents })
      await closeCaseIn(tx, kase, actor, "closed")
      await tellCustomer(
        tx,
        original,
        actor,
        (n, currency) => reviewedNotice(n, currency, timeZone, { credit: left, overCents: 0 }),
        notify,
      )
      return
    }
  }
  // Lo que sobra del pedido del cambio es lo que falta devolver: el saldo único lo dice.
  const over = exchange ? (await balanceIn(tx, exchange)).overCents : 0
  if (over === 0) {
    await closeCaseIn(tx, kase, actor, "closed")
    await tellCustomer(
      tx,
      original,
      actor,
      (n, currency) => reviewedNotice(n, currency, timeZone, { credit: null, overCents: 0 }),
      notify,
    )
    return
  }
  await tellCustomer(
    tx,
    original,
    actor,
    (n, currency) => reviewedNotice(n, currency, timeZone, { credit: null, overCents: over }),
    notify,
  )
}

async function closeCaseIn(
  tx: Db,
  kase: Pick<CaseRow, "id" | "storeId" | "orderId" | "kind">,
  actor: string,
  step: string,
) {
  await tx
    .update(returnCase)
    .set({ state: "closed", closedBy: actor, closedAt: sql`now()`, updatedAt: new Date() })
    .where(eq(returnCase.id, kase.id))
  await logStep(tx, kase, actor, step)
}

export function caseStateError(kase: Pick<CaseRow, "state" | "kind">): StoreError {
  const what = kase.kind === "exchange" ? "Este cambio" : "Esta devolución"
  const words: Record<ReturnCaseState, string> = {
    requested: "todavía espera su aprobación",
    approved: "ya está aprobado y espera que vuelva el producto",
    rejected: "no se hizo",
    received: "ya llegó y espera su revisión",
    reviewed: "ya se revisó",
    closed: "ya terminó",
  }
  return new StoreError(409, "CASE_STATE", `${what} ${words[kase.state]}. Recarga para verlo.`)
}

/* ------------------------------------------------------------------------ las fotos */

/**
 * De quién es la foto de un caso: la clienta del pedido entregado. El repartidor no ve ese pedido
 * (la base solo le deja el de su cambio, que lleva la misma ficha): en su modo se toma de este.
 */
async function photoOwnerIn(
  tx: Db,
  storeId: string,
  kase: Pick<CaseRow, "orderId" | "exchangeOrderId">,
) {
  for (const orderId of [kase.orderId, kase.exchangeOrderId]) {
    if (!orderId) continue
    const [row] = await tx
      .select({
        id: saleOrder.id,
        customerId: saleOrder.customerId,
        conversationId: saleOrder.conversationId,
        test: saleOrder.test,
      })
      .from(saleOrder)
      .where(and(eq(saleOrder.id, orderId), eq(saleOrder.storeId, storeId)))
    if (row) return paymentOwnerOf(row)
  }
  throw new StoreError(404, "NOT_FOUND", "Ese pedido ya no está")
}

/**
 * Una foto del caso (la falla o el recojo), mirada por su contenido como las capturas. Es de la
 * clienta: va al bucket de las clientas (ADR 0246), en la carpeta de la clienta del pedido, y la
 * fila guarda solo su clave. Lo subido se anota en `uploaded`: si la operación entera no termina,
 * quien la llama lo borra (la foto no queda sin dueño en el bucket).
 */
export async function addCasePhotoIn(
  tx: Db,
  files: Storage | null | undefined,
  storeId: string,
  actor: string,
  caseId: string,
  kind: ReturnPhotoKind,
  photo: { bytes: Uint8Array; type: PhotoType },
  uploaded: string[] = [],
) {
  const kase = await caseIn(tx, storeId, caseId, true)
  if (kase.state === "closed" || kase.state === "rejected") throw caseStateError(kase)
  if (!PHOTO_TYPES.includes(photo.type))
    throw new StoreError(400, "VALIDATION_ERROR", "La foto tiene que ser JPEG, PNG o WebP")
  if (photo.bytes.length > MAX_PHOTO_BYTES)
    throw new StoreError(400, "PHOTO_TOO_LARGE", "La foto pesa demasiado. Prueba con otra.")
  if (!files) throw new MediaOff()
  const id = crypto.randomUUID()
  const key = returnCasePhotoKey(storeId, await photoOwnerIn(tx, storeId, kase), caseId, id)
  await files.put(key, photo.bytes, photo.type)
  uploaded.push(key)
  await tx.insert(returnCasePhoto).values({
    id,
    storeId,
    caseId,
    kind,
    photoType: photo.type,
    photoKey: key,
    createdBy: actor,
  })
  await logStep(tx, kase, actor, "photo", { photo: kind })
  return id
}

/** Borra lo que una operación que no terminó dejó subido; nunca tapa el error de la operación. */
export async function dropUploaded(files: Storage | null | undefined, uploaded: string[]) {
  if (!files) return
  for (const key of uploaded) await files.remove(key).catch(() => undefined)
}

/** La foto de un caso: su tipo y su contenido, desde el bucket de las clientas. */
export async function casePhotoIn(
  tx: Db,
  files: Storage | null | undefined,
  storeId: string,
  caseId: string,
  photoId: string,
) {
  uuidOr404(photoId)
  const [row] = await tx
    .select({ type: returnCasePhoto.photoType, key: returnCasePhoto.photoKey })
    .from(returnCasePhoto)
    .where(
      and(
        eq(returnCasePhoto.id, photoId),
        eq(returnCasePhoto.caseId, caseId),
        eq(returnCasePhoto.storeId, storeId),
      ),
    )
  const bytes = row && files ? await files.get(row.key) : null
  if (!row || !bytes) throw new StoreError(404, "NOT_FOUND", "Esa foto ya no está")
  return { type: row.type, photo: bytes }
}

/* ------------------------------------------------------------------- las listas */

/** Los casos de un pedido entregado (o el de su cambio), para su página. */
export async function casesOfOrderIn(tx: Db, storeId: string, orderId: string) {
  const rows = await tx
    .select({
      id: returnCase.id,
      kind: returnCase.kind,
      state: returnCase.state,
      way: returnCase.way,
      insists: returnCase.insists,
      terms: returnCase.terms,
      exchangeOrderId: returnCase.exchangeOrderId,
    })
    .from(returnCase)
    .where(
      and(
        eq(returnCase.storeId, storeId),
        sql`(${returnCase.orderId} = ${orderId} or ${returnCase.exchangeOrderId} = ${orderId})`,
      ),
    )
    .orderBy(desc(returnCase.createdAt))
  return rows.map((r) => ({
    id: r.id,
    kind: r.kind,
    state: r.state,
    stage: stageOf(r, r.terms as PolicyCheck | null),
    /** Este pedido es el del cambio (o de la devolución) del caso, no el entregado. */
    exchange: r.exchangeOrderId === orderId,
  }))
}

/** «Te toca» de un caso: el paso que le toca a quien mira, con su botón y su línea. */
export interface ReturnToDo {
  kind: "return_case"
  when: "now"
  caseId: string
  /** El pedido entregado (el cajón muestra su caso); el del cambio, si ya salió. */
  orderId: string
  exchangeId: string | null
  number: string
  customer: string
  step: CaseToDo["kind"]
  /** El texto del botón: «Aprobar», «Decidir», «Ya llegó», «Revisar», «Ya lo devolví»… */
  label: string
  title: string
  /** La tarjeta: lo que pidió, según la política («Cambio de Andrea: 37 → 38…»). */
  text: string
  /** La foto del producto que vuelve. */
  photoId: string | null
  at: Date
}

/**
 * Lo que le toca a una persona de los cambios y devoluciones, para «Te toca» (decisión 17): aprobar
 * lo que Sofi dejó armado (con la casilla marcada, o lo que Sofi no puede hacer sola), decidir lo que
 * queda fuera de la política y la clienta insiste, recibir lo que trae a la tienda o llega por
 * agencia, revisar lo que volvió y devolver el dinero. Cada cosa, para quien puede resolverla.
 */
export async function returnToDoIn(
  tx: Db,
  storeId: string,
  seat: StoreSeat,
  now = new Date(),
  /** Solo lo de un pedido (el entregado o el del cambio): el botón principal de su página. */
  orderId?: string,
): Promise<ReturnToDo[]> {
  // Sin ninguno de los permisos de un caso no hay nada que le toque.
  if (!can(seat, "sales.handle") && !can(seat, "payments.confirm") && !can(seat, "deliveries"))
    return []
  const rows = await tx
    .select()
    .from(returnCase)
    .where(
      and(
        eq(returnCase.storeId, storeId),
        notInArray(returnCase.state, ["closed", "rejected"]),
        orderId
          ? or(eq(returnCase.orderId, orderId), eq(returnCase.exchangeOrderId, orderId))
          : undefined,
      ),
    )
    .orderBy(asc(returnCase.createdAt))
  if (rows.length === 0) return []
  const ids = [...new Set(rows.map((r) => r.orderId))]
  const orders = new Map(
    (await tx.select().from(saleOrder).where(inArray(saleOrder.id, ids))).map((o) => [o.id, o]),
  )
  const balances = await balancesIn(
    tx,
    rows.flatMap((r) => (r.exchangeOrderId ? [r.exchangeOrderId] : [])),
  )
  // La foto de lo que vuelve: la del producto de su primera línea.
  const lines = await tx
    .select({
      orderId: saleOrderLine.orderId,
      variantId: saleOrderLine.variantId,
      productId: saleOrderLine.productId,
      productName: saleOrderLine.productName,
      variantName: saleOrderLine.variantName,
    })
    .from(saleOrderLine)
    .where(inArray(saleOrderLine.orderId, ids))
  const lineOf = new Map(lines.map((l) => [`${l.orderId}:${l.variantId}`, l]))
  const productOf = new Map(lines.map((l) => [`${l.orderId}:${l.variantId}`, l.productId]))
  const photos = await firstPhotosIn(tx, storeId, [...new Set(lines.map((l) => l.productId))])
  const store = await caseStoreIn(tx, storeId, now)
  const items: ReturnToDo[] = []
  const attends = can(seat, "sales.handle")
  for (const kase of rows) {
    const original = orders.get(kase.orderId)
    if (!original) continue
    if (kase.state === "requested" && !attends) continue
    const evaluation = await evaluateIn(tx, storeId, kase, original, now, store)
    const balance = kase.exchangeOrderId ? balances.get(kase.exchangeOrderId) : undefined
    const toDo = caseToDoOf(
      kase,
      evaluation.check,
      seat,
      original,
      balance?.overCents ?? 0,
      balance?.refundingCents ?? 0,
    )
    if (!toDo) continue
    // Con la casilla desmarcada, lo que Sofi puede hacer sola no le toca a nadie.
    if (toDo.kind === "approve" && evaluation.approver === "sofi") continue
    const first = kase.returns[0]
    const product = first ? productOf.get(`${kase.orderId}:${first.variantId}`) : undefined
    items.push({
      kind: "return_case",
      when: "now",
      caseId: kase.id,
      orderId: original.id,
      exchangeId: kase.exchangeOrderId,
      number: original.code,
      customer: original.customerName,
      step: toDo.kind,
      label: toDo.label,
      title: titleOf(kase, evaluation.check),
      text:
        toDoText(kase, toDo, original, store.currency, balance?.overCents ?? 0, (variantId) => {
          const line = lineOf.get(`${kase.orderId}:${variantId}`)
          return line ? itemName(line.productName, line.variantName) : null
        }) ??
        evaluation.card ??
        "",
      photoId: product ? (photos.get(product) ?? null) : null,
      at: kase.updatedAt,
    })
  }
  return items
}

/* ------------------------------------------------------------------ las vistas previas */

/**
 * «Pedir un cambio o devolución» antes de guardarlo: lo que dice la política de lo que se está
 * armando (dentro o fuera, con sus números), lo que Sofi le diría y quién lo aprueba. No guarda nada.
 */
export async function previewCaseIn(
  tx: Db,
  storeId: string,
  orderId: string,
  input: CaseInput,
  now = new Date(),
) {
  const original = await orderIn(tx, storeId, orderId)
  const store = await caseStoreIn(tx, storeId, now)
  const policy = policyLines(store.policy, store.rules, store.currency)
  const result = await priceCase(tx, storeId, original, input, {
    caseId: null,
    photo: false,
    today: store.today,
    timeZone: store.timeZone,
    now,
  })
  if (!result.ok)
    return {
      check: null,
      sofi: null,
      card: null,
      problems: result.fields,
      approver: "persona" as const,
      policy,
      faultOffer: store.policy.faultOffer,
    }
  const check = checkPolicy(store.policy, result.priced.facts, store.adopted)
  const approver: "persona" | "sofi" =
    store.personApproves || !agentMayApprove(input.kind, check, result.priced.facts.short)
      ? "persona"
      : "sofi"
  const kase = {
    kind: input.kind,
    motive: input.motive,
    way: input.way,
    agency: input.agency,
    pickupOn: input.pickupOn,
    courierId: null,
    slotStart: null,
    slotEnd: null,
  }
  return {
    check,
    sofi: sofiWords(
      store.policy,
      check,
      wordsContextOf(store, original, kase, result.priced, approver === "persona"),
    ),
    card: cardText(kase, original, result.priced, check, store.currency),
    problems: null,
    approver,
    policy,
    faultOffer: store.policy.faultOffer,
  }
}

export const caseNoticeInput = z.object({
  action: z.enum(["approve", "decide", "received", "review", "refund"]),
  pickupOn: caseApproveInput.shape.pickupOn,
  decision: z.enum(["yes", "no"]).nullish(),
  note: z.string().trim().max(300).nullish(),
  via: z.enum(["original_method", "gateway"]).nullish(),
  /** Al revisar con «ella elige» sin respuesta: lo que eligió (`caseReviewInput.wants`). */
  wants: z.enum(["original_method", "store_credit"]).nullish(),
  methodId: z
    .union([z.uuid(), z.literal("")])
    .nullish()
    .transform((value) => value || null),
})

/**
 * El aviso que le quedaría a la clienta con lo que la persona va a confirmar («Que Sofi le avise»,
 * con el texto a la vista): el mismo texto que deja la acción.
 */
export async function caseNoticeIn(
  tx: Db,
  storeId: string,
  caseId: string,
  input: z.infer<typeof caseNoticeInput>,
  now = new Date(),
): Promise<{ text: string }> {
  const kase = await caseIn(tx, storeId, caseId)
  const original = await orderIn(tx, storeId, kase.orderId)
  const store = await caseStoreIn(tx, storeId, now)
  const n = firstName(original.customerName)
  const { currency } = store
  if (input.action === "approve" || input.action === "decide") {
    const evaluation = await evaluateIn(tx, storeId, kase, original, now, store)
    const check = evaluation.check
    if (!check) throw caseStateError(kase)
    if (input.action === "decide" && input.decision === "no")
      return { text: rejectedNotice(n, kase, check.outside?.text ?? null) }
    const pickupOn = input.pickupOn ?? kase.pickupOn
    const exception = check.inside ? null : (input.note ?? "")
    return { text: approvedNotice(n, currency, kase, pickupOn, check, exception) }
  }
  if (input.action === "received") return { text: receivedNotice(n, kase) }
  const check = kase.terms as PolicyCheck | null
  const [exchange] = kase.exchangeOrderId
    ? await tx.select().from(saleOrder).where(eq(saleOrder.id, kase.exchangeOrderId))
    : []
  const overCents = exchange ? (await balanceIn(tx, exchange)).overCents : 0
  if (input.action === "review") {
    // Con saldo a favor, lo que sobra queda en su ficha, con su vencimiento según la política.
    // «Ella elige» sin marcar todavía: el aviso no dice nada del dinero hasta que se anote.
    const pending = check?.moneyChoice && check.moneyCents > 0 && !input.wants
    const money = check?.moneyChoice ? input.wants : check?.money
    const credit =
      money === "store_credit" &&
      overCents > 0 &&
      original.customerId &&
      (await shownCustomerId(tx, original.customerId))
        ? { cents: overCents, expiresAt: creditExpiry(now, check?.creditMonths ?? null) }
        : null
    return {
      text: reviewedNotice(n, currency, store.timeZone, {
        credit,
        overCents: credit || pending ? 0 : overCents,
      }),
    }
  }
  const pending = exchange ? await refundInProgressIn(tx, exchange.id) : null
  const cents = pending?.amountCents ?? overCents
  if (input.via === "gateway")
    return { text: refundedNotice(n, currency, cents, { gateway: true, method: "" }) }
  const method = (await refundMethodIn(tx, storeId, original, input.methodId ?? null))?.name
  return {
    text: refundedNotice(n, currency, cents, {
      gateway: false,
      method: method ?? "tu medio de pago",
    }),
  }
}

/* ------------------------------------------------------------ con la persona de la tienda */

export async function requestCase(
  appDb: Db,
  person: Person,
  storeId: string,
  orderId: string,
  input: CaseInput,
) {
  uuidOr404(orderId)
  return inStore(appDb, person, storeId, "sales.handle", async (tx, seat) => {
    const kase = await requestCaseIn(tx, storeId, person.userId, orderId, input)
    return caseDetailIn(tx, storeId, kase.id, seat)
  })
}

export async function previewCase(
  appDb: Db,
  person: Person,
  storeId: string,
  orderId: string,
  input: CaseInput,
) {
  uuidOr404(orderId)
  return inStore(appDb, person, storeId, "sales.handle", (tx) =>
    previewCaseIn(tx, storeId, orderId, input),
  )
}

/** El texto del aviso, para quien puede dar ese paso (atender, entregas o devolver el dinero). */
export async function caseNotice(
  appDb: Db,
  person: Person,
  storeId: string,
  caseId: string,
  input: z.infer<typeof caseNoticeInput>,
) {
  const permission =
    input.action === "received" || input.action === "review"
      ? "deliveries"
      : input.action === "refund"
        ? "payments.confirm"
        : "sales.handle"
  return inStore(appDb, person, storeId, permission, (tx) =>
    caseNoticeIn(tx, storeId, caseId, input),
  )
}

export async function caseDetail(appDb: Db, person: Person, storeId: string, caseId: string) {
  return inStore(appDb, person, storeId, "sales.handle", (tx, seat) =>
    caseDetailIn(tx, storeId, caseId, seat),
  )
}

export async function approveCase(
  appDb: Db,
  person: Person,
  storeId: string,
  caseId: string,
  input: z.infer<typeof caseApproveInput>,
) {
  return inStore(appDb, person, storeId, "sales.handle", async (tx, seat) => {
    await approveCaseIn(tx, storeId, person.userId, caseId, input)
    return caseDetailIn(tx, storeId, caseId, seat)
  })
}

export async function decideCase(
  appDb: Db,
  person: Person,
  storeId: string,
  caseId: string,
  input: z.infer<typeof caseDecideInput> & z.infer<typeof caseApproveInput>,
) {
  return inStore(appDb, person, storeId, "sales.handle", async (tx, seat) => {
    await decideCaseIn(tx, storeId, person.userId, caseId, input)
    return caseDetailIn(tx, storeId, caseId, seat)
  })
}

export async function receiveCase(
  appDb: Db,
  person: Person,
  storeId: string,
  caseId: string,
  input: z.infer<typeof caseReceiveInput>,
) {
  return inStore(appDb, person, storeId, "deliveries", async (tx, seat) => {
    await receiveCaseIn(tx, storeId, person.userId, caseId, input)
    return caseDetailIn(tx, storeId, caseId, seat)
  })
}

export async function reviewCase(
  appDb: Db,
  person: Person,
  storeId: string,
  caseId: string,
  input: z.infer<typeof caseReviewInput>,
) {
  return inStore(appDb, person, storeId, "deliveries", async (tx, seat) => {
    await reviewCaseIn(tx, storeId, person.userId, caseId, input)
    return caseDetailIn(tx, storeId, caseId, seat)
  })
}

/** Cualquiera que atiende sube la foto de la falla; la del recojo, quien entrega. */
export async function addCasePhoto(
  appDb: Db,
  person: Person,
  storeId: string,
  caseId: string,
  kind: ReturnPhotoKind,
  photo: { bytes: Uint8Array; type: PhotoType },
  files: Storage | null | undefined,
) {
  const uploaded: string[] = []
  try {
    return await inStore(
      appDb,
      person,
      storeId,
      kind === "pickup" ? "deliveries" : "sales.handle",
      async (tx, seat) => {
        await addCasePhotoIn(tx, files, storeId, person.userId, caseId, kind, photo, uploaded)
        return caseDetailIn(tx, storeId, caseId, seat)
      },
    )
  } catch (error) {
    await dropUploaded(files, uploaded)
    throw error
  }
}

export async function casePhoto(
  appDb: Db,
  person: Person,
  storeId: string,
  caseId: string,
  photoId: string,
  files: Storage | null | undefined,
) {
  return inStore(appDb, person, storeId, "sales.handle", (tx) =>
    casePhotoIn(tx, files, storeId, caseId, photoId),
  )
}

/* ------------------------------------------------------------- devolver el dinero */

export const caseRefundInput = z.object({
  /** «Ya lo devolví» (la persona lo devolvió desde su app) o «Aprobar la devolución» (la pasarela). */
  via: z.enum(["original_method", "gateway"]),
  /** «Ya lo devolví»: con qué medio de la tienda; vacío, el del pedido. */
  methodId: z
    .union([z.uuid("Elige con qué lo devolviste"), z.literal("")])
    .nullish()
    .transform((value) => value || null),
  /**
   * La pasarela no respondió y en su panel se ve que la devolución salió: se anota sin volver a
   * pedirla. Sin esto, «Aprobar la devolución» la pide otra vez con la misma clave (no devuelve dos
   * veces).
   */
  confirmed: z.boolean().default(false),
  notify: notifyInput,
})

/** Lo que pide devolver el dinero de un caso: que toque (la política y el saldo único) y el pedido. */
/**
 * Lo que se devuelve del pedido del cambio: lo que sobra (el saldo único) y, si la pasarela lo está
 * devolviendo o no se sabe si lo devolvió, esa devolución en curso (que ya no cuenta como lo que sobra).
 */
async function refundableIn(tx: Db, storeId: string, kase: CaseRow) {
  const check = kase.terms as PolicyCheck | null
  if (!kase.exchangeOrderId || !moneyDue(kase, check)) throw caseStateError(kase)
  const exchange = await lockOrder(tx, storeId, kase.exchangeOrderId)
  // Un pedido del cambio anulado no devuelve nada (su saldo todavía diría lo que sobraba).
  if (exchange.state === "cancelled") throw caseStateError(kase)
  const pending = await refundInProgressIn(tx, exchange.id)
  const { overCents } = await balanceIn(tx, exchange)
  if (pending) return { exchange, overCents, pending }
  if (overCents === 0)
    throw new StoreError(
      409,
      "NOTHING_OVER",
      "Ya no hay nada que devolver en este cambio. Recarga para verlo.",
    )
  return { exchange, overCents, pending: null }
}

/** El pago por la pasarela del pedido entregado: el que se devuelve. */
async function gatewayPaymentIn(tx: Db, orderId: string) {
  const [payment] = await tx
    .select()
    .from(orderPayment)
    .where(
      and(
        eq(orderPayment.orderId, orderId),
        eq(orderPayment.kind, "link"),
        eq(orderPayment.status, "confirmed"),
        isNotNull(orderPayment.provider),
        isNotNull(orderPayment.providerRef),
      ),
    )
    .orderBy(desc(orderPayment.createdAt))
    .limit(1)
  return payment ?? null
}

/** El dinero ya volvió: queda en su historia, se le avisa y, si ya se revisó, se cierra. */
async function refundedIn(
  tx: Db,
  storeId: string,
  actor: string,
  kase: CaseRow,
  cents: number,
  via: { gateway: boolean; method: string },
  notify = true,
) {
  const original = await orderIn(tx, storeId, kase.orderId)
  await logStep(tx, kase, actor, "money_refunded", {
    amountCents: cents,
    original_method: via.method,
    ...(via.gateway ? { gateway: true } : {}),
  })
  await tellCustomer(
    tx,
    original,
    actor,
    (n, currency) => refundedNotice(n, currency, cents, via),
    notify,
  )
  // Lo que se devolvió antes de revisar (si la política lo dice) se cierra al revisar.
  if (kase.state === "reviewed") await closeCaseIn(tx, kase, actor, "closed")
}

/**
 * Devolver el dinero de un caso (decisiones 20 y 21; dinero), siempre una persona y cuando la política
 * dice (después de recibir y revisar, por omisión), por lo que sobra en el saldo único:
 *
 * - «Ya lo devolví»: con Yape o Plin, la persona lo devuelve desde su app y lo anota. gestorIA no
 *   mueve ese dinero.
 * - «Aprobar la devolución»: con la pasarela, la devuelve ella sola. Se pide fuera de la transacción
 *   y con una clave por caso (el proveedor no devuelve dos veces lo mismo). Si no se sabe si salió
 *   (se cortó o tardó), no se vuelve a pedir sola: queda «en duda» hasta que la persona mira su panel
 *   y dice que salió (`confirmed`) o la vuelve a pedir.
 */
/** Lo que la pasarela devolvió (lo dijo ella, o la persona lo vio en su panel): hecho y avisado. */
async function gatewayRefundDoneIn(
  tx: Db,
  storeId: string,
  actor: string,
  kase: CaseRow,
  refund: { id: string; amountCents: number; methodName: string },
  ref: string | null,
  notify?: boolean,
) {
  await settleRefundIn(tx, storeId, actor, refund.id, { kind: "done", ref })
  await tx
    .update(returnCase)
    .set({ refundAttempt: null, refundAttemptNote: null, updatedAt: new Date() })
    .where(eq(returnCase.id, kase.id))
  await refundedIn(
    tx,
    storeId,
    actor,
    kase,
    refund.amountCents,
    { gateway: true, method: refund.methodName },
    notify,
  )
}

export async function refundCase(
  appDb: Db,
  person: Person,
  storeId: string,
  caseId: string,
  input: z.infer<typeof caseRefundInput>,
  link: LinkDeps,
  now = new Date(),
) {
  if (input.via === "original_method" || input.confirmed)
    return inStore(appDb, person, storeId, "payments.confirm", async (tx, seat) => {
      const kase = await caseIn(tx, storeId, caseId, true)
      const { exchange, overCents, pending } = await refundableIn(tx, storeId, kase)
      if (input.confirmed) {
        // En duda y en su panel se ve que salió: lo que estaba en curso queda hecho, sin pedirlo otra vez.
        if (kase.refundAttempt !== "in_doubt" || !pending)
          throw new StoreError(
            409,
            "CASE_STATE",
            "Esta devolución no está en duda. Recarga para verla.",
          )
        await gatewayRefundDoneIn(tx, storeId, person.userId, kase, pending, null, input.notify)
        return caseDetailIn(tx, storeId, caseId, seat, now)
      }
      // La pasarela lo está devolviendo, o no se sabe si lo devolvió: no se devuelve también a mano.
      if (pending)
        throw new StoreError(
          409,
          "REFUND_PENDING",
          "La pasarela está devolviendo este dinero, o no se sabe si lo devolvió: míralo en tu panel antes de devolverlo tú.",
        )
      const { methodName } = await recordRefundIn(tx, storeId, person.userId, exchange.id, {
        amountCents: overCents,
        methodId: input.methodId,
      })
      await refundedIn(
        tx,
        storeId,
        person.userId,
        kase,
        overCents,
        { gateway: false, method: methodName },
        input.notify,
      )
      return caseDetailIn(tx, storeId, caseId, seat, now)
    })

  // Con la pasarela: lo que se pide queda en el libro del dinero «en curso», en su transacción; la
  // llamada va fuera. La clave es la de esa fila: la misma mientras está en duda (Mercado Pago no
  // devuelve dos veces), una nueva después de un no (con la misma repetiría el no guardado).
  const prepared = await inStore(appDb, person, storeId, "payments.confirm", async (tx) => {
    const kase = await caseIn(tx, storeId, caseId, true)
    if (
      kase.refundAttempt === "sending" &&
      kase.refundAttemptAt &&
      now.getTime() - kase.refundAttemptAt.getTime() < 10 * 60_000
    )
      throw new StoreError(409, "REFUND_PENDING", "La pasarela ya está devolviendo este dinero.")
    const { exchange, overCents, pending } = await refundableIn(tx, storeId, kase)
    const payment = await gatewayPaymentIn(tx, kase.orderId)
    if (!payment?.providerRef)
      throw new StoreError(
        409,
        "NOT_BY_GATEWAY",
        "Esta compra no se pagó por la pasarela: devuélvelo desde tu app y toca «Ya lo devolví».",
      )
    const state = await linkStateIn(
      tx,
      storeId,
      new Date(),
      payment.provider as PaymentLinkProvider,
    )
    const provider = payment.provider as PaymentLinkProvider
    const adapter = provider === "mercadopago" ? link.adapters.mercadopago : undefined
    if (!state?.usable || !link.secretsKey || !adapter?.refund)
      throw new StoreError(
        409,
        "LINK_NOT_CONNECTED",
        "La pasarela no puede devolverlo ahora: devuélvelo desde tu panel de Mercado Pago y toca «Ya lo devolví».",
      )
    const refund =
      pending ??
      (await recordRefundIn(
        tx,
        storeId,
        person.userId,
        exchange.id,
        { amountCents: overCents, methodId: null },
        {
          provider,
          ref: null,
          methodName: payment.methodName,
          methodType: payment.methodType,
        },
        { inProgress: true },
      ))
    await tx
      .update(returnCase)
      .set({
        refundAttempt: "sending",
        refundAttemptAt: now,
        refundAttemptNote: null,
        updatedAt: new Date(),
      })
      .where(eq(returnCase.id, kase.id))
    await logStep(tx, kase, person.userId, "refund_requested", { amountCents: refund.amountCents })
    const { currency } = await storeRow(tx, storeId)
    return {
      refundId: refund.id,
      amountCents: refund.amountCents,
      currency,
      secretsKey: link.secretsKey,
      refund: adapter.refund.bind(adapter),
      paymentRef: payment.providerRef,
      methodName: payment.methodName,
      sealed: await linkTokenIn(tx, storeId, provider),
    }
  })
  let result: LinkRefund
  try {
    const token = openSecret(prepared.secretsKey, storeId, prepared.sealed)
    // Si el proveedor ya no reconoce el token, la pasarela queda «sin permiso» (`withLinkToken`).
    result = await withLinkToken(link, storeId, prepared.sealed, () =>
      prepared.refund(token, prepared.paymentRef, {
        amountCents: prepared.amountCents,
        currency: prepared.currency,
        idempotencyKey: `gestoria-devolucion-${prepared.refundId}`,
      }),
    )
  } catch (error) {
    // Un token que el proveedor ya no reconoce es un no: no devolvió nada. Lo demás no se sabe.
    result =
      error instanceof StoreError && error.code === LINK_REVOKED
        ? { kind: "rejected", message: error.message }
        : { kind: "in_doubt", message: "No se pudo hablar con la pasarela." }
  }
  return inStore(appDb, person, storeId, "payments.confirm", async (tx, seat) => {
    const kase = await caseIn(tx, storeId, caseId, true)
    // Mientras tanto otra persona pudo darla por hecha («Ya salió»): entonces no hay nada que anotar.
    const [row] = await tx
      .select({ status: orderRefund.status })
      .from(orderRefund)
      .where(eq(orderRefund.id, prepared.refundId))
    if (row?.status !== "in_progress") return caseDetailIn(tx, storeId, caseId, seat, now)
    if (result.kind === "done") {
      // El dinero ya salió: lo que estaba en curso queda hecho, con su número de devolución.
      await gatewayRefundDoneIn(
        tx,
        storeId,
        person.userId,
        kase,
        {
          id: prepared.refundId,
          amountCents: prepared.amountCents,
          methodName: prepared.methodName,
        },
        result.ref,
        input.notify,
      )
    } else {
      // Un no: deja de estar en curso (y lo que sobra vuelve a faltar devolver). En duda: sigue en
      // curso, sin pedirse solo otra vez.
      if (result.kind === "rejected")
        await settleRefundIn(tx, storeId, person.userId, prepared.refundId, {
          kind: "rejected",
        })
      await tx
        .update(returnCase)
        .set({
          refundAttempt: result.kind === "rejected" ? "rejected" : "in_doubt",
          refundAttemptNote:
            result.kind === "in_doubt"
              ? `${result.message} Revisa en tu panel si la devolución salió: si salió, dilo aquí; si no, vuelve a pedirla.`
              : result.message,
          updatedAt: new Date(),
        })
        .where(eq(returnCase.id, kase.id))
      await logStep(tx, kase, person.userId, `refund_${result.kind}`, {
        reason: result.message,
      })
    }
    return caseDetailIn(tx, storeId, caseId, seat, now)
  })
}
