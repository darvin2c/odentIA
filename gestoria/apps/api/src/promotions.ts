import { type Db, product, promotion, promotionItem } from "@gestoria/db"
import { and, desc, eq, inArray, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { inStore, StoreError } from "./stores.js"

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

export async function storePromotions(db: Db, person: Person, storeId: string) {
  return inStore(db, person, storeId, "catalog.view", async (tx) => {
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
        optionIndex: promotionItem.optionIndex,
        optionValue: promotionItem.optionValue,
      })
      .from(promotionItem)
      .innerJoin(product, eq(product.id, promotionItem.productId))
      .where(eq(promotionItem.storeId, storeId))
    const groups = Map.groupBy(items, (i) => i.promotionId)
    return rows.map((row) => ({ ...row, items: groups.get(row.id) ?? [] }))
  })
}

export async function createPromotion(
  db: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof promotionInput>,
) {
  return inStore(db, person, storeId, "settings", async (tx) => {
    const { items, ...values } = input
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"promociones:" + storeId}))`)
    // Las fechas sin offset son horas de la tienda, incluso cuando la dueña viaja.
    const instant = (date: string) =>
      /(?:Z|[+-]\d{2}:\d{2})$/.test(date)
        ? sql`${date}::timestamptz`
        : sql`(${date}::timestamp at time zone time_zone)`
    const [window] = await tx.execute<{ start: string; end: string }>(sql`
      select ${instant(input.startsAt)}::text as start, ${instant(input.endsAt)}::text as "end"
      from store where id=${storeId}`)
    const startsAt = new Date(window!.start)
    const endsAt = new Date(window!.end)
    if (endsAt <= startsAt)
      throw new StoreError(400, "VALIDATION_ERROR", "El fin debe ser posterior al inicio")
    const ids = items.map((i) => i.productId)
    const products = await tx
      .select({ id: product.id, options: product.options })
      .from(product)
      .where(and(eq(product.storeId, storeId), inArray(product.id, ids)))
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
    const conflicts = await tx
      .select({ name: promotion.name, productId: promotionItem.productId })
      .from(promotionItem)
      .innerJoin(promotion, eq(promotion.id, promotionItem.promotionId))
      .where(
        and(
          inArray(promotionItem.productId, ids),
          sql`${promotion.startsAt} < ${endsAt.toISOString()}::timestamptz and least(${promotion.endsAt},${promotion.endedAt}) > greatest(${promotion.startsAt},${startsAt.toISOString()}::timestamptz)`,
        ),
      )
    if (conflicts.length)
      throw new StoreError(
        409,
        "PROMOTION_CONFLICT",
        `Un producto ya está en «${conflicts[0]!.name}» durante esas fechas`,
        Object.fromEntries(conflicts.map((c) => [c.productId, c.name])),
      )
    const [row] = await tx
      .insert(promotion)
      .values({
        ...values,
        storeId,
        createdBy: person.userId,
        startsAt,
        endsAt,
      })
      .returning()
    await tx
      .insert(promotionItem)
      .values(items.map((item) => ({ ...item, storeId, promotionId: row!.id })))
    return row!
  })
}
