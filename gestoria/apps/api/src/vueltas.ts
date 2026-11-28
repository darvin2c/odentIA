import {
  accountCopy,
  type CaseLine,
  type Db,
  NOT_EXCHANGED,
  orderEvent,
  orderPayment,
  orderRefund,
  type PaymentLinkProvider,
  PHOTO_TYPES,
  type PhotoType,
  RETURN_CASE_KINDS,
  RETURN_MOTIVES,
  RETURN_OUTCOMES,
  RETURN_WAYS,
  type ReturnCaseState,
  type ReturnOutcome,
  type ReturnPhotoKind,
  returnCase,
  returnCasePhoto,
  saleOrder,
  saleOrderLine,
  saleOrderReturn,
  storeAgent,
  storeDeliveryMethod,
  storeReturnPolicy,
} from "@gestoria/db"
import { and, asc, desc, eq, inArray, isNotNull, isNull, ne, notInArray, sql } from "drizzle-orm"
import { z } from "zod"
import { agentName, GESTORIA_ACTOR, SOFI_ACTOR } from "./agente.js"
import { createExchangeIn, recordRefundIn, takePrices } from "./cambios.js"
import type { Person } from "./cuenta.js"
import { formatMoney } from "./dinero.js"
import { deliveryPriceOf } from "./entregas.js"
import { dayIn, storeClockIn } from "./hora.js"
import { LINK_REVOKED, type LinkRefund } from "./link-de-pago.js"
import { linkStateIn, linkTokenIn } from "./pasarela.js"
import {
  dayText,
  type LinkDeps,
  lockOrder,
  logEvent,
  notifyCustomer,
  type OrderRow,
  pad,
  returnableIn,
  stockReference,
  storeRow,
  uuidOr404,
  variantPrices,
  withLinkToken,
} from "./pedidos.js"
import { can, type StoreSeat } from "./permisos.js"
import {
  type CaseFacts,
  checkPolicy,
  MOTIVE_NAMES,
  type PolicyCheck,
  policyExamples,
  policyInput,
  policyLines,
  policyProblem,
  RECOMMENDED,
  type ReturnPolicy,
  RUBRO_NAMES,
  sofiWords,
  type WordsContext,
} from "./politica.js"
import { autoUnitCents, floorUnitCents } from "./precio.js"
import { balanceIn } from "./saldo.js"
import { creditWords, leaveCreditIn } from "./saldo-a-favor.js"
import { courierNamesIn, slotLabel } from "./repartidores.js"
import { openSecret } from "./secretos.js"
import { recordReturn } from "./stock.js"
import { inStore, StoreError } from "./tiendas.js"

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
 * La política se evalúa en un solo lugar (`checkPolicy` de `politica.ts`) para Sofi, «Te toca» y la
 * página. Mientras está solicitado, el caso se evalúa con la política de hoy (si la tienda la cambia,
 * se rearma solo); al aprobarlo, queda lo acordado (`terms`).
 */

/* ------------------------------------------------------------------------ la política */

/** La política guardada de la tienda, o la recomendada de Calzado si todavía no eligió. */
export async function returnPolicyIn(
  tx: Db,
  storeId: string,
): Promise<{ policy: ReturnPolicy; saved: boolean }> {
  const [row] = await tx
    .select()
    .from(storeReturnPolicy)
    .where(eq(storeReturnPolicy.storeId, storeId))
  if (!row) return { policy: RECOMMENDED.calzado, saved: false }
  const { storeId: _, updatedBy: __, updatedAt: ___, ...policy } = row
  return { policy: policy as ReturnPolicy, saved: true }
}

/** La pantalla de la política: lo guardado (o la recomendada), las recomendadas y lo que dice Sofi. */
export async function returnPolicyScreen(appDb: Db, person: Person, storeId: string) {
  return inStore(appDb, person, storeId, "configuracion", async (tx) => {
    const { policy, saved } = await returnPolicyIn(tx, storeId)
    const { name, currency } = await storeRow(tx, storeId)
    return {
      policy,
      saved,
      recommended: RECOMMENDED,
      rubros: RUBRO_NAMES,
      examples: policyExamples(policy, name, currency),
      lines: policyLines(policy),
    }
  })
}

/** «Así lo dice Sofi» mientras se edita: lo mismo que diría con esa política, sin guardarla. */
export async function previewReturnPolicy(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof policyInput>,
) {
  return inStore(appDb, person, storeId, "configuracion", async (tx) => {
    const { name, currency } = await storeRow(tx, storeId)
    return {
      examples: policyExamples(input, name, currency),
      lines: policyLines(input),
      fields: policyProblem(input) ?? {},
    }
  })
}

/** Guarda la política: Sofi la usa desde ya y los casos por aprobar se evalúan con ella. */
export async function saveReturnPolicy(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof policyInput>,
) {
  const problem = policyProblem(input)
  if (problem) throw new StoreError(400, "VALIDATION_ERROR", Object.values(problem)[0]!, problem)
  return inStore(appDb, person, storeId, "configuracion", async (tx) => {
    const values = { ...input, updatedBy: person.userId, updatedAt: new Date() }
    await tx
      .insert(storeReturnPolicy)
      .values({ storeId, ...values })
      .onConflictDoUpdate({ target: storeReturnPolicy.storeId, set: values })
    const { name, currency } = await storeRow(tx, storeId)
    return {
      policy: input,
      saved: true,
      recommended: RECOMMENDED,
      rubros: RUBRO_NAMES,
      examples: policyExamples(input, name, currency),
      lines: policyLines(input),
    }
  })
}

/* ---------------------------------------------------------------------- el caso */

const line = z.object({
  variantId: z.uuid("Elige el producto"),
  quantity: z.number().int("Escribe un número entero").min(1, "Al menos 1").max(1000),
})
const shortText = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Máximo ${max} caracteres`)
    .nullish()
    .transform((v) => v || null)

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
    .enum(["medio", "saldo"])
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

const DAY_MS = 86_400_000
/** Los días entre dos fechas de calendario («2026-11-20» a «2026-11-28»: 8). */
const daysBetween = (from: string, to: string) =>
  Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / DAY_MS)

/** Lo que dice la tienda de una variante: «la 38», o el producto si no tiene opciones. */
function itemWords(productName: string, variantName: string): string {
  if (variantName === "Única") return productName.toLowerCase()
  return `la ${variantName.split(" · ").at(-1)}`
}
const itemName = (productName: string, variantName: string, quantity = 1) =>
  `${productName}${variantName === "Única" ? "" : ` ${variantName}`}${quantity > 1 ? ` × ${quantity}` : ""}`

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
    .where(and(eq(orderEvent.orderId, orderId), eq(orderEvent.action, "entregado")))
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
    way === "tienda" ? "OnSitePickup" : way === "agencia" ? "ParcelService" : "DeliveryModeOwnFleet"
  if (own?.type === wanted) return own
  return methods.find((m) => m.type === wanted) ?? own ?? null
}

interface PricedCase {
  facts: CaseFacts
  back: {
    variantId: string
    productName: string
    variantName: string
    quantity: number
    unitCents: number
  }[]
  takes: {
    variantId: string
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
  const fields: Record<string, string> = {}
  if (original.state !== "entregado" || original.test || original.exchangeOfId)
    throw new StoreError(
      409,
      "ORDER_STATE",
      original.exchangeOfId
        ? `El pedido ${pad(original.number)} ya es un cambio: el caso va en el pedido entregado de antes.`
        : `El pedido ${pad(original.number)} todavía no se entregó: usa «Cambiar».`,
    )
  const lines = await tx
    .select()
    .from(saleOrderLine)
    .where(eq(saleOrderLine.orderId, original.id))
    .orderBy(asc(saleOrderLine.position))
  // Lo que todavía puede volver: lo entregado menos lo que vuelve en sus cambios y en los casos que
  // esperan su aprobación.
  const free = new Map(
    (await returnableIn(tx, storeId, original.id, lines)).map((r) => [r.variantId, r.quantity]),
  )
  const waiting = await tx
    .select({ id: returnCase.id, returns: returnCase.returns })
    .from(returnCase)
    .where(
      and(
        eq(returnCase.orderId, original.id),
        eq(returnCase.state, "solicitado"),
        options.caseId ? ne(returnCase.id, options.caseId) : undefined,
      ),
    )
  for (const other of waiting)
    for (const r of other.returns) free.set(r.variantId, (free.get(r.variantId) ?? 0) - r.quantity)
  const back: PricedCase["back"] = []
  let onSale = false
  input.returns.forEach((ret, i) => {
    const l = lines.find((x) => x.variantId === ret.variantId)
    if (!l) {
      fields[`returns.${i}.variantId`] = `Eso no va en el pedido ${pad(original.number)}`
      return
    }
    if (input.returns.findIndex((r) => r.variantId === ret.variantId) !== i) {
      fields[`returns.${i}.variantId`] = "Ya está en lo que vuelve: cambia su cantidad"
      return
    }
    const left = free.get(ret.variantId) ?? 0
    if (left <= 0) fields[`returns.${i}.quantity`] = "Ya vuelve en otro cambio"
    else if (ret.quantity > left)
      fields[`returns.${i}.quantity`] =
        left === 1 ? "Vuelve 1 como máximo" : `Vuelven ${left} como máximo`
    if (l.autoUnitCents < l.listUnitCents) onSale = true
    back.push({
      variantId: l.variantId,
      productName: l.productName,
      variantName: l.variantName,
      quantity: ret.quantity,
      unitCents: l.gift ? 0 : l.unitCents,
    })
  })
  if (input.kind === "cambio" && input.takes.length === 0)
    fields.takes = "Elige lo que se lleva, o anótalo como devolución"
  const ids = input.takes.map((t) => t.variantId)
  const rows = ids.length
    ? await variantPrices(tx, storeId, options.today, ids, { now: options.now })
    : []
  const byId = new Map(rows.map((row) => [row.id, row]))
  const bought = new Map<string, number>()
  for (const take of input.takes) {
    const row = byId.get(take.variantId)
    if (row) bought.set(row.productId, (bought.get(row.productId) ?? 0) + take.quantity)
  }
  const takeLines: (Parameters<typeof takePrices>[0][number] & {
    variantId: string
    productName: string
    variantName: string
    stock: number
  })[] = []
  input.takes.forEach((take, i) => {
    const row = byId.get(take.variantId)
    if (ids.indexOf(take.variantId) !== i) {
      fields[`takes.${i}.variantId`] = "Ya está en lo que se lleva: cambia su cantidad"
      return
    }
    if (!row || row.removedAt) {
      fields[`takes.${i}.variantId`] = "Esa variante ya no se vende"
      return
    }
    const auto = autoUnitCents(row.pricing, bought.get(row.productId) ?? 0)
    takeLines.push({
      variantId: row.id,
      productId: row.productId,
      productName: row.productName,
      variantName: row.variantName,
      stock: row.stock,
      quantity: take.quantity,
      listUnitCents: row.pricing.listUnitCents,
      autoUnitCents: auto,
      floorUnitCents: floorUnitCents(auto, row.pricing.minPriceCents),
    })
  })
  const prices = takePrices(
    takeLines,
    back.map((b) => {
      const l = lines.find((x) => x.variantId === b.variantId)!
      return { productId: l.productId, quantity: b.quantity, unitCents: b.unitCents }
    }),
  )
  const takes = takeLines.map((t, k) => ({
    variantId: t.variantId,
    productName: t.productName,
    variantName: t.variantName,
    quantity: t.quantity,
    unitCents: prices[k]!,
    short: t.stock < t.quantity,
  }))
  const method = await exchangeMethodIn(tx, storeId, original, input.way)
  let tripCents = 0
  if (input.way !== "tienda") {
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
        ne(saleOrder.state, "anulado"),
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
        notChangeable: input.notChangeable,
        onSale,
        way: input.way,
        backCents: sum(back),
        takesCents: sum(takes),
        tripCents,
        exchangesBefore: Number(before?.n ?? 0),
        short: takes.filter((t) => t.short).map((t) => itemName(t.productName, t.variantName)),
        hasCustomer: original.customerId !== null,
        wants: input.wants,
      },
    },
  }
}

/** Si la tienda tiene marcada la casilla de Configuración › Sofi (como viene). */
async function personApprovesIn(tx: Db, storeId: string): Promise<boolean> {
  const [row] = await tx
    .select({ on: storeAgent.handoffReturns })
    .from(storeAgent)
    .where(eq(storeAgent.storeId, storeId))
  return row?.on ?? true
}

/** Las palabras que necesita Sofi: nombres y montos del caso, nada inventado. */
async function wordsContextIn(
  tx: Db,
  storeId: string,
  original: OrderRow,
  kase: Pick<CaseRow, "way" | "agency" | "pickupOn" | "courierId" | "slotStart" | "slotEnd">,
  priced: PricedCase,
  personApproves: boolean,
): Promise<WordsContext> {
  const { name, currency } = await storeRow(tx, storeId)
  const courierId = kase.courierId ?? original.courierId
  const couriers = courierId ? await courierNamesIn(tx, storeId) : new Map<string, string>()
  const slot =
    kase.slotStart !== null && kase.slotEnd !== null
      ? { start: kase.slotStart, end: kase.slotEnd }
      : original.slotStart !== null && original.slotEnd !== null
        ? { start: original.slotStart, end: original.slotEnd }
        : null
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
      kase.way === "recojo"
        ? {
            courier: courierId ? (couriers.get(courierId) ?? null) : null,
            day: kase.pickupOn ? dayText(kase.pickupOn) : null,
            slot: slot ? slotLabel(slot) : null,
          }
        : null,
    agency: kase.way === "agencia" ? (kase.agency ?? "") : null,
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
  const n = original.customerName.trim().split(/\s+/)[0] ?? ""
  const money = (cents: number) => formatMoney(cents, currency)
  const title = titleOf(kase, check)
  const back = priced.back[0]
  const take = priced.takes[0]
  const what =
    take && back
      ? take.productName === back.productName
        ? `${back.variantName.split(" · ").at(-1)} → ${take.variantName.split(" · ").at(-1)}`
        : `${back.productName} → ${take.productName}`
      : priced.back.map((b) => itemName(b.productName, b.variantName, b.quantity)).join(", ")
  const plata =
    check.dueCents > 0
      ? `${money(check.dueCents)} por cobrar`
      : check.moneyCents > 0
        ? `${money(check.moneyCents)} ${check.money === "saldo" ? "a su favor" : "por devolver"}`
        : kase.kind === "cambio"
          ? "mismo precio"
          : "sin dinero que devolver"
  const way = {
    recojo: "lo recoge el repartidor",
    tienda: `${n} lo trae a la tienda`,
    agencia: "vuelve por agencia",
  }[kase.way]
  return check.outside
    ? `${title} de ${n}: ${what}. Fuera de tu política: ${check.outside.text.charAt(0).toLowerCase()}${check.outside.text.slice(1)}.`
    : `${title} de ${n}: ${what}, ${plata}, ${way}. Dentro de tu política.`
}

/**
 * La evaluación de un caso con la política: la de hoy mientras espera su aprobación (si la tienda
 * cambia la política, se rearma sola) y lo acordado (`terms`) desde que se aprobó.
 */
async function evaluateIn(tx: Db, storeId: string, kase: CaseRow, original: OrderRow, now: Date) {
  const { policy } = await returnPolicyIn(tx, storeId)
  const personApproves = await personApprovesIn(tx, storeId)
  const { currency } = await storeRow(tx, storeId)
  const agreed = kase.terms as (PolicyCheck & { sofi?: string; card?: string }) | null
  if (kase.state !== "solicitado")
    return {
      policy,
      priced: null,
      lines: kase.exchangeOrderId ? await exchangeLinesIn(tx, kase.exchangeOrderId) : null,
      check: agreed,
      problems: null,
      sofi: agreed?.sofi ?? null,
      card: agreed?.card ?? null,
      personApproves,
      approver: "persona" as const,
    }
  const { timeZone, today } = await storeClockIn(tx, storeId, now)
  const photo = await hasPhotoIn(tx, kase.id, "falla")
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
  const check = checkPolicy(policy, priced.facts)
  // Lo aprueba una persona con la casilla marcada, o si Sofi no puede hacerlo sola.
  const approver: "persona" | "sofi" =
    personApproves || !agentMayApprove(kase.kind, check, priced.facts.short) ? "persona" : "sofi"
  const ctx = await wordsContextIn(tx, storeId, original, kase, priced, approver === "persona")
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
): Promise<Pick<PricedCase, "back" | "takes">> {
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
      productName: b.productName,
      variantName: b.variantName,
      quantity: b.quantity,
      unitCents: b.unitCents,
    })),
    takes: takes.map((t) => ({
      variantId: t.variantId,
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
    kind === "cambio" &&
    short.length === 0 &&
    check.dueCents === 0 &&
    check.moneyCents === 0
  )
}

/** Lo que el caso le cuenta al pedido entregado: cada paso, con quién lo dio. */
async function logStep(
  tx: Db,
  kase: Pick<CaseRow, "id" | "storeId" | "orderId" | "kind">,
  actor: string,
  step: string,
  detail: Record<string, unknown> = {},
) {
  await logEvent(tx, kase.storeId, kase.orderId, actor, "vuelta", {
    caso: kase.id,
    tipo: kase.kind,
    paso: step,
    ...detail,
  })
}

/** Un aviso a la clienta del caso: queda en la historia del pedido entregado, sin enviarse (B2). */
async function tellCustomer(
  tx: Db,
  original: OrderRow,
  actor: string,
  currency: string,
  text: string,
) {
  await notifyCustomer(tx, original, actor, currency, "vuelta", { text })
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
            eq(returnCase.state, "solicitado"),
          ),
        )
        .for("update")
    : []
  const result = await priceCase(tx, storeId, original, input, {
    caseId: open?.id ?? null,
    photo: open ? await hasPhotoIn(tx, open.id, "falla") : false,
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
    takes: (input.kind === "cambio" ? input.takes : []) as CaseLine[],
    way: input.way,
    agency: input.way === "agencia" ? input.agency : null,
    agencyCity: input.way === "agencia" ? input.agencyCity : null,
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
    await logStep(tx, kase, actor, "solicitado", {
      motivo: MOTIVE_NAMES[input.motive],
      ...(input.said ? { cita: input.said } : {}),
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
  const evaluation = await evaluateIn(tx, storeId, kase, original, now)
  const [exchange] = kase.exchangeOrderId
    ? await tx.select().from(saleOrder).where(eq(saleOrder.id, kase.exchangeOrderId))
    : []
  const backRows = exchange
    ? await tx
        .select()
        .from(saleOrderReturn)
        .where(eq(saleOrderReturn.orderId, exchange.id))
        .orderBy(asc(saleOrderReturn.position))
    : []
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
  const names = await namesIn(tx, people)
  const couriers = await courierNamesIn(tx, storeId)
  const { currency } = await storeRow(tx, storeId)
  const check = evaluation.check
  const outcomes = new Map(backRows.map((r) => [r.variantId, r]))
  const lines = {
    returns: (evaluation.lines?.back ?? []).map((b) => ({
      variantId: b.variantId,
      name: itemName(b.productName, b.variantName),
      quantity: b.quantity,
      unitCents: b.unitCents,
      outcome: outcomes.get(b.variantId)?.outcome ?? null,
      outcomeNote: outcomes.get(b.variantId)?.outcomeNote ?? null,
    })),
    takes: (evaluation.lines?.takes ?? []).map((t) => ({
      variantId: t.variantId,
      name: itemName(t.productName, t.variantName),
      quantity: t.quantity,
      unitCents: t.unitCents,
      short: t.short,
    })),
  }
  const overCents = exchange ? (await balanceIn(tx, exchange)).overCents : 0
  const toDo = seat ? caseToDoOf(kase, check, seat, original, overCents) : null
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
    order: { id: original.id, number: pad(original.number) },
    exchange: exchange
      ? { id: exchange.id, number: pad(exchange.number), state: exchange.state }
      : null,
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
      slot:
        exchange?.slotStart != null && exchange.slotEnd != null
          ? slotLabel({ start: exchange.slotStart, end: exchange.slotEnd })
          : kase.slotStart !== null && kase.slotEnd !== null
            ? slotLabel({ start: kase.slotStart, end: kase.slotEnd })
            : null,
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
      ? { attempt: kase.refundAttempt, note: kase.refundAttemptNote }
      : null,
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

async function namesIn(tx: Db, ids: string[]): Promise<Map<string, string>> {
  const people = ids.filter((id) => !agentName(id))
  const rows = people.length
    ? await tx
        .select({ id: accountCopy.userId, name: accountCopy.name })
        .from(accountCopy)
        .where(inArray(accountCopy.userId, [...new Set(people)]))
    : []
  const names = new Map(rows.map((r) => [r.id, r.name]))
  for (const id of ids) {
    const agent = agentName(id)
    if (agent) names.set(id, agent)
  }
  return names
}

function titleOf(kase: Pick<CaseRow, "kind">, check: PolicyCheck | null): string {
  if (kase.kind === "devolucion") return "Devolución"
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
  const what = kase.kind === "cambio" ? "Cambio" : "Devolución"
  switch (kase.state) {
    case "solicitado":
      return check && !check.inside ? "Fuera de tu política" : `${what} por aprobar`
    case "aprobado":
      return kase.way === "recojo"
        ? "Por recoger"
        : kase.way === "tienda"
          ? "Lo trae a la tienda"
          : "En camino de vuelta"
    case "recibido":
      return `${what} por revisar`
    case "revisado":
      return "Dinero por devolver"
    case "rechazado":
      return "No se hizo"
    case "cerrado":
      return "Terminado"
  }
}

export interface CaseStepItem {
  step: "solicitado" | "aprobado" | "vuelve" | "revisado" | "final"
  label: string
  status: "hecho" | "ahora" | "falta" | "no_llego"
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
  const n = ctx.customer.trim().split(/\s+/)[0] ?? ctx.customer
  const who = (id: string | null) => (id ? (names.get(id) ?? "Alguien del equipo") : "")
  const done = (id: string | null, at: Date | null, text: string | null = null) =>
    id && at ? { name: who(id), at: at.toISOString(), text } : null
  const money = check?.moneyCents
    ? check.money === "saldo"
      ? "Saldo a favor"
      : "Dinero devuelto"
    : null
  const final = kase.kind === "cambio" && !money ? "Cambio enviado" : (money ?? "Cerrado")
  const back =
    kase.way === "agencia"
      ? "En camino de vuelta"
      : kase.way === "tienda"
        ? "Lo trae a la tienda"
        : "Por recoger"
  const rejected = kase.state === "rechazado"
  const shipped = exchange && (exchange.state === "en_camino" || exchange.state === "entregado")
  const steps: CaseStepItem[] = [
    {
      step: "solicitado",
      label: "Solicitado",
      status: "hecho",
      done: done(kase.createdBy, kase.createdAt, kase.said ? `«${kase.said}»` : null),
      next: null,
    },
    {
      step: "aprobado",
      label: rejected ? "No se hizo" : "Aprobado",
      status: kase.decidedAt ? "hecho" : "ahora",
      done: done(
        kase.decidedBy,
        kase.decidedAt,
        kase.exception ? "Excepción a la política" : kase.decisionNote,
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
      step: "vuelve",
      label: kase.receivedAt
        ? kase.way === "recojo"
          ? "Recogido"
          : kase.way === "tienda"
            ? "Lo trajo a la tienda"
            : "Llegó por agencia"
        : back,
      status: kase.receivedAt ? "hecho" : "falta",
      done: done(kase.receivedBy, kase.receivedAt, kase.receivedNote),
      next: kase.receivedAt
        ? null
        : kase.way === "agencia"
          ? {
              name: kase.agency ?? "La agencia",
              when: kase.tracking ? `N.º ${kase.tracking}` : "Espera el número de envío",
            }
          : kase.way === "tienda"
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
      step: "revisado",
      label: "Recibido y revisado",
      status: kase.reviewedAt ? "hecho" : "falta",
      done: done(kase.reviewedBy, kase.reviewedAt),
      next: kase.reviewedAt ? null : { name: "Una persona", when: "Al llegar" },
    },
    {
      step: "final",
      label: final,
      status: kase.closedAt && !rejected ? "hecho" : "falta",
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
                when: kase.way === "recojo" ? "En el mismo viaje" : "Al llegar lo que vuelve",
              }
            : final === "Saldo a favor"
              ? { name: "gestorIA", when: "Al revisar" }
              : {
                  name: ctx.paidByLink ? "La pasarela" : "Una persona",
                  when:
                    check?.moneyWhen === "falla_foto"
                      ? "Al aprobar"
                      : check?.moneyWhen === "recoger"
                        ? "Al recoger"
                        : "Después de revisar",
                },
    },
  ]
  if (rejected)
    return steps.map((s) =>
      s.step === "solicitado" || s.step === "aprobado"
        ? { ...s, status: "hecho" }
        : { ...s, status: "no_llego", next: null },
    )
  // El paso de ahora es el primero que falta.
  const at = steps.findIndex((s) => s.status !== "hecho")
  return steps.map((s, i) => (i === at && s.status === "falta" ? { ...s, status: "ahora" } : s))
}

/** Lo que le toca a quien mira el caso, si le toca: su único botón. */
export type CaseToDo =
  | { kind: "aprobar"; label: "Aprobar" }
  | { kind: "decidir"; label: "Decidir" }
  | { kind: "recibir"; label: "Ya llegó" }
  | { kind: "revisar"; label: "Revisar" }
  | { kind: "devolver"; label: "Aprobar la devolución" | "Ya lo devolví"; viaPasarela: boolean }

function caseToDoOf(
  kase: CaseRow,
  check: PolicyCheck | null,
  seat: StoreSeat,
  original: Pick<OrderRow, "paymentCollection">,
  /** Lo que sobra del pedido del cambio (el saldo único): lo que falta devolver. */
  overCents: number,
): CaseToDo | null {
  if (kase.state === "solicitado" && can(seat, "ventas.atender")) {
    if (check && !check.inside) return kase.insists ? { kind: "decidir", label: "Decidir" } : null
    return { kind: "aprobar", label: "Aprobar" }
  }
  // El dinero, cuando la política dice (después de revisar, por omisión), y solo si sobra algo.
  if (overCents > 0 && moneyDue(kase, check) && can(seat, "pagos.confirmar")) {
    const viaPasarela = original.paymentCollection === "link"
    return viaPasarela
      ? { kind: "devolver", label: "Aprobar la devolución", viaPasarela }
      : { kind: "devolver", label: "Ya lo devolví", viaPasarela }
  }
  // Lo trae a la tienda o llega por agencia: quien lo recibe lo anota. El recojo lo marca el viaje.
  if (kase.state === "aprobado" && kase.way !== "recojo" && can(seat, "entregas"))
    return { kind: "recibir", label: "Ya llegó" }
  if (kase.state === "recibido" && can(seat, "entregas"))
    return { kind: "revisar", label: "Revisar" }
  return null
}

/**
 * Si ya toca devolver el dinero por su medio, según lo acordado (decisión 20): después de recibir y
 * revisar (lo recomendado), al recoger, o al aprobar con la falla clara y su foto. Siempre lo hace
 * una persona.
 */
function moneyDue(kase: Pick<CaseRow, "state">, check: PolicyCheck | null): boolean {
  if (!check?.moneyCents || check.money !== "medio") return false
  if (kase.state === "revisado") return true
  if (check.moneyWhen === "recoger") return kase.state === "recibido"
  if (check.moneyWhen === "falla_foto")
    return kase.state === "aprobado" || kase.state === "recibido"
  return false
}

/* -------------------------------------------------------------------- aprobar o no */

export const caseApproveInput = z.object({
  /** El día del recojo (o del cambio, que va en el mismo viaje); sin día, sale apenas esté. */
  pickupOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Elige una fecha")
    .nullish()
    .transform((v) => v ?? null),
})

export const caseDecideInput = z.object({
  decision: z.enum(["si", "no"]),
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
  if (kase.state !== "solicitado") throw caseStateError(kase)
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
  if (!check.inside && !input.exception)
    throw new StoreError(
      409,
      "OUTSIDE_POLICY",
      `Fuera de tu política: ${check.outside?.text.charAt(0).toLowerCase()}${check.outside?.text.slice(1)}. Decide si haces una excepción, con su motivo.`,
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
      state: "aprobado",
      decidedBy: actor,
      decidedAt: sql`now()`,
      exception: Boolean(input.exception),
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
  const { currency } = await storeRow(tx, storeId)
  const n = original.customerName.trim().split(/\s+/)[0] ?? ""
  await logStep(tx, kase, actor, "aprobado", {
    ...(input.exception ? { excepcion: input.exception } : {}),
    pedido: exchange.number,
  })
  await tellCustomer(
    tx,
    original,
    actor,
    currency,
    `${input.exception ? `Buenas noticias, ${n}: la tienda hizo una excepción con tu ${kase.kind === "cambio" ? "cambio" : "devolución"}.` : `Listo, ${n}: tu ${kase.kind === "cambio" ? "cambio está aprobado" : "devolución está aprobada"}.`} ${approvedWords(kase.way, kase.kind, pickupOn, check, currency)}`,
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
    way === "recojo"
      ? kind === "cambio"
        ? `Pasamos${day}: te llevamos lo nuevo y recogemos lo otro en el mismo viaje.`
        : `Pasamos a recogerlo${day}.`
      : way === "tienda"
        ? "Te esperamos en la tienda."
        : "Mándalo por agencia y pásanos el número de envío.",
    check.dueCents > 0 ? `Falta pagar ${formatMoney(check.dueCents, currency)}.` : "",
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
      takes: kase.kind === "cambio" ? kase.takes : [],
      deliveryMethodId: priced.method.id,
      zone: original.deliveryZone,
      deliveryListCents: original.deliveryListCents,
      storePaysDelivery:
        check.shippingPayer === "tienda" || (kase.way === "agencia" && kase.kind === "devolucion"),
      address: original.address,
      deliverOn: kase.pickupOn,
      paymentMethodId: null,
      whatsapp: false,
    },
    now,
    { fromCase: true },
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
  if (input.decision === "si")
    return approveCaseIn(
      tx,
      storeId,
      actor,
      caseId,
      { pickupOn: input.pickupOn, exception: input.note },
      now,
    )
  const kase = await caseIn(tx, storeId, caseId, true)
  if (kase.state !== "solicitado") throw caseStateError(kase)
  const original = await lockOrder(tx, storeId, kase.orderId)
  const evaluation = await evaluateIn(tx, storeId, kase, original, now)
  await tx
    .update(returnCase)
    .set({
      state: "rechazado",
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
  const { currency } = await storeRow(tx, storeId)
  const n = original.customerName.trim().split(/\s+/)[0] ?? ""
  await logStep(tx, kase, actor, "rechazado", { motivo: input.note })
  const why = evaluation.check?.outside?.text
  await tellCustomer(
    tx,
    original,
    actor,
    currency,
    `${n}, lo revisó una persona del equipo y esta vez no podemos hacer ${kase.kind === "cambio" ? "el cambio" : "la devolución"}${why ? `: ${why.charAt(0).toLowerCase()}${why.slice(1)}` : ""}. Gracias por entenderlo; aquí seguimos para lo que necesites.`,
  )
  return { exchangeId: null, number: null }
}

/**
 * Sofi aprueba sola (decisión 17), solo con la casilla de Configuración › Sofi desmarcada y si
 * `agentMayApprove`: lo acordado queda en el caso y el pedido del cambio lo arma gestorIA en su
 * vuelta (`openAgentExchangesIn`), porque la base no deja que Sofi arme cambios ni mueva el stock.
 */
export async function agentApproveIn(tx: Db, storeId: string, caseId: string, now = new Date()) {
  const kase = await caseIn(tx, storeId, caseId, true)
  if (kase.state !== "solicitado") return false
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
      state: "aprobado",
      decidedBy: SOFI_ACTOR,
      decidedAt: sql`now()`,
      terms: { ...evaluation.check, sofi: evaluation.sofi, card: evaluation.card },
      updatedAt: new Date(),
    })
    .where(eq(returnCase.id, kase.id))
  await logStep(tx, kase, SOFI_ACTOR, "aprobado", { sola: true })
  return true
}

/**
 * gestorIA arma el pedido del cambio que aprobó Sofi (con el dueño de la base, como lo demás que
 * hace sola): una vez por caso. Si ya no se puede (cambió el pedido o se apagó la forma de entrega),
 * el caso vuelve a «por aprobar» para una persona.
 */
export async function openAgentExchangesIn(ownerDb: Db, now = new Date()): Promise<number> {
  const pending = await ownerDb
    .select({ id: returnCase.id, storeId: returnCase.storeId })
    .from(returnCase)
    .where(
      and(
        eq(returnCase.state, "aprobado"),
        eq(returnCase.decidedBy, SOFI_ACTOR),
        isNull(returnCase.exchangeOrderId),
      ),
    )
  let done = 0
  for (const row of pending)
    try {
      const opened = await ownerDb.transaction(async (raw) => {
        const tx = raw as unknown as Db
        const kase = await caseIn(tx, row.storeId, row.id, true)
        if (kase.state !== "aprobado" || kase.exchangeOrderId) return false
        const original = await lockOrder(tx, row.storeId, kase.orderId)
        const { timeZone, today } = await storeClockIn(tx, row.storeId, now)
        const result = await priceCase(tx, row.storeId, original, kase, {
          caseId: kase.id,
          photo: false,
          today,
          timeZone,
          now,
        }).catch(() => null)
        const check = kase.terms as PolicyCheck | null
        if (!result?.ok || !check) {
          await tx
            .update(returnCase)
            .set({
              state: "solicitado",
              decidedBy: null,
              decidedAt: null,
              terms: null,
              updatedAt: new Date(),
            })
            .where(eq(returnCase.id, kase.id))
          await logStep(tx, kase, GESTORIA_ACTOR, "por_aprobar", {
            motivo: "No se pudo armar el cambio: lo aprueba una persona",
          })
          return false
        }
        const pickupOn = kase.pickupOn && kase.pickupOn >= today ? kase.pickupOn : null
        const exchange = await openExchangeIn(
          tx,
          row.storeId,
          GESTORIA_ACTOR,
          { ...kase, pickupOn },
          original,
          result.priced,
          check,
          now,
        )
        const { currency } = await storeRow(tx, row.storeId)
        const n = original.customerName.trim().split(/\s+/)[0] ?? ""
        await logStep(tx, kase, GESTORIA_ACTOR, "armado", { pedido: exchange.number })
        await tellCustomer(
          tx,
          original,
          SOFI_ACTOR,
          currency,
          `Listo, ${n}: tu cambio quedó confirmado. ${approvedWords(kase.way, kase.kind, pickupOn, check, currency)}`,
        )
        return true
      })
      if (opened) done++
    } catch (error) {
      console.error(`gestoria-api: no se pudo armar el cambio del caso ${row.id}`, error)
    }
  return done
}

/* ------------------------------------------------------------------ recibir y revisar */

export const caseReceiveInput = z.object({
  /** Cómo llegó, en palabras de quien lo recibe («con su caja, sin uso»). */
  note: shortText(300),
  /** Por agencia: el número de envío. */
  tracking: shortText(80),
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
  if (kase.state !== "aprobado" || !kase.exchangeOrderId) throw caseStateError(kase)
  const exchange = await lockOrder(tx, storeId, kase.exchangeOrderId)
  await arrivedIn(tx, kase, exchange, actor, input.note, input.tracking)
  // El viaje de una devolución (no lleva nada) es el recojo: con lo recibido, queda entregado.
  const [carries] = await tx
    .select({ id: saleOrderLine.id })
    .from(saleOrderLine)
    .where(eq(saleOrderLine.orderId, exchange.id))
    .limit(1)
  if (!carries && (exchange.state === "por_salir" || exchange.state === "en_camino")) {
    await tx
      .update(saleOrder)
      .set({ state: "entregado", packedAt: null, packedBy: null, updatedAt: new Date() })
      .where(eq(saleOrder.id, exchange.id))
    await logEvent(tx, storeId, exchange.id, actor, "entregado", { recojo: true })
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
): Promise<boolean> {
  if (kase.state !== "aprobado") return false
  await tx
    .update(saleOrderReturn)
    .set({ returnedAt: new Date() })
    .where(and(eq(saleOrderReturn.orderId, exchange.id), isNull(saleOrderReturn.returnedAt)))
  await tx
    .update(returnCase)
    .set({
      state: "recibido",
      receivedBy: actor,
      receivedAt: sql`now()`,
      receivedNote: note,
      ...(tracking ? { tracking } : {}),
      updatedAt: new Date(),
    })
    .where(eq(returnCase.id, kase.id))
  const [original] = await tx.select().from(saleOrder).where(eq(saleOrder.id, kase.orderId))
  await logStep(tx, kase, actor, "recibido", note ? { como: note } : {})
  if (original) {
    const { currency } = await storeRow(tx, kase.storeId)
    const n = original.customerName.trim().split(/\s+/)[0] ?? ""
    await tellCustomer(
      tx,
      original,
      actor,
      currency,
      `${kase.way === "recojo" ? "Ya recogimos" : "Ya nos llegó"} lo que vuelve, ${n}. Te avisamos apenas lo revisemos.`,
    )
  }
  return true
}

/** El caso del pedido de un cambio o una devolución, si lo tiene (los de antes no tienen). */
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
        .refine((l) => l.outcome === "vender" || (l.note?.length ?? 0) >= 3, {
          message: "Escribe el motivo: queda en el kardex",
          path: ["note"],
        }),
    )
    .min(1)
    .max(30),
})

const OUTCOME_WORDS: Record<ReturnOutcome, string> = {
  vender: "Se puede vender",
  danado: "Dañado",
  garantia: "Garantía con el proveedor",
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
  if (kase.state !== "recibido" || !kase.exchangeOrderId) throw caseStateError(kase)
  const exchange = await lockOrder(tx, storeId, kase.exchangeOrderId)
  const back = await tx
    .select()
    .from(saleOrderReturn)
    .where(eq(saleOrderReturn.orderId, exchange.id))
    .orderBy(asc(saleOrderReturn.position))
  const byVariant = new Map(input.lines.map((l) => [l.variantId, l]))
  const missing = back.find((b) => !byVariant.has(b.variantId))
  if (missing || input.lines.length !== back.length)
    throw new StoreError(400, "VALIDATION_ERROR", "Revisa cada cosa que volvió", {
      lines: "Revisa cada cosa que volvió",
    })
  const reference = stockReference(exchange.number)
  // Primero entra todo lo que volvió; después sale lo que no se puede vender, con su motivo.
  await recordReturn(
    tx,
    storeId,
    actor,
    reference,
    back.map((b) => ({ variantId: b.variantId, quantity: b.quantity, reason: b.reason })),
  )
  const out = back.filter((b) => byVariant.get(b.variantId)!.outcome !== "vender")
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
        kind: l.outcome as "danado" | "garantia",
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
    .set({ state: "revisado", reviewedBy: actor, reviewedAt: sql`now()`, updatedAt: new Date() })
    .where(eq(returnCase.id, kase.id))
  await logStep(tx, kase, actor, "revisado", {
    revision: back.map((b) => ({
      que: itemName(b.productName, b.variantName, b.quantity),
      como: OUTCOME_WORDS[byVariant.get(b.variantId)!.outcome],
      ...(byVariant.get(b.variantId)!.note ? { motivo: byVariant.get(b.variantId)!.note } : {}),
    })),
  })
  return settleAfterReviewIn(tx, storeId, actor, kase.id)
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
) {
  const kase = await caseIn(tx, storeId, caseId, true)
  const check = kase.terms as PolicyCheck | null
  const original = await orderIn(tx, storeId, kase.orderId)
  const [exchange] = kase.exchangeOrderId
    ? await tx.select().from(saleOrder).where(eq(saleOrder.id, kase.exchangeOrderId))
    : []
  const { currency } = await storeRow(tx, storeId)
  const { timeZone } = await storeClockIn(tx, storeId, now)
  const n = original.customerName.trim().split(/\s+/)[0] ?? ""
  // El saldo a favor queda al revisar (tablero 10): en su ficha, para su próxima compra (dinero).
  if (exchange && check?.money === "saldo") {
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
      await logStep(tx, kase, actor, "saldo", { monto: left.cents })
      await closeCaseIn(tx, kase, actor, "cerrado")
      await tellCustomer(
        tx,
        original,
        actor,
        currency,
        `${n}, ya revisamos lo que volvió. ${creditWords(left.cents, left.expiresAt, currency, timeZone)}`,
      )
      return
    }
  }
  // Lo que sobra del pedido del cambio es lo que falta devolver: el saldo único lo dice.
  const over = exchange ? (await balanceIn(tx, exchange)).overCents : 0
  if (over === 0) {
    await closeCaseIn(tx, kase, actor, "cerrado")
    await tellCustomer(
      tx,
      original,
      actor,
      currency,
      `${n}, ya revisamos lo que volvió. ¡Todo listo! Gracias por avisarnos.`,
    )
    return
  }
  await tellCustomer(
    tx,
    original,
    actor,
    currency,
    `${n}, ya revisamos lo que volvió. Estamos devolviéndote ${formatMoney(over, currency)}; te avisamos apenas salga.`,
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
    .set({ state: "cerrado", closedBy: actor, closedAt: sql`now()`, updatedAt: new Date() })
    .where(eq(returnCase.id, kase.id))
  await logStep(tx, kase, actor, step)
}

export function caseStateError(kase: Pick<CaseRow, "state" | "kind">): StoreError {
  const what = kase.kind === "cambio" ? "Este cambio" : "Esta devolución"
  const words: Record<ReturnCaseState, string> = {
    solicitado: "todavía espera su aprobación",
    aprobado: "ya está aprobado y espera que vuelva el producto",
    rechazado: "no se hizo",
    recibido: "ya llegó y espera su revisión",
    revisado: "ya se revisó",
    cerrado: "ya terminó",
  }
  return new StoreError(409, "CASE_STATE", `${what} ${words[kase.state]}. Recarga para verlo.`)
}

/* ------------------------------------------------------------------------ las fotos */

/** Una foto del caso (la falla o el recojo), mirada por su contenido como las capturas. */
export async function addCasePhotoIn(
  tx: Db,
  storeId: string,
  actor: string,
  caseId: string,
  kind: ReturnPhotoKind,
  photo: { bytes: Uint8Array; type: PhotoType },
) {
  const kase = await caseIn(tx, storeId, caseId, true)
  if (kase.state === "cerrado" || kase.state === "rechazado") throw caseStateError(kase)
  if (!PHOTO_TYPES.includes(photo.type))
    throw new StoreError(400, "VALIDATION_ERROR", "La foto tiene que ser JPEG, PNG o WebP")
  const [row] = await tx
    .insert(returnCasePhoto)
    .values({
      storeId,
      caseId,
      kind,
      photoType: photo.type,
      photo: Buffer.from(photo.bytes),
      createdBy: actor,
    })
    .returning({ id: returnCasePhoto.id })
  await logStep(tx, kase, actor, "foto", { foto: kind })
  return row!.id
}

export async function casePhotoIn(tx: Db, storeId: string, caseId: string, photoId: string) {
  uuidOr404(photoId)
  const [row] = await tx
    .select({ type: returnCasePhoto.photoType, photo: returnCasePhoto.photo })
    .from(returnCasePhoto)
    .where(
      and(
        eq(returnCasePhoto.id, photoId),
        eq(returnCasePhoto.caseId, caseId),
        eq(returnCasePhoto.storeId, storeId),
      ),
    )
  if (!row) throw new StoreError(404, "NOT_FOUND", "Esa foto ya no está")
  return row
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

export interface ReturnToDo {
  kind: CaseToDo["kind"]
  label: string
  caseId: string
  orderId: string
  number: string
  customer: string
  /** La tarjeta: lo que pidió, según la política («Cambio de Andrea: 37 → 38…»). */
  text: string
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
): Promise<ReturnToDo[]> {
  const rows = await tx
    .select()
    .from(returnCase)
    .where(
      and(eq(returnCase.storeId, storeId), notInArray(returnCase.state, ["cerrado", "rechazado"])),
    )
    .orderBy(asc(returnCase.createdAt))
  const items: ReturnToDo[] = []
  for (const kase of rows) {
    const [original] = await tx.select().from(saleOrder).where(eq(saleOrder.id, kase.orderId))
    if (!original) continue
    const evaluation = await evaluateIn(tx, storeId, kase, original, now)
    const [exchange] = kase.exchangeOrderId
      ? await tx.select().from(saleOrder).where(eq(saleOrder.id, kase.exchangeOrderId))
      : []
    const over = exchange ? (await balanceIn(tx, exchange)).overCents : 0
    const toDo = caseToDoOf(kase, evaluation.check, seat, original, over)
    if (!toDo) continue
    // Con la casilla desmarcada, lo que Sofi puede hacer sola no le toca a nadie.
    if (toDo.kind === "aprobar" && evaluation.approver === "sofi") continue
    items.push({
      kind: toDo.kind,
      label: toDo.label,
      caseId: kase.id,
      orderId: original.id,
      number: pad(original.number),
      customer: original.customerName,
      text: evaluation.card ?? "",
      at: kase.updatedAt,
    })
  }
  return items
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
  return inStore(appDb, person, storeId, "ventas.atender", async (tx, seat) => {
    const kase = await requestCaseIn(tx, storeId, person.userId, orderId, input)
    return caseDetailIn(tx, storeId, kase.id, seat)
  })
}

export async function caseDetail(appDb: Db, person: Person, storeId: string, caseId: string) {
  return inStore(appDb, person, storeId, "ventas.atender", (tx, seat) =>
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
  return inStore(appDb, person, storeId, "ventas.atender", async (tx, seat) => {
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
  return inStore(appDb, person, storeId, "ventas.atender", async (tx, seat) => {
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
  return inStore(appDb, person, storeId, "entregas", async (tx, seat) => {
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
  return inStore(appDb, person, storeId, "entregas", async (tx, seat) => {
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
) {
  return inStore(
    appDb,
    person,
    storeId,
    kind === "recojo" ? "entregas" : "ventas.atender",
    async (tx, seat) => {
      await addCasePhotoIn(tx, storeId, person.userId, caseId, kind, photo)
      return caseDetailIn(tx, storeId, caseId, seat)
    },
  )
}

export async function casePhoto(
  appDb: Db,
  person: Person,
  storeId: string,
  caseId: string,
  photoId: string,
) {
  return inStore(appDb, person, storeId, "ventas.atender", (tx) =>
    casePhotoIn(tx, storeId, caseId, photoId),
  )
}

/* ------------------------------------------------------------- devolver el dinero */

export const caseRefundInput = z.object({
  /** «Ya lo devolví» (la persona lo devolvió desde su app) o «Aprobar la devolución» (la pasarela). */
  via: z.enum(["medio", "pasarela"]),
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
})

/** Lo que pide devolver el dinero de un caso: que toque (la política y el saldo único) y el pedido. */
async function refundableIn(tx: Db, storeId: string, kase: CaseRow) {
  const check = kase.terms as PolicyCheck | null
  if (!kase.exchangeOrderId || !moneyDue(kase, check)) throw caseStateError(kase)
  const exchange = await lockOrder(tx, storeId, kase.exchangeOrderId)
  const { overCents } = await balanceIn(tx, exchange)
  if (overCents === 0)
    throw new StoreError(
      409,
      "NOTHING_OVER",
      "Ya no hay nada que devolver en este cambio. Recarga para verlo.",
    )
  return { exchange, overCents }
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
        eq(orderPayment.status, "confirmado"),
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
) {
  const original = await orderIn(tx, storeId, kase.orderId)
  const { currency } = await storeRow(tx, storeId)
  const n = original.customerName.trim().split(/\s+/)[0] ?? ""
  await logStep(tx, kase, actor, "dinero_devuelto", {
    monto: cents,
    medio: via.method,
    ...(via.gateway ? { pasarela: true } : {}),
  })
  await tellCustomer(
    tx,
    original,
    actor,
    currency,
    `${n}, te devolvimos ${formatMoney(cents, currency)} por ${via.gateway ? "tu tarjeta" : via.method}.${via.gateway ? " En tu tarjeta puede tardar unos días en verse." : ""} ¡Gracias por tu paciencia!`,
  )
  // Lo que se devolvió antes de revisar (si la política lo dice) se cierra al revisar.
  if (kase.state === "revisado") await closeCaseIn(tx, kase, actor, "cerrado")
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
export async function refundCase(
  appDb: Db,
  person: Person,
  storeId: string,
  caseId: string,
  input: z.infer<typeof caseRefundInput>,
  link: LinkDeps,
  now = new Date(),
) {
  if (input.via === "medio" || input.confirmed)
    return inStore(appDb, person, storeId, "pagos.confirmar", async (tx, seat) => {
      const kase = await caseIn(tx, storeId, caseId, true)
      if (
        input.via === "medio" &&
        (kase.refundAttempt === "enviando" || kase.refundAttempt === "en_duda")
      )
        throw new StoreError(
          409,
          "REFUND_PENDING",
          "La pasarela está devolviendo este dinero, o no se sabe si lo devolvió: míralo en tu panel antes de devolverlo tú.",
        )
      if (input.confirmed && kase.refundAttempt !== "en_duda")
        throw new StoreError(
          409,
          "CASE_STATE",
          "Esta devolución no está en duda. Recarga para verla.",
        )
      const { exchange, overCents } = await refundableIn(tx, storeId, kase)
      const payment = input.confirmed ? await gatewayPaymentIn(tx, kase.orderId) : null
      if (input.confirmed && !payment) throw caseStateError(kase)
      await recordRefundIn(
        tx,
        storeId,
        person.userId,
        exchange.id,
        { amountCents: overCents, methodId: input.methodId },
        payment
          ? {
              provider: payment.provider as PaymentLinkProvider,
              ref: null,
              methodName: payment.methodName,
              methodType: payment.methodType,
            }
          : null,
      )
      if (payment)
        await tx
          .update(returnCase)
          .set({ refundAttempt: null, refundAttemptNote: null, updatedAt: new Date() })
          .where(eq(returnCase.id, kase.id))
      const [refund] = await tx
        .select({ method: orderRefund.methodName })
        .from(orderRefund)
        .where(eq(orderRefund.orderId, exchange.id))
        .orderBy(desc(orderRefund.createdAt))
        .limit(1)
      await refundedIn(tx, storeId, person.userId, kase, overCents, {
        gateway: Boolean(payment),
        method: refund?.method ?? "su medio",
      })
      return caseDetailIn(tx, storeId, caseId, seat, now)
    })

  // Con la pasarela: lo que se pide, en su transacción; la llamada, fuera.
  const prepared = await inStore(appDb, person, storeId, "pagos.confirmar", async (tx) => {
    const kase = await caseIn(tx, storeId, caseId, true)
    if (
      kase.refundAttempt === "enviando" &&
      kase.refundAttemptAt &&
      now.getTime() - kase.refundAttemptAt.getTime() < 10 * 60_000
    )
      throw new StoreError(409, "REFUND_PENDING", "La pasarela ya está devolviendo este dinero.")
    const { exchange, overCents } = await refundableIn(tx, storeId, kase)
    const payment = await gatewayPaymentIn(tx, kase.orderId)
    if (!payment?.providerRef)
      throw new StoreError(
        409,
        "NOT_BY_GATEWAY",
        "Esta compra no se pagó por la pasarela: devuélvelo desde tu app y toca «Ya lo devolví».",
      )
    const state = await linkStateIn(tx, storeId)
    const provider = payment.provider as PaymentLinkProvider
    const adapter = link.adapters[provider]
    if (!state?.usable || !link.secretsKey || !adapter?.refund)
      throw new StoreError(
        409,
        "LINK_NOT_CONNECTED",
        "La pasarela no puede devolverlo ahora: devuélvelo desde tu panel de Mercado Pago y toca «Ya lo devolví».",
      )
    await tx
      .update(returnCase)
      .set({
        refundAttempt: "enviando",
        refundAttemptAt: now,
        refundAttemptNote: null,
        updatedAt: new Date(),
      })
      .where(eq(returnCase.id, kase.id))
    await logStep(tx, kase, person.userId, "devolucion_pedida", { monto: overCents })
    const { currency } = await storeRow(tx, storeId)
    return {
      exchangeId: exchange.id,
      overCents,
      currency,
      provider,
      secretsKey: link.secretsKey,
      refund: adapter.refund.bind(adapter),
      payment: {
        ref: payment.providerRef,
        methodName: payment.methodName,
        methodType: payment.methodType,
      },
      sealed: await linkTokenIn(tx, storeId),
    }
  })
  let result: LinkRefund
  try {
    const token = openSecret(prepared.secretsKey, storeId, prepared.sealed)
    // Si el proveedor ya no reconoce el token, la pasarela queda «sin permiso» (`withLinkToken`).
    result = await withLinkToken(link, storeId, prepared.sealed, () =>
      prepared.refund(token, prepared.payment.ref, {
        amountCents: prepared.overCents,
        currency: prepared.currency,
        idempotencyKey: `gestoria-devolucion-${caseId}`,
      }),
    )
  } catch (error) {
    // Un token que el proveedor ya no reconoce es un no: no devolvió nada. Lo demás no se sabe.
    result =
      error instanceof StoreError && error.code === LINK_REVOKED
        ? { kind: "rechazada", message: error.message }
        : { kind: "en_duda", message: "No se pudo hablar con la pasarela." }
  }
  return inStore(appDb, person, storeId, "pagos.confirmar", async (tx, seat) => {
    const kase = await caseIn(tx, storeId, caseId, true)
    if (result.kind === "hecha") {
      // El dinero ya salió: se anota aunque entre medio alguien haya anotado otra devolución.
      await recordRefundIn(
        tx,
        storeId,
        person.userId,
        prepared.exchangeId,
        { amountCents: prepared.overCents, methodId: null },
        {
          provider: prepared.provider,
          ref: result.ref,
          methodName: prepared.payment.methodName,
          methodType: prepared.payment.methodType,
        },
        { strict: false },
      )
      await tx
        .update(returnCase)
        .set({ refundAttempt: null, refundAttemptNote: null, updatedAt: new Date() })
        .where(eq(returnCase.id, kase.id))
      await refundedIn(tx, storeId, person.userId, kase, prepared.overCents, {
        gateway: true,
        method: prepared.payment.methodName,
      })
    } else {
      await tx
        .update(returnCase)
        .set({
          refundAttempt: result.kind === "rechazada" ? "rechazada" : "en_duda",
          refundAttemptNote:
            result.kind === "en_duda"
              ? `${result.message} Revisa en tu panel si la devolución salió: si salió, dilo aquí; si no, vuelve a pedirla.`
              : result.message,
          updatedAt: new Date(),
        })
        .where(eq(returnCase.id, kase.id))
      await logStep(tx, kase, person.userId, `devolucion_${result.kind}`, {
        motivo: result.message,
      })
    }
    return caseDetailIn(tx, storeId, caseId, seat, now)
  })
}
