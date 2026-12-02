import {
  conversation,
  conversationMessage,
  type Db,
  saleOrder,
  storeLink,
  storeWhatsappNotice,
} from "@gestoria/db"
import { whatsappCloudApiAdapter } from "@odentia/channels"
import { and, desc, eq, ne, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { linkedChatsIn } from "./conversation-history.js"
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
  kind: z.enum(["order", "location"]),
})

const SHORTCUT_TEXT = {
  location: "Para que el repartidor llegue sin perderse, mándame tu ubicación.",
} as const

/**
 * «Enviar el pedido» (el botón «Ver mi pedido» del último pedido del chat) y «Pedir ubicación»
 * (decisión 12). Son una respuesta del equipo como cualquier otra: el chat pasa a la persona y
 * sale por WhatsApp dentro de las 24 horas.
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
  await inStore(appDb, person, storeId, "sales.handle", async (tx) => {
    const [chat] = await tx
      .select({
        id: conversation.id,
        channel: conversation.channel,
        closedAt: conversation.closedAt,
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
    if (chat.channel !== "whatsapp" || chat.closedAt)
      throw new StoreError(
        409,
        "NOT_WHATSAPP",
        "Este atajo es solo para un chat de WhatsApp abierto",
      )
    let text: string
    let detail: Record<string, unknown>
    if (input.kind === "location") {
      text = SHORTCUT_TEXT.location
      detail = { whatsapp: { type: "location_request" }, shortcut: "location" }
    } else {
      const [order] = await tx
        .select({ id: saleOrder.id, code: saleOrder.code, state: saleOrder.state })
        .from(saleOrder)
        .where(
          and(
            eq(saleOrder.storeId, storeId),
            eq(saleOrder.conversationId, chatId),
            eq(saleOrder.test, false),
          ),
        )
        .orderBy(desc(saleOrder.createdAt))
        .limit(1)
      if (!order || order.state === "cancelled")
        throw new StoreError(409, "NO_ORDER", "Este chat todavía no tiene un pedido para enviar")
      if (!key) throw new StoreError(503, "UNAVAILABLE", "La página del pedido no está disponible")
      const url = await storefrontOrderUrl(tx, storeId, order.id, key)
      text = `Tu pedido ${order.code} está aquí: ${url}`
      detail = { shortcut: "order", orderId: order.id }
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
  })
  const work = sendWhatsApp(ownerDb, deps, { storeId, conversationId: chatId }).catch(() => {})
  deps.track?.(work.then(() => {}))
  return { ok: true }
}
