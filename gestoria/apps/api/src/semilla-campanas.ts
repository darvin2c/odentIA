import { randomUUID } from "node:crypto"
import {
  type ArgosAction,
  type ArgosOffer,
  argosBrief,
  conversation,
  conversationMessage,
  customer,
  customerConsent,
  type Db,
  product,
  productPromotion,
  productVariant,
  saleOrder,
  stockMovement,
} from "@gestoria/db"
import { and, desc, eq, isNull, sql } from "drizzle-orm"
import { ARGOS_ACTOR, SOFI_ACTOR } from "./agente.js"
import { makeSku } from "./catalogo.js"
import { addDays, dayIn, startOfDay } from "./hora.js"
import { ALWAYS_DONT, CAMPAIGN_TEMPLATES, mondayOf } from "./sofi/campanas.js"
import { runCampaignsIn } from "./sofi/campanas-vuelta.js"

/**
 * Las campañas de Argos en Calzados Rosa (lienzo «Clientas bien perfiladas y Argos que hace el
 * marketing solo»), como en el prototipo: una semana con encargos ya enviados y cómo terminó cada
 * uno, y lo que Argos planea con lo de hoy.
 *
 * - Lo nuevo y lo que se acaba: la «Sandalia de plataforma» entró hace 5 días (lo nuevo en su talla)
 *   y el «Limpiador de zapatillas» dura unos 45 días. La Zapatilla urbana y la Sandalia ya combinan
 *   y la «Semana de sandalias» ya empezó (`semilla-catalogo.ts`); se suma el «Adelanto de verano»
 *   de los botines, que empieza mañana (el adelanto para las VIP).
 * - Esta semana, Sofi les escribió por encargo de Argos: Natalia Gómez compró por «Lo que combina»,
 *   Lorena Vargas por «Recuperar en riesgo» y Teresa Huerta por «Carrito sin pagar»; Cecilia Ramos
 *   respondió «lo pienso»; Daniela Cruz no respondió, y Fiorella Quispe pidió la baja después de
 *   «Lo nuevo». Cada una con su chat de WhatsApp y su permiso (lo que dijo ella).
 * - HOY NO HAY CANAL: que un mensaje se envió (`sent_at`, `send_state`) lo diría el aviso de
 *   WhatsApp. Aquí lo pone el dueño de la base SOLO para que la demo muestre «Campañas» con
 *   cifras; en la app nada lo escribe así hasta la Bandeja. Lo demás (el plan de hoy) lo arma la
 *   vuelta de siempre (`runCampaignsIn`).
 *
 * Solo para desarrollo, como el resto de `semilla.ts`, con el dueño de la base. Se agrega una vez:
 * si la tienda ya tiene encargos, no toca nada.
 */

const HOUR = 3_600_000
const DAY = 24 * HOUR
const RATE = 233_900
const TZ = "America/Lima"

export async function seedDemoCampaigns(ownerDb: Db, storeId: string, now = new Date()) {
  await ownerDb.transaction(async (raw) => {
    const tx = raw as unknown as Db
    const [done] = await tx
      .select({ id: argosBrief.id })
      .from(argosBrief)
      .where(eq(argosBrief.storeId, storeId))
      .limit(1)
    if (done) return
    await seedCatalog(tx, storeId, now)
    await seedWeek(tx, storeId, now)
    // Lo que Argos planea con lo de hoy (y escribe, si es su horario), con la vuelta de siempre.
    await runCampaignsIn(tx, storeId, now)
  })
}

/* ---------------------------------------------------------------- el catálogo */

async function seedCatalog(tx: Db, storeId: string, now: Date) {
  const today = dayIn(TZ, now)
  const skus = new Set<string>()
  const add = async (input: {
    name: string
    category: string
    listPriceCents: number
    minPriceCents: number | null
    options: { name: string; values: string[] }[]
    values: string[][]
    stock: number
    daysAgo: number
    lastsDays?: number
  }) => {
    const [row] = await tx
      .insert(product)
      .values({
        storeId,
        name: input.name,
        category: input.category,
        description: "",
        listPriceCents: input.listPriceCents,
        minPriceCents: input.minPriceCents,
        options: input.options,
        lastsDays: input.lastsDays ?? null,
        createdAt: new Date(now.getTime() - input.daysAgo * DAY),
      })
      .returning({ id: product.id })
    for (const values of input.values) {
      const [variant] = await tx
        .insert(productVariant)
        .values({
          storeId,
          productId: row!.id,
          optionValues: values,
          sku: makeSku(input.name, values, skus),
        })
        .returning({ id: productVariant.id })
      await tx.insert(stockMovement).values({
        storeId,
        variantId: variant!.id,
        kind: "entrada",
        quantity: input.stock,
        unitCostCents: Math.round(input.listPriceCents * 0.45),
        actorUserId: "semilla-mario",
        createdAt: new Date(now.getTime() - input.daysAgo * DAY),
      })
    }
    return row!.id
  }
  await add({
    name: "Sandalia de plataforma",
    category: "Sandalias",
    listPriceCents: 13900,
    minPriceCents: 12900,
    options: [
      { name: "Color", values: ["blanca"] },
      { name: "Talla", values: ["35", "36", "37", "38", "39"] },
    ],
    values: ["35", "36", "37", "38", "39"].map((size) => ["blanca", size]),
    stock: 3,
    daysAgo: 5,
  })
  await add({
    name: "Limpiador de zapatillas",
    category: "Cuidado",
    listPriceCents: 1900,
    minPriceCents: null,
    options: [],
    values: [[]],
    stock: 20,
    daysAgo: 30,
    lastsDays: 45,
  })
  // El adelanto para las VIP: la promoción de los botines empieza mañana.
  const [botin] = await tx
    .select({ id: product.id })
    .from(product)
    .where(and(eq(product.storeId, storeId), eq(product.name, "Botín de cuero marrón")))
  if (botin)
    await tx.insert(productPromotion).values({
      storeId,
      productId: botin.id,
      name: "Adelanto de verano",
      percentOff: 20,
      startsOn: addDays(today, 1),
      endsOn: addDays(today, 8),
    })
}

/* ---------------------------------------------------------------- la semana */

interface Sent {
  name: string
  action: ArgosAction
  /** Hace cuánto se envió el primer mensaje. */
  sentAgo: number
  reason: string
  offer: ArgosOffer
  dont: string[]
  text: string
  /** Lo que respondió ella, después del mensaje. */
  replies?: { after: number; text: string }[]
  /** El pedido que salió de la campaña: el más reciente de ella. */
  bought?: boolean
  /** Pidió la baja después. */
  optOut?: { after: number; text: string }
}

async function seedWeek(tx: Db, storeId: string, now: Date) {
  const today = dayIn(TZ, now)
  const weekOf = mondayOf(today)
  const deadline = startOfDay(TZ, addDays(weekOf, 7))
  const idOf = async (name: string, table: typeof product) => {
    const [row] = await tx
      .select({ id: table.id })
      .from(table)
      .where(and(eq(table.storeId, storeId), eq(table.name, name)))
    return row?.id
  }
  const plataforma = await idOf("Sandalia de plataforma", product)
  const zapatilla = await idOf("Zapatilla urbana", product)
  const week: Sent[] = [
    {
      name: "Natalia Gómez",
      action: "combina",
      sentAgo: 4,
      reason: "recibió su sandalia hace 3 días y zapatilla urbana combina con ella",
      offer: {
        text: "Zapatilla urbana blanca en talla 37 a S/ 129, en su próximo pedido. Sin descuento.",
        productId: zapatilla,
        priceCents: 12900,
        floorCents: 12900,
      },
      dont: ["Sin descuento: va al precio de hoy."],
      text: "Hola, Natalia. ¿Te llegó bien tu sandalia? Va muy bien con zapatilla urbana blanca en talla 37 (S/ 129). ¿Te la separo?",
      replies: [
        { after: 2, text: "¡Sí, me encantó! ¿El mocasín azul en 38 hay?" },
        { after: 3, text: "Ya, mándamelo" },
      ],
      bought: true,
    },
    {
      name: "Lorena Vargas",
      action: "recuperar",
      sentAgo: 4.5,
      reason: "compró zapatillas hace 71 días y su ritmo es cada 40 · en riesgo",
      offer: {
        text: "Zapatilla urbana blanca en talla 39 a S/ 129. Si duda, una sola rebaja hasta S/ 119, pagando ese día.",
        productId: zapatilla,
        priceCents: 12900,
        floorCents: 11900,
      },
      dont: [
        "No bajar de S/ 119: es el mínimo que dejó la tienda.",
        "Una sola oferta: no mejorarla si insiste.",
      ],
      text: "Hola, Lorena. ¿Qué tal tus zapatillas? Volvió la zapatilla urbana blanca en talla 39. ¿Te mando fotos?",
      replies: [
        { after: 1, text: "Sí, mándame" },
        { after: 2, text: "Ya, la quiero si me la dejas en 120" },
      ],
      bought: true,
    },
    {
      name: "Teresa Huerta",
      action: "carrito",
      sentAgo: 2,
      reason: "dejó en su carrito zapatilla urbana · negra 39 hace 3 horas",
      offer: { text: "El mismo carrito, al precio guardado. Sin rebaja nueva." },
      dont: ["No sumar productos que no pidió.", "Sin rebaja nueva: es el precio guardado."],
      text: "Hola, Teresa. Tu carrito sigue aquí: zapatilla urbana · negra 39, S/ 139. ¿Te ayudo a terminar?",
      replies: [{ after: 0.5, text: "Uy sí, ya te pago" }],
      bought: true,
    },
    {
      name: "Cecilia Ramos",
      action: "despertar",
      sentAgo: 4,
      reason: "no compra hace 120 días y compraba mocasines 39 · dormida",
      offer: {
        text: "Sandalia de plataforma blanca en talla 39 a S/ 139. Si duda, una sola rebaja hasta S/ 129, pagando ese día.",
        productId: plataforma,
        priceCents: 13900,
        floorCents: 12900,
      },
      dont: [
        "No bajar de S/ 129: es el mínimo que dejó la tienda.",
        "Una sola oferta: no mejorarla si insiste.",
      ],
      text: "Hola, Cecilia. Hace tiempo no te vemos por Calzados Rosa. Llegó sandalia de plataforma blanca en talla 39. ¿Te mando fotos?",
    },
    {
      name: "Daniela Cruz",
      action: "nuevo",
      sentAgo: 3,
      reason: "compró sandalias 2 veces y llegó sandalia de plataforma en talla 36",
      offer: {
        text: "Sandalia de plataforma blanca en talla 36 a S/ 139. Rebaja solo si la pide, hasta S/ 129.",
        productId: plataforma,
        priceCents: 13900,
        floorCents: 12900,
      },
      dont: ["No bajar de S/ 129: es el mínimo que dejó la tienda."],
      text: "Hola, Daniela. Llegó sandalia de plataforma blanca en talla 36. Cuesta S/ 139. ¿Te mando fotos?",
    },
    {
      name: "Fiorella Quispe",
      action: "nuevo",
      sentAgo: 3,
      reason: "compró sandalias 2 veces y llegó sandalia de plataforma en talla 36",
      offer: {
        text: "Sandalia de plataforma blanca en talla 36 a S/ 139. Rebaja solo si la pide, hasta S/ 129.",
        productId: plataforma,
        priceCents: 13900,
        floorCents: 12900,
      },
      dont: ["No bajar de S/ 129: es el mínimo que dejó la tienda."],
      text: "Hola, Fiorella. Llegó sandalia de plataforma blanca en talla 36. Cuesta S/ 139. ¿Te mando fotos?",
      optOut: { after: 1, text: "Gracias, pero ya no me manden promociones" },
    },
  ]

  for (const s of week) {
    const [root] = await tx
      .select({ id: customer.id })
      .from(customer)
      .where(
        and(eq(customer.storeId, storeId), eq(customer.name, s.name), isNull(customer.mergedInto)),
      )
      .orderBy(customer.createdAt)
      .limit(1)
    if (!root) continue
    const sentAt = new Date(now.getTime() - s.sentAgo * DAY)
    // Su chat de WhatsApp: el de sus pedidos si lo tiene (Cecilia); si no, uno nuevo con el último.
    const orders = await tx
      .select({
        id: saleOrder.id,
        conversationId: saleOrder.conversationId,
        createdAt: saleOrder.createdAt,
      })
      .from(saleOrder)
      .innerJoin(customer, eq(customer.id, saleOrder.customerId))
      .where(
        and(
          eq(saleOrder.storeId, storeId),
          sql`coalesce(${customer.mergedInto}, ${customer.id}) = ${root.id}`,
        ),
      )
      .orderBy(desc(saleOrder.createdAt))
    let conversationId = orders.find((o) => o.conversationId)?.conversationId ?? null
    const started = new Date(now.getTime() - 200 * DAY)
    const first = orders.at(-1)
    if (!conversationId) {
      const [conv] = await tx
        .insert(conversation)
        .values({
          storeId,
          channel: "whatsapp",
          customerName: s.name,
          createdBy: "canal",
          createdAt: started,
        })
        .returning({ id: conversation.id })
      conversationId = conv!.id
      // Su primer chat fue el de su primera compra.
      if (first)
        await tx.update(saleOrder).set({ conversationId }).where(eq(saleOrder.id, first.id))
    }
    // Ahí aceptó las promociones, con sus palabras (si no lo había dicho ya).
    const [asked] = await tx
      .select({ id: customerConsent.id })
      .from(customerConsent)
      .where(eq(customerConsent.conversationId, conversationId))
      .limit(1)
    if (!asked) {
      const at = first?.createdAt ?? started
      const [said] = await tx
        .insert(conversationMessage)
        .values({
          storeId,
          conversationId,
          author: "cliente",
          text: "Sí, avísame cuando llegue algo en mi talla",
          actorUserId: "canal",
          createdAt: at,
        })
        .returning({ id: conversationMessage.id })
      await tx.insert(customerConsent).values({
        storeId,
        customerId: root.id,
        conversationId,
        channel: "whatsapp",
        state: "si",
        messageId: said!.id,
        quote: "Sí, avísame cuando llegue algo en mi talla",
        actorUserId: SOFI_ACTOR,
        createdAt: at,
      })
    }
    const briefId = randomUUID()
    const [message] = await tx
      .insert(conversationMessage)
      .values({
        storeId,
        conversationId,
        author: "sofi",
        text: s.text,
        delivery: "sin_enviar",
        needsTemplate: true,
        followUp: s.action,
        followUpRef: briefId,
        detail: { encargo: "argos", campana: s.action },
        actorUserId: ARGOS_ACTOR,
        createdAt: sentAt,
      })
      .returning({ id: conversationMessage.id })
    let lastCustomerAt: Date | null = null
    for (const reply of s.replies ?? []) {
      const at = new Date(sentAt.getTime() + reply.after * HOUR)
      await tx.insert(conversationMessage).values({
        storeId,
        conversationId,
        author: "cliente",
        text: reply.text,
        actorUserId: "canal",
        createdAt: at,
      })
      lastCustomerAt = at
    }
    if (s.optOut) {
      const at = new Date(sentAt.getTime() + s.optOut.after * DAY)
      const [said] = await tx
        .insert(conversationMessage)
        .values({
          storeId,
          conversationId,
          author: "cliente",
          text: s.optOut.text,
          actorUserId: "canal",
          createdAt: at,
        })
        .returning({ id: conversationMessage.id })
      await tx.insert(customerConsent).values({
        storeId,
        customerId: root.id,
        conversationId,
        channel: "whatsapp",
        state: "baja",
        messageId: said!.id,
        quote: s.optOut.text,
        actorUserId: SOFI_ACTOR,
        createdAt: at,
      })
      lastCustomerAt = at
    }
    if (lastCustomerAt)
      await tx
        .update(conversation)
        .set({ lastCustomerAt, updatedAt: lastCustomerAt })
        .where(
          and(
            eq(conversation.id, conversationId),
            sql`coalesce(last_customer_at, 'epoch') < ${lastCustomerAt.toISOString()}`,
          ),
        )
    await tx.insert(argosBrief).values({
      id: briefId,
      storeId,
      customerId: root.id,
      conversationId,
      action: s.action,
      ref: s.action === "carrito" ? (orders[0]?.id ?? briefId) : (s.offer.productId ?? briefId),
      weekOf,
      reason: s.reason,
      offer: s.offer,
      deadlineAt: deadline,
      dont: [...s.dont, ...ALWAYS_DONT],
      state: s.optOut ? "cerrado" : "escrito",
      messageId: message!.id,
      template: CAMPAIGN_TEMPLATES[s.action],
      costMicros: RATE,
      // Lo diría el aviso del canal; hoy lo pone la semilla (ver arriba).
      sendState: s.replies?.length ? "leido" : "entregado",
      sentAt,
      createdAt: new Date(sentAt.getTime() - HOUR),
      updatedAt: sentAt,
    })
    // La venta: su último pedido, que Sofi armó con el encargo y que pagó después del mensaje.
    const last = orders[0]
    if (s.bought && last) {
      await tx.update(saleOrder).set({ argosBriefId: briefId }).where(eq(saleOrder.id, last.id))
      if (s.action === "carrito") {
        // El carrito: anotado 3 horas antes del mensaje y pagado una hora después.
        const paid = new Date(sentAt.getTime() + HOUR)
        await tx
          .update(saleOrder)
          .set({ createdAt: new Date(sentAt.getTime() - 3 * HOUR) })
          .where(eq(saleOrder.id, last.id))
        await tx.execute(sql`alter table order_payment disable trigger order_payment_step`)
        await tx.execute(sql`update order_payment set created_at = ${paid.toISOString()},
          reviewed_at = ${paid.toISOString()} where order_id = ${last.id}`)
        await tx.execute(sql`alter table order_payment enable trigger order_payment_step`)
      }
    }
  }
}
