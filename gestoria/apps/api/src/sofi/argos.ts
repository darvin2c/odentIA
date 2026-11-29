import {
  conversation,
  conversationMessage,
  type Db,
  type FollowUp,
  orderEvent,
  orderPayment,
  product,
  productVariant,
  saleOrder,
  stockRequest,
  store,
  storeAgent,
} from "@gestoria/db"
import { and, desc, eq, gt, gte, isNotNull, isNull, lte, ne, sql } from "drizzle-orm"
import type { Person } from "../account.js"
import { ARGOS_ACTOR, withAgent } from "../agent.js"
import { agentStopIn } from "../contract.js"
import { variantPrices } from "../orders.js"
import { autoUnitCents } from "../pricing.js"
import { inStore } from "../stores.js"
import { storeClockIn } from "../time.js"
import { matchCoveredIn, runCampaignsIn } from "./campaigns-loop.js"
import type { ChatModel } from "./model.js"
import { profileStore } from "./profiling.js"
import { moneyText as formatMoney } from "./tools.js"

/**
 * Argos, el administrador de la tienda (paso B5, tablero 13): vigila los pedidos y las
 * conversaciones. Lo de rutina se lo encarga a Sofi y sale solo; lo delicado se lo trae al
 * equipo («Te toca», en Inicio). Como en las clínicas, las cifras salen de cálculos fijos: el modelo no
 * escribe ninguna.
 *
 * Los seguimientos (decisión 5) son uno por cliente y por motivo, nunca masivos: agradecer y
 * preguntar si llegó y avisar que volvió una talla. Cada uno se escribe una sola vez (índice único)
 * y se apaga aparte. Hoy quedan escritos en la conversación sin enviarse (B2 los enviará); pasadas
 * 24 horas del último mensaje del cliente, se marcan para salir con plantilla aprobada.
 *
 * Las campañas (`campaigns.ts`, `campaigns-loop.ts`) corren antes en la misma vuelta: el carrito
 * sin pagar reemplaza al recordatorio de pago, recuperar y despertar al «invitar a volver», y «Lo
 * que combina» al «¿Te llegó bien?» del pedido que tiene algo que combine.
 */

const HOUR = 3_600_000
const DAY = 24 * HOUR
/** Cuándo agradece: al día siguiente de entregado (desde 20 horas), hasta una semana. */
export const THANKS_AFTER_MS = 20 * HOUR
const THANKS_UNTIL_MS = 7 * DAY
/** Pasadas 24 horas del último mensaje del cliente, solo sale una plantilla aprobada (Meta). */
export const SERVICE_WINDOW_MS = 24 * HOUR

const firstName = (name: string | null) => (name ? `, ${name.trim().split(/\s+/)[0]}` : "")

interface Due {
  conversationId: string
  kind: FollowUp
  ref: string
  text: string
  lastCustomerAt: Date | null
}

async function dueIn(tx: Db, storeId: string, now: Date) {
  const [agent] = await tx.select().from(storeAgent).where(eq(storeAgent.storeId, storeId))
  // Apagada, o detenida por la administración (no puede seguir, sin saldo o en su tope): nada.
  if (!agent?.enabled || (await agentStopIn(tx, storeId))) return []
  const [shop] = await tx
    .select({ name: store.name, currency: store.currency })
    .from(store)
    .where(eq(store.id, storeId))
  const money = (cents: number) => formatMoney(cents, shop!.currency)
  const due: Due[] = []
  // Solo conversaciones de verdad que atiende Sofi: si una persona la tomó, Sofi no escribe.
  const open = and(
    eq(conversation.storeId, storeId),
    ne(conversation.channel, "test"),
    // En la web no hay a dónde escribirle primero.
    ne(conversation.channel, "web"),
    eq(conversation.handler, "sofi"),
  )
  const orderConv = () =>
    tx
      .select({
        order: saleOrder,
        conv: {
          id: conversation.id,
          name: conversation.customerName,
          lastCustomerAt: conversation.lastCustomerAt,
        },
      })
      .from(saleOrder)
      .innerJoin(conversation, eq(conversation.id, saleOrder.conversationId))

  if (agent.followThanks) {
    const rows = await orderConv()
      .innerJoin(
        orderEvent,
        and(eq(orderEvent.orderId, saleOrder.id), eq(orderEvent.action, "delivered")),
      )
      .where(
        and(
          open,
          eq(saleOrder.state, "delivered"),
          eq(saleOrder.test, false),
          lte(orderEvent.createdAt, new Date(now.getTime() - THANKS_AFTER_MS)),
          gte(orderEvent.createdAt, new Date(now.getTime() - THANKS_UNTIL_MS)),
        ),
      )
    // Si hay algo que combine, lo dice «Lo que combina» (con su «¿Te llegó bien?»).
    const covered = await matchCoveredIn(
      tx,
      storeId,
      rows.map((r) => r.order.id),
      now,
    )
    for (const { order, conv } of rows)
      if (!covered.has(order.id))
        due.push({
          conversationId: conv.id,
          kind: "thanks",
          ref: order.id,
          text: `Gracias por tu compra${firstName(order.customerName ?? conv.name)}. ¿Te llegó bien?`,
          lastCustomerAt: conv.lastCustomerAt,
        })
  }

  if (agent.followRestock) {
    const rows = await tx
      .select({
        request: stockRequest,
        conv: {
          id: conversation.id,
          name: conversation.customerName,
          lastCustomerAt: conversation.lastCustomerAt,
        },
        variant: productVariant,
        product: product,
      })
      .from(stockRequest)
      .innerJoin(conversation, eq(conversation.id, stockRequest.conversationId))
      .innerJoin(productVariant, eq(productVariant.id, stockRequest.variantId))
      .innerJoin(product, eq(product.id, productVariant.productId))
      .where(
        and(
          open,
          isNull(stockRequest.notifiedAt),
          gt(productVariant.stock, 0),
          isNull(productVariant.removedAt),
        ),
      )
    // El precio de hoy, con la misma regla que el resto (promoción incluida).
    const prices = rows.length
      ? await variantPrices(
          tx,
          storeId,
          // El día de la tienda, con su hora: la promoción vale de un día a otro de su calendario.
          (await storeClockIn(tx, storeId, now)).today,
          rows.map((r) => r.variant.id),
        )
      : []
    const priceOf = new Map(prices.map((v) => [v.id, autoUnitCents(v.pricing, 1)]))
    for (const row of rows) {
      const price = priceOf.get(row.variant.id)
      const variant = row.variant.optionValues.join(" · ")
      due.push({
        conversationId: row.conv.id,
        kind: "back_in_stock",
        ref: row.request.id,
        text: `Hola${firstName(row.conv.name)}. ¡Volvió ${row.product.name}${variant ? ` en ${variant}` : ""}!${price ? ` Cuesta ${money(price)}.` : ""} ¿Te lo anoto?`,
        lastCustomerAt: row.conv.lastCustomerAt,
      })
    }
  }

  return due
}

export interface ArgosRun {
  stores: number
  written: number
  /** Los primeros mensajes de las campañas (escritos, sin enviar). */
  campaigns: number
  /** Lo que anotó del perfil de las clientas (`profiling.ts`), con lo que costó leer. */
  profiled: number
  profileCostMicros: number
}

/**
 * Una vuelta de Argos por todas las tiendas con Sofi encendida. El dueño de la base solo dice
 * qué tiendas mirar; lo de cada una se hace con las reglas de la tienda (`agente:argos`). En las
 * tiendas con Sofi apagada solo pasa por las campañas: lo planeado o esperando se descarta, con su
 * motivo, y lo escrito se cierra cuando corresponde.
 */
export async function runArgos(
  ownerDb: Db,
  appDb: Db,
  now = new Date(),
  model: ChatModel | null = null,
): Promise<ArgosRun> {
  const stores = await ownerDb
    .select({ storeId: storeAgent.storeId })
    .from(storeAgent)
    .where(eq(storeAgent.enabled, true))
  let written = 0
  let campaigns = 0
  const on = new Set(stores.map((s) => s.storeId))
  for (const { id } of await ownerDb.select({ id: store.id }).from(store)) {
    if (on.has(id)) continue
    try {
      await withAgent(appDb, ARGOS_ACTOR, id, (tx) => runCampaignsIn(tx, id, now))
    } catch (error) {
      console.error(`gestoria-api: Argos no pudo cerrar las campañas de la tienda ${id}`, error)
    }
  }
  for (const { storeId } of stores) {
    written += await withAgent(appDb, ARGOS_ACTOR, storeId, async (tx) => {
      let n = 0
      // Las campañas primero: «Lo que combina» reemplaza al «¿Te llegó bien?» de su pedido.
      campaigns += (await runCampaignsIn(tx, storeId, now)).written
      for (const item of await dueIn(tx, storeId, now)) {
        const inserted = await tx
          .insert(conversationMessage)
          .values({
            storeId,
            conversationId: item.conversationId,
            author: "sofi",
            text: item.text,
            delivery: "unsent",
            needsTemplate:
              !item.lastCustomerAt ||
              now.getTime() - new Date(item.lastCustomerAt).getTime() > SERVICE_WINDOW_MS,
            followUp: item.kind,
            followUpRef: item.ref,
            detail: { brief: "argos" },
            actorUserId: ARGOS_ACTOR,
          })
          // Ya escrito (otra vuelta de Argos): el índice único lo deja una sola vez.
          .onConflictDoNothing()
          .returning({ id: conversationMessage.id })
        if (inserted.length === 0) continue
        n += 1
        if (item.kind === "back_in_stock")
          await tx
            .update(stockRequest)
            .set({ notifiedAt: now })
            .where(eq(stockRequest.id, item.ref))
      }
      return n
    })
  }
  // El perfil de las clientas, en todas las tiendas (con Sofi o sin ella). Lo de una tienda que
  // falla no detiene a las demás ni a los seguimientos.
  let profiled = 0
  let profileCostMicros = 0
  for (const { id } of await ownerDb.select({ id: store.id }).from(store)) {
    try {
      const profile = await profileStore(appDb, id, now, model)
      profiled += profile.written
      profileCostMicros += profile.costMicros ?? 0
    } catch (error) {
      console.error(`gestoria-api: Argos no pudo perfilar la tienda ${id}`, error)
    }
  }
  return { stores: stores.length, written, campaigns, profiled, profileCostMicros }
}

/* ------------------------------------------------------------- lo que ve el equipo */

const FOLLOW_WORDS: Record<FollowUp, string> = {
  payment: "recordar el pago",
  thanks: "agradecer y preguntar si llegó",
  back_in_stock: "avisar que volvió",
  come_back: "invitar a volver",
  cart: "recordar su carrito sin pagar",
  pairs_with: "ofrecer lo que combina con lo que recibió",
  repurchase: "ofrecer lo que se le acaba",
  birthday: "saludar por su cumpleaños",
  vip: "dar la promoción un día antes a las VIP",
  win_back: "recuperar a las que están en riesgo",
  wake_up: "despertar a las dormidas",
  new: "contar lo nuevo en su medida",
  clearance: "contar la liquidación a las que buscan precio",
}

/**
 * Lo que hizo Argos (tablero 13) y el resumen de la semana, en Reportes. Lo que le toca al equipo
 * se mudó a Inicio («Te toca», `home.ts`), para cada rol.
 */
export async function argosBoard(appDb: Db, person: Person, storeId: string, now = new Date()) {
  return inStore(appDb, person, storeId, "reports.view", async (tx) => {
    // Lo que Argos le encargó a Sofi en la última semana.
    const since = new Date(now.getTime() - 7 * DAY)
    const followUps = await tx
      .select({
        kind: conversationMessage.followUp,
        text: conversationMessage.text,
        needsTemplate: conversationMessage.needsTemplate,
        at: conversationMessage.createdAt,
        customer: conversation.customerName,
      })
      .from(conversationMessage)
      .innerJoin(conversation, eq(conversation.id, conversationMessage.conversationId))
      .where(
        and(
          eq(conversationMessage.storeId, storeId),
          isNotNull(conversationMessage.followUp),
          gte(conversationMessage.createdAt, since),
        ),
      )
      .orderBy(desc(conversationMessage.createdAt))
    const byKind = Map.groupBy(followUps, (f) => f.kind as FollowUp)
    const done = [...byKind.entries()].map(([kind, list]) => ({
      kind,
      title: `Le pedí a Sofi ${list.length === 1 ? "1 mensaje" : `${list.length} mensajes`} para ${FOLLOW_WORDS[kind]}`,
      messages: list.map((m) => ({
        customer: m.customer,
        text: m.text,
        needsTemplate: m.needsTemplate,
        at: m.at,
      })),
    }))

    // La semana: lo cobrado frente a la anterior y lo que atendió Sofi.
    const weekAgo = new Date(now.getTime() - 7 * DAY)
    const twoWeeksAgo = new Date(now.getTime() - 14 * DAY)
    const collected = async (from: Date, to: Date) => {
      const [row] = await tx
        .select({ total: sql<number>`coalesce(sum(${orderPayment.amountCents}), 0)` })
        .from(orderPayment)
        .innerJoin(saleOrder, eq(saleOrder.id, orderPayment.orderId))
        .where(
          and(
            eq(orderPayment.storeId, storeId),
            eq(orderPayment.status, "confirmed"),
            eq(saleOrder.test, false),
            gte(orderPayment.reviewedAt, from),
            lte(orderPayment.reviewedAt, to),
          ),
        )
      return Number(row?.total ?? 0)
    }
    const thisWeek = await collected(weekAgo, now)
    const lastWeek = await collected(twoWeeksAgo, weekAgo)
    const [attended] = await tx
      .select({
        conversations: sql<number>`count(distinct ${conversationMessage.conversationId})`,
        passed: sql<number>`count(distinct ${conversationMessage.conversationId}) filter (where ${conversationMessage.detail} ? 'handoff')`,
      })
      .from(conversationMessage)
      .innerJoin(conversation, eq(conversation.id, conversationMessage.conversationId))
      .where(
        and(
          eq(conversationMessage.storeId, storeId),
          eq(conversationMessage.author, "sofi"),
          isNull(conversationMessage.followUp),
          ne(conversation.channel, "test"),
          gte(conversationMessage.createdAt, weekAgo),
        ),
      )
    return {
      done,
      week: {
        collectedCents: thisWeek,
        previousCents: lastWeek,
        changePercent: lastWeek > 0 ? Math.round(((thisWeek - lastWeek) / lastWeek) * 100) : null,
        conversations: Number(attended?.conversations ?? 0),
        passedToPerson: Number(attended?.passed ?? 0),
      },
    }
  })
}
