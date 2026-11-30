import {
  type Db,
  product,
  promotion,
  promotionAd,
  promotionItem,
  promotionPost,
  promotionVisit,
} from "@gestoria/db"
import { asc, eq, sql } from "drizzle-orm"
import { DEMO_MARK } from "./promotion-meta.js"

/**
 * La publicación y el anuncio de ejemplo de Calzados Rosa (lienzo «Crear productos y promociones»,
 * tablero 07): una promoción publicada en Facebook e Instagram con sus números, y un anuncio ya
 * terminado con su balance. Todo queda marcado como demo (`created_by = 'demo'`): la pantalla lo
 * dice y nada de esto se lee ni se manda a Meta de verdad (sin `external_id`, sin `ad_id`). Lo
 * que cuenta gestorIA (entraron, compraron, vendió) sale de las visitas y de pedidos pagados de la
 * misma demo. Solo para desarrollo y demostraciones; se agrega una vez.
 */

const DAY = 86_400_000

export async function seedDemoPromotionMeta(tx: Db, storeId: string): Promise<void> {
  const [done] = await tx
    .select({ id: promotionPost.id })
    .from(promotionPost)
    .where(eq(promotionPost.storeId, storeId))
    .limit(1)
  if (done) return
  const now = Date.now()
  // La de «Cyber zapatillas» si la demo ya la tiene; si no, la deja armada con la zapatilla.
  let [promo] = await tx
    .select()
    .from(promotion)
    .where(eq(promotion.storeId, storeId))
    .orderBy(sql`(${promotion.name} = 'Cyber zapatillas') desc`, asc(promotion.startsAt))
    .limit(1)
  if (!promo) {
    const [first] = await tx
      .select({ id: product.id })
      .from(product)
      .where(eq(product.storeId, storeId))
      .orderBy(sql`(${product.name} = 'Zapatilla urbana') desc`, asc(product.name))
      .limit(1)
    if (!first) return
    ;[promo] = await tx
      .insert(promotion)
      .values({
        storeId,
        name: "Cyber zapatillas",
        kind: "percent",
        value: 20,
        startsAt: new Date(now - 5 * DAY),
        endsAt: new Date(now + 2 * DAY),
        createdBy: DEMO_MARK,
      })
      .returning()
    await tx.insert(promotionItem).values({ storeId, promotionId: promo!.id, productId: first.id })
  }
  const promotionId = promo!.id
  const text =
    "⚡ Cyber zapatillas en Calzados Rosa\nZapatilla urbana a S/ 103.20 (antes S/ 129).\nTallas 35 a 42. Llega mañana en Lima."
  const posts = await tx
    .insert(promotionPost)
    .values([
      {
        storeId,
        promotionId,
        network: "facebook" as const,
        state: "published" as const,
        text,
        publishedAt: new Date(now - 4 * DAY),
        insights: { views: 1120, reactions: 48 },
        insightsAt: new Date(now - 3_600_000),
        createdBy: DEMO_MARK,
      },
      {
        storeId,
        promotionId,
        network: "instagram" as const,
        state: "published" as const,
        text,
        publishedAt: new Date(now - 4 * DAY),
        insights: { views: 720, reactions: 63 },
        insightsAt: new Date(now - 3_600_000),
        createdBy: DEMO_MARK,
      },
    ])
    .returning()
  const facebook = posts.find((p) => p.network === "facebook")!

  // Las entradas de la vitrina por día y origen (sin ningún dato de personas).
  const visits = [
    [4, "facebook", 38],
    [3, "facebook", 61],
    [2, "facebook", 52],
    [4, "instagram", 14],
    [3, "instagram", 27],
    [2, "instagram", 22],
    [3, "other", 9],
  ] as const
  await tx.insert(promotionVisit).values(
    visits.map(([ago, source, count]) => ({
      storeId,
      promotionId,
      day: new Date(now - ago * DAY).toISOString().slice(0, 10),
      source,
      visits: count,
    })),
  )

  // Los últimos pedidos pagados de la demo llegaron por la publicación de Facebook.
  const paid = (await tx.execute<{ id: string; created_at: Date }>(sql`
    select o.id, o.created_at from sale_order o join order_balance b on b.order_id = o.id
    where o.store_id = ${storeId} and o.test = false and b.paid
    order by o.created_at desc limit 3`)) as unknown as { id: string; created_at: Date }[]
  for (const order of paid)
    await tx.execute(
      sql`update sale_order set promotion_post_id = ${facebook.id} where id = ${order.id}`,
    )
  const first = paid.at(-1)
    ? new Date(paid.at(-1)!.created_at).getTime() - 3_600_000
    : now - 3 * DAY

  // El anuncio ya terminó: se ve su balance con el gasto de Meta (de ejemplo, en soles).
  await tx.insert(promotionAd).values({
    storeId,
    promotionId,
    postId: facebook.id,
    adAccountId: "act_demo",
    objective: "traffic",
    budgetCents: 6000,
    currency: "PEN",
    startsAt: new Date(Math.min(first, now - 2 * 3_600_000)),
    endsAt: new Date(now - 3_600_000),
    audience: { place: { country: "PE" }, ageMin: 18, ageMax: 45, gender: "all" },
    state: "ended",
    spendCents: 5840,
    spendCurrency: "PEN",
    impressions: 12_400,
    clicks: 310,
    readAt: new Date(now - 3_600_000),
    createdBy: DEMO_MARK,
  })
}
