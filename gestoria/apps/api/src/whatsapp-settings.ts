import {
  conversation,
  conversationMessage,
  customer,
  type Db,
  saleOrder,
  store,
  storeLink,
  storeWhatsappNotice,
} from "@gestoria/db"
import { whatsappCloudApiAdapter } from "@shared/channels"
import { and, desc, eq, ne, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { balanceIn } from "./balance.js"
import { linkedChatsIn } from "./conversation-history.js"
import { conversationRecordsIn } from "./customers.js"
import { formatMoney } from "./money.js"
import { sendSocial } from "./social-channels.js"
import { storefrontOrderUrl } from "./storefront-payment.js"
import { inStore, StoreError } from "./stores.js"
import { lineConfigOf, sendWhatsApp, setUpLine, type WhatsAppDeps } from "./whatsapp.js"
import {
  ensureNoticeTemplates,
  type noticeInput,
  noticeRows,
  saveNotice,
} from "./whatsapp-notices.js"
import {
  applyProfile,
  profileFactsIn,
  type profileInput,
  profileView,
  saveProfile,
} from "./whatsapp-profile.js"

/**
 * Integraciones › WhatsApp › «Perfil y frases» y «Avisos del pedido» (lienzo «WhatsApp: lo que nos
 * falta», tableros 03 y 06), y los dos atajos de la Bandeja (tablero 05, decisión 12). Lo de
 * Integraciones es de quien tiene la configuración (Dueño y Administrador); los atajos, de quien
 * atiende (`sales.handle`).
 */

export async function whatsappProfile(appDb: Db, person: Person, storeId: string) {
  return inStore(appDb, person, storeId, "settings", async (tx) =>
    profileView(await profileFactsIn(tx, storeId)),
  )
}

/** Guarda lo elegido y, si el número está conectado, lo escribe en WhatsApp y dice cómo quedó. */
export async function updateWhatsappProfile(
  appDb: Db,
  ownerDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof profileInput>,
  deps: WhatsAppDeps,
) {
  await saveProfile(appDb, person, storeId, input)
  const config = await lineConfigOf(ownerDb, deps, storeId)
  if (config) await applyProfile(ownerDb, storeId, config, { fetch: deps.fetch })
  return whatsappProfile(appDb, person, storeId)
}

/** Los cuatro avisos con su estado en WhatsApp (sin conectar, sin estado). */
export async function whatsappNotices(
  appDb: Db,
  ownerDb: Db,
  person: Person,
  storeId: string,
  deps: WhatsAppDeps,
) {
  const saved = await inStore(appDb, person, storeId, "settings", (tx) =>
    tx.select().from(storeWhatsappNotice).where(eq(storeWhatsappNotice.storeId, storeId)),
  )
  const config = await lineConfigOf(ownerDb, deps, storeId)
  const templates = config
    ? await whatsappCloudApiAdapter.listTemplates?.(config, { fetch: deps.fetch }).catch(() => null)
    : null
  return {
    connected: Boolean(config),
    checked: Boolean(templates),
    notices: noticeRows(saved, templates ?? null),
  }
}

/** Apaga, enciende o ajusta un aviso; el texto nuevo va a revisión de WhatsApp. */
export async function updateWhatsappNotice(
  appDb: Db,
  ownerDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof noticeInput>,
  deps: WhatsAppDeps,
) {
  const { toReview } = await saveNotice(appDb, person, storeId, input)
  const config = toReview ? await lineConfigOf(ownerDb, deps, storeId) : null
  if (config) {
    const saved = await ownerDb
      .select()
      .from(storeWhatsappNotice)
      .where(eq(storeWhatsappNotice.storeId, storeId))
    const [link] = await ownerDb
      .select({ name: storeLink.name })
      .from(storeLink)
      .where(and(eq(storeLink.storeId, storeId), eq(storeLink.current, true)))
    await ensureNoticeTemplates(config, saved, link?.name ?? null, { fetch: deps.fetch })
  }
  return whatsappNotices(appDb, ownerDb, person, storeId, deps)
}

/** Vuelve a crear lo que falte en WhatsApp (perfil, frases y avisos), con el número conectado. */
export async function retryWhatsappSetup(
  appDb: Db,
  ownerDb: Db,
  person: Person,
  storeId: string,
  deps: WhatsAppDeps,
) {
  await inStore(appDb, person, storeId, "settings", async () => {})
  await setUpLine(ownerDb, storeId, deps)
  return whatsappNotices(appDb, ownerDb, person, storeId, deps)
}

/* ------------------------------------------------------------------ los atajos */

export const shortcutInput = z.object({
  /** El id del mensaje, del navegador: repetirlo no lo manda dos veces. */
  id: z.uuid(),
  kind: z.enum(["order", "location", "payment"]),
  /** El pedido de «order» y «payment»; sin él, el más reciente del chat que no se anuló. */
  orderId: z.uuid().optional(),
})

const SHORTCUT_TEXT = {
  location: "Para que el repartidor llegue sin perderse, mándame tu ubicación.",
} as const

const DAY_MS = 86_400_000

/** Si el pedido es de la clienta de este chat (su ficha, con las que se le unieron). */
async function sameCustomerIn(tx: Db, storeId: string, chatId: string, customerId: string | null) {
  if (!customerId) return false
  const records = await conversationRecordsIn(tx, storeId, chatId)
  if (!records) return false
  const [owner] = await tx
    .select({ id: customer.id, mergedInto: customer.mergedInto })
    .from(customer)
    .where(and(eq(customer.storeId, storeId), eq(customer.id, customerId)))
  return Boolean(owner && (owner.mergedInto ?? owner.id) === records.root)
}

/**
 * Los atajos de la Bandeja, en WhatsApp, Instagram y Messenger: «Enviarle el enlace de su pedido»,
 * «Pedirle el pago» y, solo en WhatsApp, «Pedir ubicación» (decisión 12 y 8 del lienzo de la
 * Bandeja). Son una respuesta del equipo como cualquier otra: el chat pasa a la persona y sale por
 * su canal dentro de las 24 horas desde el último mensaje de la clienta.
 */
export async function inboxShortcut(
  appDb: Db,
  ownerDb: Db,
  person: Person,
  storeId: string,
  chatId: string,
  input: z.infer<typeof shortcutInput>,
  deps: WhatsAppDeps,
) {
  if (!z.uuid().safeParse(chatId).success)
    throw new StoreError(404, "NOT_FOUND", "Ese chat ya no está")
  const key = deps.secretsKey
  const channel = await inStore(appDb, person, storeId, "sales.handle", async (tx) => {
    const [chat] = await tx
      .select({
        id: conversation.id,
        channel: conversation.channel,
        closedAt: conversation.closedAt,
        lastCustomerAt: conversation.lastCustomerAt,
        canReply: sql<boolean>`coalesce(public.inbox_destination(${conversation.channel},${conversation.channelAccountId}),false) and ${conversation.externalThreadId} is not null`,
      })
      .from(conversation)
      .where(
        and(
          eq(conversation.storeId, storeId),
          eq(conversation.id, chatId),
          ne(conversation.channel, "test"),
        ),
      )
    if (!chat) throw new StoreError(404, "NOT_FOUND", "Ese chat ya no está")
    if (chat.channel === "web" || chat.closedAt || !chat.canReply)
      throw new StoreError(
        409,
        "NO_DESTINATION",
        "Este atajo es solo para un chat abierto al que se puede responder",
      )
    if (input.kind === "location" && chat.channel !== "whatsapp")
      throw new StoreError(409, "NOT_WHATSAPP", "Pedir la ubicación es solo para WhatsApp")
    if (!chat.lastCustomerAt || Date.now() - chat.lastCustomerAt.getTime() >= DAY_MS)
      throw new StoreError(
        409,
        "OUTSIDE_WINDOW",
        "Pasaron 24 horas desde su último mensaje: podrás escribirle cuando vuelva a escribir",
      )
    let text: string
    let detail: Record<string, unknown>
    if (input.kind === "location") {
      text = SHORTCUT_TEXT.location
      detail = { whatsapp: { type: "location_request" }, shortcut: "location" }
    } else {
      const [order] = await tx
        .select({
          id: saleOrder.id,
          code: saleOrder.code,
          state: saleOrder.state,
          conversationId: saleOrder.conversationId,
          customerId: saleOrder.customerId,
          test: saleOrder.test,
          paymentCollection: saleOrder.paymentCollection,
          advanceCents: saleOrder.advanceCents,
          totalCents: saleOrder.totalCents,
        })
        .from(saleOrder)
        .where(
          input.orderId
            ? and(eq(saleOrder.storeId, storeId), eq(saleOrder.id, input.orderId))
            : and(
                eq(saleOrder.storeId, storeId),
                eq(saleOrder.conversationId, chatId),
                eq(saleOrder.test, false),
                ne(saleOrder.state, "cancelled"),
              ),
        )
        .orderBy(desc(saleOrder.createdAt))
        .limit(1)
      // El pedido es de este chat, de uno ligado a la misma clienta o de la misma ficha; uno de
      // otra persona (o de prueba) no se manda desde aquí. El mensaje sale por este chat.
      if (input.orderId) {
        const mine =
          order &&
          !order.test &&
          (order.conversationId === chatId ||
            (order.conversationId !== null &&
              (await linkedChatsIn(tx, storeId, chatId)).includes(order.conversationId)) ||
            (await sameCustomerIn(tx, storeId, chatId, order.customerId)))
        if (!mine) throw new StoreError(404, "NOT_FOUND", "Ese pedido no es de esta clienta")
      }
      if (!order || order.state === "cancelled")
        throw new StoreError(409, "NO_ORDER", "Este chat todavía no tiene un pedido para enviar")
      if (!key) throw new StoreError(503, "UNAVAILABLE", "La página del pedido no está disponible")
      const url = await storefrontOrderUrl(tx, storeId, order.id, key)
      if (input.kind === "order") {
        text = `Tu pedido ${order.code} está aquí: ${url}`
        detail = { shortcut: "order", orderId: order.id }
      } else {
        // «Pedirle el pago»: lo que falta, con la página del pedido, donde la clienta ve y elige
        // entre las formas de cobro que la tienda tiene configuradas (la misma página que usa Sofi).
        const balance = await balanceIn(tx, order)
        const owed =
          order.paymentCollection === "on_delivery"
            ? Math.max(
                0,
                Math.min(order.advanceCents, order.totalCents) -
                  balance.confirmedCents -
                  balance.pendingCents,
              )
            : balance.dueCents
        if (owed < 1)
          throw new StoreError(
            409,
            "NOTHING_DUE",
            order.paymentCollection === "on_delivery" && balance.dueCents > 0
              ? `El pedido ${order.code} se cobra al recibir: no hay nada que pedirle ahora`
              : `El pedido ${order.code} no debe nada`,
          )
        const [{ currency } = { currency: "PEN" }] = await tx
          .select({ currency: store.currency })
          .from(store)
          .where(eq(store.id, storeId))
        text = `Para tu pedido ${order.code} falta pagar ${formatMoney(owed, currency)}. Elige cómo pagarlo aquí: ${url}`
        detail = { shortcut: "payment", orderId: order.id, dueCents: owed }
      }
    }
    // El mismo candado que Sofi: una respuesta suya en curso termina antes.
    for (const id of await linkedChatsIn(tx, storeId, chatId))
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`sofi:${id}`}))`)
    await tx
      .insert(conversationMessage)
      .values({
        id: input.id,
        storeId,
        conversationId: chatId,
        author: "person",
        actorUserId: person.userId,
        text,
        detail,
        delivery: "unsent",
      })
      .onConflictDoNothing()
    await tx
      .update(conversation)
      .set({
        handler: "person",
        assignedUserId: person.userId,
        humanTookOverAt: new Date(),
        waitingReason: null,
        updatedAt: new Date(),
      })
      .where(and(eq(conversation.storeId, storeId), eq(conversation.id, chatId)))
    return chat.channel
  })
  // WhatsApp sale enseguida; Instagram y Messenger, por su propio envío (el mismo de las respuestas).
  const work = (
    channel === "whatsapp"
      ? sendWhatsApp(ownerDb, deps, { storeId, conversationId: chatId })
      : sendSocial(ownerDb, deps)
  ).catch(() => {})
  deps.track?.(work.then(() => {}))
  return { ok: true }
}
