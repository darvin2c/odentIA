import { randomBytes } from "node:crypto"
import { type Db, socialConnection, storeMetaApp, storeWhatsapp } from "@gestoria/db"
import { and, eq } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { openSecret, sealSecret } from "./secrets.js"
import { inStore, StoreError } from "./stores.js"
import type { WhatsAppDeps } from "./whatsapp.js"

export const pilotInput = z.object({
  appId: z
    .string()
    .trim()
    .regex(/^\d{5,30}$/, "Pega el identificador de la aplicación"),
  appSecret: z.string().trim().min(16, "Pega la clave secreta entera").max(256),
})

export async function preparePilot(
  db: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof pilotInput>,
  deps: WhatsAppDeps,
) {
  return inStore(db, person, storeId, "settings", async (tx) => {
    const key = deps.secretsKey
    if (!key) throw new StoreError(503, "UNAVAILABLE", "Falta configurar el cifrado de las claves")
    const [line] = await tx
      .select({ id: storeWhatsapp.storeId })
      .from(storeWhatsapp)
      .where(eq(storeWhatsapp.storeId, storeId))
    const [social] = await tx
      .select({ channel: socialConnection.channel })
      .from(socialConnection)
      .where(eq(socialConnection.storeId, storeId))
      .limit(1)
    if (line || social)
      throw new StoreError(409, "CONNECTED", "Desconecta el número antes de cambiar su aplicación")
    const token = randomBytes(32).toString("base64url")
    const row = {
      appId: input.appId,
      appSecretEnc: sealSecret(key, storeId + ":meta:secret", input.appSecret),
      verifyTokenEnc: sealSecret(key, storeId + ":meta:verify", token),
      updatedBy: person.userId,
      verifiedAt: null,
    }
    await tx
      .insert(storeMetaApp)
      .values({ storeId, ...row })
      .onConflictDoUpdate({ target: storeMetaApp.storeId, set: row })
    return { webhookPath: `/webhooks/meta/${storeId}`, verifyToken: token }
  })
}

export async function pilotFor(db: Db, storeId: string, deps: WhatsAppDeps) {
  if (!deps.secretsKey || !z.uuid().safeParse(storeId).success) return null
  const [row] = await db.select().from(storeMetaApp).where(eq(storeMetaApp.storeId, storeId))
  if (!row) return null
  return {
    ...deps,
    storeId,
    app: {
      appId: row.appId,
      appSecret: openSecret(deps.secretsKey, storeId + ":meta:secret", row.appSecretEnc),
      graphVersion: deps.graphVersion ?? deps.app?.graphVersion ?? "v25.0",
    },
    verifyToken: openSecret(deps.secretsKey, storeId + ":meta:verify", row.verifyTokenEnc),
    verifiedAt: row.verifiedAt,
    markVerified: () =>
      db
        .update(storeMetaApp)
        .set({ verifiedAt: new Date() })
        .where(
          and(
            eq(storeMetaApp.storeId, storeId),
            eq(storeMetaApp.verifyTokenEnc, row.verifyTokenEnc),
          ),
        ),
  }
}
