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
