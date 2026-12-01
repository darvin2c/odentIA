import { randomBytes } from "node:crypto"
import {
  conversation,
  conversationMessage,
  type Db,
  saleOrder,
  storefrontCart,
  storefrontCartOrder,
} from "@gestoria/db"
import { and, eq, gt, inArray, isNull, sql } from "drizzle-orm"
import type { Context, Env, Hono } from "hono"
import { bodyLimit } from "hono/body-limit"
import { z } from "zod"
import { WEB_CHANNEL_ACTOR } from "./agent.js"
import { createRateLimit } from "./rate-limit.js"
import { answer, type SofiDeps } from "./sofi/sofi.js"
import {
  type CartRow,
  cartOfKeyIn,
  cartOrdersIn,
  cartWordsIn,
  hashOf,
  storeOfLink,
} from "./storefront-cart.js"
import { publicMessages, sessionChat } from "./storefront-chat.js"
import { StoreError } from "./stores.js"

/**
 * Conversar con Sofi desde la vitrina, con la misma tubería de siempre (`answer`). Dos puertas:
 *
 * - Sin cuenta, con la clave del carrito: una conversación «web» propia de ese carrito, aislada.
 *   Nunca se une a otra por el teléfono ni por el número de un pedido, y un carrito que ya es de un
 *   chat de otro canal no deja leerlo ni escribirle desde aquí.
 * - Con la sesión del enlace personal (`storefront-chat.ts`): su misma conversación. Lo que se le
 *   responde queda «web» y no abre la ventana de WhatsApp: nada sale por ahí.
 *
 * Cada mensaje lleva el id que le puso el navegador: repetirlo no lo duplica y, si quedó sin
 * respuesta, la vuelve a pedir. Se entrega solo lo público (`publicMessages`).
 */

/** Cuántos mensajes escribe una conversación desde la web en 24 horas. */
export const WEB_DAILY_LIMIT = 60
/** Cuántos mensajes recibe una tienda desde la web en 24 horas: cada uno le cuesta a Sofi. */
export const WEB_STORE_DAILY_LIMIT = 1_500
const FOLLOW_MS = 24 * 3_600_000
/** 18 bytes en base64url, como va escrito en el mensaje de WhatsApp. */
const FOLLOW_CODE = /\bVT-([A-Za-z0-9_-]{24})(?![A-Za-z0-9_-])/

export const webMessageInput = z.object({
  /** Lo pone el navegador, uno por mensaje. */
  id: z.uuid("El mensaje no se pudo leer"),
  text: z.string().trim().min(1, "Escribe tu mensaje").max(1_000, "Máximo 1000 caracteres"),
  /** El producto desde el que escribe. */
  productId: z.uuid().nullish(),
})
type WebMessage = z.infer<typeof webMessageInput>

export interface StorefrontMessagesDeps {
  ownerDb: Db
  sofi: SofiDeps
}

interface Thread {
  storeId: string
  conversationId: string
}

const elsewhere = () =>
  new StoreError(409, "CHAT_ELSEWHERE", "Esta conversación sigue en WhatsApp.")

/** La conversación web de un carrito, si ya tiene. */
async function webChatIn(tx: Db, storeId: string, cart: CartRow): Promise<string | null> {
  if (!cart.conversationId) return null
  const [chat] = await tx
    .select({ channel: conversation.channel })
    .from(conversation)
    .where(and(eq(conversation.storeId, storeId), eq(conversation.id, cart.conversationId)))
  if (chat?.channel !== "web") throw elsewhere()
  return cart.conversationId
}

/** La abre con su primer mensaje: lo que el carrito ya pidió pasa a esa conversación. */
async function openWebChatIn(tx: Db, storeId: string, cart: CartRow): Promise<string> {
  const existing = await webChatIn(tx, storeId, cart)
  if (existing) return existing
  const [created] = await tx
    .insert(conversation)
    .values({ storeId, channel: "web", createdBy: "channel:web" })
    .returning({ id: conversation.id })
  await tx
    .update(storefrontCart)
    .set({ conversationId: created!.id })
    .where(eq(storefrontCart.id, cart.id))
  // Así Sofi ve el pedido por pagar (no arma otro) y sigue en la ficha que ya abrió.
  await tx
    .update(saleOrder)
    .set({ conversationId: created!.id })
    .where(
      and(
        eq(saleOrder.storeId, storeId),
        isNull(saleOrder.conversationId),
        inArray(
          saleOrder.id,
          tx
            .select({ id: storefrontCartOrder.orderId })
            .from(storefrontCartOrder)
            .where(eq(storefrontCartOrder.cartId, cart.id)),
        ),
      ),
    )
  return created!.id
}

/** El número de la tienda: el conectado (el que recibe el código) o el de contacto. */
async function storeWhatsappIn(db: Db, storeId: string) {
  const [row] = await db.execute<{ connected: string | null; contact: string | null }>(sql`
    select w.display_number as connected, s.contact_whatsapp as contact
    from store s left join store_whatsapp w on w.store_id = s.id
    where s.id = ${storeId}
  `)
  const connected = row?.connected?.replace(/\D/g, "") ?? ""
  const digits = connected || (row?.contact?.replace(/\D/g, "") ?? "")
  return { digits: digits.length >= 8 ? digits : null, receives: connected.length >= 8 }
}

/**
 * Lo que ve el navegador. `pending`: su mensaje espera respuesta (repite el envío con su id);
 * `person`: lo sigue una persona del equipo.
 */
async function viewOf(db: Db, storeId: string, conversationId: string | null) {
  const whatsapp = Boolean((await storeWhatsappIn(db, storeId)).digits)
  if (!conversationId) return { status: "ready" as const, whatsapp, messages: [] }
  const [state] = await db.execute<{ handler: string; last: string | null }>(sql`
    select c.handler, (select m.author from conversation_message m
      where m.store_id = c.store_id and m.conversation_id = c.id
      order by m.seq desc limit 1) as last
    from conversation c where c.store_id = ${storeId} and c.id = ${conversationId}
  `)
  return {
    status:
      state?.handler === "person"
        ? ("person" as const)
        : state?.last === "customer"
          ? ("pending" as const)
          : ("ready" as const),
    whatsapp,
    messages: await publicMessages(db, storeId, conversationId),
  }
}

/** Guarda el mensaje una sola vez. No toca `last_customer_at`: la web no abre la de WhatsApp. */
async function saveMessageIn(tx: Db, thread: Thread, input: WebMessage, allow: () => void) {
  const { storeId, conversationId } = thread
  // Con la conversación tomada: dos envíos a la vez no pasan el tope ni se duplican.
  await tx
    .select({ id: conversation.id })
    .from(conversation)
    .where(and(eq(conversation.storeId, storeId), eq(conversation.id, conversationId)))
    .for("update")
  const externalId = `web:${conversationId}:${input.id}`
  const [sent] = await tx
    .select({ seq: conversationMessage.seq, text: conversationMessage.text })
    .from(conversationMessage)
    .where(
      and(eq(conversationMessage.storeId, storeId), eq(conversationMessage.externalId, externalId)),
    )
  if (sent) {
    if (sent.text !== input.text)
      throw new StoreError(409, "MESSAGE_CONFLICT", "Ese envío ya se usó con otro mensaje.")
    return sent.seq
  }
  const [today] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(conversationMessage)
    .where(
      and(
        eq(conversationMessage.storeId, storeId),
        eq(conversationMessage.conversationId, conversationId),
        eq(conversationMessage.actorUserId, WEB_CHANNEL_ACTOR),
        sql`${conversationMessage.createdAt} > now() - interval '24 hours'`,
      ),
    )
  if (today!.n >= WEB_DAILY_LIMIT)
    throw new StoreError(
      429,
      "CHAT_LIMIT",
      "Llegaste al límite de mensajes de hoy en la web: sigue por WhatsApp.",
    )
  // Abrir carritos nuevos no esquiva el tope: la tienda entera tiene el suyo.
  const [store] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(conversationMessage)
    .where(
      and(
        eq(conversationMessage.storeId, storeId),
        eq(conversationMessage.actorUserId, WEB_CHANNEL_ACTOR),
        sql`${conversationMessage.createdAt} > now() - interval '24 hours'`,
      ),
    )
  if (store!.n >= WEB_STORE_DAILY_LIMIT)
    throw new StoreError(
      429,
      "CHAT_LIMIT",
      "Ahora la tienda no puede responder más mensajes por la web: sigue por WhatsApp.",
    )
  allow()
  const [saved] = await tx
    .insert(conversationMessage)
    .values({
      storeId,
      conversationId,
      author: "customer",
      text: input.text,
      externalId,
      actorUserId: WEB_CHANNEL_ACTOR,
      // Si el servidor cae antes de responder, la tienda lo ve pendiente (`channel-outbox.ts`).
      detail: {
        inboundReview: "message",
        ...(input.productId ? { productId: input.productId } : {}),
      },
    })
    .returning({ seq: conversationMessage.seq })
  await tx
    .update(conversation)
    .set({
      handler: sql`case when ${conversation.closedAt} is null then ${conversation.handler} else 'sofi' end`,
      closedAt: null,
      updatedAt: sql`now()`,
    })
    .where(and(eq(conversation.storeId, storeId), eq(conversation.id, conversationId)))
  return saved!.seq
}

/** Pide la respuesta si el mensaje todavía no tiene una, y devuelve cómo quedó. */
async function replyTo(deps: StorefrontMessagesDeps, thread: Thread, seq: number) {
  const { storeId, conversationId } = thread
  const [replied] = await deps.ownerDb
    .select({ id: conversationMessage.id })
    .from(conversationMessage)
    .where(
      and(
        eq(conversationMessage.storeId, storeId),
        eq(conversationMessage.conversationId, conversationId),
        gt(conversationMessage.seq, seq),
        inArray(conversationMessage.author, ["sofi", "person"]),
      ),
    )
    .limit(1)
  if (!replied)
    try {
      await answer(deps.sofi, storeId, conversationId)
    } catch (error) {
      // El mensaje ya quedó: se ve pendiente y se puede volver a pedir.
      console.error("gestoria-api: Sofi no pudo responder en la web", error)
    }
  return viewOf(deps.ownerDb, storeId, conversationId)
}

export async function readCartMessages(
  deps: StorefrontMessagesDeps,
  link: string,
  cartId: string,
  key: string,
) {
  const storeId = await storeOfLink(deps.ownerDb, link)
  const conversationId = await deps.ownerDb.transaction(async (tx) => {
    const db = tx as unknown as Db
    return webChatIn(db, storeId, await cartOfKeyIn(db, storeId, cartId, key))
  })
  return viewOf(deps.ownerDb, storeId, conversationId)
}

export async function sendCartMessage(
  deps: StorefrontMessagesDeps,
  link: string,
  cartId: string,
  key: string,
  input: WebMessage,
  allow: (storeId: string) => void = () => {},
) {
  const storeId = await storeOfLink(deps.ownerDb, link)
  const sent = await deps.ownerDb.transaction(async (tx) => {
    const db = tx as unknown as Db
    const cart = await cartOfKeyIn(db, storeId, cartId, key)
    const thread = { storeId, conversationId: await openWebChatIn(db, storeId, cart) }
    return { thread, seq: await saveMessageIn(db, thread, input, () => allow(storeId)) }
  })
  return replyTo(deps, sent.thread, sent.seq)
}

export async function sendSessionMessage(
  deps: StorefrontMessagesDeps,
  link: string,
  session: string,
  input: WebMessage,
  allow: (storeId: string) => void = () => {},
) {
  const found = await sessionChat(deps.ownerDb, link, session)
  const thread = { storeId: found.store_id, conversationId: found.conversation_id }
  const seq = await deps.ownerDb.transaction((tx) =>
    saveMessageIn(tx as unknown as Db, thread, input, () => allow(thread.storeId)),
  )
  return replyTo(deps, thread, seq)
}

/* ---------------------------------------------------------- «Seguir por WhatsApp» */

/**
 * El enlace de WhatsApp con un código al azar atado al carrito: vale 24 horas y una vez, y el
 * último reemplaza al anterior. Solo lo lleva un carrito suelto o de la web, y solo si la tienda
 * tiene su número conectado (si no, nadie lo leería).
 */
export async function followByWhatsapp(
  deps: StorefrontMessagesDeps,
  link: string,
  cartId: string,
  key: string,
) {
  const storeId = await storeOfLink(deps.ownerDb, link)
  return deps.ownerDb.transaction(async (tx) => {
    const db = tx as unknown as Db
    const cart = await cartOfKeyIn(db, storeId, cartId, key)
    const { digits, receives } = await storeWhatsappIn(db, storeId)
    if (!digits) throw new StoreError(409, "NO_WHATSAPP", "La tienda todavía no tiene WhatsApp.")
    const own = await webChatIn(db, storeId, cart).then(
      () => true,
      (error: unknown) => {
        if (error instanceof StoreError && error.code === "CHAT_ELSEWHERE") return false
        throw error
      },
    )
    // Siempre dice lo que quiere: sin código (la tienda aún no recibe por WhatsApp) es lo único
    // que le cuenta a la tienda qué eligió.
    const { orderCode, items } = await cartWordsIn(db, storeId, cart)
    const intro = orderCode ? `Hola, es sobre mi pedido ${orderCode}` : "Hola, quiero"
    let text =
      items.length === 0
        ? "Hola, vi tu tienda en la web."
        : items.length === 1
          ? `${intro}: ${items[0]}`
          : `${intro}:\n${items.map((item) => `- ${item}`).join("\n")}`
    // Sin nada en el carrito no hay qué cargar: no se gasta un código.
    if (own && receives && items.length > 0) {
      const code = randomBytes(18).toString("base64url")
      await db
        .update(storefrontCart)
        .set({ followHash: hashOf(code), followExpiresAt: new Date(Date.now() + FOLLOW_MS) })
        .where(eq(storefrontCart.id, cart.id))
      // El código hace que Sofi cargue este mismo carrito (`claimWebCartIn`).
      text += `\nCódigo de tu carrito: VT-${code}`
    }
    return { url: `https://wa.me/${digits}?text=${encodeURIComponent(text)}` }
  })
}

/**
 * Lo que trae un mensaje de WhatsApp con un código vigente de esa tienda: lo elegido en el carrito
 * (o su pedido por pagar), como dato de ese mensaje. No une las conversaciones ni le da a la web
 * nada de lo que se hable por WhatsApp. Null sin código que valga.
 */
export async function claimWebCartIn(tx: Db, storeId: string, text: string) {
  const code = FOLLOW_CODE.exec(text)?.[1]
  if (!code) return null
  const [cart] = await tx
    .update(storefrontCart)
    .set({ followHash: null, followExpiresAt: null })
    .where(
      and(
        eq(storefrontCart.storeId, storeId),
        eq(storefrontCart.followHash, hashOf(code)),
        gt(storefrontCart.followExpiresAt, new Date()),
      ),
    )
    .returning()
  if (!cart) return null
  const { pending, consumed } = await cartOrdersIn(tx, storeId, cart)
  if (pending) return { webOrder: pending.order.code }
  return consumed || cart.lines.length === 0 ? null : { cart: cart.lines }
}

/* ------------------------------------------------------------------------ las rutas */

const MINUTE = 60_000

/**
 * Se registran después de las del carrito y del chat privado, que ya ponen sus cabeceras. Las llama
 * el servidor de la vitrina: los topes van por conversación y por tienda, no por IP.
 */
export function registerStorefrontMessageRoutes<E extends Env>(
  app: Hono<E>,
  deps: StorefrontMessagesDeps,
) {
  const byThread = createRateLimit({ max: 10, windowMs: MINUTE })
  // Cada mensaje nuevo llama al modelo: la tienda tiene su tope.
  const byStore = createRateLimit({ max: 200, windowMs: 10 * MINUTE })
  const allow = (thread: string) => (storeId: string) => {
    if (!byThread.hit(thread) || !byStore.hit(storeId))
      throw new StoreError(429, "TOO_MANY", "Demasiados mensajes seguidos. Prueba en un momento.")
  }
  const small = bodyLimit({
    maxSize: 8_000,
    onError: () => {
      throw new StoreError(400, "VALIDATION_ERROR", "El mensaje es demasiado grande")
    },
  })
  const inputOf = async (c: Context) => webMessageInput.parse(await c.req.json().catch(() => null))
  const bearer = (c: Context) =>
    /^Bearer (\S+)$/.exec(c.req.header("authorization") ?? "")?.[1] ?? ""
  const of = (c: Context) =>
    [c.req.param("link") ?? "", c.req.param("cartId") ?? "", bearer(c)] as const

  const cart = "/public/stores/:link/carts/:cartId"
  app.get(`${cart}/messages`, async (c) => c.json(await readCartMessages(deps, ...of(c))))
  app.post(`${cart}/messages`, small, async (c) => {
    const [link, cartId, key] = of(c)
    return c.json(await sendCartMessage(deps, link, cartId, key, await inputOf(c), allow(cartId)))
  })
  app.post(`${cart}/whatsapp`, async (c) => c.json(await followByWhatsapp(deps, ...of(c))))
  app.post("/public/stores/:link/chat/messages", small, async (c) => {
    const session = bearer(c)
    return c.json(
      await sendSessionMessage(
        deps,
        c.req.param("link") ?? "",
        session,
        await inputOf(c),
        allow(hashOf(session)),
      ),
    )
  })
}
