/**
 * La carga de una clínica nueva (ADR 0104), una sola para la skill y para la
 * administración: el ensayo y la carga de su configuración (`clinica.json`), de sus
 * pacientes y de las citas del día de corte, y el envío del informe a la clínica. La skill la corre en el servidor de
 * producción (`cli/carga.ts`); la administración solo muestra lo que quedó (cargas e
 * informes enviados). Todo como personal de administración con su rol comprobado, con
 * la conexión owner y el contexto de la clínica abierto, y con las mismas operaciones de
 * cada pantalla.
 */
import { type ClinicalProduct, isClinicalProduct, productWords } from "@odentia/clinical"
import { type Db, withOrgContext } from "@odentia/db"
import { invitation, member, organization, user } from "@odentia/db/schema/auth"
import { orgProfile } from "@odentia/db/schema/org"
import { invitationTemplate, type Mailer } from "@odentia/mail"
import {
  type AdminActor,
  applyClinicImportBatch,
  CLINIC_APPOINTMENT_BATCH,
  type ClinicAppointmentPlan,
  type ClinicAppointmentRunResult,
  type ClinicBalancePlan,
  type ClinicBalanceRunResult,
  CLINIC_IMPORT_BATCH,
  CLINIC_LOGO_MIME_EXT,
  type ClinicImportPlan,
  type ClinicSetupFiles,
  type ClinicSetupPlan,
  ClinicSetupRehearsal,
  type ClinicSetupResult,
  cleanLetterheadImage,
  clinicLogoFolder,
  finishProgressReport,
  letterheadPdfKey,
  listProgressReports,
  measureLetterheadImage,
  normalizeLetterhead,
  noteClientReportViewed,
  PROGRESS_REPORT_MAX_PAGES,
  type ProgressReportInput,
  planFileBytes,
  previewClinicImport,
  productMailDomain,
  progressReportEmail,
  progressReportMailOf,
  progressReportPdf,
  progressReportPdfKey,
  progressReportResendProblem,
  progressReportSent,
  reserveProgressReport,
  reserveProgressReportResend,
  runClinicAppointmentImport,
  runClinicBalanceImport,
  runClinicSetup,
  ServiceError,
  type Storage,
} from "@odentia/services"
import { and, eq } from "drizzle-orm"

export interface ClinicLoadDeps {
  ownerDb: Db
  storage: Storage
  mailer: Mailer
  webURL: string
  /** El panel del producto de la clínica, donde se acepta la invitación. */
  panelUrlOf?: (product: ClinicalProduct) => string
}

function requireLoadAdmin(actor: AdminActor) {
  if (actor.role !== "admin")
    throw new ServiceError(
      "FORBIDDEN",
      403,
      "Solo un administrador carga datos o envía informes a una clínica",
    )
}

export function createClinicLoad(deps: ClinicLoadDeps) {
  /** El ensayo: la misma carga en una transacción que se deshace. */
  const rehearseSetup = async (
    orgId: string,
    actor: AdminActor,
    plan: ClinicSetupPlan,
  ): Promise<ClinicSetupResult> => {
    requireLoadAdmin(actor)
    try {
      await withOrgContext(deps.ownerDb, orgId, async (tx: Db) => {
        throw new ClinicSetupRehearsal(await runClinicSetup(tx, orgId, actor, plan, {}, "ensayo"))
      })
    } catch (error) {
      if (error instanceof ClinicSetupRehearsal) return error.result
      throw error
    }
    throw new Error("El ensayo no devolvió nada")
  }

  /** Sube lo que la carga necesita: el logo y la hoja (convertida a PDF, medida y con sus franjas). */
  const upload = async (
    orgId: string,
    plan: ClinicSetupPlan,
    needs: ClinicSetupResult["needs"],
  ): Promise<ClinicSetupFiles> => {
    const files: ClinicSetupFiles = {}
    const logo = plan.brand?.logo
    if (needs.logo && logo) {
      const ext = CLINIC_LOGO_MIME_EXT[logo.mime]
      if (!ext) throw new ServiceError("VALIDATION", 400, "El logo debe ser PNG, JPG o WebP")
      files.logoUrl = (
        await deps.storage.putAvatar({
          userId: clinicLogoFolder(orgId),
          body: Buffer.from(planFileBytes(logo)),
          contentType: logo.mime,
          ext,
        })
      ).url
    }
    const sheet = plan.letterhead
    if (needs.letterhead && sheet) {
      if (!deps.storage.putAttachmentAt)
        throw new ServiceError(
          "STORAGE_UNAVAILABLE",
          503,
          "No se pudo guardar la hoja. Inténtalo de nuevo.",
        )
      const bytes = planFileBytes(sheet.file)
      const [normalized, measured] = await Promise.all([
        normalizeLetterhead(bytes),
        measureLetterheadImage(bytes),
      ])
      const pdfKey = letterheadPdfKey(orgId)
      await deps.storage.putAttachmentAt(pdfKey, normalized.pdf, "application/pdf")
      const put = async (image: Uint8Array, field: string) =>
        (
          await deps.storage.putAvatar({
            userId: clinicLogoFolder(orgId),
            body: Buffer.from(await cleanLetterheadImage(image, field)),
            contentType: "image/png",
            ext: "png",
          })
        ).url
      const [topBandUrl, bottomBandUrl, thumbnailUrl] = await Promise.all([
        put(measured.topBand, "topBand"),
        put(measured.bottomBand, "bottomBand"),
        put(measured.thumbnail, "thumbnail"),
      ])
      files.letterhead = {
        pdfKey,
        topBandUrl,
        bottomBandUrl,
        thumbnailUrl,
        pageWidthPt: normalized.widthPt,
        pageHeightPt: normalized.heightPt,
        ...measured.margins,
        hasContact: sheet.hasContact,
        fileName: sheet.file.name.slice(0, 200),
      }
    }
    return files
  }

  /** El correo de cada invitación del equipo, después de guardar; uno que no sale se dice, no se repite solo. */
  const sendInvitations = async (
    orgId: string,
    actor: AdminActor,
    invites: ClinicSetupResult["invitations"],
  ) => {
    if (!invites.length) return []
    const [org] = await deps.ownerDb
      .select({ name: organization.name, product: orgProfile.product })
      .from(organization)
      .leftJoin(orgProfile, eq(orgProfile.organizationId, organization.id))
      .where(eq(organization.id, orgId))
      .limit(1)
    const [staff] = await deps.ownerDb
      .select({ name: user.name })
      .from(user)
      .where(eq(user.id, actor.userId))
      .limit(1)
    const product: ClinicalProduct = isClinicalProduct(org?.product) ? org.product : "dental"
    const panel = deps.panelUrlOf?.(product) ?? deps.webURL
    const results: Array<{ email: string; sent: boolean }> = []
    for (const invite of invites) {
      const [row] = await deps.ownerDb
        .select({ expiresAt: invitation.expiresAt })
        .from(invitation)
        .where(eq(invitation.id, invite.id))
        .limit(1)
      try {
        await deps.mailer.send({
          to: invite.email,
          ...invitationTemplate({
            organizationName: org?.name ?? "tu clínica",
            inviterName: staff?.name?.trim() || "Nuestro equipo",
            url: `${panel}/accept-invitation/${invite.id}`,
            brand: productWords(product).brand,
            expires: row ? { at: row.expiresAt, timeZone: "America/Lima" } : undefined,
          }),
        })
        results.push({ email: invite.email, sent: true })
      } catch {
        results.push({ email: invite.email, sent: false })
      }
    }
    return results
  }

  /** La carga: lo que hay que subir, lo sube; si la carga falla, lo subido se limpia. */
  const applySetup = async (orgId: string, actor: AdminActor, plan: ClinicSetupPlan) => {
    const { needs } = await rehearseSetup(orgId, actor, plan)
    const files = await upload(orgId, plan, needs)
    const folder = clinicLogoFolder(orgId)
    let result: ClinicSetupResult
    try {
      result = await withOrgContext(deps.ownerDb, orgId, (tx) =>
        runClinicSetup(tx, orgId, actor, plan, files, "carga"),
      )
    } catch (error) {
      const uploaded = [
        files.logoUrl,
        files.letterhead?.topBandUrl,
        files.letterhead?.bottomBandUrl,
        files.letterhead?.thumbnailUrl,
      ]
      await Promise.allSettled(
        uploaded
          .filter((url): url is string => !!url)
          .map((url) => deps.storage.deleteByUrl(url, folder)),
      )
      throw error
    }
    // El logo reemplazado se borra, como en «Logo».
    if (result.replacedLogo)
      await deps.storage.deleteByUrl(result.replacedLogo, folder).catch(() => undefined)
    const emails = await sendInvitations(orgId, actor, result.invitations)
    return { ...result, emails }
  }

  const previewPatients = (orgId: string, actor: AdminActor, plan: ClinicImportPlan) =>
    withOrgContext(deps.ownerDb, orgId, (tx) => previewClinicImport(tx, orgId, actor, plan))

  /** La carga de pacientes entera, por tandas: cada tanda es su transacción y se puede seguir sin duplicar. */
  const applyPatients = async (
    orgId: string,
    actor: AdminActor,
    plan: ClinicImportPlan,
    from = 0,
  ) => {
    const done = { creadas: 0, existentes: 0, yaCargadas: 0, errores: 0 }
    const failed: Array<{ key: string; name: string; message: string }> = []
    let next = from
    let total = 0
    do {
      const batch = await withOrgContext(deps.ownerDb, orgId, (tx) =>
        applyClinicImportBatch(tx, orgId, actor, plan, next),
      )
      for (const key of Object.keys(done) as Array<keyof typeof done>) done[key] += batch.done[key]
      failed.push(...batch.failed)
      total = batch.total
      if (batch.next === next) break
      next = batch.next
    } while (next < total)
    return { next, total, done, failed, batch: CLINIC_IMPORT_BATCH }
  }

  /** El ensayo de las citas: la misma carga entera en una transacción que se deshace. */
  const previewAppointments = async (
    orgId: string,
    actor: AdminActor,
    plan: ClinicAppointmentPlan,
  ): Promise<ClinicAppointmentRunResult> => {
    requireLoadAdmin(actor)
    let result: ClinicAppointmentRunResult | null = null
    const rollback = new Error("ensayo de citas")
    try {
      await withOrgContext(deps.ownerDb, orgId, async (tx: Db) => {
        result = await runClinicAppointmentImport(tx, orgId, actor, plan, { mode: "ensayo" })
        throw rollback
      })
    } catch (error) {
      if (error !== rollback) throw error
    }
    if (!result) throw new Error("El ensayo de citas no devolvió nada")
    return result
  }

  /** El ensayo de los saldos: la carga en una transacción que se deshace. */
  const previewBalances = async (
    orgId: string,
    actor: AdminActor,
    plan: ClinicBalancePlan,
  ): Promise<ClinicBalanceRunResult> => {
    requireLoadAdmin(actor)
    let result: ClinicBalanceRunResult | null = null
    const rollback = new Error("ensayo de saldos")
    try {
      await withOrgContext(deps.ownerDb, orgId, async (tx: Db) => {
        result = await runClinicBalanceImport(tx, orgId, actor, plan, { mode: "preview" })
        throw rollback
      })
    } catch (error) {
      if (error !== rollback) throw error
    }
    if (!result) throw new Error("El ensayo de saldos no devolvió nada")
    return result
  }

  /** La carga de saldos, en una sola transacción: entran todos o ninguno. */
  const applyBalances = async (orgId: string, actor: AdminActor, plan: ClinicBalancePlan) => {
    requireLoadAdmin(actor)
    return withOrgContext(deps.ownerDb, orgId, (tx: Db) =>
      runClinicBalanceImport(tx, orgId, actor, plan, { mode: "apply" }),
    )
  }

  /** La carga de citas entera, por tandas: cada tanda es su transacción y se puede seguir sin duplicar. */
  const applyAppointments = async (orgId: string, actor: AdminActor, plan: ClinicAppointmentPlan) => {
    requireLoadAdmin(actor)
    let next = 0
    let total = 0
    let planSha256: string | null = null
    const totals: ClinicAppointmentRunResult["totals"] = { nuevas: 0, cambian: 0, cargadas: 0, espera: 0, yaPasaron: 0, yaEstan: 0, decide: 0, errores: 0, fuera: 0 }
    const rows: ClinicAppointmentRunResult["rows"] = []
    const waiting = new Map<string, ClinicAppointmentRunResult["waiting"][number]>()
    const reminders: ClinicAppointmentRunResult["reminders"] = { whatsapp: 0, correo: 0, ninguno: 0 }
    do {
      const from = next
      const batch: ClinicAppointmentRunResult = await withOrgContext(deps.ownerDb, orgId, (tx) =>
        runClinicAppointmentImport(tx, orgId, actor, plan, { mode: "cargar", from }),
      )
      for (const key of Object.keys(totals) as Array<keyof typeof totals>) totals[key] += batch.totals[key]
      rows.push(...batch.rows)
      for (const wait of batch.waiting) {
        const before = waiting.get(wait.professional)
        if (!before) waiting.set(wait.professional, { ...wait })
        else {
          before.appointments += wait.appointments
          if (wait.firstAppointment < before.firstAppointment) before.firstAppointment = wait.firstAppointment
        }
      }
      // Un paciente con citas en dos tandas se cuenta en las dos: es una cota, no la cifra exacta.
      for (const key of Object.keys(reminders) as Array<keyof typeof reminders>) reminders[key] += batch.reminders[key]
      planSha256 = batch.planSha256
      total = batch.total
      if (batch.next === from) break
      next = batch.next
    } while (next < total)
    return { planSha256, next, total, totals, rows, waiting: [...waiting.values()], reminders, batch: CLINIC_APPOINTMENT_BATCH }
  }

  /** El informe va a alguien de esa clínica (su equipo o una invitación) y la respuesta, a nuestro equipo. */
  const checkReportPeople = async (
    orgId: string,
    report: { email: string; companion: { email: string } },
  ) => {
    const [org] = await deps.ownerDb
      .select({ id: organization.id, product: orgProfile.product })
      .from(organization)
      .leftJoin(orgProfile, eq(orgProfile.organizationId, organization.id))
      .where(eq(organization.id, orgId))
      .limit(1)
    if (!org) throw new ServiceError("NOT_FOUND", 404, "Clínica no encontrada")
    const email = report.email.trim().toLowerCase()
    const [joined] = await deps.ownerDb
      .select({ id: member.id })
      .from(member)
      .innerJoin(user, eq(user.id, member.userId))
      .where(and(eq(member.organizationId, orgId), eq(user.email, email)))
      .limit(1)
    const [invited] = await deps.ownerDb
      .select({ id: invitation.id })
      .from(invitation)
      .where(and(eq(invitation.organizationId, orgId), eq(invitation.email, email)))
      .limit(1)
    if (!joined && !invited)
      throw new ServiceError(
        "VALIDATION",
        400,
        `${report.email} no es del equipo de esta clínica ni tiene una invitación: el informe va a alguien de la clínica`,
      )
    const product: ClinicalProduct = isClinicalProduct(org.product) ? org.product : "dental"
    const domain = productMailDomain(product)
    if (!report.companion.email.toLowerCase().endsWith(`@${domain}`))
      throw new ServiceError("VALIDATION", 400, `Quien acompaña firma con su correo de ${domain}`)
  }

  /** El PDF del informe, tal como saldría, y si ese número ya salió. */
  const previewReport = async (orgId: string, actor: AdminActor, report: ProgressReportInput) => {
    requireLoadAdmin(actor)
    await checkReportPeople(orgId, report)
    const { bytes, pages, content } = await progressReportPdf(report)
    if (pages > PROGRESS_REPORT_MAX_PAGES)
      throw new ServiceError(
        "VALIDATION",
        400,
        `El informe salió en ${pages} hojas: acorta las listas`,
      )
    const mail = progressReportEmail(content)
    const sent = await withOrgContext(deps.ownerDb, orgId, (tx) =>
      progressReportSent(tx, orgId, report.number),
    )
    return {
      to: content.email,
      replyTo: content.replyTo,
      subject: mail.subject,
      pages,
      pdf: bytes,
      sent,
    }
  }

  /**
   * Envía el informe una sola vez: primero se dice si ya salió, después se guarda el PDF tal
   * como sale y se reserva el número; lo dudoso queda registrado y no se repite solo.
   */
  const sendReport = async (orgId: string, actor: AdminActor, report: ProgressReportInput) => {
    const { pdf: bytes, to, subject, sent } = await previewReport(orgId, actor, report)
    if (sent)
      throw new ServiceError(
        "CONFLICT",
        409,
        `El informe N.º ${report.number} ya se envió o se intentó: no se envía dos veces`,
      )
    if (!deps.storage.putAttachmentAt)
      throw new ServiceError(
        "STORAGE_UNAVAILABLE",
        503,
        "No se pudo guardar el informe. Inténtalo de nuevo.",
      )
    const content = (await progressReportPdf(report)).content
    const mail = progressReportEmail(content)
    const pdfKey = progressReportPdfKey(orgId, report.number)
    await deps.storage.putAttachmentAt(pdfKey, bytes, "application/pdf")
    // El correo va con la reserva: si no se sabe si salió, se reenvía igual (`resendReport`).
    const sending = {
      number: report.number,
      to,
      subject,
      stage: report.stage,
      pdfKey,
      mail: progressReportMailOf(content),
    }
    try {
      await withOrgContext(deps.ownerDb, orgId, (tx) =>
        reserveProgressReport(tx, actor, orgId, sending),
      )
    } catch (error) {
      await deps.storage.deleteAttachment(pdfKey).catch(() => undefined)
      throw error
    }
    try {
      await deps.mailer.send({
        to,
        ...mail,
        attachments: [
          {
            filename: `informe-${report.number}.pdf`,
            content: bytes,
            contentType: "application/pdf",
          },
        ],
      })
    } catch {
      await withOrgContext(deps.ownerDb, orgId, (tx) =>
        finishProgressReport(tx, actor, orgId, { ...sending, state: "desconocido" }),
      )
      throw new ServiceError(
        "SEND_UNKNOWN",
        502,
        "No se sabe si el correo salió: revisa en Zoho antes de volver a enviarlo",
      )
    }
    try {
      await withOrgContext(deps.ownerDb, orgId, (tx) =>
        finishProgressReport(tx, actor, orgId, { ...sending, state: "enviado" }),
      )
    } catch {
      throw new ServiceError(
        "SENT_UNRECORDED",
        500,
        `El correo salió, pero el registro quedó en «enviándose»: ciérralo con informe-salio ${report.number}, sin volver a enviarlo`,
      )
    }
    return { sent: true, to, subject }
  }

  /**
   * Cierra como enviado un informe que quedó «enviándose» o «no se sabe si salió», después
   * de comprobar en el correo que salió. No lo vuelve a enviar.
   */
  const confirmReportSent = async (orgId: string, actor: AdminActor, number: number) => {
    requireLoadAdmin(actor)
    const reports = await withOrgContext(deps.ownerDb, orgId, (tx) =>
      listProgressReports(tx, orgId),
    )
    const found = reports.find((report) => report.number === number)
    if (!found)
      throw new ServiceError("NOT_FOUND", 404, `El informe N.º ${number} no está en el registro`)
    if (found.state === "enviado")
      throw new ServiceError("CONFLICT", 409, `El informe N.º ${number} ya figura como enviado`)
    await withOrgContext(deps.ownerDb, orgId, (tx) =>
      finishProgressReport(tx, actor, orgId, {
        number,
        to: found.to ?? "",
        subject: found.subject ?? "",
        stage: found.stage ?? "",
        pdfKey: found.pdfKey ?? "",
        ...(found.mail ? { mail: found.mail } : {}),
        ...(found.resent ? { resent: true } : {}),
        state: "enviado",
        // La hora en que se intentó, no la de hoy: es cuando salió.
        sentAt: found.at,
      }),
    )
    return { confirmed: true, number }
  }

  /**
   * «No salió: reenviar»: el mismo informe que no se sabe si salió (mismo número, mismo
   * destinatario, mismo PDF guardado y mismo correo), una vez por pulsación. Se reserva
   * como el primer envío; si vuelve a cortarse, queda otra vez «no se sabe» y no se repite
   * solo. Lo hace una persona después de ver en Zoho que no está en Enviados.
   */
  const resendReport = async (orgId: string, actor: AdminActor, number: number) => {
    requireLoadAdmin(actor)
    const reports = await withOrgContext(deps.ownerDb, orgId, (tx) =>
      listProgressReports(tx, orgId),
    )
    // Lo que impide reenviar se dice antes de leer el PDF; la reserva lo vuelve a mirar.
    const problem = progressReportResendProblem(
      number,
      reports.find((report) => report.number === number),
    )
    if (problem) throw problem
    const pdfKey = reports.find((report) => report.number === number)?.pdfKey ?? ""
    if (!deps.storage.getAttachment)
      throw new ServiceError(
        "STORAGE_UNAVAILABLE",
        503,
        "No se pudo leer el PDF guardado. Inténtalo de nuevo.",
      )
    const bytes = await deps.storage.getAttachment(pdfKey)
    const sending = await withOrgContext(deps.ownerDb, orgId, (tx) =>
      reserveProgressReportResend(tx, actor, orgId, number),
    )
    if (sending.pdfKey !== pdfKey)
      throw new ServiceError("CONFLICT", 409, `El informe N.º ${number} cambió: vuelve a mirarlo`)
    const mail = progressReportEmail(sending.mail)
    try {
      await deps.mailer.send({
        to: sending.to,
        ...mail,
        attachments: [
          { filename: `informe-${number}.pdf`, content: bytes, contentType: "application/pdf" },
        ],
      })
    } catch {
      await withOrgContext(deps.ownerDb, orgId, (tx) =>
        finishProgressReport(tx, actor, orgId, { ...sending, state: "desconocido", resent: true }),
      )
      throw new ServiceError(
        "SEND_UNKNOWN",
        502,
        "Tampoco se sabe si salió esta vez: revisa otra vez en Zoho antes de hacer nada",
      )
    }
    try {
      await withOrgContext(deps.ownerDb, orgId, (tx) =>
        finishProgressReport(tx, actor, orgId, { ...sending, state: "enviado", resent: true }),
      )
    } catch {
      throw new ServiceError(
        "SENT_UNRECORDED",
        500,
        `El correo salió, pero el registro quedó en «enviándose»: ciérralo con «Revisé en Zoho: salió», sin reenviarlo`,
      )
    }
    return { sent: true, number, to: sending.to }
  }

  /**
   * Deja en el registro un informe que salió por otra vía (el primero de la primera clínica,
   * antes de que existiera el envío): su PDF y su fecha, sin volver a enviarlo.
   */
  const registerReport = async (
    orgId: string,
    actor: AdminActor,
    report: ProgressReportInput,
    sentAt: string,
  ) => {
    // El PDF guardado tiene que ser el que salió: con su fecha, no la de hoy.
    if (!report.date)
      throw new ServiceError(
        "VALIDATION",
        400,
        "El informe necesita su fecha: la que lleva el PDF que salió",
        {
          date: "La fecha en que salió",
        },
      )
    const { pdf: bytes, to, subject, sent } = await previewReport(orgId, actor, report)
    if (sent)
      throw new ServiceError(
        "CONFLICT",
        409,
        `El informe N.º ${report.number} ya está en el registro`,
      )
    if (!deps.storage.putAttachmentAt)
      throw new ServiceError("STORAGE_UNAVAILABLE", 503, "No se pudo guardar el informe.")
    const pdfKey = progressReportPdfKey(orgId, report.number)
    await deps.storage.putAttachmentAt(pdfKey, bytes, "application/pdf")
    await withOrgContext(deps.ownerDb, orgId, (tx) =>
      finishProgressReport(tx, actor, orgId, {
        number: report.number,
        to,
        subject,
        stage: report.stage,
        pdfKey,
        state: "enviado",
        sentAt,
        registered: true,
      }),
    )
    return { registered: true, to, subject, sentAt }
  }

  const listReports = async (orgId: string, actor: AdminActor) => {
    requireLoadAdmin(actor)
    const reports = await withOrgContext(deps.ownerDb, orgId, (tx) =>
      listProgressReports(tx, orgId),
    )
    // Ni la clave del PDF ni el correo salen de aquí: solo si hay PDF y si se puede reenviar.
    return reports.map(({ pdfKey, mail, ...report }) => ({
      ...report,
      hasPdf: !!pdfKey,
      canResend: report.state === "desconocido" && !!pdfKey && !!mail,
    }))
  }

  /**
   * Un enlace firmado y corto para abrir el PDF de un informe enviado, con la misma constancia
   * que verlo en el historial del cliente (`noteClientReportViewed`, una vez al día): el informe
   * cuenta lo que se cargó de la clínica.
   */
  const reportPdfUrl = async (orgId: string, actor: AdminActor, number: number) => {
    requireLoadAdmin(actor)
    if (!Number.isInteger(number) || number < 1)
      throw new ServiceError("NOT_FOUND", 404, "Ese informe no está en el registro")
    const pdfKey = await withOrgContext(deps.ownerDb, orgId, async (tx) => {
      const reports = await listProgressReports(tx, orgId)
      const found = reports.find((report) => report.number === number)
      if (!found?.pdfKey)
        throw new ServiceError("NOT_FOUND", 404, "Ese informe no tiene su PDF guardado")
      await noteClientReportViewed(tx, actor, { organizationId: orgId, number })
      return found.pdfKey
    })
    return { url: await deps.storage.attachmentUrl(pdfKey, 300) }
  }

  return {
    rehearseSetup,
    applySetup,
    previewPatients,
    applyPatients,
    previewAppointments,
    applyAppointments,
    previewBalances,
    applyBalances,
    previewReport,
    sendReport,
    registerReport,
    confirmReportSent,
    resendReport,
    listReports,
    reportPdfUrl,
  }
}
export type ClinicLoad = ReturnType<typeof createClinicLoad>
