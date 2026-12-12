import {
  accountCopy,
  conversation,
  conversationMessage,
  type Db,
  socialConnection,
  whatsappSend,
} from "@gestoria/db"
import {
  ConnectionRejectedError,
  inspectOwnAppToken,
  instagramAdapter,
  listMetaAdAccounts,
  messengerAdapter,
  ProviderRejectedError,
  ProviderThrottledError,
  readFacebookPermissions,
  subscribeAppToPage,
} from "@shared/channels"
import { and, asc, eq, gte, inArray, isNull, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { outboundContext, sendContent, withDeliveryLock } from "./channel-outbox.js"
import { plainMessages } from "./channel-text.js"
import { recordBusinessReply } from "./conversation-history.js"
import { saveChannelMedia } from "./message-attachments.js"
import { metaFeatures } from "./meta-features.js"
import { markSocialLost, probeSocial } from "./meta-lost.js"
import { checkPilotVersion, lockSettings, pilotFor } from "./pilot-meta.js"
import { openSecret, sealSecret } from "./secrets.js"
import { answer, type SofiDeps } from "./sofi/sofi.js"
import { inStore, StoreError } from "./stores.js"
import {
  conversationFor,
  inReview,
  isDemoStore,
  pasteAllowed,
  SERVICE_WINDOW_MS,
  tokenExpiresError,
  type WhatsAppDeps,
} from "./whatsapp.js"
import { staleNoticeReason } from "./whatsapp-notices.js"

export const socialChannel = z.enum(["instagram", "messenger"])
type Channel = z.infer<typeof socialChannel>
type Row = typeof socialConnection.$inferSelect
export const socialInput = z.object({ accessToken: z.string().trim().min(20).max(2000) })
const adapters = { instagram: instagramAdapter, messenger: messengerAdapter }
const pageShape = z.object({
  id: z.string().regex(/^\d+$/),
  instagram_business_account: z.object({ id: z.string().regex(/^\d+$/) }).optional(),
})
/** Lo que se guarda cifrado: la página y su clave, o la clave de Instagram Login. */
const storedPage = z.object({ pageId: z.string(), pageAccessToken: z.string() })
const storedInstagram = z.object({ accessToken: z.string() })
export const socialContext = (storeId: string, channel: Channel) =>
  `${storeId}:meta:${channel}:page`

const graphVersionOf = (deps: WhatsAppDeps) =>
  deps.app?.graphVersion ?? deps.graphVersion ?? "v25.0"

/**
 * Los botones que el servidor puede ofrecer: cada uno con su configuración en Meta y ya aprobado
 * por Meta (`inReview`). Uno apagado se ve con «Muy pronto».
 */
export function socialButtons(deps: WhatsAppDeps) {
  const ready = Boolean(deps.secretsKey && deps.apiURL)
  const messenger = ready && Boolean(deps.app) && !inReview(deps, "messenger")
  return {
    instagram:
      ready &&
      Boolean(deps.instagramApp || (deps.app && deps.instagramConfigId)) &&
      !inReview(deps, "instagram"),
    messenger: messenger && Boolean(deps.pagesConfigId),
    messengerPublish: messenger && Boolean(deps.publishConfigId),
  }
}

export async function socialStatus(
  db: Db,
  owner: Db,
  person: Person,
  storeId: string,
  deps: WhatsAppDeps,
) {
  const rows = await inStore(db, person, storeId, "settings", (tx) =>
    tx
      .select({ line: socialConnection, connectedByName: accountCopy.name })
      .from(socialConnection)
      .leftJoin(accountCopy, eq(accountCopy.userId, socialConnection.connectedBy))
      .where(eq(socialConnection.storeId, storeId)),
  )
  // Una tienda demo no tiene claves de verdad: no se le pregunta a Meta (nada sale de ella).
  const demo = await isDemoStore(owner, storeId)
  const lines = await Promise.all(
    rows.map(async ({ line, connectedByName }) => {
      const channel = line.channel
      let lost = line.lostAt ? { at: line.lostAt.toISOString(), reason: line.lostReason! } : null
      let verified = false
      if (!lost && demo) verified = true
      else if (!lost && deps.secretsKey)
        try {
          const c = config(line, deps.secretsKey, channel)
          try {
            const account = await adapters[channel].validateConnection(c, deps)
            verified = account.externalId === line.accountId
          } catch (error) {
            // Se cayó solo si Meta lo dice con su código (190, permisos, 368, 492). Un límite de
            // ritmo, otro error (100/803) o que no respondió: sin verificar, pero no caída.
            if (error instanceof ConnectionRejectedError) {
              const reason = await probeSocial(probeOf(line, c, deps), deps.fetch)
              if (reason) {
                await markSocialLost(owner, storeId, channel, reason, line.connectedAt)
                lost = { at: new Date().toISOString(), reason }
              }
            }
          }
        } catch {
          verified = false
        }
      return {
        channel,
        name: line.displayName,
        accountId: line.accountId,
        via: line.via,
        connectedWith: line.connectedWith,
        connectedAt: line.connectedAt.toISOString(),
        connectedByName: connectedByName ?? null,
        verified,
        lost,
        // Lo que la tienda le dejó hacer a gestorIA en Meta: de esto depende publicar y anunciar.
        permissions: (({ connected: _, ...rest }) => rest)(metaFeatures([line])),
      }
    }),
  )
  return { buttons: socialButtons(deps), lines }
}

/** A dónde preguntar si la línea sigue viva, con su clave. */
function probeOf(row: Row, c: ReturnType<typeof config>, deps: WhatsAppDeps) {
  const graphVersion = graphVersionOf(deps)
  if (row.via === "instagram")
    return {
      host: "instagram" as const,
      graphVersion,
      path: "me?fields=user_id",
      token: c.accessToken,
    }
  return {
    host: "facebook" as const,
    graphVersion,
    // El inicio de sesión unificado no tiene página: se pregunta por la cuenta de Instagram.
    path: row.via === "unified" ? `${row.accountId}?fields=id` : `${c.pageId}?fields=id`,
    token: c.accessToken,
  }
}

/**
 * Vuelve a leer en Meta qué permisos tiene la clave de cada conexión (y de su cuenta de anuncios,
 * si la tienda la dio) y lo guarda. Si Meta no responde, no se guarda nada: lo que había sigue
 * igual y se dice que no se pudo revisar. `adAccountId`: undefined no la cambia; null la quita.
 * Solo las conexiones por una página de Facebook: Instagram Login no publica ni anuncia aquí.
 */
export async function refreshMetaPermissions(
  db: Db,
  owner: Db,
  person: Person,
  storeId: string,
  deps: WhatsAppDeps,
  adAccountId?: string | null,
) {
  const rows = (
    await inStore(db, person, storeId, "settings", (tx) =>
      tx.select().from(socialConnection).where(eq(socialConnection.storeId, storeId)),
    )
  ).filter((row) => row.via === "facebook")
  const meta = (await pilotFor(owner, storeId, deps)) ?? deps
  if (!meta.app || !deps.secretsKey || rows.length === 0)
    throw new StoreError(409, "META_SETUP", "Conecta primero Instagram o Messenger")
  const key = deps.secretsKey
  let account =
    adAccountId === undefined ? (rows.find((r) => r.adAccountId)?.adAccountId ?? null) : adAccountId
  try {
    if (adAccountId) {
      const first = rows[0]!
      const listed = await listMetaAdAccounts({
        fetch: deps.fetch,
        token: pageConfig(first, key).pageAccessToken,
      })
      if (!listed.some((a) => a.id === adAccountId && a.canAdvertise))
        throw new StoreError(
          400,
          "AD_ACCOUNT",
          "Esa cuenta de anuncios no está disponible con tu conexión de Meta",
        )
      account = adAccountId
    }
    const checked = await Promise.all(
      rows.map(async (row) => {
        const c = pageConfig(row, key)
        // La clave de la app con la que se conectó: la de gestorIA (botón) o la propia.
        const app = row.connectedWith === "button" ? deps.app : meta.app
        const result = await readFacebookPermissions(
          { fetch: deps.fetch, token: `${app!.appId}|${app!.appSecret}` },
          c.pageAccessToken,
          {
            pageId: c.pageId,
            ...(row.channel === "instagram" && { instagramId: row.accountId }),
            ...(account && { adAccountId: account }),
          },
        )
        return { row, granted: result.granted }
      }),
    )
    await inStore(db, person, storeId, "settings", async (tx) => {
      for (const { row, granted } of checked)
        await tx
          .update(socialConnection)
          .set({ scopes: granted, adAccountId: account })
          .where(
            and(eq(socialConnection.storeId, storeId), eq(socialConnection.channel, row.channel)),
          )
    })
  } catch (error) {
    if (error instanceof StoreError) throw error
    throw new StoreError(
      502,
      "META_UNAVAILABLE",
      "No se pudieron revisar los permisos en Meta. Prueba de nuevo en un momento.",
    )
  }
  const fresh = await inStore(db, person, storeId, "settings", (tx) =>
    tx.select().from(socialConnection).where(eq(socialConnection.storeId, storeId)),
  )
  return { permissions: metaFeatures(fresh) }
}

/** Las cuentas de anuncios que deja ver la conexión por Facebook de la tienda. */
export async function listAdAccounts(db: Db, person: Person, storeId: string, deps: WhatsAppDeps) {
  const rows = await inStore(db, person, storeId, "settings", (tx) =>
    tx.select().from(socialConnection).where(eq(socialConnection.storeId, storeId)),
  )
  const first = rows.find((row) => row.via === "facebook" && !row.lostAt)
  if (!first || !deps.secretsKey)
    throw new StoreError(409, "META_SETUP", "Conecta primero Messenger o Instagram con tu página")
  try {
    const listed = await listMetaAdAccounts({
      fetch: deps.fetch,
      token: pageConfig(first, deps.secretsKey).pageAccessToken,
    })
    return listed.map((a) => ({
      id: a.id,
      name: a.name,
      currency: a.currency ?? null,
      canAdvertise: a.canAdvertise,
    }))
  } catch {
    throw new StoreError(
      502,
      "META_UNAVAILABLE",
      "No se pudieron leer tus cuentas de anuncios en Meta. Prueba de nuevo en un momento.",
    )
  }
}

export async function disconnectSocial(db: Db, person: Person, storeId: string, channel: Channel) {
  await inStore(db, person, storeId, "settings", async (tx) => {
    await lockSettings(tx, storeId)
    await tx
      .delete(socialConnection)
      .where(and(eq(socialConnection.storeId, storeId), eq(socialConnection.channel, channel)))
  })
}

/**
 * Conectar con las claves de la app propia de la tienda (verificada). La tienda demo (y un
 * servidor sin los botones) sigue como antes. Una clave que vence no se acepta: se cortaría sola.
 */
export async function connectSocial(
  db: Db,
  owner: Db,
  person: Person,
  storeId: string,
  channel: Channel,
  input: z.infer<typeof socialInput>,
  deps: WhatsAppDeps,
) {
  await inStore(db, person, storeId, "settings", async () => {})
  const pilot = await pilotFor(owner, storeId, deps)
  const usesPilot = Boolean(pilot?.verifiedAt)
  const app = usesPilot
    ? pilot!.app
    : !pilot && (await pasteAllowed(owner, storeId, deps))
      ? deps.app
      : null
  if (!app || !deps.secretsKey)
    throw new StoreError(
      409,
      "META_SETUP",
      "Verifica primero tu app de Meta y su dirección de avisos",
    )
  const key = deps.secretsKey
  let token: Awaited<ReturnType<typeof inspectOwnAppToken>>
  try {
    token = await inspectOwnAppToken(app, input.accessToken, app.appSecret, deps)
  } catch {
    throw new StoreError(
      400,
      "META_CONNECT",
      "No se pudo verificar la cuenta y su suscripción en Meta. Revisa la aplicación y la clave de página.",
    )
  }
  if (token.expiresAt) throw tokenExpiresError(token.expiresAt)
  try {
    if (token.appId !== app.appId) throw new Error()
    const me = await deps.fetch(
      `https://graph.facebook.com/${app.graphVersion}/me?fields=id,instagram_business_account`,
      {
        headers: { Authorization: "Bearer " + input.accessToken },
        redirect: "error",
        signal: AbortSignal.timeout(12000),
      },
    )
    if (!me.ok) throw new Error()
    const page = pageShape.parse(await me.json())
    const accountId = channel === "messenger" ? page.id : page.instagram_business_account?.id
    if (!accountId)
      throw new StoreError(
        400,
        "NO_INSTAGRAM",
        "La página no tiene una cuenta profesional de Instagram vinculada",
      )
    const credentials = { pageId: page.id, pageAccessToken: input.accessToken }
    const account = await adapters[channel].validateConnection(
      { ...credentials, instagramId: accountId },
      deps,
    )
    if (account.externalId !== accountId) throw new Error()
    await subscribeAppToPage(app, page.id, input.accessToken, deps)
    // Los permisos que la tienda dio con esa clave: de ellos depende publicar y anunciar. Si Meta
    // no los dice, quedan en blanco (apagado): nunca se suponen.
    const [previous] = await owner
      .select({ adAccountId: socialConnection.adAccountId })
      .from(socialConnection)
      .where(eq(socialConnection.storeId, storeId))
    const granted = await readFacebookPermissions(
      { fetch: deps.fetch, token: `${app.appId}|${app.appSecret}` },
      input.accessToken,
      {
        pageId: page.id,
        ...(channel === "instagram" && { instagramId: accountId }),
        ...(previous?.adAccountId && { adAccountId: previous.adAccountId }),
      },
    )
      .then((result) => result.granted)
      .catch(() => [] as string[])
    await inStore(db, person, storeId, "settings", async (tx) => {
      await checkPilotVersion(tx, storeId, pilot?.version)
      await saveLine(tx, storeId, channel, {
        accountId,
        appId: app.appId,
        displayName: account.displayName,
        connectedBy: person.userId,
        scopes: granted,
        accessTokenEnc: sealSecret(
          key,
          socialContext(storeId, channel),
          JSON.stringify(credentials),
        ),
        via: "facebook",
        connectedWith: "own_app",
        tokenExpiresAt: null,
      })
    })
  } catch (error) {
    if (error instanceof StoreError) throw error
    throw new StoreError(
      400,
      "META_CONNECT",
      "No se pudo verificar la cuenta y su suscripción en Meta. Revisa la aplicación y la clave de página.",
    )
  }
  return { connected: true }
}

/**
 * Guarda (o reemplaza) la línea de la tienda en ese canal, como recién conectada: volver a
 * conectar limpia «Se cayó». Una cuenta de otra tienda la frena la base (`social_connection_account_key`).
 */
export async function saveLine(
  tx: Db,
  storeId: string,
  channel: Channel,
  line: Pick<
    Row,
    | "accountId"
    | "appId"
    | "displayName"
    | "connectedBy"
    | "scopes"
    | "accessTokenEnc"
    | "via"
    | "connectedWith"
    | "tokenExpiresAt"
  >,
) {
  const fields = { ...line, connectedAt: new Date(), lostAt: null, lostReason: null }
  await tx
    .insert(socialConnection)
    .values({ storeId, channel, ...fields })
    .onConflictDoUpdate({
      target: [socialConnection.storeId, socialConnection.channel],
      set: fields,
    })
}

/** La página y su clave, para lo que se hace con la página (publicar, anunciar, permisos). */
export function socialConfig(row: Row, key: Buffer, _channel: Channel) {
  return pageConfig(row, key)
}

function pageConfig(row: Row, key: Buffer) {
  if (row.via !== "facebook")
    throw new Error(
      "Instagram sin página (Instagram Login o inicio de sesión unificado) no tiene página de Facebook",
    )
  const c = config(row, key, row.channel)
  return {
    pageId: c.pageId!,
    pageAccessToken: c.accessToken,
    instagramId: row.accountId,
    appId: row.appId,
  }
}

/**
 * Lo que necesita el adaptador común: por la página (`pageId` y `pageAccessToken`) o, sin página,
 * la clave de Instagram (`accessToken`): la de Instagram Login o, con `via: "unified"`, la de la
 * integración del inicio de sesión unificado.
 */
function config(row: Row, key: Buffer, channel: Channel) {
  const raw: unknown = JSON.parse(
    openSecret(key, socialContext(row.storeId, channel), row.accessTokenEnc),
  )
  if (channel === "instagram" && (row.via === "instagram" || row.via === "unified")) {
    const { accessToken } = storedInstagram.parse(raw)
    return {
      instagramId: row.accountId,
      accessToken,
      appId: row.appId,
      pageId: null as string | null,
      ...(row.via === "unified" && { via: "unified" as const }),
    }
  }
  const page = storedPage.parse(raw)
  return {
    ...page,
    instagramId: row.accountId,
    accessToken: page.pageAccessToken,
    appId: row.appId,
  }
}

/**
 * Los avisos de Messenger e Instagram. En la dirección de la app de gestorIA llegan firmados con
 * su clave (Messenger y el Instagram por la página) o con la de la app de Instagram (Instagram
 * Login, donde `entry.id` es el `user_id` de la cuenta). En la de la app propia, con la suya.
 */
export async function receiveSocial(
  db: Db,
  deps: WhatsAppDeps,
  rawBody: string,
  headers: Record<string, string>,
) {
  const pending: { storeId: string; conversationId: string; saveMedia?: () => Promise<void> }[] = []
  const candidates = [
    deps.app,
    ...(deps.storeId || !deps.instagramApp ? [] : [deps.instagramApp]),
  ].filter((a): a is { appId: string; appSecret: string } => Boolean(a))
  const signedBy = deps.secretsKey
    ? candidates.find((candidate) =>
        messengerAdapter.verifyWebhook({
          headers,
          rawBody,
          config: { appSecret: candidate.appSecret },
          webhookSecret: "",
        }),
      )
    : undefined
  if (!signedBy || !deps.secretsKey) return { verified: false, handled: false, pending }
  let body: unknown
  try {
    body = JSON.parse(rawBody)
  } catch {
    return { verified: true, handled: false, pending }
  }
  const envelope = z
    .object({
      object: z.string(),
      entry: z.array(z.object({ id: z.string() }).passthrough()).max(1000),
    })
    .safeParse(body)
  if (!envelope.success) return { verified: true, handled: false, pending }
  const channel =
    envelope.data.object === "page"
      ? "messenger"
      : envelope.data.object === "instagram"
        ? "instagram"
        : null
  if (!channel) return { verified: true, handled: false, pending }
  for (const entry of envelope.data.entry) {
    const [row] = await db
      .select()
      .from(socialConnection)
      .where(
        and(
          eq(socialConnection.accountId, entry.id),
          eq(socialConnection.channel, channel),
          eq(socialConnection.appId, signedBy.appId),
        ),
      )
    if (!row) continue
    // Con la app propia llegan a su dirección; lo del botón (y lo de antes sin app propia), aquí.
    if (deps.storeId) {
      if (row.storeId !== deps.storeId || row.connectedWith !== "own_app") continue
    } else if (row.connectedWith !== "button" && (await pilotFor(db, row.storeId, deps))) continue
    const parsed = await adapters[channel].parseWebhook({
      headers,
      rawBody: JSON.stringify({ object: envelope.data.object, entry: [entry] }),
      config: config(row, deps.secretsKey, channel),
    })
    for (const m of parsed.messages) {
      if (m.history) continue
      const content = m.content
      const text =
        content.type === "text"
          ? content.text
          : content.type === "media"
            ? content.caption || "(Adjunto)"
            : null
      if (!text) continue
      if (m.fromBusinessApp) {
        const id = await conversationFor(
          db,
          row.storeId,
          channel,
          row.accountId,
          m.externalThreadId,
          m.senderDisplayName,
        )
        await recordBusinessReply(db, row.storeId, id, m.externalMessageId, text, channel)
        continue
      }
      await db.transaction(async (tx) => {
        const id = await conversationFor(
          tx as unknown as Db,
          row.storeId,
          channel,
          row.accountId,
          m.externalThreadId,
          m.senderDisplayName,
        )
        const [saved] = await tx
          .insert(conversationMessage)
          .values({
            storeId: row.storeId,
            conversationId: id,
            author: "customer",
            text: text.slice(0, 4000),
            externalId: m.externalMessageId,
            detail: {
              inboundReview: content.type === "media" ? "attachment" : "message",
              ...(content.type === "media" && content.mimeType.startsWith("image/")
                ? { photo: true }
                : {}),
            },
            actorUserId: "channel:" + channel,
          })
          .onConflictDoNothing()
          .returning({ id: conversationMessage.id })
        if (!saved) return
        await tx
          .update(conversation)
          .set({
            lastCustomerAt: sql`greatest(${conversation.lastCustomerAt},least(${m.sentAt}::timestamptz,now()))`,
            closedAt: null,
            handler: sql`case when ${conversation.closedAt} is null then ${conversation.handler} else 'sofi' end`,
            updatedAt: new Date(),
          })
          .where(eq(conversation.id, id))
        const fetchMedia = adapters[channel].fetchMedia
        const files = deps.attachments
        const saveMedia =
          content.type === "media" && files && fetchMedia
            ? async () => {
                const media = await fetchMedia(
                  config(row, deps.secretsKey!, channel),
                  content.mediaExternalId,
                  { fetch: deps.fetch, media: { maxBytes: 8 * 1024 * 1024, timeoutMs: 15000 } },
                )
                await saveChannelMedia(db, files, row.storeId, id, saved.id, media)
              }
            : undefined
        pending.push({ storeId: row.storeId, conversationId: id, saveMedia })
      })
    }
    for (const status of parsed.statuses)
      if (status.status === "delivered" || status.status === "read") {
        await db
          .update(whatsappSend)
          .set({ state: status.status, updatedAt: new Date() })
          .where(
            and(
              eq(whatsappSend.storeId, row.storeId),
              eq(whatsappSend.externalId, status.externalMessageId),
              inArray(
                whatsappSend.state,
                status.status === "read" ? ["sent", "delivered"] : ["sent"],
              ),
            ),
          )
      }
  }
  return { verified: true, handled: true, pending }
}

/**
 * Envía por Instagram y Messenger lo que espera. Con la línea caída no sale nada (queda esperando
 * a que se vuelva a conectar). Si Meta frena por ritmo, no salió: se suelta y sale en la vuelta
 * siguiente. Si Meta lo rechaza, se mira por qué: si la conexión se cayó, se anota.
 */
export async function sendSocial(db: Db, deps: WhatsAppDeps) {
  const key = deps.secretsKey
  if (!key) return
  const pending = await db
    .select({
      line: socialConnection,
      chatId: conversation.id,
      id: conversationMessage.id,
      text: conversationMessage.text,
      detail: conversationMessage.detail,
      thread: conversation.externalThreadId,
      last: conversation.lastCustomerAt,
    })
    .from(conversationMessage)
    .innerJoin(conversation, eq(conversation.id, conversationMessage.conversationId))
    .innerJoin(
      socialConnection,
      and(
        eq(socialConnection.storeId, conversation.storeId),
        eq(socialConnection.channel, conversation.channel),
        eq(socialConnection.accountId, conversation.channelAccountId),
      ),
    )
    .leftJoin(whatsappSend, eq(whatsappSend.messageId, conversationMessage.id))
    .where(
      and(
        isNull(whatsappSend.messageId),
        isNull(socialConnection.lostAt),
        eq(conversationMessage.delivery, "unsent"),
        gte(conversationMessage.createdAt, socialConnection.connectedAt),
      ),
    )
    .orderBy(asc(conversationMessage.seq))
    .limit(50)
  for (const m of pending) {
    await withDeliveryLock(deps.chatLocks ?? db, m.line.storeId, m.chatId, async () => {
      const channel = socialChannel.parse(m.line.channel)
      const [claim] = await db
        .insert(whatsappSend)
        .values({ storeId: m.line.storeId, messageId: m.id, state: "sending" })
        .onConflictDoNothing()
        .returning({ id: whatsappSend.messageId })
      if (!claim) return
      const where = eq(whatsappSend.messageId, m.id)
      const current = await outboundContext(db, m.line.storeId, m.id)
      if (!current || current.blocked) {
        await db
          .update(whatsappSend)
          .set({ state: "rejected", error: current?.blocked ?? "Ya no está el chat" })
          .where(where)
        return
      }
      // Un aviso del pedido sale solo si sigue valiendo con el pedido de ahora.
      const notice = m.detail.orderNotice
      const stale =
        typeof notice === "string" && typeof m.detail.orderId === "string"
          ? await staleNoticeReason(db, m.line.storeId, m.detail.orderId, notice)
          : null
      if (stale) {
        await db
          .update(whatsappSend)
          .set({ state: "rejected", error: `Ya no correspondía: ${stale}.` })
          .where(where)
        return
      }
      if (
        !current.lastCustomerAt ||
        Date.now() - current.lastCustomerAt.getTime() >= SERVICE_WINDOW_MS ||
        !m.thread
      ) {
        await db.update(whatsappSend).set({ state: "out_of_window" }).where(where)
        return
      }
      const [active] = await db
        .select()
        .from(socialConnection)
        .where(
          and(
            eq(socialConnection.storeId, m.line.storeId),
            eq(socialConnection.channel, channel),
            eq(socialConnection.connectedAt, m.line.connectedAt),
            eq(socialConnection.accountId, m.line.accountId),
            eq(socialConnection.appId, m.line.appId),
            isNull(socialConnection.lostAt),
          ),
        )
      if (!active) {
        await db
          .update(whatsappSend)
          .set({ state: "rejected", error: "Cambió la conexión del canal" })
          .where(where)
        return
      }
      let c: ReturnType<typeof config>
      try {
        c = config(active, key, channel)
      } catch {
        await db
          .update(whatsappSend)
          .set({ state: "rejected", error: "No se pudo abrir la conexión del canal" })
          .where(where)
        return
      }
      try {
        // Instagram y Messenger no tienen formato: el texto va limpio y, si no entra, en partes
        // seguidas. Con un archivo, el texto no se manda (como antes).
        const parts = current.file ? [m.text] : plainMessages(m.text, channel)
        // Lo que responde a un mensaje de la clienta sale citándolo (`reply_to`), como en
        // WhatsApp; si el texto va en partes, cita la primera.
        const quotedId = typeof m.detail.replyTo === "string" ? m.detail.replyTo : null
        const [quoted] = quotedId
          ? await db
              .select({ externalId: conversationMessage.externalId })
              .from(conversationMessage)
              .where(
                and(
                  eq(conversationMessage.storeId, m.line.storeId),
                  eq(conversationMessage.id, quotedId),
                ),
              )
          : []
        let sent: { externalId: string } | null = null
        try {
          for (const text of parts.length ? parts : [m.text])
            sent = await sendContent(
              adapters[channel],
              c,
              {
                to: m.thread,
                kind: { type: "text", text },
                ...(!sent && quoted?.externalId ? { replyToExternalId: quoted.externalId } : {}),
              },
              current.file,
              deps.attachments,
              deps,
            )
        } catch (error) {
          // Si ya salió una parte, no se sabe qué vio la clienta: no se reintenta como si nada.
          if (sent) throw new Error("Se mandó solo una parte del mensaje", { cause: error })
          throw error
        }
        await db
          .update(whatsappSend)
          .set({ state: "sent", externalId: sent?.externalId })
          .where(where)
      } catch (error) {
        if (error instanceof ProviderThrottledError) {
          // No salió: se suelta para la vuelta siguiente (no es ambiguo ni un rechazo).
          await db.delete(whatsappSend).where(and(where, eq(whatsappSend.state, "sending")))
          return
        }
        await db
          .update(whatsappSend)
          .set({ state: error instanceof ProviderRejectedError ? "rejected" : "in_doubt" })
          .where(where)
        if (error instanceof ProviderRejectedError) {
          const reason = await probeSocial(probeOf(active, c, deps), deps.fetch)
          if (reason) await markSocialLost(db, active.storeId, channel, reason, active.connectedAt)
        }
      }
    })
  }
}

export async function afterSocial(
  db: Db,
  deps: WhatsAppDeps,
  sofi: SofiDeps,
  pending: { storeId: string; conversationId: string; saveMedia?: () => Promise<void> }[],
) {
  for (const item of pending)
    await item
      .saveMedia?.()
      .catch(() => console.warn("gestoria-api: no se pudo guardar el adjunto del canal"))
  for (const { storeId, conversationId } of pending) await answer(sofi, storeId, conversationId)
  await sendSocial(db, deps)
}
