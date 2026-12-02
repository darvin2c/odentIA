import {
  type ArgosAction,
  type ArgosActionMode,
  type ArgosBriefState,
  type ArgosOffer,
  argosActionSetting,
  argosBrief,
  argosSettings,
  type CustomerFactSource,
  conversationMessage,
  customer,
  type Db,
  product,
  productLink,
  promotion as storePromotion,
  promotionItem,
  store,
  storeAgent,
} from "@gestoria/db"
import { and, eq, gte, inArray, isNull, sql } from "drizzle-orm"
import { ARGOS_ACTOR } from "../agent.js"
import { agentStopIn } from "../contract.js"
import { profilesIn } from "../customer-groups.js"
import { lastConsentIn, measureCatalogIn, type ProfileChannel } from "../customer-profile.js"
import { variantPrices } from "../orders.js"
import { autoUnitCents, floorUnitCents } from "../pricing.js"
import { addDays, dayIn, startOfDay, storeClockIn } from "../time.js"
import {
  allAutonomous,
  briefKey,
  type CampaignCustomer,
  type CampaignHistory,
  type CampaignProduct,
  type CampaignPurchase,
  type CampaignRules,
  DEFAULT_RULES,
  type HeldBrief,
  MATCH_FROM_DAYS,
  mondayOf,
  offeredOf,
  type PlanInput,
  planCampaigns,
  REOFFER_DAYS,
  type RecentOffers,
} from "./campaigns.js"
import { paidAfterBriefSql } from "./campaigns-money.js"
import { BOUGHT_STATES } from "./sofi.js"

/**
 * La vuelta de las campañas de Argos en una tienda (`runArgos` de `argos.ts`, con las reglas de la
 * tienda, `agente:argos`): carga lo que el plan necesita, arma el plan de hoy (`planCampaigns`,
 * cuentas fijas), guarda cada encargo (planeado, o esperando el permiso) y, dentro
 * del horario de la tienda, escribe el primer mensaje de los que salen: el texto fijo de la campaña
 * como de Sofi, sin enviarse (no hay canal todavía: `delivery = 'unsent'`, plantilla pasadas
 * 24 horas), y el encargo queda «escrito» y «en cola». Nada dice «enviado». Cierra lo que venció,
 * lo de quien pidió la baja y lo de quien ya pagó un pedido en esa conversación; descarta lo que dejó
 * de cumplir antes de escribirse y, con Sofi apagada, todo lo que no se escribió.
 *
 * Lo que decide una persona (el sí, quitar a una clienta) lo guarda la API (`argos-view.ts`) y la
 * base lo permite solo así (`0070_reglas_argos_hace_el_marketing.sql` con su disparador).
 * La vuelta y una persona pueden tocar el mismo encargo a la vez: cada cambio de estado de la vuelta
 * lleva `where state = <el que leyó>` y, si cambió, lo deja como lo dejó la persona.
 *
 * Al enviar de verdad, la Bandeja debe revisar de nuevo las 24 horas desde el último
 * mensaje de la clienta con la hora de envío.
 */

const DAY_MS = 86_400_000

const uuids = (ids: string[]) =>
  sql.join(
    ids.map((id) => sql`${id}::uuid`),
    sql`, `,
  )
const bought = () =>
  sql.join(
    BOUGHT_STATES.map((s) => sql`${s}`),
    sql`, `,
  )
const fold = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim()

/* ---------------------------------------------------------------- las reglas */

export interface ArgosSettingsRow {
  weekCap: number
  monthCap: number
  fromHour: number
  untilHour: number
  days: number[]
  /** Si la tienda ya guardó sus reglas (si no, las de siempre). */
  saved: boolean
}

/** Las reglas de Argos de la tienda, o las de siempre si nadie las cambió. */
export async function argosSettingsIn(tx: Db, storeId: string): Promise<ArgosSettingsRow> {
  const [row] = await tx
    .select({
      weekCap: argosSettings.weekCap,
      monthCap: argosSettings.monthCap,
      fromHour: argosSettings.fromHour,
      untilHour: argosSettings.untilHour,
      days: argosSettings.days,
    })
    .from(argosSettings)
    .where(eq(argosSettings.storeId, storeId))
  if (!row) return { ...DEFAULT_RULES, saved: false }
  return {
    weekCap: row.weekCap,
    monthCap: row.monthCap,
    fromHour: row.fromHour,
    untilHour: row.untilHour,
    days: [...row.days].sort(),
    saved: true,
  }
}

/** Cómo sale cada campaña: sola si nadie la cambió. */
export async function actionModesIn(
  tx: Db,
  storeId: string,
): Promise<Record<ArgosAction, ArgosActionMode>> {
  const modes = allAutonomous()
  for (const row of await tx
    .select({ action: argosActionSetting.action, mode: argosActionSetting.mode })
    .from(argosActionSetting)
    .where(eq(argosActionSetting.storeId, storeId)))
    modes[row.action] = row.mode
  return modes
}

/* ------------------------------------------------------------- las clientas */

interface Shop {
  name: string
  currency: string
}

async function shopIn(tx: Db, storeId: string): Promise<Shop> {
  const [row] = await tx
    .select({
      name: store.name,
      publicName: store.publicName,
      currency: store.currency,
    })
    .from(store)
    .where(eq(store.id, storeId))
  return {
    name: row?.publicName ?? row?.name ?? "la tienda",
    currency: row?.currency ?? "PEN",
  }
}

/**
 * Las conversaciones de verdad de cada familia donde quien escribe es ella: las enlazadas a sus
 * fichas por un pedido, por su permiso (`customer_consent`) o por un dato suyo
 * (`customer_fact.message_id`), si todo lo enlazado a ese chat es de la familia. Así se ve también
 * el reclamo abierto en un chat suyo sin pedido. Un chat sin nada de eso no se le une: nunca por el
 * teléfono (ADR 0223).
 */
async function ownConversationsByRoot(tx: Db, storeId: string) {
  const rows = await tx.execute<{
    root: string
    id: string
    channel: string
    handler: string
    last_customer_at: Date | string | null
  }>(sql`
    with linked as (
      select o.conversation_id as id, o.customer_id from sale_order o
      where o.store_id = ${storeId} and o.conversation_id is not null and o.customer_id is not null
      union all
      select k.conversation_id, k.customer_id from customer_consent k
      where k.store_id = ${storeId} and k.conversation_id is not null and k.customer_id is not null
      union all
      select m.conversation_id, f.customer_id from customer_fact f
      join conversation_message m on m.id = f.message_id
      where f.store_id = ${storeId}
    )
    select (array_agg(coalesce(c.merged_into, c.id)))[1] as root, v.id, v.channel, v.handler,
      v.last_customer_at
    from linked l
    join customer c on c.id = l.customer_id
    join conversation v on v.id = l.id
    where v.store_id = ${storeId} and v.channel not in ('test', 'web')
    group by v.id, v.channel, v.handler, v.last_customer_at
    having count(distinct coalesce(c.merged_into, c.id)) = 1`)
  return Map.groupBy(
    [...rows].map((r) => ({
      root: r.root,
      id: r.id,
      channel: r.channel as ProfileChannel,
      handler: r.handler,
      lastCustomerAt: r.last_customer_at ? new Date(r.last_customer_at) : null,
    })),
    (r) => r.root,
  )
}

/** El cumpleaños de hoy de cada familia: el último de la tienda o, si no hay, el último. */
async function birthdaysIn(tx: Db, storeId: string) {
  const rows = await tx.execute<{ root: string; value: string; source: CustomerFactSource }>(sql`
    select distinct on (coalesce(c.merged_into, c.id)) coalesce(c.merged_into, c.id) as root,
      f.value, f.source
    from customer_fact f join customer c on c.id = f.customer_id
    where f.store_id = ${storeId} and f.key = 'birthday'
    order by coalesce(c.merged_into, c.id), (f.source = 'store') desc, f.created_at desc, f.id desc`)
  return new Map([...rows].map((r) => [r.root, { raw: r.value, source: r.source }]))
}

/** Sus compras con lo que llevó y cuándo se entregó, por familia, la más reciente primero. */
async function purchasesByRoot(
  tx: Db,
  storeId: string,
  timeZone: string,
  measureAt: Map<string, number>,
) {
  const orders = await tx.execute<{
    root: string
    id: string
    created_at: Date | string
    delivered_at: Date | string | null
  }>(sql`
    select coalesce(c.merged_into, c.id) as root, o.id, o.created_at,
      (select max(e.created_at) from order_event e
        where e.order_id = o.id and e.action = 'delivered') as delivered_at
    from sale_order o join customer c on c.id = o.customer_id
    where o.store_id = ${storeId} and o.test = false and o.exchange_of_id is null
      and o.state in (${bought()})
    order by o.created_at desc`)
  const lines = await tx.execute<{
    order_id: string
    product_id: string
    variant_id: string
    product_name: string
    option_values: string[]
    category: string | null
    options: { name: string }[]
  }>(sql`
    select l.order_id, l.product_id, l.variant_id, l.product_name, v.option_values,
      p.category, p.options
    from sale_order_line l
    join sale_order o on o.id = l.order_id
    join product_variant v on v.id = l.variant_id
    join product p on p.id = l.product_id
    where o.store_id = ${storeId} and o.test = false and o.exchange_of_id is null
      and o.state in (${bought()}) and l.gift = false
    order by l.order_id, l.position`)
  const linesBy = Map.groupBy([...lines], (l) => l.order_id)
  const out = new Map<string, CampaignPurchase[]>()
  for (const o of orders) {
    const list = out.get(o.root) ?? []
    list.push({
      orderId: o.id,
      day: dayIn(timeZone, new Date(o.created_at)),
      deliveredAt: o.delivered_at ? new Date(o.delivered_at) : null,
      items: (linesBy.get(o.id) ?? []).map((l) => {
        const m = measureAt.get(l.product_id)
        const colorAt = (l.options ?? []).findIndex((opt) => fold(opt.name) === "color")
        return {
          productId: l.product_id,
          variantId: l.variant_id,
          productName: l.product_name,
          category: l.category,
          measure: m === undefined ? null : (l.option_values[m] ?? null),
          color: colorAt >= 0 ? (l.option_values[colorAt] ?? null) : null,
        }
      }),
    })
    out.set(o.root, list)
  }
  return out
}

/** Su carrito sin pagar de las últimas 24 horas: un pedido por pagar que armó Sofi, con precio vigente. */
async function cartsByRoot(tx: Db, storeId: string, now: Date) {
  const rows = await tx.execute<{
    root: string
    id: string
    code: string
    created_at: Date | string
    price_expires_at: Date | string | null
    total_cents: number
    items: string | null
  }>(sql`
    select distinct on (coalesce(c.merged_into, c.id)) coalesce(c.merged_into, c.id) as root,
      o.id, o.code, o.created_at, o.price_expires_at, o.total_cents,
      (select string_agg(l.product_name || case when l.variant_name = 'Única' then ''
          else ' · ' || l.variant_name end, ', ' order by l.position)
        from sale_order_line l where l.order_id = o.id and l.gift = false) as items
    from sale_order o join customer c on c.id = o.customer_id
    where o.store_id = ${storeId} and o.state = 'to_pay' and o.test = false
      and o.exchange_of_id is null and o.created_by = 'agente:sofi'
      and o.created_at > ${new Date(now.getTime() - DAY_MS).toISOString()}
      and (o.price_expires_at is null or o.price_expires_at > ${now.toISOString()})
    order by coalesce(c.merged_into, c.id), o.created_at desc`)
  return new Map(
    [...rows].map((r) => [
      r.root,
      {
        orderId: r.id,
        number: r.code,
        createdAt: new Date(r.created_at),
        priceExpiresAt: r.price_expires_at ? new Date(r.price_expires_at) : null,
        totalCents: Number(r.total_cents),
        items: r.items ?? "tu pedido",
      },
    ]),
  )
}

/**
 * Las familias cuyo último pedido se entregó con una forma de entrega que deja ceder su envío entero
 * del margen: activa y con rebaja máxima de al menos lo que costó ese envío (`pricing.ts`).
 */
async function freeDeliveryOkIn(tx: Db, storeId: string): Promise<Set<string>> {
  const rows = await tx.execute<{ root: string; ok: boolean }>(sql`
    select distinct on (coalesce(c.merged_into, c.id)) coalesce(c.merged_into, c.id) as root,
      (d.id is not null and d.is_active and o.delivery_list_cents > 0
        and d.max_discount_cents is not null
        and d.max_discount_cents >= o.delivery_list_cents) as ok
    from sale_order o
    join customer c on c.id = o.customer_id
    left join store_delivery_method d on d.id = o.delivery_method_id and d.store_id = o.store_id
    where o.store_id = ${storeId} and o.test = false and o.exchange_of_id is null
      and o.state in (${bought()})
    order by coalesce(c.merged_into, c.id), o.created_at desc`)
  return new Set([...rows].filter((r) => r.ok).map((r) => r.root))
}

/** Las familias con un pedido en camino. */
async function onTheWayIn(tx: Db, storeId: string): Promise<Set<string>> {
  const rows = await tx.execute<{ root: string }>(sql`
    select distinct coalesce(c.merged_into, c.id) as root
    from sale_order o join customer c on c.id = o.customer_id
    where o.store_id = ${storeId} and o.test = false and o.state = 'on_the_way'`)
  return new Set([...rows].map((r) => r.root))
}

/* --------------------------------------------------------------- el catálogo */

async function productsIn(
  tx: Db,
  storeId: string,
  today: string,
  measureAt: Map<string, number>,
  timeZone: string,
): Promise<CampaignProduct[]> {
  const rows = await tx
    .select({
      id: product.id,
      name: product.name,
      category: product.category,
      createdAt: product.createdAt,
      lastsDays: product.lastsDays,
    })
    .from(product)
    .where(eq(product.storeId, storeId))
  if (rows.length === 0) return []
  // Argos no ofrece relámpago (D20): ni hoy ni mañana cuenta una relámpago en lo que cotiza.
  const prices = await variantPrices(tx, storeId, today, undefined, undefined, {
    excludeFlash: true,
  })
  const variantsBy = Map.groupBy(prices, (v) => v.productId)
  // Mañana, con sus promociones: el precio del adelanto VIP (desde las 0:00 de la tienda).
  const tomorrow = new Map(
    (
      await variantPrices(tx, storeId, addDays(today, 1), undefined, undefined, {
        now: startOfDay(timeZone, addDays(today, 1)),
        excludeFlash: true,
      })
    ).map((v) => [
      v.id,
      autoUnitCents(v.pricing, 1),
    ]),
  )
  const links = await tx
    .select({ a: productLink.productA, b: productLink.productB })
    .from(productLink)
    .where(and(eq(productLink.storeId, storeId), eq(productLink.kind, "matches")))
  const matches = new Map<string, string[]>()
  for (const { a, b } of links) {
    matches.set(a, [...(matches.get(a) ?? []), b])
    matches.set(b, [...(matches.get(b) ?? []), a])
  }
  // Las promociones que siguen o empiezan: las de liquidación y la de mañana.
  const promotions = (
    await tx
      .select({
        id: storePromotion.id,
        productId: promotionItem.productId,
        name: storePromotion.name,
        kind: storePromotion.kind,
        value: storePromotion.value,
        startsAt: storePromotion.startsAt,
        endsAt: sql<Date>`least(${storePromotion.endsAt}, ${storePromotion.endedAt})`,
      })
      .from(promotionItem)
      .innerJoin(storePromotion, eq(storePromotion.id, promotionItem.promotionId))
      .where(
        and(
          eq(storePromotion.storeId, storeId),
          eq(storePromotion.flash, false),
          sql`least(${storePromotion.endsAt}, ${storePromotion.endedAt}) > ${startOfDay(timeZone, today).toISOString()}::timestamptz`,
        ),
      )
  ).map((p) => ({
    id: p.id,
    productId: p.productId,
    name: p.name,
    // Argos cuenta en días de la tienda; un precio fijo no es un porcentaje: 0 no ofrece rebaja.
    percentOff: p.kind === "percent" ? p.value : 0,
    startsOn: dayIn(timeZone, p.startsAt),
    endsOn: dayIn(timeZone, new Date(new Date(p.endsAt).getTime() - 1)),
  }))
  const promosBy = Map.groupBy(promotions, (p) => p.productId)
  return rows
    .map((p) => ({
      id: p.id,
      name: p.name,
      category: p.category,
      createdAt: p.createdAt,
      lastsDays: p.lastsDays,
      measureIndex: measureAt.get(p.id) ?? null,
      variants: (variantsBy.get(p.id) ?? []).map((v) => {
        const auto = autoUnitCents(v.pricing, 1)
        return {
          id: v.id,
          optionValues: v.optionValues,
          stock: v.stock,
          listCents: v.pricing.listUnitCents,
          autoCents: auto,
          floorCents: floorUnitCents(auto, v.pricing.minPriceCents),
          minPriceCents: v.pricing.minPriceCents,
          tomorrowCents: tomorrow.get(v.id) ?? auto,
        }
      }),
      matches: (matches.get(p.id) ?? []).sort(),
      promotions: (promosBy.get(p.id) ?? []).sort((a, b) => a.startsOn.localeCompare(b.startsOn)),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "es"))
}

/* ------------------------------------------------------------ lo ya hecho */

interface BriefRow {
  id: string
  customerId: string
  root: string
  action: ArgosAction
  ref: string
  state: ArgosBriefState
  decidedBy: string | null
  removed: boolean
  writtenAt: Date | null
  offer: ArgosOffer
}

async function briefsIn(tx: Db, storeId: string): Promise<BriefRow[]> {
  const rows = await tx.execute<{
    id: string
    customer_id: string
    root: string
    action: ArgosAction
    ref: string
    state: ArgosBriefState
    decided_by: string | null
    removed: boolean
    written_at: Date | string | null
    offer: ArgosOffer
  }>(sql`
    select b.id, b.customer_id, coalesce(c.merged_into, c.id) as root, b.action, b.ref, b.state,
      b.decided_by, b.offer,
      (b.state = 'discarded' and b.decided_at is not null and b.decided_at = b.updated_at)
        as removed,
      m.created_at as written_at
    from argos_brief b
    join customer c on c.id = b.customer_id
    left join conversation_message m on m.id = b.message_id
    where b.store_id = ${storeId}`)
  return [...rows].map((r) => ({
    id: r.id,
    customerId: r.customer_id,
    root: r.root,
    action: r.action,
    ref: r.ref,
    state: r.state,
    decidedBy: r.decided_by,
    removed: Boolean(r.removed),
    writtenAt: r.written_at ? new Date(r.written_at) : null,
    offer: r.offer,
  }))
}

function historyOf(
  briefs: BriefRow[],
  clock: { timeZone: string; today: string },
  now: Date,
): CampaignHistory {
  const weekFrom = startOfDay(clock.timeZone, mondayOf(clock.today)).getTime()
  const monthFrom = startOfDay(clock.timeZone, `${clock.today.slice(0, 7)}-01`).getTime()
  const history: CampaignHistory = {
    weekWritten: new Map(),
    monthWritten: new Map(),
    written: new Set(),
    removed: new Set(),
    held: new Map(),
    offered: new Map(),
  }
  const offeredFrom = now.getTime() - REOFFER_DAYS * DAY_MS
  const written = briefs
    .filter((b) => b.writtenAt)
    .sort((a, b) => a.writtenAt!.getTime() - b.writtenAt!.getTime())
  for (const b of written) {
    history.written.add(briefKey(b.root, b.action, b.ref))
    const at = b.writtenAt!.getTime()
    if (at >= offeredFrom) {
      const what = offeredOf(b.offer)
      // Lo escrito antes de que el encargo guardara su promoción: la de su referencia.
      const promotionId =
        what.promotionId ?? (b.action === "vip" || b.action === "clearance" ? b.ref : null)
      const list: RecentOffers = history.offered.get(b.root) ?? {
        products: new Set(),
        promotions: new Set(),
      }
      if (what.productId) list.products.add(what.productId)
      if (promotionId) list.promotions.add(promotionId)
      history.offered.set(b.root, list)
    }
    // El carrito es un aviso de su pedido: no cuenta en el tope.
    if (b.action === "cart") continue
    if (at >= weekFrom)
      history.weekWritten.set(b.root, [...(history.weekWritten.get(b.root) ?? []), b.action])
    if (at >= monthFrom)
      history.monthWritten.set(b.root, (history.monthWritten.get(b.root) ?? 0) + 1)
  }
  for (const b of briefs) {
    const key = briefKey(b.root, b.action, b.ref)
    if (b.removed) history.removed.add(key)
    if (b.state === "planned" || b.state === "waiting_permission" || b.state === "waiting_budget")
      history.held.set(key, {
        state: b.state,
        permitted: b.decidedBy !== null,
      } satisfies HeldBrief)
  }
  return history
}

/* --------------------------------------------------------------- todo junto */

/** Lo que el plan necesita de la tienda, de la base, con la hora de la tienda. */
export async function campaignInputIn(tx: Db, storeId: string, now: Date): Promise<PlanInput> {
  const clock = await storeClockIn(tx, storeId, now)
  const shop = await shopIn(tx, storeId)
  const settings = await argosSettingsIn(tx, storeId)
  const rules: CampaignRules = {
    modes: await actionModesIn(tx, storeId),
    weekCap: settings.weekCap,
    monthCap: settings.monthCap,

    fromHour: settings.fromHour,
    untilHour: settings.untilHour,
    days: settings.days,
  }
  const catalog = await measureCatalogIn(tx, storeId)
  const profiles = await profilesIn(tx, storeId, clock)
  const heads = await tx
    .select({ id: customer.id, name: customer.name })
    .from(customer)
    .where(and(eq(customer.storeId, storeId), isNull(customer.mergedInto)))
  const families = Map.groupBy(
    await tx
      .select({
        id: customer.id,
        root: sql<string>`coalesce(${customer.mergedInto}, ${customer.id})`,
      })
      .from(customer)
      .where(eq(customer.storeId, storeId)),
    (r) => r.root,
  )
  const conversations = await ownConversationsByRoot(tx, storeId)
  const birthdays = await birthdaysIn(tx, storeId)
  const purchases = await purchasesByRoot(tx, storeId, clock.timeZone, catalog.indexOf)
  const carts = await cartsByRoot(tx, storeId, now)
  const onTheWay = await onTheWayIn(tx, storeId)
  const freeDelivery = await freeDeliveryOkIn(tx, storeId)
  const customers: CampaignCustomer[] = []
  for (const head of heads) {
    const profile = profiles.get(head.id)
    if (!profile) continue
    const family = (families.get(head.id) ?? []).map((r) => r.id)
    const consent = await lastConsentIn(tx, storeId, family, { skipTest: true })
    const convs = conversations.get(head.id) ?? []
    const whatsapp = convs
      .filter((c) => c.channel === "whatsapp")
      .sort((a, b) => (b.lastCustomerAt?.getTime() ?? 0) - (a.lastCustomerAt?.getTime() ?? 0))[0]
    customers.push({
      id: head.id,
      name: head.name,
      computed: profile.computed,
      measure: profile.measure,
      consent: consent?.state ?? "not_asked",
      channels: [...new Set(convs.map((c) => c.channel))],
      whatsapp: whatsapp
        ? { conversationId: whatsapp.id, lastCustomerAt: whatsapp.lastCustomerAt }
        : null,
      waitingPerson: convs.some((c) => c.handler === "person"),
      onTheWay: onTheWay.has(head.id),
      freeDeliveryOk: freeDelivery.has(head.id),
      birthday: birthdays.get(head.id) ?? null,
      purchases: purchases.get(head.id) ?? [],
      cart: carts.get(head.id) ?? null,
    })
  }
  return {
    now,
    timeZone: clock.timeZone,
    today: clock.today,
    currency: shop.currency,
    storeName: shop.name,
    measureLabel: catalog.label,
    customers,
    products: await productsIn(tx, storeId, clock.today, catalog.indexOf, clock.timeZone),
    rules,
    history: historyOf(await briefsIn(tx, storeId), clock, now),
  }
}

/** El plan de hoy de la tienda (para la vuelta y para «Lo que hará»). */
export async function campaignPlanIn(tx: Db, storeId: string, now: Date) {
  const input = await campaignInputIn(tx, storeId, now)
  return { input, plan: planCampaigns(input) }
}

export interface CampaignRun {
  /** Encargos nuevos o puestos al día. */
  planned: number
  /** Primeros mensajes escritos (sin enviar). */
  written: number
  closed: number
  discarded: number
}

const OPEN_STATES: ArgosBriefState[] = ["planned", "waiting_permission", "waiting_budget"]

/** Con Sofi apagada nadie escribe: lo planeado o esperando se descarta, con su motivo. */
async function discardAllIn(tx: Db, storeId: string, now: Date): Promise<number> {
  const rows = await tx
    .update(argosBrief)
    .set({ state: "discarded", endReason: "Sofi está apagada", updatedAt: now })
    .where(and(eq(argosBrief.storeId, storeId), inArray(argosBrief.state, OPEN_STATES)))
    .returning({ id: argosBrief.id })
  return rows.length
}

/**
 * La vuelta de las campañas de una tienda, dentro de la transacción de Argos (`withAgent`). Con
 * Sofi detenida por la administración, nada; con Sofi apagada, descarta lo que no se escribió.
 */
export async function runCampaignsIn(tx: Db, storeId: string, now: Date): Promise<CampaignRun> {
  const run: CampaignRun = { planned: 0, written: 0, closed: 0, discarded: 0 }
  const [agent] = await tx
    .select({ enabled: storeAgent.enabled })
    .from(storeAgent)
    .where(eq(storeAgent.storeId, storeId))
  if (!agent?.enabled) {
    run.discarded = await discardAllIn(tx, storeId, now)
    run.closed = await closeBriefsIn(tx, storeId, now)
    return run
  }
  if (await agentStopIn(tx, storeId)) return run
  const { input, plan } = await campaignPlanIn(tx, storeId, now)
  const existing = new Map(
    (await briefsIn(tx, storeId)).map((b) => [briefKey(b.root, b.action, b.ref), b]),
  )
  const kept = new Set<string>()
  for (const campaign of plan.campaigns)
    for (const r of campaign.to) {
      kept.add(r.key)
      // En pausa: no se planea ni se escribe; lo que ya estaba queda como estaba.
      if (r.state === "paused") continue
      const state: ArgosBriefState = r.state === "send" ? "planned" : r.state
      const values = {
        conversationId: r.conversationId,
        reason: r.reason,
        offer: r.offer,
        deadlineAt: r.deadlineAt,
        dont: r.dont,
        template: r.template,
        waitsFor: state === "waiting_permission" ? ("permission" as const) : null,
        endReason: null,
        updatedAt: now,
      }
      const had = existing.get(r.key)
      let id: string
      if (!had) {
        const [row] = await tx
          .insert(argosBrief)
          .values({
            storeId,
            customerId: r.customerId,
            action: r.action,
            ref: r.ref,
            weekOf: plan.weekOf,
            state,
            ...values,
          })
          .returning({ id: argosBrief.id })
        id = row!.id
      } else if (OPEN_STATES.includes(had.state) || (had.state === "discarded" && !had.removed)) {
        id = had.id
        // Solo si sigue como se leyó: si una persona le dio el sí o la quitó mientras tanto, queda
        // como lo dejó ella (y su fila queda tomada hasta el final de la vuelta).
        const changed = await tx
          .update(argosBrief)
          .set({ ...values, state })
          .where(and(eq(argosBrief.id, had.id), eq(argosBrief.state, had.state)))
          .returning({ id: argosBrief.id })
        if (changed.length === 0) continue
      } else continue
      run.planned += 1
      if (state !== "planned" || !plan.inHours || r.writeOn > input.today) continue
      // Se toma la fila antes de escribir: si ya no está planeado, no se escribe nada.
      const [still] = await tx.execute<{ id: string }>(sql`
        select id from argos_brief where id = ${id} and state = 'planned' for update`)
      if (!still) continue
      const [message] = await tx
        .insert(conversationMessage)
        .values({
          storeId,
          conversationId: r.conversationId,
          author: "sofi",
          text: r.text,
          delivery: "unsent",
          needsTemplate: r.template !== null,
          followUp: r.action,
          followUpRef: id,
          detail: { brief: "argos", campaign: r.action },
          actorUserId: ARGOS_ACTOR,
        })
        .onConflictDoNothing()
        .returning({ id: conversationMessage.id })
      if (!message) continue
      await tx
        .update(argosBrief)
        .set({ state: "written", messageId: message.id, sendState: "queued", updatedAt: now })
        .where(and(eq(argosBrief.id, id), eq(argosBrief.state, "planned")))
      run.written += 1
    }
  // Lo planeado o esperando que ya no le toca (pagó el carrito, pidió la baja, le ganó otra
  // campaña): se descarta. Lo que una persona aprobó también, si dejó de cumplir.
  for (const [key, b] of existing) {
    if (kept.has(key)) continue
    if (!OPEN_STATES.includes(b.state)) continue
    const changed = await tx
      .update(argosBrief)
      .set({ state: "discarded", endReason: "Ya no le toca", updatedAt: now })
      .where(and(eq(argosBrief.id, b.id), eq(argosBrief.state, b.state)))
      .returning({ id: argosBrief.id })
    run.discarded += changed.length
  }
  run.closed = await closeBriefsIn(tx, storeId, now)
  return run
}

/**
 * Cierra lo escrito con su motivo: ella pagó un pedido en esa conversación después del mensaje (el
 * pedido lleva su encargo y el encargo ya no le manda a Sofi, `paidAfterBriefSql`), pidió la baja
 * después, o venció.
 */
async function closeBriefsIn(tx: Db, storeId: string, now: Date): Promise<number> {
  const rows = await tx.execute<{ id: string }>(sql`
    update argos_brief b set state = 'closed', updated_at = ${now.toISOString()},
      end_reason = case
        when ${paidAfterBriefSql} then 'Pagó su pedido'
        when b.deadline_at <= ${now.toISOString()} then 'Venció el plazo'
        else 'Pidió que no le escriban' end
    from customer c
    where b.store_id = ${storeId} and c.id = b.customer_id and b.state = 'written'
      and (b.deadline_at <= ${now.toISOString()} or ${paidAfterBriefSql} or exists (
        select 1 from customer_consent k
        where k.store_id = b.store_id and k.state = 'unsubscribed' and k.channel <> 'test'
          and k.created_at > b.created_at
          and (k.conversation_id = b.conversation_id or k.customer_id in (
            select f.id from customer f where f.store_id = b.store_id
              and coalesce(f.merged_into, f.id) = coalesce(c.merged_into, c.id)))))
    returning b.id`)
  return [...rows].length
}

/**
 * Los pedidos entregados cuyo «¿Te llegó bien?» lo reemplaza «Lo que combina»: los que tienen un
 * encargo de esa campaña que sigue en pie, y los entregados hace menos de 2 días con algo que
 * combina con stock (se espera a la campaña; si no le toca, el agradecimiento sale después).
 */
export async function matchCoveredIn(
  tx: Db,
  storeId: string,
  orderIds: string[],
  now: Date,
): Promise<Set<string>> {
  if (orderIds.length === 0) return new Set()
  const briefs = await tx
    .select({ ref: argosBrief.ref })
    .from(argosBrief)
    .where(
      and(
        eq(argosBrief.storeId, storeId),
        eq(argosBrief.action, "pairs_with"),
        inArray(argosBrief.ref, orderIds),
        sql`${argosBrief.state} <> 'discarded'`,
      ),
    )
  const covered = new Set(briefs.map((b) => b.ref))
  const waiting = await tx.execute<{ id: string }>(sql`
    select o.id from sale_order o
    where o.store_id = ${storeId} and o.id in (${uuids(orderIds)})
      and (select max(e.created_at) from order_event e
        where e.order_id = o.id and e.action = 'delivered')
        > ${new Date(now.getTime() - MATCH_FROM_DAYS * DAY_MS).toISOString()}
      and exists (
        select 1 from sale_order_line l
        join product_link k on k.store_id = o.store_id and k.kind = 'matches'
          and l.product_id in (k.product_a, k.product_b)
        join product_variant v on v.store_id = o.store_id and v.removed_at is null and v.stock > 0
          and v.product_id = case when k.product_a = l.product_id then k.product_b else k.product_a end
        where l.order_id = o.id and l.gift = false
          and v.product_id not in (select x.product_id from sale_order_line x where x.order_id = o.id))`)
  for (const row of waiting) covered.add(row.id)
  return covered
}
