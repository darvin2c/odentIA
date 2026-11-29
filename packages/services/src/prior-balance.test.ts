import { randomUUID } from "node:crypto"
import { branch } from "@odentia/db/schema/org"
import { expect, it } from "vitest"
import { clinicalFixture } from "./clinical-test-fixture.js"
import { getDebts } from "./finance.js"
import { createPaymentMethod } from "./payment-methods.js"
import { getAccountSummary, refundCredit } from "./payments.js"
import { createPriorCredit, createPriorDebt } from "./prior-balance.js"
import { priorBalanceTotals } from "./report-finance.js"
import { paymentFlowSql } from "./report-value.js"
import { sql } from "drizzle-orm"
import { ownerDb, setupTestDb } from "./test-setup.js"

setupTestDb()

it("trae lo que debía con su antigüedad y lo que tenía a favor sin contarlo como cobrado", async () => {
  const f = await clinicalFixture()
  const [sede] = await ownerDb
    .insert(branch)
    .values({ organizationId: "org_a", name: `Sede saldo ${randomUUID()}` })
    .returning()
  const base = { branchId: sede!.id, currency: "PEN", since: "2026-08-12" }
  await f.run((tx) => createPriorDebt(tx, "org_a", f.actor, f.patient.id, { ...base, amountCents: 30000 }))
  await f.run((tx) => createPriorCredit(tx, "org_a", f.actor, f.patient.id, { ...base, amountCents: 50000 }))

  const summary = await f.run((tx) => getAccountSummary(tx, "org_a", f.patient.id))
  expect(summary.byCurrency).toEqual([
    { currency: "PEN", porCobrar: 30000, pagado: 0, aFavor: 50000, saldo: 0 },
  ])
  const [debt] = await f.run((tx) => getDebts(tx, "org_a", { patientIds: [f.patient.id] }))
  expect(debt?.oldestSince?.toISOString().slice(0, 10)).toBe("2026-08-12")
  expect(debt?.attendedTodayAt).toBeNull()

  const yape = await f.run((tx) =>
    createPaymentMethod(tx, "org_a", f.actor, { name: "Yape", typeCode: "68" }),
  )
  const collected = async () => {
    const [row] = await f.run((tx) =>
      tx.execute<{ total: string }>(sql`select coalesce(sum(cents), 0)::text as total from (${paymentFlowSql(
        "org_a",
        sql`now() - interval '1 day'`,
        sql`now() + interval '1 day'`,
        sede!.id,
      )}) x`),
    )
    return Number(row!.total)
  }
  expect(await collected()).toBe(0)
  // Devolverle lo que tenía a favor sale de la caja, pero no resta a lo cobrado del mes.
  await f.run((tx) =>
    refundCredit(tx, "org_a", f.actor, f.patient.id, {
      branchId: sede!.id,
      amountCents: 20000,
      reason: "Pidió su dinero",
      paymentMethodId: yape.id,
    }),
  )
  expect(await collected()).toBe(0)
  const after = await f.run((tx) => getAccountSummary(tx, "org_a", f.patient.id))
  expect(after.byCurrency[0]).toMatchObject({ aFavor: 30000, pagado: 0 })
  // Reportes lo dice aparte, y la cuenta lo marca como del sistema anterior.
  const span = { start: new Date(Date.now() - 86_400_000), end: new Date(Date.now() + 86_400_000) }
  expect(await f.run((tx) => priorBalanceTotals(tx, "org_a", span, sede!.id))).toEqual([
    { currency: "PEN", usedCents: 0, returnedCents: 20000 },
  ])
  const account = await f.run((tx) => getAccountSummary(tx, "org_a", f.patient.id))
  expect(account.historico[0]?.priorSince).toBe("2026-08-12")
  expect(account.pendiente[0]?.priorSince).toBe("2026-08-12")
})
