/**
 * El saldo anterior (ADR 0104, el día de corte): lo que una persona debía o tenía a favor en el
 * sistema que la clínica dejó. Entra el neto por persona, moneda y sede, nunca su historial de
 * pagos, y nunca como algo hecho hoy aquí:
 * - lo que debe es un concepto «Saldo anterior», sin impuesto, con su «debe desde»;
 * - lo que tiene a favor es un pago marcado del sistema anterior, sin ticket ni caja, que no
 *   cuenta como cobrado; se aplica y se devuelve como lo demás.
 */
import type { Db } from "@clinics/db"
import { patient, patientCharge, patientPayment } from "@clinics/db/schema/clinical"
import { auditEvent } from "@clinics/db/schema/org"
import { and, eq } from "drizzle-orm"
import { invalidField, notFound, validation } from "./errors.js"
import { requireBranch } from "./finance.js"
import { getOrgLocale } from "./locale.js"

export const PRIOR_BALANCE_NAME = "Saldo anterior"

export interface PriorBalanceInput {
  branchId: string
  amountCents: number
  currency: string
  /** La fecha del sistema anterior (AAAA-MM-DD): desde cuándo lo debe o lo tiene a favor. */
  since: string
}

async function checkPriorBalance(tx: Db, orgId: string, patientId: string, input: PriorBalanceInput) {
  const [row] = await tx
    .select({ id: patient.id })
    .from(patient)
    .where(and(eq(patient.id, patientId), eq(patient.organizationId, orgId)))
    .for("update")
  if (!row) throw notFound("Paciente")
  await requireBranch(tx, orgId, input.branchId)
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0)
    throw invalidField("amountCents", "El importe del saldo anterior es mayor que cero")
  const locale = await getOrgLocale(tx, orgId)
  if (input.currency !== locale.currency && input.currency !== locale.secondCurrency)
    throw invalidField("currency", `La clínica no cobra en ${input.currency}`)
  const day = new Date(`${input.since}T12:00:00Z`)
  if (Number.isNaN(day.getTime()) || day.toISOString().slice(0, 10) !== input.since)
    throw invalidField("since", "La fecha como AAAA-MM-DD")
  if (day.getTime() > Date.now() + 86_400_000)
    throw validation("El saldo anterior no puede ser de una fecha que todavía no llegó")
}

async function auditPrior(
  tx: Db,
  orgId: string,
  actorUserId: string,
  entity: "patient_charge" | "patient_payment",
  id: string,
  metadata: Record<string, unknown>,
) {
  await tx.insert(auditEvent).values({
    organizationId: orgId,
    actorUserId,
    entity,
    entityId: id,
    action: "balance.prior_loaded",
    metadata,
  })
}

/** Lo que debía: un concepto por cobrar, sin impuesto (el comprobante, si hubo, fue de antes). */
export async function createPriorDebt(
  tx: Db,
  orgId: string,
  actorUserId: string,
  patientId: string,
  input: PriorBalanceInput,
) {
  await checkPriorBalance(tx, orgId, patientId, input)
  const [row] = await tx
    .insert(patientCharge)
    .values({
      organizationId: orgId,
      patientId,
      branchId: input.branchId,
      description: PRIOR_BALANCE_NAME,
      amountCents: input.amountCents,
      currency: input.currency,
      priorSince: input.since,
      createdBy: actorUserId,
    })
    .returning()
  await auditPrior(tx, orgId, actorUserId, "patient_charge", row!.id, { patientId, ...input })
  return row!
}

/** Lo que tenía a favor: queda a favor, sin ticket, sin movimiento de caja y sin contar como cobrado. */
export async function createPriorCredit(
  tx: Db,
  orgId: string,
  actorUserId: string,
  patientId: string,
  input: PriorBalanceInput,
) {
  await checkPriorBalance(tx, orgId, patientId, input)
  const [row] = await tx
    .insert(patientPayment)
    .values({
      organizationId: orgId,
      patientId,
      branchId: input.branchId,
      methodName: PRIOR_BALANCE_NAME,
      amountCents: input.amountCents,
      currency: input.currency,
      paidAt: new Date(),
      priorSince: input.since,
      createdBy: actorUserId,
    })
    .returning()
  await auditPrior(tx, orgId, actorUserId, "patient_payment", row!.id, { patientId, ...input })
  return row!
}
