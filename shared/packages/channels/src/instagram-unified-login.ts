/**
 * «Conectar con Instagram» con el inicio de sesión unificado de Meta (Instagram API with
 * Unified Login): Facebook Login for Business con una configuración que pide la cuenta de
 * Instagram como activo. No necesita página de Facebook, y la persona puede entrar con Facebook o
 * con Instagram. Es el camino de las apps nuevas: Meta ya no deja configurar el inicio de sesión
 * de Instagram en ellas («Newly created apps can't set up the Instagram API with Instagram Login»).
 *
 * - Ventana: `https://www.facebook.com/<v>/dialog/oauth?client_id&redirect_uri&state&config_id&response_type=code`
 * - Código → clave: `GET https://graph.facebook.com/<v>/oauth/access_token?client_id&client_secret&redirect_uri&code`.
 *   Es una clave de usuario del sistema de la integración (del portfolio del negocio, no de la
 *   persona); vence según la configuración (sin vencimiento, la recomendada).
 * - Cuenta elegida: `GET /me/assigned_instagram_accounts?fields=id,username`
 * - Avisos: `POST /<IG-ID>/subscribed_apps?subscribed_fields=…`; llegan al objeto Instagram de la
 *   app de Meta, firmados con su clave secreta.
 * - Envío: `POST https://graph.facebook.com/<v>/<IG-ID>/messages` con esa clave (`instagramAdapter`,
 *   `via: "unified"`).
 *   https://developers.facebook.com/documentation/instagram-platform/instagram-api-with-unified-login
 *
 * Sin probar contra Meta real: las respuestas son las que publica Meta.
 */
import type { ChannelAdapterDeps } from "./protocol.js"
import { base, failure, graph, type MetaPlatformApp, succeeded } from "./whatsapp-embedded-signup.js"

/** Lo que escucha la app de cada cuenta: mensajes, botones y lecturas. */
export const INSTAGRAM_UNIFIED_FIELDS = ["messages", "messaging_postbacks", "messaging_seen"]

/** La cuenta de Instagram que el negocio eligió en la ventana. */
export interface InstagramUnifiedAccount {
  id: string
  username: string | null
}

/** El código de la ventana, cambiado por la clave de usuario del sistema de la integración. */
export async function exchangeInstagramUnifiedCode(
  app: MetaPlatformApp,
  input: { code: string; redirectUri: string },
  deps: ChannelAdapterDeps,
): Promise<string> {
  const query = new URLSearchParams({
    client_id: app.appId,
    client_secret: app.appSecret,
    redirect_uri: input.redirectUri,
    code: input.code,
  })
  const answer = await graph("canjear", `${base(app)}/oauth/access_token?${query.toString()}`, { method: "GET" }, deps)
  const json = answer.json
  const token =
    json && typeof json === "object" && "access_token" in json && typeof json.access_token === "string"
      ? json.access_token
      : ""
  if (answer.status >= 400 || !token) throw failure("canjear", answer)
  return token
}

/** Las cuentas de Instagram que el negocio le asignó a la integración en la ventana. */
export async function listAssignedInstagramAccounts(
  app: Pick<MetaPlatformApp, "graphVersion">,
  token: string,
  deps: ChannelAdapterDeps,
): Promise<InstagramUnifiedAccount[]> {
  const answer = await graph(
    "buscar",
    `${base(app)}/me/assigned_instagram_accounts?fields=id,username`,
    { method: "GET", token },
    deps,
  )
  const data = answer.json && typeof answer.json === "object" && "data" in answer.json ? answer.json.data : null
  if (answer.status >= 400 || !Array.isArray(data)) throw failure("buscar", answer)
  const accounts: InstagramUnifiedAccount[] = []
  for (const row of data) {
    if (!row || typeof row !== "object") continue
    const id = (row as Record<string, unknown>).id
    const username = (row as Record<string, unknown>).username
    if (typeof id !== "string" && typeof id !== "number") continue
    accounts.push({ id: String(id), username: typeof username === "string" && username ? username : null })
  }
  return accounts
}

/** Suscribe la app a los avisos de la cuenta. Repetirla no cambia nada. */
export async function subscribeAppToInstagramUnified(
  app: Pick<MetaPlatformApp, "graphVersion">,
  instagramId: string,
  token: string,
  deps: ChannelAdapterDeps,
): Promise<void> {
  const query = new URLSearchParams({ subscribed_fields: INSTAGRAM_UNIFIED_FIELDS.join(",") })
  const answer = await graph(
    "suscribir",
    `${base(app)}/${encodeURIComponent(instagramId)}/subscribed_apps?${query.toString()}`,
    { method: "POST", token },
    deps,
  )
  if (answer.status >= 400 || !succeeded(answer.json)) throw failure("suscribir", answer)
}
