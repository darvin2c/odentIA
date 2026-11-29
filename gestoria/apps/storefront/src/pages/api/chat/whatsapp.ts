import type { APIRoute } from "astro"
import { writeWebChat } from "../../../lib/chat-proxy"

export const prerender = false

/** «Seguir por WhatsApp»: el enlace con el código del carrito. */
export const POST: APIRoute = (context) =>
  writeWebChat(context, "whatsapp", import.meta.env.DEV)
