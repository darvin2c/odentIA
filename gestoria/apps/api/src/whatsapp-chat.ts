import {
  type Db,
  product,
  productVariant,
  type StorefrontCartLine,
  storefrontCart,
} from "@gestoria/db"
import type { WhatsAppInteractive, WhatsAppOrder } from "@shared/channels"
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm"
import { z } from "zod"
import { cartOrdersIn, createConversationCartIn } from "./storefront-cart.js"

/**
 * Lo que solo existe en WhatsApp (lienzo «WhatsApp: lo que nos falta», tableros 04 y 05): el
 * carrusel de Sofi con «Lo quiero», las listas, «Ver mi pedido», pedir la ubicación y el carrito
 * que manda la clienta desde el catálogo de la tienda. En Instagram, Messenger y la web nada de
 * esto existe: Sofi sigue con fotos, texto y el enlace (decisión 17).
 *
 * Lo que sale se guarda en el mensaje como datos (`detail.whatsapp`), nunca como texto que lea el
 * modelo: la Bandeja lo dibuja como lo que es y el envío lo arma con lo de la tienda.
 */

/** Como mucho 6 tarjetas: con 10 la clienta se cansa de deslizar (decisión 8). */
export const CAROUSEL_CARDS = 6

/** Lo que Sofi o el equipo mandan además del texto, guardado en `detail.whatsapp`. */
export const whatsappExtra = z.discriminatedUnion("type", [
  /** El carrusel o, con un solo producto, la foto con «Lo quiero» y «Ver otros». */
  z.object({
    type: z.literal("products"),
    cards: z
      .array(
        z.object({
          productId: z.uuid(),
          name: z.string().max(120),
          priceCents: z.number().int().nonnegative(),
          listCents: z.number().int().nonnegative().nullable(),
          /** Las variantes tienen precios distintos: la tarjeta dice «Desde». */
          from: z.boolean().optional(),
          photoId: z.uuid(),
        }),
      )
      .min(1)
      .max(CAROUSEL_CARDS),
    currency: z.string().length(3),
  }),
  /** Una lista (o hasta 3 botones si son cortos) para elegir talla, color o zona. */
  z.object({
    type: z.literal("choices"),
    button: z.string().max(20),
    options: z
      .array(
        z.object({
          id: z.string().max(100),
          title: z.string().max(24),
          note: z.string().max(72).optional(),
        }),
      )
      .min(1)
      .max(10),
  }),
  /** «Enviar ubicación». */
  z.object({ type: z.literal("location_request") }),
])
export type WhatsAppExtra = z.infer<typeof whatsappExtra>

/** Lo que el mensaje lleva para WhatsApp, si es válido. */
export function extraOf(detail: Record<string, unknown>): WhatsAppExtra | null {
  const parsed = whatsappExtra.safeParse(detail.whatsapp)
  return parsed.success ? parsed.data : null
}

const money = (cents: number, currency: string) =>
  new Intl.NumberFormat("es", {
    style: "currency",
    currency,
    currencyDisplay: "narrowSymbol",
  }).format(cents / 100)

/** Hasta 3 botones de respuesta bajo el texto: van con el envío de texto de siempre. */
export interface ReplyButtons {
  type: "buttons"
  body: string
  replies: { id: string; title: string }[]
}

/**
 * El mensaje interactivo de lo que lleva el mensaje; nulo si va como texto. Una tarjeta sin foto
 * no sale (decisión 10): si quedan menos de 2, sale la foto sola con botones.
 */
export async function interactiveOf(
  text: string,
  extra: WhatsAppExtra,
  photoUrl: (photoId: string) => Promise<string | null>,
): Promise<WhatsAppInteractive | ReplyButtons | null> {
  if (extra.type === "location_request") return { type: "location_request", body: text }
  if (extra.type === "choices") {
    const short =
      extra.options.length <= 3 && extra.options.every((o) => o.title.length <= 20 && !o.note)
    if (short)
      return {
        type: "buttons",
        body: text,
        replies: extra.options.map((o) => ({ id: `choice:${o.id}`, title: o.title })),
      }
    return {
      type: "list",
      body: text,
      button: extra.button,
      rows: extra.options.map((o) => ({
        id: `choice:${o.id}`,
        title: o.title,
        ...(o.note ? { description: o.note } : {}),
      })),
    }
  }
  const cards: { imageUrl: string; body: string; reply: { id: string; title: string } }[] = []
  for (const card of extra.cards) {
    const url = await photoUrl(card.photoId)
    if (!url) continue
    const price = money(card.priceCents, extra.currency)
    const before =
      card.listCents && card.listCents > card.priceCents
        ? `${money(card.listCents, extra.currency)} → `
        : ""
    cards.push({
      imageUrl: url,
      body: `${card.name}\n${card.from ? "Desde " : ""}${before}${price}`,
      reply: { id: `want:${card.productId}`, title: "Lo quiero" },
    })
  }
  if (cards.length >= 2) return { type: "carousel", body: text, cards }
  const [one] = cards
  if (!one) return null
  return {
    type: "photo_buttons",
    imageUrl: one.imageUrl,
    body: `${text}\n\n${one.body}`.slice(0, 1024),
    replies: [one.reply, { id: `more:${one.reply.id.slice(5)}`, title: "Ver otros" }],
  }
}

/**
 * La página del pedido de la tienda dentro del texto (`https://<tienda>.gestoria24.com/order/…`):
 * por WhatsApp sale como el botón «Ver mi pedido», sin la dirección larga a la vista.
 */
const ORDER_URL = /https:\/\/[a-z0-9-]{1,63}\.gestoria24\.com\/order\/[A-Za-z0-9_-]{22}/

export function orderButtonOf(text: string): { body: string; url: string } | null {
  const match = ORDER_URL.exec(text)
  if (!match) return null
  const body = text
    .replace(match[0], "")
    .replace(/\s+([.,;:!?])/g, "$1")
    .replace(/(aquí|aqui)\s*:\s*$/i, "$1.")
    .replace(/[ \t]{2,}/g, " ")
    .trim()
  return { body: body || "Tu pedido", url: match[0] }
}

/** Lo que tocó la clienta: «Lo quiero» o «Ver otros» de una tarjeta, o una opción de una lista. */
export function wantedOf(
  replyId: string | undefined,
): { kind: "want" | "more"; productId: string } | { kind: "choice"; id: string } | null {
  if (!replyId) return null
  const [kind, rest] = [
    replyId.slice(0, replyId.indexOf(":")),
    replyId.slice(replyId.indexOf(":") + 1),
  ]
  if ((kind === "want" || kind === "more") && z.uuid().safeParse(rest).success)
    return { kind, productId: rest }
  if (kind === "choice" && rest) return { kind: "choice", id: rest.slice(0, 100) }
  return null
}

/** El nombre del producto de una tarjeta, solo si es de la tienda. */
export async function productNameIn(tx: Db, storeId: string, productId: string) {
  const [row] = await tx
    .select({ name: product.name })
    .from(product)
    .where(and(eq(product.storeId, storeId), eq(product.id, productId)))
  return row?.name ?? null
}

/** Un enlace de mapa que la tienda y Sofi ya saben leer (`pointInText`, `pointFromLink`). */
export const mapsLink = (latitude: number, longitude: number) =>
  `https://www.google.com/maps?q=${latitude.toFixed(6)},${longitude.toFixed(6)}`

/* ------------------------------------------------------------------ el carrito */

export interface WhatsAppCartLine {
  retailerId: string
  quantity: number
  /** Lo que vio en el catálogo de WhatsApp: vale el precio de la tienda de hoy. */
  seenCents: number | null
  variantId: string | null
  name: string | null
  /** No queda stock para lo que pidió. */
  soldOut: boolean
}

/**
 * El carrito que llegó desde el catálogo de WhatsApp, leído con lo de la tienda: cada producto por
 * su código (`sku`), con el precio de hoy. Lo que no se reconoce queda sin variante: Sofi pregunta
 * qué quiso llevar (nada se anota a ciegas).
 */
export async function readWhatsAppCart(
  tx: Db,
  storeId: string,
  order: WhatsAppOrder,
): Promise<WhatsAppCartLine[]> {
  const codes = [...new Set(order.items.map((item) => item.retailerId))]
  const rows = codes.length
    ? await tx
        .select({
          id: productVariant.id,
          sku: productVariant.sku,
          stock: productVariant.stock,
          values: productVariant.optionValues,
          name: product.name,
        })
        .from(productVariant)
        .innerJoin(product, eq(product.id, productVariant.productId))
        .where(
          and(
            eq(productVariant.storeId, storeId),
            inArray(productVariant.sku, codes),
            isNull(productVariant.removedAt),
            sql`${product.status} is distinct from 'discontinued'`,
          ),
        )
    : []
  const asked = new Map<string, number>()
  for (const item of order.items)
    asked.set(item.retailerId, (asked.get(item.retailerId) ?? 0) + item.quantity)
  return order.items.map((item) => {
    const row = rows.find((r) => r.sku === item.retailerId)
    return {
      retailerId: item.retailerId,
      quantity: item.quantity,
      seenCents: item.itemPrice === null ? null : Math.round(item.itemPrice * 100),
      variantId: row?.id ?? null,
      name: row ? `${row.name}${row.values.length ? ` ${row.values.join(" ")}` : ""}` : null,
      soldOut: row ? row.stock < (asked.get(item.retailerId) ?? item.quantity) : false,
    }
  })
}

/**
 * Pasa a nuestro carrito (el mismo de la vitrina, atado a esta conversación) lo que se reconoció
 * y tiene stock. Vale el último carrito que mandó: reemplaza las líneas (decisión 6). No separa
 * stock: se separa al pedir (decisión 11). Lo hace el sistema.
 */
export async function cartFromWhatsAppIn(
  tx: Db,
  storeId: string,
  conversationId: string,
  lines: WhatsAppCartLine[],
): Promise<StorefrontCartLine[]> {
  const kept: StorefrontCartLine[] = []
  for (const line of lines) {
    if (!line.variantId || line.soldOut) continue
    const same = kept.find((k) => k.variantId === line.variantId)
    if (same) same.quantity += line.quantity
    else kept.push({ variantId: line.variantId, quantity: line.quantity })
  }
  if (kept.length === 0) return []
  await putLinesIn(tx, storeId, conversationId, kept.slice(0, 10), "replace")
  return kept.slice(0, 10)
}

/**
 * Pone líneas en el carrito de la conversación: lo abre si no hay uno abierto. Con «add» suma a lo
 * que ya tenía (otra tarjeta que tocó); con «replace» lo cambia entero (un carrito de WhatsApp).
 */
export async function putLinesIn(
  tx: Db,
  storeId: string,
  conversationId: string,
  lines: StorefrontCartLine[],
  mode: "add" | "replace",
  retry = true,
): Promise<StorefrontCartLine[]> {
  const [last] = await tx
    .select()
    .from(storefrontCart)
    .where(
      and(eq(storefrontCart.storeId, storeId), eq(storefrontCart.conversationId, conversationId)),
    )
    .orderBy(desc(storefrontCart.updatedAt))
    .limit(1)
  let cart: typeof last | undefined = last
  if (cart) {
    const { pending, consumed } = await cartOrdersIn(tx, storeId, cart)
    // Lo que ya se pidió no se toca: lo nuevo es otro carrito.
    if (pending || consumed) cart = undefined
  }
  if (!cart) {
    const created = await createConversationCartIn(tx, storeId, conversationId)
    const [fresh] = await tx.select().from(storefrontCart).where(eq(storefrontCart.id, created.id))
    cart = fresh!
  }
  const next =
    mode === "replace"
      ? lines
      : lines.reduce(
          (all, line) => {
            const same = all.find((l) => l.variantId === line.variantId)
            if (same) same.quantity = Math.min(99, same.quantity + line.quantity)
            else all.push({ ...line })
            return all
          },
          cart.lines.map((l) => ({ ...l })),
        )
  const [saved] = await tx
    .update(storefrontCart)
    .set({ lines: next.slice(0, 10), version: cart.version + 1, updatedAt: sql`now()` })
    .where(and(eq(storefrontCart.id, cart.id), eq(storefrontCart.version, cart.version)))
    .returning({ id: storefrontCart.id })
  // La vitrina lo cambió a la vez: se vuelve a leer una vez, nunca se pisa lo suyo en silencio.
  if (!saved) {
    if (!retry) throw new Error("El carrito cambió mientras se actualizaba")
    return putLinesIn(tx, storeId, conversationId, lines, mode, false)
  }
  return next.slice(0, 10)
}

/* ------------------------------------------------------------------ lo que ve la Bandeja */

/**
 * Lo que la Bandeja dibuja de un mensaje de WhatsApp como lo que es (tablero 05): el carrusel en
 * miniaturas, la lista, el botón del pedido, «Enviar ubicación», lo que tocó la clienta, su
 * ubicación con el mapa y el carrito que mandó. Nulo si es un mensaje de texto común.
 */
export function whatsappViewOf(author: string, text: string, detail: Record<string, unknown>) {
  if (author === "customer") {
    const location = detail.location as { latitude?: unknown; longitude?: unknown } | undefined
    if (location && typeof location.latitude === "number" && typeof location.longitude === "number")
      return { kind: "location" as const, mapUrl: mapsLink(location.latitude, location.longitude) }
    if (Array.isArray(detail.whatsappCart)) {
      const lines = (detail.whatsappCart as WhatsAppCartLine[]).map((line) => ({
        name: line.name,
        code: line.retailerId,
        /** Para «Anotar este carrito»: la variante que se reconoció al llegar, si alguna. */
        variantId: line.variantId,
        quantity: line.quantity,
        soldOut: line.soldOut,
      }))
      const kept = Array.isArray(detail.cart) ? (detail.cart as unknown[]).length : 0
      return { kind: "cart" as const, lines, kept }
    }
    if (typeof detail.tapped === "string") {
      // «Lo quiero: Botín Lima»: el producto de la tarjeta que tocó.
      const product =
        typeof detail.wantedProductId === "string" && text.includes(": ")
          ? text.slice(text.indexOf(": ") + 2)
          : null
      return { kind: "tapped" as const, title: detail.tapped, product }
    }
    return null
  }
  const extra = extraOf(detail)
  if (extra?.type === "products")
    return {
      kind: "products" as const,
      currency: extra.currency,
      cards: extra.cards.map((c) => ({ name: c.name, priceCents: c.priceCents })),
    }
  if (extra?.type === "choices")
    return {
      kind: "choices" as const,
      button: extra.button,
      options: extra.options.map((o) => ({ title: o.title, note: o.note ?? null })),
    }
  if (extra?.type === "location_request") return { kind: "location_request" as const }
  const button = orderButtonOf(text)
  if (button) return { kind: "order_button" as const, body: button.body }
  return null
}
