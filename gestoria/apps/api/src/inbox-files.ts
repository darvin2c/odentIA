import { createHash } from "node:crypto"
import { conversation, type Db, messageAttachment } from "@gestoria/db"
import { and, eq, ne } from "drizzle-orm"
import sharp from "sharp"
import type { Person } from "./account.js"
import { conversationOwnerIn } from "./attachments.js"
import { imageType } from "./catalog.js"
import type { Storage } from "./files.js"
import { attend } from "./inbox.js"
import { messageAttachmentKey } from "./keys.js"
import { attachmentType } from "./message-attachments.js"
import { inStore, StoreError } from "./stores.js"

export async function replyWithFile(
  db: Db,
  person: Person,
  storeId: string,
  chatId: string,
  messageId: string,
  file: File,
  files: Storage | null | undefined,
) {
  if (!files) throw new StoreError(503, "MEDIA_OFF", "El almacenamiento no está disponible")
  const owner = await inStore(db, person, storeId, "sales.handle", async (tx) => {
    const [chat] = await tx
      .select({ id: conversation.id })
      .from(conversation)
      .where(
        and(
          eq(conversation.storeId, storeId),
          eq(conversation.id, chatId),
          ne(conversation.channel, "test"),
        ),
      )
    if (!chat) throw new StoreError(404, "NOT_FOUND", "Ese chat ya no está")
    return conversationOwnerIn(tx, storeId, chatId)
  })
  if (!file.size || file.size > 8 * 1024 * 1024)
    throw new StoreError(400, "INVALID_FILE", "Elige un archivo de hasta 8 MB")
  let bytes: Uint8Array = new Uint8Array(await file.arrayBuffer())
  let contentType = attachmentType(bytes)
  if (imageType(bytes)) {
    try {
      bytes = await sharp(bytes, { limitInputPixels: 60_000_000 })
        .rotate()
        .resize({ width: 2048, height: 2048, fit: "inside", withoutEnlargement: true })
        .jpeg({ quality: 85 })
        .toBuffer()
    } catch {
      throw new StoreError(400, "INVALID_IMAGE", "No se pudo leer esa foto")
    }
    contentType = "image/jpeg"
  }
  if (contentType === "application/octet-stream")
    throw new StoreError(400, "INVALID_FILE", "Elige una foto, un audio o un PDF")
  const filename =
    file.name
      .split(/[\\/]/)
      .pop()
      ?.replace(/[^\p{L}\p{N}_. -]/gu, "")
      .slice(0, 120) || "archivo"
  const objectKey = messageAttachmentKey(storeId, owner, messageId, crypto.randomUUID())
  const hash = createHash("sha256").update(bytes).digest("hex")
  await files.put(objectKey, bytes, contentType)
  try {
    const result = await attend(
      db,
      person,
      storeId,
      chatId,
      { action: "reply", id: messageId, text: filename },
      { filename, objectKey, contentType, hash },
    )
    if ("duplicate" in result) await files.remove(objectKey)
    return { ok: true }
  } catch (error) {
    // Una confirmación perdida puede haber guardado la fila. Solo se borra el objeto sin referencia.
    const used = await inStore(db, person, storeId, "sales.handle", (tx) =>
      tx
        .select({ id: messageAttachment.messageId })
        .from(messageAttachment)
        .where(
          and(eq(messageAttachment.storeId, storeId), eq(messageAttachment.objectKey, objectKey)),
        ),
    )
    if (!used.length) await files.remove(objectKey)
    throw error
  }
}
