import { type Db, product, type SoldReturnRule, storeReturnRule } from "@gestoria/db"
import { and, asc, eq, inArray } from "drizzle-orm"
import { type ReturnRule, soldRuleOf } from "./return-policy.js"

/**
 * «Productos con otra regla» en la base (lienzo «Cambios y devoluciones, de nuevo», tablero 05): la
 * lista de la tienda y la regla que se copia en cada línea al venderla, como la garantía. Va aparte de
 * `return-cases.ts` para que el pedido y el cambio la usen sin cargar los casos.
 */

/** Las reglas de «Productos con otra regla», en su orden, con el nombre del producto. */
export async function returnRulesIn(tx: Db, storeId: string): Promise<ReturnRule[]> {
  const rows = await tx
    .select({
      target: storeReturnRule.target,
      category: storeReturnRule.category,
      productId: storeReturnRule.productId,
      productName: product.name,
      groupKey: storeReturnRule.groupKey,
      kind: storeReturnRule.kind,
      days: storeReturnRule.days,
      condition: storeReturnRule.condition,
    })
    .from(storeReturnRule)
    .leftJoin(product, eq(product.id, storeReturnRule.productId))
    .where(eq(storeReturnRule.storeId, storeId))
    .orderBy(asc(storeReturnRule.position))
  return rows
}

/**
 * Las reglas de cada producto el día que se vende, para copiarlas en sus líneas (como la garantía):
 * cambiarlas después no toca lo ya vendido.
 */
export async function soldRulesIn(
  tx: Db,
  storeId: string,
  productIds: string[],
): Promise<Map<string, SoldReturnRule>> {
  const ids = [...new Set(productIds)]
  if (ids.length === 0) return new Map()
  const [rules, products] = await Promise.all([
    returnRulesIn(tx, storeId),
    tx
      .select({ id: product.id, name: product.name, category: product.category })
      .from(product)
      .where(and(eq(product.storeId, storeId), inArray(product.id, ids))),
  ])
  return new Map(
    products.map((p) => [
      p.id,
      soldRuleOf(rules, { productId: p.id, productName: p.name, category: p.category }),
    ]),
  )
}

