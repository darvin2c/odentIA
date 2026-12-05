import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { sql } from "drizzle-orm"
import { migrate } from "drizzle-orm/postgres-js/migrator"
import { GenericContainer, type StartedTestContainer, Wait } from "testcontainers"
import { afterAll, beforeAll, expect, it } from "vitest"
import { createOwnerDb, type Db } from "./client.js"

// Prueba el despliegue sobre la tabla anterior con cada combinación de tipo y estado.

const IMAGE = "dentalagent-postgres:18.6"
const FOLDER = join(dirname(fileURLToPath(import.meta.url)), "..", "drizzle")

let container: StartedTestContainer
let ownerDb: Db
let before: string

function migrationsBefore(suffix: string): string {
  const journal = JSON.parse(readFileSync(join(FOLDER, "meta", "_journal.json"), "utf8")) as {
    entries: { tag: string }[]
  }
  const position = journal.entries.findIndex((entry) => entry.tag.endsWith(suffix))
  if (position < 0) throw new Error(`falta la migración «${suffix}» en el journal`)
  const entries = journal.entries.slice(0, position)
  const dir = mkdtempSync(join(tmpdir(), "odentia-acuerdo-"))
  mkdirSync(join(dir, "meta"))
  writeFileSync(join(dir, "meta", "_journal.json"), JSON.stringify({ ...journal, entries }))
  for (const entry of entries)
    cpSync(join(FOLDER, `${entry.tag}.sql`), join(dir, `${entry.tag}.sql`))
  return dir
}

beforeAll(async () => {
  container = await new GenericContainer(IMAGE)
    .withExposedPorts(5432)
    .withEnvironment({
      POSTGRES_DB: "dentalagent",
      POSTGRES_USER: "dentalagent",
      POSTGRES_PASSWORD: "dentalagent",
      POSTGRES_APP_PASSWORD: "dentalagent_app",
    })
    .withWaitStrategy(Wait.forLogMessage("database system is ready to accept connections", 2))
    .withCommand([
      "postgres",
      "-c",
      "shared_preload_libraries=pg_cron",
      "-c",
      "cron.database_name=dentalagent",
    ])
    .start()
  ownerDb = createOwnerDb(
    `postgres://dentalagent:dentalagent@${container.getHost()}:${container.getMappedPort(5432)}/dentalagent`,
  )
  before = migrationsBefore("_columnas_del_acuerdo")
  await migrate(ownerDb, { migrationsFolder: before })

  await ownerDb.execute(
    sql`insert into auth."user" (id, name, email) values ('equipo', 'Equipo', 'equipo@example.test')`,
  )
  await ownerDb.execute(
    sql`insert into admin.saas_account (id, app, external_ref) values ('tienda', 'gestoria', 'tienda')`,
  )
}, 180_000)

afterAll(async () => {
  try {
    await container?.stop()
  } finally {
    if (before) rmSync(before, { recursive: true, force: true })
  }
})

const types = [
  ["cuenta.abrir", "account.open"],
  ["soporte.entrar", "support.enter"],
  ["equipo.quitar", "team.remove"],
] as const
const statuses = [
  ["pendiente", "pending"],
  ["hecho", "done"],
  ["fallo", "failed"],
] as const

it("copia cada tipo y resultado y mantiene las dos versiones de la cola de acuerdo", async () => {
  const expected = []
  for (const [type, requestType] of types) {
    for (const [status, requestStatus] of statuses) {
      const [row] = await ownerDb.execute(sql`
        insert into admin.app_contract_request (app, account_id, type, status, payload, requested_by, done_at)
        values ('gestoria', 'tienda', ${type}, ${status}, '{"importe":1250}', 'equipo',
          case when ${status} = 'pendiente' then null else now() end) returning id
      `)
      expected.push({
        id: row!.id,
        type,
        status,
        request_type: requestType,
        request_status: requestStatus,
        payload: { importe: 1250 },
      })
    }
  }
  await migrate(ownerDb, { migrationsFolder: FOLDER })
  const rows = await ownerDb.execute(
    sql`select id, type, status, request_type, request_status, payload from admin.app_contract_request`,
  )
  expect(rows).toHaveLength(expected.length)
  expect(rows).toEqual(expect.arrayContaining(expected))

  for (const [type, requestType] of types) {
    for (const [status, requestStatus] of statuses) {
      const doneAt = status === "pendiente" ? null : new Date().toISOString()
      for (const legacy of [false, true]) {
        const names = legacy ? sql.raw("type, status") : sql.raw("request_type, request_status")
        const [row] = await ownerDb.execute(sql`
          insert into admin.app_contract_request (app, account_id, ${names}, payload, requested_by, done_at)
          values ('gestoria', 'tienda', ${legacy ? type : requestType}, ${legacy ? status : requestStatus}, '{}', 'equipo', ${doneAt})
          returning id, type, status, request_type, request_status
        `)
        expect(row).toMatchObject({
          type,
          status,
          request_type: requestType,
          request_status: requestStatus,
        })
        const [changed] = await ownerDb.execute(sql`
          update admin.app_contract_request set ${legacy ? sql.raw("request_status = 'failed'") : sql.raw("status = 'fallo'")}, done_at = now()
          where id = ${row!.id} returning status, request_status
        `)
        expect(changed).toEqual({ status: "fallo", request_status: "failed" })
      }
    }
  }
}, 180_000)
