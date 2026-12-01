import { type Db, promotionAd, promotionPost, promotionVisit, store } from "@gestoria/db"
import { asc, desc, eq, sql } from "drizzle-orm"
import type { Person } from "./account.js"
import { fractionDigits } from "./money.js"
import { can } from "./permissions.js"
import { lastMoment, OPEN_AD_STATES } from "./promotion-ads.js"
import {
  DEMO_MARK,
  draftText,
  featuresIn,
  isOver,
  type MetaDeps,
  promotionOf,
  promotionPhotos,
} from "./promotion-meta.js"
import { inStore } from "./stores.js"

/**
 * Lo que la pantalla de la promoción necesita de Meta, en una sola lectura: si está encendido según
 * los permisos de la conexión, el borrador (que sirve siempre, sin Meta), las publicaciones, el
 * anuncio y el balance. Cada número dice de dónde sale: «De Meta» (con su fecha, aproximado) o «De
 * gestorIA» (exacto, de los pedidos). Todo en céntimos enteros y calculado aquí.
 *
 * El balance solo lo ve quien tiene `reports.view`, y «Te quedó» además `costs.view`.
 */
type Rows<T> = T[]

/**
 * Lo vendido y pagado de unos pedidos que llegaron por una publicación o un anuncio, pero solo de
 * esta promoción: las líneas que llevan su `promotion_id`, de pedidos hechos dentro de sus fechas.
 * Un carrito con `?p=` que además lleva otras cosas no suma lo demás. Lo devuelto en parte resta en
 * proporción de las líneas del pedido, como en el reporte de promociones.
 */
async function soldBy(
  tx: Db,
  storeId: string,
  promo: { id: string; startsAt: Date; endsAt: Date; endedAt: Date | null },
  condition: ReturnType<typeof sql>,
) {
  const until = lastMoment(promo)
  const [row] = (await tx.execute<{
    orders: string
    sold: string
    cost: string
    without_cost: string
  }>(sql`
    with attributed as (
      select o.id, l.quantity, l.unit_cost_cents, l.cost_captured,
        (l.unit_cents::bigint * l.quantity) as line_cents, b.refunded_cents,
        (select coalesce(sum(a.unit_cents::bigint * a.quantity), 0) from sale_order_line a
          where a.order_id = o.id and a.store_id = o.store_id) as all_cents
      from sale_order_line l
      join sale_order o on o.id = l.order_id and o.store_id = l.store_id
      join order_balance b on b.order_id = o.id
      where o.store_id = ${storeId} and o.test = false and b.paid
        and l.promotion_id = ${promo.id}::uuid
        and o.created_at >= ${promo.startsAt.toISOString()}::timestamptz
        and o.created_at <= ${until.toISOString()}::timestamptz
        and (${condition})
    )
    select
      count(distinct id) as orders,
      coalesce(sum(line_cents - case when all_cents > 0
        then least(line_cents, round(refunded_cents::numeric * line_cents / all_cents)) else 0 end), 0) as sold,
      coalesce(sum(case when cost_captured and unit_cost_cents is not null
        then unit_cost_cents::bigint * quantity else 0 end), 0) as cost,
      coalesce(sum(case when cost_captured and unit_cost_cents is not null then 0 else quantity end), 0) as without_cost
    from attributed
  `)) as Rows<{ orders: string; sold: string; cost: string; without_cost: string }>
  return {
    orders: Number(row?.orders ?? 0),
    soldCents: Number(row?.sold ?? 0),
    costCents: Number(row?.cost ?? 0),
    withoutCost: Number(row?.without_cost ?? 0),
  }
}

const idsSql = (ids: string[]) =>
  sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  )

export async function promotionMetaView(
  db: Db,
  person: Person,
  storeId: string,
  promotionId: string,
  deps: MetaDeps,
) {
  return inStore(db, person, storeId, "settings", async (tx, role) => {
    const now = deps.now?.() ?? new Date()
    const promo = await promotionOf(tx, storeId, promotionId)
    const { features } = await featuresIn(tx, storeId)
    const [shop] = await tx
      .select({ currency: store.currency })
      .from(store)
      .where(eq(store.id, storeId))
    const currency = shop?.currency ?? "PEN"
    const posts = await tx
      .select()
      .from(promotionPost)
      .where(eq(promotionPost.promotionId, promotionId))
      .orderBy(asc(promotionPost.createdAt))
    const [ad] = await tx
      .select()
      .from(promotionAd)
      .where(eq(promotionAd.promotionId, promotionId))
      .orderBy(desc(promotionAd.createdAt))
      .limit(1)
    const draft = await draftText(tx, storeId, promotionId)
    const photos = await promotionPhotos(tx, deps, storeId, promotionId)
    const base = {
      promotion: {
        id: promo.id,
        name: promo.name,
        endsAt: lastMoment(promo),
        over: isOver(promo, now),
      },
      currency,
      availability: {
        ...features,
        // Lo que falta dar en Meta, dicho para la pantalla.
        missing: [
          ...(features.facebookPublish ? [] : ["publicar en tu página"]),
          ...(features.instagramPublish ? [] : ["publicar en tu Instagram"]),
          ...(features.ads ? [] : ["usar tu cuenta de anuncios"]),
        ],
      },
      draft: { text: draft.text, link: draft.link, photos },
      posts: posts.map((p) => ({
        ...p,
        demo: p.createdBy === DEMO_MARK,
        stats: null as null | Record<string, number>,
      })),
      ad: ad ? { ...ad, demo: ad.createdBy === DEMO_MARK } : null,
      canAdvertise: features.ads && !isOver(promo, now),
      openAd: ad ? OPEN_AD_STATES.includes(ad.state) : false,
      balance: null as null | Record<string, unknown>,
    }
    if (!can(role, "reports.view")) return base

    // Lo de gestorIA: sale de los pedidos pagados y de las entradas que contó la vitrina.
    const postIds = posts.map((p) => p.id)
    const visits = await tx
      .select({
        source: promotionVisit.source,
        visits: sql<number>`coalesce(sum(${promotionVisit.visits}), 0)::int`,
      })
      .from(promotionVisit)
      .where(eq(promotionVisit.promotionId, promotionId))
      .groupBy(promotionVisit.source)
    const entered = new Map(visits.map((v) => [v.source, v.visits]))
    const sharedNetworks = new Set(
      [...Map.groupBy(posts, (p) => p.network)].filter(([, own]) => own.length > 1).map(([n]) => n),
    )
    const perPost = new Map<string, { orders: number; soldCents: number; wrote: number }>()
    if (postIds.length) {
      const sold = (await tx.execute<{ post_id: string; orders: string; sold: string }>(sql`
        select o.promotion_post_id as post_id, count(distinct o.id) as orders,
          coalesce(sum(l.unit_cents::bigint * l.quantity - case when x.all_cents > 0
            then least(l.unit_cents::bigint * l.quantity,
              round(b.refunded_cents::numeric * l.unit_cents * l.quantity / x.all_cents)) else 0 end), 0) as sold
        from sale_order o
        join order_balance b on b.order_id = o.id
        join sale_order_line l on l.order_id = o.id and l.store_id = o.store_id
        cross join lateral (select coalesce(sum(a.unit_cents::bigint * a.quantity), 0) as all_cents
          from sale_order_line a where a.order_id = o.id and a.store_id = o.store_id) x
        where o.store_id = ${storeId} and o.test = false and b.paid
          and l.promotion_id = ${promotionId}::uuid
          and o.created_at >= ${promo.startsAt.toISOString()}::timestamptz
          and o.created_at <= ${lastMoment(promo).toISOString()}::timestamptz
          and o.promotion_post_id in (${idsSql(postIds)})
        group by o.promotion_post_id`)) as Rows<{ post_id: string; orders: string; sold: string }>
      const chats = (await tx.execute<{ post_id: string; chats: string }>(sql`
        select c.promotion_post_id as post_id, count(distinct c.conversation_id) as chats
        from storefront_cart c
        where c.store_id = ${storeId} and c.conversation_id is not null
          and c.promotion_post_id in (${idsSql(postIds)})
        group by c.promotion_post_id`)) as Rows<{ post_id: string; chats: string }>
      for (const id of postIds) {
        const s = sold.find((r) => r.post_id === id)
        perPost.set(id, {
          orders: Number(s?.orders ?? 0),
          soldCents: Number(s?.sold ?? 0),
          wrote: Number(chats.find((r) => r.post_id === id)?.chats ?? 0),
        })
      }
    }
    const adChats = ad?.adId
      ? Number(
          (
            (await tx.execute<{ n: string }>(sql`
              select count(*) as n from conversation
              where store_id = ${storeId} and ad_source_id = ${ad.adId}`)) as Rows<{ n: string }>
          )[0]?.n ?? 0,
        )
      : 0
    const postOrAd = [
      postIds.length ? sql`o.promotion_post_id in (${idsSql(postIds)})` : sql`false`,
      ad?.adId
        ? sql`o.conversation_id in (select id from conversation where store_id = ${storeId} and ad_source_id = ${ad.adId})`
        : sql`false`,
    ]
    const total = await soldBy(tx, storeId, promo, sql`${postOrAd[0]} or ${postOrAd[1]}`)
    const viewed = posts.reduce<number | null>(
      (sum, p) => (p.insights?.views === undefined ? sum : (sum ?? 0) + p.insights.views),
      null,
    )
    const wroteByLink = [...perPost.values()].reduce((sum, p) => sum + p.wrote, 0)
    const adBalance = await (async () => {
      if (!ad) return null
      const sold = await soldBy(
        tx,
        storeId,
        promo,
        sql`${
          ad.adId
            ? sql`o.conversation_id in (select id from conversation where store_id = ${storeId} and ad_source_id = ${ad.adId})`
            : sql`false`
        } or (${
          ad.postId
            ? sql`o.promotion_post_id = ${ad.postId}::uuid and o.created_at >= ${ad.startsAt.toISOString()}::timestamptz and o.created_at < ${ad.endsAt.toISOString()}::timestamptz`
            : sql`false`
        })`,
      )
      // El gasto cuenta en lo que te quedó solo si viene en la moneda de la tienda.
      const sameCurrency = ad.spendCurrency === currency && ad.spendCents !== null
      const spend = sameCurrency ? ad.spendCents! : null
      return {
        spendCents: ad.spendCents,
        spendCurrency: ad.spendCurrency,
        impressions: ad.impressions,
        clicks: ad.clicks,
        readAt: ad.readAt,
        wrote: adChats,
        bought: sold.orders,
        soldCents: sold.soldCents,
        // «Vendiste S/ X por cada S/ 1 de anuncio»: solo si el gasto viene en la moneda de la tienda.
        perUnitCents:
          spend && spend > 0
            ? Math.round((sold.soldCents * 10 ** fractionDigits(currency)) / spend)
            : null,
        left:
          can(role, "costs.view") && spend !== null
            ? {
                costCents: sold.costCents,
                withoutCost: sold.withoutCost,
                leftCents: sold.soldCents - sold.costCents - spend,
              }
            : null,
      }
    })()
    return {
      ...base,
      posts: posts.map((p) => ({
        ...p,
        demo: p.createdBy === DEMO_MARK,
        stats: {
          // Las entradas se cuentan por red, no por publicación: con dos de la misma red no se
          // reparten (cada una mostraría el total de la red) y se dicen por red.
          entered: sharedNetworks.has(p.network) ? null : (entered.get(p.network) ?? 0),
          enteredByNetwork: sharedNetworks.has(p.network) ? (entered.get(p.network) ?? 0) : null,
          wrote: perPost.get(p.id)?.wrote ?? 0,
          bought: perPost.get(p.id)?.orders ?? 0,
          soldCents: perPost.get(p.id)?.soldCents ?? 0,
        },
      })),
      balance: {
        viewed,
        entered: [...entered.values()].reduce((a, b) => a + b, 0),
        enteredBySource: Object.fromEntries(entered),
        wrote: wroteByLink + adChats,
        bought: total.orders,
        soldCents: total.soldCents,
        ad: adBalance,
      },
    }
  })
}
