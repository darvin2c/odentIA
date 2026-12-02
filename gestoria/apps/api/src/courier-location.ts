import { createHash, randomBytes } from "node:crypto"
import type { Db } from "@gestoria/db"
import { sql } from "drizzle-orm"
import { z } from "zod"
import { StoreError } from "./stores.js"

export const tripInput = z.object({
  device: z.uuid(),
  action: z.enum(["start", "refresh", "pause", "resume", "end"]),
  reason: z.enum(["lunch", "personal", "none"]).default("none"),
  version: z.number().int().positive(),
})
export const locationInput = z.object({
  lat: z.number().min(-90).max(90),
  lng: z.number().min(-180).max(180),
  accuracy: z.number().nonnegative(),
  recordedAt: z.iso.datetime(),
  batteryLow: z.boolean(),
  mocked: z.boolean(),
  version: z.number().int().positive(),
})
const digest = (key: string) => createHash("sha256").update(key).digest("hex")
const ended = () => new StoreError(403, "TRIP_ENDED", "Este celular ya no comparte ubicación.")

/**
 * Lo que vale el token de ubicación. Solo manda puntos y otro se pide con la sesión de la cuenta
 * (`refresh`): una sesión cerrada deja de compartir en pocos minutos.
 */
export const TOKEN_MS = 5 * 60_000

/**
 * Los primeros 4 bytes son su vencimiento en segundos y los 28 restantes, azar. La huella guardada
 * cubre el token entero: cambiar el vencimiento lo invalida.
 */
export function tripToken(until: number) {
  const bytes = randomBytes(32)
  bytes.writeUInt32BE(Math.floor(until / 1000))
  return bytes.toString("base64url")
}
export function tokenCurrent(token: string, now = Date.now()) {
  return /^[\w-]{43}$/.test(token) && Buffer.from(token, "base64url").readUInt32BE() * 1000 > now
}

export async function changeTrip(db: Db, user: string, input: z.infer<typeof tripInput>) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select user_id from account_copy where user_id=${user} for update`)
    const [old] = await tx.execute<{
      id: string
      device: string
      paused: boolean
      expired: boolean
    }>(sql`
      select id, device_id as device, paused_at is not null as paused, expires_at<=now() as expired from courier_trip
      where user_id=${user} and ended_at is null for update`)
    const stores = await tx.execute<{
      name: string
      cutoff: string
    }>(sql`select distinct store_name as name,
      ((current_timestamp at time zone time_zone)::date + time '23:00') at time zone time_zone as cutoff
      from courier_live_order where user_id=${user} and (now() at time zone time_zone)::time < time '23:00'
      order by cutoff`)
    if (
      old &&
      (old.device === input.device || input.action === "start") &&
      (old.expired || !stores.length || input.action === "end" || old.device !== input.device)
    ) {
      const why = old.expired
        ? "cutoff"
        : !stores.length
          ? "done"
          : input.action === "end"
            ? "signed_out"
            : "other_device"
      await tx.execute(
        sql`update courier_trip set ended_at=now(), end_reason=${why} where id=${old.id}`,
      )
    }
    if (!stores.length || input.action === "end") return { active: false as const }
    if (
      input.action === "refresh" &&
      (!old || old.paused || old.device !== input.device || old.expired)
    )
      throw ended()
    if (input.action === "pause") {
      if (!old || old.device !== input.device || old.expired) throw ended()
      await tx.execute(
        sql`update courier_trip set paused_at=now(), pause_reason=${input.reason} where id=${old.id}`,
      )
      return { active: false as const }
    }
    if (input.action === "resume" && (!old || old.device !== input.device || old.expired))
      throw ended()
    // `expires` es el cierre del viaje; el token vence antes.
    const expires = new Date(stores[0]!.cutoff).toISOString()
    const token = tripToken(Math.min(Date.now() + TOKEN_MS, Date.parse(expires)))
    await tx.execute(sql`insert into courier_trip(user_id, device_id, token_hash, expires_at)
      values(${user},${input.device},${digest(token)},${expires})
      on conflict (user_id) where ended_at is null do update set token_hash=excluded.token_hash,
      expires_at=least(courier_trip.expires_at,excluded.expires_at), paused_at=null, pause_reason=null`)
    return { active: true as const, token, expires, stores: stores.map((s) => s.name) }
  })
}

export function meters(a: { lat: number; lng: number }, b: { lat: number; lng: number }) {
  const rad = Math.PI / 180
  const h =
    Math.sin(((b.lat - a.lat) * rad) / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(((b.lng - a.lng) * rad) / 2) ** 2
  return 12742000 * Math.asin(Math.min(1, Math.sqrt(h)))
}

export async function recordLocation(db: Db, token: string, point: z.infer<typeof locationInput>) {
  if (!tokenCurrent(token)) throw ended()
  return db.transaction(async (tx) => {
    const [trip] = await tx.execute<{ id: string; user_id: string; paused_at: string | null }>(sql`
      select id,user_id,paused_at from courier_trip t where token_hash=${digest(token)}
      and ended_at is null and expires_at>now() and exists(select 1 from courier_live_order o where o.user_id=t.user_id)
      for update`)
    if (!trip || trip.paused_at) throw ended()
    const at = Date.parse(point.recordedAt)
    if (Math.abs(Date.now() - at) > 120000 || point.accuracy > 1000) return
    const [last] = await tx.execute<{ lat: number; lng: number; recorded_at: string }>(sql`
      select lat,lng,recorded_at from courier_position where user_id=${trip.user_id}`)
    if (last) {
      const seconds = (at - new Date(last.recorded_at).getTime()) / 1000
      if (seconds <= 0 || meters(last, point) / seconds > 150 / 3.6) return
    }
    await tx.execute(sql`insert into courier_position(user_id,trip_id,lat,lng,accuracy_m,battery_low,mocked,app_version,recorded_at)
      values(${trip.user_id},${trip.id},${point.lat},${point.lng},${point.accuracy},${point.batteryLow},${point.mocked},${point.version},${point.recordedAt})
      on conflict(user_id) do update set trip_id=excluded.trip_id,lat=excluded.lat,lng=excluded.lng,
      accuracy_m=excluded.accuracy_m,battery_low=excluded.battery_low,mocked=excluded.mocked,
      app_version=excluded.app_version,recorded_at=excluded.recorded_at,received_at=now()`)
  })
}

export async function cleanTrips(db: Db) {
  await db.execute(sql`update courier_trip t set ended_at=now(), end_reason=case when expires_at<=now() then 'cutoff' else 'done' end
    where ended_at is null and (expires_at<=now() or not exists(select 1 from courier_live_order o where o.user_id=t.user_id))`)
  await db.execute(sql`delete from courier_trip where ended_at<now()-interval '30 days'`)
}
export async function tripState(db: Db, user: string, device: string) {
  const [trip] = await db.execute<{
    mode: "other" | "on" | "paused"
    pausedAt: string | null
  }>(sql`select
    case when device_id<>${device} then 'other' when paused_at is not null then 'paused' else 'on' end as mode,
    paused_at as "pausedAt"
    from courier_trip t where user_id=${user} and ended_at is null and expires_at>now()
    and exists(select 1 from courier_live_order o where o.user_id=t.user_id)`)
  // Desde cuándo está en pausa: la app dice «en pausa desde las 3:20 p. m.».
  const pausedAt =
    trip?.mode === "paused" && trip.pausedAt ? new Date(trip.pausedAt).toISOString() : null
  return { mode: trip?.mode ?? "off", pausedAt }
}
