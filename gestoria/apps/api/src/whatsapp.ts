import { createHmac, timingSafeEqual } from "node:crypto"
import {
  conversation,
  conversationMessage,
  type Db,
  MAX_PHOTO_BYTES,
  productPhoto,
  storeEvent,
  storeMetaApp,
  storeWhatsapp,
  whatsappSend,
} from "@gestoria/db"
import {
  ConnectionRejectedError,
  type InboundContent,
  inspectOwnAppToken,
  MetaSignupError,
  type OutboundMessage,
  OwnAppTokenError,
  ProviderRejectedError,
  splitWhatsAppWebhook,
  subscribeAppToAccount,
  verifyMetaChallenge,
  whatsappCloudApiAdapter,
  whatsappFailureWords,
} from "@odentia/channels"
import { and, asc, count, eq, gte, inArray, isNull, or, sql } from "drizzle-orm"
import sharp from "sharp"
import { z } from "zod"
import type { Person } from "./account.js"
import { adSourcesOf, noteAdSource } from "./ad-source.js"
import { imageType } from "./catalog.js"
import { outboundContext, sendContent, withDeliveryLock } from "./channel-outbox.js"
import { recordBusinessReply } from "./conversation-history.js"
import type { Storage } from "./files.js"
import { matchingTemplate, usableTemplate } from "./inbox-templates.js"
import { whatsappPhotoUrl } from "./media.js"
import { saveChannelMedia } from "./message-attachments.js"
import { checkPilotVersion, lockSettings, pilotFor } from "./pilot-meta.js"
import { openSecret, sealSecret } from "./secrets.js"
import { answer, type SofiDeps } from "./sofi/sofi.js"
import { claimWebCartIn } from "./storefront-messages.js"
import { inStore, StoreError } from "./stores.js"

/**
 * El WhatsApp de la tienda (B2): su número en la Cloud API de Meta, con la aplicación de gestorIA.
 *
 * - La tienda conecta su número con sus datos de Meta (el identificador del número, el de la
 *   cuenta y una clave de acceso de la aplicación de gestorIA). Se revisan con Meta antes de
 *   guardar y la clave se guarda cifrada (`secrets.ts`): nunca vuelve al navegador.
 * - Los avisos de Meta llegan a una sola dirección (`/webhooks/whatsapp`), firmados con la clave
 *   secreta de la aplicación: sin firma buena no se lee nada. Cada mensaje entra a la conversación
 *   de esa persona una sola vez (el id del mensaje de Meta).
 * - Sofi responde por el mismo camino que «Probar a Sofi» (`answer`), después de contestarle a
 *   Meta. Lo que se escribe para la clienta sale por la Cloud API solo dentro de las 24 horas de
 *   su último mensaje; fuera de ese plazo queda sin enviar y se dice (las plantillas no están).
 * - Un envío se anota antes de pedirlo: si no se sabe si salió, queda «en duda» y no se reintenta.
 *
 * Lo que dice Meta se lee con el adaptador común (`@odentia/channels`), el mismo de las clínicas.
 */

/** La aplicación de gestorIA en Meta y lo que hace falta para hablar con ella. */
export interface WhatsAppDeps {
  chatLocks?: Db
  storeId?: string
  graphVersion?: string
  /** Su id, su clave secreta (firma los avisos) y la versión del Graph (`v25.0`). Null: apagado. */
  app: { appId: string; appSecret: string; graphVersion: string } | null
  /** Lo que Meta repite al suscribir la dirección de los avisos. */
  verifyToken: string
  /** La llave de las credenciales (`GESTORIA_SECRETS_KEY`); sin ella no se conecta. */
  secretsKey: Buffer | null
  fetch: typeof fetch
  /**
   * La dirección pública de la API: Meta baja de ahí la foto del producto que manda Sofi, con un
   * enlace firmado que vence (`productPhotoLink`). Sin ella, sale solo el texto.
   */
  apiURL?: string | null
  /** El almacenamiento de las fotos del producto: su copia para WhatsApp sale firmada de ahí. */
  storage?: Storage | null
  /**
   * El bucket de las clientas (ADR 0246): la foto que manda la clienta se guarda ahí. Sin él no
   * se guarda (Sofi sabe que mandó una foto que no se pudo ver).
   */
  attachments?: Storage | null
  now?: () => Date
  /** Lo que corre después de contestarle a Meta (las pruebas lo esperan). */
  track?: (work: Promise<void>) => void
}

/** Lo que dura el enlace de la foto de un producto: Meta la baja al enviarla. */
const PHOTO_LINK_MS = 3_600_000

function photoSignature(key: Buffer, photoId: string, expires: number) {
  return createHmac("sha256", key).update(`foto-whatsapp:${photoId}:${expires}`).digest("base64url")
}

/**
 * El enlace firmado de la foto de un producto, para que Meta la baje al enviarla por WhatsApp.
 * Vence en una hora y solo abre esa foto: el catálogo no queda publicado.
 */
export function productPhotoLink(apiURL: string, key: Buffer, photoId: string, now: Date) {
  const expires = now.getTime() + PHOTO_LINK_MS
  const url = new URL(`/whatsapp-photos/${photoId}`, apiURL)
  url.searchParams.set("expires", String(expires))
  url.searchParams.set("signature", photoSignature(key, photoId, expires))
  return url.toString()
}

/** La foto del enlace firmado, si la firma vale y no venció; nula si no. */
export async function productPhotoByLink(
  ownerDb: Db,
  key: Buffer | null,
  photoId: string,
  params: URLSearchParams,
  now = new Date(),
) {
  if (!key || !z.uuid().safeParse(photoId).success) return null
  // `vence` y `firma`: los enlaces de antes, que vencen en una hora.
  const expires = Number(params.get("expires") ?? params.get("vence"))
  const given = Buffer.from(params.get("signature") ?? params.get("firma") ?? "")
  const want = Buffer.from(photoSignature(key, photoId, expires))
  if (
    !Number.isFinite(expires) ||
    expires < now.getTime() ||
    expires > now.getTime() + PHOTO_LINK_MS ||
    given.length !== want.length ||
    !timingSafeEqual(given, want)
  )
    return null
  const [photo] = await ownerDb
    .select({ contentType: productPhoto.contentType, content: productPhoto.content })
    .from(productPhoto)
    .where(eq(productPhoto.id, photoId))
  // La que ya pasó al almacenamiento sale de ahí (`whatsappPhotoUrl`), no por este enlace.
  return photo?.content ? { contentType: photo.contentType, content: photo.content } : null
}

/**
 * Las fotos de productos que Sofi mandó con su respuesta (`send_photo`, `detail.medios`). Los
 * videos todavía no salen por WhatsApp.
 */
function photosOf(detail: Record<string, unknown>): string[] {
  const list = Array.isArray(detail.media) ? detail.media : []
  return list.flatMap((item) => {
    const media = item as { kind?: unknown; id?: unknown } | null
    return media && media.kind === "photo" && typeof media.id === "string" ? [media.id] : []
  })
}

/** El enlace de la foto para Meta: la copia del almacenamiento o, si sigue en la base, la nuestra. */
async function photoUrlFor(
  ownerDb: Db,
  deps: WhatsAppDeps,
  key: Buffer,
  photoId: string,
  now: Date,
) {
  return (
    (await whatsappPhotoUrl(ownerDb, deps.storage, photoId, PHOTO_LINK_MS / 1000)) ??
    (deps.apiURL ? productPhotoLink(deps.apiURL, key, photoId, now) : null)
  )
}

/** Pasadas 24 horas del último mensaje de la clienta, WhatsApp solo deja enviar una plantilla. */
export const SERVICE_WINDOW_MS = 24 * 3_600_000

/** Quién escribió lo que llegó por WhatsApp (el canal, no una persona del equipo). */
export const WHATSAPP_ACTOR = "canal:whatsapp"

/**
 * Lo que pesa y tarda a lo más bajar una foto de Meta. Una foto en HD pasa de lo que se guarda:
 * se achica antes de guardarla (`photoToKeep`).
 */
const MEDIA_LIMITS = { maxBytes: 8 * 1024 * 1024, timeoutMs: 15_000 }

/**
 * La foto como se guarda: tal cual si es JPEG, PNG o WebP y cabe; si no, achicada a JPEG de
 * 1568 px por lado. Nula si no es una imagen o no cabe ni así.
 */
export async function photoToKeep(
  bytes: Uint8Array,
): Promise<{ type: "image/jpeg" | "image/png" | "image/webp"; bytes: Uint8Array } | null> {
  const type = imageType(bytes)
  if (type && bytes.length <= MAX_PHOTO_BYTES) return { type, bytes }
  try {
    const out = await sharp(bytes, { limitInputPixels: 60_000_000 })
      .rotate()
      .resize({ width: 1568, height: 1568, fit: "inside", withoutEnlargement: true })
      .jpeg({ quality: 80 })
      .toBuffer()
    return out.length <= MAX_PHOTO_BYTES ? { type: "image/jpeg", bytes: out } : null
  } catch {
    return null
  }
}

/**
 * Las fotos que se están bajando, por conversación (en este servidor). Sofi espera a que estén
 * antes de responder: si la clienta manda la foto y enseguida «¿tienen esto?», el texto no se
 * responde sin la foto.
 */
const downloading = new Map<string, Set<Promise<void>>>()

function track(conversationId: string, work: Promise<void>) {
  let set = downloading.get(conversationId)
  if (!set) {
    set = new Set()
    downloading.set(conversationId, set)
  }
  set.add(work)
  void work.finally(() => {
    set.delete(work)
    if (set.size === 0 && downloading.get(conversationId) === set)
      downloading.delete(conversationId)
  })
}

const available = (deps: WhatsAppDeps) => Boolean(deps.app && deps.secretsKey)

const unavailable = () =>
  new StoreError(503, "UNAVAILABLE", "La conexión con WhatsApp todavía no está disponible")

/* ------------------------------------------------------------- la conexión de la tienda */

const metaId = (what: string) =>
  z
    .string()
    .trim()
    .regex(/^\d{5,30}$/, `Pega el ${what}: son solo números`)

export const whatsappConnectInput = z.object({
  phoneNumberId: metaId("identificador del número"),
  wabaId: metaId("identificador de la cuenta de WhatsApp Business"),
  accessToken: z
    .string()
    .trim()
    .min(20, "Pega la clave de acceso entera")
    .max(1000, "Eso es demasiado largo para una clave de acceso"),
})

/** Lo que la pantalla sabe del WhatsApp de la tienda: nunca la clave. */
export async function whatsappStatus(
  appDb: Db,
  person: Person,
  storeId: string,
  deps: WhatsAppDeps,
) {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const [row] = await tx
      .select({
        displayNumber: storeWhatsapp.displayNumber,
        verifiedName: storeWhatsapp.verifiedName,
        hint: storeWhatsapp.hint,
        connectedAt: storeWhatsapp.connectedAt,
      })
      .from(storeWhatsapp)
      .where(eq(storeWhatsapp.storeId, storeId))
    if (!row) {
      const [pilot] = await tx
        .select({ verifiedAt: storeMetaApp.verifiedAt })
        .from(storeMetaApp)
        .where(eq(storeMetaApp.storeId, storeId))
      return {
        available: pilot ? Boolean(pilot.verifiedAt && deps.secretsKey) : available(deps),
        pilotAvailable: Boolean(deps.secretsKey),
        pilot: pilot ? (pilot.verifiedAt ? "verified" : "pending") : null,
        connected: null,
      }
    }
    const active = await lineOf(tx, deps, storeId)
    if (!active)
      throw new StoreError(
        503,
        "CHANNEL_UNAVAILABLE",
        "No se puede verificar el número de WhatsApp",
      )
    try {
      await whatsappCloudApiAdapter.validateConnection(active.config, { fetch: deps.fetch })
    } catch (error) {
      if (error instanceof ConnectionRejectedError)
        return { available: true, connected: null, revoked: true }
      throw metaDown()
    }
    // Lo de los últimos 7 días, para saber que llega y que sale.
    const since = new Date((deps.now?.() ?? new Date()).getTime() - 7 * 24 * 3_600_000)
    const [received] = await tx
      .select({ n: count(), last: sql<string | null>`max(${conversationMessage.createdAt})` })
      .from(conversationMessage)
      .where(
        and(
          eq(conversationMessage.storeId, storeId),
          eq(conversationMessage.actorUserId, WHATSAPP_ACTOR),
          gte(conversationMessage.createdAt, since),
        ),
      )
    const sends = await tx
      .select({ state: whatsappSend.state, n: count() })
      .from(whatsappSend)
      .where(and(eq(whatsappSend.storeId, storeId), gte(whatsappSend.createdAt, since)))
      .groupBy(whatsappSend.state)
    const of = (...states: string[]) =>
      sends.filter((s) => states.includes(s.state)).reduce((sum, s) => sum + s.n, 0)
    return {
      available: true,
      connected: {
        displayNumber: row.displayNumber,
        verifiedName: row.verifiedName,
        hint: row.hint,
        connectedAt: row.connectedAt.toISOString(),
      },
      week: {
        received: received?.n ?? 0,
        lastReceivedAt: received?.last ? new Date(received.last).toISOString() : null,
        sent: of("sent", "delivered", "read"),
        late: of("out_of_window"),
        failed: of("rejected"),
        unsure: of("in_doubt", "sending"),
      },
    }
  })
}

/** Probar la conexión llama a Meta: a lo más 10 veces por minuto en cada tienda. */
const tried = new Map<string, { since: number; count: number }>()
function tryBudget(storeId: string, now: number) {
  const seen = tried.get(storeId)
  if (!seen || now - seen.since > 60_000) {
    if (tried.size > 10_000) tried.clear()
    tried.set(storeId, { since: now, count: 1 })
  } else if (++seen.count > 10)
    throw new StoreError(429, "TOO_MANY", "Probaste muchas veces seguidas. Espera un minuto.")
}

const fieldError = (field: "phoneNumberId" | "wabaId" | "accessToken", message: string) =>
  new StoreError(400, "WHATSAPP_KEYS", message, { [field]: message })

const metaDown = () =>
  new StoreError(502, "META_DOWN", "Meta no respondió. Inténtalo de nuevo en un momento.")

/**
 * Conecta el número: revisa con Meta que la clave sea de la aplicación de gestorIA (si no, los
 * avisos de sus mensajes no llegarían aquí), que el número sea de esa clave, suscribe la aplicación
 * a la cuenta (así Meta avisa sus mensajes) y lo guarda. Volver a conectar reemplaza lo de antes.
 */
export async function connectWhatsApp(
  appDb: Db,
  ownerDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof whatsappConnectInput>,
  deps: WhatsAppDeps,
) {
  // Primero el permiso: quien no conecta no usa esto para preguntarle a Meta por claves.
  await inStore(appDb, person, storeId, "settings", async () => {})
  const pilot = await pilotFor(ownerDb, storeId, deps)
  if (pilot && !pilot.verifiedAt)
    throw new StoreError(
      409,
      "WEBHOOK_PENDING",
      "Verifica primero la dirección de los avisos en Meta",
    )
  const app = pilot?.app ?? deps.app
  const key = deps.secretsKey
  if (!app || !key) throw unavailable()
  const now = deps.now?.() ?? new Date()
  tryBudget(storeId, now.getTime())
  const meta = { fetch: deps.fetch }
  try {
    const token = await inspectOwnAppToken(app, input.accessToken, app.appSecret, meta)
    if (token.appId !== app.appId)
      throw fieldError(
        "accessToken",
        "Esa clave es de otra aplicación de Meta. Créala en la aplicación gestorIA.",
      )
    if (token.expiresAt && token.expiresAt.getTime() <= now.getTime())
      throw fieldError("accessToken", "Esa clave ya venció. Crea otra y pégala.")
  } catch (error) {
    if (error instanceof StoreError) throw error
    if (error instanceof OwnAppTokenError)
      throw fieldError(
        "accessToken",
        "Meta no reconoce esa clave de acceso. Cópiala de nuevo, entera.",
      )
    if (error instanceof MetaSignupError) throw metaDown()
    throw error
  }
  const config = {
    phoneNumberId: input.phoneNumberId,
    wabaId: input.wabaId,
    accessToken: input.accessToken,
    templates: [],
  }
  let number: { displayName: string; account?: { name: string | null; number: string | null } }
  try {
    number = await whatsappCloudApiAdapter.validateConnection(config, meta)
  } catch (error) {
    if (error instanceof ConnectionRejectedError)
      throw error.part === "token"
        ? fieldError("accessToken", "Meta no deja usar esa clave con ese número.")
        : fieldError(
            "phoneNumberId",
            "Meta no encuentra ese número con esa clave. Revisa el identificador del número.",
          )
    throw metaDown()
  }
  // Un número es de una sola tienda: sus avisos llegan por él. De la otra no se dice cuál es.
  const [taken] = await ownerDb
    .select({ storeId: storeWhatsapp.storeId })
    .from(storeWhatsapp)
    .where(eq(storeWhatsapp.phoneNumberId, input.phoneNumberId))
  if (taken && taken.storeId !== storeId)
    throw fieldError("phoneNumberId", "Ese número ya está conectado en otra tienda.")
  try {
    await subscribeAppToAccount(app, input.wabaId, input.accessToken, meta)
  } catch {
    throw fieldError(
      "wabaId",
      "Meta no dejó que gestorIA reciba los mensajes de esa cuenta. Revisa el identificador de la cuenta.",
    )
  }
  const displayNumber = (number.account?.number ?? number.displayName).slice(0, 40)
  const verifiedName = number.account?.name?.slice(0, 200) || null
  const row = {
    phoneNumberId: input.phoneNumberId,
    wabaId: input.wabaId,
    displayNumber,
    verifiedName,
    accessTokenEnc: sealSecret(key, storeId, input.accessToken),
    hint: input.accessToken.slice(-4),
    connectedBy: person.userId,
    connectedAt: now,
  }
  try {
    await inStore(appDb, person, storeId, "settings", async (tx) => {
      await checkPilotVersion(tx, storeId, pilot?.version)
      await tx
        .insert(storeWhatsapp)
        .values({ storeId, ...row })
        .onConflictDoUpdate({ target: storeWhatsapp.storeId, set: row })
      await tx.insert(storeEvent).values({
        storeId,
        actorUserId: person.userId,
        action: "settings.whatsapp",
        subject: displayNumber,
        detail: { connected: displayNumber },
      })
    })
  } catch (error) {
    // Dos tiendas conectan el mismo número a la vez: la segunda recibe el mismo aviso de arriba.
    if (uniqueViolation(error, "store_whatsapp_number_uidx"))
      throw fieldError("phoneNumberId", "Ese número ya está conectado en otra tienda.")
    throw error
  }
  return { displayNumber, verifiedName }
}

/** Si el error es la clave única `constraint` (código 23505), también envuelto por drizzle. */
/** Si el error (o su causa) es la clave única `constraint` repetida. */
export function uniqueViolation(error: unknown, constraint: string): boolean {
  for (let e: unknown = error; e && typeof e === "object"; e = (e as { cause?: unknown }).cause) {
    const pg = e as { code?: unknown; constraint_name?: unknown; constraint?: unknown }
    if (pg.code === "23505" && (pg.constraint_name ?? pg.constraint) === constraint) return true
  }
  return false
}

/**
 * Desconecta el número: gestorIA deja de leer sus mensajes y de enviar. No toca nada en Meta: el
 * número y la aplicación siguen como estaban (otra tienda o la misma pueden volver a conectarlo).
 */
export async function disconnectWhatsApp(appDb: Db, person: Person, storeId: string) {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    await lockSettings(tx, storeId)
    const [row] = await tx
      .delete(storeWhatsapp)
      .where(eq(storeWhatsapp.storeId, storeId))
      .returning({ displayNumber: storeWhatsapp.displayNumber })
    if (!row) throw new StoreError(404, "NOT_FOUND", "El WhatsApp ya estaba desconectado")
    await tx.insert(storeEvent).values({
      storeId,
      actorUserId: person.userId,
      action: "settings.whatsapp",
      subject: row.displayNumber,
      detail: { disconnected: row.displayNumber },
    })
  })
}

/* ------------------------------------------------------------- los avisos de Meta */

/** El desafío de Meta al suscribir la dirección: devuelve lo que pide si el token coincide. */
export function whatsappChallenge(query: URLSearchParams, deps: WhatsAppDeps): string | null {
  return verifyMetaChallenge(
    {
      mode: query.get("hub.mode"),
      token: query.get("hub.verify_token"),
      challenge: query.get("hub.challenge"),
    },
    deps.verifyToken,
  )
}

/** Lo que queda por hacer después de contestarle a Meta: bajar las fotos y responder. */
interface Pending {
  photos: { storeId: string; conversationId: string; messageId: string; mediaId: string }[]
  conversations: { storeId: string; conversationId: string }[]
}

/** Lo que se escribe en la conversación por lo que mandó la clienta, si no es un texto. */
function textOf(content: InboundContent): { text: string; mediaId: string | null } | null {
  if (content.type === "text") return { text: content.text.slice(0, 4000), mediaId: null }
  if (content.type === "media") {
    const caption = content.caption?.trim()
    if (content.mimeType.startsWith("image/"))
      return {
        text: (caption || "(Mandó una foto)").slice(0, 4000),
        mediaId: content.mediaExternalId,
      }
    const what = content.mimeType.startsWith("audio/")
      ? "un audio"
      : content.mimeType.startsWith("video/")
        ? "un video"
        : "un archivo"
    return {
      text: `(Mandó ${what})${caption ? ` ${caption}` : ""}`.slice(0, 4000),
      mediaId: content.mediaExternalId,
    }
  }
  if (content.type === "location")
    return {
      text: `(Mandó su ubicación${content.address ? `: ${content.address}` : content.name ? `: ${content.name}` : ""})`.slice(
        0,
        4000,
      ),
      mediaId: null,
    }
  // Una reacción (👍) no es un mensaje: no se escribe ni despierta a Sofi.
  return null
}

/**
 * Un aviso de Meta: se lee solo si la firma es de la aplicación de gestorIA. Cada mensaje entra a
 * la conversación de esa persona en la tienda del número, una sola vez; lo que Meta dice que no
 * se pudo entregar queda en el envío. Devuelve lo que falta hacer, para después de contestar.
 */
export async function receiveWhatsApp(
  ownerDb: Db,
  deps: WhatsAppDeps,
  input: { headers: Record<string, string>; rawBody: string },
): Promise<{ status: 200 | 401 | 503; pending: Pending }> {
  const pending: Pending = { photos: [], conversations: [] }
  if (!deps.app) return { status: 503, pending }
  const signed = whatsappCloudApiAdapter.verifyWebhook({
    headers: input.headers,
    rawBody: input.rawBody,
    config: { appSecret: deps.app.appSecret },
    webhookSecret: "",
  })
  if (!signed) return { status: 401, pending }
  // Un mensaje que llegó desde un anuncio de «clic a WhatsApp» trae cuál (`referral.source_id`).
  const adSources = adSourcesOf(input.rawBody)
  for (const delivery of splitWhatsAppWebhook(input.rawBody)) {
    if (delivery.kind !== "number") continue
    const [line] = await ownerDb
      .select({ storeId: storeWhatsapp.storeId })
      .from(storeWhatsapp)
      .where(eq(storeWhatsapp.phoneNumberId, delivery.phoneNumberId))
    // Un número que ninguna tienda tiene conectado: no se guarda nada de él.
    if (!line) continue
    const { storeId } = line
    if (deps.storeId) {
      if (deps.storeId !== storeId) continue
    } else {
      const [pilot] = await ownerDb
        .select({ id: storeMetaApp.storeId })
        .from(storeMetaApp)
        .where(eq(storeMetaApp.storeId, storeId))
      if (pilot) continue
    }
    for (const message of delivery.messages) {
      // Lo que escribió el equipo desde el celular o lo que llega con el historial no es de la clienta.
      if (message.history) continue
      const content = textOf(message.content)
      if (!content) continue
      const conversationId = await conversationFor(
        ownerDb,
        storeId,
        "whatsapp",
        delivery.phoneNumberId,
        message.externalThreadId,
        message.senderDisplayName,
      )
      const adSource = adSources.get(message.externalMessageId)
      if (adSource && !message.fromBusinessApp)
        await noteAdSource(ownerDb, storeId, conversationId, adSource)
      if (message.fromBusinessApp) {
        await recordBusinessReply(
          ownerDb,
          storeId,
          conversationId,
          message.externalMessageId,
          content.text,
          "whatsapp",
        )
        continue
      }
      const saved = await ownerDb.transaction(async (tx) => {
        // Trae una foto: si no se puede bajar o guardar, la nota a Sofi dice que no se pudo mirar.
        const detail = {
          inboundReview: message.content.type === "media" ? "attachment" : "message",
          ...(message.content.type === "media" && message.content.mimeType.startsWith("image/")
            ? { photo: true }
            : {}),
        }
        const [saved] = await tx
          .insert(conversationMessage)
          .values({
            storeId,
            conversationId,
            author: "customer",
            text: content.text,
            externalId: message.externalMessageId.slice(0, 200),
            actorUserId: WHATSAPP_ACTOR,
            detail,
          })
          // El mismo mensaje dos veces (Meta reintenta): entra una sola.
          .onConflictDoNothing()
          .returning({ id: conversationMessage.id })
        if (!saved) return null
        // «Seguir por WhatsApp» desde la web: su carrito llega como dato de este mensaje.
        const web = await claimWebCartIn(tx as unknown as Db, storeId, content.text)
        if (web)
          await tx
            .update(conversationMessage)
            .set({ detail: { ...detail, ...web } })
            .where(eq(conversationMessage.id, saved.id))
        await tx
          .update(conversation)
          .set({
            // Un aviso atrasado no vuelve a abrir la ventana ni adelanta el reloj de la tienda.
            lastCustomerAt: sql`greatest(${conversation.lastCustomerAt}, least(${message.sentAt}::timestamptz, now()))`,
            handler: sql`case when ${conversation.closedAt} is null then ${conversation.handler} else 'sofi' end`,
            closedAt: null,
            updatedAt: sql`now()`,
          })
          .where(eq(conversation.id, conversationId))
        return saved
      })
      if (!saved) continue
      if (content.mediaId)
        pending.photos.push({
          storeId,
          conversationId,
          messageId: saved.id,
          mediaId: content.mediaId,
        })
      if (!pending.conversations.some((c) => c.conversationId === conversationId))
        pending.conversations.push({ storeId, conversationId })
    }
    // Meta dice que no pudo entregar algo que salió: queda rechazado, con lo que dijo.
    for (const status of delivery.statuses) {
      if (status.status !== "failed") {
        const previous =
          status.status === "read" ? (["sent", "delivered"] as const) : (["sent"] as const)
        await ownerDb
          .update(whatsappSend)
          .set({ state: status.status, updatedAt: sql`now()` })
          .where(
            and(
              eq(whatsappSend.storeId, storeId),
              eq(whatsappSend.externalId, status.externalMessageId),
              inArray(whatsappSend.state, [...previous]),
            ),
          )
        continue
      }
      await ownerDb
        .update(whatsappSend)
        .set({
          state: "rejected",
          error: (
            whatsappFailureWords(status.error) ??
            status.error ??
            "WhatsApp no lo entregó"
          ).slice(0, 500),
          updatedAt: sql`now()`,
        })
        .where(
          and(
            eq(whatsappSend.storeId, storeId),
            eq(whatsappSend.externalId, status.externalMessageId),
            inArray(whatsappSend.state, ["sent", "in_doubt"]),
          ),
        )
    }
  }
  return { status: 200, pending }
}

/** La conversación de esa persona en la tienda: la misma cada vez que escribe. */
export async function conversationFor(
  ownerDb: Db,
  storeId: string,
  channel: "whatsapp" | "instagram" | "messenger",
  accountId: string,
  thread: string,
  name: string | undefined,
): Promise<string> {
  const find = async () => {
    const [found] = await ownerDb
      .select({ id: conversation.id })
      .from(conversation)
      .where(
        and(
          eq(conversation.storeId, storeId),
          eq(conversation.channel, channel),
          eq(conversation.channelAccountId, accountId),
          eq(conversation.externalThreadId, thread),
        ),
      )
    return found?.id ?? null
  }
  const existing = await find()
  if (existing) return existing
  const customerName = name?.trim().slice(0, 120) || null
  const [created] = await ownerDb
    .insert(conversation)
    .values({
      storeId,
      channel,
      channelAccountId: accountId,
      externalThreadId: thread.slice(0, 200),
      customerName,
      createdBy: `channel:${channel}`,
    })
    // Dos avisos de la misma persona a la vez: uno la abre y el otro la encuentra.
    .onConflictDoNothing()
    .returning({ id: conversation.id })
  if (created) return created.id
  const again = await find()
  if (!again) throw new Error("whatsapp: la conversación no quedó")
  return again
}

/** El número conectado de la tienda, con su clave abierta; null si ya no está. */
async function lineOf(ownerDb: Db, deps: WhatsAppDeps, storeId: string) {
  const key = deps.secretsKey
  if (!key) return null
  const [row] = await ownerDb.select().from(storeWhatsapp).where(eq(storeWhatsapp.storeId, storeId))
  if (!row) return null
  return {
    connectedAt: row.connectedAt,
    config: {
      phoneNumberId: row.phoneNumberId,
      wabaId: row.wabaId,
      accessToken: openSecret(key, storeId, row.accessTokenEnc),
      templates: [],
    },
  }
}

/**
 * Lo que sigue a un aviso, ya contestado: baja las fotos (como las del catálogo, con su tope), Sofi
 * responde cada conversación y sale lo que quedó para enviar. Una foto que no baja deja el mensaje
 * con su texto; nada de esto frena lo demás.
 */
export async function afterWhatsApp(
  ownerDb: Db,
  sofi: SofiDeps,
  deps: WhatsAppDeps,
  pending: Pending,
): Promise<void> {
  const mine = pending.photos.map((photo) => {
    const work = savePhoto(ownerDb, deps, photo)
    track(photo.conversationId, work)
    return work
  })
  await Promise.all(mine)
  for (const { storeId, conversationId } of pending.conversations) {
    // También las fotos que baja otro aviso de la misma conversación.
    await Promise.all([...(downloading.get(conversationId) ?? [])])
    try {
      await answer(sofi, storeId, conversationId)
    } catch (error) {
      console.error("gestoria-api: Sofi no pudo responder por WhatsApp", error)
    }
    await sendWhatsApp(ownerDb, deps, { storeId, conversationId })
  }
}

async function savePhoto(ownerDb: Db, deps: WhatsAppDeps, photo: Pending["photos"][number]) {
  try {
    const line = await lineOf(ownerDb, deps, photo.storeId)
    if (!line || !whatsappCloudApiAdapter.fetchMedia) return
    const media = await whatsappCloudApiAdapter.fetchMedia(line.config, photo.mediaId, {
      fetch: deps.fetch,
      media: MEDIA_LIMITS,
    })
    if (!deps.attachments) {
      console.warn("gestoria-api: sin GESTORIA_S3_* no se guarda la foto de la clienta")
      return
    }
    await saveChannelMedia(
      ownerDb,
      deps.attachments,
      photo.storeId,
      photo.conversationId,
      photo.messageId,
      media,
    )
  } catch (error) {
    console.error(
      "gestoria-api: no se pudo bajar una foto de WhatsApp",
      error instanceof Error ? error.message : error,
    )
  }
}

/** Lo que se escribió para la clienta y todavía no tiene envío (de una tienda, o de todas). */
async function unsentIn(ownerDb: Db, only: { storeId: string; conversationId: string } | null) {
  return ownerDb
    .select({
      id: conversationMessage.id,
      storeId: conversationMessage.storeId,
      text: conversationMessage.text,
      detail: conversationMessage.detail,
      thread: conversation.externalThreadId,
      chatId: conversation.id,
      accountId: conversation.channelAccountId,
      connectedAt: storeWhatsapp.connectedAt,
      lastCustomerAt: conversation.lastCustomerAt,
    })
    .from(conversationMessage)
    .innerJoin(
      conversation,
      and(
        eq(conversation.id, conversationMessage.conversationId),
        eq(conversation.storeId, conversationMessage.storeId),
      ),
    )
    .innerJoin(storeWhatsapp, eq(storeWhatsapp.storeId, conversationMessage.storeId))
    .leftJoin(whatsappSend, eq(whatsappSend.messageId, conversationMessage.id))
    .where(
      and(
        eq(conversation.channel, "whatsapp"),
        eq(conversation.channelAccountId, storeWhatsapp.phoneNumberId),
        sql`${conversation.externalThreadId} is not null`,
        inArray(conversationMessage.author, ["sofi", "person"]),
        eq(conversationMessage.delivery, "unsent"),
        // Lo escrito antes de conectar este número no sale de golpe al conectarlo.
        gte(conversationMessage.createdAt, storeWhatsapp.connectedAt),
        or(
          isNull(whatsappSend.messageId),
          and(
            eq(whatsappSend.state, "waiting_template"),
            sql`${whatsappSend.updatedAt} < now() - interval '15 minutes'`,
          ),
        ),
        ...(only
          ? [
              eq(conversationMessage.storeId, only.storeId),
              eq(conversationMessage.conversationId, only.conversationId),
            ]
          : []),
      ),
    )
    .orderBy(asc(conversationMessage.seq))
    .limit(50)
}

/**
 * Envía por WhatsApp lo que espera. Cada mensaje se anota «enviando» antes de pedirlo (el que lo
 * anota primero lo envía; otro servidor lo salta) y después lo que respondió Meta. Si no se sabe
 * si salió, queda «en duda» y no se vuelve a pedir: mandarlo dos veces sería peor.
 */
export async function sendWhatsApp(
  ownerDb: Db,
  deps: WhatsAppDeps,
  only: { storeId: string; conversationId: string } | null = null,
): Promise<{ sent: number; late: number; failed: number; unsure: number }> {
  const run = { sent: 0, late: 0, failed: 0, unsure: 0 }
  if (!deps.secretsKey) return run
  const mediaKey = deps.secretsKey
  for (const message of await unsentIn(ownerDb, only)) {
    await withDeliveryLock(deps.chatLocks ?? ownerDb, message.storeId, message.chatId, async () => {
      const [claimed] = await ownerDb
        .insert(whatsappSend)
        .values({ messageId: message.id, storeId: message.storeId, state: "sending" })
        .onConflictDoUpdate({
          target: whatsappSend.messageId,
          set: { state: "sending", updatedAt: new Date() },
          setWhere: eq(whatsappSend.state, "waiting_template"),
        })
        .returning({ id: whatsappSend.messageId })
      if (!claimed) return
      const finish = (
        state: "sent" | "rejected" | "in_doubt" | "out_of_window" | "waiting_template",
        extra: { externalId?: string; error?: string } = {},
      ) =>
        ownerDb
          .update(whatsappSend)
          .set({
            state,
            ...extra,
            ...(extra.error ? { error: extra.error.slice(0, 500) } : {}),
            updatedAt: sql`now()`,
          })
          .where(eq(whatsappSend.messageId, message.id))
      const current = await outboundContext(ownerDb, message.storeId, message.id)
      if (!current || current.blocked) {
        await finish("rejected", { error: current?.blocked ?? "Ya no está el chat" })
        run.failed++
        return
      }
      const last = current.lastCustomerAt
      const now = deps.now?.() ?? new Date()
      const line = await lineOf(ownerDb, deps, message.storeId)
      if (
        !line ||
        !message.thread ||
        message.accountId !== line.config.phoneNumberId ||
        message.connectedAt.getTime() !== line.connectedAt.getTime()
      ) {
        // Se desconectó entre la lectura y el envío: no salió.
        await finish("rejected", { error: "El WhatsApp de la tienda se desconectó" })
        run.failed++
        return
      }
      let kind: OutboundMessage["kind"] = { type: "text", text: message.text }
      const selected =
        typeof message.detail.templateName === "string" ? message.detail.templateName : null
      if (selected || !last || now.getTime() - last.getTime() >= SERVICE_WINDOW_MS) {
        const name =
          selected ??
          current.templateName ??
          (typeof message.detail.orderNotice === "string"
            ? "order_" + message.detail.orderNotice
            : null)
        const rows = name
          ? await whatsappCloudApiAdapter
              .listTemplates?.(line.config, { fetch: deps.fetch })
              .catch(() => [])
          : []
        const template = matchingTemplate(
          rows ?? [],
          message.text,
          name,
          typeof message.detail.templateLanguage === "string"
            ? message.detail.templateLanguage
            : undefined,
        )
        if (!template) {
          await finish(name ? "waiting_template" : "out_of_window")
          run.late++
          return
        }
        kind = template
      }
      try {
        const { externalId } = await sendContent(
          whatsappCloudApiAdapter,
          line.config,
          { to: message.thread, kind },
          current.file,
          deps.attachments,
          { fetch: deps.fetch },
        )
        await finish("sent", { externalId: externalId.slice(0, 200) })
        run.sent++
        // La foto del producto que mandó Sofi (`send_photo`), después del texto. Si no sale, el
        // texto ya salió: no se reintenta ni se marca el mensaje.
        for (const photo of (kind.type === "text" ? photosOf(message.detail) : []).slice(0, 3)) {
          const url = await photoUrlFor(ownerDb, deps, mediaKey, photo, now)
          if (!url) continue
          await whatsappCloudApiAdapter
            .sendMessage(
              line.config,
              {
                to: message.thread,
                kind: {
                  type: "media",
                  media: { url, mimeType: "image/jpeg", filename: "foto.jpg" },
                },
              },
              { fetch: deps.fetch },
            )
            .catch((error: unknown) =>
              console.warn(
                "gestoria-api: no salió la foto del producto por WhatsApp",
                error instanceof Error ? error.message : error,
              ),
            )
        }
      } catch (error) {
        if (error instanceof ProviderRejectedError) {
          await finish("rejected", { error: error.message })
          run.failed++
        } else {
          await finish("in_doubt", {
            error: error instanceof Error ? error.message : "Sin respuesta de Meta",
          })
          run.unsure++
        }
      }
    })
  }
  return run
}

export async function inboxTemplates(
  appDb: Db,
  owner: Db,
  person: Person,
  storeId: string,
  chatId: string,
  deps: WhatsAppDeps,
) {
  const accountId = await inStore(appDb, person, storeId, "sales.handle", async (tx) => {
    if (!z.uuid().safeParse(chatId).success)
      throw new StoreError(404, "NOT_FOUND", "Ese chat ya no está")
    const [chat] = await tx
      .select({ id: conversation.channelAccountId })
      .from(conversation)
      .where(
        and(
          eq(conversation.id, chatId),
          eq(conversation.storeId, storeId),
          eq(conversation.channel, "whatsapp"),
        ),
      )
    if (!chat) throw new StoreError(404, "NOT_FOUND", "Ese chat ya no está")
    return chat.id
  })
  const line = await lineOf(owner, deps, storeId)
  if (!line || !accountId || accountId !== line.config.phoneNumberId) return []
  try {
    const rows = await whatsappCloudApiAdapter.listTemplates?.(line.config, { fetch: deps.fetch })
    return (rows ?? [])
      .filter(usableTemplate)
      .map(({ name, language, body, variables }) => ({ name, language, body, variables }))
  } catch {
    throw new StoreError(
      503,
      "TEMPLATES_UNAVAILABLE",
      "No se pudieron consultar los mensajes aprobados en WhatsApp",
    )
  }
}
