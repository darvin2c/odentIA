import { type Db, storePaymentMethod } from "@gestoria/db"
import { and, eq, inArray } from "drizzle-orm"

/**
 * Si la tienda tiene con qué cobrar en la puerta: efectivo o POS encendido (UN/CEFACT 4461: 10 y 48).
 * La única cuenta: la usan Entregas (`delivery.ts`) y Cobros (`on-delivery.ts`) para el mismo aviso.
 * Va sola para que ninguno de los dos tenga que importar al otro.
 */
export async function hasDoorMethodIn(tx: Db, storeId: string): Promise<boolean> {
  const [found] = await tx
    .select({ id: storePaymentMethod.id })
    .from(storePaymentMethod)
    .where(
      and(
        eq(storePaymentMethod.storeId, storeId),
        eq(storePaymentMethod.isActive, true),
        eq(storePaymentMethod.collection, "on_delivery"),
        inArray(storePaymentMethod.typeCode, ["10", "48"]),
      ),
    )
    .limit(1)
  return Boolean(found)
}
