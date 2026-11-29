import { type Db, FAILED_TRIPS, store, storeEvent } from "@gestoria/db"
import { eq } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./cuenta.js"
import { inStore } from "./tiendas.js"

/**
 * «Reglas» de Entregas (lienzo «Entregas con un mapa real», decisiones 16 y 17): quién paga el
 * viaje fallido, en su cajón con «Guardar reglas». No se guarda con un toque: cambia lo que paga
 * la clienta.
 */

export const deliveryRulesSave = z
  .object({
    failedTrip: z.enum(FAILED_TRIPS),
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
