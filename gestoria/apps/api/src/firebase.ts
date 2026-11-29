import { createHash } from "node:crypto"
import { type Db, withPerson } from "@gestoria/db"
import { sql } from "drizzle-orm"
import { importPKCS8, SignJWT } from "jose"
import { z } from "zod"
import type { Person } from "./account.js"
import { DEVICES_PER_PERSON, type PushDelivery } from "./notices.js"

/** Las altas de un celular Android que una cuenta puede pedir en la ventana: la app pide una al abrir. */
export const NATIVE_DEVICE_TRIES = 30
export const NATIVE_DEVICE_WINDOW_MS = 10 * 60_000

export const nativeDeviceInput = z.object({
  token: z
    .string()
    .min(16)
    .max(4096)
    .regex(/^[A-Za-z0-9_:-]+$/),
})

export async function nativeDevice(db: Db, person: Person, token: string, remove: boolean) {
  const endpoint = "fcm:" + createHash("sha256").update(token).digest("hex")
  if (!remove) {
    return db.transaction(async (raw) => {
      const tx = raw as unknown as Db
      // De una en una por persona: dos altas a la vez no pasan el tope.
      await tx.execute(
        sql`select pg_advisory_xact_lock(hashtextextended(${`push-device:${person.userId}`}, 0))`,
      )
      // `created_at` es la última vez que se anotó: el celular en uso no es el que se olvida.
      const [device] = await tx.execute<{
        id: string
      }>(sql`insert into push_device(user_id, app, endpoint, auth, p256dh, fcm_token, created_at)
        values (${person.userId}, 'reparto_android', ${endpoint}, '', '', ${token}, clock_timestamp())
        on conflict(endpoint) do update set user_id=excluded.user_id, created_at=excluded.created_at,
        id=case when push_device.user_id=excluded.user_id then push_device.id else gen_random_uuid() end,
        welcomed_at=case when push_device.user_id=excluded.user_id then push_device.welcomed_at else null end
        where push_device.app='reparto_android' returning id`)
      // El mismo tope de los avisos web: con más, se olvidan los más antiguos de esa persona.
      await tx.execute(sql`delete from push_device where user_id = ${person.userId} and id not in (
        select id from push_device where user_id = ${person.userId}
        order by created_at desc, id desc limit ${DEVICES_PER_PERSON})`)
      return device?.id
    })
  }
  await withPerson(db, person, async (tx) => {
    await tx.execute(
      sql`delete from push_device where endpoint = ${endpoint} and user_id = ${person.userId}`,
    )
  })
}

export function firebaseSender(config?: string) {
  if (!config) return null
  let raw: unknown
  try {
    raw = JSON.parse(config)
  } catch {
    console.warn("gestoria-api: revisa la configuración de Firebase; avisos Android apagados.")
    return null
  }
  const parsed = z
    .object({
      project_id: z.string().regex(/^[a-z0-9-]+$/),
      client_email: z.string().email(),
      private_key: z.string().min(1),
    })
    .safeParse(raw)
  if (!parsed.success) {
    console.warn("gestoria-api: faltan datos de Firebase; avisos Android apagados.")
    return null
  }
  const credentials = parsed.data
  let cached: { value: string; expires: number } | null = null
  async function access() {
    if (cached && cached.expires > Date.now()) return cached.value
    const audience = "https://oauth2.googleapis.com/token"
    const key = await importPKCS8(credentials.private_key, "RS256")
    const assertion = await new SignJWT({
      scope: "https://www.googleapis.com/auth/firebase.messaging",
    })
      .setProtectedHeader({ alg: "RS256" })
      .setIssuedAt()
      .setIssuer(credentials.client_email)
      .setAudience(audience)
      .setExpirationTime("1h")
      .sign(key)
    const response = await fetch(audience, {
      method: "POST",
      signal: AbortSignal.timeout(10000),
      body: new URLSearchParams({
        grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
        assertion,
      }),
    })
    if (!response.ok) throw new Error("Firebase no aceptó la credencial.")
    const { access_token, expires_in } = z
      .object({ access_token: z.string(), expires_in: z.number() })
      .parse(await response.json())
    cached = { value: access_token, expires: Date.now() + (expires_in - 60) * 1000 }
    return access_token
  }
  return async (delivery: PushDelivery, token: string) => {
    const response = await fetch(
      `https://fcm.googleapis.com/v1/projects/${credentials.project_id}/messages:send`,
      {
        method: "POST",
        signal: AbortSignal.timeout(10000),
        headers: { Authorization: `Bearer ${await access()}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          message: {
            token,
            data: {
              device: delivery.deviceId,
              noticeTitle: delivery.message.title,
              noticeBody: delivery.message.body,
            },
            android: { ttl: `${delivery.ttlSeconds}s`, priority: "high" },
          },
        }),
      },
    )
    if (!response.ok) {
      const error = (await response.json().catch(() => null)) as {
        error?: { details?: { errorCode?: string }[] }
      } | null
      if (error?.error?.details?.some((detail) => detail.errorCode === "UNREGISTERED"))
        return { gone: true }
      throw new Error("No se pudo confirmar el aviso de Firebase.")
    }
    return { gone: false }
  }
}
