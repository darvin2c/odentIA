import type { APIRoute } from "astro"
import { readWebChat, writeWebChat } from "../../../lib/chat-proxy"

export const prerender = false

export const GET: APIRoute = (context) => readWebChat(context, import.meta.env.DEV)

export const POST: APIRoute = (context) =>
  writeWebChat(context, "messages", import.meta.env.DEV)
