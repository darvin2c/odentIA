import { type Db, FAILED_TRIPS, store, storeDeliveryMethod, storeEvent } from "@gestoria/db"
import { and, eq } from "drizzle-orm"
import { z } from "zod"
import { STALE_MESSAGE } from "./configuracion.js"
import type { Person } from "./cuenta.js"
import { inStore, StoreError } from "./tiendas.js"

/**
 * «Reglas» de Entregas (lienzo «Entregas con un mapa real», decisiones 16 y 17): el envío gratis
 * desde un monto y en qué zonas vale, el pago al recibir por zona y quién paga el viaje fallido, en
 * un solo cajón con «Guardar reglas». Nada de esto se guarda con un toque: cambian el dinero o lo
 * que ve la clienta. Todo va en una transacción, sobre la versión del reparto que se vio.
 */

const positive = z
  .number()
  .int("Escribe un monto válido")
  .min(1, "Debe ser mayor que 0")
  .max(100_000_000)

export const deliveryRulesSave = z
  .object({
    failedTrip: z.enum(FAILED_TRIPS),
    /** El reparto por zona, si la tienda tiene uno; sin él, solo el viaje fallido. */
    fleet: z
      .object({
        id: z.uuid(),
        /** La versión que se vio (`updatedAt`): sobre una vieja no se pisa. */
        version: z.string(),
        freeFromCents: positive.nullable(),
        /** Las zonas, por su nombre, donde vale el envío gratis. */
        freeZones: z.array(z.string().max(60)).max(30),
        /** Las zonas, por su nombre, donde se puede pagar al recibir. */
        payZones: z.array(z.string().max(60)).max(30),
      })
      .strict()
      .nullable()
      .default(null),
  })
  .strict()

export async function saveDeliveryRules(
  appDb: Db,
  person: Person,
  storeId: string,
  input: z.infer<typeof deliveryRulesSave>,
) {
  return inStore(appDb, person, storeId, "configuracion", async (tx) => {
    const detail: Record<string, unknown> = {}
    const [shop] = await tx
      .select({ failedTrip: store.failedTrip })
      .from(store)
      .where(eq(store.id, storeId))
    if (shop && shop.failedTrip !== input.failedTrip) {
      await tx.update(store).set({ failedTrip: input.failedTrip }).where(eq(store.id, storeId))
      detail.failedTrip = input.failedTrip
    }
    if (input.fleet) {
      const { id, version, freeFromCents, freeZones, payZones } = input.fleet
      const [method] = await tx
        .select()
        .from(storeDeliveryMethod)
        .where(and(eq(storeDeliveryMethod.id, id), eq(storeDeliveryMethod.storeId, storeId)))
        .for("update")
      if (!method) throw new StoreError(404, "NOT_FOUND", "Esa forma de entrega ya no está")
      const names = new Set(method.zones.map((zone) => zone.name))
      if (
        method.cost !== "por_zona" ||
        Date.parse(version) !== method.updatedAt.getTime() ||
        [...freeZones, ...payZones].some((name) => !names.has(name))
      )
        throw new StoreError(409, "STALE", STALE_MESSAGE)
      const zones = method.zones.map((zone) => ({
        ...zone,
        freeShipping: freeZones.includes(zone.name),
        payOnDelivery: payZones.includes(zone.name),
      }))
      await tx
        .update(storeDeliveryMethod)
        .set({
          freeFromCents,
          zones,
          acceptsPayOnDelivery: zones.some((zone) => zone.payOnDelivery),
          updatedAt: new Date(),
        })
        .where(eq(storeDeliveryMethod.id, id))
      if (method.freeFromCents !== freeFromCents) detail.freeFromCents = freeFromCents
      const key = (list: string[]) => [...list].sort().join("|")
      const before = (flag: "freeShipping" | "payOnDelivery") =>
        method.zones.filter((zone) => zone[flag]).map((zone) => zone.name)
      if (key(before("freeShipping")) !== key(freeZones)) detail.freeZones = freeZones
      if (key(before("payOnDelivery")) !== key(payZones)) detail.payZones = payZones
    }
    if (Object.keys(detail).length > 0)
      await tx.insert(storeEvent).values({
        storeId,
        actorUserId: person.userId,
        action: "configuracion.entrega",
        subject: "Reglas de entrega",
        detail,
      })
    return { ok: true }
  })
}
