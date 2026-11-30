import { metaGraphVersion } from "./meta-graph.js"
import type { ChannelAdapterDeps } from "./protocol.js"
import { graph } from "./whatsapp-embedded-signup.js"

export interface MetaConnection extends ChannelAdapterDeps {
  token: string
}
export type InstagramLoginKind = "facebook" | "instagram"
export type GraphRow = Record<string, unknown>

export function object(value: unknown): GraphRow {
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("Respuesta de Meta incompleta")
  return value as GraphRow
}

export function identifier(value: unknown): string {
  if (typeof value !== "string" || !/^\d+(?:_\d+)?$/.test(value))
    throw new Error("Identificador de Meta inválido")
  return value
}

function endpoint(path: string, login: InstagramLoginKind) {
  const host = login === "instagram" ? "graph.instagram.com" : "graph.facebook.com"
  return `https://${host}/${metaGraphVersion()}/${path}`
}

export async function read(
  c: MetaConnection,
  path: string,
  params: Record<string, string>,
  login: InstagramLoginKind = "facebook",
) {
  const url = endpoint(path, login) + "?" + new URLSearchParams(params)
  const answer = await graph("leer", url, { method: "GET", token: c.token }, c)
  if (answer.status !== 200) throw new Error(`Meta rechazó la consulta (HTTP ${answer.status})`)
  const row = object(answer.json)
  if (row.error) throw new Error("Meta rechazó la consulta")
  return row
}

// Reconstruir siempre la ruta original: paging.next puede contener credenciales.
export async function rows(
  c: MetaConnection,
  path: string,
  params: Record<string, string>,
  login: InstagramLoginKind = "facebook",
) {
  const result: GraphRow[] = []
  const seen = new Set<string>()
  let query = params
  for (;;) {
    const page = await read(c, path, query, login)
    if (!Array.isArray(page.data)) throw new Error("Meta respondió sin la lista solicitada")
    result.push(...page.data.map(object))
    if (!page.paging) return result
    const paging = object(page.paging)
    if (!paging.next) return result
    const after = object(paging.cursors).after
    if (typeof after !== "string" || !after || seen.has(after))
      throw new Error("Paginación de Meta incompleta")
    seen.add(after)
    query = { ...params, after }
  }
}

export type MetaWriteResult = {
  /** Ruta, referencia local y hora permiten cotejar con Meta si falta el id. */
  path: string
  reference: string
  requestedAt: string
} & (
  | { state: "accepted"; id: string }
  | { state: "unknown"; photoId?: string }
  | { state: "rejected"; code: number }
)

/** Un POST por pedido. Un acuse se comprueba con una lectura independiente. */
export async function write(
  c: MetaConnection,
  path: string,
  body: GraphRow,
  reference: string,
  login: InstagramLoginKind = "facebook",
  updatedId?: string,
): Promise<MetaWriteResult> {
  const request = { path, reference, requestedAt: new Date().toISOString() }
  const answer = await graph(
    "registrar",
    endpoint(path, login),
    { method: "POST", token: c.token, body },
    c,
  ).catch(() => null)
  if (!answer || answer.status >= 500 || answer.status === 408)
    return { ...request, state: "unknown" }
  const row = answer.json && typeof answer.json === "object" ? (answer.json as GraphRow) : {}
  const code =
    row.error && typeof row.error === "object" && "code" in row.error ? row.error.code : null
  if (
    row.error &&
    typeof row.error === "object" &&
    "is_transient" in row.error &&
    row.error.is_transient === true
  )
    return { ...request, state: "unknown" }
  if (answer.status >= 400 && typeof code === "number" && [10, 100, 190, 200, 803].includes(code))
    return { ...request, state: "rejected", code }
  if (
    path.endsWith("/photos") &&
    !row.post_id &&
    typeof row.id === "string" &&
    /^\d+$/.test(row.id)
  )
    return { ...request, state: "unknown", photoId: row.id }
  const id = updatedId ? (row.success === true ? updatedId : null) : (row.post_id ?? row.id)
  if (
    answer.status < 200 ||
    answer.status >= 300 ||
    row.error ||
    typeof id !== "string" ||
    !/^\d+(?:_\d+)?$/.test(id)
  )
    return { ...request, state: "unknown" }
  return { ...request, state: "accepted", id }
}
