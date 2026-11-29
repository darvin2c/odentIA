import {
  type Db,
  product,
  productVariant,
  returnCase,
  saleOrder,
  storeCourier,
  storeDeliveryMethod,
  storeHoliday,
  storePaymentMethod,
} from "@gestoria/db"
import { and, eq, isNotNull, isNull, sql } from "drizzle-orm"
import type { z } from "zod"
import type { Person } from "./account.js"
import { addReceipt, createOrderIn, orderInput, reschedule, reviewPayment } from "./orders.js"
import { addDays, storeClockIn } from "./time.js"

/**
 * Despachos táctil en Calzados Rosa (lienzo de Despachos, tableros 04, 05 y 09), con los casos del
 * prototipo y las mismas operaciones que usa el equipo:
 *
 * - Jhon, de fuera, reparte con Kevin; cada uno lleva como mucho 4 por franja, y Lucía 2.
 * - Hoy a la tarde Kevin, Jhon y Lucía ya tienen su cupo: la franja dice «Llena». Jhon lleva además a
 *   Mariana a la mañana. «Jhon no viene hoy» (no se marca: se prueba) le da a Kevin lo de la
 *   mañana, donde cabe, y pasa lo de la tarde al día siguiente que se reparte.
 * - La semana con entregas: mañana, pasado y la semana siguiente, pagadas o por pagar.
 * - El feriado: el próximo feriado nacional del Perú, marcado por la tienda, con Carolina, que se
 *   anotó antes para ese día: queda en «Te toca» para pasarla a otro.
 *
 * Solo para desarrollo y demostraciones, como el resto de `semilla.ts`. Va después de Despachos, del
 * equipo y del pedido por dentro. Se agrega una vez: si Jhon ya está, no la toca.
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

const MORNING = { start: 10 * 60, end: 13 * 60 }
const AFTERNOON = { start: 14 * 60, end: 18 * 60 }

/**
 * Los feriados nacionales del Perú de fecha fija, para marcar el próximo en la demo. La tienda
 * marca los suyos: esto no es un calendario oficial ni se ofrece en la pantalla.
 */
const PERU_HOLIDAYS: [string, string][] = [
  ["01-01", "Año Nuevo"],
  ["05-01", "Día del Trabajo"],
  ["06-07", "Batalla de Arica y Día de la Bandera"],
  ["06-29", "San Pedro y San Pablo"],
  ["07-23", "Día de la Fuerza Aérea del Perú"],
  ["07-28", "Fiestas Patrias"],
  ["07-29", "Fiestas Patrias"],
  ["08-06", "Batalla de Junín"],
  ["08-30", "Santa Rosa de Lima"],
  ["10-08", "Combate de Angamos"],
  ["11-01", "Todos los Santos"],
  ["12-08", "Inmaculada Concepción"],
  ["12-09", "Batalla de Ayacucho"],
  ["12-25", "Navidad"],
]

/** El próximo feriado desde `from` (incluido). */
function nextHoliday(from: string): { day: string; name: string } {
  for (const year of [Number(from.slice(0, 4)), Number(from.slice(0, 4)) + 1])
    for (const [date, name] of PERU_HOLIDAYS) {
      const day = `${year}-${date}`
      if (day >= from) return { day, name }
    }
  return { day: addDays(from, 7), name: "Feriado" }
}

export async function seedDemoDispatchWeek(tx: Db, storeId: string): Promise<void> {
  // Ya sembrada (el feriado es lo último que agrega): no se repite.
  const [already] = await tx
    .select({ day: storeHoliday.day })
    .from(storeHoliday)
    .where(eq(storeHoliday.storeId, storeId))
  if (already) return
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
  const variant = async (name: string, values: string) =>
    (
      await tx
        .select({ id: productVariant.id, values: productVariant.optionValues })
        .from(productVariant)
        .innerJoin(product, eq(product.id, productVariant.productId))
        .where(and(eq(productVariant.storeId, storeId), eq(product.name, name)))
    ).find((row) => row.values.join(" ") === values)?.id
  const reparto = await method(storeDeliveryMethod, "Reparto en Lima")
  const yape = await method(storePaymentMethod, "Yape")
  const efectivo = await method(storePaymentMethod, "Efectivo al recibir")
  const kevin = (
    await tx
      .select({ id: storeCourier.id })
      .from(storeCourier)
      .where(
        and(
          eq(storeCourier.storeId, storeId),
          isNull(storeCourier.userId),
          sql`lower(btrim(${storeCourier.name})) like 'kevin%'`,
        ),
      )
  )[0]?.id
  const items = {
    negra36: await variant("Zapatilla urbana", "negra 36"),
    negra37: await variant("Zapatilla urbana", "negra 37"),
    negra38: await variant("Zapatilla urbana", "negra 38"),
    negra39: await variant("Zapatilla urbana", "negra 39"),
    negra42: await variant("Zapatilla urbana", "negra 42"),
    blanca36: await variant("Zapatilla urbana", "blanca 36"),
    blanca37: await variant("Zapatilla urbana", "blanca 37"),
    blanca40: await variant("Zapatilla urbana", "blanca 40"),
    blanca41: await variant("Zapatilla urbana", "blanca 41"),
    beige36: await variant("Sandalia", "beige 36"),
    beige37: await variant("Sandalia", "beige 37"),
    negraSandalia38: await variant("Sandalia", "negra 38"),
    botin39: await variant("Botín de cuero marrón", "39"),
  }
  if (!reparto || !yape || !efectivo || !kevin || Object.values(items).some((id) => !id)) return
  const { today } = await storeClockIn(tx, storeId)

  // Jhon, de fuera (el del pago al recibir, si ya está), y el cupo de cada uno por franja.
  const [known] = await tx
    .select({ id: storeCourier.id })
    .from(storeCourier)
    .where(
      and(
        eq(storeCourier.storeId, storeId),
        isNull(storeCourier.userId),
        sql`lower(btrim(${storeCourier.name})) like 'jhon%'`,
      ),
    )
  const [jhon] = known
    ? await tx
        .update(storeCourier)
        .set({ phone: "+51944202303", payCents: 800, perSlot: 4 })
        .where(eq(storeCourier.id, known.id))
        .returning({ id: storeCourier.id })
    : await tx
        .insert(storeCourier)
        .values({
          storeId,
          name: "Jhon Quispe",
          phone: "+51944202303",
          payCents: 800,
          failedTripPaid: true,
          perSlot: 4,
          createdBy: rosa.userId,
        })
        .returning({ id: storeCourier.id })
  await tx.update(storeCourier).set({ perSlot: 4 }).where(eq(storeCourier.id, kevin))
  await tx
    .update(storeCourier)
    .set({ perSlot: 2 })
    .where(and(eq(storeCourier.storeId, storeId), eq(storeCourier.userId, lucia.userId)))
  const couriers = { kevin, jhon: jhon!.id }

  /** Un pedido de reparto, en su día, su franja y con quién sale; por Yape, ya confirmado. */
  const make = async (input: {
    name: string
    phone: string
    address: string
    zone: string
    variantId: string
    day: string
    slot: typeof MORNING
    courier: keyof typeof couriers
    pay: "efectivo" | "yape" | "yape_sin_pagar"
  }) => {
    const order = await createOrderIn(
      tx,
      storeId,
      lucia.userId,
      orderInput.parse({
        channel: "whatsapp",
        customerName: input.name,
        customerPhone: input.phone,
        address: input.address,
        lines: [{ variantId: input.variantId, quantity: 1 }],
        deliveryMethodId: reparto,
        zone: input.zone,
        paymentMethodId: input.pay === "efectivo" ? efectivo : yape,
        deliverOn: input.day,
      } satisfies Partial<z.input<typeof orderInput>>),
    )
    await reschedule(tx, lucia, storeId, order.id, {
      deliverOn: input.day,
      slot: input.slot,
      courier: { courierId: couriers[input.courier] },
    })
    if (input.pay === "yape") {
      const receipt = await addReceipt(
        tx,
        null,
        lucia,
        storeId,
        order.id,
        { amountCents: order.totalCents, operation: String(10_000_000 + order.number) },
        null,
      )
      await reviewPayment(tx, rosa, storeId, order.id, receipt.payments.at(-1)?.id ?? "", {
        decision: "confirmar",
      })
    }
    return order
  }
  const centro = "Centro y Lima Moderna"

  // Hoy: a la tarde Kevin y Jhon llegan a su cupo (Lucía ya lleva sus 2): la franja está llena.
  await make({
    name: "Mariana Vargas",
    phone: "+51 951 300 101",
    address: "Av. Grau 520, Barranco",
    zone: centro,
    variantId: items.negra36!,
    day: today,
    slot: MORNING,
    courier: "jhon",
    pay: "efectivo",
  })
  await make({
    name: "Lourdes Díaz",
    phone: "+51 951 300 102",
    address: "Av. Nicolás Ayllón 4120, Ate",
    zone: "Lima Este",
    variantId: items.blanca36!,
    day: today,
    slot: AFTERNOON,
    courier: "kevin",
    pay: "efectivo",
  })
  await make({
    name: "Pamela Quiroz",
    phone: "+51 951 300 103",
    address: "Jr. Huánuco 880, La Victoria",
    zone: centro,
    variantId: items.blanca37!,
    day: today,
    slot: AFTERNOON,
    courier: "kevin",
    pay: "efectivo",
  })
  await make({
    name: "Carmen Rojas",
    phone: "+51 951 300 104",
    address: "Av. Los Ruiseñores 310, Santa Anita",
    zone: "Lima Este",
    variantId: items.negra38!,
    day: today,
    slot: AFTERNOON,
    courier: "kevin",
    pay: "efectivo",
  })
  await make({
    name: "Mónica Salas",
    phone: "+51 951 300 105",
    address: "Av. Túpac Amaru 2210, Comas",
    zone: "Lima Norte",
    variantId: items.beige36!,
    day: today,
    slot: AFTERNOON,
    courier: "jhon",
    pay: "efectivo",
  })
  await make({
    name: "Brenda Choque",
    phone: "+51 951 300 106",
    address: "Av. Industrial 1450, Independencia",
    zone: "Lima Norte",
    variantId: items.botin39!,
    day: today,
    slot: AFTERNOON,
    courier: "jhon",
    pay: "efectivo",
  })
  await make({
    name: "Teresa Huertas",
    phone: "+51 951 300 107",
    address: "Av. Perú 3010, San Martín de Porres",
    zone: "Lima Norte",
    variantId: items.blanca40!,
    day: today,
    slot: AFTERNOON,
    courier: "jhon",
    pay: "efectivo",
  })
  await make({
    name: "Lucía Fernández",
    phone: "+51 951 300 108",
    address: "Jr. Trujillo 455, Rímac",
    zone: centro,
    variantId: items.blanca41!,
    day: today,
    slot: AFTERNOON,
    courier: "jhon",
    pay: "efectivo",
  })

  // La semana: mañana, pasado y la semana siguiente.
  const tomorrow = addDays(today, 1)
  const after = addDays(today, 2)
  await make({
    name: "Ana Lucía Torres",
    phone: "+51 951 300 109",
    address: "Av. Benavides 3480, Surco",
    zone: centro,
    variantId: items.negra37!,
    day: tomorrow,
    slot: MORNING,
    courier: "kevin",
    pay: "yape",
  })
  await make({
    name: "Rosario Inga",
    phone: "+51 951 300 110",
    address: "Calle Berlín 310, Miraflores",
    zone: centro,
    variantId: items.negraSandalia38!,
    day: tomorrow,
    slot: MORNING,
    courier: "kevin",
    pay: "efectivo",
  })
  await make({
    name: "Katherine Paz",
    phone: "+51 951 300 111",
    address: "Av. Colonial 1620, Callao",
    zone: "Callao",
    variantId: items.negra39!,
    day: tomorrow,
    slot: AFTERNOON,
    courier: "jhon",
    pay: "yape",
  })
  await make({
    name: "Fátima Rojas",
    phone: "+51 951 300 112",
    address: "Av. Angamos 1550, Surquillo",
    zone: centro,
    variantId: items.beige37!,
    day: tomorrow,
    slot: AFTERNOON,
    courier: "kevin",
    pay: "yape_sin_pagar",
  })
  await make({
    name: "Liliana Chávez",
    phone: "+51 951 300 113",
    address: "Av. Javier Prado 450, San Isidro",
    zone: centro,
    variantId: items.negra42!,
    day: after,
    slot: MORNING,
    courier: "kevin",
    pay: "yape",
  })
  await make({
    name: "Erika Mamani",
    phone: "+51 951 300 114",
    address: "Av. Naranjal 890, Los Olivos",
    zone: "Lima Norte",
    variantId: items.blanca40!,
    day: after,
    slot: MORNING,
    courier: "jhon",
    pay: "efectivo",
  })
  await make({
    name: "Giuliana Paredes",
    phone: "+51 951 300 115",
    address: "Av. Caminos del Inca 2300, Surco",
    zone: centro,
    variantId: items.blanca41!,
    day: addDays(today, 7),
    slot: MORNING,
    courier: "kevin",
    pay: "efectivo",
  })
  await make({
    name: "Roxana Tello",
    phone: "+51 951 300 116",
    address: "Calle Schell 120, Miraflores",
    zone: centro,
    variantId: items.blanca36!,
    day: addDays(today, 8),
    slot: AFTERNOON,
    courier: "jhon",
    pay: "efectivo",
  })

  // Kiara (cambios y devoluciones): Kevin hace su recojo de hoy a la tarde, en su ruta.
  const trips = await tx
    .update(saleOrder)
    .set({ courierId: kevin, slotStart: AFTERNOON.start, slotEnd: AFTERNOON.end })
    .where(
      and(
        eq(saleOrder.storeId, storeId),
        eq(saleOrder.customerName, "Kiara Soto"),
        isNotNull(saleOrder.exchangeOfId),
        isNull(saleOrder.courierId),
      ),
    )
    .returning({ id: saleOrder.id })
  for (const trip of trips)
    await tx
      .update(returnCase)
      .set({ courierId: kevin, slotStart: AFTERNOON.start, slotEnd: AFTERNOON.end })
      .where(eq(returnCase.exchangeOrderId, trip.id))

  // El feriado: Carolina se anotó para ese día antes de que la tienda lo marcara.
  const holiday = nextHoliday(addDays(today, 2))
  await make({
    name: "Carolina Ugarte",
    phone: "+51 951 300 117",
    address: "Av. El Polo 670, Surco",
    zone: centro,
    variantId: items.blanca37!,
    day: holiday.day,
    slot: MORNING,
    courier: "kevin",
    pay: "efectivo",
  })
  await tx
    .insert(storeHoliday)
    .values({ storeId, day: holiday.day, name: holiday.name, createdBy: rosa.userId })
    .onConflictDoNothing()
}
