import { createHmac, randomBytes, randomUUID, timingSafeEqual } from "node:crypto"
import { type Db, socialConnection, socialLogin, socialPageSelection } from "@gestoria/db"
import {
  buildInstagramLoginUrl,
  buildPagesLoginUrl,
  completeInstagramLoginCode,
  exchangeInstagramUnifiedCode,
  exchangePagesCode,
  listAssignedInstagramAccounts,
  listSharedPages,
  MetaSignupError,
  readFacebookPermissions,
  type SharedPage,
  subscribeAppToInstagram,
  subscribeAppToInstagramUnified,
  subscribeAppToPage,
} from "@shared/channels"
import { and, eq, gt, inArray, isNull, lt, ne } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { lockSettings } from "./pilot-meta.js"
import { openSecret, sealSecret } from "./secrets.js"
import { saveLine, socialButtons, socialContext } from "./social-channels.js"
import { inStore, StoreError } from "./stores.js"
import { uniqueViolation, type WhatsAppDeps } from "./whatsapp.js"

/**
 * «Conectar con Instagram» (Instagram Login, sin página) y «Conectar con Facebook» de Messenger
 * (Facebook Login for Business con `config_id`), por redirección como Mercado Pago. La pantalla pide
 * la ventana (`startSocialLogin`), Meta vuelve a la API (`/oauth/...`) sin sesión: la tienda y la
 * persona están guardadas con un `nonce` de un solo uso que vence en 10 minutos, y la dirección lleva
 * ese `nonce` firmado (HMAC con `GESTORIA_SECRETS_KEY`). La vuelta comprueba que la persona sigue
 * pudiendo cambiar la configuración de la tienda y vuelve a la app con `?connected=1`, `?choose=…`
 * o `?error=<código>`: nunca con un secreto en la dirección.
 *
 * Sin probar contra Meta real: las respuestas son las que publica Meta (ver `@shared/channels`).
 */

const LOGIN_TTL_MS = 10 * 60_000
export const loginInput = z.object({ publish: z.boolean().optional() })
export const choiceInput = z.object({
  pageId: z.string().regex(/^\d{1,40}$/),
  alsoInstagram: z.boolean(),
})

/** Lo que la app lee en `?error=`. */
export type LoginErrorCode =
  | "cancelled"
  | "personal_account"
  | "taken"
  | "no_pages"
  | "not_admin"
  | "no_instagram"
  | "many_instagram"
  | "missing_permission"
  | "not_enabled"
  | "meta_down"
  | "expired"
  | "failed"

const callbackPath = {
  instagram: "/oauth/instagram/callback",
  messenger: "/oauth/facebook-pages/callback",
}
const redirectUri = (deps: WhatsAppDeps, channel: "instagram" | "messenger") =>
  `${(deps.apiURL ?? "").replace(/\/$/, "")}${callbackPath[channel]}`

function signNonce(key: Buffer, nonce: string) {
  return createHmac("sha256", key).update(`meta-login:${nonce}`).digest("base64url")
}

/** El `nonce` de una vuelta, si la firma es nuestra; nulo si no. */
export function nonceOf(key: Buffer, state: string): string | null {
  const [nonce, sig] = state.split(".")
  if (!nonce || !sig || !/^[A-Za-z0-9_-]{43}$/.test(nonce)) return null
  const expected = Buffer.from(signNonce(key, nonce))
  const given = Buffer.from(sig)
  return expected.length === given.length && timingSafeEqual(expected, given) ? nonce : null
}

/** Abre la ventana de Meta del canal. 409 `BUTTON_OFF` si el servidor no tiene su configuración. */
export async function startSocialLogin(
  appDb: Db,
  ownerDb: Db,
  person: Person,
  storeId: string,
  channel: "instagram" | "messenger",
  input: z.infer<typeof loginInput>,
  deps: WhatsAppDeps,
): Promise<{ url: string }> {
  await inStore(appDb, person, storeId, "settings", async () => {})
  const off = () =>
    new StoreError(
      409,
      "BUTTON_OFF",
      "Este botón todavía no está disponible. Conéctalo con tu propia app de Meta.",
    )
  const key = deps.secretsKey
  if (!socialButtons(deps)[channel] || !key) throw off()
  const publish = input.publish === true
  // Instagram va por el inicio de sesión unificado si el servidor tiene su configuración.
  const unified = channel === "instagram" && Boolean(deps.app && deps.instagramConfigId)
  const configId =
    channel === "messenger"
      ? publish
        ? deps.publishConfigId
        : deps.pagesConfigId
      : unified
        ? deps.instagramConfigId
        : null
  if (channel === "messenger" && !configId) throw off()
  const now = deps.now?.() ?? new Date()
  // Lo vencido de antes se borra aquí: nadie más lo usa.
  await ownerDb.delete(socialLogin).where(lt(socialLogin.expiresAt, now))
  await ownerDb.delete(socialPageSelection).where(lt(socialPageSelection.expiresAt, now))
  const nonce = randomBytes(32).toString("base64url")
  await ownerDb.insert(socialLogin).values({
    nonce,
    storeId,
    userId: person.userId,
    channel,
    publish,
    expiresAt: new Date(now.getTime() + LOGIN_TTL_MS),
  })
  const state = `${nonce}.${signNonce(key, nonce)}`
  const url =
    channel === "instagram" && !unified
      ? buildInstagramLoginUrl(deps.instagramApp!, {
          redirectUri: redirectUri(deps, "instagram"),
          state,
          publish,
        })
      : buildPagesLoginUrl(deps.app!, {
          configId: configId!,
          redirectUri: redirectUri(deps, channel),
          state,
        })
  return { url }
}

/** Lo que trae la vuelta de Meta en la dirección. */
export interface Callback {
  state: string
  code: string
  error: string | null
  errorReason: string | null
}

/** La vuelta: a qué dirección de la app vuelve la persona. */
type Back = (storeId: string | null, query: Record<string, string>) => string

function backTo(webURL: string, channel: "instagram" | "messenger"): Back {
  const web = webURL.replace(/\/$/, "")
  return (storeId, query) =>
    storeId
      ? `${web}/s/${storeId}/settings/integrations/${channel}?${new URLSearchParams(query).toString()}`
      : `${web}/`
}

/** Cada código del contrato con su estado HTTP y lo que lee la persona. */
const LOGIN_ERRORS: Record<LoginErrorCode, [400 | 403 | 409 | 410 | 502, string]> = {
  cancelled: [400, "Cancelaste la conexión en Meta. No se conectó nada."],
  personal_account: [
    400,
    "Esa cuenta de Instagram es personal. Pásala a profesional en Instagram y vuelve a conectar.",
  ],
  taken: [409, "Esa cuenta ya está conectada en otra tienda."],
  no_pages: [
    400,
    "No marcaste ninguna página en Facebook. Vuelve a conectar y marca la de tu tienda.",
  ],
  not_admin: [403, "No administras esa página. Pide a quien la administra que la conecte."],
  no_instagram: [
    400,
    "No marcaste ninguna cuenta de Instagram en Meta. Vuelve a conectar y marca la de tu tienda.",
  ],
  many_instagram: [
    400,
    "Marcaste más de una cuenta de Instagram. Vuelve a conectar y marca solo la de esta tienda.",
  ],
  missing_permission: [400, "Faltó dar un permiso en Meta. Vuelve a conectar y deja todo marcado."],
  not_enabled: [
    409,
    "Meta todavía no habilita este botón para tu cuenta. Mientras tanto, conéctalo con tu propia app de Meta: Soporte te ayuda.",
  ],
  meta_down: [502, "Meta no respondió. Inténtalo de nuevo en un momento."],
  expired: [410, "Pasaron más de 10 minutos o ya se usó esta conexión. Vuelve a conectar."],
  failed: [400, "No se pudo conectar. Vuelve a intentarlo."],
}

/** El error del contrato: `error.code` en mayúsculas (CANCELLED, TAKEN…) y su mensaje. */
export function loginError(code: LoginErrorCode) {
  const [status, message] = LOGIN_ERRORS[code]
  return new StoreError(status, code.toUpperCase(), message)
}

/** Lo que dijo Meta, en el código que lee la app. */
function errorCodeOf(error: unknown): LoginErrorCode {
  if (error instanceof MetaSignupError) {
    if (error.transient) return "meta_down"
    if (error.code === 10 || (error.code !== null && error.code >= 200 && error.code <= 299))
      return "missing_permission"
  }
  return "failed"
}

/** Meta vuelve sin código: la persona canceló o Meta no abrió la ventana para su cuenta. */
function refusedCode(input: Callback): LoginErrorCode {
  return input.error === "access_denied" || input.errorReason === "user_denied"
    ? "cancelled"
    : "not_enabled"
}

const codeContext = (storeId: string) => `${storeId}:meta:login-code`

/**
 * La vuelta de Meta, sin sesión. NO cambia el código con Meta: lo guarda cifrado en el intento y
 * vuelve a la app con un id opaco (`?finish=<id>`, que no es el `state`). Lo termina
 * `finishSocialLogin` con la sesión de quien lo empezó: así, una ventana de Meta abierta por otra
 * persona (alguien le mandó la dirección) no conecta su cuenta en una tienda ajena.
 */
export async function returnFromMeta(
  ownerDb: Db,
  deps: WhatsAppDeps,
  webURL: string,
  channel: "instagram" | "messenger",
  input: Callback,
): Promise<string> {
  const back = backTo(webURL, channel)
  const key = deps.secretsKey
  const nonce = key ? nonceOf(key, input.state) : null
  if (!key || !nonce) return back(null, {})
  const [row] = await ownerDb
    .select()
    .from(socialLogin)
    .where(
      and(
        eq(socialLogin.nonce, nonce),
        eq(socialLogin.channel, channel),
        isNull(socialLogin.finishId),
      ),
    )
  if (!row) return back(null, {})
  const now = deps.now?.() ?? new Date()
  const drop = () => ownerDb.delete(socialLogin).where(eq(socialLogin.nonce, nonce))
  if (row.expiresAt.getTime() <= now.getTime()) {
    await drop()
    return back(row.storeId, { error: "expired" })
  }
  if (input.error || !input.code) {
    await drop()
    return back(row.storeId, { error: refusedCode(input) })
  }
  const finishId = randomUUID()
  const [saved] = await ownerDb
    .update(socialLogin)
    .set({
      finishId,
      codeEnc: sealSecret(key, codeContext(row.storeId), input.code),
      expiresAt: new Date(now.getTime() + LOGIN_TTL_MS),
    })
    .where(and(eq(socialLogin.nonce, nonce), isNull(socialLogin.finishId)))
    .returning({ nonce: socialLogin.nonce })
  if (!saved) return back(null, {})
  return back(row.storeId, { finish: finishId })
}

export const loginFinishInput = z.object({ loginId: z.string().trim().min(1).max(64) })

/**
 * Termina la conexión con la sesión de quien la empezó, en su tienda: toma el intento una sola vez
 * y recién ahí cambia el código con Meta. Instagram queda conectado; Messenger deja sus páginas
 * para elegir (`selectionId`) o, si era dar permiso de publicar, pone al día la página conectada.
 * Otra persona con el mismo id: 403 `NOT_YOURS`, sin gastar el intento.
 */
export async function finishSocialLogin(
  appDb: Db,
  ownerDb: Db,
  person: Person,
  storeId: string,
  channel: "instagram" | "messenger",
  input: z.infer<typeof loginFinishInput>,
  deps: WhatsAppDeps,
): Promise<{ connected: Array<"instagram" | "messenger"> } | { selectionId: string }> {
  await inStore(appDb, person, storeId, "settings", async () => {})
  const key = deps.secretsKey
  if (!key || !z.uuid().safeParse(input.loginId).success) throw loginError("expired")
  const [row] = await ownerDb
    .select()
    .from(socialLogin)
    .where(eq(socialLogin.finishId, input.loginId))
  if (!row || row.channel !== channel) throw loginError("expired")
  if (row.userId !== person.userId || row.storeId !== storeId)
    throw new StoreError(
      403,
      "NOT_YOURS",
      "Esta conexión la empezó otra persona o es de otra tienda. Vuelve a conectar desde tu cuenta.",
    )
  const [taken] = await ownerDb
    .delete(socialLogin)
    .where(
      and(
        eq(socialLogin.finishId, input.loginId),
        eq(socialLogin.userId, person.userId),
        eq(socialLogin.storeId, storeId),
      ),
    )
    .returning()
  const now = deps.now?.() ?? new Date()
  if (!taken?.codeEnc || taken.expiresAt.getTime() <= now.getTime()) throw loginError("expired")
  const code = openSecret(key, codeContext(storeId), taken.codeEnc)
  try {
    if (channel === "instagram") {
      await connectInstagram(appDb, ownerDb, person, storeId, code, deps)
      return { connected: ["instagram"] }
    }
    return await connectPages(appDb, ownerDb, person, storeId, code, taken.publish, deps)
  } catch (error) {
    if (uniqueViolation(error, "social_connection_account_key")) throw loginError("taken")
    if (error instanceof StoreError) throw error
    console.warn(
      "gestoria-api: la conexión con Meta no terminó",
      error instanceof Error ? error.message : error,
    )
    throw loginError(errorCodeOf(error))
  }
}

/**
 * Instagram Login: la cuenta profesional con la que entró queda conectada con el botón
 * (`via: "instagram"`), con su clave de 60 días (se renueva sola) y la app suscrita a sus avisos.
 * Reemplaza el Instagram que tenía la tienda.
 */
async function connectInstagram(
  appDb: Db,
  ownerDb: Db,
  person: Person,
  storeId: string,
  code: string,
  deps: WhatsAppDeps,
) {
  if (deps.app && deps.instagramConfigId)
    return connectInstagramUnified(appDb, ownerDb, person, storeId, code, deps)
  const app = deps.instagramApp
  const key = deps.secretsKey
  if (!app || !key || !deps.apiURL) throw loginError("not_enabled")
  const graphVersion = deps.app?.graphVersion ?? deps.graphVersion ?? "v25.0"
  const account = await completeInstagramLoginCode(
    { ...app, graphVersion },
    { code, redirectUri: redirectUri(deps, "instagram") },
    deps,
  )
  if (
    account.grantedPermissions &&
    !account.grantedPermissions.includes("instagram_business_manage_messages")
  )
    throw loginError("missing_permission")
  const [taken] = await ownerDb
    .select({ storeId: socialConnection.storeId })
    .from(socialConnection)
    .where(
      and(
        eq(socialConnection.channel, "instagram"),
        eq(socialConnection.accountId, account.userId),
        ne(socialConnection.storeId, storeId),
      ),
    )
  if (taken) throw loginError("taken")
  await subscribeAppToInstagram({ graphVersion }, account.accessToken, deps)
  const now = deps.now?.() ?? new Date()
  await inStore(appDb, person, storeId, "settings", async (tx) => {
    await lockSettings(tx, storeId)
    await saveLine(tx, storeId, "instagram", {
      accountId: account.userId,
      appId: app.appId,
      displayName: account.username ? `@${account.username}` : account.userId,
      connectedBy: person.userId,
      scopes: account.grantedPermissions ?? [],
      accessTokenEnc: sealSecret(
        key,
        socialContext(storeId, "instagram"),
        JSON.stringify({ accessToken: account.accessToken }),
      ),
      via: "instagram",
      connectedWith: "button",
      tokenExpiresAt: new Date(now.getTime() + (account.expiresInSeconds ?? 60 * 24 * 3600) * 1000),
    })
  })
}

/**
 * Inicio de sesión unificado: la cuenta de Instagram que la tienda marcó en la ventana de Facebook
 * queda conectada con el botón (`via: "unified"`), con la clave de la integración (sin vencimiento)
 * y la app suscrita a sus avisos, que llegan firmados con la clave de la app de gestorIA.
 */
async function connectInstagramUnified(
  appDb: Db,
  ownerDb: Db,
  person: Person,
  storeId: string,
  code: string,
  deps: WhatsAppDeps,
) {
  const app = deps.app
  const key = deps.secretsKey
  if (!app || !key || !deps.apiURL) throw loginError("not_enabled")
  const token = await exchangeInstagramUnifiedCode(
    app,
    { code, redirectUri: redirectUri(deps, "instagram") },
    deps,
  )
  const accounts = await listAssignedInstagramAccounts(app, token, deps)
  if (accounts.length === 0) throw loginError("no_instagram")
  if (accounts.length > 1) throw loginError("many_instagram")
  const account = accounts[0]!
  const [taken] = await ownerDb
    .select({ storeId: socialConnection.storeId })
    .from(socialConnection)
    .where(
      and(
        eq(socialConnection.channel, "instagram"),
        eq(socialConnection.accountId, account.id),
        ne(socialConnection.storeId, storeId),
      ),
    )
  if (taken) throw loginError("taken")
  await subscribeAppToInstagramUnified(app, account.id, token, deps)
  await inStore(appDb, person, storeId, "settings", async (tx) => {
    await lockSettings(tx, storeId)
    await saveLine(tx, storeId, "instagram", {
      accountId: account.id,
      appId: app.appId,
      displayName: account.username ? `@${account.username}` : account.id,
      connectedBy: person.userId,
      scopes: ["instagram_basic", "instagram_manage_messages"],
      accessTokenEnc: sealSecret(
        key,
        socialContext(storeId, "instagram"),
        JSON.stringify({ accessToken: token }),
      ),
      via: "unified",
      connectedWith: "button",
      tokenExpiresAt: null,
    })
  })
}

const sharedPages = z.array(
  z.object({
    id: z.string(),
    name: z.string(),
    accessToken: z.string(),
    instagram: z.object({ id: z.string(), username: z.string().nullable() }).nullable(),
  }),
)
const selectionContext = (storeId: string) => `${storeId}:meta:selection`

/**
 * Facebook (Messenger): las páginas que marcó quedan 10 minutos para elegir una (`selectionId`).
 * Si era dar permiso de publicar a la página que ya está conectada, se pone al día su clave y sus
 * permisos.
 */
async function connectPages(
  appDb: Db,
  ownerDb: Db,
  person: Person,
  storeId: string,
  code: string,
  publish: boolean,
  deps: WhatsAppDeps,
): Promise<{ connected: Array<"messenger"> } | { selectionId: string }> {
  const app = deps.app
  const key = deps.secretsKey
  if (!app || !key || !deps.apiURL) throw loginError("not_enabled")
  const userToken = await exchangePagesCode(
    app,
    { code, redirectUri: redirectUri(deps, "messenger") },
    deps,
  )
  const pages = await listSharedPages(app, userToken, deps)
  if (pages.length === 0) throw loginError("no_pages")
  if (publish && (await refreshPageLines(appDb, person, storeId, pages, deps)))
    return { connected: ["messenger"] }
  const now = deps.now?.() ?? new Date()
  const [selection] = await ownerDb
    .insert(socialPageSelection)
    .values({
      storeId,
      userId: person.userId,
      pagesEnc: sealSecret(key, selectionContext(storeId), JSON.stringify(pages)),
      expiresAt: new Date(now.getTime() + LOGIN_TTL_MS),
    })
    .returning({ id: socialPageSelection.id })
  return { selectionId: selection!.id }
}

/**
 * Pone al día la clave y los permisos de las líneas que la tienda ya tiene con una de esas
 * páginas (dar permiso de publicar). Falso si la página conectada no está entre las marcadas.
 */
async function refreshPageLines(
  appDb: Db,
  person: Person,
  storeId: string,
  pages: SharedPage[],
  deps: WhatsAppDeps,
) {
  const key = deps.secretsKey!
  const app = deps.app!
  const rows = await inStore(appDb, person, storeId, "settings", (tx) =>
    tx.select().from(socialConnection).where(eq(socialConnection.storeId, storeId)),
  )
  const updates: { channel: "instagram" | "messenger"; page: SharedPage; instagramId?: string }[] =
    []
  for (const row of rows) {
    if (row.via !== "facebook" || row.connectedWith !== "button") continue
    let pageId: string
    try {
      pageId = (
        JSON.parse(openSecret(key, socialContext(storeId, row.channel), row.accessTokenEnc)) as {
          pageId: string
        }
      ).pageId
    } catch {
      continue
    }
    const page = pages.find((p) => p.id === pageId)
    if (page)
      updates.push({
        channel: row.channel,
        page,
        ...(row.channel === "instagram" && { instagramId: row.accountId }),
      })
  }
  if (!updates.some((u) => u.channel === "messenger")) return false
  const granted = await Promise.all(
    updates.map((u) =>
      readFacebookPermissions(
        { fetch: deps.fetch, token: `${app.appId}|${app.appSecret}` },
        u.page.accessToken,
        { pageId: u.page.id, ...(u.instagramId && { instagramId: u.instagramId }) },
      )
        .then((r) => r.granted)
        .catch(() => null),
    ),
  )
  await inStore(appDb, person, storeId, "settings", async (tx) => {
    await lockSettings(tx, storeId)
    for (const [i, u] of updates.entries())
      await tx
        .update(socialConnection)
        .set({
          accessTokenEnc: sealSecret(
            key,
            socialContext(storeId, u.channel),
            JSON.stringify({ pageId: u.page.id, pageAccessToken: u.page.accessToken }),
          ),
          ...(granted[i] ? { scopes: granted[i] } : {}),
          lostAt: null,
          lostReason: null,
        })
        .where(and(eq(socialConnection.storeId, storeId), eq(socialConnection.channel, u.channel)))
  })
  return true
}

const goneError = () =>
  new StoreError(
    410,
    "EXPIRED",
    "Pasaron más de 10 minutos o ya elegiste. Vuelve a conectar con Facebook.",
  )

/** La selección de la persona en esa tienda, vigente (sin tomarla). */
async function selectionOf(
  ownerDb: Db,
  person: Person,
  storeId: string,
  selectionId: string,
  deps: WhatsAppDeps,
) {
  if (!z.uuid().safeParse(selectionId).success || !deps.secretsKey) throw goneError()
  const now = deps.now?.() ?? new Date()
  const [row] = await ownerDb
    .select()
    .from(socialPageSelection)
    .where(
      and(
        eq(socialPageSelection.id, selectionId),
        eq(socialPageSelection.storeId, storeId),
        eq(socialPageSelection.userId, person.userId),
        gt(socialPageSelection.expiresAt, now),
      ),
    )
  if (!row) throw goneError()
  const pages = sharedPages.parse(
    JSON.parse(openSecret(deps.secretsKey, selectionContext(storeId), row.pagesEnc)),
  )
  return { row, pages }
}

/** Las páginas para elegir, sin sus claves. */
export async function pageSelection(
  appDb: Db,
  ownerDb: Db,
  person: Person,
  storeId: string,
  selectionId: string,
  deps: WhatsAppDeps,
) {
  await inStore(appDb, person, storeId, "settings", async () => {})
  const { row, pages } = await selectionOf(ownerDb, person, storeId, selectionId, deps)
  const ids = pages.map((p) => p.id)
  const lines = ids.length
    ? await ownerDb
        .select({ storeId: socialConnection.storeId, accountId: socialConnection.accountId })
        .from(socialConnection)
        .where(
          and(eq(socialConnection.channel, "messenger"), inArray(socialConnection.accountId, ids)),
        )
    : []
  return {
    expiresAt: row.expiresAt.toISOString(),
    pages: pages.map((page) => ({
      id: page.id,
      name: page.name,
      instagram: page.instagram,
      takenByOtherStore: lines.some((l) => l.accountId === page.id && l.storeId !== storeId),
      current: lines.some((l) => l.accountId === page.id && l.storeId === storeId),
    })),
  }
}

/**
 * Conecta la página elegida a Messenger (reemplaza la que tenía: «Cambiar de página») y, si se
 * pide y la tienda no tiene su propio Instagram, el Instagram unido a esa página por Facebook. La
 * selección sirve una vez.
 */
export async function choosePage(
  appDb: Db,
  ownerDb: Db,
  person: Person,
  storeId: string,
  selectionId: string,
  input: z.infer<typeof choiceInput>,
  deps: WhatsAppDeps,
): Promise<{ connected: Array<"messenger" | "instagram"> }> {
  await inStore(appDb, person, storeId, "settings", async () => {})
  const app = deps.app
  const key = deps.secretsKey
  if (!app || !key)
    throw new StoreError(409, "BUTTON_OFF", "Este botón todavía no está disponible.")
  const { pages } = await selectionOf(ownerDb, person, storeId, selectionId, deps)
  const page = pages.find((p) => p.id === input.pageId)
  if (!page)
    throw new StoreError(404, "NOT_FOUND", "Esa página no está entre las que marcaste en Facebook.")
  const takenBy = async (channel: "instagram" | "messenger", accountId: string) =>
    (
      await ownerDb
        .select({ storeId: socialConnection.storeId })
        .from(socialConnection)
        .where(
          and(
            eq(socialConnection.channel, channel),
            eq(socialConnection.accountId, accountId),
            ne(socialConnection.storeId, storeId),
          ),
        )
    ).length > 0
  const taken = () => new StoreError(409, "TAKEN", "Esa página ya está conectada en otra tienda.")
  if (await takenBy("messenger", page.id)) throw taken()
  const [currentInstagram] = await ownerDb
    .select({ via: socialConnection.via, connectedWith: socialConnection.connectedWith })
    .from(socialConnection)
    .where(and(eq(socialConnection.storeId, storeId), eq(socialConnection.channel, "instagram")))
  // El Instagram unido entra solo si la tienda no tiene el suyo (el que vino con otra página, sí).
  const withInstagram =
    input.alsoInstagram &&
    page.instagram !== null &&
    (!currentInstagram ||
      (currentInstagram.via === "facebook" && currentInstagram.connectedWith === "button")) &&
    !(await takenBy("instagram", page.instagram.id))
  try {
    await subscribeAppToPage(app, page.id, page.accessToken, deps)
  } catch (error) {
    throw error instanceof MetaSignupError && error.transient
      ? new StoreError(502, "META_DOWN", "Meta no respondió. Inténtalo de nuevo en un momento.")
      : new StoreError(
          400,
          "META_CONNECT",
          "Meta no dejó que gestorIA reciba los mensajes de esa página.",
        )
  }
  // Los permisos que dio: de ellos depende responder, publicar y anunciar. Si Meta no los dice,
  // se pregunta otra vez; si sigue sin decirlos, no se guarda en blanco: se dice que Meta no respondió.
  const read = async (instagramId?: string) => {
    for (let attempt = 0; attempt < 2; attempt++)
      try {
        return (
          await readFacebookPermissions(
            { fetch: deps.fetch, token: `${app.appId}|${app.appSecret}` },
            page.accessToken,
            { pageId: page.id, ...(instagramId && { instagramId }) },
          )
        ).granted
      } catch {}
    throw loginError("meta_down")
  }
  const pageScopes = await read()
  if (!pageScopes.includes("pages_messaging")) throw loginError("missing_permission")
  const instagramScopes = withInstagram ? await read(page.instagram!.id) : []
  // Un solo uso: se toma antes de guardar (si dos lo eligen a la vez, solo uno sigue) y vuelve a
  // quedar si el guardado falla (la base de la aplicación no ve esta tabla: van aparte).
  const [used] = await ownerDb
    .delete(socialPageSelection)
    .where(
      and(eq(socialPageSelection.id, selectionId), eq(socialPageSelection.userId, person.userId)),
    )
    .returning()
  if (!used) throw goneError()
  const credentials = JSON.stringify({ pageId: page.id, pageAccessToken: page.accessToken })
  const connected: Array<"messenger" | "instagram"> = ["messenger"]
  try {
    await inStore(appDb, person, storeId, "settings", async (tx) => {
      await lockSettings(tx, storeId)
      await saveLine(tx, storeId, "messenger", {
        accountId: page.id,
        appId: app.appId,
        displayName: page.name,
        connectedBy: person.userId,
        scopes: pageScopes,
        accessTokenEnc: sealSecret(key, socialContext(storeId, "messenger"), credentials),
        via: "facebook",
        connectedWith: "button",
        tokenExpiresAt: null,
      })
      if (withInstagram) {
        await saveLine(tx, storeId, "instagram", {
          accountId: page.instagram!.id,
          appId: app.appId,
          displayName: page.instagram!.username
            ? `@${page.instagram!.username}`
            : page.instagram!.id,
          connectedBy: person.userId,
          scopes: instagramScopes,
          accessTokenEnc: sealSecret(key, socialContext(storeId, "instagram"), credentials),
          via: "facebook",
          connectedWith: "button",
          tokenExpiresAt: null,
        })
        connected.push("instagram")
      }
    })
  } catch (error) {
    await ownerDb
      .insert(socialPageSelection)
      .values(used)
      .onConflictDoNothing()
      .catch(() => console.warn("gestoria-api: no se pudo devolver la selección de páginas"))
    if (uniqueViolation(error, "social_connection_account_key")) throw taken()
    throw error
  }
  return { connected }
}
