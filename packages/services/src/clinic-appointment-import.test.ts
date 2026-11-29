import { randomUUID } from "node:crypto"
import { type Db, withOrgContext } from "@odentia/db"
import { clinicImportRow } from "@odentia/db/schema/admin-imports"
import { appointment, scheduleRoom } from "@odentia/db/schema/agenda"
import { invitation, member, user } from "@odentia/db/schema/auth"
import { automationJob } from "@odentia/db/schema/automation"
import { branch } from "@odentia/db/schema/org"
import { and, eq } from "drizzle-orm"
import { beforeAll, describe, expect, it } from "vitest"
import type { AdminActor } from "./admin-core.js"
import { createAppointment, moveAppointment } from "./appointments.js"
import { setProfessionalSchedule, zonedTimeToUtc } from "./availability.js"
import { runClinicAppointmentImport } from "./clinic-appointment-import.js"
import type { ClinicAppointmentPlan, ClinicAppointmentRow } from "./clinic-appointment-plan.js"
import { applyClinicImportBatch } from "./clinic-import.js"
import { appDb, insertOrg, ownerDb, setupTestDb } from "./test-setup.js"

setupTestDb()

const ORG = randomUUID()
const OWNER = `owner-${ORG}`
const PRO = `pro-${ORG}`
const PRO2 = `pro2-${ORG}`
const PRO_EMAIL = "ana.torres@citas.test"
const INVITED = "luis.paredes@citas.test"
const admin: AdminActor = { userId: `t-cita-admin-${ORG}`, role: "admin" }
const support: AdminActor = { userId: `t-cita-support-${ORG}`, role: "support" }
let branchId = ""

/** Un día de Lima a `days` de hoy, como lo escribe el plan. */
function dayFromNow(days: number): string {
  return new Date(Date.now() + days * 86_400_000).toLocaleDateString("en-CA", {
    timeZone: "America/Lima",
  })
}
const FUTURE = dayFromNow(4)
const PAST = dayFromNow(-2)

function cita(
  key: string,
  patientKey: string,
  extra: Partial<ClinicAppointmentRow> = {},
): ClinicAppointmentRow {
  return {
    key,
    patient: { key: patientKey },
    professional: PRO_EMAIL,
    branch: "centro",
    room: "Unidad dental 1",
    date: FUTURE,
    time: "09:00",
    durationMin: 30,
    status: "programada",
    origin: { file: "agenda.xlsx", row: 2 },
    ...extra,
  }
}

function planOf(appointments: ClinicAppointmentRow[]): ClinicAppointmentPlan {
  return {
    kind: "citas",
    version: 1,
    countryCode: "PE",
    cutoff: dayFromNow(0),
    sources: [{ name: "agenda.xlsx", sha256: "c".repeat(64) }],
    appointments,
    omitted: [
      {
        file: "agenda.xlsx",
        row: 9,
        reason: "Cancelada, atendida o no vino en el sistema anterior: no se carga",
      },
    ],
  }
}

const inOrg = <T>(fn: (tx: Db) => Promise<T>) => withOrgContext(ownerDb, ORG, fn)
/** El ensayo: lo mismo que la carga, en una transacción que se deshace (como `clinic-load.ts`). */
async function rehearse(plan: ClinicAppointmentPlan) {
  const rollback = new Error("ensayo")
  let result: Awaited<ReturnType<typeof runClinicAppointmentImport>> | null = null
  await inOrg(async (tx) => {
    result = await runClinicAppointmentImport(tx, ORG, admin, plan, { mode: "ensayo" })
    throw rollback
  }).catch((error) => {
    if (error !== rollback) throw error
  })
  return result!
}
const load = (plan: ClinicAppointmentPlan) =>
  inOrg((tx) => runClinicAppointmentImport(tx, ORG, admin, plan, { mode: "cargar" }))
const statusOf = (result: Awaited<ReturnType<typeof load>>, key: string) =>
  result.rows.find((row) => row.key === key)
const appointmentsOf = () =>
  ownerDb.select().from(appointment).where(eq(appointment.organizationId, ORG))

beforeAll(async () => {
  await insertOrg(ownerDb, ORG, `citas-${ORG}`)
  await ownerDb.insert(user).values([
    { id: OWNER, name: "Dueña", email: `${OWNER}@citas.test`, emailVerified: true },
    { id: PRO, name: "Dra. Ana Torres", email: PRO_EMAIL, emailVerified: true },
    { id: PRO2, name: "Dr. Raúl Díaz", email: "raul.diaz@citas.test", emailVerified: true },
    ...[admin, support].map((actor) => ({
      id: actor.userId,
      name: `Equipo ${actor.role}`,
      email: `${actor.userId}@odentia.test`,
      emailVerified: true,
    })),
  ])
  await ownerDb.insert(member).values([
    { id: `m-${OWNER}`, userId: OWNER, organizationId: ORG, role: "owner", createdAt: new Date() },
    { id: `m-${PRO}`, userId: PRO, organizationId: ORG, role: "clinician", createdAt: new Date() },
    {
      id: `m-${PRO2}`,
      userId: PRO2,
      organizationId: ORG,
      role: "clinician",
      createdAt: new Date(),
    },
  ])
  // El Dr. Paredes todavía no aceptó su invitación.
  await ownerDb.insert(invitation).values({
    id: `inv-${ORG}`,
    organizationId: ORG,
    email: INVITED,
    role: "clinician",
    status: "pending",
    expiresAt: new Date(Date.now() + 5 * 86_400_000),
    inviterId: OWNER,
  })
  const [site] = await ownerDb
    .insert(branch)
    .values({ organizationId: ORG, name: "Centro", timezone: "America/Lima" })
    .returning({ id: branch.id })
  branchId = site!.id
  await ownerDb
    .insert(scheduleRoom)
    .values({ organizationId: ORG, branchId, name: "Unidad dental 1" })
  await withOrgContext(appDb, ORG, (tx) =>
    setProfessionalSchedule(tx, ORG, OWNER, {
      branchId,
      professionalUserId: PRO,
      rules: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
        weekday,
        startMin: 7 * 60,
        endMin: 20 * 60,
      })),
    }),
  )
  await withOrgContext(appDb, ORG, (tx) =>
    setProfessionalSchedule(tx, ORG, OWNER, {
      branchId,
      professionalUserId: PRO2,
      rules: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({
        weekday,
        startMin: 7 * 60,
        endMin: 20 * 60,
      })),
    }),
  )
  // Los pacientes ya entraron con la carga de pacientes.
  await inOrg((tx) =>
    applyClinicImportBatch(
      tx,
      ORG,
      admin,
      {
        version: 1,
        countryCode: "PE",
        sources: [{ name: "pacientes.xlsx", sha256: "b".repeat(64) }],
        people: [
          {
            key: "1043",
            patient: true,
            demographics: {
              displayName: "Ana Lucía Torres",
              givenNames: "Ana Lucía",
              familyName: "Torres",
              docType: "DNI",
              docNumber: "40404040",
            },
          },
          {
            key: "1044",
            patient: true,
            demographics: {
              displayName: "Carmen Huamán",
              givenNames: "Carmen",
              familyName: "Huamán",
              docType: "DNI",
              docNumber: "41414141",
            },
          },
        ],
        omitted: [],
      },
      0,
    ),
  )
})

const plan = planOf([
  cita("c1", "1043", { reason: "Endodoncia 46, sesión 3" }),
  cita("c2", "1044", { professional: INVITED, time: "10:00" }),
  cita("c3", "1043", { date: PAST }),
  cita("c4", "9999"),
  cita("c5", "1044"),
  cita("c6", "1044", { professional: "nadie@citas.test", time: "11:00" }),
  cita("c7", "1044", { time: "21:00" }),
])

describe("cargar las citas del día de corte", () => {
  it("el ensayo dice qué pasará con cada cita, cuántos recordatorios saldrán, y no escribe nada", async () => {
    const result = await rehearse(plan)
    expect(result.totals).toMatchObject({
      nuevas: 1,
      espera: 1,
      yaPasaron: 1,
      errores: 4,
      fuera: 1,
    })
    expect(statusOf(result, "c2")).toMatchObject({ status: "espera" })
    expect(statusOf(result, "c2")?.message).toContain(INVITED)
    expect(result.waiting).toEqual([
      expect.objectContaining({
        professional: INVITED,
        appointments: 1,
        firstAppointment: `${FUTURE} 10:00`,
      }),
    ])
    expect(statusOf(result, "c3")).toMatchObject({ status: "ya_paso" })
    expect(statusOf(result, "c4")?.message).toContain("no está en la carga de pacientes")
    // La misma hora que c1 con la misma profesional: no se pasa por encima de otra cita.
    expect(statusOf(result, "c5")).toMatchObject({ status: "error" })
    expect(statusOf(result, "c6")?.message).toContain("no es del equipo ni tiene una invitación")
    // Fuera de su horario: no se pasa por encima del horario.
    expect(statusOf(result, "c7")).toMatchObject({ status: "error" })
    expect(result.reminders.whatsapp + result.reminders.correo + result.reminders.ninguno).toBe(1)
    expect(await appointmentsOf()).toHaveLength(0)
    expect(
      await ownerDb
        .select()
        .from(clinicImportRow)
        .where(and(eq(clinicImportRow.organizationId, ORG), eq(clinicImportRow.kind, "cita"))),
    ).toHaveLength(0)
  })

  it("solo la administración carga citas", async () => {
    await expect(
      inOrg((tx) => runClinicAppointmentImport(tx, ORG, support, plan, { mode: "ensayo" })),
    ).rejects.toMatchObject({ code: "FORBIDDEN" })
  })

  it("carga sin avisar ni mover la oportunidad, y repetirla no duplica", async () => {
    const first = await load(plan)
    expect(first.totals).toMatchObject({ nuevas: 1, espera: 1, yaPasaron: 1, errores: 4 })
    const [created] = await appointmentsOf()
    expect(created).toMatchObject({
      source: "carga",
      reason: "Endodoncia 46, sesión 3",
      status: "programada",
      professionalUserId: PRO,
    })
    expect(created!.startsAt.toISOString()).toBe(
      zonedTimeToUtc(FUTURE, 9 * 60, "America/Lima").toISOString(),
    )
    // Ni «tu cita quedó reservada» ni otra cosa en la cola.
    expect(
      await ownerDb.select().from(automationJob).where(eq(automationJob.organizationId, ORG)),
    ).toHaveLength(0)

    const again = await load(plan)
    expect(again.totals).toMatchObject({ nuevas: 0, cargadas: 1 })
    expect(await appointmentsOf()).toHaveLength(1)
  })

  it("lo que cambió en el archivo se mueve; lo que la clínica ya tocó lo decide una persona", async () => {
    const moved = await load(
      planOf([cita("c1", "1043", { time: "10:30", reason: "Endodoncia 46, sesión 3" })]),
    )
    expect(moved.totals).toMatchObject({ cambian: 1 })
    const [after] = await appointmentsOf()
    expect(after!.startsAt.toISOString()).toBe(
      zonedTimeToUtc(FUTURE, 10 * 60 + 30, "America/Lima").toISOString(),
    )

    // Recepción la pasa a las 11:00; el archivo dice otra cosa: no se pisa.
    await inOrg((tx) =>
      moveAppointment(
        tx,
        ORG,
        OWNER,
        after!.id,
        {
          expectedVersion: after!.version,
          startsAt: zonedTimeToUtc(FUTURE, 11 * 60, "America/Lima").toISOString(),
        },
        { notice: false },
      ),
    )
    const decided = await load(
      planOf([cita("c1", "1043", { time: "12:00", reason: "Endodoncia 46, sesión 3" })]),
    )
    expect(statusOf(decided, "c1")).toMatchObject({ status: "decide" })
    const [kept] = await appointmentsOf()
    expect(kept!.startsAt.toISOString()).toBe(
      zonedTimeToUtc(FUTURE, 11 * 60, "America/Lima").toISOString(),
    )
  })

  it("la cita que la clínica ya registró a mano no se repite", async () => {
    const [carmen] = await ownerDb
      .select({ patientId: clinicImportRow.patientId })
      .from(clinicImportRow)
      .where(
        and(
          eq(clinicImportRow.organizationId, ORG),
          eq(clinicImportRow.kind, "paciente"),
          eq(clinicImportRow.sourceKey, "1044"),
        ),
      )
    await inOrg((tx) =>
      createAppointment(tx, ORG, OWNER, {
        branchId,
        patientId: carmen!.patientId!,
        professionalUserId: PRO,
        startsAt: zonedTimeToUtc(FUTURE, 16 * 60 + 30, "America/Lima").toISOString(),
        durationMin: 30,
        notice: false,
      }),
    )
    const result = await rehearse(
      planOf([
        cita("c8", "1044", { time: "16:30" }),
        cita("c9", "1044", { time: "16:00", key: "c9" }),
      ]),
    )
    expect(statusOf(result, "c8")).toMatchObject({ status: "ya_esta" })
    expect(statusOf(result, "c9")).toMatchObject({ status: "decide" })
    expect(statusOf(result, "c9")?.message).toContain("16:30")
  })

  it("dos citas del archivo el mismo día con la misma profesional entran las dos, y lo que desaparece del archivo se dice", async () => {
    const day = dayFromNow(6)
    const two = planOf([
      cita("d1", "1043", { date: day, time: "09:00", status: "confirmada" }),
      cita("d2", "1043", { date: day, time: "15:00" }),
    ])
    const first = await load(two)
    expect(first.totals).toMatchObject({ nuevas: 2 })
    // Otra exportación ya no trae la de las 15:00 (la cancelaron allá): sale para decidir, no se borra sola.
    const later = await rehearse(
      planOf([cita("d1", "1043", { date: day, time: "09:00", status: "confirmada" })]),
    )
    expect(statusOf(later, "d2")).toMatchObject({ status: "decide" })
    expect(statusOf(later, "d2")?.message).toContain("ya no está en el archivo")
    // La confirmada que cambia de día en el archivo sigue confirmada.
    const moved = await load(
      planOf([
        cita("d1", "1043", { date: dayFromNow(7), time: "09:00", status: "confirmada" }),
        cita("d2", "1043", { date: day, time: "15:00" }),
      ]),
    )
    expect(moved.totals).toMatchObject({ cambian: 1, cargadas: 1 })
    const [d1] = await ownerDb
      .select({ status: appointment.status })
      .from(appointment)
      .innerJoin(clinicImportRow, eq(clinicImportRow.recordId, appointment.id))
      .where(
        and(
          eq(clinicImportRow.organizationId, ORG),
          eq(clinicImportRow.kind, "cita"),
          eq(clinicImportRow.sourceKey, "d1"),
        ),
      )
    expect(d1?.status).toBe("confirmada")
  })

  it("la cita que recepción ya le dio con otra profesional ese día sale para decidir", async () => {
    const day = dayFromNow(8)
    const [carmen] = await ownerDb
      .select({ patientId: clinicImportRow.patientId })
      .from(clinicImportRow)
      .where(
        and(
          eq(clinicImportRow.organizationId, ORG),
          eq(clinicImportRow.kind, "paciente"),
          eq(clinicImportRow.sourceKey, "1044"),
        ),
      )
    await inOrg((tx) =>
      createAppointment(tx, ORG, OWNER, {
        branchId,
        patientId: carmen!.patientId!,
        professionalUserId: PRO2,
        startsAt: zonedTimeToUtc(day, 10 * 60, "America/Lima").toISOString(),
        durationMin: 30,
        notice: false,
      }),
    )
    const result = await rehearse(planOf([cita("e1", "1044", { date: day, time: "10:00" })]))
    expect(statusOf(result, "e1")).toMatchObject({ status: "decide" })
    expect(statusOf(result, "e1")?.message).toContain("otra persona del equipo")
  })
})
