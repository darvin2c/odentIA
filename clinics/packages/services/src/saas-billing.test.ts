/**
 * Facturación SaaS: integridad de pagos, periodos, restricciones y comisiones.
 *
 * - El comprobante queda pendiente y la prórroga es acotada (una vez).
 * - El pago parcial no salda el cargo.
 * - El reverso tras liquidar deja un ajuste trazable sin mutar la liquidación.
 * - La demo está exenta de restricción y de comisiones.
 * - En pausa comercial no se opera ni se envía, pero billing/soporte/lectura pasan.
 * - La prueba dura 14 días y la gracia 7 antes de restringir.
 * - Rechazar un comprobante pendiente lo cierra con su motivo y libera el cargo.
 */
import { randomUUID } from "node:crypto"
import { withOrgContext, type Db } from "@clinics/db"
import { invitation, member, user } from "@clinics/db/schema/auth"
import { branch } from "@clinics/db/schema/org"
import { auditEvent } from "@clinics/db/schema/org"
import {
  saasCharge,
  saasCommissionSettlement,
  saasNotice,
  saasPayment,
  saasSellerCommission,
  saasSubscription,
} from "@clinics/db/schema/saas-billing"
import { and, eq } from "drizzle-orm"
import { expect, it } from "vitest"
import {
  assertSaasAllowed,
  activateSaasSubscription,
  assignSaasSeller,
  chooseSaasPlan,
  confirmSaasPayment,
  createSaasCharge,
  createSaasPlan,
  decideSaasAccess,
  ensurePeriodCharge,
  getOrganizationBillingSummary,
  type SaasPaymentRow,
  listClinicPlans,
  listPendingSaasCommissions,
  listSaasPayments,
  pauseSaasSubscription,
  registerManualSaasPayment,
  rejectSaasReceipt,
  reverseSaasPayment,
  settleSaasCommissions,
  startSaasTrial,
  submitSaasReceipt,
  tickSaasBilling,
  upsertSaasPaymentMethod,
  upsertSaasSeller,
  updateSaasPlan,
  voidSaasSettlement,
} from "./saas-billing.js"
import type { Storage } from "./storage.js"
import { appDb, insertOrg, ownerDb, setupTestDb } from "./test-setup.js"

setupTestDb()

const storageStub: Storage = {
  putAvatar: async () => {
    throw new Error("no usado")
  },
  deleteByUrl: async () => {},
  putAttachment: async ({ orgId, conversationId, bytes, contentType }) => ({
    objectKey: `${orgId}/${conversationId}/comprobante.png`,
    mimeType: contentType,
    filename: "comprobante.png",
    size: bytes.byteLength,
  }),
  attachmentUrl: async (key) => `https://firmada.example.com/${key}`,
  deleteAttachment: async () => {},
  putPatientDocument: async () => {
    throw new Error("no usado")
  },
  putPatientAvatar: async () => {
    throw new Error("no usado")
  },
}

interface BillingFixture {
  orgId: string
  admin: string
  run: <T>(fn: (tx: Db) => Promise<T>) => Promise<T>
}

async function billingFixture(orgId: string): Promise<BillingFixture> {
  await insertOrg(ownerDb, orgId, orgId)
  const admin = randomUUID()
  await ownerDb.insert(user).values({ id: admin, name: "Admin SaaS", email: `${admin}@example.test` })
  await ownerDb.insert(member).values({
    id: randomUUID(),
    organizationId: orgId,
    userId: admin,
    role: "owner",
    createdAt: new Date(),
  })
  await createSaasPlan(ownerDb, admin, {
    code: `base-${orgId}`,
    name: "Base",
    currency: "PEN",
    priceCents: 10000,
  })
  await upsertSaasPaymentMethod(ownerDb, admin, { code: "transferencia", name: "Transferencia" })
  return {
    orgId,
    admin,
    run: <T>(fn: (tx: Db) => Promise<T>) => withOrgContext(appDb, orgId, fn),
  }
}

/** PNG 1x1 real: la verificación por bytes (sharp) lo acepta. */
const REAL_PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==",
  "base64",
)
function receipt(amountCents: number, key: string) {
  return {
    methodCode: "transferencia",
    amountCents,
    receipt: {
      bytes: new Uint8Array(REAL_PNG),
      contentType: "image/png",
      filename: "comprobante.png",
    },
    idempotencyKey: key,
  }
}

async function trialWithCharge(f: BillingFixture, priceCents = 10000) {
  const now = new Date("2026-01-05T12:00:00Z")
  await startSaasTrial(ownerDb, f.orgId, { planCode: `base-${f.orgId}` }, now)
  const charge = await createSaasCharge(ownerDb, f.orgId, f.admin, {
    planCode: `base-${f.orgId}`,
    periodStart: new Date("2026-01-01T00:00:00Z"),
    periodEnd: new Date("2026-02-01T00:00:00Z"),
  })
  void priceCents
  return { charge, now }
}

/** El cargo venció y corre la gracia: solo ahí un comprobante completo da la prórroga. */
async function inGrace(orgId: string, graceEndsAt = new Date("2026-01-07T12:00:00Z")) {
  await ownerDb
    .update(saasSubscription)
    .set({ status: "gracia", trialEndsAt: null, graceEndsAt })
    .where(eq(saasSubscription.organizationId, orgId))
}

it("el comprobante queda pendiente y la prórroga es acotada a una vez", async () => {
  const f = await billingFixture("bil-01")
  const { charge, now } = await trialWithCharge(f)
  await inGrace(f.orgId)
  const first: SaasPaymentRow = await f.run((tx) =>
    submitSaasReceipt(tx, { storage: storageStub }, f.orgId, f.admin, { chargeId: charge.id, ...receipt(10000, randomUUID()) }, now),
  )
  expect(first.status).toBe("pendiente")
  expect(first.hasReceipt).toBe(true)
  const summary = await f.run((tx) => getOrganizationBillingSummary(tx, f.orgId))
  expect(summary.proofExtensionUntil).not.toBeNull()
  // Otro comprobante no renueva el plazo ni permite duplicar lo pendiente.
  await expect(f.run((tx) =>
    submitSaasReceipt(tx, { storage: storageStub }, f.orgId, f.admin, { chargeId: charge.id, ...receipt(1000, randomUUID()) }, now),
  )).rejects.toMatchObject({ code: "SAAS_RECEIPT_PENDING" })
  const again = await f.run((tx) => getOrganizationBillingSummary(tx, f.orgId))
  expect(again.proofExtensionUntil?.toISOString()).toBe(summary.proofExtensionUntil?.toISOString())
})

it("el pago parcial no salda el cargo", async () => {
  const f = await billingFixture("bil-02")
  const { charge } = await trialWithCharge(f)
  const payment = await f.run((tx) =>
    submitSaasReceipt(tx, { storage: storageStub }, f.orgId, f.admin, { chargeId: charge.id, ...receipt(4000, randomUUID()) }),
  )
  const confirmed = await confirmSaasPayment(ownerDb, f.orgId, f.admin, payment.id)
  expect(confirmed.payment.status).toBe("confirmado")
  expect(confirmed.charge?.status).toBe("parcial")
  expect(confirmed.charge?.paidCents).toBe(4000)
})

it("el reverso tras liquidar deja un ajuste sin mutar la liquidación", async () => {
  const f = await billingFixture("bil-03")
  const seller = await upsertSaasSeller(ownerDb, f.admin, { displayName: "Vendedor", rateBps: 1000 })
  await startSaasTrial(ownerDb, f.orgId, { planCode: `base-${f.orgId}` })
  await assignSaasSeller(ownerDb, f.orgId, f.admin, seller.id)
  await legacySale(f.orgId)
  const { charge } = await trialWithCharge(f)
  const payment = await f.run((tx) =>
    submitSaasReceipt(tx, { storage: storageStub }, f.orgId, f.admin, { chargeId: charge.id, ...receipt(10000, randomUUID()) }),
  )
  await confirmSaasPayment(ownerDb, f.orgId, f.admin, payment.id)
  const settled = await settleSaasCommissions(ownerDb, f.admin, {
    sellerId: seller.id,
    year: new Date().getUTCFullYear(),
    month: new Date().getUTCMonth() + 1,
    currency: "PEN",
  })
  expect(settled.settlement.totalCents).toBe(1000)
  const reversed = await reverseSaasPayment(ownerDb, f.orgId, f.admin, payment.id, "Cobro duplicado")
  expect(reversed.payment.status).toBe("reversado")
  expect(reversed.adjustmentId).not.toBeNull()
  const [same] = await ownerDb
    .select()
    .from(saasCommissionSettlement)
    .where(eq(saasCommissionSettlement.id, settled.settlement.id))
  expect(same?.totalCents).toBe(1000)
  const pending = await listPendingSaasCommissions(ownerDb, seller.id)
  expect(pending).toHaveLength(0)
})

it("la demo está exenta de restricción y no genera comisión", async () => {
  const f = await billingFixture("bil-04")
  const now = new Date("2026-01-05T12:00:00Z")
  await startSaasTrial(ownerDb, f.orgId, { planCode: `base-${f.orgId}`, isDemo: true }, now)
  const demoSummary = await f.run((tx) => getOrganizationBillingSummary(tx, f.orgId))
  expect(demoSummary.status).toBe("prueba")
  expect(demoSummary.restricted).toBe(false)
  const decision = await f.run((tx) => decideSaasAccess(tx, f.orgId, "enviar"))
  expect(decision.allowed).toBe(true)
  const charge = await createSaasCharge(ownerDb, f.orgId, f.admin, {
    planCode: `base-${f.orgId}`,
    periodStart: new Date("2026-01-01T00:00:00Z"),
    periodEnd: new Date("2026-02-01T00:00:00Z"),
  })
  const payment = await f.run((tx) =>
    submitSaasReceipt(tx, { storage: storageStub }, f.orgId, f.admin, { chargeId: charge.id, ...receipt(10000, randomUUID()) }),
  )
  const confirmed = await confirmSaasPayment(ownerDb, f.orgId, f.admin, payment.id)
  expect(confirmed.commissionId).toBeNull()
})

it("en pausa no se opera ni se envía, pero billing, soporte y lectura pasan", async () => {
  const f = await billingFixture("bil-05")
  await startSaasTrial(ownerDb, f.orgId, { planCode: `base-${f.orgId}` })
  await pauseSaasSubscription(ownerDb, f.orgId, f.admin, "Pausa solicitada por la clínica")
  await expect(f.run((tx) => assertSaasAllowed(tx, f.orgId, "operar"))).rejects.toMatchObject({
    code: "SAAS_RESTRICTED",
  })
  await expect(f.run((tx) => assertSaasAllowed(tx, f.orgId, "enviar"))).rejects.toMatchObject({
    code: "SAAS_RESTRICTED",
  })
  for (const operation of ["leer", "facturacion", "soporte"] as const) {
    const decision = await f.run((tx) => decideSaasAccess(tx, f.orgId, operation))
    expect(decision.allowed).toBe(true)
  }
})

it("la prueba dura 30 días (ADR 0031); con plan pasa a activa y un cargo vencido abre 7 días de gracia", async () => {
  const f = await billingFixture("bil-06")
  const start = new Date("2026-01-05T12:00:00Z")
  const sub = await startSaasTrial(ownerDb, f.orgId, { planCode: `base-${f.orgId}` }, start)
  await ownerDb
    .update(saasSubscription)
    .set({ trialStartedAt: start, trialEndsAt: new Date("2026-01-19T12:00:00Z") })
    .where(eq(saasSubscription.organizationId, f.orgId))
  const trialDays = (sub.trialEndsAt!.getTime() - sub.trialStartedAt!.getTime()) / 86400000
  expect(trialDays).toBe(30)
  await createSaasCharge(ownerDb, f.orgId, f.admin, {
    planCode: `base-${f.orgId}`,
    periodStart: new Date("2026-01-05T00:00:00Z"),
    periodEnd: new Date("2026-02-05T00:00:00Z"),
  })
  const afterTrial = await tickSaasBilling(ownerDb, new Date("2026-01-20T12:00:00Z"))
  expect(afterTrial.summary.trialsEnded).toBeGreaterThanOrEqual(1)
  expect((await f.run((tx) => getOrganizationBillingSummary(tx, f.orgId))).status).toBe("activa")
  // El cargo venció el 5 de febrero sin pago: gracia hasta el 17.
  await tickSaasBilling(ownerDb, new Date("2026-02-10T12:00:00Z"))
  expect((await f.run((tx) => getOrganizationBillingSummary(tx, f.orgId))).status).toBe("gracia")
  const afterGrace = await tickSaasBilling(ownerDb, new Date("2026-02-18T12:00:00Z"))
  expect(afterGrace.summary.restricted).toBeGreaterThanOrEqual(1)
  const summary = await f.run((tx) => getOrganizationBillingSummary(tx, f.orgId))
  expect(summary.status).toBe("restringida")
  expect(summary.restrictReason).toBe("gracia_vencida")
})

it("confirmar el pago no reanuda una pausa manual", async () => {
  const f = await billingFixture("bil-07")
  await startSaasTrial(ownerDb, f.orgId, { planCode: `base-${f.orgId}` })
  await pauseSaasSubscription(ownerDb, f.orgId, f.admin, "Pausa solicitada por la clínica")
  const charge = await createSaasCharge(ownerDb, f.orgId, f.admin, {
    planCode: `base-${f.orgId}`,
    periodStart: new Date("2026-01-01T00:00:00Z"),
    periodEnd: new Date("2026-02-01T00:00:00Z"),
  })
  const payment = await f.run((tx) =>
    submitSaasReceipt(tx, { storage: storageStub }, f.orgId, f.admin, { chargeId: charge.id, ...receipt(10000, randomUUID()) }),
  )
  await confirmSaasPayment(ownerDb, f.orgId, f.admin, payment.id)
  const summary = await f.run((tx) => getOrganizationBillingSummary(tx, f.orgId))
  expect(summary.status).toBe("pausada")
  expect(summary.pauseReason).toBe("Pausa solicitada por la clínica")
})

it("elegir plan no reescribe el cargo histórico", async () => {
  const f = await billingFixture("bil-08")
  await startSaasTrial(ownerDb, f.orgId, { planCode: `base-${f.orgId}` })
  const charge = await createSaasCharge(ownerDb, f.orgId, f.admin, {
    planCode: `base-${f.orgId}`,
    periodStart: new Date("2026-01-01T00:00:00Z"),
    periodEnd: new Date("2026-02-01T00:00:00Z"),
  })
  // La clínica elige el plan de lista (el por defecto): es el único que se le ofrece.
  const plus = await createSaasPlan(ownerDb, f.admin, {
    code: `plus-${f.orgId}`,
    name: "Plus",
    currency: "PEN",
    priceCents: 20000,
    isDefault: true,
  })
  await f.run((tx) => chooseSaasPlan(tx, f.orgId, f.admin, `plus-${f.orgId}`))
  const summary = await f.run((tx) => getOrganizationBillingSummary(tx, f.orgId))
  expect(summary.plan?.code).toBe(`plus-${f.orgId}`)
  expect(charge.planCode).toBe(`base-${f.orgId}`)
  expect(charge.amountCents).toBe(10000)
  // El plan por defecto es uno para toda la base: se deja como estaba.
  await updateSaasPlan(ownerDb, f.admin, plus.id, { isDefault: false })
})
it("el plan no limita personas ni sedes (ADR 0031)", async () => {
  const f = await billingFixture("bil-09")
  await startSaasTrial(ownerDb, f.orgId, { planCode: `base-${f.orgId}` })
  // Antes un disparador contaba el cupo del plan: ahora invitar y abrir sedes pasa siempre.
  await ownerDb.insert(invitation).values(
    ["uno", "dos", "tres", "cuatro", "cinco", "seis"].map((name) => ({
      id: randomUUID(),
      organizationId: f.orgId,
      email: `${name}@example.test`,
      role: "member",
      status: "pending",
      expiresAt: new Date("2026-06-01T00:00:00Z"),
      inviterId: f.admin,
      createdAt: new Date(),
    })),
  )
  await ownerDb.insert(branch).values([
    { organizationId: f.orgId, name: "Sede Norte" },
    { organizationId: f.orgId, name: "Sede Sur" },
  ])
  const rows = await ownerDb.select({ id: branch.id }).from(branch).where(eq(branch.organizationId, f.orgId))
  expect(rows.length).toBeGreaterThanOrEqual(2)
})
it("el comprobante disfrazado (SVG/HTML) se rechaza por bytes", async () => {
  const f = await billingFixture("bil-10")
  await startSaasTrial(ownerDb, f.orgId, { planCode: `base-${f.orgId}` })
  const charge = await createSaasCharge(ownerDb, f.orgId, f.admin, {
    planCode: `base-${f.orgId}`,
    periodStart: new Date("2026-01-01T00:00:00Z"),
    periodEnd: new Date("2026-02-01T00:00:00Z"),
  })
  const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"></svg>')
  await f.run((tx) =>
    expect(
      submitSaasReceipt(tx, { storage: storageStub }, f.orgId, f.admin, {
        chargeId: charge.id,
        methodCode: "transferencia",
        amountCents: 10000,
        receipt: { bytes: svg, contentType: "image/png", filename: "falso.png" },
        idempotencyKey: randomUUID(),
      }),
    ).rejects.toMatchObject({ code: "VALIDATION" }),
  )
})
it("el cargo del mes es idempotente y el precio nuevo rige el próximo", async () => {
  const f = await billingFixture("bil-11")
  const created = await createSaasPlan(ownerDb, f.admin, {
    code: `mes-${f.orgId}`,
    name: "Mensual",
    currency: "PEN",
    priceCents: 10000,
  })
  await activateSaasSubscription(ownerDb, f.orgId, f.admin, `mes-${f.orgId}`)
  const may1 = await f.run((tx) => ensurePeriodCharge(tx, f.orgId, null, "2026-05"))
  const may2 = await f.run((tx) => ensurePeriodCharge(tx, f.orgId, null, "2026-05"))
  expect(may1?.id).toBe(may2?.id)
  await updateSaasPlan(ownerDb, f.admin, created.id, { priceCents: 20000 })
  const june = await f.run((tx) => ensurePeriodCharge(tx, f.orgId, null, "2026-06"))
  expect(june?.amountCents).toBe(20000)
  expect(may1?.amountCents).toBe(10000)
})

it("dos comprobantes a la vez: uno pasa y el otro espera", async () => {
  const f = await billingFixture("bil-12")
  await startSaasTrial(ownerDb, f.orgId, { planCode: `base-${f.orgId}` })
  const charge = await createSaasCharge(ownerDb, f.orgId, f.admin, {
    planCode: `base-${f.orgId}`,
    periodStart: new Date("2026-07-01T00:00:00Z"),
    periodEnd: new Date("2026-08-01T00:00:00Z"),
  })
  const outcomes = await Promise.allSettled([
    f.run((tx) =>
      submitSaasReceipt(tx, { storage: storageStub }, f.orgId, f.admin, { chargeId: charge.id, ...receipt(10000, randomUUID()) }),
    ),
    f.run((tx) =>
      submitSaasReceipt(tx, { storage: storageStub }, f.orgId, f.admin, { chargeId: charge.id, ...receipt(10000, randomUUID()) }),
    ),
  ])
  const ok = outcomes.filter((outcome) => outcome.status === "fulfilled")
  const denied = outcomes.filter(
    (outcome) => outcome.status === "rejected" && (outcome.reason as { code?: string })?.code === "SAAS_RECEIPT_PENDING",
  )
  expect(ok).toHaveLength(1)
  expect(denied).toHaveLength(1)
})

it("confirmar de más supera el cargo y se rechaza", async () => {
  const f = await billingFixture("bil-13")
  await startSaasTrial(ownerDb, f.orgId, { planCode: `base-${f.orgId}` })
  const charge = await createSaasCharge(ownerDb, f.orgId, f.admin, {
    planCode: `base-${f.orgId}`,
    periodStart: new Date("2026-09-01T00:00:00Z"),
    periodEnd: new Date("2026-10-01T00:00:00Z"),
  })
  const first = await f.run((tx) =>
    submitSaasReceipt(tx, { storage: storageStub }, f.orgId, f.admin, { chargeId: charge.id, ...receipt(10000, randomUUID()) }),
  )
  await confirmSaasPayment(ownerDb, f.orgId, f.admin, first.id)
  // Legado/carrera: segundo pendiente por el total cuando ya no hay saldo.
  const [extra] = await ownerDb
    .insert(saasPayment)
    .values({
      organizationId: f.orgId,
      chargeId: charge.id,
      amountCents: 10000,
      currency: "PEN",
      methodCode: "transferencia",
      status: "pendiente",
      idempotencyKey: randomUUID(),
      createdBy: f.admin,
    })
    .returning()
  await expect(confirmSaasPayment(ownerDb, f.orgId, f.admin, extra.id)).rejects.toMatchObject({
    code: "SAAS_OVERPAYMENT",
  })
})

it("anular libera las fuentes y se reliquida igual", async () => {
  const f = await billingFixture("bil-14")
  const seller = await upsertSaasSeller(ownerDb, f.admin, { displayName: "Reliq", rateBps: 1000 })
  await startSaasTrial(ownerDb, f.orgId, { planCode: `base-${f.orgId}`, sellerId: seller.id })
  const charge = await createSaasCharge(ownerDb, f.orgId, f.admin, {
    planCode: `base-${f.orgId}`,
    periodStart: new Date("2026-11-01T00:00:00Z"),
    periodEnd: new Date("2026-12-01T00:00:00Z"),
  })
  const payment = await f.run((tx) =>
    submitSaasReceipt(tx, { storage: storageStub }, f.orgId, f.admin, { chargeId: charge.id, ...receipt(10000, randomUUID()) }),
  )
  await confirmSaasPayment(ownerDb, f.orgId, f.admin, payment.id)
  const settled = await settleSaasCommissions(ownerDb, f.admin, {
    sellerId: seller.id,
    year: new Date().getUTCFullYear(),
    month: new Date().getUTCMonth() + 1,
    currency: "PEN",
  })
  await voidSaasSettlement(ownerDb, f.admin, settled.settlement.id, "Mes errado")
  const again = await settleSaasCommissions(ownerDb, f.admin, {
    sellerId: seller.id,
    year: new Date().getUTCFullYear(),
    month: new Date().getUTCMonth() + 1,
    currency: "PEN",
  })
  expect(again.settlement.totalCents).toBe(settled.settlement.totalCents)
  expect(again.settlement.id).not.toBe(settled.settlement.id)
})

it("cambiar vendedor congela lo nuevo sin tocar lo liquidado", async () => {
  const f = await billingFixture("bil-15")
  const first = await upsertSaasSeller(ownerDb, f.admin, { displayName: "Primero", rateBps: 1000 })
  await startSaasTrial(ownerDb, f.orgId, { planCode: `base-${f.orgId}`, sellerId: first.id })
  await assignSaasSeller(ownerDb, f.orgId, f.admin, null)
  const second = await upsertSaasSeller(ownerDb, f.admin, { displayName: "Segundo", rateBps: 2000 })
  await assignSaasSeller(ownerDb, f.orgId, f.admin, second.id)
  await legacySale(f.orgId)
  const charge = await createSaasCharge(ownerDb, f.orgId, f.admin, {
    planCode: `base-${f.orgId}`,
    periodStart: new Date("2026-12-01T00:00:00Z"),
    periodEnd: new Date("2027-01-01T00:00:00Z"),
  })
  const payment = await f.run((tx) =>
    submitSaasReceipt(tx, { storage: storageStub }, f.orgId, f.admin, { chargeId: charge.id, ...receipt(10000, randomUUID()) }),
  )
  const confirmed = await confirmSaasPayment(ownerDb, f.orgId, f.admin, payment.id)
  expect(confirmed.commissionId).not.toBeNull()
  const pending = await listPendingSaasCommissions(ownerDb, second.id)
  expect(pending[pending.length - 1]?.rateBps).toBe(2000)
})

it("después de 12 meses no hay comisión", async () => {
  const f = await billingFixture("bil-16")
  const seller = await upsertSaasSeller(ownerDb, f.admin, { displayName: "Tardío", rateBps: 1000 })
  await startSaasTrial(ownerDb, f.orgId, { planCode: `base-${f.orgId}`, sellerId: seller.id })
  const past = new Date()
  past.setUTCMonth(past.getUTCMonth() - 13)
  await ownerDb
    .update(saasSubscription)
    .set({ trialStartedAt: past })
    .where(eq(saasSubscription.organizationId, f.orgId))
  // Solo lo vendido antes del plan de partners tiene meses de comisión.
  await legacySale(f.orgId)
  const charge = await createSaasCharge(ownerDb, f.orgId, f.admin, {
    planCode: `base-${f.orgId}`,
    periodStart: new Date("2027-02-01T00:00:00Z"),
    periodEnd: new Date("2027-03-01T00:00:00Z"),
  })
  const payment = await f.run((tx) =>
    submitSaasReceipt(tx, { storage: storageStub }, f.orgId, f.admin, { chargeId: charge.id, ...receipt(10000, randomUUID()) }),
  )
  const confirmed = await confirmSaasPayment(ownerDb, f.orgId, f.admin, payment.id)
  expect(confirmed.commissionId).toBeNull()
})

it("la clínica ve el plan de lista y el suyo, nada más (issue 104)", async () => {
  const f = await billingFixture("bil-17")
  const list = await createSaasPlan(ownerDb, f.admin, {
    code: `lista-${f.orgId}`,
    name: "Lista",
    currency: "USD",
    priceCents: 2900,
    isDefault: true,
  })
  await createSaasPlan(ownerDb, f.admin, { code: `otro-${f.orgId}`, name: "Otro", currency: "PEN", priceCents: 9900 })
  await startSaasTrial(ownerDb, f.orgId, { planCode: `base-${f.orgId}` })
  // Con un plan especial: el de lista primero y el suyo; «Otro», activo, no se ofrece.
  const withSpecial = await f.run((tx) => listClinicPlans(tx, f.orgId))
  expect(withSpecial.map((plan) => plan.code)).toEqual([`lista-${f.orgId}`, `base-${f.orgId}`])
  // Lo que no se ofrece tampoco se elige por la API.
  await expect(f.run((tx) => chooseSaasPlan(tx, f.orgId, f.admin, `otro-${f.orgId}`))).rejects.toMatchObject({
    code: "SAAS_PLAN_NOT_OFFERED",
  })
  await f.run((tx) => chooseSaasPlan(tx, f.orgId, f.admin, `lista-${f.orgId}`))
  const onList = await f.run((tx) => listClinicPlans(tx, f.orgId))
  expect(onList.map((plan) => plan.code)).toEqual([`lista-${f.orgId}`])
  // El plan por defecto es uno para toda la base: se deja como estaba.
  await updateSaasPlan(ownerDb, f.admin, list.id, { isDefault: false })
})

/** Lo que dice la base al rechazar una escritura: la causa de Postgres, no el envoltorio de drizzle. */
async function dbRefusal(write: Promise<unknown>): Promise<string> {
  const error = await write.then(
    () => null,
    (failure: unknown) => failure,
  )
  if (!error) return "la base aceptó la escritura"
  const cause = (error as { cause?: { message?: string } }).cause
  return cause?.message ?? String(error)
}

async function chargeOf(id: string) {
  const [row] = await ownerDb.select().from(saasCharge).where(eq(saasCharge.id, id))
  return row
}

/** Una venta de antes del plan de partners: cobra con su porcentaje y sus meses. */
async function legacySale(orgId: string) {
  await ownerDb.update(saasSubscription).set({ sellerPlan: null }).where(eq(saasSubscription.organizationId, orgId))
}

async function subscriptionOf(orgId: string) {
  const [row] = await ownerDb.select().from(saasSubscription).where(eq(saasSubscription.organizationId, orgId))
  return row
}

it("rechazar un pendiente lo cierra con su motivo, sin tocar el cargo, la comisión ni la prórroga", async () => {
  const f = await billingFixture("bil-18")
  const seller = await upsertSaasSeller(ownerDb, f.admin, { displayName: "Rechazo", rateBps: 1000 })
  await startSaasTrial(ownerDb, f.orgId, { planCode: `base-${f.orgId}`, sellerId: seller.id })
  const { charge, now } = await trialWithCharge(f)
  await inGrace(f.orgId)
  const payment = await f.run((tx) =>
    submitSaasReceipt(tx, { storage: storageStub }, f.orgId, f.admin, { chargeId: charge.id, ...receipt(10000, randomUUID()) }, now),
  )
  const before = await subscriptionOf(f.orgId)
  expect(before?.proofExtensionUntil).not.toBeNull()

  const at = new Date("2026-01-06T15:00:00Z")
  const { payment: rejected } = await rejectSaasReceipt(ownerDb, f.orgId, f.admin, payment.id, "  No se ve el número de operación  ", at)
  expect(rejected).toMatchObject({
    status: "rechazado",
    rejectReason: "No se ve el número de operación",
    rejectedByName: "Admin SaaS",
  })
  expect(rejected.rejectedAt?.toISOString()).toBe(at.toISOString())

  // No es dinero que entró: el cargo sigue sin pagar, sin comisión, y la prórroga dada se queda.
  expect(await chargeOf(charge.id)).toMatchObject({ paidCents: 0, status: "pendiente" })
  expect(await ownerDb.select().from(saasSellerCommission).where(eq(saasSellerCommission.paymentId, payment.id))).toHaveLength(0)
  const after = await subscriptionOf(f.orgId)
  expect(after?.proofExtensionUntil?.toISOString()).toBe(before?.proofExtensionUntil?.toISOString())
  expect(after?.proofExtensionCount).toBe(before?.proofExtensionCount)
  const [audited] = await ownerDb
    .select()
    .from(auditEvent)
    .where(and(eq(auditEvent.organizationId, f.orgId), eq(auditEvent.action, "saas.payment_rejected")))
  expect(audited?.metadata).toMatchObject({ reason: "No se ve el número de operación", chargeId: charge.id })

  // Rechazarlo otra vez con el mismo motivo (un reintento) devuelve lo mismo, con su fecha, y no audita otro.
  const again = await rejectSaasReceipt(ownerDb, f.orgId, f.admin, payment.id, "No se ve el número de operación", new Date("2026-01-07T10:00:00Z"))
  expect(again).toMatchObject({ repeated: true, payment: { status: "rechazado", rejectReason: "No se ve el número de operación" } })
  expect(again.payment.rejectedAt?.toISOString()).toBe(at.toISOString())
  // Con otro motivo, quien llega después se entera de que la clínica lee el primero.
  await expect(
    rejectSaasReceipt(ownerDb, f.orgId, f.admin, payment.id, "El monto no coincide", new Date("2026-01-07T10:00:00Z")),
  ).rejects.toMatchObject({
    code: "SAAS_PAYMENT_STATE",
    status: 409,
    message: "Ese comprobante ya lo rechazó Admin SaaS: «No se ve el número de operación»",
  })
  const rejections = await ownerDb
    .select()
    .from(auditEvent)
    .where(and(eq(auditEvent.organizationId, f.orgId), eq(auditEvent.action, "saas.payment_rejected")))
  expect(rejections).toHaveLength(1)

  // Un rechazado no se confirma ni se reversa: 409 con la frase que lee la administración.
  await expect(confirmSaasPayment(ownerDb, f.orgId, f.admin, payment.id)).rejects.toMatchObject({
    code: "SAAS_PAYMENT_STATE",
    status: 409,
    message: "Ese comprobante ya no está pendiente",
  })
  await expect(reverseSaasPayment(ownerDb, f.orgId, f.admin, payment.id, "No")).rejects.toMatchObject({ code: "SAAS_PAYMENT_STATE" })

  // Ni la base lo deja cambiar por fuera del servicio.
  expect(
    await dbRefusal(
      ownerDb.update(saasPayment).set({ status: "confirmado", confirmedAt: at, confirmedBy: f.admin }).where(eq(saasPayment.id, payment.id)),
    ),
  ).toMatch(/rechazado no cambia/)
  expect(await dbRefusal(ownerDb.update(saasPayment).set({ rejectReason: "Otro" }).where(eq(saasPayment.id, payment.id)))).toMatch(/rechazado no cambia/)

  // La administración lee quién lo rechazó; la clínica, solo el motivo.
  const [staffRow] = await listSaasPayments(ownerDb, f.orgId, 50, { staffNames: true })
  expect(staffRow).toMatchObject({ status: "rechazado", rejectedByName: "Admin SaaS", rejectReason: "No se ve el número de operación" })
  const [clinicRow] = await f.run((tx) => listSaasPayments(tx, f.orgId))
  expect(clinicRow).toMatchObject({ status: "rechazado", rejectedByName: null, rejectReason: "No se ve el número de operación" })
})

it("rechazar libera el cargo: la clínica registra otro comprobante y la administración registra el pago a mano", async () => {
  const f = await billingFixture("bil-19")
  const { charge, now } = await trialWithCharge(f)
  await inGrace(f.orgId)
  const first = await f.run((tx) =>
    submitSaasReceipt(tx, { storage: storageStub }, f.orgId, f.admin, { chargeId: charge.id, ...receipt(10000, randomUUID()) }, now),
  )
  const extension = (await subscriptionOf(f.orgId))?.proofExtensionUntil
  expect(extension).not.toBeNull()
  await rejectSaasReceipt(ownerDb, f.orgId, f.admin, first.id, "No corresponde a este cargo")

  // Antes se quedaba pendiente para siempre y bloqueaba otro comprobante del mismo cargo.
  const later = new Date("2026-01-07T12:00:00Z")
  const second = await f.run((tx) =>
    submitSaasReceipt(tx, { storage: storageStub }, f.orgId, f.admin, { chargeId: charge.id, ...receipt(10000, randomUUID()) }, later),
  )
  expect(second.status).toBe("pendiente")
  // La prórroga no se renueva con un comprobante nuevo (una vez por defecto).
  expect((await subscriptionOf(f.orgId))?.proofExtensionUntil?.toISOString()).toBe(extension?.toISOString())

  await rejectSaasReceipt(ownerDb, f.orgId, f.admin, second.id, "El importe no coincide")
  // Si el rechazo fue un error, se corrige registrando el pago en el cargo.
  const manual = await registerManualSaasPayment(ownerDb, { storage: storageStub }, f.orgId, f.admin, {
    chargeId: charge.id,
    ...receipt(10000, randomUUID()),
  })
  expect(manual.payment.status).toBe("confirmado")
  expect(manual.charge).toMatchObject({ status: "pagada", paidCents: 10000 })
  const statuses = (await listSaasPayments(ownerDb, f.orgId)).map((row) => row.status).sort()
  expect(statuses).toEqual(["confirmado", "rechazado", "rechazado"])
})

/**
 * La clínica de C6: su gracia termina el dom 15 nov a las 10:00 de Lima, con
 * un cargo vencido sin pagar. El sáb 14 sube un comprobante por todo el saldo,
 * que le da la prórroga hasta el mar 17 (3 días, una vez).
 */
const GRACE_ENDS = new Date("2026-11-15T15:00:00Z")
const SAT_14 = new Date("2026-11-14T15:00:00Z")
const EXTENSION_ENDS = new Date("2026-11-17T15:00:00Z")

async function graceWithExtension(f: BillingFixture) {
  await startSaasTrial(ownerDb, f.orgId, { planCode: `base-${f.orgId}` }, new Date("2026-09-01T12:00:00Z"))
  const charge = await createSaasCharge(ownerDb, f.orgId, f.admin, {
    planCode: `base-${f.orgId}`,
    periodStart: new Date("2026-10-01T00:00:00Z"),
    periodEnd: new Date("2026-11-01T00:00:00Z"),
    dueAt: new Date("2026-11-08T15:00:00Z"),
  })
  await ownerDb
    .update(saasSubscription)
    .set({ status: "gracia", trialEndsAt: null, graceEndsAt: GRACE_ENDS, activatedAt: new Date("2026-10-01T00:00:00Z") })
    .where(eq(saasSubscription.organizationId, f.orgId))
  const first = await f.run((tx) =>
    submitSaasReceipt(tx, { storage: storageStub }, f.orgId, f.admin, { chargeId: charge.id, ...receipt(10000, randomUUID()) }, SAT_14),
  )
  expect((await subscriptionOf(f.orgId))?.proofExtensionUntil?.toISOString()).toBe(EXTENSION_ENDS.toISOString())
  return { charge, first }
}

async function eveNotices(orgId: string) {
  return ownerDb
    .select({ dedupeKey: saasNotice.dedupeKey, emailTo: saasNotice.emailTo, metadata: saasNotice.metadata })
    .from(saasNotice)
    .where(and(eq(saasNotice.organizationId, orgId), eq(saasNotice.kind, "restriccion_manana")))
}

/** El texto del correo de la víspera que quedó guardado. */
const eveText = (notice: { metadata: string | null } | undefined) => (JSON.parse(notice?.metadata ?? "{}") as { text?: string }).text ?? ""

it("un comprobante rechazado no encadena prórrogas: el segundo pendiente ya no aplaza la solo lectura", async () => {
  const f = await billingFixture("bil-21")
  const { charge, first } = await graceWithExtension(f)
  // El lun 16 Ada rechaza el primero y ese mismo día la clínica sube otro.
  await rejectSaasReceipt(ownerDb, f.orgId, f.admin, first.id, "No se ve el número de operación", new Date("2026-11-16T14:00:00Z"))
  const second = await f.run((tx) =>
    submitSaasReceipt(tx, { storage: storageStub }, f.orgId, f.admin, { chargeId: charge.id, ...receipt(10000, randomUUID()) }, new Date("2026-11-16T15:00:00Z")),
  )
  // No da más días: la prórroga ya se usó.
  expect((await subscriptionOf(f.orgId))?.proofExtensionUntil?.toISOString()).toBe(EXTENSION_ENDS.toISOString())

  // La víspera sale aunque haya un comprobante en revisión que no dio prórroga, y no le pide
  // registrar otro (el cargo no lo aceptaría): dice que se está revisando, como la franja.
  await tickSaasBilling(ownerDb, new Date("2026-11-16T16:00:00Z"))
  const eve = await eveNotices(f.orgId)
  expect(eve).toMatchObject([{ dedupeKey: "restriccion-manana:2026-11-17" }])
  expect(eveText(eve[0])).toContain("está revisando el comprobante")
  expect(eveText(eve[0])).not.toContain("Registrar mi comprobante")
  expect((await subscriptionOf(f.orgId))?.status).toBe("gracia")

  // Al terminar la prórroga, el ciclo la deja en solo lectura: el segundo pendiente no la protege.
  await tickSaasBilling(ownerDb, new Date("2026-11-17T16:00:00Z"))
  expect(await subscriptionOf(f.orgId)).toMatchObject({ status: "restringida", restrictReason: "gracia_vencida" })

  // El mié 18 Ada rechaza el segundo: sigue en solo lectura y el cargo, sin pagar.
  await rejectSaasReceipt(ownerDb, f.orgId, f.admin, second.id, "Comprobante repetido", new Date("2026-11-18T14:00:00Z"))
  expect((await subscriptionOf(f.orgId))?.status).toBe("restringida")
  expect(await chargeOf(charge.id)).toMatchObject({ paidCents: 0 })
})

it("la víspera sale tras un rechazo cuando la gracia ya pasó y la prórroga vence mañana", async () => {
  const f = await billingFixture("bil-22")
  const { first } = await graceWithExtension(f)
  // El sáb 14, con la prórroga vigente, mañana no pasa a solo lectura: no hay víspera.
  await tickSaasBilling(ownerDb, new Date("2026-11-14T16:00:00Z"))
  expect(await eveNotices(f.orgId)).toHaveLength(0)
  await rejectSaasReceipt(ownerDb, f.orgId, f.admin, first.id, "No corresponde a este cargo", new Date("2026-11-16T14:00:00Z"))
  // El lun 16 la gracia ya pasó y la prórroga vence mañana: el último correo sale con ese día.
  await tickSaasBilling(ownerDb, new Date("2026-11-16T16:00:00Z"))
  const eve = await eveNotices(f.orgId)
  expect(eve).toHaveLength(1)
  expect(eve[0]?.dedupeKey).toBe("restriccion-manana:2026-11-17")
  expect(eve[0]?.emailTo).toContain("@example.test")
  // Sin nada en revisión, pide registrar el pago.
  expect(eveText(eve[0])).toContain("sigue sin pagar")
  expect((await subscriptionOf(f.orgId))?.status).toBe("gracia")
  // Plan y pagos lee el mismo día que el correo y la franja.
  const summary = await getOrganizationBillingSummary(ownerDb, f.orgId, new Date("2026-11-16T16:00:00Z"))
  expect(summary.readOnlyAt?.toISOString()).toBe(EXTENSION_ENDS.toISOString())
  // Una sola vez.
  await tickSaasBilling(ownerDb, new Date("2026-11-16T17:00:00Z"))
  expect(await eveNotices(f.orgId)).toHaveLength(1)
})

it("pagar a tiempo con comprobante no gasta la prórroga: el cargo que vence después la da, una vez", async () => {
  const f = await billingFixture("bil-23")
  await startSaasTrial(ownerDb, f.orgId, { planCode: `base-${f.orgId}` }, new Date("2026-09-01T12:00:00Z"))
  // Activa y sin tramos que cierre el ciclo: cada cargo se crea a mano.
  await ownerDb
    .update(saasSubscription)
    .set({ status: "activa", trialEndsAt: null, activatedAt: null })
    .where(eq(saasSubscription.organizationId, f.orgId))
  const charge = (dueAt: string, periodStart: string, periodEnd: string) =>
    createSaasCharge(ownerDb, f.orgId, f.admin, {
      planCode: `base-${f.orgId}`,
      periodStart: new Date(periodStart),
      periodEnd: new Date(periodEnd),
      dueAt: new Date(dueAt),
    })

  // Octubre: sube el comprobante completo antes del vencimiento, estando activa. No aplaza nada ni gasta la vez.
  const october = await charge("2026-11-08T15:00:00Z", "2026-10-01T00:00:00Z", "2026-11-01T00:00:00Z")
  const onTime = await f.run((tx) =>
    submitSaasReceipt(tx, { storage: storageStub }, f.orgId, f.admin, { chargeId: october.id, ...receipt(10000, randomUUID()) }, new Date("2026-11-05T15:00:00Z")),
  )
  expect(await subscriptionOf(f.orgId)).toMatchObject({ proofExtensionCount: 0, proofExtensionUntil: null })
  await confirmSaasPayment(ownerDb, f.orgId, f.admin, onTime.id, new Date("2026-11-06T15:00:00Z"))

  // Noviembre vence sin pagar y el ciclo abre la gracia: empieza con su prórroga por estrenar,
  // aunque quedara gastada de antes (como en una clínica que la gastó estando activa).
  const november = await charge("2026-12-08T15:00:00Z", "2026-11-01T00:00:00Z", "2026-12-01T00:00:00Z")
  await ownerDb.update(saasSubscription).set({ proofExtensionCount: 1 }).where(eq(saasSubscription.organizationId, f.orgId))
  await tickSaasBilling(ownerDb, new Date("2026-12-09T15:00:00Z"))
  const grace = await subscriptionOf(f.orgId)
  expect(grace).toMatchObject({ status: "gracia", proofExtensionCount: 0, proofExtensionUntil: null })

  // Un día antes del fin de la gracia sube el comprobante completo: la prórroga lo protege tres días.
  const lastDay = new Date(grace!.graceEndsAt!.getTime() - 86_400_000)
  await f.run((tx) =>
    submitSaasReceipt(tx, { storage: storageStub }, f.orgId, f.admin, { chargeId: november.id, ...receipt(10000, randomUUID()) }, lastDay),
  )
  const extended = new Date(lastDay.getTime() + 3 * 86_400_000)
  expect(await subscriptionOf(f.orgId)).toMatchObject({ proofExtensionCount: 1, proofExtensionUntil: extended })
  const summary = await getOrganizationBillingSummary(ownerDb, f.orgId, lastDay)
  expect(summary.readOnlyAt?.toISOString()).toBe(extended.toISOString())
})

it("solo se rechaza un comprobante pendiente", async () => {
  const f = await billingFixture("bil-20")
  const { charge } = await trialWithCharge(f)
  const payment = await f.run((tx) =>
    submitSaasReceipt(tx, { storage: storageStub }, f.orgId, f.admin, { chargeId: charge.id, ...receipt(10000, randomUUID()) }),
  )
  await expect(rejectSaasReceipt(ownerDb, f.orgId, f.admin, payment.id, " ")).rejects.toMatchObject({ code: "VALIDATION", fields: { reason: expect.any(String) } })
  await expect(rejectSaasReceipt(ownerDb, f.orgId, f.admin, payment.id, "x".repeat(501))).rejects.toMatchObject({ code: "VALIDATION" })
  await confirmSaasPayment(ownerDb, f.orgId, f.admin, payment.id)
  await expect(rejectSaasReceipt(ownerDb, f.orgId, f.admin, payment.id, "Tarde")).rejects.toMatchObject({
    code: "SAAS_PAYMENT_STATE",
    status: 409,
    message: "Ese comprobante ya no está pendiente",
  })
  // Lo confirmado se deshace con «Reversar», que sigue igual.
  const reversed = await reverseSaasPayment(ownerDb, f.orgId, f.admin, payment.id, "Cobro que no fue")
  expect(reversed.payment.status).toBe("reversado")
  await expect(rejectSaasReceipt(ownerDb, f.orgId, f.admin, payment.id, "Tarde")).rejects.toMatchObject({ code: "SAAS_PAYMENT_STATE" })
  await expect(rejectSaasReceipt(ownerDb, f.orgId, f.admin, randomUUID(), "No existe")).rejects.toMatchObject({ code: "NOT_FOUND" })
})
