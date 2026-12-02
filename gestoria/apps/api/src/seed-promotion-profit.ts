import {
  type Db,
  product,
  productVariant,
  promotion,
  promotionItem,
  saleOrder,
  saleOrderLine,
  storeDeliveryMethod,
  storePaymentMethod,
} from "@gestoria/db"
import { and, eq } from "drizzle-orm"
import type { Person } from "./account.js"
import { addReceipt, createOrderIn, orderInput, reviewPayment } from "./orders.js"
import { addDays, startOfDay, storeClockIn } from "./time.js"

/**
 * «Cyber zapatillas» de Calzados Rosa, activa desde hace dos días, con pedidos pagados que llevan su
 * promoción y el costo copiado al pedirse: así «Te quedó» sale con cifras en la promoción y en
 * Reportes › Promociones. Se arma con las mismas operaciones del equipo (el precio de la promoción y
 * el costo los pone `createOrderIn`). Solo para desarrollo y demostraciones, como `seed.ts`; se
 * agrega una vez: si la promoción ya tiene pedidos, no los toca. No hay anuncio en Meta: sin conexión
 * no hay gasto que mostrar, y la demo no lo inventa.
 */

const rosa: Person = {
  userId: "semilla-rosa",
  email: "rosa@calzadosrosa.demo",
  name: "Rosa Quispe",
}
const lucia: Person = {
  userId: "semilla-lucia",
  email: "lucia@calzadosrosa.demo",
  name: "Lucía Torres",
}

const NAME = "Cyber zapatillas"
const BUYERS: { name: string; phone: string; color: string; size: string }[] = [
  { name: "Milagros Rojas", phone: "+51 911 220 101", color: "blanca", size: "36" },
  { name: "Daniela Cueva", phone: "+51 911 220 102", color: "blanca", size: "37" },
  { name: "Renata Salazar", phone: "+51 911 220 103", color: "blanca", size: "38" },
  { name: "Fiorella Mendoza", phone: "+51 911 220 104", color: "blanca", size: "39" },
  { name: "Camila Ortiz", phone: "+51 911 220 105", color: "negra", size: "37" },
  { name: "Valeria Núñez", phone: "+51 911 220 106", color: "negra", size: "38" },
]

export async function seedDemoPromotionProfit(tx: Db, storeId: string): Promise<void> {
  const [urban] = await tx
    .select({ id: product.id })
    .from(product)
    .where(and(eq(product.storeId, storeId), eq(product.name, "Zapatilla urbana")))
  if (!urban) return
  const { today, timeZone } = await storeClockIn(tx, storeId)
  let [promo] = await tx
    .select({ id: promotion.id })
    .from(promotion)
    .where(and(eq(promotion.storeId, storeId), eq(promotion.name, NAME)))
  if (!promo) {
    ;[promo] = await tx
      .insert(promotion)
      .values({
        storeId,
        name: NAME,
        kind: "percent",
        value: 20,
        startsAt: startOfDay(timeZone, addDays(today, -2)),
        endsAt: startOfDay(timeZone, addDays(today, 5)),
        createdBy: rosa.userId,
      })
      .returning({ id: promotion.id })
    await tx.insert(promotionItem).values({ storeId, promotionId: promo!.id, productId: urban.id })
  }
  const [sold] = await tx
    .select({ id: saleOrderLine.id })
    .from(saleOrderLine)
    .where(and(eq(saleOrderLine.storeId, storeId), eq(saleOrderLine.promotionId, promo!.id)))
    .limit(1)
  if (sold) return

  const [pickup] = await tx
    .select({ id: storeDeliveryMethod.id })
    .from(storeDeliveryMethod)
    .where(
      and(
        eq(storeDeliveryMethod.storeId, storeId),
        eq(storeDeliveryMethod.name, "Recojo en la tienda"),
      ),
    )
  const [yape] = await tx
    .select({ id: storePaymentMethod.id })
    .from(storePaymentMethod)
    .where(and(eq(storePaymentMethod.storeId, storeId), eq(storePaymentMethod.name, "Yape")))
  if (!pickup || !yape) return
  const variants = await tx
    .select({ id: productVariant.id, values: productVariant.optionValues })
    .from(productVariant)
    .where(and(eq(productVariant.storeId, storeId), eq(productVariant.productId, urban.id)))
  for (const [i, buyer] of BUYERS.entries()) {
    const variantId = variants.find(
      (v) => v.values.join(" ") === `${buyer.color} ${buyer.size}`,
    )?.id
    if (!variantId) continue
    const created = await createOrderIn(
      tx,
      storeId,
      lucia.userId,
      orderInput.parse({
        channel: i % 2 ? "instagram" : "whatsapp",
        customerName: buyer.name,
        customerPhone: buyer.phone,
        lines: [{ variantId, quantity: 1 }],
        deliveryMethodId: pickup.id,
        zone: null,
        paymentMethodId: yape.id,
        deliverOn: today,
      }),
    )
    const [row] = await tx
      .select({ total: saleOrder.totalCents })
      .from(saleOrder)
      .where(eq(saleOrder.id, created.id))
    const detail = await addReceipt(
      tx,
      null,
      lucia,
      storeId,
      created.id,
      { amountCents: row!.total, operation: `CYB-${7700 + i}` },
      null,
    )
    await reviewPayment(tx, rosa, storeId, created.id, detail.payments.at(-1)!.id, {
      decision: "confirm",
    })
  }
}
