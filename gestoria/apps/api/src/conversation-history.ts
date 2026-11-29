import {
  conversation,
  conversationCustomerLink,
  conversationMessage,
  type Db,
  saleOrder,
} from "@gestoria/db"
import { and, desc, eq, inArray, ne, sql } from "drizzle-orm"
import { familyIn, ownConversationsIn } from "./customer-profile.js"
import { conversationRecordsIn } from "./customers.js"

export async function recordBusinessReply(
  db: Db,
  storeId: string,
  chatId: string,
  externalId: string,
  text: string,
  channel: string,
) {
  await db.transaction(async (tx) => {
    const linked = await linkedChatsIn(tx as unknown as Db, storeId, chatId)
    for (const id of linked)
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"sofi:" + id}))`)
    const [saved] = await tx
      .insert(conversationMessage)
      .values({
        storeId,
        conversationId: chatId,
        author: "person",
        text: text.slice(0, 4000),
        delivery: "sent_externally",
        actorUserId: "channel:" + channel,
        externalId,
      })
      .onConflictDoNothing()
      .returning({ id: conversationMessage.id })
    if (!saved) return
    await tx
      .update(conversation)
      .set({
        handler: "person",
        closedAt: null,
        humanTookOverAt: new Date(),
        waitingReason: "El equipo respondió desde el canal",
        updatedAt: new Date(),
      })
      .where(and(eq(conversation.storeId, storeId), inArray(conversation.id, linked)))
  })
}

/** Solo hilos de la misma ficha en esta tienda. Una interlocutora puede comprar para varias personas. */
export async function linkedChatsIn(tx: Db, storeId: string, chatId: string) {
  const [source] = await tx
    .select({ channel: conversation.channel })
    .from(conversation)
    .where(and(eq(conversation.storeId, storeId), eq(conversation.id, chatId)))
  if (!source) return []
  // La de prueba y la de la web van solas: ni leen otros chats ni otros las leen.
  if (source.channel === "test" || source.channel === "web") return [chatId]
  const records = await conversationRecordsIn(tx, storeId, chatId)
  if (!records || records.mixed) return [chatId]
  const family = await familyIn(tx, storeId, records.root)
  const ids = await ownConversationsIn(tx, storeId, family)
  const confirmed = await tx
    .select({ id: conversationCustomerLink.conversationId })
    .from(conversationCustomerLink)
    .where(
      and(
        eq(conversationCustomerLink.storeId, storeId),
        inArray(conversationCustomerLink.customerId, family),
      ),
    )
  const candidates = [...new Set([...ids, ...confirmed.map((row) => row.id)])]
  const rows = await tx
    .select({ id: conversation.id })
    .from(conversation)
    .where(
      and(
        eq(conversation.storeId, storeId),
        ne(conversation.channel, "test"),
        ne(conversation.channel, "web"),
        inArray(conversation.id, candidates),
        sql`not exists(select 1 from ${saleOrder} o where o.store_id=${storeId} and o.conversation_id=${conversation.id} and o.customer_id is not null and o.customer_id not in (${sql.join(
          family.map((id) => sql`${id}::uuid`),
          sql`, `,
        )}))`,
        sql`not exists(select 1 from conversation_customer_link l where l.store_id=${storeId} and l.conversation_id=${conversation.id} and l.customer_id not in (${sql.join(
          family.map((id) => sql`${id}::uuid`),
          sql`, `,
        )}))`,
      ),
    )
  return [...new Set([chatId, ...rows.map((row) => row.id)])].sort()
}

/** La base busca en los originales. Al modelo solo le llegan tres fragmentos de texto. */
export async function searchHistoryIn(tx: Db, storeId: string, chatId: string, query: string) {
  const ids = await linkedChatsIn(tx, storeId, chatId)
  const document = sql`to_tsvector('spanish', ${conversationMessage.text})`
  const words = sql`plainto_tsquery('spanish', ${query})`
  return tx
    .select({
      channel: conversation.channel,
      date: conversationMessage.createdAt,
      author: sql<string>`case ${conversationMessage.author} when 'customer' then 'clienta' when 'person' then 'equipo' else 'Sofi' end`,
      excerpt: sql<string>`left(ts_headline('spanish', ${conversationMessage.text}, ${words}, 'MaxWords=30,MinWords=8,MaxFragments=1,StartSel="",StopSel=""'),200)`,
    })
    .from(conversationMessage)
    .innerJoin(conversation, eq(conversation.id, conversationMessage.conversationId))
    .where(
      and(
        eq(conversationMessage.storeId, storeId),
        eq(conversation.storeId, storeId),
        inArray(conversation.id, ids),
        sql`${document} @@ ${words}`,
      ),
    )
    .orderBy(desc(sql`ts_rank(${document},${words})`), desc(conversationMessage.seq))
    .limit(3)
}
