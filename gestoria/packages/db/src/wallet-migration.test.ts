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
 * Cobros sin país (0145 y 0146): lo que las tiendas ya guardaron pasa solo. Yape y Plin pasan a billetera
 * con su nombre y sus datos; la transferencia, al nombre de su banco. Se deja la base como estaba
 * antes (hasta la 0144), se cargan filas de cada forma y recién entonces se aplica la 0145.
 */
const BEFORE = "0144_devolucion_por_linea"

let dir: string
let db: TestDb
let dir2: string
let db2: TestDb

afterAll(async () => {
  try {
    await db?.stop()
    await db2?.stop()
  } finally {
    for (const d of [dir, dir2]) if (d) rmSync(d, { recursive: true, force: true })
  }
})

function migrationsUpTo(tag: string): string {
  const journal = JSON.parse(
    readFileSync(join(MIGRATIONS_FOLDER, "meta", "_journal.json"), "utf8"),
  ) as { entries: { tag: string }[] }
  const last = journal.entries.findIndex((entry) => entry.tag === tag)
  if (last < 0) throw new Error(`falta la migración «${tag}» en el journal`)
  const entries = journal.entries.slice(0, last + 1)
  const out = mkdtempSync(join(tmpdir(), "gestoria-wallet-"))
  mkdirSync(join(out, "meta"))
  writeFileSync(join(out, "meta", "_journal.json"), JSON.stringify({ ...journal, entries }))
  for (const entry of entries)
    cpSync(join(MIGRATIONS_FOLDER, `${entry.tag}.sql`), join(out, `${entry.tag}.sql`))
  return out
}

it("Yape y Plin pasan a billetera con su nombre y la transferencia conserva su banco", async () => {
  dir = migrationsUpTo(BEFORE)
  db = await startTestDb(dir)
  const owner = db.ownerDb
  const storeId = randomUUID()
  await owner.execute(
    sql`insert into account_copy (user_id, name, email) values ('equipo', 'Equipo', 'equipo@example.test')`,
  )
  await owner.execute(
    sql`insert into store (id, name, currency, created_by) values (${storeId}, 'Tienda', 'PEN', 'equipo')`,
  )
  await owner.execute(sql`insert into store_payment_method
    (store_id, name, type_code, collection, kind, details, phone, holder, bank_code, account_number, cci, is_active)
    values
    (${storeId}, 'Yape', '68', 'proof', 'yape', 'Yape al 987 654 321 a nombre de Rosa', '+51987654321', 'Rosa', null, null, null, true),
    (${storeId}, 'Plin', '68', 'proof', 'plin', 'Plin al 987 654 321 a nombre de Rosa', '+51987654321', 'Rosa', null, null, null, false),
    (${storeId}, 'Transferencia BCP', '30', 'proof', 'transfer', 'BCP · cuenta 191', null, 'Rosa', '002', '191-02345678-0-12', '00219100234567801253', true),
    (${storeId}, 'Agente BCP', '1', 'proof', 'other', 'Deposita en un agente', null, null, null, null, null, true),
    (${storeId}, 'Link de pago (Yape o tarjeta)', '68', 'link', 'link', '', null, null, null, null, null, true)`)

  await migrate(owner, { migrationsFolder: MIGRATIONS_FOLDER })

  const rows = (await owner.execute(sql`select name, kind, type_code, collection, phone, holder,
      bank_name, bank_code, cci, details, is_active
    from store_payment_method where store_id = ${storeId} order by name`)) as unknown as Record<
    string,
    unknown
  >[]
  expect(rows).toEqual([
    expect.objectContaining({ name: "Agente BCP", kind: "other", type_code: "1" }),
    expect.objectContaining({ name: "Pago en línea", kind: "link" }),
    expect.objectContaining({
      name: "Plin",
      kind: "wallet",
      type_code: "68",
      collection: "proof",
      phone: "+51987654321",
      holder: "Rosa",
      is_active: false,
    }),
    expect.objectContaining({
      name: "Transferencia BCP",
      kind: "transfer",
      bank_name: "BCP",
      bank_code: "002",
      cci: "00219100234567801253",
    }),
    expect.objectContaining({
      name: "Yape",
      kind: "wallet",
      details: "Yape al 987 654 321 a nombre de Rosa",
      is_active: true,
    }),
  ])

  // La 0146 ya no acepta «yape»: lo de antes pasó a billetera.
  await expect(
    owner.execute(sql`insert into store_payment_method
      (store_id, name, type_code, collection, kind, phone, holder)
      values (${storeId}, 'Yape', '68', 'proof', 'yape', '+51987654321', 'Rosa')`),
  ).rejects.toThrow()
  // Una billetera de cualquier país con alias y sin celular, y una cuenta con letras (IBAN).
  await owner.execute(sql`insert into store_payment_method
    (store_id, name, type_code, collection, kind, alias, holder)
    values (${storeId}, 'Bizum', '68', 'proof', 'wallet', 'rosa.tienda', 'Rosa')`)
  await owner.execute(sql`insert into store_payment_method
    (store_id, name, type_code, collection, kind, bank_name, account_number, cci, holder)
    values (${storeId}, 'Transferencia Santander', '30', 'proof', 'transfer', 'Santander',
      'ES91 2100 0418 4502 0005 1332', 'ES9121000418450200051332', 'Rosa')`)
  // La billetera sin celular ni alias no entra.
  await expect(
    owner.execute(sql`insert into store_payment_method
      (store_id, name, type_code, collection, kind, holder)
      values (${storeId}, 'Nequi', '68', 'proof', 'wallet', 'Rosa')`),
  ).rejects.toThrow()
})

it("la 0146 pasa lo que la imagen anterior guardó tras la 0145 y deja solo la billetera", async () => {
  dir2 = migrationsUpTo("0145_cobros_sin_pais")
  db2 = await startTestDb(dir2)
  const owner = db2.ownerDb
  const storeId = randomUUID()
  await owner.execute(
    sql`insert into account_copy (user_id, name, email) values ('equipo', 'Equipo', 'equipo@example.test')`,
  )
  await owner.execute(
    sql`insert into store (id, name, currency, created_by) values (${storeId}, 'Tienda', 'PEN', 'equipo')`,
  )
  // Lo que la 0145 todavía aceptaba: un «plin» y una transferencia con solo el código del banco.
  await owner.execute(sql`insert into store_payment_method
    (store_id, name, type_code, collection, kind, phone, holder, bank_code, account_number)
    values
    (${storeId}, 'Plin', '68', 'proof', 'plin', '+51987654321', 'Rosa', null, null),
    (${storeId}, 'Transferencia Interbank', '30', 'proof', 'transfer', null, 'Rosa', '003', '200-300-400')`)

  await migrate(owner, { migrationsFolder: MIGRATIONS_FOLDER })

  const rows = (await owner.execute(sql`select name, kind, phone, bank_name
    from store_payment_method where store_id = ${storeId} order by name`)) as unknown as Record<
    string,
    unknown
  >[]
  expect(rows).toEqual([
    { name: "Plin", kind: "wallet", phone: "+51987654321", bank_name: null },
    { name: "Transferencia Interbank", kind: "transfer", phone: null, bank_name: "Interbank" },
  ])
})
