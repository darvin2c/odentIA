import { existsSync } from "node:fs"
import {
  accountCopy,
  agentGap,
  conversation,
  conversationMessage,
  conversationTopic,
  customer,
  type Db,
  type MessageAuthor,
  orderPaymentCheck,
  POLICY_PARTS,
  product,
  productLink,
  productPhoto,
  productPromotion,
  productQuantityPrice,
  productVariant,
  saleOrder,
  stockMovement,
  stockRequest,
  store,
  storeAgent,
  storeAgentAnswer,
  storeCourier,
  storeDeliveryMethod,
  storeImage,
  storeLink,
  storeMember,
  storePaymentMethod,
  storePaymentQr,
  storeReturnPolicy,
  storeReturnRule,
  storeSetup,
} from "@gestoria/db"
import { and, asc, desc, eq } from "drizzle-orm"
import type { z } from "zod"
import type { Person } from "../account.js"
import { ARGOS_ACTOR, SOFI_ACTOR } from "../agent.js"
import { saveMessagePhoto } from "../attachments.js"
import { combinations, makeSku } from "../catalog.js"
import { noteStoreAccount, noteStoreTeam } from "../contract.js"
import { mergeCustomersIn } from "../customers.js"
import { proposeZones } from "../delivery.js"
import type { Buckets } from "../files.js"
import {
  addReceipt,
  addReceiptIn,
  cancelOrder,
  changeOrderIn,
  createOrderIn,
  markDelivered,
  markMissed,
  markShipped,
  orderInput,
  reviewPayment,
} from "../orders.js"
import { DEMO_POLICIES, faultDaysCopy, policyColumns } from "../return-policy.js"
import { runCampaignsIn } from "../sofi/campaigns-loop.js"
import { questionKey } from "../sofi/knowledge.js"
import { addDays, storeClockIn } from "../time.js"
import { badgePng, demoPhoto, demoQrPng, receiptJpeg, solidPng } from "./images.js"
import type { DemoProduct, DemoRecipe, Line, Pick } from "./recipe.js"

/**
 * El armado de una tienda de demo (ADR 0254): llena la tienda vacía que dejó el pedido de la
 * administración con lo de su receta, con las mismas operaciones que usa el equipo (anotar un
 * pedido, confirmar un pago, despachar, corregir), en una sola transacción. Los pasos son los
 * que avisa el armado (`demo.progress`); el último, las fotos, va fuera de la transacción.
 *
 * Nada sale a una persona real: la tienda no tiene canales conectados ni pasarela, sus clientas
 * tienen teléfonos del rango de ficción (+44 7700 900000–900999, como las demos de las clínicas)
 * y el equipo, salvo quien presenta, son copias de cuentas inventadas sin acceso.
 */

export const DEMO_STEPS = ["store", "catalog", "orders", "sofi", "argos", "photos"] as const
export type DemoStep = (typeof DEMO_STEPS)[number]

export interface DemoStoreInput {
  storeId: string
  name: string
  presenter: Person
}

/** El equipo inventado: copias de cuentas que no existen (nadie entra con ellas). */
const ADMIN: Person = {
  userId: "demo-equipo-admin",
  name: "Mario Huamán",
  email: "mario@equipo.demo",
}
const SALES: Person = {
  userId: "demo-equipo-ventas",
  name: "Lucía Torres",
  email: "lucia@equipo.demo",
}

const DAY = 86_400_000
const HOUR = 3_600_000
const daysAgo = (n: number) => new Date(Date.now() - n * DAY)
/** Un teléfono del rango de ficción de Ofcom (+44 7700 900000–900999): no es de nadie. */
const fictionPhone = (n: number) => `+44 7700 900${String(n).padStart(3, "0")}`

/** El nombre del link de la tienda: su nombre en minúsculas y sin espacios, más «demo» y su id. */
export function demoLinkName(name: string, storeId: string): string {
  const base = name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "")
    .slice(0, 40)
  return `${base || "tienda"}-demo-${storeId.replace(/-/g, "").slice(0, 6)}`
}

/** Las fotos de un producto: las de verdad que estén en `seed-photos/`; si no, de un color. */
function photosOf(item: DemoProduct) {
  const real = (item.photos ?? []).filter((name) =>
    existsSync(new URL(`../seed-photos/${name}.jpg`, import.meta.url)),
  )
  if (real.length > 0)
    return real.map((name) => ({ contentType: "image/jpeg" as const, content: demoPhoto(name) }))
  return item.colors.map((rgb) => ({ contentType: "image/png" as const, content: solidPng(rgb) }))
}

/**
 * Llena la tienda de demo, paso a paso. `step` se llama al empezar cada paso (avisa el avance por
 * otra conexión). Con los buckets, la captura de la clienta va como foto en su mensaje.
 */
export async function fillDemoStoreIn(
  tx: Db,
  input: DemoStoreInput,
  recipe: DemoRecipe,
  files: Buckets | null,
  step: (key: DemoStep) => Promise<void>,
): Promise<void> {
  const { storeId, presenter } = input
  const owner = presenter

  /* ---------------------------------------------------------------- la tienda */
  await step("store")
  await tx
    .insert(accountCopy)
    .values([ADMIN, SALES].map(({ userId, name, email }) => ({ userId, name, email })))
    .onConflictDoNothing()
  await tx.insert(storeMember).values([
    { storeId, userId: presenter.userId, role: "owner" },
    { storeId, userId: ADMIN.userId, role: "admin", addedBy: presenter.userId },
    { storeId, userId: SALES.userId, role: "sales", addedBy: presenter.userId },
  ])
  await tx
    .update(store)
    .set({
      publicName: input.name,
      brandColor: recipe.brand.color,
      shipFrom: recipe.shipFrom.ubigeo,
      shipFromLng: recipe.shipFrom.point[0],
      shipFromLat: recipe.shipFrom.point[1],
      contactWhatsapp: fictionPhone(810).replace(/\s/g, ""),
    })
    .where(eq(store.id, storeId))
  await tx.insert(storeLink).values({
    name: demoLinkName(input.name, storeId),
    storeId,
    current: true,
    createdBy: owner.userId,
  })
  await tx.insert(storeImage).values([
    {
      storeId,
      kind: "logo",
      contentType: "image/png",
      content: badgePng(recipe.brand.outer, recipe.brand.inner),
      updatedBy: owner.userId,
    },
    {
      storeId,
      kind: "cover",
      contentType: "image/png",
      content: solidPng(recipe.brand.inner, 640),
      updatedBy: owner.userId,
    },
  ])
  const holder = "Tienda de demo"
  const methods = await tx
    .insert(storePaymentMethod)
    .values([
      {
        storeId,
        kind: "wallet",
        name: "Yape",
        typeCode: "68",
        collection: "proof",
        phone: fictionPhone(811).replace(/\s/g, ""),
        holder,
        details: "Yape de la tienda de demo: es de ejemplo, no se paga.",
      },
      {
        storeId,
        kind: "transfer",
        name: "Transferencia",
        typeCode: "30",
        collection: "proof",
        bankName: "BCP",
        accountNumber: "191-2345678-0-12",
        cci: "00219100234567801253",
        holder,
        details: "Cuenta de ejemplo de la demo: no se transfiere.",
      },
      {
        storeId,
        kind: "cash",
        name: "Efectivo al recibir",
        typeCode: "10",
        collection: "on_delivery",
        details: "Solo en tus zonas de Lima, con tu repartidor",
      },
    ])
    .returning({ id: storePaymentMethod.id, kind: storePaymentMethod.kind })
  const method = (kind: string) => methods.find((one) => one.kind === kind)!.id
  await tx.insert(storePaymentQr).values({
    storeId,
    methodId: method("wallet"),
    contentType: "image/png",
    content: demoQrPng(),
    updatedBy: owner.userId,
  })
  const deliveries = await tx
    .insert(storeDeliveryMethod)
    .values([
      {
        storeId,
        name: "Reparto en Lima",
        type: "DeliveryModeOwnFleet",
        cost: "by_zone",
        zones: proposeZones(recipe.shipFrom.point, "PEN").zones.map(({ maxKm: _, ...zone }, i) => ({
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
        details: recipe.shipFrom.pickup,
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
    .returning({ id: storeDeliveryMethod.id, name: storeDeliveryMethod.name })
  const delivery = (name: string) => deliveries.find((one) => one.name === name)!.id
  // Su política de cambios, ya en uso (como una tienda que tocó «Usar esta política»), con la regla de
  // lo vendido en oferta.
  const policy = DEMO_POLICIES[recipe.returns]
  await tx.insert(storeReturnPolicy).values({
    storeId,
    ...policyColumns(policy),
    warrantyDuration: recipe.warranty.duration,
    warrantyCovers: recipe.warranty.covers,
    faultDays: faultDaysCopy({ ...policy, warrantyDuration: recipe.warranty.duration }),
    adoptedAt: new Date(),
    reviewed: [...POLICY_PARTS],
    updatedBy: owner.userId,
  })
  await tx.insert(storeReturnRule).values({
    storeId,
    position: 0,
    target: "on_sale",
    kind: "exchange_or_credit",
    createdBy: owner.userId,
  })
  await tx.insert(storeSetup).values({ storeId, finishedAt: new Date() }).onConflictDoNothing()

  /* ---------------------------------------------------------------- el catálogo */
  await step("catalog")
  const skus = new Set<string>()
  const products = new Map<string, string>()
  for (const item of recipe.catalog) {
    const [row] = await tx
      .insert(product)
      .values({
        storeId,
        name: item.name,
        category: item.category,
        description: item.description,
        industry: recipe.industry,
        listPriceCents: item.listPriceCents,
        minPriceCents: item.minPriceCents ?? null,
        options: item.options,
        lastsDays: item.lastsDays ?? null,
        ...(item.warranty?.kind === "custom"
          ? {
              warranty: "custom" as const,
              warrantyDuration: item.warranty.duration,
              warrantyCovers: item.warranty.covers,
            }
          : item.warranty
            ? { warranty: "none" as const }
            : {}),
        createdAt: daysAgo(item.daysAgo ?? 8),
      })
      .returning({ id: product.id })
    const productId = row!.id
    products.set(item.name, productId)
    await tx.insert(productPhoto).values(
      photosOf(item).map((photo, position) => ({
        storeId,
        productId,
        position,
        ...photo,
        createdBy: owner.userId,
      })),
    )
    for (const values of combinations(item.options)) {
      const own = item.priceBy?.[values[0] ?? ""]
      const [variant] = await tx
        .insert(productVariant)
        .values({
          storeId,
          productId,
          optionValues: values,
          sku: makeSku(item.name, values, skus),
          priceCents: own ?? null,
        })
        .returning({ id: productVariant.id })
      const entered = item.stock(values)
      if (entered > 0)
        await tx.insert(stockMovement).values({
          storeId,
          variantId: variant!.id,
          kind: "entry",
          quantity: entered,
          unitCostCents: item.costCents(values),
          reason: "Compra al proveedor",
          actorUserId: ADMIN.userId,
          createdAt: daysAgo(Math.min(item.daysAgo ?? 8, 6)),
        })
    }
  }
  const productId = (name: string) => {
    const id = products.get(name)
    if (!id) throw new Error(`demo: la receta nombra «${name}», que no está en su catálogo`)
    return id
  }
  await tx.insert(productQuantityPrice).values({
    storeId,
    productId: productId(recipe.quantityPrice.product),
    minQuantity: recipe.quantityPrice.minQuantity,
    unitPriceCents: recipe.quantityPrice.unitPriceCents,
  })
  const { today } = await storeClockIn(tx, storeId)
  await tx.insert(productPromotion).values({
    storeId,
    productId: productId(recipe.promotion.product),
    name: recipe.promotion.name,
    percentOff: recipe.promotion.percentOff,
    startsOn: addDays(today, -1),
    endsOn: addDays(today, 6),
  })
  await tx.insert(productLink).values(
    recipe.links.map(([a, b, kind]) => {
      const [x, y] = [productId(a), productId(b)].sort()
      return { storeId, productA: x!, productB: y!, kind }
    }),
  )
  const variants = await tx
    .select({ id: productVariant.id, values: productVariant.optionValues, name: product.name })
    .from(productVariant)
    .innerJoin(product, eq(product.id, productVariant.productId))
    .where(eq(productVariant.storeId, storeId))
  const variant = ([name, values]: Pick) => {
    const found = variants.find(
      (row) => row.name === name && row.values.join(" ") === values.join(" "),
    )
    if (!found) throw new Error(`demo: falta ${name} ${values.join(" ")} en el catálogo`)
    return found.id
  }

  /* ---------------------------------------------------------------- clientas y pedidos */
  await step("orders")
  const reparto = delivery("Reparto en Lima")
  const pickup = delivery("Recojo en la tienda")
  const provincia = delivery("Envío a provincia")
  const tomorrow = addDays(today, 1)
  let phone = 100
  const create = async (input: Partial<z.input<typeof orderInput>>, actor = SALES.userId) =>
    createOrderIn(
      tx,
      storeId,
      actor,
      orderInput.parse({
        channel: "whatsapp",
        deliveryMethodId: reparto,
        zone: "Cerca",
        paymentMethodId: method("wallet"),
        deliverOn: today,
        customerPhone: fictionPhone(phone++),
        ...input,
      }),
    )
  const receipt = (orderId: string, amountCents: number, operation: string, methodId?: string) =>
    addReceipt(
      tx,
      null,
      SALES,
      storeId,
      orderId,
      { amountCents, operation, ...(methodId ? { methodId } : {}) },
      null,
    )
  const confirm = async (orderId: string, amountCents: number, operation: string) => {
    const detail = await receipt(orderId, amountCents, operation)
    await reviewPayment(tx, owner, storeId, orderId, detail.payments.at(-1)!.id, {
      decision: "confirm",
    })
  }
  const shipAndDeliver = async (orderId: string, tracking: string | null = null) => {
    await markShipped(tx, SALES, storeId, orderId, { tracking, agency: null })
    await markDelivered(tx, SALES, storeId, orderId, {
      collectedCents: null,
      methodId: null,
      payments: [],
    })
  }
  const { orders } = recipe

  // Entregado, pagado con Yape.
  const delivered = await create({
    customerName: "Pedro Salas",
    address: "Calle Los Pinos 210, Miraflores",
    lines: [{ variantId: variant(orders.delivered), quantity: 1 }],
  })
  await confirm(delivered.id, delivered.totalCents, "00412233")
  await shipAndDeliver(delivered.id)
  // Anulado: se arrepintió antes de pagar.
  const canceled = await create({
    customerName: "Sofía Ramos",
    channel: "instagram",
    customerPhone: "",
    lines: [{ variantId: variant(orders.canceled), quantity: 1 }],
    deliveryMethodId: pickup,
    zone: null,
  })
  await cancelOrder(tx, SALES, storeId, canceled.id, {
    reason: "Se arrepintió: ya compró en otra tienda",
  })
  // Pagados y por salir hoy.
  const paid = await create({
    customerName: "Rocío Vega",
    address: "Jr. Las Begonias 455, Surco",
    lines: [{ variantId: variant(orders.paid), quantity: 1 }],
    paymentMethodId: method("transfer"),
  })
  await confirm(paid.id, paid.totalCents, "TRF-778812")
  const paidToo = await create({
    customerName: "Luis Paredes",
    address: "Av. Benavides 1180, Surco",
    lines: [{ variantId: variant(orders.paidToo), quantity: 1 }],
  })
  await confirm(paidToo.id, paidToo.totalCents, "00981234")
  // En camino, se cobra al recibir.
  const onTheWay = await create({
    customerName: "Ana Torres",
    channel: "messenger",
    address: "Av. Arequipa 2400, Lince",
    lines: [{ variantId: variant(orders.onTheWay), quantity: 1 }],
    paymentMethodId: method("cash"),
  })
  await markShipped(tx, SALES, storeId, onTheWay.id, { tracking: null, agency: null })
  // Por pagar: uno a provincia y dos para recoger.
  await create({
    customerName: "Jorge Quispe",
    channel: "instagram",
    address: "Calle Mercaderes 120, Arequipa",
    lines: [{ variantId: variant(orders.toProvince), quantity: 1 }],
    deliveryMethodId: provincia,
    zone: null,
    deliveryListCents: 1500,
    paymentMethodId: method("transfer"),
    deliverOn: tomorrow,
  })
  await create({
    customerName: "Marta Ríos",
    lines: [{ variantId: variant(orders.pickupTwo), quantity: 2 }],
    deliveryMethodId: pickup,
    zone: null,
    deliverOn: tomorrow,
  })
  // Pago por confirmar: negoció envío gratis y un precio, y mandó su captura; en la captura se
  // lee otro monto, y quien confirma lo ve.
  const toConfirm = await create({
    customerName: "Carla Mendoza",
    address: "Av. Primavera 123, Surco",
    notes: "Llamar antes de llegar",
    lines: [
      {
        variantId: variant(orders.toConfirm.pick),
        quantity: 1,
        unitCents: orders.toConfirm.unitCents,
      },
    ],
    deliveryCents: 0,
    deliverOn: tomorrow,
  })
  const toConfirmPaid = await receipt(toConfirm.id, orders.toConfirm.unitCents, "00123456")
  await tx.insert(orderPaymentCheck).values({
    storeId,
    paymentId: toConfirmPaid.payments.at(-1)!.id,
    outcome: "read",
    isPayment: true,
    amountCents: orders.toConfirm.unitCents - 1800,
    toHolder: true,
    model: "demo",
  })
  // Pago en partes: adelanta por Yape y el resto lo paga al recibir.
  const part = await create({
    customerName: "Diana Flores",
    address: "Av. Caminos del Inca 1450, Surco",
    notes: "El resto lo paga en efectivo al recibir",
    lines: [
      {
        variantId: variant(orders.partPayment.pick),
        quantity: 1,
        unitCents: orders.partPayment.unitCents,
      },
    ],
    paymentMethodId: method("cash"),
  })
  const partPaid = await receipt(
    part.id,
    orders.partPayment.advanceCents,
    "00556677",
    method("wallet"),
  )
  await reviewPayment(tx, owner, storeId, part.id, partPaid.payments.at(-1)!.id, {
    decision: "confirm",
  })
  // Corregir sin anular: pagó y pidió otra variante, a otra dirección.
  const corrected = await create({
    customerName: "Gabriela Rojas",
    address: "Av. Primavera 820, Surco",
    lines: [{ variantId: variant(orders.corrected.from), quantity: 1 }],
  })
  await confirm(corrected.id, corrected.totalCents, "00304512")
  await changeOrderIn(tx, storeId, SALES.userId, corrected.id, {
    lines: [{ variantId: variant(orders.corrected.to), quantity: 1, unitCents: null, gift: false }],
    deliveryMethodId: reparto,
    zone: "Lejos",
    district: null,
    deliveryListCents: null,
    deliveryCents: null,
    address: "Av. Sáenz Peña 501, of. 802, Callao",
    deliverOn: today,
  })
  // No contestó cuando llegó el repartidor: vuelve a salir mañana.
  const missed = await create({
    customerName: "Jorge Paredes",
    address: "Av. Sáenz Peña 820, Callao",
    zone: "Lejos",
    lines: [{ variantId: variant(orders.missed), quantity: 1 }],
    paymentMethodId: method("cash"),
  })
  await markShipped(tx, SALES, storeId, missed.id, { tracking: null, agency: null })
  await markMissed(tx, SALES, storeId, missed.id, {
    reason: "No contestó",
    deliverOn: tomorrow,
  })
  // Clientes: una con su nota y otra con el mismo nombre por WhatsApp («¿Es la misma clienta?»),
  // y otra que llegó por dos canales y ya se unió.
  const { customers } = recipe
  const first = await create({
    customerName: "Mariela Ríos",
    channel: "instagram",
    customerPhone: "",
    address: "Shalom Arequipa, agencia Av. Ejército",
    lines: [{ variantId: variant(customers.first), quantity: 1 }],
    deliveryMethodId: provincia,
    zone: null,
    deliveryListCents: 0,
  })
  await confirm(first.id, first.totalCents, "00873311")
  await shipAndDeliver(first.id, "SHALOM-448120")
  await tx
    .update(customer)
    .set({ note: customers.note, noteBy: SALES.userId, noteAt: new Date() })
    .where(eq(customer.id, first.customerId!))
  await create({
    customerName: "Mariela Ríos",
    address: "Shalom Arequipa, agencia Av. Ejército",
    lines: [{ variantId: variant(customers.second), quantity: 1 }],
    deliveryMethodId: provincia,
    zone: null,
    deliveryListCents: 0,
  })
  const viaInstagram = await create({
    customerName: "Andrea Castillo",
    channel: "instagram",
    customerPhone: "",
    address: "Av. Javier Prado Oeste 640, San Isidro",
    lines: [{ variantId: variant(customers.mergedA), quantity: 1 }],
  })
  await confirm(viaInstagram.id, viaInstagram.totalCents, "00873390")
  await shipAndDeliver(viaInstagram.id)
  const viaWhatsapp = await create({
    customerName: "Andrea Castillo",
    address: "Av. Javier Prado Oeste 640, San Isidro",
    lines: [{ variantId: variant(customers.mergedB), quantity: 1 }],
  })
  await mergeCustomersIn(tx, storeId, SALES.userId, {
    a: viaInstagram.customerId!,
    b: viaWhatsapp.customerId!,
  })

  /* ---------------------------------------------------------------- Sofi */
  await step("sofi")
  await tx.insert(storeAgent).values({
    storeId,
    enabled: true,
    tone: "friendly",
    address: "informal",
    emojis: "few",
    teamHours: { days: [1, 2, 3, 4, 5, 6], from: "09:00", to: "19:00" },
    updatedBy: owner.userId,
  })
  /** Lo que Sofi dejó a una persona, marcado en el primer mensaje de la clienta de ese chat. */
  const markForPerson = async (conversationId: string, reason: string) => {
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
  const talk = async (
    channel: "whatsapp" | "instagram" | "messenger",
    customerName: string,
    hoursAgo: number,
    lines: readonly Line[],
    extra: Partial<typeof conversation.$inferInsert> = {},
  ) => {
    const start = Date.now() - hoursAgo * HOUR
    const authors = lines.map(([author]) => author)
    const [row] = await tx
      .insert(conversation)
      .values({
        storeId,
        channel,
        channelAccountId: `demo-${channel}`,
        customerName,
        createdBy: "canal",
        createdAt: new Date(start),
        updatedAt: new Date(start + lines.length * 60_000),
        lastCustomerAt: new Date(start + Math.max(0, authors.lastIndexOf("customer")) * 60_000),
        ...extra,
      })
      .returning({ id: conversation.id })
    for (const [i, [author, text]] of lines.entries())
      await tx.insert(conversationMessage).values({
        storeId,
        conversationId: row!.id,
        author,
        text,
        delivery: author === "customer" ? null : "unsent",
        actorUserId:
          author === "sofi" ? SOFI_ACTOR : author === "customer" ? "canal" : SALES.userId,
        createdAt: new Date(start + i * 60_000),
        ...(author === "sofi" && i === lines.length - 1 && extra.waitingReason
          ? { detail: { handoff: extra.waitingReason } }
          : {}),
      })
    return row!.id
  }
  const sofiOrder = async (
    conversationId: string,
    input: Partial<z.input<typeof orderInput>>,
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
        paymentMethodId: method("wallet"),
        customerPhone: fictionPhone(phone++),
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
  const { sofi } = recipe
  // Negoció y mandó su captura: el pago queda por confirmar, con la foto si hay buckets.
  const negotiated = await talk("whatsapp", "Valeria Soto", 2, sofi.negotiated.lines)
  const negotiatedOrder = await sofiOrder(
    negotiated,
    {
      customerName: "Valeria Soto",
      address: "Av. Primavera 123, Surco",
      lines: [
        {
          variantId: variant(sofi.negotiated.pick),
          quantity: 1,
          unitCents: sofi.negotiated.unitCents,
        },
      ],
      deliveryCents: 0,
    },
    2,
  )
  const capture = files
    ? await receiptJpeg(
        `S/ ${Math.round(sofi.negotiated.unitCents / 100)}`,
        "Tienda de demo",
        "55667788",
      )
    : null
  if (files && capture) {
    const [paidMessage] = await tx
      .select({ id: conversationMessage.id })
      .from(conversationMessage)
      .where(
        and(
          eq(conversationMessage.conversationId, negotiated),
          eq(conversationMessage.author, "customer" satisfies MessageAuthor),
        ),
      )
      .orderBy(desc(conversationMessage.seq))
      .limit(1)
    await saveMessagePhoto(tx, files.attachments, {
      storeId,
      messageId: paidMessage!.id,
      type: "image/jpeg",
      bytes: capture,
    })
  }
  await addReceiptIn(
    tx,
    storeId,
    SOFI_ACTOR,
    negotiatedOrder.id,
    { amountCents: sofi.negotiated.unitCents, operation: "55667788" },
    files && capture ? { files: files.attachments, bytes: capture, type: "image/jpeg" } : null,
  )
  // Armó su pedido y no pagó: Argos le pidió a Sofi recordárselo.
  const unpaid = await talk("instagram", "Jorge Salinas", 5, sofi.unpaid.lines)
  const unpaidOrder = await sofiOrder(
    unpaid,
    {
      channel: "instagram",
      customerName: "Jorge Salinas",
      address: "Calle Las Flores 140, Miraflores",
      lines: [{ variantId: variant(sofi.unpaid.pick), quantity: 1 }],
    },
    5,
  )
  // «Anotado.»: el mensaje con que Sofi anotó el pedido lo lleva (`detail.orders`), como cuando lo
  // anota de verdad; en la Bandeja sale debajo «Pedido … · lo anotó Sofi» con «Ver pedido».
  const [noted] = await tx
    .select({ id: conversationMessage.id })
    .from(conversationMessage)
    .where(
      and(
        eq(conversationMessage.conversationId, unpaid),
        eq(conversationMessage.author, "sofi" satisfies MessageAuthor),
      ),
    )
    .orderBy(desc(conversationMessage.seq))
    .limit(1)
  if (noted)
    await tx
      .update(conversationMessage)
      .set({ detail: { orders: [unpaidOrder.id] } })
      .where(eq(conversationMessage.id, noted.id))
  await tx.insert(conversationMessage).values({
    storeId,
    conversationId: unpaid,
    author: "sofi",
    text: `Hola, Jorge. Tu pedido ${unpaidOrder.number} está listo para pagar. ¿Te ayudo a terminar?`,
    delivery: "unsent",
    needsTemplate: true,
    followUp: "payment",
    followUpRef: unpaidOrder.id,
    detail: { brief: "argos" },
    actorUserId: ARGOS_ACTOR,
  })
  // Pidió una variante agotada: Sofi quedó en avisarle cuando vuelva.
  const soldOut = await talk("whatsapp", "Marta Ríos", 26, sofi.soldOut.lines)
  await tx
    .insert(stockRequest)
    .values({ storeId, variantId: variant(sofi.soldOut.pick), conversationId: soldOut })
  // Una conversación cerrada y un reclamo que Sofi pasó a una persona.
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
  // Sofi nunca se calla (ADR 0247): el reclamo queda marcado en su mensaje para una persona. Su
  // pedido del chat ya se entregó: en la Bandeja tiene «Cambio o devolución» a la vista.
  const complaint = await talk("whatsapp", "Luis Paredes", 1, sofi.complaint.lines)
  const complained = await sofiOrder(
    complaint,
    {
      customerName: "Luis Paredes",
      address: "Av. Benavides 1180, Surco",
      lines: [{ variantId: variant(sofi.complaint.pick), quantity: 1 }],
    },
    72,
  )
  await confirm(complained.id, complained.totalCents, "00981122")
  await shipAndDeliver(complained.id)
  await markForPerson(complaint, sofi.complaint.reason)
  // Pagado por el chat y por salir hoy, sin repartidor: en la Bandeja, «Elegir repartidor» con
  // los de la tienda y cuántas entregas lleva cada uno.
  const toShip = await talk("whatsapp", "Carmen Díaz", 3, [
    ["customer", "Listo, ya te pagué por Yape."],
    ["sofi", "¡Gracias, Carmen! Ya está confirmado. Te aviso cuando salga tu pedido."],
  ])
  const toShipOrder = await sofiOrder(
    toShip,
    {
      customerName: "Carmen Díaz",
      address: "Jr. Huiracocha 1320, Jesús María",
      lines: [{ variantId: variant(recipe.orders.paidToo), quantity: 1 }],
      deliverOn: today,
    },
    3,
  )
  await confirm(toShipOrder.id, toShipOrder.totalCents, "00775544")
  // Los repartidores de la tienda, sin cuenta en gestorIA Reparto: se eligen por su nombre.
  await tx
    .insert(storeCourier)
    .values(
      ["Kevin Ramos", "Luis Torres"].map((name) => ({ storeId, name, createdBy: owner.userId })),
    )
  // «Lo que sabe» y «Lo que aprendió»: lo que preguntaron sin respuesta, cada una en su chat.
  await tx.insert(storeAgentAnswer).values(
    sofi.answers.map(([question, answer]) => ({
      storeId,
      question,
      answer,
      createdBy: owner.userId,
      updatedBy: owner.userId,
    })),
  )
  for (const [i, [name, text, question]] of sofi.gaps.entries()) {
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
    await tx.insert(conversationMessage).values([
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
        detail: { topic: "No sabe la respuesta", question },
        createdAt: new Date(at + 60_000),
      },
    ])
    await tx.insert(agentGap).values({
      storeId,
      conversationId: row!.id,
      question,
      questionKey: questionKey(question),
      createdBy: SOFI_ACTOR,
      createdAt: new Date(at + 60_000),
    })
    await markForPerson(row!.id, `Sofi no lo sabe: ${question}`)
  }

  /* ---------------------------------------------------------------- Argos */
  await step("argos")
  // Lo que Argos planea con lo de hoy (lo nuevo, lo que se acaba, lo que combina), con la vuelta
  // de siempre. Sin canal conectado, nada sale.
  await runCampaignsIn(tx, storeId, new Date())

  // La administración sabe quién es y la cuenta, quién está (quien presenta la ve en sus lugares).
  await noteStoreAccount(tx, storeId)
  await noteStoreTeam(tx, storeId)
}
