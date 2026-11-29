import { randomUUID } from "node:crypto"
import {
  accountCopy,
  courierProfile,
  type Db,
  orderPayment,
  product,
  productVariant,
  returnCase,
  saleOrder,
  saleOrderLine,
  stockMovement,
  store,
  storeCourier,
  storeMember,
  storePaymentMethod,
} from "@gestoria/db"
import { and, eq, inArray, isNotNull, isNull, sql } from "drizzle-orm"
import type { Person } from "./account.js"
import { receiveCash } from "./cash.js"
import { courierRun } from "./courier-app.js"
import {
  assignCourier,
  markDelivered,
  markMissed,
  markShipped,
  nextNumber,
  packOrder,
} from "./orders.js"
import { storeClockIn } from "./time.js"

/**
 * gestorIA Reparto en la tienda de ejemplo (tablero 23 del lienzo principal; lienzo de Pedidos,
 * tablero 08): Kevin Ramos, el repartidor de fuera de Calzados Rosa, ya aceptó su invitación y usa
 * la app con su cuenta de ejemplo (`semilla-kevin`), con su perfil (Moto Honda roja, 1234-5A). Su
 * día se parece al del prototipo: dos pedidos empacados por salir («Salí con los 2»), dos en camino
 * que cobra en la puerta, el de Andrés ya entregado y el de Sofía por Olva Courier, que deja en la
 * agencia. Reparte también para Hoja Viva (otra tienda, de Ana), con un pedido pagado de hoy: «Hoy»
 * con sus dos tiendas. Jhon Vega, otro de fuera, ya usa la app sin entregas todavía. Son cuentas de
 * ejemplo, nunca reales. Va después de Despachos y del pedido por dentro; se agrega una vez.
 *
 * Después de los cambios y devoluciones (`seedDemoCourierStreet`), lo de «Recoger» y «No se
 * entregó»: Kiara Soto es su recojo de hoy (`seed-return-cases.ts`: una devolución que Kevin recoge:
 * «Por recoger»), y Valeria Núñez, un pedido al recibir que no pagó en la puerta: lo anotó Kevin
 * con la misma operación de su app y vuelve a la tienda con él.
 *
 * Y «Mi plata hoy» (`seedDemoCourierCash`): Carmen Rivas pagó S/ 119 con un billete de S/ 200 (dio
 * vuelto de S/ 81) y Pamela Lazo S/ 169 justos, los dos en efectivo, con la misma operación de su
 * app; Rosa ya recibió lo de Pamela, así que hoy Kevin tiene cobros, uno entregado y otro por
 * entregar.
 */

export const DEMO_KEVIN: Person = {
  userId: "semilla-kevin",
  email: "kevin@reparto.demo",
  name: "Kevin Ramos",
}
export const DEMO_JHON: Person = {
  userId: "semilla-jhon",
  email: "jhon@reparto.demo",
  name: "Jhon Vega",
}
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
/** Hoja Viva, la otra tienda para la que reparte Kevin. */
export const DEMO_HOJA_ID = "6a1d6b52-6f73-4a5c-9b3a-5c0a1d0e2403"
const ANA = { userId: "semilla-ana", name: "Ana Flores", email: "ana@hojaviva.demo" }

export async function seedDemoCourier(tx: Db, storeId: string): Promise<void> {
  const [linked] = await tx
    .select({ id: storeCourier.id })
    .from(storeCourier)
    .where(and(eq(storeCourier.storeId, storeId), eq(storeCourier.userId, DEMO_KEVIN.userId)))
  if (linked) return
  await tx
    .insert(accountCopy)
    .values([
      { userId: DEMO_KEVIN.userId, name: DEMO_KEVIN.name, email: DEMO_KEVIN.email },
      { userId: DEMO_JHON.userId, name: DEMO_JHON.name, email: DEMO_JHON.email },
      ANA,
    ])
    .onConflictDoNothing()
  await tx
    .insert(courierProfile)
    .values([
      {
        userId: DEMO_KEVIN.userId,
        name: "Kevin Ramos",
        vehicle: "Moto Honda roja",
        plate: "1234-5A",
      },
      { userId: DEMO_JHON.userId, name: "Jhon Vega", vehicle: "Moto Bajaj azul", plate: "7788-2B" },
    ])
    .onConflictDoNothing()
  // Kevin aceptó su invitación: su repartidor de siempre queda con su cuenta (el dueño de la base;
  // en la app solo se enlaza con el código de la invitación).
  const [kevin] = await tx
    .update(storeCourier)
    .set({ userId: DEMO_KEVIN.userId, linkedAt: new Date() })
    .where(
      and(
        eq(storeCourier.storeId, storeId),
        isNull(storeCourier.userId),
        sql`lower(btrim(${storeCourier.name})) in ('kevin', 'kevin ramos')`,
      ),
    )
    .returning({ id: storeCourier.id })
  await tx.insert(storeCourier).values({
    storeId,
    name: "Jhon Vega",
    userId: DEMO_JHON.userId,
    linkedAt: new Date(),
    phone: "+51955303404",
    payCents: 700,
    createdBy: "semilla-rosa",
  })
  if (!kevin) return
  await seedKevinsDay(tx, storeId, kevin.id)
  await seedHojaViva(tx)
}

/** Su día en Calzados Rosa, con las mismas operaciones que usan Despachos y su app. */
async function seedKevinsDay(tx: Db, storeId: string, kevinId: string) {
  const mine = await tx
    .select({
      id: saleOrder.id,
      name: saleOrder.customerName,
      state: saleOrder.state,
      packedAt: saleOrder.packedAt,
    })
    .from(saleOrder)
    .where(
      and(
        eq(saleOrder.storeId, storeId),
        inArray(saleOrder.customerName, [
          "Rocío Vega",
          "Luis Paredes",
          "Ana Torres",
          "Jorge Paredes",
          "Sofía Medina",
        ]),
      ),
    )
  const byName = (name: string) => mine.find((row) => row.name === name)
  // Sofía va por Olva Courier: Kevin la deja de camino.
  const sofia = byName("Sofía Medina")
  if (sofia && sofia.state === "to_ship")
    await assignCourier(tx, lucia, storeId, sofia.id, { courier: { courierId: kevinId } })
  // Rocío y Ana ya salieron con él (lo marcó en su app); Luis está empacado, por salir. Jorge volvió
  // sin entregar y la tienda lo empaca otra vez (Inicio): Kevin lo ve «empacándose».
  for (const name of ["Rocío Vega", "Ana Torres", "Luis Paredes"]) {
    const order = byName(name)
    if (!order || order.state !== "to_ship") continue
    if (!order.packedAt) await packOrder(tx, lucia, storeId, order.id)
    if (name === "Rocío Vega" || name === "Ana Torres")
      await markShipped(
        tx,
        DEMO_KEVIN,
        storeId,
        order.id,
        { tracking: null, agency: null },
        courierRun(tx, DEMO_KEVIN, storeId, {
          key: randomUUID(),
          orderId: order.id,
          kind: "shipped",
        }),
      )
  }
}

/**
 * Hoja Viva, una tienda de plantas de Ana: Kevin también reparte para ella. Solo lo que su lista
 * necesita (la tienda, su repartidor y un pedido pagado de hoy, empacado), sin el resto de una
 * tienda de ejemplo.
 */
async function seedHojaViva(tx: Db) {
  await tx
    .insert(store)
    .values({
      id: DEMO_HOJA_ID,
      name: "Hoja Viva",
      currency: "PEN",
      country: "PE",
      brandColor: "#15803d",
      createdBy: ANA.userId,
    })
    .onConflictDoNothing()
  await tx
    .insert(storeMember)
    .values({ storeId: DEMO_HOJA_ID, userId: ANA.userId, role: "owner" })
    .onConflictDoNothing()
  const [courier] = await tx
    .insert(storeCourier)
    .values({
      storeId: DEMO_HOJA_ID,
      name: "Kevin",
      userId: DEMO_KEVIN.userId,
      linkedAt: new Date(),
      phone: "+51955101202",
      payCents: 600,
      createdBy: ANA.userId,
    })
    .returning({ id: storeCourier.id })
  const [plant] = await tx
    .insert(product)
    .values({ storeId: DEMO_HOJA_ID, name: "Monstera deliciosa", listPriceCents: 6500 })
    .returning({ id: product.id })
  const [variant] = await tx
    .insert(productVariant)
    .values({ storeId: DEMO_HOJA_ID, productId: plant!.id, sku: "MON-M", optionValues: [] })
    .returning({ id: productVariant.id })
  const { today } = await storeClockIn(tx, DEMO_HOJA_ID)
  const [order] = await tx
    .insert(saleOrder)
    .values({
      storeId: DEMO_HOJA_ID,
      number: 94,
      state: "to_ship",
      channel: "whatsapp",
      customerName: "María Fernández",
      customerPhone: "+51 944 120 330",
      address: "Av. Larco 812, Miraflores",
      deliveryName: "Reparto en Lima",
      deliveryType: "DeliveryModeOwnFleet",
      deliveryZone: "Miraflores",
      deliveryListCents: 1000,
      deliveryCents: 1000,
      paymentName: "Yape",
      paymentCollection: "proof",
      itemsAutoCents: 6500,
      subtotalCents: 6500,
      totalCents: 7500,
      deliverOn: today,
      slotStart: 16 * 60,
      slotEnd: 19 * 60,
      courierId: courier!.id,
      packedAt: new Date(),
      packedBy: ANA.userId,
      createdBy: ANA.userId,
    })
    .returning({ id: saleOrder.id })
  await tx.insert(saleOrderLine).values({
    storeId: DEMO_HOJA_ID,
    orderId: order!.id,
    position: 0,
    productId: plant!.id,
    variantId: variant!.id,
    productName: "Monstera deliciosa",
    variantName: "Mediana",
    sku: "MON-M",
    quantity: 1,
    listUnitCents: 6500,
    autoUnitCents: 6500,
    floorUnitCents: 6500,
    unitCents: 6500,
  })
  await tx.insert(orderPayment).values({
    storeId: DEMO_HOJA_ID,
    orderId: order!.id,
    kind: "proof",
    status: "confirmed",
    amountCents: 7500,
    methodName: "Yape",
    methodType: "68",
    createdBy: ANA.userId,
    reviewedBy: ANA.userId,
    reviewedAt: new Date(),
  })
}

/**
 * Un «No se entregó» de Kevin en Calzados Rosa, con las mismas operaciones de su app: Valeria Núñez
 * no pagó en la puerta y el pedido vuelve a la tienda con él («Vuelve a la tienda» en su lista). El
 * recojo de hoy es el de Kiara Soto, de los casos de cambios y devoluciones. Se agrega una vez.
 */
export async function seedDemoCourierStreet(tx: Db, storeId: string): Promise<void> {
  const [already] = await tx
    .select({ id: saleOrder.id })
    .from(saleOrder)
    .where(and(eq(saleOrder.storeId, storeId), eq(saleOrder.customerName, "Valeria Núñez")))
  if (already) return
  const [kevin] = await tx
    .select({ id: storeCourier.id })
    .from(storeCourier)
    .where(and(eq(storeCourier.storeId, storeId), eq(storeCourier.userId, DEMO_KEVIN.userId)))
  const [item] = await tx
    .select({
      productId: productVariant.productId,
      variantId: productVariant.id,
      sku: productVariant.sku,
      name: product.name,
    })
    .from(productVariant)
    .innerJoin(product, eq(product.id, productVariant.productId))
    .where(and(eq(productVariant.storeId, storeId), eq(product.name, "Zapatilla urbana")))
    .limit(1)
  if (!kevin || !item) return
  const { today } = await storeClockIn(tx, storeId)
  const [order] = await tx
    .insert(saleOrder)
    .values({
      storeId,
      number: await nextNumber(tx, storeId),
      state: "to_ship",
      channel: "whatsapp",
      customerName: "Valeria Núñez",
      customerPhone: "+51 977 204 118",
      address: "Av. Benavides 1420, Surco",
      deliveryName: "Reparto en Lima",
      deliveryType: "DeliveryModeOwnFleet",
      deliveryZone: "Surco",
      deliveryListCents: 1000,
      deliveryCents: 1000,
      paymentName: "Efectivo",
      paymentCollection: "on_delivery",
      itemsAutoCents: 12900,
      subtotalCents: 12900,
      totalCents: 13900,
      deliverOn: today,
      slotStart: 9 * 60,
      slotEnd: 13 * 60,
      courierId: kevin.id,
      packedAt: new Date(),
      packedBy: lucia.userId,
      createdBy: lucia.userId,
    })
    .returning({ id: saleOrder.id })
  await tx.insert(saleOrderLine).values({
    storeId,
    orderId: order!.id,
    position: 0,
    productId: item.productId,
    variantId: item.variantId,
    productName: item.name,
    variantName: "Única",
    sku: item.sku,
    quantity: 1,
    listUnitCents: 12900,
    autoUnitCents: 12900,
    floorUnitCents: 12900,
    unitCents: 12900,
  })
  // Kiara Soto (`seed-return-cases.ts`): su recojo de hoy a la tarde lo hace Kevin, el de su app (la
  // semilla de las vueltas busca otro «Kevin» y lo deja sin repartidor).
  const trips = await tx
    .update(saleOrder)
    .set({ courierId: kevin.id, slotStart: 14 * 60, slotEnd: 18 * 60 })
    .where(
      and(
        eq(saleOrder.storeId, storeId),
        eq(saleOrder.customerName, "Kiara Soto"),
        isNotNull(saleOrder.exchangeOfId),
      ),
    )
    .returning({ id: saleOrder.id })
  for (const trip of trips)
    await tx
      .update(returnCase)
      .set({ courierId: kevin.id, slotStart: 14 * 60, slotEnd: 18 * 60 })
      .where(eq(returnCase.exchangeOrderId, trip.id))
  await markMissed(
    tx,
    DEMO_KEVIN,
    storeId,
    order!.id,
    { motive: "no_pago", said: "Dijo que no tenía efectivo en casa", notify: true },
    courierRun(tx, DEMO_KEVIN, storeId, {
      key: randomUUID(),
      orderId: order!.id,
      kind: "not_delivered",
    }),
  )
}

/**
 * Los cobros en efectivo de Kevin hoy, con las operaciones de su app (`salí` y `cobrar y entregar`):
 * Carmen Rivas pagó con un billete de S/ 200 (le dio vuelto) y Pamela Lazo, justo. Rosa ya recibió lo
 * de Pamela con «Recibí»: lo de Carmen sigue por entregar. Se agrega una vez.
 */
export async function seedDemoCourierCash(tx: Db, storeId: string): Promise<void> {
  const [already] = await tx
    .select({ id: saleOrder.id })
    .from(saleOrder)
    .where(and(eq(saleOrder.storeId, storeId), eq(saleOrder.customerName, "Carmen Rivas")))
  if (already) return
  const [kevin] = await tx
    .select({ id: storeCourier.id })
    .from(storeCourier)
    .where(and(eq(storeCourier.storeId, storeId), eq(storeCourier.userId, DEMO_KEVIN.userId)))
  const [cash] = await tx
    .select({ id: storePaymentMethod.id })
    .from(storePaymentMethod)
    .where(and(eq(storePaymentMethod.storeId, storeId), eq(storePaymentMethod.kind, "cash")))
    .limit(1)
  const [item] = await tx
    .select({
      productId: productVariant.productId,
      variantId: productVariant.id,
      sku: productVariant.sku,
      name: product.name,
    })
    .from(productVariant)
    .innerJoin(product, eq(product.id, productVariant.productId))
    .where(and(eq(productVariant.storeId, storeId), eq(product.name, "Zapatilla urbana")))
    .limit(1)
  if (!kevin || !cash || !item) return
  // Llegó mercadería para estos dos (el stock solo cambia con el kardex).
  await tx.insert(stockMovement).values({
    storeId,
    variantId: item.variantId,
    kind: "entry",
    quantity: 2,
    reason: "Llegó mercadería",
    actorUserId: rosa.userId,
  })
  const { today } = await storeClockIn(tx, storeId)
  const made: Record<string, { id: string; totalCents: number }> = {}
  for (const [name, phone, address, zone, itemsCents, paysWith] of [
    [
      "Carmen Rivas",
      "+51 955 880 140",
      "Calle Los Pinos 220, Miraflores",
      "Miraflores",
      10900,
      20000,
    ],
    ["Pamela Lazo", "+51 966 770 150", "Av. Primavera 1840, Surco", "Surco", 15900, null],
  ] as const) {
    const totalCents = itemsCents + 1000
    const [order] = await tx
      .insert(saleOrder)
      .values({
        storeId,
        number: await nextNumber(tx, storeId),
        state: "to_ship",
        channel: "whatsapp",
        customerName: name,
        customerPhone: phone,
        address,
        deliveryName: "Reparto en Lima",
        deliveryType: "DeliveryModeOwnFleet",
        deliveryZone: zone,
        deliveryListCents: 1000,
        deliveryCents: 1000,
        paymentName: "Efectivo",
        paymentMethodId: cash.id,
        paymentCollection: "on_delivery",
        paysWithCents: paysWith,
        itemsAutoCents: itemsCents,
        subtotalCents: itemsCents,
        totalCents,
        deliverOn: today,
        slotStart: 9 * 60,
        slotEnd: 13 * 60,
        courierId: kevin.id,
        packedAt: new Date(),
        packedBy: lucia.userId,
        createdBy: lucia.userId,
      })
      .returning({ id: saleOrder.id })
    await tx.insert(saleOrderLine).values({
      storeId,
      orderId: order!.id,
      position: 0,
      productId: item.productId,
      variantId: item.variantId,
      productName: item.name,
      variantName: "Única",
      sku: item.sku,
      quantity: 1,
      listUnitCents: itemsCents,
      autoUnitCents: itemsCents,
      floorUnitCents: itemsCents,
      unitCents: itemsCents,
    })
    const run = (kind: "shipped" | "delivered") =>
      courierRun(tx, DEMO_KEVIN, storeId, { key: randomUUID(), orderId: order!.id, kind })
    await markShipped(
      tx,
      DEMO_KEVIN,
      storeId,
      order!.id,
      { tracking: null, agency: null },
      run("shipped"),
    )
    await markDelivered(
      tx,
      DEMO_KEVIN,
      storeId,
      order!.id,
      {
        collectedCents: null,
        methodId: null,
        payments: [{ methodId: cash.id, amountCents: totalCents }],
      },
      null,
      null,
      run("delivered"),
    )
    made[name] = { id: order!.id, totalCents }
  }
  // Rosa recibió el efectivo de Pamela, no el de Carmen.
  const [pamela] = await tx
    .select({ id: orderPayment.id, amountCents: orderPayment.amountCents })
    .from(orderPayment)
    .where(eq(orderPayment.orderId, made["Pamela Lazo"]!.id))
  await receiveCash(tx, rosa, storeId, {
    courierId: kevin.id,
    paymentIds: [pamela!.id],
    returnIds: [],
    receivedCents: pamela!.amountCents,
    note: null,
  })
}

/** Un punto de demostración para la vista de Despachos, sin credencial de viaje utilizable. */
export async function seedDemoLocation(tx: Db) {
  await tx.execute(sql`with trip as (
    insert into courier_trip(user_id,device_id,token_hash,expires_at)
    select ${DEMO_KEVIN.userId},gen_random_uuid(),gen_random_uuid()::text,
      ((now() at time zone time_zone)::date+time '23:00') at time zone time_zone
    from courier_live_order where user_id=${DEMO_KEVIN.userId} and (now() at time zone time_zone)::time < time '23:00'
    limit 1 on conflict do nothing returning id,user_id)
    insert into courier_position(user_id,trip_id,lat,lng,accuracy_m,battery_low,mocked,recorded_at,app_version)
    select user_id,id,-12.102,-77.018,40,false,true,clock_timestamp(),1 from trip`)
}
