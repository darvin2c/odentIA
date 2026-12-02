import {
  type Db,
  product,
  productQuantityPrice,
  productVariant,
  promotion,
  promotionAd,
  promotionItem,
  promotionPost,
  storeEvent,
} from "@gestoria/db"
import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { promotionUnitsUsed } from "./orders.js"
import { can } from "./permissions.js"
import { autoUnit, type PricedVariant } from "./pricing.js"
import { lastEntryCost } from "./stock.js"
import { inStore, StoreError } from "./stores.js"
import { sameText } from "./text.js"

/**
 * Las promociones de la tienda (lienzo «Crear productos y promociones», tableros 05 y 06): un
 * nombre, qué productos, qué promoción (porcentaje, precio especial o «lleva más, paga menos») y
 * cuándo, con hora. Una relámpago suma tope de unidades y plazo para pagar. Un producto va en una
 * sola promoción por vez (D11); las que ya se cruzaban de antes se respetan hasta vencer. Crear y
 * cambiar es de `settings` (Dueño y Administrador, como los precios); verlas, de `catalog.view`.
 */

export const promotionInput = z
  .object({
    name: z.string().trim().min(1, "Escribe el nombre").max(60),
    kind: z.enum(["percent", "price", "quantity"]),
    value: z.number().int().min(1).max(100_000_000),
    minQuantity: z.number().int().min(1).max(1000).default(1),
    startsAt: z.iso.datetime({ offset: true, local: true }),
    endsAt: z.iso.datetime({ offset: true, local: true }),
    flash: z.boolean().default(false),
    unitLimit: z.number().int().positive().nullable().default(null),
    payMinutes: z
      .union([z.literal(15), z.literal(30), z.literal(60)])
      .nullable()
      .default(null),
    items: z
      .array(
        z.object({
          productId: z.uuid(),
          optionIndex: z.number().int().min(0).max(2).nullable().default(null),
          optionValue: z.string().trim().min(1).max(30).nullable().default(null),
        }),
      )
      .min(1, "Elige al menos un producto")
      .max(5000),
    /** Los productos que pasan de otra promoción a esta («Pasarla a esta», D11). */
    moveProductIds: z.array(z.uuid()).max(5000).default([]),
  })
  .superRefine((p, ctx) => {
    const issue = (key: string, message: string) =>
      ctx.addIssue({ code: "custom", path: [key], message })
    if (Date.parse(p.startsAt) >= Date.parse(p.endsAt))
      issue("endsAt", "Elige un fin posterior al inicio")
    if (p.kind === "percent" && p.value > 90) issue("value", "Elige entre 1 % y 90 %")
    if (p.kind === "quantity" ? p.minQuantity < 2 : p.minQuantity !== 1)
      issue("minQuantity", "Revisa la cantidad mínima")
    if (p.flash ? !p.payMinutes : p.payMinutes !== null || p.unitLimit !== null)
      issue("payMinutes", "Revisa los límites de la relámpago")
    if (new Set(p.items.map((i) => i.productId)).size !== p.items.length)
      issue("items", "Hay un producto repetido")
  })

type ItemInput = z.infer<typeof promotionInput>["items"][number]

/** Lo que se cambia de una promoción: lo que no se manda se queda como está. */
export const promotionPatch = z
  .object({
    name: z.string().trim().min(1, "Escribe el nombre").max(60),
    kind: z.enum(["percent", "price", "quantity"]),
    value: z.number().int().min(1).max(100_000_000),
    minQuantity: z.number().int().min(1).max(1000),
    startsAt: z.iso.datetime({ offset: true, local: true }),
    endsAt: z.iso.datetime({ offset: true, local: true }),
    unitLimit: z.number().int().positive().nullable(),
    payMinutes: z.union([z.literal(15), z.literal(30), z.literal(60)]).nullable(),
    items: z
      .array(
        z.object({
          productId: z.uuid(),
          optionIndex: z.number().int().min(0).max(2).nullable().default(null),
          optionValue: z.string().trim().min(1).max(30).nullable().default(null),
        }),
      )
      .min(1, "Elige al menos un producto")
      .max(5000),
    moveProductIds: z.array(z.uuid()).max(5000),
  })
  .partial()
  .refine((p) => Object.keys(p).length > 0, "No hay nada que cambiar")

/** Lo que se mira antes de guardar: la promoción a medio escribir. */
export const promotionPreviewInput = z.object({
  kind: z.enum(["percent", "price", "quantity"]),
  value: z.number().int().min(1).max(100_000_000),
  minQuantity: z.number().int().min(1).max(1000).default(1),
  startsAt: z.iso.datetime({ offset: true, local: true }),
  endsAt: z.iso.datetime({ offset: true, local: true }),
  items: z
    .array(
      z.object({
        productId: z.uuid(),
        optionIndex: z.number().int().min(0).max(2).nullable().default(null),
        optionValue: z.string().trim().min(1).max(30).nullable().default(null),
      }),
    )
    .min(1)
    .max(5000),
  /** Al editar una, ella misma no cuenta como «otra». */
  exceptPromotionId: z.uuid().nullish(),
})

/** Las fechas sin huso son horas de la tienda, incluso cuando la dueña viaja. */
async function windowIn(tx: Db, storeId: string, startsAt: string, endsAt: string) {
  const instant = (date: string) =>
    /(?:Z|[+-]\d{2}:\d{2})$/.test(date)
      ? sql`${date}::timestamptz`
      : sql`(${date}::timestamp at time zone time_zone)`
  const [row] = await tx.execute<{ start: string; end: string }>(sql`
    select ${instant(startsAt)}::text as start, ${instant(endsAt)}::text as "end"
    from store where id=${storeId}`)
  const window = { startsAt: new Date(row!.start), endsAt: new Date(row!.end) }
  if (window.endsAt <= window.startsAt)
    throw new StoreError(400, "VALIDATION_ERROR", "El fin debe ser posterior al inicio")
  return window
}

async function checkItems(tx: Db, storeId: string, items: ItemInput[]) {
  const products = await tx
    .select({ id: product.id, options: product.options })
    .from(product)
    .where(
      and(
        eq(product.storeId, storeId),
        inArray(
          product.id,
          items.map((i) => i.productId),
        ),
      ),
    )
  const selected = new Map(products.map((p) => [p.id, p]))
  for (const item of items) {
    const p = selected.get(item.productId)
    if (
      !p ||
      (item.optionIndex === null) !== (item.optionValue === null) ||
      (item.optionIndex !== null &&
        !p.options[item.optionIndex]?.values.includes(item.optionValue!))
    )
      throw new StoreError(400, "VALIDATION_ERROR", "Revisa el producto y la variante elegida")
  }
}

export interface PromotionConflict {
  productId: string
  promotionId: string
  name: string
  startsAt: string
  /** Hasta cuándo corre de verdad: su fin, o cuando se terminó. */
  endsAt: string
}

/** Qué productos ya están en otra promoción que se cruza con estas fechas (D11). */
async function conflictsIn(
  tx: Db,
  storeId: string,
  productIds: string[],
  startsAt: Date,
  endsAt: Date,
  exceptId?: string | null,
): Promise<PromotionConflict[]> {
  if (productIds.length === 0) return []
  const rows = await tx
    .select({
      productId: promotionItem.productId,
      promotionId: promotion.id,
      name: promotion.name,
      startsAt: promotion.startsAt,
      endsAt: sql<string>`least(${promotion.endsAt}, ${promotion.endedAt})::text`,
    })
    .from(promotionItem)
    .innerJoin(promotion, eq(promotion.id, promotionItem.promotionId))
    .where(
      and(
        eq(promotion.storeId, storeId),
        inArray(promotionItem.productId, productIds),
        exceptId ? ne(promotion.id, exceptId) : undefined,
        sql`${promotion.startsAt} < ${endsAt.toISOString()}::timestamptz and least(${promotion.endsAt},${promotion.endedAt}) > greatest(${promotion.startsAt},${startsAt.toISOString()}::timestamptz)`,
      ),
    )
    // Un producto puede cruzarse con dos (una de todo y otra de una talla): siempre sale primero la
    // que empieza antes, no la que devuelva la base primero.
    .orderBy(promotion.startsAt, promotion.name)
  return rows.map((r) => ({
    ...r,
    startsAt: r.startsAt.toISOString(),
    endsAt: new Date(r.endsAt).toISOString(),
  }))
}

const conflictError = (conflicts: PromotionConflict[]) =>
  new StoreError(
    409,
    "PROMOTION_CONFLICT",
    `Un producto ya está en ${[...new Set(conflicts.map((c) => `«${c.name}»`))].join(" y ")} durante esas fechas`,
    Object.fromEntries(conflicts.map((c) => [c.productId, c.name])),
  )

/**
 * Pone los productos en la promoción. Cada producto va en una sola por vez (D11): si ya está en
 * otra que se cruza, se rechaza, salvo los que la persona pasó a esta («Pasarla a esta»), que salen
 * de la otra en la misma transacción. Lo que ya se cruzaba de antes no se toca.
 */
async function placeItems(
  tx: Db,
  storeId: string,
  promotionId: string,
  items: ItemInput[],
  window: { startsAt: Date; endsAt: Date },
  moveProductIds: string[],
) {
  if (items.length === 0) return
  const conflicts = await conflictsIn(
    tx,
    storeId,
    items.map((i) => i.productId),
    window.startsAt,
    window.endsAt,
    promotionId,
  )
  const moving = new Set(moveProductIds)
  const blocked = conflicts.filter((c) => !moving.has(c.productId))
  if (blocked.length) throw conflictError(blocked)
  for (const c of conflicts)
    await tx
      .delete(promotionItem)
      .where(
        and(eq(promotionItem.promotionId, c.promotionId), eq(promotionItem.productId, c.productId)),
      )
  await tx.insert(promotionItem).values(items.map((item) => ({ ...item, storeId, promotionId })))
}

/** El mismo turno de la tienda que usa la base: dos personas guardando a la vez esperan. */
const lockPromotions = (tx: Db, storeId: string) =>
  tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"promociones:" + storeId}))`)

export type PromotionState = "scheduled" | "active" | "ended"

export function promotionStateOf(
  p: Pick<typeof promotion.$inferSelect, "startsAt" | "endsAt" | "endedAt">,
  now: Date,
): PromotionState {
  if ((p.endedAt && p.endedAt <= now) || p.endsAt <= now) return "ended"
  return p.startsAt > now ? "scheduled" : "active"
}

export async function storePromotions(db: Db, person: Person, storeId: string) {
  return inStore(db, person, storeId, "catalog.view", async (tx) => {
    const now = new Date()
    const rows = await tx
      .select()
      .from(promotion)
      .where(eq(promotion.storeId, storeId))
      .orderBy(desc(promotion.startsAt))
    const items = await tx
      .select({
        promotionId: promotionItem.promotionId,
        productId: product.id,
        name: product.name,
        industry: product.industry,
        optionIndex: promotionItem.optionIndex,
        optionValue: promotionItem.optionValue,
        photoId: sql<string | null>`(select ph.id from product_photo ph
          where ph.product_id = ${product.id} and ph.object_key is not null
          order by ph.position, ph.created_at limit 1)`,
      })
      .from(promotionItem)
      .innerJoin(product, eq(product.id, promotionItem.productId))
      .where(eq(promotionItem.storeId, storeId))
    const groups = Map.groupBy(items, (i) => i.promotionId)
    const used = await promotionUnitsUsed(
      tx,
      storeId,
      rows.map((r) => r.id),
      now,
    )
    return rows.map((row) => {
      const sold = used.get(row.id) ?? 0
      return {
        ...row,
        state: promotionStateOf(row, now),
        /** La hora del servidor: el contador de la relámpago no depende del reloj del celular. */
        serverNow: now.toISOString(),
        unitsSold: sold,
        remaining: row.unitLimit === null ? null : Math.max(0, row.unitLimit - sold),
        items: (groups.get(row.id) ?? []).map(({ promotionId: _, ...item }) => item),
      }
    })
  })
}

export async function promotionDetail(
  db: Db,
  person: Person,
  storeId: string,
  promotionId: string,
) {
  const rows = await storePromotions(db, person, storeId)
  const row = rows.find((p) => p.id === promotionId)
  if (!row) throw new StoreError(404, "NOT_FOUND", "Esa promoción ya no está")
  return row
}

export async function createPromotion(
  db: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof promotionInput>,
) {
  return inStore(db, person, storeId, "settings", async (tx) => {
    const { items, moveProductIds, ...values } = input
    await lockPromotions(tx, storeId)
    const window = await windowIn(tx, storeId, input.startsAt, input.endsAt)
    await checkItems(tx, storeId, items)
    const [row] = await tx
      .insert(promotion)
      .values({ ...values, storeId, createdBy: person.userId, ...window })
      .returning()
    await placeItems(tx, storeId, row!.id, items, window, moveProductIds)
    return row!
  })
}

/**
 * Cambiar una promoción: su nombre y su precio valen para los pedidos nuevos (los hechos conservan
 * el suyo hasta que vence lo separado); alargarla o acortarla; en una que ya empezó no se cambia su
 * inicio; en una terminada no se cambia nada. Los productos que se suman cumplen la regla de una
 * sola promoción por vez.
 */
export async function updatePromotion(
  db: Db,
  person: Person,
  storeId: string,
  promotionId: string,
  patch: z.infer<typeof promotionPatch>,
) {
  if (!z.uuid().safeParse(promotionId).success)
    throw new StoreError(404, "NOT_FOUND", "Esa promoción ya no está")
  return inStore(db, person, storeId, "settings", async (tx) => {
    await lockPromotions(tx, storeId)
    const [row] = await tx
      .select()
      .from(promotion)
      .where(and(eq(promotion.id, promotionId), eq(promotion.storeId, storeId)))
      .for("update")
    if (!row) throw new StoreError(404, "NOT_FOUND", "Esa promoción ya no está")
    const now = new Date()
    const state = promotionStateOf(row, now)
    if (state === "ended")
      throw new StoreError(409, "PROMOTION_ENDED", "Esa promoción ya terminó: crea otra")
    if (patch.startsAt !== undefined && state === "active")
      throw new StoreError(409, "PROMOTION_STARTED", "Ya empezó: no se cambia cuándo empezó")
    const kind = patch.kind ?? row.kind
    const merged = promotionInput.safeParse({
      name: patch.name ?? row.name,
      kind,
      value: patch.value ?? row.value,
      minQuantity: patch.minQuantity ?? (kind === "quantity" ? row.minQuantity : 1),
      startsAt: patch.startsAt ?? row.startsAt.toISOString(),
      endsAt: patch.endsAt ?? row.endsAt.toISOString(),
      flash: row.flash,
      unitLimit: patch.unitLimit === undefined ? row.unitLimit : patch.unitLimit,
      payMinutes: patch.payMinutes === undefined ? row.payMinutes : patch.payMinutes,
      items: [{ productId: "00000000-0000-4000-8000-000000000000" }],
    })
    if (!merged.success) {
      const issue = merged.error.issues[0]!
      throw new StoreError(400, "VALIDATION_ERROR", issue.message, {
        [String(issue.path[0] ?? "name")]: issue.message,
      })
    }
    const window = await windowIn(
      tx,
      storeId,
      patch.startsAt ?? row.startsAt.toISOString(),
      patch.endsAt ?? row.endsAt.toISOString(),
    )
    if (window.endsAt <= now)
      throw new StoreError(400, "VALIDATION_ERROR", "El fin tiene que ser después de ahora", {
        endsAt: "El fin tiene que ser después de ahora",
      })
    const fields = merged.data
    // El tope no baja de lo que ya se pidió: esos pares ya se prometieron (también si antes no tenía tope).
    if (fields.unitLimit !== null) {
      const sold = (await promotionUnitsUsed(tx, storeId, [promotionId], now)).get(promotionId) ?? 0
      if (fields.unitLimit < sold)
        throw new StoreError(
          400,
          "VALIDATION_ERROR",
          `Ya se pidieron ${sold}: el tope no puede ser menor`,
          { unitLimit: `Ya se pidieron ${sold}: el tope no puede ser menor` },
        )
    }
    const [updated] = await tx
      .update(promotion)
      .set({
        name: fields.name,
        kind: fields.kind,
        value: fields.value,
        minQuantity: fields.minQuantity,
        unitLimit: fields.unitLimit,
        payMinutes: fields.payMinutes,
        ...window,
      })
      .where(eq(promotion.id, promotionId))
      .returning()
    // Alargarla (también una relámpago) queda anotado: quién, cuándo, el fin de antes y el nuevo.
    if (window.endsAt > row.endsAt)
      await tx.insert(storeEvent).values({
        storeId,
        actorUserId: person.userId,
        action: "promotion.extended",
        subject: row.name,
        detail: {
          promotionId,
          flash: row.flash,
          from: row.endsAt.toISOString(),
          to: window.endsAt.toISOString(),
        },
      })
    const own = await tx
      .select()
      .from(promotionItem)
      .where(eq(promotionItem.promotionId, promotionId))
    if (patch.items) {
      await checkItems(tx, storeId, patch.items)
      const wanted = new Map(patch.items.map((i) => [i.productId, i]))
      const same = (a: ItemInput, b: (typeof own)[number]) =>
        a.optionIndex === b.optionIndex && sameText(a.optionValue ?? "", b.optionValue ?? "")
      const drop = own.filter((c) => !wanted.has(c.productId) || !same(wanted.get(c.productId)!, c))
      for (const c of drop)
        await tx
          .delete(promotionItem)
          .where(
            and(
              eq(promotionItem.promotionId, promotionId),
              eq(promotionItem.productId, c.productId),
            ),
          )
      const kept = new Set(own.filter((c) => !drop.includes(c)).map((c) => c.productId))
      await placeItems(
        tx,
        storeId,
        promotionId,
        patch.items.filter((i) => !kept.has(i.productId)),
        window,
        patch.moveProductIds ?? [],
      )
    } else if (patch.startsAt !== undefined || patch.endsAt !== undefined) {
      // Alargarla vuelve a mirar sus productos contra las demás: solo frena lo que se cruza por
      // alargar; lo que ya se cruzaba de antes se respeta hasta vencer.
      const ids = own.map((o) => o.productId)
      const now_ = await conflictsIn(tx, storeId, ids, window.startsAt, window.endsAt, promotionId)
      const was = new Set(
        (await conflictsIn(tx, storeId, ids, row.startsAt, row.endsAt, promotionId)).map(
          (c) => c.productId + c.promotionId,
        ),
      )
      const fresh = now_.filter((c) => !was.has(c.productId + c.promotionId))
      const moving = new Set(patch.moveProductIds ?? [])
      const blocked = fresh.filter((c) => !moving.has(c.productId))
      if (blocked.length) throw conflictError(blocked)
      for (const c of fresh)
        await tx
          .delete(promotionItem)
          .where(
            and(
              eq(promotionItem.promotionId, c.promotionId),
              eq(promotionItem.productId, c.productId),
            ),
          )
    }
    return updated!
  })
}

/**
 * Terminarla ahora: una que corre deja de valer en este momento (los pedidos hechos conservan su
 * precio); una programada que no empezó se quita, porque nadie la vio ni pidió con ella.
 */
export async function endPromotion(db: Db, person: Person, storeId: string, promotionId: string) {
  if (!z.uuid().safeParse(promotionId).success)
    throw new StoreError(404, "NOT_FOUND", "Esa promoción ya no está")
  return inStore(db, person, storeId, "settings", async (tx) => {
    await lockPromotions(tx, storeId)
    const [row] = await tx
      .select()
      .from(promotion)
      .where(and(eq(promotion.id, promotionId), eq(promotion.storeId, storeId)))
      .for("update")
    if (!row) throw new StoreError(404, "NOT_FOUND", "Esa promoción ya no está")
    const now = new Date()
    const state = promotionStateOf(row, now)
    if (state === "ended") return { id: row.id, removed: false }
    if (state === "scheduled") {
      // Quitarla borra en cascada sus publicaciones, anuncios y visitas: si ya salió algo a Meta se
      // termina (queda anotada y la vuelta de Meta pausa lo que gastaba) en vez de quitarse.
      const [post] = await tx
        .select({ id: promotionPost.id })
        .from(promotionPost)
        .where(eq(promotionPost.promotionId, promotionId))
        .limit(1)
      const [ad] = await tx
        .select({ id: promotionAd.id })
        .from(promotionAd)
        .where(eq(promotionAd.promotionId, promotionId))
        .limit(1)
      if (!post && !ad) {
        await tx.delete(promotion).where(eq(promotion.id, promotionId))
        return { id: row.id, removed: true }
      }
    }
    await tx.update(promotion).set({ endedAt: now }).where(eq(promotion.id, promotionId))
    return { id: row.id, removed: false }
  })
}

/**
 * Antes de guardar, por producto: a cuánto queda, lo que te queda por unidad (solo con
 * `costs.view`: Ventas no recibe costos) y en qué otra promoción ya está (D11). Avisa, no frena.
 */
export async function previewPromotion(
  db: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof promotionPreviewInput>,
) {
  return inStore(db, person, storeId, "settings", async (tx, role) => {
    const showCosts = can(role, "costs.view")
    const window = await windowIn(tx, storeId, input.startsAt, input.endsAt)
    const ids = input.items.map((i) => i.productId)
    const rows = await tx
      .select({
        productId: product.id,
        listPriceCents: product.listPriceCents,
        minPriceCents: product.minPriceCents,
        status: product.status,
        optionValues: productVariant.optionValues,
        priceCents: productVariant.priceCents,
      })
      .from(product)
      .leftJoin(
        productVariant,
        and(eq(productVariant.productId, product.id), isNull(productVariant.removedAt)),
      )
      .where(and(eq(product.storeId, storeId), inArray(product.id, ids)))
    const tiers = await tx
      .select()
      .from(productQuantityPrice)
      .where(inArray(productQuantityPrice.productId, ids))
    const tiersBy = Map.groupBy(tiers, (t) => t.productId)
    const rowsBy = Map.groupBy(rows, (r) => r.productId)
    // El costo es el último de la ficha o de una entrada (como en la ficha y en «Te quedó»), no solo
    // el escrito a mano: sin esto una tienda que solo carga entradas vería «sin costo».
    const costs = new Map<string, number | null>()
    if (showCosts) for (const id of new Set(ids)) costs.set(id, await lastEntryCost(tx, id))
    const conflicts = await conflictsIn(
      tx,
      storeId,
      ids,
      window.startsAt,
      window.endsAt,
      input.exceptPromotionId,
    )
    const draft = {
      id: "draft",
      name: "",
      kind: input.kind,
      value: input.value,
      minQuantity: input.minQuantity,
    }
    return {
      products: input.items.map((item) => {
        const own = (rowsBy.get(item.productId) ?? []).filter(
          (r) =>
            item.optionIndex === null ||
            sameText(r.optionValues?.[item.optionIndex] ?? "", item.optionValue ?? ""),
        )
        const priced = own.map((r) => {
          const variant: PricedVariant = {
            listUnitCents: r.priceCents ?? r.listPriceCents,
            minPriceCents: r.minPriceCents,
            percentOff: null,
            promotion: draft,
            quantityPrices: (tiersBy.get(r.productId) ?? []).map((t) => ({
              minQuantity: t.minQuantity,
              unitPriceCents: t.unitPriceCents,
            })),
            clearance: r.status === "clearance",
          }
          return {
            listCents: variant.listUnitCents,
            priceCents: autoUnit(variant, input.minQuantity).cents,
            minPriceCents: r.minPriceCents,
            costCents: costs.get(r.productId) ?? null,
          }
        })
        // Con variantes de distinto precio, pesa la que deja menos (sin costo, la más barata).
        const worst = priced.reduce<(typeof priced)[number] | null>((w, p) => {
          if (!w) return p
          const left = (x: typeof p) => x.priceCents - (x.costCents ?? 0)
          return left(p) < left(w) ? p : w
        }, null)
        return {
          productId: item.productId,
          listCents: worst?.listCents ?? null,
          priceCents: worst?.priceCents ?? null,
          varies: new Set(priced.map((p) => p.priceCents)).size > 1,
          conflict: conflicts.find((c) => c.productId === item.productId) ?? null,
          ...(showCosts && worst
            ? {
                costCents: worst.costCents,
                minPriceCents: worst.minPriceCents,
                /** Lo que queda por unidad; null si falta el costo (nunca se inventa). */
                leftCents: worst.costCents === null ? null : worst.priceCents - worst.costCents,
                /** Cuánto queda bajo el mínimo del producto, si queda. */
                belowMinCents:
                  worst.minPriceCents !== null && worst.priceCents < worst.minPriceCents
                    ? worst.minPriceCents - worst.priceCents
                    : null,
              }
            : {}),
        }
      }),
    }
  })
}
