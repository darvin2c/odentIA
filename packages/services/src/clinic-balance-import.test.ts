import { randomUUID } from "node:crypto"
import { type Db, withOrgContext } from "@odentia/db"
import { user, member } from "@odentia/db/schema/auth"
import { branch } from "@odentia/db/schema/org"
import { beforeAll, describe, expect, it } from "vitest"
import type { AdminActor } from "./admin-core.js"
import { runClinicBalanceImport } from "./clinic-balance-import.js"
import { clinicBalanceMapSchema, prepareClinicBalances, readAmount } from "./clinic-balance-plan.js"
import { applyClinicImportBatch } from "./clinic-import.js"
import { sql } from "drizzle-orm"
import { collectCharge, getAccountSummary, getPatientAccount, updateCharge } from "./payments.js"
import { createPaymentMethod } from "./payment-methods.js"
import { insertOrg, ownerDb, setupTestDb } from "./test-setup.js"

setupTestDb()

const ORG = randomUUID()
const OWNER = `owner-${ORG}`
const admin: AdminActor = { userId: `t-saldo-admin-${ORG}`, role: "admin" }

const sources = (lucia: string) => [
  {
    path: "saldos.xlsx",
    name: "saldos.xlsx",
    sha256: "b".repeat(64),
    table: [
      ["N° HC", "Debe", "A favor", "Desde"],
      ["1043", "1,250.50", "", "12/08/2026"],
      ["1044", lucia, "500", ""],
      ["", "100", "", ""],
    ],
  },
]
const map = (debt: number) =>
  clinicBalanceMapSchema.parse({
    kind: "saldos",
    countryCode: "PE",
    cutoff: "2026-11-01",
    files: [
      {
        path: "saldos.xlsx",
        columns: { patientKey: "N° HC", debt: "Debe", credit: "A favor", since: "Desde" },
        defaults: { branch: "Centro", currency: "PEN" },
        decimalSeparator: ".",
        dateFormat: "DD/MM/YYYY",
      },
    ],
    control: [{ currency: "PEN", debt, credit: 500 }],
  })

const inOrg = <T>(fn: (tx: Db) => Promise<T>) => withOrgContext(ownerDb, ORG, fn)
const load = (plan: Parameters<typeof runClinicBalanceImport>[3]) =>
  inOrg((tx) => runClinicBalanceImport(tx, ORG, admin, plan, { mode: "cargar" }))
let branchId = ""

beforeAll(async () => {
  await insertOrg(ownerDb, ORG, `saldos-${ORG}`)
  await ownerDb.insert(user).values([
    { id: OWNER, name: "Dueña", email: `${OWNER}@saldos.test`, emailVerified: true },
    { id: admin.userId, name: "Equipo", email: `${admin.userId}@odentia.test`, emailVerified: true },
  ])
  await ownerDb
    .insert(member)
    .values({ id: `m-${OWNER}`, userId: OWNER, organizationId: ORG, role: "owner", createdAt: new Date() })
  const [site] = await ownerDb
    .insert(branch)
    .values({ organizationId: ORG, name: "Centro", timezone: "America/Lima" })
    .returning({ id: branch.id })
  branchId = site!.id
  await inOrg((tx) =>
    applyClinicImportBatch(
      tx,
      ORG,
      admin,
      {
        version: 1,
        countryCode: "PE",
        sources: [{ name: "pacientes.xlsx", sha256: "b".repeat(64) }],
        people: ["1043", "1044"].map((key, at) => ({
          key,
          patient: true,
          demographics: {
            displayName: `Paciente ${key}`,
            givenNames: "Paciente",
            familyName: key,
            docType: "DNI" as const,
            docNumber: `4040404${at}`,
          },
        })),
        omitted: [],
      },
      0,
    ),
  )
})

describe("la carga de saldos del día de corte", () => {
  it("lee los importes como los escribe la clínica", () => {
    expect(readAmount("S/ 1,250.50", ".", "PEN")).toEqual({ cents: 125050 })
    expect(readAmount("1.250,50", ",", "PEN")).toEqual({ cents: 125050 })
    expect(readAmount("-200", ".", "PEN")).toEqual({ cents: -20000 })
    expect(readAmount("", ".", "PEN")).toEqual({ cents: null })
    expect(readAmount("1,25", ".", "PEN")).toMatchObject({ error: expect.any(String) })
    expect(readAmount(".50", ".", "PEN")).toMatchObject({ error: expect.any(String) })
    expect(readAmount("100-50", ".", "PEN")).toMatchObject({ error: expect.any(String) })
    expect(readAmount("(200)", ".", "PEN")).toEqual({ cents: -20000 })
    expect(readAmount("-S/ 200", ".", "PEN")).toEqual({ cents: -20000 })
  })

  it("enseña el descuadre, no repite y deja corregir lo ya cobrado en parte sin tocar el cobro", async () => {
    // 580 escrito como 850: no cuadra y no se carga.
    const wrong = prepareClinicBalances(map(1930.5), sources("850"))
    expect(wrong.square[0]).toMatchObject({ squares: false, omittedDebtCents: 10000 })
    await expect(load(wrong.plan)).rejects.toThrow("no cuadran")

    // Se carga lo que venía mal escrito en el origen, con un control que también lo dice así.
    const first = await load(prepareClinicBalances(map(2200.5), sources("850")).plan)
    expect(first.totals).toMatchObject({ nuevas: 3, errores: 0, fuera: 1 })
    expect(first.money).toEqual([{ currency: "PEN", debtCents: 210050, creditCents: 50000 }])
    const again = await load(prepareClinicBalances(map(2200.5), sources("850")).plan)
    expect(again.totals).toMatchObject({ nuevas: 0, cargadas: 3 })

    const patientId = (
      await inOrg((tx) =>
        tx.execute<{ id: string }>(
          sql`select patient_id as id from admin.clinic_import_row where organization_id = ${ORG} and source_key = '1044'`,
        ),
      )
    )[0]!.id
    const owed = await inOrg((tx) => getPatientAccount(tx, ORG, patientId))
    const charge = owed.charges.find((row) => row.description === "Saldo anterior")!
    const method = await inOrg((tx) => createPaymentMethod(tx, ORG, OWNER, { name: "Yape", typeCode: "68" }))
    await inOrg((tx) =>
      collectCharge(tx, ORG, OWNER, patientId, {
        branchId,
        currency: "PEN",
        chargeIds: [charge.id],
        requestId: randomUUID(),
        payments: [{ paymentMethodId: method.id, amountCents: 30000 }],
      }),
    )

    // Volver a cargar el archivo corregido ya no lo pisa: se decide en la cuenta.
    const fixed = await load(prepareClinicBalances(map(1930.5), sources("580")).plan)
    expect(fixed.totals).toMatchObject({ decide: 1, cargadas: 2, nuevas: 0 })
    await expect(
      inOrg((tx) => updateCharge(tx, ORG, OWNER, patientId, charge.id, { amountCents: 58000, reason: "Era 580, no 850" })),
    ).rejects.toThrow("ya cobrado")
    // Entraron 300 por Yape y se aplicaron los 500 que tenía a favor: lo cobrado de este saldo es 800.
    await inOrg((tx) =>
      updateCharge(tx, ORG, OWNER, patientId, charge.id, { amountCents: 82000, reason: "Era 820, no 850" }),
    )
    const after = await inOrg((tx) => getAccountSummary(tx, ORG, patientId))
    expect(after.byCurrency[0]).toMatchObject({ porCobrar: 2000, pagado: 30000, aFavor: 0 })
  })
})
