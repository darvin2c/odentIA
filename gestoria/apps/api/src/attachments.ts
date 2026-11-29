import {
  conversation,
  conversationMessage,
  conversationPhoto,
  type Db,
  type PhotoType,
} from "@gestoria/db"
import { and, eq } from "drizzle-orm"
import { conversationRecordsIn } from "./customers.js"
import { type Storage, sha256Of } from "./files.js"
import { type ConversationOwner, messageAttachmentKey, type PaymentOwner } from "./keys.js"

/**
 * Lo de las clientas en su bucket (ADR 0246): de quién es cada cosa que llega y cómo se lee. Lo
 * usan la foto que llega por WhatsApp, la de «Probar a Sofi», la captura de un pago y la mudanza de
 * lo que todavía estaba en la base.
 */

/**
 * De quién es lo que llega en una conversación: la ficha propia del último pedido con ficha de ese
 * chat (la clienta, como la ve `conversationRecordsIn`); si no hay, o si los pedidos son de familias
 * distintas (quien escribe puede no ser la clienta), de la conversación; y lo de «Probar a Sofi»,
 * de la prueba. Nunca se busca a la clienta por el teléfono ni por el nombre.
 */
export async function conversationOwnerIn(
  db: Db,
  storeId: string,
  conversationId: string,
): Promise<ConversationOwner> {
  const [row] = await db
    .select({ channel: conversation.channel })
    .from(conversation)
    .where(and(eq(conversation.id, conversationId), eq(conversation.storeId, storeId)))
  if (row?.channel === "prueba") return { conversationId, test: true }
  const records = await conversationRecordsIn(db, storeId, conversationId)
  return records && !records.mixed ? { customerId: records.own } : { conversationId, test: false }
}

/** De quién es un pago: la ficha del pedido, la prueba (con su conversación) o el pedido sin ficha. */
export function paymentOwnerOf(order: {
  id: string
  customerId: string | null
  conversationId: string | null
  test: boolean
}): PaymentOwner {
  if (order.test && order.conversationId)
    return { conversationId: order.conversationId, test: true }
  if (order.customerId) return { customerId: order.customerId }
  return { orderId: order.id }
}

/**
 * Guarda la foto que mandó la clienta con un mensaje (WhatsApp o la de «Probar a Sofi»): primero
 * en el bucket de las clientas, en la carpeta de quien escribe, y después su fila, con el dueño de
 * la base (la escribe el sistema). Si la fila ya estaba (un aviso repetido), se borra lo subido.
 */
export async function saveMessagePhoto(
  ownerDb: Db,
  files: Storage,
  photo: { storeId: string; messageId: string; type: PhotoType; bytes: Uint8Array },
) {
  const [message] = await ownerDb
    .select({ conversationId: conversationMessage.conversationId })
    .from(conversationMessage)
    .where(
      and(
        eq(conversationMessage.id, photo.messageId),
        eq(conversationMessage.storeId, photo.storeId),
      ),
    )
  if (!message) return null
  const owner = await conversationOwnerIn(ownerDb, photo.storeId, message.conversationId)
  const id = crypto.randomUUID()
  const key = messageAttachmentKey(photo.storeId, owner, photo.messageId, id)
  await files.put(key, photo.bytes, photo.type)
  try {
    const saved = await ownerDb
      .insert(conversationPhoto)
      .values({
        id,
        storeId: photo.storeId,
        messageId: photo.messageId,
        contentType: photo.type,
        objectKey: key,
        sha256: sha256Of(photo.bytes),
      })
      .onConflictDoNothing()
      .returning({ id: conversationPhoto.id })
    if (saved.length === 0) await files.remove(key)
    return saved[0]?.id ?? null
  } catch (error) {
    await files.remove(key).catch(() => undefined)
    throw error
  }
}
