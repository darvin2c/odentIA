import {
  conversation,
  conversationMessage,
  type Db,
  product,
  productColor,
  productEvent,
  productPhoto,
  productPromotion,
  productQuestion,
  productVariant,
  stockMovement,
  storeProductType,
  storeTemplateField,
  whatsappSend,
} from "@gestoria/db"
import { and, asc, eq, ne, sql } from "drizzle-orm"
import { SOFI_ACTOR } from "./agent.js"
import { INDUSTRIES } from "./industries.js"

/**
 * La ficha del producto de Calzados Rosa (lienzo «La ficha del producto»), con los datos del
 * prototipo: la plantilla de calzado ajustada por la tienda (con «Alto de la suela»), los datos del
 * rubro, los colores con su hex y su foto, un estado de cada tipo que pone la tienda, el precio de
 * revendedora, una promoción solo de una talla y otra solo de un color, el combo y lo que Sofi
 * puede ofrecer, el paquete para la agencia, los códigos, las preguntas respondidas y sin
 * responder (una, de dos clientas, en «Te toca»), una conversación de «Probar como clienta» y un
 * poco de historial. Solo para desarrollo y demostraciones; se agrega una vez.
 */

const OWNER = "semilla-rosa"
const ADMIN = "semilla-mario"
const SALES = "semilla-lucia"

const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000)
const dateOnly = (offsetDays: number) =>
  new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10)

/** Un EAN-13 de ejemplo con su dígito verificador (prefijo 775, el de GS1 Perú). */
function ean13(body12: string): string {
  const digits = [...body12].map(Number)
  const sum = digits.reverse().reduce((total, d, i) => total + d * (i % 2 === 0 ? 3 : 1), 0)
  return `${body12}${(10 - (sum % 10)) % 10}`
}

export async function seedDemoSheet(tx: Db, storeId: string): Promise<void> {
  const products = await tx
    .select({ id: product.id, name: product.name, industry: product.industry })
    .from(product)
    .where(eq(product.storeId, storeId))
  const idOf = (name: string) => {
    const found = products.find((p) => p.name === name)
    if (!found) throw new Error(`semilla: falta ${name}`)
    return found.id
  }
  if (products.length === 0 || products.some((p) => p.industry !== null)) return
  const zapatilla = idOf("Zapatilla urbana")
  const sandalia = idOf("Sandalia")
  const botin = idOf("Botín de cuero marrón")
  const mocasin = idOf("Mocasín azul")

  // La plantilla de calzado de la tienda: la del prototipo, con «Alto de la suela» que suma.
  await tx.insert(storeTemplateField).values([
    ...INDUSTRIES.footwear.fields.map((field, position) => ({
      storeId,
      industry: "footwear" as const,
      key: field.key,
      position,
      needed: field.needed,
      updatedBy: OWNER,
      updatedAt: daysAgo(7),
    })),
    {
      storeId,
      industry: "footwear" as const,
      key: "alto_suela",
      position: INDUSTRIES.footwear.fields.length,
      needed: false,
      label: "Alto de la suela",
      type: "number" as const,
      unit: "cm",
      updatedBy: OWNER,
      updatedAt: daysAgo(7),
    },
  ])

  // Un tipo propio de la tienda (lienzo «La ficha del producto y la vitrina», decisión 1): para lo
  // que no es calzado, con sus dos preguntas. Sale en la lista al elegir el tipo.
  await tx.insert(storeProductType).values({
    storeId,
    key: "own_cuidado_del_calzado",
    name: "Cuidado del calzado",
    createdBy: OWNER,
    createdAt: daysAgo(5),
  })
  await tx.insert(storeTemplateField).values([
    {
      storeId,
      industry: "own_cuidado_del_calzado" as const,
      key: "para_que_materiales",
      position: 0,
      needed: true,
      label: "Para qué materiales",
      type: "text" as const,
      updatedBy: OWNER,
      updatedAt: daysAgo(5),
    },
    {
      storeId,
      industry: "own_cuidado_del_calzado" as const,
      key: "contenido",
      position: 1,
      needed: false,
      label: "Contenido",
      type: "text" as const,
      updatedBy: OWNER,
      updatedAt: daysAgo(5),
    },
  ])

  const update = (id: string, values: Partial<typeof product.$inferInsert>) =>
    tx.update(product).set(values).where(eq(product.id, id))
  await update(zapatilla, {
    // Con formato (tablero 04): negrita y una lista, como llega por WhatsApp y a la vitrina.
    description:
      "*Liviana y cómoda* para todo el día.\n\n- Cuero sintético que no se cuartea\n- Planta de goma antideslizante\n- Plantilla acolchada que se saca",
    // La ficha que vende (lienzo «La ficha que vende», D1 y D9): la frase bajo el nombre e «Ideal para».
    tagline: "La zapatilla blanca que va con todo, del trabajo al fin de semana.",
    occasions: ["Diario", "Caminar", "Fin de semana"],
    // Lo que la tienda le contó a la IA en «Escribir de nuevo con IA»: la caja ya viene llena.
    aiNote: "Sintético que no se cuartea, horma ancha, hecha en Trujillo",
    industry: "footwear",
    industryData: {
      horma: "Normal",
      ancho: "Una talla más",
      material: "Sintético",
      limpia: "- Paño húmedo\n- No va a lavadora\n- Secar a la sombra",
      plantilla: {
        "35": 22.5,
        "36": 23,
        "37": 23.5,
        "38": 24,
        "39": 24.5,
        "40": 25,
        "41": 25.5,
        "42": 26,
      },
      alto_suela: 3,
    },
    code: "ZAP-URB",
    colorOption: 0,
    keywords: ["zapa blanca", "tenis", "zapatilla de tela"],
    webSlug: "zapatilla-urbana",
    packageWeightG: 900,
    packageLengthMm: 320,
    packageWidthMm: 200,
    packageHeightMm: 120,
    wholesaleMinQuantity: 6,
    wholesalePriceCents: 8500,
    comboPercentOff: 10,
    offerGift: "Medias tobilleras",
  })
  await update(sandalia, {
    tagline: "Taco bajo para estar de pie horas sin cansarte.",
    occasions: ["Oficina", "Una reunión", "Verano"],
    industry: "footwear",
    industryData: { horma: "Normal", material: "Sintético", limpia: "Con un paño húmedo." },
    code: "SAN-TAC",
    colorOption: 0,
    keywords: ["sandalia de taco bajo"],
    webSlug: "sandalia",
    offerSecondUnit: true,
  })
  // En liquidación: su precio es el final.
  await update(botin, {
    industry: "footwear",
    industryData: { horma: "Chico", ancho: "Una talla más", material: "Cuero" },
    code: "BOT-MAR",
    status: "clearance",
    webSlug: "botin-de-cuero-marron",
    offerDiscount: false,
  })
  // Agotado, pero se consigue por encargo: Sofi lo vende sin stock.
  await update(mocasin, {
    industry: "footwear",
    industryData: { material: "Gamuza" },
    status: "made_to_order",
    statusDays: 7,
    webVisible: false,
  })

  // Los colores con su hex y su foto: la de la blanca y la de la negra de la zapatilla.
  const photos = await tx
    .select({ id: productPhoto.id })
    .from(productPhoto)
    .where(eq(productPhoto.productId, zapatilla))
    .orderBy(asc(productPhoto.position))
  const sandaliaPhotos = await tx
    .select({ id: productPhoto.id })
    .from(productPhoto)
    .where(eq(productPhoto.productId, sandalia))
    .orderBy(asc(productPhoto.position))
  const [white, black, blackSandal, sandaliaBeige] = await tx
    .insert(productColor)
    .values([
      {
        storeId,
        productId: zapatilla,
        value: "blanca",
        hex: "#f2f0ea",
        photoId: photos[0]?.id ?? null,
      },
      {
        storeId,
        productId: zapatilla,
        value: "negra",
        hex: "#1f1f1f",
        photoId: photos[1]?.id ?? null,
      },
      {
        storeId,
        productId: sandalia,
        value: "negra",
        hex: "#1c1c1c",
        photoId: sandaliaPhotos[0]?.id ?? null,
      },
      // Bicolor: beige con la tira dorada.
      {
        storeId,
        productId: sandalia,
        value: "beige",
        hex: "#e7d8c3",
        hex2: "#b08d57",
        photoId: sandaliaPhotos[1]?.id ?? null,
      },
    ])
    .returning({ id: productColor.id })
  // La primera y la tercera son de la blanca (la primera es la que manda Sofi); la segunda, de la negra.
  for (const photo of [photos[0], photos[2]])
    if (photo)
      await tx.update(productPhoto).set({ colorId: white!.id }).where(eq(productPhoto.id, photo.id))
  if (photos[1])
    await tx
      .update(productPhoto)
      .set({ colorId: black!.id })
      .where(eq(productPhoto.id, photos[1].id))

  for (const [photo, color] of [
    [sandaliaPhotos[0], blackSandal],
    [sandaliaPhotos[1], sandaliaBeige],
  ] as const)
    if (photo && color)
      await tx.update(productPhoto).set({ colorId: color.id }).where(eq(productPhoto.id, photo.id))

  // Los códigos de barras de la zapatilla blanca.
  const variants = await tx
    .select({ id: productVariant.id, values: productVariant.optionValues })
    .from(productVariant)
    .where(eq(productVariant.productId, zapatilla))
  for (const [i, v] of variants.filter((v) => v.values[0] === "blanca").entries())
    await tx
      .update(productVariant)
      .set({ barcode: ean13(`77512345${String(100 + i).padStart(4, "0")}`) })
      .where(eq(productVariant.id, v.id))

  // Los tres pares de la blanca 41, de remate bajo el costo (S/ 68): la ficha lo avisa a quien ve
  // costos y lo guarda igual. La negra a S/ 89, su promoción de temporada y el precio por mayor
  // quedan bajo el mínimo (S/ 100), y la de la talla 35 deja la negra bajo el costo: también se
  // avisan, sin frenar (ADR 0207, 28 nov).
  const blanca41 = variants.find((v) => v.values[0] === "blanca" && v.values[1] === "41")
  if (blanca41)
    await tx
      .update(productVariant)
      .set({ priceCents: 6500 })
      .where(eq(productVariant.id, blanca41.id))

  // Una promoción solo de la talla 35 y otra solo de la negra, una tras otra y después de
  // «Cyber zapatillas» (que corre hasta dentro de 5 días): un producto está en una sola promoción
  // por vez (D11).
  await tx.insert(productPromotion).values([
    {
      storeId,
      productId: zapatilla,
      name: "Liquidación talla 35",
      percentOff: 30,
      startsOn: dateOnly(6),
      endsOn: dateOnly(14),
      optionIndex: 1,
      optionValue: "35",
    },
    {
      storeId,
      productId: zapatilla,
      name: "Negra de temporada",
      percentOff: 10,
      startsOn: dateOnly(15),
      endsOn: dateOnly(24),
      optionIndex: 0,
      optionValue: "negra",
    },
  ])

  // Lo que Sofi no supo: una sin responder (de dos clientas: una sola línea en «Te toca» y marcada
  // en el chat de cada una), una que Lucía propuso guardar y una ya en la ficha. Son de chats de
  // verdad que atiende Sofi (los de prueba no van a «Te toca»): cada clienta la pregunta en su chat
  // y Sofi le dice que lo confirma con la tienda y sigue atendiendo (lienzo «La Bandeja con AI
  // Elements», tablero 06).
  const chats = await tx
    .select({ id: conversation.id })
    .from(conversation)
    .where(
      and(
        eq(conversation.storeId, storeId),
        ne(conversation.channel, "test"),
        eq(conversation.handler, "sofi"),
        // Que la pregunta quede como lo último del chat, en su orden: sin mensajes más nuevos ni
        // seguimientos de Argos por salir.
        sql`not exists (select 1 from conversation_message m where m.store_id = ${conversation.storeId}
          and m.conversation_id = ${conversation.id}
          and (m.created_at > now() - interval '20 minutes' or m.follow_up is not null))`,
      ),
    )
    .orderBy(asc(conversation.createdAt))
    .limit(2)
  const chat = chats[0]
  const askedAt = (i: number) => new Date(Date.now() - (i + 1) * 7 * 60_000)
  // El mensaje en que lo preguntó cada una: la marca de la Bandeja va en él.
  const asking = new Map<string, string>()
  for (const [i, c] of chats.entries()) {
    const at = askedAt(i)
    const [asked] = await tx
      .insert(conversationMessage)
      .values({
        storeId,
        conversationId: c.id,
        author: "customer",
        text: "¿La zapatilla urbana destiñe al lavarla?",
        actorUserId: "canal",
        createdAt: new Date(at.getTime() - 20_000),
      })
      .returning({ id: conversationMessage.id })
    if (asked) asking.set(c.id, asked.id)
    const [said] = await tx
      .insert(conversationMessage)
      .values({
        storeId,
        conversationId: c.id,
        author: "sofi",
        text: "No lo tengo confirmado. Le pregunto a la tienda y te escribo apenas lo sepa. Mientras, ¿qué talla buscas?",
        delivery: "unsent",
        actorUserId: SOFI_ACTOR,
        createdAt: new Date(at.getTime() + 20_000),
      })
      .returning({ id: conversationMessage.id })
    if (said)
      await tx.insert(whatsappSend).values({ storeId, messageId: said.id, state: "delivered" })
    await tx
      .update(conversation)
      .set({
        lastCustomerAt: new Date(at.getTime() - 20_000),
        updatedAt: new Date(at.getTime() + 20_000),
      })
      .where(eq(conversation.id, c.id))
  }
  await tx.insert(productQuestion).values([
    ...chats.map((c, i) => ({
      storeId,
      productId: zapatilla,
      conversationId: c.id,
      messageId: asking.get(c.id) ?? null,
      question: "¿Destiñe al lavarla?",
      askedBy: "agente:sofi",
      askedAt: askedAt(i),
    })),
    {
      storeId,
      productId: zapatilla,
      conversationId: chat?.id ?? null,
      question: "¿Tiene plantilla acolchada?",
      askedBy: "agente:sofi",
      askedAt: daysAgo(1),
      answer: "Sí, la plantilla es acolchada y se puede sacar.",
      answeredBy: SALES,
      answeredAt: daysAgo(1),
      saveRequested: true,
    },
    {
      storeId,
      productId: zapatilla,
      question: "¿Es impermeable?",
      askedBy: OWNER,
      askedAt: daysAgo(6),
      answer: "No. Con lluvia fuerte se moja.",
      answeredBy: OWNER,
      answeredAt: daysAgo(6),
      savedBy: OWNER,
      savedAt: daysAgo(6),
    },
  ])

  await seedTestChat(tx, storeId, zapatilla)

  // Un poco de historial: quién cambió qué.
  await tx.insert(productEvent).values([
    { storeId, productId: zapatilla, actorUserId: OWNER, action: "created", createdAt: daysAgo(8) },
    {
      storeId,
      productId: zapatilla,
      actorUserId: ADMIN,
      action: "changed",
      changes: [{ field: "minPriceCents", from: 9900, to: 10000 }],
      createdAt: daysAgo(5),
    },
    {
      storeId,
      productId: zapatilla,
      actorUserId: OWNER,
      action: "question",
      changes: [{ field: "question", from: null, to: "No. Con lluvia fuerte se moja." }],
      createdAt: daysAgo(6),
    },
  ])
  await seedShoeMissing(tx, storeId, mocasin)
}

/**
 * Una conversación de «Probar como clienta» con la zapatilla, como queda después de probarla: la
 * clienta pide la negra en 38 y Sofi manda su foto, con el precio y lo que queda de verdad; después
 * pregunta algo que la ficha no dice y Sofi se lo deja a la tienda. Es de prueba: no va a «Te toca».
 */
async function seedTestChat(tx: Db, storeId: string, zapatilla: string) {
  const variants = await tx
    .select({
      id: productVariant.id,
      values: productVariant.optionValues,
      stock: productVariant.stock,
      priceCents: productVariant.priceCents,
    })
    .from(productVariant)
    .where(eq(productVariant.productId, zapatilla))
  const negra = variants.find((v) => v.values[0] === "negra" && v.values[1] === "38")
  const [row] = await tx
    .select({ listPriceCents: product.listPriceCents })
    .from(product)
    .where(eq(product.id, zapatilla))
  const [look] = await tx
    .select({ photoId: productColor.photoId })
    .from(productColor)
    .where(and(eq(productColor.productId, zapatilla), eq(productColor.value, "negra")))
  if (!negra || !row) return
  const price = `S/ ${Math.round((negra.priceCents ?? row.listPriceCents) / 100)}`
  const [test] = await tx
    .insert(conversation)
    .values({
      storeId,
      channel: "test",
      createdBy: OWNER,
      createdAt: daysAgo(0),
      updatedAt: daysAgo(0),
    })
    .returning({ id: conversation.id })
  const at = (minutes: number) => new Date(Date.now() - minutes * 60_000)
  await tx.insert(conversationMessage).values([
    {
      storeId,
      conversationId: test!.id,
      author: "customer",
      text: "¿Tienes la negra en 38?",
      actorUserId: OWNER,
      detail: { productId: zapatilla },
      createdAt: at(12),
    },
    {
      storeId,
      conversationId: test!.id,
      author: "sofi",
      text: `¡Hola! Soy Sofi, de Calzados Rosa. Sí: la zapatilla urbana negra 38 está a ${price} y me quedan ${negra.stock}. ¿Te la envío o la recoges?`,
      delivery: "test",
      actorUserId: "agente:sofi",
      detail: {
        tools: [
          { name: "search_products", ok: true },
          { name: "send_photo", ok: true },
        ],
        ...(look?.photoId
          ? {
              media: [
                {
                  kind: "photo",
                  id: look.photoId,
                  productId: zapatilla,
                  product: "Zapatilla urbana",
                  color: "negra",
                  label: null,
                },
              ],
            }
          : {}),
        used: [
          { label: `Stock negra 38: ${negra.stock}`, target: "stock" },
          { label: "Foto de «negra»", target: "fotos" },
        ],
        model: "fake",
      },
      createdAt: at(12),
    },
    {
      storeId,
      conversationId: test!.id,
      author: "customer",
      text: "¿Tiene plantilla de memoria?",
      actorUserId: OWNER,
      detail: { productId: zapatilla },
      createdAt: at(10),
    },
    {
      storeId,
      conversationId: test!.id,
      author: "sofi",
      text: "No lo tengo confirmado. Le pregunto a la tienda y te escribo. Mientras, ¿en qué talla la buscas?",
      delivery: "test",
      actorUserId: "agente:sofi",
      detail: {
        tools: [
          { name: "search_products", ok: true },
          { name: "record_question", ok: true },
        ],
        unansweredQuestions: [{ productId: zapatilla, question: "¿Tiene plantilla de memoria?" }],
        used: [],
        model: "fake",
      },
      createdAt: at(10),
    },
  ])
  await tx.insert(productQuestion).values({
    storeId,
    productId: zapatilla,
    conversationId: test!.id,
    question: "¿Tiene plantilla de memoria?",
    askedBy: "agente:sofi",
    askedAt: at(10),
  })
}

/**
 * Un zapato que muestra «lo que falta» (lienzo «Catálogo: lo que falta»): vende (tiene foto, precio
 * y stock) pero no tiene tallas, y de sus dos colores solo el negro tiene su foto: en la ficha y en
 * el catálogo dice «Para que Sofi no te pregunte · tallas, foto del color marrón».
 */
async function seedShoeMissing(tx: Db, storeId: string, photoFrom: string): Promise<void> {
  const [base] = await tx
    .select({ content: productPhoto.content, contentType: productPhoto.contentType })
    .from(productPhoto)
    .where(eq(productPhoto.productId, photoFrom))
    .limit(1)
  const [shoe] = await tx
    .insert(product)
    .values({
      storeId,
      name: "Zapato de vestir",
      category: "Zapatos",
      description: "Cuero liso con suela de goma. Para la oficina y las reuniones.",
      listPriceCents: 17900,
      minPriceCents: 15900,
      options: [{ name: "Color", values: ["negro", "marrón"] }],
      colorOption: 0,
      industry: "footwear",
      industryData: { horma: "Normal" },
      createdAt: daysAgo(3),
    })
    .returning({ id: product.id })
  const productId = shoe!.id
  if (base) {
    const [photo] = await tx
      .insert(productPhoto)
      .values({
        storeId,
        productId,
        position: 0,
        contentType: base.contentType,
        content: base.content,
        createdBy: OWNER,
      })
      .returning({ id: productPhoto.id })
    // Solo el negro tiene su foto: el marrón se muestra con la del negro y la ficha lo avisa.
    const [black] = await tx
      .insert(productColor)
      .values([
        { storeId, productId, value: "negro", hex: "#1f1f1f", photoId: photo!.id },
        { storeId, productId, value: "marrón", hex: "#7b4a2d" },
      ])
      .returning({ id: productColor.id })
    await tx.update(productPhoto).set({ colorId: black!.id }).where(eq(productPhoto.id, photo!.id))
  }
  for (const [color, sku] of [
    ["negro", "ZAP-VES-NEG"],
    ["marrón", "ZAP-VES-MAR"],
  ] as const) {
    const [variant] = await tx
      .insert(productVariant)
      .values({ storeId, productId, optionValues: [color], sku })
      .returning({ id: productVariant.id })
    await tx.insert(stockMovement).values({
      storeId,
      variantId: variant!.id,
      kind: "entry",
      quantity: 3,
      unitCostCents: 9000,
      reason: "Compra al proveedor",
      actorUserId: ADMIN,
      createdAt: daysAgo(3),
    })
  }
}
