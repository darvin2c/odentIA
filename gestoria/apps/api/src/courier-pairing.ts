/**
 * Agregar un repartidor, en persona: él muestra «Mi QR» en su app y la tienda lo escanea (o escribe
 * el código que sale debajo), ve su nombre y su foto y toca «Agregar», sin un segundo paso. No hay
 * invitaciones por correo, enlace ni WhatsApp.
 *
 * - El código lo genera y lo comprueba el servidor, no lleva datos de nadie, vence en
 *   `PAIRING_MINUTES` y sirve una vez; se guarda solo su huella. Pedir otro reemplaza el anterior.
 * - Mirar y agregar son de `team.manage`. Cada intento se anota antes de comprobar el código, en su
 *   propia transacción: uno rechazado también cuenta para el tope.
 * - La base no deja enlazar una cuenta de fuera si no es con ese código, usado en la misma
 *   transacción (`0122_courier_pairing.sql`), y ahí anota el aviso «Te agregó <tienda>».
 */
import { createHash, randomInt, randomUUID } from "node:crypto"
import {
  accountCopy,
  courierPairing,
  courierPairingAttempt,
  courierProfile,
  type Db,
  storeCourier,
  storeEvent,
  storeMember,
  withPerson,
} from "@gestoria/db"
import { and, eq, isNull, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import type { Storage } from "./files.js"
import { photoFile } from "./keys.js"
import { inStore, StoreError } from "./stores.js"
import { courierRowIn } from "./team-couriers.js"

/** Lo que vale un código. */
export const PAIRING_MINUTES = 5
/** La ventana del tope de intentos y lo más que prueban en ella una persona y una tienda. */
export const PAIRING_WINDOW_MINUTES = 10
export const PAIRING_TRIES_BY_PERSON = 20
export const PAIRING_TRIES_BY_STORE = 40

/** Sin 0, 1, I, L ni O: se dicta y se escribe a mano sin confundirlos. */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTUVWXYZ"
const CODE = new RegExp(`^[${ALPHABET}]{8}$`)

const codeHash = (code: string) => createHash("sha256").update(code).digest("hex")

/**
 * El código como llega: escaneado o escrito, con espacios, guiones o minúsculas. No se rechaza
 * aquí por su forma: uno mal escrito también es un intento.
 */
const code = z
  .string({ error: "Escribe el código" })
  .max(40, "Ese código es demasiado largo")
  .transform((value) => value.replace(/[\s-]/g, "").toUpperCase())

export const pairingPreviewInput = z.object({ code })
export const pairingAddInput = z.object({
  code,
  /** Uno de fuera que la tienda ya anotó sin app: queda con su cuenta, con lo que llevó y su pago. */
  courierId: z.uuid("Elige el repartidor").nullish(),
})

/** «Mi QR»: lo que la app del repartidor muestra. */
export interface CourierPairingCode {
  code: string
  expiresAt: string
}

/** Quién es, antes de agregarlo. */
export interface CourierPairingPreview {
  name: string
  /** La foto de su perfil (como `data:`) o la de su cuenta; null si no tiene. */
  photo: string | null
  /** Su moto con placa, como la puso. */
  vehicle: string | null
  /** Ya repartió para esta tienda con esta cuenta: vuelve el mismo. */
  previous: { name: string } | null
}

const invalid = () =>
  new StoreError(
    404,
    "PAIRING_INVALID",
    "Ese código no sirve: venció, ya se usó o está mal escrito. Pídele que muestre uno nuevo.",
  )

/** «Mi QR»: un código nuevo para la cuenta que pide; el anterior deja de servir. */
export async function createPairing(appDb: Db, person: Person): Promise<CourierPairingCode> {
  const value = Array.from({ length: 8 }, () => ALPHABET[randomInt(ALPHABET.length)]).join("")
  return withPerson(appDb, person, async (tx) => {
    const fresh = {
      codeHash: codeHash(value),
      createdAt: sql`now()`,
      expiresAt: sql.raw(`now() + interval '${PAIRING_MINUTES} minutes'`),
      usedAt: null,
      usedBy: null,
      usedStoreId: null,
      usedCourierId: null,
    }
    const [row] = await tx
      .insert(courierPairing)
      .values({ userId: person.userId, ...fresh })
      .onConflictDoUpdate({ target: courierPairing.userId, set: fresh })
      .returning({ expiresAt: courierPairing.expiresAt })
    return { code: value, expiresAt: row!.expiresAt.toISOString() }
  })
}

/**
 * Anota el intento antes de mirar el código y se guarda aunque después se rechace. De uno en uno
 * por persona y por tienda: dos a la vez no pasan el tope.
 */
async function countTry(appDb: Db, person: Person, storeId: string) {
  const allowed = await inStore(appDb, person, storeId, "team.manage", async (tx) => {
    for (const key of [`courier-pairing:person:${person.userId}`, `courier-pairing:${storeId}`])
      await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${key}, 0))`)
    const [tries] = await tx.execute<{ mine: number; ours: number }>(sql`
      select count(*) filter (where user_id = ${person.userId})::int as mine,
        count(*) filter (where store_id = ${storeId}::uuid)::int as ours
      from courier_pairing_attempt
      where created_at > now() - make_interval(mins => ${PAIRING_WINDOW_MINUTES}::int)
        and (user_id = ${person.userId} or store_id = ${storeId}::uuid)`)
    if (
      (tries?.mine ?? 0) >= PAIRING_TRIES_BY_PERSON ||
      (tries?.ours ?? 0) >= PAIRING_TRIES_BY_STORE
    )
      return false
    await tx.insert(courierPairingAttempt).values({ storeId, userId: person.userId })
    return true
  })
  if (!allowed)
    throw new StoreError(
      429,
      "TOO_MANY",
      `Demasiados intentos seguidos. Espera ${PAIRING_WINDOW_MINUTES} minutos y vuelve a probar.`,
    )
}

/** Un código vigente, dentro de la tienda: de quién es y si ya está en ella. No lo gasta. */
async function pairedIn(tx: Db, storeId: string, value: string) {
  if (!CODE.test(value)) throw invalid()
  const hash = codeHash(value)
  await tx.execute(sql`select set_config('app.pairing_code', ${hash}, true)`)
  const usable = and(
    eq(courierPairing.codeHash, hash),
    isNull(courierPairing.usedAt),
    sql`${courierPairing.expiresAt} > now()`,
  )
  const [pairing] = await tx
    .select({ userId: courierPairing.userId })
    .from(courierPairing)
    .where(usable)
  if (!pairing) throw invalid()
  const { userId } = pairing
  const [member] = await tx
    .select({ userId: storeMember.userId })
    .from(storeMember)
    .where(and(eq(storeMember.storeId, storeId), eq(storeMember.userId, userId)))
  if (member)
    throw new StoreError(
      409,
      "TEAM_MEMBER",
      "Es de tu equipo: elígelo al despachar, en Despachos. No hace falta agregarlo.",
    )
  const [previous] = await tx
    .select({
      id: storeCourier.id,
      name: storeCourier.name,
      isActive: storeCourier.isActive,
      linkedAt: storeCourier.linkedAt,
    })
    .from(storeCourier)
    .where(and(eq(storeCourier.storeId, storeId), eq(storeCourier.userId, userId)))
  if (previous?.isActive && previous.linkedAt)
    throw new StoreError(409, "ALREADY_COURIER", `${previous.name} ya reparte para tu tienda.`)
  const [account] = await tx
    .select({ name: accountCopy.name, image: accountCopy.image })
    .from(accountCopy)
    .where(eq(accountCopy.userId, userId))
  const [profile] = await tx
    .select()
    .from(courierProfile)
    .where(eq(courierProfile.userId, userId))
  const name = (profile?.name ?? account?.name ?? "").trim().slice(0, 80).trim()
  return {
    usable,
    userId,
    name: name || "Repartidor",
    image: account?.image ?? null,
    photoKey: profile?.photoKey ?? null,
    vehicle: profile ? [profile.vehicle, profile.plate].filter(Boolean).join(" · ") || null : null,
    previous: previous ?? null,
  }
}

/** Lo que la tienda ve antes de tocar «Agregar»: su nombre y su foto. */
export async function previewPairing(
  appDb: Db,
  storage: Storage | null | undefined,
  person: Person,
  storeId: string,
  input: z.infer<typeof pairingPreviewInput>,
): Promise<CourierPairingPreview> {
  await countTry(appDb, person, storeId)
  const found = await inStore(appDb, person, storeId, "team.manage", (tx) =>
    pairedIn(tx, storeId, input.code),
  )
  // La foto es una ayuda: si el bucket no responde, se ve con sus iniciales.
  const photo =
    found.photoKey && storage
      ? await storage.get(photoFile(found.photoKey, "thumbnail")).catch(() => null)
      : null
  return {
    name: found.name,
    photo: photo ? `data:image/webp;base64,${Buffer.from(photo).toString("base64")}` : found.image,
    vehicle: found.vehicle,
    previous: found.previous ? { name: found.previous.name } : null,
  }
}

/**
 * «Agregar»: gasta el código y enlaza su cuenta, todo o nada. Vuelve el mismo si ya repartió para
 * la tienda; si la tienda lo tenía anotado sin app y lo elige, queda en ese registro; si no, uno
 * nuevo. Nunca se busca por su celular ni por su nombre.
 */
export async function addPairedCourier(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof pairingAddInput>,
) {
  await countTry(appDb, person, storeId)
  return inStore(appDb, person, storeId, "team.manage", async (tx) => {
    const found = await pairedIn(tx, storeId, input.code)
    let existing: string | null = found.previous?.id ?? null
    if (input.courierId && input.courierId !== existing) {
      if (found.previous)
        throw new StoreError(
          409,
          "PREVIOUS_COURIER",
          `Esta persona ya repartió para tu tienda como ${found.previous.name}: agrégala sin elegir a otro.`,
        )
      const [row] = await tx
        .select({ id: storeCourier.id })
        .from(storeCourier)
        .where(
          and(
            eq(storeCourier.storeId, storeId),
            eq(storeCourier.id, input.courierId),
            isNull(storeCourier.userId),
            eq(storeCourier.isActive, true),
          ),
        )
        .for("update")
      if (!row)
        throw new StoreError(404, "NOT_FOUND", "Ese repartidor ya no está o ya usa la app")
      existing = row.id
    }
    const courierId = existing ?? randomUUID()
    const used = await tx
      .update(courierPairing)
      .set({
        usedAt: sql`now()`,
        usedBy: person.userId,
        usedStoreId: storeId,
        usedCourierId: courierId,
      })
      .where(found.usable)
      .returning({ userId: courierPairing.userId })
    // Otra tienda u otra pestaña lo gastó en este momento.
    if (used.length === 0) throw invalid()
    if (existing)
      await tx
        .update(storeCourier)
        .set({ userId: found.userId, isActive: true, linkedAt: sql`now()` })
        .where(eq(storeCourier.id, existing))
    else
      await tx.insert(storeCourier).values({
        id: courierId,
        storeId,
        name: found.name,
        userId: found.userId,
        createdBy: person.userId,
      })
    const courier = await courierRowIn(tx, storeId, courierId)
    await tx.insert(storeEvent).values({
      storeId,
      actorUserId: person.userId,
      action: "courier.joined",
      subject: courier.name,
      detail: { account: found.name },
    })
    return courier
  })
}
