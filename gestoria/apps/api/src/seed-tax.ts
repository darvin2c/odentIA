import { type Db, saleOrder, taxConnection, taxDocument } from "@gestoria/db"
import { and, asc, eq } from "drizzle-orm"
import { dayIn } from "./time.js"

/** Ejemplos para recorrer la interfaz. La tienda de la demo no tiene llaves de emisión. */
export async function seedDemoTax(tx: Db, storeId: string) {
  await tx
    .insert(taxConnection)
    .values({
      storeId,
      enabledSince: new Date(0),
      certificateExpiresAt: new Date(Date.now() + 15 * 86_400_000),
    })
    .onConflictDoNothing()
  const [order] = await tx
    .select()
    .from(saleOrder)
    .where(
      and(
        eq(saleOrder.storeId, storeId),
        eq(saleOrder.state, "delivered"),
        eq(saleOrder.test, false),
      ),
    )
    .orderBy(asc(saleOrder.number))
    .limit(1)
  if (!order) return
  await tx
    .insert(taxDocument)
    .values({
      id: "d57a3eeb-8719-45ba-b324-8e9fe65ca300",
      storeId,
      orderId: order.id,
      live: true,
      kind: "receipt",
      state: "accepted",
      remoteId: "doc_demo",
      number: "B001-128",
      issueDate: dayIn("America/Lima"),
      totalCents: order.totalCents,
      payload: {
        series: "B001",
        currency: "PEN",
        items: [
          {
            description: "Calzado · ejemplo",
            quantity: 1,
            unit_price: (order.totalCents / 100).toFixed(2),
            price_includes_tax: true,
            tax_affectation: "10",
          },
        ],
      },
    })
    .onConflictDoNothing()
}
