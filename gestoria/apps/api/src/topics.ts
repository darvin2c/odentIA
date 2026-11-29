import {
  conversation,
  conversationMessage,
  conversationTopic,
  type Db,
  saleOrder,
  saleOrderLine,
} from "@gestoria/db"
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { agentName } from "./agent.js"
import { firstPhotosIn, logEvent, namesOf, pad } from "./orders.js"
import { can, type StoreSeat } from "./permissions.js"
import { inStore, StoreError } from "./stores.js"

/**
 * Los reclamos que Sofi pasa a una persona como un tema (`conversation_topic`, ADR 0243): la
 * conversación sigue con ella; el tema lo ve y lo cierra una persona (`sales.handle`) con lo que
 * se resolvió, escrito. Sofi no cierra temas: la base no la deja.
 */

const MESSAGES = 40

/** Lo que se resolvió: lo escribe quien cierra el tema. */
export const topicCloseInput = z.object({
  resolution: z.string().trim().min(3, "Escribe qué se resolvió").max(300, "Máximo 300 caracteres"),
})

type TopicRow = typeof conversationTopic.$inferSelect

async function topicIn(tx: Db, storeId: string, topicId: string) {
  if (!z.uuid().safeParse(topicId).success)
    throw new StoreError(404, "NOT_FOUND", "Ese tema ya no está")
  const [row] = await tx
    .select()
    .from(conversationTopic)
    .where(and(eq(conversationTopic.id, topicId), eq(conversationTopic.storeId, storeId)))
  if (!row) throw new StoreError(404, "NOT_FOUND", "Ese tema ya no está")
  return row
}

/** El tema como lo ve quien lo abre: el motivo, lo que dijo, el pedido y la conversación. */
async function topicDetailIn(tx: Db, storeId: string, topic: TopicRow) {
  const [order] = topic.orderId
    ? await tx.select().from(saleOrder).where(eq(saleOrder.id, topic.orderId))
    : []
  const [chat] = await tx
    .select({ customerName: conversation.customerName })
    .from(conversation)
    .where(eq(conversation.id, topic.conversationId))
  const [firstLine] = order
    ? await tx
        .select({ productId: saleOrderLine.productId })
        .from(saleOrderLine)
        .where(eq(saleOrderLine.orderId, order.id))
        .orderBy(asc(saleOrderLine.position))
        .limit(1)
    : []
  const photos = firstLine
    ? await firstPhotosIn(tx, storeId, [firstLine.productId])
    : new Map<string, string>()
  // Lo último de la conversación, en orden: lo que Sofi sumó al tema va marcado.
  const messages = (
    await tx
      .select({
        id: conversationMessage.id,
        author: conversationMessage.author,
        text: conversationMessage.text,
        at: conversationMessage.createdAt,
      })
      .from(conversationMessage)
      .where(eq(conversationMessage.conversationId, topic.conversationId))
      .orderBy(desc(conversationMessage.seq))
      .limit(MESSAGES)
  ).reverse()
  const names = await namesOf(tx, [topic.createdBy, topic.closedBy])
  const who = (id: string) => agentName(id) ?? names.get(id) ?? "Alguien del equipo"
  const asked = new Set(topic.askedMessageIds)
  return {
    id: topic.id,
    reason: topic.reason,
    said: topic.said,
    createdAt: topic.createdAt,
    createdBy: who(topic.createdBy),
    closed:
      topic.closedAt && topic.closedBy
        ? { name: who(topic.closedBy), at: topic.closedAt, resolution: topic.resolution }
        : null,
    conversationId: topic.conversationId,
    customer: order?.customerName ?? chat?.customerName ?? null,
    order: order
      ? {
          id: order.id,
          number: pad(order.number),
          photoId: firstLine ? (photos.get(firstLine.productId) ?? null) : null,
        }
      : null,
    messages: messages.map((m) => ({ ...m, asked: asked.has(m.id) })),
  }
}

export async function topicDetail(appDb: Db, person: Person, storeId: string, topicId: string) {
  return inStore(appDb, person, storeId, "sales.handle", async (tx) =>
    topicDetailIn(tx, storeId, await topicIn(tx, storeId, topicId)),
  )
}

/** «Cerrar el tema»: queda a nombre de quien lo cierra, con lo que se resolvió. Una vez. */
export async function closeTopic(
  appDb: Db,
  person: Person,
  storeId: string,
  topicId: string,
  input: z.infer<typeof topicCloseInput>,
) {
  return inStore(appDb, person, storeId, "sales.handle", async (tx) => {
    // Sin tomarlo: la regla de la base solo deja tomar (y cambiar) un tema abierto; el cierre de
    // abajo vale una vez.
    const topic = await topicIn(tx, storeId, topicId)
    if (topic.closedAt)
      throw new StoreError(409, "TOPIC_CLOSED", "Ese tema ya está cerrado. Recarga para verlo.")
    const [closed] = await tx
      .update(conversationTopic)
      .set({ closedBy: person.userId, closedAt: sql`now()`, resolution: input.resolution })
      .where(and(eq(conversationTopic.id, topic.id), isNull(conversationTopic.closedAt)))
      .returning()
    if (!closed)
      throw new StoreError(409, "TOPIC_CLOSED", "Ese tema ya está cerrado. Recarga para verlo.")
    // En la historia del pedido, si el reclamo es de uno.
    if (topic.orderId)
      await logEvent(tx, storeId, topic.orderId, person.userId, "return_case", {
        step: "topic_closed",
        topic: topic.reason,
        resolution: input.resolution,
      })
    return topicDetailIn(tx, storeId, closed)
  })
}

/** «Te toca»: los reclamos abiertos, para quien atiende. */
export interface TopicToDo {
  kind: "topic"
  when: "today"
  topicId: string
  orderId: string | null
  number: string | null
  customer: string | null
  reason: string
  said: string | null
  photoId: string | null
  at: Date
}

export async function topicsToDoIn(
  tx: Db,
  storeId: string,
  seat: StoreSeat,
  orderId?: string,
): Promise<TopicToDo[]> {
  if (!can(seat, "sales.handle")) return []
  const rows = await tx
    .select({
      id: conversationTopic.id,
      reason: conversationTopic.reason,
      said: conversationTopic.said,
      createdAt: conversationTopic.createdAt,
      orderId: conversationTopic.orderId,
      number: saleOrder.number,
      orderCustomer: saleOrder.customerName,
      chatCustomer: conversation.customerName,
    })
    .from(conversationTopic)
    .leftJoin(saleOrder, eq(saleOrder.id, conversationTopic.orderId))
    .innerJoin(conversation, eq(conversation.id, conversationTopic.conversationId))
    .where(
      and(
        eq(conversationTopic.storeId, storeId),
        isNull(conversationTopic.closedAt),
        orderId ? eq(conversationTopic.orderId, orderId) : undefined,
      ),
    )
    .orderBy(asc(conversationTopic.createdAt))
  const orderIds = rows.flatMap((r) => (r.orderId ? [r.orderId] : []))
  const firsts = orderIds.length
    ? await tx
        .selectDistinctOn([saleOrderLine.orderId], {
          orderId: saleOrderLine.orderId,
          productId: saleOrderLine.productId,
        })
        .from(saleOrderLine)
        .where(inArray(saleOrderLine.orderId, orderIds))
        .orderBy(saleOrderLine.orderId, asc(saleOrderLine.position))
    : []
  const productOf = new Map(firsts.map((f) => [f.orderId, f.productId]))
  const photos = await firstPhotosIn(tx, storeId, [...new Set(productOf.values())])
  return rows.map((r) => {
    const product = r.orderId ? productOf.get(r.orderId) : undefined
    return {
      kind: "topic" as const,
      when: "today" as const,
      topicId: r.id,
      orderId: r.orderId,
      number: r.number === null ? null : pad(r.number),
      customer: r.orderCustomer ?? r.chatCustomer ?? null,
      reason: r.reason,
      said: r.said,
      photoId: product ? (photos.get(product) ?? null) : null,
      at: r.createdAt,
    }
  })
}
