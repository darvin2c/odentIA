import { randomUUID } from "node:crypto"
import type { Db } from "@clinics/db"
import { adminSessionVerification, adminStaff, twoFactor } from "@clinics/db/schema/admin-core"
import { supportCase, supportMessage } from "@clinics/db/schema/admin-support"
import { session } from "@clinics/db/schema/auth"
import { and, desc, eq } from "drizzle-orm"
import { hostUrl } from "../../clinics/e2e/env"
import { expect, test } from "../../clinics/e2e/fixtures"
import { gotoHydrated } from "../../clinics/e2e/hydration"

/**
 * Soporte en la administración, en un navegador: responder a la clínica, dejar una nota interna,
 * pedir el acceso para mirar (con rol y minutos) y responder a varios casos. Lo que más importa
 * aquí es lo que no se pierde ni se cruza: cada caso conserva su borrador al cambiar de ficha, y
 * un borrador, un rol o unos minutos de un caso nunca salen en otro. Todo lo que sale a la
 * clínica se comprueba en la base: una sola fila por envío.
 */

/** Personal de odentIA (admin) con su segundo factor verificado en esta sesión. */
async function asAdminStaff(db: Db, userId: string) {
  const [current] = await db
    .select({ id: session.id })
    .from(session)
    .where(eq(session.userId, userId))
    .orderBy(desc(session.createdAt))
    .limit(1)
  const factorId = randomUUID()
  await db.insert(adminStaff).values({ userId, role: "admin" })
  await db
    .insert(twoFactor)
    .values({ id: factorId, userId, secret: "e2e", backupCodes: "[]", verified: true })
  await db.insert(adminSessionVerification).values({
    userId,
    sessionId: current!.id,
    factorId,
    method: "totp",
    expiresAt: new Date(Date.now() + 86_400_000),
  })
}

/** Un caso abierto por la propietaria de la clínica, con su primera pregunta en el hilo. */
async function openCase(db: Db, organizationId: string, userId: string, question: string) {
  const [row] = await db
    .insert(supportCase)
    .values({
      organizationId,
      kind: "problema",
      question,
      screen: "/people",
      role: "Propietario",
      dedupeKey: `e2e-${randomUUID()}`,
      openedBy: userId,
    })
    .returning({ id: supportCase.id })
  await db.insert(supportMessage).values({
    caseId: row!.id,
    organizationId,
    authorKind: "cliente",
    authorUserId: userId,
    body: question,
  })
  return row!.id
}

const messagesOf = (db: Db, caseId: string) =>
  db
    .select({
      body: supportMessage.body,
      isInternal: supportMessage.isInternal,
      authorKind: supportMessage.authorKind,
    })
    .from(supportMessage)
    .where(and(eq(supportMessage.caseId, caseId), eq(supportMessage.authorKind, "staff")))

test("soporte: responder, nota, pedir acceso y responder a varios, sin cruzar casos", async ({
  owner,
  fixtureDb,
}) => {
  const { page, user, org } = owner
  const tag = randomUUID().slice(0, 8)
  await asAdminStaff(fixtureDb, user.id)
  const questionA = `¿Por qué no sale la agenda? ${tag} A`
  const questionB = `¿Dónde cambio el logo? ${tag} B`
  const caseA = await openCase(fixtureDb, org.id, user.id, questionA)
  const caseB = await openCase(fixtureDb, org.id, user.id, questionB)

  await page.setViewportSize({ width: 1366, height: 860 })
  await gotoHydrated(page, hostUrl("admin", "/support"))

  const reply = page.getByLabel("Responder a la clínica")
  const note = page.getByLabel("Nota interna (la clínica no la ve)")
  const open = async (question: string) => {
    await page.getByRole("button", { name: `Abrir caso de ${org.name}: ${question}` }).click()
    await expect(page.getByRole("heading", { name: `«${question}»` })).toBeVisible()
    await expect(reply).toBeVisible()
  }

  // --- Sin texto, «Enviar respuesta» y «Guardar nota» dicen qué falta, en su campo ---------
  await open(questionA)
  await page.getByRole("button", { name: "Enviar respuesta" }).click()
  await expect(page.getByText("Escribe la respuesta")).toBeVisible()
  await page.getByRole("button", { name: "Guardar nota" }).click()
  await expect(page.getByText("Escribe la nota")).toBeVisible()
  expect(await messagesOf(fixtureDb, caseA)).toHaveLength(0)

  // --- Cada caso conserva su borrador al cambiar de ficha ----------------------------------
  await reply.fill(`Borrador de respuesta A ${tag}`)
  await note.fill(`Borrador de nota A ${tag}`)
  await open(questionB)
  await expect(reply).toHaveValue("")
  await expect(note).toHaveValue("")
  await reply.fill(`Borrador de respuesta B ${tag}`)
  await open(questionA)
  await expect(reply).toHaveValue(`Borrador de respuesta A ${tag}`)
  await expect(note).toHaveValue(`Borrador de nota A ${tag}`)
  await open(questionB)
  await expect(reply).toHaveValue(`Borrador de respuesta B ${tag}`)
  // Cambiar de ficha no envió nada.
  expect(await messagesOf(fixtureDb, caseA)).toHaveLength(0)
  expect(await messagesOf(fixtureDb, caseB)).toHaveLength(0)

  // --- Responder en A: sale solo en A, una sola vez, y el borrador de B sigue --------------
  await open(questionA)
  await page.getByRole("button", { name: "Enviar respuesta" }).click()
  await expect(reply).toHaveValue("")
  await expect(page.getByText(`Borrador de respuesta A ${tag}`)).toBeVisible()
  expect(await messagesOf(fixtureDb, caseA)).toEqual([
    { body: `Borrador de respuesta A ${tag}`, isInternal: false, authorKind: "staff" },
  ])
  expect(await messagesOf(fixtureDb, caseB)).toHaveLength(0)
  // La nota sin enviar sigue en su campo.
  await expect(note).toHaveValue(`Borrador de nota A ${tag}`)
  await open(questionB)
  await expect(reply).toHaveValue(`Borrador de respuesta B ${tag}`)

  // --- Nota interna en A: la clínica no la ve, queda marcada como interna ------------------
  await open(questionA)
  await page.getByRole("button", { name: "Guardar nota" }).click()
  await expect(note).toHaveValue("")
  await expect(page.getByText("Nota interna (solo equipo)")).toBeVisible()
  const sentA = await messagesOf(fixtureDb, caseA)
  expect(sentA.filter((row) => row.isInternal)).toEqual([
    { body: `Borrador de nota A ${tag}`, isInternal: true, authorKind: "staff" },
  ])
  expect(sentA).toHaveLength(2)

  // --- Pedir acceso: el rol y los minutos de un caso no se mandan en otro ------------------
  const asking = page.getByRole("alertdialog", { name: "¿Pedir acceso para mirar?" })
  const role = asking.getByRole("combobox", { name: "¿Con qué rol necesitas mirar?" })
  const minutes = asking.getByRole("combobox", { name: "¿Por cuánto tiempo?" })
  const preview = asking.locator("blockquote")
  await open(questionB)
  await page.getByRole("button", { name: "Pedir acceso para mirar…" }).click()
  await expect(asking).toBeVisible()
  await expect(role).toContainText("Solo la configuración")
  await expect(minutes).toContainText("30 minutos")
  await role.click()
  const first = page.getByRole("option").nth(1)
  const roleLabel = ((await first.textContent()) ?? "").trim()
  await first.click()
  await minutes.click()
  await page.getByRole("option", { name: "1 hora" }).click()
  // La vista previa dice lo elegido.
  await expect(preview).toContainText(`tu clínica como ${roleLabel}`)
  await expect(preview).toContainText("60 minutos")
  // «Volver» no pide nada.
  await asking.getByRole("button", { name: "Volver" }).click()
  await expect(asking).toHaveCount(0)
  const [untouched] = await fixtureDb
    .select({ at: supportCase.accessRequestedAt })
    .from(supportCase)
    .where(eq(supportCase.id, caseB))
  expect(untouched?.at).toBeNull()

  // En otro caso, el diálogo arranca con lo de siempre y eso es lo que se manda.
  await open(questionA)
  await page.getByRole("button", { name: "Pedir acceso para mirar…" }).click()
  await expect(asking).toBeVisible()
  await expect(role).toContainText("Solo la configuración")
  await expect(minutes).toContainText("30 minutos")
  await asking.getByRole("button", { name: "Pedir acceso" }).click()
  await expect(asking).toHaveCount(0)
  await expect(page.getByText("Pediste el acceso: el caso espera a la clínica")).toBeVisible()
  const [askedA] = await fixtureDb
    .select({
      role: supportCase.accessRequestedRole,
      minutes: supportCase.accessRequestedMinutes,
      status: supportCase.status,
    })
    .from(supportCase)
    .where(eq(supportCase.id, caseA))
  expect(askedA).toEqual({ role: null, minutes: 30, status: "esperando_clinica" })
  // Un pedido, un mensaje: el del acceso.
  expect(
    (await messagesOf(fixtureDb, caseA)).filter((row) =>
      row.body.includes("minutos, sin cambiar nada"),
    ),
  ).toHaveLength(1)

  // En B, con rol y minutos elegidos: se manda lo elegido.
  await open(questionB)
  await page.getByRole("button", { name: "Pedir acceso para mirar…" }).click()
  await role.click()
  await page.getByRole("option").nth(1).click()
  await minutes.click()
  await page.getByRole("option", { name: "1 hora" }).click()
  await asking.getByRole("button", { name: "Pedir acceso" }).click()
  await expect(asking).toHaveCount(0)
  const [askedB] = await fixtureDb
    .select({
      role: supportCase.accessRequestedRole,
      minutes: supportCase.accessRequestedMinutes,
    })
    .from(supportCase)
    .where(eq(supportCase.id, caseB))
  expect(askedB?.minutes).toBe(60)
  expect(askedB?.role).not.toBeNull()
  expect(
    (await messagesOf(fixtureDb, caseB)).filter((row) =>
      row.body.includes(`tu clínica como ${roleLabel}`),
    ),
  ).toHaveLength(1)

  // --- Responder a varios: un mensaje por caso, el mismo texto -----------------------------
  const rowOf = (question: string) =>
    page.getByRole("listitem").filter({ hasText: question }).filter({ hasText: "Abrir caso" })
  await rowOf(questionA).getByLabel("Elegir para responder a varios").check()
  await rowOf(questionB).getByLabel("Elegir para responder a varios").check()
  const many = page.getByRole("region", { name: "Responder a varios casos" })
  await expect(many).toBeVisible()
  await many.getByRole("button", { name: "Confirmar y enviar a estas organizaciones" }).click()
  await expect(many.getByText("Escribe la respuesta")).toBeVisible()
  await many.getByLabel("Respuesta común").fill(`Ya lo estamos viendo ${tag}`)
  await many.getByRole("button", { name: "Confirmar y enviar a estas organizaciones" }).click()
  await expect(many).toHaveCount(0)
  for (const id of [caseA, caseB]) {
    const rows = (await messagesOf(fixtureDb, id)).filter(
      (row) => row.body === `Ya lo estamos viendo ${tag}`,
    )
    expect(rows).toHaveLength(1)
  }
})
