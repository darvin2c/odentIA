import type { APIRoute } from "astro"
import { readPrivateChat, writePrivateChat } from "../../../lib/chat-proxy"

export const prerender = false

export const GET: APIRoute = (context) => readPrivateChat(context, import.meta.env.DEV)

export const POST: APIRoute = (context) => writePrivateChat(context, import.meta.env.DEV)
