import { randomUUID } from "node:crypto"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { eq, sql } from "drizzle-orm"
import { migrate } from "drizzle-orm/postgres-js/migrator"
import { afterAll, expect, it } from "vitest"
import { accountCopy, conversationMessage, storeEvent } from "./index.js"
import { MIGRATIONS_FOLDER } from "./migrate.js"
import { startTestDb, type TestDb } from "./testing.js"

function migrationsBefore(suffix: string): string {
  const journal = JSON.parse(
    readFileSync(join(MIGRATIONS_FOLDER, "meta", "_journal.json"), "utf8"),
  ) as {
    entries: { tag: string }[]
  }
  const position = journal.entries.findIndex((entry) => entry.tag.endsWith(suffix))
  if (position < 0) throw new Error(`falta la migración «${suffix}» en el journal`)
  const entries = journal.entries.slice(0, position)
  const dir = mkdtempSync(join(tmpdir(), "gestoria-detalles-"))
  mkdirSync(join(dir, "meta"))
  writeFileSync(join(dir, "meta", "_journal.json"), JSON.stringify({ ...journal, entries }))
  for (const entry of entries)
    cpSync(join(MIGRATIONS_FOLDER, `${entry.tag}.sql`), join(dir, `${entry.tag}.sql`))
  return dir
}

let db: TestDb
let before: string

afterAll(async () => {
  try {
    await db?.stop()
  } finally {
    if (before) rmSync(before, { recursive: true, force: true })
  }
})

/** Cada clave lleva un valor distinto: intercambiar dos campos también falla. */
function fixture(names: Record<string, string>) {
  const old: Record<string, unknown> = { libre: { texto: "importe de antes" } }
  const expected: Record<string, unknown> = { ...old }
  for (const [from, to] of Object.entries(names)) old[from] = expected[to] = "dato de " + from
  return { old, expected }
}

it("migra las claves y conserva cada valor, la fila, el texto libre y el orden", async () => {
  before = migrationsBefore("_detalles_en_ingles")
  db = await startTestDb(before)
  const owner = db.ownerDb
  const storeId = randomUUID()
  await owner
    .insert(accountCopy)
    .values({ userId: "equipo", name: "Equipo", email: "equipo@example.test" })
  // Solo las columnas de entonces: la base está antes de la migración y el esquema de hoy trae más.
  await owner.execute(
    sql`insert into store (id, name, currency, created_by) values (${storeId}, 'Tienda', 'PEN', 'equipo')`,
  )
  // Esta base aún tiene las columnas anteriores a la Bandeja.
  const chatId = randomUUID()
  await owner.execute(sql`insert into conversation (id, store_id, channel, created_by)
    values (${chatId}, ${storeId}, 'whatsapp', 'equipo')`)
  // Solo las columnas de entonces: las que se sumaron después de esta migración no existen todavía.
  const [order] = (await owner.execute(sql`insert into sale_order
    (store_id, number, state, channel, customer_name, delivery_name, delivery_type,
     delivery_list_cents, delivery_cents, payment_name, payment_collection, items_auto_cents,
     subtotal_cents, total_cents, created_by)
    values (${storeId}, 1, 'to_pay', 'other', 'Carla', 'Reparto', 'DeliveryModeOwnFleet',
     100, 100, 'Yape', 'proof', 1250, 1250, 1350, 'equipo')
    returning id`)) as unknown as { id: string }[]

  const message = fixture({
    medios: "media",
    pedidos: "orders",
    usados: "used",
    no_supo: "unansweredQuestions",
    aviso: "notice",
    oferta: "offer",
    estilo: "style",
    sabe: "read",
    pregunta: "question",
    ofrecio: "offered",
    no_dejo: "refused",
    objecion: "objection",
    primera: "firstOffer",
    sin_oferta: "withheld",
    fuera_de_horario: "outsideHours",
    frenado: "stopped",
    fallo: "failure",
    paso: "handoff",
    modelo: "model",
    costo: "costMicros",
    encargo: "brief",
    campana: "campaign",
    desde: "productId",
    carrito: "cart",
    foto: "photo",
  })
  message.old.oferta = { cedido: 0, vence: "2026-11-27T09:00:00Z", libre: false }
  message.expected.offer = { cededCents: 0, expiresAt: "2026-11-27T09:00:00Z", libre: false }
  message.old.medios = [
    { kind: "video", id: 7 },
    { kind: "foto", id: 3 },
  ]
  message.expected.media = [
    { kind: "video", id: 7 },
    { kind: "photo", id: 3 },
  ]
  message.old.campana = "carrito"
  message.expected.campaign = "cart"
  message.old.ofrecio = ["regalo", "envio", "descuento", "segundo"]
  message.expected.offered = ["gift", "delivery", "discount", "quantity_discount"]
  message.old.no_dejo = ["segundo", "segundo"]
  message.expected.refused = ["quantity_discount", "quantity_discount"]
  message.old.sin_oferta = "sin_duda"
  message.expected.withheld = "no_objection"
  message.old.frenado = message.expected.stopped = null
  const [saved] = await owner
    .insert(conversationMessage)
    .values({
      storeId,
      conversationId: chatId,
      author: "customer",
      actorUserId: "equipo",
      text: "Mi carrito",
      detail: message.old,
    })
    .returning()
  const event = fixture({
    tipo: "kind",
    texto: "text",
    enviado: "sent",
    motivo: "reason",
    abierto: "opened",
    canal: "channel",
    cedido: "concession",
    monto: "amountCents",
    medio: "methodName",
    operacion: "operation",
    moneda: "currency",
    falta: "dueCents",
    faltaStock: "stockPending",
    estado: "state",
    porRevisar: "reviewNote",
    avisoCaptura: "proofWarnings",
    antes: "before",
    operacionAntes: "previousOperation",
    stockDevuelto: "returnedStock",
    envio: "tracking",
    agencia: "agency",
    completado: "completed",
    cobrado: "collectedCents",
    volvio: "returned",
    cambios: "changes",
    linkAnterior: "previousLink",
    dia: "day",
    repartidor: "courier",
    porUsted: "sentByYou",
    pagado: "paid",
    proveedor: "provider",
    prueba: "test",
    franja: "slot",
    cambioDe: "exchangeOf",
    vuelve: "incoming",
    sale: "outgoing",
    pedido: "order",
    porDevolver: "refundDueCents",
  })
  event.old.cedido = { descuento: 125, envio: 0, regalo: 17 }
  event.expected.concession = { discountCents: 125, deliveryCents: 0, giftCents: 17 }
  event.old.estado = "por_salir"
  event.expected.state = "to_ship"
  event.old.canal = "otro"
  event.expected.channel = "other"
  event.old.avisoCaptura = ["monto", "fecha", "repetida", "no_es_pago", "titular"]
  event.expected.proofWarnings = ["amount", "date", "duplicate", "not_payment", "holder"]
  event.old.tipo = "cambio"
  event.expected.kind = "exchange"
  // Solo las columnas de entonces: `auto_key` llegó después.
  const [step] =
    (await owner.execute(sql`insert into order_event (store_id, order_id, action, detail)
    values (${storeId}, ${order!.id}, 'created', ${JSON.stringify(event.old)}::jsonb)
    returning id, store_id, order_id, seq, actor_user_id, action, detail, created_at`)) as unknown as Record<
      string,
      unknown
    >[]
  const shop = fixture({
    motivo: "reason",
    antes: "before",
    ahora: "after",
    carga: "loadId",
    productos: "products",
    variantes: "variants",
    fotos: "photos",
    creado: "created",
    cambiado: "changed",
    borrado: "deleted",
    por: "source",
    franjas: "slots",
    plantilla: "template",
    desde: "shipFrom",
    datos: "fields",
    conectado: "connected",
    modo: "mode",
    con: "connectedWith",
    sinPermiso: "permissionDenied",
    desconectado: "disconnected",
    metodo: "methodId",
    encendida: "enabled",
    nombre: "name",
    minutos: "minutes",
    hasta: "expiresAt",
    celular: "phone",
    pedidosSinRepartidor: "unassignedOrders",
    pagoPorEntrega: "deliveryPay",
    viajeFallidoSePaga: "failedTripPaid",
  })
  shop.old.pagoPorEntrega = { cents: 13, moneda: "PEN" }
  shop.expected.deliveryPay = { cents: 13, currency: "PEN" }
  const [line] = await owner
    .insert(storeEvent)
    .values({ storeId, action: "courier.changed", detail: shop.old })
    .returning()

  const [settings] = await owner
    .insert(storeEvent)
    .values({
      storeId,
      action: "settings.store",
      detail: {
        name: { antes: "A", ahora: "B" },
        currency: { antes: "PEN", ahora: "USD" },
        country: { antes: "PE", ahora: "EC" },
        timeZone: { antes: "America/Lima", ahora: "America/Guayaquil" },
      },
    })
    .returning()
  const [district] = await owner
    .insert(storeEvent)
    .values({
      storeId,
      action: "settings.delivery",
      detail: { distrito: "Callao", de: null, a: "Centro" },
    })
    .returning()

  // La ficha y las propuestas que siguen abiertas se escriben con las columnas de la versión anterior.
  const productId = randomUUID()
  const lookId = randomUUID()
  await owner.execute(sql`insert into product (id, store_id, name, list_price_cents, rubro, rubro_data)
    values (${productId}, ${storeId}, 'Zapato', 1350, 'footwear', '{"dato_propio":"negra"}')`)
  await owner.execute(sql`insert into store_template_field (store_id, rubro, key, needed, position, updated_by)
    values (${storeId}, 'footwear', 'material', true, 1, 'equipo')`)
  await owner.execute(sql`insert into ai_look (id, store_id, product_id, kind, photos, model, requested_by)
    values (${lookId}, ${storeId}, ${productId}, 'product', 1, 'prueba', 'equipo')`)
  const fields = [
    ["nombre", "name"],
    ["categoria", "category"],
    ["rubro", "industry"],
    ["descripcion", "description"],
    ["palabras", "keywords"],
    ["juntar", "group"],
    ["color", "color"],
    ["dato:material", "field:material"],
    ["pregunta:material", "question:material"],
  ]
  for (const [old] of fields)
    await owner.execute(sql`insert into ai_proposal
    (store_id, product_id, look_id, field, value, reason, created_by)
    values (${storeId}, ${productId}, ${lookId}, ${old}, '{"texto":"tal cual"}', 'Motivo de la tienda', 'equipo')`)

  // Una clave ya traducida con otro valor revierte también los cambios de las tablas anteriores.
  await owner
    .update(storeEvent)
    .set({ detail: { ...shop.old, name: "otro" } })
    .where(eq(storeEvent.id, line!.id))
  await expect(migrate(owner, { migrationsFolder: MIGRATIONS_FOLDER })).rejects.toThrow()
  expect(
    (
      await owner.select().from(conversationMessage).where(eq(conversationMessage.id, saved!.id))
    )[0],
  ).toEqual(saved)
  await owner.update(storeEvent).set({ detail: shop.old }).where(eq(storeEvent.id, line!.id))
  await migrate(owner, { migrationsFolder: MIGRATIONS_FOLDER })
  expect(await owner.execute(sql`select field, value from ai_proposal order by field`)).toEqual(
    fields
      .map(([, field]) => field)
      .sort()
      .map((field) => ({ field, value: { texto: "tal cual" } })),
  )
  expect(
    await owner.execute(sql`select industry, industry_data from product where id = ${productId}`),
  ).toEqual([{ industry: "footwear", industry_data: { dato_propio: "negra" } }])
  expect(await owner.execute(sql`select industry, rubro from store_template_field`)).toEqual([
    { industry: "footwear", rubro: "footwear" },
  ])
  await owner.execute(sql`update product set industry = 'home' where id = ${productId}`)
  expect(await owner.execute(sql`select rubro from product where id = ${productId}`)).toEqual([
    { rubro: "home" },
  ])
  await owner.execute(
    sql`update product set rubro = null, rubro_data = '{}' where id = ${productId}`,
  )
  expect(
    await owner.execute(sql`select industry, industry_data from product where id = ${productId}`),
  ).toEqual([{ industry: null, industry_data: {} }])
  expect(await owner.select().from(conversationMessage)).toEqual([
    { ...saved, detail: message.expected },
  ])
  expect(
    (await owner.select().from(storeEvent).where(eq(storeEvent.id, settings!.id)))[0]?.detail,
  ).toEqual({
    name: { before: "A", after: "B" },
    currency: { before: "PEN", after: "USD" },
    country: { before: "PE", after: "EC" },
    timeZone: { before: "America/Lima", after: "America/Guayaquil" },
  })
  expect(
    (await owner.select().from(storeEvent).where(eq(storeEvent.id, district!.id)))[0]?.detail,
  ).toEqual({ district: "Callao", from: null, to: "Centro" })
  expect(
    await owner.execute(
      sql`select id, store_id, order_id, seq, actor_user_id, action, detail, created_at from order_event`,
    ),
  ).toEqual([{ ...step, detail: event.expected }])
  expect(await owner.select().from(storeEvent).where(eq(storeEvent.id, line!.id))).toEqual([
    { ...line, detail: shop.expected },
  ])
}, 180_000)
