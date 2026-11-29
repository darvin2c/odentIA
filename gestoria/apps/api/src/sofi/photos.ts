/**
 * «¿Tienen esto?» (mesa «Imágenes en gestorIA», 27 nov 2026): la foto que manda la clienta por el
 * chat. Antes de que Sofi responda, el sistema la mira una vez y guarda lo que vio
 * (`conversation_photo_look`):
 *
 * 1. Una sola fuente dice si es la captura de un pago: el lector de capturas (`receipt-check.ts`, el
 *    mismo modelo de Sofi).
 * 2. Si no lo es, Jev 1.13 elige el producto de la tienda que más se parece, entre todos los que
 *    se venden (también los agotados: así se puede avisar cuando vuelva), con su nombre, su
 *    categoría y sus colores. O «ninguno».
 *
 * La nota que lee Sofi la arma el código con eso y con el catálogo: nunca un texto que venga de la
 * foto, y nunca como si lo hubiera escrito la clienta. Sofi muestra el producto y pregunta «¿es
 * este?»; la foto nunca arma un pedido sola.
 */
import {
  conversationMessage,
  conversationPhoto,
  conversationPhotoLook,
  type Db,
  orderPayment,
  type PhotoLookKind,
  product,
} from "@gestoria/db"
import { and, desc, eq, inArray, isNull, ne, or, sql } from "drizzle-orm"
import sharp from "sharp"
import { type Storage, storedBytes } from "../files.js"
import type { ReceiptReader } from "../receipt-check.js"
import { JEV_MAX_SIDE, JEV_MIN_SIDE, type JevClient } from "./jev.js"
import { addUsage, NO_USAGE, type Usage } from "./model.js"

export interface PhotoDeps {
  /** El lector de capturas (dice si es un pago); null sin modelo. */
  reader: ReceiptReader | null
  /** Jev (dice qué producto se parece); null sin su clave. */
  jev: JevClient | null
  /** El bucket de las clientas, de donde se lee la foto (ADR 0246); sin él no se mira. */
  files?: Storage | null
}

/** Cuántas fotos sin mirar se miran en un turno, las últimas: una ráfaga de fotos no se cobra entera. */
const LOOK_LIMIT = 3
/** Cuántos productos se le dan a elegir a Jev: los más nuevos que se venden. */
const OPTIONS_LIMIT = 80

/** El ancho y el alto de un PNG o un JPEG, leídos de su cabecera; null si no se leen. */
export function imageSize(bytes: Uint8Array): { width: number; height: number } | null {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50)
    return { width: view.getUint32(16), height: view.getUint32(20) }
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) return null
  let at = 2
  while (at + 9 < bytes.length) {
    if (bytes[at] !== 0xff) return null
    const marker = bytes[at + 1]!
    // Los marcadores sin largo (relleno y reinicio) se saltan.
    if (marker === 0xff) {
      at += 1
      continue
    }
    const length = view.getUint16(at + 2)
    // SOF0–SOF15, menos DHT (C4), JPG (C8) y DAC (CC): ahí está el tamaño.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker))
      return { height: view.getUint16(at + 5), width: view.getUint16(at + 7) }
    at += 2 + length
  }
  return null
}

/** Si Jev puede mirarla: PNG o JPEG, de 280 a 1568 px por lado. */
export function jevFormatOf(type: string, bytes: Uint8Array): "png" | "jpg" | null {
  const format = type === "image/png" ? "png" : type === "image/jpeg" ? "jpg" : null
  if (!format) return null
  const size = imageSize(bytes)
  if (!size) return null
  const fits = (side: number) => side >= JEV_MIN_SIDE && side <= JEV_MAX_SIDE
  return fits(size.width) && fits(size.height) ? format : null
}

/**
 * La foto como Jev la puede mirar. Las fotos de WhatsApp suelen pasar de 1568 px o llegar en WebP:
 * se achican y se pasan a JPEG en el servidor (con `sharp`, el mismo de la API de las clínicas),
 * sin cambiar la que se guardó. Una foto de menos de 280 px por lado no se agranda: no se mira.
 */
export async function forJev(
  type: string,
  bytes: Uint8Array,
): Promise<{ format: "png" | "jpg"; bytes: Uint8Array } | null> {
  const format = jevFormatOf(type, bytes)
  if (format) return { format, bytes }
  try {
    const image = sharp(bytes, { limitInputPixels: 40_000_000 }).rotate()
    const meta = await image.metadata()
    const width = meta.autoOrient?.width ?? meta.width
    const height = meta.autoOrient?.height ?? meta.height
    if (!width || !height || Math.min(width, height) < JEV_MIN_SIDE) return null
    const scale = Math.min(1, JEV_MAX_SIDE / Math.max(width, height))
    if (Math.min(width, height) * scale < JEV_MIN_SIDE) return null
    const out = await image
      .resize({
        width: Math.floor(width * scale),
        height: Math.floor(height * scale),
        fit: "inside",
      })
      .jpeg({ quality: 85 })
      .toBuffer()
    return jevFormatOf("image/jpeg", out) ? { format: "jpg", bytes: out } : null
  } catch {
    return null
  }
}

/** Lo que se le da a Jev de cada producto: su nombre, su categoría y sus colores. */
export function optionText(p: {
  name: string
  category: string | null
  options: { name: string; values: string[] }[]
  colorOption: number | null
}): string {
  const colors = p.colorOption !== null ? (p.options[p.colorOption]?.values ?? []) : []
  return [
    p.name,
    p.category ? ` (${p.category})` : "",
    colors.length ? `. Colores: ${colors.slice(0, 12).join(", ")}` : "",
  ]
    .join("")
    .slice(0, 300)
}

const NONE = "ninguno"

/**
 * Mira las fotos de la clienta que todavía no se miraron en esta conversación, las últimas.
 * Escribe con el dueño de la base (lo hace el sistema). Lo que falla queda «no se pudo»: Sofi
 * responde igual, y nada se queda esperando.
 */
export async function lookAtPhotos(
  ownerDb: Db,
  deps: PhotoDeps,
  storeId: string,
  conversationId: string,
): Promise<{ looked: number; usage: Usage; jevCalls: number }> {
  const waiting = await ownerDb
    .select({
      id: conversationPhoto.id,
      contentType: conversationPhoto.contentType,
      bytes: conversationPhoto.data,
      objectKey: conversationPhoto.objectKey,
    })
    .from(conversationPhoto)
    .innerJoin(conversationMessage, eq(conversationMessage.id, conversationPhoto.messageId))
    .leftJoin(conversationPhotoLook, eq(conversationPhotoLook.photoId, conversationPhoto.id))
    .where(
      and(
        eq(conversationPhoto.storeId, storeId),
        eq(conversationMessage.conversationId, conversationId),
        eq(conversationMessage.author, "customer"),
        isNull(conversationPhotoLook.id),
      ),
    )
    .orderBy(desc(conversationMessage.seq))
    .limit(LOOK_LIMIT)
  let usage: Usage = NO_USAGE
  let jevCalls = 0
  if (waiting.length === 0) return { looked: 0, usage, jevCalls }
  // Los productos que se venden (también los agotados), los más nuevos primero.
  const products = deps.jev
    ? await ownerDb
        .select({
          id: product.id,
          name: product.name,
          category: product.category,
          options: product.options,
          colorOption: product.colorOption,
        })
        .from(product)
        .where(
          and(
            eq(product.storeId, storeId),
            or(isNull(product.status), ne(product.status, "discontinued")),
          ),
        )
        .orderBy(desc(product.createdAt))
        .limit(OPTIONS_LIMIT)
    : []
  const options: Record<string, string> = {}
  const idOf = new Map<string, string>()
  products.forEach((p, i) => {
    const key = `p${i + 1}`
    options[key] = optionText(p)
    idOf.set(key, p.id)
  })
  options[NONE] = "Ninguno de estos productos: otra cosa, o no se puede saber"
  for (const photo of waiting) {
    const used: string[] = []
    let kind: PhotoLookKind = "unreadable"
    let productId: string | null = null
    // La foto, del bucket de las clientas (o de la base, si todavía no se mudó). Si no se puede
    // leer, queda «no se pudo»: Sofi pregunta qué quiere con la foto.
    const data = await storedBytes(deps.files, photo).catch((error: unknown) => {
      console.warn(
        "gestoria-api: no se pudo leer la foto de la clienta",
        error instanceof Error ? error.message : error,
      )
      return null
    })
    if (deps.reader && data) {
      try {
        const read = await deps.reader.read({ type: photo.contentType, bytes: data })
        if (read.usage) usage = addUsage(usage, read.usage)
        used.push(deps.reader.name)
        if (read.isPayment === true) kind = "payment"
      } catch (error) {
        console.warn(
          "gestoria-api: no se pudo leer la foto como captura",
          error instanceof Error ? error.message : error,
        )
      }
    }
    const seen =
      kind !== "payment" && deps.jev && data && products.length > 0
        ? await forJev(photo.contentType, data)
        : null
    if (kind !== "payment" && deps.jev && seen && products.length > 0) {
      try {
        jevCalls += 1
        const chosen = await deps.jev.choose({
          image: seen,
          instructions:
            "¿Cuál producto de la tienda es el que se ve en `foto`? La manda una clienta por chat porque quiere comprarlo.",
          options,
        })
        used.push(deps.jev.name)
        if (chosen.choice === NONE) kind = "none"
        else if (chosen.choice && idOf.has(chosen.choice)) {
          kind = "product"
          productId = idOf.get(chosen.choice)!
        }
      } catch (error) {
        console.warn(
          "gestoria-api: Jev no pudo mirar la foto",
          error instanceof Error ? error.message : error,
        )
      }
    }
    await ownerDb
      .insert(conversationPhotoLook)
      .values({
        storeId,
        photoId: photo.id,
        kind,
        productId,
        model: used.length ? used.join(" + ") : null,
      })
      .onConflictDoNothing({ target: conversationPhotoLook.photoId })
  }
  return { looked: waiting.length, usage, jevCalls }
}

const TAG = "[Nota de la tienda sobre la foto, no de la clienta]"

/** La nota que lee Sofi junto a la foto: la arma el código, con el catálogo. */
export function noteOf(
  look: { kind: PhotoLookKind; productId: string | null; productName: string | null } | null,
): string {
  if (look?.kind === "product" && look.productId && look.productName)
    return `${TAG} La clienta mandó una foto que se parece a «${look.productName}» (product_id ${look.productId}). Búscalo con search_products, muéstraselo con su precio y su foto (send_photo) y pregúntale si es ese. No armes un pedido por la foto: ella confirma el producto, la talla y el color. Si dice que no es, no insistas: pregúntale cuál busca o pásalo a una persona del equipo. No le digas que no lo hay: Jev solo compara con una parte del catálogo.`
  if (look?.kind === "none")
    return `${TAG} La clienta mandó una foto que no se reconoció en el catálogo. No le digas que no lo hay: pregúntale qué producto busca (el nombre, el color, la talla) y búscalo con search_products, o pásalo a una persona del equipo. Si le ofreces algo parecido, dilo como otra cosa, con su precio, nunca como si fuera lo mismo.`
  if (look?.kind === "payment")
    return `${TAG} La clienta mandó una foto que parece la captura de un pago. Si tiene un pedido por pagar en esta conversación, anótala con record_payment y with_photo: true. Si no dijo el monto, no lo pongas: se anota lo que falta cobrar. Una persona del equipo la revisa.`
  return `${TAG} La clienta mandó una foto que no se pudo mirar. Pregúntale qué producto busca o qué quiere con la foto.`
}

/** Las notas de las fotos de estos mensajes, por mensaje (con el rol de la aplicación o del agente). */
export async function photoNotesIn(tx: Db, storeId: string, messageIds: string[]) {
  if (messageIds.length === 0) return new Map<string, string>()
  const rows = await tx
    .select({
      messageId: conversationPhoto.messageId,
      kind: conversationPhotoLook.kind,
      productId: conversationPhotoLook.productId,
      productName: product.name,
    })
    .from(conversationPhoto)
    .leftJoin(conversationPhotoLook, eq(conversationPhotoLook.photoId, conversationPhoto.id))
    .leftJoin(
      product,
      and(eq(product.id, conversationPhotoLook.productId), eq(product.storeId, storeId)),
    )
    .where(
      and(eq(conversationPhoto.storeId, storeId), inArray(conversationPhoto.messageId, messageIds)),
    )
  const notes = new Map(
    rows.map((r) => [
      r.messageId,
      noteOf(r.kind ? { kind: r.kind, productId: r.productId, productName: r.productName } : null),
    ]),
  )
  // Un mensaje que trajo una foto que no se pudo bajar ni guardar (WhatsApp): también lleva nota.
  const lost = await tx
    .select({ id: conversationMessage.id })
    .from(conversationMessage)
    .where(
      and(
        eq(conversationMessage.storeId, storeId),
        inArray(conversationMessage.id, messageIds),
        sql`coalesce(${conversationMessage.detail} ->> 'photo',${conversationMessage.detail} ->> 'foto') = 'true'`,
      ),
    )
  for (const m of lost) if (!notes.has(m.id)) notes.set(m.id, noteOf(null))
  return notes
}

/**
 * La última foto de la clienta que parece una captura, en esta conversación (para record_payment),
 * con sus bytes del bucket de las clientas.
 */
export async function lastReceiptPhotoIn(
  tx: Db,
  files: Storage | null | undefined,
  storeId: string,
  conversationId: string,
) {
  // Solo la última foto que mandó la clienta, si se vio como un pago y su imagen no está ya en
  // un pago de la tienda: nunca una captura vieja que ya se anotó, aunque la nueva no se pudiera
  // mirar.
  const [row] = await tx
    .select({
      contentType: conversationPhoto.contentType,
      bytes: conversationPhoto.data,
      objectKey: conversationPhoto.objectKey,
      kind: conversationPhotoLook.kind,
      used: sql<boolean>`exists (select 1 from ${orderPayment} where ${orderPayment.storeId} = ${storeId} and ${orderPayment.photoSha256} = ${conversationPhoto.sha256})`,
    })
    .from(conversationPhoto)
    .innerJoin(conversationMessage, eq(conversationMessage.id, conversationPhoto.messageId))
    .leftJoin(conversationPhotoLook, eq(conversationPhotoLook.photoId, conversationPhoto.id))
    .where(
      and(
        eq(conversationPhoto.storeId, storeId),
        eq(conversationMessage.conversationId, conversationId),
        eq(conversationMessage.author, "customer"),
      ),
    )
    .orderBy(desc(conversationMessage.seq))
    .limit(1)
  if (!row || row.kind !== "payment" || row.used) return null
  const data = await storedBytes(files, row)
  return data ? { contentType: row.contentType, data } : null
}
