import { readFileSync } from "node:fs"
import {
  conversation,
  conversationMessage,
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
import type { Person } from "./account.js"
import { SOFI_ACTOR } from "./agent.js"
import { saveMessagePhoto } from "./attachments.js"
import { cancelExpiredIn, collectPendingRests, prepareDueIn, remindLinksIn } from "./automations.js"
import type { Buckets } from "./files.js"
import { prepareAt } from "./order-steps.js"
import {
  addReceipt,
  addReceiptIn,
  createOrderIn,
  orderInput,
  packOrder,
  reviewPayment,
} from "./orders.js"
import { addDays, storeClockIn } from "./time.js"

/**
 * El pedido por dentro en Calzados Rosa (lienzo de Pedidos, tableros 5 y 14), con los casos del
 * prototipo y las mismas funciones que corren en la vuelta de la API:
 *
 * - Lucero pagó por Yape y su pedido sale hoy: gestorIA lo pasó a «Preparando» y le asignó a Kevin,
 *   el de siempre en Centro y Lima Moderna (también pasan a «Preparando» los demás de hoy): toca
 *   «Empacar». Para el de Fiorella, hoy a Lima Sur, no hay nadie de siempre: queda «Elegir cómo
 *   sale» en «Te toca».
 * - Carla le compró a Sofi por Instagram y mandó su Yape («Ya te yapeé 👍»): Sofi lo anotó por lo
 *   que dice la captura, S/ 74 de un pedido de S/ 101, y espera «Ver y confirmar» (la página del
 *   pedido, su cajón y «¿Cuánto llegó?»). Al confirmarlo, Sofi deja el aviso por los S/ 27.
 * - Pamela mandó un Yape de S/ 101 y llegaron S/ 74: Rosa confirmó lo que llegó y Sofi le pidió los
 *   S/ 27 que faltan. La pasarela de la demo está en modo prueba, así que se los pide por Yape (con
 *   la pasarela cobrando de verdad, le dejaría su link).
 * - Sofía va por Olva Courier: ya está empacado y falta anotar su número de envío.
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

export async function seedDemoOrderInside(
  tx: Db,
  storeId: string,
  files: Buckets | null = null,
): Promise<void> {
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
  const blanca38 = await variant("Zapatilla urbana", "blanca 38")
  const blanca39 = await variant("Zapatilla urbana", "blanca 39")
  if (!reparto || !yape || !botin || !negra40 || !zapatilla || !blanca38 || !blanca39) return
  const { timeZone, today } = await storeClockIn(tx, storeId)
  const create = (input: Partial<z.input<typeof orderInput>>) =>
    createOrderIn(
      tx,
      storeId,
      lucia.userId,
      orderInput.parse({
        channel: "whatsapp",
        deliveryMethodId: reparto,
        zone: "Cerca",
        paymentMethodId: yape,
        deliverOn: today,
        ...input,
      }),
    )
  const receipt = (id: string, amountCents: number, operation: string) =>
    addReceipt(tx, null, lucia, storeId, id, { amountCents, operation }, null)

  // Lucero: pagó por Yape y sale hoy, sin repartidor. A las 8 a. m. gestorIA le pone a Kevin.
  const lucero = await create({
    customerName: "Lucero Torres",
    customerPhone: "+51 944 210 118",
    address: "Jr. Huiracocha 1290, Jesús María",
    lines: [{ variantId: botin, quantity: 1 }],
  })
  const paid = await receipt(lucero.id, lucero.totalCents, "00918273")
  await reviewPayment(tx, rosa, storeId, lucero.id, paid.payments.at(-1)!.id, {
    decision: "confirm",
  })

  // Carla: le compró a Sofi por Instagram y mandó la captura de su Yape. Espera a una persona.
  const before = await byName("Carla Mendoza")
  const chat = (
    await tx
      .insert(conversation)
      .values({
        storeId,
        channel: "instagram",
        customerName: "Carla Mendoza",
        createdBy: SOFI_ACTOR,
      })
      .returning({ id: conversation.id })
  )[0]!.id
  const said = (text: string, minutesAgo: number) =>
    tx
      .insert(conversationMessage)
      .values({
        storeId,
        conversationId: chat,
        author: "customer",
        text,
        actorUserId: SOFI_ACTOR,
        createdAt: new Date(Date.now() - minutesAgo * 60_000),
      })
      .returning({ id: conversationMessage.id })
  await said("Hola, ¿tienen la zapatilla negra en 40? Es para el Callao", 50)
  await said("ya, la quiero", 40)
  const carla = await createOrderIn(
    tx,
    storeId,
    SOFI_ACTOR,
    orderInput.parse({
      customerId: before?.customerId ?? null,
      customerName: "Carla Mendoza",
      customerPhone: "+51 912 345 507",
      channel: "instagram",
      address: "Jr. Colón 230, Callao",
      lines: [{ variantId: negra40, quantity: 1 }],
      deliveryMethodId: reparto,
      zone: "Media",
      paymentMethodId: yape,
      deliverOn: today,
    }),
    { conversationId: chat },
  )
  // Sofi armó el pedido cuando Carla dijo que lo quería; la captura llegó después.
  const armed = new Date(Date.now() - 39 * 60_000)
  await tx.update(saleOrder).set({ createdAt: armed }).where(eq(saleOrder.id, carla.id))
  await tx.update(orderEvent).set({ createdAt: armed }).where(eq(orderEvent.orderId, carla.id))
  const [paidMessage] = await said("Ya te yapeé 👍", 5)
  // La captura es una imagen de ejemplo (dice «EJEMPLO»), como la que mandaría la clienta: dice
  // S/ 74 y Sofi la anota por eso (como el prototipo), menos que el pedido. Va en su mensaje y en
  // el pago, la misma imagen: en la Bandeja sale debajo «Pago de S/ 74 · por confirmar».
  const capture = new Uint8Array(readFileSync(new URL("./seed-receipt.png", import.meta.url)))
  if (files && paidMessage)
    await saveMessagePhoto(tx, files.attachments, {
      storeId,
      messageId: paidMessage.id,
      type: "image/png",
      bytes: capture,
    })
  await addReceiptIn(
    tx,
    storeId,
    SOFI_ACTOR,
    carla.id,
    { amountCents: 7400, operation: "0482113" },
    // Va al bucket de las clientas (ADR 0246): sin buckets, la captura queda sin foto.
    files ? { files: files.attachments, bytes: capture, type: "image/png" } : null,
  )

  // Pamela: un Yape de S/ 101 del que llegaron S/ 74. Rosa confirmó lo que llegó y Sofi le pide el
  // resto por el mismo medio (la pasarela de la demo está en prueba).
  const pamela = await create({
    customerName: "Pamela Quiroz",
    customerPhone: "+51 987 654 321",
    channel: "instagram",
    address: "Av. Los Héroes 455, San Juan de Miraflores",
    lines: [{ variantId: negra40, quantity: 1 }],
    zone: "Media",
    deliverOn: addDays(today, 1),
  })
  const sent = await receipt(pamela.id, pamela.totalCents, "0517720")
  await reviewPayment(tx, rosa, storeId, pamela.id, sent.payments.at(-1)!.id, {
    decision: "confirm",
    receivedCents: Math.max(100, pamela.totalCents - 2700),
  })
  await collectPendingRests(tx, null, new Date(), { storeId, orderId: pamela.id })

  // Fiorella: pagó y sale hoy a Lima Sur, donde no hay repartidor de siempre: «Elegir cómo sale».
  const fiorella = await create({
    customerId: (await byName("Fiorella Quispe"))?.customerId ?? null,
    customerName: "Fiorella Quispe",
    customerPhone: "+51 951 220 418",
    address: "Av. Pachacútec 1820, Villa María del Triunfo",
    lines: [{ variantId: blanca38, quantity: 1 }],
    zone: "Media",
  })
  const fromFiorella = await receipt(fiorella.id, fiorella.totalCents, "0611904")
  await reviewPayment(tx, rosa, storeId, fiorella.id, fromFiorella.payments.at(-1)!.id, {
    decision: "confirm",
  })

  // Sofía: va por Olva Courier. Pagó, ya está empacado y falta dejarlo y anotar su número de envío.
  const agencia = await method(storeDeliveryMethod, "Envío a provincia")
  if (agencia) {
    const sofia = await create({
      customerName: "Sofía Medina",
      customerPhone: "+51 976 551 208",
      address: "Calle Real 340, Huancayo",
      lines: [{ variantId: blanca39, quantity: 1 }],
      deliveryMethodId: agencia,
      zone: null,
    })
    await tx.update(saleOrder).set({ agency: "Olva Courier" }).where(eq(saleOrder.id, sofia.id))
    const fromSofia = await receipt(sofia.id, sofia.totalCents, "0733015")
    await reviewPayment(tx, rosa, storeId, sofia.id, fromSofia.payments.at(-1)!.id, {
      decision: "confirm",
    })
    await packOrder(tx, lucia, storeId, sofia.id)
  }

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
  // toca Kevin, el de siempre en Centro y Lima Moderna; para Fiorella (Lima Sur) no hay nadie de
  // siempre y queda «Elegir cómo sale» en «Te toca».
  const now = new Date()
  const at8 = new Date(prepareAt(timeZone, today).getTime() + 60_000)
  await prepareDueIn(tx, storeId, timeZone, now > at8 ? now : at8)
}
