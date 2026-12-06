import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import { expect, it } from "vitest"
import { OWNER_POOLS_TOTAL } from "./db-pools.js"

it("las conexiones del rol dueño caben en su CONNECTION LIMIT con holgura", () => {
  const script = readFileSync(
    fileURLToPath(new URL("../../../infra/create-database.sh", import.meta.url)),
    "utf8",
  )
  const limit = Number(/ALTER ROLE gestoria NOSUPERUSER[^;]*CONNECTION LIMIT (\d+)/.exec(script)?.[1])
  expect(limit).toBeGreaterThan(0)
  // Dos conexiones libres: migraciones del despliegue (conviven con el servidor viejo) y soporte.
  expect(OWNER_POOLS_TOTAL).toBeLessThanOrEqual(limit - 2)
})

it("ningún trabajo del servidor toma su candado de las conexiones con las que trabaja", () => {
  // El candado retiene su conexión mientras el trabajo corre, y el trabajo pide otra de `ownerDb`.
  // Con tres candados a la vez en `ownerDb` (3 conexiones) nadie avanzaba y toda consulta con
  // sesión quedaba esperando. Los candados salen de `workerLocks` o `chatLocks`.
  const server = readFileSync(fileURLToPath(new URL("./index.ts", import.meta.url)), "utf8")
  expect(server).not.toMatch(/withSessionLock\(\s*(ownerDb|appDb)\b/)
  expect(server).toMatch(/reviewAccountCopies\(ownerDb, account, new Date\(\), workerLocks\)/)
})
