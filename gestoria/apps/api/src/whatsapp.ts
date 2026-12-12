import { createHmac, timingSafeEqual } from "node:crypto"
import {
  conversation,
  conversationCustomerLink,
  conversationMessage,
  customer,
  type Db,
  MAX_PHOTO_BYTES,
  productPhoto,
  saleOrder,
  store,
  storeDemoBuild,
  storeEvent,
  storeLink,
  storeMetaApp,
  storeWhatsapp,
  storeWhatsappNotice,
  type WhatsappLostReason,
  whatsappSend,
} from "@gestoria/db"
import {
  ConnectionRejectedError,
  exchangeSignupCode,
  type InboundContent,
  inspectOwnAppToken,
  listAccountNumbers,
  MetaSignupError,
  markWhatsAppRead,
  newRegistrationPin,
  type OutboundMessage,
  OwnAppTokenError,
  ProviderRejectedError,
  type ProviderTemplate,
  ProviderThrottledError,
  registerPhoneNumber,
  sendWhatsAppInteractive,
  splitWhatsAppWebhook,
  subscribeAppToAccount,
  verifyMetaChallenge,
  WHATSAPP_TOKEN_REJECTED_CODE,
  type WhatsAppInteractive,
  type WhatsAppOrder,
  whatsappCloudApiAdapter,
  whatsappFailureWords,
} from "@shared/channels"
import { and, asc, count, desc, eq, gte, inArray, isNull, or, sql } from "drizzle-orm"
import sharp from "sharp"
import { z } from "zod"
import type { Person } from "./account.js"
import { adSourcesOf, noteAdSource } from "./ad-source.js"
import { balanceIn } from "./balance.js"
import { imageType } from "./catalog.js"
import { outboundContext, sendContent, withDeliveryLock } from "./channel-outbox.js"
import { customerForChatIn, UNNAMED_PREFIX } from "./chat-customer.js"
import { recordBusinessReply } from "./conversation-history.js"
import type { Storage } from "./files.js"
import { matchingTemplate, usableTemplate } from "./inbox-templates.js"
import { whatsappPhotoUrl } from "./media.js"
import { saveChannelMedia } from "./message-attachments.js"
import { formatMoney } from "./money.js"
import { checkPilotVersion, lockSettings, pilotFor } from "./pilot-meta.js"
import { openSecret, sealSecret } from "./secrets.js"
import { answer, type SofiDeps } from "./sofi/sofi.js"
import { claimWebCartIn } from "./storefront-messages.js"
import { storefrontOrderUrl } from "./storefront-payment.js"
import { inStore, StoreError } from "./stores.js"
import {
  cartFromWhatsAppIn,
  extraOf,
  interactiveOf,
  mapsLink,
  orderButtonOf,
  productNameIn,
  readWhatsAppCart,
  wantedOf,
} from "./whatsapp-chat.js"
import {
  describeTemplate,
  ensureNoticeTemplates,
  noticeFor,
  noticeMessage,
  staleNoticeReason,
} from "./whatsapp-notices.js"
import { applyProfile } from "./whatsapp-profile.js"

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
 * Lo que dice Meta se lee con el adaptador común (`@shared/channels`), el mismo de las clínicas.
 */

/** La aplicación de gestorIA en Meta y lo que hace falta para hablar con ella. */
export interface WhatsAppDeps {
  chatLocks?: Db
  storeId?: string
  graphVersion?: string
  /** Su id, su clave secreta (firma los avisos) y la versión del Graph (`v25.0`). Null: apagado. */
  app: { appId: string; appSecret: string; graphVersion: string } | null
  /**
   * La configuración de «Conectar con Facebook» de la aplicación (`GESTORIA_META_CONFIG_ID`): la
   * ventana de Meta del registro insertado. Sin ella, el botón no se ofrece.
   */
  signupConfigId?: string | null
  /**
   * La app de Instagram del caso de uso de Instagram de la app de gestorIA (Instagram Login):
   * su id y su clave secreta, distintos de los de Facebook. Firma los avisos de esas cuentas.
   * Sin ella, «Conectar con Instagram» no se ofrece.
   */
  instagramApp?: { appId: string; appSecret: string } | null
  /**
   * La configuración del inicio de sesión unificado de Instagram (Facebook Login for Business con la
   * cuenta de Instagram como activo). Con ella, «Conectar con Instagram» va por la app de gestorIA,
   * sin página y sin la app de Instagram.
   */
  instagramConfigId?: string | null
  /** Los chats cuyo botón Meta todavía no aprueba (`GESTORIA_META_IN_REVIEW`): «Muy pronto». */
  inReview?: readonly ("whatsapp" | "instagram" | "messenger")[]
  /** La configuración de Facebook Login for Business para Messenger (páginas). Sin ella, no hay botón. */
  pagesConfigId?: string | null
  /** La configuración que además pide publicar en la página. Sin ella, no se pide publicar. */
  publishConfigId?: string | null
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
/** Lo que espera un aviso a que WhatsApp apruebe su mensaje: 3 días. */
export const TEMPLATE_WAIT_MS = 72 * 3_600_000
/** Cómo empieza en la historia del pedido un aviso que no salió. */
const NOT_NOTIFIED = "No se pudo avisar por WhatsApp"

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

/**
 * La tienda de ejemplo (`DEMO_STORE_ID` de `seed.ts`): conecta el número de prueba de Meta pegando
 * sus datos (decisión 2). No se importa la semilla aquí: es una sola constante (la prueba la cuida).
 * Cuando exista la marca de tienda demo de la administración, se mira esa marca.
 */
export const DEMO_STORE = "6a1d6b52-6f73-4a5c-9b3a-5c0a1d0e2401"

/** La ventana de Meta de «Conectar con Facebook», si gestorIA la tiene configurada. */
export function facebookSignupOf(deps: WhatsAppDeps) {
  return deps.app && deps.signupConfigId && deps.secretsKey
    ? { appId: deps.app.appId, configId: deps.signupConfigId, graphVersion: deps.app.graphVersion }
    : null
}

/** Meta todavía no aprueba el botón de ese chat: se ve con «Muy pronto» y no se usa. */
export function inReview(deps: WhatsAppDeps, channel: "whatsapp" | "instagram" | "messenger") {
  return deps.inReview?.includes(channel) ?? false
}

/**
 * Pegar los datos del número queda solo para una tienda demo (el número de prueba de Meta,
 * decisiones 2 y 18): la de la semilla y las que arma la administración (`store_demo_build`), y
 * para cuando gestorIA todavía no tiene «Conectar con Facebook» (desarrollo y pruebas).
 */
export async function pasteAllowed(ownerDb: Db, storeId: string, deps: WhatsAppDeps) {
  if (!facebookSignupOf(deps)) return true
  return isDemoStore(ownerDb, storeId)
}

/** La tienda de la semilla o una que armó la administración: nada de ella sale a una persona real. */
export async function isDemoStore(ownerDb: Db, storeId: string) {
  if (storeId === DEMO_STORE) return true
  if (!z.uuid().safeParse(storeId).success) return false
  const [demo] = await ownerDb
    .select({ id: storeDemoBuild.storeId })
    .from(storeDemoBuild)
    .where(eq(storeDemoBuild.storeId, storeId))
  return Boolean(demo)
}

/** Anota que se cayó el WhatsApp de la tienda (lo anota el sistema). Solo la primera vez. */
export async function markLost(ownerDb: Db, storeId: string, reason: WhatsappLostReason) {
  await ownerDb
    .update(storeWhatsapp)
    .set({ lostAt: new Date(), lostReason: reason })
    .where(and(eq(storeWhatsapp.storeId, storeId), isNull(storeWhatsapp.lostAt)))
}

/** Lo que la pantalla sabe del WhatsApp de la tienda: nunca la clave. */
export async function whatsappStatus(
  appDb: Db,
  person: Person,
  storeId: string,
  deps: WhatsAppDeps,
  ownerDb?: Db,
) {
  // En revisión de Meta la pantalla no recibe la ventana: muestra el botón con «Muy pronto». Pegar
  // los datos sigue mirando la configuración, no la revisión.
  const facebook = inReview(deps, "whatsapp") ? null : facebookSignupOf(deps)
  // Sin la base del sistema, solo la tienda de la semilla.
  const paste = ownerDb
    ? await pasteAllowed(ownerDb, storeId, deps)
    : storeId === DEMO_STORE || !facebookSignupOf(deps)
  const result = await inStore(appDb, person, storeId, "settings", async (tx) => {
    const [row] = await tx
      .select({
        displayNumber: storeWhatsapp.displayNumber,
        verifiedName: storeWhatsapp.verifiedName,
        hint: storeWhatsapp.hint,
        connectedAt: storeWhatsapp.connectedAt,
        connectedWith: storeWhatsapp.connectedWith,
        businessApp: storeWhatsapp.businessApp,
        lostAt: storeWhatsapp.lostAt,
        lostReason: storeWhatsapp.lostReason,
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
        facebook,
        pasteAllowed: paste,
        connected: null,
        lost: null,
        revoked: false,
      }
    }
    const connected = {
      displayNumber: row.displayNumber,
      verifiedName: row.verifiedName,
      hint: row.hint,
      connectedAt: row.connectedAt.toISOString(),
      connectedWith: row.connectedWith,
      businessApp: row.businessApp,
    }
    let lost = row.lostAt ? { at: row.lostAt.toISOString(), reason: row.lostReason } : null
    if (!lost) {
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
        if (!(error instanceof ConnectionRejectedError)) throw metaDown()
        // Meta ya no acepta la clave: se cayó. Lo anota el sistema (la persona solo mira).
        lost = { at: new Date().toISOString(), reason: "token" as const }
      }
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
      facebook,
      pasteAllowed: paste,
      connected,
      lost,
      revoked: Boolean(lost),
      week: {
        received: received?.n ?? 0,
        lastReceivedAt: received?.last ? new Date(received.last).toISOString() : null,
        sent: of("sent", "delivered", "read"),
        late: of("out_of_window", "waiting_template"),
        failed: of("rejected"),
        unsure: of("in_doubt", "sending"),
      },
    }
  })
  if (result.lost?.reason === "token" && ownerDb) await markLost(ownerDb, storeId, "token")
  return result
}

/**
 * Una clave que vence cortaría la conexión sola: se pide una que no venza. La fecha va en el
 * mensaje (la pantalla muestra el mensaje) y en `fields.expiresAt`.
 */
export function tokenExpiresError(expiresAt: Date) {
  const day = expiresAt.toLocaleDateString("es", { day: "numeric", month: "long", timeZone: "UTC" })
  return new StoreError(
    400,
    "TOKEN_EXPIRES",
    `Esta clave vence el ${day}. Genera otra con «Nunca» y pégala de nuevo.`,
    { expiresAt: expiresAt.toISOString() },
  )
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
  // Con las claves: la tienda con su app propia verificada, la demo y un servidor sin el botón.
  const pilot = await pilotFor(ownerDb, storeId, deps)
  if (!pilot?.verifiedAt && !(await pasteAllowed(ownerDb, storeId, deps)))
    throw new StoreError(
      403,
      "USE_FACEBOOK",
      "Conecta tu WhatsApp con «Conectar con Facebook» o con tu propia app de Meta.",
    )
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
  let tokenExpiresAt: Date | null = null
  try {
    const token = await inspectOwnAppToken(app, input.accessToken, app.appSecret, meta)
    tokenExpiresAt = token.expiresAt ?? null
    if (token.appId !== app.appId)
      throw fieldError(
        "accessToken",
        "Esa clave es de otra aplicación de Meta. Créala en la aplicación gestorIA.",
      )
    if (token.expiresAt && token.expiresAt.getTime() <= now.getTime())
      throw fieldError("accessToken", "Esa clave ya venció. Crea otra y pégala.")
    // Una clave que vence cortaría el WhatsApp sola: se pide una que no venza.
    if (token.expiresAt) throw tokenExpiresError(token.expiresAt)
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
    connectedWith: "keys" as const,
    businessApp: false,
    tokenExpiresAt,
    lostAt: null,
    lostReason: null,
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
  startSetup(ownerDb, storeId, deps)
  return { displayNumber, verifiedName }
}

export const whatsappSignupInput = z.object({
  /** Lo que devuelve la ventana de Meta: vive 30 segundos y sirve una vez. */
  code: z.string().trim().min(10).max(2000),
  wabaId: z
    .string()
    .trim()
    .regex(/^\d{5,30}$/),
  phoneNumberId: z
    .string()
    .trim()
    .regex(/^\d{5,30}$/)
    .optional(),
  /** El número sigue en la app WhatsApp Business del celular (coexistencia). */
  businessApp: z.boolean().optional(),
  /**
   * «phone_app»: el número de la app WhatsApp Business del celular (coexistencia). «new»: un número
   * nuevo, que gestorIA registra en la Cloud API con un PIN de 6 dígitos.
   */
  number: z.enum(["phone_app", "new"]).default("phone_app"),
})

const signupError = (code: string, message: string, status: 400 | 409 | 502 = 400) =>
  new StoreError(status, code, message)

const NOTHING = "No se conectó nada: vuelve a intentarlo."

/**
 * «Conectar con Facebook» (registro insertado de Meta, decisión 2): la tienda conecta su número
 * en la ventana de Meta y conserva su app WhatsApp Business (decisión 3). Aquí se canjea lo que
 * devolvió la ventana por la clave de la cuenta, se lee el número, se suscribe la aplicación de
 * gestorIA a sus avisos y se guarda, igual que al pegar los datos. Los chats de antes no se traen
 * (decisión 4). SIN PROBAR CONTRA META.
 */
export async function connectWhatsAppWithFacebook(
  appDb: Db,
  ownerDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof whatsappSignupInput>,
  deps: WhatsAppDeps,
) {
  await inStore(appDb, person, storeId, "settings", async () => {})
  const app = deps.app
  const key = deps.secretsKey
  if (!app || !key || !facebookSignupOf(deps) || inReview(deps, "whatsapp")) throw unavailable()
  // El número de la app del celular llega con la coexistencia (decisión 3); un número nuevo lo
  // registra gestorIA (decisión del dueño del 3 dic).
  const fresh = input.number === "new"
  if (!fresh && input.businessApp !== true)
    throw signupError(
      "SIGNUP_NOT_BUSINESS_APP",
      `Conecta el número que usas en tu app WhatsApp Business del celular. ${NOTHING}`,
    )
  const now = deps.now?.() ?? new Date()
  tryBudget(storeId, now.getTime())
  const meta = { fetch: deps.fetch }
  let token: string
  let tokenExpiresAt: Date | null = null
  try {
    const exchanged = await exchangeSignupCode(app, input.code, meta)
    token = exchanged.token
    if (exchanged.expiresInSeconds)
      tokenExpiresAt = new Date(now.getTime() + exchanged.expiresInSeconds * 1000)
  } catch (error) {
    if (error instanceof MetaSignupError && !error.transient)
      throw signupError(
        "SIGNUP_CODE_EXPIRED",
        `El permiso de Facebook venció: dura unos segundos y sirve una vez. ${NOTHING}`,
      )
    throw metaDown()
  }
  let phoneNumberId = input.phoneNumberId ?? ""
  if (!phoneNumberId) {
    let numbers: string[]
    try {
      numbers = await listAccountNumbers(app, input.wabaId, token, meta)
    } catch {
      throw metaDown()
    }
    // Con más de uno no se adivina cuál es el de la tienda.
    if (numbers.length !== 1)
      throw signupError(
        "SIGNUP_NO_NUMBER",
        numbers.length === 0
          ? `Meta no dijo qué número conectaste. ${NOTHING}`
          : `La cuenta tiene varios números y Meta no dijo cuál elegiste. ${NOTHING}`,
      )
    phoneNumberId = numbers[0]!
  }
  const config = { phoneNumberId, wabaId: input.wabaId, accessToken: token, templates: [] }
  let number: { displayName: string; account?: { name: string | null; number: string | null } }
  try {
    number = await whatsappCloudApiAdapter.validateConnection(config, meta)
  } catch (error) {
    if (error instanceof ConnectionRejectedError)
      throw signupError("SIGNUP_REJECTED", `Meta no dejó leer ese número. ${NOTHING}`)
    throw metaDown()
  }
  // Un número es de una sola tienda. De la otra no se dice cuál es.
  const [taken] = await ownerDb
    .select({ storeId: storeWhatsapp.storeId })
    .from(storeWhatsapp)
    .where(eq(storeWhatsapp.phoneNumberId, phoneNumberId))
  if (taken && taken.storeId !== storeId)
    throw signupError("NUMBER_TAKEN", "Ese número ya está conectado a otra tienda.", 409)
  try {
    await subscribeAppToAccount(app, input.wabaId, token, meta)
  } catch {
    throw signupError(
      "SIGNUP_SUBSCRIBE",
      `Meta no dejó que gestorIA reciba los mensajes de esa cuenta. ${NOTHING}`,
      502,
    )
  }
  const displayNumber = (number.account?.number ?? number.displayName).slice(0, 40)
  const verifiedName = number.account?.name?.slice(0, 200) || null
  const row = {
    phoneNumberId,
    wabaId: input.wabaId,
    displayNumber,
    verifiedName,
    accessTokenEnc: sealSecret(key, storeId, token),
    hint: token.slice(-4),
    connectedBy: person.userId,
    connectedAt: now,
    connectedWith: "facebook" as const,
    businessApp: !fresh && input.businessApp === true,
    tokenExpiresAt,
    lostAt: null as Date | null,
    lostReason: null as WhatsappLostReason | null,
    registrationPinEnc: null as string | null,
  }
  // Un número nuevo se registra ANTES de reemplazar lo conectado: si Meta dice que no, la conexión
  // de antes sigue igual. Si no se sabe (Meta no respondió), queda guardado «por registrar»
  // (`lost_reason = not_registered`, no sale nada) con su PIN, y la vuelta de cada hora reintenta.
  let registered = true
  if (fresh) {
    const [before] = await ownerDb
      .select({ pin: storeWhatsapp.registrationPinEnc })
      .from(storeWhatsapp)
      .where(eq(storeWhatsapp.phoneNumberId, phoneNumberId))
    let pin: string | null
    try {
      pin = before?.pin ? openSecret(key, storeId + ":whatsapp:pin", before.pin) : null
    } catch {
      pin = null
    }
    pin ??= newRegistrationPin()
    row.registrationPinEnc = sealSecret(key, storeId + ":whatsapp:pin", pin)
    try {
      await registerPhoneNumber(app, phoneNumberId, token, pin, meta)
    } catch (error) {
      if (error instanceof MetaSignupError && !error.transient)
        throw signupError("SIGNUP_REGISTER", `Meta no dejó registrar el número nuevo. ${NOTHING}`)
      registered = false
      row.lostAt = now
      row.lostReason = "not_registered"
    }
  }
  try {
    await inStore(appDb, person, storeId, "settings", async (tx) => {
      await lockSettings(tx, storeId)
      await tx
        .insert(storeWhatsapp)
        .values({ storeId, ...row })
        .onConflictDoUpdate({ target: storeWhatsapp.storeId, set: row })
      await tx.insert(storeEvent).values({
        storeId,
        actorUserId: person.userId,
        action: "settings.whatsapp",
        subject: displayNumber,
        detail: { connected: displayNumber, with: "facebook" },
      })
    })
  } catch (error) {
    if (uniqueViolation(error, "store_whatsapp_number_uidx"))
      throw signupError("NUMBER_TAKEN", "Ese número ya está conectado a otra tienda.", 409)
    throw error
  }
  if (!registered) return { displayNumber, verifiedName, registered }
  startSetup(ownerDb, storeId, deps)
  return { displayNumber, verifiedName, registered }
}

/**
 * La vuelta de cada hora: registra los números nuevos que quedaron «por registrar» con el PIN
 * guardado. Si Meta dice que no, queda caído para volver a conectar (`unknown`) y no se insiste
 * (Meta permite pocos intentos).
 */
export async function retryRegistrations(ownerDb: Db, deps: WhatsAppDeps) {
  const run = { registered: 0, failed: 0 }
  const key = deps.secretsKey
  const app = deps.app
  if (!key || !app) return run
  const rows = await ownerDb
    .select()
    .from(storeWhatsapp)
    .where(
      and(
        eq(storeWhatsapp.lostReason, "not_registered"),
        sql`${storeWhatsapp.registrationPinEnc} is not null`,
      ),
    )
  for (const row of rows) {
    const same = and(
      eq(storeWhatsapp.storeId, row.storeId),
      eq(storeWhatsapp.connectedAt, row.connectedAt),
      eq(storeWhatsapp.lostReason, "not_registered"),
    )
    try {
      const pin = openSecret(key, row.storeId + ":whatsapp:pin", row.registrationPinEnc!)
      const token = openSecret(key, row.storeId, row.accessTokenEnc)
      await registerPhoneNumber(app, row.phoneNumberId, token, pin, { fetch: deps.fetch })
      await ownerDb.update(storeWhatsapp).set({ lostAt: null, lostReason: null }).where(same)
      startSetup(ownerDb, row.storeId, deps)
      run.registered++
    } catch (error) {
      if (error instanceof MetaSignupError && !error.transient)
        await ownerDb.update(storeWhatsapp).set({ lostReason: "unknown" }).where(same)
      run.failed++
    }
  }
  return run
}

/**
 * Lo que sigue a conectar, sin hacer esperar a la tienda: escribe el perfil y las frases que eligió
 * (o las sugeridas) y crea los avisos del pedido en su cuenta. Nada de esto deshace la conexión.
 */
function startSetup(ownerDb: Db, storeId: string, deps: WhatsAppDeps) {
  const work = setUpLine(ownerDb, storeId, deps).catch((error: unknown) =>
    console.warn(
      "gestoria-api: no se terminó de preparar el WhatsApp de la tienda",
      error instanceof Error ? error.message : error,
    ),
  )
  deps.track?.(work)
}

/** Escribe el perfil y las frases, y crea los avisos del pedido que falten. */
export async function setUpLine(ownerDb: Db, storeId: string, deps: WhatsAppDeps) {
  const line = await lineOf(ownerDb, deps, storeId)
  if (!line) return
  const meta = { fetch: deps.fetch }
  await applyProfile(ownerDb, storeId, line.config, meta)
  const saved = await ownerDb
    .select()
    .from(storeWhatsappNotice)
    .where(eq(storeWhatsappNotice.storeId, storeId))
  const [link] = await ownerDb
    .select({ name: storeLink.name })
    .from(storeLink)
    .where(and(eq(storeLink.storeId, storeId), eq(storeLink.current, true)))
  await ensureNoticeTemplates(line.config, saved, link?.name ?? null, meta)
}

/** La clave y el número de la tienda, para lo que se hace con WhatsApp fuera de este archivo. */
export async function lineConfigOf(ownerDb: Db, deps: WhatsAppDeps, storeId: string) {
  return (await lineOf(ownerDb, deps, storeId))?.config ?? null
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
      // Con el enlace del mapa: Sofi lo usa para el envío (`view_shipping`) y el pedido lo guarda.
      text: `(Mandó su ubicación${content.address ? `: ${content.address}` : content.name ? `: ${content.name}` : ""}) ${mapsLink(content.latitude, content.longitude)}`.slice(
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
    if (delivery.kind === "account") {
      await accountEventsIn(ownerDb, deps, delivery.accountId, delivery.accountEvents)
      continue
    }
    const [line] = await ownerDb
      .select({ storeId: storeWhatsapp.storeId, connectedWith: storeWhatsapp.connectedWith })
      .from(storeWhatsapp)
      .where(eq(storeWhatsapp.phoneNumberId, delivery.phoneNumberId))
    // Un número que ninguna tienda tiene conectado: no se guarda nada de él.
    if (!line) continue
    const { storeId } = line
    // Lo conectado con Facebook llega a la dirección de gestorIA; con las claves de la app propia,
    // a la de la tienda (lo pegado sin app propia, la demo, también aquí).
    if (deps.storeId) {
      if (deps.storeId !== storeId || line.connectedWith !== "keys") continue
    } else if (line.connectedWith === "keys") {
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
      // «Lo quiero» de una tarjeta: llega el producto exacto, no una frase que interpretar.
      const tapped = message.content.type === "text" ? wantedOf(message.content.replyId) : null
      const tappedName =
        tapped && tapped.kind !== "choice"
          ? await productNameIn(ownerDb, storeId, tapped.productId)
          : null
      if (tapped && tapped.kind !== "choice" && tappedName)
        content.text = `${content.text}: ${tappedName}`.slice(0, 4000)
      const saved = await ownerDb.transaction(async (tx) => {
        // Trae una foto: si no se puede bajar o guardar, la nota a Sofi dice que no se pudo mirar.
        const detail = {
          inboundReview: message.content.type === "media" ? "attachment" : "message",
          ...(message.content.type === "media" && message.content.mimeType.startsWith("image/")
            ? { photo: true }
            : {}),
          ...(message.content.type === "text" && message.content.replyId
            ? { tapped: message.content.text.slice(0, 40) }
            : {}),
          ...(tapped && tapped.kind !== "choice" && tappedName
            ? { [tapped.kind === "want" ? "wantedProductId" : "productId"]: tapped.productId }
            : {}),
          ...(message.content.type === "location"
            ? {
                location: {
                  latitude: message.content.latitude,
                  longitude: message.content.longitude,
                },
              }
            : {}),
          ...(message.externalMessageId
            ? { inboundId: message.externalMessageId.slice(0, 200) }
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
        // Su ubicación va al pedido que todavía no sale, y el mensaje guarda a cuál (`orders`): la
        // Bandeja dice «Ubicación guardada en …» con lo que pasó, sin adivinarlo.
        const placed =
          message.content.type === "location"
            ? await locationOnOrderIn(
                tx as unknown as Db,
                storeId,
                conversationId,
                mapsLink(message.content.latitude, message.content.longitude),
              )
            : null
        if (web || placed)
          await tx
            .update(conversationMessage)
            .set({ detail: { ...detail, ...web, ...(placed ? { orders: [placed] } : {}) } })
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
    for (const order of delivery.orders) {
      const saved = await saveWhatsAppCart(ownerDb, storeId, delivery.phoneNumberId, order)
      if (saved && !pending.conversations.some((c) => c.conversationId === saved))
        pending.conversations.push({ storeId, conversationId: saved })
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

/**
 * Meta avisó que la conexión de una cuenta se cortó o volvió (`account_update`): «Se cayó» con su
 * motivo, o se limpia. El aviso al Dueño y al Administrador y la franja de la Bandeja salen de ahí.
 */
async function accountEventsIn(
  ownerDb: Db,
  deps: WhatsAppDeps,
  wabaId: string,
  events: { kind: "removed" | "reconnected"; reason: string | null }[],
) {
  // Una cuenta puede tener varios números, cada uno en su tienda: el aviso es de la cuenta entera.
  const lines = (
    await ownerDb
      .select({ storeId: storeWhatsapp.storeId })
      .from(storeWhatsapp)
      .where(eq(storeWhatsapp.wabaId, wabaId))
  ).filter((line) => !deps.storeId || deps.storeId === line.storeId)
  const last = events.at(-1)
  if (!last || lines.length === 0) return
  if (last.kind === "reconnected") {
    await ownerDb
      .update(storeWhatsapp)
      .set({ lostAt: null, lostReason: null })
      .where(
        inArray(
          storeWhatsapp.storeId,
          lines.map((line) => line.storeId),
        ),
      )
    return
  }
  const known = [
    "access_removed",
    "disconnected_in_app",
    "primary_inactivity",
    "companion_inactivity",
    "business_downgrade",
    "number_changed",
    "re_registered",
  ]
  for (const line of lines)
    await markLost(
      ownerDb,
      line.storeId,
      (last.reason && known.includes(last.reason) ? last.reason : "unknown") as WhatsappLostReason,
    )
}

/**
 * El carrito que mandó desde el catálogo de WhatsApp: entra como su mensaje (lo que escribió y sus
 * productos) y pasa a nuestro carrito con el precio de hoy (decisión 6). Nunca separa stock.
 * Devuelve la conversación para que Sofi responda, o nulo si ya había llegado.
 */
async function saveWhatsAppCart(
  ownerDb: Db,
  storeId: string,
  phoneNumberId: string,
  order: WhatsAppOrder,
): Promise<string | null> {
  const conversationId = await conversationFor(
    ownerDb,
    storeId,
    "whatsapp",
    phoneNumberId,
    order.externalThreadId,
    order.senderDisplayName,
  )
  return ownerDb.transaction(async (raw) => {
    const tx = raw as unknown as Db
    const lines = await readWhatsAppCart(tx, storeId, order)
    const count = lines.length
    const text = `(Mandó un carrito de WhatsApp con ${count} ${count === 1 ? "producto" : "productos"})${order.text ? ` ${order.text}` : ""}`
    const [saved] = await tx
      .insert(conversationMessage)
      .values({
        storeId,
        conversationId,
        author: "customer",
        text: text.slice(0, 4000),
        externalId: order.externalMessageId.slice(0, 200),
        actorUserId: WHATSAPP_ACTOR,
        detail: {
          inboundReview: "message",
          whatsappCart: lines,
          inboundId: order.externalMessageId.slice(0, 200),
        },
      })
      .onConflictDoNothing()
      .returning({ id: conversationMessage.id })
    if (!saved) return null
    const cart = await cartFromWhatsAppIn(tx, storeId, conversationId, lines)
    if (cart.length)
      await tx
        .update(conversationMessage)
        .set({ detail: sql`${conversationMessage.detail} || ${JSON.stringify({ cart })}::jsonb` })
        .where(eq(conversationMessage.id, saved.id))
    await tx
      .update(conversation)
      .set({
        lastCustomerAt: sql`greatest(${conversation.lastCustomerAt}, least(${order.sentAt}::timestamptz, now()))`,
        handler: sql`case when ${conversation.closedAt} is null then ${conversation.handler} else 'sofi' end`,
        closedAt: null,
        updatedAt: sql`now()`,
      })
      .where(eq(conversation.id, conversationId))
    return conversationId
  })
}

/** Una dirección que ya trae un punto (un enlace de mapa o coordenadas). */
const POINT_IN_ADDRESS = String.raw`google\.[a-z.]+/maps|maps\.app\.goo\.gl|-?[0-9]{1,3}\.[0-9]+,\s*-?[0-9]{1,3}\.[0-9]+`

/**
 * La ubicación que mandó queda en su pedido con reparto que todavía no sale (el último de esa
 * conversación), al final de la dirección: Despachos y el repartidor la leen de ahí
 * (`pointInText`). Si la dirección ya trae un punto, no se toca. Lo hace el sistema (con el dueño
 * de la base, dentro de la transacción del mensaje). Devuelve el pedido donde quedó, o nulo.
 */
export async function locationOnOrderIn(
  ownerTx: Db,
  storeId: string,
  conversationId: string,
  link: string,
): Promise<string | null> {
  const result = await ownerTx.execute(sql`
    update sale_order set address = left(case when btrim(address) = '' then ${link}
        else address || ' · ' || ${link} end, 500), updated_at = now()
    where id = (select id from sale_order
      where store_id = ${storeId} and conversation_id = ${conversationId} and not test
        and delivery_type = 'DeliveryModeOwnFleet'
        and state not in ('on_the_way', 'delivered', 'cancelled')
        and address !~ ${POINT_IN_ADDRESS}
      order by created_at desc limit 1)
    returning id`)
  const [row] = result as unknown as { id: string }[]
  return row?.id ?? null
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
  // El chat y su clienta nacen juntos: nadie ve el chat sin su ficha.
  const created = await ownerDb.transaction(async (tx) => {
    const [row] = await tx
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
    if (row) await customerForChatIn(tx, storeId, row.id, channel, customerName, thread)
    return row
  })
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
    lostAt: row.lostAt,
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
    // «Escribiendo…» y leído, solo si Sofi va a responder (decisión 14): si el chat espera a una
    // persona, marcarlo leído sería prometer una respuesta que no llega.
    await typingIn(ownerDb, deps, storeId, conversationId)
    try {
      await answer(sofi, storeId, conversationId)
    } catch (error) {
      console.error("gestoria-api: Sofi no pudo responder por WhatsApp", error)
    }
    await sendWhatsApp(ownerDb, deps, { storeId, conversationId })
  }
}

/** Marca leído el último mensaje de la clienta con «escribiendo…», si Sofi atiende ese chat. */
async function typingIn(ownerDb: Db, deps: WhatsAppDeps, storeId: string, conversationId: string) {
  const [row] = await ownerDb.execute<{ inbound: string | null }>(sql`
    select (select m.external_id from conversation_message m
        where m.store_id = c.store_id and m.conversation_id = c.id and m.author = 'customer'
          and m.external_id is not null
        order by m.seq desc limit 1) as inbound
    from conversation c join store_agent a on a.store_id = c.store_id and a.enabled
    where c.store_id = ${storeId} and c.id = ${conversationId} and c.channel = 'whatsapp'
      and c.handler = 'sofi' and c.closed_at is null`)
  if (!row?.inbound) return
  const line = await lineOf(ownerDb, deps, storeId)
  if (!line || line.lostAt) return
  await markWhatsAppRead(line.config, row.inbound, true, { fetch: deps.fetch })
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
      createdAt: conversationMessage.createdAt,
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
        // Con el WhatsApp caído no sale nada: queda esperando y sale al reconectar si sirve.
        isNull(storeWhatsapp.lostAt),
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
      const now = deps.now?.() ?? new Date()
      // «Esperando un mensaje aprobado» no espera para siempre: a las 72 horas queda dicho.
      const expired = now.getTime() - message.createdAt.getTime() >= TEMPLATE_WAIT_MS
      const finish = (
        wanted: "sent" | "rejected" | "in_doubt" | "out_of_window" | "waiting_template",
        given: { externalId?: string; error?: string } = {},
      ) => {
        const late = wanted === "waiting_template" && expired
        const state = late ? "out_of_window" : wanted
        const extra = late
          ? { error: `${NOT_NOTIFIED}: el mensaje aprobado no llegó en 3 días.` }
          : given
        return ownerDb
          .update(whatsappSend)
          .set({
            state,
            ...extra,
            ...(extra.error ? { error: extra.error.slice(0, 500) } : {}),
            updatedAt: sql`now()`,
          })
          .where(eq(whatsappSend.messageId, message.id))
      }
      const current = await outboundContext(ownerDb, message.storeId, message.id)
      if (!current || current.blocked) {
        await finish("rejected", { error: current?.blocked ?? "Ya no está el chat" })
        run.failed++
        return
      }
      const last = current.lastCustomerAt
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
      let interactive: WhatsAppInteractive | null = null
      const selected =
        typeof message.detail.templateName === "string" ? message.detail.templateName : null
      const late = !last || now.getTime() - last.getTime() >= SERVICE_WINDOW_MS
      const orderNotice =
        typeof message.detail.orderNotice === "string" ? message.detail.orderNotice : null
      const notice = orderNotice ? noticeFor(orderNotice) : null
      // Un aviso del pedido sale solo si sigue valiendo con el pedido de ahora.
      if (orderNotice && typeof message.detail.orderId === "string") {
        const stale = await staleNoticeReason(
          ownerDb,
          message.storeId,
          message.detail.orderId,
          orderNotice,
        )
        if (stale) {
          await finish("rejected", { error: `Ya no correspondía: ${stale}.` })
          run.failed++
          return
        }
        // Pasadas las 24 horas solo sale un mensaje aprobado: este tipo no tiene, no espera.
        if (late && !notice && !selected) {
          await finish("out_of_window", {
            error: `${NOT_NOTIFIED}: pasaron 24 horas desde el último mensaje de la clienta y este aviso no tiene mensaje aprobado.`,
          })
          run.late++
          return
        }
      }
      if (late && notice && typeof message.detail.orderId === "string" && !selected) {
        // Un aviso del pedido pasadas las 24 horas: el aviso aprobado con su botón (tablero 06).
        const rows = await whatsappCloudApiAdapter
          .listTemplates?.(line.config, { fetch: deps.fetch })
          .catch(() => null)
        const ready = rows
          ? await noticeMessage(
              ownerDb,
              message.storeId,
              message.detail.orderId,
              notice,
              rows,
              mediaKey,
            ).catch(() => null)
          : null
        if (!ready?.kind) {
          const why = ready?.reason
          await finish(
            why === "off" || why === "no_order" ? "out_of_window" : "waiting_template",
            why === "off"
              ? { error: "La tienda apagó este aviso" }
              : why === "no_order"
                ? { error: "El pedido ya no está" }
                : {},
          )
          run.late++
          return
        }
        kind = ready.kind
      } else if (selected || late) {
        const name =
          selected ?? current.templateName ?? (orderNotice ? "order_" + orderNotice : null)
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
        // Un mensaje aprobado con botón a la página del pedido: el último pedido de este chat.
        if (kind.type === "template" && !kind.link) {
          const link = await templateLinkIn(
            ownerDb,
            rows ?? [],
            kind,
            message.storeId,
            message.chatId,
            mediaKey,
          )
          if (link === false) {
            await finish("waiting_template", {
              error: "Ese mensaje lleva el botón del pedido y este chat no tiene uno",
            })
            run.late++
            return
          }
          if (link) kind = { ...kind, link }
        }
      } else if (!current.file) {
        // Dentro de las 24 horas: lo que solo existe en WhatsApp (tableros 04 y 05).
        const extra = extraOf(message.detail)
        const shaped = extra
          ? await interactiveOf(message.text, extra, (photoId) =>
              photoUrlFor(ownerDb, deps, mediaKey, photoId, now),
            )
          : null
        const button = shaped ? null : orderButtonOf(message.text)
        if (shaped?.type === "buttons")
          kind = { type: "text", text: shaped.body, buttons: shaped.replies }
        else if (shaped) interactive = shaped
        else if (button)
          interactive = {
            type: "link",
            body: button.body,
            button: { title: "Ver mi pedido", url: button.url },
          }
      }
      // Lo que responde a un mensaje de la clienta sale citándolo, como en WhatsApp.
      const quotedId = typeof message.detail.replyTo === "string" ? message.detail.replyTo : null
      const [quoted] = quotedId
        ? await ownerDb
            .select({ externalId: conversationMessage.externalId })
            .from(conversationMessage)
            .where(
              and(
                eq(conversationMessage.storeId, message.storeId),
                eq(conversationMessage.id, quotedId),
              ),
            )
        : []
      const cite = quoted?.externalId ? { replyToExternalId: quoted.externalId } : {}
      try {
        const plain = () =>
          sendContent(
            whatsappCloudApiAdapter,
            line.config,
            { to: message.thread!, kind: { type: "text", text: message.text }, ...cite },
            null,
            deps.attachments,
            { fetch: deps.fetch },
          )
        const { externalId } = interactive
          ? // Meta dijo que no a la forma (no salió): sale el texto, que no se duplica.
            await sendWhatsAppInteractive(line.config, message.thread, interactive, {
              fetch: deps.fetch,
            }).catch((error: unknown) => {
              if (
                !(error instanceof ProviderRejectedError) ||
                error instanceof ProviderThrottledError ||
                error.code === WHATSAPP_TOKEN_REJECTED_CODE
              )
                throw error
              console.warn(
                "gestoria-api: WhatsApp no aceptó el mensaje interactivo; sale el texto",
                error.message,
              )
              return plain()
            })
          : await sendContent(
              whatsappCloudApiAdapter,
              line.config,
              { to: message.thread, kind, ...cite },
              current.file,
              deps.attachments,
              { fetch: deps.fetch },
            )
        await finish("sent", { externalId: externalId.slice(0, 200) })
        run.sent++
        // La foto del producto que mandó Sofi (`send_photo`), después del texto. Si no sale, el
        // texto ya salió: no se reintenta ni se marca el mensaje.
        for (const photo of (kind.type === "text" && !interactive
          ? photosOf(message.detail)
          : []
        ).slice(0, 3)) {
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
        if (error instanceof ProviderThrottledError) {
          // Meta frenó por ritmo: no salió. Se suelta y sale en la vuelta siguiente, igual.
          await ownerDb
            .delete(whatsappSend)
            .where(and(eq(whatsappSend.messageId, message.id), eq(whatsappSend.state, "sending")))
          return
        }
        if (error instanceof ProviderRejectedError) {
          await finish("rejected", { error: error.message })
          // Meta ya no acepta la clave: se cayó (aviso al Dueño y franja en la Bandeja).
          if (error.code === WHATSAPP_TOKEN_REJECTED_CODE)
            await markLost(ownerDb, message.storeId, "token")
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

/**
 * El botón de un mensaje aprobado que abre la página del pedido: la clave del último pedido de
 * este chat. `null` si el mensaje no lleva botón; `false` si lo lleva y el chat no tiene pedido.
 */
async function templateLinkIn(
  ownerDb: Db,
  rows: ProviderTemplate[],
  kind: Extract<OutboundMessage["kind"], { type: "template" }>,
  storeId: string,
  chatId: string,
  key: Buffer,
): Promise<string | null | false> {
  const row = rows.find((t) => t.name === kind.name && t.language === kind.language)
  if (!row?.link) return null
  const [order] = await ownerDb.execute<{ id: string }>(sql`
    select id from sale_order where store_id = ${storeId} and conversation_id = ${chatId}
      and not test and state <> 'cancelled' order by created_at desc limit 1`)
  if (!order) return false
  const url = await ownerDb
    .transaction((tx) => storefrontOrderUrl(tx as unknown as Db, storeId, order.id, key))
    .catch(() => null)
  return url ? url.slice(url.lastIndexOf("/") + 1) : false
}

export async function inboxTemplates(
  appDb: Db,
  owner: Db,
  person: Person,
  storeId: string,
  chatId: string,
  deps: WhatsAppDeps,
) {
  const ctx = await inStore(appDb, person, storeId, "sales.handle", async (tx) => {
    if (!z.uuid().safeParse(chatId).success)
      throw new StoreError(404, "NOT_FOUND", "Ese chat ya no está")
    const [chat] = await tx
      .select({
        id: conversation.channelAccountId,
        name: conversation.customerName,
        fichaName: customer.name,
      })
      .from(conversation)
      .leftJoin(
        conversationCustomerLink,
        and(
          eq(conversationCustomerLink.conversationId, conversation.id),
          eq(conversationCustomerLink.storeId, storeId),
        ),
      )
      .leftJoin(customer, eq(customer.id, conversationCustomerLink.customerId))
      .where(
        and(
          eq(conversation.id, chatId),
          eq(conversation.storeId, storeId),
          eq(conversation.channel, "whatsapp"),
        ),
      )
      .limit(1)
    if (!chat) throw new StoreError(404, "NOT_FOUND", "Ese chat ya no está")
    // Lo que ve la clienta: el último pedido de este chat y lo que le falta por pagar.
    const [order] = await tx
      .select({
        id: saleOrder.id,
        code: saleOrder.code,
        totalCents: saleOrder.totalCents,
        currency: store.currency,
        storeName: store.name,
      })
      .from(saleOrder)
      .innerJoin(store, eq(store.id, saleOrder.storeId))
      .where(
        and(
          eq(saleOrder.storeId, storeId),
          eq(saleOrder.conversationId, chatId),
          eq(saleOrder.test, false),
          sql`${saleOrder.state} <> 'cancelled'`,
        ),
      )
      .orderBy(desc(saleOrder.createdAt))
      .limit(1)
    const [shop] = await tx.select({ name: store.name }).from(store).where(eq(store.id, storeId))
    const due = order ? (await balanceIn(tx, order)).dueCents : 0
    const full = [chat.fichaName, chat.name].find((n) => n?.trim() && !n.startsWith(UNNAMED_PREFIX))
    const custom = await tx
      .select({
        notice: storeWhatsappNotice.notice,
        version: storeWhatsappNotice.version,
        customBody: storeWhatsappNotice.customBody,
      })
      .from(storeWhatsappNotice)
      .where(eq(storeWhatsappNotice.storeId, storeId))
    return {
      accountId: chat.id,
      custom,
      values: {
        name: full?.trim().split(/\s+/)[0] ?? "",
        order: order?.code ?? "",
        store: shop?.name ?? "",
        amount: order && due > 0 ? formatMoney(due, order.currency) : "",
      },
    }
  })
  const { accountId, custom, values } = ctx
  const line = await lineOf(owner, deps, storeId)
  if (!line || !accountId || accountId !== line.config.phoneNumberId) return []
  try {
    const rows = await whatsappCloudApiAdapter.listTemplates?.(line.config, { fetch: deps.fetch })
    return (rows ?? []).filter(usableTemplate).map((row) => {
      const { name, language, body, variables, buttons, link } = row
      const { title, fields } = describeTemplate(row, custom)
      return {
        name,
        language,
        title,
        body,
        variables,
        buttons,
        fields,
        values,
        // El botón abre la página del último pedido del chat: se ve antes de enviar.
        link: link ? link.title : null,
      }
    })
  } catch {
    throw new StoreError(
      503,
      "TEMPLATES_UNAVAILABLE",
      "No se pudieron consultar los mensajes aprobados en WhatsApp",
    )
  }
}
