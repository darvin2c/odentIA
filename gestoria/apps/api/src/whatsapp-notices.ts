import {
  type Db,
  saleOrder,
  store,
  storeWhatsappNotice,
  WHATSAPP_ORDER_NOTICES,
  type WhatsappOrderNotice,
} from "@gestoria/db"
import type {
  ChannelAdapterDeps,
  OutboundMessage,
  ProviderTemplate,
  TemplateRequest,
} from "@shared/channels"
import { whatsappCloudApiAdapter } from "@shared/channels"
import { and, eq } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { balanceIn } from "./balance.js"
import { formatMoney } from "./money.js"
import { storefrontOrderUrl } from "./storefront-payment.js"
import { inStore, StoreError } from "./stores.js"

/**
 * Los avisos del pedido con botón (lienzo «WhatsApp: lo que nos falta», tablero 06, decisión 13).
 *
 * - Cuatro avisos, con el mismo texto sugerido para todas las tiendas, sin palabras de un país. Se
 *   crean en la cuenta de WhatsApp de cada tienda al conectar y WhatsApp los revisa.
 * - Salen solo pasadas las 24 horas del último mensaje de la clienta (dentro de ese plazo Sofi y el
 *   equipo escriben normal). El botón abre siempre la página del pedido de la tienda.
 * - La tienda puede ajustar las palabras (va a revisión con otro nombre; mientras, sale el
 *   sugerido) o apagar un aviso. El botón, los datos del pedido y la moneda no se cambian.
 * - gestorIA no muestra lo que Meta cobra por los mensajes.
 */

/** Las palabras que pone gestorIA en cada pedido, en el orden de las variables del mensaje. */
export const NOTICE_FIELDS = ["nombre", "pedido", "tienda", "monto"] as const
type Field = (typeof NOTICE_FIELDS)[number]

export interface NoticeSpec {
  label: string
  /** Cuándo sale, en palabras de la pantalla. */
  when: string
  /** El texto sugerido, con `{nombre}`, `{pedido}`, `{tienda}` y `{monto}`. */
  body: string
  /** El botón que abre la página del pedido; nulo si el aviso no lleva botón. */
  button: string | null
  /** El nombre del mensaje aprobado sugerido en la cuenta de la tienda. */
  name: string
}

/**
 * Los textos sugeridos (decisión 13). WhatsApp no aprueba un mensaje que empieza o termina con un
 * dato variable: por eso todos empiezan con «Hola,» y terminan con una frase fija.
 */
export const NOTICE_SPECS: Record<WhatsappOrderNotice, NoticeSpec> = {
  confirmed: {
    label: "Pedido confirmado",
    when: "Cuando el pedido queda confirmado.",
    body: "Hola, {nombre}. Tu pedido {pedido} en {tienda} quedó confirmado. Aquí ves cómo va.",
    button: "Ver mi pedido",
    name: "gestoria_pedido_confirmado",
  },
  payment: {
    label: "Recordar pago",
    when: "Si el pedido sigue sin pagar.",
    body: "Hola, {nombre}. Tu pedido {pedido} en {tienda} está esperando tu pago de {monto}. Puedes pagarlo aquí.",
    button: "Pagar mi pedido",
    name: "gestoria_recordar_pago",
  },
  shipped: {
    label: "Salió el envío",
    when: "Cuando el pedido sale a reparto o a la agencia.",
    body: "Hola, {nombre}. Tu pedido {pedido} de {tienda} salió hoy. Aquí sigues tu envío.",
    button: "Seguir mi envío",
    name: "gestoria_salio_envio",
  },
  delivered: {
    label: "Pedido entregado",
    when: "Cuando el pedido se entrega.",
    body: "Hola, {nombre}. Tu pedido {pedido} de {tienda} fue entregado. Gracias por tu compra.",
    button: null,
    name: "gestoria_pedido_entregado",
  },
}

/** El aviso del pedido de WhatsApp que corresponde a un aviso de gestorIA (`noticeText`), o nulo. */
export function noticeFor(kind: string): WhatsappOrderNotice | null {
  switch (kind) {
    case "summary":
    case "payment_confirmed":
      return "confirmed"
    case "link":
    case "reminder":
    case "rest":
      return "payment"
    case "on_the_way":
      return "shipped"
    case "delivered":
      return "delivered"
    default:
      return null
  }
}

/** El idioma de los mensajes aprobados: español, sin país (lo de un país lo pone la tienda). */
export const NOTICE_LANGUAGE = "es"

/** El nombre del mensaje aprobado de un texto de la tienda: el sugerido con su versión. */
export const customName = (notice: WhatsappOrderNotice, version: number) =>
  `${NOTICE_SPECS[notice].name}_t${version}`

const PLACEHOLDER = /\{(nombre|pedido|tienda|monto)\}/g

/** Las variables que usa un texto, en el orden en que aparecen, sin repetir. */
function fieldsIn(body: string): Field[] {
  const seen: Field[] = []
  for (const match of body.matchAll(PLACEHOLDER)) {
    const field = match[1] as Field
    if (!seen.includes(field)) seen.push(field)
  }
  return seen
}

/** El cuerpo para WhatsApp (`{{1}}`, `{{2}}`…) y qué dato va en cada número. */
export function templateBody(body: string): { text: string; fields: Field[] } {
  const fields = fieldsIn(body)
  const text = body.replace(PLACEHOLDER, (_, field: Field) => `{{${fields.indexOf(field) + 1}}}`)
  return { text, fields }
}

/** Cómo se llama cada dato en el cajón de mensajes aprobados de la Bandeja. */
export type TemplateFieldKey = "name" | "order" | "store" | "amount"
const FIELD_INFO: Record<Field, { key: TemplateFieldKey; label: string }> = {
  nombre: { key: "name", label: "Nombre de la clienta" },
  pedido: { key: "order", label: "Número de pedido" },
  tienda: { key: "store", label: "Tu tienda" },
  monto: { key: "amount", label: "Monto" },
}

/**
 * Qué es cada {{n}} de un mensaje aprobado y cómo se llama en pantalla. Los avisos propios (el
 * sugerido o el texto de la tienda con sufijo `_t<versión>`) se resuelven con el orden de sus datos;
 * los ajenos quedan como «Dato n» sin clave: no se adivina qué son.
 */
export function describeTemplate(
  row: { name: string; variables: number },
  custom: { notice: WhatsappOrderNotice; version: number; customBody: string | null }[],
): { title: string; fields: { key: TemplateFieldKey | null; label: string }[] } {
  let order: Field[] | null = null
  let title: string | null = null
  for (const notice of WHATSAPP_ORDER_NOTICES) {
    const spec = NOTICE_SPECS[notice]
    if (row.name === spec.name) {
      title = spec.label
      order = templateBody(spec.body).fields
    } else if (row.name.startsWith(`${spec.name}_t`)) {
      const mine = custom.find(
        (c) => c.notice === notice && customName(notice, c.version) === row.name,
      )
      if (!mine) continue
      title = `${spec.label} (texto de la tienda)`
      order = templateBody(mine.customBody ?? spec.body).fields
    }
  }
  if (order && order.length !== row.variables) order = null
  const fields = Array.from({ length: row.variables }, (_, i) => {
    const field = order?.[i]
    return field ? FIELD_INFO[field] : { key: null, label: `Dato ${i + 1}` }
  })
  const plain = row.name.replace(/_+/g, " ").trim()
  return { title: title ?? plain.charAt(0).toUpperCase() + plain.slice(1), fields }
}

/** Lo que no deja pasar el texto de una tienda antes de mandarlo a revisión; nulo si está bien. */
export function customBodyProblem(notice: WhatsappOrderNotice, body: string): string | null {
  const text = body.trim()
  if (text.length < 10) return "Escribe el aviso: es muy corto."
  if (text.length > 600) return "Es muy largo: WhatsApp prefiere avisos cortos."
  if (/\{(?!(nombre|pedido|tienda|monto)\})[^}]*\}/.test(text))
    return "Usa solo {nombre}, {pedido}, {tienda} y {monto}."
  if (!text.includes("{pedido}")) return "Deja {pedido}: así la clienta sabe de qué pedido es."
  if (text.includes("{monto}") && notice !== "payment") return "{monto} va solo en «Recordar pago»."
  if (/https?:\/\/|www\./i.test(text)) return "Sin enlaces: el botón ya abre la página del pedido."
  if (/^\s*\{/.test(text) || /\}\s*$/.test(text))
    return "WhatsApp no deja empezar ni terminar con un dato: agrega una palabra antes o después."
  return null
}

/** El ejemplo que pide WhatsApp para revisar cada dato. */
const EXAMPLES: Record<Field, string> = {
  nombre: "Carla",
  pedido: "CR-0143",
  tienda: "Tu tienda",
  monto: "197.00",
}

/** Lo que se le pide a WhatsApp para revisar un aviso de la tienda. */
export function noticeRequest(
  notice: WhatsappOrderNotice,
  name: string,
  body: string,
  orderBase: string | null,
): TemplateRequest {
  const spec = NOTICE_SPECS[notice]
  const { text, fields } = templateBody(body)
  return {
    name,
    language: NOTICE_LANGUAGE,
    category: "utility",
    body: text,
    examples: fields.map((field) => EXAMPLES[field]),
    buttons: [],
    ...(spec.button && orderBase
      ? {
          link: {
            title: spec.button,
            url: `${orderBase}{{1}}`,
            example: `${orderBase}AbCdEfGhIjKlMnOpQrStUv`,
          },
        }
      : {}),
  }
}

/** La dirección de la página de los pedidos de la tienda, sin la clave del pedido; nula sin web. */
export function orderBaseOf(linkName: string | null): string | null {
  return linkName ? `https://${linkName}.gestoria24.com/order/` : null
}

/* ------------------------------------------------------------ lo que ve la tienda */

export type NoticeState = "approved" | "pending" | "rejected" | "missing" | "off"

export interface NoticeRow {
  notice: WhatsappOrderNotice
  label: string
  when: string
  button: string | null
  /** El texto sugerido y, si la tienda lo ajustó, el suyo. */
  suggested: string
  custom: string | null
  /** Cómo está lo que sale hoy: el texto de la tienda si está aprobado, si no el sugerido. */
  state: NoticeState
  /** Si la tienda ajustó el texto: cómo lo tiene WhatsApp. */
  customState: Exclude<NoticeState, "off"> | null
  reason: string | null
  enabled: boolean
}

function stateOf(template: ProviderTemplate | undefined): Exclude<NoticeState, "off"> {
  if (!template) return "missing"
  if (template.status === "aprobada") return "approved"
  if (template.status === "en_revision") return "pending"
  return "rejected"
}

/** Los cuatro avisos de la tienda con su estado en WhatsApp (sin conectar, sin estado). */
export function noticeRows(
  saved: (typeof storeWhatsappNotice.$inferSelect)[],
  templates: ProviderTemplate[] | null,
): NoticeRow[] {
  return WHATSAPP_ORDER_NOTICES.map((notice) => {
    const spec = NOTICE_SPECS[notice]
    const mine = saved.find((row) => row.notice === notice)
    const find = (name: string) =>
      templates?.find((t) => t.name === name && t.language === NOTICE_LANGUAGE)
    const suggested = find(spec.name)
    const custom = mine?.customBody ? find(customName(notice, mine.version)) : undefined
    const customState = mine?.customBody ? (templates ? stateOf(custom) : null) : null
    const enabled = mine?.enabled ?? true
    const live =
      customState === "approved" ? "approved" : templates ? stateOf(suggested) : "missing"
    return {
      notice,
      label: spec.label,
      when: spec.when,
      button: spec.button,
      suggested: spec.body,
      custom: mine?.customBody ?? null,
      state: enabled ? live : "off",
      customState,
      reason: (customState === "rejected" ? custom?.reason : null) ?? suggested?.reason ?? null,
      enabled,
    }
  })
}

/* ------------------------------------------------------------ crear en WhatsApp */

/**
 * Crea en la cuenta de la tienda los avisos sugeridos que todavía no están y, si la tienda ajustó
 * alguno, el suyo. No lanza: lo que Meta no aceptó queda «sin crear» y la pantalla lo dice.
 */
export async function ensureNoticeTemplates(
  config: Record<string, unknown>,
  saved: (typeof storeWhatsappNotice.$inferSelect)[],
  linkName: string | null,
  deps: ChannelAdapterDeps,
): Promise<{ created: string[]; failed: string[] }> {
  const done = { created: [] as string[], failed: [] as string[] }
  const existing = await whatsappCloudApiAdapter.listTemplates?.(config, deps).catch(() => null)
  if (!existing) return done
  const base = orderBaseOf(linkName)
  for (const notice of WHATSAPP_ORDER_NOTICES) {
    const spec = NOTICE_SPECS[notice]
    const mine = saved.find((row) => row.notice === notice)
    const wanted = [{ name: spec.name, body: spec.body }]
    if (mine?.customBody)
      wanted.push({ name: customName(notice, mine.version), body: mine.customBody })
    for (const want of wanted) {
      if (existing.some((t) => t.name === want.name && t.language === NOTICE_LANGUAGE)) continue
      // Un aviso con botón necesita la página de la tienda (su link de Tu marca).
      if (spec.button && !base) {
        done.failed.push(want.name)
        continue
      }
      try {
        await whatsappCloudApiAdapter.requestTemplate?.(
          config,
          noticeRequest(notice, want.name, want.body, base),
          deps,
        )
        done.created.push(want.name)
      } catch (error) {
        console.warn(
          "gestoria-api: WhatsApp no aceptó crear un aviso del pedido",
          want.name,
          error instanceof Error ? error.message : error,
        )
        done.failed.push(want.name)
      }
    }
  }
  return done
}

/* ------------------------------------------------------------ enviar un aviso */

/**
 * El aviso aprobado listo para enviar de un pedido: el texto de la tienda si WhatsApp lo aprobó,
 * si no el sugerido. Nulo si la tienda lo apagó o ninguno está aprobado todavía (`reason`).
 */
export async function noticeMessage(
  ownerDb: Db,
  storeId: string,
  orderId: string,
  notice: WhatsappOrderNotice,
  templates: ProviderTemplate[],
  secretsKey: Buffer,
): Promise<
  | { kind: Extract<OutboundMessage["kind"], { type: "template" }>; text: string }
  | { kind: null; reason: "off" | "not_approved" | "no_order" }
> {
  const [mine] = await ownerDb
    .select()
    .from(storeWhatsappNotice)
    .where(and(eq(storeWhatsappNotice.storeId, storeId), eq(storeWhatsappNotice.notice, notice)))
  if (mine && !mine.enabled) return { kind: null, reason: "off" }
  const spec = NOTICE_SPECS[notice]
  const approved = (name: string) =>
    templates.find(
      (t) => t.name === name && t.language === NOTICE_LANGUAGE && t.status === "aprobada",
    )
  const custom = mine?.customBody ? approved(customName(notice, mine.version)) : undefined
  const template = custom ?? approved(spec.name)
  if (!template) return { kind: null, reason: "not_approved" }
  const body = custom && mine?.customBody ? mine.customBody : spec.body
  const [order] = await ownerDb
    .select({
      id: saleOrder.id,
      code: saleOrder.code,
      customerName: saleOrder.customerName,
      totalCents: saleOrder.totalCents,
      storeName: store.name,
      currency: store.currency,
    })
    .from(saleOrder)
    .innerJoin(store, eq(store.id, saleOrder.storeId))
    .where(and(eq(saleOrder.storeId, storeId), eq(saleOrder.id, orderId)))
  if (!order) return { kind: null, reason: "no_order" }
  const due = notice === "payment" ? (await balanceIn(ownerDb, order)).dueCents : 0
  const values: Record<Field, string> = {
    nombre: order.customerName.trim().split(/\s+/)[0] || "Hola",
    pedido: order.code,
    tienda: order.storeName,
    monto: formatMoney(due, order.currency),
  }
  const { fields } = templateBody(body)
  let link: string | undefined
  if (spec.button && template.link) {
    const url = await ownerDb.transaction((tx) =>
      storefrontOrderUrl(tx as unknown as Db, storeId, orderId, secretsKey),
    )
    link = url.slice(url.lastIndexOf("/") + 1)
  }
  return {
    kind: {
      type: "template",
      name: template.name,
      language: template.language,
      params: fields.map((field) => values[field]),
      ...(link ? { link } : {}),
    },
    text: body.replace(PLACEHOLDER, (_, field: Field) => values[field]),
  }
}

/* ------------------------------------------------------------ antes de enviar */

/** Lo que se le dice de un pedido anulado: que se anuló, la devolución y su comprobante. */
const AFTER_CANCEL = new Set(["cancelled", "refunded", "invoice"])
/** Los avisos que piden pagar: no salen si el pedido ya no debe nada. */
const ASKS_PAYMENT = new Set(["link", "reminder", "rest", "balance_request"])

/**
 * Si un aviso del pedido todavía vale con el pedido de ahora (su estado y lo que falta pagar): un
 * aviso escrito hace horas puede haber quedado atrás (ya pagó, ya se entregó, se anuló). Devuelve
 * por qué ya no sale, en palabras de la tienda, o nulo si sigue valiendo.
 */
export async function staleNoticeReason(
  ownerDb: Db,
  storeId: string,
  orderId: string,
  kind: string,
): Promise<string | null> {
  const [order] = await ownerDb
    .select({ id: saleOrder.id, state: saleOrder.state, totalCents: saleOrder.totalCents })
    .from(saleOrder)
    .where(and(eq(saleOrder.storeId, storeId), eq(saleOrder.id, orderId)))
  if (!order) return "el pedido ya no está"
  if (order.state === "cancelled" && !AFTER_CANCEL.has(kind)) return "el pedido se anuló"
  if (ASKS_PAYMENT.has(kind) && (await balanceIn(ownerDb, order)).dueCents <= 0)
    return "el pedido ya está pagado"
  if (kind === "on_the_way" && order.state !== "on_the_way")
    return order.state === "delivered"
      ? "el pedido ya se entregó"
      : "el pedido ya no está en camino"
  if (kind === "delivered" && order.state !== "delivered") return "el pedido no figura entregado"
  return null
}

/* ------------------------------------------------------------ ajustar y apagar */

export const noticeInput = z.object({
  notice: z.enum(WHATSAPP_ORDER_NOTICES),
  /** Apagar o encender el aviso. */
  enabled: z.boolean().optional(),
  /** Las palabras nuevas; nulo: volver al sugerido. */
  body: z.string().trim().max(600).nullable().optional(),
})

/** Guarda lo que la tienda cambió de un aviso. Mandarlo a revisión lo hace quien llama. */
export async function saveNotice(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof noticeInput>,
) {
  if (typeof input.body === "string") {
    const problem = customBodyProblem(input.notice, input.body)
    if (problem) throw new StoreError(400, "NOTICE_TEXT", problem, { body: problem })
  }
  return inStore(appDb, person, storeId, "settings", async (tx) => {
    const [before] = await tx
      .select()
      .from(storeWhatsappNotice)
      .where(
        and(eq(storeWhatsappNotice.storeId, storeId), eq(storeWhatsappNotice.notice, input.notice)),
      )
    const changesBody =
      input.body !== undefined && (input.body ?? null) !== (before?.customBody ?? null)
    const row = {
      enabled: input.enabled ?? before?.enabled ?? true,
      customBody: input.body === undefined ? (before?.customBody ?? null) : input.body,
      version: (before?.version ?? 0) + (changesBody && input.body ? 1 : 0),
      updatedBy: person.userId,
      updatedAt: new Date(),
    }
    const [saved] = await tx
      .insert(storeWhatsappNotice)
      .values({ storeId, notice: input.notice, ...row })
      .onConflictDoUpdate({
        target: [storeWhatsappNotice.storeId, storeWhatsappNotice.notice],
        set: row,
      })
      .returning()
    return { saved: saved!, toReview: changesBody && Boolean(input.body) }
  })
}
