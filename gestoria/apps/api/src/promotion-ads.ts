import {
  type Db,
  type PromotionAdState,
  promotionAd,
  promotionPost,
  saleOrder,
  saleOrderLine,
  store,
  storeLink,
} from "@gestoria/db"
import {
  createMetaAd,
  createMetaAdCreative,
  createMetaAdSet,
  createMetaCampaign,
  listMetaAdAccounts,
  type MetaConnection,
  type MetaWriteResult,
  readDailyAdInsights,
  setMetaAdStatus,
} from "@odentia/channels"
import { and, eq, inArray, ne, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { fractionDigits } from "./money.js"
import {
  connectionOf,
  Failure,
  featuresIn,
  isOver,
  type MetaDeps,
  metaUnavailable,
  promotionLink,
  promotionOf,
} from "./promotion-meta.js"
import { inStore, StoreError } from "./stores.js"
import { dayIn, zoneOr } from "./time.js"

/**
 * Anunciar una promoción en Meta con la cuenta de anuncios de la tienda (tablero 07). La tienda le
 * paga a Meta directo: gestorIA no cobra ni adelanta ese dinero, y el gasto no entra en Caja.
 *
 * - Crear en Meta son cuatro piezas (campaña, conjunto, pieza y anuncio). Cada id se guarda apenas
 *   Meta lo da y un envío repetido salta lo que ya existe, así que nunca hay dos anuncios.
 * - Un paso sin respuesta deja el anuncio `unknown` y no se vuelve a mandar solo (D19).
 * - Pausar y volver a encender sí se puede repetir: no gasta de más ni duplica nada.
 * - El anuncio nunca dura más que la promoción y se pausa solo cuando ella termina o se acaban
 *   sus unidades (D24); queda anotado en `paused_reason`.
 */
export const OPEN_AD_STATES: PromotionAdState[] = [
  "draft",
  "in_review",
  "active",
  "paused",
  "unknown",
]

const place = z.union([
  z.object({ country: z.string().regex(/^[A-Z]{2}$/) }),
  z.object({ cityKey: z.string().regex(/^\d{1,20}$/), label: z.string().trim().max(80) }),
  z.object({ regionKey: z.string().regex(/^\d{1,20}$/), label: z.string().trim().max(80) }),
])
export const adInput = z
  .object({
    postId: z.uuid(),
    goal: z.enum(["traffic", "whatsapp"]),
    budgetCents: z.number().int().min(1).max(100_000_000),
    startsAt: z.iso.datetime({ offset: true }),
    endsAt: z.iso.datetime({ offset: true }),
    audience: z
      .object({
        place: place.optional(),
        ageMin: z.number().int().min(18).max(65).default(18),
        ageMax: z.number().int().min(18).max(65).default(65),
        gender: z.enum(["all", "men", "women"]).default("all"),
      })
      .default({ ageMin: 18, ageMax: 65, gender: "all" }),
  })
  .superRefine((a, ctx) => {
    if (Date.parse(a.startsAt) >= Date.parse(a.endsAt))
      ctx.addIssue({
        code: "custom",
        path: ["endsAt"],
        message: "Elige un fin posterior al inicio",
      })
    if (a.audience.ageMin > a.audience.ageMax)
      ctx.addIssue({ code: "custom", path: ["audience"], message: "Revisa las edades" })
  })
export const adResolveInput = z.object({ exists: z.boolean() })
export const adToggleInput = z.object({ action: z.enum(["pause", "resume"]) })

const nowOf = (deps: MetaDeps) => deps.now?.() ?? new Date()

async function adOf(db: Db, storeId: string, promotionId: string, adId: string) {
  const [row] = z.uuid().safeParse(adId).success
    ? await db
        .select()
        .from(promotionAd)
        .where(
          and(
            eq(promotionAd.storeId, storeId),
            eq(promotionAd.promotionId, promotionId),
            eq(promotionAd.id, adId),
          ),
        )
    : []
  if (!row) throw new StoreError(404, "NOT_FOUND", "No encontramos ese anuncio")
  return row
}

/** Hasta cuándo vale la promoción: su fin o cuando la terminaron antes. */
export const lastMoment = (p: { endsAt: Date; endedAt: Date | null }) =>
  p.endedAt && p.endedAt < p.endsAt ? p.endedAt : p.endsAt

/** Las unidades que le quedan a una relámpaga con tope (con la misma cuenta que usa el pedido). */
export async function unitsLeftIn(
  db: Db,
  storeId: string,
  promo: { id: string; unitLimit: number | null },
  now: Date,
) {
  if (promo.unitLimit === null) return null
  const [row] = await db
    .select({ units: sql<number>`coalesce(sum(${saleOrderLine.quantity}), 0)::int` })
    .from(saleOrderLine)
    .innerJoin(saleOrder, eq(saleOrder.id, saleOrderLine.orderId))
    .where(
      and(
        eq(saleOrder.storeId, storeId),
        eq(saleOrderLine.promotionId, promo.id),
        eq(saleOrder.test, false),
        ne(saleOrder.state, "cancelled"),
        sql`(${saleOrder.state} <> 'to_pay' or ${saleOrder.heldUntil} > ${now.toISOString()}::timestamptz)`,
      ),
    )
  return Math.max(0, promo.unitLimit - (row?.units ?? 0))
}

/** Por qué un anuncio ya no debe gastar: terminó la promoción o se acabaron sus unidades. */
export async function stopReason(
  db: Db,
  storeId: string,
  promo: { id: string; endsAt: Date; endedAt: Date | null; unitLimit: number | null },
  now: Date,
): Promise<"ended" | "sold_out" | null> {
  if (isOver(promo, now)) return "ended"
  return (await unitsLeftIn(db, storeId, promo, now)) === 0 ? "sold_out" : null
}

export async function createAd(
  db: Db,
  person: Person,
  storeId: string,
  promotionId: string,
  input: z.infer<typeof adInput>,
  deps: MetaDeps,
) {
  const now = nowOf(deps)
  const context = await inStore(db, person, storeId, "settings", async (tx) => {
    const promo = await promotionOf(tx, storeId, promotionId)
    if (isOver(promo, now))
      throw new StoreError(409, "PROMOTION_OVER", "La promoción ya terminó: no se anuncia")
    const { rows, features, pick } = await featuresIn(tx, storeId)
    if (!features.ads || !pick.ads) throw metaUnavailable("Anunciar")
    const [post] = await tx
      .select()
      .from(promotionPost)
      .where(
        and(
          eq(promotionPost.storeId, storeId),
          eq(promotionPost.promotionId, promotionId),
          eq(promotionPost.id, input.postId),
        ),
      )
    if (!post || post.state !== "published" || !post.externalId)
      throw new StoreError(
        409,
        "POST_NOT_PUBLISHED",
        "Anuncia una publicación que ya salió en tu página o en Instagram",
      )
    const [open] = await tx
      .select({ id: promotionAd.id })
      .from(promotionAd)
      .where(
        and(eq(promotionAd.promotionId, promotionId), inArray(promotionAd.state, OPEN_AD_STATES)),
      )
    if (open) throw new StoreError(409, "AD_EXISTS", "Esta promoción ya tiene un anuncio")
    const startsAt = new Date(input.startsAt)
    const endsAt = new Date(input.endsAt)
    if (endsAt > lastMoment(promo))
      throw new StoreError(
        400,
        "VALIDATION_ERROR",
        "El anuncio no puede durar más que la promoción",
      )
    if (endsAt <= now)
      throw new StoreError(400, "VALIDATION_ERROR", "Elige un fin que todavía no pasó")
    const [shop] = await tx
      .select({ country: store.country })
      .from(store)
      .where(eq(store.id, storeId))
    return {
      startsAt,
      endsAt,
      adAccountId: pick.ads.adAccountId!,
      row: pick.ads,
      rows,
      country: shop?.country,
    }
  })
  // La moneda la dice la cuenta de anuncios (Meta): el presupuesto va en ella, sin convertir.
  let currency: string
  try {
    const { connection } = connectionOf(context.row, deps)
    const account = (await listMetaAdAccounts(connection)).find((a) => a.id === context.adAccountId)
    if (!account?.canAdvertise)
      throw new StoreError(409, "AD_ACCOUNT", "Tu cuenta de anuncios no puede anunciar ahora")
    currency = account.currency
  } catch (error) {
    if (error instanceof StoreError) throw error
    throw new StoreError(
      502,
      "META_UNAVAILABLE",
      "No se pudo consultar tu cuenta de anuncios en Meta. Prueba de nuevo.",
    )
  }
  return inStore(db, person, storeId, "settings", async (tx) => {
    const [row] = await tx
      .insert(promotionAd)
      .values({
        storeId,
        promotionId,
        postId: input.postId,
        adAccountId: context.adAccountId,
        objective: input.goal,
        budgetCents: input.budgetCents,
        currency,
        startsAt: context.startsAt,
        endsAt: context.endsAt,
        audience: {
          ...input.audience,
          place: input.audience.place ?? { country: context.country ?? "PE" },
        },
        createdBy: person.userId,
      })
      .returning()
    return row!
  })
}

/** Reserva el envío (el anuncio pasa a `in_review`) y crea las piezas en Meta. */
export async function submitAd(
  db: Db,
  owner: Db,
  person: Person,
  storeId: string,
  promotionId: string,
  adId: string,
  deps: MetaDeps,
) {
  await inStore(db, person, storeId, "settings", async (tx) => {
    const promo = await promotionOf(tx, storeId, promotionId)
    const ad = await adOf(tx, storeId, promotionId, adId)
    if (isOver(promo, nowOf(deps)))
      throw new StoreError(409, "PROMOTION_OVER", "La promoción ya terminó: no se anuncia")
    if (!(await featuresIn(tx, storeId)).features.ads) throw metaUnavailable("Anunciar")
    if (ad.state === "unknown")
      throw new StoreError(409, "AD_UNKNOWN", "Primero di si ese anuncio se creó o no")
    // Uno rechazado se corrige y se manda de nuevo con piezas nuevas; las viejas no gastaron.
    const [claimed] = await tx
      .update(promotionAd)
      .set({
        state: "in_review",
        error: null,
        pausedReason: null,
        ...(ad.state === "rejected" && {
          campaignId: null,
          adSetId: null,
          creativeId: null,
          adId: null,
        }),
        updatedAt: nowOf(deps),
      })
      .where(and(eq(promotionAd.id, adId), inArray(promotionAd.state, ["draft", "rejected"])))
      .returning({ id: promotionAd.id })
    if (!claimed) throw new StoreError(409, "AD_SENT", "Ese anuncio ya se envió a Meta")
  })
  await sendAd(owner, deps, storeId, adId)
  return inStore(db, person, storeId, "settings", (tx) => adOf(tx, storeId, promotionId, adId))
}

class Stop extends Error {
  constructor(
    readonly state: "unknown" | "rejected" | "draft",
    message: string,
  ) {
    super(message)
  }
}

const rejectedWords = (code: number) =>
  code === 190
    ? "La conexión con Meta venció: vuelve a conectarla en Integraciones."
    : code === 10 || code === 200
      ? "Meta no deja crear el anuncio con los permisos que tiene la conexión: revísalos en Integraciones."
      : `Meta rechazó el anuncio (código ${code}). Revisa el presupuesto, las fechas y el público.`
const unknownWords = (what: string) =>
  `Meta no respondió al crear ${what}. No lo enviamos de nuevo solo: míralo en tu cuenta de anuncios y dinos si está.`

/** Crea en Meta lo que falta de un anuncio reservado y anota cada id apenas Meta lo da. */
export async function sendAd(owner: Db, deps: MetaDeps, storeId: string, adId: string) {
  const [first] = await owner
    .select()
    .from(promotionAd)
    .where(
      and(
        eq(promotionAd.id, adId),
        eq(promotionAd.storeId, storeId),
        eq(promotionAd.state, "in_review"),
      ),
    )
  if (!first) return
  let ad = first
  const save = async (set: Partial<typeof promotionAd.$inferInsert>) => {
    const [row] = await owner
      .update(promotionAd)
      .set({ ...set, updatedAt: nowOf(deps) })
      .where(eq(promotionAd.id, adId))
      .returning()
    ad = row!
  }
  const take = async (
    what: string,
    have: string | null,
    run: () => Promise<MetaWriteResult>,
    column: "campaignId" | "adSetId" | "creativeId" | "adId",
  ) => {
    if (have) return have
    const result = await run()
    if (result.state === "accepted") {
      await save({ [column]: result.id })
      return result.id
    }
    if (result.state === "rejected") throw new Stop("rejected", rejectedWords(result.code))
    throw new Stop("unknown", unknownWords(what))
  }
  try {
    const { pick } = await featuresIn(owner, storeId)
    const row = pick.ads
    const [post] = ad.postId
      ? await owner.select().from(promotionPost).where(eq(promotionPost.id, ad.postId))
      : []
    if (!row || !post?.externalId)
      throw new Stop("draft", "Anunciar ya no está disponible: revisa Integraciones.")
    const { connection, pageId } = connectionOf(row, deps)
    const account = { id: ad.adAccountId, currency: ad.currency }
    const listed = (await listMetaAdAccounts(connection)).find((a) => a.id === account.id)
    if (!listed?.canAdvertise || listed.currency !== ad.currency)
      throw new Stop(
        "draft",
        "La cuenta de anuncios cambió de moneda o ya no puede anunciar. Revisa el anuncio.",
      )
    const [link] = await owner
      .select({ name: storeLink.name })
      .from(storeLink)
      .where(and(eq(storeLink.storeId, storeId), eq(storeLink.current, true)))
    if (!link) throw new Stop("draft", "Guarda primero el enlace público de la tienda en Tu marca.")
    const goal = ad.objective === "whatsapp" ? "whatsapp" : "website"
    const audience = ad.audience as {
      place?: { country: string } | { cityKey: string } | { regionKey: string }
      ageMin?: number
      ageMax?: number
      gender?: "all" | "men" | "women"
    }
    const campaign = await take(
      "la campaña",
      ad.campaignId,
      () =>
        createMetaCampaign(
          connection,
          account,
          `gestorIA ${ad.id.slice(0, 8)}`,
          `ad:${ad.id}:campaign`,
          goal,
        ),
      "campaignId",
    )
    const set = await take(
      "el conjunto de anuncios",
      ad.adSetId,
      () =>
        createMetaAdSet(
          connection,
          account,
          {
            campaignId: campaign,
            name: `gestorIA ${ad.id.slice(0, 8)}`,
            budget: { minorUnits: ad.budgetCents, currency: ad.currency },
            start: ad.startsAt,
            end: ad.endsAt,
            place: audience.place ?? { country: "PE" },
            ageMin: audience.ageMin ?? 18,
            ageMax: audience.ageMax ?? 65,
            gender: audience.gender ?? "all",
            ...(goal === "whatsapp" && { destination: { kind: "whatsapp" as const, pageId } }),
          },
          `ad:${ad.id}:adset`,
        ),
      "adSetId",
    )
    const creative = await take(
      "la pieza",
      ad.creativeId,
      () =>
        createMetaAdCreative(
          connection,
          account,
          `gestorIA ${ad.id.slice(0, 8)}`,
          post.network === "facebook"
            ? { pagePostId: post.externalId! }
            : { instagramMediaId: post.externalId!, instagramUserId: row.accountId, pageId },
          `ad:${ad.id}:creative`,
          goal === "whatsapp"
            ? { kind: "whatsapp" }
            : { kind: "website", link: promotionLink(link.name, ad.promotionId, post.id) },
        ),
      "creativeId",
    )
    const adMeta = await take(
      "el anuncio",
      ad.adId,
      () =>
        createMetaAd(
          connection,
          account,
          `gestorIA ${ad.id.slice(0, 8)}`,
          set,
          creative,
          `ad:${ad.id}`,
        ),
      "adId",
    )
    // Se enciende de adentro hacia afuera: nada gasta hasta que la campaña esté activa.
    for (const [id, name] of [
      [adMeta, "el anuncio"],
      [set, "el conjunto"],
      [campaign, "la campaña"],
    ] as const) {
      const on = await setMetaAdStatus(connection, account, id, "ACTIVE", `ad:${ad.id}:on:${id}`)
      if (on.state === "rejected") throw new Stop("rejected", rejectedWords(on.code))
      if (on.state === "unknown") throw new Stop("unknown", unknownWords(name))
    }
    await save({ state: "in_review", error: null })
  } catch (error) {
    if (error instanceof Stop) await save({ state: error.state, error: error.message })
    else {
      // Después de hablar con Meta no se sabe qué quedó creado: en duda, sin repetir.
      console.error("gestoria-api: crear el anuncio en Meta falló", error)
      await save({ state: "unknown", error: unknownWords("el anuncio") })
    }
  }
}

/**
 * Pausa o vuelve a encender. Se puede repetir sin riesgo (no duplica ni gasta de más), así que una
 * respuesta que no llega no cambia el estado: se dice y la persona lo intenta otra vez.
 */
export async function toggleAd(
  db: Db,
  person: Person,
  storeId: string,
  promotionId: string,
  adId: string,
  action: "pause" | "resume",
  deps: MetaDeps,
) {
  const now = nowOf(deps)
  const { ad, row } = await inStore(db, person, storeId, "settings", async (tx) => {
    const promo = await promotionOf(tx, storeId, promotionId)
    const ad = await adOf(tx, storeId, promotionId, adId)
    const { pick, features } = await featuresIn(tx, storeId)
    if (!features.ads || !pick.ads) throw metaUnavailable("Anunciar")
    if (!ad.campaignId || !ad.adId || !["active", "in_review", "paused"].includes(ad.state))
      throw new StoreError(409, "AD_STATE", "Ese anuncio no se puede pausar ni encender ahora")
    if (action === "resume") {
      // Volver a encender vale mientras la promoción siga y le queden unidades (D24).
      const reason = await stopReason(tx, storeId, promo, now)
      if (reason || ad.endsAt <= now)
        throw new StoreError(
          409,
          "AD_OVER",
          reason === "sold_out"
            ? "Se acabaron las unidades de la promoción: no se enciende"
            : "La promoción o el anuncio ya terminaron: no se enciende",
        )
    }
    return { ad, row: pick.ads }
  })
  const { connection } = connectionOf(row, deps)
  const result = await setMetaAdStatus(
    connection,
    { id: ad.adAccountId, currency: ad.currency },
    ad.campaignId!,
    action === "pause" ? "PAUSED" : "ACTIVE",
    `ad:${ad.id}:${action}:${now.getTime()}`,
  ).catch(() => null)
  if (result?.state !== "accepted")
    throw new StoreError(
      502,
      "META_UNAVAILABLE",
      result?.state === "rejected"
        ? rejectedWords(result.code)
        : "Meta no respondió. Prueba de nuevo: pausar o encender se puede repetir sin riesgo.",
    )
  return inStore(db, person, storeId, "settings", async (tx) => {
    const [updated] = await tx
      .update(promotionAd)
      .set({
        state: action === "pause" ? "paused" : "active",
        pausedReason: action === "pause" ? "manual" : null,
        updatedAt: now,
      })
      .where(eq(promotionAd.id, adId))
      .returning()
    return updated!
  })
}

/** Un anuncio en duda: la persona mira su cuenta de anuncios y dice si está. */
export async function resolveAd(
  db: Db,
  person: Person,
  storeId: string,
  promotionId: string,
  adId: string,
  input: z.infer<typeof adResolveInput>,
  deps: MetaDeps,
) {
  return inStore(db, person, storeId, "settings", async (tx) => {
    await promotionOf(tx, storeId, promotionId)
    const [row] = await tx
      .update(promotionAd)
      .set(
        input.exists
          ? { state: "paused", pausedReason: "checked", error: null, updatedAt: nowOf(deps) }
          : { state: "draft", error: null, updatedAt: nowOf(deps) },
      )
      .where(
        and(
          eq(promotionAd.storeId, storeId),
          eq(promotionAd.promotionId, promotionId),
          eq(promotionAd.id, adId),
          eq(promotionAd.state, "unknown"),
        ),
      )
      .returning()
    if (!row) throw new StoreError(409, "NOT_UNKNOWN", "Ese anuncio no está en duda")
    return row
  })
}

/* ------------------------------------------------------------------ lo que dice Meta */

/** El estado de Meta, dicho en el nuestro. Lo que no se reconoce no cambia nada. */
export function stateFromMeta(effective: string, current: PromotionAdState): PromotionAdState {
  if (effective === "ACTIVE") return "active"
  if (["PENDING_REVIEW", "IN_PROCESS", "PREAPPROVED"].includes(effective)) return "in_review"
  if (["DISAPPROVED", "WITH_ISSUES"].includes(effective)) return "rejected"
  if (["PAUSED", "CAMPAIGN_PAUSED", "ADSET_PAUSED"].includes(effective)) return "paused"
  if (["ARCHIVED", "DELETED"].includes(effective)) return "ended"
  return current
}

/** «58.40» en la moneda de la cuenta, en su unidad menor (céntimos). */
export function minorUnits(amount: string, currency: string) {
  return Math.round(Number(amount) * 10 ** fractionDigits(currency))
}

/** Gasto, vistas y toques del anuncio: lo que Meta dice, con su moneda y su fecha. */
export async function readAdNumbers(
  owner: Db,
  deps: MetaDeps,
  storeId: string,
  ad: typeof promotionAd.$inferSelect,
  connection: MetaConnection,
  now: Date,
) {
  if (!ad.campaignId) return
  const [shop] = await owner
    .select({ timeZone: store.timeZone })
    .from(store)
    .where(eq(store.id, storeId))
  const zone = zoneOr(shop?.timeZone)
  const days = await readDailyAdInsights(
    connection,
    ad.campaignId,
    dayIn(zone, ad.startsAt),
    dayIn(zone, now < ad.endsAt ? now : ad.endsAt),
  )
  const currencies = new Set(days.map((d) => d.spend.currency))
  if (currencies.size > 1) throw new Error("Meta devolvió gastos en monedas distintas")
  const currency = days[0]?.spend.currency ?? ad.currency
  await owner
    .update(promotionAd)
    .set({
      spendCents: days.reduce((sum, d) => sum + minorUnits(d.spend.amount, currency), 0),
      spendCurrency: currency,
      impressions: days.reduce((sum, d) => sum + (d.impressions ?? 0), 0),
      clicks: days.reduce((sum, d) => sum + (d.clicks ?? 0), 0),
      readAt: now,
    })
    .where(eq(promotionAd.id, ad.id))
}

/** Lo que Meta dice de un anuncio por día (para «Cómo va»), leído al pedirlo. */
export async function adDays(
  db: Db,
  person: Person,
  storeId: string,
  promotionId: string,
  adId: string,
  deps: MetaDeps,
) {
  const { ad, row, zone } = await inStore(db, person, storeId, "reports.view", async (tx) => {
    await promotionOf(tx, storeId, promotionId)
    const ad = await adOf(tx, storeId, promotionId, adId)
    const { pick } = await featuresIn(tx, storeId)
    const [shop] = await tx
      .select({ timeZone: store.timeZone })
      .from(store)
      .where(eq(store.id, storeId))
    return { ad, row: pick.ads, zone: zoneOr(shop?.timeZone) }
  })
  if (!row || !ad.campaignId) throw metaUnavailable("El balance por día")
  const { connection } = connectionOf(row, deps)
  try {
    const now = nowOf(deps)
    const days = await readDailyAdInsights(
      connection,
      ad.campaignId,
      dayIn(zone, ad.startsAt),
      dayIn(zone, now < ad.endsAt ? now : ad.endsAt),
    )
    return {
      days: days.map((d) => ({
        day: d.date,
        spendCents: minorUnits(d.spend.amount, d.spend.currency),
        currency: d.spend.currency,
        impressions: d.impressions,
        clicks: d.clicks,
      })),
    }
  } catch {
    throw new StoreError(
      502,
      "META_UNAVAILABLE",
      "Meta no respondió. Prueba de nuevo en un momento.",
    )
  }
}
