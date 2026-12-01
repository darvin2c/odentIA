import type { ChannelAdapterDeps } from "./protocol.js"
import { postWhatsAppMessage, whatsappGraph } from "./whatsapp-cloud-api.js"

/**
 * Los mensajes interactivos de WhatsApp que no son texto con botones: el botón
 * que abre una dirección, la lista, el pedido de ubicación, el carrusel y la
 * foto con botones. Solo existen en WhatsApp y solo salen dentro de las 24
 * horas del último mensaje de la persona (fuera de ese plazo solo sale una
 * plantilla aprobada). Formas publicadas por Meta, leídas el 2026-12-01:
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/interactive-cta-url-messages
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/interactive-list-messages
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/location-request-messages
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/interactive-media-carousel-messages
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/interactive-reply-buttons-messages
 *
 * No se cambió la unión `OutboundMessage.kind`: los demás canales no tienen
 * estas formas y las clínicas no las usan.
 *
 * SIN PROBAR CONTRA META: el carrusel fuera de una plantilla, que todas sus
 * tarjetas lleven el mismo botón de respuesta y el texto que vuelve al tocarlo.
 */

/** Límites de Meta, cortados aquí para que un texto largo no haga rechazar el envío. */
const BODY_MAX = 1024
const BUTTON_TITLE_MAX = 20
const LIST_ROW_TITLE_MAX = 24
const LIST_ROW_DESCRIPTION_MAX = 72
const LIST_ROWS_MAX = 10
const CARD_BODY_MAX = 160
export const CAROUSEL_MIN_CARDS = 2
export const CAROUSEL_MAX_CARDS = 10
const REPLY_ID_MAX = 256

export interface WhatsAppReply {
  /** Vuelve tal cual cuando la persona lo toca (`button_reply.id`). */
  id: string
  title: string
}

export type WhatsAppInteractive =
  /** Un botón que abre una dirección (`cta_url`). */
  | { type: "link"; body: string; button: { title: string; url: string }; footer?: string }
  /** Una lista de hasta 10 opciones, con el botón que la abre. */
  | {
      type: "list"
      body: string
      button: string
      rows: { id: string; title: string; description?: string }[]
      footer?: string
    }
  /** «Enviar ubicación»: la persona la manda con un toque. */
  | { type: "location_request"; body: string }
  /** De 2 a 10 tarjetas con foto, texto y el mismo botón de respuesta en todas. */
  | {
      type: "carousel"
      body: string
      cards: { imageUrl: string; body: string; reply: WhatsAppReply }[]
    }
  /** Una foto con hasta 3 botones de respuesta. */
  | { type: "photo_buttons"; imageUrl: string; body: string; replies: WhatsAppReply[] }

const cut = (value: string, max: number) =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value

const reply = (r: WhatsAppReply) => ({
  type: "reply",
  reply: { id: r.id.slice(0, REPLY_ID_MAX), title: cut(r.title, BUTTON_TITLE_MAX) },
})

/** El destino: el número en `to` o, si la persona lo oculta, su BSUID en `recipient` (ADR 0110). */
function recipientOf(to: string): { to: string } | { recipient: string } {
  const clean = to.startsWith("wa:") ? to.slice("wa:".length) : to
  return /^\d+$/.test(clean) ? { to: clean } : { recipient: clean }
}

/** El cuerpo del envío para Meta. Lanza si la forma no la acepta WhatsApp. */
export function interactiveBody(to: string, message: WhatsAppInteractive): Record<string, unknown> {
  const base = { messaging_product: "whatsapp", recipient_type: "individual", ...recipientOf(to) }
  const footer = (text?: string) => (text ? { footer: { text: cut(text, 60) } } : {})
  if (message.type === "link") {
    const url = new URL(message.button.url)
    if (url.protocol !== "https:") throw new Error("WhatsApp: el botón solo abre direcciones https")
    return {
      ...base,
      type: "interactive",
      interactive: {
        type: "cta_url",
        body: { text: cut(message.body, BODY_MAX) },
        ...footer(message.footer),
        action: {
          name: "cta_url",
          parameters: {
            display_text: cut(message.button.title, BUTTON_TITLE_MAX),
            url: url.toString(),
          },
        },
      },
    }
  }
  if (message.type === "list") {
    const rows = message.rows.slice(0, LIST_ROWS_MAX)
    if (rows.length === 0) throw new Error("WhatsApp: una lista necesita al menos una opción")
    return {
      ...base,
      type: "interactive",
      interactive: {
        type: "list",
        body: { text: cut(message.body, BODY_MAX) },
        ...footer(message.footer),
        action: {
          button: cut(message.button, BUTTON_TITLE_MAX),
          sections: [
            {
              rows: rows.map((row) => ({
                id: row.id.slice(0, 200),
                title: cut(row.title, LIST_ROW_TITLE_MAX),
                ...(row.description
                  ? { description: cut(row.description, LIST_ROW_DESCRIPTION_MAX) }
                  : {}),
              })),
            },
          ],
        },
      },
    }
  }
  if (message.type === "location_request") {
    return {
      ...base,
      type: "interactive",
      interactive: {
        type: "location_request_message",
        body: { text: cut(message.body, BODY_MAX) },
        action: { name: "send_location" },
      },
    }
  }
  if (message.type === "carousel") {
    const cards = message.cards.slice(0, CAROUSEL_MAX_CARDS)
    if (cards.length < CAROUSEL_MIN_CARDS)
      throw new Error("WhatsApp: un carrusel necesita al menos 2 tarjetas")
    return {
      ...base,
      type: "interactive",
      interactive: {
        type: "carousel",
        body: { text: cut(message.body, BODY_MAX) },
        action: {
          // El ejemplo de Meta pone `type: "cta_url"` en la tarjeta también con botones de respuesta.
          cards: cards.map((card, index) => ({
            card_index: index,
            type: "cta_url",
            header: { type: "image", image: { link: card.imageUrl } },
            body: { text: cut(card.body, CARD_BODY_MAX) },
            action: {
              buttons: [
                {
                  type: "quick_reply",
                  quick_reply: {
                    id: card.reply.id.slice(0, REPLY_ID_MAX),
                    title: cut(card.reply.title, BUTTON_TITLE_MAX),
                  },
                },
              ],
            },
          })),
        },
      },
    }
  }
  const replies = message.replies.slice(0, 3)
  if (replies.length === 0)
    throw new Error("WhatsApp: la foto con botones necesita al menos un botón")
  return {
    ...base,
    type: "interactive",
    interactive: {
      type: "button",
      header: { type: "image", image: { link: message.imageUrl } },
      body: { text: cut(message.body, BODY_MAX) },
      action: { buttons: replies.map(reply) },
    },
  }
}

/** Envía un mensaje interactivo. Los errores son los de `postWhatsAppMessage`. */
export async function sendWhatsAppInteractive(
  config: Record<string, unknown>,
  to: string,
  message: WhatsAppInteractive,
  deps: ChannelAdapterDeps,
): Promise<{ externalId: string }> {
  return postWhatsAppMessage(config, interactiveBody(to, message), deps)
}

/**
 * Marca leído lo que escribió la persona (y lo de antes en ese chat) y, con
 * `typing`, muestra «escribiendo…» hasta que sale la respuesta o pasan unos 25
 * segundos. No es un envío: si falla no pasa nada, y por eso no lanza.
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/typing-indicators
 */
export async function markWhatsAppRead(
  config: Record<string, unknown>,
  messageId: string,
  typing: boolean,
  deps: ChannelAdapterDeps,
): Promise<boolean> {
  try {
    const answer = await whatsappGraph(
      config,
      (cfg) => `${cfg.phoneNumberId}/messages`,
      {
        method: "POST",
        body: {
          messaging_product: "whatsapp",
          status: "read",
          message_id: messageId,
          ...(typing ? { typing_indicator: { type: "text" } } : {}),
        },
      },
      deps,
    )
    return answer.error === null
  } catch {
    return false
  }
}

/** Lo que se escribe del perfil del número (lo que ve la persona al abrir el chat). */
export interface WhatsAppProfile {
  /** Hasta 512 caracteres. */
  description?: string
  /** Hasta 2 direcciones https. */
  websites?: string[]
  /** Rubro, con la lista cerrada de Meta (`RETAIL`, `APPAREL`, `OTHER`…). */
  vertical?: string
}

/**
 * Escribe el perfil del número. Con la app WhatsApp Business en el celular
 * (coexistencia) Meta puede no dejarlo: se devuelve su motivo en vez de lanzar.
 * `POST /<PHONE_NUMBER_ID>/whatsapp_business_profile`
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/business-profiles
 */
export async function updateWhatsAppProfile(
  config: Record<string, unknown>,
  profile: WhatsAppProfile,
  deps: ChannelAdapterDeps,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const answer = await whatsappGraph(
    config,
    (cfg) => `${cfg.phoneNumberId}/whatsapp_business_profile`,
    {
      method: "POST",
      body: {
        messaging_product: "whatsapp",
        ...(profile.description !== undefined
          ? { description: cut(profile.description, 512) }
          : {}),
        ...(profile.websites ? { websites: profile.websites.slice(0, 2) } : {}),
        ...(profile.vertical ? { vertical: profile.vertical } : {}),
      },
    },
    deps,
  )
  return answer.error ? { ok: false, reason: answer.error } : { ok: true }
}

/** Meta admite hasta 4 frases para empezar, de hasta 80 caracteres. */
export const ICE_BREAKERS_MAX = 4
export const ICE_BREAKER_LENGTH_MAX = 80

/**
 * Las frases para empezar del número (`prompts`). Una lista vacía las quita.
 * Igual que el perfil, con la app del celular Meta puede no dejarlo.
 * `POST /<PHONE_NUMBER_ID>/conversational_automation`
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/conversational-components
 */
export async function setWhatsAppIceBreakers(
  config: Record<string, unknown>,
  prompts: string[],
  deps: ChannelAdapterDeps,
): Promise<{ ok: true } | { ok: false; reason: string }> {
  const answer = await whatsappGraph(
    config,
    (cfg) => `${cfg.phoneNumberId}/conversational_automation`,
    {
      method: "POST",
      body: {
        prompts: prompts.slice(0, ICE_BREAKERS_MAX).map((p) => cut(p, ICE_BREAKER_LENGTH_MAX)),
      },
    },
    deps,
  )
  return answer.error ? { ok: false, reason: answer.error } : { ok: true }
}
