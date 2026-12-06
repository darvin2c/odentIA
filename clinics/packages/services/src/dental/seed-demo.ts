/**
 * La demo de odentIA (ADR 0079): la semilla de desarrollo determinista para
 * probar a mano la clínica dental «Dental Smile». Lo que sirve a cualquier
 * producto va en `../seed-common.ts` y en los `seed-*.ts` comunes.
 *
 * Solo manual (`pnpm db:seed`); NUNCA en CI ni importado por tests
 * (cada test crea sus fixtures mínimas). Idempotente: borra solo las
 * orgs/usuarios semilla y los recrea. Prerrequisito: `seed:diagnoses` antes
 * (los códigos K02.1/K04.0/Z01.2 deben existir; si falta alguno el script
 * falla rápido nombrándolo, sin skips silenciosos).
 *
 * Regla permanente: toda función nueva que añada pantalla o entidad debe
 * extender este archivo con su escenario mínimo en la misma PR.
 *
 * Las demos de producción ya no salen de aquí: se crean desde la
 * administración, con «Crear demo» (ADR 0096).
 */

import { randomUUID } from "node:crypto"
import { deflateSync } from "node:zlib"
import { LEGAL } from "@clinics/auth/legal"
import type { PatientGuide } from "@clinics/clinical"
import { DEFAULT_REGISTRATION_CONFIG, encodeDemoCtSlice, encodeDemoDicom } from "@clinics/clinical"
import { createOwnerDb, withOrgContext } from "@clinics/db"
import { saasDemo } from "@clinics/db/schema/admin-demos"
import { supportNotice } from "@clinics/db/schema/admin-support"
import { appointment, calendarFeed, calendarFeedUse, scheduleRoom } from "@clinics/db/schema/agenda"
import { agentSearchItem, aiUsage } from "@clinics/db/schema/agent"
import { account, invitation, member, organization, user } from "@clinics/db/schema/auth"
import { automationJob } from "@clinics/db/schema/automation"
import {
  appointmentPlanItem,
  clinicalFollowUp,
  clinicalNote,
  encounter,
  encounterDiagnosis,
  encounterDictationSegment,
  encounterDictationSuggestion,
  encounterPlanItem,
  encounterProcedure,
  encounterSite,
  orgCounter,
  patient,
  patientAllergy,
  patientAnamnesis,
  patientCharge,
  patientCondition,
  patientContact,
  patientDataRequest,
  patientDocument,
  patientDocumentContext,
  patientHealthDeclaration,
  patientMedication,
  patientPayment,
  patientPaymentApplication,
  patientPaymentRefund,
  patientRecordDownload,
  patientRegistration,
  patientRegistrationLink,
  patientResponsibility,
  prescription,
  prescriptionItem,
  serviceCatalog,
  treatmentBudget,
  treatmentBudgetItem,
  treatmentBudgetOption,
  treatmentPlan,
  treatmentPlanItem,
  treatmentTemplate,
} from "@clinics/db/schema/clinical"
import {
  appointmentVisitAnswer,
  clinicalFormResponse,
  clinicalFormTemplate,
  consentDocument,
  consentTemplate,
  issuedPaper,
  professionalDrawnSignature,
  professionalProfile,
} from "@clinics/db/schema/clinical-forms"
import {
  agentConfig,
  channelConnection,
  clinicMessage,
  contact,
  contactIdentity,
  conversation,
  message,
  pipeline,
  pipelineStage,
} from "@clinics/db/schema/crm"
import {
  diagnosisFinding,
  odontogramAssessment,
  odontogramEntry,
  periodontalChart,
  periodontalTooth,
  planItemFinding,
} from "@clinics/db/schema/dental"
import { opportunity } from "@clinics/db/schema/opportunities"
import { auditEvent, branch, clinicLetterhead, orgProfile, patientRegistrationConfig } from "@clinics/db/schema/org"
import { saasAction, saasSubscription, storageUsageDay } from "@clinics/db/schema/saas-billing"
import { processingAgreementAcceptance } from "@clinics/db/schema/workspace"
import { TREATMENT_KIND_KEYS } from "@clinics/dental"
import { hashPassword } from "better-auth/crypto"
import { and, asc, desc, eq, inArray, isNull, like, or, sql } from "drizzle-orm"
import { PDFDocument, StandardFonts } from "pdf-lib"
import sharp from "sharp"
import { claimHandoff, createHandoff, recordTopicAskedAgain } from "../agent-operations.js"
import { upsertAgentConfig } from "../agentConfig.js"
import { addPatientAllergy, removePatientAllergy } from "../allergies.js"
import { createAppointment, createRoom, setAppointmentArrival } from "../appointments.js"
import { setConsent, setMessageChoice } from "../automation.js"
import { ANSWER_READY_MESSAGE, replyId } from "../automation-messages.js"
import { createScheduleBlock, setProfessionalSchedule } from "../availability.js"
import { issuePersonalLink } from "../booking-links.js"
import {
  addBudgetItems,
  adjustBudgetLines,
  createBudget,
  decideBudget,
  deliverBudget,
  duplicateBudgetOption,
  recommendBudgetOption,
  removeBudgetItems,
  reviseBudget,
  updateBudgetPresentation,
} from "../budgets.js"
import { createMyCalendarFeed } from "../calendar-feeds.js"
import {
  addClinicalNote,
  addDeclaredAllergies,
  correctDocumentContext,
  recordHealthDeclaration,
  registerPatientDocument,
  retirePatientDocument,
  savePatientHealth,
  setDocumentPortalVisibility,
} from "../clinical.js"
import {
  createClinicalOrder,
  createConsentDocument,
  markConsentSentByLink,
  setProfessionalSpecialties,
  signConsentByLink,
  signConsentDocument,
} from "../clinical-forms.js"
import { createConnection } from "../connections.js"
import { generateConsentPdf } from "../consent-pdf.js"
import { respondConsumerComplaint, submitConsumerComplaint } from "../consumer-complaints.js"
import { blockContact, markSpam } from "../contact-screen.js"
import { createContact, updateContact } from "../contacts.js"
import { createContactNote } from "../crm-workspace.js"
import { grantDataConsent } from "../data-consents.js"
import { eraseForDataRequest } from "../data-erasure.js"
import {
  addCalendarDays,
  createDataRequest,
  respondDataRequest,
  verifyDataRequest,
} from "../data-requests.js"
import { buildDemo, DEMO_BUILD_STEPS, purgeDemoOrganization } from "../demo-build.js"
import { demoSignatureStrokes, seedDemoSignature } from "../demo-signature.js"
import { addEncounterDiagnosis, voidEncounterDiagnosis } from "../encounter-diagnoses.js"
import {
  addEncounterAddendum,
  addEncounterProcedure,
  createEncounter,
  finalizeEncounter,
  updateEncounterDraft,
  voidEncounter,
} from "../encounters.js"
import { commissionRate } from "@clinics/db/schema/finance"
import { setCommissionException } from "../finance.js"
import {
  cancelFollowUp,
  completeFollowUp,
  createFollowUp,
  scheduleFollowUp,
} from "../follow-ups.js"
import {
  markImagingFilesUploaded,
  pendingImagingFiles,
  setImagingThumbnail,
  startImagingStudyUpload,
} from "../imaging-studies.js"
import { clinicToday } from "../inventory-stock.js"
import {
  MEDICAL_DEMO_ORG,
  MEDICAL_RECEPCION_ID,
  seedMedicalDemo,
  VELA_ID,
} from "../medical/seed-demo.js"
import {
  closeOpportunity,
  createOpportunity,
  listOpportunities,
  moveOpportunity,
  setOpportunityTask,
} from "../opportunities.js"
import {
  createPatientRegistrationLink,
  leaveRegistrationHold,
  registerPatient,
  savePatientRegistrationConfig,
} from "../patient-registration.js"
import { createPatient, patientPersonId, RegistrationHeld, updatePatient } from "../patients.js"
import { ensureDefaultPaymentMethods, listPaymentMethods } from "../payment-methods.js"
import { collectCharge, createCharge, refundCredit } from "../payments.js"
import { createPriorDebt } from "../prior-balance.js"
import { ensureDefaultPipeline } from "../pipelines.js"
import { addPlanItem, createTreatmentPlan, setPlanItemStatus } from "../plan.js"
import { cancelPrescription, createPrescription } from "../prescriptions.js"
import { setProfessionalProfile } from "../professional-profiles.js"
import { createPromotion } from "../promotions.js"
import { grantResponsibility } from "../responsibilities.js"
import { decideActionReview, requestActionReview } from "../saas-action-review.js"
import { CLIO_DETAIL, SOFI_DETAIL } from "../saas-actions.js"
import { secretsKeyFromEnv } from "../secrets.js"
import { configureDocumentChecks } from "../document-check.js"
import { configureDocumentLogos } from "../document-clinic.js"
import { configurePublicLinks } from "../public-links.js"
import { issueRecordCopyLink } from "../record-copy-link.js"
import { SEED_STAFF_ADMIN_ID, SEED_STAFF_SUPPORT_ID, seedAdminCore } from "../seed-admin-core.js"
import { seedAdminArm } from "../seed-admin-arm.js"
import { seedAdminOrganizations } from "../seed-admin-organizations.js"
import { seedAdminSupport } from "../seed-admin-support.js"
import { seedAgent } from "../seed-agent.js"
import { seedAutomation, seedChannelTemplates } from "../seed-automation.js"
import { seedAvailability } from "../seed-availability.js"
import { seedChannels } from "../seed-channels.js"
import { seedClinicalForms } from "../seed-clinical-forms.js"
import {
  countWhereIn,
  daysAgo,
  demoVoiceNoteWav,
  demoXRayPng,
  hoursAgo,
  type SeedConversationArgs,
  type SeedMessageArgs,
  seedConversationIn,
  seedMessageIn,
  storageEnvFromProcess,
} from "../seed-common.js"
import { seedCrmActivity } from "../seed-crm-activity.js"
import { seedFinance } from "../seed-finance.js"
import { seedInventory } from "../seed-inventory.js"
import { seedMailbox } from "../seed-mailbox.js"
import { seedMaterialsAndSales } from "../seed-materials.js"
import { seedOpportunities } from "../seed-opportunities.js"
import { seedPortal } from "../seed-portal.js"
import { seedReports } from "../seed-reports.js"
import { seedReportsAgent } from "../seed-reports-agent.js"
import { seedReportsArgos } from "../seed-reports-argos.js"
import { seedReportsFinance } from "../seed-reports-finance.js"
import { seedReportsPatients } from "../seed-reports-patients.js"
import { seedReportsProgress } from "../seed-reports-progress.js"
import { seedRoles } from "../seed-roles.js"
import { seedClinicNoticesDemo, seedSaasBillingDemo } from "../seed-saas-billing.js"
import { seedRepliesRuns, seedSaasCostDemo } from "../seed-saas-cost.js"
import { seedWebchat } from "../seed-webchat.js"
import { seedWorkspace } from "../seed-workspace.js"
import { createService, quickAddServices, updateService } from "../service-catalog.js"
import { librarySpecialtyIds } from "../specialties.js"
import { createStorage } from "../storage.js"
import { seedDemoLetterhead } from "../seed-letterhead.js"
import { completeTask, createTask, settleTask, updateTask } from "../tasks.js"
import { makeImageThumbnail } from "../thumbnails.js"
import {
  DEMO_CBCT,
  DEMO_IMAGES,
  type DemoImageSource,
  demoImage,
  readGipl,
} from "./demo-imaging.js"
import type { DentalFinalizeParts } from "./hooks.js"
import {
  addOdontogramEntries,
  createOdontogramAssessment,
  listOdontogramAssessments,
  voidOdontogramEntry,
} from "./odontogram.js"
import { signedOdontogramPaper } from "./odontogram-pdf.js"
import { seedPeriodontalCase } from "./seed-periodontal.js"
import { seedTwoCurrencies } from "./seed-two-currencies.js"
import { registerToothFinding } from "./tooth-panel.js"

const databaseUrl = process.env.DATABASE_URL
if (!databaseUrl) throw new Error("DATABASE_URL es obligatoria para sembrar (rol owner)")
const storage = createStorage(storageEnvFromProcess())
// La base de la demo, para los ayudantes comunes de la semilla.
const seedConversation = (args: SeedConversationArgs) => seedConversationIn(db, args)
const seedMessage = (args: SeedMessageArgs) => seedMessageIn(db, args)
const countWhere = (table: string, orgId: string) => countWhereIn(db, table, orgId)
/**
 * La hoja de un consentimiento firmado en papel, fotografiada: un papel con
 * renglones, dibujado con SVG (no es una imagen clínica).
 */
async function demoSignedSheet(): Promise<Buffer> {
  const lines = Array.from(
    { length: 14 },
    (_, k) =>
      `<rect x="90" y="${150 + k * 34}" width="${k % 4 === 3 ? 300 : 520}" height="8" rx="4" fill="#c9c4b8"/>`,
  ).join("")
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1000"><rect width="100%" height="100%" fill="#8a8578"/><rect x="50" y="40" width="700" height="920" fill="#f6f3ea"/><rect x="90" y="80" width="420" height="22" rx="6" fill="#4a4640"/>${lines}<path d="M120 880 C 180 820 240 900 300 850 S 400 830 440 870" stroke="#1f3a8a" stroke-width="5" fill="none"/></svg>`
  return sharp(Buffer.from(svg)).png().toBuffer()
}

/** Guarda una imagen y su miniatura, como hace la subida real. */
async function putDemoBytes(
  patientId: string,
  bytes: Buffer,
  contentType: "image/jpeg" | "image/png",
) {
  const ref = await storage.putPatientDocument({
    orgId: ORG_A,
    patientId,
    bytes,
    contentType,
    ext: contentType === "image/jpeg" ? "jpg" : "png",
  })
  const thumb = await makeImageThumbnail(bytes)
  const thumbRef = thumb
    ? await storage.putPatientDocument({
        orgId: ORG_A,
        patientId,
        bytes: thumb,
        contentType: "image/webp",
        ext: "webp",
      })
    : null
  return { ...ref, thumbnailKey: thumbRef?.objectKey ?? null }
}

/**
 * Una imagen clínica real de la demo (`demo-imaging.ts`), guardada como la subida
 * real; null si no se pudo descargar: ese documento queda fuera.
 */
async function putDemoImage(patientId: string, source: DemoImageSource) {
  const bytes = await demoImage(source)
  return bytes ? putDemoBytes(patientId, bytes, "image/jpeg") : null
}

const DEMO_VOICE_WAV = demoVoiceNoteWav()
const DEMO_XRAY_PNG = demoXRayPng()
const secretsKey = secretsKeyFromEnv(process.env.SECRETS_KEY)

const db = createOwnerDb(databaseUrl)

// La semilla de desarrollo crea administradores con la clave de la semilla: nunca en producción.
if (process.env.NODE_ENV === "production") {
  throw new Error(
    "La semilla de desarrollo no corre en producción: las demos se crean en la administración, con «Crear demo»",
  )
}
const ID = "seed"
const ORG_A = `${ID}-org-dental-smile`
const ORG_B = `${ID}-org-clinica-norte`
// El consultorio de latidIA (`../medical/seed-demo.ts`) se borra y se crea con la demo.
const SEED_ORGS = [ORG_A, ORG_B, MEDICAL_DEMO_ORG]
const ANA_ID = `${ID}-user-ana`
const LUIS_ID = `${ID}-user-luis`
const CORA_ID = `${ID}-user-cora`
/** La endodoncista de Dental Smile (fase 4, tablero 2): atiende martes y jueves por la tarde. */
const ROJAS_ID = `${ID}-user-rojas`
/** El odontólogo de la Sede San Isidro: la segunda sede con historia en Reportes. */
const SALAS_ID = `${ID}-user-salas`
/** Caja de Dental Smile: responde desde Inicio los temas de pagos que le pasa Sofi (decisión 3 del pulido de la Bandeja). */
const CAJA_ID = `${ID}-user-caja`
/** Recepción de Dental Smile: el rol que más usa el sistema, para recorrerlo con sus permisos. */
const RECEPCION_ID = `${ID}-user-recepcion`
/** El correo de cada persona del equipo: en producción, uno que no llega a nadie. */
const SEED_EMAIL_DOMAIN = "odentia.dev"
const seedEmail = (name: string) => `${name}@${SEED_EMAIL_DOMAIN}`
/** Los diagnósticos de la historia, en la lista de la clínica (la CIE-10 de la semilla). */
const DX = { caries: "K02.1", pulpitis: "K04.0", dentalExam: "Z01.2" }
const SEED_USERS = [ANA_ID, LUIS_ID, CORA_ID, ROJAS_ID, SALAS_ID, CAJA_ID, RECEPCION_ID]
/** Las cuentas que se borran: las de odentIA y las del consultorio de latidIA. */
const WIPED_USERS = [...SEED_USERS, VELA_ID, MEDICAL_RECEPCION_ID]
const PASSWORD = "Demo1234"
// Teléfono compartido del hogar Rosa/Jorge. No puede modelarse con dos filas
// de contact_identity: el unique (organization_id, channel, external_user_id)
// lo impide (ver comentario de invariante en el schema). Rosa lo porta como
// identidad whatsapp; Jorge lo referencia en sus notas.
const SHARED_PHONE = "+51987654999"

const tomorrowIso = (): string => new Date(Date.now() + 86_400_000).toISOString()
/** Borra lo de esas organizaciones y esas personas (por defecto, todo lo de la semilla). */
async function wipeSeed(orgs: string[] = SEED_ORGS, users: string[] = WIPED_USERS): Promise<void> {
  const orgList = sql.join(
    orgs.map((id) => sql`${id}`),
    sql`, `,
  )
  const previousDocuments = await db
    .select({ storageKey: patientDocument.storageKey })
    .from(patientDocument)
    .where(inArray(patientDocument.organizationId, orgs))
  // Lo que la demo guardó al abrir sus recetas, órdenes y descansos (ADR 0132).
  const previousPapers = await db
    .select({ storageKey: issuedPaper.storageKey })
    .from(issuedPaper)
    .where(inArray(issuedPaper.organizationId, orgs))
  await db.delete(issuedPaper).where(inArray(issuedPaper.organizationId, orgs))
  const previousMessages = await db
    .select({ attachments: message.attachments })
    .from(message)
    .where(inArray(message.organizationId, orgs))
  // Un concepto vendido apunta a su producto (ADR 0067): se suelta antes de borrar
  // los productos; el concepto se borra después con los cobros.
  // Las ventas de mostrador (sin paciente) no pueden soltar su producto (`patient_charge_counter_check`):
  // se borran aquí con sus aplicaciones, antes que los productos (revisión R7: sin esto la segunda corrida
  // de la semilla fallaba).
  await db.execute(
    sql`delete from patient_payment_application where organization_id in (${orgList})
      and charge_id in (select id from patient_charge where organization_id in (${orgList}) and patient_id is null)`,
  )
  await db.execute(
    sql`delete from stock_movement where organization_id in (${orgList})
      and charge_id in (select id from patient_charge where organization_id in (${orgList}) and patient_id is null)`,
  )
  await db.execute(
    sql`delete from patient_charge where organization_id in (${orgList}) and patient_id is null`,
  )
  await db.execute(
    sql`update patient_charge set product_id = null, product_quantity = null, request_key = null
      where organization_id in (${orgList}) and product_id is not null`,
  )
  // Hijos de los nuevos dominios: purga únicamente las organizaciones demo.
  for (const table of [
    // La revisión de un cobro apunta a su acción y a su caso de Soporte.
    "saas_action_review",
    "support_access_audit",
    "support_access_grant",
    "support_attachment",
    "support_message",
    "support_notice",
    "support_case",
    "saas_notice",
    "saas_negotiation",
    "saas_charge_line",
    "saas_action",
    // Lo guardado por día (ADR 0085): sin esto, volver a sembrar no puede borrar la clínica.
    "storage_usage_day",
    "portal_challenge",
    "portal_passkey",
    "portal_verification",
    "portal_grant",
    "portal_policy",
    "portal_access_log",
    // El contador diario de sugerencias de direcciones (ADR 0077).
    "address_lookup_day",
    // La bitácora de consultas referencia paciente, usuario y organización sin cascada.
    "clinical_access_log",
    // Las descargas de la copia por su enlace referencian el pedido: van antes que él.
    "patient_record_download",
    // Los pedidos sobre sus datos referencian a la persona vinculada (ADR 0080).
    "patient_data_request",
    // Las aperturas de una historia bloqueada referencian al paciente (ADR 0080).
    "patient_record_opening",
    "portal_session",
    "portal_link",
    "channel_template",
    "automation_link_token",
    "automation_job",
    "automation_consent",
    "automation_rule",
    "agent_decision_log",
    "ai_usage",
    // Lo que aprende el agente y lo que recuerda: las dejan las conversaciones
    // reales de desarrollo y referencian conversación, contacto y conocimiento
    // sin cascada; van antes que ellos y en este orden (caso de prueba →
    // lección → revisión → traza).
    "agent_test_case",
    "agent_lesson",
    "agent_review_item",
    "agent_answer_trace",
    "agent_knowledge_gap",
    "agent_person_fact",
    "agent_case_memory",
    "appointment_booking_link",
    "agent_run_ledger",
    "agent_proposal",
    "agent_handoff",
    "agent_knowledge_revision",
    "agent_knowledge_entry",
    "crm_note",
    "task",
    "workspace_notification",
    "push_subscription",
    "opportunity_event",
    "opportunity",
    "clinical_form_addendum",
    "clinical_form_response",
    "consent_event",
    "consent_document",
    "clinical_order",
    "clinical_form_template",
    "consent_template",
    "professional_specialty",
    "commission_settlement_line",
    "commission_settlement",
    "commission_rule",
    "commission_rate",
    "cash_closure",
    "cash_movement",
    "supplier_credit_use",
    "expense_gap_dismissal",
    // El gasto que se repite: su «este mes no» y sus pagos van antes que la plantilla.
    "expense_recurring_skip",
    "expense",
    "expense_payable",
    "expense_recurring",
    "cash_shift",
    "stock_movement",
    // Inventario por sede (ADR 0067): faltante, mínimos y materiales antes que sus productos.
    "stock_shortage",
    "product_minimum",
    "service_material",
    "product_lot",
    "purchase_order_line",
    "purchase_order",
    "product",
    "warehouse",
    "supplier",
    "mailbox_oauth_state",
    "schedule_block",
    "professional_schedule",
    "processing_agreement_acceptance",
    "home_visit",
    // Argos en Reportes, metas y el resumen del lunes (ADR 0070 y 0071).
    "report_question",
    "report_pin",
    "report_goal",
    "report_digest_send",
    "report_digest",
  ]) {
    await db.execute(
      sql`delete from ${sql.identifier(table)} where organization_id in (${orgList})`,
    )
  }
  // Finanzas, recetas, controles y responsabilidades: antes que sus padres
  // (vínculos de contacto, atenciones, ítems, líneas y documentos).
  await db
    .delete(patientPaymentApplication)
    .where(inArray(patientPaymentApplication.organizationId, orgs))
  await db.delete(patientPaymentRefund).where(inArray(patientPaymentRefund.organizationId, orgs))
  // Las devoluciones (ADR 0068) después de lo que las nombra y antes de sus tickets.
  await db.execute(sql`delete from payment_return where organization_id in (${orgList})`)
  await db.delete(patientCharge).where(inArray(patientCharge.organizationId, orgs))
  await db.delete(patientPayment).where(inArray(patientPayment.organizationId, orgs))
  await db.execute(sql`delete from payment_ticket where organization_id in (${orgList})`)
  await db.execute(sql`delete from ticket_counter where organization_id in (${orgList})`)
  await db.execute(
    sql`delete from organization_payment_method where organization_id in (${orgList})`,
  )
  await db.delete(prescriptionItem).where(inArray(prescriptionItem.organizationId, orgs))
  await db.delete(prescription).where(inArray(prescription.organizationId, orgs))
  await db.delete(clinicalFollowUp).where(inArray(clinicalFollowUp.organizationId, orgs))
  await db.delete(patientResponsibility).where(inArray(patientResponsibility.organizationId, orgs))
  await db.delete(patientRegistration).where(inArray(patientRegistration.organizationId, orgs))
  await db
    .delete(patientRegistrationLink)
    .where(inArray(patientRegistrationLink.organizationId, orgs))
  await db
    .delete(patientRegistrationConfig)
    .where(inArray(patientRegistrationConfig.organizationId, orgs))
  await db.delete(message).where(inArray(message.organizationId, orgs))
  // Las citas creadas por el agente referencian su conversación: se suelta la
  // referencia antes de borrarla (las citas se purgan más abajo).
  await db
    .update(appointment)
    .set({ conversationId: null })
    .where(inArray(appointment.organizationId, orgs))
  await db.delete(conversation).where(inArray(conversation.organizationId, orgs))
  await db.delete(contactIdentity).where(inArray(contactIdentity.organizationId, orgs))
  await db.delete(encounterProcedure).where(inArray(encounterProcedure.organizationId, orgs))
  await db.delete(encounterSite).where(inArray(encounterSite.organizationId, orgs))
  // Los vínculos diagnóstico-hallazgo referencian a ambos (FK sin cascada): van antes de los dos
  // (revisión R7: sin esto la segunda corrida de la semilla fallaba).
  await db.delete(diagnosisFinding).where(inArray(diagnosisFinding.organizationId, orgs))
  // Los diagnósticos migrados desde notas antiguas las referencian (`legacy_note_id`): van antes.
  await db.delete(encounterDiagnosis).where(inArray(encounterDiagnosis.organizationId, orgs))
  await db.delete(clinicalNote).where(inArray(clinicalNote.organizationId, orgs))
  // Los ítems del plan referencian el hallazgo que los motivó: se suelta la
  // referencia antes de borrar el odontograma (los ítems se borran después).
  await db.delete(planItemFinding).where(inArray(planItemFinding.organizationId, orgs))
  await db.delete(odontogramEntry).where(inArray(odontogramEntry.organizationId, orgs))
  await db.delete(odontogramAssessment).where(inArray(odontogramAssessment.organizationId, orgs))
  // Contextos antes que documentos; vínculos atención-plan antes que ítems y
  // presupuestos (FK en cascada parcial, orden explícito e idempotente).
  await db
    .delete(patientDocumentContext)
    .where(inArray(patientDocumentContext.organizationId, orgs))
  await db.delete(encounterPlanItem).where(inArray(encounterPlanItem.organizationId, orgs))
  // Lo agendado de un plan apunta a sus tratamientos: va antes que ellos.
  await db.delete(appointmentPlanItem).where(inArray(appointmentPlanItem.organizationId, orgs))
  await db.delete(patientDocument).where(inArray(patientDocument.organizationId, orgs))
  await db.delete(patientAnamnesis).where(inArray(patientAnamnesis.organizationId, orgs))
  await db.delete(patientAllergy).where(inArray(patientAllergy.organizationId, orgs))
  await db.delete(patientCondition).where(inArray(patientCondition.organizationId, orgs))
  await db.delete(patientMedication).where(inArray(patientMedication.organizationId, orgs))
  // Solo el reset manual owner elimina snapshots demo; el guard runtime queda intacto.
  await db.transaction(async (tx) => {
    await tx.execute(
      sql`alter table treatment_budget_item disable trigger treatment_budget_item_guard_trigger`,
    )
    await tx.delete(treatmentBudgetItem).where(inArray(treatmentBudgetItem.organizationId, orgs))
    await tx.execute(
      sql`alter table treatment_budget_item enable trigger treatment_budget_item_guard_trigger`,
    )
    // Las opciones de un presupuesto entregado tampoco se quitan en la aplicación.
    await tx.execute(
      sql`alter table treatment_budget_option disable trigger treatment_budget_option_guard_trigger`,
    )
    await tx
      .delete(treatmentBudgetOption)
      .where(inArray(treatmentBudgetOption.organizationId, orgs))
    await tx.execute(
      sql`alter table treatment_budget_option enable trigger treatment_budget_option_guard_trigger`,
    )
  })
  await db.delete(treatmentPlanItem).where(inArray(treatmentPlanItem.organizationId, orgs))
  await db.delete(treatmentBudget).where(inArray(treatmentBudget.organizationId, orgs))
  await db.delete(treatmentPlan).where(inArray(treatmentPlan.organizationId, orgs))
  // El periodontograma apunta a su atención (ADR 0054): va antes que ella.
  await db.delete(periodontalTooth).where(inArray(periodontalTooth.organizationId, orgs))
  await db.delete(periodontalChart).where(inArray(periodontalChart.organizationId, orgs))
  // Lo que contaron antes de sus citas apunta a la atención en que se vio: va antes que ella.
  await db.delete(appointmentVisitAnswer).where(inArray(appointmentVisitAnswer.organizationId, orgs))
  await db.delete(encounter).where(inArray(encounter.organizationId, orgs))
  // «Mi calendario» apunta a la persona: va antes que el equipo.
  await db.delete(calendarFeedUse).where(inArray(calendarFeedUse.organizationId, orgs))
  await db.delete(calendarFeed).where(inArray(calendarFeed.organizationId, orgs))
  // La atención referencia su cita (ADR 0002): las citas se borran después.
  await db.delete(appointment).where(inArray(appointment.organizationId, orgs))
  await db.delete(scheduleRoom).where(inArray(scheduleRoom.organizationId, orgs))
  await db.execute(sql`delete from promotion_service_price where organization_id in (${orgList})`)
  await db.execute(sql`delete from promotion where organization_id in (${orgList})`)
  await db.delete(serviceCatalog).where(inArray(serviceCatalog.organizationId, orgs))
  // Los servicios apuntan a su especialidad: la lista de la clínica va después.
  await db.execute(sql`delete from org_specialty where organization_id in (${orgList})`)
  // El snapshot del registro referencia `user`, `patient`, `contact` y `branch`
  // sin cascada: sin borrarlo primero, la baja del usuario semilla falla por FK.
  // Se borra por organización **y** por actor: una corrida de e2e deja registros
  // en su propia organización que también apuntan a los usuarios semilla.
  await db
    .delete(patientRegistration)
    .where(
      or(
        inArray(patientRegistration.organizationId, orgs),
        inArray(patientRegistration.actorUserId, users),
      ),
    )
  // Persona única: un paciente no existe sin su propia persona, así que sus
  // vínculos y la ficha se retiran en la misma transacción.
  await db.transaction(async (tx) => {
    await tx.delete(patientContact).where(inArray(patientContact.organizationId, orgs))
    await tx.delete(patient).where(inArray(patient.organizationId, orgs))
  })
  await db.delete(contact).where(inArray(contact.organizationId, orgs))
  await db.delete(pipelineStage).where(inArray(pipelineStage.organizationId, orgs))
  await db.delete(pipeline).where(inArray(pipeline.organizationId, orgs))
  await db.delete(channelConnection).where(inArray(channelConnection.organizationId, orgs))
  // Los mensajes de WhatsApp son de la organización, no de la conexión; sus versiones se van en cascada.
  await db.delete(clinicMessage).where(inArray(clinicMessage.organizationId, orgs))
  // El índice de búsqueda del agente apunta a la organización: se borra antes.
  await db.delete(agentSearchItem).where(inArray(agentSearchItem.organizationId, orgs))
  await db.delete(agentConfig).where(inArray(agentConfig.organizationId, orgs))
  await db.delete(orgCounter).where(inArray(orgCounter.organizationId, orgs))
  await db.delete(branch).where(inArray(branch.organizationId, orgs))
  await db.delete(orgProfile).where(inArray(orgProfile.organizationId, orgs))
  await db.delete(auditEvent).where(inArray(auditEvent.organizationId, orgs))
  await db.delete(professionalDrawnSignature).where(inArray(professionalDrawnSignature.organizationId, orgs))
  await db.delete(professionalProfile).where(inArray(professionalProfile.organizationId, orgs))
  await db.delete(member).where(inArray(member.organizationId, orgs))
  await db.delete(invitation).where(inArray(invitation.organizationId, orgs))
  // La hoja membretada (ADR 0182): sus versiones nombran a la clínica y a quien la subió.
  const previousLetterheads = await db
    .select({ key: clinicLetterhead.pdfKey })
    .from(clinicLetterhead)
    .where(inArray(clinicLetterhead.organizationId, orgs))
  await db.delete(clinicLetterhead).where(inArray(clinicLetterhead.organizationId, orgs))
  await db.delete(organization).where(inArray(organization.id, orgs))
  await db.execute(
    sql`delete from "verification" where "identifier" ilike ${`%@${SEED_EMAIL_DOMAIN}%`}`,
  )
  // Las clínicas demo de los avisos (`seedClinicNoticesDemo`) quedan entre
  // corridas, pero su contrato lo aceptó Ana: esa aceptación se va con ella y
  // la semilla la vuelve a poner junto con su membresía (que se va en cascada).
  await db.execute(
    sql`delete from processing_agreement_acceptance where accepted_by in (${sql.join(
      users.map((id) => sql`${id}`),
      sql`, `,
    )})`,
  )
  await db.delete(user).where(inArray(user.id, users))
  for (const document of previousDocuments) await storage.deleteAttachment(document.storageKey)
  for (const paper of previousPapers) await storage.deleteAttachment(paper.storageKey)
  for (const sheet of previousLetterheads) await storage.deleteAttachment(sheet.key).catch(() => undefined)
  for (const row of previousMessages) {
    if (!Array.isArray(row.attachments)) continue
    for (const attachment of row.attachments) {
      if (
        attachment &&
        typeof attachment === "object" &&
        "objectKey" in attachment &&
        typeof attachment.objectKey === "string"
      ) {
        await storage.deleteAttachment(attachment.objectKey)
      }
    }
  }
}

// La demo para presentar de la semilla (ADR 0096) se va primero: nombra a la administradora.
for (const row of await db
  .select({ id: saasDemo.id, organizationId: saasDemo.organizationId })
  .from(saasDemo)
  .where(like(saasDemo.slug, "seed-%"))) {
  const purged = await db.transaction(async (tx) => {
    const result = row.organizationId
      ? await purgeDemoOrganization(tx, row.id, row.organizationId)
      : { storageKeys: [] }
    await tx.delete(saasDemo).where(eq(saasDemo.id, row.id))
    return result
  })
  for (const key of purged.storageKeys) await storage.deleteAttachment(key).catch(() => undefined)
}
await wipeSeed()

// --- Identidad fija ---
await db.transaction(async (tx) => {
  await tx.insert(organization).values([
    { id: ORG_A, name: "Dental Smile", slug: "dental-smile", createdAt: new Date() },
    { id: ORG_B, name: "Clínica Norte", slug: "clinica-norte", createdAt: new Date() },
  ])
  await tx
    .update(saasSubscription)
    .set({ isDemo: true })
    .where(inArray(saasSubscription.organizationId, SEED_ORGS))
})
// Las cuentas semilla ya aceptaron los documentos vigentes; si no, entrar las
// llevaría a «Un paso antes de seguir» (lienzo «Términos con Google»).
const SEED_TERMS = { termsVersion: LEGAL.terms.version, termsAcceptedAt: new Date() }
await db.insert(user).values([
  {
    id: ANA_ID,
    name: "Dra. Ana Torres",
    firstName: "Ana",
    lastName: "Torres",
    email: seedEmail("ana"),
    emailVerified: true,
    ...SEED_TERMS,
  },
  {
    id: LUIS_ID,
    name: "Dr. Luis Prado",
    firstName: "Luis",
    lastName: "Prado",
    email: seedEmail("luis"),
    emailVerified: true,
    ...SEED_TERMS,
  },
  {
    id: CORA_ID,
    name: "Dra. Cora Vega",
    firstName: "Cora",
    lastName: "Vega",
    email: seedEmail("cora"),
    emailVerified: true,
    ...SEED_TERMS,
  },
  {
    id: ROJAS_ID,
    name: "Dra. Elena Rojas",
    firstName: "Elena",
    lastName: "Rojas",
    email: seedEmail("rojas"),
    emailVerified: true,
    ...SEED_TERMS,
  },
  {
    id: SALAS_ID,
    name: "Dr. Diego Salas",
    firstName: "Diego",
    lastName: "Salas",
    email: seedEmail("salas"),
    emailVerified: true,
    ...SEED_TERMS,
  },
  {
    id: CAJA_ID,
    name: "Paula Ríos",
    firstName: "Paula",
    lastName: "Ríos",
    email: seedEmail("caja"),
    emailVerified: true,
    ...SEED_TERMS,
  },
  {
    id: RECEPCION_ID,
    name: "Lucía Paredes",
    firstName: "Lucía",
    lastName: "Paredes",
    email: seedEmail("recepcion"),
    emailVerified: true,
    ...SEED_TERMS,
  },
])
const passwordHash = await hashPassword(PASSWORD)
await db.insert(account).values(
  SEED_USERS.map((userId) => ({
    id: randomUUID(),
    accountId: userId,
    providerId: "credential",
    userId,
    password: passwordHash,
  })),
)
await db.insert(member).values([
  { id: randomUUID(), organizationId: ORG_A, userId: ANA_ID, role: "owner", createdAt: new Date() },
  {
    id: randomUUID(),
    organizationId: ORG_A,
    userId: LUIS_ID,
    role: "clinician",
    createdAt: new Date(),
  },
  {
    id: randomUUID(),
    organizationId: ORG_A,
    userId: ROJAS_ID,
    role: "clinician",
    createdAt: new Date(),
  },
  {
    id: randomUUID(),
    organizationId: ORG_A,
    userId: SALAS_ID,
    role: "clinician",
    createdAt: new Date(),
  },
  {
    id: randomUUID(),
    organizationId: ORG_A,
    userId: CAJA_ID,
    role: "cashier",
    createdAt: new Date(),
  },
  {
    id: randomUUID(),
    organizationId: ORG_A,
    userId: RECEPCION_ID,
    role: "reception",
    createdAt: new Date(),
  },
  {
    id: randomUUID(),
    organizationId: ORG_B,
    userId: LUIS_ID,
    role: "clinician",
    createdAt: new Date(),
  },
  {
    id: randomUUID(),
    organizationId: ORG_B,
    userId: CORA_ID,
    role: "owner",
    createdAt: new Date(),
  },
])
// Cada clínica semilla aceptó el contrato de encargo por su dueña.
await db.insert(processingAgreementAcceptance).values([
  { organizationId: ORG_A, version: LEGAL.agreement.version, acceptedBy: ANA_ID },
  { organizationId: ORG_B, version: LEGAL.agreement.version, acceptedBy: CORA_ID },
])
// Colegiatura con la que firman (ADR 0003). Luis queda sin colegiatura en la
// clínica B para ejercitar el aviso «falta tu colegiatura» al cerrar.
// Título y colegio se escriben: el perfil no trae los de ningún país por defecto.
const PERU_PROFESSIONAL = { professionalTitle: "Cirujano dentista", registrationBody: "COP" }
await setProfessionalProfile(db, ORG_A, ANA_ID, ANA_ID, {
  ...PERU_PROFESSIONAL,
  signatureName: "Ana Torres",
  registrationNumber: "12345",
  specialtyRegistration: "RNE 1024",
})
await setProfessionalProfile(db, ORG_A, ANA_ID, LUIS_ID, {
  ...PERU_PROFESSIONAL,
  registrationNumber: "23456",
})
await setProfessionalProfile(db, ORG_A, ANA_ID, SALAS_ID, {
  ...PERU_PROFESSIONAL,
  signatureName: "Diego Salas",
  registrationNumber: "56789",
})
await setProfessionalProfile(db, ORG_A, ANA_ID, ROJAS_ID, {
  ...PERU_PROFESSIONAL,
  signatureName: "Elena Rojas",
  registrationNumber: "45678",
  specialtyRegistration: "RNE 2048",
})
await setProfessionalProfile(db, ORG_B, CORA_ID, CORA_ID, {
  ...PERU_PROFESSIONAL,
  registrationNumber: "34567",
})
// La firma que se ve en sus papeles (ADR 0131). Salas queda sin ella: la línea para firmar a mano.
await seedDemoSignature(db, ORG_A, ANA_ID, "Ana Torres")
await seedDemoSignature(db, ORG_A, LUIS_ID, "Luis Prado")
await seedDemoSignature(db, ORG_A, ROJAS_ID, "Elena Rojas")
await seedDemoSignature(db, ORG_B, CORA_ID, "Cora Vega")
await db.insert(orgProfile).values([
  {
    organizationId: ORG_A,
    legalName: "Dental Smile S.A.C.",
    // El nombre que ven los pacientes en todo (decisión 19); la razón social, solo en el comprobante.
    tradeName: "Dental Smile",
    fiscalDocType: "RUC",
    fiscalDocNumber: "20601234567",
    // Explicito: país, moneda, idioma y zona son el contrato de la agenda y del
    // formato de los teléfonos (IANA canónico y ISO-3166-1).
    countryCode: "PE",
    currency: "PEN",
    locale: "es-PE",
    timezone: "America/Lima",
    // La lista de diagnósticos que recomienda Perú (decisión 26).
    diagnosisSystem: "ICD-10",
    // El que da el agente ante una urgencia (ADR 0050); la clínica B no tiene y ve el aviso.
    emergencyPhone: "+5115550123",
    // El color de su marca (ADR 0162): la app, lo del paciente, el chat y la línea del papel
    // salen en su azul. Clínica Norte queda con el de fábrica, para ver los dos casos.
    brandColor: "#1d5fa8",
  },
  {
    organizationId: ORG_B,
    legalName: "Clínica Norte S.A.C.",
    tradeName: "Clínica Norte",
    fiscalDocType: "RUC",
    fiscalDocNumber: "20550987654",
    countryCode: "PE",
    currency: "PEN",
    locale: "es-PE",
    timezone: "America/Lima",
    // La lista de diagnósticos que recomienda Perú (decisión 26).
    diagnosisSystem: "ICD-10",
  },
])
await db.transaction(async (tx) => {
  await ensureDefaultPaymentMethods(tx, ORG_A, ANA_ID, "PE")
  await ensureDefaultPaymentMethods(tx, ORG_B, CORA_ID, "PE")
})
const [miraflores] = await db
  .insert(branch)
  .values([
    // Miraflores hereda la zona de la organización (`timezone` en null). La dirección
    // tiene la forma de la del paciente (issue 36): distrito, provincia y región ISO 3166-2.
    {
      organizationId: ORG_A,
      name: "Sede Miraflores",
      addressLine1: "Av. José Larco 345",
      city: "Miraflores",
      district: "Lima",
      region: "PE-LMA",
      country: "PE",
    },
    // Surco ejercita el camino contrario: teléfono y zona propios. Queda sin unidades dentales
    // ni horarios: es la sede limpia para probar la configuración desde cero.
    {
      organizationId: ORG_A,
      name: "Sede Surco",
      city: "Santiago de Surco",
      district: "Lima",
      region: "PE-LMA",
      country: "PE",
      phone: "+51987655001",
      timezone: "America/Lima",
    },
    // San Isidro es la segunda sede con historia: dos años de citas en Reportes, con el Dr. Salas.
    {
      organizationId: ORG_A,
      name: "Sede San Isidro",
      addressLine1: "Av. Javier Prado Este 2465",
      city: "San Isidro",
      district: "Lima",
      region: "PE-LMA",
      country: "PE",
    },
  ])
  .returning({ id: branch.id })
if (!miraflores) throw new Error("No se pudo crear la Sede Miraflores")
await db.insert(branch).values([{ organizationId: ORG_B, name: "Sede Lima", country: "PE" }])
// Su hoja membretada (ADR 0182): la demo muestra la tarjeta con una hoja puesta y sus papeles sobre ella.
await seedDemoLetterhead(db, storage, {
  orgId: ORG_B,
  userId: CORA_ID,
  name: "Clínica Norte",
  web: "www.clinicanorte.example",
  color: "#0f766e",
})

// --- CRM con servicios ---
const pipeA = await ensureDefaultPipeline(db, ORG_A)
const pipeB = await ensureDefaultPipeline(db, ORG_B)

const connA = await createConnection(
  db,
  ORG_A,
  secretsKey,
  {
    channel: "whatsapp",
    provider: "whatsapp_cloud_api",
    displayName: "WhatsApp Dental Smile",
    config: {
      phoneNumberId: "seed",
      wabaId: "seed-waba",
      displayPhoneNumber: "+51999888777",
      accessToken: "seed-dev",
      appSecret: "seed-dev",
    },
  },
  { fetch, validateExternal: false },
)
// La salud del número, como la entregaría WhatsApp: dato de la semilla, nadie la leyó de Meta.
await db
  .update(channelConnection)
  .set({
    webhookVerifiedAt: new Date(Date.now() - 7 * 24 * 3_600_000),
    health: {
      quality: "alta",
      dailyLimit: 2000,
      unlimited: false,
      number: "+51 999 888 777",
      name: "Clínica Dental Smile",
      checkedAt: new Date().toISOString(),
    },
    // Conectada con su propia app de Meta (ADR 0092): número registrado y app suscrita. Dato de la semilla.
    ownApp: {
      registeredAt: new Date(Date.now() - 7 * 24 * 3_600_000).toISOString(),
      subscribedAt: new Date(Date.now() - 7 * 24 * 3_600_000).toISOString(),
      problems: {},
      tokenExpiresAt: null,
      keysCheckedAt: new Date(Date.now() - 7 * 24 * 3_600_000).toISOString(),
    },
  })
  .where(eq(channelConnection.id, connA.id))
// Sus mensajes: los diez con los que viene, en estados variados, y uno propio.
await seedChannelTemplates(db, { orgId: ORG_A, connectionId: connA.id })
const connB = await createConnection(
  db,
  ORG_B,
  secretsKey,
  {
    channel: "whatsapp",
    provider: "whatsapp_cloud_api",
    displayName: "WhatsApp Norte",
    config: {
      phoneNumberId: "seed",
      wabaId: "seed-waba",
      displayPhoneNumber: "+51999888776",
      accessToken: "seed-dev",
      appSecret: "seed-dev",
    },
  },
  { fetch, validateExternal: false },
)
// La clínica Norte se trabó en Meta: su número ya tenía un PIN y falta escribirlo (ADR 0092). Dato de la semilla.
await db
  .update(channelConnection)
  .set({
    webhookVerifiedAt: new Date(Date.now() - 2 * 24 * 3_600_000),
    ownApp: {
      registeredAt: null,
      subscribedAt: new Date(Date.now() - 2 * 24 * 3_600_000).toISOString(),
      problems: {
        registrar:
          "Este número ya tiene un PIN de verificación en dos pasos. Escríbelo para registrarlo; si no lo recuerdas, cámbialo en WhatsApp Manager › tu número › «Verificación en dos pasos».",
      },
      pinNeeded: true,
      tokenExpiresAt: null,
      keysCheckedAt: new Date(Date.now() - 2 * 24 * 3_600_000).toISOString(),
    },
  })
  .where(eq(channelConnection.id, connB.id))

// --- Contactos A (reparto por etapa según posición) ---
const CONTACTS_A = [
  { name: "Rosa Quispe", phone: SHARED_PHONE },
  { name: "Jorge Mamani", phone: "+51987654302" },
  { name: "Elena Huamán", phone: "+51987654303" },
  { name: "Carlos Paredes", phone: "+51987654304" },
  { name: "Lucía Fernández", phone: "+51987654305" },
  { name: "Miguel Torres", phone: "+51987654306" },
  { name: "Carmen Rojas", phone: "+51987654307" },
  { name: "Diego Salazar", phone: "+51987654308" },
  { name: "Patricia León", phone: "+51987654309" },
  { name: "Andrés Vega", phone: "+51987654310" },
]
const contactIdByName = new Map<string, string>()
/**
 * El tablero de ventas de la demostración (ADR 0028): cada oportunidad es un
 * interés concreto y está donde la dejó lo que pasó de verdad. Un «hola» no
 * crea ninguna: las demás personas no tienen oportunidad.
 */
const stageOf = (moment: (typeof pipeA.stages)[number]["moment"]) =>
  pipeA.stages.find((stage) => stage.moment === moment)!
const SEED_SALES: Record<string, (contactId: string) => Promise<void>> = {
  // Lo pidió por WhatsApp: lo registró el agente y queda en Recepción.
  "Rosa Quispe": async (contactId) => {
    await createOpportunity(
      db,
      ORG_A,
      {
        contactId,
        title: "Blanqueamiento",
        interestText: "Preguntó cuánto cuesta el blanqueamiento",
      },
      { userId: null, origin: "agente" },
    )
  },
  // Interesado, con su tarea: «Llamar · vence mañana».
  "Jorge Mamani": async (contactId) => {
    const opp = await createOpportunity(
      db,
      ORG_A,
      { contactId, title: "Implante", interestText: "Implante en la pieza 36" },
      { userId: ANA_ID },
    )
    await setOpportunityTask(
      db,
      ORG_A,
      opp.id,
      {
        title: "Llamar a Jorge por su implante",
        dueAt: new Date(Date.now() + 24 * 3600_000).toISOString(),
      },
      { userId: ANA_ID, createdBy: "user" },
    )
  },
  // Pasó sola: agendó su evaluación.
  "Elena Huamán": async (contactId) => {
    const opp = await createOpportunity(
      db,
      ORG_A,
      { contactId, title: "Ortodoncia", interestText: "Evaluación de ortodoncia" },
      { userId: null, origin: "agente" },
    )
    await moveOpportunity(db, ORG_A, opp.id, stageOf("evaluacion_agendada").id, {
      userId: null,
      origin: "automatico",
      cause: "cita_agendada",
      causeAt: new Date(Date.now() + 2 * 24 * 3600_000),
    })
  },
  // Interesado, con quien la lleva. No se mueve a «Presupuesto enviado» a mano: ahí llegan
  // solas las de los presupuestos que la demo sí entrega (QA del 8 nov: una oportunidad en
  // «Presupuesto enviado» cuyo cajón decía «Sin presupuesto»).
  "Carlos Paredes": async (contactId) => {
    await createOpportunity(
      db,
      ORG_A,
      { contactId, title: "Endodoncia", assignedUserId: ANA_ID },
      { userId: ANA_ID },
    )
  },
  // Ganada: aceptó el presupuesto.
  "Lucía Fernández": async (contactId) => {
    const opp = await createOpportunity(
      db,
      ORG_A,
      { contactId, title: "Limpieza" },
      { userId: ANA_ID },
    )
    await closeOpportunity(
      db,
      ORG_A,
      opp.id,
      { outcome: "won", reason: "acepto_presupuesto" },
      { userId: null, origin: "automatico" },
    )
  },
  // Perdida: «Precio».
  "Miguel Torres": async (contactId) => {
    const opp = await createOpportunity(
      db,
      ORG_A,
      { contactId, title: "Carillas" },
      { userId: ANA_ID },
    )
    await closeOpportunity(
      db,
      ORG_A,
      opp.id,
      { outcome: "lost", reason: "precio" },
      { userId: ANA_ID },
    )
  },
}
for (let i = 0; i < CONTACTS_A.length; i++) {
  const c = CONTACTS_A[i]!
  const created = await createContact(
    db,
    ORG_A,
    { displayName: c.name, phone: c.phone },
    { userId: ANA_ID },
  )
  // Las notas de la persona son `crm_note`, con autor (fase 4, «un dato, un lugar»).
  if (c.name === "Jorge Mamani") {
    await createContactNote(
      db,
      ORG_A,
      created.id,
      { body: `Teléfono familiar compartido: ${SHARED_PHONE} (titular: Rosa Quispe)` },
      { userId: ANA_ID },
    )
  }
  if (c.name === "Rosa Quispe") {
    await updateContact(db, ORG_A, created.id, { preferredChannel: "whatsapp" }, { userId: ANA_ID })
  }
  await SEED_SALES[c.name]?.(created.id)
  await db.insert(contactIdentity).values({
    organizationId: ORG_A,
    contactId: created.id,
    channel: "whatsapp",
    externalUserId: `wa:${c.phone.replace(/\D/g, "")}`,
    displayName: c.name,
    isPrimary: true,
  })
  contactIdByName.set(c.name, created.id)
}

// --- Conversaciones A ---
const convRosa = await seedConversation({
  orgId: ORG_A,
  contactId: contactIdByName.get("Rosa Quispe")!,
  connectionId: connA.id,
  thread: "seed-thread-1",
  unreadCount: 3,
  lastInboundAt: hoursAgo(1),
  lastMessageAt: hoursAgo(1),
})
await seedMessage({
  orgId: ORG_A,
  conversationId: convRosa.id,
  direction: "in",
  senderKind: "contact",
  body: "Hola, ¿tienen cita para mañana por dolor de muela?",
  externalId: "seed-msg-1",
  status: "received",
  createdAt: hoursAgo(3),
})
await seedMessage({
  orgId: ORG_A,
  conversationId: convRosa.id,
  direction: "in",
  senderKind: "contact",
  body: "Es un dolor fuerte en la muela de abajo, del lado derecho",
  externalId: "seed-msg-2",
  status: "received",
  createdAt: hoursAgo(2),
})
await seedMessage({
  orgId: ORG_A,
  conversationId: convRosa.id,
  direction: "in",
  senderKind: "contact",
  body: "¿Atienden por la tarde? Trabajo hasta las 5",
  externalId: "seed-msg-3",
  status: "received",
  createdAt: hoursAgo(1),
})
// Adjuntos demo con bytes reales: la imagen se ve inline y la nota de voz con
// su transcripción debajo (así se prueba el render sin TRANSCRIBE_*).
// La radiografía que manda Rosa por el chat es real (`demo-imaging.ts`); sin ella va la de siempre.
const rosaXray = await demoImage(DEMO_IMAGES.periapicalInferior)
const rosaImageRef = await storage.putAttachment({
  orgId: ORG_A,
  conversationId: convRosa.id,
  bytes: rosaXray ?? DEMO_XRAY_PNG,
  contentType: rosaXray ? "image/jpeg" : "image/png",
  ext: rosaXray ? "jpg" : "png",
})
await seedMessage({
  orgId: ORG_A,
  conversationId: convRosa.id,
  direction: "in",
  senderKind: "contact",
  body: "Esta es la muela que me duele",
  contentType: "image",
  attachments: [
    {
      objectKey: rosaImageRef.objectKey,
      mimeType: rosaImageRef.mimeType,
      filename: rosaXray ? "radiografia.jpg" : "radiografia-demo.png",
      size: rosaImageRef.size,
    },
  ],
  externalId: "seed-msg-4",
  status: "received",
  createdAt: hoursAgo(1),
})
const rosaVoiceRef = await storage.putAttachment({
  orgId: ORG_A,
  conversationId: convRosa.id,
  bytes: DEMO_VOICE_WAV,
  contentType: "audio/wav",
  ext: "wav",
})
await seedMessage({
  orgId: ORG_A,
  conversationId: convRosa.id,
  direction: "in",
  senderKind: "contact",
  body: "Hola, quiero una cita para mañana",
  contentType: "audio",
  attachments: [
    {
      objectKey: rosaVoiceRef.objectKey,
      mimeType: rosaVoiceRef.mimeType,
      filename: "nota-de-voz-demo.wav",
      size: rosaVoiceRef.size,
    },
  ],
  externalId: "seed-msg-5",
  status: "received",
  createdAt: hoursAgo(1),
})
// Fase 7 de la Bandeja: lo que antes se perdía se ve. Sofi le propuso un horario
// y Rosa reaccionó con 👍 (no confirma nada), reenvió una promoción ajena y mandó
// su ubicación.
await seedMessage({
  orgId: ORG_A,
  conversationId: convRosa.id,
  direction: "out",
  senderKind: "agent",
  body: "¿Te acomoda mañana a las 17:30 con la Dra. Ana Torres?",
  externalId: "seed-msg-rosa-propuesta",
  status: "read",
  createdAt: new Date(hoursAgo(1).getTime() + 60_000),
  contactReaction: "👍",
})
await seedMessage({
  orgId: ORG_A,
  conversationId: convRosa.id,
  direction: "in",
  senderKind: "contact",
  body: "Promo 2x1 en blanqueamiento hasta el viernes",
  externalId: "seed-msg-rosa-reenvio",
  status: "received",
  createdAt: new Date(hoursAgo(1).getTime() + 120_000),
  forwarded: true,
})
await seedMessage({
  orgId: ORG_A,
  conversationId: convRosa.id,
  direction: "in",
  senderKind: "contact",
  body: "Ubicación: Av. Larco 345, Miraflores",
  contentType: "location",
  externalId: "seed-msg-rosa-ubicacion",
  status: "received",
  createdAt: new Date(hoursAgo(1).getTime() + 180_000),
  location: { latitude: -12.1219, longitude: -77.0297, address: "Av. Larco 345, Miraflores" },
})

const convJorge = await seedConversation({
  orgId: ORG_A,
  contactId: contactIdByName.get("Jorge Mamani")!,
  connectionId: connA.id,
  thread: "seed-thread-2",
  assignedUserId: LUIS_ID,
  lastInboundAt: hoursAgo(5),
  lastOutboundAt: hoursAgo(4),
  lastMessageAt: hoursAgo(4),
})
await seedMessage({
  orgId: ORG_A,
  conversationId: convJorge.id,
  direction: "in",
  senderKind: "contact",
  body: "Buenas tardes, quiero cotizar una endodoncia",
  externalId: "seed-msg-4",
  status: "read",
  createdAt: hoursAgo(5),
})
await seedMessage({
  orgId: ORG_A,
  conversationId: convJorge.id,
  direction: "out",
  senderKind: "user",
  senderUserId: LUIS_ID,
  body: "Hola Jorge, claro que sí. ¿Podrías venir mañana para una evaluación? El precio depende del caso.",
  externalId: "seed-msg-5",
  status: "read",
  createdAt: hoursAgo(4),
})

const elenaClosedAt = daysAgo(2)
const convElena = await seedConversation({
  orgId: ORG_A,
  contactId: contactIdByName.get("Elena Huamán")!,
  connectionId: connA.id,
  thread: "seed-thread-3",
  // El agente confirmó y Elena se despidió: cerrada como resuelta.
  closed: { reason: "resuelta", at: new Date(elenaClosedAt.getTime() + 900_000), byUserId: null },
  lastInboundAt: elenaClosedAt,
  lastOutboundAt: new Date(elenaClosedAt.getTime() + 600_000),
  lastMessageAt: new Date(elenaClosedAt.getTime() + 600_000),
})
await seedMessage({
  orgId: ORG_A,
  conversationId: convElena.id,
  direction: "in",
  senderKind: "contact",
  body: "Hola, quiero confirmar mi cita de limpieza de mañana",
  externalId: "seed-msg-6",
  status: "read",
  createdAt: elenaClosedAt,
})
await seedMessage({
  orgId: ORG_A,
  conversationId: convElena.id,
  direction: "out",
  senderKind: "agent",
  body: "Hola Elena, tu cita de limpieza quedó confirmada para mañana a las 10:00 am.",
  externalId: "seed-msg-7",
  status: "read",
  createdAt: new Date(elenaClosedAt.getTime() + 600_000),
})

const convCarlos = await seedConversation({
  orgId: ORG_A,
  contactId: contactIdByName.get("Carlos Paredes")!,
  connectionId: connA.id,
  thread: "seed-thread-4",
  // Derivar no apaga al agente (ADR 0050): el precio es un tema del equipo y él sigue con lo demás.
  unreadCount: 1,
  lastInboundAt: hoursAgo(3),
  lastMessageAt: hoursAgo(3),
})
await seedMessage({
  orgId: ORG_A,
  conversationId: convCarlos.id,
  direction: "in",
  senderKind: "contact",
  body: "¿Cuánto cuesta una extracción de muela del juicio?",
  externalId: "seed-msg-8",
  status: "received",
  createdAt: hoursAgo(6),
})

// Ninguna conversación queda abierta (ADR 0024): una que espera al paciente
// con el agente a cargo y una cerrada por cada motivo, para ver la Bandeja.
const convLucia = await seedConversation({
  orgId: ORG_A,
  contactId: contactIdByName.get("Lucía Fernández")!,
  connectionId: connA.id,
  thread: "seed-thread-5",
  lastInboundAt: hoursAgo(3),
  lastOutboundAt: hoursAgo(2),
  lastMessageAt: hoursAgo(2),
})
await seedMessage({
  orgId: ORG_A,
  conversationId: convLucia.id,
  direction: "in",
  senderKind: "contact",
  body: "¿Atienden ortodoncia los sábados?",
  externalId: "seed-msg-9",
  status: "read",
  createdAt: hoursAgo(3),
})
await seedMessage({
  orgId: ORG_A,
  conversationId: convLucia.id,
  direction: "out",
  senderKind: "agent",
  body: "Sí, Lucía: los sábados atendemos de 9:00 a 13:00. ¿Quieres que te busque un horario para una evaluación?",
  externalId: "seed-msg-10",
  status: "delivered",
  createdAt: hoursAgo(2),
})
const CLOSED_SEED: Array<{
  name: string
  thread: string
  reason: "sin_respuesta" | "equipo" | "manual"
  by: string | null
  said: string
  answer: string
}> = [
  {
    name: "Miguel Torres",
    thread: "seed-thread-6",
    reason: "sin_respuesta",
    by: null,
    said: "¿Cuánto cuesta un blanqueamiento?",
    answer: "Miguel, cuando quieras retomar, escríbenos por aquí: estamos atentos para ayudarte.",
  },
  {
    name: "Carmen Rojas",
    thread: "seed-thread-7",
    reason: "equipo",
    by: LUIS_ID,
    said: "Quiero hablar con alguien por mi factura",
    answer: "Carmen, cuando quieras retomar, escríbenos por aquí: estamos atentos para ayudarte.",
  },
  {
    name: "Diego Salazar",
    thread: "seed-thread-8",
    reason: "manual",
    by: ANA_ID,
    said: "Número equivocado, disculpen",
    answer: "No te preocupes, Diego. ¡Que tengas buen día!",
  },
]
for (const [index, item] of CLOSED_SEED.entries()) {
  const at = daysAgo(index + 1)
  const conv = await seedConversation({
    orgId: ORG_A,
    contactId: contactIdByName.get(item.name)!,
    connectionId: connA.id,
    thread: item.thread,
    lastInboundAt: at,
    lastOutboundAt: new Date(at.getTime() + 600_000),
    lastMessageAt: new Date(at.getTime() + 600_000),
    closed: { reason: item.reason, at: new Date(at.getTime() + 900_000), byUserId: item.by },
  })
  await seedMessage({
    orgId: ORG_A,
    conversationId: conv.id,
    direction: "in",
    senderKind: "contact",
    body: item.said,
    externalId: `seed-msg-closed-${index}-in`,
    status: "read",
    createdAt: at,
  })
  await seedMessage({
    orgId: ORG_A,
    conversationId: conv.id,
    direction: "out",
    senderKind: item.by ? "user" : "agent",
    senderUserId: item.by,
    body: item.answer,
    externalId: `seed-msg-closed-${index}-out`,
    status: "read",
    createdAt: new Date(at.getTime() + 600_000),
  })
}

// --- Spam y bloqueados (issue 77, ADR 0054): una persona por cada forma de
// llegar a Spam (el mismo texto muchas veces, una venta a la clínica y una
// estafa) y una bloqueada por recepción. Ninguna es paciente; no se envía nada.
const SEED_SCREENED = [
  {
    name: "+1 202 555 0142",
    phone: "+12025550142",
    reason: "repeticion",
    texts: Array.from(
      { length: 6 },
      () => "GANA S/ 500 DIARIOS desde casa 💸 Escribe YA 👉 bit.ly/gana-ya",
    ),
  },
  {
    name: "MarketDent",
    phone: "+51944100200",
    reason: "venta",
    texts: [
      "Hola, somos MarketDent 👋 Hacemos páginas web y campañas para clínicas dentales. ¿Con quién puedo hablar para enviarle nuestra propuesta?",
    ],
  },
  {
    name: "+51 913 004 221",
    phone: "+51913004221",
    reason: "estafa",
    texts: [
      "Su paquete está retenido en aduanas. Pague S/ 8,90 aquí para liberarlo: correos-pe.info/pago",
    ],
  },
  {
    name: "Kevin Ramos",
    phone: "+51951220418",
    reason: "amenazas",
    texts: [
      "¿Por qué me cobraron la consulta si no me atendieron?",
      "Esto no se queda así. Voy a ir a la clínica y van a ver.",
    ],
  },
] as const
for (const [index, item] of SEED_SCREENED.entries()) {
  const person = await createContact(
    db,
    ORG_A,
    { displayName: item.name, phone: item.phone },
    { userId: ANA_ID },
  )
  await db.insert(contactIdentity).values({
    organizationId: ORG_A,
    contactId: person.id,
    channel: "whatsapp",
    externalUserId: `wa:${item.phone.replace(/\D/g, "")}`,
    displayName: item.name,
    isPrimary: true,
  })
  const last = hoursAgo(5 + index * 7)
  const conv = await seedConversation({
    orgId: ORG_A,
    contactId: person.id,
    connectionId: connA.id,
    thread: `seed-thread-screened-${index}`,
    unreadCount: 0,
    lastInboundAt: last,
    lastMessageAt: last,
  })
  let firstMessageId = ""
  for (const [n, text] of item.texts.entries()) {
    const msg = await seedMessage({
      orgId: ORG_A,
      conversationId: conv.id,
      direction: "in",
      senderKind: "contact",
      body: text,
      externalId: `seed-msg-screened-${index}-${n}`,
      status: "received",
      createdAt: new Date(last.getTime() - (item.texts.length - 1 - n) * 6 * 60_000),
    })
    firstMessageId ||= msg.id
  }
  if (item.reason === "amenazas") {
    await blockContact(db, ORG_A, {
      contactId: person.id,
      userId: ANA_ID,
      reason: "amenazas",
      note: "Amenazó a recepción después de que le cobramos la consulta.",
    })
  } else {
    await markSpam(db, ORG_A, {
      contactId: person.id,
      reason: item.reason,
      userId: null,
      messageId: firstMessageId,
    })
  }
}

// --- Tareas A ---
await createTask(db, ORG_A, {
  title: "Llamar a Rosa para confirmar cita",
  contactId: contactIdByName.get("Rosa Quispe")!,
  assigneeUserId: LUIS_ID,
  dueAt: tomorrowIso(),
  createdBy: "user",
})
const budget = await createTask(db, ORG_A, {
  title: "Enviar presupuesto de endodoncia",
  createdBy: "user",
})
await completeTask(db, ORG_A, budget.id)
await createTask(db, ORG_A, {
  title: "Revisar stock de anestesia",
  assigneeUserId: ANA_ID,
  createdBy: "user",
})
// Una tarea sin responsable de Recepción («Mías y de mi área») y una que se
// cerró sola porque su motivo desapareció (ADR 0028).
await createTask(db, ORG_A, {
  title: "Llamar a Elena para ofrecerle otra fecha",
  contactId: contactIdByName.get("Elena Huamán")!,
  area: "recepcion",
  dueAt: tomorrowIso(),
  createdBy: "admin",
  reason: "Canceló su cita y no tiene otra.",
  idempotencyKey: "seed:tarea-recepcion",
})
const settledDemo = await createTask(db, ORG_A, {
  title: "Llamar a Rosa Quispe para recordarle su cita",
  contactId: contactIdByName.get("Rosa Quispe")!,
  area: "recepcion",
  createdBy: "admin",
  reason: "Su cita es mañana y no la confirmó.",
  idempotencyKey: "seed:tarea-se-cerro-sola",
})
await settleTask(db, ORG_A, settledDemo.id, "Rosa Quispe confirmó su cita")

// --- Agente A (B sin fila: ejercita el default deshabilitado) ---
await upsertAgentConfig(db, ORG_A, {
  enabled: true,
  handoffKeywords: ["humano", "asesor", "recepcion"],
  maxTurns: 10,
  // La voz de la clínica y una indicación por función: lo que se ve en Agente › Sofi.
  personaName: "Sofi",
  treatment: "tu",
  tone: "cercano",
  about:
    "Clínica dental familiar con dos sedes. Atendemos sin apuro y explicamos cada tratamiento antes de empezar.",
  functionNotes: {
    agendar: "Ofrece primero los horarios de la mañana; las tardes se llenan rápido.",
  },
})

// --- Derivaciones del agente: cola con plazo visible y caso ya tomado ---
const carlosTopic = await createHandoff(db, ORG_A, null, {
  conversationId: convCarlos.id,
  reason: "Pregunta por precio de extracción y pide hablar con una persona",
  summary:
    "Carlos consultó el costo de una extracción de muela del juicio; Sofi no da precios inventados y derivó con prioridad alta.",
  priority: "alta",
  createdBy: "agent",
  kind: "precio",
})
// El agente no se calla (ADR 0050): responde lo que sabe y anota cuando vuelve a preguntar por el tema.
await seedMessage({
  orgId: ORG_A,
  conversationId: convCarlos.id,
  direction: "out",
  senderKind: "agent",
  body: "Eso lo ve el equipo de Dental Smile: te escriben hoy antes de las 19:00.",
  externalId: "seed-msg-8a",
  status: "read",
  createdAt: new Date(hoursAgo(6).getTime() + 60_000),
})
await seedMessage({
  orgId: ORG_A,
  conversationId: convCarlos.id,
  direction: "in",
  senderKind: "contact",
  body: "¿Atienden los sábados?",
  externalId: "seed-msg-8b",
  status: "received",
  createdAt: hoursAgo(5),
})
await seedMessage({
  orgId: ORG_A,
  conversationId: convCarlos.id,
  direction: "out",
  senderKind: "agent",
  body: "Sí, los sábados atendemos de 9:00 a 13:00.",
  externalId: "seed-msg-8c",
  status: "read",
  createdAt: new Date(hoursAgo(5).getTime() + 60_000),
})
const carlosAgain = await seedMessage({
  orgId: ORG_A,
  conversationId: convCarlos.id,
  direction: "in",
  senderKind: "contact",
  body: "¿Y lo del precio de la extracción?",
  externalId: "seed-msg-8d",
  status: "received",
  createdAt: hoursAgo(3),
})
await recordTopicAskedAgain(db, ORG_A, { handoffId: carlosTopic.id, messageId: carlosAgain.id })
// Varios temas en un hilo: la caja no elige sola y un «Si» a Sofi no entra a ninguno (ADR 0122).
const carlosSecond = await seedMessage({
  orgId: ORG_A,
  conversationId: convCarlos.id,
  direction: "in",
  senderKind: "contact",
  body: "También quiero saber si hacen alineadores invisibles",
  externalId: "seed-msg-8e",
  status: "received",
  createdAt: hoursAgo(2),
})
await createHandoff(db, ORG_A, null, {
  conversationId: convCarlos.id,
  reason: "Pregunta si hacen alineadores invisibles",
  summary: "Carlos pregunta por alineadores invisibles; no hay información confirmada.",
  priority: "media",
  createdBy: "agent",
  sourceMessageId: carlosSecond.id,
})
await seedMessage({
  orgId: ORG_A,
  conversationId: convCarlos.id,
  direction: "out",
  senderKind: "agent",
  body: "Carlos, no tengo información confirmada sobre alineadores. El equipo te responde por aquí.",
  externalId: "seed-msg-8f",
  status: "read",
  createdAt: new Date(hoursAgo(2).getTime() + 60_000),
})
const carlosYes = await seedMessage({
  orgId: ORG_A,
  conversationId: convCarlos.id,
  direction: "in",
  senderKind: "contact",
  body: "Ok, gracias",
  externalId: "seed-msg-8g",
  status: "received",
  createdAt: new Date(hoursAgo(2).getTime() + 120_000),
})
await recordTopicAskedAgain(db, ORG_A, { handoffId: carlosTopic.id, messageId: carlosYes.id })
await createHandoff(db, ORG_A, null, {
  conversationId: convJorge.id,
  reason: "Jorge se mostró molesto por la espera",
  summary: "Jorge reportó demora en la atención anterior; se derivó a recepción para seguimiento.",
  priority: "media",
  assigneeUserId: LUIS_ID,
  createdBy: "agent",
})

// R3 del pulido de la Bandeja: un pago le llega a caja (Paula), que lo responde desde Inicio.
const convAndres = await seedConversation({
  orgId: ORG_A,
  contactId: contactIdByName.get("Andrés Vega")!,
  connectionId: connA.id,
  thread: "seed-thread-andres",
  unreadCount: 1,
  lastInboundAt: hoursAgo(1),
  lastOutboundAt: new Date(hoursAgo(1).getTime() + 120_000),
  lastMessageAt: new Date(hoursAgo(1).getTime() + 120_000),
})
const andresAsked = await seedMessage({
  orgId: ORG_A,
  conversationId: convAndres.id,
  direction: "in",
  senderKind: "contact",
  body: "Ya les transferí S/ 180 por la limpieza, ¿les llegó?",
  externalId: "seed-msg-andres-1",
  status: "received",
  createdAt: hoursAgo(1),
})
await createHandoff(db, ORG_A, null, {
  conversationId: convAndres.id,
  reason: "Pregunta si llegó su transferencia",
  summary: "Escribió: «Ya les transferí S/ 180 por la limpieza, ¿les llegó?»",
  priority: "media",
  createdBy: "agent",
  kind: "pago",
  sourceMessageId: andresAsked.id,
})
await seedMessage({
  orgId: ORG_A,
  conversationId: convAndres.id,
  direction: "out",
  senderKind: "agent",
  body: "Eso lo revisa caja de Dental Smile: te confirman hoy.",
  externalId: "seed-msg-andres-2",
  status: "read",
  createdAt: new Date(hoursAgo(1).getTime() + 60_000),
})
// El canal no confirmó si salió el aviso siguiente: no se reenvía solo y
// recepción lo resuelve con «Salió» o «No salió» (auditoría de estados del 11 nov).
await seedMessage({
  orgId: ORG_A,
  conversationId: convAndres.id,
  direction: "out",
  senderKind: "agent",
  body: "Apenas caja lo confirme, te escribo por aquí.",
  externalId: "seed-msg-andres-3",
  status: "unknown",
  createdAt: new Date(hoursAgo(1).getTime() + 120_000),
})

// R1: Ana respondió a Patricia pasadas las 24 horas. La respuesta queda «Por
// entregar» y salió «Ver respuesta»; el tema ya está resuelto (decisión 4).
const convPatricia = await seedConversation({
  orgId: ORG_A,
  contactId: contactIdByName.get("Patricia León")!,
  connectionId: connA.id,
  thread: "seed-thread-patricia",
  lastInboundAt: hoursAgo(30),
  lastOutboundAt: new Date(hoursAgo(2).getTime() + 60_000),
  lastMessageAt: new Date(hoursAgo(2).getTime() + 60_000),
})
const patriciaAsked = await seedMessage({
  orgId: ORG_A,
  conversationId: convPatricia.id,
  direction: "in",
  senderKind: "contact",
  body: "¿La limpieza incluye la aplicación de flúor?",
  externalId: "seed-msg-patricia-1",
  status: "read",
  createdAt: hoursAgo(30),
})
const patriciaTopic = await createHandoff(db, ORG_A, null, {
  conversationId: convPatricia.id,
  reason: "Pregunta si la limpieza incluye flúor",
  summary: "Escribió: «¿La limpieza incluye la aplicación de flúor?»",
  priority: "baja",
  createdBy: "agent",
  sourceMessageId: patriciaAsked.id,
})
await seedMessage({
  orgId: ORG_A,
  conversationId: convPatricia.id,
  direction: "out",
  senderKind: "agent",
  body: "Eso te lo confirma el equipo de Dental Smile.",
  externalId: "seed-msg-patricia-2",
  status: "read",
  createdAt: new Date(hoursAgo(30).getTime() + 60_000),
})
await claimHandoff(db, ORG_A, ANA_ID, patriciaTopic.id)
await seedMessage({
  orgId: ORG_A,
  conversationId: convPatricia.id,
  direction: "out",
  senderKind: "user",
  senderUserId: ANA_ID,
  body: "Sí, Patricia: la limpieza incluye la aplicación de flúor, sin costo adicional.",
  externalId: "seed-msg-patricia-3",
  status: "held",
  held: true,
  replyToMessageId: patriciaAsked.id,
  createdAt: hoursAgo(2),
})
await seedMessage({
  orgId: ORG_A,
  conversationId: convPatricia.id,
  direction: "out",
  senderKind: "agent",
  contentType: "template",
  body: "Hola, Patricia. Dental Smile respondió tu consulta. Toca «Ver respuesta» para leerla.",
  templateName: ANSWER_READY_MESSAGE.template,
  replyButtons: [{ id: replyId("ver_respuesta", convPatricia.id), title: "Ver respuesta" }],
  externalId: "seed-msg-patricia-4",
  status: "delivered",
  createdAt: new Date(hoursAgo(2).getTime() + 60_000),
})
if (patriciaTopic.taskId)
  await updateTask(db, ORG_A, patriciaTopic.taskId, { status: "done", actorUserId: ANA_ID })

// Tablero 4b: Lucía escribió por Instagram hace más de un día y nadie le
// respondió. Instagram ya no deja escribirle; tiene su WhatsApp marcado, así
// que la Bandeja ofrece «Escribirle por WhatsApp». Nada se envía.
const igConnection = await createConnection(
  db,
  ORG_A,
  secretsKey,
  {
    channel: "instagram",
    provider: "instagram",
    displayName: "Instagram Dental Smile",
    config: { instagramId: "seed-ig", accessToken: "seed-dev", appSecret: "seed-dev" },
  },
  { fetch, validateExternal: false },
)
await db.insert(contactIdentity).values({
  organizationId: ORG_A,
  contactId: contactIdByName.get("Lucía Fernández")!,
  channel: "instagram",
  externalUserId: "ig:lucia.fernandez",
  displayName: "Lucía Fernández",
})
const convLuciaIg = await seedConversation({
  orgId: ORG_A,
  contactId: contactIdByName.get("Lucía Fernández")!,
  connectionId: igConnection.id,
  thread: "ig:lucia.fernandez",
  unreadCount: 1,
  lastInboundAt: hoursAgo(28),
  lastMessageAt: new Date(hoursAgo(28).getTime() + 60_000),
})
const luciaIgAsked = await seedMessage({
  orgId: ORG_A,
  conversationId: convLuciaIg.id,
  direction: "in",
  senderKind: "contact",
  body: "Hola, ¿hacen descuento en el blanqueamiento si vamos dos?",
  externalId: "seed-ig-lucia-1",
  status: "received",
  createdAt: hoursAgo(28),
})
await createHandoff(db, ORG_A, null, {
  conversationId: convLuciaIg.id,
  reason: "Pide descuento en el blanqueamiento para dos",
  summary: "Escribió: «Hola, ¿hacen descuento en el blanqueamiento si vamos dos?»",
  priority: "media",
  assigneeUserId: ANA_ID,
  createdBy: "agent",
  sourceMessageId: luciaIgAsked.id,
})
await seedMessage({
  orgId: ORG_A,
  conversationId: convLuciaIg.id,
  direction: "out",
  senderKind: "agent",
  body: "Eso lo ve el equipo de Dental Smile: te escriben por aquí.",
  externalId: "seed-ig-lucia-2",
  status: "read",
  createdAt: new Date(hoursAgo(28).getTime() + 60_000),
})

// --- Pacientes + clínica (org A) ---
// Identidad estándar (ADR 0004): nombre separado y documento con su tipo; una
// extranjera con carné de extranjería y otra con pasaporte y país emisor.
const PATIENTS_A: Array<{
  name: string
  doc: string
  birth: string
  sex: string
  docType?: string
  docCountry?: string
  nationality?: string
}> = [
  { name: "Rosa Quispe", doc: "45678901", birth: "1990-05-14", sex: "F" },
  {
    name: "Elena Huamán",
    doc: "001234567",
    birth: "1985-11-02",
    sex: "F",
    docType: "CE",
    nationality: "VE",
  },
  { name: "Carlos Paredes", doc: "45678903", birth: "1978-03-21", sex: "M" },
  { name: "Lucía Fernández", doc: "45678904", birth: "1995-07-30", sex: "F" },
  { name: "Miguel Torres", doc: "45678905", birth: "1982-01-17", sex: "M" },
  {
    name: "Carmen Rojas",
    doc: "AB1234567",
    birth: "1992-09-08",
    sex: "F",
    docType: "PASAPORTE",
    docCountry: "CO",
    nationality: "CO",
  },
]
const patientIdByName = new Map<string, string>()
for (const p of PATIENTS_A) {
  const [given, ...surnames] = p.name.split(" ")
  const rosa = p.name === "Rosa Quispe"
  const row = await createPatient(db, ORG_A, ANA_ID, {
    displayName: p.name,
    givenNames: given,
    familyName: surnames.join(" "),
    contacts: [
      { contactId: contactIdByName.get(p.name)!, relationship: "self", isPreferred: true },
    ],
    docType: p.docType ?? "DNI",
    docNumber: p.doc,
    docCountry: p.docCountry ?? null,
    nationality: p.nationality ?? "PE",
    // Filiación completa de la paciente de demostración.
    ...(rosa
      ? {
          // HL7 MaritalStatus y CINE 2011 (decisión 28): casada, universitaria.
          maritalStatus: "M",
          educationLevel: "6",
          occupation: "Docente",
          birthCountry: "PE",
          birthPlace: "Cusco",
          // Dirección internacional con lo de Perú: departamento de la lista
          // (ISO 3166-2:PE), provincia, distrito y referencia.
          address: "Jr. Las Begonias 120, dpto. 302",
          addressCity: "Miraflores",
          addressDistrict: "Lima",
          addressRegion: "PE-LMA",
          addressReference: "Frente al parque Kennedy",
          emergencyContactName: "Carlos Paredes",
          emergencyContactRelationship: "SPS",
          emergencyContactPhone: "+51912345678",
          // EPS: régimen con nombre propio en Perú, de tipo general «Privado».
          insuranceType: "PRIVADO",
          insuranceScheme: "EPS",
          insurerName: "Pacífico EPS",
          affiliationNumber: "EPS-00987123",
        }
      : {}),
    birthDate: p.birth,
    sex: p.sex,
    phone:
      p.name === "Rosa Quispe" ? SHARED_PHONE : CONTACTS_A.find((c) => c.name === p.name)?.phone,
    registeredBranchId: miraflores.id,
  })
  patientIdByName.set(p.name, row.id)
}

const rosaPatientId = patientIdByName.get("Rosa Quispe")!
// Antecedentes en un solo guardado transaccional (revisión 0 → 1).
const rosaHealthV1 = await savePatientHealth(db, ORG_A, ANA_ID, rosaPatientId, {
  expectedRevision: 0,
  reviewStatus: { allergies: "recorded", conditions: "recorded", medications: "recorded" },
  allergies: [
    {
      substance: "Penicilina",
      category: "medicamento",
      reaction: "Urticaria",
      severity: "severa",
      kind: "alergia",
      criticality: "alta",
      verification: "confirmada",
    },
  ],
  familyHistory: [{ relationship: "MTH", condition: "Hipertensión arterial" }],
  asaClass: "II",
  conditions: [
    { name: "Hipertensión arterial", status: "activa", notes: "Controlada con medicación" },
  ],
  // Con su DCI de la lista (queda con su ATC), la dosis con número y unidad y la frecuencia de la lista.
  medications: [
    {
      name: "Cozaar",
      genericName: "losartán",
      doseValue: 50,
      doseUnit: "mg",
      frequencyCode: "cada_24_h",
    },
  ],
  anamnesis: {
    expectedVersion: 0,
    answers: {
      antecedentesPersonales: {
        hospitalizaciones: "Ninguna",
        cirugias: "Ninguna",
        transfusiones: "Ninguna",
      },
      antecedentesFamiliares: "Madre con hipertensión arterial",
      antecedentesOdontologicos: {
        ultimaVisita: "Hace 1 año",
        cepilladosAlDia: 2,
        experienciaPrevia: "regular",
        ansiedadDental: "leve",
      },
    },
  },
})
// Segunda revisión: suma bruxismo a la entrevista (versión 2) sin tocar lo demás.
await savePatientHealth(db, ORG_A, ANA_ID, rosaPatientId, {
  expectedRevision: 1,
  reviewStatus: { allergies: "recorded", conditions: "recorded", medications: "recorded" },
  // Con su tipo, su criticidad y su verificación: sin ellos, la segunda revisión los borraba.
  allergies: rosaHealthV1.allergies.map((a) => ({
    id: a.id,
    substance: a.substance,
    category: a.category,
    reaction: a.reaction,
    severity: a.severity,
    kind: a.kind,
    criticality: a.criticality,
    verification: a.verification,
  })),
  conditions: rosaHealthV1.conditions.map((c) => ({
    id: c.id,
    name: c.name,
    status: c.status,
    notes: c.notes,
  })),
  medications: [
    ...rosaHealthV1.medications.map((m) => ({
      id: m.id,
      name: m.name,
      genericName: m.genericName,
      dose: m.dose,
      doseValue: m.doseValue ? Number(m.doseValue) : null,
      doseUnit: m.doseUnit,
      frequency: m.frequency,
      frequencyCode: m.frequencyCode,
    })),
    {
      name: "Aspirina",
      genericName: "Ácido acetilsalicílico",
      dose: "100 mg",
      frequency: "1 vez al día",
      notes: "Suspendida por indicación médica",
      endDate: "2024-06-01",
    },
  ],
  anamnesis: {
    expectedVersion: 1,
    answers: {
      antecedentesPersonales: {
        hospitalizaciones: "Ninguna",
        cirugias: "Ninguna",
        transfusiones: "Ninguna",
      },
      antecedentesFamiliares: "Madre con hipertensión arterial",
      antecedentesOdontologicos: {
        ultimaVisita: "Hace 1 año",
        cepilladosAlDia: 2,
        experienciaPrevia: "regular",
        ansiedadDental: "leve",
        bruxismo: true,
      },
    },
  },
})
// Alergias de Rosa como en el tablero 7: «Penicilina» ya quedó con su grupo
// ATC; el látex lo declaró ella en su formulario; «amoxi» quedó escrita a mano
// (sin codificar, para «Elegir de la lista»); el ibuprofeno se quitó porque
// «era otra cosa». La última revisión fue hace 8 meses: la atención pide
// preguntarle por alergias nuevas.
// En una transacción con su declaración: así la ficha dice que lo dijo ella, y cuándo.
await db.transaction(async (tx) => {
  await addDeclaredAllergies(
    tx,
    ORG_A,
    ANA_ID,
    rosaPatientId,
    [{ substance: "Látex", reaction: "Ronchas con los guantes" }],
    {
      entity: "seed",
      entityId: "seed-rosa-alergias",
    },
  )
  await recordHealthDeclaration(tx, ORG_A, rosaPatientId, {
    via: "formulario",
    by: { kind: "patient", name: null, relation: null },
    health: {
      allergies: {
        state: "recorded",
        items: [{ substance: "Látex", reaction: "Ronchas con los guantes", severity: "desconocida" }],
      },
    },
  })
})
await addPatientAllergy(db, ORG_A, ANA_ID, rosaPatientId, {
  substance: "amoxi",
  severity: "moderada",
})
const rosaIbuprofen = await addPatientAllergy(db, ORG_A, ANA_ID, rosaPatientId, {
  substance: "Ibuprofeno",
  severity: "leve",
  reaction: "Le cae mal al estómago",
})
// Quitada con su motivo en palabras, como se corrige lo que no era una alergia.
await removePatientAllergy(db, ORG_A, ANA_ID, rosaPatientId, rosaIbuprofen.id, "Le cae mal al estómago: es un efecto del ibuprofeno, no una alergia")
await db
  .update(patient)
  .set({ allergiesReviewedAt: sql`now() - interval '8 months'`, allergiesReviewedBy: ANA_ID })
  .where(eq(patient.id, rosaPatientId))
// Catálogo base en ambas orgs (precios de ejemplo se administran aquí; el plan
// solo congela desde el servicio elegido, nunca montos manuales).
const seedOffers: Array<{
  code: string
  name: string
  specialty: string
  scope: string
  priceCents: number
  durationMin: number
  billingMode?: "treatment" | "session"
  /**
   * Sesiones habituales (ADR 0164): con cuántas nace al indicarlo. La biblioteca
   * sugiere 1 para la endodoncia; esta clínica hace la de molar en dos.
   */
  usualSessions?: number
  /** Cómo dice el precio el agente: la semilla muestra las tres formas (ADR 0021). */
  priceDisclosure: "exacto" | "desde" | "evaluacion"
  /**
   * «Usa anestesia local» de un servicio propio (QA del 16 nov): los de la biblioteca (endodoncias
   * y pulpectomías) ya la traen marcada; la exodoncia propia la marca la clínica.
   */
  localAnesthesia?: boolean
  /** Qué deja en la pieza al completarse: lo tratado queda dibujado (fase 3, paso 5). */
  leavesFinding?: { condition: string; variant?: string }
  /** En Perú cada servicio lleva su código CPMS, también el propio (ADR 0069). */
  officialCode?: string
  /**
   * De la biblioteca: toma el código y la anatomía de su tratamiento (no lleva
   * código propio). Así la atención avisa si se indica en otro grupo de piezas.
   */
  templateKey?: string
}> = [
  {
    code: "EVALUACION",
    officialCode: "D0150",
    name: "Evaluación odontológica",
    specialty: "diagnostico",
    scope: "general",
    priceCents: 5000,
    durationMin: 30,
    priceDisclosure: "exacto",
  },
  {
    code: "OBTURACION",
    officialCode: "D2385",
    name: "Obturación con resina",
    specialty: "restauradora",
    scope: "tooth",
    priceCents: 18000,
    durationMin: 45,
    priceDisclosure: "exacto",
  },
  // De la biblioteca, como en una clínica real: la anterior y la posterior son hermanas, y la
  // anterior indicada en la 46 avisa y ofrece la posterior (entrega 8 de la atención).
  {
    code: "ENDODONCIA",
    templateKey: "endodoncia-anterior-vital",
    name: "Endodoncia anterior vital",
    specialty: "endodoncia",
    scope: "tooth",
    priceCents: 45000,
    durationMin: 90,
    priceDisclosure: "desde",
    leavesFinding: { condition: "root_canal_treatment", variant: "root_canal" },
  },
  // Un molar no es unirradicular: la endodoncia de la 46 es esta.
  {
    code: "ENDODONCIA_POSTERIOR",
    templateKey: "endodoncia-posterior-vital",
    name: "Endodoncia posterior vital",
    specialty: "endodoncia",
    scope: "tooth",
    priceCents: 65000,
    durationMin: 90,
    usualSessions: 2,
    priceDisclosure: "desde",
    leavesFinding: { condition: "root_canal_treatment", variant: "root_canal" },
  },
  // La necrosis pulpar es otra endodoncia (no vital): con medicación entre sesiones, en dos (QA del
  // 9 nov, repaso 3: la demo solo tenía las vitales).
  {
    code: "ENDODONCIA_POSTERIOR_NO_VITAL",
    templateKey: "endodoncia-posterior-no-vital",
    name: "Endodoncia posterior no vital",
    specialty: "endodoncia",
    scope: "tooth",
    priceCents: 70000,
    durationMin: 90,
    usualSessions: 2,
    priceDisclosure: "desde",
    leavesFinding: { condition: "root_canal_treatment", variant: "root_canal" },
  },
  {
    code: "ENDODONCIA_ANTERIOR_NO_VITAL",
    templateKey: "endodoncia-anterior-no-vital",
    name: "Endodoncia anterior no vital",
    specialty: "endodoncia",
    scope: "tooth",
    priceCents: 50000,
    durationMin: 90,
    usualSessions: 2,
    priceDisclosure: "desde",
    leavesFinding: { condition: "root_canal_treatment", variant: "root_canal" },
  },
  // En una temporal, la endodoncia es la pulpectomía: el aviso de la pieza la ofrece.
  {
    code: "PULPECTOMIA_POSTERIOR_DECIDUO",
    templateKey: "pulpectomia-posterior-deciduo",
    name: "Pulpectomía posterior, deciduo",
    specialty: "endodoncia",
    scope: "tooth",
    priceCents: 28000,
    durationMin: 60,
    priceDisclosure: "exacto",
    leavesFinding: { condition: "root_canal_treatment", variant: "pulpectomy" },
  },
  {
    code: "PULPECTOMIA_ANTERIOR_DECIDUO",
    templateKey: "pulpectomia-anterior-deciduo",
    name: "Pulpectomía anterior, deciduo",
    specialty: "endodoncia",
    scope: "tooth",
    priceCents: 25000,
    durationMin: 60,
    priceDisclosure: "exacto",
    leavesFinding: { condition: "root_canal_treatment", variant: "pulpectomy" },
  },
  // De la biblioteca, para que pida su consentimiento («Corona sobre la propia pieza», QA antes de
  // entregar de la entrega 10); el código del país viene de su tratamiento.
  {
    code: "CORONA",
    templateKey: "corona-de-porcelana",
    name: "Corona cerámica",
    specialty: "protesis",
    scope: "tooth",
    priceCents: 90000,
    durationMin: 60,
    // Tallado e impresión, y después el cementado.
    usualSessions: 2,
    priceDisclosure: "evaluacion",
    leavesFinding: { condition: "crown", variant: "metal_free" },
  },
  // Como se dice en la clínica (mesa del 23 nov): el perno es el «Poste y muñón» de la biblioteca,
  // que deja dibujado el espigo-muñón.
  {
    code: "PERNO_MUNON",
    templateKey: "poste-y-munon",
    name: "Perno muñón",
    specialty: "protesis",
    scope: "tooth",
    priceCents: 35000,
    durationMin: 45,
    priceDisclosure: "desde",
  },
  // El puente de tres piezas se cobra entero: la biblioteca lo tiene por pieza. Se indica en una de
  // sus piezas y no deja hallazgo al hacerse: el tramo y sus pilares se registran en el odontograma.
  {
    code: "PUENTE_FIJO_3",
    officialCode: "D6242",
    name: "Puente fijo de 3 piezas",
    specialty: "protesis",
    scope: "tooth",
    priceCents: 240000,
    durationMin: 60,
    usualSessions: 3,
    priceDisclosure: "evaluacion",
  },
  {
    code: "BLANQUEAMIENTO",
    officialCode: "D9972",
    name: "Blanqueamiento dental",
    specialty: "estetica",
    scope: "arch",
    priceCents: 60000,
    durationMin: 60,
    priceDisclosure: "exacto",
  },
  {
    code: "LIMPIEZA",
    officialCode: "D1110",
    name: "Limpieza dental (profilaxis)",
    specialty: "prevencion",
    scope: "general",
    priceCents: 12000,
    durationMin: 45,
    priceDisclosure: "exacto",
  },
  {
    code: "ORTODONCIA_CTRL",
    officialCode: "D8670",
    name: "Control de ortodoncia",
    specialty: "ortodoncia",
    scope: "general",
    priceCents: 10000,
    durationMin: 30,
    billingMode: "session",
    priceDisclosure: "exacto",
  },
  // La exodoncia pide sus consentimientos («Se pide para», fase 3 paso 2B).
  {
    code: "EXODONCIA",
    officialCode: "D7176",
    name: "Exodoncia simple",
    specialty: "cirugia",
    scope: "tooth",
    priceCents: 15000,
    durationMin: 45,
    priceDisclosure: "desde",
    localAnesthesia: true,
    // La causa (DEX o DAO) se deduce al completarla, por lo que la motivó.
    leavesFinding: { condition: "missing_tooth" },
  },
]
// Cada clínica nace con las especialidades de su país (ADR 0039 y 0069): el
// servicio apunta a la suya por id. Aquí se buscan por el tipo que reciben.
const specialtiesA = await librarySpecialtyIds(db, ORG_A, TREATMENT_KIND_KEYS)
const specialtiesB = await librarySpecialtyIds(db, ORG_B, TREATMENT_KIND_KEYS)
const catalogA: Array<Awaited<ReturnType<typeof createService>>> = []
const offerTemplates = new Map(
  (
    await db
      .select({ id: treatmentTemplate.id, key: treatmentTemplate.key })
      .from(treatmentTemplate)
      .where(
        inArray(
          treatmentTemplate.key,
          seedOffers.flatMap((offer) => (offer.templateKey ? [offer.templateKey] : [])),
        ),
      )
  ).map((row) => [row.key, row.id]),
)
for (const { specialty, templateKey, ...offer } of seedOffers) {
  const templateId = templateKey ? offerTemplates.get(templateKey) : undefined
  if (templateKey && !templateId)
    throw new Error(`Falta ${templateKey} en la biblioteca: ejecuta seed:procedures`)
  const input = templateId ? { ...offer, templateId } : offer
  catalogA.push(
    await createService(db, ORG_A, ANA_ID, { ...input, specialtyId: specialtiesA.get(specialty) }),
  )
  await createService(db, ORG_B, CORA_ID, { ...input, specialtyId: specialtiesB.get(specialty) })
}
// Implantología sin nadie que la atienda (decisión 2 de la fase 4): la agenda
// ofrece el implante a cualquiera y Especialidades lo avisa con «Elegir quién atiende».
catalogA.push(
  await createService(db, ORG_A, ANA_ID, {
    code: "IMPLANTE",
    officialCode: "D6010",
    name: "Implante dental de titanio",
    specialtyId: specialtiesA.get("implantologia"),
    scope: "tooth",
    priceCents: 250000,
    durationMin: 90,
    priceDisclosure: "evaluacion",
    localAnesthesia: true,
  }),
)
const serviceIdA = (code: string): string => {
  const found = catalogA.find((s) => s.code === code)
  if (!found) throw new Error(`Servicio ${code} ausente del catálogo semilla`)
  return found.id
}
// Lo que no se dice con precio exacto ofrece la evaluación de la clínica.
for (const code of ["ENDODONCIA", "ENDODONCIA_POSTERIOR", "CORONA", "EXODONCIA"]) {
  await updateService(db, ORG_A, ANA_ID, serviceIdA(code), {
    evaluationServiceId: serviceIdA("EVALUACION"),
  })
}
// Las explicaciones de los servicios del presupuesto de Rosa, como las deja la clínica.
// Textos breves de demostración: los sugeridos reales van en la biblioteca.
const demoGuides: Record<string, PatientGuide> = {
  ENDODONCIA_POSTERIOR: {
    visits: "1 a 2",
    visitLength: "60 a 90 minutos",
    how: "Con anestesia y el diente aislado, se retira el nervio dañado y se limpian y sellan sus conductos. Queda con una obturación provisional.",
    includes: "anestesia, radiografías durante el tratamiento y obturación provisional.",
    excludes: "Medicamentos de farmacia\nRepetir la endodoncia o una cirugía, si hiciera falta",
    aftercare:
      "molestia de 2 a 3 días al morder, que es normal. No mastique cosas duras de ese lado hasta tener la corona.",
  },
  OBTURACION: {
    visits: "1",
    visitLength: "45 minutos",
    how: "Con anestesia, se quita la caries y se rellena con resina del color del diente.",
    includes: "anestesia y ajuste de la mordida.",
  },
  CORONA: {
    visits: "2 a 3",
    visitLength: "30 a 45 minutos",
    how: "Se talla el diente, se toma la impresión y se coloca una corona provisional. El laboratorio la fabrica; se prueba, se ajusta y se cementa.",
    includes: "trabajo de laboratorio, corona provisional, elección del color y ajustes.",
    aftercare:
      "no conviene postergarla. Sin corona, un molar con endodoncia puede fracturarse y perderse.",
  },
}
for (const [code, patientGuide] of Object.entries(demoGuides)) {
  await updateService(db, ORG_A, ANA_ID, serviceIdA(code), { patientGuide })
}
await db.transaction(async (tx) => {
  await createPromotion(tx, ORG_A, ANA_ID, {
    name: "Mes de la prevención",
    startsAt: daysAgo(1).toISOString(),
    endsAt: new Date(Date.now() + 30 * 86_400_000).toISOString(),
    conditions: "Precio promocional para la profilaxis.",
    items: [{ serviceId: serviceIdA("LIMPIEZA"), mode: "fixed", priceCents: 7900 }],
  })
  await createPromotion(tx, ORG_A, ANA_ID, {
    name: "Corona desde un precio acordado",
    startsAt: daysAgo(1).toISOString(),
    conditions: "El odontólogo confirma el precio final en el presupuesto.",
    items: [{ serviceId: serviceIdA("CORONA"), mode: "from", priceCents: 65000 }],
  })
  // Su primera comisión, de cuando empieza la historia de la demo (24 meses de cobros y pagos): así su
  // historial en Configuración empieza antes que los cambios de este mes, no el día en que se siembra.
  // A mediodía en UTC: es el día 1 también en la zona de la clínica (medianoche en UTC sería el 31 en Lima).
  const historyStart = new Date(Date.UTC(new Date().getUTCFullYear() - 2, new Date().getUTCMonth(), 1, 12))
  await tx.insert(commissionRate).values(
    [
      { professionalUserId: ANA_ID, rateBps: 4000 },
      { professionalUserId: LUIS_ID, rateBps: 3500 },
    ].map((rate) => ({
      ...rate,
      organizationId: ORG_A,
      effectiveFrom: sql`'-infinity'::timestamptz`,
      createdBy: ANA_ID,
      createdAt: historyStart,
    })),
  ).onConflictDoNothing()
})
// De la biblioteca: la resina posterior de una superficie (en Perú, CPMS
// D2391). El mismo snapshot se conserva en plan, presupuesto y atención.
const [resinaTemplate] = await db
  .select()
  .from(treatmentTemplate)
  .where(eq(treatmentTemplate.key, "resina-fotocurable-1-superficie-posterior"))
  .limit(1)
if (!resinaTemplate)
  throw new Error("Falta la resina posterior de la biblioteca: ejecuta seed:procedures")
const resinaCpmsA = await createService(db, ORG_A, ANA_ID, {
  templateId: resinaTemplate.id,
  code: "RESINA-CPMS",
  priceCents: 18000,
  durationMin: 45,
})
catalogA.push(resinaCpmsA)
await createService(db, ORG_B, CORA_ID, {
  templateId: resinaTemplate.id,
  code: "RESINA-CPMS",
  priceCents: 18000,
  durationMin: 45,
})
// La resina posterior de dos superficies, su hermana: con las dos, la resina de un molar (también
// de leche) tiene a qué servicio ir y Clío no la confunde con una carilla (QA del 16 nov, C27).
const [resina2Template] = await db
  .select()
  .from(treatmentTemplate)
  .where(eq(treatmentTemplate.key, "resina-fotocurable-2-superficies-posterior"))
  .limit(1)
if (!resina2Template)
  throw new Error("Falta la resina posterior de dos superficies de la biblioteca: ejecuta seed:procedures")
catalogA.push(
  await createService(db, ORG_A, ANA_ID, {
    templateId: resina2Template.id,
    code: "RESINA-2-CPMS",
    priceCents: 24000,
    durationMin: 60,
  }),
)
// Consultas de la biblioteca en el tarifario: la consulta también es una
// prestación con tarifa (CPMS D0140); el control postoperatorio va incluido
// (CPMS D0171 a S/ 0).
const consultaTemplates = await db
  .select()
  .from(treatmentTemplate)
  .where(
    inArray(treatmentTemplate.key, [
      "consulta-odontologica-general",
      "reevaluacion-postoperatoria",
    ]),
  )
if (consultaTemplates.length !== 2) {
  throw new Error("Faltan las consultas de la biblioteca: ejecuta seed:procedures")
}
for (const tpl of consultaTemplates) {
  const isControl = tpl.key === "reevaluacion-postoperatoria"
  const offer = {
    templateId: tpl.id,
    code: isControl ? "CONTROL-POSTOP" : "CONSULTA",
    priceCents: isControl ? 0 : 8000,
    durationMin: 30,
  }
  catalogA.push(await createService(db, ORG_A, ANA_ID, offer))
  await createService(db, ORG_B, CORA_ID, offer)
}
// Un tarifario de clínica mediana en Dental Smile (fase 4, tablero 1): más de
// 100 servicios activos, muchos más de los 40 que caben en el prompt, para ver
// el índice por especialidad, la búsqueda y el cambio en bloque de «Cómo dice
// el precio». Las tres formas, por tercios; precios y duraciones deterministas.
const libraryForSeed = await db
  .select({ id: treatmentTemplate.id, name: treatmentTemplate.name })
  .from(treatmentTemplate)
  // Dental Smile es del Perú: sin las variantes que solo separa la norma de otro
  // país (`coded_only`), que aquí no tienen código CPMS y no se ofrecen.
  // Solo la biblioteca de odentIA: la de latidIA es de su demo.
  .where(
    and(
      eq(treatmentTemplate.isActive, true),
      eq(treatmentTemplate.codedOnly, false),
      eq(treatmentTemplate.product, "dental"),
    ),
  )
  // Primero los «más usados», como los agregaría una clínica (tablero 7b).
  .orderBy(desc(treatmentTemplate.isCommon), asc(treatmentTemplate.key))
  .limit(140)
const ownedTemplates = new Set(catalogA.map((service) => service.templateId).filter(Boolean))
// Lo que la clínica ya tiene con nombre propio no se repite de la biblioteca: si
// no, la demo tendría «Limpieza dental (profilaxis)» a S/ 120 y otra «Profilaxis»
// con el precio inventado de abajo, y no se sabría cuál cobrar.
const ownedNames = catalogA.map((service) => service.name.toLocaleLowerCase("es"))
const extraTemplates = libraryForSeed
  .filter((row) => !ownedTemplates.has(row.id))
  .filter((row) => {
    const name = row.name.toLocaleLowerCase("es")
    return !ownedNames.some((owned) => owned.includes(name) || name.includes(owned))
  })
  .slice(0, 96)
if (extraTemplates.length < 90)
  throw new Error("La biblioteca tiene pocas prestaciones: ejecuta seed:procedures")
for (const [index, priceDisclosure] of (["exacto", "desde", "evaluacion"] as const).entries()) {
  const items = extraTemplates
    .filter((_, position) => position % 3 === index)
    .map((row, position) => ({
      kind: "template" as const,
      templateId: row.id,
      priceCents: (6 + ((position * 7 + index * 5) % 60)) * 1000,
      durationMin: 30 + (position % 4) * 15,
    }))
  catalogA.push(...(await quickAddServices(db, ORG_A, ANA_ID, items, { priceDisclosure })).created)
}
// El blanqueamiento por el que preguntó Rosa es de ese servicio, como lo anota
// el agente (`noteServiceInterest`); se anotó antes de que existiera la lista
// de servicios de la demo. Así su presupuesto restaurador no lo toma como «la
// más reciente» y no se gana con el dinero de una endodoncia (QA del 6 nov, X7).
await db
  .update(opportunity)
  .set({ serviceId: serviceIdA("BLANQUEAMIENTO") })
  .where(
    and(
      eq(opportunity.organizationId, ORG_A),
      eq(opportunity.contactId, contactIdByName.get("Rosa Quispe")!),
      eq(opportunity.title, "Blanqueamiento"),
    ),
  )
// Evaluación inicial (borrador) antes del plan: la indicación nace aquí y la
// ejecución continúa en la misma atención (un solo borrador por paciente).
const draft = await createEncounter(db, ORG_A, ANA_ID, rosaPatientId, {
  reason: "Dolor molar inferior derecho",
  teeth: [36, 46],
  branchId: miraflores.id,
})
// El plan de Rosa: uno solo, como en la aplicación (ADR 0034: la persona tiene
// un plan abierto). Existe antes del presupuesto y continúa en varias visitas;
// lo restaurador, la estética y la ortodoncia son presupuestos de ese plan, no
// tres planes abiertos (QA del 6 nov, D4).
const planRestaurador = await createTreatmentPlan(db, ORG_A, ANA_ID, rosaPatientId, {
  title: "Plan de tratamiento",
  originEncounterId: draft.id,
})
const hallazgos36 = await addOdontogramEntries(db, ORG_A, ANA_ID, rosaPatientId, {
  toothNumber: 36,
  condition: "caries",
  surfaces: ["occlusal"],
  details: { variant: "dentin" },
  diagnosisCode: DX.caries,
  encounterId: draft.id,
})
const obt36 = await addPlanItem(db, ORG_A, ANA_ID, rosaPatientId, {
  serviceId: resinaCpmsA.id,
  planId: planRestaurador.id,
  sourceEncounterId: draft.id,
  odontogramEntryId: hallazgos36[0]!.id,
  toothNumber: 36,
  surfaces: ["occlusal"],
  diagnosisCode: DX.caries,
  detail: "Obturación pieza 36",
})
const endo46 = await addPlanItem(db, ORG_A, ANA_ID, rosaPatientId, {
  serviceId: serviceIdA("ENDODONCIA_POSTERIOR"),
  phase: "urgencia",
  planId: planRestaurador.id,
  sourceEncounterId: draft.id,
  toothNumber: 46,
  diagnosisCode: DX.pulpitis,
  detail: "Endodoncia pieza 46",
  // Nace en dos sesiones (apertura y obturación), las habituales de su servicio: ejercita el progreso.
})
const corona46 = await addPlanItem(db, ORG_A, ANA_ID, rosaPatientId, {
  serviceId: serviceIdA("CORONA"),
  planId: planRestaurador.id,
  sourceEncounterId: draft.id,
  toothNumber: 46,
  diagnosisCode: DX.pulpitis,
  detail: "Corona cerámica pieza 46 (diferida)",
})
// Estética, en el mismo plan + presupuesto presentado, pendiente de decisión (nada aceptado aún).
// Se entrega primero: toma la oportunidad «Blanqueamiento» que anotó el agente (la abierta más
// reciente sin otro presupuesto), y el restaurador abre la suya.
const planEstetica = planRestaurador
const blaq = await addPlanItem(db, ORG_A, ANA_ID, rosaPatientId, {
  serviceId: serviceIdA("BLANQUEAMIENTO"),
  planId: planEstetica.id,
  sourceEncounterId: draft.id,
  arch: "upper",
  detail: "Blanqueamiento dental",
})
const limp = await addPlanItem(db, ORG_A, ANA_ID, rosaPatientId, {
  serviceId: serviceIdA("LIMPIEZA"),
  planId: planEstetica.id,
  sourceEncounterId: draft.id,
  detail: "Limpieza dental (profilaxis)",
})
const budgetEstetica = await createBudget(db, ORG_A, ANA_ID, rosaPatientId, {
  planId: planEstetica.id,
  itemIds: [blaq.id, limp.id],
  title: "Plan estética dental",
  notes: "Pendiente de decisión de la paciente.",
})
await deliverBudget(db, ORG_A, ANA_ID, rosaPatientId, budgetEstetica.id)
// Tratamiento suspendido con motivo y sin decisión: demuestra que suspender no es
// un callejón (el recorrido ofrece «Reanudar tratamiento») y que la suspensión es
// independiente del carril económico.
await setPlanItemStatus(db, ORG_A, ANA_ID, rosaPatientId, blaq.id, {
  status: "suspendido",
  statusReason: "La paciente posterga el blanqueamiento hasta terminar la restauración.",
})
// Presupuesto 1 de Rosa: 3 ítems del plan, aceptación parcial (corona diferida
// por la paciente; NUNCA se infiere aceptación histórica, todo pasa por decisión).
const budgetRestaurador = await createBudget(db, ORG_A, ANA_ID, rosaPatientId, {
  planId: planRestaurador.id,
  itemIds: [obt36.id, endo46.id, corona46.id],
  title: "Plan restaurador molar",
  notes: "Obturación 36 + endodoncia 46; corona diferida a segunda etapa.",
})
await updateBudgetPresentation(
  db,
  ORG_A,
  ANA_ID,
  rosaPatientId,
  budgetRestaurador.id,
  {
    findings:
      "Una caries profunda llegó al nervio del molar 46 y por eso le duele. En el 36 hay una caries en la cara de masticar que aún no llega al nervio.",
    proposal:
      "Primero quitar el dolor y salvar el molar 46; luego detener la caries del 36 y, al final, proteger el 46 con una corona para que no se fracture.",
    validUntil: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10),
  },
  { clinicalAccess: true },
)
await deliverBudget(db, ORG_A, ANA_ID, rosaPatientId, budgetRestaurador.id)
await decideBudget(db, ORG_A, ANA_ID, rosaPatientId, budgetRestaurador.id, {
  decisions: [
    { planItemId: obt36.id, decision: "aceptado" },
    { planItemId: endo46.id, decision: "aceptado" },
    { planItemId: corona46.id, decision: "pospuesto" },
  ],
  decisionNote: "Acepta obturación y endodoncia; corona queda para una segunda etapa.",
})
// Decisión aceptada pero estado clínico programado: van por carriles separados.
await setPlanItemStatus(db, ORG_A, ANA_ID, rosaPatientId, endo46.id, { status: "programado" })
// Ortodoncia, en el mismo plan + presupuesto presentado y rechazado en su totalidad.
const planOrto = planRestaurador
const ctrlOrto = await addPlanItem(db, ORG_A, ANA_ID, rosaPatientId, {
  serviceId: serviceIdA("ORTODONCIA_CTRL"),
  planId: planOrto.id,
  sourceEncounterId: draft.id,
  detail: "Control de ortodoncia",
})
const budgetOrto = await createBudget(db, ORG_A, ANA_ID, rosaPatientId, {
  planId: planOrto.id,
  itemIds: [ctrlOrto.id],
  title: "Plan ortodoncia",
})
await deliverBudget(db, ORG_A, ANA_ID, rosaPatientId, budgetOrto.id)
await decideBudget(db, ORG_A, ANA_ID, rosaPatientId, budgetOrto.id, {
  decisions: [{ planItemId: ctrlOrto.id, decision: "rechazado" }],
  decisionNote: "Rechaza ortodoncia por ahora; reevaluar en 6 meses.",
})
await addOdontogramEntries(db, ORG_A, ANA_ID, rosaPatientId, {
  toothNumber: 46,
  condition: "caries",
  surfaces: ["occlusal"],
  details: { variant: "enamel" },
  encounterId: draft.id,
})
const wear = await addOdontogramEntries(db, ORG_A, ANA_ID, rosaPatientId, {
  toothNumber: 26,
  condition: "tooth_wear",
  surfaces: ["buccal"],
  encounterId: draft.id,
})
const wearId = wear[0]?.id
if (!wearId) throw new Error("No se pudo crear la entrada de odontograma de la pieza 26")
await voidOdontogramEntry(
  db,
  ORG_A,
  ANA_ID,
  wearId,
  rosaPatientId,
  "Anotado en la pieza equivocada: el desgaste es de la 27",
)
await addClinicalNote(db, ORG_A, ANA_ID, rosaPatientId, {
  note: "Paciente con dolor a la percusión en pieza 36; se planifica obturación y endodoncia en 46.",
  encounterId: draft.id,
})
// Diagnósticos de la atención (ADR 0003 y 0041): en la lista de la clínica (CIE-10), con tipo y sitio dental.
await addEncounterDiagnosis(db, ORG_A, ANA_ID, rosaPatientId, draft.id, {
  diagnosisCode: DX.caries,
  diagnosisType: "confirmed",
  toothNumber: 36,
  surfaces: ["occlusal"],
  note: "Dolor a la percusión; caries en dentina.",
})
await addEncounterDiagnosis(db, ORG_A, ANA_ID, rosaPatientId, draft.id, {
  diagnosisCode: DX.pulpitis,
  diagnosisType: "provisional",
  toothNumber: 46,
})
// Un diagnóstico mal registrado se anula con motivo; queda en la traza.
const dxErrado = await addEncounterDiagnosis(db, ORG_A, ANA_ID, rosaPatientId, draft.id, {
  diagnosisCode: DX.caries,
  diagnosisType: "provisional",
  toothNumber: 37,
})
await voidEncounterDiagnosis(db, ORG_A, ANA_ID, rosaPatientId, draft.id, dxErrado.id, {
  reason: "Pieza equivocada: era la 36",
})
// Documentos demo con imágenes clínicas reales (`demo-imaging.ts`), guardadas como la
// subida real; el «Origen» lleva su autor y su licencia. El registro exige borrador.
const rxRef = await putDemoImage(rosaPatientId, DEMO_IMAGES.periapicalInferior)
let docRx: { id: string } | null = null
if (rxRef) {
  docRx = await registerPatientDocument(db, ORG_A, ANA_ID, rosaPatientId, {
    category: "radiografia",
    label: "[DEMO] Radiografía periapical pieza 36",
    storageKey: rxRef.objectKey,
    contentType: rxRef.mimeType,
    sizeBytes: rxRef.size,
    thumbnailKey: rxRef.thumbnailKey,
    imageType: "periapical",
    capturedAt: new Date(Date.now() - 20 * 60_000),
    source: DEMO_IMAGES.periapicalInferior.credit,
    encounterId: draft.id,
    toothNumbers: [36],
    tags: ["radiografia", "diagnostico-inicial"],
  })
  // Corrección versionada: suma etiqueta sin tocar blob ni clasificación.
  await correctDocumentContext(db, ORG_A, ANA_ID, rosaPatientId, docRx.id, {
    expectedVersion: 1,
    tags: ["radiografia", "diagnostico-inicial", "pieza-36"],
  })
}
const fotoRef = await putDemoImage(rosaPatientId, DEMO_IMAGES.fotoIntraoral)
if (fotoRef) {
  await registerPatientDocument(db, ORG_A, ANA_ID, rosaPatientId, {
    category: "foto_clinica",
    label: "[DEMO] Foto intraoral lateral derecha",
    storageKey: fotoRef.objectKey,
    contentType: fotoRef.mimeType,
    sizeBytes: fotoRef.size,
    thumbnailKey: fotoRef.thumbnailKey,
    imageType: "foto_intraoral",
    capturedAt: new Date(Date.now() - 15 * 60_000),
    source: DEMO_IMAGES.fotoIntraoral.credit,
    encounterId: draft.id,
    planItemId: endo46.id,
    toothNumbers: [46],
    tags: ["foto-clinica", "seguimiento"],
  })
}
// Imágenes previas para comparar y filtrar por tipo y periodo: panorámica y
// cefalométrica de un centro externo y una periapical de control, ya informadas.
for (const previa of [
  {
    image: DEMO_IMAGES.panoramica,
    imageType: "panoramica",
    label: "[DEMO] Panorámica inicial",
    days: 18,
    teeth: [] as number[],
  },
  {
    image: DEMO_IMAGES.cefalometrica,
    imageType: "cefalometrica",
    label: "[DEMO] Cefalométrica lateral",
    days: 14,
    teeth: [] as number[],
  },
  {
    image: DEMO_IMAGES.periapicalPeriodontitis,
    imageType: "periapical",
    label: "[DEMO] Periapical 25 de control previo",
    days: 200,
    teeth: [25],
  },
] as const) {
  const ref = await putDemoImage(rosaPatientId, previa.image)
  if (!ref) continue
  await registerPatientDocument(db, ORG_A, ANA_ID, rosaPatientId, {
    category: "radiografia",
    label: previa.label,
    storageKey: ref.objectKey,
    contentType: ref.mimeType,
    sizeBytes: ref.size,
    thumbnailKey: ref.thumbnailKey,
    imageType: previa.imageType,
    capturedAt: new Date(Date.now() - previa.days * 86_400_000),
    source: previa.image.credit,
    reportStatus: "informado",
    toothNumbers: [...previa.teeth],
  })
}
// Una periapical real dentro de un DICOM, para el visor DICOM. Viene de una imagen,
// no del sensor: no trae escala, y el visor lo dice al intentar medir (no se inventa).
{
  const bytes = await demoImage(DEMO_IMAGES.periapicalRadiolucidez)
  if (bytes) {
    const { data, info } = await sharp(bytes)
      .greyscale()
      .raw()
      .toBuffer({ resolveWithObject: true })
    const pixels = new Uint16Array(info.width * info.height)
    for (let i = 0; i < pixels.length; i++) pixels[i] = Math.round(((data[i] ?? 0) / 255) * 4095)
    const dicom = encodeDemoDicom({
      width: info.width,
      height: info.height,
      pixels,
      pixelSpacingMm: null,
    })
    const ref = await storage.putPatientDocument({
      orgId: ORG_A,
      patientId: rosaPatientId,
      bytes: dicom,
      contentType: "application/dicom",
      ext: "dcm",
    })
    await registerPatientDocument(db, ORG_A, ANA_ID, rosaPatientId, {
      category: "radiografia",
      label: "[DEMO] Periapical 11 y 21 (DICOM, sin escala)",
      storageKey: ref.objectKey,
      contentType: "application/dicom",
      sizeBytes: ref.size,
      imageType: "periapical",
      capturedAt: new Date(Date.now() - 10 * 60_000),
      source: DEMO_IMAGES.periapicalRadiolucidez.credit,
      toothNumbers: [11, 21],
    })
  }
}
// Tomografía real (PreDentalSurgery, de los datos de muestra de 3D Slicer; no es de
// un paciente de la clínica) para el visor de tomografía: la serie CT entra por el
// mismo camino que la de un CD (ADR 0055). Lleva el nombre de Rosa para que no
// salte el aviso de nombre. Sin conexión queda fuera, sin inventar otra.
const cbct = await demoImage(DEMO_CBCT)
if (cbct) {
  const volume = readGipl(cbct)
  const root = "2.25.3400000000000000000035"
  const studyUid = `${root}.1`
  const seriesUid = `${root}.2`
  const plane = volume.nx * volume.ny
  // Los grises de 3D Slicer no son unidades Hounsfield: el archivo no las declara, y
  // su ventana sale de los grises del propio estudio (del 50 % al 99,5 %).
  const sample = Uint16Array.from({ length: Math.floor(volume.data.length / 97) }, (_, i) => volume.data[i * 97]!).sort()
  const grayLow = sample[Math.floor(sample.length * 0.5)]!
  const grayHigh = sample[Math.floor(sample.length * 0.995)]!
  const window = { center: (grayLow + grayHigh) / 2, width: Math.max(1, grayHigh - grayLow) }
  const slices = Array.from({ length: volume.nz }, (_, k) =>
    encodeDemoCtSlice({
      width: volume.nx,
      height: volume.ny,
      pixels: volume.data.subarray(k * plane, (k + 1) * plane),
      hounsfield: false,
      window,
      voxelMm: volume.voxelMm,
      position: [0, 0, k * volume.voxelMm],
      instanceNumber: k + 1,
      studyUid,
      seriesUid,
      frameOfReferenceUid: `${root}.3`,
      sopUid: `${root}.4.${k + 1}`,
      patientName: "QUISPE^ROSA",
      institution: "3D Slicer (datos de muestra)",
    }),
  )
  const started = await startImagingStudyUpload(db, ORG_A, ANA_ID, rosaPatientId, {
    label: "[DEMO] Tomografía (CBCT)",
    studyInstanceUid: studyUid,
    dicomPatientName: "QUISPE^ROSA",
    modality: "CT",
    capturedAt: new Date(Date.now() - 20 * 86_400_000),
    source: DEMO_CBCT.credit,
    toothNumbers: [36, 37],
    sliceCount: slices.length,
    voxelMm: volume.voxelMm,
    files: slices.map((bytes, k) => ({
      sopInstanceUid: `${root}.4.${k + 1}`,
      seriesInstanceUid: seriesUid,
      sizeBytes: bytes.byteLength,
    })),
  })
  const documentId = started.document.id
  const pending = await pendingImagingFiles(db, ORG_A, rosaPatientId, documentId)
  for (const file of pending) {
    await storage.putAttachmentAt?.(file.storageKey, slices[file.index]!, "application/dicom")
  }
  await markImagingFilesUploaded(
    db,
    ORG_A,
    ANA_ID,
    rosaPatientId,
    documentId,
    pending.map((file) => file.index),
  )
  // Miniatura: el corte a la altura de los dientes (un tercio desde abajo), con el contraste del corte.
  const k = Math.floor(volume.nz * 0.3)
  const cut = volume.data.subarray(k * plane, (k + 1) * plane)
  const sorted = Array.from(cut).sort((a, b) => a - b)
  const low = sorted[Math.floor(sorted.length * 0.05)] ?? 0
  const high = sorted[Math.floor(sorted.length * 0.998)] ?? 4095
  const gray = Buffer.from(
    Array.from(cut, (v) =>
      Math.max(0, Math.min(255, Math.round(((v - low) / Math.max(1, high - low)) * 255))),
    ),
  )
  const thumb = await sharp(gray, { raw: { width: volume.nx, height: volume.ny, channels: 1 } })
    .resize(320)
    .webp()
    .toBuffer()
  const thumbRef = await storage.putPatientDocument({
    orgId: ORG_A,
    patientId: rosaPatientId,
    bytes: thumb,
    contentType: "image/webp",
    ext: "webp",
  })
  await setImagingThumbnail(db, ORG_A, rosaPatientId, documentId, thumbRef.objectKey, { replace: true })
}
// Una imagen subida al paciente equivocado se retira con motivo; no se borra.
const erradaRef = await putDemoImage(rosaPatientId, DEMO_IMAGES.periapicalRadiolucidez)
if (erradaRef) {
  const errada = await registerPatientDocument(db, ORG_A, ANA_ID, rosaPatientId, {
    category: "radiografia",
    label: "[DEMO] Periapical de otro paciente",
    storageKey: erradaRef.objectKey,
    contentType: erradaRef.mimeType,
    sizeBytes: erradaRef.size,
    thumbnailKey: erradaRef.thumbnailKey,
    imageType: "periapical",
    source: DEMO_IMAGES.periapicalRadiolucidez.credit,
  })
  await retirePatientDocument(db, ORG_A, ANA_ID, rosaPatientId, errada.id, {
    reason: "Subida al paciente equivocado",
  })
}
// Un informe suelto en PDF: no es imagen ni consentimiento, así que Documentos
// lo muestra en «Otros archivos» y lo abre en el mismo visor (issue 149).
{
  const pdf = await PDFDocument.create()
  const sheet = pdf.addPage([595, 842])
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  sheet.drawText("Informe de laboratorio (demostración)", { x: 56, y: 770, size: 16, font })
  sheet.drawText("Hemograma y coagulación previos a la exodoncia: dentro de rangos.", {
    x: 56,
    y: 740,
    size: 11,
    font,
  })
  const bytes = Buffer.from(await pdf.save())
  const ref = await storage.putPatientDocument({
    orgId: ORG_A,
    patientId: rosaPatientId,
    bytes,
    contentType: "application/pdf",
    ext: "pdf",
  })
  await registerPatientDocument(db, ORG_A, ANA_ID, rosaPatientId, {
    category: "informe",
    label: "[DEMO] Informe de laboratorio previo a la exodoncia",
    storageKey: ref.objectKey,
    contentType: ref.mimeType,
    sizeBytes: bytes.byteLength,
    // El laboratorio lo emitió hace 6 días: la historia lo pone ese día, no el de subida.
    capturedAt: new Date(Date.now() - 6 * 86_400_000),
    source: "Laboratorio de demostración",
  })
}
// La historia que trajo de otra clínica, escaneada: lleva la fecha de su última anotación,
// así la Historia la pone hace dos años y dice cuándo se subió. Se corrigió una vez la fecha
// (el año estaba mal): «Cambios del archivo» guarda la anterior con el motivo.
{
  const pdf = await PDFDocument.create()
  const font = await pdf.embedFont(StandardFonts.Helvetica)
  const lines = [
    "Historia clínica odontológica (copia de otra clínica, demostración)",
    "Primera consulta: caries en 16 y 26, profilaxis.",
    "Resina en 16. Control sin novedad.",
    "Endodoncia de 36 en tres sesiones; corona de 36.",
    "Última anotación: control anual, periapical de 36 sin lesión.",
  ]
  const sheet = pdf.addPage([595, 842])
  lines.forEach((text, i) => sheet.drawText(text, { x: 56, y: 770 - i * 24, size: i === 0 ? 14 : 11, font }))
  const bytes = Buffer.from(await pdf.save())
  const ref = await storage.putPatientDocument({
    orgId: ORG_A,
    patientId: rosaPatientId,
    bytes,
    contentType: "application/pdf",
    ext: "pdf",
  })
  const lastNote = new Date(Date.now() - 730 * 86_400_000)
  const previous = await registerPatientDocument(db, ORG_A, ANA_ID, rosaPatientId, {
    category: "informe",
    label: "[DEMO] Historia de la clínica anterior",
    storageKey: ref.objectKey,
    contentType: ref.mimeType,
    sizeBytes: bytes.byteLength,
    capturedAt: new Date(lastNote.getTime() - 365 * 86_400_000),
    source: "Clínica anterior (demostración)",
  })
  await correctDocumentContext(db, ORG_A, ANA_ID, rosaPatientId, previous.id, {
    expectedVersion: previous.contextVersion,
    capturedAt: lastNote,
    dateReason: "Puse el año equivocado: la última anotación es de un año después.",
  })
}
// Cierre con datos útiles: evolución e indicaciones. Lo que sigue lo dice el plan.
await updateEncounterDraft(db, ORG_A, ANA_ID, rosaPatientId, draft.id, {
  evolution: "Obturación de pieza 36 sin complicaciones; endodoncia de 46 programada.",
  indications: "Higiene con cepillo suave, control en 7 días; acudir si hay dolor.",
})
// Solo el aceptado se realiza; conserva el vínculo atención-plan.
await addEncounterProcedure(db, ORG_A, ANA_ID, rosaPatientId, draft.id, {
  toothNumber: 36,
  diagnosisCode: DX.caries,
  planItemId: obt36.id,
})
// El cierre cobra el acto ejecutado (cargo automático, una sola vez).
// La semilla dice qué controles cumple la firma (ADR 0152): ninguno.
const cierreRosa = await finalizeEncounter(db, ORG_A, ANA_ID, rosaPatientId, draft.id, { followUpIds: [] })
await addEncounterAddendum(db, ORG_A, ANA_ID, rosaPatientId, draft.id, {
  text: "Adenda demo: la paciente toleró bien la obturación; sin sangrado posterior.",
})
// El cierre de su evaluación firmó solo el odontograma «Inicio del plan de
// tratamiento» (clínica de Perú, NTS 188); el botón «Firmar odontograma» queda
// para lo judicial, lo personal y el reingreso: Rosa pidió una copia firmada.
if ((cierreRosa.odontogram as DentalFinalizeParts["odontogram"])?.purpose !== "initial")
  throw new Error("El cierre de Rosa debía firmar el odontograma de inicio del plan")
await createOdontogramAssessment(db, ORG_A, ANA_ID, rosaPatientId, {
  purpose: "personal",
  observations: "Copia firmada que pidió la paciente para su seguro.",
})
// Sus dos odontogramas firmados quedan guardados como papel emitido, como al firmarlos en
// la clínica: el PDF que se ve, se imprime y va en la copia de su historia, con su QR. La
// dirección del QR y su clave son las de la API; sin ellas no se guarda (quedaría sin QR
// para siempre) y se guarda la primera vez que se abra.
if (process.env.WEB_URL && process.env.COOKIE_DOMAIN) {
  configurePublicLinks({ webURL: process.env.WEB_URL, cookieDomain: process.env.COOKIE_DOMAIN })
  configureDocumentChecks(secretsKey)
  configureDocumentLogos(storage)
  for (const signed of await listOdontogramAssessments(db, ORG_A, rosaPatientId))
    await signedOdontogramPaper(db, ORG_A, rosaPatientId, signed.id, storage)
  configurePublicLinks(null)
  configureDocumentChecks(null)
  configureDocumentLogos(null)
}
await addClinicalNote(db, ORG_A, ANA_ID, rosaPatientId, {
  note: "Control post-obturación: sin dolor, oclusión estable. Pendiente endodoncia pieza 46.",
})

// Alternativas excluyentes para pieza 46 (mismo plan, nueva atención borrador:
// la indicación solo nace de una atención abierta).
const evaluacion46 = await createEncounter(db, ORG_A, ANA_ID, rosaPatientId, {
  reason: "Evaluación de alternativas pieza 46",
})
// La obturación de la 36 es de una sesión y ya se hizo: aquí no se registra
// otra (decía «2 de 1 sesión», QA del 6 nov, D4). Las varias sesiones las
// ejercita la endodoncia de la 46, prevista en dos.
if (docRx) {
  await correctDocumentContext(db, ORG_A, ANA_ID, rosaPatientId, docRx.id, {
    expectedVersion: 2,
    planItemId: obt36.id,
  })
}
// Dos opciones en un mismo presupuesto (decisión 13): la 46 se arregla con una
// resina o con una corona, y Rosa elige una. La B nace como copia de la A y se
// cambia lo que hace falta; cada una con su total, nunca sumadas. La limpieza va
// en los dos caminos (ADR 0153): se puede aceptar sin elegir. Queda enviado,
// esperando que elija; el plan muestra la 46 «por decidir entre dos caminos».
const resinaOpcion46 = await addPlanItem(db, ORG_A, ANA_ID, rosaPatientId, {
  serviceId: serviceIdA("OBTURACION"),
  planId: planRestaurador.id,
  sourceEncounterId: evaluacion46.id,
  toothNumber: 46,
  detail: "Restauración con resina pieza 46",
})
const coronaOpcion46 = await addPlanItem(db, ORG_A, ANA_ID, rosaPatientId, {
  serviceId: serviceIdA("CORONA"),
  planId: planRestaurador.id,
  sourceEncounterId: evaluacion46.id,
  toothNumber: 46,
  detail: "Corona cerámica pieza 46",
})
const limpiezaComun46 = await addPlanItem(db, ORG_A, ANA_ID, rosaPatientId, {
  serviceId: serviceIdA("LIMPIEZA"),
  planId: planRestaurador.id,
  sourceEncounterId: evaluacion46.id,
  detail: "Limpieza antes de restaurar",
})
const opciones46 = await createBudget(db, ORG_A, ANA_ID, rosaPatientId, {
  planId: planRestaurador.id,
  itemIds: [limpiezaComun46.id, resinaOpcion46.id],
  title: "Restauración definitiva pieza 46",
  notes: "Dos caminos para la 46: elige uno.",
})
const conCorona = await duplicateBudgetOption(
  db,
  ORG_A,
  ANA_ID,
  rosaPatientId,
  opciones46.id,
  opciones46.options[0]!.id,
)
const opcionB = conCorona.options[1]!.id
await removeBudgetItems(db, ORG_A, ANA_ID, rosaPatientId, opciones46.id, {
  itemIds: [resinaOpcion46.id],
  optionId: opcionB,
})
await addBudgetItems(db, ORG_A, ANA_ID, rosaPatientId, opciones46.id, {
  itemIds: [coronaOpcion46.id],
  optionId: opcionB,
})
// La propuesta recomienda la corona: la marca tiene que decir lo mismo, porque es
// la que Rosa ve marcada en su enlace y en el PDF (ninguna nace recomendada).
await recommendBudgetOption(db, ORG_A, ANA_ID, rosaPatientId, opciones46.id, opcionB)
await updateBudgetPresentation(
  db,
  ORG_A,
  ANA_ID,
  rosaPatientId,
  opciones46.id,
  {
    findings:
      "Tras la endodoncia, el molar 46 necesita una restauración definitiva. Hay dos caminos para protegerlo.",
    proposal: "Le recomendamos la corona: es lo que mejor protege un molar con endodoncia.",
    options: [
      {
        optionId: conCorona.options[0]!.id,
        name: "Restaurar con resina",
        pros: "Es de menor costo y se resuelve en una sola visita.",
        cons: "Un molar con endodoncia queda frágil: la resina protege menos y puede fracturarse.",
      },
      {
        optionId: opcionB,
        name: "Proteger con corona",
        pros: "Cubre todo el diente y es lo que mejor lo protege de una fractura.",
        cons: "Cuesta más y lleva varias visitas, porque el laboratorio la fabrica.",
      },
    ],
  },
  { clinicalAccess: true },
)
await deliverBudget(db, ORG_A, ANA_ID, rosaPatientId, opciones46.id)

// El cierre clínico requiere atención finalizada, no una reserva retrospectiva.
// Lo indicó en esa atención, que ya está firmada: la semilla escribe el vínculo
// aparte, porque el equipo solo indica en una atención abierta.
const controlObt = await createFollowUp(db, ORG_A, ANA_ID, rosaPatientId, {
  kind: "tratamiento",
  planItemId: obt36.id,
  title: "Control post-obturación pieza 36",
  instructions: "Verificar oclusión y sensibilidad.",
  dueAt: tomorrowIso(),
})
await db
  .update(clinicalFollowUp)
  .set({ originEncounterId: draft.id })
  .where(and(eq(clinicalFollowUp.id, controlObt.id), eq(clinicalFollowUp.organizationId, ORG_A)))
await completeFollowUp(db, ORG_A, ANA_ID, rosaPatientId, controlObt.id, {
  encounterId: draft.id,
  outcome: "Sin dolor; oclusión estable.",
})
await createFollowUp(db, ORG_A, ANA_ID, rosaPatientId, {
  kind: "mantenimiento",
  title: "Profilaxis semestral",
  instructions: "Recordar higiene con cepillo suave.",
  dueAt: tomorrowIso(),
})
const controlEndo = await createFollowUp(db, ORG_A, ANA_ID, rosaPatientId, {
  kind: "tratamiento",
  planItemId: endo46.id,
  title: "Control endodoncia pieza 46",
  dueAt: tomorrowIso(),
})
await cancelFollowUp(db, ORG_A, ANA_ID, rosaPatientId, controlEndo.id, {
  reason: "Se reprogramará tras la primera sesión de endodoncia.",
})

// Su portal (ADR 0156): Rosa ve sus radiografías informadas, sus recetas (la
// anulada, marcada) y sus papeles; la foto intraoral se ocultó con «No mostrar
// en su portal» y la periapical sin informe todavía no se ve.
{
  const [foto] = await db
    .select({ id: patientDocument.id })
    .from(patientDocument)
    .where(
      and(
        eq(patientDocument.organizationId, ORG_A),
        eq(patientDocument.patientId, rosaPatientId),
        eq(patientDocument.label, "[DEMO] Foto intraoral lateral derecha"),
      ),
    )
    .limit(1)
  if (foto) await setDocumentPortalVisibility(db, ORG_A, ANA_ID, rosaPatientId, foto.id, { hidden: true })
}

// Recetas inmutables: una vigente ligada al tratamiento y una anulada con
// motivo (la alergia a penicilina de Rosa obliga a retirar amoxicilina).
await createPrescription(db, ORG_A, ANA_ID, rosaPatientId, {
  planItemId: obt36.id,
  notes: "Solo si aparece dolor no controlado.",
  diagnosisCode: DX.caries,
  items: [
    {
      genericName: "ibuprofeno",
      strength: "400 mg",
      dosageForm: "tableta",
      dose: "1 tableta",
      route: "oral",
      frequency: "Cada 8 horas",
      duration: "3 días",
      quantity: 9,
      instructions: "Tomar con alimentos.",
    },
  ],
})
// Se emitió pese al aviso de alergia, con su motivo, y se anula: queda la traza.
const recetaAnulada = await createPrescription(db, ORG_A, ANA_ID, rosaPatientId, {
  acknowledgeAllergies: true,
  allergyOverrideReason: "Dijo que la tolera; se revisará con ella",
  items: [
    {
      genericName: "amoxicilina",
      strength: "500 mg",
      dosageForm: "cápsula",
      dose: "1 cápsula",
      route: "oral",
      frequency: "Cada 8 horas",
      duration: "7 días",
      quantity: 21,
    },
  ],
})
await cancelPrescription(db, ORG_A, ANA_ID, rosaPatientId, recetaAnulada.id, {
  reason: "Alergia a penicilina registrada; se retira la prescripción.",
})

// Cobro parcial y adelanto con devolución: todos pasan por el mismo servicio de caja.
const cargoObt = cierreRosa.charges[0]
if (!cargoObt) throw new Error("El cierre no generó el cargo de la obturación")
await createCharge(db, ORG_A, ANA_ID, rosaPatientId, {
  branchId: miraflores.id,
  description: "Control post-obturación",
  amountCents: 5000,
  currency: "PEN",
})
const rosaSelfContactId = contactIdByName.get("Rosa Quispe")!
await db.transaction(async (tx) => {
  const methods = await listPaymentMethods(tx, ORG_A)
  const wallet = methods.find((method) => method.name === "Yape")
  const cash = methods.find((method) => method.typeCode === "10")
  if (!wallet || !cash) throw new Error("Faltan medios de pago de la clínica demo")
  await collectCharge(tx, ORG_A, ANA_ID, rosaPatientId, {
    branchId: miraflores.id,
    payerContactId: rosaSelfContactId,
    chargeIds: [cargoObt.id],
    requestId: "50206010-0000-4000-8000-000000000003",
    payments: [{ paymentMethodId: wallet.id, amountCents: 10000, reference: "YAPE-SEED-001" }],
  })
  await collectCharge(tx, ORG_A, ANA_ID, rosaPatientId, {
    branchId: miraflores.id,
    advanceCents: 5000,
    requestId: "50206010-0000-4000-8000-000000000004",
    payments: [{ paymentMethodId: cash.id, amountCents: 5000 }],
  })
  await refundCredit(tx, ORG_A, ANA_ID, rosaPatientId, {
    branchId: miraflores.id,
    amountCents: 2000,
    paymentMethodId: cash.id,
    reason: "Devolución parcial del adelanto solicitada por la paciente.",
  })
})

// Responsabilidad: Rosa es titular económica de su propia cuenta.
await grantResponsibility(db, ORG_A, ANA_ID, rosaPatientId, {
  contactId: rosaSelfContactId,
  kind: "responsable_economico",
  startsAt: new Date().toISOString().slice(0, 10),
  notes: "Titular de la cuenta del paciente.",
})

const elenaPatientId = patientIdByName.get("Elena Huamán")!
await savePatientHealth(db, ORG_A, ANA_ID, elenaPatientId, {
  expectedRevision: 0,
  reviewStatus: { allergies: "recorded", conditions: "unknown", medications: "unknown" },
  allergies: [{ substance: "Látex", reaction: "Enrojecimiento", severity: "leve" }],
  conditions: [],
  medications: [],
})
await addClinicalNote(db, ORG_A, ANA_ID, elenaPatientId, {
  note: "Control de rutina sin hallazgos",
})
// Plan de Elena + presupuesto en borrador (sin presentar): ejercita el estado inicial.
const elenaEval = await createEncounter(db, ORG_A, ANA_ID, elenaPatientId, {
  reason: "Control de rutina",
})
await addEncounterDiagnosis(db, ORG_A, ANA_ID, elenaPatientId, elenaEval.id, {
  diagnosisCode: DX.dentalExam,
  diagnosisType: "confirmed",
})
const elenaPlan = await createTreatmentPlan(db, ORG_A, ANA_ID, elenaPatientId, {
  title: "Plan profilaxis",
  originEncounterId: elenaEval.id,
})
const elenaItem = await addPlanItem(db, ORG_A, ANA_ID, elenaPatientId, {
  serviceId: serviceIdA("LIMPIEZA"),
  planId: elenaPlan.id,
  sourceEncounterId: elenaEval.id,
  detail: "Limpieza dental (profilaxis)",
})
const elenaBudget = await createBudget(db, ORG_A, ANA_ID, elenaPatientId, {
  planId: elenaPlan.id,
  itemIds: [elenaItem.id],
  title: "Plan profilaxis",
})
await db.transaction((tx) =>
  adjustBudgetLines(tx, ORG_A, ANA_ID, elenaPatientId, elenaBudget.id, {
    lines: [
      {
        planItemId: elenaItem.id,
        priceCents: 10000,
        reason: "Precio acordado para la demostración",
      },
    ],
  }),
)
// Ningún borrador queda abandonado (decisión 12): el de Elena quedó armado ayer
// y nadie lo envió, así que hoy le sale a recepción en «Te espera».
await db
  .update(treatmentBudget)
  .set({ createdAt: daysAgo(1) })
  .where(eq(treatmentBudget.id, elenaBudget.id))
// «Armado» es cuando entró su último tratamiento: también ayer.
await db
  .update(treatmentBudgetItem)
  .set({ createdAt: daysAgo(1) })
  .where(eq(treatmentBudgetItem.budgetId, elenaBudget.id))

// Lucía (tablero 3): la Dra. Ana encontró caries en la 16, la 26 y la 36 e
// indicó una resina en cada una, S/ 180 por pieza. Al firmar la evaluación
// quedó armado el presupuesto; se le envió y respondió «la 16 y la 26 ahora, la
// 36 después» (Aceptó 2 de 3). Lo aceptado se agendó en su cita de hoy, que lo
// trae a la atención.
const luciaPatientId = patientIdByName.get("Lucía Fernández")!
// Su Historia (tablero 1, ADR 0035) muestra también una atención anulada con su
// motivo y la radiografía que se pidió en la evaluación, como hechos.
const luciaPorError = await createEncounter(db, ORG_A, ANA_ID, luciaPatientId, {
  reason: "Consulta",
  branchId: miraflores.id,
})
await voidEncounter(db, ORG_A, ANA_ID, luciaPatientId, luciaPorError.id, {
  reason: "Abierta por error",
})
const luciaEval = await createEncounter(db, ORG_A, ANA_ID, luciaPatientId, {
  reason: "Evaluación: molestia al masticar",
  branchId: miraflores.id,
})
// Panel de la pieza (tablero 4): hallazgo, su CIE-10 (que es el diagnóstico de
// la atención) y la resina, que va a su plan abierto, en un solo paso por pieza.
const luciaResinas: Record<number, string> = {}
for (const tooth of [16, 26, 36]) {
  const panel = await registerToothFinding(db, ORG_A, ANA_ID, luciaPatientId, {
    encounterId: luciaEval.id,
    toothNumbers: [tooth],
    condition: "caries",
    surfaces: ["occlusal"],
    details: { variant: "dentin" },
    diagnosis: { diagnosisCode: DX.caries, diagnosisType: "confirmed" },
    treatment: { serviceId: resinaCpmsA.id },
  })
  luciaResinas[tooth] = panel.planItems[0]!.id
}
await updateEncounterDraft(db, ORG_A, ANA_ID, luciaPatientId, luciaEval.id, {
  evolution: "Caries oclusal en 16, 26 y 36; se indican resinas.",
})
await createClinicalOrder(db, ORG_A, ANA_ID, {
  kind: "imagen",
  patientId: luciaPatientId,
  encounterId: luciaEval.id,
  title: "Radiografía panorámica",
  recipient: "Centro de imágenes",
  diagnosisCode: DX.caries,
})
const cierreLucia = await finalizeEncounter(db, ORG_A, ANA_ID, luciaPatientId, luciaEval.id, { followUpIds: [] })
if (!cierreLucia.budget) throw new Error("La evaluación de Lucía debía dejar armado su presupuesto")
// Al firmar, el odontograma quedó firmado como «Inicio del plan de tratamiento».
if ((cierreLucia.odontogram as DentalFinalizeParts["odontogram"])?.purpose !== "initial")
  throw new Error("La evaluación de Lucía debía firmar el odontograma de inicio del plan")
await deliverBudget(db, ORG_A, ANA_ID, luciaPatientId, cierreLucia.budget.id)
await decideBudget(db, ORG_A, ANA_ID, luciaPatientId, cierreLucia.budget.id, {
  decisions: [
    { planItemId: luciaResinas[16]!, decision: "aceptado" },
    { planItemId: luciaResinas[26]!, decision: "aceptado" },
    { planItemId: luciaResinas[36]!, decision: "pospuesto" },
  ],
  decisionNote: "Respondió por WhatsApp: la 16 y la 26 ahora, la 36 después.",
})

// Periodontograma (issue 49): Carlos Paredes, con la visita inicial y la
// reevaluación tras el raspado, como en el lienzo (tableros 4 y 11).
await seedPeriodontalCase(db, {
  orgId: ORG_A,
  professionalUserId: ANA_ID,
  patientId: patientIdByName.get("Carlos Paredes")!,
  branchId: miraflores.id,
  daysAgo,
})

// Odontograma con raíz (mesa del 23 nov): lo que se ve en la vista de frente, en una atención
// firmada de otro día. Mario trae los arreglos de un adulto (la 15 con conducto, perno y corona; el
// implante de la 36 con su corona; el puente de la 44 a la 46) y lo que no está bien (la 48
// impactada, la raíz que quedó de la 18, la 17 que se mueve, una caries en la 26). Valentina, de 8
// años y en dentición mixta, trae un golpe en los incisivos (la 11 intruida, la 21 fracturada), la
// pulpotomía de la 85 y una caries en la 75.
type DemoFinding = Omit<Parameters<typeof addOdontogramEntries>[4], "encounterId">
const signedVisitWith = async (patientId: string, days: number, reason: string, evolution: string, findings: DemoFinding[]) => {
  const visit = await createEncounter(db, ORG_A, ANA_ID, patientId, { reason, branchId: miraflores.id })
  await db.update(encounter).set({ startedAt: daysAgo(days) }).where(eq(encounter.id, visit.id))
  for (const finding of findings)
    await addOdontogramEntries(db, ORG_A, ANA_ID, patientId, { ...finding, encounterId: visit.id })
  // Firmar pide al menos un diagnóstico con su tipo: el de cada hallazgo que lo trae, confirmado.
  for (const finding of findings)
    if (finding.diagnosisCode)
      await addEncounterDiagnosis(db, ORG_A, ANA_ID, patientId, visit.id, {
        diagnosisCode: finding.diagnosisCode,
        diagnosisType: "confirmed",
        toothNumber: finding.toothNumber,
        ...(finding.surfaces?.length ? { surfaces: finding.surfaces } : {}),
      })
  await updateEncounterDraft(db, ORG_A, ANA_ID, patientId, visit.id, { evolution })
  // La semilla dice qué controles cumple la firma (ADR 0152): ninguno.
  await finalizeEncounter(db, ORG_A, ANA_ID, patientId, visit.id, { followUpIds: [] })
  // Lo anotado, del día de la visita: así «Ver estado al» muestra ese día (QA del 23 nov). La firma
  // queda de hoy: una atención cerrada no se modifica.
  await db.update(odontogramEntry).set({ createdAt: daysAgo(days) }).where(eq(odontogramEntry.encounterId, visit.id))
}
const mario = await createPatient(db, ORG_A, ANA_ID, {
  displayName: "Mario Castillo Vargas",
  givenNames: "Mario",
  familyName: "Castillo Vargas",
  docType: "DNI",
  docNumber: "70090840",
  birthDate: "1972-02-14",
  sex: "M",
  phone: "+51987650740",
  registeredBranchId: miraflores.id,
})
await signedVisitWith(
  mario.id,
  20,
  "Evaluación general: quiere saber cómo están sus arreglos",
  "Pieza 15 con tratamiento de conducto, perno y corona metalcerámica en buen estado. Implante en la 36 con su corona y puente de la 44 a la 46, bien adaptados. 48 impactada, remanente radicular de la 18 y movilidad grado 2 en la 17. Caries oclusal en la 26.",
  [
    { toothNumber: 15, condition: "root_canal_treatment", details: { variant: "root_canal", quality: "good" } },
    { toothNumber: 15, condition: "post_and_core", details: { quality: "good" } },
    { toothNumber: 15, condition: "crown", details: { variant: "metal_ceramic", quality: "good" } },
    { toothNumber: 36, condition: "implant", details: { quality: "good" } },
    { toothNumber: 36, condition: "crown", details: { variant: "metal_ceramic", quality: "good" } },
    {
      toothNumber: 44,
      condition: "fixed_partial_denture",
      details: { relatedTeeth: [44, 45, 46], abutmentTeeth: [44, 46], quality: "good" },
    },
    { toothNumber: 48, condition: "impaction" },
    { toothNumber: 18, condition: "root_remnant" },
    { toothNumber: 17, condition: "pathological_mobility", details: { grade: 2 } },
    { toothNumber: 26, condition: "caries", surfaces: ["occlusal"], details: { variant: "dentin" }, diagnosisCode: DX.caries },
  ],
)
// Su madre, Carmen, es su representante legal desde el alta, como Rosa con Pedro.
const carmenRios = await createContact(db, ORG_A, {
  displayName: "Carmen Ríos Paredes",
  givenNames: "Carmen",
  familyName: "Ríos Paredes",
  phone: "+51987650741",
})
const valentina = await db.transaction((tx) =>
  registerPatient(
    tx,
    ORG_A,
    { kind: "internal", userId: ANA_ID, contactId: carmenRios.id },
    {
      submissionId: randomUUID(),
      answers: {
        demographics: {
          displayName: "Valentina Ríos",
          givenNames: "Valentina",
          familyName: "Ríos",
          birthDate: "2018-03-15",
          sex: "F",
          docType: "DNI",
          docNumber: "79012388",
        },
        respondent: "representative",
        representative: {
          displayName: "Carmen Ríos Paredes",
          relationship: "guardian",
          relationshipDetail: "Madre",
          phone: "+51987650741",
          docType: "DNI",
          docNumber: "45678966",
        },
        privacyAccepted: false,
      },
      contacts: [
        {
          contactId: carmenRios.id,
          relationship: "guardian",
          relationshipDetail: "Madre",
          kinship: "MTH",
          isPreferred: true,
        },
      ],
    },
  ),
)
await signedVisitWith(
  valentina.id,
  9,
  "Se golpeó los dientes de adelante en el colegio",
  "Dentición mixta. Pieza 11 intruida y fractura de la 21 tras el golpe. Pulpotomía de la 85 en buen estado. Caries oclusal en la 75.",
  [
    { toothNumber: 11, condition: "intruded_tooth" },
    {
      toothNumber: 21,
      condition: "fracture",
      details: {
        // El tipo de la fractura (lienzo del 24 nov): de esmalte y dentina, sin la pulpa expuesta.
        variant: "enamel_dentin",
        drawing: [
          [
            [30, 18],
            [70, 32],
          ],
        ],
      },
    },
    { toothNumber: 85, condition: "pulpotomy", details: { quality: "good" } },
    { toothNumber: 75, condition: "caries", surfaces: ["occlusal"], details: { variant: "dentin" }, diagnosisCode: DX.caries },
  ],
)

// --- Volumen para paginación: 40 contactos+pacientes con nombres de verdad
// (la demo se muestra en ventas: nada de «Paciente 01»).
const PAGINACION_NOMBRES = [
  "Andrea",
  "Bruno",
  "Camila",
  "Diego",
  "Fiorella",
  "Gonzalo",
  "Héctor",
  "Isabel",
]
const PAGINACION_APELLIDOS = [
  "Alvarado Ríos",
  "Cárdenas Soto",
  "Espinoza Luna",
  "Gutiérrez Paz",
  "Medina Rojas",
]
for (let i = 0; i < 40; i++) {
  const given = PAGINACION_NOMBRES[i % PAGINACION_NOMBRES.length]!
  const family = PAGINACION_APELLIDOS[Math.floor(i / PAGINACION_NOMBRES.length)]!
  const name = `${given} ${family}`
  const created = await createContact(db, ORG_A, { displayName: name })
  await createPatient(db, ORG_A, ANA_ID, {
    displayName: name,
    givenNames: given,
    familyName: family,
    contacts: [{ contactId: created.id, relationship: "self", isPreferred: true }],
    phone: `+5194${String(3_100_000 + i * 7_919).padStart(7, "0")}`,
  })
}

// --- «Nueva conversación» y «Reservar cita» desde «Contexto» (ADR 0027): alguien
// que recepción anotó por teléfono, todavía sin WhatsApp ni ficha de paciente.
const carmen = await createContact(db, ORG_A, {
  displayName: "Carmen Huamán",
  phone: "+51987654100",
})

// --- Una persona, una página (ADR 0029): Carmen está «Por registrar» y tiene
// una nota de recepción; Martín Salas no es paciente, es el responsable de su
// hija Sofía (menor), que sí lo es: su página dice «Responsable de Sofía Salas»
// y la de ella, «Habla por ella: Martín Salas».
await createContactNote(
  db,
  ORG_A,
  carmen.id,
  { body: "Llamó para preguntar por blanqueamiento; prefiere la tarde." },
  { userId: ANA_ID },
)

// --- Lo repetido: personas, citas y dinero (fase 4, paso 7b-2) ---
// Carmen Huamán tiene su teléfono en «Teléfono», pero nadie lo marcó como su
// WhatsApp (decisión 23, caso 2): su página dice «Aún no es su WhatsApp» con
// «Usarlo como su WhatsApp». Rosa Quispe debe S/ 50 y tiene S/ 30 a favor del
// adelanto que se le devolvió en parte (decisión 22): «Saldo: S/ 20» y, en
// Caja, «Aplicar lo que tiene a favor» deja ver lo que falta. El presupuesto
// «Restauración definitiva pieza 46» tiene dos opciones: Reportes cuenta la
// recomendada, nunca la suma (G1).
// Una madre registra a sus dos hijos con su mismo DNI: es la misma persona,
// representante legal de los dos (G2).
const hijoVargas = (
  displayName: string,
  givenNames: string,
  birthDate: string,
  docNumber: string,
) =>
  db.transaction((tx) =>
    registerPatient(
      tx,
      ORG_A,
      { kind: "internal", userId: ANA_ID },
      {
        submissionId: randomUUID(),
        answers: {
          demographics: {
            displayName,
            givenNames,
            familyName: "Vargas",
            birthDate,
            docType: "DNI",
            docNumber,
          },
          respondent: "representative",
          representative: {
            displayName: "Gabriela Vargas Soto",
            relationship: "guardian",
            relationshipDetail: "Madre",
            phone: "+51987650500",
            docType: "DNI",
            docNumber: "45123987",
          },
          privacyAccepted: false,
        },
      },
    ),
  )
await hijoVargas("Thiago Vargas", "Thiago", "2015-03-10", "78123401")
await hijoVargas("Valeria Vargas", "Valeria", "2019-08-22", "78123402")
// Buscador rápido (ADR 0066): «maria» trae a varias Marías, cada una con lo
// suyo; madre e hija comparten el 987 111 222 y aparecen las dos; «bruxismo»
// encuentra la atención de una de ellas (solo para quien ve la historia).
const mariaPaz = await createPatient(db, ORG_A, ANA_ID, {
  displayName: "María Luisa Paz",
  givenNames: "María Luisa",
  familyName: "Paz",
  birthDate: "1991-05-14",
  phone: "+51987111222",
  registeredBranchId: miraflores.id,
})
const luciaPaz = await createPatient(db, ORG_A, ANA_ID, {
  displayName: "Lucía Paz",
  givenNames: "Lucía",
  familyName: "Paz",
  birthDate: "2016-09-02",
  phone: "+51987111222",
  registeredBranchId: miraflores.id,
})
// Su periapical real: la 75 temporal y las coronas en formación de 35, 36 y 37.
{
  const ref = await putDemoImage(luciaPaz.id, DEMO_IMAGES.periapicalNino)
  if (ref) {
    await registerPatientDocument(db, ORG_A, ANA_ID, luciaPaz.id, {
      category: "radiografia",
      label: "[DEMO] Periapical de la 75",
      storageKey: ref.objectKey,
      contentType: ref.mimeType,
      sizeBytes: ref.size,
      thumbnailKey: ref.thumbnailKey,
      imageType: "periapical",
      capturedAt: new Date(Date.now() - 30 * 86_400_000),
      source: DEMO_IMAGES.periapicalNino.credit,
      reportStatus: "informado",
      toothNumbers: [75, 36],
    })
  }
}
await createPatient(db, ORG_A, ANA_ID, {
  displayName: "María Quispe Huamán",
  givenNames: "María",
  familyName: "Quispe Huamán",
  birthDate: "1964-01-20",
  registeredBranchId: miraflores.id,
})
await createEncounter(db, ORG_A, ANA_ID, mariaPaz.id, {
  reason: "Bruxismo nocturno: se indica placa de descarga",
  branchId: miraflores.id,
})
// Una ortodoncia que se cobra por sesión (12 controles de S/ 100), aceptada, con
// un adelanto de S/ 500 y una devolución de S/ 100: el portal dice los mismos
// montos que Caja (tratamiento aceptado S/ 1 200, pagado S/ 400). Su número no
// tiene WhatsApp: un mensaje rebotó (decisión 23, caso 1).
const marco = await createPatient(db, ORG_A, ANA_ID, {
  displayName: "Marco Torres",
  givenNames: "Marco",
  familyName: "Torres",
  birthDate: "1994-02-11",
  phone: "+51987650600",
  registeredBranchId: miraflores.id,
})
// Con su nombre, para su cita de la Agenda (abajo).
patientIdByName.set("Marco Torres", marco.id)
const marcoEval = await createEncounter(db, ORG_A, ANA_ID, marco.id, {
  reason: "Evaluación de ortodoncia",
  branchId: miraflores.id,
})
const marcoPlan = await createTreatmentPlan(db, ORG_A, ANA_ID, marco.id, {
  title: "Ortodoncia",
  originEncounterId: marcoEval.id,
})
const marcoCtrl = await addPlanItem(db, ORG_A, ANA_ID, marco.id, {
  serviceId: serviceIdA("ORTODONCIA_CTRL"),
  planId: marcoPlan.id,
  sourceEncounterId: marcoEval.id,
  detail: "Controles de ortodoncia",
})
const marcoBudget = await createBudget(db, ORG_A, ANA_ID, marco.id, {
  planId: marcoPlan.id,
  itemIds: [marcoCtrl.id],
  title: "Ortodoncia por sesiones",
})
await db.transaction((tx) =>
  adjustBudgetLines(tx, ORG_A, ANA_ID, marco.id, marcoBudget.id, {
    lines: [{ planItemId: marcoCtrl.id, sessionsPlanned: 12 }],
  }),
)
await deliverBudget(db, ORG_A, ANA_ID, marco.id, marcoBudget.id)
await decideBudget(db, ORG_A, ANA_ID, marco.id, marcoBudget.id, {
  decisions: [{ planItemId: marcoCtrl.id, decision: "aceptado" }],
})
await db.transaction(async (tx) => {
  const methods = await listPaymentMethods(tx, ORG_A)
  const cash = methods.find((method) => method.typeCode === "10")
  if (!cash) throw new Error("Falta el efectivo en los medios de pago de la clínica demo")
  await collectCharge(tx, ORG_A, ANA_ID, marco.id, {
    branchId: miraflores.id,
    advanceCents: 50000,
    requestId: "50206010-0000-4000-8000-000000000106",
    payments: [{ paymentMethodId: cash.id, amountCents: 50000 }],
  })
  await refundCredit(tx, ORG_A, ANA_ID, marco.id, {
    branchId: miraflores.id,
    amountCents: 10000,
    paymentMethodId: cash.id,
    reason: "Devolución de parte del adelanto: empieza el mes que viene.",
  })
})
const marcoPerson = await patientPersonId(db, ORG_A, marco.id)
if (marcoPerson) {
  await db.insert(contactIdentity).values({
    organizationId: ORG_A,
    contactId: marcoPerson,
    channel: "whatsapp",
    externalUserId: "wa:51987650600",
    isPrimary: true,
    noWhatsappAt: hoursAgo(20),
  })
}

// Un tratamiento repartido por sesiones (QA de comisiones del 8 nov, D4): la endodoncia de la
// 21 de Andrés, prevista en dos sesiones; la primera la hizo Ana y la segunda Luis. Va por los
// caminos de la app: el cierre de la primera la cobra entera, partida en sus dos sesiones (ADR
// 0151), y él la paga al terminar. Finanzas › Comisiones muestra «sesión 1 de 2» con Ana y
// «sesión 2 de 2» con Luis, cada uno con la mitad y su porcentaje.
const andres = await createPatient(db, ORG_A, ANA_ID, {
  displayName: "Andrés Vilca",
  givenNames: "Andrés",
  familyName: "Vilca",
  birthDate: "1987-09-03",
  sex: "M",
  registeredBranchId: miraflores.id,
})
const andresSesion1 = await createEncounter(db, ORG_A, ANA_ID, andres.id, {
  reason: "Dolor al frío que no se le pasa en un diente de adelante",
  teeth: [21],
  branchId: miraflores.id,
})
await addEncounterDiagnosis(db, ORG_A, ANA_ID, andres.id, andresSesion1.id, {
  diagnosisCode: DX.pulpitis,
  diagnosisType: "confirmed",
  toothNumber: 21,
})
const andresPlan = await createTreatmentPlan(db, ORG_A, ANA_ID, andres.id, {
  title: "Plan de tratamiento",
  originEncounterId: andresSesion1.id,
})
const endo21 = await addPlanItem(db, ORG_A, ANA_ID, andres.id, {
  serviceId: serviceIdA("ENDODONCIA"),
  planId: andresPlan.id,
  sourceEncounterId: andresSesion1.id,
  toothNumber: 21,
  diagnosisCode: DX.pulpitis,
  detail: "Endodoncia pieza 21",
  plannedSessions: 2,
})
const andresBudget = await createBudget(db, ORG_A, ANA_ID, andres.id, {
  planId: andresPlan.id,
  itemIds: [endo21.id],
  title: "Endodoncia pieza 21",
})
// Se lo mostraron en la atención y aceptó ahí: se entregó al anotar y lo firmó en la tablet.
await decideBudget(
  db,
  ORG_A,
  ANA_ID,
  andres.id,
  andresBudget.id,
  {
    decisions: [{ planItemId: endo21.id, decision: "aceptado" }],
    decidedByContactId: andres.personId,
    signature: { strokes: demoSignatureStrokes("Andrés Vilca") },
  },
  { inPerson: true },
)
await updateEncounterDraft(db, ORG_A, ANA_ID, andres.id, andresSesion1.id, {
  evolution: "Apertura y conductometría de la 21; medicación entre sesiones y obturación provisional.",
})
await addEncounterProcedure(db, ORG_A, ANA_ID, andres.id, andresSesion1.id, {
  toothNumber: 21,
  diagnosisCode: DX.pulpitis,
  planItemId: endo21.id,
})
const cierreAndres1 = await finalizeEncounter(db, ORG_A, ANA_ID, andres.id, andresSesion1.id, {
  followUpIds: [],
})
const cargoEndo21 = cierreAndres1.charges[0]
if (cargoEndo21?.commissionSessions !== 2)
  throw new Error("La endodoncia de Andrés debía cobrarse partida en sus dos sesiones")
// Las dos sesiones quedan firmadas hoy, en orden: una atención cerrada no cambia de fecha (la
// base lo impide) y la parte de cada sesión es de la atención que la firmó, por orden de firma.
const andresSesion2 = await createEncounter(db, ORG_A, LUIS_ID, andres.id, {
  reason: "Segunda sesión de la endodoncia de la 21",
  teeth: [21],
  branchId: miraflores.id,
})
await addEncounterDiagnosis(db, ORG_A, LUIS_ID, andres.id, andresSesion2.id, {
  diagnosisCode: DX.pulpitis,
  diagnosisType: "confirmed",
  toothNumber: 21,
})
await updateEncounterDraft(db, ORG_A, LUIS_ID, andres.id, andresSesion2.id, {
  evolution: "Obturación de conducto de la 21, sin dolor. Queda para la restauración definitiva.",
})
await addEncounterProcedure(db, ORG_A, LUIS_ID, andres.id, andresSesion2.id, {
  toothNumber: 21,
  diagnosisCode: DX.pulpitis,
  planItemId: endo21.id,
})
// «Sí, terminar»: con la segunda sesión la endodoncia queda realizada. Ya estaba cobrada entera.
await finalizeEncounter(db, ORG_A, LUIS_ID, andres.id, andresSesion2.id, {
  followUpIds: [],
  completePlanItemIds: [endo21.id],
})
// Lo que Andrés dijo de su salud en esa sesión y nadie revisó antes de firmar (revisión del 21 nov
// 2026, A3): firmar no lo descarta. Sigue en su franja con la fecha, y en «Pregúntale a…» de su
// próxima atención, con «Lo revisé con…» y «No lo registro».
await db.insert(encounterDictationSuggestion).values({
  organizationId: ORG_A,
  patientId: andres.id,
  encounterId: andresSesion2.id,
  professionalUserId: LUIS_ID,
  kind: "salud",
  payload: { declarante: "paciente", anticoagulants: { state: "recorded", detail: "aspirina" } },
  sourceText: "Tomo una aspirina todos los días por el corazón.",
  status: "lista",
})
await db.transaction(async (tx) => {
  const methods = await listPaymentMethods(tx, ORG_A)
  const cash = methods.find((method) => method.typeCode === "10")
  if (!cash) throw new Error("Falta el efectivo en los medios de pago de la clínica demo")
  await collectCharge(tx, ORG_A, ANA_ID, andres.id, {
    branchId: miraflores.id,
    chargeIds: [cargoEndo21.id],
    requestId: "50206010-0000-4000-8000-000000000107",
    payments: [{ paymentMethodId: cash.id, amountCents: cargoEndo21.amountCents }],
  })
})

// Lo que Andrés ya debía en el sistema anterior de la clínica: un «Saldo anterior» (ADR 0104).
await db.transaction((tx) =>
  createPriorDebt(tx, ORG_A, ANA_ID, andres.id, {
    branchId: miraflores.id,
    amountCents: 18000,
    currency: "PEN",
    since: new Date(Date.now() - 110 * 86_400_000).toISOString().slice(0, 10),
  }),
)

// --- Org B mínima (aislamiento visual) ---
const sofia = await createContact(db, ORG_B, {
  displayName: "Sofía Ramos",
})
const hugo = await createContact(db, ORG_B, {
  displayName: "Hugo Díaz",
})
await createOpportunity(
  db,
  ORG_B,
  { contactId: sofia.id, title: "Ortodoncia" },
  { userId: CORA_ID },
)
const hugoSale = await createOpportunity(
  db,
  ORG_B,
  { contactId: hugo.id, title: "Limpieza" },
  { userId: CORA_ID },
)
await moveOpportunity(
  db,
  ORG_B,
  hugoSale.id,
  pipeB.stages.find((stage) => stage.moment === "evaluacion_agendada")!.id,
  { userId: CORA_ID },
)
await db.insert(contactIdentity).values([
  {
    organizationId: ORG_B,
    contactId: sofia.id,
    channel: "whatsapp",
    externalUserId: "wa:51987654401",
    displayName: "Sofía Ramos",
    isPrimary: true,
  },
  {
    organizationId: ORG_B,
    contactId: hugo.id,
    channel: "whatsapp",
    externalUserId: "wa:51987654402",
    displayName: "Hugo Díaz",
    isPrimary: true,
  },
])
await createPatient(db, ORG_B, CORA_ID, {
  displayName: "Sofía Ramos",
  contacts: [{ contactId: sofia.id, relationship: "self", isPreferred: true }],
  docType: "DNI",
  docNumber: "60111222",
  birthDate: "1993-04-25",
  sex: "F",
})
const convSofia = await seedConversation({
  orgId: ORG_B,
  contactId: sofia.id,
  connectionId: connB.id,
  thread: "seed-thread-B1",
  unreadCount: 1,
  lastInboundAt: hoursAgo(2),
  lastMessageAt: hoursAgo(2),
})
await seedMessage({
  orgId: ORG_B,
  conversationId: convSofia.id,
  direction: "in",
  senderKind: "contact",
  body: "Hola, ¿tienen disponibilidad para una limpieza dental esta semana?",
  externalId: "seed-msg-B1",
  status: "received",
  createdAt: hoursAgo(2),
})

// Registro directo: escenarios de demostración sin cuentas de pacientes.
const registrationConfig = await db.transaction((tx) =>
  savePatientRegistrationConfig(tx, ORG_A, ANA_ID, {
    expectedVersion: 0,
    enabled: true,
    fields: {
      ...DEFAULT_REGISTRATION_CONFIG.fields,
      // Lo que pide una clínica típica (registro por el código QR): el
      // documento y el sexo cuentan para «Faltan datos»; se le pregunta su
      // salud, si está embarazada y si la han operado; nada censal ni de su
      // historia dental.
      docType: "required",
      docNumber: "required",
      sex: "required",
      email: "hidden",
      address: "hidden",
      bloodGroup: "hidden",
      "personal.embarazo": "optional",
      "personal.cirugias": "optional",
    },
    privacyNotice:
      "Dental Smile usará tus datos solo para registrarte como paciente, atenderte y recordarte tus citas. Puedes pedir verlos, corregirlos o eliminarlos escribiendo a recepción.",
  }),
)
await db.transaction((tx) =>
  savePatientRegistrationConfig(tx, ORG_B, CORA_ID, {
    expectedVersion: 0,
    enabled: false,
    fields: DEFAULT_REGISTRATION_CONFIG.fields,
    privacyNotice: "",
  }),
)
const rosaContactId = contactIdByName.get("Rosa Quispe")!
// Consentimiento de datos (Ley 29733) con la versión vigente del aviso.
await db.transaction((tx) =>
  grantDataConsent(tx, ORG_A, ANA_ID, rosaPatientId, {
    purposes: ["atencion", "comunicaciones"],
    grantedByContactId: rosaContactId,
  }),
)
// Pedidos sobre sus datos (ADR 0080): Rosa pidió una copia de su historia por
// WhatsApp hace dos días (pendiente, sale en «Te espera» al acercarse el plazo)
// y antes había pedido corregir su dirección, ya respondido.
await db.transaction(async (tx) => {
  const today = await clinicToday(tx, ORG_A)
  await createDataRequest(tx, ORG_A, ANA_ID, rosaPatientId, {
    kind: "copia",
    requesterContactId: rosaContactId,
    channel: "whatsapp",
    requestedOn: addCalendarDays(today, -2),
    said: "Quiero una copia de mi historia, me cambio de clínica",
  })
  const fix = await createDataRequest(tx, ORG_A, ANA_ID, rosaPatientId, {
    kind: "corregir",
    requesterContactId: rosaContactId,
    channel: "clinica",
    requestedOn: addCalendarDays(today, -6),
    said: "Me mudé",
  })
  await verifyDataRequest(tx, ORG_A, ANA_ID, rosaPatientId, fix.id, { how: "documento" })
  await respondDataRequest(tx, ORG_A, ANA_ID, rosaPatientId, fix.id, {
    resolution: "Se cambió su dirección a Jr. Las Begonias 120, dpto. 302",
  })
})
// La copia ya enviada (mesa del 18 nov): Carlos Paredes la pidió en la clínica antes de
// mudarse, recepción se la envió ayer por WhatsApp con el enlace en el PDF (vence al final del
// día de ayer + 7) y se bajó entera anoche, después del envío. Su fila dice «Se bajó el…» y
// ofrece «Enviar de nuevo»; la descarga sale en «Consultas a la historia clínica». El enlace se
// abre con su DNI, 45678903.
await withOrgContext(db, ORG_A, async (tx) => {
  const today = await clinicToday(tx, ORG_A)
  const carlosPatientId = patientIdByName.get("Carlos Paredes")!
  const carlosContactId = contactIdByName.get("Carlos Paredes")!
  const copy = await createDataRequest(tx, ORG_A, ANA_ID, carlosPatientId, {
    kind: "copia",
    requesterContactId: carlosContactId,
    channel: "clinica",
    requestedOn: addCalendarDays(today, -2),
    said: "Me voy a vivir a Arequipa y quiero llevar todo, con mis radiografías",
  })
  await verifyDataRequest(tx, ORG_A, ANA_ID, carlosPatientId, copy.id, { how: "documento" })
  await respondDataRequest(tx, ORG_A, ANA_ID, carlosPatientId, copy.id, {
    resolution: "Se le envió por WhatsApp el PDF de su historia, con el enlace para bajar la copia completa.",
  })
  // Se envió ayer: el pedido se respondió entonces y el envío queda en la auditoría, de donde el tope de
  // descargas toma desde cuándo contar.
  const sentAt = new Date(Date.now() - 24 * 3_600_000)
  await tx
    .update(patientDataRequest)
    .set({ resolvedAt: sentAt })
    .where(and(eq(patientDataRequest.organizationId, ORG_A), eq(patientDataRequest.id, copy.id)))
  await tx.insert(auditEvent).values({
    organizationId: ORG_A,
    actorUserId: RECEPCION_ID,
    action: "patient_record.sent",
    entity: "patient",
    entityId: carlosPatientId,
    metadata: { patientId: carlosPatientId, requestId: copy.id, channel: "whatsapp", again: false },
    createdAt: sentAt,
  })
  // Su enlace propio, el que viajó dentro del PDF (no «Su enlace»), vigente hasta el final del día del envío + 7.
  // Necesita la dirección pública de la clínica, como el QR de los papeles.
  if (process.env.WEB_URL && process.env.COOKIE_DOMAIN)
    configurePublicLinks({ webURL: process.env.WEB_URL, cookieDomain: process.env.COOKIE_DOMAIN })
  const link = await issueRecordCopyLink(tx, ORG_A, { requestId: copy.id })
  configurePublicLinks(null)
  if (link) {
    // Se envió ayer: vence un día antes que si se enviara hoy.
    await tx
      .update(patientDataRequest)
      .set({ copyUntil: new Date(link.until.getTime() - 24 * 3_600_000) })
      .where(and(eq(patientDataRequest.organizationId, ORG_A), eq(patientDataRequest.id, copy.id)))
    console.log(`copia de Carlos Paredes (demo, DNI 45678903): ${link.url}`)
    // Se bajó entera anoche, con el enlace de ese envío.
    const startedAt = new Date(Date.now() - 14 * 3_600_000)
    await tx.insert(patientRecordDownload).values({
      organizationId: ORG_A,
      patientId: carlosPatientId,
      dataRequestId: copy.id,
      ip: "192.0.2.10",
      userAgent: "Mozilla/5.0 (Linux; Android 14) demostración",
      createdAt: startedAt,
      completedAt: new Date(startedAt.getTime() + 90_000),
    })
  }
})
// Historia bloqueada (ADR 0080, fase 2): Elena Huamán pidió en la clínica
// borrar sus datos. Lo no clínico se borró y su historia quedó bloqueada:
// solo Administración la ve, en Pacientes › Historias bloqueadas.
const elena = await createPatient(db, ORG_A, ANA_ID, {
  displayName: "Elena Huamán Ccori",
  givenNames: "Elena",
  familyName: "Huamán Ccori",
  docType: "DNI",
  docNumber: "41234567",
  birthDate: "1986-07-19",
  phone: "+51987650214",
  email: "elena.huaman@example.com",
})
await createContactNote(
  db,
  ORG_A,
  elena.personId,
  { body: "Prefiere que la llamen en la tarde." },
  { userId: ANA_ID },
)
// Borrar usa `erase_person_data`, que solo actúa dentro de la clínica activa.
await withOrgContext(db, ORG_A, async (tx) => {
  const today = await clinicToday(tx, ORG_A)
  const request = await createDataRequest(tx, ORG_A, ANA_ID, elena.id, {
    kind: "borrar",
    requesterContactId: elena.personId,
    channel: "clinica",
    requestedOn: addCalendarDays(today, -3),
    said: "No quiero que guarden mis datos",
  })
  await verifyDataRequest(tx, ORG_A, ANA_ID, elena.id, request.id, { how: "documento" })
  await eraseForDataRequest(tx, ORG_A, ANA_ID, elena.id, request.id)
})
// --- Fase 2.1 (ADR 0030): Pedro Ríos llamó y recepción le dio cita desde la
// Agenda con lo mínimo (nombres, apellidos y teléfono), aunque el registro pide
// la fecha de nacimiento: su página dice lo que falta. Dijo por teléfono que
// acepta novedades y promociones, lo único que pide permiso.
const pedroRios = await db.transaction((tx) =>
  registerPatient(
    tx,
    ORG_A,
    { kind: "internal", userId: ANA_ID, scope: "essentials" },
    {
      submissionId: randomUUID(),
      answers: {
        demographics: {
          displayName: "Pedro Ríos",
          givenNames: "Pedro",
          familyName: "Ríos",
          phone: "+51987111222",
        },
        respondent: "staff",
        privacyAccepted: false,
      },
    },
  ),
)
const pedroRiosPerson = await patientPersonId(db, ORG_A, pedroRios.id)
if (pedroRiosPerson) {
  await setConsent(db, ORG_A, ANA_ID, pedroRiosPerson, {
    purpose: "novedades",
    granted: true,
    source: "telefono",
  })
}
const telegramConnection = await createConnection(
  db,
  ORG_A,
  secretsKey,
  {
    channel: "telegram",
    provider: "telegram_bot_api",
    displayName: "Telegram Dental Smile",
    config: { botToken: "123456:demo-token", botUsername: "dental_smile_demo_bot" },
  },
  { fetch, validateExternal: false },
)
await db.insert(contactIdentity).values({
  organizationId: ORG_A,
  contactId: rosaContactId,
  channel: "telegram",
  externalUserId: "tg:123456789",
  displayName: "Rosa Quispe",
})
const rosaTelegram = await seedConversation({
  orgId: ORG_A,
  contactId: rosaContactId,
  connectionId: telegramConnection.id,
  thread: "tg:123456789",
  lastInboundAt: hoursAgo(1),
  lastMessageAt: hoursAgo(1),
})
await seedMessage({
  orgId: ORG_A,
  conversationId: rosaTelegram.id,
  direction: "in",
  senderKind: "contact",
  body: "Quisiera registrar a mi hijo.",
  externalId: "seed-tg-rosa-1",
  status: "received",
  createdAt: hoursAgo(1),
})
const pedro = await db.transaction((tx) =>
  registerPatient(
    tx,
    ORG_A,
    { kind: "internal", userId: ANA_ID, contactId: rosaContactId },
    {
      submissionId: randomUUID(),
      answers: {
        demographics: {
          displayName: "Pedro Quispe",
          givenNames: "Pedro",
          familyName: "Quispe",
          birthDate: "2016-05-20",
          // La clínica de la semilla también pide el sexo.
          sex: "M",
          // La clínica pide el documento: el DNI del menor.
          docType: "DNI",
          docNumber: "78901234",
        },
        respondent: "representative",
        // El alta del menor registra a su representante legal (con documento)
        // y le asigna la responsabilidad en la misma transacción.
        representative: {
          displayName: "Rosa Quispe",
          relationship: "guardian",
          relationshipDetail: "Madre",
          phone: SHARED_PHONE,
          docType: "DNI",
          docNumber: "45678901",
        },
        privacyAccepted: false,
      },
      contacts: [
        {
          contactId: rosaContactId,
          relationship: "guardian",
          relationshipDetail: "Madre",
          kinship: "MTH",
          isPreferred: true,
        },
      ],
    },
  ),
)
// Martín Salas (no es paciente) responde por su hija Sofía: la vista «Responsables».
const martin = await createContact(db, ORG_A, {
  displayName: "Martín Salas",
  givenNames: "Martín",
  familyName: "Salas",
  phone: "+51987650001",
})
await db.transaction((tx) =>
  registerPatient(
    tx,
    ORG_A,
    { kind: "internal", userId: ANA_ID, contactId: martin.id },
    {
      submissionId: randomUUID(),
      answers: {
        demographics: {
          displayName: "Sofía Salas",
          givenNames: "Sofía",
          familyName: "Salas",
          birthDate: "2017-08-12",
          sex: "F",
          docType: "DNI",
          docNumber: "79012345",
        },
        respondent: "representative",
        representative: {
          displayName: "Martín Salas",
          relationship: "guardian",
          relationshipDetail: "Padre",
          phone: "+51987650001",
          docType: "DNI",
          docNumber: "41234567",
        },
        privacyAccepted: false,
      },
      contacts: [
        {
          contactId: martin.id,
          relationship: "guardian",
          relationshipDetail: "Padre",
          kinship: "FTH",
          isPreferred: true,
        },
      ],
    },
  ),
)

// Rosa ya es representante legal vigente desde el alta: decide por el menor.
// Recorrido del menor: la propuesta se presenta y queda SIN decisión a propósito,
// para ejercitar el selector «Quién decide» (Rosa como representante legal, no el
// propio paciente) y la revisión de una propuesta ya presentada.
const consultaPedro = await createEncounter(db, ORG_A, ANA_ID, pedro.id, {
  reason: "Primera consulta preventiva",
})
const planPedro = await createTreatmentPlan(db, ORG_A, ANA_ID, pedro.id, {
  title: "Plan preventivo infantil",
  originEncounterId: consultaPedro.id,
})
const limpiezaPedro = await addPlanItem(db, ORG_A, ANA_ID, pedro.id, {
  serviceId: serviceIdA("LIMPIEZA"),
  planId: planPedro.id,
  sourceEncounterId: consultaPedro.id,
  detail: "Limpieza dental (profilaxis)",
})
const presupuestoPedro = await createBudget(db, ORG_A, ANA_ID, pedro.id, {
  planId: planPedro.id,
  itemIds: [limpiezaPedro.id],
  title: "Plan preventivo infantil",
  notes: "Profilaxis; se evalúa sellante según hallazgo.",
})
await deliverBudget(db, ORG_A, ANA_ID, pedro.id, presupuestoPedro.id)
// La revisión 2 agrega la obturación decidua y deja la revisión 1 sustituida.
const obtPedro = await addPlanItem(db, ORG_A, ANA_ID, pedro.id, {
  serviceId: serviceIdA("OBTURACION"),
  planId: planPedro.id,
  sourceEncounterId: consultaPedro.id,
  toothNumber: 75,
  diagnosisCode: DX.caries,
  detail: "Obturación pieza 75",
})
const revisionPedro = await reviseBudget(db, ORG_A, ANA_ID, pedro.id, presupuestoPedro.id, {
  itemIds: [limpiezaPedro.id, obtPedro.id],
  reason: "Se agrega la obturación de la pieza 75 tras el hallazgo en la consulta.",
})
await deliverBudget(db, ORG_A, ANA_ID, pedro.id, revisionPedro.id)

// Su propio celular: quien se registra por el QR con el de alguien que ya
// está queda por confirmar en «Te espera», y Valeria es de otro hogar.
const VALERIA_PHONE = "+51987000920"
await db.transaction((tx) =>
  registerPatient(
    tx,
    ORG_A,
    { kind: "public", entryPoint: "qr" },
    {
      submissionId: randomUUID(),
      formVersion: registrationConfig.version,
      answers: {
        demographics: {
          displayName: "Valeria Quispe Mamani",
          givenNames: "Valeria",
          familyName: "Quispe Mamani",
          birthDate: "1998-04-10",
          sex: "F",
          phone: VALERIA_PHONE,
          docType: "DNI",
          docNumber: "45678920",
        },
        respondent: "patient",
        privacyAccepted: true,
        // Sin grupo sanguíneo: la clínica de la semilla no lo pregunta.
        health: {
          allergies: {
            state: "recorded",
            items: [{ substance: "Penicilina", reaction: "Urticaria", severity: "severa" }],
          },
          conditions: { state: "unknown", items: [] },
          medications: { state: "none", items: [] },
        },
      },
    },
  ),
)
// Lucero se registró sola por el QR, embarazada de 30 semanas: su embarazo queda con el día en que
// lo dijo y sale arriba de su ficha y de la atención con la semana de hoy; todo lo que dijo lleva
// la misma marca («Lo dijo ella…, sin revisar») hasta que alguien lo revise, y su «No» a las
// enfermedades se lee «dijo que no», no «niega».
await db.transaction((tx) =>
  registerPatient(
    tx,
    ORG_A,
    { kind: "public", entryPoint: "qr" },
    {
      submissionId: randomUUID(),
      formVersion: registrationConfig.version,
      answers: {
        demographics: {
          displayName: "Lucero Vega Paz",
          givenNames: "Lucero",
          familyName: "Vega Paz",
          birthDate: "1995-08-22",
          sex: "F",
          phone: "+51987000931",
          docType: "DNI",
          docNumber: "70090814",
        },
        respondent: "patient",
        privacyAccepted: true,
        health: {
          allergies: { state: "recorded", items: [{ substance: "Látex", severity: "desconocida" }] },
          conditions: { state: "none", items: [] },
          medications: { state: "recorded", items: [{ name: "Sulfato ferroso" }, { name: "Ácido fólico" }] },
          personal: { embarazo: true, semanasEmbarazo: 30 },
        },
      },
    },
  ),
)
// Marta (mesa del 13 nov, entrega 6) se registró sola y respondió «Tus medicinas»: toma warfarina y
// alendronato. Arriba de su ficha y de la atención salen «Anticoagulante: warfarina 5 mg» y «Huesos:
// alendronato…», con la marca de lo que dijo ella y sin revisar; el código ATC de su grupo (B01A, M05B)
// sale de su Sí, no del nombre que escribió. La anestesia y el sangrado se preguntan por separado
// (revisión final de formularios, H9): la anestesia nunca le dio problema, pero sangró mucho tras una
// extracción, y con la warfarina el cierre de la atención lo dice aparte.
await db.transaction((tx) =>
  registerPatient(
    tx,
    ORG_A,
    { kind: "public", entryPoint: "qr" },
    {
      submissionId: randomUUID(),
      formVersion: registrationConfig.version,
      answers: {
        demographics: {
          displayName: "Marta Ríos Salazar",
          givenNames: "Marta",
          familyName: "Ríos Salazar",
          birthDate: "1960-03-12",
          sex: "F",
          phone: "+51987000937",
          docType: "DNI",
          docNumber: "70090815",
        },
        respondent: "patient",
        privacyAccepted: true,
        health: {
          allergies: {
            state: "recorded",
            items: [{ substance: "Penicilina", reaction: "Me salieron ronchas", severity: "desconocida" }],
          },
          conditions: {
            state: "recorded",
            items: [{ name: "Presión alta" }, { name: "Fibrilación auricular" }, { name: "Osteoporosis" }],
          },
          anticoagulants: { state: "recorded", detail: "warfarina 5 mg" },
          boneMedicines: { state: "recorded", detail: "alendronato 70 mg semanal, pastillas, desde 2023" },
          medications: { state: "none", items: [] },
          dental: {
            corazon: { riesgoEndocarditis: "no", antibioticoPrevio: "no" },
            problemaAnestesia: { anestesia: "no", sangrado: "si" },
          },
          medical: { tabaco: "nunca" },
        },
      },
    },
  ),
)
// Julia: el equipo le anotó en la clínica su alergia al ibuprofeno y nada más. Su enlace le pregunta
// solo lo que falta (sus enfermedades, sus medicinas, el corazón…), no la alergia que ya está.
const julia = await createPatient(db, ORG_A, ANA_ID, {
  displayName: "Julia Paredes Rojas",
  givenNames: "Julia",
  familyName: "Paredes Rojas",
  birthDate: "1972-07-04",
  sex: "F",
  phone: "+51987000938",
})
await savePatientHealth(db, ORG_A, ANA_ID, julia.id, {
  expectedRevision: 0,
  reviewStatus: { allergies: "recorded", conditions: "unknown", medications: "unknown" },
  allergies: [{ substance: "Ibuprofeno", severity: "moderada", reaction: "Hinchazón de labios" }],
  conditions: [],
  medications: [],
})
// Thiago, 6 años y asmático (mesa del 13 nov, entrega 7, caso C3): lo registra su mamá, Carla, por el QR.
// Su salud se le pregunta a ella con ejemplos de niño, sin embarazo ni tabaco; sus medicinas son una
// sola pregunta, sin anticoagulantes ni huesos (K7), y en «Los dientes de Thiago en casa» cuenta que ya no toma biberón, que se chupa el dedo, que come dulces 4 o más veces al día y que se
// cepilla solo. La odontóloga lo lee sin clics en la atención, con «Lo dijo su madre, Carla…».
// Siempre tiene 6 años: nació hace 6 años y 2 meses.
const thiagoBirth = new Date()
thiagoBirth.setUTCFullYear(thiagoBirth.getUTCFullYear() - 6, thiagoBirth.getUTCMonth() - 2, 1)
await db.transaction((tx) =>
  registerPatient(
    tx,
    ORG_A,
    { kind: "public", entryPoint: "qr" },
    {
      submissionId: randomUUID(),
      formVersion: registrationConfig.version,
      answers: {
        demographics: {
          displayName: "Thiago Quispe Ramos",
          givenNames: "Thiago",
          familyName: "Quispe Ramos",
          birthDate: thiagoBirth.toISOString().slice(0, 10),
          sex: "M",
          docType: "DNI",
          docNumber: "78901355",
        },
        respondent: "representative",
        representative: {
          displayName: "Carla Ramos Díaz",
          relationship: "guardian",
          relationshipDetail: "Madre",
          phone: "+51987000939",
          docType: "DNI",
          docNumber: "45678955",
        },
        privacyAccepted: true,
        health: {
          allergies: { state: "none", items: [] },
          conditions: { state: "recorded", items: [{ name: "Asma" }] },
          medications: { state: "recorded", items: [{ name: "Salbutamol inhalador cuando tiene crisis" }] },
          dental: {
            corazon: { riesgoEndocarditis: "no" },
            problemaAnestesia: { anestesia: "no", sangrado: "no" },
            biberon: "ya_no",
            chupon: "dedo",
            dulcesEntreComidas: "4_o_mas",
            pastaConFluor: "si",
            quienCepilla: "solo",
          },
        },
      },
    },
  ),
)
// «Te espera» de recepción con lo que deja el registro en línea cuando el
// documento ya es de alguien: Valeria registra a su hijo por el QR (su vínculo
// de «Madre» espera «Confirmar» o «No es representante», tarea `confirmar_representante`)
// y alguien se registra con el DNI de Valeria (no se crea a nadie: queda con lo
// que escribió para «¿Es la misma persona?», tarea `registro_con_documento`).
await db.transaction((tx) =>
  registerPatient(
    tx,
    ORG_A,
    { kind: "public", entryPoint: "qr" },
    {
      submissionId: randomUUID(),
      formVersion: registrationConfig.version,
      answers: {
        demographics: {
          displayName: "Thiago Huanca Quispe",
          givenNames: "Thiago",
          familyName: "Huanca Quispe",
          birthDate: "2019-03-02",
          sex: "M",
          phone: VALERIA_PHONE,
          docType: "DNI",
          docNumber: "78901299",
        },
        respondent: "representative",
        representative: {
          displayName: "Valeria Quispe Mamani",
          relationship: "guardian",
          relationshipDetail: "Madre",
          phone: VALERIA_PHONE,
          docType: "DNI",
          docNumber: "45678920",
        },
        health: {
          allergies: { state: "unanswered", items: [] },
          conditions: { state: "unanswered", items: [] },
          medications: { state: "unanswered", items: [] },
        },
        privacyAccepted: true,
      },
    },
  ),
)
await db
  .transaction((tx) =>
    registerPatient(
      tx,
      ORG_A,
      { kind: "public", entryPoint: "qr" },
      {
        submissionId: randomUUID(),
        formVersion: registrationConfig.version,
        answers: {
          demographics: {
            displayName: "Valeria Quispe Rojas",
            givenNames: "Valeria",
            familyName: "Quispe Rojas",
            birthDate: "1990-01-01",
            sex: "F",
            phone: "+51987000999",
            docType: "DNI",
            docNumber: "45678920",
          },
          respondent: "patient",
          health: {
            allergies: {
              state: "recorded",
              items: [{ substance: "Penicilina", severity: "desconocida" }],
            },
            conditions: { state: "unanswered", items: [] },
            medications: { state: "unanswered", items: [] },
          },
          privacyAccepted: true,
        },
      },
    ),
  )
  .catch(async (error: unknown) => {
    if (!(error instanceof RegistrationHeld)) throw error
    await db.transaction((tx) => leaveRegistrationHold(tx, ORG_A, error.hold))
  })
await db.transaction((tx) =>
  updateContact(
    tx,
    ORG_A,
    contactIdByName.get("Jorge Mamani")!,
    { isActive: false },
    { userId: ANA_ID },
  ),
)
await db.transaction((tx) =>
  updatePatient(tx, ORG_A, ANA_ID, patientIdByName.get("Miguel Torres")!, { isActive: false }),
)
// Rosa ya es paciente y pidió registrar a su hijo: su enlace solo le ofrece
// registrar a otra persona («Enviar registro de un familiar»).
await db.transaction((tx) =>
  createPatientRegistrationLink(tx, ORG_A, ANA_ID, {
    contactId: rosaContactId,
    conversationId: convRosa.id,
  }),
)

// --- Agenda: unidades dentales y citas reales (la constraint impide sembrar solapes;
// los avisos de la UI cubren datos históricos o importaciones, no este seed) ---
const surco = await db.query.branch.findFirst({
  where: and(eq(branch.organizationId, ORG_A), eq(branch.name, "Sede Surco")),
})
if (!surco) throw new Error("Falta la Sede Surco")
const roomsMiraflores = await Promise.all(
  ["Unidad dental 1", "Unidad dental 2", "Unidad dental 3"].map((name) =>
    createRoom(db, ORG_A, { branchId: miraflores.id, name }),
  ),
)
const domainSeed = {
  orgId: ORG_A,
  ownerUserId: ANA_ID,
  branchId: miraflores.id,
  patientId: patientIdByName.get("Rosa Quispe")!,
  contactId: rosaContactId,
  conversationId: convRosa.id,
}
// Solo Miraflores lleva agenda: Surco se deja limpia (sin unidades dentales, horarios ni ausencias)
// para ver los estados de «falta configurar» y montar una sede desde la propia agenda.
await db.transaction((tx) => seedAvailability(tx, domainSeed))
// La Dra. Rojas, endodoncista, atiende solo martes y jueves por la tarde
// (fase 4, tablero 2): «Endodoncia anterior vital» se ofrece solo en sus horas.
await setProfessionalSchedule(db, ORG_A, ANA_ID, {
  branchId: miraflores.id,
  professionalUserId: ROJAS_ID,
  rules: [2, 4].map((weekday) => ({ weekday, startMin: 14 * 60, endMin: 18 * 60 })),
})
// San Isidro, la segunda sede con historia: dos unidades dentales y el Dr. Salas en las mañanas
// de lunes a sábado. En las tardes atiende en Miraflores (QA del 16 nov: el novato no podía
// atender desde su agenda porque ahí no tenía horario ni citas).
const sanIsidro = await db.query.branch.findFirst({
  where: and(eq(branch.organizationId, ORG_A), eq(branch.name, "Sede San Isidro")),
})
if (!sanIsidro) throw new Error("Falta la Sede San Isidro")
const roomsSanIsidro = await Promise.all(
  ["Unidad dental 1", "Unidad dental 2"].map((name) =>
    createRoom(db, ORG_A, { branchId: sanIsidro.id, name }),
  ),
)
await setProfessionalSchedule(db, ORG_A, ANA_ID, {
  branchId: miraflores.id,
  professionalUserId: SALAS_ID,
  rules: [1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMin: 14 * 60, endMin: 18 * 60 })),
})
await setProfessionalSchedule(db, ORG_A, ANA_ID, {
  branchId: sanIsidro.id,
  professionalUserId: SALAS_ID,
  rules: [1, 2, 3, 4, 5, 6].map((weekday) => ({ weekday, startMin: 9 * 60, endMin: 13 * 60 })),
})
const roomA = (index: number): string => {
  const room = roomsMiraflores[index]
  if (!room) throw new Error("Faltan unidades dentales semilla")
  return room.id
}
/** Hora local de Lima (UTC-5 fijo en la semilla) → instante ISO. */
const lima = (dayOffset: number, hhmm: string): string => {
  // El día de Lima, no el de UTC: desde las 19:00 de Lima en UTC ya es mañana.
  const base = new Date(Date.now() - 5 * 60 * 60 * 1000)
  base.setUTCDate(base.getUTCDate() + dayOffset)
  return `${base.toISOString().slice(0, 10)}T${hhmm}:00-05:00`
}
// Ausencias claras en Miraflores, lejos de las citas sembradas (ayer, hoy y mañana):
// un permiso y unas vacaciones de dos profesionales, un feriado de toda la sede y una
// unidad dental en mantenimiento.
const limaDay = (dayOffset: number): string => lima(dayOffset, "00:00")
for (const block of [
  {
    professionalUserId: ANA_ID,
    kind: "ausencia",
    reason: "Permiso",
    startsAt: lima(4, "15:00"),
    endsAt: lima(4, "18:00"),
  },
  {
    professionalUserId: LUIS_ID,
    kind: "ausencia",
    reason: "Vacaciones",
    startsAt: limaDay(6),
    endsAt: limaDay(9),
  },
  { kind: "bloqueo", reason: "Feriado", startsAt: limaDay(12), endsAt: limaDay(13) },
  {
    roomId: roomA(2),
    kind: "bloqueo",
    reason: "Mantenimiento",
    startsAt: lima(3, "09:00"),
    endsAt: lima(3, "12:00"),
  },
]) {
  await createScheduleBlock(db, ORG_A, ANA_ID, { branchId: miraflores.id, ...block })
}
const agendaSeed: Array<{
  patient: string
  professional: string
  room: number
  day: number
  start: string
  end: string
  service: string
  status?: "programada" | "confirmada" | "atendida" | "no_asistio" | "cancelada"
  /** Lo aceptado que se agenda con la cita (ADR 0034). */
  planItemIds?: string[]
}> = [
  {
    patient: "Rosa Quispe",
    professional: ANA_ID,
    room: 0,
    day: 0,
    start: "09:00",
    end: "09:45",
    service: "LIMPIEZA",
    status: "confirmada",
  },
  {
    patient: "Elena Huamán",
    professional: ANA_ID,
    room: 0,
    day: 0,
    start: "10:00",
    end: "10:45",
    service: "OBTURACION",
  },
  {
    patient: "Carlos Paredes",
    professional: LUIS_ID,
    room: 1,
    day: 0,
    start: "09:30",
    end: "10:00",
    service: "ORTODONCIA_CTRL",
    status: "confirmada",
  },
  {
    patient: "Lucía Fernández",
    professional: ANA_ID,
    room: 2,
    day: 0,
    start: "11:00",
    end: "11:30",
    service: "RESINA-CPMS",
    // Sus resinas aceptadas: al atenderla, la atención las trae.
    planItemIds: [luciaResinas[16]!, luciaResinas[26]!],
  },
  {
    patient: "Carmen Rojas",
    professional: LUIS_ID,
    room: 1,
    day: 1,
    start: "09:00",
    end: "09:45",
    service: "ENDODONCIA",
  },
  // La endodoncia de la 46 en dos sesiones, con sus dos citas: la Agenda dice
  // «sesión 1 de 2» y «sesión 2 de 2», y la segunda la lleva igual que la primera.
  {
    patient: "Rosa Quispe",
    professional: ANA_ID,
    room: 0,
    day: 1,
    start: "09:00",
    end: "10:00",
    // La 46 es un molar: su endodoncia es la posterior, como su tratamiento (QA del 9 nov).
    service: "ENDODONCIA_POSTERIOR",
    status: "programada",
    planItemIds: [endo46.id],
  },
  {
    patient: "Rosa Quispe",
    professional: ANA_ID,
    room: 0,
    day: 8,
    start: "09:00",
    end: "10:00",
    // La 46 es un molar: su endodoncia es la posterior, como su tratamiento (QA del 9 nov).
    service: "ENDODONCIA_POSTERIOR",
    status: "programada",
    planItemIds: [endo46.id],
  },
  // Marco vino a su control de ortodoncia hace 9 días y la cita quedó «atendida», pero nadie
  // registró el control: su «Qué sigue» lo avisa al reservar (QA de la ficha del 8 nov).
  {
    patient: "Marco Torres",
    professional: ANA_ID,
    room: 1,
    day: -9,
    start: "16:00",
    end: "16:30",
    service: "ORTODONCIA_CTRL",
    status: "atendida",
    planItemIds: [marcoCtrl.id],
  },
  // Ayer, sin cerrar: nadie marcó si vinieron. Inicio las pide en «Te espera» con «No vino»,
  // y su ficha, en «Qué sigue», con «¿Vino?».
  {
    patient: "Elena Huamán",
    professional: ANA_ID,
    room: 0,
    day: -1,
    start: "10:00",
    end: "10:45",
    service: "OBTURACION",
  },
  {
    patient: "Carlos Paredes",
    professional: LUIS_ID,
    room: 1,
    day: -1,
    start: "15:30",
    end: "16:00",
    service: "ORTODONCIA_CTRL",
    status: "confirmada",
  },
  // Tarde de hoy: la agenda muestra «lo que viene», huecos entre citas y por confirmar.
  {
    patient: "Carmen Rojas",
    professional: ANA_ID,
    room: 0,
    day: 0,
    start: "15:00",
    end: "15:45",
    service: "LIMPIEZA",
    status: "confirmada",
  },
  {
    patient: "Carlos Paredes",
    professional: LUIS_ID,
    room: 1,
    day: 0,
    start: "15:30",
    end: "16:30",
    service: "ENDODONCIA",
  },
  {
    patient: "Elena Huamán",
    professional: LUIS_ID,
    room: 1,
    day: 0,
    start: "17:00",
    end: "17:30",
    service: "ORTODONCIA_CTRL",
  },
  // Ayer: ejecutada, ausencia y cancelación (estas dos últimas liberan recurso).
  {
    patient: "Elena Huamán",
    professional: ANA_ID,
    room: 0,
    day: -1,
    start: "09:00",
    end: "09:45",
    service: "LIMPIEZA",
    status: "atendida",
  },
  {
    patient: "Carlos Paredes",
    professional: LUIS_ID,
    room: 1,
    day: -1,
    start: "09:00",
    end: "09:30",
    service: "ORTODONCIA_CTRL",
    status: "no_asistio",
  },
  {
    patient: "Carmen Rojas",
    professional: ANA_ID,
    room: 0,
    day: -1,
    start: "09:00",
    end: "09:45",
    service: "LIMPIEZA",
    status: "cancelada",
  },
]
/** Las citas reservadas, por persona, día y hora: para marcar después quién llegó hoy. */
const reservedAt = new Map<string, string>()
for (const item of agendaSeed) {
  const seedPatientId = patientIdByName.get(item.patient)
  if (!seedPatientId) throw new Error(`Falta el paciente semilla ${item.patient}`)
  const reserved = await createAppointment(db, ORG_A, ANA_ID, {
    branchId: miraflores.id,
    patientId: seedPatientId,
    professionalUserId: item.professional,
    roomId: roomA(item.room),
    serviceId: serviceIdA(item.service),
    startsAt: lima(item.day, item.start),
    endsAt: lima(item.day, item.end),
    status: item.status ?? "programada",
    ...(item.planItemIds ? { planItemIds: item.planItemIds } : {}),
  })
  reservedAt.set(`${item.patient}|${item.day}|${item.start}`, reserved.id)
  // Una excepción de recepción para ver cómo se marca en la Agenda: mañana, antes de que abra.
  if (item.patient === "Rosa Quispe" && item.day === 0 && item.start === "09:00") {
    await createAppointment(db, ORG_A, ANA_ID, {
      branchId: miraflores.id,
      patientId: seedPatientId,
      professionalUserId: item.professional,
      serviceId: serviceIdA("LIMPIEZA"),
      startsAt: lima(1, "07:00"),
      endsAt: lima(1, "07:30"),
      outsideSchedule: true,
      notice: false,
    })
  }
  if (item.patient === "Rosa Quispe" && item.day === 1) {
    await db.transaction(async (tx) => {
      const control = await createFollowUp(tx, ORG_A, ANA_ID, rosaPatientId, {
        kind: "tratamiento",
        planItemId: endo46.id,
        title: "Control de evolución endodóntica",
        dueAt: lima(1, "09:00"),
      })
      await scheduleFollowUp(tx, ORG_A, ANA_ID, rosaPatientId, control.id, {
        appointmentId: reserved.id,
      })
    })
  }
}
// Marco: su control de ortodoncia se aceptó y se reservó antes de esa cita de hace 9 días (la
// semilla lo crea hoy; aquí queda en sus fechas, así la cita de verdad lo llevaba).
await db.update(treatmentPlanItem).set({ createdAt: daysAgo(14) }).where(eq(treatmentPlanItem.id, marcoCtrl.id))
await db
  .update(treatmentBudget)
  .set({ createdAt: daysAgo(14), presentedAt: daysAgo(13), decidedAt: daysAgo(12) })
  .where(eq(treatmentBudget.id, marcoBudget.id))
await db.update(appointmentPlanItem).set({ createdAt: daysAgo(12) }).where(eq(appointmentPlanItem.planItemId, marcoCtrl.id))
// Su cita la cerró recepción con «Vino» al día siguiente: a la Dra. Ana le sale en «Te espera»
// «quedó atendida sin registrar», hasta que la registra o dice que no hace falta.
const marcoVisit = reservedAt.get("Marco Torres|-9|16:00")
if (marcoVisit)
  await db.insert(auditEvent).values({
    organizationId: ORG_A,
    actorUserId: RECEPCION_ID,
    entity: "appointment",
    entityId: marcoVisit,
    action: "appointment.status_atendida",
    metadata: { from: "confirmada", by: "vino", withoutEncounter: true },
    createdAt: daysAgo(8),
  })
// Dos citas de hace más de un mes que nadie cerró: Inicio las junta en una fila para revisarlas
// de una vez, y no tapan las de ayer.
for (const [name, day] of [
  ["Carmen Rojas", -40],
  ["Elena Huamán", -52],
] as const) {
  await createAppointment(db, ORG_A, ANA_ID, {
    branchId: miraflores.id,
    patientId: patientIdByName.get(name)!,
    professionalUserId: ANA_ID,
    roomId: roomA(0),
    serviceId: serviceIdA("LIMPIEZA"),
    startsAt: lima(day, "07:15"),
    endsAt: lima(day, "07:45"),
    status: "confirmada",
    outsideSchedule: true,
    notice: false,
  })
}

// La sala de espera de la Dra. Ana hoy (tablero 7): Lucía llegó y espera, y
// Rosa ya está en atención (su evaluación en borrador de hoy se une a su cita
// y la llegada queda marcada a esa hora). Ana es propietaria y atiende: su
// Inicio le muestra «Mis pacientes de hoy».
const luciaToday = reservedAt.get("Lucía Fernández|0|11:00")
const rosaToday = reservedAt.get("Rosa Quispe|0|09:00")
if (!luciaToday || !rosaToday) throw new Error("Faltan las citas de hoy de la semilla")
await setAppointmentArrival(db, ORG_A, ANA_ID, luciaToday, true)
await createEncounter(db, ORG_A, ANA_ID, rosaPatientId, { appointmentId: rosaToday })

// «Antes de tu cita» (mesa del 13 nov, entrega 8, caso C2): Marta tiene cita hoy con la Dra. Ana, y
// recepción anotó «Dolor en muela de abajo». Ayer contó desde su enlace a qué viene y cuánto le duele:
// al atenderla, «Hoy viene a…» lo trae con «Usar como motivo», sin teclear. Su próxima cita, en tres
// meses, aún no tiene lo de esa visita: su enlace se lo vuelve a preguntar (C6).
{
  const [martaRow] = await db
    .select({ patientId: patient.id, personId: patient.personId })
    .from(patient)
    .innerJoin(contact, and(eq(contact.organizationId, patient.organizationId), eq(contact.id, patient.personId)))
    .where(and(eq(patient.organizationId, ORG_A), eq(contact.docNumber, "70090815")))
    .limit(1)
  if (!martaRow) throw new Error("Falta Marta en la semilla")
  const martaToday = await createAppointment(db, ORG_A, RECEPCION_ID, {
    branchId: miraflores.id,
    patientId: martaRow.patientId,
    professionalUserId: ANA_ID,
    roomId: roomA(2),
    startsAt: lima(0, "16:00"),
    endsAt: lima(0, "16:45"),
    status: "confirmada",
    reason: "Dolor en muela de abajo",
    notice: false,
  })
  await createAppointment(db, ORG_A, RECEPCION_ID, {
    branchId: miraflores.id,
    patientId: martaRow.patientId,
    professionalUserId: ANA_ID,
    roomId: roomA(2),
    serviceId: serviceIdA("LIMPIEZA"),
    startsAt: lima(90, "10:00"),
    endsAt: lima(90, "10:45"),
    notice: false,
    outsideSchedule: true,
  })
  const yesterday = new Date(lima(-1, "14:27"))
  const [told] = await db.insert(appointmentVisitAnswer).values({
    organizationId: ORG_A,
    patientId: martaRow.patientId,
    appointmentId: martaToday.id,
    reason: "Me duele la muela de abajo a la derecha hace 3 días, sobre todo de noche",
    pain: "si",
    painLevel: 8,
    more: "Que me avisen antes de la inyección",
    respondentContactId: martaRow.personId,
    submittedVia: "enlace",
    submittedAt: yesterday,
  }).returning({ id: appointmentVisitAnswer.id })
  await db.insert(auditEvent).values({
    organizationId: ORG_A,
    actorUserId: `contact:${martaRow.personId}`,
    entity: "appointment_visit_answer",
    entityId: told!.id,
    action: "visit_answer.sent",
    metadata: { patientId: martaRow.patientId, appointmentId: martaToday.id, via: "enlace" },
    createdAt: yesterday,
  })
}

// «¿Cambió algo?» (mesa del 13 nov, entrega 10, caso C6): Elena se registró sola hace dos meses, antes
// de su limpieza de entonces, y dijo que toma warfarina. Pasado el mes, su enlace para la cita de
// pasado mañana empieza con «¿Cambió algo en tu salud o en tus medicinas desde tu última visita?»;
// recepción ve en su página «Antes de su cita: por responder», sin nada de lo que dijo.
{
  const twoMonthsAgo = new Date(lima(-60, "18:20"))
  await db.transaction((tx) =>
    registerPatient(
      tx,
      ORG_A,
      { kind: "public", entryPoint: "qr" },
      {
        submissionId: randomUUID(),
        formVersion: registrationConfig.version,
        answers: {
          demographics: {
            displayName: "Elena Vargas Núñez",
            givenNames: "Elena",
            familyName: "Vargas Núñez",
            birthDate: "1958-08-02",
            sex: "F",
            // Su propio celular: el de Carla (+51987000939, entrega 7) haría esperar su registro a recepción.
            phone: "+51987000941",
            docType: "DNI",
            docNumber: "70090816",
          },
          respondent: "patient",
          privacyAccepted: true,
          health: {
            allergies: { state: "none", items: [] },
            conditions: { state: "recorded", items: [{ name: "Fibrilación auricular" }] },
            anticoagulants: { state: "recorded", detail: "warfarina 5 mg" },
            boneMedicines: { state: "none" },
            medications: { state: "none", items: [] },
          },
        },
      },
    ),
  )
  const [elena] = await db
    .select({ patientId: patient.id })
    .from(patient)
    .innerJoin(contact, and(eq(contact.organizationId, patient.organizationId), eq(contact.id, patient.personId)))
    .where(and(eq(patient.organizationId, ORG_A), eq(contact.docNumber, "70090816")))
    .limit(1)
  const elenaId = elena?.patientId
  if (!elenaId) throw new Error("Falta Elena en la semilla")
  // Lo dijo hace dos meses: la declaración guarda ese día (se siembra con el dueño de la base).
  await db
    .update(patientHealthDeclaration)
    .set({ saidAt: twoMonthsAgo })
    .where(and(eq(patientHealthDeclaration.organizationId, ORG_A), eq(patientHealthDeclaration.patientId, elenaId)))
  // Su limpieza de entonces, antes de que abra la sede: no choca con la historia de Reportes.
  await db.insert(appointment).values({
    organizationId: ORG_A,
    branchId: miraflores.id,
    patientId: elenaId,
    professionalUserId: ANA_ID,
    roomId: roomA(2),
    serviceId: serviceIdA("LIMPIEZA"),
    startsAt: new Date(lima(-59, "07:10")),
    endsAt: new Date(lima(-59, "07:40")),
    durationMin: 30,
    status: "atendida",
    createdBy: ANA_ID,
  })
  await createAppointment(db, ORG_A, RECEPCION_ID, {
    branchId: miraflores.id,
    patientId: elenaId,
    professionalUserId: ANA_ID,
    roomId: roomA(2),
    serviceId: serviceIdA("LIMPIEZA"),
    startsAt: lima(2, "07:15"),
    endsAt: lima(2, "07:45"),
    notice: false,
    outsideSchedule: true,
  })
}

// El control se cumple con la visita que toca (ADR 0152).
// - Sofía Ramírez: su control de mantenimiento de 6 meses, indicado hace 5, ya
//   está en su ventana, y mañana tiene una limpieza dada desde la Agenda, sin
//   unir al control. Al firmar esa atención, el cierre ofrece «Cumple su control
//   de mantenimiento». Mientras, «Avisar un control» no le escribe: ya tiene cita.
// - Jorge Salinas: vino hace dos años, su control venció hace casi dos y no
//   volvió. Está en «Por invitar a volver»: un control olvidado ya no lo saca.
{
  const [limpieza] = await db
    .select({ name: serviceCatalog.name })
    .from(serviceCatalog)
    .where(and(eq(serviceCatalog.id, serviceIdA("LIMPIEZA")), eq(serviceCatalog.organizationId, ORG_A)))
  const sofia = await createPatient(db, ORG_A, ANA_ID, {
    displayName: "Sofía Ramírez",
    givenNames: "Sofía",
    familyName: "Ramírez",
    birthDate: "1988-07-03",
    phone: "+51987650710",
    registeredBranchId: miraflores.id,
  })
  await db.insert(clinicalFollowUp).values({
    organizationId: ORG_A,
    patientId: sofia.id,
    kind: "mantenimiento",
    title: "Control de mantenimiento",
    dueAt: new Date(lima(30, "09:00")),
    createdBy: ANA_ID,
    createdAt: new Date(lima(-150, "10:00")),
  })
  // La cita va directo a la base: la semilla no depende del día de la semana en que corre.
  await db.insert(appointment).values({
    organizationId: ORG_A,
    branchId: miraflores.id,
    patientId: sofia.id,
    professionalUserId: ANA_ID,
    roomId: roomA(2),
    serviceId: serviceIdA("LIMPIEZA"),
    serviceName: limpieza?.name ?? null,
    startsAt: new Date(lima(1, "17:00")),
    endsAt: new Date(lima(1, "17:45")),
    durationMin: 45,
    status: "programada",
    createdBy: ANA_ID,
  })
  const jorge = await createPatient(db, ORG_A, ANA_ID, {
    displayName: "Jorge Salinas",
    givenNames: "Jorge",
    familyName: "Salinas",
    birthDate: "1979-11-21",
    phone: "+51987650711",
    registeredBranchId: miraflores.id,
  })
  // Antes de que abra la sede: no choca con la historia de Reportes.
  await db.insert(appointment).values({
    organizationId: ORG_A,
    branchId: miraflores.id,
    patientId: jorge.id,
    professionalUserId: ANA_ID,
    roomId: roomA(2),
    serviceId: serviceIdA("LIMPIEZA"),
    serviceName: limpieza?.name ?? null,
    startsAt: new Date(lima(-730, "07:10")),
    endsAt: new Date(lima(-730, "07:40")),
    durationMin: 30,
    status: "atendida",
    createdBy: ANA_ID,
  })
  await db.insert(clinicalFollowUp).values({
    organizationId: ORG_A,
    patientId: jorge.id,
    kind: "mantenimiento",
    title: "Control de mantenimiento",
    dueAt: new Date(lima(-550, "09:00")),
    createdBy: ANA_ID,
    createdAt: new Date(lima(-730, "08:00")),
  })
}

// «Llamar» en «Te espera» de recepción: a Carmen se le recordó su cita de mañana y no confirmó.
const carmenTomorrow = reservedAt.get("Carmen Rojas|1|09:00")
if (!carmenTomorrow) throw new Error("Falta la cita de mañana de la semilla")
await db.insert(automationJob).values({
  organizationId: ORG_A,
  kind: "recordatorio_cita",
  status: "enviado",
  dedupeKey: `recordatorio_cita:${carmenTomorrow}:24`,
  scheduledFor: new Date(),
  appointmentId: carmenTomorrow,
})

// R3: la duda clínica de Rosa le llega a quien la atendió por última vez, que
// la responde desde «Te espera» de Inicio, sin entrar a la Bandeja.
const rosaClinicalAt = new Date(Date.now() - 40 * 60_000)
const rosaAsked = await seedMessage({
  orgId: ORG_A,
  conversationId: convRosa.id,
  direction: "in",
  senderKind: "contact",
  body: "¿Puedo tomar ibuprofeno después de la extracción?",
  externalId: "seed-msg-rosa-ibuprofeno",
  status: "received",
  createdAt: rosaClinicalAt,
})
await db
  .update(conversation)
  .set({ lastInboundAt: rosaClinicalAt, lastMessageAt: rosaClinicalAt })
  .where(eq(conversation.id, convRosa.id))
await createHandoff(db, ORG_A, null, {
  conversationId: convRosa.id,
  reason: "Duda clínica: ibuprofeno después de la extracción",
  summary: "Escribió: «¿Puedo tomar ibuprofeno después de la extracción?»",
  priority: "media",
  createdBy: "agent",
  clinical: true,
  sourceMessageId: rosaAsked.id,
})
for (const seed of [
  seedAgent,
  seedAutomation,
  seedClinicalForms,
  seedInventory,
  seedFinance,
  // Después de Inventario: materiales de dos servicios, la atención de Rosa descontada y un cepillo vendido.
  seedMaterialsAndSales,
  seedMailbox,
  seedOpportunities,
  seedPortal,
  seedWorkspace,
  // Recepción, odontólogo y caja con la clave de la semilla.
  seedRoles,
]) {
  await db.transaction((tx) => seed(tx, domainSeed))
}

// Fichas de consulta (ADR 0117), los casos de la mesa del 13 nov. Las cuatro del producto ya están
// (`seedClinicalForms`); una clínica nueva las trae «Sin mirar» («Miraste 0 de 4», caso C11).
// - C5 · Diego Ramos, 14 años, en ortodoncia con el Dr. Luis: su ficha del 12 oct ya finalizada y hoy
//   su control, en atención. «Fichas para esta atención» ofrece la de ortodoncia por la especialidad
//   de su cita, y «Empezar la de hoy» la abre con la del 12 oct al lado.
// - C3 · Thiago, 6 años, con una cita sin servicio con la Dra. Ana: se le ofrece la de odontopediatría
//   por su edad, y la odontoestomatológica por la especialidad de quien atiende.
// - Entrega 11 · Mateo Flores, 16 años, control de ortodoncia con el Dr. Luis: la ficha de hoy ya
//   empezada y lo que propuso Clío al dictar: overjet y clase I izquierda por aceptar, la clase II
//   derecha sin su división (por revisar: la elige él) y el overbite ya aceptado.
{
  const [ortho] = await db
    .select()
    .from(clinicalFormTemplate)
    .where(
      and(
        eq(clinicalFormTemplate.organizationId, ORG_A),
        eq(clinicalFormTemplate.key, "ficha-de-ortodoncia"),
        eq(clinicalFormTemplate.status, "publicado"),
      ),
    )
    .limit(1)
  if (!ortho) throw new Error("Falta la ficha de ortodoncia del producto en la demo")
  const diego = await createPatient(db, ORG_A, ANA_ID, {
    displayName: "Diego Ramos Cárdenas",
    givenNames: "Diego",
    familyName: "Ramos Cárdenas",
    birthDate: "2012-04-18",
    phone: "+51987650730",
    registeredBranchId: miraflores.id,
  })
  // La del 12 oct (32 días antes de la demo), finalizada por el Dr. Luis.
  const october = daysAgo(32)
  await db.insert(clinicalFormResponse).values({
    organizationId: ORG_A,
    templateId: ortho.id,
    templateVersion: ortho.version,
    templateTitle: ortho.title,
    templateSnapshot: ortho.schema,
    patientId: diego.id,
    professionalUserId: LUIS_ID,
    authorUserId: LUIS_ID,
    status: "finalizado",
    source: "staff",
    finalizedAt: october,
    createdAt: october,
    updatedAt: october,
    answers: {
      clase_molar_derecha: "Clase II división 1",
      clase_molar_izquierda: "Clase I",
      clase_canina_derecha: "Clase II",
      clase_canina_izquierda: "Clase I",
      overjet: 6,
      overbite: 4,
      linea_media_superior: "Centrada",
      linea_media_inferior: "Desviada a la derecha",
      linea_media_inferior_mm: 2,
      mordida_cruzada: ["Posterior derecha"],
      apinamiento: "Moderado",
      habitos: ["Respiración bucal"],
      observaciones: "Inicio de aparatología fija superior e inferior.",
    },
  })
  const diegoToday = await createAppointment(db, ORG_A, ANA_ID, {
    branchId: miraflores.id,
    patientId: diego.id,
    professionalUserId: LUIS_ID,
    serviceId: serviceIdA("ORTODONCIA_CTRL"),
    startsAt: lima(0, "10:30"),
    endsAt: lima(0, "11:00"),
    status: "confirmada",
    outsideSchedule: true,
    overrideBusy: true,
    notice: false,
  })
  await createEncounter(db, ORG_A, LUIS_ID, diego.id, { appointmentId: diegoToday.id })

  const thiago = await createPatient(db, ORG_A, ANA_ID, {
    displayName: "Thiago Quispe Ramos",
    givenNames: "Thiago",
    familyName: "Quispe Ramos",
    birthDate: "2020-06-02",
    phone: "+51987650731",
    registeredBranchId: miraflores.id,
  })
  // Su cita no dice de qué es: recepción la dio sin servicio.
  const thiagoToday = await createAppointment(db, ORG_A, ANA_ID, {
    branchId: miraflores.id,
    patientId: thiago.id,
    professionalUserId: ANA_ID,
    startsAt: lima(0, "12:00"),
    endsAt: lima(0, "12:30"),
    status: "confirmada",
    reason: "Manchas en las muelas de abajo",
    outsideSchedule: true,
    overrideBusy: true,
    notice: false,
  })
  await createEncounter(db, ORG_A, ANA_ID, thiago.id, { appointmentId: thiagoToday.id })

  // Gloria, 62 años, viene hoy en la tarde con el Dr. Salas a Miraflores para la exodoncia de la 48
  // (QA del 16 nov, B4): sin atención abierta, para empezarla desde su agenda y anotar su presión.
  const gloria = await createPatient(db, ORG_A, ANA_ID, {
    displayName: "Gloria Huamán Rivas",
    givenNames: "Gloria",
    familyName: "Huamán Rivas",
    birthDate: "1964-03-08",
    sex: "F",
    phone: "+51987650733",
    registeredBranchId: miraflores.id,
  })
  await createAppointment(db, ORG_A, ANA_ID, {
    branchId: miraflores.id,
    patientId: gloria.id,
    professionalUserId: SALAS_ID,
    serviceId: serviceIdA("EXODONCIA"),
    startsAt: lima(0, "15:00"),
    endsAt: lima(0, "15:45"),
    status: "confirmada",
    reason: "Extracción de la muela del juicio de abajo (48)",
    outsideSchedule: true,
    overrideBusy: true,
    notice: false,
  })
  // Reglas clínicas del 18 nov: toma alendronato y en recepción lo escribieron a mano, con la dosis,
  // sin elegirlo de la lista. Se reconoce por su nombre estándar (ácido alendrónico, M05BA04): arriba
  // de su ficha sale «Medicina para los huesos», la exodoncia de la 48 avisa del riesgo de
  // osteonecrosis y su consentimiento nace con ese riesgo propio.
  await savePatientHealth(db, ORG_A, ANA_ID, gloria.id, {
    expectedRevision: 0,
    reviewStatus: { allergies: "unknown", conditions: "unknown", medications: "recorded" },
    conditions: [],
    medications: [{ name: "alendronato 70 mg semanal" }],
  })
  // Su consentimiento de la exodoncia, preparado y sin enviar: nace con «Riesgos propios de su caso»
  // (la osteonecrosis por el alendronato), que se cambia o se borra en su fila de Documentos.
  const [gloriaExodoncia] = await db
    .select({ id: consentTemplate.id })
    .from(consentTemplate)
    .where(
      and(
        eq(consentTemplate.organizationId, ORG_A),
        eq(consentTemplate.key, "exodoncia"),
        eq(consentTemplate.status, "publicado"),
      ),
    )
    .limit(1)
  if (gloriaExodoncia)
    await db.transaction((tx) =>
      createConsentDocument(tx, ORG_A, SALAS_ID, {
        templateId: gloriaExodoncia.id,
        patientId: gloria.id,
        procedureRef: "Exodoncia de la pieza 48",
      }),
    )

  const mateo = await createPatient(db, ORG_A, ANA_ID, {
    displayName: "Mateo Flores Guzmán",
    givenNames: "Mateo",
    familyName: "Flores Guzmán",
    birthDate: "2010-02-11",
    phone: "+51987650732",
    registeredBranchId: miraflores.id,
  })
  const mateoToday = await createAppointment(db, ORG_A, ANA_ID, {
    branchId: miraflores.id,
    patientId: mateo.id,
    professionalUserId: LUIS_ID,
    serviceId: serviceIdA("ORTODONCIA_CTRL"),
    startsAt: lima(0, "11:30"),
    endsAt: lima(0, "12:00"),
    status: "confirmada",
    outsideSchedule: true,
    overrideBusy: true,
    notice: false,
  })
  const mateoVisit = await createEncounter(db, ORG_A, LUIS_ID, mateo.id, { appointmentId: mateoToday.id })
  const dictatedAt = new Date()
  const [mateoForm] = await db
    .insert(clinicalFormResponse)
    .values({
      organizationId: ORG_A,
      templateId: ortho.id,
      templateVersion: ortho.version,
      templateTitle: ortho.title,
      templateSnapshot: ortho.schema,
      patientId: mateo.id,
      encounterId: mateoVisit.id,
      professionalUserId: LUIS_ID,
      authorUserId: LUIS_ID,
      status: "borrador",
      source: "staff",
      answers: { overbite: 3 },
    })
    .returning({ id: clinicalFormResponse.id })
  if (!mateoForm) throw new Error("No se creó la ficha de Mateo")
  // Lo que Clío propuso del dictado, con la forma que guarda el servicio (`prepareFormAnswer`).
  const proposal = (fieldId: string, label: string, type: string, order: number, value: unknown, extra: Record<string, unknown> = {}) => ({
    responseId: mateoForm.id,
    fieldId,
    formTitle: ortho.title,
    label,
    type,
    order,
    value,
    ...extra,
  })
  await db.insert(encounterDictationSuggestion).values([
    {
      organizationId: ORG_A,
      patientId: mateo.id,
      encounterId: mateoVisit.id,
      professionalUserId: LUIS_ID,
      kind: "ficha",
      payload: proposal("overjet", "Overjet", "numero", 4, 5, { unit: "mm" }),
      sourceText: "Overjet de cinco milímetros",
      status: "lista",
    },
    {
      organizationId: ORG_A,
      patientId: mateo.id,
      encounterId: mateoVisit.id,
      professionalUserId: LUIS_ID,
      kind: "ficha",
      payload: proposal("clase_molar_izquierda", "Clase molar izquierda (Angle)", "opcion_unica", 1, "Clase I"),
      sourceText: "Clase uno molar izquierda",
      status: "lista",
    },
    {
      organizationId: ORG_A,
      patientId: mateo.id,
      encounterId: mateoVisit.id,
      professionalUserId: LUIS_ID,
      kind: "ficha",
      payload: proposal("clase_molar_derecha", "Clase molar derecha (Angle)", "opcion_unica", 0, null),
      sourceText: "clase dos molar derecha",
      status: "por_revisar",
      note: "Dijiste «clase dos molar derecha»: no alcanza para elegir entre «Clase II división 1» y «Clase II división 2». Elige tú.",
    },
    {
      organizationId: ORG_A,
      patientId: mateo.id,
      encounterId: mateoVisit.id,
      professionalUserId: LUIS_ID,
      kind: "ficha",
      payload: proposal("overbite", "Overbite", "numero", 5, 3, { unit: "mm" }),
      sourceText: "overbite de tres",
      status: "confirmada",
      entityId: mateoForm.id,
      decidedBy: LUIS_ID,
      decidedAt: dictatedAt,
    },
  ])
  // Lo que se dijo en esa pausa, guardado con la atención (ADR 0213).
  await db.insert(encounterDictationSegment).values({
    organizationId: ORG_A,
    patientId: mateo.id,
    encounterId: mateoVisit.id,
    segmentId: "c0a7e000-0000-4000-8000-000000000001",
    transcript: "Overbite de tres. Overjet de cinco milímetros. Clase uno molar izquierda y clase dos molar derecha.",
    saidAt: dictatedAt,
    createdBy: LUIS_ID,
    organizedAt: dictatedAt,
    // El repaso al terminar ya la leyó y la partió en turnos (mesa del 20 nov 2026, P4).
    turns: [{ quien: "dra", texto: "Overbite de tres. Overjet de cinco milímetros. Clase uno molar izquierda y clase dos molar derecha." }],
    reviewedAt: dictatedAt,
  })
  // Lo que Mateo contó de su salud en la conversación (mesa del 20 nov 2026): queda propuesto, sin
  // confirmar, con la forma que guarda el servicio (`prepareHealth`); «que yo sepa no» es «no sabe».
  const healthSaid = "Tomo loratadina por la rinitis. ¿Alérgico a algo? Que yo sepa no."
  await db.insert(encounterDictationSegment).values({
    organizationId: ORG_A,
    patientId: mateo.id,
    encounterId: mateoVisit.id,
    segmentId: "c0a7e000-0000-4000-8000-000000000002",
    transcript: healthSaid,
    saidAt: dictatedAt,
    createdBy: LUIS_ID,
    organizedAt: dictatedAt,
    turns: [
      { quien: "paciente", texto: "Tomo loratadina por la rinitis." },
      { quien: "dra", texto: "¿Alérgico a algo?" },
      { quien: "paciente", texto: "Que yo sepa no." },
    ],
    reviewedAt: dictatedAt,
  })
  await db.insert(encounterDictationSuggestion).values({
    organizationId: ORG_A,
    patientId: mateo.id,
    encounterId: mateoVisit.id,
    professionalUserId: LUIS_ID,
    kind: "salud",
    payload: {
      declarante: "paciente",
      medications: { state: "recorded", items: [{ name: "loratadina" }] },
      conditions: { state: "recorded", items: [{ name: "rinitis" }] },
      allergies: { state: "unknown", items: [] },
    },
    sourceText: healthSaid,
    status: "lista",
  })
}
// Configuración › Comisiones por profesional con cada caso: el odontólogo de la demo comisiona solo
// por la endodoncia (lo demás que atiende no comisiona), junto a quien tiene porcentaje y servicios aparte.
await db.transaction((tx) =>
  setCommissionException(tx, ORG_A, ANA_ID, {
    professionalUserId: "seed-user-dentista",
    serviceId: serviceIdA("ENDODONCIA"),
    rateBps: 5000,
  }),
)
// «Tus mensajes» (ADR 0040): Carmen pidió por teléfono no recibir recordatorios
// (en su página se ve apagado y, con «Recordar la cita» prendida, «Te espera»
// pide llamarla el día antes de su cita); Diego no quiere ningún mensaje.
await db.transaction(async (tx) => {
  await setMessageChoice(tx, ORG_A, ANA_ID, contactIdByName.get("Carmen Rojas")!, {
    choice: "recordatorio",
    receive: false,
    source: "telefono",
  })
  await setMessageChoice(tx, ORG_A, ANA_ID, contactIdByName.get("Diego Salazar")!, {
    choice: "ninguno",
    receive: false,
    source: "presencial",
  })
})
// Quién atiende qué (ADR 0039): la Dra. Rojas, Endodoncia; Ana, Cirugía oral
// (la de la biblioteca, renombrada) y lo general; Luis, el ortodoncista de la
// demo, Ortodoncia y lo general (revisión final del 15 nov, clínica H4).
// Implantología queda sin nadie: la agenda ofrece a cualquiera y
// Especialidades lo avisa.
await db.transaction(async (tx) => {
  await setProfessionalSpecialties(tx, ORG_A, ANA_ID, ROJAS_ID, [specialtiesA.get("endodoncia")!])
  await setProfessionalSpecialties(tx, ORG_A, ANA_ID, ANA_ID, [
    specialtiesA.get("cirugia")!,
    specialtiesA.get("general")!,
  ])
  await setProfessionalSpecialties(tx, ORG_A, ANA_ID, LUIS_ID, [specialtiesA.get("ortodoncia")!, specialtiesA.get("general")!])
})
// Firmado en papel (fase 3, paso 2B): la anestesia local de la exodoncia, con
// la foto de la hoja firmada; el pendiente se cierra con método «papel».
{
  const [paperPending] = await db
    .select({ id: consentDocument.id, sections: consentDocument.sectionsSnapshot })
    .from(consentDocument)
    .innerJoin(consentTemplate, eq(consentTemplate.id, consentDocument.templateId))
    .where(
      and(
        eq(consentDocument.organizationId, ORG_A),
        eq(consentDocument.patientId, domainSeed.patientId),
        eq(consentDocument.status, "pendiente"),
        eq(consentTemplate.key, "anestesia-local"),
      ),
    )
    .limit(1)
  if (paperPending) {
    const photo = await putDemoBytes(domainSeed.patientId, await demoSignedSheet(), "image/png")
    const sheet = await registerPatientDocument(db, ORG_A, ANA_ID, domainSeed.patientId, {
      category: "consentimiento",
      label: "[DEMO] Hoja firmada: Anestesia local odontológica",
      storageKey: photo.objectKey,
      contentType: "image/png",
      sizeBytes: photo.size,
      thumbnailKey: photo.thumbnailKey,
    })
    await signConsentDocument(db, ORG_A, ANA_ID, paperPending.id, {
      signerKind: "paciente",
      signerContactId: domainSeed.contactId,
      comprehensionConfirmed: true,
      method: "papel",
      paperDocumentId: sheet.id,
      // La hoja impresa llevaba los riesgos propios que tenga.
      personalRisksShown: (paperPending.sections as { personalRisks?: string[] } | null)?.personalRisks ?? null,
    })
  }
}
// «Su enlace» (fase 3, paso 6, ADR 0037): Pedro Ríos tiene su enlace para
// completar lo que le falta (documento y fecha de nacimiento) y ver su cita; y
// el consentimiento de la exodoncia se le envió a la paciente para firmarlo
// desde su teléfono: en su página dice «Se le envió para firmar».
if (pedroRiosPerson) {
  const pedroLink = await db.transaction((tx) =>
    issuePersonalLink(
      tx,
      ORG_A,
      { contactId: pedroRiosPerson, patientId: pedroRios.id, createdBy: ANA_ID },
      { secretsKey },
    ),
  )
  console.log(`«Tus pendientes» de Pedro Ríos (dental-smile): /pendientes?token=${pedroLink.token}`)
  // A Pedro le falta su fecha y su documento: el consentimiento que se le envió se lee
  // en su teléfono y dice, antes de leer, que lo firma en su cita (ADR 0167).
  const [endodontics] = await db
    .select({ id: consentTemplate.id })
    .from(consentTemplate)
    .where(
      and(
        eq(consentTemplate.organizationId, ORG_A),
        eq(consentTemplate.key, "endodoncia"),
        eq(consentTemplate.status, "publicado"),
      ),
    )
    .limit(1)
  if (endodontics) {
    await db.transaction(async (tx) => {
      const toRead = await createConsentDocument(tx, ORG_A, ANA_ID, {
        templateId: endodontics.id,
        patientId: pedroRios.id,
        procedureRef: "Endodoncia pieza 46",
      })
      await markConsentSentByLink(tx, ORG_A, ANA_ID, toRead.id)
    })
    console.log(`Su consentimiento, para leer y firmar en la cita: /pendientes?abre=firma&token=${pedroLink.token}`)
  }
}
// Un familiar sin autorización (ADR 0167): Jorge, hermano de Rosa, quedó vinculado
// a ella sin ninguna facultad y tiene un enlace de antes. Abierto, no le muestra la
// cita de Rosa ni le deja tocarla; Sofi tampoco le daría uno.
{
  const [brother] = await db
    .insert(contact)
    .values({ organizationId: ORG_A, displayName: "Jorge Quispe", givenNames: "Jorge", familyName: "Quispe", phone: "+51987650011" })
    .returning({ id: contact.id })
  await db.insert(patientContact).values({
    organizationId: ORG_A,
    patientId: domainSeed.patientId,
    contactId: brother!.id,
    relationship: "family",
    createdBy: ANA_ID,
  })
  const brotherLink = await db.transaction((tx) =>
    issuePersonalLink(tx, ORG_A, { contactId: brother!.id, patientId: domainSeed.patientId, createdBy: ANA_ID }, { secretsKey }),
  )
  console.log(`El enlace de Jorge Quispe, familiar sin autorización (dental-smile): /pendientes?token=${brotherLink.token}`)
}
{
  const [exodonciaPending] = await db
    .select({ id: consentDocument.id })
    .from(consentDocument)
    .innerJoin(consentTemplate, eq(consentTemplate.id, consentDocument.templateId))
    .where(
      and(
        eq(consentDocument.organizationId, ORG_A),
        eq(consentDocument.patientId, domainSeed.patientId),
        eq(consentDocument.status, "pendiente"),
        eq(consentTemplate.key, "exodoncia"),
      ),
    )
    .limit(1)
  if (exodonciaPending) {
    await db.transaction((tx) => markConsentSentByLink(tx, ORG_A, ANA_ID, exodonciaPending.id))
    // Lo que abre «Firma tu consentimiento»: la hoja directo, con «‹ Tus pendientes» arriba.
    const rosaLink = await db.transaction((tx) =>
      issuePersonalLink(tx, ORG_A, { contactId: domainSeed.contactId, patientId: domainSeed.patientId, createdBy: ANA_ID }, { secretsKey }),
    )
    console.log(`«Firma tu consentimiento» de Rosa (dental-smile): /pendientes?abre=firma&token=${rosaLink.token}`)
  }
  // Y otro que ya firmó desde su teléfono: se ve con su firma y falta confirmarlo. Rosa
  // está hoy en atención (su borrador de hoy): al abrirla, arriba sale para confirmarlo ahí.
  const [implant] = await db
    .select({ id: consentTemplate.id })
    .from(consentTemplate)
    .where(
      and(
        eq(consentTemplate.organizationId, ORG_A),
        eq(consentTemplate.key, "implante"),
        eq(consentTemplate.status, "publicado"),
      ),
    )
    .limit(1)
  const [rosaDocument] = await db
    .select({ docNumber: contact.docNumber })
    .from(contact)
    .where(and(eq(contact.organizationId, ORG_A), eq(contact.id, domainSeed.contactId)))
    .limit(1)
  if (implant && rosaDocument?.docNumber) {
    await db.transaction(async (tx) => {
      const signed = await createConsentDocument(tx, ORG_A, ANA_ID, {
        templateId: implant.id,
        patientId: domainSeed.patientId,
        procedureRef: "Implante pieza 36 (primer molar inferior izquierdo)",
      })
      await markConsentSentByLink(tx, ORG_A, ANA_ID, signed.id)
      await signConsentByLink(tx, ORG_A, domainSeed.contactId, signed.id, {
        docNumber: rosaDocument.docNumber ?? "",
        comprehensionConfirmed: true,
        signatureData: { strokes: demoSignatureStrokes("Rosa Quispe") },
      }, { ip: "190.235.10.20", userAgent: "Mozilla/5.0 (Linux; Android 14) Chrome/128 Mobile" })
    })
  }
}
// Consentimientos firmados en la semilla: su PDF con huella, como al firmar
// desde la API (mismo generador).
for (const signed of await db
  .select({ id: consentDocument.id })
  .from(consentDocument)
  .where(
    and(
      eq(consentDocument.organizationId, ORG_A),
      eq(consentDocument.status, "firmado"),
      isNull(consentDocument.pdfDocumentId),
    ),
  )) {
  await generateConsentPdf({
    run: (fn) => fn(db),
    storage,
    orgId: ORG_A,
    userId: ANA_ID,
    consentId: signed.id,
  })
}
await db.transaction(async (tx) => {
  const { items } = await listOpportunities(tx, ORG_A, {
    contactId: rosaContactId,
    q: "Ortodoncia · evaluación inicial",
    limit: 1,
  })
  const commercial = items[0]
  if (!commercial) throw new Error("Falta la oportunidad de demostración conectada")
  await seedCrmActivity(tx, { ...domainSeed, opportunityId: commercial.id })
})
await db.transaction((tx) => seedChannels(tx, domainSeed, secretsKey, { fetch }))
await db.transaction((tx) => seedWebchat(tx, domainSeed, { secretsKey, fetch }))
// Dos años de historia de una clínica mediana en dos sedes: Reportes con
// tendencia, comparación con el año anterior y mapas de días y horas.
const reportsHistory = await db.transaction((tx) => {
  // `perUnit`: se cobra por pieza (una obturación por diente), y a veces van dos o tres.
  const service = (code: string, weight: number, firstVisit = false, perUnit = false) => {
    const found = catalogA.find((item) => item.code === code)
    if (!found || found.priceCents === null) throw new Error(`Falta el servicio semilla ${code}`)
    return {
      id: found.id,
      name: found.name,
      priceCents: found.priceCents,
      durationMin: found.durationMin ?? 30,
      weight,
      firstVisit,
      perUnit,
    }
  }
  return seedReports(tx, {
    orgId: ORG_A,
    ownerUserId: ANA_ID,
    branches: [
      { id: miraflores.id, roomIds: roomsMiraflores.map((room) => room.id), rent: 6_500_00 },
      { id: sanIsidro.id, roomIds: roomsSanIsidro.map((room) => room.id), rent: 4_800_00 },
    ],
    professionals: [
      {
        userId: ANA_ID,
        signerName: "Ana Torres",
        registration: "12345",
        branchId: miraflores.id,
        weekdays: [1, 2, 3, 4, 5, 6],
        occupancy: 0.8,
      },
      {
        userId: LUIS_ID,
        signerName: "Luis Prado",
        registration: "23456",
        branchId: miraflores.id,
        weekdays: [1, 2, 3, 4, 5, 6],
        occupancy: 0.66,
      },
      {
        userId: ROJAS_ID,
        signerName: "Elena Rojas",
        registration: "45678",
        branchId: miraflores.id,
        weekdays: [2, 4],
        afternoonOnly: true,
        occupancy: 0.85,
      },
      {
        userId: SALAS_ID,
        signerName: "Diego Salas",
        registration: "56789",
        branchId: sanIsidro.id,
        weekdays: [1, 2, 3, 4, 5, 6],
        occupancy: 0.7,
      },
    ],
    services: [
      service("EVALUACION", 1, true),
      service("LIMPIEZA", 30),
      service("OBTURACION", 26, false, true),
      service("ORTODONCIA_CTRL", 18),
      service("EXODONCIA", 8),
      service("ENDODONCIA", 7),
      service("BLANQUEAMIENTO", 5),
      service("CORONA", 6),
    ],
    patientIds: [...patientIdByName.values()],
  })
})
// Lo que contó el cobro por acción de esa historia (Reportes › Agente): la suscripción pasa a activa.
await db.transaction((tx) =>
  seedReportsAgent(tx, {
    orgId: ORG_A,
    dictating: [
      { userId: ANA_ID, fromMonthsAgo: 10, share: [0.25, 0.55] },
      { userId: LUIS_ID, fromMonthsAgo: 4, share: [0.3, 0.3] },
    ],
  }),
)
// Fase 3 de Reportes: comisiones pagadas, compras en cada estado de pago, promociones usadas y horarios con su historia.
const reportsFinance = await db.transaction((tx) =>
  seedReportsFinance(tx, {
    orgId: ORG_A,
    ownerUserId: ANA_ID,
    professionalIds: [ANA_ID, LUIS_ID, ROJAS_ID, SALAS_ID],
  }),
)
// Reportes › Pacientes: cuándo y por dónde nos buscó cada persona, cómo nos conoció y sus controles.
const patientsHistory = await db.transaction((tx) =>
  seedReportsPatients(tx, { orgId: ORG_A, ownerUserId: ANA_ID }),
)
// Fases 5 y 6 de Reportes: dos respuestas de Argos fijadas en el Resumen y las metas del mes, con la del mes anterior.
const reportsArgos = await db.transaction((tx) =>
  seedReportsArgos(tx, { orgId: ORG_A, ownerUserId: ANA_ID, professionalUserId: LUIS_ID }),
)
// Examen de Argos (issue 192): el avance de lo aceptado y los materiales que usaron las atenciones de los últimos 90 días.
const reportsProgress = await db.transaction((tx) =>
  seedReportsProgress(tx, {
    orgId: ORG_A,
    ownerUserId: ANA_ID,
    branchIds: [miraflores.id, sanIsidro.id],
  }),
)
// Cobrar en dos monedas: al final, con la historia ya en soles. Solo Dental Smile.
await db.transaction((tx) =>
  seedTwoCurrencies(tx, {
    orgId: ORG_A,
    ownerUserId: ANA_ID,
    branchId: miraflores.id,
    implantServiceId: serviceIdA("IMPLANTE"),
    cleaningServiceId: serviceIdA("LIMPIEZA"),
  }),
)
// «Mi calendario» (issue 46): Luis comparte su agenda; Google la pide todos los
// días y ayer la abrió un navegador que no reconoció, para ver el aviso.
await db.transaction(async (tx) => {
  await createMyCalendarFeed(tx, ORG_A, LUIS_ID, {
    secretsKey,
    feedBaseUrl: process.env.BETTER_AUTH_URL ?? null,
  })
  const [feed] = await tx
    .select()
    .from(calendarFeed)
    .where(and(eq(calendarFeed.organizationId, ORG_A), eq(calendarFeed.userId, LUIS_ID)))
  await tx
    .update(calendarFeed)
    .set({ knownClients: ["google"], createdAt: new Date(Date.now() - 20 * 86_400_000) })
    .where(eq(calendarFeed.id, feed!.id))
  /** Ese día a esa hora UTC, nunca después de ahora. */
  const at = (days: number, hour: number) => {
    const date = new Date()
    date.setUTCDate(date.getUTCDate() - days)
    date.setUTCHours(hour, 0, 0, 0)
    return new Date(Math.min(date.getTime(), Date.now()))
  }
  await tx.insert(calendarFeedUse).values([
    ...Array.from({ length: 7 }, (_, days) => ({
      organizationId: ORG_A,
      feedId: feed!.id,
      day: at(days, 15).toISOString().slice(0, 10),
      client: "google",
      hits: 6,
      firstAt: at(days, 11),
      lastAt: at(days, 15),
    })),
    {
      organizationId: ORG_A,
      feedId: feed!.id,
      day: at(1, 3).toISOString().slice(0, 10),
      client: "navegador",
      hits: 1,
      firstAt: at(1, 3),
      lastAt: at(1, 3),
    },
  ])
})
// Lo de la plataforma (administración, planes ficticios, clínicas de prueba,
// soporte y Libro de Reclamaciones).
await db.transaction(async (tx) => {
  const staff = await seedAdminCore(tx)
  await seedSaasBillingDemo(tx, storage)
  // Clínicas de Ana con los avisos de cobro de la franja (ADR 0065).
  await seedClinicNoticesDemo(tx, {
    ownerUserId: ANA_ID,
    professionalUserId: LUIS_ID,
    acceptedVersion: LEGAL.agreement.version,
  })
  await seedAdminOrganizations(tx)
  await seedAdminSupport(tx, {
    organizationId: ORG_A,
    userId: ANA_ID,
    staffUserId: staff.supportUserId,
  })
})
// Libro de Reclamaciones de odentIA (tabla global de la plataforma): una hoja
// de ejemplo, con datos ficticios. Idempotente por su submissionId fijo; no envía correos.
await db.transaction((tx) =>
  submitConsumerComplaint(tx, {
    submissionId: "00000000-0000-4000-8000-0000000c0a01",
    kind: "reclamo",
    consumerName: "Marta Salas Vega",
    consumerAddress: "Av. Arequipa 1234, Lince, Lima",
    documentType: "DNI",
    documentNumber: "40123456",
    phone: "+51 999 111 222",
    email: "marta.salas@ejemplo.dev",
    isMinor: false,
    itemType: "servicio",
    itemDescription: "Suscripción mensual de odentIA (ejemplo)",
    amount: "199.00",
    currency: "PEN",
    detail: "Ejemplo de la semilla: el cobro del mes aparece dos veces en el estado de cuenta.",
    request: "Que se anule el cobro repetido.",
    privacyAccepted: true,
  }),
)
// Una queja ya respondida por el personal de soporte, para ver «Respondidas» y
// su respuesta en la administración. Responder otra vez la deja como estaba.
await db.transaction(async (tx) => {
  const { sheet } = await submitConsumerComplaint(tx, {
    submissionId: "00000000-0000-4000-8000-0000000c0a02",
    kind: "queja",
    consumerName: "Jorge Mendoza Salas",
    consumerAddress: "Jr. Junín 456, Cercado de Lima",
    documentType: "DNI",
    documentNumber: "41234567",
    phone: "+51 999 333 444",
    email: "jorge.mendoza@ejemplo.dev",
    isMinor: false,
    itemType: "servicio",
    itemDescription: "Soporte de odentIA (ejemplo)",
    detail: "Ejemplo de la semilla: esperé tres días una respuesta de soporte.",
    request: "Que me respondan más rápido.",
    privacyAccepted: true,
  })
  if (sheet.status === "recibido") {
    await respondConsumerComplaint(
      tx,
      { userId: SEED_STAFF_SUPPORT_ID, role: "support" },
      sheet.id,
      {
        response:
          "Ejemplo de la semilla: revisamos tu caso, te respondimos por soporte y ajustamos los turnos para responder en el día.",
      },
    )
  }
})
// Lo que hicieron los agentes este mes (ADR 0031 y 0085), para ver Plan y
// pagos y «Ver cada acción» con datos: conversaciones de cada tipo, consultas
// de cada tipo, una cita recuperada y un paquete de preguntas a Argos, con el
// precio base del plan de la semilla. Ejemplos; ningún agente los hizo.
{
  const people = [...contactIdByName.values()].slice(0, 6)
  const hoursAgo = (hours: number) => new Date(Date.now() - hours * 3_600_000)
  const sofi = ["informa", "gestiona", "gestiona", "informa", "gestiona", "informa"] as const
  const sofiMicros = { informa: 200_000, gestiona: 500_000 }
  const clio = [
    { tier: "simple", micros: 100_000, hours: 20 },
    { tier: "estandar", micros: 300_000, hours: 44 },
    { tier: "completa", micros: 500_000, hours: 70 },
  ] as const
  await db
    .insert(saasAction)
    .values([
      ...people.map((contactId, index) => {
        const tier = sofi[index] ?? "informa"
        const channel = index % 2 === 0 ? "WhatsApp" : "Instagram"
        return {
          organizationId: ORG_A,
          kind: "conversacion",
          tier,
          occurredAt: hoursAgo(6 + index * 30),
          contactId,
          channel: channel.toLowerCase(),
          detail: `${SOFI_DETAIL[tier]} por ${channel}`,
          currency: "USD",
          basePriceMicros: sofiMicros[tier],
          priceMicros: sofiMicros[tier],
          dedupeKey: `semilla:conversacion:${index}`,
        }
      }),
      // La persona vino a la cita que le reservó Sofi: la diferencia de Gestiona a Agenda.
      {
        organizationId: ORG_A,
        kind: "conversacion",
        tier: "agenda",
        occurredAt: hoursAgo(10),
        contactId: people[2] ?? null,
        channel: "whatsapp",
        detail: "Vino a la cita que reservó Sofi: sube de Gestiona a Agenda",
        currency: "USD",
        basePriceMicros: 500_000,
        priceMicros: 500_000,
        dedupeKey: "semilla:agenda:0",
      },
      ...clio.map((item, index) => ({
        organizationId: ORG_A,
        kind: "consulta",
        tier: item.tier,
        occurredAt: hoursAgo(item.hours),
        contactId: people[index] ?? null,
        detail: `${CLIO_DETAIL[item.tier]} por Ana Torres`,
        currency: "USD",
        basePriceMicros: item.micros,
        priceMicros: item.micros,
        dedupeKey: `semilla:consulta:${index}`,
      })),
      {
        organizationId: ORG_A,
        kind: "cita",
        occurredAt: hoursAgo(50),
        contactId: people[1] ?? null,
        channel: "enlace",
        windowStart: hoursAgo(120),
        detail: "Volvió tras «Seguir un presupuesto» y reservó desde el enlace",
        currency: "USD",
        basePriceMicros: 2_000_000,
        priceMicros: 2_000_000,
        dedupeKey: "semilla:cita:0",
      },
      {
        organizationId: ORG_A,
        kind: "preguntas",
        units: 100,
        occurredAt: hoursAgo(30),
        detail: "Sumó 100 preguntas a Argos",
        currency: "USD",
        basePriceMicros: 3_000_000,
        priceMicros: 3_000_000,
        dedupeKey: "semilla:preguntas:0",
      },
    ])
    .onConflictDoNothing()
  // Lo guardado hoy (ADR 0085): 14,2 de los 20 GB incluidos, para ver el medidor de Plan y pagos.
  // El reloj SaaS lo vuelve a medir con lo que de verdad hay guardado.
  await db
    .insert(storageUsageDay)
    .values({
      organizationId: ORG_A,
      day: new Date().toISOString().slice(0, 10),
      bytes: Math.round(14.2 * 1024 ** 3),
    })
    .onConflictDoNothing()
  // «Pedir revisión» (issue 77, ADR 0054): Ana, la dueña, pidió revisar dos
  // conversaciones; odentIA mantuvo una con su respuesta y la otra espera en
  // Soporte. Sus avisos a soporte quedan como enviados: la semilla no envía nada.
  const reviewed = await db
    .select({ id: saasAction.id, key: saasAction.dedupeKey })
    .from(saasAction)
    .where(
      and(
        eq(saasAction.organizationId, ORG_A),
        inArray(saasAction.dedupeKey, ["semilla:conversacion:2", "semilla:conversacion:4"]),
      ),
    )
  const actionOf = (key: string) => reviewed.find((row) => row.key === key)?.id
  const ana = { userId: ANA_ID, roleLabel: "Dueño" }
  const caseIds: string[] = []
  const kept = actionOf("semilla:conversacion:2")
  if (kept) {
    const asked = await requestActionReview(db, ORG_A, ana, {
      actionId: kept,
      reason: "doble",
      note: "Ejemplo de la semilla: creo que esta conversación ya se contó el día anterior.",
    })
    if (asked.caseId) {
      caseIds.push(asked.caseId)
      await decideActionReview(
        db,
        { userId: SEED_STAFF_ADMIN_ID, role: "admin" },
        {
          caseId: asked.caseId,
          accept: false,
          answer:
            "Ejemplo de la semilla: es una sola conversación ese día; la del día anterior fue con otra persona.",
        },
      )
    }
  }
  // Los pedidos de revisión abren casos en Soporte de odentIA.
  const pending = actionOf("semilla:conversacion:4")
  if (pending) {
    const asked = await requestActionReview(db, ORG_A, ana, {
      actionId: pending,
      reason: "agente",
      note: "Ejemplo de la semilla: le dio un horario del sábado que no tenemos.",
    })
    if (asked.caseId) caseIds.push(asked.caseId)
  }
  if (caseIds.length) {
    await db
      .update(supportNotice)
      .set({ emailState: "enviado", emailedAt: new Date() })
      .where(inArray(supportNotice.caseId, caseIds))
  }
}
// Uso de IA del mes para la ficha de la clínica en la administración (ADR 0031).
// Cifras de ejemplo con el costo que da la tabla de precios del agente; no
// salen de ningún proveedor. Jev queda sin costo: no tiene precio cargado.
// Lo de cada acción (pausas de Clío, respuestas de Sofi y preguntas a Argos)
// lo pone `seedSaasCostDemo`, para ver «Gastos» acción por acción.
const saasCost = await db.transaction((tx) =>
  seedSaasCostDemo(tx, {
    orgId: ORG_A,
    askers: [
      { userId: ANA_ID, weight: 6 },
      { userId: CAJA_ID, weight: 3 },
      { userId: LUIS_ID, weight: 1 },
    ],
  }),
)
// Cada respuesta de Sofi con su corrida: Agente cuenta lo mismo que Reportes.
await db.transaction((tx) => seedRepliesRuns(tx, ORG_A))
await db.insert(aiUsage).values([
  {
    organizationId: ORG_A,
    origin: "probar",
    provider: "openai",
    model: "gpt-6-luna",
    calls: 9,
    inputTokens: 27_000,
    outputTokens: 900,
    costMicros: 3_150,
  },
  {
    organizationId: ORG_A,
    origin: "transcripcion",
    provider: "transcripcion",
    model: "whisper-1",
    calls: 6,
    audioSeconds: 240,
    costMicros: 24_000,
  },
  {
    organizationId: ORG_A,
    origin: "vectores",
    provider: "vectores",
    model: "text-embedding-3-small",
    calls: 3,
    inputTokens: 15_000,
    costMicros: 300,
  },
  {
    organizationId: ORG_A,
    origin: "ya_aviso",
    provider: "jev",
    model: "jev-1.13.0",
    calls: 4,
    inputTokens: 1_200,
    outputTokens: 8,
    costMicros: null,
  },
])

// --- Una demo para presentar (ADR 0096): Clínicas › «Demos» de la administración ---
// En una sola transacción, como la arma el worker: si algo falla no queda una demo a medias.
await db.transaction(async (tx) => {
  const [demo] = await tx
    .insert(saasDemo)
    .values({
      product: "medical",
      kind: "pediatria",
      size: "pequeno",
      months: 6,
      countryCode: "PE",
      name: "Pediatría Los Olivos",
      slug: "seed-pediatria-los-olivos",
      presenterUserId: SEED_STAFF_ADMIN_ID,
      createdBy: SEED_STAFF_ADMIN_ID,
      seed: 20_261_027,
      status: "creando",
    })
    .returning()
  if (!demo) throw new Error("No se pudo pedir la demo de la semilla")
  const built = await buildDemo(
    tx,
    { ...demo, product: "medical", size: "pequeno" },
    { secretsKey, fetch },
  )
  await tx
    .update(saasDemo)
    .set({
      organizationId: built.organizationId,
      slug: built.slug,
      status: "lista",
      historyThrough: built.historyThrough,
      readyAt: new Date(),
      progress: { step: "listo", done: DEMO_BUILD_STEPS, total: DEMO_BUILD_STEPS },
    })
    .where(eq(saasDemo.id, demo.id))
})

// --- odentIA: una clínica dental para presentar, con el motor de «Crear demo» (ADR 0096) ---
// «Agendar presentación» del ARM ofrece la demo lista del producto del cliente: sin esta,
// las clínicas dentales no tenían ninguna. La arma igual que la administración.
await db.transaction(async (tx) => {
  const [demo] = await tx
    .insert(saasDemo)
    .values({
      product: "dental",
      kind: "general",
      size: "pequeno",
      months: 6,
      countryCode: "PE",
      name: "Dental Sonrisa Lince",
      slug: "seed-dental-sonrisa-lince",
      presenterUserId: SEED_STAFF_ADMIN_ID,
      createdBy: SEED_STAFF_ADMIN_ID,
      seed: 20_261_112,
      status: "creando",
    })
    .returning()
  if (!demo) throw new Error("No se pudo pedir la demo dental de la semilla")
  const built = await buildDemo(tx, { ...demo, product: "dental", size: "pequeno" }, { secretsKey, fetch })
  await tx
    .update(saasDemo)
    .set({
      organizationId: built.organizationId,
      slug: built.slug,
      status: "lista",
      historyThrough: built.historyThrough,
      readyAt: new Date(),
      progress: { step: "listo", done: DEMO_BUILD_STEPS, total: DEMO_BUILD_STEPS },
    })
    .where(eq(saasDemo.id, demo.id))
})

// --- vistIA: una óptica para presentar, con el motor de «Crear demo» (ADR 0096) ---
// La arma igual que la administración: su equipo, su biblioteca, meses de historia y
// las próximas dos semanas. Se entra desde Clínicas › «Demos».
await db.transaction(async (tx) => {
  const [demo] = await tx
    .insert(saasDemo)
    .values({
      product: "optical",
      kind: "optica",
      size: "pequeno",
      months: 6,
      countryCode: "PE",
      name: "Óptica Clara Miraflores",
      slug: "seed-optica-clara-miraflores",
      presenterUserId: SEED_STAFF_ADMIN_ID,
      createdBy: SEED_STAFF_ADMIN_ID,
      seed: 20_261_108,
      status: "creando",
    })
    .returning()
  if (!demo) throw new Error("No se pudo pedir la demo de la óptica de la semilla")
  const built = await buildDemo(tx, { ...demo, product: "optical", size: "pequeno" }, { secretsKey, fetch })
  await tx
    .update(saasDemo)
    .set({
      organizationId: built.organizationId,
      slug: built.slug,
      status: "lista",
      historyThrough: built.historyThrough,
      readyAt: new Date(),
      progress: { step: "listo", done: DEMO_BUILD_STEPS, total: DEMO_BUILD_STEPS },
    })
    .where(eq(saasDemo.id, demo.id))
})

// --- latidIA: el consultorio de la demo médica (issue 229) ---
await seedMedicalDemo(db, { anaId: ANA_ID, passwordHash, storage })

// --- El ARM de la administración (ADR 0185): clientes en cada etapa, tareas, propuestas,
// envíos, correos que llegan y lo que prepara Kairós. Al final: necesita las cuentas de
// la semilla y las demos para presentar ya armadas.
const arm = await db.transaction((tx) => seedAdminArm(tx, storage))

// --- Resumen ---
async function summary(orgId: string, label: string): Promise<string> {
  const tables = [
    "contact",
    "patient",
    "conversation",
    "message",
    "encounter",
    "task",
    "treatment_budget",
    "treatment_budget_option",
    "appointment_plan_item",
    "clinical_follow_up",
    "prescription",
    "patient_charge",
    "patient_payment",
    "patient_responsibility",
    "patient_data_request",
    "treatment_plan_item",
    "patient_document",
  ] as const
  const counts: string[] = []
  for (const t of tables) counts.push(`${t}=${await countWhere(t, orgId)}`)
  return `org ${label} (${orgId}): ${counts.join(" ")}`
}
console.log("seed-dev ok")
console.log(
  `ARM de la administración: ${arm.clients} clientes de la semilla; Kairós puso ${arm.kairos.tasks} tareas, preparó ${arm.kairos.items} cosas y redactó ${arm.kairos.drafted} borradores`,
)
console.log(await summary(ORG_A, "dental-smile"))
console.log(await summary(ORG_B, "clinica-norte"))
console.log(await summary(MEDICAL_DEMO_ORG, "consultorio-san-martin (latidIA)"))
console.log(
  `historia de Reportes (dental-smile, 24 meses, Miraflores y San Isidro): ${reportsHistory.appointments} citas, ${reportsHistory.patients} pacientes nuevos, ${reportsHistory.conversations} conversaciones, ${reportsHistory.budgets} presupuestos`,
)
console.log(
  `Reportes › Finanzas y Agenda (dental-smile): ${reportsFinance.settlements} pagos de comisiones, ${reportsFinance.orders} compras, ${reportsFinance.budgets} presupuestos con promoción`,
  `historia de Pacientes (dental-smile): ${patientsHistory.moved} primeras visitas tras su mensaje, ${patientsHistory.channels} conversaciones por canal, ${patientsHistory.referrals} «cómo nos conoció», ${patientsHistory.controls} controles, ${patientsHistory.invitations} invitaciones a volver`,
  `Argos en Reportes (dental-smile): ${reportsArgos.pins} respuestas fijadas en el Resumen, meta de cobrado ${reportsArgos.goalText} desde este mes`,
  `gastos del mes (dental-smile): ${saasCost.pauses} pausas de Clío, ${saasCost.runs} respuestas de Sofi y ${saasCost.questions} preguntas a Argos con su costo`,
  `avance y materiales (dental-smile): ${Object.entries(reportsProgress.progress)
    .map(([status, count]) => `${count} ${status}`)
    .join(
      ", ",
    )}; ${reportsProgress.discounted} atenciones con materiales descontados en ${reportsProgress.services} servicios; ${reportsProgress.today} atenciones cobradas hoy`,
)
console.log(
  "credenciales (password Demo1234): ana@odentia.dev, luis@odentia.dev, cora@odentia.dev, caja@odentia.dev, recepcion@odentia.dev; latidIA: vela@odentia.dev, recepcion.sanmartin@odentia.dev",
)
process.exit(0)
