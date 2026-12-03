import { type Db, socialConnection, storeWhatsapp } from "@gestoria/db"
import {
  ConnectionRejectedError,
  MetaSignupError,
  refreshInstagramLoginToken,
  refreshSignupToken,
} from "@odentia/channels"
import { and, eq, isNotNull, isNull, lt } from "drizzle-orm"
import { markSocialLost, probeSocial } from "./meta-lost.js"
import { openSecret, sealSecret } from "./secrets.js"
import { socialContext } from "./social-channels.js"
import { markLost, type WhatsAppDeps } from "./whatsapp.js"

/** Se renueva la clave a la que le quedan menos de estos días. */
const RENEW_BEFORE_MS = 30 * 24 * 3_600_000

/**
 * La vuelta de las claves que vencen (cada hora, un servidor a la vez): la de Instagram Login (60
 * días, se renueva con ella misma) y la de WhatsApp de «Conectar con Facebook» si Meta dijo que
 * vence. Si Meta ya no acepta la de Instagram, se cayó; si la de WhatsApp no se renueva y ya
 * venció, también. Lo que Meta no contesta se reintenta en la vuelta siguiente (renovar no tiene
 * efecto para la clienta: repetirlo no duplica nada).
 */
export async function renewMetaTokens(ownerDb: Db, deps: WhatsAppDeps) {
  const run = { renewed: 0, lost: 0, failed: 0 }
  const key = deps.secretsKey
  if (!key) return run
  const now = deps.now?.() ?? new Date()
  const soon = new Date(now.getTime() + RENEW_BEFORE_MS)

  const instagram = await ownerDb
    .select()
    .from(socialConnection)
    .where(
      and(
        eq(socialConnection.channel, "instagram"),
        eq(socialConnection.via, "instagram"),
        isNull(socialConnection.lostAt),
        isNotNull(socialConnection.tokenExpiresAt),
        lt(socialConnection.tokenExpiresAt, soon),
      ),
    )
  for (const row of instagram) {
    const context = socialContext(row.storeId, "instagram")
    let currentToken = ""
    try {
      const { accessToken } = JSON.parse(openSecret(key, context, row.accessTokenEnc)) as {
        accessToken: string
      }
      currentToken = accessToken
      const fresh = await refreshInstagramLoginToken(accessToken, { fetch: deps.fetch })
      await ownerDb
        .update(socialConnection)
        .set({
          accessTokenEnc: sealSecret(
            key,
            context,
            JSON.stringify({ accessToken: fresh.accessToken }),
          ),
          tokenExpiresAt: new Date(
            now.getTime() + (fresh.expiresInSeconds ?? 60 * 24 * 3600) * 1000,
          ),
        })
        .where(
          and(
            eq(socialConnection.storeId, row.storeId),
            eq(socialConnection.channel, "instagram"),
            eq(socialConnection.connectedAt, row.connectedAt),
          ),
        )
      run.renewed++
    } catch (error) {
      // Se cayó solo si Meta lo dice con su código o si la clave ya venció: un límite de ritmo
      // u otro error se reintenta en la vuelta siguiente.
      const expired = Boolean(row.tokenExpiresAt && row.tokenExpiresAt <= now)
      const reason =
        error instanceof ConnectionRejectedError && currentToken
          ? ((await probeSocial(
              {
                host: "instagram",
                graphVersion: deps.app?.graphVersion ?? deps.graphVersion ?? "v25.0",
                path: "me?fields=user_id",
                token: currentToken,
              },
              deps.fetch,
            )) ?? (expired ? "token" : null))
          : expired
            ? "token"
            : null
      if (reason) {
        await markSocialLost(ownerDb, row.storeId, "instagram", reason, row.connectedAt)
        run.lost++
      } else run.failed++
    }
  }

  const app = deps.app
  if (!app) return run
  const numbers = await ownerDb
    .select()
    .from(storeWhatsapp)
    .where(
      and(
        eq(storeWhatsapp.connectedWith, "facebook"),
        isNull(storeWhatsapp.lostAt),
        isNotNull(storeWhatsapp.tokenExpiresAt),
        lt(storeWhatsapp.tokenExpiresAt, soon),
      ),
    )
  for (const row of numbers) {
    try {
      const token = openSecret(key, row.storeId, row.accessTokenEnc)
      const fresh = await refreshSignupToken(app, token, { fetch: deps.fetch })
      await ownerDb
        .update(storeWhatsapp)
        .set({
          accessTokenEnc: sealSecret(key, row.storeId, fresh.token),
          hint: fresh.token.slice(-4),
          tokenExpiresAt: fresh.expiresInSeconds
            ? new Date(now.getTime() + fresh.expiresInSeconds * 1000)
            : null,
        })
        .where(
          and(
            eq(storeWhatsapp.storeId, row.storeId),
            eq(storeWhatsapp.connectedAt, row.connectedAt),
          ),
        )
      run.renewed++
    } catch (error) {
      // Meta no dice si esa clave se renueva así: solo se cae si ya venció.
      if (
        error instanceof MetaSignupError &&
        !error.transient &&
        row.tokenExpiresAt &&
        row.tokenExpiresAt <= now
      ) {
        await markLost(ownerDb, row.storeId, "token")
        run.lost++
      } else run.failed++
    }
  }
  return run
}
