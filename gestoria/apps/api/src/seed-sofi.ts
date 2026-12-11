import {
  agentGap,
  conversation,
  conversationMessage,
  conversationTopic,
  type Db,
  type FollowUp,
  type MessageAuthor,
  product,
  productVariant,
  saleOrder,
  stockRequest,
  storeAgent,
  storeAgentAnswer,
  storeDeliveryMethod,
  storePaymentMethod,
  whatsappSend,
} from "@gestoria/db"
import { and, asc, desc, eq } from "drizzle-orm"
import { ARGOS_ACTOR, SOFI_ACTOR } from "./agent.js"
import { saveMessagePhoto } from "./attachments.js"
import { receiptJpeg } from "./demo-store/images.js"
import type { Buckets } from "./files.js"
import { addReceiptIn, createOrderIn, orderInput } from "./orders.js"
import { questionKey } from "./sofi/knowledge.js"

/**
 * Sofi y Argos en Calzados Rosa (paso B5, tableros 2, 8 y 13): Sofi encendida (lo que sabe va en
 * `seedDemoSofiKnows`); conversaciones de WhatsApp e Instagram como las traerá B2 (una venta negociada con la
 * captura por confirmar, un pedido por pagar, una talla agotada que pidieron y un reclamo que
 * espera a una persona) y lo que Argos le encargó a Sofi. Solo para desarrollo y demostraciones,
 * como el resto de `seed.ts`. Se agrega una vez: si la tienda ya tiene conversaciones, no
 * las toca. Con los buckets (ADR 0246), la captura de Valeria va como foto en su mensaje y en su
 * pago, en la carpeta de su ficha del bucket de las clientas.
 */

const HOUR = 3_600_000

export async function seedDemoSofi(
  tx: Db,
  storeId: string,
  files: Buckets | null = null,
): Promise<void> {
  const [any] = await tx
    .select({ id: conversation.id })
    .from(conversation)
    .where(eq(conversation.storeId, storeId))
    .limit(1)
  if (any) return
  await tx
    .insert(storeAgent)
    .values({ storeId, enabled: true, updatedBy: "semilla-rosa" })
    .onConflictDoNothing()

  const variant = async (name: string, values: string[]) => {
    const rows = await tx
      .select({ id: productVariant.id, values: productVariant.optionValues })
      .from(productVariant)
      .innerJoin(product, eq(product.id, productVariant.productId))
      .where(and(eq(productVariant.storeId, storeId), eq(product.name, name)))
    const row = rows.find((r) => r.values.join(" ") === values.join(" "))
    if (!row) throw new Error(`semilla: falta ${name} ${values.join(" ")}`)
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
    return row!.id
  }
  const reparto = await idOf(storeDeliveryMethod, "Reparto en Lima")
  const yape = await idOf(storePaymentMethod, "Yape")

  /** Una conversación de un canal, con sus mensajes de hace `hoursAgo` horas en adelante. */
  const talk = async (
    channel: "whatsapp" | "instagram" | "messenger",
    customerName: string,
    hoursAgo: number,
    lines: [MessageAuthor, string][],
    extra: Partial<typeof conversation.$inferInsert> = {},
  ) => {
    const start = Date.now() - hoursAgo * HOUR
    const [row] = await tx
      .insert(conversation)
      .values({
        storeId,
        channel,
        channelAccountId: "demo-" + channel,
        customerName,
        createdBy: "canal",
        createdAt: new Date(start),
        updatedAt: new Date(start + lines.length * 60_000),
        lastCustomerAt: new Date(
          start + Math.max(0, lines.map(([a]) => a).lastIndexOf("customer")) * 60_000,
        ),
        ...extra,
      })
      .returning({ id: conversation.id })
    for (const [i, [author, text]] of lines.entries()) {
      const [said] = await tx
        .insert(conversationMessage)
        .values({
          storeId,
          conversationId: row!.id,
          author,
          text,
          delivery: author === "customer" ? null : "unsent",
          actorUserId:
            author === "sofi" ? SOFI_ACTOR : author === "customer" ? "canal" : "semilla-lucia",
          createdAt: new Date(start + i * 60_000),
          // La respuesta con la que la pasó a una persona lleva su motivo, como la de Sofi.
          ...(author === "sofi" && i === lines.length - 1 && extra.waitingReason
            ? { detail: { handoff: extra.waitingReason } }
            : {}),
        })
        .returning({ id: conversationMessage.id })
      // Lo que salió hacia la clienta, con su marca del canal como en un chat de verdad: leído, y
      // lo último, entregado. Sin esta fila la Bandeja diría «Pendiente de envío».
      if (author !== "customer" && said)
        await tx.insert(whatsappSend).values({
          storeId,
          messageId: said.id,
          state: i === lines.length - 1 ? "delivered" : "read",
        })
    }
    return row!.id
  }
  const order = async (
    conversationId: string,
    input: Record<string, unknown>,
    hoursAgo: number,
  ) => {
    const created = await createOrderIn(
      tx,
      storeId,
      SOFI_ACTOR,
      orderInput.parse({
        channel: "whatsapp",
        deliveryMethodId: reparto,
        zone: "Cerca",
        paymentMethodId: yape,
        ...input,
      }),
      { conversationId },
    )
    await tx
      .update(saleOrder)
      .set({ createdAt: new Date(Date.now() - hoursAgo * HOUR) })
      .where(eq(saleOrder.id, created.id))
    return created
  }
  const followUp = async (conversationId: string, kind: FollowUp, ref: string, text: string) =>
    tx.insert(conversationMessage).values({
      storeId,
      conversationId,
      author: "sofi",
      text,
      delivery: "unsent",
      needsTemplate: true,
      followUp: kind,
      followUpRef: ref,
      detail: { brief: "argos" },
      actorUserId: ARGOS_ACTOR,
    })

  // Valeria: negoció (envío gratis y S/ 9 menos, del mismo margen) y mandó la captura de Yape.
  const valeria = await talk("whatsapp", "Valeria Soto", 2, [
    ["customer", "Hola, ¿tienen la zapatilla blanca en 38?"],
    [
      "sofi",
      "¡Hola! Soy Sofi, de Calzados Rosa. Sí, la Zapatilla urbana blanca en 38 cuesta S/ 129. Es de cuero sintético con planta de goma. ¿Te la envío o la recoges?",
    ],
    ["customer", "¿Me la dejas en 110? Es para Surco"],
    [
      "sofi",
      "A 110 no llego, pero te regalo el envío a Surco (S/ 10) y te la dejo en S/ 120, todo incluido. ¿Te la anoto?",
    ],
    ["customer", "Ya, va. Av. Primavera 123, Surco. Soy Valeria Soto"],
    [
      "sofi",
      "Listo, Valeria: 1 Zapatilla urbana blanca talla 38, reparto a Surco gratis. Total S/ 120. Puedes pagar por Yape al 987 654 321 (Rosa Quispe) y me mandas la captura.",
    ],
    ["customer", "Listo, te yapeé 120, operación 55667788"],
    [
      "sofi",
      "¡Gracias, Valeria! Anoté tu pago de S/ 120: una persona del equipo lo revisa y te aviso apenas esté confirmado.",
    ],
  ])
  const valeriaOrder = await order(
    valeria,
    {
      customerName: "Valeria Soto",
      address: "Av. Primavera 123, Surco",
      lines: [
        {
          variantId: await variant("Zapatilla urbana", ["blanca", "38"]),
          quantity: 1,
          unitCents: 12000,
        },
      ],
      deliveryCents: 0,
    },
    2,
  )
  // La captura de Yape que mandó: la foto en su mensaje (ya con su ficha, por el pedido) y la
  // misma imagen en el pago, como la anota Sofi con `con_la_foto`.
  const capture = files ? await demoReceiptJpeg() : null
  if (files && capture) {
    const [paid] = await tx
      .select({ id: conversationMessage.id })
      .from(conversationMessage)
      .where(
        and(
          eq(conversationMessage.conversationId, valeria),
          eq(conversationMessage.author, "customer"),
        ),
      )
      .orderBy(desc(conversationMessage.seq))
      .limit(1)
    await saveMessagePhoto(tx, files.attachments, {
      storeId,
      messageId: paid!.id,
      type: "image/jpeg",
      bytes: capture,
    })
  }
  await addReceiptIn(
    tx,
    storeId,
    SOFI_ACTOR,
    valeriaOrder.id,
    { amountCents: 12000, operation: "55667788" },
    files && capture ? { files: files.attachments, bytes: capture, type: "image/jpeg" } : null,
  )

  // Jorge: armó su pedido por Instagram hace 5 horas y no pagó. Argos le pidió a Sofi recordarle.
  const jorge = await talk("instagram", "Jorge Salinas", 5, [
    ["customer", "Hola, ¿cuánto el botín de cuero en 40?"],
    [
      "sofi",
      "¡Hola! Soy Sofi, de Calzados Rosa. El Botín de cuero marrón en 40 cuesta S/ 219. Es de cuero natural con forro térmico. ¿Te lo envío?",
    ],
    ["customer", "Sí, a Miraflores. Jorge Salinas, Calle Las Flores 140"],
    [
      "sofi",
      "Listo, Jorge: Botín de cuero marrón 40 con reparto a Miraflores, el envío va gratis. Total S/ 219. ¿Lo confirmo?",
    ],
    ["customer", "Sí"],
    [
      "sofi",
      "Anotado, pedido por S/ 219. Puedes pagar por Yape al 987 654 321 y me mandas la captura.",
    ],
  ])
  const jorgeOrder = await order(
    jorge,
    {
      channel: "instagram",
      customerName: "Jorge Salinas",
      address: "Calle Las Flores 140, Miraflores",
      lines: [{ variantId: await variant("Botín de cuero marrón", ["40"]), quantity: 1 }],
    },
    5,
  )
  // «Anotado…»: el mensaje con que Sofi anotó el pedido lo lleva (`detail.orders`), como cuando lo
  // anota de verdad; en la Bandeja sale debajo «Pedido … · lo anotó Sofi» con «Ver pedido».
  const [noted] = await tx
    .select({ id: conversationMessage.id })
    .from(conversationMessage)
    .where(
      and(
        eq(conversationMessage.conversationId, jorge),
        eq(conversationMessage.author, "sofi" satisfies MessageAuthor),
      ),
    )
    .orderBy(desc(conversationMessage.seq))
    .limit(1)
  if (noted)
    await tx
      .update(conversationMessage)
      .set({ detail: { orders: [jorgeOrder.id] } })
      .where(eq(conversationMessage.id, noted.id))
  await followUp(
    jorge,
    "payment",
    jorgeOrder.id,
    `Hola, Jorge. Tu pedido ${jorgeOrder.number} por S/ 219 está listo para pagar. ¿Te ayudo a terminar?`,
  )

  // Marta: pidió la zapatilla blanca 42, agotada. Sofi quedó en avisarle cuando vuelva.
  const marta = await talk("whatsapp", "Marta Ríos", 26, [
    ["customer", "Hola, ¿la zapatilla blanca en 42?"],
    [
      "sofi",
      "¡Hola! Soy Sofi, de Calzados Rosa. La blanca en 42 se nos acabó. La tengo en negra en 41, a S/ 89. ¿O prefieres que te avise cuando vuelva la blanca?",
    ],
    ["customer", "Avísame porfa"],
    ["sofi", "¡Hecho! Te escribo por aquí apenas vuelva la blanca en 42."],
  ])
  await tx.insert(stockRequest).values({
    storeId,
    variantId: await variant("Zapatilla urbana", ["blanca", "42"]),
    conversationId: marta,
  })

  // Luis: un reclamo. Sofi no promete devoluciones: la pasó a una persona.
  await talk(
    "messenger",
    "Mariela Rojas",
    30,
    [
      ["customer", "Ya recibí el paquete, gracias."],
      ["person", "Gracias por avisarnos, Mariela."],
    ],
    { handler: "person", closedAt: new Date(Date.now() - 29 * HOUR) },
  )
  // Sofi nunca se calla (ADR 0247): el reclamo queda marcado en su mensaje para una persona y
  // ella sigue con lo demás.
  const luis = await talk("whatsapp", "Luis Paredes", 1, [
    ["customer", "Buenas, el botín que me llegó tiene la suela despegada. Quiero cambiarlo."],
    [
      "sofi",
      "¡Qué pena, Luis! Lo de la suela lo ve una persona del equipo y te responde por aquí. ¿Te ayudo con algo más mientras?",
    ],
    ["customer", "Sí, ¿el botín negro lo tienen en 42?"],
    ["sofi", "Sí, el botín negro está en 42 a S/ 189. ¿Te lo separo?"],
  ])
  await markForPerson(tx, storeId, luis, "Un reclamo: el botín llegó con la suela despegada")
}

/** Lo que Sofi dejó a una persona, marcado en el primer mensaje de la clienta de ese chat. */
async function markForPerson(tx: Db, storeId: string, conversationId: string, reason: string) {
  const [first] = await tx
    .select({ id: conversationMessage.id, text: conversationMessage.text })
    .from(conversationMessage)
    .where(
      and(
        eq(conversationMessage.conversationId, conversationId),
        eq(conversationMessage.author, "customer"),
      ),
    )
    .orderBy(asc(conversationMessage.seq))
    .limit(1)
  await tx.insert(conversationTopic).values({
    storeId,
    conversationId,
    reason,
    said: first?.text.slice(0, 500) ?? null,
    askedMessageIds: first ? [first.id] : [],
    createdBy: SOFI_ACTOR,
  })
}

/**
 * Lo que eligió Calzados Rosa para Sofi, «Lo que sabe» y «Lo que aprendió» (tablero 8 de
 * «gestorIA · Configuración, de nuevo»; ADR 0234): el horario de su equipo, tres respuestas y lo
 * que clientas de verdad preguntaron sin respuesta (cada una en su conversación, con Sofi pasando
 * el chat). Se agrega una vez: si la tienda ya tiene «Lo que sabe», no lo toca.
 */
export async function seedDemoSofiKnows(tx: Db, storeId: string): Promise<void> {
  const [any] = await tx
    .select({ id: storeAgentAnswer.id })
    .from(storeAgentAnswer)
    .where(eq(storeAgentAnswer.storeId, storeId))
    .limit(1)
  if (any) return
  await tx
    .update(storeAgent)
    .set({
      tone: "friendly",
      address: "informal",
      emojis: "few",
      teamHours: { days: [1, 2, 3, 4, 5, 6], from: "09:00", to: "19:00" },
    })
    .where(eq(storeAgent.storeId, storeId))
  const who = "semilla-rosa"
  await tx.insert(storeAgentAnswer).values(
    [
      ["¿Hacen cambios?", "Sí, de talla dentro de 7 días, con la caja y sin usar."],
      [
        "¿Dónde están?",
        "En Jr. Gamarra 650, La Victoria, stand 214. Puedes recoger de lunes a sábado.",
      ],
      ["¿Cómo se limpian las zapatillas blancas?", "Con un paño húmedo, sin lavadora."],
    ].map(([question, answer]) => ({
      storeId,
      question: question!,
      answer: answer!,
      createdBy: who,
      updatedBy: who,
    })),
  )
  const asked: [string, string, string][] = [
    [
      "Camila Torres",
      "Hola, ¿la zapatilla blanca es de cuero?",
      "¿La zapatilla blanca es de cuero?",
    ],
    ["Daniela Ruiz", "¿Es de cuero la blanca o sintética?", "¿La zapatilla blanca es de cuero?"],
    ["Paola Vega", "la blanca es cuero?", "¿La zapatilla blanca es de cuero?"],
    [
      "Sofía Lara",
      "¿El botín marrón viene en horma chica?",
      "¿La horma del botín marrón es chica?",
    ],
    ["Mónica Díaz", "¿La horma del botín es chica?", "¿La horma del botín marrón es chica?"],
    ["Rocío Salas", "¿Dan boleta o factura?", "¿Dan boleta o factura?"],
  ]
  for (const [i, [name, text, question]] of asked.entries()) {
    const at = Date.now() - (i + 2) * 20 * HOUR
    const [row] = await tx
      .insert(conversation)
      .values({
        storeId,
        channel: i % 2 ? "instagram" : "whatsapp",
        customerName: name,
        createdBy: "canal",
        createdAt: new Date(at),
        updatedAt: new Date(at + 60_000),
        lastCustomerAt: new Date(at),
      })
      .returning({ id: conversation.id })
    const handed = await tx
      .insert(conversationMessage)
      .values([
        {
          storeId,
          conversationId: row!.id,
          author: "customer",
          text,
          actorUserId: "canal",
          createdAt: new Date(at),
        },
        {
          storeId,
          conversationId: row!.id,
          author: "sofi",
          text: "No lo tengo confirmado: eso te lo responde una persona del equipo por aquí. ¿Te ayudo con algo más mientras?",
          delivery: "unsent",
          actorUserId: SOFI_ACTOR,
          detail: { topic: "No sabe la respuesta", question: question },
          createdAt: new Date(at + 60_000),
        },
      ])
      .returning({ id: conversationMessage.id, author: conversationMessage.author })
    for (const said of handed)
      if (said.author !== "customer")
        await tx.insert(whatsappSend).values({ storeId, messageId: said.id, state: "delivered" })
    await tx.insert(agentGap).values({
      storeId,
      conversationId: row!.id,
      question,
      questionKey: questionKey(question),
      createdBy: SOFI_ACTOR,
      createdAt: new Date(at + 60_000),
    })
    await markForPerson(tx, storeId, row!.id, `Sofi no lo sabe: ${question}`)
  }
}

/** La captura de Yape del pago de Valeria (`receiptJpeg`, la misma de las demos). */
export function demoReceiptJpeg(): Promise<Uint8Array> {
  return receiptJpeg("S/ 120", "Rosa Quispe", "55667788")
}
