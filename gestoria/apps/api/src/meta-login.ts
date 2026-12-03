import { createHmac, randomBytes, timingSafeEqual } from "node:crypto"
import { type Db, socialConnection, socialLogin, socialPageSelection } from "@gestoria/db"
import {
  buildInstagramLoginUrl,
  buildPagesLoginUrl,
  completeInstagramLoginCode,
  exchangePagesCode,
  listSharedPages,
  MetaSignupError,
  readFacebookPermissions,
  type SharedPage,
  subscribeAppToInstagram,
  subscribeAppToPage,
} from "@odentia/channels"
import { and, eq, gt, inArray, lt, ne } from "drizzle-orm"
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
 * Sin probar contra Meta real: las respuestas son las que publica Meta (ver `@odentia/channels`).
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
  const configId =
    channel === "messenger" ? (publish ? deps.publishConfigId : deps.pagesConfigId) : null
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
    channel === "instagram"
      ? buildInstagramLoginUrl(deps.instagramApp!, {
          redirectUri: redirectUri(deps, "instagram"),
          state,
          publish,
        })
      : buildPagesLoginUrl(deps.app!, {
          configId: configId!,
          redirectUri: redirectUri(deps, "messenger"),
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

/**
 * Toma la vuelta (una sola vez): la tienda, la persona y si vence. Devuelve también el error si no
 * se puede seguir.
 */
async function takeLogin(
  ownerDb: Db,
  deps: WhatsAppDeps,
  channel: "instagram" | "messenger",
  state: string,
) {
  const key = deps.secretsKey
  const nonce = key ? nonceOf(key, state) : null
  if (!nonce) return null
  const [row] = await ownerDb.delete(socialLogin).where(eq(socialLogin.nonce, nonce)).returning()
  if (!row || row.channel !== channel) return null
  const now = deps.now?.() ?? new Date()
  return { ...row, expired: row.expiresAt.getTime() <= now.getTime() }
}

/** Lo que dijo Meta, en el código que lee la app. */
function errorCodeOf(error: unknown): LoginErrorCode {
  if (error instanceof StoreError) return error.code === "TAKEN" ? "taken" : "failed"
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

/** La persona de la vuelta, para entrar con las reglas de la tienda (sin sesión: viene del `nonce`). */
const personOf = (userId: string): Person => ({ userId, email: "", name: "" })

/**
 * La vuelta de Instagram Login: la cuenta profesional con la que entró queda conectada con el
 * botón (`via: "instagram"`), con su clave de 60 días (se renueva sola) y la app suscrita a sus
 * avisos. Reemplaza el Instagram que tenía la tienda.
 */
export async function finishInstagramLogin(
  appDb: Db,
  ownerDb: Db,
  deps: WhatsAppDeps,
  webURL: string,
  input: Callback,
): Promise<string> {
  const back = backTo(webURL, "instagram")
  const login = await takeLogin(ownerDb, deps, "instagram", input.state)
  if (!login) return back(null, {})
  const fail = (code: LoginErrorCode) => back(login.storeId, { error: code })
  if (login.expired) return fail("expired")
  if (input.error || !input.code) return fail(refusedCode(input))
  const app = deps.instagramApp
  const key = deps.secretsKey
  if (!app || !key || !deps.apiURL) return fail("not_enabled")
  const graphVersion = deps.app?.graphVersion ?? deps.graphVersion ?? "v25.0"
  try {
    // Antes de hablar con Meta: la persona sigue pudiendo cambiar la configuración.
    await inStore(appDb, personOf(login.userId), login.storeId, "settings", async () => {})
    const account = await completeInstagramLoginCode(
      { ...app, graphVersion },
      { code: input.code, redirectUri: redirectUri(deps, "instagram") },
      deps,
    )
    if (
      account.grantedPermissions &&
      !account.grantedPermissions.includes("instagram_business_manage_messages")
    )
      return fail("missing_permission")
    const [taken] = await ownerDb
      .select({ storeId: socialConnection.storeId })
      .from(socialConnection)
      .where(
        and(
          eq(socialConnection.channel, "instagram"),
          eq(socialConnection.accountId, account.userId),
          ne(socialConnection.storeId, login.storeId),
        ),
      )
    if (taken) return fail("taken")
    await subscribeAppToInstagram({ graphVersion }, account.accessToken, deps)
    const now = deps.now?.() ?? new Date()
    await inStore(appDb, personOf(login.userId), login.storeId, "settings", async (tx) => {
      await lockSettings(tx, login.storeId)
      await saveLine(tx, login.storeId, "instagram", {
        accountId: account.userId,
        appId: app.appId,
        displayName: account.username ? `@${account.username}` : account.userId,
        connectedBy: login.userId,
        scopes: account.grantedPermissions ?? [],
        accessTokenEnc: sealSecret(
          key,
          socialContext(login.storeId, "instagram"),
          JSON.stringify({ accessToken: account.accessToken }),
        ),
        via: "instagram",
        connectedWith: "button",
        tokenExpiresAt: new Date(
          now.getTime() + (account.expiresInSeconds ?? 60 * 24 * 3600) * 1000,
        ),
      })
    })
    return back(login.storeId, { connected: "1" })
  } catch (error) {
    if (uniqueViolation(error, "social_connection_account_key")) return fail("taken")
    console.warn(
      "gestoria-api: la vuelta de Instagram no conectó",
      error instanceof Error ? error.message : error,
    )
    return fail(errorCodeOf(error))
  }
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
 * La vuelta de Facebook (Messenger): las páginas que marcó quedan 10 minutos para elegir una
 * (`?choose=`). Si era dar permiso de publicar a la página que ya está conectada, se pone al día su
 * clave y sus permisos (`?connected=1`).
 */
export async function finishPagesLogin(
  appDb: Db,
  ownerDb: Db,
  deps: WhatsAppDeps,
  webURL: string,
  input: Callback,
): Promise<string> {
  const back = backTo(webURL, "messenger")
  const login = await takeLogin(ownerDb, deps, "messenger", input.state)
  if (!login) return back(null, {})
  const fail = (code: LoginErrorCode) => back(login.storeId, { error: code })
  if (login.expired) return fail("expired")
  if (input.error || !input.code) return fail(refusedCode(input))
  const app = deps.app
  const key = deps.secretsKey
  if (!app || !key || !deps.apiURL) return fail("not_enabled")
  const person = personOf(login.userId)
  try {
    await inStore(appDb, person, login.storeId, "settings", async () => {})
    const userToken = await exchangePagesCode(
      app,
      { code: input.code, redirectUri: redirectUri(deps, "messenger") },
      deps,
    )
    const pages = await listSharedPages(app, userToken, deps)
    if (pages.length === 0) return fail("no_pages")
    if (login.publish) {
      const updated = await refreshPageLines(appDb, person, login.storeId, pages, deps)
      if (updated) return back(login.storeId, { connected: "1" })
    }
    const now = deps.now?.() ?? new Date()
    const [selection] = await ownerDb
      .insert(socialPageSelection)
      .values({
        storeId: login.storeId,
        userId: login.userId,
        pagesEnc: sealSecret(key, selectionContext(login.storeId), JSON.stringify(pages)),
        expiresAt: new Date(now.getTime() + LOGIN_TTL_MS),
      })
      .returning({ id: socialPageSelection.id })
    return back(login.storeId, { choose: selection!.id })
  } catch (error) {
    console.warn(
      "gestoria-api: la vuelta de Facebook no conectó",
      error instanceof Error ? error.message : error,
    )
    return fail(errorCodeOf(error))
  }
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
  const read = (instagramId?: string) =>
    readFacebookPermissions(
      { fetch: deps.fetch, token: `${app.appId}|${app.appSecret}` },
      page.accessToken,
      { pageId: page.id, ...(instagramId && { instagramId }) },
    )
      .then((r) => r.granted)
      .catch(() => [] as string[])
  const [pageScopes, instagramScopes] = await Promise.all([
    read(),
    withInstagram ? read(page.instagram!.id) : Promise.resolve([] as string[]),
  ])
  // Un solo uso: se toma antes de guardar (si dos lo eligen a la vez, solo uno sigue).
  const [used] = await ownerDb
    .delete(socialPageSelection)
    .where(
      and(eq(socialPageSelection.id, selectionId), eq(socialPageSelection.userId, person.userId)),
    )
    .returning({ id: socialPageSelection.id })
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
    if (uniqueViolation(error, "social_connection_account_key")) throw taken()
    throw error
  }
  return { connected }
}
