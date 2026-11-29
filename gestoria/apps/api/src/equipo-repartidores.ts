import {
  accountCopy,
  courierInvitation,
  courierProfile,
  type Db,
  store,
  storeCourier,
  storeEvent,
  storeMember,
} from "@gestoria/db"
import { and, asc, eq, isNull, sql } from "drizzle-orm"
import { z } from "zod"
import { e164, personName } from "./contacto.js"
import type { Person } from "./cuenta.js"
import { unassignCourierIn } from "./pedidos.js"
import { inStore, StoreError } from "./tiendas.js"

/**
 * Los repartidores en Equipo y repartidores (lienzo «gestorIA · Configuración, de nuevo», tablero
 * 9; ADR 0235): quién reparte para la tienda, su celular y lo que la tienda le paga por entrega.
 * Es de `equipo.gestionar` (el Dueño y el Administrador): Ventas y soporte no ven lo que se le paga.
 *
 * El repartidor es el mismo de Despachos (`store_courier`, ADR 0228): uno de fuera que la tienda
 * suma aquí o al escribir su nombre en Despachos, o una persona del equipo que ya llevó un pedido.
 * Lo que se le paga lo anota la tienda para saber cuánto le debe: gestorIA no le paga, no lo
 * descuenta de nada y no lo suma a ninguna cifra. Su cuenta y su app (gestorIA Reparto) llegan con
 * el tablero 23 del lienzo principal: el de fuera se invita con un link de un solo uso
 * (`reparto.ts`) y, al aceptarlo, queda enlazado a su cuenta en este mismo registro (ADR 0247).
 */

/** Lo que se le paga por entrega, en la unidad menor de la moneda de la tienda. Null: nada. */
const payCents = z
  .number()
  .int("Escribe el monto")
  .min(0, "El monto no puede ser negativo")
  .max(100_000_000, "Ese monto es demasiado alto")
  .nullable()

/**
 * Cuántas entregas lleva como mucho en una franja (Despachos, decisión 21). Null: sin cupo, y
 * entonces nada avisa que está lleno. Solo avisa: se le puede dar una más.
 */
const perSlot = z
  .number()
  .int("Escribe cuántas")
  .min(1, "Al menos 1")
  .max(99, "Hasta 99 por franja")
  .nullable()

export const courierAddInput = z.object({
  name: personName,
  phone: e164.nullable(),
  payCents,
  failedTripPaid: z.boolean(),
  perSlot: perSlot.default(null),
})

/** Lo que se cambia: del de fuera, todo; del equipo, solo su pago (su nombre es el de su cuenta). */
export const courierPatchInput = courierAddInput
  .omit({ perSlot: true })
  .partial()
  .extend({ perSlot: perSlot.optional() })

/** Un repartidor como lo ve quien gestiona el equipo. */
export interface CourierRow {
  id: string
  name: string
  /** Su cuenta: la de la persona del equipo o la del de fuera que usa gestorIA Reparto. */
  userId: string | null
  team: boolean
  /**
   * gestorIA Reparto (tablero 23): «usa» la app con su cuenta (del equipo o enlazado), o tiene una
   * invitación abierta (`invitedUntil`, y si se abrió el WhatsApp con ella); null, sin la app.
   */
  app: "usa" | "invitado" | null
  invitedUntil: string | null
  invitationShared: boolean
  /** Tiene foto en su perfil de gestorIA Reparto. */
  photo: boolean
  /** Su moto y su placa, como las puso en su perfil. */
  vehicle: string | null
  phone: string | null
  payCents: number | null
  failedTripPaid: boolean
  /** Cuántas lleva como mucho en una franja; null: sin cupo. */
  perSlot: number | null
}

/**
 * Los repartidores de la tienda: los de fuera que siguen activos y las personas del equipo que ya
 * tienen su repartidor (llevaron un pedido o se les fijó un pago). Primero los de fuera. Con
 * `courierId`, solo ese.
 */
export async function storeCouriersIn(
  tx: Db,
  storeId: string,
  courierId?: string,
): Promise<CourierRow[]> {
  const rows = await tx
    .select({
      id: storeCourier.id,
      name: storeCourier.name,
      account: accountCopy.name,
      userId: storeCourier.userId,
      phone: storeCourier.phone,
      payCents: storeCourier.payCents,
      failedTripPaid: storeCourier.failedTripPaid,
      linkedAt: storeCourier.linkedAt,
      member: storeMember.userId,
      invitedUntil: courierInvitation.expiresAt,
      sharedAt: courierInvitation.sharedAt,
      profileName: courierProfile.name,
      vehicle: courierProfile.vehicle,
      plate: courierProfile.plate,
      photoKey: courierProfile.photoKey,
      perSlot: storeCourier.perSlot,
    })
    .from(storeCourier)
    .leftJoin(accountCopy, eq(accountCopy.userId, storeCourier.userId))
    .leftJoin(courierProfile, eq(courierProfile.userId, storeCourier.userId))
    .leftJoin(
      courierInvitation,
      and(
        eq(courierInvitation.courierId, storeCourier.id),
        isNull(courierInvitation.acceptedAt),
        isNull(courierInvitation.revokedAt),
        sql`${courierInvitation.expiresAt} > now()`,
      ),
    )
    .leftJoin(
      storeMember,
      and(
        eq(storeMember.storeId, storeCourier.storeId),
        eq(storeMember.userId, storeCourier.userId),
      ),
    )
    .where(
      and(
        eq(storeCourier.storeId, storeId),
        courierId ? eq(storeCourier.id, courierId) : undefined,
        // Quien dejó el equipo deja de repartir: lo que llevó sigue con su nombre en sus pedidos. El
        // de fuera, mientras siga activo (con su cuenta enlazada o sin ella).
        sql`(${storeCourier.isActive} and (${storeCourier.userId} is null or ${storeCourier.linkedAt} is not null)) or ${storeMember.userId} is not null`,
      ),
    )
    .orderBy(asc(storeCourier.name))
  return rows
    .map((row) => ({
      id: row.id,
      // El de fuera sigue con el nombre que le puso la tienda; el del equipo, el de su cuenta.
      name: row.member !== null ? (row.account ?? row.name) : row.name,
      userId: row.userId,
      team: row.member !== null,
      phone: row.phone,
      payCents: row.payCents,
      failedTripPaid: row.failedTripPaid,
      app: row.userId !== null ? ("usa" as const) : row.invitedUntil ? ("invitado" as const) : null,
      invitedUntil: row.invitedUntil?.toISOString() ?? null,
      invitationShared: row.sharedAt !== null,
      photo: row.photoKey !== null,
      vehicle: row.profileName
        ? [row.vehicle, row.plate].filter(Boolean).join(" · ") || null
        : null,
      perSlot: row.perSlot,
    }))
    .sort((a, b) => Number(a.team) - Number(b.team))
}

/** La lista de Equipo y repartidores; la moneda del pago es la de la tienda. */
export async function storeCouriers(appDb: Db, person: Person, storeId: string) {
  return inStore(appDb, person, storeId, "equipo.gestionar", async (tx) => ({
    couriers: await storeCouriersIn(tx, storeId),
  }))
}

/** El que se acaba de guardar, como lo ve la pantalla. */
async function courierRowIn(tx: Db, storeId: string, courierId: string): Promise<CourierRow> {
  const [row] = await storeCouriersIn(tx, storeId, courierId)
  if (!row) throw new StoreError(404, "NOT_FOUND", "Ese repartidor ya no está")
  return row
}

/** Lo que se anota de un repartidor: su pago, en la moneda de la tienda (la unidad menor). */
async function payDetail(
  tx: Db,
  storeId: string,
  row: { payCents: number | null; failedTripPaid: boolean },
) {
  const [shop] = await tx
    .select({ currency: store.currency })
    .from(store)
    .where(eq(store.id, storeId))
  return {
    pagoPorEntrega: row.payCents === null ? null : { cents: row.payCents, moneda: shop?.currency },
    viajeFallidoSePaga: row.failedTripPaid,
  }
}

/** El nombre ya es de otro de fuera: uno de ahora o uno que la tienda sacó. */
const nameTaken = (field = "Ya tienes un repartidor con ese nombre") =>
  new StoreError(409, "NAME_TAKEN", "Ya tienes un repartidor con ese nombre", { name: field })

/**
 * El de fuera con ese nombre (sin mayúsculas ni espacios de más): el que no tiene cuenta, activo o
 * sacado, y el que usa gestorIA Reparto mientras siga activo (primero el activo).
 */
async function outsiderNamed(tx: Db, storeId: string, name: string) {
  const [row] = await tx
    .select({
      id: storeCourier.id,
      isActive: storeCourier.isActive,
      linked: sql<boolean>`${storeCourier.userId} is not null`,
    })
    .from(storeCourier)
    .where(
      and(
        eq(storeCourier.storeId, storeId),
        sql`(${storeCourier.userId} is null or (${storeCourier.linkedAt} is not null and ${storeCourier.isActive}))`,
        sql`lower(btrim(${storeCourier.name})) = lower(${name})`,
      ),
    )
    .orderBy(sql`${storeCourier.isActive} desc`)
    .limit(1)
    .for("update")
  return row ?? null
}

/**
 * «Agregar repartidor»: suma a alguien de fuera con su celular y su pago. Si la tienda ya lo tuvo
 * (el mismo nombre, sin mayúsculas ni espacios de más) y lo había sacado, vuelve el mismo, con lo
 * que llevó y cobró; si ya está, se dice.
 */
export async function addCourier(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof courierAddInput>,
) {
  return inStore(appDb, person, storeId, "equipo.gestionar", async (tx) => {
    const values = {
      phone: input.phone,
      payCents: input.payCents,
      failedTripPaid: input.failedTripPaid,
      perSlot: input.perSlot,
    }
    const found = await outsiderNamed(tx, storeId, input.name)
    if (found?.isActive) throw nameTaken()
    let id: string
    // Vuelve el mismo si no tenía cuenta; uno con cuenta que se fue vuelve solo con otra invitación.
    if (found && !found.linked) {
      await tx
        .update(storeCourier)
        .set({ ...values, name: input.name, isActive: true })
        .where(eq(storeCourier.id, found.id))
      id = found.id
    } else {
      const [created] = await tx
        .insert(storeCourier)
        .values({ storeId, name: input.name, createdBy: person.userId, ...values })
        .returning({ id: storeCourier.id })
      id = created!.id
    }
    await tx.insert(storeEvent).values({
      storeId,
      actorUserId: person.userId,
      action: "repartidor.agregado",
      subject: input.name,
      detail: await payDetail(tx, storeId, input),
    })
    return courierRowIn(tx, storeId, id)
  })
}

async function courierOf(tx: Db, storeId: string, courierId: string) {
  if (!z.uuid().safeParse(courierId).success)
    throw new StoreError(404, "NOT_FOUND", "Ese repartidor ya no está")
  const [found] = await tx
    .select({ courier: storeCourier, member: storeMember.userId })
    .from(storeCourier)
    .leftJoin(
      storeMember,
      and(
        eq(storeMember.storeId, storeCourier.storeId),
        eq(storeMember.userId, storeCourier.userId),
      ),
    )
    .where(and(eq(storeCourier.storeId, storeId), eq(storeCourier.id, courierId)))
    .for("update", { of: storeCourier })
  const row = found?.courier
  const outsider = found?.member === null
  if (!row || (outsider && !row.isActive))
    throw new StoreError(404, "NOT_FOUND", "Ese repartidor ya no está")
  if (outsider && row.userId !== null && row.linkedAt === null)
    throw new StoreError(404, "NOT_FOUND", "Esa persona ya no es del equipo")
  return { ...row, team: !outsider }
}

/** Cambia su pago y, si es de fuera, su nombre y su celular. */
export async function updateCourier(
  appDb: Db,
  person: Person,
  storeId: string,
  courierId: string,
  input: z.infer<typeof courierPatchInput>,
) {
  return inStore(appDb, person, storeId, "equipo.gestionar", async (tx) => {
    const row = await courierOf(tx, storeId, courierId)
    if (row.team && (input.name !== undefined || input.phone !== undefined))
      throw new StoreError(
        400,
        "VALIDATION_ERROR",
        "Es del equipo: su nombre y su celular son los de su cuenta",
      )
    if (
      input.name !== undefined &&
      input.name.toLowerCase() !== row.name.trim().toLowerCase() &&
      (await outsiderNamed(tx, storeId, input.name))
    )
      throw nameTaken(
        "Ese nombre ya es de otro repartidor, de ahora o de antes. Usa otro, o suma al de antes con «Agregar repartidor».",
      )
    const next = {
      name: input.name ?? row.name,
      phone: input.phone === undefined ? row.phone : input.phone,
      payCents: input.payCents === undefined ? row.payCents : input.payCents,
      failedTripPaid: input.failedTripPaid ?? row.failedTripPaid,
      perSlot: input.perSlot === undefined ? row.perSlot : input.perSlot,
    }
    await tx.update(storeCourier).set(next).where(eq(storeCourier.id, row.id))
    await tx.insert(storeEvent).values({
      storeId,
      actorUserId: person.userId,
      action: "repartidor.cambiado",
      subject: row.userId ?? row.name,
      detail: {
        ...(next.name !== row.name ? { antes: row.name, ahora: next.name } : {}),
        ...(next.phone !== row.phone ? { celular: "cambiado" } : {}),
        ...(next.perSlot !== row.perSlot ? { cupoPorFranja: next.perSlot } : {}),
        ...(await payDetail(tx, storeId, next)),
      },
    })
    return courierRowIn(tx, storeId, row.id)
  })
}

/**
 * «Sacar»: deja de ofrecerse en Despachos y lo que todavía no salió con él queda «sin
 * repartidor». No se borra: lo que llevó y cobró sigue con su nombre. A alguien del equipo no se
 * le saca de aquí: se le quita del equipo.
 */
export async function removeCourier(appDb: Db, person: Person, storeId: string, courierId: string) {
  return inStore(appDb, person, storeId, "equipo.gestionar", async (tx) => {
    const row = await courierOf(tx, storeId, courierId)
    if (row.team)
      throw new StoreError(
        409,
        "TEAM_COURIER",
        "Es del equipo: puede repartir mientras sea del equipo. Para que no reparta, no le asignes entregas.",
      )
    await tx.update(storeCourier).set({ isActive: false }).where(eq(storeCourier.id, row.id))
    // Su invitación abierta deja de servir: quien la abra ya no entra.
    await tx
      .update(courierInvitation)
      .set({ revokedAt: new Date(), revokedBy: person.userId })
      .where(
        and(
          eq(courierInvitation.courierId, row.id),
          isNull(courierInvitation.acceptedAt),
          isNull(courierInvitation.revokedAt),
        ),
      )
    const unassigned = await unassignCourierIn(tx, storeId, row.id, person.userId)
    await tx.insert(storeEvent).values({
      storeId,
      actorUserId: person.userId,
      action: "repartidor.quitado",
      subject: row.name,
      detail: { pedidosSinRepartidor: unassigned },
    })
    return { unassigned }
  })
}
