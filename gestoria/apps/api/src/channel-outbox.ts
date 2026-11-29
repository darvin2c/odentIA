import {
  argosBrief,
  conversation,
  conversationMessage,
  type Db,
  messageAttachment,
  withSessionLock,
} from "@gestoria/db"
import {
  type ChannelAdapter,
  type ChannelAdapterDeps,
  type OutboundMessage,
  ProviderRejectedError,
} from "@odentia/channels"
import { and, eq, sql } from "drizzle-orm"
import { familyIn, lastConsentIn } from "./customer-profile.js"
import { conversationRecordsIn } from "./customers.js"
import type { Storage } from "./files.js"
import { CAMPAIGN_TEMPLATES, campaignConsentReason } from "./sofi/campaigns.js"
import { paidAfterBriefSql } from "./sofi/campaigns-money.js"

/** Si el servidor cae después del webhook, la tienda ve el chat pendiente. Nunca repite una respuesta. */
export async function reviewInterruptedIntake(db: Db) {
  await db.execute(sql`
    with pending as materialized (
      select m.id,m.store_id,m.conversation_id,m.seq,m.created_at,
        m.detail->>'inboundReview'='attachment'
          and not exists(select 1 from message_attachment a where a.store_id=m.store_id and a.message_id=m.id)
          and not exists(select 1 from conversation_photo p where p.store_id=m.store_id and p.message_id=m.id) as missing_file
      from conversation_message m
      where m.detail ? 'inboundReview' and m.author='customer'
        and m.created_at < now()-interval '5 minutes'
      order by m.created_at limit 100
    ), checked as materialized (
      select * from pending where pg_try_advisory_xact_lock(hashtext('sofi:' || conversation_id))
    ), waiting as (
      update conversation c set handler='person', assigned_user_id=null, updated_at=now(),
        waiting_reason=case when m.missing_file then 'No se pudo guardar el archivo de la clienta'
          else 'El mensaje de la clienta quedó sin respuesta' end
      from checked m where c.id=m.conversation_id and c.store_id=m.store_id
        and c.handler='sofi' and c.closed_at is null
        and (c.human_took_over_at is null or c.human_took_over_at < m.created_at)
        and (m.missing_file or not exists(select 1 from conversation_message later
          where later.store_id=m.store_id and later.conversation_id=c.id and later.seq>m.seq))
    )
    update conversation_message m set detail=m.detail-'inboundReview'
      from checked where m.id=checked.id and m.store_id=checked.store_id
  `)
}

/** Un aviso conserva su id y su hora original. Conectar o reconectar nunca libera la cola anterior. */
export async function queueOrderNotices(db: Db) {
  await db.execute(sql`
    insert into conversation_message (id, store_id, conversation_id, author, text, delivery, actor_user_id, detail, created_at)
    select e.id,e.store_id,c.id,'person',left(e.detail->>'texto',4000),'unsent','system:orders',
      jsonb_build_object('orderNotice',case e.detail->>'tipo' when 'resumen' then 'summary' when 'cambio' then 'exchange' when 'cambiado' then 'changed' else e.detail->>'tipo' end,'orderId',o.id),e.created_at
    from order_event e join sale_order o on o.id=e.order_id and o.store_id=e.store_id
      join conversation c on c.id=o.conversation_id and c.store_id=o.store_id
      left join store_whatsapp w on c.channel='whatsapp' and w.store_id=c.store_id and w.phone_number_id=c.channel_account_id
      left join social_connection s on s.store_id=c.store_id and s.channel=c.channel and s.account_id=c.channel_account_id
    where e.action='notice' and not o.test and c.external_thread_id is not null
      and e.created_at >= coalesce(w.connected_at,s.connected_at)
      and coalesce(e.detail->>'abierto','false') <> 'true' and coalesce(e.detail->>'porUsted','false') <> 'true'
      and coalesce(e.detail->>'enviado','false') <> 'true' and length(trim(e.detail->>'texto')) > 0
      and not exists(select 1 from conversation_message m where m.id=e.id)
    order by e.seq limit 50 on conflict(id) do nothing
  `)
}

export async function outboundContext(db: Db, storeId: string, messageId: string) {
  const [row] = await db
    .select({ chat: conversation, message: conversationMessage, file: messageAttachment })
    .from(conversationMessage)
    .innerJoin(conversation, eq(conversation.id, conversationMessage.conversationId))
    .leftJoin(
      messageAttachment,
      and(
        eq(messageAttachment.storeId, storeId),
        eq(messageAttachment.messageId, conversationMessage.id),
      ),
    )
    .where(
      and(
        eq(conversation.storeId, storeId),
        eq(conversationMessage.storeId, storeId),
        eq(conversationMessage.id, messageId),
      ),
    )
  if (!row) return null
  const { chat, message } = row
  const automatic = message.author === "sofi"
  const superseded = automatic && chat.humanTookOverAt && message.createdAt <= chat.humanTookOverAt
  let blocked = superseded ? "La persona tomó la atención antes del envío" : null
  let templateName: string | null = null
  if (message.followUp) {
    const [brief] = await db
      .select()
      .from(argosBrief)
      .where(and(eq(argosBrief.storeId, storeId), eq(argosBrief.messageId, message.id)))
    if (brief && (brief.state !== "written" || brief.deadlineAt <= new Date()))
      blocked = "La campaña ya terminó"
    if (chat.handler === "person" || chat.closedAt)
      blocked = "La atención de la persona tiene prioridad"
    const records = await conversationRecordsIn(db, storeId, chat.id)
    const family = records && !records.mixed ? await familyIn(db, storeId, records.root) : []
    const consent = await lastConsentIn(db, storeId, family, {
      conversationId: chat.id,
      skipTest: true,
    })
    if (records?.mixed) blocked = "Falta identificar a la clienta"
    blocked ??= campaignConsentReason(consent?.state ?? "not_asked", brief?.action) || null
    if (brief) {
      const [paid] = await db.execute(
        sql`select b.id from argos_brief b where b.id=${brief.id} and ${paidAfterBriefSql}`,
      )
      if (paid) blocked = "La clienta ya pagó el pedido"
    }
    templateName = brief ? CAMPAIGN_TEMPLATES[brief.action] : null
  }
  return { blocked, templateName, lastCustomerAt: chat.lastCustomerAt, file: row.file }
}

/** Capacidad opcional del adaptador compartido. Un despliegue anterior nunca publica el adjunto. */
export type FileAdapter = ChannelAdapter & {
  sendFile?: (
    config: Record<string, unknown>,
    to: string,
    file: File,
    deps: ChannelAdapterDeps,
  ) => Promise<{ externalId: string }>
}

export async function sendContent(
  adapter: FileAdapter,
  config: Record<string, unknown>,
  message: OutboundMessage,
  file: typeof messageAttachment.$inferSelect | null,
  files: Storage | null | undefined,
  deps: ChannelAdapterDeps,
) {
  if (!file) return adapter.sendMessage(config, message, deps)
  if (!adapter.sendFile || !files)
    throw new ProviderRejectedError("El envío privado de archivos aún no está disponible")
  if (message.kind.type !== "text")
    throw new ProviderRejectedError("Este archivo requiere una ventana de atención abierta")
  const bytes = await files.get(file.objectKey).catch(() => null)
  if (!bytes) throw new ProviderRejectedError("No se pudo leer el archivo para enviarlo")
  return adapter.sendFile(
    config,
    message.to,
    new File([new Uint8Array(bytes)], file.filename, { type: file.contentType }),
    deps,
  )
}

export async function syncCampaignReceipts(db: Db) {
  await db.execute(sql`
    update argos_brief b set send_state = case when s.state in ('sent','delivered','read') then s.state else 'failed' end,
      sent_at = case when s.state in ('sent','delivered','read') then coalesce(b.sent_at,s.updated_at) else null end,
      updated_at = now()
    from whatsapp_send s where b.store_id=s.store_id and b.message_id=s.message_id
      and b.state in ('written','closed') and s.state in ('sent','delivered','read','rejected','out_of_window')
      and b.send_state is distinct from case when s.state in ('sent','delivered','read') then s.state else 'failed' end
  `)
}

export function withDeliveryLock<T>(
  db: Db,
  storeId: string,
  chatId: string,
  work: () => Promise<T>,
) {
  return withSessionLock(db, "sofi:" + chatId, work, "meta-app:" + storeId)
}
