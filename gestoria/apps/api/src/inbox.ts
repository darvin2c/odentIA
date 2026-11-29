import {
  accountCopy,
  conversation,
  conversationMessage,
  type Db,
  storeWhatsapp,
} from "@gestoria/db"
import { and, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { linkedChatsIn } from "./conversation-history.js"
import { inStore, StoreError } from "./stores.js"

export async function inbox(db: Db, person: Person, storeId: string) {
  return inStore(db, person, storeId, "sales.handle", async (tx) => {
    const chats = await tx
      .select({
        id: conversation.id,
        channel: conversation.channel,
        canReply: sql<boolean>`${conversation.channelAccountId} is not null`,
        name: conversation.customerName,
        handler: conversation.handler,
        assignedTo: accountCopy.name,
        reason: conversation.waitingReason,
        closedAt: conversation.closedAt,
        updatedAt: conversation.updatedAt,
      })
      .from(conversation)
      .leftJoin(accountCopy, eq(accountCopy.userId, conversation.assignedUserId))
      .where(and(eq(conversation.storeId, storeId), ne(conversation.channel, "test")))
      .orderBy(desc(conversation.updatedAt), desc(conversation.id))
    const [line] = await tx
      .select({ id: storeWhatsapp.storeId })
      .from(storeWhatsapp)
      .where(eq(storeWhatsapp.storeId, storeId))
    return { chats, connected: Boolean(line) }
  })
}

export const inboxAction = z.discriminatedUnion("action", [
  z.object({ action: z.literal("take") }),
  z.object({ action: z.literal("close") }),
  z.object({ action: z.literal("return") }),
  z.object({ action: z.literal("reply"), id: z.uuid(), text: z.string().trim().min(1).max(4000) }),
])

export async function attend(
  db: Db,
  person: Person,
  storeId: string,
  chatId: string,
  action: z.infer<typeof inboxAction>,
) {
  return inStore(db, person, storeId, "sales.handle", async (tx) => {
    if (!z.uuid().safeParse(chatId).success)
      throw new StoreError(404, "NOT_FOUND", "Ese chat ya no está")
    const where = and(
      eq(conversation.storeId, storeId),
      eq(conversation.id, chatId),
      ne(conversation.channel, "test"),
    )
    const [found] = await tx
      .select({ id: conversation.id, accountId: conversation.channelAccountId })
      .from(conversation)
      .where(where)
    if (!found) throw new StoreError(404, "NOT_FOUND", "Ese chat ya no está")
    if (action.action === "reply" && !found.accountId)
      throw new StoreError(
        409,
        "NO_DESTINATION",
        "Este chat conserva el historial. Responde en el chat de la cuenta verificada.",
      )
    // El mismo candado que answer: una respuesta en curso termina antes del relevo.
    const linked = await linkedChatsIn(tx, storeId, chatId)
    for (const id of linked)
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"sofi:" + id}))`)
    if (action.action === "reply") {
      const [saved] = await tx
        .insert(conversationMessage)
        .values({
          id: action.id,
          storeId,
          conversationId: chatId,
          author: "person",
          actorUserId: person.userId,
          text: action.text,
          delivery: "unsent",
        })
        .onConflictDoNothing()
        .returning({ id: conversationMessage.id })
      if (!saved) {
        const [existing] = await tx
          .select({ id: conversationMessage.id })
          .from(conversationMessage)
          .where(
            and(
              eq(conversationMessage.storeId, storeId),
              eq(conversationMessage.conversationId, chatId),
              eq(conversationMessage.id, action.id),
              eq(conversationMessage.actorUserId, person.userId),
              eq(conversationMessage.text, action.text),
            ),
          )
        if (!existing) throw new StoreError(409, "CONFLICT", "No se pudo guardar esta respuesta")
        return { ok: true }
      }
    }
    const human = action.action === "reply" || action.action === "take"
    if (linked.length > 1 && action.action !== "close") {
      await tx
        .update(conversation)
        .set({
          handler: human ? "person" : "sofi",
          assignedUserId: human ? person.userId : null,
          ...(human ? { humanTookOverAt: new Date() } : {}),
          waitingReason: null,
        })
        .where(
          and(
            eq(conversation.storeId, storeId),
            inArray(conversation.id, linked),
            isNull(conversation.closedAt),
          ),
        )
    }
    await tx
      .update(conversation)
      .set({
        handler: action.action === "return" ? "sofi" : "person",
        assignedUserId: human ? person.userId : null,
        ...(action.action !== "return" ? { humanTookOverAt: new Date() } : {}),
        waitingReason: null,
        closedAt: action.action === "close" ? new Date() : null,
        updatedAt: new Date(),
      })
      .where(where)
    return { ok: true }
  })
}
