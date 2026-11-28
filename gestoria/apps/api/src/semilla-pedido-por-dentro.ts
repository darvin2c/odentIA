import {
  type Db,
  orderEvent,
  product,
  productVariant,
  saleOrder,
  storeDeliveryMethod,
  storePaymentMethod,
} from "@gestoria/db"
import { and, eq } from "drizzle-orm"
import type { z } from "zod"
import { SOFI_ACTOR } from "./agente.js"
import { cancelExpiredIn, collectPendingRests, prepareDueIn, remindLinksIn } from "./automatico.js"
import type { Person } from "./cuenta.js"
import { storeClockIn } from "./hora.js"
import { prepareAt } from "./pasos.js"
import { addReceipt, createOrderIn, orderInput, reviewPayment } from "./pedidos.js"

/**
 * El pedido por dentro en Calzados Rosa (lienzo de Pedidos, tableros 5 y 14), con los casos del
 * prototipo y las mismas funciones que corren en la vuelta de la API:
 *
 * - Lucero pagó por Yape y su pedido sale hoy: gestorIA lo pasó a «Preparando» y le asignó a Kevin,
 *   el de siempre en Centro y Lima Moderna (también pasan a «Preparando» los demás de hoy). Para el de
 *   Carla, sin día y a Lima Sur, no hay nadie de siempre: queda «Elegir repartidor» en «Te toca».
 * - Carla mandó un Yape de S/ 101 y llegaron S/ 74: Rosa confirmó lo que llegó y Sofi le pidió los
 *   S/ 27 que faltan. La pasarela de la demo está en modo prueba, así que se los pide por Yape (con
 *   la pasarela cobrando de verdad, le dejaría su link).
 * - Valeria tiene su link, que vence en menos de 3 horas: Sofi ya se lo recordó, una vez. Como la
 *   pasarela de la demo está en prueba, el link es de muestra: se escribe aquí, no se crea.
 * - Martín no pagó en 24 horas: gestorIA liberó lo separado y anuló el pedido sola.
 *
 * Solo para desarrollo y demostraciones, como el resto de `semilla.ts`. Va después de Despachos y
 * del equipo (Kevin). Se agrega una vez: si ya está el pedido de Lucero, no lo toca.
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

export async function seedDemoOrderInside(tx: Db, storeId: string): Promise<void> {
  const byName = async (name: string) =>
    (
      await tx
        .select({ id: saleOrder.id, customerId: saleOrder.customerId })
        .from(saleOrder)
        .where(and(eq(saleOrder.storeId, storeId), eq(saleOrder.customerName, name)))
    )[0]
  if (await byName("Lucero Torres")) return
  const variant = async (name: string, values: string) =>
    (
      await tx
        .select({ id: productVariant.id, values: productVariant.optionValues })
        .from(productVariant)
        .innerJoin(product, eq(product.id, productVariant.productId))
        .where(and(eq(productVariant.storeId, storeId), eq(product.name, name)))
    ).find((row) => row.values.join(" ") === values)?.id
  const method = async (
    table: typeof storePaymentMethod | typeof storeDeliveryMethod,
    name: string,
  ) =>
    (
      await tx
        .select({ id: table.id })
        .from(table)
        .where(and(eq(table.storeId, storeId), eq(table.name, name)))
    )[0]?.id
  const reparto = await method(storeDeliveryMethod, "Reparto en Lima")
  const yape = await method(storePaymentMethod, "Yape")
  const botin = await variant("Botín de cuero marrón", "42")
  const negra40 = await variant("Zapatilla urbana", "negra 40")
  const zapatilla = await variant("Zapatilla urbana", "negra 41")
  if (!reparto || !yape || !botin || !negra40 || !zapatilla) return
  const { timeZone, today } = await storeClockIn(tx, storeId)
  const create = (input: Partial<z.input<typeof orderInput>>) =>
    createOrderIn(
      tx,
      storeId,
      lucia.userId,
      orderInput.parse({
        channel: "whatsapp",
        deliveryMethodId: reparto,
        zone: "Centro y Lima Moderna",
        paymentMethodId: yape,
        deliverOn: today,
        ...input,
      }),
    )
  const receipt = (id: string, amountCents: number, operation: string) =>
    addReceipt(tx, lucia, storeId, id, { amountCents, operation }, null)

  // Lucero: pagó por Yape y sale hoy, sin repartidor. A las 8 a. m. gestorIA le pone a Kevin.
  const lucero = await create({
    customerName: "Lucero Torres",
    customerPhone: "+51 944 210 118",
    address: "Jr. Huiracocha 1290, Jesús María",
    lines: [{ variantId: botin, quantity: 1 }],
  })
  const paid = await receipt(lucero.id, lucero.totalCents, "00918273")
  await reviewPayment(tx, rosa, storeId, lucero.id, paid.payments.at(-1)!.id, {
    decision: "confirmar",
  })

  // Carla: un Yape de S/ 101 (la zapatilla negra y el envío a Lima Sur) del que llegaron S/ 74.
  const before = await byName("Carla Mendoza")
  const carla = await create({
    customerId: before?.customerId ?? null,
    customerName: "Carla Mendoza",
    customerPhone: "+51 987 654 321",
    channel: "instagram",
    address: "Av. Los Héroes 455, San Juan de Miraflores",
    lines: [{ variantId: negra40, quantity: 1 }],
    zone: "Lima Sur",
    deliverOn: null,
  })
  const sent = await receipt(carla.id, carla.totalCents, "0482113")
  await reviewPayment(tx, rosa, storeId, carla.id, sent.payments.at(-1)!.id, {
    decision: "confirmar",
    receivedCents: 7400,
  })
  await collectPendingRests(tx, null, new Date(), { storeId, orderId: carla.id })

  // Valeria: su link vence en menos de 3 horas y Sofi se lo recordó una vez.
  const valeria = await create({
    customerName: "Valeria Ríos",
    customerPhone: "+51 987 214 330",
    address: "Av. Caminos del Inca 1450, Surco",
    lines: [{ variantId: zapatilla, quantity: 1 }],
    deliverOn: null,
  })
  // Vence en 3 horas: la vuelta de dentro de una hora (lo recién mandado no se recuerda) ya lo
  // recuerda.
  const expires = new Date(Date.now() + 3 * 3_600_000)
  await tx
    .update(saleOrder)
    .set({
      linkUrl: "https://www.mercadopago.com.pe/checkout/v1/redirect?pref_id=muestra-valeria",
      linkRef: "muestra-valeria",
      linkExpiresAt: expires,
      linkCents: valeria.totalCents,
      heldUntil: expires,
    })
    .where(eq(saleOrder.id, valeria.id))
  await tx.insert(orderEvent).values({
    storeId,
    orderId: valeria.id,
    actorUserId: SOFI_ACTOR,
    action: "link",
    detail: { proveedor: "mercadopago" },
  })
  await remindLinksIn(tx, storeId, timeZone, new Date(Date.now() + 65 * 60_000))

  // Martín: no pagó a tiempo; gestorIA liberó lo separado y anuló el pedido sola.
  const martin = await create({
    customerName: "Martín Paredes",
    customerPhone: "+51 965 330 871",
    address: "Calle Los Pinos 210, Surco",
    lines: [{ variantId: zapatilla, quantity: 1 }],
    deliverOn: null,
  })
  await tx
    .update(saleOrder)
    .set({ heldUntil: new Date(Date.now() - 3_600_000) })
    .where(eq(saleOrder.id, martin.id))
  await cancelExpiredIn(tx, storeId, new Date())

  // La vuelta de las 8 a. m.: pasan a «Preparando» los de hoy y los que no tienen día. A Lucero le
  // toca Kevin, el de siempre en Centro y Lima Moderna; para Carla (Lima Sur) no hay nadie de
  // siempre y queda «Elegir repartidor» en «Te toca».
  const now = new Date()
  const at8 = new Date(prepareAt(timeZone, today).getTime() + 60_000)
  await prepareDueIn(tx, storeId, timeZone, now > at8 ? now : at8)
}
