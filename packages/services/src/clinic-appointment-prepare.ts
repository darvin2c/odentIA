/**
 * Preparar el plan de citas desde la agenda que exporta la clínica (ADR 0104, el día de corte).
 * Corre en la máquina de quien acompaña el alta, como la preparación de pacientes: lee el archivo
 * tal como lo tiene (su Excel o lo que exporta su sistema) con un mapa de columnas y devuelve el
 * plan (`clinic-appointment-plan.ts`) y lo que quedó fuera, fila por fila.
 *
 * Determinista: el mismo archivo con el mismo mapa da el mismo plan. Lo que no se puede leer con
 * seguridad (una hora sin forma, quien atiende sin su correo en el mapa) no se adivina: la fila
 * queda fuera con su motivo hasta que el mapa o una corrección lo resuelvan.
 */
import { createHash } from "node:crypto"
import { DOC_TYPES } from "@odentia/clinical"
import { z } from "zod"
import {
  CLINIC_APPOINTMENT_IMPORT_VERSION,
  type ClinicAppointmentPlan,
  type ClinicAppointmentRow,
  clinicAppointmentRowSchema,
} from "./clinic-appointment-plan.js"
import { foldName } from "./clinic-import-plan.js"
import {
  DATE_FORMATS,
  findHeaderRow,
  type PrepareSource,
  readDate,
} from "./clinic-import-prepare.js"

const column = z.string().min(1)
const words = z.record(z.string(), z.string().min(1))

const fileMapSchema = z.strictObject({
  path: z.string().min(1),
  sheet: z.string().min(1).optional(),
  headerRow: z.number().int().min(1).optional(),
  delimiter: z.enum([",", ";", "\t"]).optional(),
  /** La columna con la clave de cada cita; sin ella, una huella del paciente, el día, la hora y quien atiende. */
  key: column.optional(),
  keyPrefix: z.string().max(20).optional(),
  /** El mismo prefijo que llevó el número de historia en la carga de pacientes (`keyPrefix` de su mapa). */
  patientKeyPrefix: z.string().max(20).optional(),
  columns: z.strictObject({
    /** El número de historia: la clave con que el paciente entró en la carga de pacientes. */
    patientKey: column.optional(),
    patientDocType: column.optional(),
    patientDocNumber: column.optional(),
    /** El día, o el día con la hora («02/12/2026 09:00»). */
    date: column,
    time: column.optional(),
    /** La hora de fin; o la duración en minutos. */
    end: column.optional(),
    duration: column.optional(),
    professional: column,
    branch: column.optional(),
    room: column.optional(),
    service: column.optional(),
    reason: column.optional(),
    status: column.optional(),
  }),
  defaults: z
    .strictObject({
      branch: z.string().min(1).optional(),
      durationMin: z.number().int().min(5).max(480).optional(),
      patientDocType: z.enum(DOC_TYPES).optional(),
    })
    .optional(),
  /** Cómo escribe el archivo a quien atiende → su correo en odentIA. Un correo en la celda se usa tal cual. */
  professionals: words.default({}),
  /** Cómo escribe el archivo cada sede o unidad → su nombre en odentIA. Sin entrada, el mismo nombre. */
  branches: words.default({}),
  rooms: words.default({}),
  services: words.default({}),
  /** Cómo escribe el archivo cada estado. Lo de `fuera` (cancelada, no vino) no se carga. */
  statusValues: z
    .strictObject({
      programada: z.array(z.string()).optional(),
      confirmada: z.array(z.string()).optional(),
      fuera: z.array(z.string()).optional(),
    })
    .optional(),
  dateFormat: z.enum(DATE_FORMATS),
})

export const clinicAppointmentMapSchema = z.strictObject({
  kind: z.literal("citas"),
  countryCode: z.string().regex(/^[A-Z]{2}$/),
  /** El día de corte: lo de antes ya pasó en el sistema anterior y no se carga. */
  cutoff: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  files: z.array(fileMapSchema).min(1).max(20),
  /** Lo decidido fila por fila, por clave: dejarla fuera con su motivo o corregir un dato ya en su forma final. */
  overrides: z
    .record(
      z.string(),
      z.strictObject({
        skip: z.string().min(3).optional(),
        set: clinicAppointmentRowSchema.omit({ key: true, origin: true }).partial().optional(),
      }),
    )
    .default({}),
})
export type ClinicAppointmentMap = z.infer<typeof clinicAppointmentMapSchema>

export interface AppointmentPrepareNote {
  file: string
  row: number
  key?: string
  level: "fuera" | "aviso"
  message: string
}

export interface AppointmentPrepareResult {
  plan: ClinicAppointmentPlan
  notes: AppointmentPrepareNote[]
  rows: Record<string, number>
  /** Quien atiende, como lo escribe el archivo, con su correo (o sin él) y cuántas citas tiene. */
  professionals: Array<{ written: string; email: string | null; appointments: number }>
}

const COMMON_STATUS: Record<"programada" | "confirmada" | "fuera", string[]> = {
  programada: [
    "programada",
    "pendiente",
    "agendada",
    "reservada",
    "por confirmar",
    "citado",
    "citada",
  ],
  confirmada: ["confirmada", "confirmado"],
  fuera: [
    "cancelada",
    "cancelado",
    "anulada",
    "anulado",
    "no asistio",
    "no vino",
    "atendida",
    "atendido",
    "reprogramada",
  ],
}

/** La hora de una celda: «9:00», «09:00:00», «9:00 a. m.», o la fracción del día de Excel. */
export function readTime(raw: string): { value: string } | { error: string } {
  const value = raw.trim()
  if (/^0?\.\d+$|^0$/.test(value)) {
    const minutes = Math.round(Number(value) * 24 * 60)
    return {
      value: `${String(Math.floor(minutes / 60) % 24).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`,
    }
  }
  const match = /^(\d{1,2})[:.h](\d{2})(?::\d{2})?\s*(a\.?\s*m\.?|p\.?\s*m\.?)?$/i.exec(value)
  if (!match) return { error: `La hora «${value}» no tiene la forma HH:MM` }
  let hour = Number(match[1])
  const minute = Number(match[2])
  const half = match[3]?.toLowerCase().replace(/[\s.]/g, "")
  if (half) {
    if (hour < 1 || hour > 12) return { error: `La hora «${value}» no existe` }
    hour = (hour % 12) + (half === "pm" ? 12 : 0)
  }
  if (hour > 23 || minute > 59) return { error: `La hora «${value}» no existe` }
  return { value: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}` }
}

/** El día y la hora de una celda que trae los dos («02/12/2026 09:00», o la fecha de Excel con decimales). */
function splitDateTime(raw: string): { date: string; time: string | null } {
  const value = raw.trim()
  const serial = /^(\d{5})(\.\d+)?$/.exec(value)
  if (serial) return { date: serial[1]!, time: serial[2] ? `0${serial[2]}` : null }
  const [date = "", ...rest] = value.split(/\s+|T/)
  return { date, time: rest.length ? rest.join(" ") : null }
}

const minutesOf = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5))

export function prepareClinicAppointments(
  map: ClinicAppointmentMap,
  sources: PrepareSource[],
): AppointmentPrepareResult {
  const notes: AppointmentPrepareNote[] = []
  const rows: Record<string, number> = {}
  const appointments: ClinicAppointmentRow[] = []
  const omitted: ClinicAppointmentPlan["omitted"] = []
  const professionals = new Map<string, { email: string | null; appointments: number }>()
  const seen = new Set<string>()

  for (const file of map.files) {
    const source = sources.find((item) => item.path === file.path)
    if (!source) throw new Error(`Falta el archivo ${file.path}`)
    const mapped = [file.key, ...Object.values(file.columns)].filter(
      (value): value is string => !!value,
    )
    const headerRow = findHeaderRow(source.table, mapped, file.headerRow)
    const index = new Map((source.table[headerRow - 1] ?? []).map((name, i) => [name.trim(), i]))
    const cell = (cells: string[], name: string | undefined) =>
      name ? (cells[index.get(name) ?? -1] ?? "").trim() : ""
    rows[source.name] = 0
    if (!file.key)
      notes.push({
        file: source.name,
        row: headerRow,
        level: "aviso",
        message:
          "El archivo no trae una clave por cita: si otra exportación la trae con otro día u hora, entra como cita nueva y la anterior sale para decidir. Mejor pedir la exportación con el número de cita",
      })

    // Cada fila se lee aparte: lo que no se puede cargar sale con su motivo y sigue la siguiente.
    const readRow = (cells: string[], at: number) => {
      if (!cells.some((value) => value.trim() !== "")) return
      rows[source.name] = (rows[source.name] ?? 0) + 1
      const row = headerRow + at + 1
      const out = (reason: string) => {
        notes.push({ file: source.name, row, level: "fuera", message: reason })
        omitted.push({ file: source.name, row, reason })
      }
      const { columns } = file

      const statusText = foldName(cell(cells, columns.status))
      const statusOf = (kind: "programada" | "confirmada" | "fuera") =>
        [...COMMON_STATUS[kind], ...(file.statusValues?.[kind] ?? [])]
          .map(foldName)
          .includes(statusText)
      if (statusText && statusOf("fuera"))
        return out("Cancelada, atendida o no vino en el sistema anterior: no se carga")
      const status =
        !statusText || statusOf("programada")
          ? "programada"
          : statusOf("confirmada")
            ? "confirmada"
            : null
      if (!status)
        return out(`El estado «${cell(cells, columns.status)}» no está en el mapa (statusValues)`)

      const both = splitDateTime(cell(cells, columns.date))
      const date = readDate(both.date, file.dateFormat)
      if ("error" in date) return out(date.error)
      if (date.value < map.cutoff)
        return out("Es de antes del día de corte: ya pasó en el sistema anterior")
      const timeRaw = columns.time ? cell(cells, columns.time) : both.time
      if (!timeRaw) return out("No tiene hora")
      const time = readTime(timeRaw)
      if ("error" in time) return out(time.error)

      let durationMin = file.defaults?.durationMin
      const endRaw = cell(cells, columns.end)
      const durationRaw = cell(cells, columns.duration)
      if (endRaw) {
        const end = readTime(splitDateTime(endRaw).time ?? endRaw)
        if ("error" in end) return out(end.error)
        durationMin = minutesOf(end.value) - minutesOf(time.value)
        if (durationMin <= 0) return out("Termina antes de empezar")
      } else if (durationRaw) {
        durationMin = Number(durationRaw.replace(/\s*min(utos)?\.?$/i, ""))
        if (!Number.isInteger(durationMin))
          return out(`La duración «${durationRaw}» no es un número de minutos`)
      }
      if (!durationMin)
        return out("No tiene hora de fin ni duración, y el mapa no trae una duración por defecto")
      if (durationMin < 5 || durationMin > 480)
        return out(`Dura ${durationMin} minutos: entre 5 y 480`)

      const writtenPro = cell(cells, columns.professional)
      if (!writtenPro) return out("No dice quién atiende")
      const email = z.email().safeParse(writtenPro).success
        ? writtenPro.toLowerCase()
        : (file.professionals[writtenPro] ?? null)
      const count = professionals.get(writtenPro) ?? { email, appointments: 0 }
      count.appointments++
      professionals.set(writtenPro, count)
      if (!email) return out("Quien atiende no está en el mapa con su correo (professionals)")

      const writtenBranch = cell(cells, columns.branch) || file.defaults?.branch
      if (!writtenBranch) return out("No dice la sede, y el mapa no trae una por defecto")
      const branchName = file.branches[writtenBranch] ?? writtenBranch
      const writtenRoom = cell(cells, columns.room)
      const writtenService = cell(cells, columns.service)

      const patientKey = cell(cells, columns.patientKey)
      const docNumber = cell(cells, columns.patientDocNumber).replace(/\s+/g, "")
      const docTypeRaw = cell(cells, columns.patientDocType) || file.defaults?.patientDocType
      const docType = DOC_TYPES.find((code) => foldName(code) === foldName(docTypeRaw ?? ""))
      const patientRef = patientKey
        ? { key: `${file.patientKeyPrefix ?? ""}${patientKey}` }
        : docNumber && docType
          ? {
              docType,
              docNumber:
                /^\d{7}$/.test(docNumber) && docType === "DNI" ? `0${docNumber}` : docNumber,
            }
          : null
      if (!patientRef) return out("No trae el número de historia ni el documento del paciente")

      const ownKey = cell(cells, file.key)
      const key = ownKey
        ? `${file.keyPrefix ?? ""}${ownKey}`
        : `c-${createHash("sha256")
            .update([JSON.stringify(patientRef), date.value, time.value, email].join("|"))
            .digest("hex")
            .slice(0, 12)}`
      if (seen.has(key)) {
        notes.push({
          file: source.name,
          row,
          key,
          level: "fuera",
          message: "La misma cita ya está en otra fila",
        })
        omitted.push({ file: source.name, row, reason: "La misma cita ya está en otra fila" })
        return
      }
      seen.add(key)

      const override = map.overrides[key]
      if (override?.skip) return out(override.skip)
      const reason = cell(cells, columns.reason)
      const parsed = clinicAppointmentRowSchema.safeParse({
        key,
        patient: patientRef,
        professional: email,
        branch: branchName,
        ...(writtenRoom ? { room: file.rooms[writtenRoom] ?? writtenRoom } : {}),
        ...(writtenService ? { service: file.services[writtenService] ?? writtenService } : {}),
        date: date.value,
        time: time.value,
        durationMin,
        status,
        ...(reason ? { reason: reason.slice(0, 300) } : {}),
        origin: { file: source.name, row },
        ...(override?.set ?? {}),
      })
      if (!parsed.success) return out(parsed.error.issues[0]?.message ?? "No se pudo leer la fila")
      if (reason.length > 300)
        notes.push({
          file: source.name,
          row,
          key,
          level: "aviso",
          message: "El motivo pasaba de 300 letras: se cortó",
        })
      appointments.push(parsed.data)
    }
    for (const [at, cells] of source.table.slice(headerRow).entries()) readRow(cells, at)
  }

  if (!appointments.length)
    throw new Error("Ninguna fila quedó para cargar: revisa el mapa y lo que quedó fuera")
  const plan: ClinicAppointmentPlan = {
    kind: "citas",
    version: CLINIC_APPOINTMENT_IMPORT_VERSION,
    countryCode: map.countryCode,
    cutoff: map.cutoff,
    sources: sources.map((source) => ({ name: source.name, sha256: source.sha256 })),
    appointments,
    omitted,
  }
  return {
    plan,
    notes,
    rows,
    professionals: [...professionals].map(([written, value]) => ({
      written,
      email: value.email,
      appointments: value.appointments,
    })),
  }
}
