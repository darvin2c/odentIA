import {
  conversationMessage,
  conversationPhoto,
  type Db,
  orderPayment,
  saleOrder,
  storeImage,
  storePaymentQr,
} from "@gestoria/db"
import { and, asc, eq, isNotNull, isNull, notInArray } from "drizzle-orm"
import { conversationOwnerIn, paymentOwnerOf } from "./adjuntos.js"
import type { Buckets, Storage } from "./archivos.js"
import { brandImageKey, messageAttachmentKey, paymentQrKey, paymentReceiptKey } from "./claves.js"
import { moveStoredPhotos } from "./medios.js"

/**
 * La mudanza de lo que todavía guarda bytes en la base (ADR 0236 y 0246): las fotos del producto,
 * el logo y la portada, el QR, la captura de cada pago y la foto de la clienta en un mensaje. Cada
 * vuelta toma unas pocas de cada una, las sube a su bucket y su clave y, recién entonces, deja los
 * bytes vacíos en la misma fila (solo si nadie la cambió mientras tanto; si no, borra lo subido).
 * Se puede correr las veces que haga falta: lo ya mudado no tiene bytes y no se vuelve a tomar.
 *
 * Corre con el dueño de la base, al arrancar el servidor y cada minuto, en un solo servidor a la
 * vez (`index.ts`). Lo que no se puede subir se deja como está (se sigue viendo desde la base) y
 * no se vuelve a probar hasta que el servidor arranque otra vez: no tapa a lo demás.
 */

/** Lo que no se pudo subir en esta vida del servidor, por tabla. */
const stuck = {
  image: new Set<string>(),
  qr: new Set<string>(),
  payment: new Set<string>(),
  photo: new Set<string>(),
}

type Moved = { moved: number; failed: number; more: boolean }

/** Sube, guarda la clave y, si la fila ya no estaba igual, borra lo subido. */
async function moveOne(
  files: Storage,
  key: string,
  bytes: Uint8Array,
  type: string,
  save: () => Promise<boolean>,
) {
  await files.put(key, bytes, type)
  let saved = false
  try {
    saved = await save()
  } finally {
    if (!saved) await files.remove(key).catch(() => undefined)
  }
  return saved
}

async function each<T extends { id: string }>(
  rows: T[],
  failed: Set<string>,
  move: (row: T) => Promise<boolean>,
  batch: number,
): Promise<Moved> {
  let moved = 0
  let failures = 0
  for (const row of rows) {
    try {
      if (await move(row)) moved++
    } catch (error) {
      failures++
      failed.add(row.id)
      console.error("gestoria-api: no se pudo pasar un archivo al almacenamiento", row.id, error)
    }
  }
  return { moved, failed: failures, more: rows.length === batch }
}

/** El logo y la portada de cada tienda, al bucket de la tienda. */
export async function moveStoreImages(ownerDb: Db, store: Storage, batch = 20): Promise<Moved> {
  const rows = await ownerDb
    .select({
      storeId: storeImage.storeId,
      kind: storeImage.kind,
      contentType: storeImage.contentType,
      content: storeImage.content,
    })
    .from(storeImage)
    .where(isNotNull(storeImage.content))
    .limit(batch * 2)
  const pending = rows
    .map((r) => ({ ...r, id: `${r.storeId}:${r.kind}` }))
    .filter((r) => !stuck.image.has(r.id))
    .slice(0, batch)
  return each(
    pending,
    stuck.image,
    (row) => {
      const key = brandImageKey(
        row.storeId,
        row.kind === "portada" ? "cover" : "logo",
        crypto.randomUUID(),
      )
      return moveOne(store, key, new Uint8Array(row.content!), row.contentType, async () => {
        const done = await ownerDb
          .update(storeImage)
          .set({ objectKey: key, content: null })
          .where(
            and(
              eq(storeImage.storeId, row.storeId),
              eq(storeImage.kind, row.kind),
              isNotNull(storeImage.content),
            ),
          )
          .returning({ kind: storeImage.kind })
        return done.length > 0
      })
    },
    batch,
  )
}

/** El QR de cada medio de pago, al bucket de la tienda. */
export async function movePaymentQrs(ownerDb: Db, store: Storage, batch = 20): Promise<Moved> {
  const rows = await ownerDb
    .select({
      id: storePaymentQr.methodId,
      storeId: storePaymentQr.storeId,
      contentType: storePaymentQr.contentType,
      content: storePaymentQr.content,
    })
    .from(storePaymentQr)
    .where(
      and(
        isNotNull(storePaymentQr.content),
        stuck.qr.size ? notInArray(storePaymentQr.methodId, [...stuck.qr]) : undefined,
      ),
    )
    .limit(batch)
  return each(
    rows,
    stuck.qr,
    (row) => {
      const key = paymentQrKey(row.storeId, row.id, crypto.randomUUID())
      return moveOne(store, key, new Uint8Array(row.content!), row.contentType, async () => {
        const done = await ownerDb
          .update(storePaymentQr)
          .set({ objectKey: key, content: null })
          .where(and(eq(storePaymentQr.methodId, row.id), isNotNull(storePaymentQr.content)))
          .returning({ id: storePaymentQr.methodId })
        return done.length > 0
      })
    },
    batch,
  )
}

/**
 * La captura de cada pago, al bucket de las clientas, en la carpeta de la clienta del pedido. La
 * huella ya estaba (la calculaba la base) y no cambia.
 */
export async function movePaymentPhotos(
  ownerDb: Db,
  attachments: Storage,
  batch = 20,
): Promise<Moved> {
  const rows = await ownerDb
    .select({
      id: orderPayment.id,
      storeId: orderPayment.storeId,
      photo: orderPayment.photo,
      photoType: orderPayment.photoType,
      orderId: saleOrder.id,
      customerId: saleOrder.customerId,
      conversationId: saleOrder.conversationId,
      test: saleOrder.test,
    })
    .from(orderPayment)
    .innerJoin(saleOrder, eq(saleOrder.id, orderPayment.orderId))
    .where(
      and(
        isNotNull(orderPayment.photo),
        stuck.payment.size ? notInArray(orderPayment.id, [...stuck.payment]) : undefined,
      ),
    )
    .orderBy(asc(orderPayment.createdAt))
    .limit(batch)
  return each(
    rows,
    stuck.payment,
    (row) => {
      const owner = paymentOwnerOf({ ...row, id: row.orderId })
      const key = paymentReceiptKey(row.storeId, owner, row.id, crypto.randomUUID())
      return moveOne(attachments, key, new Uint8Array(row.photo!), row.photoType!, async () => {
        const done = await ownerDb
          .update(orderPayment)
          .set({ photoKey: key, photo: null })
          .where(and(eq(orderPayment.id, row.id), isNotNull(orderPayment.photo)))
          .returning({ id: orderPayment.id })
        return done.length > 0
      })
    },
    batch,
  )
}

/** La foto de la clienta en cada mensaje, al bucket de las clientas, en la carpeta de quien escribe. */
export async function moveMessagePhotos(
  ownerDb: Db,
  attachments: Storage,
  batch = 20,
): Promise<Moved> {
  const rows = await ownerDb
    .select({
      id: conversationPhoto.id,
      storeId: conversationPhoto.storeId,
      messageId: conversationPhoto.messageId,
      contentType: conversationPhoto.contentType,
      data: conversationPhoto.data,
      conversationId: conversationMessage.conversationId,
    })
    .from(conversationPhoto)
    .innerJoin(conversationMessage, eq(conversationMessage.id, conversationPhoto.messageId))
    .where(
      and(
        isNotNull(conversationPhoto.data),
        isNull(conversationPhoto.objectKey),
        stuck.photo.size ? notInArray(conversationPhoto.id, [...stuck.photo]) : undefined,
      ),
    )
    .orderBy(asc(conversationPhoto.createdAt))
    .limit(batch)
  return each(
    rows,
    stuck.photo,
    async (row) => {
      const owner = await conversationOwnerIn(ownerDb, row.storeId, row.conversationId)
      const key = messageAttachmentKey(row.storeId, owner, row.messageId, row.id)
      return moveOne(attachments, key, new Uint8Array(row.data!), row.contentType, async () => {
        const done = await ownerDb
          .update(conversationPhoto)
          .set({ objectKey: key, data: null })
          .where(and(eq(conversationPhoto.id, row.id), isNotNull(conversationPhoto.data)))
          .returning({ id: conversationPhoto.id })
        return done.length > 0
      })
    },
    batch,
  )
}

/** Una vuelta de la mudanza entera: cuántos pasaron, cuántos no y si queda más. */
export async function moveStoredFiles(ownerDb: Db, buckets: Buckets, batch = 20) {
  const runs = [
    await moveStoredPhotos(ownerDb, buckets.store, batch),
    await moveStoreImages(ownerDb, buckets.store, batch),
    await movePaymentQrs(ownerDb, buckets.store, batch),
    await movePaymentPhotos(ownerDb, buckets.attachments, batch),
    await moveMessagePhotos(ownerDb, buckets.attachments, batch),
  ]
  return {
    moved: runs.reduce((n, r) => n + r.moved, 0),
    failed: runs.reduce((n, r) => n + r.failed, 0),
    more: runs.some((r) => r.more),
  }
}
