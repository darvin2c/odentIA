/**
 * El plan de saldos de una clínica que se cambia (ADR 0104, el día de corte): lo que cada persona
 * debe o tiene a favor en el sistema anterior, el neto por persona, moneda y sede, nunca su
 * historial de pagos. Y cómo se arma desde el archivo de la clínica, con un mapa de columnas.
 *
 * El cuadre es obligatorio: el mapa trae el total del sistema anterior por moneda, y lo que entra
 * más lo que queda fuera tiene que dar ese total. Así un 850 escrito por 580 se ve antes de
 * aprobar. Las monedas nunca se suman entre sí.
 *
 * Este archivo no toca la base.
 */
import { createHash } from "node:crypto"
import { DOC_TYPES } from "@odentia/clinical"
import { z } from "zod"
import { foldName } from "./clinic-import-plan.js"
import { DATE_FORMATS, findHeaderRow, type PrepareSource, readDate } from "./clinic-import-prepare.js"

export const CLINIC_BALANCE_IMPORT_VERSION = 1
export const CLINIC_BALANCE_IMPORT_MAX = 5_000

const keySchema = z.string().trim().min(1).max(120)
const daySchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "La fecha como AAAA-MM-DD")
const currencySchema = z.string().regex(/^[A-Z]{3}$/, "La moneda como código ISO de 3 letras")

export const clinicBalanceRowSchema = z.strictObject({
  key: keySchema,
  patient: z.union([
    z.strictObject({ key: keySchema }),
    z.strictObject({ docType: z.enum(DOC_TYPES), docNumber: z.string().trim().min(1).max(30) }),
  ]),
  branch: z.string().trim().min(1).max(200),
  /** `debt`: lo que debe; `credit`: lo que tiene a favor. */
  type: z.enum(["debt", "credit"]),
  amountCents: z.number().int().min(1).max(2_147_483_647),
  currency: currencySchema,
  /** Desde cuándo: la fecha del sistema anterior; si no la trae, el día de corte. */
  since: daySchema,
  origin: z.strictObject({ file: z.string().min(1).max(200), row: z.number().int().min(1) }).optional(),
})
export type ClinicBalanceRow = z.infer<typeof clinicBalanceRowSchema>

/** Un total por moneda: lo que se debe y lo que hay a favor, sin compensar uno con otro. */
export const clinicBalanceTotalSchema = z.strictObject({
  currency: currencySchema,
  debtCents: z.number().int().min(0),
  creditCents: z.number().int().min(0),
})
export type ClinicBalanceTotal = z.infer<typeof clinicBalanceTotalSchema>

export const clinicBalancePlanSchema = z.strictObject({
  kind: z.literal("balances"),
  version: z.literal(CLINIC_BALANCE_IMPORT_VERSION),
  countryCode: z.string().regex(/^[A-Z]{2}$/),
  cutoff: daySchema,
  sources: z
    .array(z.strictObject({ name: z.string().min(1).max(200), sha256: z.string().regex(/^[0-9a-f]{64}$/) }))
    .min(1)
    .max(20),
  balances: z.array(clinicBalanceRowSchema).min(1).max(CLINIC_BALANCE_IMPORT_MAX),
  /** Lo que el sistema anterior dice que suma, por moneda. */
  control: z.array(clinicBalanceTotalSchema).min(1).max(5),
  /** Lo que quedó fuera, con su motivo y, si se pudo leer, su importe (para el cuadre). */
  omitted: z
    .array(
      z.strictObject({
        file: z.string().min(1).max(200),
        row: z.number().int().min(1),
        reason: z.string().min(1).max(300),
        type: z.enum(["debt", "credit"]).optional(),
        amountCents: z.number().int().min(1).optional(),
        currency: currencySchema.optional(),
      }),
    )
    .max(CLINIC_BALANCE_IMPORT_MAX * 2)
    .default([]),
})
export type ClinicBalancePlan = z.infer<typeof clinicBalancePlanSchema>

export const clinicBalancePlanSha256 = (plan: ClinicBalancePlan) =>
  createHash("sha256").update(JSON.stringify(plan)).digest("hex")

/** Lo que, si cambia en el archivo, cambia lo cargado. */
export function clinicBalanceRowSha256(row: ClinicBalanceRow): string {
  const { patient, branch, type, amountCents, currency, since } = row
  return createHash("sha256")
    .update(JSON.stringify({ patient, branch, type, amountCents, currency, since }))
    .digest("hex")
}

/** Claves repetidas, y la misma persona dos veces con el mismo tipo, moneda y sede (va el neto). */
export function checkClinicBalancePlan(plan: ClinicBalancePlan): Map<string, string> {
  const blocked = new Map<string, string>()
  const seen = new Set<string>()
  const slots = new Map<string, string>()
  for (const row of plan.balances) {
    if (seen.has(row.key)) {
      blocked.set(row.key, "La clave se repite en el plan")
      continue
    }
    seen.add(row.key)
    const who = "key" in row.patient ? row.patient.key : `${row.patient.docType}|${row.patient.docNumber.toUpperCase()}`
    const slot = JSON.stringify([who, row.type, row.currency, foldName(row.branch)])
    const other = slots.get(slot)
    if (other) blocked.set(row.key, `La misma persona ya tiene la fila ${other} con ese saldo: va uno solo, el neto`)
    else slots.set(slot, row.key)
  }
  return blocked
}

export interface ClinicBalanceSquare extends ClinicBalanceTotal {
  /** Lo que entra en las filas del plan y lo que quedó fuera con importe. */
  plannedDebtCents: number
  plannedCreditCents: number
  omittedDebtCents: number
  omittedCreditCents: number
  squares: boolean
}

/** El cuadre por moneda: plan + fuera = total del sistema anterior. */
export function squareClinicBalances(plan: ClinicBalancePlan): ClinicBalanceSquare[] {
  const currencies = [
    ...new Set([
      ...plan.control.map((total) => total.currency),
      ...plan.balances.map((row) => row.currency),
    ]),
  ].sort()
  return currencies.map((currency) => {
    const of = (list: ReadonlyArray<{ currency?: string; type?: string; amountCents?: number }>, type: string) =>
      list
        .filter((row) => row.currency === currency && row.type === type)
        .reduce((sum, row) => sum + (row.amountCents ?? 0), 0)
    const control = plan.control.find((total) => total.currency === currency)
    const square = {
      currency,
      debtCents: control?.debtCents ?? 0,
      creditCents: control?.creditCents ?? 0,
      plannedDebtCents: of(plan.balances, "debt"),
      plannedCreditCents: of(plan.balances, "credit"),
      omittedDebtCents: of(plan.omitted, "debt"),
      omittedCreditCents: of(plan.omitted, "credit"),
    }
    return {
      ...square,
      squares:
        square.plannedDebtCents + square.omittedDebtCents === square.debtCents &&
        square.plannedCreditCents + square.omittedCreditCents === square.creditCents,
    }
  })
}

// --- Desde el archivo de la clínica -----------------------------------------------------------

const column = z.string().min(1)

export const clinicBalanceMapSchema = z.strictObject({
  kind: z.literal("balances"),
  countryCode: z.string().regex(/^[A-Z]{2}$/),
  cutoff: daySchema,
  files: z
    .array(
      z.strictObject({
        path: z.string().min(1),
        sheet: z.string().min(1).optional(),
        headerRow: z.number().int().min(1).optional(),
        delimiter: z.enum([",", ";", "\t"]).optional(),
        patientKeyPrefix: z.string().max(20).optional(),
        columns: z.strictObject({
          patientKey: column.optional(),
          patientDocType: column.optional(),
          patientDocNumber: column.optional(),
          /** Lo que debe y lo que tiene a favor en columnas aparte… */
          debt: column.optional(),
          credit: column.optional(),
          /** …o un solo saldo con signo (ver `balanceSign`). */
          balance: column.optional(),
          currency: column.optional(),
          since: column.optional(),
          branch: column.optional(),
        }),
        /** En la columna `balance`, qué quiere decir un número positivo. */
        balanceSign: z.enum(["positive_is_debt", "positive_is_credit"]).optional(),
        defaults: z
          .strictObject({
            branch: z.string().min(1).optional(),
            currency: currencySchema.optional(),
            patientDocType: z.enum(DOC_TYPES).optional(),
          })
          .optional(),
        /** Cómo escribe el archivo cada moneda («S/», «Dólares») → su código. */
        currencies: z.record(z.string(), currencySchema).default({}),
        branches: z.record(z.string(), z.string().min(1)).default({}),
        decimalSeparator: z.enum([".", ","]),
        dateFormat: z.enum(DATE_FORMATS),
      }),
    )
    .min(1)
    .max(20),
  /** El total que dice el sistema anterior, por moneda, como lo escribe la clínica (1250.50). */
  control: z
    .array(z.strictObject({ currency: currencySchema, debt: z.number().min(0), credit: z.number().min(0) }))
    .min(1)
    .max(5),
  /** Filas que se dejan fuera a propósito, por clave, con su motivo. */
  skip: z.record(z.string(), z.string().min(3)).default({}),
})
export type ClinicBalanceMap = z.infer<typeof clinicBalanceMapSchema>

const decimals = (currency: string) =>
  new Intl.NumberFormat("en", { style: "currency", currency }).resolvedOptions().maximumFractionDigits ?? 2

/** Un importe como lo escribe la clínica, en unidades menores; vacío o cero es `null`. */
export function readAmount(
  raw: string,
  separator: "." | ",",
  currency: string,
): { cents: number | null } | { error: string } {
  const unreadable = { error: `El importe «${raw.trim()}» no se puede leer con seguridad` }
  if (!raw.trim() || raw.trim() === "-") return { cents: null }
  // Solo se quita la moneda escrita delante o detrás; lo demás que sobre deja la fila fuera.
  const money = /^(?:S\/\.?|US\$|\$|€|[A-Z]{3})\s*|\s*(?:S\/|US\$|\$|€|[A-Z]{3})$/g
  let text = raw.trim().replace(money, "").trim()
  // El signo va por fuera: «-200», «200-», «(200)» o «-S/ 200».
  const signed = /^-\s*(.+)$|^(.+?)\s*-$|^\((.+)\)$/.exec(text)
  const negative = signed !== null
  if (signed) text = (signed[1] ?? signed[2] ?? signed[3] ?? "").replace(money, "").trim()
  const thousands = separator === "." ? "," : "."
  const [whole = "", fraction = "", extra] = text.split(separator)
  const digits = decimals(currency)
  if (
    extra !== undefined ||
    !/^(\d+|\d{1,3}([.,' ]\d{3})+)$/.test(whole) ||
    (whole.includes(separator)) ||
    !/^\d*$/.test(fraction) ||
    fraction.length > digits
  )
    return unreadable
  const cents = Number(`${whole.split(thousands).join("").replace(/[' ]/g, "")}${fraction.padEnd(digits, "0")}`)
  if (!Number.isSafeInteger(cents)) return { error: `El importe «${raw.trim()}» no se puede leer` }
  return { cents: cents === 0 ? null : negative ? -cents : cents }
}

export interface BalancePrepareNote {
  file: string
  row: number
  key?: string
  level: "omitted" | "warning"
  message: string
}

export function prepareClinicBalances(map: ClinicBalanceMap, sources: PrepareSource[]) {
  const notes: BalancePrepareNote[] = []
  const rows: Record<string, number> = {}
  const balances: ClinicBalanceRow[] = []
  const omitted: ClinicBalancePlan["omitted"] = []

  for (const file of map.files) {
    const source = sources.find((item) => item.path === file.path)
    if (!source) throw new Error(`Falta el archivo ${file.path}`)
    const { columns } = file
    if (!columns.balance && !columns.debt && !columns.credit)
      throw new Error("El mapa no dice en qué columna está el saldo (debt, credit o balance)")
    if (columns.balance && !file.balanceSign)
      throw new Error("Con una sola columna de saldo, el mapa dice qué es un número positivo (balanceSign)")
    const mapped = Object.values(columns).filter((value): value is string => !!value)
    const headerRow = findHeaderRow(source.table, mapped, file.headerRow)
    const index = new Map((source.table[headerRow - 1] ?? []).map((name, i) => [name.trim(), i]))
    const cell = (cells: string[], name: string | undefined) =>
      name ? (cells[index.get(name) ?? -1] ?? "").trim() : ""
    rows[source.name] = 0

    const readRow = (cells: string[], at: number) => {
      if (!cells.some((value) => value.trim() !== "")) return
      rows[source.name] = (rows[source.name] ?? 0) + 1
      const row = headerRow + at + 1
      const out = (reason: string, amount?: Pick<ClinicBalancePlan["omitted"][number], "type" | "amountCents" | "currency">) => {
        notes.push({ file: source.name, row, level: "omitted", message: reason })
        omitted.push({ file: source.name, row, reason, ...amount })
      }
      const writtenCurrency = cell(cells, columns.currency)
      const currency = writtenCurrency
        ? (file.currencies[writtenCurrency] ?? (/^[A-Z]{3}$/.test(writtenCurrency) ? writtenCurrency : null))
        : (file.defaults?.currency ?? null)

      const amounts: Array<{ type: "debt" | "credit"; amountCents: number }> = []
      for (const [name, positive] of [
        [columns.balance, file.balanceSign === "positive_is_credit" ? "credit" : "debt"],
        [columns.debt, "debt"],
        [columns.credit, "credit"],
      ] as const) {
        if (!name) continue
        const read = readAmount(cell(cells, name), file.decimalSeparator, currency ?? "PEN")
        if ("error" in read) return out(read.error)
        if (read.cents === null) continue
        if (read.cents < 0 && name !== columns.balance)
          return out("Un importe negativo en la columna de deuda o de a favor: decide qué es")
        const type = read.cents > 0 ? positive : positive === "debt" ? "credit" : "debt"
        amounts.push({ type, amountCents: Math.abs(read.cents) })
      }
      // Sin saldo no hay nada que traer: no es una fila «fuera».
      if (!amounts.length) return
      if (!currency) {
        for (const amount of amounts) out("No se reconoce la moneda (currencies)", amount)
        return
      }

      const patientKey = cell(cells, columns.patientKey)
      const docNumber = cell(cells, columns.patientDocNumber).replace(/\s+/g, "")
      const docTypeRaw = cell(cells, columns.patientDocType) || file.defaults?.patientDocType
      const docType = DOC_TYPES.find((code) => foldName(code) === foldName(docTypeRaw ?? ""))
      const patient = patientKey
        ? { key: `${file.patientKeyPrefix ?? ""}${patientKey}` }
        : docNumber && docType
          ? { docType, docNumber: /^\d{7}$/.test(docNumber) && docType === "DNI" ? `0${docNumber}` : docNumber }
          : null

      const writtenBranch = cell(cells, columns.branch) || file.defaults?.branch
      const sinceRaw = cell(cells, columns.since)
      let since = map.cutoff
      if (sinceRaw) {
        const read = readDate(sinceRaw.split(/\s+|T/)[0]!, file.dateFormat)
        if ("error" in read) {
          for (const amount of amounts) out(read.error, { ...amount, currency })
          return
        }
        since = read.value
      }

      for (const amount of amounts) {
        const info = { ...amount, currency }
        if (!patient) {
          out("No trae el número de historia ni el documento del paciente", info)
          continue
        }
        if (!writtenBranch) {
          out("No dice la sede, y el mapa no trae una por defecto", info)
          continue
        }
        const branch = file.branches[writtenBranch] ?? writtenBranch
        const who = "key" in patient ? patient.key : `${patient.docType}-${patient.docNumber}`
        // La clave es la persona, el tipo, la moneda y la sede: otra exportación la reconoce aunque cambie el monto.
        const key = `${who}|${amount.type}|${currency}|${foldName(branch)}`.slice(0, 120)
        if (map.skip[key]) {
          out(map.skip[key], info)
          continue
        }
        const parsed = clinicBalanceRowSchema.safeParse({
          key,
          patient,
          branch,
          ...info,
          since,
          origin: { file: source.name, row },
        })
        if (!parsed.success) out(parsed.error.issues[0]?.message ?? "No se pudo leer la fila", info)
        else if (balances.some((done) => done.key === key))
          out("La misma persona ya está en otra fila con ese saldo: va uno solo, el neto", info)
        else balances.push(parsed.data)
      }
    }
    for (const [at, cells] of source.table.slice(headerRow).entries()) readRow(cells, at)
  }

  if (!balances.length) throw new Error("Ningún saldo quedó para cargar: revisa el mapa y lo que quedó fuera")
  const plan: ClinicBalancePlan = {
    kind: "balances",
    version: CLINIC_BALANCE_IMPORT_VERSION,
    countryCode: map.countryCode,
    cutoff: map.cutoff,
    sources: sources.map((source) => ({ name: source.name, sha256: source.sha256 })),
    balances,
    control: map.control.map((total) => ({
      currency: total.currency,
      debtCents: Math.round(total.debt * 10 ** decimals(total.currency)),
      creditCents: Math.round(total.credit * 10 ** decimals(total.currency)),
    })),
    omitted,
  }
  return { plan, notes, rows, square: squareClinicBalances(plan) }
}
