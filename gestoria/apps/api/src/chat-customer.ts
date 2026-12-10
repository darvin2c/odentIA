import { conversation, conversationCustomerLink, customer, type Db } from "@gestoria/db"
import { and, eq, inArray, sql } from "drizzle-orm"

type ChatChannel = "whatsapp" | "instagram" | "messenger"

const CHANNEL_NAMES: Record<ChatChannel, string> = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  messenger: "Messenger",
}

/** Quién firma lo que hace el canal (no una persona del equipo). */
export const CHANNEL_ACTOR = "canal"

/** El nombre de una ficha cuyo canal no dio nombre: no es un nombre para comparar. */
export const UNNAMED_PREFIX = "Cliente sin nombre de "

/**
 * La clienta de un chat nuevo (omnicanal, como el contacto de las clínicas): nace con el primer
 * mensaje, con el nombre que da el canal. La misma cuenta del canal vuelve siempre al mismo chat
 * (`conversationFor`) y por él a la misma ficha: eso es identidad, no una suposición. Otro canal de
 * la misma persona no se une solo: lo sugiere «¿Es la misma clienta?» y lo decide el equipo. De
 * WhatsApp se anota su número (el canal lo da), que solo sirve para sugerir, nunca une.
 */
export async function customerForChatIn(
  tx: Db,
  storeId: string,
  conversationId: string,
  channel: ChatChannel,
  name: string | null,
  thread: string,
): Promise<string> {
  // El hilo de WhatsApp es «wa:<número>» (`conversationFor`).
  const digits = thread.replace(/^wa:/, "")
  const phone = channel === "whatsapp" && /^[1-9][0-9]{6,14}$/.test(digits) ? `+${digits}` : null
  const [born] = await tx
    .insert(customer)
    .values({
      storeId,
      name: name?.trim().slice(0, 120) || `${UNNAMED_PREFIX}${CHANNEL_NAMES[channel]}`,
      phone,
      createdBy: CHANNEL_ACTOR,
    })
    .returning({ id: customer.id })
  await tx
    .insert(conversationCustomerLink)
    .values({
      storeId,
      conversationId,
      customerId: born!.id,
      verifiedBy: `channel:${channel}`,
    })
    .onConflictDoNothing()
  return born!.id
}

/**
 * Los chats de la tienda que todavía no tienen clienta (los de antes de que naciera con el primer
 * mensaje, o los de la demo): cada uno recibe la suya. No toca los que ya tienen ficha por un pedido
 * ni los comprobados por el equipo.
 */
export async function customersForOldChatsIn(tx: Db, storeId: string): Promise<number> {
  const rows = await tx
    .select({
      id: conversation.id,
      channel: conversation.channel,
      name: conversation.customerName,
      thread: conversation.externalThreadId,
    })
    .from(conversation)
    .where(
      and(
        eq(conversation.storeId, storeId),
        inArray(conversation.channel, ["whatsapp", "instagram", "messenger"]),
        sql`not exists (select 1 from conversation_customer_link l
          where l.store_id = ${conversation.storeId} and l.conversation_id = ${conversation.id})`,
        sql`not exists (select 1 from sale_order o where o.store_id = ${conversation.storeId}
          and o.conversation_id = ${conversation.id} and o.customer_id is not null)`,
      ),
    )
  for (const row of rows)
    await customerForChatIn(
      tx,
      storeId,
      row.id,
      row.channel as ChatChannel,
      row.name,
      row.thread ?? "",
    )
  return rows.length
}
