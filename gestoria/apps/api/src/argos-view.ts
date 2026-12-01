import {
  ARGOS_ACTION_MODES,
  ARGOS_ACTIONS,
  type ArgosAction,
  type ArgosActionMode,
  type ArgosSendState,
  argosActionSetting,
  argosBrief,
  argosSettings,
  type Db,
  store,
  storeAgent,
} from "@gestoria/db"
import { and, eq, inArray, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { measureCatalogIn } from "./customer-profile.js"
import { can, type StoreSeat } from "./permissions.js"
import { argosBoard } from "./sofi/argos.js"
import { campaignTitle, campaignTitleIn } from "./sofi/assignment.js"
import { briefKey, mondayOf } from "./sofi/campaigns.js"
import { actionModesIn, argosSettingsIn, campaignPlanIn } from "./sofi/campaigns-loop.js"
import {
  type BriefResult,
  briefOutcomesIn,
  type CampaignFigures,
  figuresOf,
  orderCampaignIn,
  STATS_DAYS,
} from "./sofi/campaigns-money.js"
import { inStore, StoreError } from "./stores.js"
import { dayIn, storeClockIn } from "./time.js"

/**
 * Lo que una persona ve y decide de las campañas de Argos (lienzo «Clientas bien perfiladas y
 * Argos que hace el marketing solo», decisiones 7 a 12), para la pantalla de Argos: el contrato está
 * en los tipos de abajo.
 *
 * - `GET /api/stores/:id/argos` (`reports.view`, Dueño y Administrador): «Lo que hizo», «Lo que
 *   hará» (con lo que espera el sí arriba), «Campañas» (las últimas 4 semanas) y «Reglas». Lleva
 *   también lo de antes (`done`, `week` de `argosBoard`), que la pantalla de Reportes ya usa.
 * Con permiso se pueden cambiar las reglas, aprobar un encargo o quitar a una clienta.
 * En Inicio se muestran las campañas que esperan permiso. La ficha muestra los encargos y el tope semanal.
 */

const DAY_MS = 86_400_000
/** «Lo que hizo» mira las últimas dos semanas. */
const DID_DAYS = 14
const DID_LIMIT = 100

/* ------------------------------------------------------------- el contrato */

export interface ArgosOfferView {
  text: string
  productId: string | null
  variantId: string | null
  priceCents: number | null
  floorCents: number | null
  freeDelivery: boolean
}

/** «Lo que hizo»: un encargo escrito o cerrado, con su motivo y cómo terminó. */
export interface ArgosDidItem {
  briefId: string
  action: ArgosAction
  title: string
  customerId: string
  customerName: string
  conversationId: string | null
  reason: string
  offer: string
  /** Cuándo quedó escrito el primer mensaje en su conversación. */
  writtenAt: string | null
  /** «en_cola» hasta la Bandeja; después, lo que diga el canal. Nunca «enviado» sin su aviso. */
  sendState: ArgosSendState | null
  sentAt: string | null
  result: BriefResult
  sale: { orderId: string; number: string; totalCents: number } | null
}

/** Una clienta en «Lo que hará». */
export interface ArgosPlanRecipient {
  /** El encargo ya guardado (null si Argos todavía no pasó desde que le tocó). */
  briefId: string | null
  customerId: string
  customerName: string
  reason: string
  offer: string
  text: string
  template: string | null
  state: "send" | "waiting_permission" | "paused"
  /** El día en que Sofi le escribe (el cumpleaños, ese día). */
  writeOn: string
  deadlineAt: string
  dont: string[]
}

export interface ArgosPlanCampaign {
  action: ArgosAction
  title: string
  who: string
  mode: ArgosActionMode
  count: number
  /** El primer mensaje de la primera, como ejemplo. */
  sample: string | null
  /** Su ticket por la tasa de compra de la campaña en 4 semanas; null sin historia. */
  estimatedCents: number | null
  recipients: ArgosPlanRecipient[]
  /** Quiénes entran pero quedan fuera, y por qué. */
  out: { customerId: string; customerName: string; why: string }[]
}

export interface ArgosWaiting {
  briefId: string
  action: ArgosAction
  title: string
  customerId: string
  customerName: string
  reason: string
  state: "waiting_permission"
}

/** Una clienta en el detalle de «Campañas». */
export interface ArgosCampaignDetail {
  briefId: string
  customerId: string
  customerName: string
  reason: string
  writtenAt: string | null
  sentAt: string | null
  result: BriefResult
  orderNumber: string | null
  soldCents: number
}

export interface ArgosCampaignStats {
  action: ArgosAction
  title: string
  figures: CampaignFigures
  detail: ArgosCampaignDetail[]
}

export interface ArgosRules {
  modes: Record<ArgosAction, ArgosActionMode>
  weekCap: number
  monthCap: number
  hours: { fromHour: number; untilHour: number; days: number[] }
  saved: boolean
}

export interface ArgosView {
  currency: string
  today: string
  weekOf: string
  /** Ahora está dentro del horario en que Sofi escribe. */
  inHours: boolean
  canDecide: boolean
  did: ArgosDidItem[]
  waiting: ArgosWaiting[]
  plan: ArgosPlanCampaign[]
  campaigns: ArgosCampaignStats[]
  rules: ArgosRules
  /** «Qué le encarga a Sofi después de una venta» (Reglas). */
  sofiTasks: { sofiOn: boolean; thanks: boolean; restock: boolean; canChange: boolean }
}

/** Lo de Argos en la ficha de la clienta, para quien atiende. */
export interface CustomerCampaigns {
  items: {
    briefId: string
    action: ArgosAction
    title: string
    reason: string
    offer: string
    at: string
    sendState: ArgosSendState | null
    result: BriefResult
    orderNumber: string | null
  }[]
  /** «Esta semana: N de tope». */
  week: { written: number; cap: number }
}

/** «Venta de la campaña «…»» de un pedido. */
export interface OrderCampaign {
  title: string
  reason: string
}

/** Lo de Argos en «Te toca», para quien decide. */
export interface ArgosToDo {
  /** «N campañas esperan tu sí». */
  waiting: { campaigns: number; briefs: number } | null
}

/* ------------------------------------------------------------------- leer */

const offerView = (offer: Record<string, unknown>): ArgosOfferView => ({
  text: String(offer.text ?? ""),
  productId: (offer.productId as string | undefined) ?? null,
  variantId: (offer.variantId as string | undefined) ?? null,
  priceCents: (offer.priceCents as number | undefined) ?? null,
  floorCents: (offer.floorCents as number | undefined) ?? null,
  freeDelivery: Boolean(offer.freeDelivery),
})

async function offersIn(tx: Db, ids: string[]) {
  if (ids.length === 0) return new Map<string, ArgosOfferView>()
  const rows = await tx
    .select({ id: argosBrief.id, offer: argosBrief.offer })
    .from(argosBrief)
    .where(inArray(argosBrief.id, ids))
  return new Map(rows.map((r) => [r.id, offerView(r.offer as unknown as Record<string, unknown>)]))
}

async function shopIn(tx: Db, storeId: string) {
  const [row] = await tx
    .select({ currency: store.currency })
    .from(store)
    .where(eq(store.id, storeId))
  return { currency: row?.currency ?? "PEN" }
}

/** Lo de la pantalla de Argos, en una transacción de quien la mira. */
export async function argosViewIn(
  tx: Db,
  storeId: string,
  seat: StoreSeat,
  now: Date,
): Promise<ArgosView> {
  const clock = await storeClockIn(tx, storeId, now)
  const shop = await shopIn(tx, storeId)
  const { label } = await measureCatalogIn(tx, storeId)
  const title = (action: ArgosAction) => campaignTitle(action, label)
  const settings = await argosSettingsIn(tx, storeId)
  const { plan } = await campaignPlanIn(tx, storeId, now)

  // Los encargos de las últimas 4 semanas: «Lo que hizo», «Campañas» y lo que espera.
  const recent = await briefOutcomesIn(tx, storeId, {
    since: new Date(now.getTime() - STATS_DAYS * DAY_MS),
  })
  const offers = await offersIn(
    tx,
    recent.map((o) => o.id),
  )
  const didFrom = now.getTime() - DID_DAYS * DAY_MS
  const did: ArgosDidItem[] = recent
    .filter((o) => (o.state === "written" || o.state === "closed") && o.writtenAt)
    .filter((o) => (o.sentAt ?? o.writtenAt)!.getTime() >= didFrom)
    .slice(0, DID_LIMIT)
    .map((o) => ({
      briefId: o.id,
      action: o.action,
      title: title(o.action),
      customerId: o.customerId,
      customerName: o.customerName,
      conversationId: o.conversationId,
      reason: o.reason,
      offer: offers.get(o.id)?.text ?? "",
      writtenAt: o.writtenAt?.toISOString() ?? null,
      sendState: o.sendState,
      sentAt: o.sentAt?.toISOString() ?? null,
      result: o.result,
      sale: o.sale
        ? { orderId: o.sale.orderId, number: o.sale.code, totalCents: o.sale.totalCents }
        : null,
    }))

  const byAction = Map.groupBy(recent, (o) => o.action)
  const campaigns: ArgosCampaignStats[] = ARGOS_ACTIONS.map((action) => {
    const list = (byAction.get(action) ?? []).filter(
      (o) => o.state === "written" || o.state === "closed",
    )
    return {
      action,
      title: title(action),
      figures: figuresOf(list),
      detail: list.map((o) => ({
        briefId: o.id,
        customerId: o.customerId,
        customerName: o.customerName,
        reason: o.reason,
        writtenAt: o.writtenAt?.toISOString() ?? null,
        sentAt: o.sentAt?.toISOString() ?? null,
        result: o.result,
        orderNumber: o.sale?.code ?? null,
        soldCents: o.sale?.totalCents ?? 0,
      })),
    }
  })
  const rateOf = new Map(
    campaigns.map((c) => [
      c.action,
      c.figures.received > 0 ? c.figures.bought / c.figures.received : null,
    ]),
  )

  // Lo que hará: el plan de hoy, con el encargo guardado de cada una (para dar el sí o quitarla).
  const open = await tx.execute<{ id: string; root: string; action: ArgosAction; ref: string }>(
    sql`select b.id, coalesce(c.merged_into, c.id) as root, b.action, b.ref
      from argos_brief b join customer c on c.id = b.customer_id
      where b.store_id = ${storeId} and b.state in ('planned', 'waiting_permission', 'waiting_budget')`,
  )
  const briefOf = new Map([...open].map((b) => [briefKey(b.root, b.action, b.ref), b.id]))
  const planView: ArgosPlanCampaign[] = plan.campaigns.map((c) => {
    const rate = rateOf.get(c.action) ?? null
    return {
      action: c.action,
      title: c.title,
      who: c.who,
      mode: c.mode,
      count: c.to.length,
      sample: c.to[0]?.text ?? null,
      estimatedCents:
        rate === null ? null : Math.round(c.to.reduce((sum, r) => sum + r.avgCents * rate, 0)),
      recipients: c.to.map((r) => ({
        briefId: briefOf.get(r.key) ?? null,
        customerId: r.customerId,
        customerName: r.name,
        reason: r.reason,
        offer: r.offer.text,
        text: r.text,
        template: r.template,
        state: r.state,
        writeOn: r.writeOn,
        deadlineAt: r.deadlineAt.toISOString(),
        dont: r.dont,
      })),
      out: c.out.map((o) => ({ customerId: o.customerId, customerName: o.name, why: o.why })),
    }
  })
  const waiting: ArgosWaiting[] = planView.flatMap((c) =>
    c.recipients
      .filter(
        (r): r is ArgosPlanRecipient & { briefId: string; state: ArgosWaiting["state"] } =>
          r.briefId !== null && r.state === "waiting_permission",
      )
      .map((r) => ({
        briefId: r.briefId,
        action: c.action,
        title: c.title,
        customerId: r.customerId,
        customerName: r.customerName,
        reason: r.reason,
        state: r.state,
      })),
  )

  return {
    currency: shop.currency,
    today: clock.today,
    weekOf: plan.weekOf,
    inHours: plan.inHours,
    canDecide: can(seat, "argos.decide"),
    did,
    waiting,
    plan: planView,
    campaigns,
    rules: {
      modes: await actionModesIn(tx, storeId),
      weekCap: settings.weekCap,
      monthCap: settings.monthCap,
      hours: { fromHour: settings.fromHour, untilHour: settings.untilHour, days: settings.days },
      saved: settings.saved,
    },
    sofiTasks: await sofiTasksIn(tx, storeId, seat),
  }
}

/**
 * Lo que Argos le encarga a Sofi después de una venta que no es una campaña: agradecer y avisar lo
 * que volvió (la tarjeta de Reglas; las otras dos líneas son el modo de su campaña). Si Sofi está
 * en pausa no sale ninguno, y la tarjeta lo dice. Lo cambia quien cambia la configuración.
 */
async function sofiTasksIn(tx: Db, storeId: string, seat: StoreSeat) {
  const [row] = await tx
    .select({
      enabled: storeAgent.enabled,
      thanks: storeAgent.followThanks,
      restock: storeAgent.followRestock,
    })
    .from(storeAgent)
    .where(eq(storeAgent.storeId, storeId))
  return {
    sofiOn: row?.enabled ?? false,
    thanks: row?.thanks ?? true,
    restock: row?.restock ?? true,
    canChange: can(seat, "settings"),
  }
}

/**
 * `GET /api/stores/:id/argos`: lo de antes (`done`, `week`, que usa Reportes) y la pantalla de
 * Argos. Solo con `reports.view`.
 */
export async function argosView(appDb: Db, person: Person, storeId: string, now = new Date()) {
  const board = await argosBoard(appDb, person, storeId, now)
  const view = await inStore(appDb, person, storeId, "reports.view", (tx, seat) =>
    argosViewIn(tx, storeId, seat, now),
  )
  return { ...board, ...view }
}

/* ---------------------------------------------------------- lo que se decide */

const hour = (min: number, max: number, message: string) =>
  z.number(message).int(message).min(min, message).max(max, message)

export const argosRulesInput = z
  .object({
    weekCap: hour(0, 7, "Elige de 0 a 7 por semana"),
    monthCap: hour(0, 31, "Elige de 0 a 31 al mes"),
    fromHour: hour(0, 23, "Elige una hora de 0 a 23"),
    untilHour: hour(1, 24, "Elige una hora de 1 a 24"),
    days: z
      .array(hour(1, 7, "Elige días de lunes a domingo"), "Elige los días")
      .min(1, "Elige al menos un día")
      .max(7, "Elige días de lunes a domingo"),
  })
  .superRefine((value, ctx) => {
    if (value.monthCap < value.weekCap)
      ctx.addIssue({
        code: "custom",
        path: ["monthCap"],
        message: "El tope del mes no puede ser menor que el de la semana",
      })
    if (value.fromHour >= value.untilHour)
      ctx.addIssue({ code: "custom", path: ["untilHour"], message: "Termina después de empezar" })
    if (new Set(value.days).size !== value.days.length)
      ctx.addIssue({ code: "custom", path: ["days"], message: "Cada día una sola vez" })
  })

export const campaignModeInput = z.object({
  mode: z.enum(ARGOS_ACTION_MODES, "Elige «Sale solo», «Pedirme permiso» o «Pausar»"),
})

const isAction = (value: string): value is ArgosAction =>
  (ARGOS_ACTIONS as readonly string[]).includes(value)

/** «Reglas»: el tope y el horario. */
export async function updateArgosRules(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof argosRulesInput>,
  now = new Date(),
) {
  return inStore(appDb, person, storeId, "argos.decide", async (tx, seat) => {
    const values = {
      ...input,
      days: [...input.days].sort(),
      updatedBy: person.userId,
      updatedAt: now,
    }
    await tx
      .insert(argosSettings)
      .values({ storeId, ...values })
      .onConflictDoUpdate({ target: argosSettings.storeId, set: values })
    return { rules: (await argosViewIn(tx, storeId, seat, now)).rules }
  })
}

/** «Sale solo», «Pedirme permiso» o «Pausar» de una campaña. */
export async function setCampaignMode(
  appDb: Db,
  person: Person,
  storeId: string,
  action: string,
  input: z.infer<typeof campaignModeInput>,
  now = new Date(),
) {
  if (!isAction(action)) throw new StoreError(404, "NOT_FOUND", "Esa campaña no existe")
  return inStore(appDb, person, storeId, "argos.decide", async (tx) => {
    const values = { mode: input.mode, updatedBy: person.userId, updatedAt: now }
    await tx
      .insert(argosActionSetting)
      .values({ storeId, action, ...values })
      .onConflictDoUpdate({
        target: [argosActionSetting.storeId, argosActionSetting.action],
        set: values,
      })
    return { modes: await actionModesIn(tx, storeId) }
  })
}

async function openBriefIn(tx: Db, storeId: string, briefId: string) {
  if (!z.uuid().safeParse(briefId).success)
    throw new StoreError(404, "NOT_FOUND", "Ese encargo ya no está")
  const [brief] = await tx
    .select({ id: argosBrief.id, state: argosBrief.state })
    .from(argosBrief)
    .where(and(eq(argosBrief.id, briefId), eq(argosBrief.storeId, storeId)))
  if (!brief) throw new StoreError(404, "NOT_FOUND", "Ese encargo ya no está")
  return brief
}

/**
 * El sí a un encargo que espera el permiso que pidió la tienda: queda planeado a
 * nombre de quien lo dio y Sofi le escribe en la próxima vuelta, dentro del horario. Dar el sí no
 * es enviarlo.
 */
export async function approveBrief(
  appDb: Db,
  person: Person,
  storeId: string,
  briefId: string,
  now = new Date(),
) {
  return inStore(appDb, person, storeId, "argos.decide", async (tx) => {
    const brief = await openBriefIn(tx, storeId, briefId)
    if (brief.state !== "waiting_permission")
      throw new StoreError(409, "NOT_WAITING", "Ese encargo ya no espera tu sí")
    // Solo si sigue como se leyó: si la vuelta lo cambió mientras tanto, no se pisa.
    const changed = await tx
      .update(argosBrief)
      .set({ state: "planned", decidedBy: person.userId, decidedAt: now, updatedAt: now })
      .where(and(eq(argosBrief.id, brief.id), eq(argosBrief.state, brief.state)))
      .returning({ id: argosBrief.id })
    if (changed.length === 0)
      throw new StoreError(409, "NOT_WAITING", "Ese encargo ya no espera tu sí")
    return { briefId: brief.id, state: "planned" as const }
  })
}

/** Quitar a una clienta de un encargo que todavía no se escribió: no vuelve por lo mismo. */
export async function removeFromBrief(
  appDb: Db,
  person: Person,
  storeId: string,
  briefId: string,
  now = new Date(),
) {
  return inStore(appDb, person, storeId, "argos.decide", async (tx) => {
    const brief = await openBriefIn(tx, storeId, briefId)
    if (
      brief.state !== "planned" &&
      brief.state !== "waiting_permission" &&
      brief.state !== "waiting_budget"
    )
      throw new StoreError(409, "ALREADY_WRITTEN", "Ese mensaje ya quedó escrito: no se quita")
    // La misma hora en las dos: así se sabe que lo quitó una persona (`campaigns-loop.ts`). Solo
    // si sigue como se leyó: si la vuelta ya lo escribió, no se pisa.
    const changed = await tx
      .update(argosBrief)
      .set({ state: "discarded", decidedBy: person.userId, decidedAt: now, updatedAt: now })
      .where(and(eq(argosBrief.id, brief.id), eq(argosBrief.state, brief.state)))
      .returning({ id: argosBrief.id })
    if (changed.length === 0)
      throw new StoreError(409, "ALREADY_WRITTEN", "Ese mensaje ya quedó escrito: no se quita")
    return { briefId: brief.id, state: "discarded" as const }
  })
}

/* --------------------------------------------- lo de Argos en otras pantallas */

/** Lo de Argos en la ficha de una clienta (`customerDetail`, `sales.handle`). */
export async function customerCampaignsIn(
  tx: Db,
  storeId: string,
  family: string[],
  now = new Date(),
): Promise<CustomerCampaigns> {
  const clock = await storeClockIn(tx, storeId, now)
  const { label } = await measureCatalogIn(tx, storeId)
  const outcomes = await briefOutcomesIn(tx, storeId, { family, limit: 30 })
  const shown = outcomes.filter((o) => o.state !== "discarded")
  const offers = await offersIn(
    tx,
    shown.map((o) => o.id),
  )
  const settings = await argosSettingsIn(tx, storeId)
  const weekFrom = mondayOf(clock.today)
  // La semana de la tienda: desde su lunes, en su hora. El carrito es un aviso: no cuenta.
  const written = outcomes.filter(
    (o) => o.action !== "cart" && o.writtenAt && dayIn(clock.timeZone, o.writtenAt) >= weekFrom,
  ).length
  return {
    items: shown.map((o) => ({
      briefId: o.id,
      action: o.action,
      title: campaignTitle(o.action, label),
      reason: o.reason,
      offer: offers.get(o.id)?.text ?? "",
      at: (o.sentAt ?? o.writtenAt ?? o.createdAt).toISOString(),
      sendState: o.sendState,
      result: o.result,
      orderNumber: o.sale?.code ?? null,
    })),
    week: { written, cap: settings.weekCap },
  }
}

/** «Venta de la campaña «…»» de un pedido, con su motivo; null si no salió de una. */
export async function orderCampaignViewIn(
  tx: Db,
  storeId: string,
  orderId: string,
): Promise<OrderCampaign | null> {
  const sale = await orderCampaignIn(tx, storeId, orderId)
  if (!sale) return null
  return { title: await campaignTitleIn(tx, storeId, sale.action), reason: sale.reason }
}

/**
 * Lo de Argos en «Te toca», solo para quien decide (null si no hay nada que decidir); Ventas no ve
 * nada de Argos ni de costos.
 */
export async function argosToDoIn(
  tx: Db,
  storeId: string,
  seat: StoreSeat,
  now = new Date(),
): Promise<ArgosToDo | null> {
  if (!can(seat, "argos.decide")) return null
  const [row] = await tx.execute<{ campaigns: string | number; briefs: string | number }>(sql`
    select count(distinct b.action) as campaigns, count(*) as briefs
    from argos_brief b
    where b.store_id = ${storeId} and b.state = 'waiting_permission'
      and b.deadline_at > ${now.toISOString()}`)
  const briefs = Number(row?.briefs ?? 0)
  return briefs > 0 ? { waiting: { campaigns: Number(row?.campaigns ?? 0), briefs } } : null
}
