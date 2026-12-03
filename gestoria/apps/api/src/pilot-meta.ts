import { randomBytes } from "node:crypto"
import { type Db, socialConnection, storeMetaApp, storeWhatsapp } from "@gestoria/db"
import { and, eq, sql } from "drizzle-orm"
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

export async function lockSettings(tx: Db, storeId: string) {
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${"meta-app:" + storeId}))`)
}

async function requireDisconnected(tx: Db, storeId: string) {
  await lockSettings(tx, storeId)
  // Solo lo conectado con la app propia (sus claves): lo del botón usa la app de gestorIA.
  const [line] = await tx
    .select({ id: storeWhatsapp.storeId })
    .from(storeWhatsapp)
    .where(and(eq(storeWhatsapp.storeId, storeId), eq(storeWhatsapp.connectedWith, "keys")))
  const [social] = await tx
    .select({ channel: socialConnection.channel })
    .from(socialConnection)
    .where(
      and(eq(socialConnection.storeId, storeId), eq(socialConnection.connectedWith, "own_app")),
    )
    .limit(1)
  if (line || social)
    throw new StoreError(
      409,
      "CONNECTED",
      "Desconecta los canales de la tienda antes de cambiar la aplicación",
    )
}

export async function removePilot(db: Db, person: Person, storeId: string) {
  return inStore(db, person, storeId, "settings", async (tx) => {
    await requireDisconnected(tx, storeId)
    await tx.delete(storeMetaApp).where(eq(storeMetaApp.storeId, storeId))
  })
}

// La validación con Meta ocurre fuera de la transacción. Conserva la aplicación que se validó.
export async function checkPilotVersion(tx: Db, storeId: string, version?: string) {
  await lockSettings(tx, storeId)
  const [row] = await tx
    .select({ version: storeMetaApp.verifyTokenEnc })
    .from(storeMetaApp)
    .where(eq(storeMetaApp.storeId, storeId))
  if (row?.version !== version)
    throw new StoreError(
      409,
      "META_APP_CHANGED",
      "La aplicación cambió. Vuelve a conectar el canal.",
    )
}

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
    await requireDisconnected(tx, storeId)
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

/**
 * La app propia de la tienda como la ve la pantalla: su estado, su id, la dirección de los avisos
 * y el código de verificación (el único secreto que vuelve: hay que pegarlo en Meta).
 */
export async function pilotStatus(
  db: Db,
  person: Person,
  storeId: string,
  deps: WhatsAppDeps,
): Promise<{
  state: "none" | "pending" | "verified"
  appId: string | null
  webhookUrl: string | null
  verifyToken: string | null
}> {
  const row = await inStore(db, person, storeId, "settings", async (tx) => {
    const [found] = await tx.select().from(storeMetaApp).where(eq(storeMetaApp.storeId, storeId))
    return found ?? null
  })
  if (!row) return { state: "none", appId: null, webhookUrl: null, verifyToken: null }
  let verifyToken: string | null = null
  if (deps.secretsKey)
    try {
      verifyToken = openSecret(deps.secretsKey, storeId + ":meta:verify", row.verifyTokenEnc)
    } catch {
      verifyToken = null
    }
  return {
    state: row.verifiedAt ? "verified" : "pending",
    appId: row.appId,
    webhookUrl: deps.apiURL ? `${deps.apiURL.replace(/\/$/, "")}/webhooks/meta/${storeId}` : null,
    verifyToken,
  }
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
    version: row.verifyTokenEnc,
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
