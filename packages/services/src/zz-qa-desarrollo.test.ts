/**
 * Guion de la voz de desarrollo (QA antes de entregar, 28 nov 2026): C1, C2, C3 y el borde de la
 * carga de citas. Se copia a packages/services/src/zz-qa-desarrollo.test.ts para correrlo y se borra.
 * Las líneas «QA>>» son la evidencia.
 */
import { randomUUID } from "node:crypto"
import { type Db, withOrgContext } from "@odentia/db"
import { clinicImportRow } from "@odentia/db/schema/admin-imports"
import { appointment, scheduleRoom } from "@odentia/db/schema/agenda"
import { invitation, member, user } from "@odentia/db/schema/auth"
import { automationJob } from "@odentia/db/schema/automation"
import { auditEvent, branch } from "@odentia/db/schema/org"
import { patient } from "@odentia/db/schema/clinical"
import { and, eq, sql } from "drizzle-orm"
import { afterEach, describe, expect, it, vi } from "vitest"
import type { AdminActor } from "./admin-core.js"
import { createAppointment, moveAppointment, setAppointmentStatus } from "./appointments.js"
import { setProfessionalSchedule, zonedTimeToUtc } from "./availability.js"
import { runClinicAppointmentImport } from "./clinic-appointment-import.js"
import type { ClinicAppointmentPlan, ClinicAppointmentRow } from "./clinic-appointment-plan.js"
import { applyClinicImportBatch } from "./clinic-import.js"
import { createOpportunity, getOpportunity } from "./opportunities.js"
import { appDb, insertOrg, ownerDb, setupTestDb } from "./test-setup.js"

setupTestDb()

const tag = randomUUID().slice(0, 8)
const admin: AdminActor = { userId: `t-qa-admin-${tag}`, role: "admin" }
const support: AdminActor = { userId: `t-qa-support-${tag}`, role: "support" }
const OWNER = `owner-${tag}`
const PRO = `pro-${tag}`
const PRO2 = `pro2-${tag}`
const SALES = `sales-${tag}`
const PRO_EMAIL = `ana.torres.${tag}@citas.test`
const PRO2_EMAIL = `rosa.vega.${tag}@citas.test`
const INVITED = `luis.paredes.${tag}@citas.test`
const INVITED_ID = `paredes-${tag}`
const SALES_EMAIL = `ventas.${tag}@citas.test`
const log = (label: string, value: unknown) => console.log(`QA>> ${label} ${JSON.stringify(value)}`)

function dayFromNow(days: number, now = Date.now()): string {
  return new Date(now + days * 86_400_000).toLocaleDateString("en-CA", { timeZone: "America/Lima" })
}

function cita(key: string, patientKey: string, extra: Partial<ClinicAppointmentRow> = {}): ClinicAppointmentRow {
  return {
    key,
    patient: { key: patientKey },
    professional: PRO_EMAIL,
    branch: "Centro",
    room: "Unidad dental 1",
    date: dayFromNow(4),
    time: "09:00",
    durationMin: 30,
    status: "programada",
    origin: { file: "agenda.xlsx", row: 2 },
    ...extra,
  }
}

const planOf = (appointments: ClinicAppointmentRow[], countryCode = "PE"): ClinicAppointmentPlan => ({
  kind: "citas",
  version: 1,
  countryCode,
  cutoff: dayFromNow(0),
  sources: [{ name: "agenda.xlsx", sha256: "c".repeat(64) }],
  appointments,
  omitted: [],
})

async function clinic(product: "dental" | "medical" | "optical" = "dental", roomName = "Unidad dental 1") {
  const org = randomUUID()
  await insertOrg(ownerDb, org, `qa-${org}`)
  if (product !== "dental")
    await ownerDb.execute(sql`update org_profile set product = ${product} where organization_id = ${org}`)
  await ownerDb.insert(member).values([
    { id: `m-o-${org}`, userId: OWNER, organizationId: org, role: "owner", createdAt: new Date() },
    { id: `m-p-${org}`, userId: PRO, organizationId: org, role: "clinician", createdAt: new Date() },
    { id: `m-p2-${org}`, userId: PRO2, organizationId: org, role: "clinician", createdAt: new Date() },
    { id: `m-s-${org}`, userId: SALES, organizationId: org, role: product === "optical" ? "sales" : "reception", createdAt: new Date() },
  ])
  await ownerDb.insert(invitation).values({
    id: `inv-${org}`,
    organizationId: org,
    email: INVITED,
    role: "clinician",
    status: "pending",
    expiresAt: new Date(Date.now() + 5 * 86_400_000),
    inviterId: OWNER,
  })
  const [site] = await ownerDb
    .insert(branch)
    .values({ organizationId: org, name: "Centro", timezone: "America/Lima" })
    .returning({ id: branch.id })
  await ownerDb.insert(scheduleRoom).values([
    { organizationId: org, branchId: site!.id, name: roomName },
    { organizationId: org, branchId: site!.id, name: `${roomName.replace("1", "2")}` },
  ])
  const rules = [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMin: 7 * 60, endMin: 20 * 60 }))
  for (const professionalUserId of [PRO, PRO2])
    await withOrgContext(appDb, org, (tx) =>
      setProfessionalSchedule(tx, org, OWNER, { branchId: site!.id, professionalUserId, rules }),
    )
  await withOrgContext(ownerDb, org, (tx) =>
    applyClinicImportBatch(
      tx,
      org,
      admin,
      {
        version: 1,
        countryCode: "PE",
        sources: [{ name: "pacientes.xlsx", sha256: "b".repeat(64) }],
        people: ["2001", "2002", "2003", "2004", "2005"].map((key, i) => ({
          key,
          patient: true,
          demographics: {
            displayName: `Paciente QA ${key}`,
            givenNames: "Paciente",
            familyName: `QA ${key}`,
            docType: "DNI",
            docNumber: `5050${String(i).padStart(4, "0")}`,
          },
        })),
        omitted: [],
      },
      0,
    ),
  )
  return { org, branchId: site!.id }
}

const inOrg = <T>(org: string, fn: (tx: Db) => Promise<T>) => withOrgContext(ownerDb, org, fn)
const loadBatch = (org: string, plan: ClinicAppointmentPlan, from = 0, actor: AdminActor | null = admin) =>
  inOrg(org, (tx) => runClinicAppointmentImport(tx, org, actor, plan, { mode: "cargar", from }))
async function rehearse(org: string, plan: ClinicAppointmentPlan) {
  const rollback = new Error("ensayo")
  let result: Awaited<ReturnType<typeof loadBatch>> | null = null
  await inOrg(org, async (tx) => {
    result = await runClinicAppointmentImport(tx, org, admin, plan, { mode: "ensayo" })
    throw rollback
  }).catch((error) => {
    if (error !== rollback) throw error
  })
  return result!
}
/** Lo que hace `applyAppointments` de `apps/api/src/lib/clinic-load.ts`: tandas hasta el final. */
async function loadAll(org: string, plan: ClinicAppointmentPlan) {
  const totals: Record<string, number> = {}
  const rows: Awaited<ReturnType<typeof loadBatch>>["rows"] = []
  let next = 0
  let total = 0
  do {
    const from = next
    const batch = await loadBatch(org, plan, from)
    for (const [k, v] of Object.entries(batch.totals)) totals[k] = (totals[k] ?? 0) + v
    rows.push(...batch.rows)
    total = batch.total
    if (batch.next === from) break
    next = batch.next
  } while (next < total)
  return { totals, rows }
}
const standing = (org: string) =>
  ownerDb.select().from(appointment).where(eq(appointment.organizationId, org))
const statusOf = (rows: Array<{ key: string; status: string; message: string | null }>, key: string) =>
  rows.find((r) => r.key === key)
const patientId = async (org: string, key: string) =>
  (
    await ownerDb
      .select({ id: clinicImportRow.patientId })
      .from(clinicImportRow)
      .where(and(eq(clinicImportRow.organizationId, org), eq(clinicImportRow.kind, "paciente"), eq(clinicImportRow.sourceKey, key)))
  )[0]!.id!

afterEach(() => vi.useRealTimers())

// Usuarios comunes a todas las clínicas del guion.
describe("QA desarrollo: la carga de citas", () => {
  it("usuarios", async () => {
    await ownerDb.insert(user).values([
      { id: OWNER, name: "Dueña", email: `${OWNER}@citas.test`, emailVerified: true },
      { id: PRO, name: "Dra. Ana Torres", email: PRO_EMAIL, emailVerified: true },
      { id: PRO2, name: "Dra. Rosa Vega", email: PRO2_EMAIL, emailVerified: true },
      { id: SALES, name: "Ventas", email: SALES_EMAIL, emailVerified: true },
      ...[admin, support].map((a) => ({ id: a.userId, name: `Equipo ${a.role}`, email: `${a.userId}@odentia.test`, emailVerified: true })),
    ])
  })

  it("C1 · el Dr. Paredes sin aceptar: espera; al aceptar, entran las 14", async () => {
    const { org } = await clinic()
    const days = [3, 4, 5, 6, 7, 8, 9]
    const rows = days.flatMap((d, i) => [
      cita(`p${i}a`, ["2001", "2002", "2003"][i % 3]!, { professional: INVITED, date: dayFromNow(d), time: "09:00" }),
      cita(`p${i}b`, ["2001", "2002", "2003"][(i + 1) % 3]!, { professional: INVITED, date: dayFromNow(d), time: "10:30" }),
    ])
    const plan = planOf(rows)
    // una oportunidad «Interesado» de Paredes' paciente
    const p1 = await patientId(org, "2001")
    const personId = (await ownerDb.select({ id: patient.personId }).from(patient).where(eq(patient.id, p1)))[0]!.id
    const opp = await inOrg(org, (tx) => createOpportunity(tx, org, { contactId: personId!, title: "Blanqueamiento" }, { userId: null, origin: "agente" }))

    const rehearsal = await rehearse(org, plan)
    log("C1 ensayo totals", rehearsal.totals)
    log("C1 ensayo waiting", rehearsal.waiting)
    log("C1 ensayo primer mensaje", rehearsal.rows[0])
    expect(rehearsal.totals.espera).toBe(14)
    expect(rehearsal.waiting[0]).toMatchObject({ professional: INVITED, appointments: 14, firstAppointment: `${dayFromNow(3)} 09:00` })

    const first = await loadAll(org, plan)
    log("C1 carga con él pendiente", first.totals)
    expect(await standing(org)).toHaveLength(0)

    // Acepta su invitación: es parte de la clínica. Su horario NO está (lo trae cargar otra vez la configuración).
    await ownerDb.insert(user).values({ id: INVITED_ID, name: "Dr. Luis Paredes", email: INVITED, emailVerified: true })
    await ownerDb.insert(member).values({ id: `m-i-${org}`, userId: INVITED_ID, organizationId: org, role: "clinician", createdAt: new Date() })
    await ownerDb.update(invitation).set({ status: "accepted" }).where(eq(invitation.organizationId, org))
    const noSchedule = await rehearse(org, plan)
    log("C1 ensayo tras aceptar, SIN su horario", noSchedule.totals)
    log("C1 mensaje sin horario", noSchedule.rows[0])

    // Con su horario cargado (lo que haría repetir la configuración)
    const site = (await ownerDb.select({ id: branch.id }).from(branch).where(eq(branch.organizationId, org)))[0]!
    await withOrgContext(appDb, org, (tx) =>
      setProfessionalSchedule(tx, org, OWNER, {
        branchId: site.id,
        professionalUserId: INVITED_ID,
        rules: [0, 1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMin: 7 * 60, endMin: 20 * 60 })),
      }),
    )
    const jobsBefore = await ownerDb.select().from(automationJob).where(eq(automationJob.organizationId, org))
    const done = await loadAll(org, plan)
    log("C1 carga con su horario", done.totals)
    const created = await standing(org)
    expect(created).toHaveLength(14)
    expect(new Set(created.map((c) => c.source))).toEqual(new Set(["carga"]))
    const jobsAfter = await ownerDb.select().from(automationJob).where(eq(automationJob.organizationId, org))
    log("C1 jobs antes/después", [jobsBefore.length, jobsAfter.length])
    expect(jobsAfter.length).toBe(jobsBefore.length)
    const o = await inOrg(org, (tx) => getOpportunity(tx, org, opp.id))
    log("C1 oportunidad", { moment: o.moment })
    expect(o.moment).toBe("interesado")
    const again = await loadAll(org, plan)
    log("C1 repetir", again.totals)
    expect(await standing(org)).toHaveLength(14)
  })

  it("C1b · invitación vencida y cancelada", async () => {
    const { org } = await clinic()
    await ownerDb.update(invitation).set({ expiresAt: new Date(Date.now() - 2 * 86_400_000) }).where(eq(invitation.organizationId, org))
    const r = await rehearse(org, planOf([cita("v1", "2001", { professional: INVITED })]))
    log("C1b vencida", r.rows)
    await ownerDb.update(invitation).set({ status: "canceled" }).where(eq(invitation.organizationId, org))
    const c = await rehearse(org, planOf([cita("v1", "2001", { professional: INVITED })]))
    log("C1b cancelada", c.rows)
  })

  it("C2 · 312 citas, corte tras 200, recepción ocupa un hueco, pasa el tiempo", async () => {
    const { org, branchId } = await clinic()
    const times = Array.from({ length: 26 }, (_, i) => `${String(7 + Math.floor(i / 2)).padStart(2, "0")}:${i % 2 ? "30" : "00"}`)
    const keys = ["2001", "2002", "2003", "2004"]
    const rows = Array.from({ length: 312 }, (_, i) =>
      cita(`k${i}`, keys[i % 4]!, { date: dayFromNow(2 + Math.floor(i / 26)), time: times[i % 26]! }),
    )
    const plan = planOf(rows)
    const a = await loadBatch(org, plan, 0)
    const b = await loadBatch(org, plan, a.next)
    log("C2 tandas 0 y 1", [a.totals, b.totals, b.next])
    expect(b.next).toBe(200)
    expect(await standing(org)).toHaveLength(200)
    // Recepción ocupa el hueco de la cita 250 con otro paciente (misma profesional y hora)
    const slot = rows[250]!
    const filler = await patientId(org, slot.patient && "key" in slot.patient && slot.patient.key === "2003" ? "2005" : "2005")
    await inOrg(org, (tx) =>
      createAppointment(tx, org, OWNER, {
        branchId,
        patientId: filler,
        professionalUserId: PRO,
        startsAt: zonedTimeToUtc(slot.date, Number(slot.time.slice(0, 2)) * 60 + Number(slot.time.slice(3)), "America/Lima").toISOString(),
        durationMin: 30,
        notice: false,
      }),
    )
    // Pasa el tiempo: 9 días y 10 horas desde ahora (solo el reloj de JS)
    const shifted = Date.now() + (9 * 24 + 10) * 3_600_000
    vi.useFakeTimers({ toFake: ["Date"], now: shifted })
    const rest = await loadAll(org, plan)
    vi.useRealTimers()
    log("C2 repetir (todas las tandas) totals", rest.totals)
    log("C2 hueco k250", statusOf(rest.rows, "k250"))
    const mine = (await standing(org)).filter((c) => c.source === "carga")
    const unique = new Set(mine.map((c) => `${c.patientId}|${c.professionalUserId}|${c.startsAt.toISOString()}`))
    log("C2 citas carga / únicas", [mine.length, unique.size])
    expect(mine.length).toBe(unique.size)
    const keysDone = await ownerDb.select({ k: clinicImportRow.sourceKey }).from(clinicImportRow).where(and(eq(clinicImportRow.organizationId, org), eq(clinicImportRow.kind, "cita")))
    expect(keysDone.length).toBe(mine.length)
    expect(statusOf(rest.rows, "k250")?.status).toBe("error")
    const passed = rest.rows.filter((r) => r.status === "ya_paso")
    log("C2 ya_paso", passed.length)
    expect(passed.length).toBeGreaterThan(0)
  })

  it("C3 · Carmen: movida por recepción", async () => {
    const { org, branchId } = await clinic()
    const day = dayFromNow(5)
    const carmen = await patientId(org, "2002")
    const at = (h: number, m = 0) => zonedTimeToUtc(day, h * 60 + m, "America/Lima").toISOString()

    // (a) recepción ya la tiene a las 16:30 con la misma profesional; el archivo dice 16:00
    await inOrg(org, (tx) => createAppointment(tx, org, OWNER, { branchId, patientId: carmen, professionalUserId: PRO, startsAt: at(16, 30), durationMin: 30, notice: false }))
    const a = await rehearse(org, planOf([cita("m1", "2002", { date: day, time: "16:00" })]))
    log("C3a ya la tenía a mano", a.rows)
    expect(statusOf(a.rows, "m1")?.status).toBe("decide")

    // (b) recepción la reasignó a OTRA profesional ese día (la del archivo es Paredes, pendiente): al entrar, ¿dos citas?
    const b = await clinic()
    const carmenB = await patientId(b.org, "2002")
    const atB = (h: number, m = 0) => zonedTimeToUtc(day, h * 60 + m, "America/Lima").toISOString()
    await inOrg(b.org, (tx) =>
      createAppointment(tx, b.org, OWNER, { branchId: b.branchId, patientId: carmenB, professionalUserId: PRO2, startsAt: atB(17), durationMin: 30, notice: false }),
    )
    const resB = await loadAll(b.org, planOf([cita("m2", "2002", { date: day, time: "16:00" })]))
    const carmenCitas = (await standing(b.org)).filter((c) => c.patientId === carmenB)
    log("C3b reasignada: totals / citas de Carmen ese día", [resB.totals, carmenCitas.map((c) => [c.professionalUserId === PRO ? "Ana" : "Rosa", c.startsAt.toISOString(), c.source])])

    // (c) cargada y luego movida por recepción: archivo igual; archivo cambiado
    const c = await clinic()
    const carmenC = await patientId(c.org, "2002")
    await loadAll(c.org, planOf([cita("m3", "2002", { date: day, time: "10:00" })]))
    const [loaded] = await standing(c.org)
    await inOrg(c.org, (tx) =>
      moveAppointment(tx, c.org, OWNER, loaded!.id, { expectedVersion: loaded!.version, startsAt: zonedTimeToUtc(day, 11 * 60, "America/Lima").toISOString() }, { notice: false }),
    )
    const same = await rehearse(c.org, planOf([cita("m3", "2002", { date: day, time: "10:00" })]))
    log("C3c movida por recepción, archivo igual", same.rows.length ? same.rows : same.totals)
    const changed = await rehearse(c.org, planOf([cita("m3", "2002", { date: day, time: "12:00" })]))
    log("C3c movida por recepción, archivo cambiado", changed.rows)
    expect(statusOf(changed.rows, "m3")?.status).toBe("decide")
    // (d) cancelada por recepción; archivo igual
    await inOrg(c.org, (tx) => setAppointmentStatus(tx, c.org, OWNER, loaded!.id, "cancelada", { notice: false }))
    const canceled = await rehearse(c.org, planOf([cita("m3", "2002", { date: day, time: "10:00" })]))
    log("C3d cancelada por recepción, archivo igual", canceled.rows.length ? canceled.rows : canceled.totals)
    void carmenC
  })

  it("borde · doble corrida simultánea", async () => {
    const { org } = await clinic()
    const rows = Array.from({ length: 20 }, (_, i) => cita(`s${i}`, ["2001", "2002", "2003"][i % 3]!, { date: dayFromNow(3 + Math.floor(i / 10)), time: `${String(8 + (i % 10)).padStart(2, "0")}:00` }))
    const plan = planOf(rows)
    const res = await Promise.allSettled([loadBatch(org, plan, 0), loadBatch(org, plan, 0)])
    log("doble corrida", res.map((r) => (r.status === "fulfilled" ? r.value.totals : `RECHAZADA: ${String((r as PromiseRejectedResult).reason?.message ?? r)}`)))
    const made = await standing(org)
    const unique = new Set(made.map((c) => `${c.patientId}|${c.startsAt.toISOString()}`))
    log("doble corrida citas / únicas", [made.length, unique.size])
    for (const r of res) if (r.status === "fulfilled") log("doble corrida mensajes", r.value.rows.slice(0, 3))
    expect(made.length).toBe(unique.size)
    const again = await loadAll(org, plan)
    log("tras la doble, repetir", again.totals)
  })

  it("borde · plan de otra clínica y país", async () => {
    const a = await clinic()
    const b = await clinic()
    const plan = planOf([cita("o1", "2001", { date: dayFromNow(3) })])
    const wrong = await rehearse(a.org, planOf([cita("o1", "2001")], "CO")).catch((e) => ({ error: e.message }))
    log("país distinto", wrong)
    await loadAll(a.org, plan)
    // El mismo plan aplicado a la clínica B (mismas claves de historia y la misma profesional en ambas)
    const onB = await loadAll(b.org, plan)
    log("plan de A aplicado a B", onB.totals)
    log("citas en B", (await standing(b.org)).length)
    // Una clave de A no existe en B
    const missing = await rehearse(b.org, planOf([cita("o2", "9999")]))
    log("clave que no es de B", missing.rows)
  })

  it("borde · roles", async () => {
    const { org } = await clinic()
    const plan = planOf([cita("r1", "2001")])
    for (const actor of [support, null] as const)
      await expect(loadBatch(org, plan, 0, actor)).rejects.toMatchObject({ code: "FORBIDDEN" })
    // quien no atiende
    const r = await rehearse(org, planOf([cita("r2", "2001", { professional: SALES_EMAIL })]))
    log("rol que no atiende (recepción)", r.rows)
    // tanda fuera del plan
    await expect(loadBatch(org, plan, 5)).rejects.toThrow()
  })

  it("borde · vistIA y latidIA: sala, sala de examen", async () => {
    for (const [product, room] of [["optical", "Sala de examen 1"], ["medical", "Sala 1"]] as const) {
      const { org, branchId } = await clinic(product, room)
      const bad = await rehearse(org, planOf([cita("x1", "2001", { room: "Unidad dental 1" })]))
      log(`${product} unidad dental inexistente`, bad.rows)
      const good = await rehearse(org, planOf([cita("x2", "2001", { room })]))
      log(`${product} sala existente`, good.totals)
      const sales = await rehearse(org, planOf([cita("x3", "2001", { room, professional: SALES_EMAIL })]))
      log(`${product} rol que no atiende`, sales.rows)
      // hueco ocupado
      const p5 = await patientId(org, "2005")
      const day = dayFromNow(3)
      await inOrg(org, (tx) =>
        createAppointment(tx, org, OWNER, { branchId, patientId: p5, professionalUserId: PRO, startsAt: zonedTimeToUtc(day, 9 * 60, "America/Lima").toISOString(), durationMin: 30, notice: false }),
      )
      const clash = await rehearse(org, planOf([cita("x4", "2001", { room, date: day })]))
      log(`${product} hueco ocupado`, clash.rows)
      const clashRoom = await rehearse(org, planOf([cita("x5", "2001", { room, date: day, professional: PRO2_EMAIL })]))
      log(`${product} unidad ocupada por otra profesional`, clashRoom.rows)
    }
  })

  it("borde · auditoría y registro", async () => {
    const { org } = await clinic()
    await loadAll(org, planOf([cita("a1", "2001", { date: dayFromNow(3) })]))
    const ev = await ownerDb.select({ action: auditEvent.action, metadata: auditEvent.metadata }).from(auditEvent).where(and(eq(auditEvent.organizationId, org), eq(auditEvent.action, "org.data_import")))
    log("auditoría", ev)
  })
})
