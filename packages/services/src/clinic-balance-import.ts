/**
 * Cargar los saldos de una clínica que se cambia (ADR 0104, el día de corte), desde la
 * administración: el ensayo y la carga. Recibe el plan de `clinic-balance-plan.ts` y anota cada
 * saldo con las operaciones de `prior-balance.ts`. No envía nada.
 *
 * - No carga si el plan no cuadra con el total del sistema anterior.
 * - Lo ya cargado que cambió en el archivo se reemplaza solo si nadie lo tocó: sin cobros,
 *   aplicaciones, devoluciones ni correcciones. Si no, lo decide una persona en su cuenta.
 * - Quien ya tiene un «Saldo anterior» que la carga no trajo no recibe otro: se decide a mano.
 */
import type { Db } from "@odentia/db"
import { clinicImportRow } from "@odentia/db/schema/admin-imports"
import {
  patient,
  patientCharge,
  patientPayment,
  patientPaymentApplication,
  patientPaymentRefund,
} from "@odentia/db/schema/clinical"
import { contact } from "@odentia/db/schema/crm"
import { branch } from "@odentia/db/schema/org"
import { and, eq, inArray, isNull, sql } from "drizzle-orm"
import { type AdminActor, writeAdminAudit } from "./admin-core.js"
import {
  type ClinicBalancePlan,
  type ClinicBalanceRow,
  type ClinicBalanceSquare,
  checkClinicBalancePlan,
  clinicBalancePlanSha256,
  clinicBalanceRowSha256,
  squareClinicBalances,
} from "./clinic-balance-plan.js"
import { foldName } from "./clinic-import-plan.js"
import { notFound, ServiceError, validation } from "./errors.js"
import { findOrgCountry, getOrgLocale } from "./locale.js"
import { createPriorCredit, createPriorDebt } from "./prior-balance.js"

export type ClinicBalanceStatus = "nueva" | "cambia" | "cargada" | "decide" | "error"

export interface ClinicBalanceRowResult {
  key: string
  origin: { file: string; row: number } | null
  status: ClinicBalanceStatus
  message: string | null
}

export interface ClinicBalanceRunResult {
  planSha256: string
  total: number
  totals: { nuevas: number; cambian: number; cargadas: number; decide: number; errores: number; fuera: number }
  /** Solo las filas que no son `nueva`. */
  rows: ClinicBalanceRowResult[]
  /** Lo del sistema anterior contra el plan, por moneda. */
  square: ClinicBalanceSquare[]
  /** Lo que esta pasada anota, por moneda. */
  money: Array<{ currency: string; debtCents: number; creditCents: number }>
  /** Personas cuya deuda ya pasa de 30 días: salen en «más de 30 días» y en la tarea de cobro desde el primer día. */
  overdue30: number
}

function requireImportAdmin(actor: AdminActor | null): AdminActor {
  if (!actor) throw new ServiceError("FORBIDDEN", 403, "Se requiere personal de administración")
  if (actor.role !== "admin")
    throw new ServiceError("FORBIDDEN", 403, "Solo un administrador carga datos de una clínica")
  return actor
}

async function patientOf(
  tx: Db,
  orgId: string,
  byKey: Map<string, string | null>,
  row: ClinicBalanceRow,
): Promise<string | { problem: string }> {
  if ("key" in row.patient) {
    const found = byKey.get(row.patient.key)
    if (found) return found
    return {
      problem:
        found === null
          ? `El paciente ${row.patient.key} se cargó sin ficha (ya estaba como persona) o su ficha ya no está: regístralo desde su página y vuelve a cargar`
          : `El paciente ${row.patient.key} no está en la carga de pacientes: cárgalo primero`,
    }
  }
  const owners = await tx
    .select({ id: patient.id })
    .from(contact)
    .innerJoin(patient, and(eq(patient.organizationId, contact.organizationId), eq(patient.personId, contact.id)))
    .where(
      and(
        eq(contact.organizationId, orgId),
        eq(contact.docType, row.patient.docType),
        eq(sql`upper(${contact.docNumber})`, row.patient.docNumber.toUpperCase()),
      ),
    )
    .limit(2)
  if (owners.length === 1) return owners[0]!.id
  if (owners.length > 1) return { problem: "Ese documento es de dos fichas: decide de quién es el saldo" }
  return { problem: `Nadie en la clínica tiene ese ${row.patient.docType}: carga primero al paciente` }
}

/** Nadie usó ni corrigió lo cargado: se puede anular y volver a anotar. */
async function untouched(tx: Db, orgId: string, type: "deuda" | "favor", recordId: string) {
  if (type === "deuda") {
    const [charge] = await tx
      .select({ editReason: patientCharge.editReason, voidedAt: patientCharge.voidedAt })
      .from(patientCharge)
      .where(and(eq(patientCharge.organizationId, orgId), eq(patientCharge.id, recordId)))
    if (!charge || charge.voidedAt || charge.editReason) return false
    const [used] = await tx
      .select({ id: patientPaymentApplication.id })
      .from(patientPaymentApplication)
      .where(and(eq(patientPaymentApplication.organizationId, orgId), eq(patientPaymentApplication.chargeId, recordId)))
      .limit(1)
    return !used
  }
  const [payment] = await tx
    .select({ voidedAt: patientPayment.voidedAt })
    .from(patientPayment)
    .where(and(eq(patientPayment.organizationId, orgId), eq(patientPayment.id, recordId)))
  if (!payment || payment.voidedAt) return false
  const [applied] = await tx
    .select({ id: patientPaymentApplication.id })
    .from(patientPaymentApplication)
    .where(and(eq(patientPaymentApplication.organizationId, orgId), eq(patientPaymentApplication.paymentId, recordId)))
    .limit(1)
  const [refunded] = await tx
    .select({ id: patientPaymentRefund.id })
    .from(patientPaymentRefund)
    .where(and(eq(patientPaymentRefund.organizationId, orgId), eq(patientPaymentRefund.paymentId, recordId)))
    .limit(1)
  return !applied && !refunded
}

async function voidLoaded(tx: Db, orgId: string, userId: string, type: "deuda" | "favor", recordId: string) {
  const voided = {
    voidedAt: new Date(),
    voidedBy: userId,
    voidReason: "La carga trajo otro saldo anterior",
    updatedAt: new Date(),
  }
  const table = type === "deuda" ? patientCharge : patientPayment
  await tx
    .update(table)
    .set(voided)
    .where(and(eq(table.organizationId, orgId), eq(table.id, recordId)))
}

/**
 * El ensayo es lo mismo que la carga, en una transacción que quien llama deshace. Son pocos miles
 * de filas como mucho y van en una sola transacción: o entran todos los saldos o ninguno, para
 * que el cuadre no quede a medias.
 */
export async function runClinicBalanceImport(
  tx: Db,
  orgId: string,
  actor: AdminActor | null,
  plan: ClinicBalancePlan,
  options: { mode: "ensayo" | "cargar" },
): Promise<ClinicBalanceRunResult> {
  const staffActor = requireImportAdmin(actor)
  await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`clinic_import:${orgId}`}), hashtext('saldo'))`)
  const country = await findOrgCountry(tx, orgId)
  if (!country) throw notFound("Clínica")
  if (country !== plan.countryCode)
    throw validation(`El plan es para ${plan.countryCode} y la clínica es de ${country}`)
  const square = squareClinicBalances(plan)
  if (options.mode === "cargar" && square.some((total) => !total.squares))
    throw validation("Los saldos no cuadran con el total del sistema anterior: revisa el ensayo antes de cargar")

  const money = await getOrgLocale(tx, orgId)
  const currencies = new Set([money.currency, money.secondCurrency])
  const branches = new Map(
    (
      await tx
        .select({ id: branch.id, name: branch.name })
        .from(branch)
        .where(and(eq(branch.organizationId, orgId), eq(branch.isActive, true)))
    ).map((row) => [foldName(row.name), row.id]),
  )
  const loaded = new Map(
    (
      await tx
        .select()
        .from(clinicImportRow)
        .where(and(eq(clinicImportRow.organizationId, orgId), eq(clinicImportRow.kind, "saldo")))
    ).map((row) => [row.sourceKey, row]),
  )
  const keys = [...new Set(plan.balances.flatMap((row) => ("key" in row.patient ? [row.patient.key] : [])))]
  const patientByKey = new Map<string, string | null>()
  if (keys.length) {
    const found = await tx
      .select({ key: clinicImportRow.sourceKey, patientId: patient.id })
      .from(clinicImportRow)
      .leftJoin(
        patient,
        and(eq(patient.organizationId, clinicImportRow.organizationId), eq(patient.id, clinicImportRow.patientId)),
      )
      .where(
        and(
          eq(clinicImportRow.organizationId, orgId),
          eq(clinicImportRow.kind, "paciente"),
          inArray(clinicImportRow.sourceKey, keys),
        ),
      )
    for (const row of found) patientByKey.set(row.key, row.patientId ?? null)
  }

  const blocked = checkClinicBalancePlan(plan)
  const sha = clinicBalancePlanSha256(plan)
  const totals = { nuevas: 0, cambian: 0, cargadas: 0, decide: 0, errores: 0, fuera: plan.omitted.length }
  const rows: ClinicBalanceRowResult[] = []
  const added = new Map<string, { currency: string; debtCents: number; creditCents: number }>()
  const overdue = new Set<string>()
  const say = (row: { key: string; origin?: ClinicBalanceRow["origin"] }, status: ClinicBalanceStatus, message: string | null = null) => {
    totals[({ nueva: "nuevas", cambia: "cambian", cargada: "cargadas", decide: "decide", error: "errores" } as const)[status]]++
    if (status !== "nueva") rows.push({ key: row.key, origin: row.origin ?? null, status, message })
  }

  for (const row of plan.balances) {
    const problem = blocked.get(row.key)
    if (problem) {
      say(row, "error", problem)
      continue
    }
    const done = loaded.get(row.key)
    const rowSha = clinicBalanceRowSha256(row)
    if (done?.rowSha256 === rowSha) {
      say(row, "cargada")
      continue
    }
    const branchId = branches.get(foldName(row.branch))
    if (!branchId) {
      say(row, "error", `No hay una sede «${row.branch}» en la clínica`)
      continue
    }
    if (!currencies.has(row.currency)) {
      say(row, "error", `La clínica no cobra en ${row.currency}`)
      continue
    }
    if (row.since > plan.cutoff) {
      say(row, "error", "Su fecha es posterior al día de corte")
      continue
    }
    const patientId = await patientOf(tx, orgId, patientByKey, row)
    if (typeof patientId !== "string") {
      say(row, "error", patientId.problem)
      continue
    }
    if (done) {
      if (done.patientId !== patientId || !(await untouched(tx, orgId, row.type, done.recordId!))) {
        say(row, "decide", "Ya se cargó con otro monto y en la clínica ya se cobró, se usó o se corrigió: corrígelo en su cuenta")
        continue
      }
    } else {
      const table = row.type === "deuda" ? patientCharge : patientPayment
      const [other] = await tx
        .select({ id: table.id })
        .from(table)
        .where(
          and(
            eq(table.organizationId, orgId),
            eq(table.patientId, patientId),
            eq(table.currency, row.currency),
            eq(table.branchId, branchId),
            isNull(table.voidedAt),
            sql`${table.priorSince} is not null`,
          ),
        )
        .limit(1)
      if (other) {
        say(row, "decide", "Ya tiene un saldo anterior en esa sede y moneda con otra clave: revisa su cuenta")
        continue
      }
    }

    if (done) await voidLoaded(tx, orgId, staffActor.userId, row.type, done.recordId!)
    const input = {
      branchId,
      amountCents: row.amountCents,
      currency: row.currency,
      since: row.since,
    }
    const create = row.type === "deuda" ? createPriorDebt : createPriorCredit
    const record = await create(tx, orgId, staffActor.userId, patientId, input)
    const values = {
      patientId,
      recordId: record.id,
      rowSha256: rowSha,
      planSha256: sha,
      originFile: row.origin?.file ?? null,
      originRow: row.origin?.row ?? null,
    }
    if (done)
      await tx
        .update(clinicImportRow)
        .set(values)
        .where(
          and(
            eq(clinicImportRow.organizationId, orgId),
            eq(clinicImportRow.kind, "saldo"),
            eq(clinicImportRow.sourceKey, row.key),
          ),
        )
    else
      await tx.insert(clinicImportRow).values({
        organizationId: orgId,
        kind: "saldo",
        sourceKey: row.key,
        outcome: "creada",
        createdBy: staffActor.userId,
        ...values,
      })
    say(row, done ? "cambia" : "nueva")
    const sum = added.get(row.currency) ?? { currency: row.currency, debtCents: 0, creditCents: 0 }
    if (row.type === "deuda") {
      sum.debtCents += row.amountCents
      if (Date.now() - Date.parse(`${row.since}T12:00:00Z`) > 30 * 86_400_000) overdue.add(patientId)
    } else sum.creditCents += row.amountCents
    added.set(row.currency, sum)
  }

  // Lo cargado que ya no está en el archivo no se borra solo.
  const present = new Set(plan.balances.map((row) => row.key))
  for (const key of loaded.keys())
    if (!present.has(key))
      say({ key }, "decide", "Se cargó antes y ya no está en el archivo: revisa su cuenta")

  // Todos o ninguno: si una fila no puede entrar, no entra ninguna (la transacción se deshace) y
  // el plan aprobado se corrige, para que lo cargado sea lo que cuadró.
  if (options.mode === "cargar" && totals.errores > 0) {
    const first = rows.find((row) => row.status === "error")
    throw validation(
      `${totals.errores} ${totals.errores === 1 ? "saldo no puede entrar" : "saldos no pueden entrar"} y no se cargó ninguno. ${first?.key}: ${first?.message}. Revísalo con el ensayo`,
    )
  }

  if (options.mode === "cargar" && totals.nuevas + totals.cambian > 0)
    await writeAdminAudit(tx, staffActor, {
      action: "org.data_import",
      organizationId: orgId,
      metadata: { kind: "saldos", planSha256: sha, ...totals, money: [...added.values()] },
    })

  return {
    planSha256: sha,
    total: plan.balances.length,
    totals,
    rows,
    square,
    money: [...added.values()],
    overdue30: overdue.size,
  }
}
