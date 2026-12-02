import {
  type Db,
  type ProductOption,
  product,
  productLink,
  productPhoto,
  productPromotion,
  productQuantityPrice,
  productVariant,
  stockMovement,
  store,
  storeDeliveryMethod,
  storePaymentMethod,
} from "@gestoria/db"
import { eq } from "drizzle-orm"
import { combinations, makeSku } from "./catalog.js"

export { pngOf, solidPng } from "./demo-store/images.js"

import { proposeZones } from "./delivery.js"
import { FOOTWEAR_CATALOG } from "./demo-store/footwear.js"
import { demoPhoto, solidPng } from "./demo-store/images.js"
import type { DemoProduct } from "./demo-store/recipe.js"
import type { LngLat } from "./geo/geo.js"

/** Calzados Rosa despacha desde Gamarra, en La Victoria (UBIGEO 150115). */
const SHIP_FROM = "150115"
/** Jr. Gamarra 650, La Victoria: el punto de despacho de Calzados Rosa. */
const SHIP_POINT: LngLat = [-77.015, -12.0655]

/**
 * La configuración de Calzados Rosa (paso B3, tableros 6, 7 y 14): sus medios de pago, sus
 * formas de entrega y un catálogo de calzado con variantes, stock, kardex, un precio mínimo,
 * un precio por cantidad y una promoción. Solo para desarrollo y demostraciones, como el resto
 * de `seed.ts`. Se agrega una vez: si la tienda ya tiene algo de esto, no lo toca. Las fotos de
 * la zapatilla, la sandalia, el botín y el mocasín son las del prototipo (`seed-photos/`).
 */

const OWNER = "semilla-rosa"
const ADMIN = "semilla-mario"

/** Hace tantos días, para que el kardex de ejemplo quede siempre en el pasado. */
const daysAgo = (n: number) => new Date(Date.now() - n * 86_400_000)
const dateOnly = (offsetDays: number) =>
  new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10)
const sizes = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => String(from + i))

type SeedProduct = DemoProduct
const CATALOG: SeedProduct[] = FOOTWEAR_CATALOG

export async function seedDemoConfiguration(tx: Db, storeId: string): Promise<void> {
  const [anyPayment] = await tx
    .select({ id: storePaymentMethod.id })
    .from(storePaymentMethod)
    .where(eq(storePaymentMethod.storeId, storeId))
    .limit(1)
  if (!anyPayment)
    // Cobros (tableros 6 y «Cobros sin país»): Yape y Plin son billeteras con su nombre, su celular y
    // su titular (el QR lo suma seed-payment-methods.ts), la transferencia con su banco escrito, su
    // cuenta y un CCI con sus dígitos de control, y lo de al recibir con su nota. Lo que envía Sofi
    // lo arma el servidor igual que aquí.
    await tx.insert(storePaymentMethod).values([
      {
        storeId,
        kind: "wallet",
        name: "Yape",
        typeCode: "68",
        collection: "proof",
        phone: "+51987654321",
        holder: "Rosa Quispe M.",
        details: "Yape al 987 654 321 a nombre de Rosa Quispe M.",
      },
      {
        storeId,
        kind: "wallet",
        name: "Plin",
        typeCode: "68",
        collection: "proof",
        phone: "+51987654321",
        holder: "Rosa Quispe M.",
        details: "Plin al 987 654 321 a nombre de Rosa Quispe M.",
      },
      {
        storeId,
        kind: "transfer",
        name: "Transferencia BCP",
        typeCode: "30",
        collection: "proof",
        bankName: "BCP",
        accountNumber: "191-2345678-0-12",
        cci: "00219100234567801253",
        holder: "Rosa Quispe Mamani",
        details:
          "BCP · cuenta 191-2345678-0-12 · CCI 002 191 002345678012 53 · a nombre de Rosa Quispe Mamani",
      },
      {
        storeId,
        kind: "cash",
        name: "Efectivo al recibir",
        typeCode: "10",
        collection: "on_delivery",
        details: "Solo en tus zonas de Lima, con tu repartidor",
      },
      {
        storeId,
        kind: "pos",
        name: "Tarjeta con tu POS",
        typeCode: "48",
        collection: "on_delivery",
        details: "Kevin lleva el POS de la tienda",
      },
      {
        storeId,
        kind: "link",
        name: "Pago en línea",
        typeCode: "68",
        collection: "link",
        details: "",
      },
    ])
  const [anyDelivery] = await tx
    .select({ id: storeDeliveryMethod.id })
    .from(storeDeliveryMethod)
    .where(eq(storeDeliveryMethod.storeId, storeId))
    .limit(1)
  if (!anyDelivery)
    await tx.insert(storeDeliveryMethod).values([
      {
        storeId,
        name: "Reparto en Lima",
        type: "DeliveryModeOwnFleet",
        cost: "by_zone",
        // Las cuatro zonas que propone gestorIA desde Gamarra, con Cerca a S/ 10.
        zones: proposeZones(SHIP_POINT, "PEN").zones.map(({ maxKm: _, ...zone }, i) => ({
          ...zone,
          priceCents: i === 0 ? 1000 : (zone.priceCents ?? 0),
        })),
        acceptsPayOnDelivery: true,
        maxDiscountCents: 1000,
        freeFromCents: 20000,
      },
      {
        storeId,
        name: "Recojo en la tienda",
        type: "OnSitePickup",
        cost: "free",
        details: "Jr. Gamarra 650, La Victoria · stand 214",
        openingHours: [{ days: [1, 2, 3, 4, 5, 6], opens: 10 * 60, closes: 19 * 60 }],
        readyIn: "2h",
        acceptsPayOnDelivery: true,
      },
      {
        storeId,
        name: "Envío a provincia",
        type: "ParcelService",
        cost: "fixed",
        priceCents: 800,
        agencies: ["Shalom", "Olva Courier"],
        freight: "on_pickup",
        eta: "De 2 a 4 días",
      },
    ])
  // Desde dónde despacha: Gamarra, en La Victoria. Las franjas de la propuesta van con las de Despachos.
  await tx
    .update(store)
    .set({ shipFrom: SHIP_FROM, shipFromLng: SHIP_POINT[0], shipFromLat: SHIP_POINT[1] })
    .where(eq(store.id, storeId))

  const [anyProduct] = await tx
    .select({ id: product.id })
    .from(product)
    .where(eq(product.storeId, storeId))
    .limit(1)
  if (anyProduct) return
  const skus = new Set<string>()
  const ids: Record<string, string> = {}
  for (const seed of CATALOG) {
    const [row] = await tx
      .insert(product)
      .values({
        storeId,
        name: seed.name,
        category: seed.category,
        description: seed.description,
        listPriceCents: seed.listPriceCents,
        minPriceCents: seed.minPriceCents ?? null,
        options: seed.options,
        ...(seed.warranty?.kind === "custom"
          ? {
              warranty: "custom" as const,
              warrantyDuration: seed.warranty.duration,
              warrantyCovers: seed.warranty.covers,
            }
          : seed.warranty
            ? { warranty: "none" as const }
            : {}),
        createdAt: daysAgo(8),
      })
      .returning({ id: product.id })
    const productId = row!.id
    ids[seed.name] = productId
    const photos = await tx
      .insert(productPhoto)
      .values(
        seed.photos
          ? seed.photos.map((name, position) => ({
              storeId,
              productId,
              position,
              contentType: "image/jpeg" as const,
              content: demoPhoto(name),
              createdBy: OWNER,
            }))
          : seed.colors.map((rgb, position) => ({
              storeId,
              productId,
              position,
              contentType: "image/png" as const,
              content: solidPng(rgb),
              createdBy: OWNER,
            })),
      )
      .returning({ id: productPhoto.id })
    for (const values of combinations(seed.options)) {
      const own = seed.priceBy?.[values[0] ?? ""]
      const [variant] = await tx
        .insert(productVariant)
        .values({
          storeId,
          productId,
          optionValues: values,
          sku: makeSku(seed.name, values, skus),
          priceCents: own ?? null,
          // La zapatilla negra tiene su propia foto.
          photoId: own && photos[1] ? photos[1].id : null,
        })
        .returning({ id: productVariant.id })
      const entered = seed.stock(values)
      const variantId = variant!.id
      const moves: (typeof stockMovement.$inferInsert)[] = []
      if (seed.name === "Mocasín azul") {
        // Agotado: entró uno de cada talla y se vendieron todos.
        moves.push(
          {
            storeId,
            variantId,
            kind: "entry",
            quantity: 1,
            unitCostCents: seed.costCents(values),
            actorUserId: ADMIN,
            createdAt: daysAgo(13),
          },
          {
            storeId,
            variantId,
            kind: "sale",
            quantity: -1,
            reference: `01${values[0]}`,
            actorUserId: OWNER,
            createdAt: daysAgo(4),
          },
        )
      } else if (entered > 0) {
        moves.push({
          storeId,
          variantId,
          kind: "entry",
          // La blanca 38 es la que más se pide en la demo: los pedidos por pagar la separan.
          quantity:
            seed.name === "Zapatilla urbana" && values.join(" ") === "blanca 38" ? 5 : entered,
          unitCostCents: seed.costCents(values),
          reason: "Compra al proveedor",
          actorUserId: ADMIN,
          createdAt: daysAgo(6),
        })
        if (seed.name === "Zapatilla urbana" && values.join(" ") === "blanca 38")
          moves.push(
            {
              storeId,
              variantId,
              kind: "adjustment",
              quantity: -1,
              reason: "par dañado",
              actorUserId: OWNER,
              createdAt: daysAgo(2),
            },
            {
              storeId,
              variantId,
              kind: "sale",
              quantity: -1,
              reference: "0142",
              actorUserId: OWNER,
              createdAt: daysAgo(1),
            },
          )
      }
      // En orden: la base anota el saldo de cada uno.
      for (const move of moves) await tx.insert(stockMovement).values(move)
    }
  }
  await tx.insert(productQuantityPrice).values({
    storeId,
    productId: ids["Zapatilla urbana"]!,
    minQuantity: 2,
    unitPriceCents: 11000,
  })
  await tx.insert(productPromotion).values({
    storeId,
    productId: ids.Sandalia!,
    name: "Semana de sandalias",
    percentOff: 15,
    startsOn: dateOnly(-1),
    endsOn: dateOnly(6),
  })
  const pair = (a: string, b: string, kind: "similar" | "matches") => {
    const [x, y] = [ids[a]!, ids[b]!].sort()
    return { storeId, productA: x!, productB: y!, kind }
  }
  await tx
    .insert(productLink)
    .values([
      pair("Zapatilla urbana", "Mocasín azul", "similar"),
      pair("Botín de cuero marrón", "Mocasín azul", "similar"),
      pair("Zapatilla urbana", "Sandalia", "matches"),
    ])
}
