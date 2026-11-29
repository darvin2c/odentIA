import { conversation, conversationMessage, type Db, messageAttachment } from "@gestoria/db"
import { and, eq, ne } from "drizzle-orm"
import type { Person } from "./account.js"
import { conversationOwnerIn, saveMessagePhoto } from "./attachments.js"
import type { Storage } from "./files.js"
import { messageAttachmentKey } from "./keys.js"
import { inStore, StoreError } from "./stores.js"
import { photoToKeep } from "./whatsapp.js"

/** Solo los formatos reconocidos por sus bytes se reproducen. Los demás se descargan. */
export function attachmentType(bytes: Uint8Array) {
  const head = Buffer.from(bytes.subarray(0, 16))
  const signature = head.toString("latin1")
  if (signature.startsWith("OggS")) return "audio/ogg"
  if (signature.startsWith("ID3") || (head[0] === 255 && ((head[1] ?? 0) & 0xe0) === 0xe0))
    return "audio/mpeg"
  if (signature.startsWith("RIFF") && signature.slice(8, 12) === "WAVE") return "audio/wav"
  if (signature.slice(4, 8) === "ftyp" && signature.slice(8, 12) === "M4A ") return "audio/mp4"
  if (signature.startsWith("%PDF-")) return "application/pdf"
  return "application/octet-stream"
}

export async function saveChannelMedia(
  db: Db,
  files: Storage,
  storeId: string,
  conversationId: string,
  messageId: string,
  media: { bytes: Uint8Array; mimeType: string; filename: string },
) {
  if (!media.bytes.length || media.bytes.length > 8 * 1024 * 1024) return
  if (media.mimeType.startsWith("image/")) {
    const kept = await photoToKeep(media.bytes)
    if (kept) await saveMessagePhoto(db, files, { storeId, messageId, ...kept })
    return
  }
  const contentType = attachmentType(media.bytes)
  const filename =
    media.filename
      .split(/[\\/]/)
      .pop()
      ?.replace(/[^\p{L}\p{N}_. -]/gu, "")
      .slice(0, 120) || "archivo"
  const objectKey = messageAttachmentKey(
    storeId,
    await conversationOwnerIn(db, storeId, conversationId),
    messageId,
    crypto.randomUUID(),
  )
  await files.put(objectKey, media.bytes, contentType)
  try {
    const [saved] = await db
      .insert(messageAttachment)
      .values({ storeId, messageId, contentType, filename, objectKey })
      .onConflictDoNothing()
      .returning({ id: messageAttachment.messageId })
    if (!saved) await files.remove(objectKey)
  } catch (error) {
    await files.remove(objectKey).catch(() => undefined)
    throw error
  }
}

export async function readAttachment(
  db: Db,
  files: Storage | null | undefined,
  person: Person,
  storeId: string,
  chatId: string,
  messageId: string,
) {
  return inStore(db, person, storeId, "sales.handle", async (tx) => {
    const [row] = await tx
      .select({
        key: messageAttachment.objectKey,
        type: messageAttachment.contentType,
        filename: messageAttachment.filename,
      })
      .from(messageAttachment)
      .innerJoin(conversationMessage, eq(conversationMessage.id, messageAttachment.messageId))
      .innerJoin(conversation, eq(conversation.id, conversationMessage.conversationId))
      .where(
        and(
          eq(messageAttachment.storeId, storeId),
          eq(messageAttachment.messageId, messageId),
          eq(conversation.id, chatId),
          ne(conversation.channel, "test"),
        ),
      )
    if (!row) throw new StoreError(404, "NOT_FOUND", "Ese adjunto ya no está")
    if (!files) throw new StoreError(503, "MEDIA_OFF", "El almacenamiento no está disponible")
    const bytes = await files.get(row.key)
    if (!bytes) throw new StoreError(404, "NOT_FOUND", "Ese archivo ya no está")
    return { bytes, type: row.type, filename: row.filename }
  })
}
