/**
 * Resumen de Reportes: cada cifra es la misma regla que su pestaña, calculada
 * para varios tramos a la vez. Lo neto cobrado es el de Finanzas; la deuda
 * vencida es la del Administrador, contada como estaba en cada momento.
 */
import { randomUUID } from "node:crypto"
import { withOrgContext } from "@odentia/db"
import { patientCharge, patientPayment, patientPaymentApplication, patientPaymentRefund } from "@odentia/db/schema/clinical"
import { branch } from "@odentia/db/schema/org"
import { eq, sql } from "drizzle-orm"
import { expect, it } from "vitest"
import { addPlanItem } from "./plan.js"
import { createBudget, decideBudget, deliverBudget } from "./budgets.js"
import { clinicalFixture } from "./clinical-test-fixture.js"
import { collectedNetMany } from "./finance.js"
import { budgetAcceptanceMany, overdueDebtTotalsMany } from "./report-summary.js"
import { appDb, insertOrg, ownerDb, setupTestDb } from "./test-setup.js"
import { insertTestPatients } from "./test-patient.js"

setupTestDb()

async function clinic() {
  const orgId = randomUUID()
  await insertOrg(ownerDb, orgId, `resumen-${orgId}`)
  const [site] = await ownerDb.insert(branch).values({ organizationId: orgId, name: "Centro" }).returning()
  const [person] = await insertTestPatients(ownerDb, { organizationId: orgId, displayName: "Rosa", patientNumber: 1 })
  const run = <T>(fn: (tx: typeof appDb) => Promise<T>) => withOrgContext(appDb, orgId, fn)
  return { orgId, branchId: site!.id, patientId: person!.id, run }
}

const day = (iso: string): Date => new Date(iso)
const AUGUST = { start: day("2026-08-01T05:00:00Z"), end: day("2026-09-01T05:00:00Z") }
const SEPTEMBER = { start: day("2026-09-01T05:00:00Z"), end: day("2026-10-01T05:00:00Z") }

it("lo cobrado neto de varios tramos: la anulación y la devolución corrigen el tramo en que ocurren", async () => {
  const c = await clinic()
  const pay = async (paidAt: string, amountCents: number) => {
    const [row] = await ownerDb
      .insert(patientPayment)
      .values({ organizationId: c.orgId, patientId: c.patientId, branchId: c.branchId, amountCents, currency: "PEN", paidAt: day(paidAt), methodName: "Efectivo" })
      .returning()
    return row!
  }
  const august = await pay("2026-08-10T15:00:00Z", 30_000)
  await pay("2026-08-20T15:00:00Z", 10_000)
  const september = await pay("2026-09-12T15:00:00Z", 50_000)
  // En septiembre se anula un cobro de agosto: corrige septiembre, no agosto.
  await ownerDb.update(patientPayment).set({ voidedAt: day("2026-09-05T15:00:00Z"), voidReason: "Error de registro" }).where(eq(patientPayment.id, august.id))
  // Y se devuelve parte de un cobro de septiembre.
  await ownerDb.insert(patientPaymentRefund).values({ organizationId: c.orgId, patientId: c.patientId, paymentId: september.id, amountCents: 5_000, refundedAt: day("2026-09-20T15:00:00Z"), reason: "Devolución" })

  const [sep, aug] = await c.run((tx) => collectedNetMany(tx, c.orgId, [SEPTEMBER, AUGUST]))
  // 50 000 − 5 000 de devolución − 30 000 del cobro de agosto anulado.
  expect(sep).toEqual([{ currency: "PEN", cents: 15_000, taxCents: 0 }])
  // Agosto queda como se cerró: el cobro anulado después sigue contando ahí.
  expect(aug).toEqual([{ currency: "PEN", cents: 40_000, taxCents: 0 }])
})

it("te deben hace más de 30 días: lo que se debía en cada momento, descontado lo que tenía a favor", async () => {
  const c = await clinic()
  const charge = async (createdAt: string, amountCents: number) => {
    const [row] = await ownerDb
      .insert(patientCharge)
      .values({ organizationId: c.orgId, patientId: c.patientId, branchId: c.branchId, description: "Tratamiento", amountCents, currency: "PEN", createdAt: day(createdAt) })
      .returning()
    return row!
  }
  const first = await charge("2026-08-01T15:00:00Z", 50_000)
  await charge("2026-09-25T15:00:00Z", 10_000)
  // Pagó parte el 20 de agosto y dejó 5 000 a favor el 10 de septiembre, sin aplicar.
  const [partial] = await ownerDb
    .insert(patientPayment)
    .values({ organizationId: c.orgId, patientId: c.patientId, branchId: c.branchId, amountCents: 20_000, currency: "PEN", paidAt: day("2026-08-20T15:00:00Z"), methodName: "Efectivo" })
    .returning()
  await ownerDb.insert(patientPaymentApplication).values({ organizationId: c.orgId, patientId: c.patientId, paymentId: partial!.id, chargeId: first.id, amountCents: 20_000, createdAt: day("2026-08-20T15:00:00Z") })
  await ownerDb
    .insert(patientPayment)
    .values({ organizationId: c.orgId, patientId: c.patientId, branchId: c.branchId, amountCents: 5_000, currency: "PEN", paidAt: day("2026-09-10T15:00:00Z"), methodName: "Efectivo" })

  const [midAugust, endSeptember] = await c.run((tx) =>
    overdueDebtTotalsMany(
      tx,
      c.orgId,
      undefined,
      [day("2026-08-15T15:00:00Z"), SEPTEMBER.end],
      "PEN",
    ),
  )
  // A mediados de agosto la deuda tenía dos semanas: todavía no está vencida.
  expect(midAugust).toEqual({ cents: 0, people: 0 })
  // Al cerrar septiembre: 30 000 del primero + 10 000 del segundo − 5 000 a favor.
  expect(endSeptember).toEqual({ cents: 35_000, people: 1 })
  // Otra sede no tiene sus conceptos.
  const [elsewhere] = await ownerDb
    .insert(branch)
    .values({ organizationId: c.orgId, name: "Norte" })
    .returning()
  const [other] = await c.run((tx) =>
    overdueDebtTotalsMany(tx, c.orgId, elsewhere!.id, [SEPTEMBER.end], "PEN"),
  )
  expect(other).toEqual({ cents: 0, people: 0 })
})

it("lo que tiene a favor descuenta lo ya usado y lo devuelto de cada pago", async () => {
  const c = await clinic()
  const pay = async (amountCents: number) => {
    const [row] = await ownerDb
      .insert(patientPayment)
      .values({ organizationId: c.orgId, patientId: c.patientId, branchId: c.branchId, amountCents, currency: "PEN", paidAt: day("2026-09-10T15:00:00Z"), methodName: "Efectivo" })
      .returning()
    return row!
  }
  const charge = async (createdAt: string, amountCents: number) => {
    const [row] = await ownerDb
      .insert(patientCharge)
      .values({ organizationId: c.orgId, patientId: c.patientId, branchId: c.branchId, description: "Tratamiento", amountCents, currency: "PEN", createdAt: day(createdAt) })
      .returning()
    return row!
  }
  const old = await charge("2026-08-01T15:00:00Z", 50_000)
  // Un pago usado en parte y devuelto en parte (quedan 3 000) y otro entero a favor (4 000).
  const used = await pay(10_000)
  await pay(4_000)
  await ownerDb.insert(patientPaymentApplication).values({ organizationId: c.orgId, patientId: c.patientId, paymentId: used.id, chargeId: old.id, amountCents: 5_000, createdAt: day("2026-09-10T15:00:00Z") })
  await ownerDb.insert(patientPaymentRefund).values({ organizationId: c.orgId, patientId: c.patientId, paymentId: used.id, amountCents: 2_000, refundedAt: day("2026-09-15T15:00:00Z"), reason: "Devolución" })

  const [endSeptember] = await c.run((tx) => overdueDebtTotalsMany(tx, c.orgId, undefined, [SEPTEMBER.end], "PEN"))
  // 45 000 sin pagar del concepto, menos 3 000 y 4 000 a favor.
  expect(endSeptember).toEqual({ cents: 38_000, people: 1 })
})

it("con miles de pagos, la deuda de los 14 cortes del Resumen sale en segundos", async () => {
  const c = await clinic()
  // 200 personas que deben y tienen 12 pagos cada una: cruzar los pagos entre sí, en vez de
  // sumarlos por persona, tarda más de un minuto con esto (Reportes en producción, 29 nov 2026).
  await insertTestPatients(
    ownerDb,
    Array.from({ length: 200 }, (_, index) => ({ organizationId: c.orgId, displayName: `Persona ${index}`, patientNumber: index + 2 })),
  )
  await ownerDb.execute(sql`
    insert into patient_charge (organization_id, patient_id, branch_id, description, amount_cents, currency, created_at)
    select ${c.orgId}, id, ${c.branchId}, 'Tratamiento', 100000, 'PEN', '2025-01-10T15:00:00Z' from patient where organization_id = ${c.orgId}`)
  await ownerDb.execute(sql`
    insert into patient_payment (organization_id, patient_id, branch_id, amount_cents, currency, paid_at, method_name)
    select ${c.orgId}, p.id, ${c.branchId}, 1000, 'PEN', '2025-02-10T15:00:00Z', 'Efectivo'
    from patient p cross join generate_series(1, 12) where p.organization_id = ${c.orgId}`)
  // Cada pago ya está usado en su concepto, menos uno por persona, que queda a favor.
  await ownerDb.execute(sql`
    insert into patient_payment_application (organization_id, patient_id, payment_id, charge_id, amount_cents, created_at)
    select p.organization_id, p.patient_id, p.id, ch.id, p.amount_cents, p.paid_at
    from (select *, row_number() over (partition by patient_id order by id) as n from patient_payment where organization_id = ${c.orgId}) p
    join patient_charge ch on ch.organization_id = p.organization_id and ch.patient_id = p.patient_id
    where p.n > 1`)

  const moments = Array.from({ length: 14 }, () => SEPTEMBER.end)
  const totals = await c.run(async (tx) => {
    await tx.execute(sql`set local statement_timeout = '15s'`)
    return overdueDebtTotalsMany(tx, c.orgId, undefined, moments, "PEN")
  })
  // Las 200 y Rosa: cada una debe 100 000, menos 11 000 aplicados y 1 000 a favor.
  expect(totals[13]).toEqual({ cents: 201 * 88_000, people: 201 })
}, 60_000)

it("aceptación: un presupuesto aceptado en parte es uno aceptado, aunque deje líneas para después", async () => {
  const f = await clinicalFixture()
  const items = [
    await f.run((tx) => addPlanItem(tx, ...f.args, { serviceId: f.service.id, planId: f.plan.id, sourceEncounterId: f.encounter.id })),
    await f.run((tx) => addPlanItem(tx, ...f.args, { serviceId: f.service.id, planId: f.plan.id, sourceEncounterId: f.encounter.id })),
  ]
  const budget = await f.run((tx) => createBudget(tx, ...f.args, { planId: f.plan.id, itemIds: items.map((item) => item.id) }))
  await f.run((tx) => deliverBudget(tx, ...f.args, budget.id))
  await f.run((tx) =>
    decideBudget(tx, ...f.args, budget.id, {
      decisions: [
        { planItemId: items[0]!.id, decision: "aceptado" },
        { planItemId: items[1]!.id, decision: "pospuesto" },
      ],
    }),
  )
  const presentedAt = await ownerDb.execute<{ presented_at: string }>(sql`select presented_at from treatment_budget where id = ${budget.id}`)
  const at = new Date(presentedAt[0]!.presented_at)
  const span = { start: new Date(at.getTime() - 60_000), end: new Date(at.getTime() + 60_000) }
  const [acceptance] = await f.run((tx) => budgetAcceptanceMany(tx, "org_a", [span]))
  expect(acceptance).toEqual({ presented: 1, accepted: 1 })
})
