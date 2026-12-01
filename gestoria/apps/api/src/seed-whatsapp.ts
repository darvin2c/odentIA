import {
  conversation,
  conversationMessage,
  type Db,
  product,
  productPhoto,
  productVariant,
  storeWhatsappNotice,
  storeWhatsappProfile,
} from "@gestoria/db"
import { and, asc, eq, inArray } from "drizzle-orm"
import { SOFI_ACTOR } from "./agent.js"
import { WHATSAPP_ACTOR } from "./whatsapp.js"
import { mapsLink, type WhatsAppCartLine } from "./whatsapp-chat.js"

/**
 * La demo de lo de WhatsApp (lienzo «WhatsApp: lo que nos falta», tableros 04, 05 y 06): dos chats
 * de WhatsApp en la Bandeja con el carrusel de Sofi, «Lo quiero», la lista de tallas, pedir la
 * ubicación y el carrito de WhatsApp; las frases para empezar sugeridas y un aviso ajustado. Sin
 * número conectado: nada sale a un canal. Nunca corre en producción (la semilla tampoco).
 */
export async function seedDemoWhatsApp(tx: Db, storeId: string): Promise<void> {
  const [already] = await tx
    .select({ id: conversation.id })
    .from(conversation)
    .where(and(eq(conversation.storeId, storeId), eq(conversation.customerName, "Carla Ríos")))
  if (already) return
  const products = await tx
    .select({ id: product.id, name: product.name, price: product.listPriceCents })
    .from(product)
    .where(
      and(
        eq(product.storeId, storeId),
        inArray(product.name, ["Zapatilla urbana", "Botín de cuero marrón", "Mocasín azul"]),
      ),
    )
  const photos = await tx
    .select({ id: productPhoto.id, productId: productPhoto.productId })
    .from(productPhoto)
    .where(eq(productPhoto.storeId, storeId))
    .orderBy(asc(productPhoto.position))
  const cards = products.flatMap((p) => {
    const photo = photos.find((ph) => ph.productId === p.id)
    return photo
      ? [{ productId: p.id, name: p.name, priceCents: p.price, listCents: null, photoId: photo.id }]
      : []
  })
  const botin = products.find((p) => p.name === "Botín de cuero marrón")
  const now = Date.now()
  const minutes = (n: number) => new Date(now - n * 60_000)

  const chat = async (customerName: string, thread: string, startedMinutesAgo: number) => {
    const [row] = await tx
      .insert(conversation)
      .values({
        storeId,
        channel: "whatsapp",
        channelAccountId: "demo-whatsapp",
        externalThreadId: thread,
        customerName,
        createdBy: "channel:whatsapp",
        createdAt: minutes(startedMinutesAgo),
        updatedAt: minutes(1),
        lastCustomerAt: minutes(2),
      })
      .returning({ id: conversation.id })
    return row!.id
  }
  const say = (
    conversationId: string,
    at: number,
    author: "customer" | "sofi",
    text: string,
    detail: Record<string, unknown> = {},
  ) =>
    tx.insert(conversationMessage).values({
      storeId,
      conversationId,
      author,
      text,
      detail,
      delivery: author === "customer" ? null : "unsent",
      actorUserId: author === "customer" ? WHATSAPP_ACTOR : SOFI_ACTOR,
      createdAt: minutes(at),
    })

  // Carla: el carrusel, «Lo quiero», la talla con una lista y su ubicación (tablero 05, pantalla A).
  const carla = await chat("Carla Ríos", "wa:51987111222", 40)
  await say(carla, 40, "customer", "Hola, ¿tienes botines? Soy talla 40")
  if (cards.length >= 2)
    await say(carla, 39, "sofi", "¡Hola, Carla! Mira estos 👇", {
      whatsapp: { type: "products", currency: "PEN", cards: cards.slice(0, 6) },
    })
  if (botin) {
    await say(carla, 35, "customer", `Lo quiero: ${botin.name}`, {
      tapped: "Lo quiero",
      wantedProductId: botin.id,
    })
    const sizes = await tx
      .select({ values: productVariant.optionValues, stock: productVariant.stock })
      .from(productVariant)
      .where(eq(productVariant.productId, botin.id))
    await say(carla, 34, "sofi", "¡Buena elección! ¿En qué talla te lo anoto?", {
      whatsapp: {
        type: "choices",
        button: "Ver tallas",
        options: sizes.slice(0, 10).map((s, i) => ({
          id: `o${i + 1}`,
          title: s.values.join(" ").slice(0, 24),
          note: s.stock > 0 ? `Quedan ${s.stock}` : "Agotada",
        })),
      },
    })
    await say(carla, 33, "customer", "40", { tapped: "40" })
  }
  await say(carla, 5, "sofi", "Para que el repartidor llegue sin perderse, mándame tu ubicación.", {
    whatsapp: { type: "location_request" },
  })
  await say(carla, 2, "customer", `(Mandó su ubicación) ${mapsLink(-12.1391, -76.9919)}`, {
    location: { latitude: -12.1391, longitude: -76.9919 },
  })

  // María: un carrito de WhatsApp con algo agotado (tablero 05, pantalla D).
  const maria = await chat("María Torres", "wa:51987333444", 20)
  // La zapatilla blanca 38 se reconoce y pasa al carrito; el mocasín se agotó.
  const zapatilla = products.find((p) => p.name === "Zapatilla urbana")
  const [blanca38] = zapatilla
    ? (
        await tx
          .select({ id: productVariant.id, values: productVariant.optionValues })
          .from(productVariant)
          .where(eq(productVariant.productId, zapatilla.id))
      ).filter((v) => v.values.join(" ") === "blanca 38")
    : []
  const lines: WhatsAppCartLine[] = [
    {
      retailerId: "ZAP-URB-38",
      quantity: 1,
      seenCents: 18900,
      variantId: blanca38?.id ?? null,
      name: "Zapatilla urbana blanca 38",
      soldOut: false,
    },
    {
      retailerId: "MOC-AZ-41",
      quantity: 1,
      seenCents: 17900,
      variantId: null,
      name: "Mocasín azul 41",
      soldOut: true,
    },
  ]
  await say(
    maria,
    20,
    "customer",
    "(Mandó un carrito de WhatsApp con 2 productos) ¿Llega el sábado?",
    {
      whatsappCart: lines,
      ...(blanca38 ? { cart: [{ variantId: blanca38.id, quantity: 1 }] } : {}),
    },
  )

  // Las frases sugeridas, elegidas por la tienda, y un aviso con su texto ajustado.
  await tx
    .insert(storeWhatsappProfile)
    .values({ storeId, iceBreakers: null, updatedBy: "semilla-rosa" })
    .onConflictDoNothing()
  await tx
    .insert(storeWhatsappNotice)
    .values([
      {
        storeId,
        notice: "payment",
        customBody:
          "Hola, {nombre}. Te guardamos con cariño tu pedido {pedido} de {tienda}. Falta tu pago de {monto}. Puedes pagarlo aquí.",
        version: 1,
        updatedBy: "semilla-rosa",
      },
      { storeId, notice: "delivered", enabled: false, updatedBy: "semilla-rosa" },
    ])
    .onConflictDoNothing()
}
