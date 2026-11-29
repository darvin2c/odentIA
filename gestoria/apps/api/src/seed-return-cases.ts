import {
  conversation,
  conversationMessage,
  conversationTopic,
  type Db,
  orderEvent,
  orderPayment,
  product,
  productPhoto,
  productVariant,
  returnCase,
  saleOrder,
  stockMovement,
  storeCourier,
  storeDeliveryMethod,
  storePaymentMethod,
} from "@gestoria/db"
import { and, eq, isNotNull, ne } from "drizzle-orm"
import type { z } from "zod"
import type { Person } from "./account.js"
import { SOFI_ACTOR } from "./agent.js"
import type { Buckets } from "./files.js"
import {
  addReceipt,
  createOrderIn,
  markDelivered,
  markShipped,
  orderInput,
  reviewPayment,
  trySale,
} from "./orders.js"
import {
  addCasePhotoIn,
  approveCaseIn,
  type CaseInput,
  receiveCaseIn,
  requestCaseIn,
  reviewCaseIn,
} from "./return-cases.js"
import { addDays, storeClockIn } from "./time.js"

/**
 * Los cambios y devoluciones con la política de la tienda (lienzo de Pedidos, tableros 10 y 11),
 * con los casos del prototipo, armados con las mismas operaciones que usan Sofi y el equipo. La
 * política es la recomendada de Calzado (7 días, sin uso y con su caja, el primer cambio sin costo,
 * Sofi ofrece primero el saldo a favor). Corre después de las clientas y de los cambios de antes:
 *
 * - Andrea Castillo: la sandalia beige 37 le quedó chica, la 38 al mismo precio; Kevin lleva la 38 y
 *   recoge la 37 en el mismo viaje. Por aprobar.
 * - Patricia Gómez: la zapatilla blanca por el mocasín azul, S/ 20 más. Por aprobar.
 * - Jimena Prado: 12 días de 7, fuera de plazo, e insiste: «Decidir».
 * - Gabriela Ruiz: la zapatilla negra vino con la suela despegada, con su foto; el par nuevo ya
 *   salió en el mismo viaje del recojo y queda «Revisar» (garantía con el proveedor).
 * - Renata Flores: devolución total desde Arequipa por Shalom; pagó por la pasarela, ya llegó y se
 *   revisó: «Aprobar la devolución».
 * - Daniela Ríos: devuelve uno de dos (la zapatilla; la sandalia, que era de oferta, solo se cambia);
 *   pagó con Yape, se revisó: «Ya lo devolví».
 * - Kiara Soto: no había su talla y eligió saldo a favor; Kevin la recoge hoy («Por recoger»).
 * - Sandra Paz: el mocasín por la zapatilla, S/ 20 menos, lo trae a la tienda: Sofi le ofrece
 *   primero el saldo a favor (con la otra política, se lo devolvería por Yape). Por aprobar.
 * - Melissa Vargas: cambió por algo más barato y ya tiene S/ 20 a favor en su ficha.
 * - Carolina Díaz, Fernanda Campos y Milagros Rojas: el mocasín azul les quedó chico, y ya se lo
 *   cambiaron por una talla más. Es más de un tercio de lo entregado en 60 días: gestorIA propone
 *   en «Lo que aprendió» que Sofi diga que calza pequeño («Lo que aprende gestorIA», tablero 10).
 *
 * Se agrega una vez: si la tienda ya tiene un caso, no los toca.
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

const DAY_MS = 86_400_000

export async function seedDemoReturns(
  tx: Db,
  storeId: string,
  files: Buckets | null = null,
): Promise<void> {
  const [already] = await tx
    .select({ id: returnCase.id })
    .from(returnCase)
    .where(eq(returnCase.storeId, storeId))
    .limit(1)
  if (already) return
  // Lo que llevan estos pedidos entra antes al stock (una entrada por variante): así no choca con
  // lo que otras partes de la semilla dejaron separado.
  const stocked = new Set<string>()
  const variant = async (name: string, values: string) => {
    const rows = await tx
      .select({ id: productVariant.id, values: productVariant.optionValues })
      .from(productVariant)
      .innerJoin(product, eq(product.id, productVariant.productId))
      .where(and(eq(productVariant.storeId, storeId), eq(product.name, name)))
    const row = rows.find((r) => r.values.join(" ") === values)
    if (!row) throw new Error(`semilla: falta ${name} ${values}`)
    if (!stocked.has(row.id)) {
      stocked.add(row.id)
      await tx.insert(stockMovement).values({
        storeId,
        variantId: row.id,
        kind: "entry",
        quantity: 2,
        reason: "Llegó del proveedor",
        actorUserId: rosa.userId,
      })
    }
    return row.id
  }
  const idOf = async (
    table: typeof storePaymentMethod | typeof storeDeliveryMethod,
    name: string,
  ) => {
    const [row] = await tx
      .select({ id: table.id })
      .from(table)
      .where(and(eq(table.storeId, storeId), eq(table.name, name)))
    if (!row) throw new Error(`semilla: falta ${name}`)
    return row.id
  }
  const reparto = await idOf(storeDeliveryMethod, "Reparto en Lima")
  const provincia = await idOf(storeDeliveryMethod, "Envío a provincia")
  const yape = await idOf(storePaymentMethod, "Yape")
  const link = await idOf(storePaymentMethod, "Link de pago (Yape o tarjeta)")
  const [kevin] = await tx
    .select({ id: storeCourier.id })
    .from(storeCourier)
    .where(and(eq(storeCourier.storeId, storeId), eq(storeCourier.name, "Kevin")))
  const { today } = await storeClockIn(tx, storeId)

  /** Un pedido entregado hace `days` días, pagado con Yape (o por el link), con sus líneas. */
  const delivered = async (
    input: Partial<z.input<typeof orderInput>>,
    days: number,
    byLink = false,
  ) => {
    const order = await createOrderIn(
      tx,
      storeId,
      lucia.userId,
      orderInput.parse({
        channel: "whatsapp",
        deliveryMethodId: reparto,
        zone: "Cerca",
        paymentMethodId: byLink ? link : yape,
        ...input,
      }),
    )
    if (byLink) {
      // Pagó por la pasarela: el pago confirmado con su número, como lo deja el aviso del proveedor.
      await tx.insert(orderPayment).values({
        storeId,
        orderId: order.id,
        kind: "link",
        status: "confirmed",
        amountCents: order.totalCents,
        methodName: "Link de pago (Yape o tarjeta)",
        methodType: "68",
        provider: "mercadopago",
        providerRef: `demo-${order.number}`,
        reviewedAt: new Date(),
      })
      const [row] = await tx
        .update(saleOrder)
        .set({ state: "to_ship", heldUntil: null })
        .where(eq(saleOrder.id, order.id))
        .returning()
      await trySale(tx, row!, lucia.userId)
    } else {
      const detail = await addReceipt(
        tx,
        null,
        lucia,
        storeId,
        order.id,
        // El número del pedido lleva sus letras («CR-0028»): la operación, solo con sus cifras.
        {
          amountCents: order.totalCents,
          operation: `00${900_000 + Number(order.number.replace(/\D/g, ""))}`,
        },
        null,
      )
      await reviewPayment(tx, rosa, storeId, order.id, detail.payments.at(-1)!.id, {
        decision: "confirm",
      })
    }
    if (input.deliveryMethodId === provincia)
      await markShipped(tx, lucia, storeId, order.id, { tracking: "SHALOM-77120", agency: null })
    await markDelivered(tx, lucia, storeId, order.id, {
      collectedCents: null,
      methodId: null,
      payments: [],
    })
    // Se entregó hace `days` días: con esa fecha se cuenta el plazo de la política.
    const at = new Date(Date.now() - days * DAY_MS)
    await tx.update(orderEvent).set({ createdAt: at }).where(eq(orderEvent.orderId, order.id))
    await tx.update(saleOrder).set({ createdAt: at }).where(eq(saleOrder.id, order.id))
    return order.id
  }
  const ask = (orderId: string, input: Partial<CaseInput>, actor = SOFI_ACTOR) =>
    requestCaseIn(tx, storeId, actor, orderId, {
      kind: "exchange",
      motive: "too_small",
      said: null,
      notChangeable: null,
      returns: [],
      takes: [],
      way: "pickup",
      agency: null,
      agencyCity: null,
      wants: null,
      pickupOn: null,
      ...input,
    })
  const approve = (caseId: string, pickupOn: string | null = null) =>
    approveCaseIn(tx, storeId, rosa.userId, caseId, { pickupOn })

  // Andrea Castillo: ya tiene su sandalia beige 37 entregada (`seed-customers.ts`).
  const [andrea] = await tx
    .select({ id: saleOrder.id })
    .from(saleOrder)
    .where(
      and(
        eq(saleOrder.storeId, storeId),
        eq(saleOrder.customerName, "Andrea Castillo"),
        eq(saleOrder.state, "delivered"),
      ),
    )
    .limit(1)
  if (andrea) {
    // Se entregó hace 3 días, y lo de antes, antes (sus pasos quedan en orden).
    await tx
      .update(orderEvent)
      .set({ createdAt: new Date(Date.now() - 3 * DAY_MS - 3_600_000) })
      .where(and(eq(orderEvent.orderId, andrea.id), ne(orderEvent.action, "delivered")))
    await tx
      .update(orderEvent)
      .set({ createdAt: new Date(Date.now() - 3 * DAY_MS) })
      .where(and(eq(orderEvent.orderId, andrea.id), eq(orderEvent.action, "delivered")))
    await ask(andrea.id, {
      said: "Hola, la sandalia me quedó chica, ¿me la cambias por la 38?",
      returns: [{ variantId: await variant("Sandalia", "beige 37"), quantity: 1 }],
      takes: [{ variantId: await variant("Sandalia", "beige 38"), quantity: 1 }],
      pickupOn: addDays(today, 1),
    })
  }

  // Patricia: la zapatilla blanca por el mocasín azul, que cuesta S/ 20 más.
  const patricia = await delivered(
    {
      customerName: "Patricia Gómez",
      customerPhone: "+51 944 120 300",
      address: "Av. Arequipa 2450, Lince",
      lines: [{ variantId: await variant("Zapatilla urbana", "blanca 39"), quantity: 1 }],
    },
    4,
  )
  await ask(patricia, {
    motive: "other_model",
    said: "¿La puedo cambiar por el mocasín azul? Pago la diferencia",
    returns: [{ variantId: await variant("Zapatilla urbana", "blanca 39"), quantity: 1 }],
    takes: [{ variantId: await variant("Mocasín azul", "39"), quantity: 1 }],
    pickupOn: addDays(today, 1),
  })

  // Jimena: 12 días de 7; Sofi se lo explicó e insiste.
  const jimena = await delivered(
    {
      customerName: "Jimena Prado",
      customerPhone: "+51 955 300 412",
      address: "Jr. Los Pinos 155, Surco",
      lines: [{ variantId: await variant("Sandalia", "negra 37"), quantity: 1 }],
    },
    12,
  )
  const jimenaCase = await ask(jimena, {
    motive: "too_big",
    said: "Me quedó grande, la quiero en 36. Solo la usé una vez dentro de casa",
    returns: [{ variantId: await variant("Sandalia", "negra 37"), quantity: 1 }],
    takes: [{ variantId: await variant("Sandalia", "negra 36"), quantity: 1 }],
    pickupOn: addDays(today, 2),
  })
  await tx.update(returnCase).set({ insists: true }).where(eq(returnCase.id, jimenaCase.id))

  // Gabriela: vino con la suela despegada, con su foto. El par nuevo salió en el mismo viaje del
  // recojo; a Rosa solo le queda revisar.
  const gabriela = await delivered(
    {
      customerName: "Gabriela Ruiz",
      customerPhone: "+51 966 401 220",
      address: "Av. Brasil 1820, Pueblo Libre",
      lines: [{ variantId: await variant("Zapatilla urbana", "negra 40"), quantity: 1 }],
    },
    20,
  )
  const gabrielaCase = await ask(gabriela, {
    motive: "fault",
    said: "Se le despegó la suela del talón, te mando la foto",
    returns: [{ variantId: await variant("Zapatilla urbana", "negra 40"), quantity: 1 }],
    takes: [{ variantId: await variant("Zapatilla urbana", "negra 40"), quantity: 1 }],
  })
  // Una foto de la demo que todavía está en la base (las pasa al almacenamiento `seedDemoMedia`).
  // Las del caso van al bucket de las clientas (ADR 0246): sin buckets, el caso queda sin fotos.
  const [stored] = await tx
    .select({ type: productPhoto.contentType, bytes: productPhoto.content })
    .from(productPhoto)
    .where(and(eq(productPhoto.storeId, storeId), isNotNull(productPhoto.content)))
    .limit(1)
  const photo = stored?.bytes ? { bytes: new Uint8Array(stored.bytes), type: stored.type } : null
  if (photo && files)
    await addCasePhotoIn(
      tx,
      files.attachments,
      storeId,
      SOFI_ACTOR,
      gabrielaCase.id,
      "fault",
      photo,
    )
  const gabrielaExchange = await approve(gabrielaCase.id, today)
  await markDelivered(tx, lucia, storeId, gabrielaExchange.exchangeId!, {
    collectedCents: null,
    methodId: null,
    payments: [],
  })
  // La foto del recojo: la que tomó quien la recogió, para revisarla.
  if (photo && files)
    await addCasePhotoIn(
      tx,
      files.attachments,
      storeId,
      lucia.userId,
      gabrielaCase.id,
      "pickup",
      photo,
    )

  // Renata: devolución total desde Arequipa, por Shalom; pagó por la pasarela.
  const renata = await delivered(
    {
      customerName: "Renata Flores",
      customerPhone: "+51 977 210 455",
      address: "Shalom Arequipa, agencia Av. Ejército",
      lines: [{ variantId: await variant("Botín de cuero marrón", "40"), quantity: 1 }],
      deliveryMethodId: provincia,
      zone: null,
      deliveryListCents: 1500,
    },
    5,
    true,
  )
  const renataCase = await ask(renata, {
    kind: "return",
    motive: "unwanted",
    said: "Ya no lo quiero, ¿me devuelven el dinero? Lo mando por Shalom",
    returns: [{ variantId: await variant("Botín de cuero marrón", "40"), quantity: 1 }],
    way: "agency",
    agency: "Shalom",
    agencyCity: "Arequipa",
    wants: "original_method",
  })
  await approve(renataCase.id)
  await receiveCaseIn(tx, storeId, lucia.userId, renataCase.id, {
    note: "Llegó en su caja, sin uso",
    tracking: "SHALOM-90441",
  })
  await reviewCaseIn(tx, storeId, rosa.userId, renataCase.id, {
    lines: [
      { variantId: await variant("Botín de cuero marrón", "40"), outcome: "sellable", note: null },
    ],
  })

  // Daniela: devuelve una de dos; pagó con Yape. Kevin la recogió y Rosa la revisó.
  const daniela = await delivered(
    {
      customerName: "Daniela Ríos",
      customerPhone: "+51 988 120 776",
      address: "Calle Las Begonias 340, San Isidro",
      lines: [
        { variantId: await variant("Sandalia", "beige 36"), quantity: 1 },
        { variantId: await variant("Zapatilla urbana", "blanca 37"), quantity: 1 },
      ],
    },
    2,
  )
  const danielaCase = await ask(daniela, {
    kind: "return",
    motive: "unwanted",
    said: "La zapatilla no me convenció, devuélvanme esa nomás",
    returns: [{ variantId: await variant("Zapatilla urbana", "blanca 37"), quantity: 1 }],
    wants: "original_method",
  })
  await approve(danielaCase.id, today)
  await receiveCaseIn(tx, storeId, lucia.userId, danielaCase.id, {
    note: "Con su caja, sin uso",
    tracking: null,
  })
  await reviewCaseIn(tx, storeId, rosa.userId, danielaCase.id, {
    lines: [
      {
        variantId: await variant("Zapatilla urbana", "blanca 37"),
        outcome: "sellable",
        note: null,
      },
    ],
  })

  // Kiara: no había su talla y eligió el saldo a favor; Kevin la recoge hoy.
  const kiara = await delivered(
    {
      customerName: "Kiara Soto",
      customerPhone: "+51 999 410 220",
      address: "Av. La Marina 2200, San Miguel",
      lines: [{ variantId: await variant("Zapatilla urbana", "blanca 41"), quantity: 1 }],
    },
    3,
  )
  const kiaraCase = await ask(kiara, {
    kind: "return",
    motive: "too_small",
    said: "Me quedó chica y no hay la 42; prefiero dejarlo a favor",
    returns: [{ variantId: await variant("Zapatilla urbana", "blanca 41"), quantity: 1 }],
    wants: "store_credit",
    pickupOn: today,
  })
  const kiaraTrip = await approve(kiaraCase.id, today)
  if (kevin)
    await tx
      .update(saleOrder)
      .set({ courierId: kevin.id })
      .where(eq(saleOrder.id, kiaraTrip.exchangeId!))

  // Sandra: el mocasín por la zapatilla blanca, S/ 20 menos; lo trae a la tienda.
  const sandra = await delivered(
    {
      customerName: "Sandra Paz",
      customerPhone: "+51 911 220 518",
      address: "Av. Universitaria 1801, San Miguel",
      lines: [{ variantId: await variant("Mocasín azul", "40"), quantity: 1 }],
    },
    4,
  )
  await ask(sandra, {
    motive: "other_model",
    said: "Prefiero la zapatilla blanca en 40, la llevo a la tienda",
    returns: [{ variantId: await variant("Mocasín azul", "40"), quantity: 1 }],
    takes: [{ variantId: await variant("Zapatilla urbana", "blanca 40"), quantity: 1 }],
    way: "store",
  })

  // Melissa: cambió por algo más barato y ya tiene su saldo a favor.
  const melissa = await delivered(
    {
      customerName: "Melissa Vargas",
      customerPhone: "+51 922 330 610",
      address: "Av. Salaverry 2010, Jesús María",
      lines: [{ variantId: await variant("Mocasín azul", "38"), quantity: 1 }],
    },
    6,
  )
  const melissaCase = await ask(melissa, {
    motive: "other_model",
    said: "¿La cambio por la zapatilla blanca 38? Lo llevo a la tienda",
    returns: [{ variantId: await variant("Mocasín azul", "38"), quantity: 1 }],
    takes: [{ variantId: await variant("Zapatilla urbana", "blanca 38"), quantity: 1 }],
    way: "store",
    wants: "store_credit",
  })
  const melissaExchange = await approve(melissaCase.id)
  await receiveCaseIn(tx, storeId, lucia.userId, melissaCase.id, { note: null, tracking: null })
  await reviewCaseIn(tx, storeId, rosa.userId, melissaCase.id, {
    lines: [{ variantId: await variant("Mocasín azul", "38"), outcome: "sellable", note: null }],
  })
  await markDelivered(tx, lucia, storeId, melissaExchange.exchangeId!, {
    collectedCents: null,
    methodId: null,
    payments: [],
  })

  // «Lo que aprende gestorIA»: el mocasín azul vuelve porque queda chico. Los tres cambios ya
  // terminaron (Kevin llevó la talla más y recogió la otra, y Rosa la revisó); la propuesta queda
  // por decidir en «Lo que aprendió». Lo que llevan y lo que se llevan entra antes al stock.
  for (const size of ["38", "39", "40", "41"])
    await tx.insert(stockMovement).values({
      storeId,
      variantId: await variant("Mocasín azul", size),
      kind: "entry",
      quantity: 2,
      reason: "Llegó del proveedor",
      actorUserId: rosa.userId,
    })
  for (const [customerName, customerPhone, address, size, next, days] of [
    ["Carolina Díaz", "+51 933 410 118", "Av. Pardo 610, Miraflores", "38", "39", 6],
    ["Fernanda Campos", "+51 933 410 119", "Jr. Huiracocha 1290, Jesús María", "39", "40", 5],
    ["Milagros Rojas", "+51 933 410 120", "Av. Javier Prado Este 4200, San Borja", "40", "41", 4],
  ] as const) {
    const order = await delivered(
      {
        customerName,
        customerPhone,
        address,
        lines: [{ variantId: await variant("Mocasín azul", size), quantity: 1 }],
      },
      days,
    )
    const tight = await ask(order, {
      said: `Me quedó chico, ¿me lo cambias por el ${next}?`,
      returns: [{ variantId: await variant("Mocasín azul", size), quantity: 1 }],
      takes: [{ variantId: await variant("Mocasín azul", next), quantity: 1 }],
      pickupOn: today,
    })
    const exchange = await approve(tight.id, today)
    await markDelivered(tx, lucia, storeId, exchange.exchangeId!, {
      collectedCents: null,
      methodId: null,
      payments: [],
    })
    await reviewCaseIn(tx, storeId, rosa.userId, tight.id, {
      lines: [{ variantId: await variant("Mocasín azul", size), outcome: "sellable", note: null }],
    })
  }

  // Los reclamos que Sofi pasó como un tema: el de Lorena espera a una persona; el de Rocío ya se
  // cerró con lo que se resolvió.
  const complaint = async (input: {
    order: string
    customer: string
    said: string
    reason: string
    hoursAgo: number
    closed?: { by: string; resolution: string; hoursAgo: number }
  }) => {
    const at = new Date(Date.now() - input.hoursAgo * 3_600_000)
    const [chat] = await tx
      .insert(conversation)
      .values({ storeId, channel: "whatsapp", customerName: input.customer, createdBy: "semilla" })
      .returning({ id: conversation.id })
    await tx
      .update(saleOrder)
      .set({ conversationId: chat!.id })
      .where(eq(saleOrder.id, input.order))
    const [said] = await tx
      .insert(conversationMessage)
      .values({
        storeId,
        conversationId: chat!.id,
        author: "customer",
        text: input.said,
        actorUserId: "customer",
        createdAt: at,
      })
      .returning({ id: conversationMessage.id })
    await tx.insert(conversationMessage).values({
      storeId,
      conversationId: chat!.id,
      author: "sofi",
      delivery: "unsent",
      text: "Qué pena, lo siento mucho. Ya se lo paso a una persona del equipo para que lo vea y te escriben por aquí.",
      actorUserId: SOFI_ACTOR,
      createdAt: new Date(at.getTime() + 60_000),
    })
    await tx.insert(conversationTopic).values({
      storeId,
      conversationId: chat!.id,
      orderId: input.order,
      reason: input.reason,
      said: input.said,
      askedMessageIds: [said!.id],
      createdBy: SOFI_ACTOR,
      createdAt: new Date(at.getTime() + 60_000),
      ...(input.closed
        ? {
            closedBy: input.closed.by,
            closedAt: new Date(Date.now() - input.closed.hoursAgo * 3_600_000),
            resolution: input.closed.resolution,
          }
        : {}),
    })
  }
  const lorena = await delivered(
    {
      customerName: "Lorena Paz",
      customerPhone: "+51 922 330 611",
      address: "Jr. Cuzco 340, Lince",
      lines: [{ variantId: await variant("Sandalia", "beige 38"), quantity: 1 }],
    },
    1,
  )
  await complaint({
    order: lorena,
    customer: "Lorena Paz",
    said: "Hola, me llegó la sandalia negra y yo pedí la beige 😕",
    reason: "Le llegó otro color",
    hoursAgo: 3,
  })
  const rocio = await delivered(
    {
      customerName: "Rocío Vega",
      customerPhone: "+51 922 330 612",
      address: "Av. Arequipa 2450, Lince",
      lines: [{ variantId: await variant("Mocasín azul", "38"), quantity: 1 }],
    },
    3,
  )
  await complaint({
    order: rocio,
    customer: "Rocío Vega",
    said: "La caja llegó toda aplastada, el mocasín está bien pero es para regalo",
    reason: "La caja llegó aplastada",
    hoursAgo: 50,
    closed: {
      by: rosa.userId,
      resolution: "Le pedimos disculpas y Kevin le llevó una caja nueva sin costo",
      hoursAgo: 46,
    },
  })
}
