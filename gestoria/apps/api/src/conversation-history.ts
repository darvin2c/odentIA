import { conversation, conversationMessage, type Db } from "@gestoria/db"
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
  if (source.channel === "test") return [chatId]
  const records = await conversationRecordsIn(tx, storeId, chatId)
  if (!records || records.mixed) return [chatId]
  const family = await familyIn(tx, storeId, records.root)
  const ids = await ownConversationsIn(tx, storeId, family)
  const rows = await tx
    .select({ id: conversation.id })
    .from(conversation)
    .where(
      and(
        eq(conversation.storeId, storeId),
        ne(conversation.channel, "test"),
        inArray(conversation.id, ids),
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
