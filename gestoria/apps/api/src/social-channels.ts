import {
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
  readFacebookPermissions,
  subscribeAppToPage,
} from "@odentia/channels"
import { and, asc, eq, gte, inArray, isNull, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { outboundContext, sendContent, withDeliveryLock } from "./channel-outbox.js"
import { plainMessages } from "./channel-text.js"
import { recordBusinessReply } from "./conversation-history.js"
import { saveChannelMedia } from "./message-attachments.js"
import { metaFeatures } from "./meta-features.js"
import { checkPilotVersion, lockSettings, pilotFor } from "./pilot-meta.js"
import { openSecret, sealSecret } from "./secrets.js"
import { answer, type SofiDeps } from "./sofi/sofi.js"
import { inStore, StoreError } from "./stores.js"
import { conversationFor, SERVICE_WINDOW_MS, type WhatsAppDeps } from "./whatsapp.js"

export const socialChannel = z.enum(["instagram", "messenger"])
type Channel = z.infer<typeof socialChannel>
export const socialInput = z.object({ accessToken: z.string().trim().min(20).max(2000) })
const adapters = { instagram: instagramAdapter, messenger: messengerAdapter }
const pageShape = z.object({
  id: z.string().regex(/^\d+$/),
  instagram_business_account: z.object({ id: z.string().regex(/^\d+$/) }).optional(),
})
const stored = z.object({ pageId: z.string(), pageAccessToken: z.string() })
const context = (storeId: string, channel: Channel) => `${storeId}:meta:${channel}:page`

export async function socialStatus(db: Db, person: Person, storeId: string, deps: WhatsAppDeps) {
  const lines = await inStore(db, person, storeId, "settings", (tx) =>
    tx.select().from(socialConnection).where(eq(socialConnection.storeId, storeId)),
  )
  return Promise.all(
    lines.map(async (line) => {
      const channel = line.channel
      let verified = false
      if (deps.secretsKey)
        try {
          const account = await adapters[channel].validateConnection(
            config(line, deps.secretsKey, channel),
            deps,
          )
          verified = account.externalId === line.accountId
        } catch (error) {
          if (!(error instanceof ConnectionRejectedError))
            throw new StoreError(
              503,
              "META_UNAVAILABLE",
              "No se pudo comprobar la conexión con Meta",
            )
        }
      return {
        channel,
        name: line.displayName,
        verified,
        // Lo que la tienda le dejó hacer a gestorIA en Meta: de esto depende publicar y anunciar.
        permissions: metaFeatures([line]),
      }
    }),
  )
}

/**
 * Vuelve a leer en Meta qué permisos tiene la clave de cada conexión (y de su cuenta de anuncios,
 * si la tienda la dio) y lo guarda. Si Meta no responde, no se guarda nada: lo que había sigue
 * igual y se dice que no se pudo revisar. `adAccountId`: undefined no la cambia; null la quita.
 */
export async function refreshMetaPermissions(
  db: Db,
  owner: Db,
  person: Person,
  storeId: string,
  deps: WhatsAppDeps,
  adAccountId?: string | null,
) {
  const rows = await inStore(db, person, storeId, "settings", (tx) =>
    tx.select().from(socialConnection).where(eq(socialConnection.storeId, storeId)),
  )
  const meta = (await pilotFor(owner, storeId, deps)) ?? deps
  if (!meta.app || !deps.secretsKey || rows.length === 0)
    throw new StoreError(409, "META_SETUP", "Conecta primero Instagram o Messenger")
  const key = deps.secretsKey
  const appToken = `${meta.app.appId}|${meta.app.appSecret}`
  let account =
    adAccountId === undefined ? (rows.find((r) => r.adAccountId)?.adAccountId ?? null) : adAccountId
  try {
    if (adAccountId) {
      const first = rows[0]!
      const listed = await listMetaAdAccounts({
        fetch: deps.fetch,
        token: config(first, key, first.channel).pageAccessToken,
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
        const c = config(row, key, row.channel)
        const result = await readFacebookPermissions(
          { fetch: deps.fetch, token: appToken },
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

export async function disconnectSocial(db: Db, person: Person, storeId: string, channel: Channel) {
  await inStore(db, person, storeId, "settings", async (tx) => {
    await lockSettings(tx, storeId)
    await tx
      .delete(socialConnection)
      .where(and(eq(socialConnection.storeId, storeId), eq(socialConnection.channel, channel)))
  })
}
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
  const app = pilot?.app ?? deps.app
  if (!app || !deps.secretsKey || (pilot && !pilot.verifiedAt))
    throw new StoreError(
      409,
      "META_SETUP",
      "Verifica primero la aplicación de Meta y su dirección de avisos",
    )
  const key = deps.secretsKey
  try {
    const token = await inspectOwnAppToken(app, input.accessToken, app.appSecret, deps)
    if (token.appId !== app.appId || (token.expiresAt && token.expiresAt <= new Date()))
      throw new Error()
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
      const fields = {
        accountId,
        appId: app.appId,
        displayName: account.displayName,
        connectedBy: person.userId,
        connectedAt: new Date(),
        scopes: granted,
        accessTokenEnc: sealSecret(key, context(storeId, channel), JSON.stringify(credentials)),
      }
      await tx
        .insert(socialConnection)
        .values({ storeId, channel, ...fields })
        .onConflictDoUpdate({
          target: [socialConnection.storeId, socialConnection.channel],
          set: fields,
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

export function socialConfig(
  row: typeof socialConnection.$inferSelect,
  key: Buffer,
  channel: Channel,
) {
  return config(row, key, channel)
}

function config(row: typeof socialConnection.$inferSelect, key: Buffer, channel: Channel) {
  return {
    ...stored.parse(JSON.parse(openSecret(key, context(row.storeId, channel), row.accessTokenEnc))),
    instagramId: row.accountId,
    appId: row.appId,
  }
}

export async function receiveSocial(
  db: Db,
  deps: WhatsAppDeps,
  rawBody: string,
  headers: Record<string, string>,
) {
  const pending: { storeId: string; conversationId: string; saveMedia?: () => Promise<void> }[] = []
  if (
    !deps.app ||
    !deps.secretsKey ||
    !messengerAdapter.verifyWebhook({
      headers,
      rawBody,
      config: { appSecret: deps.app.appSecret },
      webhookSecret: "",
    })
  )
    return { verified: false, pending }
  const envelope = z
    .object({
      object: z.string(),
      entry: z.array(z.object({ id: z.string() }).passthrough()).max(1000),
    })
    .safeParse(JSON.parse(rawBody))
  if (!envelope.success) return { verified: true, pending }
  const channel =
    envelope.data.object === "page"
      ? "messenger"
      : envelope.data.object === "instagram"
        ? "instagram"
        : null
  if (!channel) return { verified: true, pending }
  for (const entry of envelope.data.entry) {
    const [row] = await db
      .select()
      .from(socialConnection)
      .where(
        and(
          eq(socialConnection.accountId, entry.id),
          eq(socialConnection.channel, channel),
          eq(socialConnection.appId, deps.app.appId),
        ),
      )
    if (
      !row ||
      (deps.storeId ? row.storeId !== deps.storeId : await pilotFor(db, row.storeId, deps))
    )
      continue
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
  return { verified: true, pending }
}

export async function sendSocial(db: Db, deps: WhatsAppDeps) {
  const key = deps.secretsKey
  if (!key) return
  const pending = await db
    .select({
      line: socialConnection,
      chatId: conversation.id,
      id: conversationMessage.id,
      text: conversationMessage.text,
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
      if (
        !current.lastCustomerAt ||
        Date.now() - current.lastCustomerAt.getTime() >= SERVICE_WINDOW_MS ||
        !m.thread
      ) {
        await db.update(whatsappSend).set({ state: "out_of_window" }).where(where)
        return
      }
      try {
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
            ),
          )
        if (!active) {
          await db
            .update(whatsappSend)
            .set({ state: "rejected", error: "Cambió la conexión del canal" })
            .where(where)
          return
        }
        // Instagram y Messenger no tienen formato: el texto va limpio y, si no entra, en partes
        // seguidas. Con un archivo, el texto no se manda (como antes).
        const parts = current.file ? [m.text] : plainMessages(m.text, channel)
        let sent: { externalId: string } | null = null
        try {
          for (const text of parts.length ? parts : [m.text])
            sent = await sendContent(
              adapters[channel],
              config(active, key, channel),
              { to: m.thread, kind: { type: "text", text } },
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
        await db
          .update(whatsappSend)
          .set({ state: error instanceof ProviderRejectedError ? "rejected" : "in_doubt" })
          .where(where)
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
