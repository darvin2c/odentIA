/**
 * El plan de citas de una clínica que se cambia (ADR 0104, etapa 3, el día de corte): las citas
 * que ya tenía agendadas en su sistema anterior, leídas de su archivo. Lo arma la skill de carga
 * (`clinic-appointment-prepare.ts`) en la máquina de quien acompaña el alta y lo aplica la
 * administración (`clinic-appointment-import.ts`): un ensayo que no guarda nada y la carga.
 *
 * Cada cita nombra a su paciente por la clave con que se cargó (su número de historia) o por su
 * documento, a quien atiende por su correo (una persona del equipo o con su invitación), y la
 * sede y la unidad por su nombre en odentIA. La hora es la de la sede, como la escribe la clínica.
 *
 * Este archivo no toca la base: revisa lo que se puede revisar sin ella.
 */
import { createHash } from "node:crypto"
import { DOC_TYPES } from "@odentia/clinical"
import { z } from "zod"

export const CLINIC_APPOINTMENT_IMPORT_VERSION = 1
/** Citas por plan: las de las próximas semanas de una clínica grande caben de sobra. */
export const CLINIC_APPOINTMENT_IMPORT_MAX = 5_000

const keySchema = z.string().trim().min(1, "Cada cita necesita su clave").max(120)
const nameSchema = z.string().trim().min(1).max(200)

export const clinicAppointmentRowSchema = z.strictObject({
  /** Clave estable de la cita en el origen: cargar otra vez la misma clave no crea otra cita. */
  key: keySchema,
  /** El paciente: la clave con que entró en la carga de pacientes, o su documento. */
  patient: z.union([
    z.strictObject({ key: keySchema }),
    z.strictObject({ docType: z.enum(DOC_TYPES), docNumber: z.string().trim().min(1).max(30) }),
  ]),
  /** Quien atiende: el correo con que está en el equipo o con que se le invitó. */
  professional: z.email().transform((value) => value.trim().toLowerCase()),
  /** La sede, por su nombre en odentIA. */
  branch: nameSchema,
  /** La unidad dental o el consultorio, por su nombre; sin ella, la agenda pone la primera libre. */
  room: nameSchema.optional(),
  /** El servicio, por su nombre en odentIA; si no se reconoce, la cita va sin servicio. */
  service: nameSchema.optional(),
  /** El día y la hora en la sede, como los escribió la clínica. */
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "La fecha como AAAA-MM-DD"),
  time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "La hora como HH:MM, de 00:00 a 23:59"),
  durationMin: z.number().int().min(5).max(480),
  status: z.enum(["programada", "confirmada"]).default("programada"),
  /** El motivo, como lo anotó la clínica («Endodoncia 46, sesión 3»). */
  reason: z.string().trim().max(300).optional(),
  /** De qué archivo y fila salió, para encontrarla en el original. */
  origin: z
    .strictObject({ file: z.string().trim().min(1).max(200), row: z.number().int().min(1) })
    .optional(),
})
export type ClinicAppointmentRow = z.infer<typeof clinicAppointmentRowSchema>

export const clinicAppointmentPlanSchema = z.strictObject({
  kind: z.literal("citas"),
  version: z.literal(CLINIC_APPOINTMENT_IMPORT_VERSION),
  countryCode: z.string().regex(/^[A-Z]{2}$/, "País ISO de 2 letras en mayúsculas"),
  /** El día de corte: la agenda del sistema anterior a ese día. */
  cutoff: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "El día de corte como AAAA-MM-DD"),
  sources: z
    .array(
      z.strictObject({
        name: z.string().trim().min(1).max(200),
        sha256: z.string().regex(/^[0-9a-f]{64}$/),
      }),
    )
    .min(1)
    .max(20),
  appointments: z.array(clinicAppointmentRowSchema).min(1).max(CLINIC_APPOINTMENT_IMPORT_MAX),
  /** Filas del archivo que la preparación dejó fuera y por qué, sin sus datos. */
  omitted: z
    .array(
      z.strictObject({
        file: z.string().trim().min(1).max(200),
        row: z.number().int().min(1),
        reason: z.string().trim().min(1).max(300),
      }),
    )
    .max(CLINIC_APPOINTMENT_IMPORT_MAX * 2)
    .default([]),
})
export type ClinicAppointmentPlan = z.infer<typeof clinicAppointmentPlanSchema>

/** Huella del plan: la que queda en la auditoría y en cada cita cargada. */
export function clinicAppointmentPlanSha256(plan: ClinicAppointmentPlan): string {
  return createHash("sha256").update(JSON.stringify(plan)).digest("hex")
}

/**
 * Huella de una cita: lo que, si cambia en el archivo, mueve la cita (el paciente, quien atiende,
 * la sede, la unidad, el día, la hora y la duración). El motivo, el servicio o el estado que
 * cambian después no la mueven: eso lo ve la clínica en su agenda.
 */
export function clinicAppointmentRowSha256(row: ClinicAppointmentRow): string {
  const { patient, professional, branch, room, date, time, durationMin } = row
  return createHash("sha256")
    .update(
      JSON.stringify({
        patient,
        professional,
        branch,
        room: room ?? null,
        date,
        time,
        durationMin,
      }),
    )
    .digest("hex")
}

/** El paciente de la cita en palabras, sin su documento. */
export function patientRefLabel(row: ClinicAppointmentRow): string {
  return "key" in row.patient
    ? `paciente ${row.patient.key}`
    : `paciente con ${row.patient.docType}`
}

/**
 * Lo que se revisa sin la base: claves repetidas y la misma persona dos veces a la misma hora en
 * el plan. Devuelve, por clave, el motivo que deja la cita fuera.
 */
export function checkClinicAppointmentPlan(plan: ClinicAppointmentPlan): Map<string, string> {
  const blocked = new Map<string, string>()
  const seen = new Set<string>()
  const slot = new Map<string, string>()
  for (const row of plan.appointments) {
    if (seen.has(row.key)) {
      blocked.set(row.key, "La clave se repite en el plan: cada cita necesita la suya")
      continue
    }
    seen.add(row.key)
    const who =
      "key" in row.patient
        ? `k:${row.patient.key}`
        : `d:${row.patient.docType}|${row.patient.docNumber.toUpperCase()}`
    const at = `${who}@${row.date}T${row.time}`
    const other = slot.get(at)
    if (other)
      blocked.set(row.key, `El mismo paciente ya tiene la cita ${other} a esa hora en el plan`)
    else slot.set(at, row.key)
  }
  return blocked
}
