import { randomBytes } from "node:crypto"
import type { Db } from "@clinics/db"
import { user } from "@clinics/db/schema/auth"
import {
  saasPartnerPlan,
  saasPayment,
  saasPlan,
  saasRewardAchievement,
  saasRewardLevel,
  saasSeller,
  saasSellerCommission,
  saasSubscription,
} from "@clinics/db/schema/saas-billing"
import { and, asc, desc, eq, gte, inArray, isNull, lt, ne, or, sql } from "drizzle-orm"
import { invalidField, notFound, ServiceError, validation } from "./errors.js"

const conflict = (code: string, message: string) => new ServiceError(code, 409, message)

/**
 * Plan de partners (lienzo del 2026-12-08). Dos cosas:
 *
 * - Comisiones: quien vende se lleva el primer pago del cliente y después un
 *   porcentaje cada mes mientras el cliente pague; quien lo trajo gana una parte
 *   de lo que gana el de abajo (la mitad), hasta `uplineLevels` niveles. La red
 *   no cobra el primer pago.
 * - Premios: niveles configurables por facturación, clientes y partners
 *   traídos. Alcanzado, el nivel no se pierde.
 *
 * Solo la venta marcada con el plan (`saas_subscription.seller_plan = 'red'`)
 * cobra así: lo vendido antes sigue con su comisión de entonces.
 */

export interface PartnerPlan {
  id: string
  firstPaymentBps: number
  monthlyBps: number
  uplineShareBps: number
  uplineLevels: number
  createdAt: Date
}

/** El plan vigente: el último guardado. La migración deja el primero. */
export async function getPartnerPlan(tx: Db): Promise<PartnerPlan> {
  const [row] = await tx.select().from(saasPartnerPlan).orderBy(desc(saasPartnerPlan.createdAt)).limit(1)
  if (!row) {
    return { id: "", firstPaymentBps: 10000, monthlyBps: 2000, uplineShareBps: 5000, uplineLevels: 3, createdAt: new Date(0) }
  }
  return row
}

const bpsField = (field: string, value: unknown, label: string): number => {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 10000) {
    throw invalidField(field, `${label}: entre 0 y 100 %`)
  }
  return value
}

/** Guardar el plan es una fila nueva: rige para lo que se cobre desde ahora; lo cobrado guarda su porcentaje. */
export async function savePartnerPlan(
  tx: Db,
  actorUserId: string,
  input: { firstPaymentBps: unknown; monthlyBps: unknown; uplineShareBps: unknown; uplineLevels: unknown },
): Promise<PartnerPlan> {
  const levels = input.uplineLevels
  if (typeof levels !== "number" || !Number.isInteger(levels) || levels < 0 || levels > 10) {
    throw invalidField("uplineLevels", "Los niveles que cobran: de 0 a 10")
  }
  const [row] = await tx
    .insert(saasPartnerPlan)
    .values({
      firstPaymentBps: bpsField("firstPaymentBps", input.firstPaymentBps, "El primer pago"),
      monthlyBps: bpsField("monthlyBps", input.monthlyBps, "Cada mes"),
      uplineShareBps: bpsField("uplineShareBps", input.uplineShareBps, "Lo de cada nivel de arriba"),
      uplineLevels: levels,
      createdBy: actorUserId,
    })
    .returning()
  if (!row) throw new Error("No se pudo guardar el plan")
  return row
}

/** Porcentajes de cada nivel desde el segundo mes: [quien vende, nivel 1, nivel 2, …]. */
export function partnerTierRates(plan: Pick<PartnerPlan, "monthlyBps" | "uplineShareBps" | "uplineLevels">): number[] {
  const rates = [plan.monthlyBps]
  for (let level = 1; level <= plan.uplineLevels; level++) {
    rates.push(Math.floor(((rates[level - 1] ?? 0) * plan.uplineShareBps) / 10000))
  }
  return rates
}

/** ¿Cobra este partner? Activo y ya no espera que lo activen. */
const activeSeller = and(eq(saasSeller.isActive, true), isNull(saasSeller.pendingSince))

/** Los de arriba de un partner, del nivel 1 al `levels`; sin repetir (una cadena rota no da vueltas). */
export async function uplineOf(tx: Db, sellerId: string, levels: number): Promise<{ id: string; active: boolean }[]> {
  const chain: { id: string; active: boolean }[] = []
  const seen = new Set([sellerId])
  let current = sellerId
  for (let level = 1; level <= levels; level++) {
    const [row] = await tx
      .select({ parentId: saasSeller.parentSellerId })
      .from(saasSeller)
      .where(eq(saasSeller.id, current))
      .limit(1)
    const parentId = row?.parentId
    if (!parentId || seen.has(parentId)) break
    const [parent] = await tx
      .select({ id: saasSeller.id, isActive: saasSeller.isActive, pendingSince: saasSeller.pendingSince })
      .from(saasSeller)
      .where(eq(saasSeller.id, parentId))
      .limit(1)
    if (!parent) break
    chain.push({ id: parent.id, active: parent.isActive && !parent.pendingSince })
    seen.add(parentId)
    current = parentId
  }
  return chain
}

/**
 * ¿Es el primer pago del cliente? Lo es si el cliente no tiene otro pago confirmado de otro
 * cargo: el primer mes pagado en partes sigue siendo el primero. Se mira el pago, no las
 * comisiones: un cliente que pagó meses sin vendedor y después recibe uno no estrena «primer
 * pago», y uno reversado o devuelto no cuenta.
 */
async function isFirstPayment(tx: Db, orgId: string, paymentId: string, chargeId: string | null): Promise<boolean> {
  const [other] = await tx
    .select({ id: saasPayment.id })
    .from(saasPayment)
    .where(
      and(
        eq(saasPayment.organizationId, orgId),
        eq(saasPayment.status, "confirmado"),
        ne(saasPayment.id, paymentId),
        chargeId === null
          ? undefined
          : or(isNull(saasPayment.chargeId), ne(saasPayment.chargeId, chargeId)),
      ),
    )
    .limit(1)
  return !other
}

export interface PartnerCommissionInput {
  orgId: string
  paymentId: string
  chargeId: string | null
  sellerId: string
  baseCents: number
  currency: string
  windowDays: number
  adjustableUntil: Date
}

/**
 * Comisiones de un cobro confirmado con el plan de partners: una fila por
 * nivel que cobra. Idempotente por (pago, nivel). Devuelve la de quien vendió.
 */
export async function createPartnerCommissions(tx: Db, input: PartnerCommissionInput): Promise<string | null> {
  const plan = await getPartnerPlan(tx)
  const first = await isFirstPayment(tx, input.orgId, input.paymentId, input.chargeId)
  const rows: { sellerId: string; tier: number; rateBps: number }[] = []
  if (first) {
    rows.push({ sellerId: input.sellerId, tier: 0, rateBps: plan.firstPaymentBps })
  } else {
    const rates = partnerTierRates(plan)
    rows.push({ sellerId: input.sellerId, tier: 0, rateBps: rates[0] ?? 0 })
    const upline = await uplineOf(tx, input.sellerId, plan.uplineLevels)
    upline.forEach((member, index) => {
      // Un partner inactivo no cobra; su nivel no pasa al de arriba.
      if (member.active) rows.push({ sellerId: member.id, tier: index + 1, rateBps: rates[index + 1] ?? 0 })
    })
  }
  let sellerCommissionId: string | null = null
  for (const row of rows) {
    const [created] = await tx
      .insert(saasSellerCommission)
      .values({
        organizationId: input.orgId,
        paymentId: input.paymentId,
        sellerId: row.sellerId,
        rateBps: row.rateBps,
        windowDays: input.windowDays,
        baseCents: input.baseCents,
        commissionCents: Math.floor((input.baseCents * row.rateBps) / 10000),
        currency: input.currency,
        adjustableUntil: input.adjustableUntil,
        status: "pendiente",
        tier: row.tier,
        firstPayment: first,
      })
      .onConflictDoNothing({ target: [saasSellerCommission.paymentId, saasSellerCommission.tier] })
      .returning({ id: saasSellerCommission.id })
    if (row.tier === 0) sellerCommissionId = created?.id ?? null
  }
  return sellerCommissionId
}

// ── Premios ────────────────────────────────────────────────────────────────

export interface RewardLevel {
  id: string
  name: string
  gift: string
  minBillingCents: number
  minClients: number | null
  minPartners: number | null
  holders: number
}

/** Los niveles vigentes, de menor a mayor facturación. */
export async function listRewardLevels(tx: Db): Promise<RewardLevel[]> {
  const rows = await tx
    .select({
      level: saasRewardLevel,
      holders: sql<number>`(select count(*)::int from ${saasRewardAchievement} a where a.level_id = ${saasRewardLevel.id})`,
    })
    .from(saasRewardLevel)
    .where(isNull(saasRewardLevel.archivedAt))
    .orderBy(asc(saasRewardLevel.minBillingCents), asc(saasRewardLevel.createdAt))
  return rows.map(({ level, holders }) => ({
    id: level.id,
    name: level.name,
    gift: level.gift,
    minBillingCents: level.minBillingCents,
    minClients: level.minClients,
    minPartners: level.minPartners,
    holders,
  }))
}

const optionalCount = (field: string, value: unknown, label: string): number | null => {
  if (value === null || value === undefined) return null
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 1_000_000) {
    throw invalidField(field, `${label}: un número entero desde 1, o vacío si no se pide`)
  }
  return value
}

/** Crea o cambia un nivel. Después revisa a todos: quien ya cumple lo gana. */
export async function saveRewardLevel(
  tx: Db,
  input: { id?: string | null; name: unknown; gift: unknown; minBillingCents: unknown; minClients: unknown; minPartners: unknown },
  now = new Date(),
): Promise<void> {
  const name = typeof input.name === "string" ? input.name.trim() : ""
  if (name.length < 1 || name.length > 60) throw invalidField("name", "Escribe el nombre del nivel, hasta 60 letras")
  const gift = typeof input.gift === "string" ? input.gift.trim() : ""
  if (gift.length < 1 || gift.length > 120) throw invalidField("gift", "Escribe el premio, hasta 120 letras")
  const billing = input.minBillingCents
  if (typeof billing !== "number" || !Number.isInteger(billing) || billing < 0 || billing > 2_000_000_000) {
    throw invalidField("minBillingCents", "Escribe la facturación al mes")
  }
  const values = {
    name,
    gift,
    minBillingCents: billing,
    minClients: optionalCount("minClients", input.minClients, "Clientes"),
    minPartners: optionalCount("minPartners", input.minPartners, "Partners traídos"),
    updatedAt: now,
  }
  if (input.id) {
    const [row] = await tx
      .update(saasRewardLevel)
      .set(values)
      .where(and(eq(saasRewardLevel.id, input.id), isNull(saasRewardLevel.archivedAt)))
      .returning({ id: saasRewardLevel.id })
    if (!row) throw notFound("Nivel")
  } else {
    await tx.insert(saasRewardLevel).values(values)
  }
  const sellers = await tx.select({ id: saasSeller.id }).from(saasSeller).where(activeSeller)
  await evaluateRewards(
    tx,
    sellers.map((row) => row.id),
    now,
  )
}

/** Quitar un nivel: no se da a nadie más; quien ya lo ganó lo conserva. */
export async function archiveRewardLevel(tx: Db, levelId: string, now = new Date()): Promise<void> {
  const [row] = await tx
    .update(saasRewardLevel)
    .set({ archivedAt: now, updatedAt: now })
    .where(and(eq(saasRewardLevel.id, levelId), isNull(saasRewardLevel.archivedAt)))
    .returning({ id: saasRewardLevel.id })
  if (!row) throw notFound("Nivel")
}

/** Toda la gente de un partner hasta `levels` niveles hacia abajo (sin él). */
async function downlineOf(tx: Db, sellerId: string, levels: number): Promise<string[]> {
  const found: string[] = []
  const seen = new Set([sellerId])
  let frontier = [sellerId]
  for (let level = 1; level <= levels && frontier.length > 0; level++) {
    const children = await tx
      .select({ id: saasSeller.id })
      .from(saasSeller)
      .where(inArray(saasSeller.parentSellerId, frontier))
    frontier = children.map((row) => row.id).filter((id) => !seen.has(id))
    for (const id of frontier) {
      seen.add(id)
      found.push(id)
    }
  }
  return found
}

/** Inicio del mes calendario (UTC). */
const monthStart = (date: Date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1))
const nextMonth = (date: Date) => new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1))

export interface PartnerMetrics {
  /** Lo cobrado este mes, sin impuestos, de sus clientes y los de su gente (USD). */
  billingCents: number
  /** Clientes que pagan: los suyos y los de su gente. */
  clients: number
  ownClients: number
  /** Partners que trajo y ya están activos. */
  partners: number
}

/** Lo que miden los niveles para un partner, en el mes de `now`. */
export async function partnerMetrics(tx: Db, sellerId: string, now = new Date()): Promise<PartnerMetrics> {
  const plan = await getPartnerPlan(tx)
  const team = [sellerId, ...(await downlineOf(tx, sellerId, plan.uplineLevels))]
  const [billing] = await tx
    .select({ cents: sql<number>`coalesce(sum(${saasSellerCommission.baseCents}), 0)::int` })
    .from(saasSellerCommission)
    .where(
      and(
        inArray(saasSellerCommission.sellerId, team),
        eq(saasSellerCommission.tier, 0),
        eq(saasSellerCommission.currency, "USD"),
        ne(saasSellerCommission.status, "ajustada"),
        gte(saasSellerCommission.createdAt, monthStart(now)),
        lt(saasSellerCommission.createdAt, nextMonth(now)),
      ),
    )
  const paying = await tx
    .select({ sellerId: saasSubscription.sellerId })
    .from(saasSubscription)
    .where(
      and(
        inArray(saasSubscription.sellerId, team),
        isNull(saasSubscription.sellerEndedAt),
        eq(saasSubscription.isDemo, false),
        inArray(saasSubscription.status, ["activa", "gracia"]),
      ),
    )
  const [partners] = await tx
    .select({ count: sql<number>`count(*)::int` })
    .from(saasSeller)
    .where(and(eq(saasSeller.parentSellerId, sellerId), activeSeller))
  return {
    billingCents: billing?.cents ?? 0,
    clients: paying.length,
    ownClients: paying.filter((row) => row.sellerId === sellerId).length,
    partners: partners?.count ?? 0,
  }
}

/** ¿Cumple el nivel? Lo que el nivel no pide no cuenta. */
export function meetsLevel(
  level: Pick<RewardLevel, "minBillingCents" | "minClients" | "minPartners">,
  metrics: Pick<PartnerMetrics, "billingCents" | "clients" | "partners">,
): boolean {
  return (
    metrics.billingCents >= level.minBillingCents &&
    (level.minClients === null || metrics.clients >= level.minClients) &&
    (level.minPartners === null || metrics.partners >= level.minPartners)
  )
}

/** Da los niveles que ya cumplen estos partners (y su gente de arriba no cambia aquí). Nunca quita uno. */
export async function evaluateRewards(tx: Db, sellerIds: string[], now = new Date()): Promise<void> {
  if (sellerIds.length === 0) return
  const levels = await listRewardLevels(tx)
  if (levels.length === 0) return
  for (const sellerId of new Set(sellerIds)) {
    const metrics = await partnerMetrics(tx, sellerId, now)
    for (const level of levels) {
      if (!meetsLevel(level, metrics)) continue
      await tx
        .insert(saasRewardAchievement)
        .values({ sellerId, levelId: level.id, reachedAt: now })
        .onConflictDoNothing({ target: [saasRewardAchievement.sellerId, saasRewardAchievement.levelId] })
    }
  }
}

/** Revisa los premios de quien vendió un cobro y de su gente de arriba. */
export async function evaluateRewardsAfterPayment(tx: Db, sellerId: string, now = new Date()): Promise<void> {
  const plan = await getPartnerPlan(tx)
  const upline = await uplineOf(tx, sellerId, plan.uplineLevels)
  await evaluateRewards(tx, [sellerId, ...upline.map((member) => member.id)], now)
}

export interface PendingReward {
  id: string
  sellerId: string
  sellerName: string
  levelName: string
  gift: string
  reachedAt: Date
}

/** Premios ganados que falta entregar, del más antiguo. */
export async function listPendingRewards(tx: Db): Promise<PendingReward[]> {
  const rows = await tx
    .select({
      id: saasRewardAchievement.id,
      sellerId: saasSeller.id,
      sellerName: saasSeller.displayName,
      levelName: saasRewardLevel.name,
      gift: saasRewardLevel.gift,
      reachedAt: saasRewardAchievement.reachedAt,
    })
    .from(saasRewardAchievement)
    .innerJoin(saasSeller, eq(saasSeller.id, saasRewardAchievement.sellerId))
    .innerJoin(saasRewardLevel, eq(saasRewardLevel.id, saasRewardAchievement.levelId))
    .where(isNull(saasRewardAchievement.deliveredAt))
    .orderBy(asc(saasRewardAchievement.reachedAt))
  return rows
}

export async function markRewardDelivered(tx: Db, actorUserId: string, achievementId: string, now = new Date()): Promise<void> {
  const [row] = await tx
    .update(saasRewardAchievement)
    .set({ deliveredAt: now, deliveredBy: actorUserId })
    .where(and(eq(saasRewardAchievement.id, achievementId), isNull(saasRewardAchievement.deliveredAt)))
    .returning({ id: saasRewardAchievement.id })
  if (!row) throw conflict("REWARD_DELIVERED", "Ese premio ya se marcó como entregado")
}

// ── Entrar a la red ───────────────────────────────────────────────────────

const newInviteCode = () => randomBytes(6).toString("base64url").replace(/[-_]/g, "x").toLowerCase()

/** El enlace del partner: se crea la primera vez que lo pide. */
export async function ensureInviteCode(tx: Db, sellerId: string): Promise<string> {
  const [seller] = await tx.select({ code: saasSeller.inviteCode }).from(saasSeller).where(eq(saasSeller.id, sellerId)).limit(1)
  if (!seller) throw notFound("Partner")
  if (seller.code) return seller.code
  for (let attempt = 0; attempt < 5; attempt++) {
    const code = newInviteCode()
    const [row] = await tx
      .update(saasSeller)
      .set({ inviteCode: code, updatedAt: new Date() })
      .where(and(eq(saasSeller.id, sellerId), isNull(saasSeller.inviteCode)))
      .returning({ code: saasSeller.inviteCode })
    if (row?.code) return row.code
    const [again] = await tx.select({ code: saasSeller.inviteCode }).from(saasSeller).where(eq(saasSeller.id, sellerId)).limit(1)
    if (again?.code) return again.code
  }
  throw new Error("No se pudo crear el enlace")
}

/** Quién invita con este código (para la página del enlace). Nulo si no existe o no está activo. */
export async function inviterOfCode(tx: Db, code: string): Promise<{ sellerId: string; name: string } | null> {
  if (!/^[a-z0-9]{4,20}$/.test(code)) return null
  const [row] = await tx
    .select({ sellerId: saasSeller.id, name: saasSeller.displayName })
    .from(saasSeller)
    .where(and(eq(saasSeller.inviteCode, code), activeSeller))
    .limit(1)
  return row ?? null
}

/**
 * Entrar con el enlace de un partner: queda debajo de quien lo invitó, por
 * activar. Si ya es partner, no cambia nada (el que lo trajo no se reasigna).
 */
export async function joinPartnerNetwork(
  tx: Db,
  userId: string,
  code: string,
  now = new Date(),
): Promise<{ status: "pendiente" | "ya_partner" }> {
  const inviter = await inviterOfCode(tx, code)
  if (!inviter) throw validation("Ese enlace ya no sirve: pídele uno nuevo a quien te invitó")
  const [existing] = await tx.select({ id: saasSeller.id }).from(saasSeller).where(eq(saasSeller.userId, userId)).limit(1)
  if (existing) return { status: "ya_partner" }
  const [person] = await tx.select({ name: user.name }).from(user).where(eq(user.id, userId)).limit(1)
  if (!person) throw notFound("Cuenta")
  const plan = await getPartnerPlan(tx)
  await tx.insert(saasSeller).values({
    userId,
    displayName: person.name.trim().slice(0, 120) || "Partner",
    rateBps: plan.monthlyBps,
    windowDays: 90,
    isActive: false,
    parentSellerId: inviter.sellerId,
    pendingSince: now,
  })
  return { status: "pendiente" }
}

/** La administración activa a quien entró con un enlace; su partner de arriba puede subir de nivel. */
export async function activatePartner(tx: Db, sellerId: string, now = new Date()): Promise<void> {
  const [row] = await tx
    .update(saasSeller)
    .set({ isActive: true, pendingSince: null, updatedAt: now })
    .where(eq(saasSeller.id, sellerId))
    .returning({ parentId: saasSeller.parentSellerId })
  if (!row) throw notFound("Partner")
  if (row.parentId) await evaluateRewards(tx, [row.parentId], now)
}

// ── Lo que ve el partner ──────────────────────────────────────────────────

/** El partner de esta cuenta, si está activo. */
export async function activePartnerOfUser(tx: Db, userId: string): Promise<{ id: string; name: string } | null> {
  const [row] = await tx
    .select({ id: saasSeller.id, name: saasSeller.displayName })
    .from(saasSeller)
    .where(and(eq(saasSeller.userId, userId), activeSeller))
    .limit(1)
  return row ?? null
}

/** En qué está esta cuenta como partner: activa, por activar, desactivada o nada. */
export async function partnerStatusOfUser(
  tx: Db,
  userId: string,
): Promise<"activo" | "pendiente" | "inactivo" | null> {
  const [row] = await tx
    .select({ isActive: saasSeller.isActive, pendingSince: saasSeller.pendingSince })
    .from(saasSeller)
    .where(eq(saasSeller.userId, userId))
    .limit(1)
  if (!row) return null
  if (row.pendingSince) return "pendiente"
  return row.isActive ? "activo" : "inactivo"
}

/** Los clientes que vendió este partner (los que atiende en soporte). */
export async function partnerOrganizationIds(tx: Db, sellerId: string): Promise<string[]> {
  const rows = await tx
    .select({ id: saasSubscription.organizationId })
    .from(saasSubscription)
    .where(
      and(
        eq(saasSubscription.sellerId, sellerId),
        isNull(saasSubscription.sellerEndedAt),
        // Un cliente que se fue ya no es suyo para soporte.
        inArray(saasSubscription.status, ["prueba", "activa", "gracia", "restringida", "pausada"]),
      ),
    )
  return rows.map((row) => row.id)
}

const PRODUCT_NAMES: Record<string, string> = {
  dental: "odentIA",
  medical: "latidIA",
  optical: "vistIA",
  gestoria: "gestorIA",
}

export interface PartnerSummary {
  name: string
  inviteCode: string
  month: { totalCents: number; ownCents: number; teamCents: number; currency: string }
  lastMonth: { totalCents: number; settled: boolean } | null
  metrics: PartnerMetrics
  team: { name: string; clients: number; pending: boolean }[]
  plan: { firstPaymentBps: number; rates: number[] }
  products: { name: string; priceCents: number; currency: string }[]
  levels: (Omit<RewardLevel, "holders"> & { reachedAt: Date | null; deliveredAt: Date | null })[]
}

/** «Mis ganancias»: todo lo del partner, sin nombres de los clientes de su gente. */
export async function partnerSummary(tx: Db, sellerId: string, now = new Date()): Promise<PartnerSummary> {
  const [seller] = await tx.select().from(saasSeller).where(eq(saasSeller.id, sellerId)).limit(1)
  if (!seller) throw notFound("Partner")
  const inviteCode = await ensureInviteCode(tx, sellerId)
  const plan = await getPartnerPlan(tx)
  const sumFor = async (from: Date, to: Date) =>
    tx
      .select({
        own: sql<number>`coalesce(sum(${saasSellerCommission.commissionCents}) filter (where ${saasSellerCommission.tier} = 0), 0)::int`,
        team: sql<number>`coalesce(sum(${saasSellerCommission.commissionCents}) filter (where ${saasSellerCommission.tier} > 0), 0)::int`,
        open: sql<number>`count(*) filter (where ${saasSellerCommission.status} = 'pendiente')::int`,
        rows: sql<number>`count(*)::int`,
      })
      .from(saasSellerCommission)
      .where(
        and(
          eq(saasSellerCommission.sellerId, sellerId),
          eq(saasSellerCommission.currency, "USD"),
          ne(saasSellerCommission.status, "ajustada"),
          gte(saasSellerCommission.createdAt, from),
          lt(saasSellerCommission.createdAt, to),
        ),
      )
      .then((rows) => rows[0] ?? { own: 0, team: 0, open: 0, rows: 0 })
  const start = monthStart(now)
  const current = await sumFor(start, nextMonth(now))
  const previousStart = new Date(Date.UTC(start.getUTCFullYear(), start.getUTCMonth() - 1, 1))
  const previous = await sumFor(previousStart, start)
  const metrics = await partnerMetrics(tx, sellerId, now)
  const children = await tx
    .select({ id: saasSeller.id, name: saasSeller.displayName, pendingSince: saasSeller.pendingSince, isActive: saasSeller.isActive })
    .from(saasSeller)
    .where(eq(saasSeller.parentSellerId, sellerId))
    .orderBy(asc(saasSeller.displayName))
  const team: PartnerSummary["team"] = []
  for (const child of children) {
    if (!child.isActive && !child.pendingSince) continue
    const [clients] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(saasSubscription)
      .where(
        and(
          eq(saasSubscription.sellerId, child.id),
          isNull(saasSubscription.sellerEndedAt),
          eq(saasSubscription.isDemo, false),
          inArray(saasSubscription.status, ["activa", "gracia"]),
        ),
      )
    team.push({ name: child.name, clients: clients?.count ?? 0, pending: child.pendingSince !== null })
  }
  const plans = await tx
    .select({ product: saasPlan.product, name: saasPlan.name, priceCents: saasPlan.priceCents, currency: saasPlan.currency })
    .from(saasPlan)
    .where(and(eq(saasPlan.isDefault, true), eq(saasPlan.isActive, true)))
    .orderBy(asc(saasPlan.product))
  const levels = await listRewardLevels(tx)
  const reached = await tx
    .select()
    .from(saasRewardAchievement)
    .where(eq(saasRewardAchievement.sellerId, sellerId))
  return {
    name: seller.displayName,
    inviteCode,
    month: { totalCents: current.own + current.team, ownCents: current.own, teamCents: current.team, currency: "USD" },
    lastMonth: previous.rows > 0 ? { totalCents: previous.own + previous.team, settled: previous.open === 0 } : null,
    metrics,
    team,
    plan: { firstPaymentBps: plan.firstPaymentBps, rates: partnerTierRates(plan) },
    products: plans
      .filter((row) => row.priceCents > 0)
      .map((row) => ({ name: PRODUCT_NAMES[row.product] ?? row.name, priceCents: row.priceCents, currency: row.currency })),
    levels: levels.map(({ holders: _holders, ...level }) => {
      const mine = reached.find((row) => row.levelId === level.id)
      return { ...level, reachedAt: mine?.reachedAt ?? null, deliveredAt: mine?.deliveredAt ?? null }
    }),
  }
}
