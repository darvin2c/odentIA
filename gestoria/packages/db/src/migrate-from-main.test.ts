import { randomUUID } from "node:crypto"
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { sql } from "drizzle-orm"
import { migrate } from "drizzle-orm/postgres-js/migrator"
import { afterAll, expect, it } from "vitest"
import { MIGRATIONS_FOLDER } from "./migrate.js"
import { startTestDb, type TestDb } from "./testing.js"

/**
 * Las migraciones de Pedidos y Despachos corren en producción sobre una base que ya tiene datos de
 * `main`. Aquí la base se deja en el estado de `main` (hasta la 0097, la última que no es de esta
 * serie), se cargan filas con cada valor que ese estado permite en los CHECK que la serie vuelve a
 * escribir, y recién entonces se aplican las demás: ninguna fila existente debe romperlas.
 */
const LAST_OF_MAIN = "0097_ship_from_point_rules"

let before: string
let db: TestDb

afterAll(async () => {
  try {
    await db?.stop()
  } finally {
    if (before) rmSync(before, { recursive: true, force: true })
  }
})

function migrationsUpToMain(): string {
  const journal = JSON.parse(
    readFileSync(join(MIGRATIONS_FOLDER, "meta", "_journal.json"), "utf8"),
  ) as { entries: { tag: string }[] }
  const last = journal.entries.findIndex((entry) => entry.tag === LAST_OF_MAIN)
  if (last < 0) throw new Error(`falta la migración «${LAST_OF_MAIN}» en el journal`)
  const entries = journal.entries.slice(0, last + 1)
  const dir = mkdtempSync(join(tmpdir(), "gestoria-main-"))
  mkdirSync(join(dir, "meta"))
  writeFileSync(join(dir, "meta", "_journal.json"), JSON.stringify({ ...journal, entries }))
  for (const entry of entries)
    cpSync(join(MIGRATIONS_FOLDER, `${entry.tag}.sql`), join(dir, `${entry.tag}.sql`))
  return dir
}

/** Los valores que un CHECK de la base permite hoy (`'a'::text, 'b'::text`). */
async function allowed(constraint: string): Promise<string[]> {
  const rows = (await db.ownerDb.execute(
    sql`select pg_get_constraintdef(oid) as def from pg_constraint where conname = ${constraint}`,
  )) as unknown as { def: string }[]
  const def = rows[0]?.def
  if (!def) throw new Error(`no existe el CHECK ${constraint}`)
  return [...def.matchAll(/'([^']+)'::text/g)].map((m) => m[1]!)
}

it("las migraciones de la serie aplican sobre una base en el estado de main, con datos de todos los valores", async () => {
  before = migrationsUpToMain()
  db = await startTestDb(before)
  const owner = db.ownerDb
  const storeId = randomUUID()
  await owner.execute(
    sql`insert into account_copy (user_id, name, email) values ('equipo', 'Equipo', 'equipo@example.test')`,
  )
  await owner.execute(
    sql`insert into store (id, name, currency, created_by) values (${storeId}, 'Tienda', 'PEN', 'equipo')`,
  )

  const covered: Record<string, string[]> = {}
  const orderActions = await allowed("order_event_action_check")
  const storeActions = await allowed("store_event_action_check")
  const stockKinds = await allowed("stock_movement_kind_check")
  const pushKinds = await allowed("push_choice_kinds_check")
  covered.order_event_action = orderActions
  covered.store_event_action = storeActions
  covered.stock_movement_kind = stockKinds
  covered.push_choice_kinds = pushKinds

  // Pedidos en cada estado y con cada forma de cobro.
  const states = ["to_pay", "to_confirm", "to_ship", "on_the_way", "delivered", "cancelled"]
  const collections = ["proof", "on_delivery", "link"]
  covered.sale_order_state = states
  covered.sale_order_payment_collection = collections
  const orderIds: string[] = []
  let number = 0
  for (const state of states)
    for (const collection of collections) {
      number += 1
      const [row] = (await owner.execute(sql`insert into sale_order
        (store_id, number, state, channel, customer_name, delivery_name, delivery_type,
         delivery_list_cents, delivery_cents, payment_name, payment_collection, items_auto_cents,
         subtotal_cents, total_cents, created_by, cancel_reason)
        values (${storeId}, ${number}, ${state}, 'whatsapp', 'Carla', 'Reparto', 'DeliveryModeOwnFleet',
         1000, 1000, 'Yape', ${collection}, 12900, 12900, 13900, 'equipo',
         ${state === "cancelled" ? "No lo quiso" : null})
        returning id`)) as unknown as { id: string }[]
      orderIds.push(row!.id)
    }
  // Un pedido de prueba, con descuento y regalo.
  const [testOrder] = (await owner.execute(sql`insert into sale_order
    (store_id, number, state, channel, customer_name, delivery_name, delivery_type,
     delivery_list_cents, delivery_cents, payment_name, payment_collection, items_auto_cents,
     subtotal_cents, discount_cents, gift_cents, total_cents, created_by, test)
    values (${storeId}, 1, 'to_pay', 'other', 'Prueba', 'Recojo', 'OnSitePickup', 0, 0, 'Yape', 'proof',
     10000, 9000, 1000, 0, 9000, 'equipo', true) returning id`)) as unknown as { id: string }[]
  orderIds.push(testOrder!.id)

  // Cada pago, en cada forma y estado.
  const payKinds = ["link", "proof", "on_delivery"]
  const payStatuses = ["to_confirm", "confirmed", "mismatch"]
  covered.order_payment_kind = payKinds
  covered.order_payment_status = payStatuses
  let paymentCount = 0
  for (const kind of payKinds)
    for (const status of payStatuses) {
      const reviewed = status !== "to_confirm"
      await owner.execute(sql`insert into order_payment
        (store_id, order_id, kind, status, amount_cents, method_name, method_type, reviewed_by, reviewed_at, note)
        values (${storeId}, ${orderIds[paymentCount % orderIds.length]!}, ${kind}, ${status}, 5000, 'Yape', '68',
          ${reviewed ? "equipo" : null}, ${reviewed ? new Date().toISOString() : null}, ${status === "mismatch" ? "No llegó a la cuenta" : null})`)
      paymentCount += 1
    }

  // Un evento por cada acción que main permite, con un detalle en las claves de main.
  for (const [i, action] of orderActions.entries())
    await owner.execute(sql`insert into order_event (store_id, order_id, action, detail)
      values (${storeId}, ${orderIds[i % orderIds.length]!}, ${action},
        ${JSON.stringify({ kind: "summary", text: "hola", amountCents: 100, methodName: "Yape" })}::jsonb)`)
  for (const action of storeActions)
    await owner.execute(sql`insert into store_event (store_id, actor_user_id, action, detail)
      values (${storeId}, 'equipo', ${action}, '{}'::jsonb)`)

  // Stock: un movimiento de cada clase, con su signo, su motivo y su referencia.
  const [product] = (await owner.execute(sql`insert into product (store_id, name, list_price_cents)
    values (${storeId}, 'Zapatilla', 12900) returning id`)) as unknown as { id: string }[]
  const [variant] = (await owner.execute(sql`insert into product_variant (store_id, product_id, sku)
    values (${storeId}, ${product!.id}, 'ZAP-1') returning id`)) as unknown as { id: string }[]
  const move = (
    kind: string,
    quantity: number,
    balance: number,
    reference: string | null,
    reason: string | null,
  ) =>
    owner.execute(sql`insert into stock_movement
      (store_id, variant_id, kind, quantity, balance, reference, reason, actor_user_id)
      values (${storeId}, ${variant!.id}, ${kind}, ${quantity}, ${balance}, ${reference}, ${reason}, 'equipo')`)
  await move("entry", 5, 5, null, null)
  await move("sale", -1, 4, "Pedido 0001", null)
  await move("cancellation", 1, 5, "Pedido 0001", null)
  await move("adjustment", -1, 4, null, "Conteo de la mañana")
  await move("return", 1, 5, "Pedido 0002", "Le quedó chica")

  await owner.execute(
    sql`insert into account_copy (user_id, name, email) values ('otra', 'Otra', 'otra@example.test')`,
  )
  await owner.execute(sql`insert into store_member (store_id, user_id, role, added_by) values
    (${storeId}, 'equipo', 'owner', null), (${storeId}, 'otra', 'sales', 'equipo')`)
  // Lo que cada persona recibe en el celular: todos los avisos que main ofrece, y sin elegir.
  await owner.execute(sql`insert into push_choice (store_id, user_id, kinds)
    values (${storeId}, 'equipo', ${sql.raw(`array[${pushKinds.map((k) => `'${k}'`).join(",")}]::text[]`)})`)
  await owner.execute(sql`insert into push_choice (store_id, user_id) values (${storeId}, 'otra')`)
  await owner.execute(sql`insert into push_device (user_id, endpoint, p256dh, auth)
    values ('equipo', 'https://push.example.test/1', 'p', 'a')`)

  // La caja: un «Recibí» de antes.
  await owner.execute(sql`insert into cash_handover (store_id, expected_cents, received_cents, received_by)
    values (${storeId}, 5000, 5000, 'equipo')`)

  const count = async (table: string) =>
    Number(
      (
        (await owner.execute(sql.raw(`select count(*)::int as n from ${table}`))) as unknown as {
          n: number
        }[]
      )[0]!.n,
    )
  const tables = [
    "sale_order",
    "order_payment",
    "order_event",
    "store_event",
    "stock_movement",
    "push_choice",
    "push_device",
    "cash_handover",
  ]
  const counts: Record<string, number> = {}
  for (const table of tables) counts[table] = await count(table)

  // Lo de la serie, sobre esa base.
  await migrate(owner, { migrationsFolder: MIGRATIONS_FOLDER })

  for (const table of tables) expect(await count(table), table).toBe(counts[table])
  // Lo que ya existía sigue igual y lo nuevo nace con su valor de partida.
  const [first] = (await owner.execute(
    sql`select state, payment_collection, advance_cents, return_credit_cents, credit_cents, packed_at
        from sale_order where id = ${orderIds[0]!}`,
  )) as unknown as Record<string, unknown>[]
  expect(first).toMatchObject({ state: "to_pay", payment_collection: "proof" })
  expect(first!.packed_at).toBeNull()
  // Y las reglas nuevas siguen aceptando cada valor de antes.
  const finalActions = await allowed("order_event_action_check")
  for (const action of orderActions) expect(finalActions, action).toContain(action)
  const finalStore = await allowed("store_event_action_check")
  for (const action of storeActions) expect(finalStore, action).toContain(action)
  const finalKinds = await allowed("stock_movement_kind_check")
  for (const kind of stockKinds) expect(finalKinds, kind).toContain(kind)
  const finalPush = await allowed("push_choice_kinds_check")
  for (const kind of pushKinds) expect(finalPush, kind).toContain(kind)
  console.log("VALORES CUBIERTOS", JSON.stringify(covered))
}, 240_000)
