import { type Db, type SocialLostReason, socialConnection } from "@gestoria/db"
import { and, eq, isNull } from "drizzle-orm"

/**
 * «Se cayó» de Instagram y Messenger (lienzo «Conectar WhatsApp, Instagram y Messenger»): el
 * motivo sale del código de error del Graph de Meta, nunca de sus palabras.
 * https://developers.facebook.com/docs/graph-api/guides/error-handling
 *
 * - 190: la clave ya no sirve. Subcódigos: 460 cambió la contraseña, 463/467 venció, 459/464 un
 *   aviso que revisar en Facebook (checkpoint), 458 quitó la app. Sin subcódigo: venció o la quitaron.
 * - 10 y 200–299: quitó un permiso. 368: cuenta restringida. 492: ya no administra la página.
 *
 * Lo demás (límites de ritmo, fallas de Meta) no es una caída: devuelve nulo.
 */
export function lostReasonOf(code: number | null, subcode: number | null): SocialLostReason | null {
  if (code === 190) {
    if (subcode === 460) return "password_changed"
    if (subcode === 459 || subcode === 464) return "checkpoint"
    if (subcode === 458) return "app_removed"
    return "token"
  }
  if (code === 10 || (code !== null && code >= 200 && code <= 299)) return "permission_removed"
  if (code === 368) return "restricted"
  if (code === 492) return "not_admin"
  return null
}

/** El `error` del Graph: su código y subcódigo, si los trae. */
export function graphCodesOf(json: unknown): { code: number | null; subcode: number | null } {
  const error =
    json &&
    typeof json === "object" &&
    "error" in json &&
    json.error &&
    typeof json.error === "object"
      ? (json.error as Record<string, unknown>)
      : null
  return {
    code: typeof error?.code === "number" ? error.code : null,
    subcode: typeof error?.error_subcode === "number" ? error.error_subcode : null,
  }
}

/**
 * Pregunta a Meta por la cuenta con su clave y dice si se cayó y por qué. Nulo si la clave sirve o
 * si Meta no respondió (no se sabe: no se anota nada).
 */
export async function probeSocial(
  target: { host: "facebook" | "instagram"; graphVersion: string; path: string; token: string },
  fetcher: typeof fetch,
): Promise<SocialLostReason | null> {
  const host = target.host === "instagram" ? "graph.instagram.com" : "graph.facebook.com"
  let res: Response
  try {
    res = await fetcher(`https://${host}/${target.graphVersion}/${target.path}`, {
      headers: { Authorization: `Bearer ${target.token}` },
      redirect: "error",
      signal: AbortSignal.timeout(12_000),
    })
  } catch {
    return null
  }
  if (res.ok || res.status >= 500) return null
  const json: unknown = await res.json().catch(() => null)
  const { code, subcode } = graphCodesOf(json)
  return lostReasonOf(code, subcode)
}

/** Anota que se cayó la línea (lo anota el sistema). Solo la primera vez. */
export async function markSocialLost(
  ownerDb: Db,
  storeId: string,
  channel: "instagram" | "messenger",
  reason: SocialLostReason,
  connectedAt?: Date,
) {
  await ownerDb
    .update(socialConnection)
    .set({ lostAt: new Date(), lostReason: reason })
    .where(
      and(
        eq(socialConnection.storeId, storeId),
        eq(socialConnection.channel, channel),
        isNull(socialConnection.lostAt),
        ...(connectedAt ? [eq(socialConnection.connectedAt, connectedAt)] : []),
      ),
    )
}
