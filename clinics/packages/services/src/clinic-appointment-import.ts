/**
 * Cargar las citas de una clínica que se cambia (ADR 0104, el día de corte), desde la
 * administración: el ensayo y la carga por tandas. Recibe el plan que preparó la skill de carga
 * (`clinic-appointment-plan.ts`) y crea cada cita con la operación de siempre, `createAppointment`,
 * con sus reglas de horario, solapes y unidad. Corre con la conexión owner y el contexto de la
 * clínica abierto (`withOrgContext`).
 *
 * Lo que no hace, a propósito:
 * - No avisa «tu cita quedó reservada» (`notice: false`): la persona ya la tenía. Sus
 *   recordatorios son los de siempre, si la clínica tiene «Recordar la cita»: el ensayo dice
 *   cuántos saldrán y por dónde, y la clínica lo aprueba con el plan.
 * - No mueve la oportunidad del paciente (`source: "carga"`) ni pasa por encima del horario o de
 *   otra cita: lo que no cabe se dice como error, con su motivo.
 * - No crea una cita que ya pasó, ni una de quien todavía no entró a la clínica: esa espera a que
 *   acepte su invitación, como su horario, y entra al repetir el mismo plan.
 * - No pisa lo que la clínica ya cambió en la agenda: eso lo decide una persona.
 *
 * Lo que ya entró queda en `clinic_import_row` (tipo `cita`): repetir una tanda o el plan entero
 * no crea otra cita.
 */
import { canAttend } from "@odentia/auth/permissions"
import type { Db } from "@odentia/db"
import { clinicImportRow } from "@odentia/db/schema/admin-imports"
import { appointment, scheduleRoom } from "@odentia/db/schema/agenda"
import { invitation, member, user } from "@odentia/db/schema/auth"
import { patient, serviceCatalog } from "@odentia/db/schema/clinical"
import { contact } from "@odentia/db/schema/crm"
import { branch, orgProfile } from "@odentia/db/schema/org"
import { and, eq, gte, inArray, lt, notInArray, sql } from "drizzle-orm"
import { type AdminActor, writeAdminAudit } from "./admin-core.js"
import { appointmentReminderReach, createAppointment, moveAppointment } from "./appointments.js"
import { zonedTimeToUtc } from "./availability.js"
import {
  type ClinicAppointmentPlan,
  type ClinicAppointmentRow,
  checkClinicAppointmentPlan,
  clinicAppointmentPlanSha256,
  clinicAppointmentRowSha256,
} from "./clinic-appointment-plan.js"
import { foldName } from "./clinic-import-plan.js"
import { notFound, ServiceError, validation } from "./errors.js"
import { findOrgCountry, NEUTRAL_TIMEZONE } from "./locale.js"

/** Citas por tanda: cada tanda es una transacción corta. */
export const CLINIC_APPOINTMENT_BATCH = 100

/**
 * Qué pasa con una cita:
 * - `nueva`: se crea.
 * - `cambia`: ya se cargó y cambió en el archivo; se mueve sin avisar.
 * - `cargada`: ya se cargó igual.
 * - `espera`: quien atiende todavía no entró a la clínica.
 * - `ya_paso`: su hora ya pasó.
 * - `ya_esta`: ya está en la agenda (la clínica la registró a mano).
 * - `decide`: algo no cuadra con la agenda y lo decide una persona.
 * - `error`: no se carga.
 */
export type ClinicAppointmentStatus =
  | "nueva"
  | "cambia"
  | "cargada"
  | "espera"
  | "ya_paso"
  | "ya_esta"
  | "decide"
  | "error"

export interface ClinicAppointmentRowResult {
  key: string
  origin: { file: string; row: number } | null
  status: ClinicAppointmentStatus
  message: string | null
}

export interface ClinicAppointmentTotals {
  nuevas: number
  cambian: number
  cargadas: number
  espera: number
  yaPasaron: number
  yaEstan: number
  decide: number
  errores: number
  fuera: number
}

/** Quien atiende y todavía no entró: cuándo vence su invitación y desde cuándo tiene citas. */
export interface ClinicAppointmentWaiting {
  professional: string
  invitationExpiresAt: string | null
  /** La primera cita suya del plan, en la hora de la sede («2026-12-02 09:00»). */
  firstAppointment: string
  appointments: number
}

/** A cuántos pacientes de las citas nuevas o movidas les llegará el recordatorio, y por dónde. */
export interface ClinicAppointmentReminders {
  whatsapp: number
  correo: number
  /** Sin canal con que llegarle, o con «Recordar la cita» apagada: no le llega. */
  ninguno: number
}

export interface ClinicAppointmentRunResult {
  planSha256: string
  /** Desde dónde sigue la próxima tanda; igual a `total` cuando terminó. */
  next: number
  total: number
  totals: ClinicAppointmentTotals
  /** Solo las citas que no son `nueva`, o que traen algo que decir, en el orden del plan. */
  rows: ClinicAppointmentRowResult[]
  waiting: ClinicAppointmentWaiting[]
  reminders: ClinicAppointmentReminders
}

/** El ensayo y la carga escriben en la agenda de una clínica: solo la administración. */
function requireImportAdmin(actor: AdminActor | null): AdminActor {
  if (!actor) throw new ServiceError("FORBIDDEN", 403, "Se requiere personal de administración")
  if (actor.role !== "admin")
    throw new ServiceError("FORBIDDEN", 403, "Solo un administrador carga datos de una clínica")
  return actor
}

interface Context {
  sha: string
  blocked: Map<string, string>
  branches: Map<string, { id: string; zone: string }>
  rooms: Map<string, string>
  services: Map<string, string>
  /** Correo → persona del equipo que atiende, o el motivo por el que no puede. */
  staff: Map<string, { userId: string } | { problem: string }>
  /** Correo → invitación pendiente (la más nueva). */
  invited: Map<string, Date>
  loaded: Map<
    string,
    { patientId: string; recordId: string; recordVersion: number | null; rowSha256: string | null }
  >
  /** Clave de la carga de pacientes → su ficha; null: entró sin ficha (ya estaba como persona). */
  patientByKey: Map<string, string | null>
}

const roomKey = (branchId: string, name: string) => `${branchId}|${foldName(name)}`
/** El día de un instante en la zona de la sede («02/12/2026»). */
const shortDay = (at: Date, zone: string) =>
  new Intl.DateTimeFormat("es-PE", {
    timeZone: zone,
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(at)
/** El día siguiente a un día del calendario («2026-12-02» → «2026-12-03»). */
const nextDay = (date: string) =>
  new Date(Date.parse(`${date}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)

async function context(tx: Db, orgId: string, plan: ClinicAppointmentPlan): Promise<Context> {
  const country = await findOrgCountry(tx, orgId)
  if (!country) throw notFound("Clínica")
  if (country !== plan.countryCode)
    throw validation(
      `El plan es para ${plan.countryCode} y la clínica es de ${country}: prepáralo con el país de la clínica`,
    )

  const [profile] = await tx
    .select({ timezone: orgProfile.timezone })
    .from(orgProfile)
    .where(eq(orgProfile.organizationId, orgId))
    .limit(1)
  const branchRows = await tx
    .select({ id: branch.id, name: branch.name, timezone: branch.timezone })
    .from(branch)
    .where(and(eq(branch.organizationId, orgId), eq(branch.isActive, true)))
  const branches = new Map(
    branchRows.map((row) => [
      foldName(row.name),
      { id: row.id, zone: row.timezone ?? profile?.timezone ?? NEUTRAL_TIMEZONE },
    ]),
  )
  const roomRows = await tx
    .select({ id: scheduleRoom.id, branchId: scheduleRoom.branchId, name: scheduleRoom.name })
    .from(scheduleRoom)
    .where(and(eq(scheduleRoom.organizationId, orgId), eq(scheduleRoom.isActive, true)))
  const rooms = new Map(roomRows.map((row) => [roomKey(row.branchId, row.name), row.id]))
  const serviceRows = await tx
    .select({ id: serviceCatalog.id, name: serviceCatalog.name })
    .from(serviceCatalog)
    .where(and(eq(serviceCatalog.organizationId, orgId), eq(serviceCatalog.isActive, true)))
  const services = new Map(serviceRows.map((row) => [foldName(row.name), row.id]))

  const emails = [...new Set(plan.appointments.map((row) => row.professional))]
  const staff = new Map<string, { userId: string } | { problem: string }>()
  const invited = new Map<string, Date>()
  if (emails.length) {
    const members = await tx
      .select({ userId: user.id, email: user.email, role: member.role })
      .from(member)
      .innerJoin(user, eq(user.id, member.userId))
      .where(and(eq(member.organizationId, orgId), inArray(sql`lower(${user.email})`, emails)))
    for (const row of members)
      staff.set(
        row.email.toLowerCase(),
        canAttend(row.role)
          ? { userId: row.userId }
          : {
              problem: `${row.email} es del equipo, pero su rol no atiende: cámbialo en Equipo o elige a quien atiende`,
            },
      )
    const invitations = await tx
      .select({ email: invitation.email, expiresAt: invitation.expiresAt, role: invitation.role })
      .from(invitation)
      .where(
        and(
          eq(invitation.organizationId, orgId),
          eq(invitation.status, "pending"),
          inArray(sql`lower(${invitation.email})`, emails),
        ),
      )
    for (const row of invitations) {
      const email = row.email.toLowerCase()
      // Invitada con un rol que no atiende: aunque acepte, no puede tener citas.
      if (row.role && !canAttend(row.role)) {
        if (!staff.has(email))
          staff.set(email, {
            problem: `${row.email} está invitada con un rol que no atiende: cámbialo en Equipo o elige a quien atiende`,
          })
        continue
      }
      const before = invited.get(email)
      if (!before || row.expiresAt > before) invited.set(email, row.expiresAt)
    }
  }

  const loadedRows = await tx
    .select({
      key: clinicImportRow.sourceKey,
      patientId: clinicImportRow.patientId,
      recordId: clinicImportRow.recordId,
      recordVersion: clinicImportRow.recordVersion,
      rowSha256: clinicImportRow.rowSha256,
    })
    .from(clinicImportRow)
    .where(and(eq(clinicImportRow.organizationId, orgId), eq(clinicImportRow.kind, "cita")))
  const loaded = new Map(
    loadedRows.map((row) => [
      row.key,
      {
        patientId: row.patientId as string,
        recordId: row.recordId as string,
        recordVersion: row.recordVersion,
        rowSha256: row.rowSha256,
      },
    ]),
  )

  // El paciente por la clave con que se cargó: por su ficha, que sigue aunque su persona haya
  // pasado a su contacto real.
  const patientKeys = [
    ...new Set(plan.appointments.flatMap((row) => ("key" in row.patient ? [row.patient.key] : []))),
  ]
  const patientByKey = new Map<string, string | null>()
  if (patientKeys.length) {
    const rows = await tx
      .select({ key: clinicImportRow.sourceKey, patientId: patient.id })
      .from(clinicImportRow)
      .leftJoin(
        patient,
        and(
          eq(patient.organizationId, clinicImportRow.organizationId),
          eq(patient.id, clinicImportRow.patientId),
        ),
      )
      .where(
        and(
          eq(clinicImportRow.organizationId, orgId),
          eq(clinicImportRow.kind, "paciente"),
          inArray(clinicImportRow.sourceKey, patientKeys),
        ),
      )
    for (const row of rows) patientByKey.set(row.key, row.patientId ?? null)
  }

  return {
    sha: clinicAppointmentPlanSha256(plan),
    blocked: checkClinicAppointmentPlan(plan),
    branches,
    rooms,
    services,
    staff,
    invited,
    loaded,
    patientByKey,
  }
}

async function patientOf(
  tx: Db,
  orgId: string,
  ctx: Context,
  row: ClinicAppointmentRow,
): Promise<string | { problem: string }> {
  if ("key" in row.patient) {
    const found = ctx.patientByKey.get(row.patient.key)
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
    .innerJoin(
      patient,
      and(eq(patient.organizationId, contact.organizationId), eq(patient.personId, contact.id)),
    )
    .where(
      and(
        eq(contact.organizationId, orgId),
        eq(contact.docType, row.patient.docType),
        eq(sql`upper(${contact.docNumber})`, row.patient.docNumber.toUpperCase()),
      ),
    )
    .limit(2)
  if (owners.length === 1) return owners[0]!.id
  if (owners.length > 1)
    return { problem: "Ese documento es de dos fichas: decide a quién es la cita" }
  return {
    problem: `Nadie en la clínica tiene ese ${row.patient.docType}: carga primero al paciente`,
  }
}

/**
 * Lo que pasa con las citas `plan.appointments[from, from + count)`. En `cargar` cada cita va en
 * su propio punto de guardado: si una no cabe, las demás siguen y la que no entró se dice. El
 * ensayo es lo mismo con todo el plan, en una transacción que quien llama deshace.
 */
export async function runClinicAppointmentImport(
  tx: Db,
  orgId: string,
  actor: AdminActor | null,
  plan: ClinicAppointmentPlan,
  options: { mode: "ensayo" | "cargar"; from?: number },
): Promise<ClinicAppointmentRunResult> {
  const staffActor = requireImportAdmin(actor)
  // Una carga de citas de la clínica a la vez: otra que llega espera a que esta termine, y lee
  // lo que esta dejó (sin decir «ya está» de lo que la primera acaba de crear).
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtext(${`clinic_import:${orgId}`}), hashtext('cita'))`,
  )
  const ctx = await context(tx, orgId, plan)
  const total = plan.appointments.length
  const from = options.mode === "ensayo" ? 0 : (options.from ?? 0)
  if (!Number.isInteger(from) || from < 0 || from > total)
    throw validation("La tanda no está en el plan")
  const slice = plan.appointments.slice(
    from,
    options.mode === "ensayo" ? total : from + CLINIC_APPOINTMENT_BATCH,
  )
  const totals: ClinicAppointmentTotals = {
    nuevas: 0,
    cambian: 0,
    cargadas: 0,
    espera: 0,
    yaPasaron: 0,
    yaEstan: 0,
    decide: 0,
    errores: 0,
    fuera: from === 0 ? plan.omitted.length : 0,
  }
  const rows: ClinicAppointmentRowResult[] = []
  const waiting = new Map<string, ClinicAppointmentWaiting>()
  const reminded = new Map<string, keyof ClinicAppointmentReminders>()
  const now = Date.now()
  /** Las citas que ya trajo la carga, también las de esta pasada. */
  const loadedIds = [...ctx.loaded.values()].map((done) => done.recordId)

  const say = (
    row: ClinicAppointmentRow,
    status: ClinicAppointmentStatus,
    message: string | null = null,
  ) => {
    const key = (
      {
        nueva: "nuevas",
        cambia: "cambian",
        cargada: "cargadas",
        espera: "espera",
        ya_paso: "yaPasaron",
        ya_esta: "yaEstan",
        decide: "decide",
        error: "errores",
      } as const
    )[status]
    totals[key]++
    if (status !== "nueva" || message)
      rows.push({ key: row.key, origin: row.origin ?? null, status, message })
  }
  const remember = async (patientId: string) => {
    if (reminded.has(patientId)) return
    const reach = await appointmentReminderReach(tx, orgId, patientId)
    reminded.set(patientId, reach?.via ?? "ninguno")
  }

  for (const row of slice) {
    const blocked = ctx.blocked.get(row.key)
    if (blocked) {
      say(row, "error", blocked)
      continue
    }
    const place = ctx.branches.get(foldName(row.branch))
    if (!place) {
      say(
        row,
        "error",
        `No hay una sede «${row.branch}» en la clínica: escribe el nombre que tiene en la configuración`,
      )
      continue
    }
    const startsAt = zonedTimeToUtc(
      row.date,
      Number(row.time.slice(0, 2)) * 60 + Number(row.time.slice(3, 5)),
      place.zone,
    )
    const endsAt = new Date(startsAt.getTime() + row.durationMin * 60_000)
    const sha = clinicAppointmentRowSha256(row)
    const done = ctx.loaded.get(row.key)
    if (done && done.rowSha256 === sha) {
      say(row, "cargada")
      continue
    }
    if (startsAt.getTime() < now) {
      say(
        row,
        done ? "decide" : "ya_paso",
        done ? "Ya se cargó y su hora nueva ya pasó: decide en la agenda" : null,
      )
      continue
    }

    const who = ctx.staff.get(row.professional)
    if (!who) {
      const expires = ctx.invited.get(row.professional)
      if (expires === undefined) {
        say(
          row,
          "error",
          `${row.professional} no es del equipo ni tiene una invitación: cárgalo primero en la configuración`,
        )
        continue
      }
      const at = `${row.date} ${row.time}`
      const wait = waiting.get(row.professional)
      if (!wait)
        waiting.set(row.professional, {
          professional: row.professional,
          invitationExpiresAt: expires.toISOString(),
          firstAppointment: at,
          appointments: 1,
        })
      else {
        wait.appointments++
        if (at < wait.firstAppointment) wait.firstAppointment = at
      }
      say(
        row,
        "espera",
        expires.getTime() < now
          ? `Espera a ${row.professional}: su invitación venció el ${shortDay(expires, place.zone)}; reenvíala cargando otra vez la configuración`
          : `Espera a que ${row.professional} acepte su invitación (vence el ${shortDay(expires, place.zone)})`,
      )
      continue
    }
    if ("problem" in who) {
      say(row, "error", who.problem)
      continue
    }
    const roomId = row.room ? ctx.rooms.get(roomKey(place.id, row.room)) : undefined
    if (row.room && !roomId) {
      say(
        row,
        "error",
        `La sede «${row.branch}» no tiene «${row.room}»: escribe el nombre que tiene en la configuración`,
      )
      continue
    }
    const found = await patientOf(tx, orgId, ctx, row)
    if (typeof found !== "string") {
      say(row, "error", found.problem)
      continue
    }
    const patientId = found
    const serviceId = row.service ? ctx.services.get(foldName(row.service)) : undefined

    // Ya cargada y cambió en el archivo: se mueve si la clínica no la tocó.
    if (done) {
      const [current] = await tx
        .select({
          version: appointment.version,
          status: appointment.status,
          branchId: appointment.branchId,
        })
        .from(appointment)
        .where(and(eq(appointment.organizationId, orgId), eq(appointment.id, done.recordId)))
        .limit(1)
      if (!current || (current.status !== "programada" && current.status !== "confirmada")) {
        say(
          row,
          "decide",
          "Ya se cargó y la clínica la cerró o la borró: decide si hace falta otra",
        )
        continue
      }
      if (current.version !== done.recordVersion) {
        say(row, "decide", "La clínica ya la cambió en la agenda: no se pisa; decide a mano")
        continue
      }
      if (current.branchId !== place.id) {
        say(row, "decide", "Cambió de sede en el archivo: muévela a mano en la agenda")
        continue
      }
      if (done.patientId !== patientId) {
        say(row, "decide", "Cambió de paciente en el archivo: decide en la agenda cuál queda")
        continue
      }
      try {
        await tx.transaction(async (sp) => {
          const moved = await moveAppointment(
            sp,
            orgId,
            staffActor.userId,
            done.recordId,
            {
              expectedVersion: current.version,
              startsAt: startsAt.toISOString(),
              endsAt: endsAt.toISOString(),
              professionalUserId: who.userId,
              ...(roomId ? { roomId } : {}),
              // Confirmada en el sistema anterior a su hora nueva: sigue confirmada, sin volver a pedirlo.
              stillConfirmed: row.status === "confirmada",
            },
            { notice: false, requested: true },
          )
          await sp
            .update(clinicImportRow)
            .set({ rowSha256: sha, recordVersion: moved.version, planSha256: ctx.sha })
            .where(
              and(
                eq(clinicImportRow.organizationId, orgId),
                eq(clinicImportRow.kind, "cita"),
                eq(clinicImportRow.sourceKey, row.key),
              ),
            )
        })
        say(row, "cambia")
        await remember(patientId)
      } catch (error) {
        if (!(error instanceof ServiceError)) throw error
        say(row, "error", error.message)
      }
      continue
    }

    // La clínica ya la registró a mano: el mismo paciente ese día, con quien atiende o con otra
    // persona del equipo (recepción reasigna las citas de quien todavía no entró).
    const dayStart = zonedTimeToUtc(row.date, 0, place.zone)
    const dayEnd = zonedTimeToUtc(nextDay(row.date), 0, place.zone)
    const [same] = await tx
      .select({
        startsAt: appointment.startsAt,
        professionalUserId: appointment.professionalUserId,
      })
      .from(appointment)
      .where(
        and(
          eq(appointment.organizationId, orgId),
          eq(appointment.patientId, patientId),
          inArray(appointment.status, ["programada", "confirmada"]),
          // Las que trajo esta carga no cuentan: dos citas del archivo el mismo día entran las dos.
          ...(loadedIds.length ? [notInArray(appointment.id, loadedIds)] : []),
          gte(appointment.startsAt, dayStart),
          lt(appointment.startsAt, dayEnd),
        ),
      )
      .limit(1)
    if (same) {
      if (same.startsAt.getTime() === startsAt.getTime() && same.professionalUserId === who.userId)
        say(row, "ya_esta")
      else {
        const local = new Intl.DateTimeFormat("es", {
          timeZone: place.zone,
          hour: "2-digit",
          minute: "2-digit",
          hourCycle: "h23",
        }).format(same.startsAt)
        say(
          row,
          "decide",
          same.professionalUserId === who.userId
            ? `Ya tiene cita ese día a las ${local} con quien atiende: decide cuál queda`
            : `Ya tiene cita ese día a las ${local} con otra persona del equipo: decide cuál queda`,
        )
      }
      continue
    }

    try {
      await tx.transaction(async (sp) => {
        const created = await createAppointment(
          sp,
          orgId,
          staffActor.userId,
          {
            branchId: place.id,
            patientId,
            professionalUserId: who.userId,
            ...(roomId ? { roomId } : {}),
            ...(serviceId ? { serviceId } : {}),
            startsAt: startsAt.toISOString(),
            durationMin: row.durationMin,
            status: row.status,
            ...(row.reason ? { reason: row.reason } : {}),
            source: "carga",
            notice: false,
            // Una cita traída no se une sola a un tratamiento: el plan anterior no se carga.
            planItemIds: [],
          },
          { requested: true },
        )
        await sp.insert(clinicImportRow).values({
          organizationId: orgId,
          kind: "cita",
          sourceKey: row.key,
          patientId,
          recordId: created.id,
          recordVersion: created.version,
          rowSha256: sha,
          outcome: "creada",
          planSha256: ctx.sha,
          originFile: row.origin?.file ?? null,
          originRow: row.origin?.row ?? null,
          createdBy: staffActor.userId,
        })
        loadedIds.push(created.id)
      })
      say(
        row,
        "nueva",
        row.service && !serviceId
          ? `No hay un servicio «${row.service}»: va sin servicio, con su motivo`
          : null,
      )
      await remember(patientId)
    } catch (error) {
      if (!(error instanceof ServiceError)) throw error
      say(row, "error", error.message)
    }
  }

  // Lo que se cargó antes y ya no está en el archivo: si la clínica la canceló en su sistema
  // anterior, aquí sigue en pie y con sus recordatorios. Se dice una vez, en la primera tanda.
  if (from === 0) {
    const inPlan = new Set(plan.appointments.map((row) => row.key))
    const gone = [...ctx.loaded].filter(([key]) => !inPlan.has(key))
    if (gone.length) {
      const standing = await tx
        .select({ id: appointment.id })
        .from(appointment)
        .where(
          and(
            eq(appointment.organizationId, orgId),
            inArray(
              appointment.id,
              gone.map(([, done]) => done.recordId),
            ),
            inArray(appointment.status, ["programada", "confirmada"]),
            gte(appointment.startsAt, new Date(now)),
          ),
        )
      const open = new Set(standing.map((row) => row.id))
      for (const [key, done] of gone) {
        if (!open.has(done.recordId)) continue
        totals.decide++
        rows.push({
          key,
          origin: null,
          status: "decide",
          message:
            "Se cargó antes y ya no está en el archivo (¿la cancelaron o cambió de clave?): revísala en la agenda",
        })
      }
    }
  }

  const reminders: ClinicAppointmentReminders = { whatsapp: 0, correo: 0, ninguno: 0 }
  for (const via of reminded.values()) reminders[via]++
  const next = from + slice.length
  if (options.mode === "cargar") {
    const { fuera: _fuera, ...done } = totals
    await writeAdminAudit(tx, staffActor, {
      action: "org.data_import",
      organizationId: orgId,
      metadata: { kind: "citas", planSha256: ctx.sha, from, to: next, total, ...done },
    })
  }
  return {
    planSha256: ctx.sha,
    next,
    total,
    totals,
    rows,
    waiting: [...waiting.values()],
    reminders,
  }
}
