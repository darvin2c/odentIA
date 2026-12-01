import { type Db, product, promotion, promotionItem } from "@gestoria/db"
import { and, eq } from "drizzle-orm"

/**
 * Las promociones de Calzados Rosa (lienzo «Crear productos y promociones», tableros 05 y 06): una
 * activa de porcentaje («Semana de sandalias», de `seed-catalog.ts`), una programada («Adelanto de
 * verano», de `seed-campaigns.ts`), una relámpago con tope y plazo para pagar, y una terminada.
 * Cada producto está en una sola por vez (D11). Solo para desarrollo y demostraciones, como el
 * resto de `seed.ts`; se agregan una vez: si ya están, no las toca.
 */
const HOUR = 3_600_000

/**
 * El último minuto de hoy en Lima (UTC-5, sin horario de verano): la relámpago de la demo no pasa
 * de medianoche, porque mañana empieza el «Adelanto de verano» de los mismos botines (D11).
 */
const endOfLimaDay = (now: number) => {
  const lima = new Date(now - 5 * HOUR)
  return Date.UTC(lima.getUTCFullYear(), lima.getUTCMonth(), lima.getUTCDate() + 1, 5) - 60_000
}

export async function seedDemoPromotions(tx: Db, storeId: string): Promise<void> {
  const [already] = await tx
    .select({ id: promotion.id })
    .from(promotion)
    .where(and(eq(promotion.storeId, storeId), eq(promotion.name, "Relámpago botines")))
  if (already) return
  const find = async (name: string) => {
    const [row] = await tx
      .select({ id: product.id })
      .from(product)
      .where(and(eq(product.storeId, storeId), eq(product.name, name)))
    return row?.id ?? null
  }
  const now = Date.now()
  const [boot, sneaker] = [await find("Botín de cuero marrón"), await find("Zapatilla urbana")]
  // La relámpago: precio especial con contador, tope de pares y 30 minutos para pagar. Va sobre un
  // producto con stock (el Mocasín está agotado y la vitrina no lo muestra).
  if (boot) {
    const [flash] = await tx
      .insert(promotion)
      .values({
        storeId,
        name: "Relámpago botines",
        kind: "price",
        value: 17900,
        startsAt: new Date(now - HOUR),
        endsAt: new Date(Math.min(now + 3 * HOUR, endOfLimaDay(now))),
        flash: true,
        unitLimit: 6,
        payMinutes: 30,
        createdBy: "semilla-rosa",
      })
      .returning({ id: promotion.id })
    await tx.insert(promotionItem).values({ storeId, promotionId: flash!.id, productId: boot })
  }
  // La terminada: un Cyber de hace dos semanas, ya fuera de lo vigente.
  if (sneaker) {
    const [past] = await tx
      .insert(promotion)
      .values({
        storeId,
        // Terminada hace un mes: no pisa la semana anterior de «Cyber zapatillas» (Te quedó).
        name: "Zapatillas de fiestas patrias",
        kind: "percent",
        value: 15,
        startsAt: new Date(now - 30 * 24 * HOUR),
        endsAt: new Date(now - 24 * 24 * HOUR),
        createdBy: "semilla-rosa",
      })
      .returning({ id: promotion.id })
    await tx.insert(promotionItem).values({ storeId, promotionId: past!.id, productId: sneaker })
  }
}
