import {
  type ArgosAction,
  argosActionSetting,
  conversation,
  conversationMessage,
  conversationPhoto,
  customerConsent,
  type Db,
  MAX_PHOTO_BYTES,
  saleOrder,
  storeAgent,
  storeEvent,
} from "@gestoria/db"
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm"
import { z } from "zod"
import { agentStopIn } from "../acuerdo.js"
import { agentName } from "../agente.js"
import { imageType } from "../catalogo.js"
import type { Person } from "../cuenta.js"
import { storeClockIn } from "../hora.js"
import { pad } from "../pedidos.js"
import { can, type StoreSeat } from "../permisos.js"
import { balancesIn, unpaidBalance } from "../saldo.js"
import { inStore, StoreError } from "../tiendas.js"
import { briefLineIn } from "./encargo.js"
import type { Withheld } from "./herramientas.js"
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
} from "./opciones.js"
import { type AnswerResult, answer, handoffLater, type SofiDeps } from "./sofi.js"

/**
 * Lo que el equipo ve y pone de Sofi (paso B5, tablero 8): lo que el dueño deja escrito y la
 * conversación de prueba. Mientras no hay canal (B2), «Probar a Sofi» es la única forma de verla
 * vender: quien prueba escribe como cliente y Sofi responde con la tienda de verdad. Sus pedidos
 * son de prueba (no mueven stock, no crean un link real y no cuentan en Reportes).
 */

/**
 * Lo que la tienda pone de Sofi: todo se elige (ADR 0234). Lo único escrito es cómo se presenta,
 * que va entre «» como su nombre; «Lo que sabe» va aparte (`saber.ts`).
 *
 * Cada cambio manda solo lo que cambió y la versión que vio (`version`, la hora del último
 * cambio): sobre una versión vieja se rechaza, para que una pestaña abierta hace rato no pise lo
 * que otra persona cambió. Encender o pausar no va aquí: es su propia operación (`agentStateInput`),
 * y guardar opciones nunca la toca.
 */
const optionsInput = choicesInput.extend({
  displayName: z
    .string()
    .trim()
    .max(60, "Máximo 60 caracteres")
    .transform((value) => value || null),
  followPayment: z.boolean(),
  followThanks: z.boolean(),
  followRestock: z.boolean(),
  followReturn: z.boolean(),
})

export const agentSettingsInput = optionsInput
  .partial()
  .extend({ version: z.iso.datetime({ offset: true }).nullable() })

export const agentStateInput = z.object({ enabled: z.boolean() })

export const customerMessageInput = z.object({
  // Con una foto, el texto puede ir vacío («¿tienen esto?» es la foto).
  text: z.string().trim().max(1000, "Máximo 1000 caracteres").default(""),
})

/** Lo que dice el mensaje de una foto sin texto, como en WhatsApp. */
export const PHOTO_ONLY_TEXT = "(Mandó una foto)"

const DEFAULTS = {
  ...DEFAULT_CHOICES,
  enabled: false,
  displayName: null,
  followPayment: true,
  followThanks: true,
  followRestock: true,
  followReturn: true,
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
  return inStore(appDb, person, storeId, "configuracion", async (tx) => {
    const [row] = await tx.select().from(storeAgent).where(eq(storeAgent.storeId, storeId))
    const settings = row
      ? {
          ...choicesOf(row),
          enabled: row.enabled,
          displayName: row.displayName,
          followPayment: row.followPayment,
          followThanks: row.followThanks,
          followRestock: row.followRestock,
          followReturn: row.followReturn,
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
      .where(and(eq(conversation.storeId, storeId), eq(conversation.channel, "prueba")))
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
    return {
      settings,
      version: versionOf(row),
      words,
      modelReady,
      tests,
      agentStop: await agentStopIn(tx, storeId),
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
  return inStore(appDb, person, storeId, "configuracion", async (tx) => {
    const { version, ...change } = input
    const before = await lockedAgent(tx, storeId, person)
    if (versionOf(before) !== version) throw STALE()
    const [row] = await tx
      .update(storeAgent)
      .set({ ...change, updatedBy: person.userId, updatedAt: new Date() })
      .where(eq(storeAgent.storeId, storeId))
      .returning()
    // «Recordar el pago» e «Invitar a volver» son hoy campañas de Argos: el interruptor mueve su
    // modo (carrito; recuperar y despertar), y el modo de cada campaña sigue mandando.
    const modes: [ArgosAction, boolean, boolean][] = [
      ["carrito", input.followPayment ?? before.followPayment, before.followPayment],
      ["recuperar", input.followReturn ?? before.followReturn, before.followReturn],
      ["despertar", input.followReturn ?? before.followReturn, before.followReturn],
    ]
    for (const [action, on, was] of modes) {
      if (was === on) continue
      const mode = on ? "solo" : "pausa"
      await tx
        .insert(argosActionSetting)
        .values({ storeId, action, mode, updatedBy: person.userId })
        .onConflictDoUpdate({
          target: [argosActionSetting.storeId, argosActionSetting.action],
          set: { mode, updatedBy: person.userId, updatedAt: new Date() },
        })
    }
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
  return inStore(appDb, person, storeId, "configuracion", async (tx) => {
    const before = await lockedAgent(tx, storeId, person)
    if (before.enabled === input.enabled) return input
    await tx
      .update(storeAgent)
      .set({ enabled: input.enabled })
      .where(eq(storeAgent.storeId, storeId))
    await tx.insert(storeEvent).values({
      storeId,
      actorUserId: person.userId,
      action: "configuracion.sofi",
      subject: "Sofi",
      detail: { encendida: input.enabled },
    })
    return input
  })
}

/**
 * «Probar a Sofi» está en Configuración: sirve al ajustarla, no a diario. Por eso la abre y la
 * escribe quien cambia la configuración (lienzo «gestorIA como odentIA», tablero 10).
 */
export async function newTestConversation(appDb: Db, person: Person, storeId: string) {
  return inStore(appDb, person, storeId, "configuracion", async (tx) => {
    const [row] = await tx
      .insert(conversation)
      .values({ storeId, channel: "prueba", createdBy: person.userId })
      .returning({ id: conversation.id })
    return { id: row!.id }
  })
}

const TOOL_WORDS: Record<string, string> = {
  buscar_productos: "Buscó en el catálogo",
  cotizar: "Calculó el total",
  armar_pedido: "Anotó el pedido",
  link_de_pago: "Pidió el link de pago",
  anotar_pago: "Anotó la captura",
  mostrar_foto: "Mandó la foto del producto",
  ver_envio: "Miró el envío al distrito",
  ver_pedidos: "Miró los pedidos",
  avisar_cuando_vuelva: "Quedó en avisar cuando vuelva",
  pasar_a_persona: "La pasó a una persona",
  leer_lo_que_sabe: "Leyó «Lo que sabe»",
  anotar_permiso: "Anotó si quiere promociones",
  anotar_baja: "Anotó la baja de promociones",
}

/** Por qué no ofreció nada aunque lo intentó (`bargainProblem`), en palabras de la tienda. */
const HELD_WORDS: Record<Withheld, string> = {
  sin_precio:
    "No ofreció nada: antes le tocaba decir el precio completo y lo que tiene el producto.",
  sin_duda: "No ofreció nada: la clienta no dudó ni pidió rebaja después de oír el precio.",
  mitad:
    "Quiso ceder más de la mitad de lo que hay sobre tu mínimo en su primera oferta, y no la dejó.",
}

const strings = (value: unknown) =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : []

/**
 * «Por qué respondió así», solo de lo que quedó anotado en su respuesta (lo que de verdad le
 * llegó): cómo habla, lo que leyó de «Lo que sabe», lo que ofreció de la lista de la tienda, lo que
 * la tienda no la dejó ofrecer, la pregunta que no supo y si el equipo no estaba. No adivina por
 * qué el modelo eligió algo.
 */
export function whyOf(detail: Record<string, unknown>): string[] {
  const why: string[] = []
  if (typeof detail.estilo === "string") why.push(`Habló ${detail.estilo}, como elegiste.`)
  const read = strings(detail.sabe)
  if (read.length) why.push(`Usó de «Lo que sabe»: ${read.map((q) => `«${q}»`).join(", ")}.`)
  const offered = strings(detail.ofrecio).filter((k): k is OfferKind => k in OFFER_NAMES)
  if (offered.length)
    why.push(
      `Ofreció de tu lista: ${offered.map((k) => OFFER_NAMES[k]).join(" y ")}, sin bajar de tu mínimo.`,
    )
  if (typeof detail.objecion === "string")
    why.push(`Ofreció porque la clienta dijo «${detail.objecion}», después de oír el precio.`)
  if (detail.primera === true)
    why.push("Era su primera oferta: cedió como mucho la mitad de lo que hay sobre tu mínimo.")
  if (typeof detail.sin_oferta === "string" && detail.sin_oferta in HELD_WORDS)
    why.push(HELD_WORDS[detail.sin_oferta as Withheld])
  const refused = strings(detail.no_dejo).filter((k): k is OfferKind => k in OFFER_NAMES)
  if (refused.length)
    why.push(
      `Intentó ofrecer ${refused.map((k) => OFFER_NAMES[k]).join(" y ")} y tu regla no lo dejó.`,
    )
  if (typeof detail.pregunta === "string")
    why.push(`No sabía «${detail.pregunta}»: no lo inventó y te lo pasó.`)
  if (typeof detail.fuera_de_horario === "string")
    why.push(`Tu equipo no estaba: dijo que le escriben ${detail.fuera_de_horario}.`)
  return why
}

/**
 * Lo que hizo Sofi para responder, en palabras del equipo (la marca «Agente» del tablero 8). Lo
 * que costó el modelo es una cifra de Reportes: va solo a quien los ve (`reportes.ver`).
 */
/** Las fotos de productos que Sofi mandó con su respuesta (`mostrar_foto`). */
function photosOf(detail: Record<string, unknown>): { productId: string; photoId: string }[] {
  if (!Array.isArray(detail.fotos)) return []
  return (detail.fotos as { producto_id?: unknown; foto_id?: unknown }[]).flatMap((f) =>
    typeof f.producto_id === "string" && typeof f.foto_id === "string"
      ? [{ productId: f.producto_id, photoId: f.foto_id }]
      : [],
  )
}

function basisOf(detail: Record<string, unknown>, seesCost: boolean) {
  const tools = Array.isArray(detail.tools)
    ? (detail.tools as { name: string; ok: boolean }[]).map(
        (t) => `${TOOL_WORDS[t.name] ?? t.name}${t.ok ? "" : " (no se pudo)"}`,
      )
    : []
  return {
    tools,
    stopped: Array.isArray(detail.frenado) ? (detail.frenado as string[][]).flat() : [],
    handoff: typeof detail.paso === "string" ? detail.paso : null,
    ...(seesCost ? { costMicros: typeof detail.costo === "number" ? detail.costo : null } : {}),
    why: whyOf(detail),
  }
}

/**
 * Una conversación como la ve quien tiene `role`. La de «Probar a Sofi» es de Configuración: solo
 * la abre quien la cambia, aunque atender (`ventas.atender`) abra las de verdad. Lo que costó el
 * modelo, solo con `reportes.ver`.
 */
async function viewIn(tx: Db, storeId: string, conversationId: string, role: StoreSeat) {
  if (!z.uuid().safeParse(conversationId).success)
    throw new StoreError(404, "NOT_FOUND", "Esa conversación ya no está")
  const [conv] = await tx
    .select()
    .from(conversation)
    .where(and(eq(conversation.id, conversationId), eq(conversation.storeId, storeId)))
  if (!conv) throw new StoreError(404, "NOT_FOUND", "Esa conversación ya no está")
  if (conv.channel === "prueba" && !can(role, "configuracion"))
    throw new StoreError(403, "FORBIDDEN", "Tu rol en esta tienda no permite hacerlo")
  const seesCost = can(role, "reportes.ver")
  const messages = await tx
    .select()
    .from(conversationMessage)
    .where(eq(conversationMessage.conversationId, conversationId))
    .orderBy(asc(conversationMessage.seq))
  const orders = await tx
    .select({
      id: saleOrder.id,
      number: saleOrder.number,
      state: saleOrder.state,
      paymentCollection: saleOrder.paymentCollection,
      totalCents: saleOrder.totalCents,
      test: saleOrder.test,
    })
    .from(saleOrder)
    .where(and(eq(saleOrder.storeId, storeId), eq(saleOrder.conversationId, conversationId)))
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
                  messages.filter((m) => m.author === "cliente").map((m) => m.id),
                ),
              ),
            )
        ).map((r) => r.messageId)
      : [],
  )
  const cost = messages.reduce(
    (sum, m) => sum + (typeof m.detail.costo === "number" ? m.detail.costo : 0),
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
    messages: messages.map((m) => ({
      id: m.id,
      author: m.author,
      text: m.text,
      createdAt: m.createdAt,
      delivery: m.delivery,
      needsTemplate: m.needsTemplate,
      followUp: m.followUp,
      byArgos: agentName(m.actorUserId) === "Argos",
      ...(m.author === "cliente" ? { hasPhoto: withPhoto.has(m.id) } : {}),
      ...(m.author === "sofi"
        ? { basis: basisOf(m.detail, seesCost), photos: photosOf(m.detail) }
        : {}),
    })),
    orders: orders.map((o) => ({
      ...o,
      number: pad(o.number),
      balance: balances.get(o.id) ?? unpaidBalance(o.totalCents),
    })),
    consentNotes: consents.map((c) => ({
      id: c.id,
      state: c.state,
      createdAt: c.createdAt.toISOString(),
      messageId: c.messageId,
    })),
  }
}

export async function conversationView(
  appDb: Db,
  person: Person,
  storeId: string,
  conversationId: string,
) {
  return inStore(appDb, person, storeId, "ventas.atender", (tx, role) =>
    viewIn(tx, storeId, conversationId, role),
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
  if (!input.text && !photo) throw new StoreError(400, "VALIDATION_ERROR", "Escribe el mensaje")
  const messageId = await inStore(sofi.appDb, person, storeId, "configuracion", async (tx) => {
    if (!z.uuid().safeParse(conversationId).success)
      throw new StoreError(404, "NOT_FOUND", "Esa conversación ya no está")
    const [conv] = await tx
      .select({ channel: conversation.channel })
      .from(conversation)
      .where(and(eq(conversation.id, conversationId), eq(conversation.storeId, storeId)))
      .for("update")
    if (!conv) throw new StoreError(404, "NOT_FOUND", "Esa conversación ya no está")
    if (conv.channel !== "prueba")
      throw new StoreError(409, "NOT_A_TEST", "Solo se escribe como cliente en una prueba")
    const [saved] = await tx
      .insert(conversationMessage)
      .values({
        storeId,
        conversationId,
        author: "cliente",
        text: input.text || PHOTO_ONLY_TEXT,
        actorUserId: person.userId,
      })
      .returning({ id: conversationMessage.id })
    await tx
      .update(conversation)
      .set({ lastCustomerAt: sql`now()`, updatedAt: sql`now()` })
      .where(eq(conversation.id, conversationId))
    return saved!.id
  })
  // La foto la guarda el sistema, como la que llega por WhatsApp (la aplicación solo la lee).
  if (photo && type)
    await sofi.lockDb
      .insert(conversationPhoto)
      .values({ storeId, messageId, contentType: type, data: Buffer.from(photo) })
  const result = await answer(sofi, storeId, conversationId)
  return {
    conversation: await conversationView(sofi.appDb, person, storeId, conversationId),
    result,
  }
}

/** La foto que mandó la clienta con un mensaje (la de una prueba, solo quien prueba a Sofi). */
export async function customerPhoto(
  appDb: Db,
  person: Person,
  storeId: string,
  conversationId: string,
  messageId: string,
) {
  if (!z.uuid().safeParse(conversationId).success || !z.uuid().safeParse(messageId).success)
    throw new StoreError(404, "NOT_FOUND", "Esa foto ya no está")
  return inStore(appDb, person, storeId, "ventas.atender", async (tx, role) => {
    const [row] = await tx
      .select({
        channel: conversation.channel,
        contentType: conversationPhoto.contentType,
        data: conversationPhoto.data,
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
    if (!row) throw new StoreError(404, "NOT_FOUND", "Esa foto ya no está")
    if (row.channel === "prueba" && !can(role, "configuracion"))
      throw new StoreError(403, "FORBIDDEN", "Tu rol en esta tienda no permite hacerlo")
    return { contentType: row.contentType, data: row.data }
  })
}

/** «Devolver a Sofi»: la conversación que esperaba a una persona vuelve a ella. */
export async function returnToSofi(
  appDb: Db,
  person: Person,
  storeId: string,
  conversationId: string,
) {
  return inStore(appDb, person, storeId, "ventas.atender", async (tx, role) => {
    const view = await viewIn(tx, storeId, conversationId, role)
    await tx
      .update(conversation)
      .set({ handler: "sofi", waitingReason: null, updatedAt: new Date() })
      .where(eq(conversation.id, conversationId))
    return { ...view, handler: "sofi" as const, waitingReason: null }
  })
}
