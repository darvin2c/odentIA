import {
  conversation,
  conversationMessage,
  type Db,
  orderEvent,
  orderPayment,
  product,
  productVariant,
  saleOrder,
  stockMovement,
  store,
  storeDeliveryMethod,
  storeOnDeliveryPolicy,
  storePaymentMethod,
} from "@gestoria/db"
import { and, eq } from "drizzle-orm"
import type { z } from "zod"
import type { Person } from "./account.js"
import { SOFI_ACTOR } from "./agent.js"
import { remindPayBeforeIn } from "./automations.js"
import {
  checkOnDelivery,
  DEFAULT_ON_DELIVERY,
  onDeliveryWaysIn,
  onDeliveryWords,
} from "./on-delivery.js"
import { prepareAt } from "./order-steps.js"
import {
  assignCourier,
  createOrderIn,
  markDelivered,
  markMissed,
  markShipped,
  orderInput,
  reschedule,
} from "./orders.js"
import { storeClockIn } from "./time.js"

/**
 * El pago contra entrega en Calzados Rosa (lienzo de Pedidos, tablero 12), con los cinco casos del
 * prototipo y las mismas operaciones que usa el equipo:
 *
 * - La política: acepta pago al recibir, hasta S/ 400, sin adelanto, para todas; el viaje que no se
 *   entrega lo paga la clienta; en «Lejanos y playas» (ahí va también Carabayllo) no se cobra al
 *   recibir.
 * - Lorena paga con S/ 300 un pedido de S/ 219 (el envío le sale gratis) que le armó Sofi: Kevin lleva
 *   vuelto de S/ 81.
 * - Brenda pagaba al recibir y, con el recordatorio de las 8 a. m., pagó antes con su link: Jhon ya
 *   no cobra en la puerta. La pasarela de la demo está en prueba: su link y su pago son de muestra.
 * - Melissa no quiso recibirlo: vuelve a la tienda con Jhon y el viaje (S/ 10) va a su saldo.
 * - Jhon cerró su día: cobró S/ 229 en efectivo (Yesenia) y S/ 159 con POS (Gabriela), y trae de
 *   vuelta el de Melissa. Caja todavía no lo recibe: «Recibí» muestra lo que cobró por medio, y si
 *   entrega menos, la diferencia se anota a su nombre con su motivo.
 * - Pilar pidió pagar al recibir en Carabayllo: Sofi le dijo la regla y le dejó su link.
 *
 * Solo para desarrollo y demostraciones. Va después de Despachos, del equipo y del pedido por dentro.
 * Se agrega una vez: si ya está el pedido de Lorena Díaz, no lo toca (la Lorena Paz de los reclamos
 * es otra clienta).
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

const CARABAYLLO = "150106"
const AFTERNOON = { start: 14 * 60, end: 18 * 60 }

export async function seedDemoOnDelivery(tx: Db, storeId: string): Promise<void> {
  const [already] = await tx
    .select({ id: saleOrder.id })
    .from(saleOrder)
    .where(and(eq(saleOrder.storeId, storeId), eq(saleOrder.customerName, "Lorena Díaz")))
  if (already) return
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
  const efectivo = await method(storePaymentMethod, "Efectivo al recibir")
  const pos = await method(storePaymentMethod, "Tarjeta con tu POS")
  const link = await method(storePaymentMethod, "Link de pago (Yape o tarjeta)")
  const botin = await variant("Botín de cuero marrón", "39")
  const blanca = await variant("Zapatilla urbana", "blanca 38")
  const negra = await variant("Zapatilla urbana", "negra 38")
  const mocasin = await variant("Mocasín azul", "39")
  if (!reparto || !efectivo || !pos || !link || !botin || !blanca || !negra || !mocasin) return

  // Llegó mercadería: lo que usan estos pedidos (el stock solo cambia con el kardex).
  for (const variantId of [botin, blanca, negra, mocasin])
    await tx.insert(stockMovement).values({
      storeId,
      variantId,
      kind: "entry",
      quantity: 3,
      reason: "Llegó mercadería",
      actorUserId: rosa.userId,
    })

  // La política: hasta S/ 400, el viaje lo paga la clienta y Carabayllo va con «Lejanos y playas».
  await tx.insert(storeOnDeliveryPolicy).values({
    storeId,
    ...DEFAULT_ON_DELIVERY,
    maxCents: 40000,
    updatedBy: rosa.userId,
  })
  await tx.update(store).set({ failedTrip: "customer" }).where(eq(store.id, storeId))
  const [fleet] = await tx
    .select({ zones: storeDeliveryMethod.zones })
    .from(storeDeliveryMethod)
    .where(eq(storeDeliveryMethod.id, reparto))
  if (fleet)
    await tx
      .update(storeDeliveryMethod)
      .set({
        zones: fleet.zones.map((zone) => {
          const districts = zone.districts.filter((code) => code !== CARABAYLLO)
          return zone.name === "Lejanos y playas"
            ? { ...zone, districts: [...districts, CARABAYLLO], payOnDelivery: false }
            : { ...zone, districts }
        }),
      })
      .where(eq(storeDeliveryMethod.id, reparto))

  const { timeZone, today } = await storeClockIn(tx, storeId)
  const create = (
    actor: string,
    input: Partial<z.input<typeof orderInput>>,
    conversationId: string | null = null,
  ) =>
    createOrderIn(
      tx,
      storeId,
      actor,
      orderInput.parse({
        channel: "whatsapp",
        deliveryMethodId: reparto,
        paymentMethodId: efectivo,
        deliverOn: today,
        ...input,
      }),
      { conversationId },
    )
  const chat = async (customerName: string, lines: ["customer" | "sofi", string][]) => {
    const start = Date.now() - 18 * 3_600_000
    const [row] = await tx
      .insert(conversation)
      .values({
        storeId,
        channel: "whatsapp",
        customerName,
        createdBy: "canal",
        createdAt: new Date(start),
        updatedAt: new Date(start + lines.length * 60_000),
        lastCustomerAt: new Date(start),
      })
      .returning({ id: conversation.id })
    for (const [i, [author, text]] of lines.entries())
      await tx.insert(conversationMessage).values({
        storeId,
        conversationId: row!.id,
        author,
        text,
        delivery: author === "customer" ? null : "unsent",
        actorUserId: author === "sofi" ? SOFI_ACTOR : "canal",
        createdAt: new Date(start + i * 60_000),
      })
    return row!.id
  }
  const ways = await onDeliveryWaysIn(tx, storeId)
  const policy = { ...DEFAULT_ON_DELIVERY, maxCents: 40000 }
  const say = (
    name: string,
    place: string,
    totalCents: number,
    accepts: boolean,
    deliveryType: "DeliveryModeOwnFleet" = "DeliveryModeOwnFleet",
  ) => {
    const facts = {
      deliveryType,
      place,
      placeAccepts: accepts,
      totalCents,
      deliveryCents: 1000,
      purchases: 0,
    }
    return onDeliveryWords(
      checkOnDelivery(policy, facts, "PEN"),
      facts,
      { customerName: name, currency: "PEN", policy },
      ways,
    )
  }

  // Lorena: Sofi le dijo que sí y le preguntó con cuánto paga; Kevin lleva vuelto de S/ 81.
  const lorenaChat = await chat("Lorena Díaz", [
    ["customer", "Hola, quiero el botín marrón en 39 para Lince. ¿Lo puedo pagar cuando llegue?"],
    ["sofi", say("Lorena", "Lince", 21900, true)],
    ["customer", "Con un billete de 300"],
    ["sofi", "Listo, Lorena: Kevin lleva vuelto de S/ 81. Llega hoy de 2 a 6 p. m."],
  ])
  const lorena = await create(
    SOFI_ACTOR,
    {
      customerName: "Lorena Díaz",
      customerPhone: "+51 912 345 155",
      address: "Av. Arequipa 2450, Lince",
      lines: [{ variantId: botin, quantity: 1 }],
      district: "150116",
      paysWithCents: 30000,
    },
    lorenaChat,
  )
  await reschedule(tx, lucia, storeId, lorena.id, {
    deliverOn: today,
    slot: AFTERNOON,
    courier: { name: "Kevin Ramos" },
  })

  // Brenda: pagaba al recibir; Jhon la lleva hoy.
  const brenda = await create(lucia.userId, {
    customerName: "Brenda Soto",
    customerPhone: "+51 944 120 169",
    address: "Calle Los Cedros 140, San Isidro",
    lines: [{ variantId: blanca, quantity: 1 }],
    district: "150131",
  })
  await assignCourier(tx, lucia, storeId, brenda.id, { courier: { name: "Jhon" } })

  // Jhon: Yesenia le pagó S/ 229 en efectivo y Gabriela S/ 159 con el POS.
  const yesenia = await create(lucia.userId, {
    customerName: "Yesenia Flores",
    customerPhone: "+51 955 300 154",
    address: "Jr. Huancavelica 320, Lima",
    lines: [{ variantId: botin, quantity: 1 }],
    district: "150101",
  })
  const gabriela = await create(lucia.userId, {
    customerName: "Gabriela Ríos",
    customerPhone: "+51 966 210 189",
    address: "Av. Brasil 1500, Pueblo Libre",
    lines: [{ variantId: mocasin, quantity: 1 }],
    district: "150121",
    paymentMethodId: pos,
  })
  for (const [made, how] of [
    [yesenia, efectivo],
    [gabriela, pos],
  ] as const) {
    await assignCourier(tx, lucia, storeId, made.id, { courier: { name: "Jhon" } })
    await markShipped(tx, lucia, storeId, made.id, { tracking: null, agency: null })
    await markDelivered(tx, lucia, storeId, made.id, {
      collectedCents: made.totalCents,
      methodId: how,
      payments: [],
    })
  }

  // Melissa no quiso recibirlo: vuelve con Jhon y el viaje va a su saldo (lo dice la política).
  const melissa = await create(lucia.userId, {
    customerName: "Melissa Ruiz",
    customerPhone: "+51 977 410 151",
    address: "Av. Salaverry 880, Jesús María",
    lines: [{ variantId: negra, quantity: 1 }],
    district: "150113",
  })
  await assignCourier(tx, lucia, storeId, melissa.id, { courier: { name: "Jhon" } })
  await markShipped(tx, lucia, storeId, melissa.id, { tracking: null, agency: null })
  await markMissed(tx, lucia, storeId, melissa.id, {
    motive: "no_quiso",
    said: "Ya no lo necesito, me lo regalaron",
    notify: true,
  })

  // Pilar pidió pagar al recibir en Carabayllo: Sofi le dijo la regla y le dejó su link.
  const pilarChat = await chat("Pilar Rojas", [
    ["customer", "Hola, ¿puedo pagar al recibir? Vivo en Carabayllo"],
    ["sofi", say("Pilar", "Carabayllo", 14700, false)],
  ])
  const pilar = await create(
    SOFI_ACTOR,
    {
      customerName: "Pilar Rojas",
      customerPhone: "+51 988 120 187",
      address: "Av. Túpac Amaru 1200, Carabayllo",
      lines: [{ variantId: blanca, quantity: 1 }],
      district: CARABAYLLO,
      paymentMethodId: link,
      deliverOn: null,
    },
    pilarChat,
  )
  await tx
    .update(saleOrder)
    .set({
      linkUrl: "https://www.mercadopago.com.pe/checkout/v1/redirect?pref_id=muestra-pilar",
      linkRef: "muestra-pilar",
      linkExpiresAt: pilar.heldUntil,
      linkCents: pilar.totalCents,
    })
    .where(eq(saleOrder.id, pilar.id))
  await tx.insert(orderEvent).values({
    storeId,
    orderId: pilar.id,
    actorUserId: SOFI_ACTOR,
    action: "link",
    detail: { proveedor: "mercadopago" },
  })

  // Las 8 a. m.: Sofi le recuerda a cada una lo que paga al recibir (sin link: la pasarela de la
  // demo está en prueba). Brenda pagó antes con su link: el pago es de muestra, como su link.
  const now = new Date()
  const at8 = new Date(prepareAt(timeZone, today).getTime() + 60_000)
  await remindPayBeforeIn(tx, null, storeId, timeZone, now > at8 ? now : at8)
  await tx
    .update(saleOrder)
    .set({
      linkUrl: "https://www.mercadopago.com.pe/checkout/v1/redirect?pref_id=muestra-brenda",
      linkRef: "muestra-brenda",
      linkCents: brenda.totalCents,
    })
    .where(eq(saleOrder.id, brenda.id))
  await tx.insert(orderPayment).values({
    storeId,
    orderId: brenda.id,
    kind: "link",
    status: "confirmed",
    amountCents: brenda.totalCents,
    methodName: "Link de pago",
    methodType: "68",
    provider: "mercadopago",
    providerRef: "muestra-brenda",
    reviewedAt: new Date(),
  })
  await tx.insert(orderEvent).values({
    storeId,
    orderId: brenda.id,
    actorUserId: null,
    action: "payment_link",
    detail: { monto: brenda.totalCents, proveedor: "mercadopago", resto: true },
  })
}
