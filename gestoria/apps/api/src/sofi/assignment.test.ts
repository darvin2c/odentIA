/**
 * El encargo de Argos a Sofi (ADR 0240) contra una base real, con un modelo controlado (nunca la
 * red): Sofi lee el encargo vigente en el mensaje de sistema (nunca en el del cliente), el pedido
 * que arma en esa conversación lleva el encargo y su plazo, y un encargo vencido, cerrado o de
 * alguien que pidió la baja no se lee. Lo que escribe para Sofi no nombra a Argos.
 *
 * Esto prueba nuestro código, no cómo responde el modelo real: eso lo mide `eval-sofi.ts`.
 */
import { randomBytes, randomUUID } from "node:crypto"
import {
  type ArgosBriefState,
  argosBrief,
  conversation,
  conversationMessage,
  customer,
  customerConsent,
  orderPayment,
  product,
  productVariant,
  saleOrder,
  stockMovement,
  store,
  storeAgent,
  storeDeliveryMethod,
  storePaymentMethod,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { eq, sql } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { ARGOS_ACTOR, SOFI_ACTOR, withAgent } from "../agent.js"
import { outboundContext } from "../channel-outbox.js"
import type { LinkAdapter } from "../payment-link.js"
import {
  briefLineIn,
  briefText,
  CAMPAIGN_TITLES,
  campaignTitle,
  openBriefIn,
} from "./assignment.js"
import type { ChatModel, ChatRequest, ModelReply } from "./model.js"
import { toolCall } from "./model.js"
import { answer, SOFI_RULES } from "./sofi.js"

// biome-ignore lint/suspicious/noExplicitAny: las pruebas leen respuestas JSON de forma libre
type Json = Record<string, any>
type Step = (request: ChatRequest) => Partial<ModelReply>

let db: TestDb
const storeId = randomUUID()
const steps: Step[] = []
const model: ChatModel = {
  name: "gpt-6-luna",
  async complete(request) {
    const step = steps.shift()
    if (!step) throw new Error("El modelo de prueba no tiene más respuestas")
    const reply = step(request)
    return {
      content: reply.content ?? null,
      toolCalls: reply.toolCalls ?? [],
      usage: { input: 3000, cached: 2000, output: 80 },
    }
  },
}
const HOUR = 3_600_000
/** Lo que Sofi lee de la tienda y de la clienta (el segundo mensaje de sistema). */
const facts = (r: ChatRequest) => String(r.messages[1]!.content)
/** Lo que llegó como mensaje del cliente. */
const fromCustomer = (r: ChatRequest) =>
  r.messages.filter((m) => m.role === "user").map((m) => String(m.content))

const noLink: LinkAdapter = {
  authorizeURL() {
    throw new Error("Estas pruebas no conectan la pasarela")
  },
  async exchange() {
    throw new Error("Estas pruebas no conectan la pasarela")
  },
  async refresh() {
    throw new Error("Estas pruebas no conectan la pasarela")
  },
  async account() {
    return "sin_permiso"
  },
  async create() {
    throw new Error("Estas pruebas no crean links de pago")
  },
  read: () => ({ kind: "ignorar" }),
  async payment() {
    return null
  },
}
const deps = () => ({
  appDb: db.appDb,
  lockDb: db.ownerDb,
  model,
  link: {
    adapters: { mercadopago: noLink },
    secretsKey: randomBytes(32),
    apiURL: "https://servidor.prueba",
  },
})

const ids = { yape: "", recojo: "", t37: "" }

const REASON = "compró sandalias hace 62 días y su ritmo es cada 40 · en riesgo"
const OFFER_TEXT =
  "Sandalia de plataforma blanca 37 a S/ 159. Si duda, una sola rebaja hasta S/ 149."

/**
 * Una clienta con ficha, que ya compró por WhatsApp y aceptó promociones, y la campaña que Argos le
 * escribió en esa conversación (su primer mensaje, como de Sofi).
 */
async function campaign(
  options: { state?: ArgosBriefState; deadlineAt?: Date; consent?: "yes" | "unsubscribed" } = {},
) {
  const conversationId = randomUUID()
  await db.ownerDb.insert(conversation).values({
    id: conversationId,
    storeId,
    channel: "whatsapp",
    customerName: "Rocío Salas",
    createdBy: "banco",
  })
  const [record] = await db.ownerDb
    .insert(customer)
    .values({ storeId, name: "Rocío Salas", createdBy: "banco" })
    .returning({ id: customer.id })
  const [{ next }] = (await db.ownerDb.execute(
    sql`select coalesce(max(number), 0) + 1 as next from sale_order where store_id = ${storeId}`,
  )) as unknown as [{ next: number }]
  const before = new Date(Date.now() - 62 * 24 * HOUR)
  await db.ownerDb.insert(saleOrder).values({
    storeId,
    number: Number(next),
    state: "delivered",
    channel: "whatsapp",
    conversationId,
    customerId: record!.id,
    customerName: "Rocío Salas",
    deliveryName: "Recojo",
    deliveryType: "OnSitePickup",
    deliveryListCents: 0,
    deliveryCents: 0,
    paymentName: "Yape",
    paymentCollection: "proof",
    itemsAutoCents: 15900,
    subtotalCents: 15900,
    totalCents: 15900,
    createdBy: "banco",
    createdAt: before,
    updatedAt: before,
  })
  const consent = options.consent ?? "yes"
  const [said] = await db.ownerDb
    .insert(conversationMessage)
    .values({
      storeId,
      conversationId,
      author: "customer",
      text: consent === "yes" ? "Sí, avísame cuando llegue algo" : "ya no me mandes nada",
      actorUserId: "banco",
      createdAt: before,
    })
    .returning({ id: conversationMessage.id })
  await db.ownerDb.insert(customerConsent).values({
    storeId,
    customerId: record!.id,
    conversationId,
    channel: "whatsapp",
    state: consent,
    messageId: said!.id,
    quote: consent === "yes" ? "Sí, avísame cuando llegue algo" : "ya no me mandes nada",
    actorUserId: SOFI_ACTOR,
    createdAt: before,
  })
  const [first] = await db.ownerDb
    .insert(conversationMessage)
    .values({
      storeId,
      conversationId,
      author: "sofi",
      text: "Hola Rocío, llegó algo en tu talla que creo que te va a gustar. ¿Te lo muestro?",
      delivery: "unsent",
      actorUserId: ARGOS_ACTOR,
    })
    .returning({ id: conversationMessage.id })
  const [brief] = await db.ownerDb
    .insert(argosBrief)
    .values({
      storeId,
      customerId: record!.id,
      conversationId,
      action: "win_back",
      ref: randomUUID(),
      weekOf: "2026-11-23",
      reason: REASON,
      offer: {
        text: OFFER_TEXT,
        variantId: ids.t37,
        priceCents: 15900,
        floorCents: 14900,
      },
      deadlineAt: options.deadlineAt ?? new Date(Date.now() + 6 * HOUR),
      dont: ["Una sola oferta: no mejorarla si insiste.", "No escribir de nuevo si no responde."],
      state: options.state ?? "written",
      messageId: first!.id,
    })
    .returning({ id: argosBrief.id })
  return { conversationId, briefId: brief!.id }
}

/** Ella escribe y Sofi responde con lo que dice el guion. */
async function write(conversationId: string, text: string, ...script: Step[]) {
  steps.push(...script)
  await db.ownerDb
    .insert(conversationMessage)
    .values({ storeId, conversationId, author: "customer", text, actorUserId: "banco" })
  const result = await answer(deps(), storeId, conversationId)
  expect(steps).toHaveLength(0)
  expect(result.status).toBe("replied")
  const [reply] = await db.ownerDb
    .select()
    .from(conversationMessage)
    .where(eq(conversationMessage.conversationId, conversationId))
    .orderBy(sql`${conversationMessage.seq} desc`)
    .limit(1)
  return reply!
}

beforeAll(async () => {
  db = await startTestDb()
  await db.ownerDb.execute(
    sql`insert into account_copy (user_id, name, email) values ('banco', 'Banco', 'banco@gestoria.test') on conflict do nothing`,
  )
  await db.ownerDb
    .insert(store)
    .values({ id: storeId, name: "Calzados Rosa", currency: "PEN", createdBy: "banco" })
  await db.ownerDb.insert(storeAgent).values({ storeId, enabled: true, updatedBy: "banco" })
  const [yape] = await db.ownerDb
    .insert(storePaymentMethod)
    .values({
      storeId,
      name: "Yape",
      typeCode: "68",
      collection: "proof",
      details: "987 654 321",
    })
    .returning({ id: storePaymentMethod.id })
  const [pickup] = await db.ownerDb
    .insert(storeDeliveryMethod)
    .values({ storeId, name: "Recojo en la tienda", type: "OnSitePickup", cost: "free" })
    .returning({ id: storeDeliveryMethod.id })
  const [sandal] = await db.ownerDb
    .insert(product)
    .values({
      storeId,
      name: "Sandalia de plataforma",
      category: "Sandalias",
      description: "Plataforma de 4 cm.",
      listPriceCents: 15900,
      minPriceCents: 14000,
      options: [
        { name: "Color", values: ["blanca"] },
        { name: "Talla", values: ["37", "38"] },
      ],
    })
    .returning({ id: product.id })
  const [t37] = await db.ownerDb
    .insert(productVariant)
    .values({ storeId, productId: sandal!.id, optionValues: ["blanca", "37"], sku: "SAN-B-37" })
    .returning({ id: productVariant.id })
  await db.ownerDb.insert(stockMovement).values({
    storeId,
    variantId: t37!.id,
    kind: "entry",
    quantity: 3,
    actorUserId: "banco",
  })
  Object.assign(ids, { yape: yape!.id, recojo: pickup!.id, t37: t37!.id })
}, 180_000)

afterAll(async () => {
  await db?.stop()
})

describe("los nombres de las campañas", () => {
  it("las nueve, y «Lo nuevo» con la medida de la tienda", () => {
    expect(Object.keys(CAMPAIGN_TITLES)).toHaveLength(9)
    expect(CAMPAIGN_TITLES.win_back).toBe("Recuperar en riesgo")
    expect(campaignTitle("new", "Talla")).toBe("Lo nuevo, en su talla")
    expect(campaignTitle("new", "Tono")).toBe("Lo nuevo, en su tono")
    expect(campaignTitle("new", null)).toBe("Lo nuevo, en su talla")
    expect(campaignTitle("vip", "Tono")).toBe("Adelanto para VIP")
  })

  it("lo que lee Sofi no nombra a Argos ni dice el mínimo", () => {
    const text = briefText(
      {
        title: "Recuperar en riesgo",
        reason: REASON,
        offer: { text: OFFER_TEXT, priceCents: 15900, floorCents: 14900 },
        deadlineAt: new Date("2026-11-29T23:00:00Z"),
        dont: ["Una sola oferta: no mejorarla si insiste."],
      },
      "PEN",
      "America/Lima",
      new Date("2026-11-27T15:00:00Z"),
    )
    expect(text).toMatch(/^ENCARGO DE LA CAMPAÑA/)
    expect(text).toContain("S/ 159")
    expect(text).toContain("Lo más bajo que puedes dejarlo: S/ 149")
    expect(text).toContain("el domingo 29 a las 6:00 p. m.")
    expect(text).not.toMatch(/argos/i)
    expect(SOFI_RULES).toContain("CUANDO HAY UN ENCARGO DE LA CAMPAÑA")
  })
})

describe("Sofi con el encargo", () => {
  it("lo lee en el mensaje de sistema, no en el del cliente, y vende con su plazo", async () => {
    const { conversationId, briefId } = await campaign()
    let deadline = new Date(0)
    await withAgent(db.appDb, SOFI_ACTOR, storeId, async (tx) => {
      const open = await openBriefIn(tx, storeId, conversationId, new Date())
      expect(open?.id).toBe(briefId)
      expect(open?.amounts).toEqual([15900, 14900])
      deadline = open!.deadlineAt
    })

    const reply = await write(conversationId, "Sí, mándame", (r) => {
      expect(facts(r)).toContain("ENCARGO DE LA CAMPAÑA")
      expect(facts(r)).toContain("Campaña: Recuperar en riesgo.")
      expect(facts(r)).toContain(REASON)
      expect(facts(r)).toContain(OFFER_TEXT)
      // Lo de ella sigue siendo solo lo que escribió.
      expect(fromCustomer(r).at(-1)).toBe("Sí, mándame")
      for (const said of fromCustomer(r)) expect(said).not.toContain("ENCARGO")
      return {
        content: "Es la sandalia de plataforma blanca en tu talla 37, a S/ 159. ¿Te la anoto?",
      }
    })
    expect(reply.text).toContain("S/ 159")

    const args = {
      lines: [{ variant_id: ids.t37, quantity: 1, unit_price: 154 }],
      delivery_id: ids.recojo,
      payment_id: ids.yape,
    }
    await write(
      conversationId,
      "¿me la dejas en 120?",
      () => ({ toolCalls: [toolCall("quote", args)] }),
      () => ({
        content:
          "A ese precio no llego, pero te la dejo en S/ 154 si la pagas a tiempo. ¿La anoto?",
      }),
    )
    await write(
      conversationId,
      "ya, anótala",
      () => ({ toolCalls: [toolCall("build_order", { ...args, name: "Rocío Salas" })] }),
      () => ({ content: "Listo, Rocío: S/ 154. Yapea al 987 654 321 y mándame la captura." }),
    )
    const orders = await db.ownerDb
      .select()
      .from(saleOrder)
      .where(eq(saleOrder.conversationId, conversationId))
    const made = orders.find((o) => o.createdBy === SOFI_ACTOR)
    expect(made?.argosBriefId).toBe(briefId)
    // La primera oferta cede como mucho la mitad (#744), también con encargo.
    expect(made?.totalCents).toBe(15400)
    // El precio vence con el encargo (6 horas), no 24 horas después.
    expect(made?.priceExpiresAt?.getTime()).toBe(deadline.getTime())
  })

  it("Sofi no mejora la oferta del encargo: el producto no baja de lo más bajo del encargo", async () => {
    const { conversationId } = await campaign()
    // S/ 145 pasa el mínimo de la tienda (S/ 140), pero no lo más bajo del encargo (S/ 149).
    const below = {
      lines: [{ variant_id: ids.t37, quantity: 1, unit_price: 145 }],
      delivery_id: ids.recojo,
      payment_id: ids.yape,
    }
    let said = ""
    await write(
      conversationId,
      "¿me la dejas en 145?",
      () => ({ toolCalls: [toolCall("quote", below)] }),
      (r) => {
        said = JSON.stringify(r.messages.at(-1))
        return { content: "Déjame ver qué puedo hacer." }
      },
    )
    expect(said).toMatch(/El encargo de esta campaña no deja ese producto bajo S\/\s149/)
    // Ni al armar el pedido.
    await write(
      conversationId,
      "anótala así",
      () => ({
        toolCalls: [toolCall("build_order", { ...below, name: "Rocío Salas" })],
      }),
      (r) => {
        said = JSON.stringify(r.messages.at(-1))
        return { content: "Déjame ver qué puedo hacer." }
      },
    )
    expect(said).toMatch(/El encargo de esta campaña no deja ese producto bajo S\/\s149/)
    const orders = await db.ownerDb
      .select()
      .from(saleOrder)
      .where(eq(saleOrder.conversationId, conversationId))
    expect(orders.some((o) => o.createdBy === SOFI_ACTOR)).toBe(false)
  })

  it("cuando ella paga un pedido en esa conversación después del mensaje, el encargo ya no manda", async () => {
    const { conversationId, briefId } = await campaign()
    const [{ next }] = (await db.ownerDb.execute(
      sql`select coalesce(max(number), 0) + 1 as next from sale_order where store_id = ${storeId}`,
    )) as unknown as [{ next: number }]
    const [order] = await db.ownerDb
      .insert(saleOrder)
      .values({
        storeId,
        number: Number(next),
        state: "to_pay",
        channel: "whatsapp",
        conversationId,
        argosBriefId: briefId,
        customerName: "Rocío Salas",
        deliveryName: "Recojo",
        deliveryType: "OnSitePickup",
        deliveryListCents: 0,
        deliveryCents: 0,
        paymentName: "Yape",
        paymentCollection: "proof",
        itemsAutoCents: 14900,
        subtotalCents: 14900,
        totalCents: 14900,
        createdBy: SOFI_ACTOR,
      })
      .returning({ id: saleOrder.id })
    const open = () =>
      withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
        openBriefIn(tx, storeId, conversationId, new Date()),
      )
    const [message] = await db.ownerDb
      .select({ id: argosBrief.messageId })
      .from(argosBrief)
      .where(eq(argosBrief.id, briefId))
    await db.ownerDb
      .update(conversationMessage)
      .set({ followUp: "win_back", followUpRef: briefId })
      .where(eq(conversationMessage.id, message!.id!))
    const dispatch = async () => outboundContext(db.ownerDb, storeId, message!.id!)
    expect(await dispatch()).toMatchObject({ blocked: null, templateName: "sofi_recuperar" })
    // Por pagar todavía: el encargo sigue.
    expect((await open())?.id).toBe(briefId)
    await db.ownerDb.insert(orderPayment).values({
      storeId,
      orderId: order!.id,
      kind: "proof",
      status: "confirmed",
      amountCents: 14900,
      methodName: "Yape",
      methodType: "68",
      createdBy: SOFI_ACTOR,
      reviewedBy: "banco",
      reviewedAt: new Date(),
    })
    expect(await open()).toBeNull()
    expect((await dispatch())?.blocked).toContain("ya pagó")
    await write(conversationId, "¿y tienen botines?", (r) => {
      expect(facts(r)).not.toContain("ENCARGO DE LA CAMPAÑA")
      return { content: "Déjame ver qué tenemos." }
    })
  })

  it("vencido, cerrado o con la baja, no lo lee y el pedido no lo lleva", async () => {
    const expired = await campaign({ deadlineAt: new Date(Date.now() - HOUR) })
    const closed = await campaign({ state: "closed" })
    const optedOut = await campaign({ consent: "unsubscribed" })
    await withAgent(db.appDb, SOFI_ACTOR, storeId, async (tx) => {
      expect(await openBriefIn(tx, storeId, expired.conversationId, new Date())).toBeNull()
      expect(await openBriefIn(tx, storeId, closed.conversationId, new Date())).toBeNull()
    })
    for (const { conversationId } of [expired, closed, optedOut])
      await write(conversationId, "¿tienen botines?", (r) => {
        expect(facts(r)).not.toContain("ENCARGO DE LA CAMPAÑA")
        return { content: "Déjame ver qué tenemos." }
      })

    const args = {
      lines: [{ variant_id: ids.t37, quantity: 1 }],
      delivery_id: ids.recojo,
      payment_id: ids.yape,
    }
    await write(
      expired.conversationId,
      "quiero la sandalia blanca 37",
      () => ({ toolCalls: [toolCall("quote", args)] }),
      () => ({ content: "Es S/ 159 con recojo en la tienda. ¿La anoto?" }),
    )
    await write(
      expired.conversationId,
      "sí",
      () => ({ toolCalls: [toolCall("build_order", { ...args, name: "Rocío Salas" })] }),
      () => ({ content: "Listo: S/ 159. Yapea al 987 654 321 y mándame la captura." }),
    )
    const [made] = await db.ownerDb
      .select()
      .from(saleOrder)
      .where(eq(saleOrder.conversationId, expired.conversationId))
      .orderBy(sql`${saleOrder.number} desc`)
      .limit(1)
    expect(made?.createdBy).toBe(SOFI_ACTOR)
    expect(made?.argosBriefId).toBeNull()
  })

  it("la línea de arriba del chat: el más reciente ya escrito, con su campaña y su motivo", async () => {
    const { conversationId } = await campaign({ state: "closed" })
    const line = await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
      briefLineIn(tx, storeId, conversationId),
    )
    expect(line).toMatchObject({
      action: "win_back",
      title: "Recuperar en riesgo",
      reason: REASON,
      offer: OFFER_TEXT,
      state: "closed",
    })
    expect(typeof line?.deadlineAt).toBe("string")
    const none = await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
      briefLineIn(tx, storeId, randomUUID()),
    )
    expect(none).toBeNull()
  })

  it("un pedido lleva solo el encargo de su conversación (la base lo mira)", async () => {
    const { briefId } = await campaign()
    const other = await campaign()
    const order = (number: number, argosBriefId: string) => ({
      storeId,
      number,
      state: "to_pay" as const,
      channel: "whatsapp" as const,
      conversationId: other.conversationId,
      argosBriefId,
      customerName: "Rocío Salas",
      deliveryName: "Recojo",
      deliveryType: "OnSitePickup" as const,
      deliveryListCents: 0,
      deliveryCents: 0,
      paymentName: "Yape",
      paymentCollection: "proof" as const,
      itemsAutoCents: 15900,
      subtotalCents: 15900,
      totalCents: 15900,
      createdBy: SOFI_ACTOR,
    })
    // El de su conversación, sí.
    await withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
      tx.insert(saleOrder).values(order(9998, other.briefId)),
    )
    // El de otra conversación, no.
    await expect(
      withAgent(db.appDb, SOFI_ACTOR, storeId, (tx) =>
        tx.insert(saleOrder).values(order(9999, briefId)),
      ),
    ).rejects.toThrow()
  })
})
