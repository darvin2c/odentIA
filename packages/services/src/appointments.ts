/**
 * Agenda operativa: reserva real de citas. La exclusión anti-solapamiento la
 * impone PostgreSQL (EXCLUDE en `0001_base_reglas.sql`); aquí se valida pertenencia al
 * tenant, horario del profesional en la sede, bloqueos/ausencias y se mapea
 * el conflicto. Comparte invariantes con availability.ts (misma validación
 * que usa la consulta de huecos, para que agentes y portal no calculen por
 * su cuenta). Toda función recibe `tx: Db` ya contextualizado.
 */
import { ATTENDING_ROLES } from "@odentia/auth/permissions"
import { showsSession } from "@odentia/clinical"
import type { Db } from "@odentia/db"
import {
  APPOINTMENT_STATUSES,
  type AppointmentStatus,
  appointment,
  scheduleRoom,
} from "@odentia/db/schema/agenda"
import { member, user } from "@odentia/db/schema/auth"
import { scheduleBlock } from "@odentia/db/schema/availability"
import {
  appointmentPlanItem,
  clinicalFollowUp,
  encounter,
  patient,
  patientContact,
  serviceCatalog,
  treatmentPlanItem,
} from "@odentia/db/schema/clinical"
import { channelConnection, contact, conversation } from "@odentia/db/schema/crm"
import { auditEvent, branch, orgProfile } from "@odentia/db/schema/org"
import { saasAction } from "@odentia/db/schema/saas-billing"
import { and, asc, desc, eq, gt, gte, inArray, isNotNull, lt, ne, or, sql } from "drizzle-orm"
import { alias } from "drizzle-orm/pg-core"
import { requireCanAttend } from "./attending.js"
import {
  appointmentConfirmationPlan,
  type AppointmentNotice,
  type ConfirmationPlan,
  appointmentRemindersVia,
  cancelPendingForAppointment,
  enqueueAppointmentNotice,
  invalidateAppointmentTokens,
  preferredContact,
  rescheduleAppointmentReminders,
  restartAppointmentReminders,
  restoreAppointmentReminders,
} from "./automation.js"
import { appointmentConflict, exclusionTarget, validateAvailability } from "./availability.js"
import { type PhoneWhatsApp, phoneWhatsAppState } from "./contacts.js"
import { TEST_KEEP_MS } from "./conversation-state.js"
import {
  branchNotFound,
  invalidField,
  isExclusionViolation,
  notFound,
  roomNotFound,
  ServiceError,
  validation,
} from "./errors.js"
import { looksLikeId } from "./ids.js"
import { findOrgLocale, NEUTRAL_TIMEZONE, roomWord } from "./locale.js"
import { advanceForAppointment, returnForCancelledAppointment } from "./opportunities.js"
import { joinPatientPerson, patientPerson } from "./patient-identity.js"
import { listPatients } from "./patients.js"
import { scheduledItems } from "./plan-next.js"
import {
  countAgendaUpgrade,
  countRecoveredAppointment,
  refreshConversationTier,
} from "./saas-actions.js"
import { foldedWordsMatch } from "./search-text.js"
import { attendingRule } from "./specialties.js"
import {
  canBookAnother,
  controlWindowStart,
  sessionCountsOf,
  sessionsDoneSql,
  standingForSql,
  TO_SCHEDULE_STATUSES,
} from "./to-schedule.js"
import { createWorkspaceNotification } from "./workspace.js"

function conflict(code: string, message: string): ServiceError {
  return new ServiceError(code, 409, message)
}

/** Aviso en vivo para el stream del home (`org_events`): solo `{ orgId, kind, at }`, sin datos clínicos. */
async function notify(tx: Db, payload: { orgId: string; kind: string; at: string }): Promise<void> {
  await tx.execute(sql`select pg_notify('org_events', ${JSON.stringify(payload)})`)
}

/**
 * `appointment.updated` cuando lo que cambia el momento de una cita viene de
 * otra operación (abrir su atención): la Agenda e Inicio se refrescan solos.
 */
export async function notifyAppointmentChanged(tx: Db, orgId: string): Promise<void> {
  await notify(tx, { orgId, kind: "appointment.updated", at: new Date().toISOString() })
}

/**
 * Lo que pasa con la persona en su cita, dicho una sola vez para toda la
 * aplicación (ADR 0032). Sale del estado guardado, de la hora de llegada y de
 * la atención unida a la cita: «llegó» y «en atención» no se guardan como
 * estado. Los nombres en pantalla los pone la interfaz con estas claves.
 */
export const APPOINTMENT_VISITS = [
  "por_confirmar",
  "confirmada",
  "sin_cerrar",
  "llego",
  "en_atencion",
  "atendida",
  "no_vino",
  "cancelada",
] as const
export type AppointmentVisit = (typeof APPOINTMENT_VISITS)[number]

/**
 * Correspondencia con HL7 FHIR R5, escrita una vez: `Appointment.status`, el
 * `participantStatus` de la persona cuando la cita está reservada y, en
 * atención, `Encounter.status`. «Confirmada» no es un estado de la cita en
 * FHIR sino la respuesta de la persona (`accepted`); se conserva como estado
 * porque recepción trabaja con él a diario. `checked-in` se une a «llegó»: en
 * una clínica no hay un trámite de admisión distinto de llegar.
 */
export const APPOINTMENT_VISIT_FHIR: Record<
  AppointmentVisit,
  { appointment: "booked" | "arrived" | "fulfilled" | "noshow" | "cancelled"; participant?: "needs-action" | "accepted"; encounter?: "in-progress" }
> = {
  por_confirmar: { appointment: "booked", participant: "needs-action" },
  confirmada: { appointment: "booked", participant: "accepted" },
  // Su hora pasó y nadie dijo qué pasó: en FHIR sigue reservada hasta que se cierre.
  sin_cerrar: { appointment: "booked" },
  llego: { appointment: "arrived" },
  en_atencion: { appointment: "arrived", encounter: "in-progress" },
  atendida: { appointment: "fulfilled" },
  no_vino: { appointment: "noshow" },
  cancelada: { appointment: "cancelled" },
}

/**
 * El momento de la cita a partir de lo guardado: estado, llegada, atención unida
 * (no anulada) y, para «sin cerrar», su hora de fin frente a `now`. «Sin cerrar»
 * es la cita en pie cuya hora terminó sin llegada ni atención: nadie dijo si vino.
 * Así se llama en toda la aplicación; «por confirmar» y «confirmada» solo existen
 * antes de que termine su hora.
 */
export function appointmentVisit(input: {
  status: string
  arrivedAt: Date | string | null
  encounterStatus: string | null
  endsAt: Date | string
  now?: Date
  /**
   * Con su inicio y la zona de su sede, una llegada de un día anterior sin atención
   * también está sin cerrar: llegó, pero nadie dijo qué se hizo.
   */
  startsAt?: Date | string
  timeZone?: string | null
}): AppointmentVisit {
  if (input.status === "cancelada") return "cancelada"
  if (input.status === "no_asistio") return "no_vino"
  if (input.status === "atendida") return "atendida"
  if (input.encounterStatus === "borrador") return "en_atencion"
  if (input.arrivedAt) {
    const now = input.now ?? new Date()
    const before =
      input.startsAt && input.timeZone && !input.encounterStatus
        ? localDay(new Date(input.startsAt), input.timeZone) < localDay(now, input.timeZone)
        : false
    return before ? "sin_cerrar" : "llego"
  }
  if (new Date(input.endsAt).getTime() <= (input.now ?? new Date()).getTime()) return "sin_cerrar"
  return input.status === "confirmada" ? "confirmada" : "por_confirmar"
}

/**
 * La atención unida a la cita, sin nada de la historia: cuál es, quién la lleva
 * y cuándo empezó o terminó. Es un hecho de la agenda («En atención con la
 * Dra. Ana desde 10:06»): la ve quien ve la agenda.
 */
export interface AppointmentEncounterRef {
  id: string
  status: "borrador" | "finalizada"
  startedAt: string
  endedAt: string | null
  professionalUserId: string
  professionalName: string
}

export interface AppointmentItem {
  id: string
  branchId: string
  patientId: string
  patientName: string
  professionalUserId: string
  professionalName: string
  roomId: string
  roomName: string
  serviceId: string | null
  serviceName: string | null
  startsAt: string
  endsAt: string
  durationMin: number
  status: AppointmentStatus
  reason: string | null
  source: string
  conversationId: string | null
  version: number
  /** Cuándo llegó la persona; null si nadie lo marcó. */
  arrivedAt: string | null
  /** El momento de la cita (`appointmentVisit`). */
  visit: AppointmentVisit
  /** La atención unida a la cita, abierta o cerrada; null sin atención. */
  encounter: AppointmentEncounterRef | null
  /**
   * Solo al reservar, mover o cancelar: si el agente le avisará a la persona
   * («Recordar la cita») y, si no, por qué. Ausente en las lecturas.
   */
  notice?: AppointmentNotice
  /**
   * Cita de prueba (ADR 0094): de qué prueba salió, quién la hizo en «Probar»
   * (nulo en la del chat web) y cuándo se borra sola. Null en una cita real.
   */
  test: { conversationId: string | null; byUserId: string | null; byName: string | null; deletesAt: string | null } | null
  /**
   * En qué sesión va cada tratamiento que la cita lleva (`appointmentSessionsOf`):
   * «Endodoncia · sesión 2 de 2». Solo en las lecturas (`listAppointments`,
   * `getAppointment`); vacío si no lleva ninguno de varias sesiones.
   */
  sessions: AppointmentSession[]
  /**
   * Solo al reservar: los controles que se pidieron en esta cita y no se sumaron porque su día no
   * cae en su ventana (desde `from`, `YYYY-MM-DD`); siguen por reservar (decisión B3 del 10 nov).
   */
  controlsLeftOut?: Array<{ id: string; title: string; from: string }>
  /**
   * Todo lo que se le sumó y aún no se hizo, también lo de una sola sesión (la resina sumada a su
   * consulta, QA del 10 nov, M3): la cabecera, Citas y el cajón dicen «Consulta y Resina 36».
   */
  brings?: Array<{ planItemId: string; title: string }>
  /**
   * Los minutos que suele pedir lo que lleva (su servicio y cada tratamiento sumado), cuando son
   * más que los reservados: «Reservada 30 min; lo que lleva necesita unos 90». Null si alcanza.
   */
  needsMinutes?: number | null
  /**
   * Lo que llevaba y ya se terminó, cuando no le queda nada por hacer (ni tratamiento ni control):
   * «Corona». La cita quedó sin objeto y la ficha, Inicio y la Agenda lo dicen hasta que se use para
   * otra cosa o se libere (QA del 10 nov, M1). Null si le queda algo.
   */
  doneFor?: string | null
  /** Su servicio era el de un tratamiento que ya se terminó: no se nombra como lo que viene a hacer. */
  serviceDone?: boolean
}

/**
 * La sesión que viene a hacer una cita, calculada (no se guarda): `n` son las
 * sesiones hechas del tratamiento sin la atención de esta cita, más las citas en
 * pie que lo llevan y empiezan antes, más esta; `m`, las previstas. Solo se dice
 * si `m` > 1 o si ya va por una de más (`showsSession`).
 */
export interface AppointmentSession {
  planItemId: string
  title: string
  n: number
  m: number
}

export interface ScheduleResources {
  branchId: string
  branchName: string
  timeZone: string
  /** Minutos de una cita regular en la sede (sin servicio). */
  defaultDurationMin: number
  /** Quienes pueden atender; el rol separa a quien atiende de oficio de quien dirige. */
  professionals: Array<{ id: string; label: string; role: string }>
  rooms: Array<{ id: string; label: string }>
}

/** Sede explícita o la primera activa; la zona es branch ?? organización. */
async function resolveBranch(tx: Db, orgId: string, branchId?: string) {
  const conditions = [eq(branch.organizationId, orgId), eq(branch.isActive, true)]
  if (branchId) conditions.push(eq(branch.id, branchId))
  const [row] = await tx
    .select({
      id: branch.id,
      name: branch.name,
      timezone: branch.timezone,
      orgTimezone: orgProfile.timezone,
      defaultMinutes: branch.appointmentDefaultMinutes,
    })
    .from(branch)
    .leftJoin(orgProfile, eq(orgProfile.organizationId, branch.organizationId))
    .where(and(...conditions))
    // La primera sede es la misma en todo el servidor: la más antigua y, con el mismo instante, la de menor id.
    .orderBy(asc(branch.createdAt), asc(branch.id))
    .limit(1)
  if (!row) {
    if (branchId) throw branchNotFound()
    throw new ServiceError("NOT_FOUND", 404, "No hay ninguna sede activa")
  }
  return { ...row, timeZone: row.timezone ?? row.orgTimezone ?? NEUTRAL_TIMEZONE }
}

/** El mismo error, dicho junto a su dato del cuerpo (`roomId`, `serviceId`…). */
function onField(error: ServiceError, field: string): ServiceError {
  return new ServiceError(error.code, error.status, error.message, { [field]: error.message })
}

async function requireRoom(tx: Db, orgId: string, roomId: string, branchId?: string) {
  const conditions = [
    eq(scheduleRoom.organizationId, orgId),
    eq(scheduleRoom.id, roomId),
    eq(scheduleRoom.isActive, true),
  ]
  if (branchId) conditions.push(eq(scheduleRoom.branchId, branchId))
  const [row] = await tx
    .select({ id: scheduleRoom.id, branchId: scheduleRoom.branchId })
    .from(scheduleRoom)
    .where(and(...conditions))
    .limit(1)
  if (!row) throw onField(roomNotFound((await roomWord(tx, orgId)).one), "roomId")
  return row
}

async function requireAppointmentPatient(tx: Db, orgId: string, patientId: string) {
  const [row] = await tx
    .select({ id: patient.id })
    .from(patient)
    .where(and(eq(patient.organizationId, orgId), eq(patient.id, patientId)))
    .limit(1)
  if (!row) throw onField(notFound("Paciente"), "patientId")
}

/** Servicio activo del tenant; su nombre se congela en la cita. */
async function requireService(tx: Db, orgId: string, serviceId: string) {
  const [row] = await tx
    .select({
      id: serviceCatalog.id,
      name: serviceCatalog.name,
      durationMin: serviceCatalog.durationMin,
    })
    .from(serviceCatalog)
    .where(
      and(
        eq(serviceCatalog.organizationId, orgId),
        eq(serviceCatalog.id, serviceId),
        eq(serviceCatalog.isActive, true),
      ),
    )
    .limit(1)
  if (!row) throw onField(notFound("Servicio"), "serviceId")
  return row
}

async function requireAppointment(tx: Db, orgId: string, id: string, options: { lock?: boolean } = {}) {
  if (!looksLikeId(id)) throw notFound("Cita")
  const query = tx
    .select()
    .from(appointment)
    .where(and(eq(appointment.organizationId, orgId), eq(appointment.id, id)))
    .limit(1)
  const [row] = options.lock ? await query.for("update") : await query
  if (!row) throw notFound("Cita")
  return row
}

/** Zona de la sede de la cita o, si la sede no tiene, la de la clínica. */
async function branchZone(tx: Db, orgId: string, branchId: string): Promise<string> {
  const [row] = await tx
    .select({ timezone: branch.timezone, orgTimezone: orgProfile.timezone })
    .from(branch)
    .leftJoin(orgProfile, eq(orgProfile.organizationId, branch.organizationId))
    .where(and(eq(branch.organizationId, orgId), eq(branch.id, branchId)))
    .limit(1)
  return row?.timezone ?? row?.orgTimezone ?? NEUTRAL_TIMEZONE
}

/** Día local («2026-10-16») de un instante en una zona IANA. */
function localDay(at: Date, timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone, year: "numeric", month: "2-digit", day: "2-digit" }).format(at)
}

/** La atención unida a la cita que no está anulada (a lo sumo una), sin nada de la historia. */
async function linkedEncounter(tx: Db, orgId: string, appointmentId: string) {
  const [row] = await tx
    .select({ id: encounter.id, status: encounter.status })
    .from(encounter)
    .where(
      and(
        eq(encounter.organizationId, orgId),
        eq(encounter.appointmentId, appointmentId),
        ne(encounter.status, "anulada"),
      ),
    )
    .limit(1)
  return row ?? null
}

/**
 * Las citas que ya tienen su atención (no anulada): a esas no se les suma nada, porque lo que se
 * hace hoy se registra en la atención. La misma regla para «Sumar a su cita» en el servidor
 * (`setAppointmentPlanItems`) y para ofrecerlo en «Qué sigue» (QA del 18 nov, novato 7: se
 * ofrecía y respondía 409).
 */
export async function appointmentsInAttention(tx: Db, orgId: string, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set()
  const rows = await tx
    .select({ appointmentId: encounter.appointmentId })
    .from(encounter)
    .where(
      and(
        eq(encounter.organizationId, orgId),
        inArray(encounter.appointmentId, [...ids]),
        ne(encounter.status, "anulada"),
      ),
    )
  return new Set(rows.flatMap((row) => (row.appointmentId ? [row.appointmentId] : [])))
}

function parseInstant(value: string, field: string): Date {
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) throw validation(`${field} debe ser una fecha ISO válida`)
  return date
}

function assertStatus(status: string): AppointmentStatus {
  if (!(APPOINTMENT_STATUSES as readonly string[]).includes(status)) {
    throw validation(`Estado inválido: ${status}`)
  }
  return status as AppointmentStatus
}

async function audit(
  tx: Db,
  orgId: string,
  actorUserId: string | null,
  action: string,
  id: string,
  metadata?: Record<string, unknown>,
) {
  await tx.insert(auditEvent).values({
    organizationId: orgId,
    actorUserId,
    action,
    entity: "appointment",
    entityId: id,
    metadata,
  })
}

/** Quien lleva la atención unida a la cita (otro alias de `user`). */
const encounterProfessional = alias(user, "encounter_professional")
/** La prueba de la que salió una cita de prueba y quién la abrió en «Probar». */
const testConversation = alias(conversation, "test_conversation")
const testAuthor = alias(user, "test_author")

/** La cita con sus nombres y su atención no anulada (a lo sumo una: índice único). */
function appointmentRows(tx: Db, orgId: string) {
  return tx
    .select({
      appointment,
      patientName: patientPerson.displayName,
      professionalName: user.name,
      roomName: scheduleRoom.name,
      encounter: {
        id: encounter.id,
        status: encounter.status,
        startedAt: encounter.startedAt,
        endedAt: encounter.endedAt,
        professionalUserId: encounter.professionalUserId,
      },
      encounterProfessionalName: encounterProfessional.name,
      // La zona de su sede (o de la clínica): una llegada de otro día sin atención está sin cerrar.
      timeZone: sql<string | null>`coalesce((select b.timezone from branch b where b.id = ${appointment.branchId}), (select op.timezone from org_profile op where op.organization_id = ${appointment.organizationId}))`,
      testCreatedAt: testConversation.createdAt,
      testByUserId: testConversation.testByUserId,
      testByName: testAuthor.name,
    })
    .from(appointment)
    .innerJoin(
      patient,
      and(eq(patient.organizationId, orgId), eq(patient.id, appointment.patientId)),
    )
    .innerJoin(patientPerson, joinPatientPerson(patientPerson))
    .innerJoin(user, eq(user.id, appointment.professionalUserId))
    .innerJoin(scheduleRoom, eq(scheduleRoom.id, appointment.roomId))
    .leftJoin(
      encounter,
      and(
        eq(encounter.organizationId, appointment.organizationId),
        eq(encounter.appointmentId, appointment.id),
        ne(encounter.status, "anulada"),
      ),
    )
    .leftJoin(encounterProfessional, eq(encounterProfessional.id, encounter.professionalUserId))
    .leftJoin(
      testConversation,
      and(
        eq(testConversation.organizationId, appointment.organizationId),
        eq(testConversation.id, appointment.conversationId),
        eq(testConversation.isTest, true),
      ),
    )
    .leftJoin(testAuthor, eq(testAuthor.id, testConversation.testByUserId))
}

/** El paciente de una cita, para la guarda de su historia bloqueada (404 si no existe). */
export async function appointmentPatientId(tx: Db, orgId: string, id: string): Promise<string> {
  if (!looksLikeId(id)) throw notFound("Cita")
  const [row] = await tx
    .select({ patientId: appointment.patientId })
    .from(appointment)
    .where(and(eq(appointment.organizationId, orgId), eq(appointment.id, id)))
    .limit(1)
  if (!row) throw notFound("Cita")
  return row.patientId
}

export async function getAppointment(tx: Db, orgId: string, id: string): Promise<AppointmentItem> {
  if (!looksLikeId(id)) throw notFound("Cita")
  const [row] = await appointmentRows(tx, orgId)
    .where(and(eq(appointment.organizationId, orgId), eq(appointment.id, id)))
    .limit(1)
  if (!row) throw notFound("Cita")
  const item = toItem(row)
  const what = await appointmentLoadOf(tx, orgId, [item])
  item.sessions = what.sessions.get(item.id) ?? []
  item.brings = what.brings.get(item.id) ?? []
  item.needsMinutes = what.needs.get(item.id) ?? null
  item.doneFor = what.doneFor.get(item.id) ?? null
  item.serviceDone = what.serviceDone.has(item.id)
  return item
}

/**
 * La sesión de cada tratamiento que llevan esas citas, en una sola consulta.
 * Solo citas en pie (programadas o confirmadas) sin atención firmada: una
 * atendida ya no «viene a hacer» nada. Las sesiones hechas y las citas en pie
 * siguen las reglas de `to-schedule.ts`; dos citas a la misma hora se ordenan
 * por su id, para que no digan las dos «sesión 2».
 */
export async function appointmentSessionsOf(
  tx: Db,
  orgId: string,
  appointmentIds: readonly string[],
): Promise<Map<string, AppointmentSession[]>> {
  return (await appointmentLinesOf(tx, orgId, appointmentIds)).sessions
}

/**
 * Lo que lleva cada cita: la sesión de cada tratamiento de varias (`sessions`) y todo lo que aún
 * no se hizo (`brings`), con los minutos que suele pedir cada uno. Lo ya realizado o cancelado no
 * cuenta: la cita reservada para la sesión 2 que se hizo antes ya no decía «sesión 3 (2
 * previstas)» (QA del 10 nov, M1).
 */
async function appointmentLinesOf(
  tx: Db,
  orgId: string,
  appointmentIds: readonly string[],
): Promise<{
  sessions: Map<string, AppointmentSession[]>
  brings: Map<
    string,
    Array<{ planItemId: string; title: string; serviceId: string | null; minutes: number | null; defaultMinutes: number | null }>
  >
}> {
  const out = new Map<string, AppointmentSession[]>()
  const brings = new Map<
    string,
    Array<{ planItemId: string; title: string; serviceId: string | null; minutes: number | null; defaultMinutes: number | null }>
  >()
  const ids = [...new Set(appointmentIds)]
  if (ids.length === 0) return { sessions: out, brings }
  const item = { id: sql`session_item.id`, organizationId: sql`session_item.organization_id` }
  const rows = await tx.execute<{
    appointment_id: string
    plan_item_id: string
    title: string
    done: number
    before: number
    m: number
    service_id: string | null
    minutes: number | null
    default_minutes: number | null
  }>(sql`
    select session_link.appointment_id, session_item.id as plan_item_id, session_item.title,
      session_item.planned_sessions as m, session_item.service_id,
      (select s.duration_min from service_catalog s where s.organization_id = session_item.organization_id
        and s.id = session_item.service_id) as minutes,
      -- Lo sumado sin duración cuenta lo que dura una cita de su sede, no cero (QA del 10 nov, M5).
      (select b.appointment_default_minutes from branch b where b.organization_id = session_appointment.organization_id
        and b.id = session_appointment.branch_id) as default_minutes,
      ${sessionsDoneSql(item, sql`session_appointment.id`)} as done,
      (select count(*)::int from appointment_plan_item earlier_link
        join appointment earlier on earlier.organization_id = earlier_link.organization_id and earlier.id = earlier_link.appointment_id
        where earlier_link.organization_id = session_item.organization_id and earlier_link.plan_item_id = session_item.id
          and earlier.id <> session_appointment.id
          and (earlier.starts_at, earlier.id) < (session_appointment.starts_at, session_appointment.id)
          and ${standingForSql(
            {
              id: sql`earlier.id`,
              organizationId: sql`earlier.organization_id`,
              status: sql`earlier.status`,
              startsAt: sql`earlier.starts_at`,
              arrivedAt: sql`earlier.arrived_at`,
            },
            sql`session_item.id`,
          )}) as before
    from appointment_plan_item session_link
    join appointment session_appointment on session_appointment.organization_id = session_link.organization_id
      and session_appointment.id = session_link.appointment_id
    join treatment_plan_item session_item on session_item.organization_id = session_link.organization_id
      and session_item.id = session_link.plan_item_id
    where session_link.organization_id = ${orgId}
      and session_link.appointment_id in (${sql.join(
        ids.map((id) => sql`${id}`),
        sql`, `,
      )})
      and session_appointment.status in ('programada', 'confirmada')
      and session_item.status not in ('realizado', 'cancelado')
      and not exists (select 1 from encounter signed where signed.organization_id = session_appointment.organization_id
        and signed.appointment_id = session_appointment.id and signed.status = 'finalizada')
    order by session_item.sort_order, session_item.created_at, session_item.id`)
  for (const row of rows) {
    const n = Number(row.done) + Number(row.before) + 1
    const m = Number(row.m)
    const all = brings.get(row.appointment_id) ?? []
    all.push({
      planItemId: row.plan_item_id,
      title: row.title,
      serviceId: row.service_id,
      minutes: row.minutes == null ? null : Number(row.minutes),
      defaultMinutes: row.default_minutes == null ? null : Number(row.default_minutes),
    })
    brings.set(row.appointment_id, all)
    if (!showsSession(n, m)) continue
    const list = out.get(row.appointment_id) ?? []
    list.push({ planItemId: row.plan_item_id, title: row.title, n, m })
    out.set(row.appointment_id, list)
  }
  return { sessions: out, brings }
}

/**
 * Lo que lleva cada cita y si le alcanza el tiempo: lo de `appointmentLinesOf` más los minutos
 * que suele pedir (su servicio y cada tratamiento sumado de otro servicio), la misma cuenta que
 * «Sumar a su cita» (`usualMinutes`).
 */
async function appointmentLoadOf(
  tx: Db,
  orgId: string,
  items: ReadonlyArray<
    Pick<AppointmentItem, "id" | "serviceId" | "durationMin" | "startsAt" | "endsAt">
  >,
): Promise<{
  sessions: Map<string, AppointmentSession[]>
  brings: Map<string, Array<{ planItemId: string; title: string }>>
  needs: Map<string, number>
  doneFor: Map<string, string>
  serviceDone: Set<string>
}> {
  const lines = await appointmentLinesOf(
    tx,
    orgId,
    items.map((item) => item.id),
  )
  const done = await appointmentsDoneFor(tx, orgId, items)
  const brings = new Map<string, Array<{ planItemId: string; title: string }>>()
  const needs = new Map<string, number>()
  for (const item of items) {
    const all = lines.brings.get(item.id) ?? []
    brings.set(
      item.id,
      all.map(({ planItemId, title }) => ({ planItemId, title })),
    )
    const own = all.find((row) => row.serviceId && row.serviceId === item.serviceId)
    const extra = all
      .filter((row) => row.serviceId !== item.serviceId)
      .reduce((sum, row) => sum + (row.minutes ?? row.defaultMinutes ?? 0), 0)
    if (extra <= 0) continue
    const reserved = Math.round(
      (new Date(item.endsAt).getTime() - new Date(item.startsAt).getTime()) / 60_000,
    )
    const usual = (own?.minutes ?? item.durationMin) + extra
    if (usual > reserved) needs.set(item.id, usual)
  }
  return { sessions: lines.sessions, brings, needs, ...done }
}

/**
 * Las citas en pie, sin atención, cuyo tratamiento ya se terminó: `doneFor` cuando no les queda
 * nada (ni otro tratamiento ni un control reservado en ellas) y `serviceDone` cuando su servicio
 * es el de lo ya terminado. La misma regla que el cierre (`freedAppointmentsOf`), al leer la cita:
 * por venir, sin atención que no esté anulada y con su servicio propio entre lo terminado.
 */
export { appointmentsDoneFor as appointmentsDoneForOf }

async function appointmentsDoneFor(
  tx: Db,
  orgId: string,
  items: ReadonlyArray<Pick<AppointmentItem, "id" | "serviceId">>,
): Promise<{ doneFor: Map<string, string>; serviceDone: Set<string> }> {
  const doneFor = new Map<string, string>()
  const serviceDone = new Set<string>()
  const ids = [...new Set(items.map((item) => item.id))]
  if (ids.length === 0) return { doneFor, serviceDone }
  const rows = await tx.execute<{ appointment_id: string; title: string; status: string; service_id: string | null; control: boolean; own_service: string | null }>(sql`
    select link.appointment_id, item.title, item.status, item.service_id, a.service_id as own_service,
      exists (select 1 from clinical_follow_up f where f.organization_id = a.organization_id
        and f.appointment_id = a.id and f.status = 'programado') as control
    from appointment_plan_item link
    join appointment a on a.organization_id = link.organization_id and a.id = link.appointment_id
    join treatment_plan_item item on item.organization_id = link.organization_id and item.id = link.plan_item_id
    where link.organization_id = ${orgId}
      and link.appointment_id in (${sql.join(
        ids.map((id) => sql`${id}`),
        sql`, `,
      )})
      and a.status in ('programada', 'confirmada') and a.starts_at > now() and not a.is_test
      and item.status <> 'cancelado'
      and not exists (select 1 from encounter e where e.organization_id = a.organization_id
        and e.appointment_id = a.id and e.status <> 'anulada')
    order by item.sort_order, item.created_at, item.id`)
  type Row = { appointment_id: string; title: string; status: string; service_id: string | null; control: boolean; own_service: string | null }
  const byAppointment = new Map<string, Row[]>()
  for (const row of rows as Row[]) byAppointment.set(row.appointment_id, [...(byAppointment.get(row.appointment_id) ?? []), row])
  for (const item of items) {
    const links = byAppointment.get(item.id) ?? []
    const finished = links.filter((row) => row.status === "realizado")
    if (finished.length === 0) continue
    // Su servicio, de la cita misma (Inicio no lo trae).
    const own = links[0]?.own_service ?? item.serviceId
    if (own && finished.some((row) => row.service_id === own)) serviceDone.add(item.id)
    // La regla de `freedAppointmentsOf`: su servicio propio, si lo tiene, es el de lo terminado.
    const ownDone = !own || serviceDone.has(item.id)
    if (ownDone && finished.length === links.length && !links.some((row) => row.control))
      doneFor.set(item.id, [...new Set(finished.map((row) => row.title))].join(" y "))
  }
  return { doneFor, serviceDone }
}

/** Lo que el cajón de la cita dice de la persona y de dónde salió la cita. */
export interface AppointmentContext {
  /**
   * A quién se le escribe por esta cita: la persona del paciente o quien
   * habla por él (la misma que recibe los recordatorios).
   */
  person: {
    contactId: string
    name: string
    phone: string | null
    relationship: string
    /** Si su teléfono es su WhatsApp, aún no o no tiene (decisión 23). */
    whatsapp: PhoneWhatsApp
  } | null
  /** De dónde salió: `source` y, si nació en una conversación, cuál, su canal y cuándo. */
  origin: {
    source: string
    conversationId: string | null
    channel: string | null
    at: string
  }
  /** Cuándo le pedirá (o le pidió) el agente confirmar; null si no se lo va a pedir. */
  confirmation: ConfirmationPlan | null
  /** Atendida con «Vino» (sin atención): quién lo marcó y cuándo. Null si no. */
  came: { byName: string | null; at: string } | null
}

export async function getAppointmentContext(tx: Db, orgId: string, id: string): Promise<AppointmentContext> {
  const current = await requireAppointment(tx, orgId, id)
  const contactId = await preferredContact(tx, orgId, current.patientId)
  const [person] = contactId
    ? await tx
        .select({ id: contact.id, name: contact.displayName, phone: contact.phone, relationship: patientContact.relationship })
        .from(contact)
        .innerJoin(
          patientContact,
          and(
            eq(patientContact.contactId, contact.id),
            eq(patientContact.organizationId, orgId),
            eq(patientContact.patientId, current.patientId),
          ),
        )
        .where(and(eq(contact.id, contactId), eq(contact.organizationId, orgId)))
        .limit(1)
    : []
  const [thread] = current.conversationId
    ? await tx
        .select({ channel: channelConnection.channel })
        .from(conversation)
        .innerJoin(channelConnection, eq(channelConnection.id, conversation.channelConnectionId))
        .where(and(eq(conversation.id, current.conversationId), eq(conversation.organizationId, orgId)))
        .limit(1)
    : []
  return {
    person: person
      ? {
          contactId: person.id,
          name: person.name,
          phone: person.phone,
          relationship: person.relationship,
          // Si su teléfono es su WhatsApp: el cajón avisa «Aún no es su WhatsApp» (decisión 23).
          whatsapp: await phoneWhatsAppState(tx, orgId, person.id),
        }
      : null,
    origin: {
      source: current.source,
      conversationId: thread ? current.conversationId : null,
      channel: thread?.channel ?? null,
      at: current.createdAt.toISOString(),
    },
    confirmation: await appointmentConfirmationPlan(tx, orgId, id),
    came: current.status === "atendida" ? await cameMark(tx, orgId, id) : null,
  }
}

/** El último «Vino» de la cita, si su cierre fue ese: quién y cuándo. */
async function cameMark(tx: Db, orgId: string, id: string): Promise<{ byName: string | null; at: string } | null> {
  const [row] = await tx
    .select({ metadata: auditEvent.metadata, at: auditEvent.createdAt, byName: user.name })
    .from(auditEvent)
    .leftJoin(user, eq(user.id, auditEvent.actorUserId))
    .where(
      and(
        eq(auditEvent.organizationId, orgId),
        eq(auditEvent.entity, "appointment"),
        eq(auditEvent.entityId, id),
        eq(auditEvent.action, "appointment.status_atendida"),
      ),
    )
    .orderBy(desc(auditEvent.createdAt))
    .limit(1)
  if ((row?.metadata as { by?: string } | null)?.by !== "vino") return null
  return { byName: row!.byName ?? null, at: row!.at.toISOString() }
}

/**
 * Si el recordatorio de la cita le llegará a quien lo recibe (la misma persona
 * de `getAppointmentContext`): al reservar, recepción ve «Carmen no recibirá
 * el recordatorio: aún no tiene WhatsApp» (decisión 23, caso 2).
 */
export async function appointmentReminderReach(
  tx: Db,
  orgId: string,
  patientId: string,
): Promise<{
  name: string
  whatsapp: PhoneWhatsApp
  hasEmail: boolean
  /** Por dónde le llegará de verdad (la línea, la recepción, su permiso y el canal conectado); null: no le llega. */
  via: "whatsapp" | "correo" | null
  /** Quien lo recibe no es el paciente (su madre, quien habla por él). */
  forOther: boolean
} | null> {
  const contactId = await preferredContact(tx, orgId, patientId)
  if (!contactId) return null
  const [person] = await tx
    .select({ name: contact.displayName, email: contact.email, relationship: patientContact.relationship })
    .from(contact)
    .leftJoin(
      patientContact,
      and(
        eq(patientContact.contactId, contact.id),
        eq(patientContact.organizationId, orgId),
        eq(patientContact.patientId, patientId),
      ),
    )
    .where(and(eq(contact.id, contactId), eq(contact.organizationId, orgId)))
    .limit(1)
  if (!person) return null
  return {
    // El nombre entero: con el nombre de pila, el niño y su madre «QA» se confundían (QA del 10 nov, M3).
    name: person.name,
    whatsapp: await phoneWhatsAppState(tx, orgId, contactId),
    hasEmail: !!person.email?.trim(),
    // La misma regla con que salen (`appointmentRemindersVia`): no se promete un correo que la clínica no envía.
    via: await appointmentRemindersVia(tx, orgId, contactId, patientId),
    forOther: !!person.relationship && person.relationship !== "self",
  }
}

function toItem(row: {
  appointment: typeof appointment.$inferSelect
  patientName: string
  professionalName: string
  roomName: string
  encounter: { id: string; status: string; startedAt: Date; endedAt: Date | null; professionalUserId: string } | null
  encounterProfessionalName: string | null
  timeZone?: string | null
  testCreatedAt?: Date | null
  testByUserId?: string | null
  testByName?: string | null
}): AppointmentItem {
  const rowAppointment = row.appointment
  const linked = row.encounter?.id ? row.encounter : null
  return {
    id: rowAppointment.id,
    branchId: rowAppointment.branchId,
    patientId: rowAppointment.patientId,
    patientName: row.patientName,
    professionalUserId: rowAppointment.professionalUserId,
    professionalName: row.professionalName,
    roomId: rowAppointment.roomId,
    roomName: row.roomName,
    serviceId: rowAppointment.serviceId,
    serviceName: rowAppointment.serviceName,
    startsAt: rowAppointment.startsAt.toISOString(),
    endsAt: rowAppointment.endsAt.toISOString(),
    durationMin: rowAppointment.durationMin,
    status: assertStatus(rowAppointment.status),
    reason: rowAppointment.reason,
    source: rowAppointment.source,
    conversationId: rowAppointment.conversationId,
    version: rowAppointment.version,
    arrivedAt: rowAppointment.arrivedAt?.toISOString() ?? null,
    test: rowAppointment.isTest
      ? {
          conversationId: row.testCreatedAt ? rowAppointment.conversationId : null,
          byUserId: row.testByUserId ?? null,
          byName: row.testByName ?? null,
          deletesAt: row.testCreatedAt ? new Date(row.testCreatedAt.getTime() + TEST_KEEP_MS).toISOString() : null,
        }
      : null,
    visit: appointmentVisit({
      status: rowAppointment.status,
      arrivedAt: rowAppointment.arrivedAt,
      encounterStatus: linked?.status ?? null,
      endsAt: rowAppointment.endsAt,
      startsAt: rowAppointment.startsAt,
      timeZone: row.timeZone ?? null,
    }),
    encounter: linked
      ? {
          id: linked.id,
          status: linked.status === "finalizada" ? "finalizada" : "borrador",
          startedAt: linked.startedAt.toISOString(),
          endedAt: linked.endedAt?.toISOString() ?? null,
          professionalUserId: linked.professionalUserId,
          professionalName: row.encounterProfessionalName ?? "",
        }
      : null,
    sessions: [],
  }
}

export interface ListAppointmentsInput {
  branchId?: string
  /** Rango UTC explícito (ISO con zona); el cliente lo calcula con la zona de la sede. */
  from: string
  to: string
  professionals?: string[]
  rooms?: string[]
  statuses?: string[]
  q?: string
  /** Solo las citas de este paciente (ficha del paciente). */
  patientId?: string
  /** Citas de varios pacientes a la vez (búsqueda de la agenda). */
  patientIds?: string[]
}

export async function listAppointments(
  tx: Db,
  orgId: string,
  input: ListAppointmentsInput,
): Promise<AppointmentItem[]> {
  const from = parseInstant(input.from, "from")
  const to = parseInstant(input.to, "to")
  if (to <= from) throw validation("El rango de agenda es inválido")
  const conditions = [
    eq(appointment.organizationId, orgId),
    lt(appointment.startsAt, to),
    gte(appointment.endsAt, from),
  ]
  if (input.branchId) conditions.push(eq(appointment.branchId, input.branchId))
  if (input.patientId) conditions.push(eq(appointment.patientId, input.patientId))
  // Una historia bloqueada no sale en la agenda (ADR 0080); solo en su ficha.
  else conditions.push(sql`${patientPerson.recordLockedAt} is null`)
  if (input.patientIds?.length) conditions.push(inArray(appointment.patientId, input.patientIds))
  if (input.professionals?.length) {
    conditions.push(inArray(appointment.professionalUserId, input.professionals))
  }
  if (input.rooms?.length) conditions.push(inArray(appointment.roomId, input.rooms))
  if (input.statuses?.length) {
    for (const status of input.statuses) assertStatus(status)
    conditions.push(inArray(appointment.status, input.statuses))
  }
  const query = input.q?.trim()
  if (query) {
    conditions.push(foldedWordsMatch([patientPerson.displayName, appointment.reason, appointment.serviceName], query))
  }
  const rows = await appointmentRows(tx, orgId)
    .where(and(...conditions))
    .orderBy(asc(appointment.startsAt))
  const items = rows.map(toItem)
  const what = await appointmentLoadOf(tx, orgId, items)
  for (const item of items) {
    item.sessions = what.sessions.get(item.id) ?? []
    item.brings = what.brings.get(item.id) ?? []
    item.needsMinutes = what.needs.get(item.id) ?? null
    item.doneFor = what.doneFor.get(item.id) ?? null
    item.serviceDone = what.serviceDone.has(item.id)
  }
  return items
}

const SEARCH_PEOPLE = 6
const SEARCH_APPOINTMENTS_PER_PERSON = 3

export interface AgendaSearchPerson {
  patientId: string
  patientName: string
  /** Próximas citas en pie, de la más cercana a la más lejana. */
  appointments: AppointmentItem[]
}

/**
 * «¿Cuándo es mi cita?»: personas que coinciden con lo escrito (nombre,
 * documento o teléfono, la misma búsqueda de Pacientes) y sus citas en pie en
 * cualquier sede desde el comienzo de hoy: también la de hoy que ya pasó sin
 * cerrarse (quien llega tarde se busca así).
 */
export async function searchAgendaPatients(
  tx: Db,
  orgId: string,
  input: { q: string; now?: Date },
): Promise<AgendaSearchPerson[]> {
  const q = input.q.trim()
  if (q.length < 2) return []
  const people = await listPatients(tx, orgId, { q, limit: SEARCH_PEOPLE, sort: "name" })
  if (people.items.length === 0) return []
  const now = input.now ?? new Date()
  const { timezone } = await findOrgLocale(tx, orgId)
  const [today] = await tx.execute<{ start: Date | string }>(
    sql`select ((${now.toISOString()}::timestamptz at time zone ${timezone})::date::timestamp at time zone ${timezone}) as start`,
  )
  const from = today ? new Date(today.start) : now
  const upcoming = await listAppointments(tx, orgId, {
    from: from.toISOString(),
    to: new Date(now.getTime() + 366 * 86_400_000).toISOString(),
    statuses: ["programada", "confirmada"],
    patientIds: people.items.map((item) => item.id),
  })
  return people.items.map((item) => ({
    patientId: item.id,
    patientName: item.displayName,
    appointments: upcoming
      .filter((appointment) => appointment.patientId === item.id)
      .slice(0, SEARCH_APPOINTMENTS_PER_PERSON),
  }))
}

/**
 * Profesionales = quienes pueden atender (ADR 0128), primero quienes atienden
 * de oficio y luego quien dirige; unidades dentales = activas de la sede.
 */
export async function listScheduleResources(
  tx: Db,
  orgId: string,
  input: { branchId?: string },
): Promise<ScheduleResources> {
  const resolved = await resolveBranch(tx, orgId, input.branchId)
  const [professionals, rooms] = await Promise.all([
    tx
      .select({ id: user.id, label: user.name, role: member.role })
      .from(member)
      .innerJoin(user, eq(user.id, member.userId))
      .where(and(eq(member.organizationId, orgId), inArray(member.role, [...ATTENDING_ROLES])))
      .orderBy(sql`${member.role} = 'clinician' desc`, asc(user.name)),
    tx
      .select({ id: scheduleRoom.id, label: scheduleRoom.name })
      .from(scheduleRoom)
      .where(
        and(
          eq(scheduleRoom.organizationId, orgId),
          eq(scheduleRoom.branchId, resolved.id),
          eq(scheduleRoom.isActive, true),
        ),
      )
      .orderBy(asc(scheduleRoom.name)),
  ])
  return {
    branchId: resolved.id,
    branchName: resolved.name,
    timeZone: resolved.timeZone,
    defaultDurationMin: resolved.defaultMinutes,
    professionals,
    rooms,
  }
}

/** Duraciones que se ofrecen para una cita regular. */
export const APPOINTMENT_DEFAULT_MINUTES = [15, 30, 45, 60, 90, 120] as const

/** Cambia lo que dura una cita regular en la sede: la que se reserva sin servicio. */
export async function setBranchDefaultDuration(
  tx: Db,
  orgId: string,
  actorUserId: string,
  input: { branchId: string; minutes: number },
): Promise<{ branchId: string; defaultDurationMin: number }> {
  if (!(APPOINTMENT_DEFAULT_MINUTES as readonly number[]).includes(input.minutes)) {
    throw validation(`La duración debe ser una de: ${APPOINTMENT_DEFAULT_MINUTES.join(", ")} minutos`)
  }
  const [updated] = await tx
    .update(branch)
    .set({ appointmentDefaultMinutes: input.minutes, updatedAt: new Date() })
    .where(and(eq(branch.organizationId, orgId), eq(branch.id, input.branchId)))
    .returning({ id: branch.id })
  if (!updated) throw branchNotFound()
  await tx.insert(auditEvent).values({
    organizationId: orgId,
    actorUserId,
    action: "branch.appointment_default_minutes",
    entity: "branch",
    entityId: input.branchId,
    metadata: { minutes: input.minutes },
  })
  return { branchId: input.branchId, defaultDurationMin: input.minutes }
}

/**
 * Una cita de prueba se ve, se mueve, se cancela y se borra con su prueba,
 * pero nadie llega a ella ni se atiende (ADR 0094): no hay paciente.
 */
function assertNotAttendingTest(current: { isTest: boolean }, next: string): void {
  if (current.isTest && (next === "atendida" || next === "no_asistio")) {
    throw conflict("TEST_APPOINTMENT", "Es una cita de prueba: no se atiende. Bórrala con su prueba.")
  }
}

/** Paciente de una persona de prueba (ADR 0094): su cita también lo será. */
export async function patientIsTest(tx: Db, orgId: string, patientId: string): Promise<boolean> {
  const [row] = await tx
    .select({ isTest: contact.isTest })
    .from(patient)
    .innerJoin(contact, and(eq(contact.organizationId, patient.organizationId), eq(contact.id, patient.personId)))
    .where(and(eq(patient.organizationId, orgId), eq(patient.id, patientId)))
    .limit(1)
  return row?.isTest ?? false
}

/**
 * Primera unidad dental libre de la sede para ese tramo: quien reserva elige persona y
 * hora, y la unidad dental la pone la agenda.
 */
async function pickFreeRoom(
  tx: Db,
  orgId: string,
  branchId: string,
  professionalUserId: string,
  startsAt: Date,
  endsAt: Date,
  /** Al mover una cita: no cuenta su propia ocupación y, si sigue libre, conserva su unidad dental. */
  moving?: { appointmentId: string; roomId: string },
  /** Cita de prueba (ADR 0094): también evita las otras pruebas; una real, solo las reales. */
  forTest = false,
): Promise<string> {
  const rooms = await tx
    .select({ id: scheduleRoom.id })
    .from(scheduleRoom)
    .where(
      and(
        eq(scheduleRoom.organizationId, orgId),
        eq(scheduleRoom.branchId, branchId),
        eq(scheduleRoom.isActive, true),
      ),
    )
    .orderBy(asc(scheduleRoom.name))
  if (rooms.length === 0) throw validation(`La sede no tiene ${(await roomWord(tx, orgId)).many}: añade una para reservar`)
  const ids = rooms.map((room) => room.id)
  const [taken, blocked] = await Promise.all([
    tx
      .select({ roomId: appointment.roomId })
      .from(appointment)
      .where(
        and(
          eq(appointment.organizationId, orgId),
          inArray(appointment.roomId, ids),
          inArray(appointment.status, ["programada", "confirmada"]),
          lt(appointment.startsAt, endsAt),
          gt(appointment.endsAt, startsAt),
          moving ? ne(appointment.id, moving.appointmentId) : undefined,
          forTest ? undefined : eq(appointment.isTest, false),
        ),
      ),
    tx
      .select({ roomId: scheduleBlock.roomId, professionalUserId: scheduleBlock.professionalUserId })
      .from(scheduleBlock)
      .where(
        and(
          eq(scheduleBlock.organizationId, orgId),
          eq(scheduleBlock.branchId, branchId),
          inArray(scheduleBlock.roomId, ids),
          lt(scheduleBlock.startsAt, endsAt),
          gt(scheduleBlock.endsAt, startsAt),
        ),
      ),
  ])
  const unavailable = new Set<string | null>([
    ...taken.map((row) => row.roomId),
    ...blocked
      .filter((row) => row.professionalUserId === null || row.professionalUserId === professionalUserId)
      .map((row) => row.roomId),
  ])
  const free =
    rooms.find((room) => room.id === moving?.roomId && !unavailable.has(room.id)) ??
    rooms.find((room) => !unavailable.has(room.id))
  // Sin unidad libre la cita no cabe a esa hora: se dice junto a la hora.
  if (!free) throw onField(conflict("NO_ROOM", `No hay una ${(await roomWord(tx, orgId)).one} libre a esa hora`), "startsAt")
  return free.id
}

/**
 * Le avisa al profesional de una excepción que no hizo él: una cita fuera de su
 * horario, sobre un bloqueo o junto a otra. Sin esto podría no enterarse y dejar
 * esperando a la persona. La campana no le avisa a quien la hizo.
 */
async function noticeException(
  tx: Db,
  orgId: string,
  input: { appointmentId: string; professionalUserId: string; actorUserId: string; startsAt: Date; timeZone: string; moved: boolean },
): Promise<void> {
  const when = new Intl.DateTimeFormat("es", {
    timeZone: input.timeZone,
    weekday: "long",
    day: "numeric",
    month: "long",
    hour: "2-digit",
    minute: "2-digit",
  }).format(input.startsAt)
  await createWorkspaceNotification(tx, orgId, {
    userId: input.professionalUserId,
    actorUserId: input.actorUserId,
    dedupeKey: `cita-excepcion:${input.appointmentId}:${input.startsAt.toISOString()}`,
    title: input.moved ? "Te movieron una cita fuera de tu agenda habitual" : "Te dieron una cita fuera de tu agenda habitual",
    body: `Es el ${when}. Revísala para que nadie te espere.`,
    href: `/agenda?appointmentId=${input.appointmentId}`,
    permission: "appointments.read",
  })
}

export interface CreateAppointmentInput {
  branchId?: string
  patientId: string
  professionalUserId: string
  /** Sin unidad dental, la agenda pone la primera libre de la sede. */
  roomId?: string
  serviceId?: string
  startsAt: string
  endsAt?: string
  durationMin?: number
  status?: string
  reason?: string
  source?: string
  conversationId?: string
  /** Excepción del equipo: reservar aunque el horario del profesional no cubra esa hora. */
  outsideSchedule?: boolean
  /** Excepción del equipo: reservar sobre un bloqueo, una ausencia u otra cita del profesional. */
  overrideBusy?: boolean
  /**
   * Persona del equipo que figura como autora de la cita. Quien llama lo
   * indica cuando el actor no es un usuario (el agente o el interlocutor que
   * confirmó): `null` deja la cita sin autora y el actor real queda en la
   * auditoría y en `source`. Sin indicar, la autora es `actorUserId`.
   */
  createdByUserId?: string | null
  /**
   * `false`: no se le avisa a la persona porque ya se le dijo donde se reservó
   * (el agente en la conversación, la persona en su enlace). Por defecto se le
   * avisa si «Recordar la cita» está prendida.
   */
  notice?: boolean
  /**
   * Tratamientos aceptados que se agendan con la cita («Agendar» desde el Plan,
   * ADR 0034): la cita sabe qué son y su atención los trae. Del mismo paciente,
   * aceptados y sin terminar.
   */
  planItemIds?: string[]
  /**
   * Controles pendientes del mismo paciente que se hacen en esta cita: quedan
   * reservados con ella, en la misma transacción. Solo lo decide una persona del equipo.
   */
  followUpIds?: string[]
}

/** Lo que una cita puede traer: aceptado y todavía por hacer (la regla de «Por agendar», `to-schedule.ts`). */
export const SCHEDULABLE_ITEM_STATUSES: string[] = [...TO_SCHEDULE_STATUSES]

/**
 * Lo aceptado de ese servicio que aún no tiene cita o que puede llevar otra (le
 * faltan sesiones por reservar: la segunda de una endodoncia en dos,
 * `canBookAnother`). Una cita que no dice qué tratamientos trae (Sofi, el enlace
 * de reserva) lleva estos, la misma regla de Clío: así no queda «falta su cita»
 * de algo que ya se reservó, y la segunda sesión se une al mismo tratamiento.
 * Quien elige en «Nueva cita» manda su lista, aunque sea vacía.
 */
async function acceptedOfService(tx: Db, orgId: string, patientId: string, serviceId: string): Promise<string[]> {
  const rows = await tx
    .select({
      id: treatmentPlanItem.id,
      status: treatmentPlanItem.status,
      decisionStatus: treatmentPlanItem.decisionStatus,
      plannedSessions: treatmentPlanItem.plannedSessions,
    })
    .from(treatmentPlanItem)
    .where(
      and(
        eq(treatmentPlanItem.organizationId, orgId),
        eq(treatmentPlanItem.patientId, patientId),
        eq(treatmentPlanItem.serviceId, serviceId),
        eq(treatmentPlanItem.decisionStatus, "aceptado"),
        inArray(treatmentPlanItem.status, SCHEDULABLE_ITEM_STATUSES),
      ),
    )
    .orderBy(asc(treatmentPlanItem.createdAt), asc(treatmentPlanItem.id))
    .limit(52)
  const ids = rows.map((row) => row.id)
  const withAppointment = await scheduledItems(tx, orgId, patientId, ids)
  const counts = await sessionCountsOf(tx, orgId, ids.filter((id) => withAppointment.has(id)))
  return rows
    .filter(
      (row) =>
        !withAppointment.has(row.id) || canBookAnother(row, counts.get(row.id) ?? { done: 0, booked: 0 }),
    )
    .map((row) => row.id)
}

async function requireSchedulableItems(tx: Db, orgId: string, patientId: string, ids: string[]): Promise<string[]> {
  const unique = [...new Set(ids.map((id) => id.trim()).filter(Boolean))]
  if (unique.length === 0) return []
  if (unique.length > 52) throw validation("Se agendan como máximo 52 tratamientos con una cita")
  const rows = await tx
    .select({ id: treatmentPlanItem.id, decision: treatmentPlanItem.decisionStatus, status: treatmentPlanItem.status })
    .from(treatmentPlanItem)
    .where(
      and(
        eq(treatmentPlanItem.organizationId, orgId),
        eq(treatmentPlanItem.patientId, patientId),
        inArray(treatmentPlanItem.id, unique),
      ),
    )
  if (rows.length !== unique.length) throw notFound("Tratamiento")
  for (const row of rows) {
    if (row.decision !== "aceptado") {
      throw onField(conflict("ITEM_NOT_ACCEPTED", "Solo se agenda lo que la persona aceptó"), "planItemIds")
    }
    if (!SCHEDULABLE_ITEM_STATUSES.includes(row.status))
      throw onField(conflict("ITEM_CLOSED", "Ese tratamiento ya no está por hacer"), "planItemIds")
  }
  return unique
}

/** Cuánto antes de ahora puede empezar una cita nueva: el reloj de quien la pide puede ir un poco atrás. */
const PAST_START_TOLERANCE_MS = 5 * 60_000
/** Lo más que dura una cita: lo mismo que admite `durationMin` (8 h). Una cita de tres días es un error de tipeo. */
export const MAX_APPOINTMENT_MINUTES = 480

function assertDuration(startsAt: Date, endsAt: Date): void {
  if (endsAt <= startsAt) throw invalidField("endsAt", "La cita debe terminar después de iniciar")
  if (endsAt.getTime() - startsAt.getTime() > MAX_APPOINTMENT_MINUTES * 60_000)
    throw invalidField("endsAt", `Una cita dura como mucho ${MAX_APPOINTMENT_MINUTES / 60} horas`)
}

/** La cita la cambia quien la vio en su última versión: un cajón abierto antes no la pisa. */
function assertVersion(current: { version: number; status: string; arrivedAt: Date | null }, expectedVersion: number | undefined): void {
  if (expectedVersion === undefined || current.version === expectedVersion) return
  // Dice cómo está ahora: «vuelve a abrirla» no le sirve a quien confirma una cita que otra persona canceló.
  const now: Record<string, string> = {
    programada: "sigue por confirmar, con otros datos",
    confirmada: current.arrivedAt ? "la persona ya llegó" : "ya está confirmada",
    cancelada: "está cancelada",
    no_asistio: "quedó como «No vino»",
    atendida: "ya se atendió",
  }
  throw conflict("STALE_VERSION", `Otra persona cambió esta cita mientras la mirabas: ${now[current.status] ?? "ya no está igual"}. Mira cómo quedó antes de repetirlo.`)
}

export async function createAppointment(
  tx: Db,
  orgId: string,
  actorUserId: string,
  input: CreateAppointmentInput,
  /**
   * `requested`: la pide una persona desde la Agenda o la API. Como en la
   * pantalla, no nace en una hora que ya pasó ni ya cerrada («Atendida» la
   * pone el cierre de la atención; «No vino» y «Cancelada» se marcan después).
   * Las semillas de la demo sí arman citas pasadas.
   */
  options: { requested?: boolean } = {},
): Promise<AppointmentItem> {
  const startsAt = parseInstant(input.startsAt, "startsAt")
  if (options.requested) {
    if (startsAt.getTime() < Date.now() - PAST_START_TOLERANCE_MS)
      throw invalidField("startsAt", "Esa hora ya pasó. Elige una hora de ahora en adelante.")
    if (input.status && input.status !== "programada" && input.status !== "confirmada")
      throw invalidField(
        "status",
        "Una cita nueva queda programada o confirmada: «Atendida» la pone el cierre de la atención; «No vino» o «Cancelada» se marcan después.",
      )
  }
  const service = input.serviceId ? await requireService(tx, orgId, input.serviceId) : null
  const room = input.roomId ? await requireRoom(tx, orgId, input.roomId) : null
  const resolved = await resolveBranch(tx, orgId, input.branchId ?? room?.branchId)
  if (room && room.branchId !== resolved.id) {
    throw invalidField("roomId", `La ${(await roomWord(tx, orgId)).one} no pertenece a la sede de la cita`)
  }

  const duration =
    input.durationMin ??
    service?.durationMin ??
    (input.endsAt
      ? Math.round((parseInstant(input.endsAt, "endsAt").getTime() - startsAt.getTime()) / 60000)
      : resolved.defaultMinutes)
  if (!Number.isInteger(duration) || duration <= 0) {
    throw validation("La duración debe ser un número positivo de minutos")
  }
  const endsAt = input.endsAt
    ? parseInstant(input.endsAt, "endsAt")
    : new Date(startsAt.getTime() + duration * 60000)
  assertDuration(startsAt, endsAt)
  await requireAppointmentPatient(tx, orgId, input.patientId)
  await requireCanAttend(tx, orgId, input.professionalUserId, "professionalUserId")
  const chosenItems = await requireSchedulableItems(tx, orgId, input.patientId, input.planItemIds ?? [])
  if (input.conversationId) {
    const [linked] = await tx.select({ id: conversation.id }).from(conversation)
      .innerJoin(patientContact, and(
        eq(patientContact.contactId, conversation.contactId),
        eq(patientContact.organizationId, orgId),
        eq(patientContact.patientId, input.patientId),
      ))
      .where(and(eq(conversation.id, input.conversationId), eq(conversation.organizationId, orgId)))
      .limit(1)
    if (!linked) throw invalidField("patientId", "La conversación no corresponde a un interlocutor del paciente")
  }
  const status = assertStatus(input.status ?? "programada")
  const standing = status === "programada" || status === "confirmada"
  const planItemIds =
    input.planItemIds === undefined && service && standing
      ? await acceptedOfService(tx, orgId, input.patientId, service.id)
      : chosenItems
  // Serializar altas por recurso, siempre profesional → unidad dental. Dos inserciones
  // simultáneas pueden interbloquear las exclusiones antes de devolver 23P01.
  const lockScope = `appointment:${orgId}`
  if (standing) {
    await tx.execute(sql`select pg_advisory_xact_lock(
      hashtext(${lockScope}), hashtext(${"professional:" + input.professionalUserId}))`)
  }
  const forTest = await patientIsTest(tx, orgId, input.patientId)
  const roomId =
    room?.id ??
    (await pickFreeRoom(tx, orgId, resolved.id, input.professionalUserId, startsAt, endsAt, undefined, forTest))
  if (standing) {
    await tx.execute(sql`select pg_advisory_xact_lock(
      hashtext(${lockScope}), hashtext(${"room:" + roomId}))`)
    await validateAvailability(tx, orgId, {
      branchId: resolved.id,
      professionalUserId: input.professionalUserId,
      roomId,
      startsAt,
      endsAt,
      allowOutsideSchedule: input.outsideSchedule === true,
      allowBusy: input.overrideBusy === true,
      forTest,
      patientId: input.patientId,
    })
  }

  // La palabra va antes del intento: si la base lo rechaza, la transacción ya no admite consultas.
  const roomName = (await roomWord(tx, orgId)).one
  try {
    const [created] = await tx
      .insert(appointment)
      .values({
        organizationId: orgId,
        branchId: resolved.id,
        patientId: input.patientId,
        professionalUserId: input.professionalUserId,
        roomId,
        serviceId: service?.id ?? null,
        serviceName: service?.name ?? null,
        startsAt,
        endsAt,
        durationMin: Math.round((endsAt.getTime() - startsAt.getTime()) / 60000),
        status,
        reason: input.reason?.trim() || null,
        source: input.source ?? "recepcion",
        conversationId: input.conversationId ?? null,
        overlapAllowed: input.overrideBusy === true,
        createdBy: input.createdByUserId === undefined ? actorUserId : input.createdByUserId,
      })
      .returning({ id: appointment.id })
    if (!created) throw new Error("No se pudo crear la cita")
    if (planItemIds.length > 0) {
      await tx.insert(appointmentPlanItem).values(
        planItemIds.map((planItemId) => ({
          organizationId: orgId,
          patientId: input.patientId,
          appointmentId: created.id,
          planItemId,
          // Quien reserva desde su enlace o el portal no es del equipo: queda sin autor, como la cita.
          createdBy: input.createdByUserId === undefined ? actorUserId : input.createdByUserId,
        })),
      )
    }
    await audit(tx, orgId, actorUserId, "appointment.created", created.id, {
      patientId: input.patientId,
      professionalUserId: input.professionalUserId,
      roomId,
      startsAt: startsAt.toISOString(),
      ...(input.outsideSchedule ? { outsideSchedule: true } : {}),
      ...(input.overrideBusy ? { overrideBusy: true } : {}),
      ...(planItemIds.length > 0 ? { planItemIds } : {}),
    })
    if (standing && !forTest && (input.outsideSchedule || input.overrideBusy)) {
      await noticeException(tx, orgId, {
        appointmentId: created.id,
        professionalUserId: input.professionalUserId,
        actorUserId,
        startsAt,
        timeZone: resolved.timeZone,
        moved: false,
      })
    }
    // Una cita de prueba no sale hacia afuera: ni aviso ni recordatorios (ADR 0094).
    const notice =
      input.notice === false || !standing || forTest ? null : await enqueueAppointmentNotice(tx, orgId, created.id, "reservada")
    // Su oportunidad «Interesado» pasa sola a «Evaluación agendada» (ADR 0028). Una cita que
    // trae la carga de una clínica que se cambia (`carga`) ya existía en su sistema anterior: no
    // es una decisión nueva del paciente y no mueve su oportunidad.
    if (standing && startsAt.getTime() > Date.now() && input.source !== "carga") {
      await advanceForAppointment(tx, orgId, { patientId: input.patientId, serviceId: service?.id ?? null, startsAt, source: input.source })
    }
    // Reservó desde el enlace de Sofi: su conversación de esa ventana pasa a «Gestiona» (ADR 0085).
    if (input.source === "enlace") {
      const [self] = await tx
        .select({ contactId: patientContact.contactId })
        .from(patientContact)
        .where(and(eq(patientContact.organizationId, orgId), eq(patientContact.patientId, input.patientId), eq(patientContact.relationship, "self")))
        .limit(1)
      if (self) await refreshConversationTier(tx, orgId, { contactId: self.contactId, at: new Date() })
    }
    // Los controles que vienen en la misma cita («Reservar lo aceptado y el control»): la misma
    // operación que «Reservar el control» con esta cita (`scheduleFollowUp`), en la misma
    // transacción, así nunca queda la cita sin su control (QA del 8 nov, entrega 3).
    const controlsLeftOut: Array<{ id: string; title: string; from: string }> = []
    if (input.followUpIds?.length) {
      // Import tardío: `follow-ups.ts` reserva sus citas con este mismo servicio.
      const { scheduleFollowUp } = await import("./follow-ups.js")
      const zone = await branchZone(tx, orgId, resolved.id)
      for (const followUpId of [...new Set(input.followUpIds)]) {
        // La corona se reserva sin esperar la ventana del control (decisión B3 del 10 nov): el
        // control se suma a esta cita solo si su día cae en su ventana; si no, sigue por reservar.
        const [control] = await tx
          .select({
            title: clinicalFollowUp.title,
            dueAt: clinicalFollowUp.dueAt,
            createdAt: clinicalFollowUp.createdAt,
          })
          .from(clinicalFollowUp)
          .where(
            and(
              eq(clinicalFollowUp.organizationId, orgId),
              eq(clinicalFollowUp.patientId, input.patientId),
              eq(clinicalFollowUp.id, followUpId),
            ),
          )
          .limit(1)
        if (control && localDay(startsAt, zone) < localDay(controlWindowStart(control), zone)) {
          controlsLeftOut.push({
            id: followUpId,
            title: control.title,
            from: localDay(controlWindowStart(control), zone),
          })
          continue
        }
        try {
          await scheduleFollowUp(tx, orgId, actorUserId, input.patientId, followUpId, { appointmentId: created.id })
        } catch (error) {
          // Otro lo reservó o lo canceló entre tanto: se dice junto a la casilla y no se reserva nada.
          if (error instanceof ServiceError && (error.status === 404 || error.code === "FOLLOW_UP_STATUS"))
            throw new ServiceError(error.code, error.status, `El control ya no está por reservar: ${error.message}`, {
              followUpIds: "Ese control ya no está por reservar: quítalo de esta cita.",
            })
          throw error
        }
      }
    }
    await notify(tx, { orgId, kind: "appointment.updated", at: new Date().toISOString() })
    const item = await getAppointment(tx, orgId, created.id)
    const withLeftOut = controlsLeftOut.length ? { ...item, controlsLeftOut } : item
    return notice ? { ...withLeftOut, notice } : withLeftOut
  } catch (error) {
    if (isExclusionViolation(error)) {
      throw appointmentConflict(exclusionTarget(error), roomName)
    }
    throw error
  }
}

export interface MoveAppointmentInput {
  /** La persona ya confirmó con el equipo el día nuevo: la confirmada sigue confirmada. */
  stillConfirmed?: boolean
  expectedVersion: number
  startsAt: string
  endsAt?: string
  professionalUserId?: string
  roomId?: string
  /** Excepción del equipo: mover o alargar fuera del horario del profesional. */
  outsideSchedule?: boolean
  /** Excepción del equipo: mover sobre un bloqueo, una ausencia u otra cita del profesional. */
  overrideBusy?: boolean
}

/**
 * Arrastre: nueva hora y recurso de la agrupación activa, con bloqueo
 * optimista. Sus recordatorios pasan a contar desde la hora nueva y, si la
 * fecha cambió, el agente le avisa a la persona (salvo `notice: false`, como
 * en `createAppointment`).
 */
/** Cuánto dura el «Deshacer» de un movimiento hacia una hora que ya pasó. */
const UNDO_MOVE_MS = 10 * 60_000

/** Lo que guardó el último movimiento de una cita, para deshacerlo. */
interface MoveTrace {
  from?: string
  unconfirmed?: boolean
  arrivalCleared?: boolean
  arrivedAt?: string
  arrivedBy?: string | null
  /** Recepción dijo que la persona ya confirmó con ella el día nuevo. */
  confirmedWithTeam?: boolean
  /** Los recordatorios de la fecha anterior quedaron marcados con esta versión (`restartAppointmentReminders`). */
  remindersMark?: number
}

/**
 * «Deshacer» un movimiento devuelve la cita a donde estaba, aunque esa hora ya haya pasado: una
 * cita de hoy sin cerrar que se arrastró por error vuelve a su sitio, con la confirmación y la
 * llegada que ese movimiento le quitó. Solo vale la hora exacta de la que salió en su último
 * movimiento, y por unos minutos. Devuelve lo que guardó ese movimiento, o null si no lo deshace.
 */
async function undoneMove(tx: Db, orgId: string, id: string, startsAt: Date): Promise<MoveTrace | null> {
  const [last] = await tx
    .select({ metadata: auditEvent.metadata, createdAt: auditEvent.createdAt })
    .from(auditEvent)
    .where(
      and(
        eq(auditEvent.organizationId, orgId),
        eq(auditEvent.entity, "appointment"),
        eq(auditEvent.entityId, id),
        eq(auditEvent.action, "appointment.moved"),
      ),
    )
    .orderBy(desc(auditEvent.createdAt))
    .limit(1)
  const trace = (last?.metadata ?? null) as MoveTrace | null
  return last && trace?.from && new Date(trace.from).getTime() === startsAt.getTime() && Date.now() - last.createdAt.getTime() <= UNDO_MOVE_MS
    ? trace
    : null
}

export async function moveAppointment(
  tx: Db,
  orgId: string,
  actorUserId: string,
  id: string,
  input: MoveAppointmentInput,
  /**
   * `requested`: lo pide una persona (el equipo, Sofi o la persona en su enlace), como al crearla.
   * `byPatient`: la hora nueva la eligió la propia persona (su enlace, el portal o Sofi en su
   * conversación): elegirla ya es confirmarla, y la cita confirmada lo sigue estando.
   */
  options: { notice?: boolean; requested?: boolean; byPatient?: boolean } = {},
): Promise<AppointmentItem> {
  const current = await requireAppointment(tx, orgId, id)
  // Solo se mueve lo que sigue en pie: lo atendido, cancelado o que no vino ya pasó.
  if (current.status !== "programada" && current.status !== "confirmada") {
    throw conflict("APPOINTMENT_STATUS", "Esta cita ya no se puede mover: solo se mueven las programadas o confirmadas")
  }
  // Con su atención abierta, la cita es la de esa atención: no cambia de hora.
  const linked = await linkedEncounter(tx, orgId, current.id)
  if (linked) {
    throw conflict(
      "APPOINTMENT_IN_ATTENTION",
      "La cita tiene una atención en curso: termínala o anúlala antes de moverla",
    )
  }
  const startsAt = parseInstant(input.startsAt, "startsAt")
  const moved = startsAt.getTime() !== current.startsAt.getTime()
  const undone = moved ? await undoneMove(tx, orgId, id, startsAt) : null
  // A una hora que ya pasó no se lleva una cita: lo que pasó se cierra («Vino», «No vino»
  // o su atención), no se vuelve a reservar. La misma regla que al crearla, aquí y no solo en la pantalla.
  if (options.requested && moved && startsAt.getTime() < Date.now() - PAST_START_TOLERANCE_MS && !undone)
    throw invalidField("startsAt", "Esa hora ya pasó. Elige una hora de ahora en adelante.")
  const durationMs = current.endsAt.getTime() - current.startsAt.getTime()
  const endsAt = input.endsAt
    ? parseInstant(input.endsAt, "endsAt")
    : new Date(startsAt.getTime() + durationMs)
  // El tope de duración se mira cuando la duración cambia: la rejilla manda siempre el fin, y una
  // cita larga de antes se sigue pudiendo mover.
  if (endsAt.getTime() - startsAt.getTime() !== durationMs) assertDuration(startsAt, endsAt)
  else if (endsAt <= startsAt) throw invalidField("endsAt", "La cita debe terminar después de iniciar")
  const professionalUserId = input.professionalUserId ?? current.professionalUserId
  const active = current.status === "programada" || current.status === "confirmada"
  // Sin unidad dental indicada la cita conserva la suya; si a la nueva hora está ocupada, pasa a una libre.
  const roomId =
    input.roomId ??
    (active
      ? await pickFreeRoom(tx, orgId, current.branchId, professionalUserId, startsAt, endsAt, {
          appointmentId: id,
          roomId: current.roomId,
        }, current.isTest)
      : current.roomId)
  if (professionalUserId !== current.professionalUserId) await requireCanAttend(tx, orgId, professionalUserId, "professionalUserId")
  if (roomId !== current.roomId) {
    const room = await requireRoom(tx, orgId, roomId)
    if (room.branchId !== current.branchId) {
      throw invalidField("roomId", `La ${(await roomWord(tx, orgId)).one} no pertenece a la sede de la cita`)
    }
  }
  if (active) {
    await validateAvailability(tx, orgId, {
      branchId: current.branchId,
      professionalUserId,
      roomId,
      startsAt,
      endsAt,
      ignoreAppointmentId: id,
      allowOutsideSchedule: input.outsideSchedule === true,
      allowBusy: input.overrideBusy === true,
      forTest: current.isTest,
      patientId: current.patientId,
    })
  }
  // Llegó hoy: si la cita pasa a otro día, esa llegada ya no es de ella.
  const zone = await branchZone(tx, orgId, current.branchId)
  const otherDay = localDay(startsAt, zone) !== localDay(current.startsAt, zone)
  const arrivalCleared = current.arrivedAt !== null && otherDay
  // Confirmó otro día: el nuevo no lo confirmó. Si el equipo la lleva a un día distinto vuelve a
  // «por confirmar» y sus recordatorios empiezan de nuevo (QA del 10 nov, C31); también si había
  // llegado (esa llegada se borra): la del día nuevo nadie la confirmó. Sigue confirmada dentro
  // del mismo día (le llega el aviso del cambio), si la hora nueva la eligió la persona y si
  // recepción marca que ya lo confirmó con ella (`stillConfirmed`).
  // «Deshacer» ese movimiento le devuelve lo que le quitó: la llegada, la confirmación y sus
  // recordatorios. Rehacer lo deshecho, devolver la que movió la persona o volver después de que
  // confirmó el día nuevo (su último sí fue a ese) siguen la regla de siempre; pero con su llegada
  // de vuelta está en la clínica, y una llegada siempre va confirmada (`appointment_arrival_check`).
  const restoredArrival =
    undone?.arrivalCleared && undone.arrivedAt && undone.arrivedBy && current.arrivedAt === null
      ? { arrivedAt: new Date(undone.arrivedAt), arrivedBy: undone.arrivedBy }
      : null
  const backConfirmed =
    (undone?.unconfirmed === true && current.status === "programada") ||
    (undone?.confirmedWithTeam === true && current.status === "confirmada") ||
    restoredArrival !== null
  const leavesConfirmedDay = current.status === "confirmada" && otherDay && !options.byPatient && !backConfirmed
  const keptConfirmed = leavesConfirmedDay && input.stillConfirmed === true
  const unconfirmed = leavesConfirmedDay && !keptConfirmed
  const reconfirmed = backConfirmed && current.status === "programada"
  // Los recordatorios de la fecha a la que vuelve cuentan otra vez; a un día nuevo, empiezan de nuevo.
  const restoresReminders = otherDay && undone?.remindersMark != null
  const remindersMark = otherDay && !restoresReminders ? current.version + 1 : null
  // La palabra va antes del intento: si la base lo rechaza, la transacción ya no admite consultas.
  const roomName = (await roomWord(tx, orgId)).one
  try {
    const [updated] = await tx
      .update(appointment)
      .set({
        startsAt,
        endsAt,
        durationMin: Math.round((endsAt.getTime() - startsAt.getTime()) / 60000),
        professionalUserId,
        roomId,
        overlapAllowed: input.overrideBusy === true,
        ...(arrivalCleared ? { arrivedAt: null, arrivedBy: null } : {}),
        ...(restoredArrival ?? {}),
        ...(unconfirmed ? { status: "programada" } : {}),
        ...(reconfirmed ? { status: "confirmada" } : {}),
        version: current.version + 1,
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(appointment.organizationId, orgId),
          eq(appointment.id, id),
          eq(appointment.version, input.expectedVersion),
        ),
      )
      .returning({ id: appointment.id })
    if (!updated) {
      throw conflict(
        "STALE_VERSION",
        "La cita cambió mientras la movías; recarga e intenta de nuevo",
      )
    }
    await audit(tx, orgId, actorUserId, "appointment.moved", id, {
      from: current.startsAt.toISOString(),
      startsAt: startsAt.toISOString(),
      professionalUserId,
      roomId,
      // La llegada que se borra queda guardada: «Deshacer» la devuelve tal como estaba.
      ...(arrivalCleared ? { arrivalCleared: true, arrivedAt: current.arrivedAt!.toISOString(), arrivedBy: current.arrivedBy } : {}),
      ...(unconfirmed ? { unconfirmed: true } : {}),
      // Recepción dijo que la persona ya confirmó con ella el día nuevo.
      ...(keptConfirmed ? { confirmedWithTeam: true } : {}),
      ...(remindersMark !== null ? { remindersMark } : {}),
      ...(undone ? { undone: true } : {}),
      ...(reconfirmed ? { reconfirmed: true } : {}),
      ...(restoredArrival ? { arrivalRestored: true } : {}),
      ...(input.outsideSchedule ? { outsideSchedule: true } : {}),
      ...(input.overrideBusy ? { overrideBusy: true } : {}),
    })
    await invalidateAppointmentTokens(tx, orgId, id)
    if (active && !current.isTest && (input.outsideSchedule || input.overrideBusy)) {
      await noticeException(tx, orgId, {
        appointmentId: id,
        professionalUserId,
        actorUserId,
        startsAt,
        timeZone: await branchZone(tx, orgId, current.branchId),
        moved: true,
      })
    }
    if (moved) await rescheduleAppointmentReminders(tx, orgId, id, startsAt)
    // Otro día, otros recordatorios: los que ya salieron eran de la fecha anterior.
    if (restoresReminders) await restoreAppointmentReminders(tx, orgId, id, undone!.remindersMark!)
    else if (remindersMark !== null) await restartAppointmentReminders(tx, orgId, id, remindersMark)
    // Con su llegada de vuelta, la persona está en la clínica: como al marcar «Llegó», no le sale
    // ningún recordatorio ni el aviso de que su cita cambió.
    if (restoredArrival) await cancelPendingForAppointment(tx, orgId, id, "llegó a la cita")
    const notice =
      moved && active && !restoredArrival && options.notice !== false ? await enqueueAppointmentNotice(tx, orgId, id, "movida") : null
    await notify(tx, { orgId, kind: "appointment.updated", at: new Date().toISOString() })
    const item = await getAppointment(tx, orgId, id)
    return notice ? { ...item, notice } : item
  } catch (error) {
    if (isExclusionViolation(error)) {
      throw appointmentConflict(exclusionTarget(error), roomName)
    }
    throw error
  }
}

/**
 * Detalles de la cita: motivo, servicio, profesional y unidad dental. El estado no se
 * cambia aquí: tiene sus propias operaciones y efectos (`setAppointmentStatus`,
 * `setAppointmentArrival` y el cierre de la atención).
 */
export interface UpdateAppointmentInput {
  expectedVersion: number
  reason?: string | null
  serviceId?: string | null
  professionalUserId?: string
  roomId?: string
}

export async function updateAppointment(
  tx: Db,
  orgId: string,
  actorUserId: string,
  id: string,
  input: UpdateAppointmentInput,
): Promise<AppointmentItem> {
  const current = await requireAppointment(tx, orgId, id)
  // Lo atendido, cancelado o que no vino ya es historia: su motivo y su servicio no se reescriben.
  if (current.status !== "programada" && current.status !== "confirmada")
    throw conflict("APPOINTMENT_STATUS", "Esta cita ya no se puede cambiar: solo se cambian las programadas o confirmadas")
  const set: Partial<typeof appointment.$inferInsert> = {
    version: current.version + 1,
    updatedAt: new Date(),
  }
  if (input.reason !== undefined) set.reason = input.reason?.trim() || null
  let endsAt = current.endsAt
  if (input.serviceId !== undefined) {
    const service = input.serviceId ? await requireService(tx, orgId, input.serviceId) : null
    set.serviceId = service?.id ?? null
    set.serviceName = service?.name ?? null
    // Otro servicio, otra duración: la cita dura lo del servicio nuevo, como al reservarla.
    if (service && service.id !== current.serviceId && service.durationMin) {
      endsAt = new Date(current.startsAt.getTime() + service.durationMin * 60_000)
      set.endsAt = endsAt
      set.durationMin = service.durationMin
    }
  }
  const professionalUserId = input.professionalUserId ?? current.professionalUserId
  if (professionalUserId !== current.professionalUserId) set.professionalUserId = professionalUserId
  const roomId = input.roomId ?? current.roomId
  if (roomId !== current.roomId) {
    const room = await requireRoom(tx, orgId, roomId)
    if (room.branchId !== current.branchId) {
      throw invalidField("roomId", `La ${(await roomWord(tx, orgId)).one} no pertenece a la sede de la cita`)
    }
    set.roomId = roomId
  }
  // «Editar» revisa la agenda igual que «Mover» (`moveAppointment`): quien
  // atiende debe tener horario, y ni un bloqueo ni otra cita pueden pisarla,
  // salvo que la cita ya sea una excepción aceptada por una persona del equipo
  // y siga con el mismo profesional.
  const sameProfessional = professionalUserId === current.professionalUserId
  const active = current.status === "programada" || current.status === "confirmada"
  const changesPlace =
    professionalUserId !== current.professionalUserId || roomId !== current.roomId || endsAt.getTime() !== current.endsAt.getTime()
  if (changesPlace) {
    if (!active) {
      throw conflict("APPOINTMENT_STATUS", "Esta cita ya no se puede cambiar: solo se cambian las programadas o confirmadas")
    }
    if (await linkedEncounter(tx, orgId, current.id)) {
      throw conflict("APPOINTMENT_IN_ATTENTION", "La cita tiene una atención en curso: termínala o anúlala antes de cambiarla")
    }
    await validateAvailability(tx, orgId, {
      branchId: current.branchId,
      professionalUserId,
      roomId,
      startsAt: current.startsAt,
      endsAt,
      ignoreAppointmentId: id,
      // Con otro profesional se revisa todo de nuevo: su horario, sus bloqueos y sus citas.
      allowOutsideSchedule: sameProfessional,
      allowBusy: sameProfessional && current.overlapAllowed,
      forTest: current.isTest,
      patientId: current.patientId,
    })
    if (!sameProfessional) set.overlapAllowed = false
  }
  // La palabra va antes del intento: si la base lo rechaza, la transacción ya no admite consultas.
  const roomName = (await roomWord(tx, orgId)).one
  try {
    const [updated] = await tx
      .update(appointment)
      .set(set)
      .where(
        and(
          eq(appointment.organizationId, orgId),
          eq(appointment.id, id),
          eq(appointment.version, input.expectedVersion),
        ),
      )
      .returning({ id: appointment.id })
    if (!updated) {
      throw conflict(
        "STALE_VERSION",
        "La cita cambió mientras la editabas; recarga e intenta de nuevo",
      )
    }
    // Qué cambió, sin el texto del motivo: la actividad dice de qué fue el cambio.
    const serviceChanged = set.serviceId !== undefined && set.serviceId !== current.serviceId
    await audit(tx, orgId, actorUserId, "appointment.updated", id, {
      changed: [
        ...(set.reason !== undefined && set.reason !== current.reason ? ["reason"] : []),
        ...(serviceChanged ? ["service"] : []),
        ...(set.professionalUserId ? ["professional"] : []),
        ...(set.roomId ? ["room"] : []),
        ...(set.endsAt ? ["duration"] : []),
      ],
      ...(serviceChanged ? { serviceFrom: current.serviceName, serviceTo: set.serviceName ?? null } : {}),
      ...(set.professionalUserId ? { professionalFrom: current.professionalUserId, professionalTo: set.professionalUserId } : {}),
      ...(set.endsAt ? { durationFrom: current.durationMin, durationTo: set.durationMin } : {}),
    })
    await notify(tx, { orgId, kind: "appointment.updated", at: new Date().toISOString() })
    return await getAppointment(tx, orgId, id)
  } catch (error) {
    if (isExclusionViolation(error)) {
      throw appointmentConflict(exclusionTarget(error), roomName)
    }
    throw error
  }
}

/**
 * Lo que lleva una cita que ya existe (QA de la ficha del 9 nov: «Sumar a su cita del 10 nov»
 * en vez de darle otra visita). Recibe lo que se suma y lo que se quita: «Deshacer» quita lo
 * que se acaba de sumar. Solo una cita en pie y por venir, sin atención abierta; lo
 * nuevo, aceptado, por hacer y sin otra cita por venir que lo lleve (salvo que le falten
 * sesiones). La hora no cambia: no se le avisa a la persona. Si lo que lleva suele durar más que
 * la cita, se devuelve para que la pantalla lo diga; la cita no se alarga sola (podría pisar otra).
 * Lo sumado que su profesional no atiende (la regla de la agenda, `attendingRule`) también se
 * devuelve (`outsideService`): se avisa, no se frena, como al reservar con quien se pidió (ADR 0039).
 */
export async function setAppointmentPlanItems(
  tx: Db,
  orgId: string,
  actorUserId: string,
  id: string,
  input: { expectedVersion: number; add?: string[]; remove?: string[] },
): Promise<
  AppointmentItem & { usualMinutes: number | null; added: string[]; outsideService: string[] }
> {
  const current = await requireAppointment(tx, orgId, id, { lock: true })
  if (current.version !== input.expectedVersion)
    throw conflict("STALE_VERSION", "La cita cambió mientras la mirabas; vuelve a abrirla e intenta de nuevo")
  if (!(current.status === "programada" || current.status === "confirmada") || current.startsAt.getTime() <= Date.now())
    throw conflict("APPOINTMENT_STATUS", "Solo se suma a una cita por venir que sigue en pie")
  if ((await appointmentsInAttention(tx, orgId, [current.id])).has(current.id))
    throw conflict("APPOINTMENT_IN_ATTENTION", "La cita ya tiene su atención: lo que se hace hoy se registra ahí")
  const clean = (list: string[] | undefined) => [...new Set((list ?? []).map((value) => value.trim()).filter(Boolean))]
  const links = await tx
    .select({ planItemId: appointmentPlanItem.planItemId })
    .from(appointmentPlanItem)
    .where(and(eq(appointmentPlanItem.organizationId, orgId), eq(appointmentPlanItem.appointmentId, id)))
  const had = new Set(links.map((row) => row.planItemId))
  const removed = clean(input.remove).filter((planItemId) => had.has(planItemId))
  const added = clean(input.add).filter((planItemId) => !had.has(planItemId) && !removed.includes(planItemId))
  const wanted = [...[...had].filter((planItemId) => !removed.includes(planItemId)), ...added]
  await requireSchedulableItems(tx, orgId, current.patientId, added)
  // Lo que otra cita por venir ya lleva no se lleva dos veces, salvo la sesión siguiente de
  // un tratamiento de varias (`canBookAnother`).
  if (added.length > 0) {
    const elsewhere = await scheduledItems(tx, orgId, current.patientId, added)
    if (elsewhere.size > 0) {
      const counts = await sessionCountsOf(tx, orgId, [...elsewhere])
      const rows = await tx
        .select({
          id: treatmentPlanItem.id,
          status: treatmentPlanItem.status,
          decisionStatus: treatmentPlanItem.decisionStatus,
          plannedSessions: treatmentPlanItem.plannedSessions,
        })
        .from(treatmentPlanItem)
        .where(and(eq(treatmentPlanItem.organizationId, orgId), inArray(treatmentPlanItem.id, [...elsewhere])))
      if (rows.some((row) => !canBookAnother(row, counts.get(row.id) ?? { done: 0, booked: 0 })))
        throw onField(conflict("ITEM_SCHEDULED", "Ese tratamiento ya va en otra cita por venir"), "planItemIds")
    }
  }
  if (removed.length > 0)
    await tx
      .delete(appointmentPlanItem)
      .where(
        and(
          eq(appointmentPlanItem.organizationId, orgId),
          eq(appointmentPlanItem.appointmentId, id),
          inArray(appointmentPlanItem.planItemId, removed),
        ),
      )
  if (added.length > 0)
    await tx.insert(appointmentPlanItem).values(
      added.map((planItemId) => ({
        organizationId: orgId,
        patientId: current.patientId,
        appointmentId: id,
        planItemId,
        createdBy: actorUserId,
      })),
    )
  await tx
    .update(appointment)
    .set({ version: current.version + 1, updatedAt: new Date() })
    .where(and(eq(appointment.organizationId, orgId), eq(appointment.id, id)))
  await audit(tx, orgId, actorUserId, "appointment.plan_items_set", id, { added, removed })
  await notify(tx, { orgId, kind: "appointment.updated", at: new Date().toISOString() })
  // Lo que suele durar lo que lleva: el servicio de la cita y el de cada tratamiento sumado.
  const services = wanted.length
    ? await tx
        .select({ serviceId: treatmentPlanItem.serviceId, minutes: serviceCatalog.durationMin })
        .from(treatmentPlanItem)
        .leftJoin(
          serviceCatalog,
          and(eq(serviceCatalog.organizationId, treatmentPlanItem.organizationId), eq(serviceCatalog.id, treatmentPlanItem.serviceId)),
        )
        .where(and(eq(treatmentPlanItem.organizationId, orgId), inArray(treatmentPlanItem.id, wanted)))
    : []
  const own = current.serviceId ? services.find((row) => row.serviceId === current.serviceId) : undefined
  // Sin duración en su servicio, lo que dura una cita de la sede (M5): no cero.
  const [site] = await tx
    .select({ minutes: branch.appointmentDefaultMinutes })
    .from(branch)
    .where(and(eq(branch.organizationId, orgId), eq(branch.id, current.branchId)))
    .limit(1)
  const extra = services
    .filter((row) => row.serviceId !== current.serviceId)
    .reduce((sum, row) => sum + (row.minutes ?? site?.minutes ?? 0), 0)
  const usualMinutes = extra > 0 ? (own?.minutes ?? current.durationMin) + extra : null
  // Lo sumado cuyo servicio atiende otra especialidad, no la de quien tiene la cita.
  const outsideService: string[] = []
  if (added.length > 0) {
    const sums = await tx
      .select({ title: treatmentPlanItem.title, serviceId: treatmentPlanItem.serviceId })
      .from(treatmentPlanItem)
      .where(and(eq(treatmentPlanItem.organizationId, orgId), inArray(treatmentPlanItem.id, added)))
    for (const row of sums) {
      if (!row.serviceId) continue
      const rule = await attendingRule(tx, orgId, {
        serviceId: row.serviceId,
        branchId: current.branchId,
      })
      if (rule && !rule.professionalUserIds.includes(current.professionalUserId))
        outsideService.push(row.title)
    }
  }
  // Lo que de verdad se sumó: «Deshacer» quita solo eso, no lo que la cita ya llevaba.
  return { ...(await getAppointment(tx, orgId, id)), usualMinutes, added, outsideService }
}

/** Una cita por venir que se reservó para lo que ya se hizo: queda sin objeto (QA del 10 nov, M1). */
export interface FreedAppointment {
  id: string
  version: number
  startsAt: Date
  professionalName: string | null
  /** Para qué se reservó: «Endodoncia posterior vital». */
  wasFor: string
}

/**
 * Las citas por venir y en pie de la persona que solo llevaban tratamientos ya realizados (la
 * sesión 2 hecha antes, el mismo día de la 1): sin nada por hacer, recepción confirmaría una cita
 * vacía. El cierre las ofrece liberar o usar para lo que sigue.
 */
export async function freedAppointmentsOf(
  tx: Db,
  orgId: string,
  patientId: string,
  /** Los tratamientos que se terminaron (el cierre); null, todos los de la persona (la ficha). */
  planItemIds: readonly string[] | null,
): Promise<FreedAppointment[]> {
  const ids = planItemIds ? [...new Set(planItemIds)] : null
  if (ids?.length === 0) return []
  const rows = await tx.execute<{
    id: string
    version: number
    starts_at: Date | string
    professional_name: string | null
    was_for: string
  }>(sql`
    select a.id, a.version, a.starts_at, u.name as professional_name,
      string_agg(distinct item.title, ' y ') as was_for
    from appointment a
    join appointment_plan_item link on link.organization_id = a.organization_id and link.appointment_id = a.id
    join treatment_plan_item item on item.organization_id = link.organization_id and item.id = link.plan_item_id
    left join "user" u on u.id = a.professional_user_id
    where a.organization_id = ${orgId} and a.patient_id = ${patientId}::uuid
      and a.status in ('programada', 'confirmada') and a.starts_at > now()
      and ${ids ? sql`link.plan_item_id in (${sql.join(
        ids.map((id) => sql`${id}::uuid`),
        sql`, `,
      )})` : sql`true`}
      and item.status = 'realizado'
      and not exists (select 1 from appointment_plan_item other
        join treatment_plan_item open_item on open_item.organization_id = other.organization_id and open_item.id = other.plan_item_id
        where other.organization_id = a.organization_id and other.appointment_id = a.id
          and open_item.status not in ('realizado', 'cancelado'))
      and not exists (select 1 from clinical_follow_up f where f.organization_id = a.organization_id
        and f.appointment_id = a.id and f.status = 'programado')
      and not exists (select 1 from encounter e where e.organization_id = a.organization_id and e.appointment_id = a.id
        and e.status <> 'anulada')
      and not a.is_test
      -- Una cita con su propio servicio (la limpieza a la que se sumó la corona) no queda sin objeto
      -- porque la corona se hizo antes: solo si su servicio era el de lo terminado (revisión de la entrega 12).
      and (a.service_id is null or exists (select 1 from appointment_plan_item own_link
        join treatment_plan_item own_item on own_item.organization_id = own_link.organization_id and own_item.id = own_link.plan_item_id
        where own_link.organization_id = a.organization_id and own_link.appointment_id = a.id
          and own_item.status = 'realizado' and own_item.service_id = a.service_id))
    group by a.id, a.version, a.starts_at, u.name
    order by a.starts_at`)
  return rows.map((row) => ({
    id: row.id,
    version: Number(row.version),
    startsAt: new Date(row.starts_at),
    professionalName: row.professional_name,
    wasFor: row.was_for,
  }))
}

/**
 * «Usarla para la corona»: la cita que quedó sin objeto pasa a llevar otro tratamiento aceptado,
 * con su servicio (y su duración), en un solo paso. La misma operación para la pantalla y el
 * agente; lo que no admite «Sumar a su cita» tampoco lo admite esta.
 */
export async function reuseAppointment(
  tx: Db,
  orgId: string,
  actorUserId: string,
  id: string,
  input: { expectedVersion: number; planItemId?: string; planItemIds?: string[] },
): Promise<AppointmentItem> {
  // Uno o varios: «Usarla para Resina · 15 · Limpieza» lleva todo lo que se vuelve a hacer (estudio
  // de la atención, entrega 7). El servicio de la cita es el del primero.
  const wanted = [...new Set([...(input.planItemIds ?? []), ...(input.planItemId ? [input.planItemId] : [])])]
  if (wanted.length === 0) throw validation("Elige para qué se usa la cita")
  const current = await requireAppointment(tx, orgId, id, { lock: true })
  const links = await tx
    .select({ planItemId: appointmentPlanItem.planItemId })
    .from(appointmentPlanItem)
    .where(
      and(eq(appointmentPlanItem.organizationId, orgId), eq(appointmentPlanItem.appointmentId, id)),
    )
  const items = await tx
    .select({ id: treatmentPlanItem.id, serviceId: treatmentPlanItem.serviceId })
    .from(treatmentPlanItem)
    .where(
      and(
        eq(treatmentPlanItem.organizationId, orgId),
        eq(treatmentPlanItem.patientId, current.patientId),
        inArray(treatmentPlanItem.id, wanted),
      ),
    )
  if (items.length !== wanted.length) throw notFound("Tratamiento")
  const first = items.find((item) => item.id === wanted[0])
  const changed = await setAppointmentPlanItems(tx, orgId, actorUserId, id, {
    expectedVersion: input.expectedVersion,
    add: wanted,
    remove: links
      .map((row) => row.planItemId)
      .filter((planItemId) => !wanted.includes(planItemId)),
  })
  if (first?.serviceId && first.serviceId !== current.serviceId)
    return updateAppointment(tx, orgId, actorUserId, id, {
      expectedVersion: changed.version,
      serviceId: first.serviceId,
    })
  return changed
}

/**
 * «Vino» (decisión B1 del 10 nov): una cita pasada que nadie cerró y a la que la persona sí vino
 * (a pagar, a recoger un papel, o la atendieron sin abrir la atención de la cita) queda atendida
 * sin abrir otra atención. Es la excepción a «atendida solo al firmar su atención» (ADR 0032):
 * lo dice una persona del equipo con `appointments.write`, queda en la actividad como
 * `appointment.status_atendida` con `by: "vino"` y sin atención, y no registra nada clínico: el
 * control que llevaba vuelve a pendiente y lo que traía de su plan sigue por hacer.
 */
export async function markAppointmentCame(
  tx: Db,
  orgId: string,
  actorUserId: string,
  id: string,
  options: { expectedVersion?: number } = {},
): Promise<AppointmentItem> {
  const current = await requireAppointment(tx, orgId, id, { lock: true })
  if (current.status === "atendida") return getAppointment(tx, orgId, id)
  assertVersion(current, options.expectedVersion)
  // «No vino» por error en un día que ya pasó también se corrige con «Vino».
  if (current.status !== "programada" && current.status !== "confirmada" && current.status !== "no_asistio")
    throw conflict("APPOINTMENT_STATUS", "Solo se marca «Vino» en una cita que sigue en pie")
  if (current.startsAt.getTime() > Date.now())
    throw conflict("APPOINTMENT_NOT_YET", "Todavía no es su hora: cuando llegue, «Llegó»")
  const linked = await linkedEncounter(tx, orgId, current.id)
  if (linked)
    throw conflict(
      "APPOINTMENT_IN_ATTENTION",
      linked.status === "borrador"
        ? "La cita tiene una atención en curso: termínala y la cita queda atendida al firmar"
        : "La cita ya tiene su atención",
    )
  // Antes que la cita: el control que llevaba vuelve a pendiente y suelta la cita.
  if (current.status !== "no_asistio") await releaseFollowUps(tx, orgId, actorUserId, id, "atendida")
  const at = new Date()
  // Sin hora de llegada inventada: no se sabe a qué hora llegó. Queda quién lo marcó y cuándo
  // (la auditoría), y el profesional ve en «Te espera» que falta registrar lo que se hizo.
  await tx
    .update(appointment)
    .set({ status: "atendida", version: current.version + 1, updatedAt: at })
    .where(and(eq(appointment.organizationId, orgId), eq(appointment.id, id)))
  await audit(tx, orgId, actorUserId, "appointment.status_atendida", id, {
    from: current.status,
    by: "vino",
    withoutEncounter: true,
  })
  // Vino: cuenta como la cita a la que asistió, igual que al firmar su atención.
  if (!(await countRecoveredAppointment(tx, orgId, id, at)))
    await countAgendaUpgrade(tx, orgId, id, at)
  await cancelPendingForAppointment(tx, orgId, id, "cita atendida")
  await invalidateAppointmentTokens(tx, orgId, id)
  await notify(tx, { orgId, kind: "appointment.updated", at: at.toISOString() })
  return getAppointment(tx, orgId, id)
}

/**
 * «Deshacer» de «Vino»: la cita vuelve a como estaba (sin cerrar o «No vino»)
 * mientras nadie haya registrado su atención. El cobro no hace nada aparte: la
 * acción de la cita queda anulada sola cuando la cita deja de estar atendida
 * (`listPeriodActions`). Solo deshace lo que hizo «Vino», no el cierre de una atención.
 */
export async function undoAppointmentCame(
  tx: Db,
  orgId: string,
  actorUserId: string,
  id: string,
  options: { expectedVersion?: number } = {},
): Promise<AppointmentItem> {
  const current = await requireAppointment(tx, orgId, id, { lock: true })
  if (current.status !== "atendida") return getAppointment(tx, orgId, id)
  assertVersion(current, options.expectedVersion)
  if (await linkedEncounter(tx, orgId, id))
    throw conflict("ATTENTION_STARTED", "Ya se registró su atención: «Vino» no se puede deshacer")
  const [came] = await tx
    .select({ metadata: auditEvent.metadata })
    .from(auditEvent)
    .where(
      and(
        eq(auditEvent.organizationId, orgId),
        eq(auditEvent.entity, "appointment"),
        eq(auditEvent.entityId, id),
        eq(auditEvent.action, "appointment.status_atendida"),
      ),
    )
    .orderBy(desc(auditEvent.createdAt))
    .limit(1)
  const metadata = came?.metadata as { from?: string; by?: string } | null
  if (metadata?.by !== "vino")
    throw conflict("APPOINTMENT_ATTENDED", "La cita se atendió con su atención: su estado no cambia")
  // Lo que ya se cobró por esta cita (la recuperó Argos o la reservó Sofi) no se deshace por aquí:
  // el periodo cerrado no cambia. Se corrige con la revisión del cobro.
  const [charged] = await tx
    .select({ id: saasAction.id })
    .from(saasAction)
    .where(and(eq(saasAction.organizationId, orgId), eq(saasAction.appointmentId, id), isNotNull(saasAction.chargeId)))
    .limit(1)
  if (charged)
    throw conflict("APPOINTMENT_CHARGED", "Esta cita ya se cobró como atendida: «Vino» no se puede deshacer")
  const status = metadata.from === "confirmada" || metadata.from === "no_asistio" ? metadata.from : "programada"
  // La versión anterior de «Vino» ponía la llegada a la hora de la cita: no ocurrió, se quita.
  const invented = current.arrivedAt !== null && current.arrivedAt.getTime() === current.startsAt.getTime()
  const roomName = (await roomWord(tx, orgId)).one
  try {
    await tx
      .update(appointment)
      .set({
        status,
        ...(invented || status === "no_asistio" ? { arrivedAt: null, arrivedBy: null } : {}),
        version: current.version + 1,
        updatedAt: new Date(),
      })
      .where(and(eq(appointment.organizationId, orgId), eq(appointment.id, id)))
  } catch (error) {
    if (isExclusionViolation(error)) {
      throw appointmentConflict(exclusionTarget(error), roomName, "a esa hora: ciérrala de otra forma")
    }
    throw error
  }
  // Los controles que «Vino» soltó vuelven a esta cita, como estaban.
  if (status !== "no_asistio") await relinkFollowUps(tx, orgId, actorUserId, id, "vino")
  await audit(tx, orgId, actorUserId, "appointment.came_undone", id, { to: status })
  await notify(tx, { orgId, kind: "appointment.updated", at: new Date().toISOString() })
  return getAppointment(tx, orgId, id)
}

/**
 * «No hace falta»: la cita cerrada con «Vino» no tendrá su atención registrada
 * (un control rápido, algo que se anotó en papel). Quita la fila «atendida sin
 * registrar» de su profesional; queda quién lo decidió en la actividad de la cita.
 */
export async function skipAppointmentRecord(tx: Db, orgId: string, actorUserId: string, id: string): Promise<AppointmentItem> {
  const current = await requireAppointment(tx, orgId, id, { lock: true })
  if (current.status !== "atendida")
    throw conflict("APPOINTMENT_STATUS", "Solo una cita atendida puede quedar sin su atención registrada")
  // Lo decide quien la atendió: es su historia la que queda sin ese registro.
  if (current.professionalUserId !== actorUserId)
    throw new ServiceError("FORBIDDEN", 403, "Lo decide quien atendió la cita: es su registro")
  if (await linkedEncounter(tx, orgId, id)) return getAppointment(tx, orgId, id)
  // Dicho una vez basta.
  const [already] = await tx
    .select({ id: auditEvent.id })
    .from(auditEvent)
    .where(
      and(
        eq(auditEvent.organizationId, orgId),
        eq(auditEvent.entity, "appointment"),
        eq(auditEvent.entityId, id),
        eq(auditEvent.action, "appointment.record_skipped"),
        gt(auditEvent.createdAt, current.updatedAt),
      ),
    )
    .limit(1)
  if (already) return getAppointment(tx, orgId, id)
  await audit(tx, orgId, actorUserId, "appointment.record_skipped", id, {})
  await notify(tx, { orgId, kind: "appointment.updated", at: new Date().toISOString() })
  return getAppointment(tx, orgId, id)
}

/** Quién pidió cancelar: lo que recepción anota al liberar el hueco. */
export const APPOINTMENT_CANCEL_REASONS = ["paciente", "clinica", "otro"] as const
export type AppointmentCancelReason = (typeof APPOINTMENT_CANCEL_REASONS)[number]

/**
 * Lo que la cita no admite (ADR 0032): «atendida» solo llega al firmar su
 * atención, una cita atendida ya no cambia, y la que tiene llegada o una
 * atención en curso no se cancela ni se marca «No vino» sin deshacer antes eso.
 */
async function assertStatusTransition(
  tx: Db,
  orgId: string,
  current: typeof appointment.$inferSelect,
  next: AppointmentStatus,
): Promise<void> {
  if (current.status === "atendida") {
    throw conflict("APPOINTMENT_ATTENDED", "La cita ya se atendió: su estado no cambia")
  }
  // Lo cerrado no vuelve a ocupar su hueco por esta vía: una cancelada se reagenda y
  // a quien no vino se le marca «Llegó» (hoy) o «Vino» (otro día), cada una con sus efectos.
  if (current.status === "cancelada") {
    throw conflict("APPOINTMENT_CLOSED", "La cita está cancelada: si vuelve, reserva otra con «Reagendar»")
  }
  if (current.status === "no_asistio" && next !== "atendida") {
    throw conflict("APPOINTMENT_CLOSED", "La cita quedó «No vino»: si llegó, márcalo con «Llegó» o «Vino»")
  }
  const linked = await linkedEncounter(tx, orgId, current.id)
  if (next === "atendida") {
    if (linked?.status !== "finalizada") {
      throw conflict(
        "ATTENDED_BY_ENCOUNTER",
        "La cita queda atendida al firmar su atención: ábrela con «Atender»",
      )
    }
    return
  }
  if (linked?.status === "borrador") {
    throw conflict(
      "APPOINTMENT_IN_ATTENTION",
      "La cita tiene una atención en curso: termínala o anúlala antes de cambiar la cita",
    )
  }
  if (current.arrivedAt) {
    throw conflict(
      "APPOINTMENT_ARRIVED",
      next === "no_asistio"
        ? "La persona ya llegó: si fue un error, deshaz la llegada antes de marcar «No vino»"
        : "La persona ya llegó: deshaz la llegada antes de cambiar la cita",
    )
  }
  if (next === "programada") throw conflict("APPOINTMENT_STATUS", "Una cita confirmada no vuelve a «por confirmar»")
  if (next === "no_asistio" && current.startsAt.getTime() > Date.now()) {
    throw conflict("APPOINTMENT_NOT_YET", "Todavía no es su hora: «No vino» se marca cuando ya pasó. Si avisó que no viene, cancela la cita.")
  }
}

/** La cita es de hoy en la zona de su sede. */
async function isToday(tx: Db, orgId: string, row: typeof appointment.$inferSelect, now: Date): Promise<boolean> {
  const zone = await branchZone(tx, orgId, row.branchId)
  return localDay(row.startsAt, zone) === localDay(now, zone)
}

/**
 * «Llegó» (ADR 0032): anota la hora en que llegó la persona y quién lo marcó.
 * Vale para una cita de hoy que sigue en pie o que se marcó «No vino» (llega
 * tarde: la cita se recupera si su hueco sigue libre). Llegar confirma la cita
 * si estaba por confirmar y cancela los recordatorios que faltaban. Deshacer
 * (`arrived: false`) devuelve la cita a como estaba, mientras no haya empezado
 * su atención. La marcan recepción y el odontólogo (`appointments.write`).
 */
export async function setAppointmentArrival(
  tx: Db,
  orgId: string,
  actorUserId: string,
  id: string,
  arrived: boolean,
  now: Date = new Date(),
  options: { expectedVersion?: number } = {},
): Promise<AppointmentItem> {
  const current = await requireAppointment(tx, orgId, id, { lock: true })
  if (arrived) {
    if (current.arrivedAt) return getAppointment(tx, orgId, id)
    assertVersion(current, options.expectedVersion)
    assertNotAttendingTest(current, "atendida")
    if (current.status === "atendida") throw conflict("APPOINTMENT_ATTENDED", "La cita ya se atendió")
    if (current.status === "cancelada") {
      throw conflict("APPOINTMENT_CANCELLED", "La cita está cancelada: reserva otra con «Reagendar»")
    }
    if (!(await isToday(tx, orgId, current, now))) {
      throw conflict("APPOINTMENT_NOT_TODAY", "Solo se marca la llegada de una cita de hoy")
    }
    // La palabra va antes del intento: si la base lo rechaza, la transacción ya no admite consultas.
    const roomName = (await roomWord(tx, orgId)).one
    try {
      // Recuperar una cita «No vino» vuelve a ocupar su hueco: la exclusión de
      // la base dice si sigue libre.
      const [updated] = await tx
        .update(appointment)
        .set({
          status: "confirmada",
          arrivedAt: sql`now()`,
          arrivedBy: actorUserId,
          version: current.version + 1,
          updatedAt: new Date(),
        })
        .where(and(eq(appointment.organizationId, orgId), eq(appointment.id, id)))
        .returning({ id: appointment.id })
      if (!updated) throw notFound("Cita")
    } catch (error) {
      if (isExclusionViolation(error)) {
        throw appointmentConflict(exclusionTarget(error), roomName, "a esa hora: reagenda la cita")
      }
      throw error
    }
    await audit(tx, orgId, actorUserId, "appointment.arrived", id, { from: current.status })
    if (current.status === "no_asistio") await relinkFollowUps(tx, orgId, actorUserId, id)
    await cancelPendingForAppointment(tx, orgId, id, "llegó a la cita")
    await invalidateAppointmentTokens(tx, orgId, id)
  } else {
    if (!current.arrivedAt) return getAppointment(tx, orgId, id)
    if (current.status === "atendida" || (await linkedEncounter(tx, orgId, id))) {
      throw conflict(
        "ATTENTION_STARTED",
        "Ya empezó su atención: la llegada no se puede deshacer",
      )
    }
    // Vuelve al estado que tenía antes de llegar: por confirmar o «No vino».
    const [arrival] = await tx
      .select({ metadata: auditEvent.metadata })
      .from(auditEvent)
      .where(
        and(
          eq(auditEvent.organizationId, orgId),
          eq(auditEvent.entity, "appointment"),
          eq(auditEvent.entityId, id),
          eq(auditEvent.action, "appointment.arrived"),
        ),
      )
      .orderBy(desc(auditEvent.createdAt))
      .limit(1)
    const before = (arrival?.metadata as { from?: string } | null)?.from
    const status = before === "programada" || before === "no_asistio" ? before : current.status
    // Vuelve a «No vino»: el control se suelta otra vez, como al marcarlo.
    if (status === "no_asistio") await releaseFollowUps(tx, orgId, actorUserId, id, "no_asistio")
    const [updated] = await tx
      .update(appointment)
      .set({ status, arrivedAt: null, arrivedBy: null, version: current.version + 1, updatedAt: new Date() })
      .where(and(eq(appointment.organizationId, orgId), eq(appointment.id, id)))
      .returning({ id: appointment.id })
    if (!updated) throw notFound("Cita")
    await audit(tx, orgId, actorUserId, "appointment.arrival_undone", id, { to: status })
  }
  await notify(tx, { orgId, kind: "appointment.updated", at: new Date().toISOString() })
  return getAppointment(tx, orgId, id)
}

/**
 * «Atender» marca la llegada si nadie lo hizo (ADR 0032): a la misma hora en
 * que empieza la atención (`now()` de la transacción), así esa espera queda
 * sin dato. Solo para una cita de hoy que sigue en pie; si ya llegó, no la
 * toca. Devuelve si la marcó.
 */
export async function markArrivedOnAttend(
  tx: Db,
  orgId: string,
  actorUserId: string,
  appointmentId: string,
  now: Date = new Date(),
): Promise<boolean> {
  const current = await requireAppointment(tx, orgId, appointmentId, { lock: true })
  if (current.arrivedAt) return false
  assertNotAttendingTest(current, "atendida")
  if (current.status !== "programada" && current.status !== "confirmada") return false
  if (!(await isToday(tx, orgId, current, now))) return false
  await tx
    .update(appointment)
    .set({
      status: "confirmada",
      arrivedAt: sql`now()`,
      arrivedBy: actorUserId,
      version: current.version + 1,
      updatedAt: new Date(),
    })
    .where(and(eq(appointment.organizationId, orgId), eq(appointment.id, appointmentId)))
  await audit(tx, orgId, actorUserId, "appointment.arrived", appointmentId, { from: current.status, via: "atencion" })
  await cancelPendingForAppointment(tx, orgId, appointmentId, "llegó a la cita")
  await invalidateAppointmentTokens(tx, orgId, appointmentId)
  return true
}

/**
 * Transición explícita; cancelada y no_asistio liberan el recurso en DB. Al
 * cancelar, el motivo y la nota (opcionales) quedan en la auditoría de la cita.
 * El actor es nulo cuando quien confirma o cancela es la propia persona desde
 * su enlace o su conversación; `via` deja dicho por dónde llegó el cambio y
 * `conversationId`, en cuál. Al cancelar una cita por venir el agente le
 * avisa a la persona con la opción de reservar otra (salvo `notice: false`).
 */
export async function setAppointmentStatus(
  tx: Db,
  orgId: string,
  actorUserId: string | null,
  id: string,
  status: string,
  detail?: { cancelReason?: string; cancelNote?: string; via?: string; conversationId?: string; notice?: boolean; expectedVersion?: number },
): Promise<AppointmentItem> {
  const next = assertStatus(status)
  const current = await requireAppointment(tx, orgId, id, { lock: true })
  if (current.status === next) return getAppointment(tx, orgId, id)
  assertVersion(current, detail?.expectedVersion)
  assertNotAttendingTest(current, next)
  await assertStatusTransition(tx, orgId, current, next)
  const metadata: Record<string, unknown> = { from: current.status }
  if (detail?.via) metadata.via = detail.via
  if (detail?.conversationId) metadata.conversationId = detail.conversationId
  if (next === "cancelada") {
    if (detail?.cancelReason !== undefined) {
      if (!(APPOINTMENT_CANCEL_REASONS as readonly string[]).includes(detail.cancelReason)) {
        throw validation(`Motivo de cancelación inválido: ${detail.cancelReason}`)
      }
      metadata.cancelReason = detail.cancelReason
    }
    const note = detail?.cancelNote?.trim()
    if (note) metadata.cancelNote = note.slice(0, 500)
  }
  // La palabra va antes del intento: si la base lo rechaza, la transacción ya no admite consultas.
  const roomName = (await roomWord(tx, orgId)).one
  try {
    // Antes que la cita: el disparador de la base devolvería el control sin soltar la cita.
    if (next === "cancelada" || next === "no_asistio") await releaseFollowUps(tx, orgId, actorUserId, id, next)
    const [updated] = await tx
      .update(appointment)
      .set({ status: next, version: current.version + 1, updatedAt: new Date() })
      .where(and(eq(appointment.organizationId, orgId), eq(appointment.id, id)))
      .returning({ id: appointment.id })
    if (!updated) throw notFound("Cita")
    await audit(tx, orgId, actorUserId, `appointment.status_${next}`, id, metadata)
    // El paciente asistió: si el Administrador lo recuperó, cuenta la cita (ADR 0031).
    // Si no, y la reservó Sofi, su conversación sube de «Gestiona» a «Agenda» (ADR 0085): nunca las dos.
    if (next === "atendida") {
      const at = new Date()
      if (!(await countRecoveredAppointment(tx, orgId, id, at))) await countAgendaUpgrade(tx, orgId, id, at)
    }
    // Confirmar no deja a la persona sin el aviso de poco antes: «Te esperamos» sale
    // igual, ya sin «Confirmar» (ADR 0113). Lo demás termina la cita y sus avisos.
    if (next !== "confirmada") await cancelPendingForAppointment(tx, orgId, id, `cita ${next}`)
    await invalidateAppointmentTokens(tx, orgId, id)
    const notice =
      next === "cancelada" && detail?.notice !== false && !current.isTest
        ? await enqueueAppointmentNotice(tx, orgId, id, "cancelada")
        : null
    // Cancelar la evaluación que llevó su oportunidad a «Evaluación agendada»
    // la devuelve a «Interesado» si no le queda otra cita (ADR 0028).
    if (
      next === "cancelada" &&
      (current.status === "programada" || current.status === "confirmada") &&
      current.startsAt.getTime() > Date.now()
    ) {
      await returnForCancelledAppointment(tx, orgId, { patientId: current.patientId, startsAt: current.startsAt })
    }
    await notify(tx, { orgId, kind: "appointment.updated", at: new Date().toISOString() })
    const item = await getAppointment(tx, orgId, id)
    return notice ? { ...item, notice } : item
  } catch (error) {
    if (isExclusionViolation(error)) {
      throw appointmentConflict(exclusionTarget(error), roomName)
    }
    throw error
  }
}

/**
 * Una cita que se cancela o a la que no vino deja de ser la del control
 * (ADR 0152): sus controles reservados vuelven a «pendiente», sin la cita, y
 * así salen otra vez en lo que falta agendar. La auditoría guarda cuál era.
 */
async function releaseFollowUps(
  tx: Db,
  orgId: string,
  actorUserId: string | null,
  appointmentId: string,
  next: "cancelada" | "no_asistio" | "atendida",
): Promise<void> {
  const released = await tx
    .update(clinicalFollowUp)
    .set({ status: "pendiente", appointmentId: null, updatedAt: new Date() })
    .where(
      and(
        eq(clinicalFollowUp.organizationId, orgId),
        eq(clinicalFollowUp.appointmentId, appointmentId),
        eq(clinicalFollowUp.status, "programado"),
      ),
    )
    .returning({ id: clinicalFollowUp.id, patientId: clinicalFollowUp.patientId })
  for (const row of released) {
    await tx.insert(auditEvent).values({
      organizationId: orgId,
      actorUserId,
      entity: "clinical_follow_up",
      entityId: row.id,
      action: "follow_up.unscheduled",
      metadata: { patientId: row.patientId, appointmentId, by: next === "cancelada" ? "cita_cancelada" : next === "atendida" ? "vino" : "no_vino" },
    })
  }
}

/**
 * «No vino» y después «Llegó» (el mismo día, porque la llegada es de hoy): el
 * control que soltó ese «No vino» vuelve a esta cita. Se elige así, y no
 * esperar al día siguiente para soltarlo, porque no hace falta un trabajo
 * aparte: la auditoría ya dice qué control soltó y la cita vuelve a estar en pie.
 * Solo el que sigue pendiente y sin otra cita.
 */
async function relinkFollowUps(
  tx: Db,
  orgId: string,
  actorUserId: string | null,
  appointmentId: string,
  releasedBy: "no_vino" | "vino" = "no_vino",
): Promise<void> {
  const released = await tx
    .select({ id: auditEvent.entityId })
    .from(auditEvent)
    .where(
      and(
        eq(auditEvent.organizationId, orgId),
        eq(auditEvent.entity, "clinical_follow_up"),
        eq(auditEvent.action, "follow_up.unscheduled"),
        sql`${auditEvent.metadata}->>'appointmentId' = ${appointmentId}`,
        sql`${auditEvent.metadata}->>'by' = ${releasedBy}`,
      ),
    )
  const ids = [...new Set(released.flatMap((row) => (row.id ? [row.id] : [])))]
  if (ids.length === 0) return
  const [visit] = await tx
    .select({ patientId: appointment.patientId })
    .from(appointment)
    .where(and(eq(appointment.organizationId, orgId), eq(appointment.id, appointmentId)))
  if (!visit) return
  const relinked = await tx
    .update(clinicalFollowUp)
    .set({ status: "programado", appointmentId, updatedAt: new Date() })
    .where(
      and(
        eq(clinicalFollowUp.organizationId, orgId),
        eq(clinicalFollowUp.patientId, visit.patientId),
        inArray(clinicalFollowUp.id, ids),
        eq(clinicalFollowUp.status, "pendiente"),
        sql`${clinicalFollowUp.appointmentId} is null`,
      ),
    )
    .returning({ id: clinicalFollowUp.id })
  for (const row of relinked) {
    await tx.insert(auditEvent).values({
      organizationId: orgId,
      actorUserId,
      entity: "clinical_follow_up",
      entityId: row.id,
      action: "follow_up.scheduled",
      metadata: { patientId: visit.patientId, appointmentId, by: "llego" },
    })
  }
}

/** Alta de unidad dental (recepción no la crea; la hace owner/admin en configuración o seed). */
export async function createRoom(
  tx: Db,
  orgId: string,
  input: { branchId: string; name: string },
): Promise<{ id: string }> {
  const name = input.name.trim()
  if (!name) throw invalidField("name", `Escribe el nombre de la ${(await roomWord(tx, orgId)).one}.`)
  await resolveBranch(tx, orgId, input.branchId)
  const [created] = await tx
    .insert(scheduleRoom)
    .values({ organizationId: orgId, branchId: input.branchId, name })
    .returning({ id: scheduleRoom.id })
  if (!created) throw new Error("No se pudo crear la unidad de atención")
  return created
}

/** Una unidad dental tal como la administra Configuración: también las desactivadas. */
export interface RoomItem {
  id: string
  name: string
  isActive: boolean
  /** Citas en pie que aún no terminan en esa unidad dental: no se mueven solas al desactivarla. */
  upcomingAppointments: number
}

/**
 * Unidades dentales de la sede para administrarlas: activas y desactivadas, con las
 * citas en pie que cada uno tiene por delante. La agenda sigue leyendo solo
 * los activos (`listScheduleResources`).
 */
export async function listRooms(
  tx: Db,
  orgId: string,
  input: { branchId: string; now?: Date },
): Promise<RoomItem[]> {
  const resolved = await resolveBranch(tx, orgId, input.branchId)
  const now = input.now ?? new Date()
  const [rooms, standing] = await Promise.all([
    tx
      .select({ id: scheduleRoom.id, name: scheduleRoom.name, isActive: scheduleRoom.isActive })
      .from(scheduleRoom)
      .where(and(eq(scheduleRoom.organizationId, orgId), eq(scheduleRoom.branchId, resolved.id)))
      .orderBy(asc(scheduleRoom.name)),
    tx
      .select({ roomId: appointment.roomId, total: sql<number>`count(*)::int` })
      .from(appointment)
      .where(
        and(
          eq(appointment.organizationId, orgId),
          eq(appointment.branchId, resolved.id),
          inArray(appointment.status, ["programada", "confirmada"]),
          gt(appointment.endsAt, now),
        ),
      )
      .groupBy(appointment.roomId),
  ])
  const upcoming = new Map(standing.map((row) => [row.roomId, row.total]))
  return rooms.map((room) => ({ ...room, upcomingAppointments: upcoming.get(room.id) ?? 0 }))
}

/**
 * Cambia el nombre de una unidad dental o la desactiva y reactiva. Desactivarla la saca
 * de las reservas nuevas; sus citas en pie se conservan en ella y no se mueven
 * solas (quien la desactiva ve cuántas son antes de confirmar).
 */
export async function updateRoom(
  tx: Db,
  orgId: string,
  actorUserId: string,
  id: string,
  patch: { name?: string; isActive?: boolean },
): Promise<{ id: string; name: string; isActive: boolean }> {
  const set: Partial<typeof scheduleRoom.$inferInsert> = {}
  const fields: string[] = []
  if (patch.name !== undefined) {
    const name = patch.name.trim()
    if (!name || name.length > 120) {
      throw invalidField("name", `El nombre de la ${(await roomWord(tx, orgId)).one} debe tener entre 1 y 120 caracteres.`)
    }
    set.name = name
    fields.push("name")
  }
  if (patch.isActive !== undefined) {
    set.isActive = patch.isActive
    fields.push("isActive")
  }
  if (fields.length === 0) throw validation(`Indica qué cambia de la ${(await roomWord(tx, orgId)).one}`)
  const [updated] = await tx
    .update(scheduleRoom)
    .set({ ...set, updatedAt: new Date() })
    .where(and(eq(scheduleRoom.organizationId, orgId), eq(scheduleRoom.id, id)))
    .returning({ id: scheduleRoom.id, name: scheduleRoom.name, isActive: scheduleRoom.isActive })
  if (!updated) throw roomNotFound((await roomWord(tx, orgId)).one)
  await tx.insert(auditEvent).values({
    organizationId: orgId,
    actorUserId,
    action: "schedule_room.updated",
    entity: "schedule_room",
    entityId: id,
    metadata: { fields, ...(patch.isActive !== undefined ? { isActive: patch.isActive } : {}) },
  })
  return updated
}
