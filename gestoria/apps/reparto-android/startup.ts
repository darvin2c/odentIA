import type { CourierDay, CourierMe } from "../api/src/courier-view"
import { discard, keep, openVault, recall } from "./vault"

/** Quién entró y su lista de hoy, para que la app abra sin esperar al servidor (ADR 0253). */
export type Identity = { id: string; me: CourierMe }
export type SavedDays = { savedAt: number; days: CourierDay[] }
export type Opening = Identity & { saved?: SavedDays }

export function rememberIdentity(identity: Identity): Promise<void> {
  openVault(identity.id)
  return keep("identity", identity.id, { id: identity.id, me: identity.me })
}

export function rememberDays(who: string, days: CourierDay[], now = Date.now()): Promise<void> {
  return keep("today", who, { savedAt: now, days } satisfies SavedDays)
}

export const forgetDays = () => discard("today")

/** La lista vale el mismo día en que se guardó, según el reloj del celular. */
export function stillToday(savedAt: number, now: number): boolean {
  return savedAt <= now && new Date(savedAt).toDateString() === new Date(now).toDateString()
}

export function parseIdentity(found: unknown, who: string): Identity | null {
  const identity = found as Partial<Identity> | null
  return identity?.id === who && identity.me?.person?.email && Array.isArray(identity.me.stores)
    ? (identity as Identity)
    : null
}

export function parseDays(found: unknown, now: number): SavedDays | null {
  const saved = found as Partial<SavedDays> | null
  return typeof saved?.savedAt === "number" &&
    Array.isArray(saved.days) &&
    stillToday(saved.savedAt, now)
    ? (saved as SavedDays)
    : null
}

/** Lo guardado del dueño del celular; null si no hay nada que le sirva. */
export async function remembered(who: string, now = Date.now()): Promise<Opening | null> {
  const identity = parseIdentity(await recall("identity", who), who)
  if (!identity) return null
  openVault(who)
  const found = await recall("today", who)
  const saved = parseDays(found, now)
  if (found && !saved) forgetDays()
  return saved ? { ...identity, saved } : identity
}
