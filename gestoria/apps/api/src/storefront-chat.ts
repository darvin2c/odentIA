import { createHash, randomBytes } from "node:crypto"
import { conversation, type Db, saleOrder, storeLink } from "@gestoria/db"
import { and, eq, sql } from "drizzle-orm"
import { StoreError } from "./stores.js"

/**
 * El enlace personal de la clienta a su conversación de WhatsApp, aparte del enlace de su pedido
 * (`storefront-payment.ts`), que se puede compartir y nunca da acceso a esto. Sofi lo emite; vale 24
 * horas y se canjea una sola vez, con un toque, por la sesión de ese navegador. La conversación sale
 * del secreto, nunca de un teléfono ni de un número de pedido.
 */

/** Cuánto dura la sesión de un navegador desde que canjea su enlace. */
export const CHAT_SESSION_SECONDS = 7 * 24 * 60 * 60
/** Los últimos mensajes que se muestran. */
const HISTORY_LIMIT = 200
/** 32 bytes en base64url. */
const SECRET = /^[A-Za-z0-9_-]{43}$/
const PERSONAL_LINK = /https:\/\/[a-z0-9-]+\.gestoria24\.com\/chat#[A-Za-z0-9_-]+/g

const hashOf = (secret: string) => createHash("sha256").update(secret).digest("hex")
const newSecret = () => randomBytes(32).toString("base64url")

/**
 * Dentro de la transacción de Sofi. Null si no corresponde: la prueba, una conversación que no
 * llegó por WhatsApp, un pedido que no es de ella o una tienda sin link. La base lo vuelve a mirar.
 */
export async function personalChatUrlIn(
  tx: Db,
  storeId: string,
  conversationId: string,
  orderId: string,
): Promise<string | null> {
  const [found] = await tx
    .select({ channel: conversation.channel, thread: conversation.externalThreadId })
    .from(saleOrder)
    .innerJoin(
      conversation,
      and(
        eq(conversation.storeId, saleOrder.storeId),
        eq(conversation.id, saleOrder.conversationId),
      ),
    )
    .where(
      and(
        eq(saleOrder.storeId, storeId),
        eq(saleOrder.id, orderId),
        eq(saleOrder.test, false),
        eq(conversation.id, conversationId),
      ),
    )
  if (found?.channel !== "whatsapp" || !found.thread) return null
  const [link] = await tx
    .select({ name: storeLink.name })
    .from(storeLink)
    .where(and(eq(storeLink.storeId, storeId), eq(storeLink.current, true)))
  if (!link) return null
  const token = newSecret()
  await tx.execute(sql`
    insert into storefront_chat (store_id, conversation_id, order_id, token_hash)
    values (${storeId}, ${conversationId}, ${orderId}, ${hashOf(token)})
  `)
  // Va tras «#»: el navegador no lo manda al abrir la página, ni lo ve la vista previa del chat.
  return `https://${link.name}.gestoria24.com/chat#${token}`
}

const spent = () =>
  new StoreError(410, "CHAT_LINK_SPENT", "Este enlace ya se usó o venció.")

/** Canjea el enlace en una sola sentencia: de dos intentos a la vez, entra uno. Con el dueño. */
export async function redeemChat(ownerDb: Db, link: string, token: string) {
  if (!SECRET.test(token)) throw spent()
  const session = newSecret()
  const redeemed = await ownerDb.execute(sql`
    update storefront_chat c
    set redeemed_at = now(), session_hash = ${hashOf(session)},
      session_expires_at = now() + make_interval(secs => ${CHAT_SESSION_SECONDS})
    from store_link l
    where c.token_hash = ${hashOf(token)} and c.redeemed_at is null and c.expires_at > now()
      and l.store_id = c.store_id and l.current and l.name = ${link}
    returning c.id
  `)
  if (redeemed.length === 0) throw spent()
  return { session, maxAgeSeconds: CHAT_SESSION_SECONDS }
}

/**
 * Lo público de una conversación: solo lo que la clienta escribió y lo que de verdad le llegó (por
 * su canal o en la web); nunca un borrador sin enviar, el detalle de Sofi, quién del equipo escribió
 * ni las fotos.
 */
export async function publicMessages(ownerDb: Db, storeId: string, conversationId: string) {
  const messages = await ownerDb.execute<{
    author: "customer" | "sofi" | "person"
    text: string
    at: string
  }>(sql`
    select m.author, m.text,
      to_char(m.created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as at
    from conversation_message m
    left join whatsapp_send w on w.store_id = m.store_id and w.message_id = m.id
    where m.store_id = ${storeId} and m.conversation_id = ${conversationId}
      and (m.author = 'customer' or m.delivery in ('sent_externally', 'web')
        or w.state in ('sent', 'delivered', 'read'))
    order by m.seq desc limit ${HISTORY_LIMIT}
  `)
  return [...messages].reverse().map((m) => ({
    author: m.author,
    text: m.text.replace(PERSONAL_LINK, "(tu enlace personal)"),
    at: m.at,
  }))
}

/** La conversación de una sesión vigente de este navegador, con lo que se muestra de la tienda. */
export async function sessionChat(ownerDb: Db, link: string, session: string) {
  const closed = () =>
    new StoreError(401, "CHAT_SESSION_ENDED", "Tu acceso a la conversación terminó.")
  if (!SECRET.test(session)) throw closed()
  const [found] = await ownerDb.execute<{
    store_id: string
    conversation_id: string
    name: string
    color: string | null
    time_zone: string
    whatsapp: string | null
    code: string | null
  }>(sql`
    select c.store_id, c.conversation_id, coalesce(s.public_name, s.name) as name,
      s.brand_color as color, s.time_zone,
      coalesce(w.display_number, s.contact_whatsapp) as whatsapp,
      -- El código del carrito de ahora: si Sofi lo volvió a armar, el nuevo.
      (select o.code from sale_order o
        where o.store_id = c.store_id and o.conversation_id = c.conversation_id and not o.test
        order by (o.state = 'cancelled'), o.created_at desc limit 1) as code
    from storefront_chat c
    join store_link l on l.store_id = c.store_id and l.current
    join store s on s.id = c.store_id
    left join store_whatsapp w on w.store_id = c.store_id
    where c.session_hash = ${hashOf(session)} and c.session_expires_at > now() and l.name = ${link}
  `)
  if (!found) throw closed()
  return found
}

export async function chatHistory(ownerDb: Db, link: string, session: string) {
  const found = await sessionChat(ownerDb, link, session)
  return {
    shop: { name: found.name, color: found.color, timeZone: found.time_zone },
    whatsapp: found.whatsapp,
    code: found.code,
    messages: await publicMessages(ownerDb, found.store_id, found.conversation_id),
  }
}
