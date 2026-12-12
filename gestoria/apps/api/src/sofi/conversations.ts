import {
  type ArgosAction,
  accountCopy,
  argosActionSetting,
  conversation,
  conversationMessage,
  conversationPhoto,
  conversationTopic,
  customerConsent,
  type Db,
  MAX_PHOTO_BYTES,
  messageAttachment,
  orderPayment,
  type PaymentKind,
  product,
  productVideo,
  saleOrder,
  saleOrderLine,
  store,
  storeAgent,
  storeDeliveryMethod,
  storeEvent,
  storePaymentMethod,
  storeWhatsapp,
  whatsappSend,
} from "@gestoria/db"
import { and, asc, desc, eq, inArray, isNull, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "../account.js"
import { agentName, SOFI_ACTOR } from "../agent.js"
import { saveMessagePhoto } from "../attachments.js"
import { balancesIn, unpaidBalance } from "../balance.js"
import { imageType } from "../catalog.js"
import { agentStopIn } from "../contract.js"
import { linkedChatsIn } from "../conversation-history.js"
import { type Storage, storedBytes } from "../files.js"
import { videoFile } from "../keys.js"
import { APP_LINK_SECONDS, MediaOff, sofiMediaIn } from "../media.js"
import { formatMoney } from "../money.js"
import { type OrderStep, stepSql } from "../order-steps.js"
import { cartOrdersOf, createOrderIn, orderInput, payTestOrderIn, quoteOrderIn } from "../orders.js"
import { can, type StoreSeat } from "../permissions.js"
import { COLLECTION_RANK } from "../settings.js"
import { inStore, StoreError } from "../stores.js"
import { momentWords, storeClockIn } from "../time.js"
import { whatsappViewOf } from "../whatsapp-chat.js"
import { briefLineIn } from "./assignment.js"
import { isTeachableTopic } from "./knowledge.js"
import {
  choicesInput,
  choicesOf,
  closingOf,
  DEFAULT_CHOICES,
  hoursWords,
  hourWords,
  OFFER_NAMES,
  type OfferKind,
  teamNow,
} from "./options.js"
import { type AnswerResult, answer, handoffLater, type SofiDeps } from "./sofi.js"
import type { SentMedia, Withheld } from "./tools.js"

/**
 * Lo que el equipo ve y pone de Sofi (paso B5, tablero 8): lo que el dueño deja escrito y la
 * conversación de prueba. Mientras no hay canal (B2), «Probar a Sofi» es la única forma de verla
 * vender: quien prueba escribe como cliente y Sofi responde con la tienda de verdad. Sus pedidos
 * son de prueba (no mueven stock, no crean un link real y no cuentan en Reportes).
 */

/**
 * Lo que la tienda pone de Sofi: todo se elige (ADR 0234). Lo único escrito es cómo se presenta,
 * que va entre «» como su nombre; «Lo que sabe» va aparte (`knowledge.ts`).
 *
 * Cada cambio manda solo lo que cambió y la versión que vio (`version`, la hora del último
 * cambio): sobre una versión vieja se rechaza, para que una pestaña abierta hace rato no pise lo
 * que otra persona cambió. Encender o pausar no va aquí: es su propia operación (`agentStateInput`),
 * y guardar opciones nunca la toca.
 *
 * Lo que no es de Sofi no se cambia aquí (lienzo «gestorIA · Sofi, solo lo suyo»): el horario de
 * atención es un dato de la tienda (`store-details.ts`) y los mensajes de después de la venta son
 * encargos de Argos (`saveSofiTasks`).
 */
const optionsInput = choicesInput.omit({ teamHours: true }).extend({
  displayName: z
    .string()
    .trim()
    .max(60, "Máximo 60 caracteres")
    .transform((value) => value || null),
})

export const agentSettingsInput = optionsInput
  .partial()
  .extend({ version: z.iso.datetime({ offset: true }).nullable() })

export const agentStateInput = z.object({ enabled: z.boolean() })

/** Una línea del carrito de la vitrina: la variante y cuántas. */
const cartLine = z.object({ variantId: z.uuid(), quantity: z.int().min(1).max(20) })

export const customerMessageInput = z
  .object({
    // Con una foto, el texto puede ir vacío («¿tienen esto?» es la foto).
    text: z.string().trim().max(1000, "Máximo 1000 caracteres").default(""),
    /** El producto desde el que escribe («Probar como clienta» de la ficha, o su link). */
    productId: z.uuid().optional(),
    /** Lo que tiene en el carrito de la vitrina, que es el mismo del chat. */
    cart: z.array(cartLine).max(10).optional(),
    desde: z.uuid().optional(),
    carrito: z.array(cartLine).max(10).optional(),
  })
  .transform(({ text, productId, cart, desde, carrito }) => ({
    text,
    productId: productId ?? desde,
    cart: cart ?? carrito,
  }))

/** Lo que dice el mensaje de una foto sin texto, como en WhatsApp. */
export const PHOTO_ONLY_TEXT = "(Mandó una foto)"

const DEFAULTS = {
  ...DEFAULT_CHOICES,
  enabled: false,
  displayName: null,
}

/**
 * Lo que Sofi tiene puesto, si hay modelo para que responda, si la administración la detuvo y
 * las pruebas. Es la parte «Sofi» de Configuración: la lee quien la cambia (`configuracion`), no
 * Ventas ni soporte (`gestoria/AGENTS.md`: soporte mira Configuración sin Sofi).
 */
export async function agentSettings(
  appDb: Db,
  person: Person,
  storeId: string,
  modelReady: boolean,
) {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const [row] = await tx.select().from(storeAgent).where(eq(storeAgent.storeId, storeId))
    const settings = row
      ? {
          ...choicesOf(row),
          enabled: row.enabled,
          displayName: row.displayName,
        }
      : DEFAULTS
    const tests = await tx
      .select({
        id: conversation.id,
        createdAt: conversation.createdAt,
        updatedAt: conversation.updatedAt,
        customerName: conversation.customerName,
      })
      .from(conversation)
      .where(and(eq(conversation.storeId, storeId), eq(conversation.channel, "test")))
      .orderBy(desc(conversation.updatedAt))
      .limit(10)
    // Si la administración detuvo a Sofi (la cuenta no puede seguir o llegó a su tope).
    // El horario y el aviso fuera de él, en las mismas palabras que usa Sofi.
    const hours = settings.teamHours
    const { timeZone, today } = await storeClockIn(tx, storeId)
    const words = hours
      ? {
          hours: hoursWords(hours),
          // Lo que diría al cerrar hoy: el próximo día que atiende, como lo calcula Sofi.
          afterHours: handoffLater(
            teamNow(hours, timeZone, closingOf(hours, timeZone, today)).back ??
              `desde las ${hourWords(hours.from)}`,
          ),
        }
      : null
    // Lo que dice la tarjeta de arriba: si WhatsApp está conectado (no si llega cada mensaje) y
    // con qué nombre se presenta (el público de Tu marca, si lo puso).
    const [line] = await tx
      .select({ id: storeWhatsapp.storeId })
      .from(storeWhatsapp)
      .where(eq(storeWhatsapp.storeId, storeId))
    const [shop] = await tx
      .select({ name: store.name, publicName: store.publicName })
      .from(store)
      .where(eq(store.id, storeId))
    return {
      settings,
      version: versionOf(row),
      words,
      modelReady,
      tests,
      agentStop: await agentStopIn(tx, storeId),
      whatsapp: Boolean(line),
      shopName: shop?.publicName?.trim() || shop?.name || "",
    }
  })
}

/** La versión de lo elegido: la hora del último cambio de opciones; null si nunca se eligió. */
/**
 * La versión de lo elegido: la hora del último cambio de opciones; null si nunca se eligió. Una fila
 * que nació sin elegir nada (al encender, o para tomar el candado) lleva la hora cero.
 */
const NEVER = new Date(0)
const versionOf = (row: { updatedAt: Date } | undefined) =>
  row && row.updatedAt.getTime() !== NEVER.getTime() ? row.updatedAt.toISOString() : null

const STALE = () =>
  new StoreError(
    409,
    "STALE",
    "Alguien cambió a Sofi mientras tenías esto abierto. Ciérralo y vuelve a abrirlo para ver lo nuevo antes de guardar.",
  )

/**
 * La fila de Sofi de la tienda, con candado. Si no existe, nace con lo de siempre y sin versión:
 * así también el primer guardado (y el primer «Encender») espera al otro y no lo pisa.
 */
async function lockedAgent(tx: Db, storeId: string, person: Person) {
  await tx
    .insert(storeAgent)
    .values({ storeId, updatedBy: person.userId, updatedAt: NEVER })
    .onConflictDoNothing({ target: storeAgent.storeId })
  const [row] = await tx
    .select()
    .from(storeAgent)
    .where(eq(storeAgent.storeId, storeId))
    .for("update")
  return row!
}

/**
 * Guarda solo lo que cambió, si la versión que vio quien guarda es la de ahora. La fila se lee con
 * candado: dos guardados a la vez no se pisan, el segundo ve la versión nueva y se rechaza.
 */
export async function saveAgentSettings(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof agentSettingsInput>,
) {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const { version, ...change } = input
    const before = await lockedAgent(tx, storeId, person)
    if (versionOf(before) !== version) throw STALE()
    const [row] = await tx
      .update(storeAgent)
      .set({ ...change, updatedBy: person.userId, updatedAt: new Date() })
      .where(eq(storeAgent.storeId, storeId))
      .returning()
    return { version: versionOf(row) }
  })
}

/**
 * Encender o pausar a Sofi: su propia operación, que no toca lo elegido ni su versión (una
 * pestaña con las opciones abiertas puede guardar después). Queda en el registro de la tienda.
 */
export async function setAgentEnabled(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof agentStateInput>,
) {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const before = await lockedAgent(tx, storeId, person)
    if (before.enabled === input.enabled) return input
    // Quien la enciende o la pausa queda anotado (la regla de la base lo exige, `0007`): sin esto,
    // otra persona del equipo no podía encenderla después de que alguien la cambió.
    await tx
      .update(storeAgent)
      .set({ enabled: input.enabled, updatedBy: person.userId })
      .where(eq(storeAgent.storeId, storeId))
    await tx.insert(storeEvent).values({
      storeId,
      actorUserId: person.userId,
      action: "settings.sofi",
      subject: "Sofi",
      detail: { enabled: input.enabled },
    })
    return input
  })
}

/**
 * «Qué le encarga a Sofi después de una venta» (Argos › Reglas; lienzo «gestorIA · Sofi, solo lo
 * suyo», decisiones 1 a 3). Agradecer y avisar lo que volvió son ajustes propios de la tienda;
 * recordar el pago e invitar a volver SON campañas de Argos («Carrito sin pagar»; «Recuperar en
 * riesgo» y «Despertar a las dormidas»): su línea es el modo de la campaña, una sola verdad.
 *
 * Llega solo lo que la persona cambió. Apagar pausa la campaña; encender pasa a «sale sola» solo
 * lo que estaba en pausa: una campaña que pide permiso sigue pidiéndolo. Lo cambia quien cambia la
 * configuración (`settings`), los mismos que hoy (Dueño y Administrador).
 */
export const sofiTasksInput = z
  .object({
    thanks: z.boolean(),
    restock: z.boolean(),
    payment: z.boolean(),
    comeBack: z.boolean(),
  })
  .partial()

const TASK_CAMPAIGNS = {
  payment: ["cart"],
  comeBack: ["win_back", "wake_up"],
} as const satisfies Record<string, readonly ArgosAction[]>

export async function saveSofiTasks(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof sofiTasksInput>,
) {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const before = await lockedAgent(tx, storeId, person)
    const own = {
      ...(input.thanks === undefined ? {} : { followThanks: input.thanks }),
      ...(input.restock === undefined ? {} : { followRestock: input.restock }),
      // Lo de antes sigue al día con la campaña, por si alguien lo lee.
      ...(input.payment === undefined ? {} : { followPayment: input.payment }),
      ...(input.comeBack === undefined ? {} : { followReturn: input.comeBack }),
    }
    // Sin tocar `updatedAt`: es la versión de las opciones de Sofi, que esto no cambia. Quien
    // cambia la fila queda anotado (la regla de la base lo exige, `0007`).
    if (Object.keys(own).length > 0)
      await tx
        .update(storeAgent)
        .set({ ...own, updatedBy: person.userId })
        .where(eq(storeAgent.storeId, before.storeId))
    // Con candado: un «Pedirme permiso» puesto a la vez en Argos no se pisa al encender.
    const modes = await tx
      .select({ action: argosActionSetting.action, mode: argosActionSetting.mode })
      .from(argosActionSetting)
      .where(eq(argosActionSetting.storeId, storeId))
      .for("update")
    let changed = Object.entries(own).some(
      ([key, value]) => before[key as keyof typeof before] !== value,
    )
    const modeOf = (action: ArgosAction) => modes.find((m) => m.action === action)?.mode ?? "auto"
    for (const key of ["payment", "comeBack"] as const) {
      const on = input[key]
      if (on === undefined) continue
      for (const action of TASK_CAMPAIGNS[key]) {
        const now = modeOf(action)
        const mode = on ? (now === "paused" ? "auto" : now) : "paused"
        if (mode === now) continue
        changed = true
        await tx
          .insert(argosActionSetting)
          .values({ storeId, action, mode, updatedBy: person.userId })
          .onConflictDoUpdate({
            target: [argosActionSetting.storeId, argosActionSetting.action],
            set: { mode, updatedBy: person.userId, updatedAt: new Date() },
          })
      }
    }
    // Solo lo que de verdad cambió queda en el registro (un doble toque no deja dos).
    if (changed)
      await tx.insert(storeEvent).values({
        storeId,
        actorUserId: person.userId,
        action: "settings.sofi",
        subject: "Qué le encarga a Sofi",
        detail: input,
      })
    return { saved: true }
  })
}

/**
 * «Probar a Sofi» está en Configuración: sirve al ajustarla, no a diario. Por eso la abre y la
 * escribe quien cambia la configuración (lienzo «gestorIA como odentIA», tablero 10).
 */
export async function newTestConversation(appDb: Db, person: Person, storeId: string) {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const [row] = await tx
      .insert(conversation)
      .values({ storeId, channel: "test", createdBy: person.userId })
      .returning({ id: conversation.id })
    return { id: row!.id }
  })
}

const TOOL_WORDS: Record<string, string> = {
  search_products: "Buscó en el catálogo",
  quote: "Calculó el total",
  build_order: "Anotó el pedido",
  payment_link: "Pidió el link de pago",
  record_payment: "Anotó la captura",
  view_shipping: "Miró el envío al distrito",
  view_orders: "Miró los pedidos",
  notify_when_back: "Quedó en avisar cuando vuelva",
  hand_off_to_person: "La pasó a una persona",
  send_photo: "Mandó una foto o el video",
  record_question: "Le preguntó a la tienda",
  read_knowledge: "Leyó «Lo que sabe»",
  record_consent: "Anotó si quiere promociones",
  record_unsubscribe: "Anotó la baja de promociones",
}

/** Por qué no ofreció nada aunque lo intentó (`bargainProblem`), en palabras de la tienda. */
const HELD_WORDS: Record<Withheld, string> = {
  no_price: "No ofreció nada: antes le tocaba decir el precio completo y lo que tiene el producto.",
  no_objection: "No ofreció nada: la clienta no dudó ni pidió rebaja después de oír el precio.",
  half_margin:
    "Quiso ceder más de la mitad de lo que hay sobre tu mínimo en su primera oferta, y no la dejó.",
}

const strings = (value: unknown) =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []

/**
 * «Por qué respondió así», solo de lo que quedó anotado en su respuesta (lo que de verdad le
 * llegó): cómo habla, lo que leyó de «Lo que sabe», la horma aprobada que dijo, lo que ofreció de
 * la lista de la tienda, lo que la tienda no la dejó ofrecer, la pregunta que no supo y si el
 * equipo no estaba. No adivina por qué el modelo eligió algo.
 */
export function whyOf(detail: Record<string, unknown>): string[] {
  const why: string[] = []
  if (typeof detail.style === "string") why.push(`Habló ${detail.style}, como elegiste.`)
  const read = strings(detail.read)
  if (read.length) why.push(`Usó de «Lo que sabe»: ${read.map((q) => `«${q}»`).join(", ")}.`)
  const fits = strings(detail.fit)
  if (fits.length)
    why.push(
      `Dijo cómo calza ${fits.map((name) => `«${name}»`).join(", ")}, como aprobaste en «Lo que aprendió».`,
    )
  const offered = strings(detail.offered).filter((k): k is OfferKind => k in OFFER_NAMES)
  if (offered.length)
    why.push(
      `Ofreció de tu lista: ${offered.map((k) => OFFER_NAMES[k]).join(" y ")}, sin bajar de tu mínimo.`,
    )
  if (typeof detail.objection === "string")
    why.push(`Ofreció porque la clienta dijo «${detail.objection}», después de oír el precio.`)
  if (detail.firstOffer === true)
    why.push("Era su primera oferta: cedió como mucho la mitad de lo que hay sobre tu mínimo.")
  if (typeof detail.withheld === "string" && detail.withheld in HELD_WORDS)
    why.push(HELD_WORDS[detail.withheld as Withheld])
  const refused = strings(detail.refused).filter((k): k is OfferKind => k in OFFER_NAMES)
  if (refused.length)
    why.push(
      `Intentó ofrecer ${refused.map((k) => OFFER_NAMES[k]).join(" y ")} y tu regla no lo dejó.`,
    )
  if (typeof detail.question === "string")
    why.push(`No sabía «${detail.question}»: no lo inventó y te lo pasó.`)
  if (typeof detail.outsideHours === "string")
    why.push(`Tu equipo no estaba: dijo que le escriben ${detail.outsideHours}.`)
  return why
}

/**
 * Lo que hizo Sofi para responder, en palabras del equipo (la marca «Agente» del tablero 8). Lo
 * que costó el modelo es una cifra de Reportes: va solo a quien los ve (`reports.view`).
 */
function basisOf(detail: Record<string, unknown>, seesCost: boolean) {
  const tools = Array.isArray(detail.tools)
    ? (detail.tools as { name: string; ok: boolean }[]).map(
        (t) => `${TOOL_WORDS[t.name] ?? t.name}${t.ok ? "" : " (no se pudo)"}`,
      )
    : []
  return {
    tools,
    stopped: Array.isArray(detail.stopped) ? (detail.stopped as string[][]).flat() : [],
    handoff: typeof detail.handoff === "string" ? detail.handoff : null,
    ...(seesCost
      ? { costMicros: typeof detail.costMicros === "number" ? detail.costMicros : null }
      : {}),
    why: whyOf(detail),
  }
}

/** Las fotos y videos de una respuesta de Sofi, con lo que la pantalla necesita para mostrarlos. */
async function mediaOf(
  tx: Db,
  storage: Storage | null | undefined,
  detail: Record<string, unknown>,
) {
  const sent = Array.isArray(detail.media) ? (detail.media as SentMedia[]) : []
  if (sent.length === 0) return []
  const videos = sent.some((m) => m.kind === "video")
    ? await tx
        .select({ id: productVideo.id, objectKey: productVideo.objectKey })
        .from(productVideo)
        .where(
          inArray(
            productVideo.id,
            sent.filter((m) => m.kind === "video").map((m) => m.id),
          ),
        )
    : []
  return Promise.all(
    sent.map(async (m) => {
      const video = videos.find((v) => v.id === m.id)
      return {
        kind: m.kind,
        id: m.id,
        product: m.product,
        color: m.color,
        label: m.label,
        // La foto se ve con `/fotos/:id`; el video, con su enlace firmado (vence como los de la app).
        urls:
          video && storage
            ? {
                video: await storage.signedUrl(
                  videoFile(video.objectKey, "original"),
                  APP_LINK_SECONDS,
                ),
                poster: await storage.signedUrl(
                  videoFile(video.objectKey, "poster"),
                  APP_LINK_SECONDS,
                ),
              }
            : null,
      }
    }),
  )
}

/** Lo que se ve del uso de Sofi en una respuesta: lo que usó de la ficha y lo que no supo. */
function usageOf(detail: Record<string, unknown>) {
  const used = Array.isArray(detail.used)
    ? (detail.used as { label: string; target: string }[])
    : []
  const missed = Array.isArray(detail.unansweredQuestions)
    ? (detail.unansweredQuestions as { productId: string; question: string }[])
    : []
  return { used, missed }
}

/**
 * La captura de pago de cada foto de la clienta: solo si su huella (SHA-256) es la de la captura
 * anotada en un pago de un pedido de esta conversación y de esta tienda. Una consulta por hilo; nunca
 * se adivina por el texto ni por el monto. Si la misma imagen está en varios pagos, gana la que
 * espera confirmación y, después, la más nueva.
 */
async function paymentsOfPhotosIn(
  tx: Db,
  storeId: string,
  orders: { id: string; number: string }[],
  photoMessageIds: string[],
) {
  const found = new Map<
    string,
    {
      orderId: string
      orderNumber: string
      paymentId: string
      amountCents: number
      status: "to_confirm" | "confirmed" | "mismatch"
      confirmedBy?: string
      confirmedAt?: string
    }
  >()
  if (!orders.length || !photoMessageIds.length) return found
  const numbers = new Map(orders.map((o) => [o.id, o.number]))
  const rows = await tx
    .select({
      messageId: conversationPhoto.messageId,
      orderId: orderPayment.orderId,
      paymentId: orderPayment.id,
      amountCents: orderPayment.amountCents,
      status: orderPayment.status,
      reviewedAt: orderPayment.reviewedAt,
      reviewer: accountCopy.name,
    })
    .from(conversationPhoto)
    .innerJoin(
      orderPayment,
      and(
        eq(orderPayment.storeId, conversationPhoto.storeId),
        sql`${orderPayment.photoSha256} = ${conversationPhoto.sha256}`,
      ),
    )
    .leftJoin(accountCopy, eq(accountCopy.userId, orderPayment.reviewedBy))
    .where(
      and(
        eq(conversationPhoto.storeId, storeId),
        inArray(conversationPhoto.messageId, photoMessageIds),
        inArray(orderPayment.orderId, [...numbers.keys()]),
      ),
    )
    .orderBy(sql`(${orderPayment.status} = 'to_confirm') desc`, desc(orderPayment.createdAt))
  for (const row of rows) {
    if (found.has(row.messageId)) continue
    found.set(row.messageId, {
      orderId: row.orderId,
      orderNumber: numbers.get(row.orderId)!,
      paymentId: row.paymentId,
      amountCents: row.amountCents,
      status: row.status,
      ...(row.status === "confirmed" && row.reviewer ? { confirmedBy: row.reviewer } : {}),
      ...(row.status === "confirmed" && row.reviewedAt
        ? { confirmedAt: row.reviewedAt.toISOString() }
        : {}),
    })
  }
  return found
}

/**
 * Una conversación como la ve quien tiene `role`. La de «Probar a Sofi» es de Configuración: solo
 * la abre quien la cambia, aunque atender (`sales.handle`) abra las de verdad. Lo que costó el
 * modelo, solo con `reports.view`.
 */
async function viewIn(
  tx: Db,
  storeId: string,
  conversationId: string,
  role: StoreSeat,
  storage?: Storage | null,
  includeHistory = false,
) {
  if (!z.uuid().safeParse(conversationId).success)
    throw new StoreError(404, "NOT_FOUND", "Esa conversación ya no está")
  const [conv] = await tx
    .select()
    .from(conversation)
    .where(and(eq(conversation.id, conversationId), eq(conversation.storeId, storeId)))
  if (!conv) throw new StoreError(404, "NOT_FOUND", "Esa conversación ya no está")
  if (conv.channel === "test" && !can(role, "settings"))
    throw new StoreError(403, "FORBIDDEN", "Tu rol en esta tienda no permite hacerlo")
  const seesCost = can(role, "reports.view")
  const linked =
    includeHistory && conv.channel !== "test"
      ? await linkedChatsIn(tx, storeId, conversationId)
      : [conversationId]
  const sources =
    linked.length > 1
      ? await tx
          .select({ id: conversation.id, channel: conversation.channel })
          .from(conversation)
          .where(and(eq(conversation.storeId, storeId), inArray(conversation.id, linked)))
      : [conv]
  const channelByChat = new Map(sources.map((row) => [row.id, row.channel]))
  const receipts = await tx
    .select({ id: whatsappSend.messageId, state: whatsappSend.state })
    .from(whatsappSend)
    .innerJoin(conversationMessage, eq(whatsappSend.messageId, conversationMessage.id))
    .where(
      and(eq(whatsappSend.storeId, storeId), inArray(conversationMessage.conversationId, linked)),
    )
  const receiptsById = new Map(receipts.map((row) => [row.id, row.state]))
  const attachments = await tx
    .select({
      id: messageAttachment.messageId,
      type: messageAttachment.contentType,
      name: messageAttachment.filename,
    })
    .from(messageAttachment)
    .innerJoin(conversationMessage, eq(conversationMessage.id, messageAttachment.messageId))
    .where(
      and(
        eq(messageAttachment.storeId, storeId),
        inArray(conversationMessage.conversationId, linked),
      ),
    )
  const filesByMessage = new Map(attachments.map(({ id, ...file }) => [id, file]))
  const messages = await tx
    .select()
    .from(conversationMessage)
    .where(
      and(
        eq(conversationMessage.storeId, storeId),
        inArray(conversationMessage.conversationId, linked),
      ),
    )
    .orderBy(asc(conversationMessage.seq))
  const { today } = await storeClockIn(tx, storeId)
  const orders = await tx
    .select({
      id: saleOrder.id,
      chatId: saleOrder.conversationId,
      number: saleOrder.code,
      state: saleOrder.state,
      /** El paso que se ve (`order-steps.ts`): el mismo de Pedidos. */
      step: sql<OrderStep>`${stepSql("sale_order", today)}`,
      paymentCollection: saleOrder.paymentCollection,
      totalCents: saleOrder.totalCents,
      /** La moneda con que nació: una prueba de antes de cambiarla sigue en la suya. */
      currency: saleOrder.currency,
      test: saleOrder.test,
      createdAt: saleOrder.createdAt,
    })
    .from(saleOrder)
    .where(and(eq(saleOrder.storeId, storeId), inArray(saleOrder.conversationId, linked)))
    .orderBy(asc(saleOrder.number))
  const balances = await balancesIn(
    tx,
    orders.map((o) => o.id),
  )
  // Lo que anotó Sofi del permiso para escribirle, junto al mensaje de ella que lo causó.
  const consents = await tx
    .select({
      id: customerConsent.id,
      state: customerConsent.state,
      createdAt: customerConsent.createdAt,
      messageId: customerConsent.messageId,
    })
    .from(customerConsent)
    .where(
      and(eq(customerConsent.storeId, storeId), eq(customerConsent.conversationId, conversationId)),
    )
    .orderBy(asc(customerConsent.createdAt))
  // La campaña por la que Sofi le escribe: la línea de arriba del chat.
  const brief = await briefLineIn(tx, storeId, conversationId)
  // Qué mensajes de la clienta traen foto (la foto se pide aparte).
  const withPhoto = new Set(
    messages.length
      ? (
          await tx
            .select({ messageId: conversationPhoto.messageId })
            .from(conversationPhoto)
            .where(
              and(
                eq(conversationPhoto.storeId, storeId),
                inArray(
                  conversationPhoto.messageId,
                  messages.filter((m) => m.author === "customer").map((m) => m.id),
                ),
              ),
            )
        ).map((r) => r.messageId)
      : [],
  )
  const paymentByMessage = await paymentsOfPhotosIn(
    tx,
    storeId,
    orders.map((o) => ({ id: o.id, number: o.number })),
    [...withPhoto],
  )
  const canConfirm = can(role, "payments.confirm")
  const cartsAnnotated = await cartLinksIn(tx, storeId, messages, orders, can(role, "sales.handle"))
  // Lo que espera a una persona, en el mensaje de la clienta (ADR 0247): la Bandeja lo marca ahí.
  const topics = await tx
    .select({
      id: conversationTopic.id,
      reason: conversationTopic.reason,
      said: conversationTopic.said,
      messageId: sql<string | null>`${conversationTopic.askedMessageIds}[1]`,
      orderId: conversationTopic.orderId,
      createdAt: conversationTopic.createdAt,
    })
    .from(conversationTopic)
    .where(
      and(
        eq(conversationTopic.storeId, storeId),
        inArray(conversationTopic.conversationId, linked),
        isNull(conversationTopic.closedAt),
      ),
    )
    .orderBy(asc(conversationTopic.createdAt))
  const cost = messages.reduce(
    (sum, m) => sum + (typeof m.detail.costMicros === "number" ? m.detail.costMicros : 0),
    0,
  )
  return {
    id: conv.id,
    channel: conv.channel,
    customerName: conv.customerName,
    handler: conv.handler,
    waitingReason: conv.waitingReason,
    ...(seesCost ? { costMicros: cost } : {}),
    brief,
    messages: await Promise.all(
      messages.map(async (m) => ({
        id: m.id,
        sourceChatId: m.conversationId,
        channel: channelByChat.get(m.conversationId),
        author: m.author,
        text: m.text,
        createdAt: m.createdAt,
        delivery: m.delivery,
        receipt: receiptsById.get(m.id) ?? null,
        attachment: filesByMessage.get(m.id) ?? null,
        needsTemplate: m.needsTemplate,
        followUp: m.followUp,
        byArgos: agentName(m.actorUserId) === "Argos",
        ...(m.author === "customer" ? { hasPhoto: withPhoto.has(m.id) } : {}),
        // La captura de un pago que ya se anotó en un pedido de esta tienda: su acción va debajo.
        ...(paymentByMessage.has(m.id)
          ? { payment: { ...paymentByMessage.get(m.id)!, canConfirm } }
          : {}),
        ...(m.author === "sofi"
          ? {
              basis: basisOf(m.detail, seesCost),
              media: await mediaOf(tx, storage, m.detail),
              /** Los pedidos que anotó con esta respuesta: van como tarjeta («Ver y pagar»). */
              orders: Array.isArray(m.detail.orders) ? (m.detail.orders as string[]) : [],
              ...usageOf(m.detail),
              notice: m.detail.notice === true,
            }
          : {}),
        ...(m.author === "customer" && Array.isArray(m.detail.cart) ? { fromCart: true } : {}),
        // El pedido donde quedó su ubicación (lo anotó el sistema al llegar) o el que se anotó de su
        // carrito de WhatsApp (la historia del pedido), y si el carrito todavía se puede anotar.
        ...(m.author === "customer" ? customerLinksOf(m, cartsAnnotated) : {}),
        // El mensaje de la clienta que responde: se dibuja citado.
        ...(m.author !== "customer" && typeof m.detail.replyTo === "string"
          ? { replyTo: m.detail.replyTo }
          : {}),
        // Lo que solo existe en WhatsApp, dibujado como lo que es (lienzo de WhatsApp, tablero 05).
        ...(channelByChat.get(m.conversationId) === "whatsapp"
          ? { whatsapp: whatsappViewOf(m.author, m.text, m.detail) }
          : {}),
      })),
    ),
    orders: orders.map(({ createdAt: _createdAt, ...o }) => ({
      ...o,
      balance: balances.get(o.id) ?? unpaidBalance(o.totalCents),
    })),
    // «teachable»: lo que Sofi no supo y quien responde puede enseñarle a Sofi (Configuración).
    topics: topics.map(({ orderId, ...topic }) => ({
      ...topic,
      teachable: can(role, "settings") && isTeachableTopic({ reason: topic.reason, orderId }),
    })),
    consentNotes: consents.map((c) => ({
      id: c.id,
      state: c.state,
      createdAt: c.createdAt.toISOString(),
      messageId: c.messageId,
    })),
  }
}

type MessageRow = typeof conversationMessage.$inferSelect

/**
 * Los carritos de WhatsApp del hilo: el pedido vivo que se anotó de cada uno (`cartOrdersOf`, de la
 * historia del pedido) y los que todavía se pueden anotar. Se ofrece «Anotar este carrito» solo con
 * permiso, si algo del carrito es del catálogo y si en su chat no se anotó después otro pedido vivo
 * (Sofi lo pudo anotar: su mensaje ya lo dice). Lo último solo esconde el botón; el vínculo es el
 * de la historia.
 */
async function cartLinksIn(
  tx: Db,
  storeId: string,
  messages: MessageRow[],
  orders: { id: string; chatId: string | null; state: string; createdAt: Date }[],
  canOrder: boolean,
) {
  const carts = messages.filter(
    (m) => m.author === "customer" && Array.isArray(m.detail.whatsappCart),
  )
  const linked = new Map<string, string>()
  for (const row of await cartOrdersOf(
    tx,
    storeId,
    carts.map((m) => m.id),
    orders.map((o) => o.id),
  ))
    if (!linked.has(row.messageId)) linked.set(row.messageId, row.orderId)
  const open = new Set(
    canOrder
      ? carts
          .filter(
            (m) =>
              !linked.has(m.id) &&
              (m.detail.whatsappCart as { variantId?: unknown }[]).some(
                (line) => typeof line.variantId === "string",
              ) &&
              !orders.some(
                (o) =>
                  o.chatId === m.conversationId &&
                  o.state !== "cancelled" &&
                  o.createdAt > m.createdAt,
              ),
          )
          .map((m) => m.id)
      : [],
  )
  // La ubicación que llegó antes del pedido y se usó al anotarlo: lo dice la historia del pedido
  // (`created` con `locationMessageId`), porque el mensaje ya estaba guardado.
  const located = new Map<string, string>()
  const early = messages.filter(
    (m) => m.author === "customer" && m.detail.location && !Array.isArray(m.detail.orders),
  )
  for (const row of await cartOrdersOf(
    tx,
    storeId,
    early.map((m) => m.id),
    orders.map((o) => o.id),
    "locationMessageId",
  ))
    if (!located.has(row.messageId)) located.set(row.messageId, row.orderId)
  return { linked, open, located }
}

function customerLinksOf(
  m: MessageRow,
  carts: { linked: Map<string, string>; open: Set<string>; located: Map<string, string> },
): { orders?: string[]; canAnnotateCart?: true } {
  const fromCart = carts.linked.get(m.id)
  if (fromCart) return { orders: [fromCart] }
  const placedLater = carts.located.get(m.id)
  if (placedLater) return { orders: [placedLater] }
  if (carts.open.has(m.id)) return { canAnnotateCart: true }
  const placed = Array.isArray(m.detail.location ? m.detail.orders : null)
    ? (m.detail.orders as unknown[]).filter((id): id is string => typeof id === "string")
    : []
  return placed.length ? { orders: placed } : {}
}

export async function conversationView(
  appDb: Db,
  person: Person,
  storeId: string,
  conversationId: string,
  storage?: Storage | null,
  includeHistory = false,
) {
  return inStore(appDb, person, storeId, "sales.handle", (tx, role) =>
    viewIn(tx, storeId, conversationId, role, storage, includeHistory),
  )
}

/**
 * Quien prueba escribe como cliente y Sofi responde. Solo en una conversación de prueba: en una
 * de verdad, lo del cliente llega por su canal.
 */
export async function writeAsCustomer(
  sofi: SofiDeps,
  person: Person,
  storeId: string,
  conversationId: string,
  input: z.infer<typeof customerMessageInput>,
  /** La foto que manda «la clienta» de la prueba (JPG, PNG o WebP, ya achicada). */
  photo: Uint8Array | null = null,
): Promise<{ conversation: Awaited<ReturnType<typeof viewIn>>; result: AnswerResult }> {
  const type = photo ? imageType(photo) : null
  if (photo && (!type || photo.length > MAX_PHOTO_BYTES))
    throw new StoreError(400, "PHOTO_TYPE", "Manda la foto en JPG, PNG o WebP, de hasta 1,5 MB")
  // La foto va al bucket de las clientas (ADR 0246, en `tests/`): sin él no se manda.
  if (photo && !sofi.attachments) throw new MediaOff()
  if (!input.text && !photo) throw new StoreError(400, "VALIDATION_ERROR", "Escribe el mensaje")
  const messageId = await inStore(sofi.appDb, person, storeId, "settings", async (tx) => {
    if (!z.uuid().safeParse(conversationId).success)
      throw new StoreError(404, "NOT_FOUND", "Esa conversación ya no está")
    const [conv] = await tx
      .select({ channel: conversation.channel })
      .from(conversation)
      .where(and(eq(conversation.id, conversationId), eq(conversation.storeId, storeId)))
      .for("update")
    if (!conv) throw new StoreError(404, "NOT_FOUND", "Esa conversación ya no está")
    if (conv.channel !== "test")
      throw new StoreError(409, "NOT_A_TEST", "Solo se escribe como cliente en una prueba")
    const [saved] = await tx
      .insert(conversationMessage)
      .values({
        storeId,
        conversationId,
        author: "customer",
        text: input.text || PHOTO_ONLY_TEXT,
        actorUserId: person.userId,
        // Desde qué producto escribe y su carrito de la vitrina: datos que Sofi lee, nunca órdenes.
        detail: {
          ...(input.productId ? { productId: input.productId } : {}),
          ...(input.cart?.length ? { cart: input.cart } : {}),
        },
      })
      .returning({ id: conversationMessage.id })
    await tx
      .update(conversation)
      .set({ lastCustomerAt: sql`now()`, updatedAt: sql`now()` })
      .where(eq(conversation.id, conversationId))
    return saved!.id
  })
  // La foto la guarda el sistema, como la que llega por WhatsApp (la aplicación solo la lee).
  if (photo && type && sofi.attachments)
    await saveMessagePhoto(sofi.lockDb, sofi.attachments, {
      storeId,
      messageId,
      type,
      bytes: photo,
    })
  const result = await answer(sofi, storeId, conversationId)
  return {
    conversation: await conversationView(sofi.appDb, person, storeId, conversationId, sofi.storage),
    result,
  }
}

/**
 * La foto que mandó la clienta con un mensaje (la de una prueba, solo quien prueba a Sofi). La
 * sirve el servidor, después de mirar el permiso, desde el bucket de las clientas: nunca un enlace
 * firmado.
 */
export async function customerPhoto(
  appDb: Db,
  files: Storage | null | undefined,
  person: Person,
  storeId: string,
  conversationId: string,
  messageId: string,
) {
  if (!z.uuid().safeParse(conversationId).success || !z.uuid().safeParse(messageId).success)
    throw new StoreError(404, "NOT_FOUND", "Esa foto ya no está")
  const row = await inStore(appDb, person, storeId, "sales.handle", async (tx, role) => {
    const [found] = await tx
      .select({
        channel: conversation.channel,
        contentType: conversationPhoto.contentType,
        bytes: conversationPhoto.data,
        objectKey: conversationPhoto.objectKey,
      })
      .from(conversationPhoto)
      .innerJoin(conversationMessage, eq(conversationMessage.id, conversationPhoto.messageId))
      .innerJoin(conversation, eq(conversation.id, conversationMessage.conversationId))
      .where(
        and(
          eq(conversationPhoto.storeId, storeId),
          eq(conversationPhoto.messageId, messageId),
          eq(conversationMessage.conversationId, conversationId),
        ),
      )
    if (!found) throw new StoreError(404, "NOT_FOUND", "Esa foto ya no está")
    if (found.channel === "test" && !can(role, "settings"))
      throw new StoreError(403, "FORBIDDEN", "Tu rol en esta tienda no permite hacerlo")
    return found
  })
  const data = await storedBytes(files, row)
  if (!data) throw new StoreError(404, "NOT_FOUND", "Esa foto ya no está")
  return { contentType: row.contentType, data }
}

/** «Devolver a Sofi»: la conversación que esperaba a una persona vuelve a ella. */
export async function returnToSofi(
  appDb: Db,
  person: Person,
  storeId: string,
  conversationId: string,
) {
  return inStore(appDb, person, storeId, "sales.handle", async (tx, role) => {
    const view = await viewIn(tx, storeId, conversationId, role)
    await tx
      .update(conversation)
      .set({ handler: "sofi", waitingReason: null, updatedAt: new Date() })
      .where(eq(conversation.id, conversationId))
    return { ...view, handler: "sofi" as const, waitingReason: null }
  })
}

/* ------------------------------------------------- «Probar como clienta»: el carrito y el pago */

/** La conversación de prueba de esta tienda, con el candado puesto; si no es de prueba, no sigue. */
async function testConversationIn(tx: Db, storeId: string, conversationId: string) {
  if (!z.uuid().safeParse(conversationId).success)
    throw new StoreError(404, "NOT_FOUND", "Esa conversación ya no está")
  const [conv] = await tx
    .select({ id: conversation.id, channel: conversation.channel })
    .from(conversation)
    .where(and(eq(conversation.id, conversationId), eq(conversation.storeId, storeId)))
    .for("update")
  if (!conv) throw new StoreError(404, "NOT_FOUND", "Esa conversación ya no está")
  if (conv.channel !== "test")
    throw new StoreError(409, "NOT_A_TEST", "Esto es solo de una conversación de prueba")
  return conv
}

/**
 * El carrito de la prueba, el mismo para el chat y la vitrina: el último pedido de la
 * conversación (el que anotó Sofi con lo acordado, o el de la vitrina), con sus líneas, lo
 * acordado y su plazo. Sin pedido, null: la vitrina usa lo que la clienta eligió ahí.
 */
async function cartIn(tx: Db, storeId: string, conversationId: string) {
  const [order] = await tx
    .select()
    .from(saleOrder)
    .where(
      and(
        eq(saleOrder.storeId, storeId),
        eq(saleOrder.conversationId, conversationId),
        sql`${saleOrder.state} <> 'cancelled'`,
        // Una prueba anotada antes de cambiar la moneda no es el carrito de ahora.
        sql`${saleOrder.currency} = (select ${store.currency} from ${store}
          where ${store.id} = ${storeId})`,
      ),
    )
    .orderBy(desc(saleOrder.number))
    .limit(1)
  if (!order) return null
  const lines = await tx
    .select({
      productId: saleOrderLine.productId,
      variantId: saleOrderLine.variantId,
      productName: saleOrderLine.productName,
      variantName: saleOrderLine.variantName,
      quantity: saleOrderLine.quantity,
      unitCents: saleOrderLine.unitCents,
      autoUnitCents: saleOrderLine.autoUnitCents,
      gift: saleOrderLine.gift,
    })
    .from(saleOrderLine)
    .where(eq(saleOrderLine.orderId, order.id))
    .orderBy(asc(saleOrderLine.position))
  const colorOf = async (productId: string, variantName: string) => {
    const [row] = await tx
      .select({ options: product.options, colorOption: product.colorOption })
      .from(product)
      .where(eq(product.id, productId))
    if (!row || row.colorOption === null) return null
    const values = row.options[row.colorOption]?.values ?? []
    return variantName.split(" · ").find((v) => values.includes(v)) ?? null
  }
  const { timeZone } = await storeClockIn(tx, storeId)
  const balance =
    (await balancesIn(tx, [order.id])).get(order.id) ?? unpaidBalance(order.totalCents)
  const now = new Date()
  const expires = order.priceExpiresAt
  return {
    id: order.id,
    number: order.code,
    state: order.state,
    bySofi: order.createdBy === SOFI_ACTOR,
    paid: balance.paid,
    lines: await Promise.all(
      lines.map(async (line) => ({
        ...line,
        // La foto del color de esa línea, con la misma regla de Sofi.
        photoId:
          (
            await sofiMediaIn(
              tx,
              null,
              storeId,
              line.productId,
              await colorOf(line.productId, line.variantName),
            )
          ).photo?.id ?? null,
      })),
    ),
    subtotalCents: order.subtotalCents,
    discountCents: order.discountCents,
    deliveryName: order.deliveryName,
    deliveryCents: order.deliveryCents,
    deliveryListCents: order.deliveryListCents,
    totalCents: order.totalCents,
    /** Lo acordado con Sofi (lo que cedió) y hasta cuándo vale; null si va a su precio. */
    deal:
      order.marginUsedCents > 0 && expires
        ? {
            expiresAt: expires,
            expired: expires.getTime() <= now.getTime(),
            until: momentWords(timeZone, expires, now),
            freeDelivery: order.deliveryCents === 0 && order.deliveryListCents > 0,
            discountCents: order.discountCents,
          }
        : null,
    paymentName: order.paymentName,
  }
}

export async function testCart(appDb: Db, person: Person, storeId: string, conversationId: string) {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    await testConversationIn(tx, storeId, conversationId)
    return { cart: await cartIn(tx, storeId, conversationId) }
  })
}

export const testOrderInput = z.object({
  lines: z.array(cartLine).min(1, "El carrito está vacío").max(10),
  deliveryMethodId: z.uuid("Elige cómo te llega"),
  zone: z.string().trim().max(60).nullish(),
})

/**
 * «Pagar ahora» desde la vitrina de la prueba, con lo que la clienta eligió ahí: el pedido se anota
 * con la misma operación de siempre (`createOrderIn`), de prueba y en la misma conversación. Si
 * Sofi ya anotó uno sin pagar, se paga ese: lo acordado no se rehace.
 */
export async function placeTestOrder(
  appDb: Db,
  person: Person,
  storeId: string,
  conversationId: string,
  input: z.infer<typeof testOrderInput>,
) {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    await testConversationIn(tx, storeId, conversationId)
    const open = await cartIn(tx, storeId, conversationId)
    if (open && open.state === "to_pay")
      throw new StoreError(
        409,
        "ORDER_OPEN",
        "Ya hay un pedido por pagar en esta conversación: págalo, o pídele a Sofi que lo cambie.",
      )
    const { order } = await storefrontOrderIn(tx, storeId, input)
    const { today } = await storeClockIn(tx, storeId)
    await createOrderIn(tx, storeId, person.userId, order, {
      conversationId,
      today,
      test: true,
    })
    return { cart: await cartIn(tx, storeId, conversationId) }
  })
}

/** Los medios para pagar ya (link o captura, nunca al recibir), en el orden en que cobra Sofi. */
export async function payNowMethodsIn(tx: Db, storeId: string) {
  return (
    await tx
      .select()
      .from(storePaymentMethod)
      .where(and(eq(storePaymentMethod.storeId, storeId), eq(storePaymentMethod.isActive, true)))
      .orderBy(asc(storePaymentMethod.createdAt))
  )
    .filter((m) => m.collection !== "on_delivery")
    .sort((a, b) => COLLECTION_RANK[a.collection] - COLLECTION_RANK[b.collection])
}

/**
 * El pedido que arma el carrito de la vitrina de la prueba, como lo arma «Pagar ahora»: lo que
 * eligió la clienta, su entrega y el primer medio para pagar ya. Para cotizar una entrega por zona
 * sin zona elegida (`anyZone`), se usa la primera solo para el precio de lo que lleva: el envío
 * queda por elegir.
 */
async function storefrontOrderIn(
  tx: Db,
  storeId: string,
  input: z.infer<typeof testOrderInput>,
  options: { anyZone?: boolean } = {},
) {
  const methods = await payNowMethodsIn(tx, storeId)
  if (!methods[0])
    throw new StoreError(
      409,
      "NO_PAYMENT",
      "La tienda no tiene un medio para pagar ya (link o captura): solo se paga al recibir",
    )
  let zone = input.zone ?? null
  let zoneMissing = false
  if (!zone && options.anyZone) {
    const [delivery] = await tx
      .select({ cost: storeDeliveryMethod.cost, zones: storeDeliveryMethod.zones })
      .from(storeDeliveryMethod)
      .where(
        and(
          eq(storeDeliveryMethod.id, input.deliveryMethodId),
          eq(storeDeliveryMethod.storeId, storeId),
        ),
      )
    if (delivery?.cost === "by_zone" && delivery.zones[0]) {
      zone = delivery.zones[0].name
      zoneMissing = true
    }
  }
  const parsed = orderInput.safeParse({
    customerName: "Clienta de prueba",
    customerPhone: "",
    channel: "other",
    address: "",
    notes: "Desde la vitrina, en «Probar como clienta»",
    lines: input.lines.map((l) => ({
      variantId: l.variantId,
      quantity: l.quantity,
      unitCents: null,
      gift: false,
    })),
    deliveryMethodId: input.deliveryMethodId,
    zone,
    deliveryListCents: null,
    deliveryCents: null,
    paymentMethodId: methods[0].id,
  })
  if (!parsed.success)
    throw new StoreError(400, "VALIDATION_ERROR", parsed.error.issues[0]?.message ?? "No vale")
  return { order: parsed.data, zoneMissing }
}

/**
 * Lo que cuesta el carrito de la vitrina de la prueba antes de pagar: la misma cuenta del pedido
 * que arma «Pagar ahora» (`quoteOrderIn`: el precio por cantidad, las promociones, el de
 * revendedora y el envío gratis de su zona). La pantalla no calcula nada: muestra esto. Si falta
 * algo (la zona), lo dice y no da un total.
 */
export async function quoteTestCart(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof testOrderInput>,
) {
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const { order, zoneMissing } = await storefrontOrderIn(tx, storeId, input, { anyZone: true })
    const { today } = await storeClockIn(tx, storeId)
    const q = await quoteOrderIn(tx, storeId, order, today)
    if (!q.quote) return { quote: null, problem: Object.values(q.fields)[0] ?? "Revisa el carrito" }
    const { quote } = q
    return {
      quote: {
        lines: quote.lines.map((line, i) => ({
          variantId: input.lines[i]!.variantId,
          quantity: line.quantity,
          unitCents: line.unitCents,
          listUnitCents: line.listUnitCents,
        })),
        subtotalCents: quote.subtotalCents,
        /** Sin zona elegida, el envío y el total quedan por saber. */
        deliveryCents: zoneMissing ? null : quote.deliveryCents,
        totalCents: zoneMissing ? null : quote.totalCents,
        freeFromCents: zoneMissing ? null : q.freeFromCents,
      },
      problem: zoneMissing ? "Elige tu zona" : null,
    }
  })
}

export const testPayInput = z.object({
  orderId: z.uuid(),
  /** Con qué medio de la tienda paga en la vitrina de la prueba: solo cambia lo que se anota. */
  paymentMethodId: z.uuid("Elige con qué pagas"),
})

/**
 * Cómo se dice cada tipo de medio en el aviso a Sofi: palabras fijas, nunca el nombre que escribió
 * la tienda (lo que escribe la tienda no va como instrucción).
 */
const KIND_WORDS: Record<PaymentKind, string> = {
  wallet: "una billetera",
  transfer: "una transferencia",
  cash: "efectivo",
  pos: "tarjeta",
  link: "el link de pago",
  other: "uno de los medios de la tienda",
}

/**
 * «Pagar ahora» de la prueba: el pago se simula (no se cobra), el pedido queda pagado y Sofi le
 * escribe una vez a la clienta, por la misma tubería de siempre: confirma y, si algo combina con
 * lo que compró, se lo ofrece como un pedido aparte (el pagado no se cambia, ADR 0226).
 */
export async function payTestOrder(
  sofi: SofiDeps,
  person: Person,
  storeId: string,
  conversationId: string,
  input: z.infer<typeof testPayInput>,
) {
  const paid = await inStore(sofi.appDb, person, storeId, "settings", async (tx) => {
    await testConversationIn(tx, storeId, conversationId)
    const [order] = await tx
      .select({
        id: saleOrder.id,
        currency: sql<string>`(select currency from store where id = ${storeId})`,
      })
      .from(saleOrder)
      .where(
        and(
          eq(saleOrder.id, input.orderId),
          eq(saleOrder.storeId, storeId),
          eq(saleOrder.conversationId, conversationId),
        ),
      )
    if (!order) throw new StoreError(404, "NOT_FOUND", "Ese pedido no es de esta conversación")
    // Solo un medio de la tienda para pagar ya, encendido: los mismos que ofrece la hoja de pago.
    const method = (await payNowMethodsIn(tx, storeId)).find((m) => m.id === input.paymentMethodId)
    if (!method)
      throw new StoreError(400, "VALIDATION_ERROR", "Ese medio de pago ya no está encendido", {
        paymentMethodId: "Ese medio de pago ya no está encendido",
      })
    const done = await payTestOrderIn(tx, storeId, person.userId, order.id, method)
    const lines = await tx
      .select({
        name: saleOrderLine.productName,
        variant: saleOrderLine.variantName,
        quantity: saleOrderLine.quantity,
      })
      .from(saleOrderLine)
      .where(eq(saleOrderLine.orderId, order.id))
    return { ...done, currency: order.currency, lines, kind: method.kind }
  })
  const bought = paid.lines
    .map((l) => `${l.quantity} × ${l.name}${l.variant === "Única" ? "" : ` ${l.variant}`}`)
    .join(", ")
  const result = await answer(sofi, storeId, conversationId, {
    text: `La clienta acaba de pagar el pedido ${paid.number} (${formatMoney(paid.totalCents, paid.currency)}) con ${KIND_WORDS[paid.kind]}: ${bought}. Confírmale en una frase que el pago llegó y que le avisas cuando salga, sin prometer un día que no sabes. Si lo que compró tiene «combina» en search_products, ofrécele una sola vez ese producto como un pedido aparte, a su precio o con tu oferta del margen y su plazo; no cambies el pedido pagado ni digas que va en el mismo envío.`,
  })
  return {
    conversation: await conversationView(sofi.appDb, person, storeId, conversationId, sofi.storage),
    result,
    cart: await testCart(sofi.appDb, person, storeId, conversationId).then((r) => r.cart),
  }
}

/**
 * Lo que Sofi no supo, ya respondido: con «Que Sofi se lo diga», Sofi le escribe a cada clienta
 * que preguntó, por la misma tubería (con su revisión antes de salir). Si una persona atiende ese
 * chat, Sofi no escribe: se lo dice la persona.
 */
export async function tellAnswer(
  sofi: SofiDeps,
  storeId: string,
  told: { conversationId: string; messageId?: string | null; product: string }[],
  answerText: string,
): Promise<{ told: number }> {
  let count = 0
  // La pregunta la escribió la clienta: no va en el aviso (es de sistema). Va el producto, que es
  // de la tienda, y la respuesta, que es lo único cuyos importes se pueden repetir.
  for (const { conversationId, messageId, product: name } of told) {
    const result = await answer(sofi, storeId, conversationId, {
      replyTo: messageId ?? null,
      text: `La tienda respondió lo que preguntó la clienta de «${name}»: «${answerText}». Díselo con tus palabras, sin agregar nada que no diga la respuesta, y sigue con la venta.`,
    })
    if (result.status === "replied") count += 1
  }
  return { told: count }
}
