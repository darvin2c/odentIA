/**
 * Dejar sin repartidor lo que todavía no salió. Va aparte de `orders.ts` porque también lo usa
 * `stores.ts` (salir del equipo), que `orders.ts` ya importa: así no se importan entre sí.
 */
import { type Db, type OrderState, orderEvent, saleOrder } from "@gestoria/db"
import { and, eq, inArray } from "drizzle-orm"

/** Lo que todavía no salió. */
export const NOT_SHIPPED: OrderState[] = ["to_pay", "to_confirm", "to_ship"]

/**
 * Cuando la tienda saca a un repartidor (Equipo y repartidores, tablero 9) o a alguien del equipo:
 * lo que todavía no salió queda «sin repartidor» en Despachos, cada pedido con su línea en la
 * historia. Lo que ya va en camino sigue a su nombre: lo lleva encima y lo que cobró en la puerta
 * queda a su nombre. Devuelve cuántos pedidos quedaron sin repartidor.
 */
export async function unassignCourierIn(
  tx: Db,
  storeId: string,
  courierId: string,
  actorUserId: string,
): Promise<number> {
  const orders = await tx
    .update(saleOrder)
    .set({ courierId: null, packedAt: null, packedBy: null, updatedAt: new Date() })
    .where(
      and(
        eq(saleOrder.storeId, storeId),
        eq(saleOrder.courierId, courierId),
        inArray(saleOrder.state, NOT_SHIPPED),
      ),
    )
    .returning({ id: saleOrder.id })
  if (orders.length > 0)
    await tx.insert(orderEvent).values(
      orders.map((order) => ({
        storeId,
        orderId: order.id,
        actorUserId,
        action: "courier" as const,
        detail: { courier: "sin repartidor" },
      })),
    )
  return orders.length
}
