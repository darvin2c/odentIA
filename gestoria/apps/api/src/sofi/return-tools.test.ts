/**
 * Sofi y los cambios, las devoluciones y los reclamos (lienzo de Pedidos, decisiones 16, 17, 22 y
 * 26), contra una base real y con sus herramientas de verdad, sin modelo: cita la política con frases
 * fijas, deja el cambio armado como un tema sin pasar la conversación, ofrece en el orden de la
 * política si no hay stock, la casilla de Configuración › Sofi decide quién aprueba, anota un reclamo
 * como un tema y suma al tema lo que la clienta pregunta. Lo que dice Sofi lo mide `eval:sofi`.
 */
import { randomUUID } from "node:crypto"
import {
  conversation,
  conversationTopic,
  customer,
  orderEvent,
  product,
  productVariant,
  returnCase,
  saleOrder,
  saleOrderLine,
  stockMovement,
  store,
  storeAgent,
  storeDeliveryMethod,
} from "@gestoria/db"
import { startTestDb, type TestDb } from "@gestoria/db/testing"
import { eq, sql } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { SOFI_ACTOR } from "../agent.js"
import { dayIn } from "../time.js"
import { DEFAULT_CHOICES } from "./options.js"
import { bargainOf, newTrace, runTool, type SofiToolContext } from "./tools.js"

let db: TestDb
const storeId = randomUUID()
const ZONE = "America/Lima"
const variants: Record<string, string> = {}
let conversationId = ""
let customerId = ""
let number = 0

beforeAll(async () => {
  db = await startTestDb()
  const owner = db.ownerDb
  await owner.execute(
    sql`insert into account_copy (user_id, name, email) values ('u-rosa', 'Rosa Quispe', 'rosa@calzados.test') on conflict do nothing`,
  )
  await owner
    .insert(store)
    .values({ id: storeId, name: "Calzados Rosa", currency: "PEN", createdBy: "u-rosa" })
  await owner.insert(storeDeliveryMethod).values({
    storeId,
    name: "Reparto en Lima",
    type: "DeliveryModeOwnFleet",
    cost: "fixed",
    priceCents: 1200,
    isActive: true,
  })
  const [p] = await owner
    .insert(product)
    .values({
      storeId,
      name: "Zapatilla urbana",
      listPriceCents: 12900,
      options: [{ name: "Talla", values: ["37", "38", "39"] }],
    })
    .returning({ id: product.id })
  for (const size of ["37", "38", "39"]) {
    const [v] = await owner
      .insert(productVariant)
      .values({ storeId, productId: p!.id, optionValues: [size], sku: `ZAP-${size}` })
      .returning({ id: productVariant.id })
    variants[size] = v!.id
    // La 39 está agotada: sin stock, Sofi ofrece en el orden de la política.
    if (size !== "39")
      await owner.insert(stockMovement).values({
        storeId,
        variantId: v!.id,
        kind: "entry",
        quantity: 5,
        actorUserId: "u-rosa",
      })
  }
  // Su ficha: el saldo a favor va en ella.
  const [ficha] = await owner
    .insert(customer)
    .values({ storeId, name: "Andrea Salas", createdBy: "u-rosa" })
    .returning({ id: customer.id })
  customerId = ficha!.id
  const [conv] = await owner
    .insert(conversation)
    .values({ storeId, channel: "whatsapp", customerName: "Andrea Salas", createdBy: "u-rosa" })
    .returning()
  conversationId = conv!.id
}, 180_000)

afterAll(async () => {
  await db?.stop()
})

/** Un pedido entregado de esta conversación (hace `days` días) con una zapatilla de esa talla. */
async function delivered(size: string, days = 2) {
  // Después del último pedido de la tienda (también los del cambio que arma el sistema).
  const [last] = (await db.ownerDb.execute(
    sql`select coalesce(max(number), 0) as n from sale_order where store_id = ${storeId}`,
  )) as unknown as [{ n: number }]
  number = Math.max(number, Number(last.n)) + 1
  const at = new Date(Date.now() - days * 86_400_000)
  const [order] = await db.ownerDb
    .insert(saleOrder)
    .values({
      storeId,
      number,
      state: "delivered",
      channel: "whatsapp",
      conversationId,
      customerId,
      customerName: "Andrea Salas",
      address: "Av. Benavides 1200, Miraflores",
      deliveryName: "Reparto en Lima",
      deliveryType: "DeliveryModeOwnFleet",
      deliveryListCents: 1200,
      deliveryCents: 1200,
      paymentName: "Yape",
      paymentCollection: "proof",
      itemsAutoCents: 12900,
      subtotalCents: 12900,
      totalCents: 14100,
      createdBy: SOFI_ACTOR,
      createdAt: at,
    })
    .returning()
  const [v] = await db.ownerDb
    .select()
    .from(productVariant)
    .where(eq(productVariant.id, variants[size]!))
  await db.ownerDb.insert(saleOrderLine).values({
    storeId,
    orderId: order!.id,
    position: 0,
    productId: v!.productId,
    variantId: v!.id,
    productName: "Zapatilla urbana",
    variantName: size,
    sku: `ZAP-${size}`,
    quantity: 1,
    listUnitCents: 12900,
    autoUnitCents: 12900,
    floorUnitCents: 12900,
    unitCents: 12900,
  })
  await db.ownerDb.insert(orderEvent).values({
    storeId,
    orderId: order!.id,
    actorUserId: "u-rosa",
    action: "delivered",
    createdAt: at,
  })
  return order!
}

const ctx = (over: Partial<SofiToolContext> = {}): SofiToolContext => ({
  appDb: db.appDb,
  storeId,
  conversationId,
  test: false,
  channel: "whatsapp",
  currency: "PEN",
  today: dayIn(ZONE),
  link: {
    adapters: {} as SofiToolContext["link"]["adapters"],
    secretsKey: null,
    apiURL: "https://x.test",
  },
  shownQuotes: new Set(),
  timeZone: ZONE,
  now: new Date(),
  offer: null,
  offerDeadline: new Date(),
  bargain: bargainOf([], "PEN"),
  choices: DEFAULT_CHOICES,
  answers: [],
  lastCustomerMessageId: null,
  briefId: null,
  trace: newTrace(),
  ...over,
})

const ask = async (
  run: SofiToolContext,
  orderNumber: number,
  back: string,
  take: string | null,
  extra = {},
) =>
  JSON.parse(
    await runTool(
      run,
      "request_return",
      JSON.stringify({
        pedido: String(orderNumber),
        tipo: take ? "exchange" : "return",
        motivo: "too_small",
        cita: "me quedó chica",
        vuelve: [{ variant_id: variants[back], cantidad: 1 }],
        ...(take ? { lleva: [{ variant_id: variants[take], cantidad: 1 }] } : {}),
        como: "pickup",
        ...extra,
      }),
    ),
  )

describe("Sofi y los cambios", () => {
  it("cita la política con frases fijas, también sin pedido", async () => {
    const reply = JSON.parse(await runTool(ctx(), "view_policy", "{}"))
    expect(reply.ok).toBe(true)
    expect(reply.politica[0]).toBe(
      "Cambios hasta 7 días después de la entrega, sin uso y con su caja.",
    )
  })

  it("view_orders dice lo que llevó lo entregado, con su variant_id", async () => {
    const order = await delivered("37")
    const reply = JSON.parse(await runTool(ctx(), "view_orders", "{}"))
    const mine = reply.pedidos.find((p: { pedido: string }) => Number(p.pedido) === order.number)
    expect(mine.llevo).toEqual([
      { variant_id: variants["37"], producto: "Zapatilla urbana 37", cantidad: 1 },
    ])
  })

  it("deja el cambio armado como un tema: una persona lo aprueba y la conversación sigue con Sofi", async () => {
    const order = await delivered("37")
    const run = ctx()
    const reply = await ask(run, order.number, "37", "38")
    expect(reply).toMatchObject({ ok: true, dentro: true })
    expect(reply.dile).toContain("Está dentro de los 7 días.")
    expect(reply.dile).toContain("Una persona del equipo lo confirma")
    expect(reply.quien_lo_aprueba).toContain("Una persona del equipo lo aprueba")
    expect(run.trace.topic).toBe(`Cambio del ${String(order.number).padStart(4, "0")}`)
    expect(run.trace.handoff).toBeNull()
    const [kase] = await db.ownerDb
      .select()
      .from(returnCase)
      .where(eq(returnCase.orderId, order.id))
    expect(kase).toMatchObject({ state: "requested", createdBy: SOFI_ACTOR, conversationId })
    // Si vuelve a pedirlo en la misma conversación, completa el mismo caso.
    await ask(ctx(), order.number, "37", "38", { prefiere: "store_credit" })
    const cases = await db.ownerDb.select().from(returnCase).where(eq(returnCase.orderId, order.id))
    expect(cases).toHaveLength(1)
    expect(cases[0]!.wants).toBe("store_credit")
  })

  it("sin stock ofrece en el orden de la política", async () => {
    const order = await delivered("38")
    const reply = await ask(ctx(), order.number, "38", "39")
    expect(reply.sin_stock_ofrece_en_orden).toEqual(["other", "store_credit", "return"])
    expect(reply.dile).toContain(
      "Te puedo ofrecer, en este orden: otra talla u otro color, saldo a favor para tu próxima compra, la devolución de tu dinero.",
    )
  })

  it("fuera del plazo lo explica; si insiste, lo decide una persona", async () => {
    const order = await delivered("37", 12)
    const first = await ask(ctx(), order.number, "37", "38")
    expect(first).toMatchObject({ dentro: false, fuera: "Pasó el plazo: 12 días de 7" })
    expect(first.dile).toContain("ya pasaron 12")
    const again = await ask(ctx(), order.number, "37", "38", { insiste: true })
    expect(again.quien_lo_aprueba).toContain("decide si hace una excepción")
    const [kase] = await db.ownerDb
      .select()
      .from(returnCase)
      .where(eq(returnCase.orderId, order.id))
    expect(kase!.insists).toBe(true)
  })

  it("con la casilla desmarcada aprueba sola el cambio al mismo precio", async () => {
    await db.ownerDb
      .insert(storeAgent)
      .values({ storeId, updatedBy: "u-rosa", handoffReturns: false })
      .onConflictDoUpdate({ target: storeAgent.storeId, set: { handoffReturns: false } })
    const order = await delivered("38")
    // Con la base del sistema a mano (como en una conversación real), el pedido del cambio sale en
    // ese mismo momento, no en la vuelta.
    const reply = await ask(
      ctx({ choices: { ...DEFAULT_CHOICES, handoffReturns: false }, systemDb: db.ownerDb }),
      order.number,
      "38",
      "37",
    )
    expect(reply.quien_lo_aprueba).toContain("Quedó aprobado y armado")
    expect(reply.dile).toContain("¡Listo, ya quedó!")
    const [kase] = await db.ownerDb
      .select()
      .from(returnCase)
      .where(eq(returnCase.orderId, order.id))
    expect(kase).toMatchObject({ state: "approved", decidedBy: SOFI_ACTOR })
    expect(kase!.exchangeOrderId).toBeTruthy()
    // Si no se puede armar (sin una forma de entrega encendida), vuelve a una persona y Sofi lo
    // dice así: no promete lo que no quedó.
    const other = await delivered("38")
    await db.ownerDb
      .update(storeDeliveryMethod)
      .set({ isActive: false })
      .where(eq(storeDeliveryMethod.storeId, storeId))
    const back = await ask(
      ctx({ choices: { ...DEFAULT_CHOICES, handoffReturns: false }, systemDb: db.ownerDb }),
      other.number,
      "38",
      "37",
    ).finally(() =>
      db.ownerDb
        .update(storeDeliveryMethod)
        .set({ isActive: true })
        .where(eq(storeDeliveryMethod.storeId, storeId)),
    )
    expect(back.quien_lo_aprueba).toContain("Una persona del equipo lo aprueba")
    expect(back.dile).toContain("Una persona del equipo lo confirma")
    expect(back.dile).not.toContain("¡Listo, ya quedó!")
    const [stuck] = await db.ownerDb
      .select()
      .from(returnCase)
      .where(eq(returnCase.orderId, other.id))
    expect(stuck).toMatchObject({ state: "requested", exchangeOrderId: null })
    await db.ownerDb
      .update(storeAgent)
      .set({ handoffReturns: true })
      .where(eq(storeAgent.storeId, storeId))
  })

  it("un reclamo es un tema; lo que pregunta después se suma a su tema", async () => {
    const run = ctx()
    const reply = JSON.parse(
      await runTool(
        run,
        "record_complaint",
        JSON.stringify({ motivo: "Le llegó otro color", cita: "me llegó negra y pedí blanca" }),
      ),
    )
    expect(reply.ok).toBe(true)
    expect(run.trace.topic).toBe("Le llegó otro color")
    const [topic] = await db.ownerDb
      .select()
      .from(conversationTopic)
      .where(eq(conversationTopic.conversationId, conversationId))
    expect(topic).toMatchObject({
      reason: "Le llegó otro color",
      createdBy: SOFI_ACTOR,
      closedAt: null,
    })
    const message = randomUUID()
    const added = JSON.parse(
      await runTool(
        ctx({ lastCustomerMessageId: message }),
        "add_to_topic",
        JSON.stringify({ tema: topic!.id }),
      ),
    )
    expect(added.ok).toBe(true)
    const [after] = await db.ownerDb
      .select()
      .from(conversationTopic)
      .where(eq(conversationTopic.id, topic!.id))
    expect(after!.askedMessageIds).toEqual([message])
  })

  it("en «Probar a Sofi» no arma cambios: no hay pedidos entregados de verdad", async () => {
    const reply = JSON.parse(
      await runTool(
        ctx({ test: true }),
        "request_return",
        JSON.stringify({
          pedido: "1",
          tipo: "exchange",
          motivo: "too_small",
          cita: "me quedó chica",
          vuelve: [{ variant_id: variants["37"], cantidad: 1 }],
          como: "pickup",
        }),
      ),
    )
    expect(reply.ok).toBe(false)
  })
})
