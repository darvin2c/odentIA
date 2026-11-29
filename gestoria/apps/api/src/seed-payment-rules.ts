import {
  type Db,
  product,
  productVariant,
  saleOrder,
  stockMovement,
  store,
  storeDeliveryMethod,
  storePaymentMethod,
} from "@gestoria/db"
import { and, eq } from "drizzle-orm"
import type { Person } from "./account.js"
import { saveInvoice } from "./invoices.js"
import { addReceipt, cancelOrder, createOrderIn, orderInput, reviewPayment } from "./orders.js"
import { storeClockIn } from "./time.js"

/**
 * Las reglas de dinero de los pagos en Calzados Rosa (lienzo de pasarelas, tableros 14 a 16), con las
 * mismas operaciones que usa el equipo:
 *
 * - Rosa da factura (MYPE Tributario, con RUC): «Doy factura» encendido en Datos de la tienda.
 * - Julia Ramos pidió factura y pagó con Yape: sale en «Te toca» como «Falta facturar».
 * - Rocío Díaz pagó con Yape y después pidió anular: se anuló y Rosa todavía no le devuelve; queda
 *   «Anotar la devolución» en «Te toca».
 *
 * Solo para desarrollo y demostraciones. Va después de los datos de la tienda. Se agrega una vez: si
 * ya está el pedido de Julia Ramos, no lo toca.
 */
const lucia: Person = {
  userId: "semilla-lucia",
  email: "lucia@calzadosrosa.demo",
  name: "Lucía Torres",
}
const rosa: Person = {
  userId: "semilla-rosa",
  email: "rosa@calzadosrosa.demo",
  name: "Rosa Quispe",
}

export async function seedDemoPaymentRules(tx: Db, storeId: string): Promise<void> {
  const [already] = await tx
    .select({ id: saleOrder.id })
    .from(saleOrder)
    .where(and(eq(saleOrder.storeId, storeId), eq(saleOrder.customerName, "Julia Ramos")))
  if (already) return
  const [shop] = await tx
    .select({ taxId: store.taxId, taxRegime: store.taxRegime })
    .from(store)
    .where(eq(store.id, storeId))
  if (!shop?.taxId || !["rer", "rmt", "general"].includes(shop.taxRegime ?? "")) return
  const [reparto] = await tx
    .select({ id: storeDeliveryMethod.id })
    .from(storeDeliveryMethod)
    .where(
      and(
        eq(storeDeliveryMethod.storeId, storeId),
        eq(storeDeliveryMethod.name, "Reparto en Lima"),
      ),
    )
  const [yape] = await tx
    .select({ id: storePaymentMethod.id })
    .from(storePaymentMethod)
    .where(and(eq(storePaymentMethod.storeId, storeId), eq(storePaymentMethod.name, "Yape")))
  const [variant] = (
    await tx
      .select({ id: productVariant.id, values: productVariant.optionValues })
      .from(productVariant)
      .innerJoin(product, eq(product.id, productVariant.productId))
      .where(and(eq(productVariant.storeId, storeId), eq(product.name, "Mocasín azul")))
  ).filter((row) => row.values.join(" ") === "40")
  if (!reparto || !yape || !variant) return
  await tx.insert(stockMovement).values({
    storeId,
    variantId: variant.id,
    kind: "entry",
    quantity: 2,
    reason: "Llegó mercadería",
    actorUserId: rosa.userId,
  })
  await tx.update(store).set({ issuesInvoices: true }).where(eq(store.id, storeId))
  const { today } = await storeClockIn(tx, storeId)
  const paidOrder = async (customerName: string, customerPhone: string, operation: string) => {
    const made = await createOrderIn(
      tx,
      storeId,
      lucia.userId,
      orderInput.parse({
        channel: "whatsapp",
        customerName,
        customerPhone,
        address: "Av. Benavides 1555, Miraflores",
        deliveryMethodId: reparto.id,
        zone: "Cerca",
        paymentMethodId: yape.id,
        deliverOn: today,
        lines: [{ variantId: variant.id, quantity: 1 }],
      }),
    )
    const sent = await addReceipt(
      tx,
      null,
      lucia,
      storeId,
      made.id,
      { amountCents: made.totalCents, operation },
      null,
    )
    await reviewPayment(tx, rosa, storeId, made.id, sent.payments.at(-1)!.id, {
      decision: "confirm",
    })
    return made
  }

  // Julia: pidió factura para su empresa y pagó: falta facturar.
  const julia = await paidOrder("Julia Ramos", "+51 955 120 334", "0731150")
  await saveInvoice(tx, lucia, storeId, julia.id, {
    taxId: "20123456786",
    legalName: "Comercial Ejemplo SAC",
    taxAddress: "Av. Ejemplo 123, Surco",
    email: "compras@ejemplo.pe",
  })

  // Rocío: pagó y pidió anular; Rosa se lo devuelve después.
  const rocio = await paidOrder("Rocío Díaz", "+51 966 402 871", "0731162")
  await cancelOrder(tx, rosa, storeId, rocio.id, {
    reason: "Se equivocó de talla y ya compró en otro lado",
    refund: null,
  })
}
