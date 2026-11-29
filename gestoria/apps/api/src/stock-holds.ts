import { type Db, stockMovement } from "@gestoria/db"
import { type SQL, sql } from "drizzle-orm"

/**
 * Separar lo que lleva un pedido por pagar (lienzo de Pedidos, tablero 5; ADR 0241). El stock baja
 * con el kardex al pagar (decisión 3 de B4); mientras tanto, lo de un pedido por pagar queda
 * separado: no se le vende a otra clienta hasta que vence (`sale_order.held_until`). Separar no mueve
 * el kardex: lo que se puede vender es el stock menos lo separado, y esa cuenta vive solo aquí. La
 * usan cotizar, armar el pedido (el equipo y Sofi), «Para vender» y lo que Sofi ve del catálogo.
 *
 * - Separa un pedido por pagar hasta su vencimiento, y uno que espera que una persona confirme su
 *   captura mientras espera (no vence: el dinero puede estar en camino).
 * - Al vencer sin pago, la vuelta de gestorIA lo anula sola (`automations.ts`): lo separado se libera.
 * - Los pedidos de «Probar a Sofi», los que se pagan al recibir y los de antes no separan.
 */

/** Cuánto separa un pedido por pagar. */
export const HOLD_MS = 24 * 3_600_000

/**
 * Hasta cuándo separa un pedido que se anota ahora: 24 horas, o lo que vale su precio negociado si
 * vence antes (la clienta oyó esa hora). Así el link, lo separado y el precio vencen juntos.
 */
export function holdUntil(now: Date, priceExpiresAt: Date | null): Date {
  const day = new Date(now.getTime() + HOLD_MS)
  return priceExpiresAt && priceExpiresAt < day ? priceExpiresAt : day
}

/** Si un pedido (`o`, el alias de `sale_order`) separa lo que lleva en ese momento. */
export function holdsSql(o: string, now: Date): SQL {
  const a = sql.raw(o)
  return sql`(${a}.test = false and ${a}.held_until is not null and (
    ${a}.state = 'por_confirmar' or (${a}.state = 'por_pagar' and ${a}.held_until > ${now.toISOString()}::timestamptz)))`
}

/** Lo separado ahora de cada variante de la tienda, por los pedidos que separan (o solo esas). */
export async function heldIn(
  tx: Db,
  storeId: string,
  now: Date,
  options: { variantIds?: string[] } = {},
): Promise<Map<string, number>> {
  if (options.variantIds && options.variantIds.length === 0) return new Map()
  const rows = await tx.execute<{ variant_id: string; held: number }>(sql`
    select l.variant_id, sum(l.quantity)::int as held
    from sale_order_line l join sale_order o on o.id = l.order_id
    where o.store_id = ${storeId} and ${holdsSql("o", now)}
      ${
        options.variantIds
          ? sql`and l.variant_id in (${sql.join(
              options.variantIds.map((id) => sql`${id}::uuid`),
              sql`, `,
            )})`
          : sql``
      }
    group by l.variant_id`)
  return new Map([...rows].map((row) => [row.variant_id, Number(row.held)]))
}

/** Lo que se puede vender de una variante: su stock menos lo separado, nunca menos de 0. */
export const availableOf = (stock: number, held: number) => Math.max(0, stock - held)

/**
 * Para el banco de Sofi (`sofi/eval-sofi.ts`), donde todos los casos van en la misma tienda: repone
 * con una entrada lo que separaron los casos anteriores, para que cada caso vea el stock que se
 * sembró. `restocked` guarda lo ya repuesto de cada variante: solo se repone lo nuevo. Devuelve
 * cuántas unidades repuso. No es para una tienda de verdad.
 */
export async function restockHeldIn(
  owner: Db,
  storeId: string,
  now: Date,
  restocked: Map<string, number>,
): Promise<number> {
  let added = 0
  for (const [variantId, held] of await heldIn(owner, storeId, now)) {
    const missing = held - (restocked.get(variantId) ?? 0)
    if (missing <= 0) continue
    await owner
      .insert(stockMovement)
      .values({ storeId, variantId, kind: "entrada", quantity: missing, actorUserId: "banco" })
    restocked.set(variantId, held)
    added += missing
  }
  return added
}
