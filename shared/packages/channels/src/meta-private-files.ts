import { GRAPH_THROTTLE_CODES, metaGraphVersion, whatsappMediaType, whatsappRecipientOf } from "./meta-graph.js"
import { type ChannelAdapterDeps, ProviderRejectedError, ProviderThrottledError } from "./protocol.js"

type Destination = {
  channel: "whatsapp" | "messenger" | "instagram"
  host: "graph.facebook.com" | "graph.instagram.com"
  account: string
  token: string
  recipient: string
}

function fields(value: unknown): Record<string, unknown> {
  return typeof value === "object" && value !== null ? (value as Record<string, unknown>) : {}
}

/** Límites de ritmo propios de WhatsApp: del número (130429) y de pares de conversación (131056). */
const WHATSAPP_THROTTLE_CODES = new Set([130429, 131056])

/** La subida no escribe en el chat. Solo la segunda petición puede haber entregado un mensaje. */
export async function sendPrivateMetaFile(
  destination: Destination,
  file: File,
  deps: ChannelAdapterDeps,
) {
  const { channel, host, account, token, recipient } = destination
  const whatsapp = channel === "whatsapp"
  // WhatsApp solo admite como imagen, audio o video ciertos tipos; lo demás va como documento.
  const mime = file.type.split(";")[0]?.trim().toLowerCase() ?? ""
  const type = whatsapp
    ? whatsappMediaType(mime)
    : mime.startsWith("image/")
      ? "image"
      : mime.startsWith("audio/")
        ? "audio"
        : mime.startsWith("video/")
          ? "video"
          : "file"
  const base = `https://${host}/${metaGraphVersion()}/${encodeURIComponent(account)}`
  const headers = { Authorization: `Bearer ${token}` }
  const form = new FormData()
  if (whatsapp) {
    form.set("messaging_product", "whatsapp")
    form.set("type", file.type)
    form.set("file", file)
  } else {
    form.set("message", JSON.stringify({ attachment: { type, payload: { is_reusable: true } } }))
    form.set("filedata", file)
  }
  let mediaId: string
  try {
    const uploaded = await deps.fetch(`${base}/${whatsapp ? "media" : "message_attachments"}`, {
      method: "POST",
      headers,
      body: form,
      redirect: "error",
      signal: AbortSignal.timeout(30_000),
    })
    const data = fields(await uploaded.json())
    const id = whatsapp ? data.id : data.attachment_id
    if (!uploaded.ok || typeof id !== "string" || !id) throw new Error()
    mediaId = id
  } catch {
    throw new ProviderRejectedError("No se pudo subir el archivo al canal")
  }
  const body = whatsapp
    ? {
        messaging_product: "whatsapp",
        ...whatsappRecipientOf(recipient),
        type,
        [type]: { id: mediaId, ...(type === "document" ? { filename: file.name } : {}) },
      }
    : {
        recipient: { id: recipient },
        ...(channel === "messenger" ? { messaging_type: "RESPONSE" } : {}),
        message: { attachment: { type, payload: { attachment_id: mediaId } } },
      }
  const sent = await deps.fetch(`${base}/messages`, {
    method: "POST",
    headers: { ...headers, "Content-Type": "application/json" },
    body: JSON.stringify(body),
    redirect: "error",
    signal: AbortSignal.timeout(30_000),
  })
  const result = fields(await sent.json().catch(() => null))
  const error = fields(result.error)
  if (sent.status >= 400 && sent.status < 500 && result.error) {
    const code = typeof error.code === "number" ? error.code : null
    // Por ritmo no salió y se reintenta más tarde sin duplicar.
    if (code !== null && (GRAPH_THROTTLE_CODES.has(code) || (whatsapp && WHATSAPP_THROTTLE_CODES.has(code))))
      throw new ProviderThrottledError("El canal frenó el envío del archivo por ritmo", code)
    throw new ProviderRejectedError("El canal rechazó el archivo", code)
  }
  const first = Array.isArray(result.messages) ? fields(result.messages[0]) : {}
  const id = whatsapp ? first.id : result.message_id
  if (!sent.ok || typeof id !== "string" || !id)
    throw new Error("El canal no confirmó el envío del archivo")
  return { externalId: id }
}
