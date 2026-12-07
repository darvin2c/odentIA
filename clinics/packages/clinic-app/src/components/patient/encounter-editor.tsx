import {
  ageInYears,
  anesthesiaWeightKg,
  appendDictated,
  type ClinicalProduct,
  DEFAULT_LOCAL_ANESTHETIC,
  type LocalAnestheticKey,
  formatMoney,
  formatVitals,
  gapWords,
  indicatedForLater,
  isChildAge,
  localAnestheticOf,
  moneyTotalsText,
  readVitals,
  VITAL_SIGNS,
  type Vitals,
  vitalsErrors,
  vitalsWarnings,
} from "@clinics/clinical"
import { clinicToday } from "../../lib/inventory"
import {
  Button,
  cn,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FieldError,
  Input,
  Textarea,
  toast,
} from "@shared/ui"
import {
  addDays,
  clearSubmitErrors,
  DetailDrawer,
  DetailPanel,
  MasterDetail,
  PageHeader,
  setSubmitErrors,
  submitErrorMessage,
  submitErrorOf,
  submitForm,
  useAppForm,
  useDetailMode,
  useFormSubmitError,
  useIconSidebarWhileMounted,
  zonedDateOf,
} from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { keepPreviousData, useQuery, useQueryClient } from "@tanstack/react-query"
import { useNavigate } from "@tanstack/react-router"
import { useEffect, useId, useMemo, useRef, useState } from "react"
import { CLINICAL_NAME } from "../../lib/agent-names"
import { ApiError, apiFetch } from "../../lib/api"
import { type FinalizedBudget, finalizedBudgetText, PLAN_QUERY_KEYS, pendingTreatmentCounts, planKeysAfterDictation } from "../../lib/budgets"
import {
  type ConsentDocument,
  canFillFormInAttention,
  confirmLinkSignedConsent,
  fetchConsents,
  finalizeFormResponse,
} from "../../lib/clinical-forms"
import {
  clinicDateTimeValue,
  fetchFollowUps,
  instantFromClinicValue,
} from "../../lib/clinical-journey"
import { unreviewedWords } from "../../lib/declared-health"
import { useMemberName, useMyUserId, useOrgMembers, usePermission } from "../../lib/crm"
import { type ConsentNeed, fetchConsentNeeds, prepareConsents } from "../../lib/encounter-documents"
import {
  CLOSING_REQUIREMENT_LABELS,
  type ClosingRequirement,
  type ClosingResolvable,
  type ClosingSession,
  type FinalizedControls,
  type FinalizedMaterials,
  type NextSession,
  fetchEncounterClosing,
  controlDaySaid,
  finalizedControlsWords,
  keepsDiagnosis,
  fetchMyProfessionalProfile,
  saveProfessionalProfileApi,
  takeOverEncounterApi,
  bringTreatmentApi,
} from "../../lib/encounters"
import { discardableHere } from "../../lib/encounter-discard"
import { fetchPatientAccount3 } from "../../lib/finance-collect"
import { activeOrgLocale, activeOrgTimeZone } from "../../lib/locale"
import { focusesReasonOnOpen } from "../../lib/opening-focus"
import { useOrgProfile } from "../../lib/org"
import { usePageDraftGuard } from "../../lib/page-draft-guard"
import { untilWritten } from "../../lib/write-barrier"
import {
  ageFrom,
  ageWords,
  type Encounter,
  type EncounterDetail,
  fetchPatientHealth,
  hcLabel,
  type PatientFull,
} from "../../lib/patients"
import type { HealthGap } from "../../lib/encounters"
import { groupFindings, toothCorrectedAway } from "../../lib/site-findings"
import { productUi } from "../../product/product-ui"

/**
 * Si la atención dice lo que no se sabe de anticoagulantes y medicinas para los huesos: cambian lo
 * que se hace en odentIA (extracciones, anestesia) y lo que receta latidIA; vistIA no lo usa.
 */
const ASKS_MEDICINE_CLASSES: Record<ClinicalProduct, boolean> = { dental: true, medical: true, optical: false }
import { AttendingForNotice } from "../agenda/attending-for-notice"
import { BookingHere } from "../agenda/schedule-host"
import { useNoticesColumnDockBlocker } from "../notices-column"
import { ProfessionalProfileDrawer } from "../professional-profile-drawer"
import { ChoiceSelect } from "../ui/choice-select"
import { ConsentSigningScreen, PaperSignDrawer, useConsentSignerWord, useSignAs } from "./consent-signing"
import {
  DictationHeaderButton,
  DictationMobileBar,
  DictationPanel,
  dictationMobileBarVisible,
} from "./dictation-panel"
import {
  type DictationKind,
  type DictationSuggestion,
  useDictationSession,
} from "./dictation-session"
import { DictationSignList, markedAtSign, setFromDefault, signWithDictationLabel } from "./dictation-sign-list"
import { FinalizedFreedAppointments, type FreedAppointment } from "./freed-appointments"
import { DictationSaid, EncounterSaidLink } from "./dictation-said"
import { DictationBlockSuggestions, DictationEditDrawer } from "./dictation-suggestions"
import { EncounterBreadcrumb } from "./encounter-breadcrumb"
import {
  CLOSING_FIELD_MAP,
  ClosingNextVisit,
  ClosingSessions,
  ClosingSignatureHint,
  FinalizedNextSessions,
  type ClosingValues,
  sessionAnswersBody,
  closingDraftKeyOf,
  closingControlsBody,
  continuingAfterSign,
  type DictatedControl,
  consultationBody,
  EncounterClosingDialog,
  finishesByDefault,
  finishingAtSign,
  healthGapWords,
  odontogramReminderCovered,
  type SessionAnswers,
  needsNextControlDay,
  noNewChargesWords,
  endTimeBounds,
  resolvingOnSign,
  SignatureRegistrationFields,
  signFormsOf,
  useClosingForm,
} from "./encounter-closing"
import { DeclaredQuestionnaireNotice, EncounterContextBody, EncounterHealthReview } from "./encounter-context"
import { EncounterAnesthesiaLine } from "./encounter-anesthesia"
import { LinkSignedNotice } from "./link-signed-notice"
import { VitalsPressureAlert } from "./vitals-alert"
import { REGISTRATION_FIELDS } from "./signature-registration-fields"
import { useBeforeOpenWide, useOpenWide } from "./wide-section"
import type { ProposedDiagnosis } from "./diagnosis-picker"
import { EncounterDiagnoses } from "./encounter-diagnoses"
import { EncounterDocumentsBlock, FormDetail, useEncounterDocuments } from "./encounter-documents"
import { FormOffersBox } from "./form-offers"
import { type ClioFormProposals, ClioFormProposalsContext, type FormHint } from "./clio-form-proposals"
import { EncounterMaterialsCorrection, FinalizedMaterialsNote } from "./encounter-materials"
import { EncounterPlanPanel } from "./encounter-plan-panel"
import { EncounterProcedures } from "./encounter-procedures"
import { EncounterReadDrawer } from "./encounter-read-drawer"
import { RecorridoClinicoTab } from "./recorrido-tab"
import { EncounterVisitStrip } from "./encounter-visit"
import { useCollectFlow } from "./collect-flow"
import { EncounterVoidDialog } from "./encounter-void-dialog"
import { useDiscardEncounter, useOpenEncounter } from "./stale-encounter"
import { PatientClinicalStrip } from "./patient-header"
import { EncounterPatientLine, shortPatientName, usePastHeader, useReservedBottom, useReservedTop } from "./encounter-patient-line"
import { dictationIdle } from "./dictation-panel"
import { BudgetSendButton } from "./plan/budget-send"

export interface EncounterEditorProps {
  patientId: string
  detail: EncounterDetail
  patient: PatientFull
  /** Refresca el query del encounter (lo implementa la ruta). */
  onChanged: () => Promise<void>
  /**
   * Se firmó aquí: «Atención finalizada» se abre en este editor, así que la ruta
   * lo mantiene montado hasta cerrarlo (`onFinalized`), aunque la atención ya
   * se relea firmada.
   */
  onSigned?: () => void
  /** Invalida resumen/plan/timeline y navega (cuenta si hubo cargos, historia si no). */
  onFinalized: (hasCharges: boolean) => Promise<void>
}
type DraftKey =
  | NoteKey
  | "vitals"
  | "reason"
  | "evolution"
  | "indications"
  | "teeth"
  | "examination"

/** Solo guardado automático: «Guardado HH:MM», «Guardando…» o «Sin conexión». */
type SaveState = "saved" | "pending" | "saving" | "error" | "offline"

/** Campos de texto de la nota normativa que se guardan tal cual (vacío = null). */
type NoteKey = "presentIllness" | "illnessDuration" | "prognosis"

/**
 * Bloques que la atención puede llegar a tener. No son pasos: la consulta nace
 * solo con `consulta` y cada bloque se agrega cuando ocurre. Los que ya tienen
 * contenido registrado se siguen mostrando al recargar; los agregados vacíos se
 * descartan sin tocar datos.
 */
type CommonSectionKey =
  | "consulta"
  | "hallazgos"
  | "examen"
  | "procedimientos"
  | "plan"
  | "documentos"
  | "evolucion"
/** Un bloque común o uno del producto (odentIA: «odontograma» y «periodontograma»), que van después del examen. */
type SectionKey = CommonSectionKey | (string & {})

/**
 * Bloque donde vive cada clase de sugerencia del dictado, y cómo se resume el
 * bloque cuando solo tiene sugerencias: sugerido no es registrado.
 */
const SECTION_DICTATION: Partial<Record<CommonSectionKey, { kinds: DictationKind[]; onlySuggested?: string }>> = {
  consulta: { kinds: ["nota"] },
  // Lo dictado en un bloque del producto lo declara el bloque (odentIA: lo de una pieza, issue 109).
  hallazgos: { kinds: ["diagnostico"], onlySuggested: "Sin diagnósticos confirmados" },
  // Lo que se dijo hecho hoy (issue 109): sale del plan, de los servicios o como acto libre.
  // Con lo hecho, el material que se dijo usar (ADR 0106): sale de la sede al firmar.
  procedimientos: { kinds: ["procedimiento", "material"], onlySuggested: "Sin procedimientos registrados" },
  // Los signos vitales y el examen por sistemas que dicta latidIA (issue 229).
  examen: { kinds: ["signos", "examen"], onlySuggested: "Sin examen registrado" },
  // «Plan y controles» es un solo bloque (ADR 0034): ahí se revisan indicaciones y controles.
  plan: { kinds: ["plan", "control", "cita", "presupuesto"], onlySuggested: "Sin indicaciones confirmadas" },
  // La receta dictada se emite desde su bloque, con «Emitir receta» (issue 109, fase 2); el descanso, con «Emitir descanso».
  documentos: { kinds: ["receta", "descanso"], onlySuggested: "Sin documentos" },
}

/** Lo que falta para cerrar, dicho corto en el pie. */
const CLOSING_SHORT: Record<keyof typeof CLOSING_REQUIREMENT_LABELS, string> = {
  reason: "motivo",
  diagnosis: "diagnóstico",
  evolution: "evolución",
  signature: "tu colegiatura",
}

/** Lo que pide el cierre, en el orden de la historia clínica. */
const CLOSING_ORDER: readonly ClosingRequirement[] = ["reason", "diagnosis", "evolution", "signature"]

/** Lo que se escribe a mano en el borrador: el autoguardado los envía por clave. */
type DraftTextKey = NoteKey | "reason" | "evolution" | "indications"
const DRAFT_TEXT_KEYS: readonly DraftTextKey[] = [
  "presentIllness",
  "illnessDuration",
  "prognosis",
  "reason",
  "evolution",
  "indications",
]

/** El formulario del borrador: lo que se ve y se marca; el autoguardado lee `valuesRef`. */
interface DraftFormValues extends Record<DraftTextKey, string> {
  /** Signos vitales tal como se escriben; cada uno se marca si no pasa. */
  vitals: Record<string, string>
}

interface DraftValues extends DraftFormValues {
  teeth: number[]
  /** El borrador del examen, con la forma del producto (`ProductExaminationUi`). */
  examination: unknown
}

interface DraftPatch extends Partial<Record<NoteKey, string | null>> {
  vitals?: Record<string, string> | null
  reason?: string | null
  evolution?: string | null
  indications?: string | null
  teeth?: number[]
  examination?: Record<string, unknown> | null
  /** Lo último guardado que conoce el editor de cada texto que envía: otra pestaña no se pisa. */
  base?: Partial<Record<TextKey, string | null>>
}

/** Los textos que se cuidan de otra pestaña: el servidor avisa si cambiaron (`STALE_DRAFT`). */
const TEXT_KEYS = ["reason", "evolution", "indications", "presentIllness", "illnessDuration", "prognosis"] as const
type TextKey = (typeof TEXT_KEYS)[number]
const isTextKey = (key: string): key is TextKey => (TEXT_KEYS as readonly string[]).includes(key)

const AUTOSAVE_MS = 800
/** Sin conexión se vuelve a intentar solo: «online» no llega si el wifi sigue y lo que cae es internet. */
const RETRY_MS = 5000
const MAX_REASON = 2000
const MAX_EVOLUTION = 10000
const MAX_INDICATIONS = 4000

/** Sin red: el navegador lo dice o la petición ni siquiera llegó. */
function isOffline(err: unknown): boolean {
  return (typeof navigator !== "undefined" && navigator.onLine === false) || err instanceof TypeError
}

function sortTeeth(teeth: number[]): number[] {
  return [...teeth].sort((a, b) => a - b)
}
/** Signos vitales guardados como texto editable. */
function vitalsDraft(raw: unknown): Record<string, string> {
  if (!raw || typeof raw !== "object") return {}
  return Object.fromEntries(
    Object.entries(raw as Record<string, unknown>)
      .filter(([, value]) => typeof value === "number")
      .map(([key, value]) => [key, String(value)]),
  )
}

/** Primer nombre de la persona, como lo dice la pantalla: «falta 1 firma de Lucía». */
function firstNameOf(patient: PatientFull): string {
  return (patient.patient.givenNames ?? patient.patient.displayName).trim().split(/\s+/)[0] ?? ""
}

/** Los errores de los signos vitales con el nombre de su campo (`vitals.peso`). */
function vitalsFieldErrors(vitals: Record<string, string>, allowed: Parameters<typeof vitalsErrors>[1]): Record<string, string> {
  return Object.fromEntries(
    Object.entries(vitalsErrors(vitals, allowed)).map(([key, message]) => [`vitals.${key}`, `${message}. No se guarda hasta corregirlo.`]),
  )
}

/**
 * Borrador de la atención (solo borradores; la rama finalizada la posee la ruta).
 * Autosave con debounce + drenado serializado por campos dirty: nunca envía el
 * objeto completo para no pisar vínculos clínicos (piezas implícitas de
 * procedimientos, diagnósticos, imágenes u odontograma).
 * La atención se construye: nace con el motivo y cada bloque (servicios
 * realizados, odontograma, diagnósticos, plan, recetas, controles, documentos,
 * evolución) se agrega solo cuando ocurre. `MasterDetail` mantiene el resumen
 * de lo registrado a la vista y el bloque abierto se edita al costado; por
 * debajo del corte de panel, ese mismo bloque se monta como drawer. Los campos
 * escalares usan `FormPanel`/`FormDrawer`; los bloques que alojan registros con
 * formulario propio usan el detalle de lectura, para no anidar formularios.
 * Finalizar y volver viven en la revisión de cierre, no en un footer suelto.
 */
/** «1 diagnóstico», «2 diagnósticos»: sin «(s)». */
function counted(count: number, one: string, many: string): string {
  return `${count} ${count === 1 ? one : many}`
}

/** Desde cuándo está abierta, dicho para que se note si es de otro día. */
function openSinceWords(iso: string): string {
  const timeZone = activeOrgTimeZone()
  const clock = formatClock(iso)
  const day = zonedDateOf(iso, timeZone)
  const today = zonedDateOf(new Date().toISOString(), timeZone)
  if (day === today) return `en curso desde las ${clock}`
  if (day === addDays(today, -1)) return `en curso desde ayer, ${clock}`
  const date = new Date(iso).toLocaleDateString(activeOrgLocale(), { day: "numeric", month: "short", timeZone })
  return `en curso desde el ${date.replace(".", "")}, ${clock}`
}

function formatClock(iso: string): string {
  const date = new Date(iso)
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleTimeString(activeOrgLocale(), {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: activeOrgTimeZone(),
      })
}

/** «Presupuesto listo: …» del cierre, con las cifras que trajo el cierre (`finalizedBudgetText`). */
function FinalizedBudgetSummary({
  budget,
  locale,
}: {
  budget: FinalizedBudget
  locale: string | undefined
}): React.JSX.Element {
  const format = locale ? (cents: number, currency: string) => formatMoney(cents, currency, locale) : null
  return <p className="text-sm">{finalizedBudgetText(budget, format)}</p>
}

/** Lo aceptado que va después de lo que sigue en curso y ya tiene su cita. */
interface FinalizedBookedAfter {
  planItemId: string
  title: string
  beforeTitle: string
  startsAt: string
  professionalName: string | null
}

export interface FinalizeBilling {
  /** El total de su única moneda; con dos, nulo: lo dice `totals`. */
  chargedCents: number | null
  currency: string | null
  totals?: Array<{ currency: string; totalCents: number }>
  lines: Array<{
    procedureId: string
    description: string
    amountCents: number | null
    currency: string | null
    status: "charged" | "skipped"
    reason: string | null
    /** Con un adelanto para este tratamiento: lo acordado entero y lo adelantado. */
    agreedCents?: number
    advanceCents?: number
  }>
}

function skippedReasonLabel(reason: string | null): string {
  switch (reason) {
    case "covered":
      // «Cobrado» se leía como pagado mientras aún debía (repaso del 9 nov, N4): se carga una vez.
      return "el tratamiento se carga una sola vez y ya se cargó en una sesión anterior"
    case "free_act":
      return "se registró sin servicio de la lista"
    case "zero_price":
      return "su servicio no tiene precio"
    case "sessions_complete":
      return "ya se cobraron todas las visitas previstas"
    case "returned":
      // Una devolución total no deja el tratamiento por cobrar otra vez (ADR 0068). Lo lee también
      // quien atiende, que no cobra: dice quién lo haría, sin pedírselo.
      return "un cobro de este tratamiento se devolvió entero, y lo devuelto no se vuelve a cobrar solo. Si hay que cobrarlo otra vez, lo hace caja en su cuenta, como otro concepto"
    default:
      return "no genera cobro"
  }
}

/**
 * Los diagnósticos que el cierre mostró marcados para resolver (los de lo que termina,
 * sin lo desmarcado): solo esos se resuelven al firmar.
 */
function resolveDiagnosesBody(
  resolvable: ClosingResolvable[] | undefined,
  sessions: { finishing: ClosingSession[]; continuing: ClosingSession[] } | undefined,
  answers: SessionAnswers,
  keep: ReadonlySet<string>,
): { resolveDiagnosisIds?: string[] } {
  const ids = resolvingOnSign(resolvable ?? [], sessions, answers)
    .filter((found) => !keepsDiagnosis(found, keep))
    .flatMap((found) => found.diagnosisIds)
  return ids.length ? { resolveDiagnosisIds: ids } : {}
}

export function EncounterEditor({
  patientId,
  detail,
  patient,
  onChanged,
  onSigned,
  onFinalized,
}: EncounterEditorProps): React.JSX.Element {
  const encounter = detail.encounter
  const encounterId = encounter.id
  const queryClient = useQueryClient()
  const canWrite = usePermission("clinical.write")
  const canRead = usePermission("clinical.read")
  const canReadFinance = usePermission("finance.read")
  const memberName = useMemberName()
  const members = useOrgMembers()
  const orgProfile = useOrgProfile().data
  const orgLocale = orgProfile?.locale
  const uid = useId()
  // Mientras se atiende, el menú lateral en íconos: le deja a la atención los 256 px que la pieza
  // necesita para ir al lado. Al salir vuelve como la persona lo tenía; Ctrl+B lo abre como siempre.
  useIconSidebarWhileMounted()
  const accountQuery = useQuery({
    queryKey: ["patient-account", patientId],
    queryFn: () => fetchPatientAccount3(patientId),
    enabled: canReadFinance,
  })
  /** Lo que debe en total, por moneda, para «Atención finalizada» (solo quien ve la caja). */
  const finalizedOwed = (accountQuery.data?.data.byCurrency ?? []).filter((row) => row.saldo > 0)

  // El examen y los signos vitales son los del producto (issue 229).
  const exam = productUi().encounter.examination
  // Lo escrito en el borrador: el formulario lo muestra y marca cada campo; el
  // autoguardado envía lo de `valuesRef`, que se actualiza a la vez.
  const draftForm = useAppForm({
    defaultValues: {
      presentIllness: encounter.presentIllness ?? "",
      illnessDuration: encounter.illnessDuration ?? "",
      prognosis: encounter.prognosis ?? "",
      reason: encounter.reason ?? "",
      evolution: encounter.evolution ?? "",
      indications: encounter.indications ?? "",
      vitals: vitalsDraft(encounter.vitals),
    } as DraftFormValues,
    validators: {
      onChange: ({ value }) => {
        const fields = vitalsFieldErrors(value.vitals, exam.vitals)
        return Object.keys(fields).length > 0 ? { fields } : undefined
      },
      // «Enviar» el borrador es comprobar lo que exige el cierre, cada falta en su campo.
      onSubmit: ({ value }) => {
        const fields = vitalsFieldErrors(value.vitals, exam.vitals)
        if (!value.reason.trim()) fields.reason = "Escribe el motivo: es obligatorio para cerrar"
        if (!value.evolution.trim()) fields.evolution = "Escribe la evolución: es obligatoria para cerrar"
        return Object.keys(fields).length > 0 ? { fields } : undefined
      },
    },
    onSubmit: () => flush(),
  })
  const draftValues = useStore(draftForm.store, (state) => state.values)
  const { reason, evolution, indications, vitals } = draftValues
  const parsed = readVitals(vitals, exam.vitals)
  const parsedVitals: Vitals | null = parsed.ok ? parsed.value : null
  // Lo que se guarda pero conviene revisar (fuera de lo habitual, la presión a medias): avisa junto a su campo.
  const vitalWarnings = vitalsWarnings(vitals, exam.vitals)
  // Lo que el servidor rechazó del examen, por la ruta de cada dato («extraoral.atm»).
  const [examErrors, setExamErrors] = useState<Record<string, string>>({})
  // Las piezas de la atención se siguen de lo registrado (ya no se eligen a mano en Consulta).
  const [, setTeeth] = useState<number[]>(() => sortTeeth(detail.teeth))
  const [examination, setExamination] = useState<unknown>(() => exam.draft(encounter.examination))
  // Una sola página (QA de la atención del 8 nov; ADR 0165): todo lo de todos los días se
  // edita en su sitio. Lo opcional que no tiene nada («También»: examen, pronóstico,
  // periodontograma) se abre ahí mismo y, con algo escrito, queda abierto.
  const [extras, setExtras] = useState<ReadonlySet<string>>(() => new Set())
  const openExtra = (key: string) =>
    setExtras((current) => (current.has(key) ? current : new Set(current).add(key)))
  /** «Registrar» el diagnóstico desde lo que falta: el formulario se abre (se vuelve a montar con la clave). */
  const [diagnosisAsk, setDiagnosisAsk] = useState(0)
  /** «Escribir en vez de dictar», también desde «¿Qué puedo decir?» de la cabecera. */
  const [dictationTyping, setDictationTyping] = useState(false)

  const [saveState, setSaveState] = useState<SaveState>("saved")
  const [saveError, setSaveError] = useState<string | null>(null)
  // Sin conexión o con el guardado fallido, lo escrito vive solo en esta pantalla:
  // salir por la miga, recargar o cerrar pregunta antes (QA del 6 nov: se perdía
  // la evolución sin aviso). Mientras guarda normalmente no pregunta nada.
  const unsavedGuard = usePageDraftGuard(saveState === "offline" || saveState === "error")
  const [childCount, setChildCount] = useState(0)
  const [finalizing, setFinalizing] = useState(false)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [finalizedBilling, setFinalizedBilling] = useState<FinalizeBilling | null>(null)
  // «Cobrar» de «Atención finalizada»: el cajón y el ticket viven aquí, no en la fila de la deuda.
  // La fila se oculta mientras la cuenta se vuelve a leer, y cobrar la vuelve a leer: el cajón se
  // desmontaba con el cobro en curso y el ticket nunca se veía (QA del 10 nov, B7).
  const finalizedCollect = useCollectFlow({
    patientId,
    patientName: patient.patient.displayName,
    enabled: finalizedBilling !== null,
  })
  // El presupuesto que quedó armado al firmar (decisión 12): el cierre pregunta si enviarlo ya.
  const [finalizedBudget, setFinalizedBudget] = useState<FinalizedBudget | null>(null)
  // Lo que descontó el cierre (ADR 0067): «Atención finalizada» lo dice, con lo que no había.
  const [finalizedMaterials, setFinalizedMaterials] = useState<FinalizedMaterials | null>(null)
  // Lo que el cierre hizo con sus controles: «Atención finalizada» dice qué verá recepción.
  const [finalizedControls, setFinalizedControls] = useState<FinalizedControls | null>(null)
  /** Lo que la firma iba a terminar y no pudo: sigue en curso, con su motivo. */
  const [finalizedKeptOpen, setFinalizedKeptOpen] = useState<
    Array<{ planItemId: string; title: string; reason: string }>
  >([])
  /** Lo que va después de lo que sigue en curso y ya tiene su cita (la corona reservada): se avisa. */
  const [finalizedBookedAfter, setFinalizedBookedAfter] = useState<FinalizedBookedAfter[]>([])
  /** Lo que va después de lo que sigue en curso y aún no tiene cita: se dice para que no se pierda. */
  const [finalizedWaiting, setFinalizedWaiting] = useState<Array<{ planItemId: string; title: string; place?: string; beforeTitle: string }>>([])
  /** Lo que sigue en curso tras firmar, con su próxima sesión: «Reservar la sesión 2» ahí mismo. */
  const [finalizedNext, setFinalizedNext] = useState<NextSession[]>([])
  const [finalizedFreed, setFinalizedFreed] = useState<FreedAppointment[]>([])
  /** Los tratamientos con que se abrió «Nueva cita» desde «Atención finalizada». */
  const [bookingNext, setBookingNext] = useState<string[] | null>(null)
  /** Desde qué día conviene la sesión que se reserva desde el cierre (la endodoncia, una semana). */
  const gapFrom =
    bookingNext
      ?.map((id) => finalizedNext.find((session) => session.planItemId === id)?.toBook?.from)
      .filter((day): day is string => !!day)
      .sort()
      .at(-1) ?? null
  /** Lo reservado ahí mismo: recibe el foco para que el lector y el teclado lo sepan. */
  const nextSessionsRef = useRef<HTMLUListElement>(null)
  /** «Después» del presupuesto con una sesión por reservar: solo pliega el presupuesto. */
  const [budgetLater, setBudgetLater] = useState(false)
  // «Corregir» desde «Atención finalizada»: el formulario se abre encima del aviso, que queda abierto debajo.
  const [correctingMaterials, setCorrectingMaterials] = useState(false)
  // El formulario a medias que se abre para terminarlo: desde el aviso del cierre («Completar
  // ahora») o desde «Atención finalizada» («Completar»), sin ir a buscarlo a Documentos.
  const [finishingForm, setFinishingForm] = useState<string | null>(null)
  // «Usar en Percusión» de «No pude usar esto»: la ficha se abre en esa pregunta con la frase al lado.
  const [formHint, setFormHint] = useState<FormHint | null>(null)
  const [materialsCorrected, setMaterialsCorrected] = useState(false)
  const [budgetSent, setBudgetSent] = useState(false)
  // Lo dictado en el cierre se decide al abrirlo: firmar descarta las sugerencias y la lista no cambia a mitad.
  const [confirmWithDictation, setConfirmWithDictation] = useState(false)
  // «Finalizar y firmar» ya está ordenando lo último que se dijo: otro clic no lo repite.
  const signRequestRef = useRef(false)
  const examSeen = useRef(false)
  // Lo dictado que quien firma cambió de como venía: desmarcado no entra; lo que cambia lo escrito
  // viene desmarcado y entra solo si lo marca. Lo demás que se puede confirmar entra con la firma.
  const [signToggled, setSignToggled] = useState<string[]>([])
  // Las fichas a medias que quien firma cambió de como venían: con respuestas vienen marcadas para
  // finalizarse con la firma («Finalizarla al firmar»); sin respuestas, no.
  const [formsToggled, setFormsToggled] = useState<string[]>([])
  // «Lo dictado», el respaldo del odontólogo: columna lateral si cabe, cajón si no.
  const [transcriptOpen, setTranscriptOpen] = useState(false)
  const [voidOpen, setVoidOpen] = useState(false)
  const openRef = useOpenEncounter(patientId)
  const discard = useDiscardEncounter(patientId)
  // Lo guardado cambia si está vacía: se vuelve a preguntar al guardar.
  const savedStamp = String(detail.encounter.updatedAt ?? "")
  // biome-ignore lint/correctness/useExhaustiveDependencies: se relee cuando cambia lo guardado.
  useEffect(() => {
    void queryClient.invalidateQueries({ queryKey: ["open-encounter", patientId] })
  }, [savedStamp, detail.documents.length, patientId, queryClient])
  const [takingOver, setTakingOver] = useState(false)
  const [profileOpen, setProfileOpen] = useState(false)
  const [profileForSignature, setProfileForSignature] = useState(false)
  // Hora del último guardado, para «Guardado HH:MM».
  const [savedAt, setSavedAt] = useState<string>(encounter.updatedAt)
  // Antecedentes y última atención, al lado y sin salir.
  const [contextOpen, setContextOpen] = useState(false)
  // «Anotar su peso» lleva al peso del examen; desde ahí, «Volver a la anestesia» (QA de diseño del 18 nov, H8).
  const [weightReturn, setWeightReturn] = useState(false)
  /** Una propuesta de diagnóstico sin tipo, usada desde la tarjeta: el bloque abre su formulario con ella. */
  const [diagnosisPrefill, setDiagnosisPrefill] = useState<ProposedDiagnosis | null>(null)
  /** «Registrar» desde la fila del plan: el tratamiento con que se abre el registro. */
  const [sessionPrefill, setSessionPrefill] = useState<string | null>(null)
  /** «Anular…» pedido desde una fila del plan: lo abre el registro, con su motivo. */
  const [voidRequest, setVoidRequest] = useState<string | null>(null)
  /** «Ver» un tratamiento: su recorrido al lado, sin salir de la atención (la atención agrupada, 17 nov). */
  const [journeyItemId, setJourneyItemId] = useState<string | null>(null)
  /** «Abrir» una sesión anterior: se lee al lado. */
  const [readEncounter, setReadEncounter] = useState<{ id: string; title: string } | null>(null)
  /** «¿Terminaste?» del cierre: lo que se cambió de cada tratamiento de hoy (sin cambiar, se termina). */
  const [sessionAnswers, setSessionAnswers] = useState<SessionAnswers>({})
  /** Los diagnósticos que el cierre proponía resolver y quien firma desmarcó. */
  const [keepDiagnoses, setKeepDiagnoses] = useState<ReadonlySet<string>>(() => new Set())
  const keepDiagnosis = (diagnosisIds: string[], keep: boolean) =>
    setKeepDiagnoses((current) => {
      const next = new Set(current)
      for (const id of diagnosisIds) {
        if (keep) next.add(id)
        else next.delete(id)
      }
      return next
    })
  // Sede de la atención: se guarda al elegirla; si no, el error va junto a su campo.
  const branchForm = useAppForm({
    defaultValues: { branchId: encounter.branchId ?? "" },
    onSubmit: async ({ value }) => {
      handlePendingChange(true)
      try {
        await flush()
        await apiFetch(`/api/patients/${patientId}/encounters/${encounterId}`, {
          method: "PATCH",
          body: JSON.stringify({ branchId: value.branchId || null }),
        })
        await onChanged()
      } finally {
        handlePendingChange(false)
      }
    },
  })
  const branchError = useFormSubmitError(branchForm)
  // Si la sede cambia por otro lado (otra pestaña, el servidor), el campo la sigue.
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo cuando la atención trae otra sede.
  useEffect(() => {
    branchForm.setFieldValue("branchId", encounter.branchId ?? "")
  }, [encounter.branchId])
  const registrationNumberRef = useRef<HTMLInputElement>(null)
  // Consentimientos que se firman en la unidad dental desde el cierre.
  const [signingDocs, setSigningDocs] = useState<ConsentDocument[] | null>(null)
  const myUserId = useMyUserId()
  // El borrador ocupa la página: el agente se abre como cajón, sin desmontarlo.
  useNoticesColumnDockBlocker(true)
  const signAs = useSignAs()
  // Quien lleva la atención es quien la edita y la firma; otro profesional la
  // lee y, para continuarla, toma el relevo.
  const attending = encounter.professionalUserId === myUserId
  // Al abrir la atención, el foco va al motivo (P10): quedaba en `body` y el primer Tab volvía al
  // principio de la página. Solo si nada más lo tomó (la pieza pedida por enlace, un aviso) y
  // con teclado: en el teléfono subiría el teclado (`focusesReasonOnOpen`).
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo al abrir la atención.
  useEffect(() => {
    if (!canWrite || !attending) return
    if (!focusesReasonOnOpen()) return
    document.getElementById(`${uid}-reason`)?.focus({ preventScroll: true })
  }, [encounterId])
  // «Falta otra sesión» cambia lo que el cierre anuncia (el odontograma que se firma): se vuelve a pedir.
  const keepOpen = Object.entries(sessionAnswers)
    .flatMap(([id, answer]) => (answer === "otra" ? [id] : []))
    .sort()
  // «Sí, terminar» antes de sus sesiones también: el cierre muestra los controles que dejará al firmar.
  const completeNow = Object.entries(sessionAnswers)
    .flatMap(([id, answer]) => (answer === "terminar" ? [id] : []))
    .sort()
  // La salud para la franja de arriba (lo que dijo y nadie revisó, el embarazo): la misma lectura
  // y la misma caché que el aviso «Pregúntale a…».
  const stripHealth = useQuery({
    queryKey: ["patient-health", patientId],
    queryFn: () => fetchPatientHealth(patientId),
  })
  const closingQuery = useQuery({
    queryKey: ["encounter-closing", patientId, encounterId, keepOpen, completeNow],
    queryFn: () => fetchEncounterClosing(patientId, encounterId, keepOpen, completeNow),
    enabled: canWrite,
    placeholderData: keepPreviousData,
  })
  const profileQuery = useQuery({
    queryKey: ["professional-profile", "me"],
    queryFn: fetchMyProfessionalProfile,
    enabled: canWrite,
  })
  // Lo que falta saber de su salud, como lo dice el servidor (la misma regla que guarda la firma;
  // odentIA también cuenta la ASA). Guardar Antecedentes o responder el aviso refresca el cierre.
  const healthGaps: HealthGap[] = closingQuery.data?.data.health?.gaps ?? []
  // Lo de hoy que usa anestesia local: sus servicios marcados y los anestésicos de sus materiales
  // (QA del 16 nov). El anestésico elegido solo sirve para el máximo, y la firma lo guarda con él.
  const anesthesiaUses = [
    ...new Set([...(closingQuery.data?.data.health?.uses ?? []), ...(closingQuery.data?.data.health?.anesthetics ?? [])]),
  ]
  // Se recuerda en este navegador por atención: recargar no devuelve la lidocaína a quien había elegido otro
  // (revisión del 16 nov, R12). Sin almacenamiento, vale lo de siempre.
  const anestheticStoreKey = `odentia:anesthetic:${encounterId}`
  const [anesthetic, setAnestheticState] = useState<LocalAnestheticKey>(() => {
    try {
      const saved = window.localStorage.getItem(anestheticStoreKey)
      return (localAnestheticOf(saved)?.key as LocalAnestheticKey | undefined) ?? DEFAULT_LOCAL_ANESTHETIC
    } catch {
      return DEFAULT_LOCAL_ANESTHETIC
    }
  })
  const setAnesthetic = (next: LocalAnestheticKey) => {
    setAnestheticState(next)
    try {
      window.localStorage.setItem(anestheticStoreKey, next)
    } catch {
      // Sin almacenamiento: solo dura esta pantalla.
    }
  }
  const patientAge = ageInYears(patient.patient.birthDate, clinicToday())
  const openWide = useOpenWide()
  // «Antecedentes y última atención» es de solo lectura: cede la columna a lo que se abre encima
  // («Corregir algo» no se veía con ella abierta, QA del 26 nov).
  useBeforeOpenWide(() => setContextOpen(false))
  // Sin colegiatura en el perfil se firma igual (17 nov): el cierre la pide o pide escribir por qué.
  const needsRegistration = closingQuery.isSuccess && Boolean(closingQuery.data.data.registrationMissing)
  const unsignedConsents: ConsentNeed[] = closingQuery.data?.data.consents ?? []
  // Lo que espera su firma (o que quien atiende confirme la de su enlace). El que la clínica no
  // activó no se puede firmar hoy: lo dice Documentos y no cuenta como falta.
  const awaitingSignature = unsignedConsents.filter((need) => need.status !== "sin_publicar" && !need.personSigned)
  const awaitingConfirmation = unsignedConsents.filter((need) => need.status !== "sin_publicar" && need.personSigned)
  // Firmar con lo dictado: las sugerencias marcadas se confirman dentro del mismo envío del cierre.
  const signIdsRef = useRef<string[] | null>(null)
  const closingControls = closingQuery.data?.data.controls ?? null
  /** El control que dictó Clío y entra con la firma: ya dice cuándo vuelve. */
  const dictatedControl = (marked: readonly string[] | null): DictatedControl | null => {
    const item = marked
      ? dictation.suggestions.find((candidate) => candidate.kind === "control" && marked.includes(candidate.id))
      : undefined
    const dueAt = item?.payload["dueAt"]
    if (item && typeof dueAt === "string") return { id: item.id, day: clinicDateTimeValue(dueAt).slice(0, 10) }
    // La cita que dictó y entra con la firma también dice cuándo vuelve (QA del 21 nov, C8: el cierre
    // decía «No indicaste cuándo vuelve» con la cita marcada).
    const visit = marked ? dictation.suggestions.find((candidate) => candidate.kind === "cita" && marked.includes(candidate.id)) : undefined
    const startsAt = visit?.payload["startsAt"]
    const day = typeof startsAt === "string" ? clinicDateTimeValue(startsAt).slice(0, 10) : typeof visit?.payload["date"] === "string" ? String(visit.payload["date"]) : ""
    if (!visit || !day) return null
    const what = typeof visit.payload["service"] === "string" && visit.payload["service"].trim() ? visit.payload["service"].trim() : null
    return { id: visit.id, day, appointment: true, what }
  }
  const closingForm = useClosingForm({
    // Lo dictado va en el mismo cierre: el motivo para seguir sin el consentimiento se pide igual.
    needsReason: () => unsignedConsents.length > 0,
    needsRegistration,
    needsNextDay: (value) =>
      needsNextControlDay(
        value,
        closingControls,
        dictatedControl(signIdsRef.current),
        continuingAfterSign(closingQuery.data?.data.sessions, sessionAnswers).length > 0,
      ),
    onSubmit: (value) => finalizeWith(value),
  })
  const closingError = useFormSubmitError(closingForm)
  // Lo escrito en el cierre sobrevive a recargar la página (mesa del 17 nov): se guarda en este
  // navegador hasta firmar y vuelve al abrirlo de nuevo, como el resto de la atención. Es de quien
  // lo escribió: en una computadora compartida, la colegiatura de otra no llega al perfil de quien firma.
  const closingDraftKey = closingDraftKeyOf(encounterId, myUserId)
  // biome-ignore lint/correctness/useExhaustiveDependencies: una vez por atención.
  useEffect(() => {
    try {
      const saved = window.sessionStorage.getItem(closingDraftKey)
      if (saved) closingForm.reset({ ...closingForm.state.values, ...(JSON.parse(saved) as Partial<ClosingValues>) })
    } catch {
      // Sin almacenamiento del navegador, el cierre empieza vacío, como antes.
    }
    const subscription = closingForm.store.subscribe(() => {
      try {
        window.sessionStorage.setItem(closingDraftKey, JSON.stringify(closingForm.state.values))
      } catch {
        // Sin almacenamiento del navegador no se guarda: no traba el cierre.
      }
    })
    return () => subscription.unsubscribe()
  }, [closingDraftKey])
  const afterVoid = async () => {
    setVoidOpen(false)
    await queryClient.invalidateQueries({ queryKey: ["patient-summary", patientId] })
    await queryClient.invalidateQueries({ queryKey: ["open-encounter", patientId] })
    await queryClient.invalidateQueries({ queryKey: ["encounters", patientId] })
    // Pudo anularse su presupuesto: el Plan y la atención lo vuelven a leer.
    for (const key of PLAN_QUERY_KEYS) void queryClient.invalidateQueries({ queryKey: [key, patientId] })
    await onChanged()
  }

  // Tratamientos a los que se puede ligar una receta o un control desde esta
  // atención: los vinculados y los indicados aquí, sin repetir.
  const attentionItems = (() => {
    const seen = new Set<string>()
    return [...detail.plannedItems, ...detail.indicatedItems].filter((item) => {
      if (seen.has(item.id)) return false
      seen.add(item.id)
      return true
    })
  })()
  /** «Resina… · 36»: el tratamiento de «¿Terminaste?» con su pieza, si la tiene. */
  const sessionLabelOf = (session: ClosingSession) => {
    const tooth = attentionItems.find((item) => item.id === session.planItemId)?.toothNumber
    if (tooth != null) return `${session.title} · ${tooth}`
    // Lo aceptado sin empezar no está en la atención: su sitio lo dice el cierre («Corona · pieza 46»).
    const place =
      session.place ?? closingQuery.data?.data.sessions?.accepted?.find((row) => row.planItemId === session.planItemId)?.place
    return place ? `${session.title} · ${place}` : session.title
  }
  const answerSession = (planItemId: string, answer: "terminar" | "otra") =>
    setSessionAnswers((current) => ({ ...current, [planItemId]: answer }))
  // Lo que sigue en curso si se firma así: «¿Cuándo vuelve?» es su próxima sesión.
  const continuingVisits = continuingAfterSign(closingQuery.data?.data.sessions, sessionAnswers, sessionLabelOf)
  // Lo que iba después de lo que hoy termina y no tiene cita: el cierre propone un control a 30 días.
  // Si lo de antes sigue («Falta otra sesión»), no termina hoy y no se propone.
  const afterUnbooked = (closingQuery.data?.data.sessions?.afterUnbooked ?? [])
    .filter((session) => !session.before || sessionAnswers[session.before.planItemId] !== "otra")
    .map(sessionLabelOf)
  const canBook = usePermission("appointments.write")

  const valuesRef = useRef<DraftValues>({
    presentIllness: encounter.presentIllness ?? "",
    illnessDuration: encounter.illnessDuration ?? "",
    prognosis: encounter.prognosis ?? "",
    vitals: vitalsDraft(encounter.vitals),
    reason: encounter.reason ?? "",
    evolution: encounter.evolution ?? "",
    indications: encounter.indications ?? "",
    teeth: sortTeeth(detail.teeth),
    examination: exam.draft(encounter.examination),
  })
  const dirtyRef = useRef<Set<DraftKey>>(new Set())
  const inflightRef = useRef<Set<DraftKey>>(new Set())
  const drainRef = useRef<Promise<void> | null>(null)
  const timerRef = useRef<number | undefined>(undefined)
  const mountedRef = useRef(true)
  const childCountRef = useRef(0)
  const latestWriteAtRef = useRef(new Date(encounter.updatedAt).getTime())
  // Los textos que otra pestaña cambió: no se vuelven a enviar hasta recargar, y lo demás sigue guardándose.
  const conflictRef = useRef<Set<DraftKey>>(new Set())
  /** El último aviso de otra pestaña: con él corta la barrera si solo queda lo en conflicto. */
  const staleRef = useRef<unknown>(null)
  // Textos enviados sin respuesta (se cortó): pudieron llegar, así que su base ya no se sabe.
  const unconfirmedRef = useRef<DraftPatch | null>(null)
  // Lo último guardado de cada texto, como lo devolvió el servidor: viaja como `base`.
  const savedTextRef = useRef<Record<TextKey, string | null>>({
    reason: encounter.reason ?? null,
    evolution: encounter.evolution ?? null,
    indications: encounter.indications ?? null,
    presentIllness: encounter.presentIllness ?? null,
    illnessDuration: encounter.illnessDuration ?? null,
    prognosis: encounter.prognosis ?? null,
  })

  // biome-ignore lint/correctness/useExhaustiveDependencies: se monta una vez; `drain` solo lee refs
  useEffect(() => {
    mountedRef.current = true
    // Al volver la conexión, lo escrito se guarda solo.
    const retry = () => {
      if (dirtyRef.current.size > 0) void drain().catch(() => {})
    }
    window.addEventListener("online", retry)
    return () => {
      mountedRef.current = false
      window.removeEventListener("online", retry)
      window.clearTimeout(timerRef.current)
      // Salir por la miga o el menú no pierde lo último escrito.
      if (dirtyRef.current.size > 0) void drain().catch(() => {})
    }
  }, [])

  // biome-ignore lint/correctness/useExhaustiveDependencies: `drain` solo lee refs
  useEffect(() => {
    if (saveState !== "offline") return
    const again = window.setInterval(() => void drain().catch(() => {}), RETRY_MS)
    return () => window.clearInterval(again)
  }, [saveState])

  const branchesQuery = useQuery({
    queryKey: ["branches"],
    queryFn: () => apiFetch<{ data: Array<{ id: string; name: string }> }>("/api/branches"),
    enabled: canRead,
  })
  // Los documentos de la atención (consentimientos, órdenes, recetas,
  // formularios, imágenes) y lo que pide en consentimientos: una sola lectura
  // para el bloque, su resumen y el cierre.
  const docs = useEncounterDocuments(patientId, encounterId, detail)
  // Las atenciones de la persona, para subir un archivo unido a esta.
  const encountersQuery = useQuery({
    queryKey: ["encounters", patientId, "lista"],
    queryFn: () => apiFetch<{ data: Encounter[] }>(`/api/patients/${patientId}/encounters?limit=50`),
    enabled: canRead,
  })
  // Los controles no vienen en el detalle: se cuentan por atención para saber
  // si el bloque ya tiene contenido y debe seguir visible.
  const followUpsQuery = useQuery({
    queryKey: ["follow-ups", patientId],
    queryFn: () => fetchFollowUps(patientId),
    enabled: canRead,
  })

  // Los textos pertenecen al editor. Solo los registros vinculados pueden
  // añadir piezas; una respuesta anterior al último PATCH no debe borrarlas.
  useEffect(() => {
    const updatedAt = new Date(encounter.updatedAt).getTime()
    if (updatedAt < latestWriteAtRef.current) return
    latestWriteAtRef.current = updatedAt
    if (dirtyRef.current.has("teeth") || inflightRef.current.has("teeth")) return
    const next = sortTeeth(detail.teeth)
    if (next.join(",") !== valuesRef.current.teeth.join(",")) {
      valuesRef.current.teeth = next
      setTeeth(next)
    }
  }, [detail.teeth, encounter.updatedAt])

  // El motivo que puso el servidor con «Hacer hoy» o «Usar como motivo» (o que quitó «Hoy no») se ve en su
  // campo y pasa a ser lo guardado: si no, escribir después daría un falso «otra pestaña lo cambió».
  // Lo que se está escribiendo manda: no se pisa.
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo cuando cambia el motivo guardado en el servidor
  useEffect(() => {
    const stored = encounter.reason ?? null
    if (stored === savedTextRef.current.reason) return
    if (dirtyRef.current.has("reason") || inflightRef.current.has("reason")) return
    savedTextRef.current.reason = stored
    valuesRef.current.reason = stored ?? ""
    draftForm.setFieldValue("reason", stored ?? "")
  }, [encounter.reason])

  const clearTimer = () => {
    window.clearTimeout(timerRef.current)
    timerRef.current = undefined
  }

  const buildBody = (keys: DraftKey[]): DraftPatch => {
    const values = valuesRef.current
    const body: DraftPatch = {}
    for (const key of keys) {
      switch (key) {
        case "presentIllness":
        case "illnessDuration":
        case "prognosis":
          body[key] = values[key].trim() === "" ? null : values[key]
          break
        case "vitals": {
          const filled = Object.fromEntries(
            Object.entries(values.vitals).filter(([, raw]) => raw.trim() !== ""),
          )
          // Lo que no es una medida no se envía: el error se muestra en línea y se guarda al
          // corregirlo. Lo fuera de lo habitual y la presión a medias se guardan con su aviso.
          if (!readVitals(filled, exam.vitals).ok) break
          body.vitals = Object.keys(filled).length > 0 ? filled : null
          break
        }
        case "reason":
          body.reason = values.reason === "" ? null : values.reason
          break
        case "evolution":
          body.evolution = values.evolution === "" ? null : values.evolution
          break
        case "indications":
          body.indications = values.indications === "" ? null : values.indications
          break
        case "teeth":
          body.teeth = [...values.teeth]
          break
        case "examination":
          body.examination = exam.body(values.examination)
          break
      }
    }
    // Cada texto que viaja dice de qué versión partió.
    const base: Partial<Record<TextKey, string | null>> = {}
    for (const key of keys) if (isTextKey(key) && key in body) base[key] = savedTextRef.current[key]
    if (Object.keys(base).length > 0) body.base = base
    return body
  }

  /** Lo que falta para cerrar se vuelve a pedir al servidor (el pie, «Cierre de la atención» y el cierre). */
  const refreshClosing = () =>
    queryClient.invalidateQueries({ queryKey: ["encounter-closing", patientId, encounterId] })

  /** Un solo drenado serializado: toma los dirty, los envía y repite si llegaron más. */
  const drain = (): Promise<void> => {
    if (drainRef.current) return drainRef.current
    const run = (async () => {
      // Sin nada enviado, «Guardado» conserva su hora: cerrar un bloque sin cambios no es guardar.
      let sentAny = false
      // Lo que se envió: al guardar bien solo eso deja de tener algo que corregir.
      const sent = new Set<string>()
      // Alguna tanda llegó al servidor: lo que falta para cerrar puede haber cambiado.
      let savedAny = false
      // El aviso de otra pestaña: lo demás se guardó; ese campo queda con lo escrito, sin enviarse.
      let stale: unknown = null
      try {
        // Reintentando sin conexión se sigue diciendo «Sin conexión» hasta que algo llegue.
        if (mountedRef.current) setSaveState((current) => (current === "offline" ? current : "saving"))
        for (;;) {
          const sendable = [...dirtyRef.current].filter((key) => !conflictRef.current.has(key))
          if (sendable.length === 0) break
          sentAny = true
          // Antes que lo nuevo se confirma lo que quedó sin respuesta: si había llegado o no, el servidor lo
          // acepta, y lo nuevo parte de ahí. Si no, seguir escribiendo daba un falso «otra pestaña» (QA del 29 nov).
          const doubt = unconfirmedRef.current
          if (doubt) {
            try {
              const confirmed = await apiFetch<{ data: Encounter }>(
                `/api/patients/${patientId}/encounters/${encounterId}`,
                { method: "PATCH", body: JSON.stringify(doubt) },
              )
              latestWriteAtRef.current = Math.max(latestWriteAtRef.current, new Date(confirmed.data.updatedAt).getTime())
              for (const key of Object.keys(doubt.base ?? {}) as TextKey[]) savedTextRef.current[key] = confirmed.data[key] ?? null
              queryClient.setQueryData<{ data: EncounterDetail }>(["encounter", patientId, encounterId], (old) =>
                old ? { ...old, data: { ...old.data, encounter: { ...old.data.encounter, ...confirmed.data } } } : old,
              )
              savedAny = true
            } catch (err) {
              // Rechazado (otra pestaña cambió algo): lo dice el envío de abajo. Sin respuesta, se espera.
              if (!(err instanceof ApiError && err.status < 500)) throw err
            }
            unconfirmedRef.current = null
          }
          for (const key of sendable) dirtyRef.current.delete(key)
          for (const key of sendable) sent.add(key)
          for (const key of sendable) inflightRef.current.add(key)
          const body = buildBody(sendable)
          try {
            const saved = await apiFetch<{ data: Encounter }>(
              `/api/patients/${patientId}/encounters/${encounterId}`,
              {
                method: "PATCH",
                body: JSON.stringify(body),
              },
            )
            latestWriteAtRef.current = Math.max(
              latestWriteAtRef.current,
              new Date(saved.data.updatedAt).getTime(),
            )
            // Lo que quedó guardado es la nueva base de cada texto enviado, también en la caché:
            // al volver a la atención se parte de lo guardado, no de una copia vieja.
            for (const key of sendable) if (isTextKey(key)) savedTextRef.current[key] = saved.data[key] ?? null
            queryClient.setQueryData<{ data: EncounterDetail }>(["encounter", patientId, encounterId], (old) =>
              old ? { ...old, data: { ...old.data, encounter: { ...old.data.encounter, ...saved.data } } } : old,
            )
            savedAny = true
            // La sección «Signos vitales» y la medición anterior se leen de nuevo.
            if (sendable.includes("vitals"))
              void queryClient.invalidateQueries({ queryKey: ["patient-vitals", patientId] })
            // El examen guardado ya no tiene nada que corregir.
            if (sendable.includes("examination") && mountedRef.current) setExamErrors({})
          } catch (err) {
            // Otra pestaña guardó otro texto en un campo: ese se aparta y lo demás se vuelve a enviar.
            const fields = err instanceof ApiError && err.shape.code === "STALE_DRAFT" ? Object.keys(err.shape.fields ?? {}) : []
            if (fields.length > 0) {
              for (const key of sendable) if (fields.includes(key)) conflictRef.current.add(key)
              for (const key of sendable) dirtyRef.current.add(key)
              stale = err
              staleRef.current = err
              continue
            }
            for (const key of sendable) dirtyRef.current.add(key)
            // Un rechazo del servidor dice que no se guardó; sin respuesta o con un fallo suyo, no se sabe.
            if (body.base && !(err instanceof ApiError && err.status < 500)) {
              unconfirmedRef.current = {
                ...Object.fromEntries(Object.keys(body.base).map((key) => [key, body[key as TextKey]])),
                base: body.base,
              }
            }
            throw err
          } finally {
            for (const key of sendable) inflightRef.current.delete(key)
          }
        }
        if (mountedRef.current) {
          setSaveError(null)
          // Lo guardado ya no tiene nada que corregir; lo que falta para cerrar sigue marcado.
          clearSubmitErrors(draftForm, (name) => [...sent].some((key) => name === key && !conflictRef.current.has(key as DraftKey) || name.startsWith(`${key}.`)))
          setSaveState(dirtyRef.current.size > 0 ? "pending" : "saved")
          if (sentAny) setSavedAt(new Date().toISOString())
          // Un campo que cambió otra pestaña se dice junto a él, y el estado no dice «Guardado».
          if (stale || [...dirtyRef.current].some((key) => conflictRef.current.has(key))) {
            // El aviso se vuelve a decir aunque se haya seguido escribiendo después del conflicto.
            const shown = stale ?? staleRef.current
            if (shown) setSaveError(placeAutosaveError(shown))
            setSaveState("error")
          }
        }
        // Lo guardado (el motivo, la evolución, los signos) se vuelve a comprobar en el cierre.
        if (savedAny) void refreshClosing()
      } catch (err) {
        // Aunque una tanda posterior falle, lo que sí se guardó ya cuenta para cerrar.
        if (savedAny) void refreshClosing()
        if (mountedRef.current) {
          // Sin conexión lo escrito se queda en la pantalla y se guarda al volver.
          if (isOffline(err)) {
            setSaveError(null)
            setSaveState("offline")
          } else {
            setSaveError(placeAutosaveError(err))
            setSaveState("error")
          }
        }
        throw err
      }
    })().finally(() => {
      // También se libera cuando no hubo ningún await (borrador sin cambios).
      drainRef.current = null
    })
    drainRef.current = run
    return run
  }

  /** Barrera de escritura: la consumen hijos, guardado, finalizar y volver. */
  const flush = async (): Promise<void> => {
    clearTimer()
    await untilWritten({
      drain,
      pending: () => [...dirtyRef.current],
      inConflict: (key) => conflictRef.current.has(key),
      conflictError: () =>
        staleRef.current ?? new Error("Otra pestaña o persona cambió lo marcado: copia lo tuyo si lo necesitas y recarga para ver lo último."),
    })
  }

  const markEdited = (key: DraftKey) => {
    dirtyRef.current.add(key)
    if (mountedRef.current) {
      setSaveError(null)
      // Sin conexión lo sigue diciendo (y avisando antes de salir) aunque se siga escribiendo.
      setSaveState((current) => (current === "offline" ? current : drainRef.current ? "saving" : "pending"))
    }
    window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      timerRef.current = undefined
      void drain().catch(() => {})
    }, AUTOSAVE_MS)
  }

  /**
   * Un rechazo del autoguardado: lo que es de un campo del borrador se marca en
   * él (aunque se siga escribiendo ahí), lo del examen en su dato y lo demás
   * queda para el aviso, que es lo que devuelve.
   */
  const placeAutosaveError = (err: unknown): string => {
    const { form, fields } = submitErrorOf(err)
    const own: Record<string, string> = {}
    const examFields: Record<string, string> = {}
    const rest: string[] = []
    for (const [key, message] of Object.entries(fields)) {
      if (key.startsWith("examination.")) examFields[key.slice("examination.".length)] = message
      else if (DRAFT_TEXT_KEYS.includes(key as DraftTextKey) || key.startsWith("vitals.")) own[key] = message
      else rest.push(message)
    }
    setExamErrors(examFields)
    setSubmitErrors(draftForm, { fields: own })
    if (form) return form
    if (rest.length > 0) return rest.join(" ")
    // Otra pestaña cambió un texto: no se guarda solo; lo demás sí se guardó.
    if (err instanceof ApiError && err.shape.code === "STALE_DRAFT")
      return "Otra pestaña o persona cambió lo marcado: lo demás se guardó. Copia lo tuyo si lo necesitas y recarga para ver lo último."
    return "No se guardó lo último: corrige lo marcado y se guarda solo."
  }

  /** Lo escrito en un campo del borrador (el campo ya lo tiene): lo guarda el autoguardado. */
  const rememberText = (key: DraftTextKey, value: string) => {
    valuesRef.current[key] = value
    markEdited(key)
  }
  /** Lo que llega sin teclear (el dictado confirmado): también se ve en su campo. */
  const editText = (key: DraftTextKey, value: string) => {
    draftForm.setFieldValue(key, value)
    rememberText(key, value)
  }
  const rememberVital = (key: string, value: string) => {
    valuesRef.current.vitals = { ...valuesRef.current.vitals, [key]: value }
    markEdited("vitals")
  }
  const editVital = (key: string, value: string) => {
    draftForm.setFieldValue(`vitals.${key}`, value)
    rememberVital(key, value)
  }
  /** El examen lo arma el producto: el borrador entero cambia de una vez. */
  const editExamination = (next: unknown) => {
    valuesRef.current.examination = next
    setExamination(next)
    markEdited("examination")
  }
  /**
   * Una sugerencia del dictado ya confirmada: el servidor la guardó con la
   * operación de siempre y aquí se refleja. Los textos de la nota pasan por los
   * mismos editores que al escribir, para que el borrador local no los pise.
   */
  const applyDictation = (item: DictationSuggestion) => {
    if (item.kind === "nota") {
      for (const key of DRAFT_TEXT_KEYS) {
        const value = item.payload[key]
        if (typeof value !== "string") continue
        const stored = item.joined?.[key]
        // Lo unido quedó guardado en el servidor: es la nueva base de ese texto.
        if (stored !== undefined) savedTextRef.current[key] = stored.trim() ? stored : null
        if (stored !== undefined && !dirtyRef.current.has(key) && !inflightRef.current.has(key)) {
          // Sin nada por guardar manda lo que quedó en el servidor: este borrador puede ir por detrás
          // (al volver a la atención, en otra pestaña) y guardarlo borraría lo que había.
          draftForm.setFieldValue(key, stored)
          valuesRef.current[key] = stored
        } else {
          // Hay algo escrito que aún no se guardó: se une a eso, porque su guardado es el que queda.
          editText(key, appendDictated(valuesRef.current[key], value, key))
        }
      }
    }
    // Los signos y el examen confirmados pasan por los mismos editores, para que el borrador local no los pise.
    if (item.kind === "signos") {
      for (const [key, value] of Object.entries(item.payload)) if (typeof value === "number") editVital(key, String(value))
      void queryClient.invalidateQueries({ queryKey: ["patient-vitals", patientId] })
    }
    if (item.kind === "examen" && exam.withDictated) editExamination(exam.withDictated(valuesRef.current.examination, item.payload))
    // Un diagnóstico confirmado (o quitado) cambia la lista de problemas y lo que se propone.
    if (item.kind === "diagnostico") {
      void queryClient.invalidateQueries({ queryKey: ["patient-diagnoses", patientId] })
      void queryClient.invalidateQueries({ queryKey: ["diagnosis-suggestions", patientId] })
    }
    // La respuesta de una ficha aceptada: la ficha abierta la adopta al leerla otra vez.
    if (item.kind === "ficha") {
      void queryClient.invalidateQueries({ queryKey: ["form-responses", patientId] })
      void queryClient.invalidateQueries({ queryKey: ["form-offers", patientId, encounterId] })
    }
    // La alergia confirmada y lo de su salud revisado se ven al momento en la franja de alertas, como al agregarlos a mano.
    if (item.kind === "alergia" || item.kind === "salud") {
      void queryClient.invalidateQueries({ queryKey: ["patient-health", patientId] })
      void queryClient.invalidateQueries({ queryKey: ["patient", patientId] })
      void queryClient.invalidateQueries({ queryKey: ["patient-summary", patientId] })
    }
    // Lo indicado, los caminos, la cita reservada y el presupuesto armado se ven al momento: en el bloque
    // Plan, en «Qué sigue» y en «Presupuesto por enviar».
    for (const key of planKeysAfterDictation(item.kind)) void queryClient.invalidateQueries({ queryKey: [key, patientId] })
    void queryClient.invalidateQueries({ queryKey: ["follow-ups", patientId] })
    void queryClient.invalidateQueries({ queryKey: ["odontogram", patientId] })
    void refreshClosing()
    void onChanged()
  }
  // El dictado del asistente clínico, solo para quien lleva la atención.
  const dictation = useDictationSession({
    patientId,
    encounterId,
    active: canWrite && attending,
    onApplied: applyDictation,
    noteText: (key) => String(draftForm.getFieldValue(key as DraftTextKey) ?? ""),
    openForms: () => [...new Set([...formOpenRef.current.values()].filter((id): id is string => !!id))],
  })
  // Sugerencias que el odontólogo aún no confirmó ni descartó.
  const dictationPending = dictation.enabled ? dictation.pending : 0
  // Lo marcado en el cierre: viaja con el envío de la firma (`finalizeWith`).
  signIdsRef.current = confirmOpen && confirmWithDictation ? markedAtSign(dictation, signToggled) : null
  // Las fichas a medias en la firma, un bloque por ficha, con lo de Clío que entra marcado: con
  // respuestas vienen marcadas para finalizarse con la firma (revisión final del 15 nov, propuesta 4).
  const signMarked = new Set(signIdsRef.current ?? [])
  // Solo con el cierre abierto: fuera de él nadie las mira.
  const signForms = confirmOpen
    ? signFormsOf(closingQuery.data?.data.openForms ?? [], docs.forms, dictation.suggestions.filter((item) => signMarked.has(item.id)))
    : []
  const finishFormsAtSign = finishingAtSign(signForms, formsToggled)
  // Lo dictado en el cierre: el de la consulta y el de cada ficha, con las mismas casillas.
  const signListProps = {
    session: dictation,
    busy: finalizing || dictation.confirmMany.isPending,
    toggled: signToggled,
    onToggledChange: setSignToggled,
    onComplete: (id: string) => openSuggestion(id),
    onOpenForm: (formId: string) => {
      setConfirmOpen(false)
      setFinishingForm(formId)
    },
    // Lo que dijo de su salud se revisa en su aviso, con la persona: el cierre lleva ahí sin frenar la firma.
    onReviewHealth: () => {
      setConfirmOpen(false)
      requestAnimationFrame(() => {
        goTo(`${uid}-salud`)
        document.getElementById(`${uid}-salud`)?.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true })
      })
    },
  }
  /** Lo que se dicta en un bloque: en los comunes, lo de arriba; en los del producto, lo que declara el bloque. */
  const dictationOf = (key: SectionKey) =>
    SECTION_DICTATION[key as CommonSectionKey] ?? product.blocks.find((block) => block.key === key)?.dictation
  /** ¿Tiene la parte algo quitado por voz que aún se puede deshacer? Entonces se muestra. */
  const dictationRemoved = (key: SectionKey): boolean => {
    const kinds = dictationOf(key)?.kinds ?? []
    return dictation.enabled && dictation.removedByVoice.some((item) => kinds.includes(item.kind))
  }
  const dictationCount = (key: SectionKey): number => {
    const kinds = dictationOf(key)?.kinds ?? []
    return dictation.enabled ? dictation.suggestions.filter((item) => kinds.includes(item.kind)).length : 0
  }

  /**
   * Hora de fin declarada: el día de la atención (hoy, o el de su cita si es de
   * otro día) a la hora indicada, en la zona de la clínica. El minuto de inicio
   * (con sus segundos en 0) queda antes del inicio: se toma el inicio mismo.
   */
  /** De otro día (una cita pasada que se registra después): la pantalla no dice «hoy». */
  const pastVisit = endTimeBounds(encounter.startedAt).past
  const endedAtIso = (endTime: string): string | null => {
    if (!endTime) return null
    const { day } = endTimeBounds(encounter.startedAt)
    const iso = instantFromClinicValue(`${day}T${endTime}`)
    const startedAt = encounter.startedAt
    if (iso && startedAt) {
      const early = new Date(startedAt).getTime() - new Date(iso).getTime()
      if (early > 0 && early < 60_000) return startedAt
    }
    return iso
  }

  const handleTakeOver = async () => {
    if (takingOver) return
    setTakingOver(true)
    try {
      await takeOverEncounterApi(patientId, encounterId)
      await queryClient.invalidateQueries({ queryKey: ["open-encounter", patientId] })
      await onChanged()
      await refreshClosing()
    } catch (err) {
      setSaveError(submitErrorMessage(err))
    } finally {
      if (mountedRef.current) setTakingOver(false)
    }
  }

  // Si debe justo lo que se cargó hoy, se dice que es eso: el mismo importe en dos renglones se
  // leía como que debía el doble (segunda mesa del 9 nov).
  const owedSameAsToday =
    finalizedOwed.length === 1 &&
    finalizedBilling?.currency === finalizedOwed[0]?.currency &&
    finalizedBilling?.chargedCents === finalizedOwed[0]?.saldo
  // La cuenta ya leída (con lo que se acaba de cobrar) y sin saldo: pagó todo.
  const finalizedPaidUp =
    canReadFinance &&
    accountQuery.isSuccess &&
    !accountQuery.isFetching &&
    finalizedOwed.length === 0
  const chargedLines = finalizedBilling?.lines.filter((line) => line.status === "charged") ?? []
  const skippedLines = finalizedBilling?.lines.filter((line) => line.status !== "charged") ?? []
  const closeFinalized = () => {
    if (!finalizedBilling) return
    const hadCharges = finalizedBilling.lines.some((line) => line.status === "charged")
    setFinalizedBilling(null)
    setFinalizedBudget(null)
    setFinalizedMaterials(null)
    setFinalizedControls(null)
    setFinalizedKeptOpen([])
    setFinalizedBookedAfter([])
    setFinalizedWaiting([])
    setFinalizedNext([])
    setFinalizedFreed([])
    setBookingNext(null)
    setBudgetLater(false)
    setCorrectingMaterials(false)
    setMaterialsCorrected(false)
    setBudgetSent(false)
    setFinishingForm(null)
    void onFinalized(hadCharges)
  }
  const navigate = useNavigate()
  const canSendBudget = usePermission("budgets.send")
  /** «Revisar antes»: el presupuesto en el Plan de la persona, abierto. */
  const reviewBudget = (budgetId: string) => {
    closeFinalized()
    void navigate({ to: "/patients/$patientId", params: { patientId }, search: { tab: "plan", budgetId } })
  }

  /**
   * El cierre (el envío de `closingForm`): guarda la colegiatura si faltaba,
   * confirma lo dictado que se marcó y descarta lo demás, y firma. Si algo
   * falla, lanza: el diálogo sigue abierto con lo escrito y cada rechazo en su
   * campo (la colegiatura, el motivo para seguir sin consentimiento, la hora de
   * fin); lo que falta registrar lo lista el diálogo con su «Registrar».
   */
  const finalizeWith = async (value: ClosingValues): Promise<void> => {
    if (childCountRef.current > 0) return
    const signIds = signIdsRef.current
    // Lo que el cierre pregunta hoy; con lo dictado, el cierre ya confirmado.
    let askedSessions = closingQuery.data?.data.sessions
    signIdsRef.current = null
    setFinalizing(true)
    try {
      // La colegiatura escrita en el cierre queda en su perfil; sin ella, va el motivo.
      if (needsRegistration && value.registrationNumber.trim()) {
        await saveProfessionalProfileApi("me", {
          professionalTitle: value.professionalTitle.trim(),
          registrationBody: value.registrationBody.trim(),
          registrationNumber: value.registrationNumber.trim(),
        })
        await queryClient.invalidateQueries({ queryKey: ["professional-profile"] })
      }
      if (signIds) {
        // Si una no se pudo confirmar, el aviso del dictado dice cuál; no se firma.
        const confirmed = await dictation.confirmMany.mutateAsync(signIds).then(
          () => true,
          () => false,
        )
        if (!confirmed) return
        // Lo que quedó sugerido sin confirmar no entra a la historia: se descarta.
        await apiFetch(`/api/patients/${patientId}/encounters/${encounterId}/dictation/discard-pending`, { method: "POST" })
        await dictation.refresh()
        // Lo confirmado cambia el cierre: el control dictado ya es suyo y un tratamiento
        // dictado puede llegar hoy a sus sesiones previstas.
        const shown = new Set((closingQuery.data?.data.sessions?.finishing ?? []).map((session) => session.planItemId))
        const fresh = await queryClient.fetchQuery({
          queryKey: ["encounter-closing", patientId, encounterId, keepOpen, completeNow],
          queryFn: () => fetchEncounterClosing(patientId, encounterId, keepOpen, completeNow),
          staleTime: 0,
        })
        askedSessions = fresh.data.sessions
        const newlyFinishing = (fresh.data.sessions?.finishing ?? []).some((session) => !shown.has(session.planItemId))
        // Algo que la firma terminaría sin haberlo mostrado: el cierre sigue abierto con ello,
        // y «¿Terminaste?» viene en «Sí, terminar» con «Falta otra sesión» a un toque.
        if (newlyFinishing) {
          setConfirmWithDictation(false)
          return
        }
      }
      // Congela: primero todo PATCH pendiente y último dirty, recién después finalize.
      await flush()
      // «Finalizarla al firmar»: la ficha a medias queda como está. Si le falta algo que pide,
      // no frena la firma: se dice y sigue a medias.
      const finished: string[] = []
      for (const formId of finishFormsAtSign) {
        const title = docs.forms.find((item) => item.id === formId)?.templateTitle ?? "La ficha"
        await finalizeFormResponse(formId, encounterId).then(
          () => finished.push(formId),
          (cause: unknown) => toast.warning(`«${title}» sigue a medias`, { description: cause instanceof ApiError ? cause.message : "No se pudo finalizar." }),
        )
      }
      if (finished.length) void queryClient.invalidateQueries({ queryKey: ["form-responses", patientId] })
      const endedAt = endedAtIso(value.endTime)
      const result = await apiFetch<{
        data: {
          charges: Array<{ id: string }>
          skippedCharges: Array<{ procedureId: string; reason: string }>
          billing: FinalizeBilling
          budget: FinalizedBudget | null
          materials?: FinalizedMaterials | null
          controls?: FinalizedControls
          keptOpen?: Array<{ planItemId: string; title: string; reason: string }>
          bookedAfter?: FinalizedBookedAfter[]
          waitingAfter?: Array<{ planItemId: string; title: string; place?: string; beforeTitle: string }>
          nextSessions?: NextSession[]
          freedAppointments?: FreedAppointment[]
        }
      }>(`/api/patients/${patientId}/encounters/${encounterId}/finalize`, {
        method: "POST",
        body: JSON.stringify({
          ...(endedAt ? { endedAt } : {}),
          // «Seguir sin él»: solo si falta algún consentimiento.
          ...(unsignedConsents.length > 0 ? { consentSkipReason: value.consentSkipReason.trim() } : {}),
          // Sin colegiatura en el perfil y sin escribirla: por qué firma sin ella.
          ...(needsRegistration && !value.registrationNumber.trim()
            ? { registrationSkipReason: value.registrationSkipReason.trim() }
            : {}),
          // «¿Terminaste?»: «Falta otra sesión»; lo demás que llega a sus previstas se termina.
          ...sessionAnswersBody(sessionAnswers, askedSessions),
          // Lo que lo de hoy resuelve y la pantalla mostró marcado queda resuelto; lo demás, no.
          ...resolveDiagnosesBody(closingQuery.data?.data.resolvable, askedSessions, sessionAnswers, keepDiagnoses),
          // «¿Cuándo vuelve?» y los controles que cumple esta visita (ADR 0152).
          ...closingControlsBody(
            value,
            closingControls,
            dictatedControl(signIds),
            continuingAfterSign(askedSessions, sessionAnswers).length > 0,
          ),
          // Con anestesia hoy, la atención firmada guarda el máximo con el anestésico elegido.
          ...(anesthesiaUses.length > 0 ? { anesthetic } : {}),
          // La consulta que el cierre trajo marcada, otra elegida o desmarcada (mesa del 19 nov).
          ...consultationBody(value, closingQuery.data?.data.consultation),
        }),
      })
      onSigned?.()
      setConfirmOpen(false)
      setSessionAnswers({})
      setKeepDiagnoses(new Set())
      closingForm.reset()
      try {
        window.sessionStorage.removeItem(closingDraftKey)
      } catch {
        // Nada que borrar.
      }
      setBudgetSent(false)
      setFinalizedBudget(result.data.budget ?? null)
      setFinalizedMaterials(result.data.materials ?? null)
      setFinalizedControls(result.data.controls ?? null)
      setFinalizedKeptOpen(result.data.keptOpen ?? [])
      setFinalizedBookedAfter(result.data.bookedAfter ?? [])
      setFinalizedWaiting(result.data.waitingAfter ?? [])
      setFinalizedNext(result.data.nextSessions ?? [])
      setFinalizedFreed(result.data.freedAppointments ?? [])
      setFinalizedBilling(result.data.billing)
      // Lo que entró al firmar cambia el presupuesto que otras pantallas ya tenían leído.
      if (result.data.budget) void queryClient.invalidateQueries({ queryKey: ["budget", patientId] })
      // «Debe en total» cuenta lo que este cierre acaba de cargar.
      if (canReadFinance) void queryClient.invalidateQueries({ queryKey: ["patient-account", patientId] })
      // El control nuevo o cumplido cambia su Plan y lo que falta agendar.
      if (result.data.controls?.next || result.data.controls?.fulfilled.length)
        void queryClient.invalidateQueries({ queryKey: ["follow-ups", patientId] })
      // En Perú, el cierre que llegó a un momento de la norma firmó el odontograma.
      void queryClient.invalidateQueries({ queryKey: ["odontogram-assessments", patientId] })
      // Lo que salió de la sede cambia lo que hay en Inventario.
      if (result.data.materials) void queryClient.invalidateQueries({ queryKey: ["inventory"] })
    } catch (err) {
      // Se conserva el borrador y lo escrito en el cierre; lo que falta se vuelve a comprobar.
      void refreshClosing()
      // Sin colegiatura en el perfil: el rechazo va en el número, si el cierre lo pide.
      if (err instanceof ApiError && err.shape.code === "PROFILE_INCOMPLETE" && err.shape.message)
        throw new ApiError(err.status, { ...err.shape, fields: { registrationNumber: err.shape.message } })
      throw err
    } finally {
      if (mountedRef.current) setFinalizing(false)
    }
  }

  /** Lleva a una parte de la página. */
  const goTo = (id: string) =>
    document.getElementById(id)?.scrollIntoView({ block: "start", behavior: "smooth" })

  /**
   * Lleva a lo que falta para cerrar: el motivo, la evolución o un signo vital
   * se marcan en su campo con el foco en él; el diagnóstico abre su formulario.
   */
  const requireBlock = (requirement: ClosingRequirement | "vitals") => {
    if (requirement === "signature") {
      setProfileOpen(true)
      return
    }
    setContextOpen(false)
    if (requirement === "diagnosis") {
      goTo(`${uid}-diagnostico`)
      if (pendingDiagnoses === 0) setDiagnosisAsk((count) => count + 1)
      return
    }
    if (requirement === "vitals") openExtra("examen")
    // Con el motivo de la cita a la vista («Su cita: … · Usar como motivo»), el campo no se marca en
    // rojo: lo primero que se ve es cómo usarlo en un toque.
    if (requirement === "reason" && offeredReason) {
      goTo(`${uid}-visita`)
      return
    }
    void submitForm(draftForm)
  }

  /**
   * «Finalizar y firmar»: lo que falta del borrador se dice en su campo, con su
   * bloque abierto; si no falta nada, se abre el cierre.
   */
  const requestSign = async () => {
    if (signRequestRef.current) return
    signRequestRef.current = true
    try {
      await requestSignNow()
    } finally {
      signRequestRef.current = false
    }
  }
  const requestSignNow = async () => {
    // El dictado no frena la firma (QA del 21 nov): lo último que se dijo se ordena y lo que ningún
    // repaso leyó se repasa ahora, antes de ver qué falta; el cierre decide con las pendientes que
    // dejó el repaso, no con las del render de antes (mesa del 20 nov 2026, P4).
    let pendingNow = dictationPending
    if (dictation.enabled && (dictation.busy || dictation.unreviewed)) pendingNow = (await dictation.settle()) ?? pendingNow
    const values = draftForm.state.values
    const first: ClosingRequirement | "vitals" | null = !values.reason.trim()
      ? "reason"
      : Object.keys(vitalsErrors(values.vitals, exam.vitals)).length > 0
        ? "vitals"
        : !values.evolution.trim()
          ? "evolution"
          : missing.includes("diagnosis")
            ? "diagnosis"
            : null
    if (first) {
      requireBlock(first)
      return
    }
    // Lo recién escrito se guarda, y lo que falta se vuelve a comprobar, antes de abrir el cierre:
    // si no, diría «Falta…» de lo que ya está. También si la comprobación de un guardado aún no vuelve.
    if (dirtyRef.current.size > 0 || drainRef.current || closingQuery.isFetching) {
      try {
        await flush()
      } catch {
        // El aviso del guardado ya dice qué pasó, en su sitio.
        return
      }
      await refreshClosing()
    }
    openSign(pendingNow)
  }

  const handlePendingChange = (pending: boolean) => {
    childCountRef.current = Math.max(0, childCountRef.current + (pending ? 1 : -1))
    if (mountedRef.current) setChildCount(childCountRef.current)
  }

  const handleChildChanged = async (): Promise<void> => {
    await onChanged()
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["odontogram", patientId] }),
      queryClient.invalidateQueries({ queryKey: ["plan-items", patientId] }),
      // Registrar o indicar un servicio puede pedir un consentimiento.
      queryClient.invalidateQueries({ queryKey: ["consent-needs", patientId, encounterId] }),
      refreshClosing(),
    ])
  }

  // Una sola tarifa por tratamiento; los cargos vivos ya emitidos lo cubren.
  const coveredItems = new Set(accountQuery.data?.data.conCargo ?? [])
  const chargeableByCurrency = new Map<string, number>()
  for (const proc of detail.procedures) {
    if (proc.voidedAt) continue
    if (!proc.serviceId || proc.priceCents === null || proc.priceCents <= 0 || !proc.currency)
      continue
    if (proc.planItemId && coveredItems.has(proc.planItemId)) continue
    if (proc.planItemId) coveredItems.add(proc.planItemId)
    chargeableByCurrency.set(
      proc.currency,
      (chargeableByCurrency.get(proc.currency) ?? 0) + proc.priceCents,
    )
  }
  const chargeableText = [...chargeableByCurrency.entries()]
    .map(([currency, cents]) => (orgLocale ? formatMoney(cents, currency, orgLocale) : "…"))
    .join(" · ")

  const mode = useDetailMode()

  const locked = !canWrite || !attending || childCount > 0 || finalizing
  // El motivo de la reserva se ofrece solo a quien puede usarlo y mientras no haya otro. No
  // depende de `locked`: durante una escritura en curso sigue a la vista (con «Usar» apagado),
  // sin parpadear a «Sin motivo».
  const offeredReason =
    canWrite && attending && !finalizing && reason.trim() === "" ? detail.bookedReason : null
  /** Lleva al motivo con el cursor al final: lo que cuenta el paciente («dolor») va ahí, no en la pieza. */
  const focusReason = () => {
    requestAnimationFrame(() => {
      const field = document.getElementById(`${uid}-reason`) as HTMLTextAreaElement | null
      if (!field) return
      field.scrollIntoView({ block: "center", behavior: "smooth" })
      field.focus({ preventScroll: true })
      field.setSelectionRange(field.value.length, field.value.length)
    })
  }
  const takeOfferedReason = () => {
    if (offeredReason && !locked) editText("reason", offeredReason)
  }
  // Los bloques del producto (odentIA: Odontograma y Periodontograma), después del examen.
  const product = productUi().encounter.useBlocks({
    patientId,
    encounterId,
    detail,
    birthDate: patient.patient.birthDate,
    canRead,
    canWrite,
    locked,
    writable: canWrite && attending && !finalizing,
    flush,
    onChanged: handleChildChanged,
    onPendingChange: handlePendingChange,
    focusReason,
  })

  const followUps = (followUpsQuery.data?.data ?? []).filter(
    (row) => row.originEncounterId === encounterId,
  )
  // Tratamientos que esta atención deja por ejecutar: los cuenta el servidor, sin
  // lo que la persona no aceptó ni el camino que no eligió.
  const pendingTreatments = detail.pendingTreatments
  // Los caminos que se excluyen no cuentan como dos por ejecutar: son una elección (QA del 22 nov, H12).
  const pendingCounts = pendingTreatmentCounts(pendingTreatments, [...detail.plannedItems, ...detail.indicatedItems])
  const pendingWords = [
    pendingCounts.toExecute > 0 ? `${pendingCounts.toExecute} por ejecutar` : "",
    ...pendingCounts.choices.map((paths) => `1 por elegir entre ${paths} caminos`),
  ]
    .filter(Boolean)
    .join(" · ")

  /**
   * Bloques disponibles con su resumen real. `empty` significa «no hay nada
   * registrado»: sin contenido y sin agregar explícitamente, el bloque no se
   * muestra; nunca se pinta un bloque vacío por existir en el sistema.
   */
  const activeDiagnosisRows = (detail.diagnoses ?? []).filter((dx) => !dx.voidedAt)
  const activeDiagnoses = activeDiagnosisRows.length
  // «Caries dental · 26 oclusal», como se lee en la historia; sin nombre en la lista, el conteo.
  const diagnosisNames = activeDiagnosisRows.every((dx) => dx.diagnosisTitle)
    ? activeDiagnosisRows
        .map((dx) => [dx.diagnosisTitle, dx.toothNumber != null ? String(dx.toothNumber) : null].filter(Boolean).join(" · "))
        .join("; ")
    : ""
  const activeProcedures = detail.procedures.filter((proc) => !proc.voidedAt).length
  const findingGroups = groupFindings(
    (detail.odontogramEntries ?? []).filter((entry) => !entry.voidedAt),
  ).length
  // Los tratamientos con la sesión de hoy: un procedimiento vigente suyo en esta atención.
  const sessionItemIds = new Set(
    detail.procedures.flatMap((proc) => (!proc.voidedAt && proc.planItemId ? [proc.planItemId] : [])),
  )
  // Lo indicado hoy que sigue en pie (lo quitado queda cancelado y no cuenta).
  const liveIndicated = detail.indicatedItems.filter((item) => item.status !== "cancelado")
  // Lo indicado para otro día: lo que se indicó y se hizo hoy (la consulta, la profilaxis, la
  // sesión 1 de la endodoncia) ya está «hecha hoy» en su fila y no es «indicado» (QA del 9 nov, repaso 3).
  // Tampoco lo que la persona dejó fuera (la opción que no eligió): no sigue indicado (Q16).
  const openIndicated = indicatedForLater(
    liveIndicated,
    new Set(detail.procedures.flatMap((procedure) => (!procedure.voidedAt && procedure.planItemId ? [procedure.planItemId] : []))),
  )
  const indicatedAlone = openIndicated.filter((item) => !pendingCounts.competing.has(item.id))
  const sections: Array<{
    key: SectionKey
    title: string
    description: string
    summary: string
    empty: boolean
  }> = [
    {
      key: "consulta",
      title: "Consulta",
      // Sin «dónde» (latidIA), la parte del cuerpo se escribe en el texto (decisión 4 del issue 229).
      description: productUi().site
        ? "Motivo de consulta, tiempo y relato de la enfermedad, sede y piezas evaluadas."
        : "Motivo de consulta, tiempo y relato de la enfermedad, y sede.",
      // La tarjeta dice lo que tiene; lo que falta para firmar se dice en «Cierre de la atención» y en el pie.
      // Sin motivo propio dice «Sin motivo», aunque la cita traiga uno: ese se ofrece debajo, con «Usar».
      summary: reason.trim() !== "" ? reason.trim() : "Sin motivo",
      empty: reason.trim() === "",
    },
    {
      key: "examen",
      title: exam.title,
      description: exam.description,
      summary:
        [formatVitals(parsedVitals), exam.summary(examination)]
          .filter(Boolean)
          .join(" · ") || "Sin examen registrado",
      empty: examination === null && Object.values(vitals).every((v) => v.trim() === ""),
    },
    ...product.blocks.map(({ key, title, description, summary, empty }) => ({ key, title, description, summary, empty })),
    {
      key: "hallazgos",
      title: "Diagnóstico",
      description: productUi().site
        ? "Diagnósticos de la lista de la clínica con su tipo y pieza. Al menos uno para cerrar."
        : "Diagnósticos de la lista de la clínica con su tipo. Al menos uno para cerrar.",
      summary:
        activeDiagnoses === 0
          ? "Sin diagnósticos registrados"
          : diagnosisNames || counted(activeDiagnoses, "diagnóstico", "diagnósticos"),
      empty: activeDiagnoses === 0,
    },
    {
      key: "procedimientos",
      title: "Procedimientos",
      description: "Actos ejecutados hoy, con su prestación y precio. Se anulan con motivo.",
      summary:
        activeProcedures === 0
          ? "Sin procedimientos registrados"
          : counted(activeProcedures, "procedimiento", "procedimientos"),
      empty: detail.procedures.length === 0,
    },
    {
      key: "plan",
      title: "Plan y controles",
      description:
        "El plan en corto, lo hecho hoy y el próximo control. Indicar no ejecuta ni cobra.",
      summary:
        [
          // Sin lo quitado: el contador dice lo que sigue indicado (QA del 9 nov).
          // Los caminos que se excluyen ya van como «1 por elegir entre 2 caminos»: no se cuentan otra vez.
          indicatedAlone.length > 0 ? `${counted(indicatedAlone.length, "indicado", "indicados")} hoy` : "",
          pendingWords,
          followUps.length > 0 ? counted(followUps.length, "control", "controles") : "",
        ]
          .filter(Boolean)
          .join(" · ") || "Sin indicaciones ni controles",
      empty:
        liveIndicated.length === 0 &&
        detail.plannedItems.length === 0 &&
        followUps.length === 0,
    },
    {
      key: "documentos",
      title: "Documentos",
      description: "Receta, consentimiento, orden, ficha, imagen o archivo de esta atención.",
      summary:
        [
          docs.total === 0 ? "Sin documentos" : counted(docs.total, "documento", "documentos"),
          docs.toSign.length > 0 ? `${docs.toSign.length} sin firmar` : "",
          docs.pendingSignatures.length > docs.toSign.length
            ? `falta confirmar ${docs.pendingSignatures.length - docs.toSign.length}`
            : "",
          docs.toPrepare.length > 0 ? "necesita consentimiento" : "",
        ]
          .filter(Boolean)
          .join(" · "),
      // Lo que la atención pide en consentimientos también deja el bloque a la vista.
      empty: docs.total === 0 && docs.needs.length === 0,
    },
    {
      key: "evolucion",
      title: "Evolución, pronóstico e indicaciones",
      description: "Evolución (obligatoria para cerrar), indicaciones y pronóstico.",
      summary:
        evolution.trim() === ""
          ? indications.trim() === ""
            ? "Sin evolución"
            : "Sin evolución · indicaciones registradas"
          : indications.trim() === ""
            ? "Evolución registrada"
            : "Evolución e indicaciones registradas",
      empty: evolution.trim() === "" && indications.trim() === "",
    },
  ]

  // Antes de cerrar: qué queda registrado y qué no, con los mismos resúmenes
  // que ve el clínico en cada bloque.
  const missing = closingQuery.data?.data.missing ?? []
  const closingSections = sections.filter((section) => section.key !== "consulta")
  const recorded = closingSections.filter((section) => !section.empty)
  // «Descartar esta atención» pide que esté vacía también en la página (QA del 16 nov, B3d).
  const emptyHere = discardableHere({
    texts: TEXT_KEYS.map((key) => draftValues[key]),
    indicated: liveIndicated.length,
    sections,
  })
  // Con «¿Cuándo vuelve?» en el mismo cierre, «plan y controles» no se dice como algo sin registrar.
  // El odontograma tampoco cuando el cierre lo firma, ni en la sesión que solo trata con su
  // odontograma ya firmado (`odontogramReminderCovered`).
  const odontogramCovered = odontogramReminderCovered({
    signsOdontogram: Boolean(closingQuery.data?.data.odontogram),
    procedures: activeProcedures,
    signedBefore: closingQuery.data?.data.odontogramSignedBefore === true,
  })
  // Lo opcional del producto (el periodontograma) no se dice como algo sin registrar: no falta (P10).
  const optionalKeys = new Set(product.blocks.filter((item) => item.key !== "odontograma").map((item) => item.key))
  const unrecorded = closingSections
    .filter(
      (section) =>
        section.empty &&
        !optionalKeys.has(section.key) &&
        !(section.key === "plan" && closingControls) &&
        !(section.key === "odontograma" && odontogramCovered),
    )
    .map((section) => section.title.toLowerCase())
  // Lo que nunca se le preguntó de su salud también es algo sin registrar; con anestesia lo dice
  // aparte, junto a los materiales, y no se repite aquí. La ASA solo cuenta con anestesia.
  const withAnesthesia = anesthesiaUses.length > 0
  const unaskedHealth = healthGaps.filter((gap) => gap !== "asa")
  const unrecordedAll =
    !withAnesthesia && unaskedHealth.length > 0 ? [...unrecorded, healthGapWords(unaskedHealth)] : unrecorded
  // Lo de las adendas ya lo dice el subtítulo del cierre: una sola vez.
  // En pocas líneas, una por bloque: el párrafo de todo junto no se leía (producción, 10 nov).
  // Lo que dijo de su salud y nadie revisó: se dice al firmar, sin frenar la firma (QA del 14 nov, H6).
  const unreviewed = unreviewedWords(stripHealth.data?.data.declared, patient.patient.sex)
  const finalizeDescription =
    recorded.length > 0 || unrecordedAll.length > 0 || unreviewed ? (
      <ul className="flex flex-col gap-0.5 text-xs text-muted-foreground">
        {recorded
          // Lo hecho ya lo nombra «Lo que firmas como hecho hoy», con su pieza y su precio (QA del 19 nov).
          .filter((section) => !(section.key === "procedimientos" && (closingQuery.data?.data.billing?.lines.length ?? 0) > 0))
          .map((section) => (
          <li key={section.key}>
            <span className="font-medium text-foreground">{section.title}:</span> {section.summary}
          </li>
        ))}
        {unrecordedAll.length > 0 ? <li>Sin registrar: {unrecordedAll.join(", ")}</li> : null}
        {/* Queda en la atención firmada, con quién lo dijo y cuándo (`healthAtSigningOf`, auditor, 15 nov, A2). */}
        {unreviewed ? <li>Sin revisar: {unreviewed}. Se firma igual y queda anotado en la atención.</li> : null}
      </ul>
    ) : null

  // Una ficha abierta al lado: dictar no le pone encima «Lo dictado» (lo dictado para ella aparece en sus preguntas).
  // Qué ficha muestra cada panel abierto: Clío la lee siempre, además de las dos últimas tocadas.
  const formOpenRef = useRef(new Map<string, string | null>())
  /** Al dictar, si cabe, el respaldo se muestra al lado. */
  const startDictation = () => {
    setDictationTyping(false)
    if (mode === "panel" && formOpenRef.current.size === 0) setTranscriptOpen(true)
  }
  const finishDictation = () => {
    dictation.finish()
    setTranscriptOpen(false)
  }
  const showTranscript = () => setTranscriptOpen(true)
  // Lo que propuso Clío para las fichas empezadas: se acepta en cada pregunta, en el panel de la ficha (forma B).
  const clioForms = useMemo<ClioFormProposals>(
    () => ({
      items: dictation.enabled ? dictation.suggestions.filter((item) => item.kind === "ficha") : [],
      accept: async (items) => {
        await dictation.acceptForms.mutateAsync(items)
      },
      discard: (item, chosen) => dictation.act.mutate({ item, action: "discard", ...(chosen !== undefined ? { chosen } : {}) }),
      restore: (item) => dictation.act.mutate({ item, action: "restore" }),
      busy: dictation.acceptForms.isPending || dictation.act.isPending,
      setFormOpen: (key, open, responseId) => {
        if (open) formOpenRef.current.set(key, responseId ?? null)
        else formOpenRef.current.delete(key)
      },
      hint: formHint,
      // Si esa ficha ya está abierta al lado, la frase aparece ahí: no se abre otra vez.
      openAt: (hint) => {
        setFormHint(hint)
        if (![...formOpenRef.current.values()].includes(hint.responseId)) setFinishingForm(hint.responseId)
      },
      clearHint: () => setFormHint(null),
    }),
    [dictation.enabled, dictation.suggestions, dictation.acceptForms, dictation.act, formHint],
  )
  const contextSurface = {
    title: "Antecedentes y última atención",
    description: "Solo lectura: se editan en Antecedentes, en su página.",
    onClose: () => setContextOpen(false),
    children: <EncounterContextBody patientId={patientId} encounterId={encounterId} patient={patient} />,
  }
  // El recorrido, al lado de la atención: lo que en la ficha cambia de pestaña, el recorrido lo abre
  // en otra pestaña del navegador, para no perder la atención (la atención agrupada, 17 nov).
  // «Hacer hoy» espera el guardado del borrador, como la fila del plan.
  const journeySurface = {
    title: "Recorrido del tratamiento",
    description: "Qué se observó, qué se propuso, qué se decidió, qué se hizo y qué falta.",
    onClose: () => setJourneyItemId(null),
    children: journeyItemId ? (
      <RecorridoClinicoTab
        patientId={patientId}
        patientName={patient.patient.displayName}
        initialItemId={journeyItemId}
        showPhases={false}
        onChangeItem={(itemId) => setJourneyItemId(itemId)}
        inAttention={{
          encounterId,
          beforeWrite: flush,
          onPendingChange: handlePendingChange,
          onChanged: handleChildChanged,
          // «Ver odontograma» baja al de esta atención; «Registrar» abre el registro con él puesto.
          onOdontogram: () => {
            setJourneyItemId(null)
            requestAnimationFrame(() => goTo(`${uid}-odontograma`))
          },
          onRegister: (itemId) => {
            setJourneyItemId(null)
            setSessionPrefill(itemId)
          },
        }}
      />
    ) : null,
  }
  const transcriptSurface = {
    title: "Lo que se dijo",
    description: "Guardado con la atención. Lo resaltado está en una sugerencia.",
    onClose: () => setTranscriptOpen(false),
    children: <DictationSaid session={dictation} />,
  }
  const closingId = `${uid}-cierre`
  // No se firma lo que no se guardó: sin conexión o con cambios por guardar, espera.
  const unsaved = saveState !== "saved"
  // Lo que falta registrar no apaga «Finalizar y firmar»: lleva a su bloque y lo marca (`requestSign`).
  // El dictado en curso tampoco: «Finalizar y firmar» lo termina y lo repasa antes (`requestSign`).
  const canSign = !(locked || !closingQuery.isSuccess || unsaved)
  // El botón del pie no espera al guardado: `requestSign` guarda lo último y vuelve a comprobar
  // antes de abrir el cierre. Si se apagara mientras se guarda, el primer clic justo después de
  // escribir la evolución no haría nada. Sin conexión sí espera: no se podría guardar.
  const canRequestSign = !(locked || !closingQuery.isSuccess || saveState === "offline")
  const signBlockedReason =
    saveState === "offline"
      ? "Sin conexión: lo escrito se guarda al volver y recién entonces se puede firmar."
      : saveState === "pending" || saveState === "saving"
        ? "Guardando lo último que escribiste…"
        : saveState === "error"
          ? "No se pudo guardar lo último: revisa el aviso y vuelve a intentarlo."
          : childCount > 0
            ? "Guardando lo último que registraste…"
            : null
  const openSign = (pending: number = dictationPending) => {
    setSignToggled([])
    setFormsToggled([])
    // Lo escrito en un cierre que falló se conserva; la primera vez, la colegiatura
    // viene con lo que ya tiene el perfil y, si falta, lo que propone el país (COP, CMP).
    const current = closingForm.state.values
    if (needsRegistration && !current.professionalTitle && !current.registrationBody && !current.registrationNumber) {
      const profile = profileQuery.data?.data
      const suggested = productUi().country.professional(orgProfile?.countryCode)
      closingForm.reset({
        ...current,
        professionalTitle: profile?.professionalTitle || suggested?.title || "",
        registrationBody: profile?.registrationBody || suggested?.registrationBody || "",
        registrationNumber: profile?.registrationNumber ?? "",
      })
    }
    setConfirmWithDictation(pending > 0)
    setConfirmOpen(true)
  }
  const signer = useConsentSignerWord(patientId, firstNameOf(patient))
  const confirmingRef = useRef(false)
  /** «Firmar ahora» desde el cierre: prepara lo que falta y abre la firma en la unidad dental. */
  /**
   * «Preparar y firmar» desde «Registrar procedimiento» (P11): el consentimiento es previo al acto.
   * Trae el tratamiento a hoy (la misma operación que «Hacer hoy»), y su consentimiento sale de
   * la regla de siempre (`consent-needs`): se prepara y se firma ahí mismo. No frena el registro.
   * Lo indicado que aún espera su respuesta no se trae (solo se trae lo aceptado): su
   * consentimiento se prepara por el tratamiento y se firma antes del acto, que lo acepta al
   * registrarlo (revisión del 16 nov, R2).
   */
  const consentFirst = async (planItemId: string, awaiting: boolean) => {
    try {
      await flush()
      const brought = detail.plannedItems.some((item) => item.id === planItemId)
      if (!brought && awaiting) {
        const prepared = await prepareConsents(patientId, encounterId, undefined, planItemId)
        await refreshConsents()
        const need = prepared.data.needs.find(
          (item) => item.planItemId === planItemId && item.status !== "firmado" && item.status !== "sin_publicar",
        )
        if (need) await signConsentsNow(need)
        return
      }
      if (!brought) await bringTreatmentApi(patientId, encounterId, planItemId)
      const needs = await queryClient.fetchQuery({
        queryKey: ["consent-needs", patientId, encounterId],
        queryFn: () => fetchConsentNeeds(patientId, encounterId),
        staleTime: 0,
      })
      await handleChildChanged()
      const need = needs.data.find(
        (item) => item.planItemId === planItemId && item.status !== "firmado" && item.status !== "sin_publicar",
      )
      if (need) await signConsentsNow(need)
    } catch (err) {
      toast.error(submitErrorMessage(err))
    }
  }
  /**
   * Después de preparar o firmar un consentimiento (o de cerrar su firma sin terminar), la fila del
   * Plan, Documentos y el cierre vuelven a leer lo suyo: si no, decían «Falta preparar» y «Ya no se
   * pide» de uno recién preparado hasta recargar (QA en pantalla del 17 nov, D3).
   */
  const refreshConsents = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["consents", patientId] }),
      queryClient.invalidateQueries({ queryKey: ["consents-to-confirm", patientId] }),
      handleChildChanged(),
    ])
  }
  const signConsentsNow = async (need: ConsentNeed) => {
    try {
      // Ya lo firmó en su enlace: solo falta que quien atiende lo confirme.
      if (need.personSigned && need.documentId) {
        // Un segundo toque recibiría «no espera tu confirmación» aunque el primero sí la dejó.
        if (confirmingRef.current) return
        confirmingRef.current = true
        try {
          await confirmLinkSignedConsent(need.documentId, encounterId)
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: ["consent-needs", patientId, encounterId] }),
            queryClient.invalidateQueries({ queryKey: ["consents", patientId] }),
            queryClient.invalidateQueries({ queryKey: ["consents-to-confirm", patientId] }),
            refreshClosing(),
          ])
          await onChanged()
        } finally {
          confirmingRef.current = false
        }
        return
      }
      if (need.status === "sin_preparar") {
        await flush()
        await prepareConsents(patientId, encounterId, [need.templateKey])
        await refreshConsents()
      }
      const list = await queryClient.fetchQuery({
        queryKey: ["consents", patientId],
        queryFn: () => fetchConsents({ patientId }),
        staleTime: 0,
      })
      // También el preparado en otra atención para el tratamiento que se hace hoy: el pendiente va
      // con el tratamiento, no con la atención (consentimientos, 10 nov: «Firmar ahora» no hacía nada).
      const pending = list.data.filter(
        (doc) =>
          (doc.encounterId === encounterId || doc.id === need.documentId || (need.planItemId != null && doc.planItemId === need.planItemId)) &&
          doc.status === "pendiente" &&
          !doc.personSignedAt,
      )
      // Primero el que se pulsó (QA del 8 nov: «Firmar ahora» de la endodoncia abría la prótesis).
      const pressed = (doc: ConsentDocument) =>
        doc.id === need.documentId ||
        (need.planItemId != null && doc.planItemId === need.planItemId) ||
        doc.titleSnapshot === need.title
      const ordered = [...pending.filter(pressed), ...pending.filter((doc) => !pressed(doc))]
      if (ordered.length > 0) setSigningDocs(ordered)
    } catch (err) {
      // Desde el cierre, el aviso va en el cierre (el diálogo tapa la página).
      if (confirmOpen) setSubmitErrors(closingForm, { form: submitErrorMessage(err) })
      else setSaveError(submitErrorMessage(err))
    }
  }
  /** «Firmado en papel» desde el cierre: la foto de la hoja firmada. */
  const [paperDoc, setPaperDoc] = useState<ConsentDocument | null>(null)
  const openPaper = async (need: ConsentNeed) => {
    if (!need.documentId) return
    const list = await queryClient.fetchQuery({
      queryKey: ["consents", patientId],
      queryFn: () => fetchConsents({ patientId }),
      staleTime: 0,
    })
    const doc = list.data.find((item) => item.id === need.documentId && item.status === "pendiente")
    if (doc) setPaperDoc(doc)
  }
  /** «Firmar de nuevo aquí»: lo firmado en su enlace se firma en la tablet; la firma del enlace queda en la historia. */
  const signAgainHere = async (documentId: string) => {
    try {
      const list = await queryClient.fetchQuery({
        queryKey: ["consents", patientId],
        queryFn: () => fetchConsents({ patientId }),
        staleTime: 0,
      })
      const doc = list.data.find((item) => item.id === documentId && item.status === "pendiente")
      if (doc) setSigningDocs([doc])
    } catch (err) {
      setSaveError(submitErrorMessage(err))
    }
  }
  /** «Firmar» desde la barra del teléfono: firma si se puede; si no, lleva a lo que falta para cerrar. */
  const signFromBar = () => {
    if (canSign) void requestSign()
    else document.getElementById(closingId)?.scrollIntoView({ block: "start" })
  }
  /** Desde el cierre, una sugerencia de Clío que se completa o se corrige: se abre para eso. */
  const openSuggestion = (id: string) => {
    setConfirmOpen(false)
    const item = dictation.suggestions.find((candidate) => candidate.id === id)
    if (item) dictation.openEdit(item)
  }
  const pendingDiagnoses = dictationCount("hallazgos")

  /** El relato de la enfermedad se abre en la página; con algo escrito queda abierto. */
  const [illnessOpen, setIllnessOpen] = useState(false)
  const showIllness = illnessOpen || draftValues.presentIllness.trim() !== ""
  const branches = branchesQuery.data?.data ?? []
  const consultaBody = (
    <div className="flex flex-col gap-3">
      <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_14rem]">
        <draftForm.AppField name="reason">
          {(field) => (
            <field.Control label="Motivo de consulta" id={`${uid}-reason`}>
              {(control) => (
                <Textarea
                  {...control.props}
                  aria-required
                  rows={2}
                  value={field.state.value}
                  disabled={locked}
                  maxLength={MAX_REASON}
                  placeholder="Motivo de la consulta…"
                  onChange={(event) => {
                    field.handleChange(event.target.value)
                    rememberText("reason", event.target.value)
                  }}
                />
              )}
            </field.Control>
          )}
        </draftForm.AppField>
        {/* Tiempo y relato no traban el cierre: en un control no hay enfermedad y exigirlos
            obligaría a inventar (ADR 0003). El tiempo va con el motivo, como se escribe la anamnesis. */}
        <draftForm.AppField name="illnessDuration">
          {(field) => (
            <field.Control label="Tiempo de enfermedad (opcional)" id={`${uid}-illness-duration`}>
              {(control) => (
                <Input
                  {...control.props}
                  value={field.state.value}
                  disabled={locked}
                  maxLength={200}
                  placeholder="Ej.: 3 días"
                  onChange={(event) => {
                    field.handleChange(event.target.value)
                    rememberText("illnessDuration", event.target.value)
                  }}
                />
              )}
            </field.Control>
          )}
        </draftForm.AppField>
      </div>
      {showIllness ? (
        <draftForm.AppField name="presentIllness">
          {(field) => (
            <field.Control label="Relato de la enfermedad (opcional)" id={`${uid}-present-illness`}>
              {(control) => (
                <Textarea
                  {...control.props}
                  rows={3}
                  value={field.state.value}
                  disabled={locked}
                  maxLength={4000}
                  placeholder="Cómo empezó y siguió, qué lo alivia o empeora, qué tomó…"
                  onChange={(event) => {
                    field.handleChange(event.target.value)
                    rememberText("presentIllness", event.target.value)
                  }}
                />
              )}
            </field.Control>
          )}
        </draftForm.AppField>
      ) : (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          className="self-start"
          disabled={locked}
          onClick={() => {
            setIllnessOpen(true)
            requestAnimationFrame(() => document.getElementById(`${uid}-present-illness`)?.focus())
          }}
        >
          + Relato de la enfermedad
        </Button>
      )}
      {/* La sede solo se elige si hay más de una o la atención no tiene ninguna. */}
      {branches.length > 1 || !encounter.branchId || branchError || branchesQuery.isError ? (
        <div className="flex flex-col gap-1.5 sm:max-w-sm">
          <branchForm.AppField name="branchId">
            {(field) => (
              <field.Control label="Sede de la atención" id={`${uid}-branch`}>
                {(control) => (
                  <ChoiceSelect
                    id={control.id}
                    disabled={locked || branchesQuery.isPending}
                    aria-invalid={control.invalid || branchError || branchesQuery.isError ? true : undefined}
                    aria-describedby={
                      [control.describedBy, branchError || branchesQuery.isError ? `${uid}-branch-error` : null]
                        .filter(Boolean)
                        .join(" ") || undefined
                    }
                    value={field.state.value}
                    onChange={(event) => {
                      field.handleChange(event.target.value)
                      void submitForm(branchForm)
                    }}
                  >
                    <option value="">Sin sede asignada</option>
                    {branches.map((branch) => (
                      <option key={branch.id} value={branch.id}>
                        {branch.name}
                      </option>
                    ))}
                  </ChoiceSelect>
                )}
              </field.Control>
            )}
          </branchForm.AppField>
          {branchError || branchesQuery.isError ? (
            <FieldError id={`${uid}-branch-error`}>
              {branchError ?? "No se pudieron cargar las sedes."}
            </FieldError>
          ) : null}
        </div>
      ) : null}
      {/* Las piezas de la atención no se eligen aquí: salen del odontograma y de lo registrado, y la
          pieza equivocada se corrige anulando su hallazgo (estándar E2: un dato, un lugar). */}
    </div>
  )

  const examenBody = (
    <div className="grid gap-3 sm:grid-cols-2">
      {/* Sin signos vitales en el producto (vistIA), sin su apartado. */}
      {exam.vitals.length > 0 ? (
      <fieldset className="m-0 flex flex-col gap-2 border-0 p-0 sm:col-span-2">
        <legend className="mb-1 text-sm font-medium">Signos vitales</legend>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {VITAL_SIGNS.filter((sign) => exam.vitals.includes(sign.key)).map((sign) => (
            <draftForm.AppField key={sign.key} name={`vitals.${sign.key}`}>
              {(field) => (
                <field.Control
                  label={
                    <span className="text-xs">
                      {sign.label} ({sign.suffix})
                    </span>
                  }
                  id={`${uid}-vital-${sign.key}`}
                  description={vitalWarnings[sign.key]}
                >
                  {(control) => (
                    <Input
                      {...control.props}
                      inputMode="decimal"
                      value={field.state.value ?? ""}
                      disabled={locked}
                      onChange={(event) => {
                        const value = event.target.value.replace(",", ".")
                        field.handleChange(value)
                        rememberVital(sign.key, value)
                      }}
                    />
                  )}
                </field.Control>
              )}
            </draftForm.AppField>
          ))}
        </div>
        {/* La presión que pide pensar antes de lo electivo, bajo sus campos: avisa y no frena (QA del 16 nov). */}
        <VitalsPressureAlert vitals={parsedVitals} ageYears={patientAge} />
        {/* El peso y la presión que propone Clío, junto a sus campos y no al pie del examen (revisión final del 25 nov). */}
        {(dictationOf("examen")?.kinds ?? []).includes("signos") ? (
          <DictationBlockSuggestions session={dictation} kind="signos" patientName={patient.patient.displayName} />
        ) : null}
        {weightReturn ? (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="self-start"
            onClick={() => {
              setWeightReturn(false)
              const line = document.getElementById(`${uid}-anestesia`)
              line?.scrollIntoView({ block: "center", behavior: "smooth" })
              line?.focus({ preventScroll: true })
            }}
          >
            Volver a la anestesia
          </Button>
        ) : null}
        <p className="text-xs text-muted-foreground">
          La presión va con sus dos cifras, sistólica y diastólica: si falta una, se guarda la que anotaste
          y lo avisa.
        </p>
        <exam.VitalsNote patientId={patientId} encounterId={encounterId} vitals={parsedVitals} />
      </fieldset>
      ) : null}
      <exam.Fields
        idPrefix={uid}
        draft={examination}
        onChange={editExamination}
        disabled={locked}
        errors={examErrors}
      />
    </div>
  )

  const evolucionBody = (
    <div className="flex flex-col gap-4">
      <div className="flex flex-col gap-3">
        {/* Primero la evolución, que es lo que pide el cierre; después lo que se le indica y, al final, el pronóstico. */}
        <draftForm.AppField name="evolution">
          {(field) => (
            <field.Control label="Evolución" id={`${uid}-evolution`}>
              {(control) => (
                <Textarea
                  {...control.props}
                  aria-required
                  rows={3}
                  value={field.state.value}
                  disabled={locked}
                  maxLength={MAX_EVOLUTION}
                  // Lo que se espera, como ejemplo dentro del campo: se ve mientras está vacío (estándar E2).
                  placeholder="Lo que se hizo hoy y cómo respondió; en una primera consulta, el plan y lo que se le explicó…"
                  onChange={(event) => {
                    field.handleChange(event.target.value)
                    rememberText("evolution", event.target.value)
                  }}
                />
              )}
            </field.Control>
          )}
        </draftForm.AppField>
        <draftForm.AppField name="indications">
          {(field) => (
            <field.Control label="Indicaciones" id={`${uid}-indications`}>
              {(control) => (
                <Textarea
                  {...control.props}
                  rows={2}
                  value={field.state.value}
                  disabled={locked}
                  maxLength={MAX_INDICATIONS}
                  placeholder="Indicaciones para el paciente…"
                  onChange={(event) => {
                    field.handleChange(event.target.value)
                    rememberText("indications", event.target.value)
                  }}
                />
              )}
            </field.Control>
          )}
        </draftForm.AppField>
      </div>
    </div>
  )

  const prognosisBody = (
    <draftForm.AppField name="prognosis">
      {(field) => (
        <field.Control label="Pronóstico" id={`${uid}-prognosis`}>
          {(control) => (
            <Textarea
              {...control.props}
              rows={2}
              value={field.state.value}
              disabled={locked}
              maxLength={2000}
              onChange={(event) => {
                field.handleChange(event.target.value)
                rememberText("prognosis", event.target.value)
              }}
            />
          )}
        </field.Control>
      )}
    </draftForm.AppField>
  )

  // Indicar empieza con la pieza abierta (o marcada) en el arco, su hallazgo y su diagnóstico de
  // hoy; sin pieza elegida, con la del último diagnóstico de hoy (P09: «Indicar» tomaba la 46 de
  // antes con la 36 abierta). latidIA y vistIA no tienen sitio: sin valores de partida.
  // La pieza cuyo hallazgo de hoy se anuló (era la equivocada) no se trae, aunque siga marcada en
  // el arco: indicar ahí era fácil y era justo el error que se acababa de corregir (QA del 16 nov,
  // Q15). Si le queda un diagnóstico o algo indicado hoy, sigue siendo de la atención y sí.
  const markedTooth = product.site?.teeth.length === 1 ? (product.site.teeth[0] ?? null) : null
  const openTooth =
    markedTooth != null &&
    toothCorrectedAway(detail.odontogramEntries ?? [], markedTooth) &&
    !activeDiagnosisRows.some((dx) => dx.toothNumber === markedTooth) &&
    !liveIndicated.some((item) => item.toothNumber === markedTooth)
      ? null
      : markedTooth
  const lastDiagnosis = [...activeDiagnosisRows]
    .reverse()
    .find((dx) => (openTooth != null ? dx.toothNumber === openTooth : dx.toothNumber != null))
  const startTooth = openTooth ?? lastDiagnosis?.toothNumber ?? null
  // El hallazgo de esa pieza como uno solo (sus caras juntas): se vincula por su primera fila, como el panel de la pieza.
  const lastFinding =
    openTooth != null
      ? product.site?.findingId
      : startTooth != null
        ? groupFindings((detail.odontogramEntries ?? []).filter((entry) => !entry.voidedAt))
            .reverse()
            .find((group) => group.first.toothNumber === startTooth)?.first.id
        : undefined
  // Su diagnóstico ya lleva su tratamiento hoy (la pulpitis, su endodoncia): lo que se indique
  // después en esa pieza (la corona) no lo hereda; lo elige quien indica (QA del 9 nov).
  const diagnosisUsed =
    !!lastDiagnosis &&
    liveIndicated.some(
      (item) => item.toothNumber === lastDiagnosis.toothNumber && item.diagnosisCode === lastDiagnosis.diagnosisCode,
    )
  const indicationDefaults =
    startTooth != null
      ? {
          scope: "tooth",
          teeth: [startTooth],
          odontogramEntryId: lastFinding ?? "",
          diagnosisCode: lastDiagnosis && !diagnosisUsed ? lastDiagnosis.diagnosisCode : "",
        }
      : undefined
  const removableIds = new Set(
    detail.indicatedItems.filter((item) => item.removable).map((item) => item.id),
  )

  /** Las sugerencias del dictado de una parte, debajo de lo suyo. */
  const suggestionsOf = (key: SectionKey, except: readonly DictationKind[] = []) =>
    (dictationOf(key)?.kinds ?? []).filter((kind) => !except.includes(kind)).map((kind) => (
      <DictationBlockSuggestions
        key={kind}
        session={dictation}
        kind={kind}
        patientName={patient.patient.displayName}
      />
    ))
  /** «Es una urgencia»: deja el motivo listo para escribir, con el cursor al final. */
  const markUrgency = () => {
    if (reason.trim() === "") editText("reason", "Urgencia: ")
    requestAnimationFrame(() => {
      const field = document.getElementById(`${uid}-reason`) as HTMLTextAreaElement | null
      field?.focus()
      field?.setSelectionRange(field.value.length, field.value.length)
    })
  }
  const sectionClass = "flex scroll-mt-4 flex-col gap-3 rounded-sm bg-card p-6 max-sm:px-4"
  /** Una parte de la atención con su título; el contenido se edita en su sitio. */
  const block = (
    key: string,
    title: string,
    children: React.ReactNode,
    aside?: React.ReactNode,
  ) => (
    <section
      key={key}
      id={`${uid}-${key}`}
      aria-labelledby={`${uid}-${key}-titulo`}
      className={sectionClass}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id={`${uid}-${key}-titulo`} className="font-heading text-base font-medium">
          {title}
        </h2>
        {aside}
      </div>
      {children}
    </section>
  )
  // latidIA no tiene «dónde»: su examen físico y signos vitales son de todos los días y van siempre a la vista.
  const examAlways = !productUi().site
  const examHasData =
    examination !== null || Object.values(vitals).some((value) => value.trim() !== "")
  // Abierto una vez, sigue abierto: borrar el peso para corregirlo no esconde el bloque (revisión final del 25 nov).
  if (examHasData) examSeen.current = true
  const showExam =
    examAlways || examHasData || examSeen.current || extras.has("examen") || dictationCount("examen") > 0 || dictationRemoved("examen")
  const showPrognosis = draftValues.prognosis.trim() !== "" || extras.has("pronostico")
  // Los bloques del producto: el odontograma, siempre; lo demás (el periodontograma), en «También» hasta que tenga algo.
  const everyday = product.blocks.filter((item) => item.key === "odontograma")
  const optional = product.blocks.filter((item) => item.key !== "odontograma")
  const shownOptional = optional.filter(
    (item) =>
      !item.empty || extras.has(item.key) || dictationCount(item.key) > 0 || dictationRemoved(item.key),
  )
  const also = [
    ...(showExam ? [] : [{ key: "examen", title: exam.title }]),
    ...(showPrognosis ? [] : [{ key: "pronostico", title: "Pronóstico" }]),
    ...optional
      .filter((item) => !shownOptional.includes(item))
      .map((item) => ({ key: item.key, title: item.title })),
  ]

  // Sin colegiatura: se escribe aquí (queda en su perfil) o se escribe por qué firma sin ella (17 nov).
  // Las dos salidas en una sola tarjeta (QA del 17 nov, UX U1): escribirla, «o» firmar sin ella.
  const registrationFields = needsRegistration ? (
    <SignatureRegistrationFields
      form={closingForm}
      fields={REGISTRATION_FIELDS}
      signAs={profileQuery.data?.data.signatureName ?? profileQuery.data?.data.accountName ?? null}
      askTitle={!profileQuery.data?.data.professionalTitle}
      disabled={finalizing}
      numberRef={registrationNumberRef}
      title="No tienes tu colegiatura en el perfil"
      reason="Escríbela y queda en tu perfil, o firma sin ella escribiendo por qué."
      orElse={
        <closingForm.AppField name="registrationSkipReason">
          {(field) => (
            <field.TextareaField
              label="Si firmas sin colegiatura, escribe por qué"
              rows={2}
              maxLength={2000}
              disabled={finalizing}
            />
          )}
        </closingForm.AppField>
      }
    />
  ) : null
  const signatureHint = profileQuery.isSuccess ? (
    <ClosingSignatureHint
      saved={Boolean(profileQuery.data.data.signatureStrokes)}
      onEdit={() => {
        setConfirmOpen(false)
        setProfileForSignature(true)
        setProfileOpen(true)
      }}
    />
  ) : null
  // Sin peso en esta atención, el anotado hoy en otra (la misma regla que guarda la firma).
  const clinicDayOf = (iso: string) =>
    new Intl.DateTimeFormat("en-CA", { timeZone: activeOrgTimeZone() }).format(new Date(iso))
  const anesthesiaWeight = anesthesiaWeightKg(
    parsedVitals?.peso,
    (encountersQuery.data?.data ?? [])
      .filter(
        (row) =>
          row.id !== encounterId &&
          row.startedAt &&
          encounter.startedAt &&
          clinicDayOf(row.startedAt) === clinicDayOf(encounter.startedAt),
      )
      .map((row) => ({ status: row.status, weightKg: row.vitals?.peso, startedAt: row.startedAt! })),
  )
  const anesthesiaVitals: Vitals | null =
    anesthesiaWeight.fromOther && anesthesiaWeight.kg !== null ? { ...(parsedVitals ?? {}), peso: anesthesiaWeight.kg } : parsedVitals
  /** La línea de anestesia de hoy: arriba del plan antes de anestesiar, y al firmar. */
  const anesthesiaLine = (atSign: boolean) => (
    <EncounterAnesthesiaLine
      patientId={patientId}
      encounterId={encounterId}
      uses={anesthesiaUses}
      asksAsa={closingQuery.data?.data.health?.asksAsa ?? false}
      gaps={healthGaps}
      risks={closingQuery.data?.data.health?.risks ?? []}
      health={stripHealth.data?.data ?? null}
      vitals={anesthesiaVitals}
      weightFromOther={anesthesiaWeight.fromOther}
      onAddWeight={() => {
        setConfirmOpen(false)
        setContextOpen(false)
        setWeightReturn(true)
        openExtra("examen")
        requestAnimationFrame(() => {
          goTo(`${uid}-examen`)
          document.getElementById(`${uid}-vital-peso`)?.focus({ preventScroll: true })
        })
      }}
      ageYears={patientAge}
      anesthetic={anesthetic}
      onAnestheticChange={setAnesthetic}
      canWrite={canWrite}
      disabled={locked}
      atSign={atSign}
      onComplete={
        openWide
          ? () => {
              setConfirmOpen(false)
              openWide({ id: "antecedentes", review: true })
            }
          : undefined
      }
    />
  )
  const age = ageFrom(patient.patient.birthDate)
  // Al pasar la cabecera, la línea fija del paciente (P12): el nombre y sus alertas siguen a la vista.
  const headerEnd = useRef<HTMLSpanElement>(null)
  const pastHeader = usePastHeader(headerEnd)
  useReservedTop()
  // El pie fijo de abajo: el panel de la pieza termina encima de él, con su botón a la vista.
  const closingBar = useRef<HTMLDivElement>(null)
  useReservedBottom(closingBar, canWrite && attending)
  // «Guardado 10:21» / «Guardando…» / «Sin conexión»: siempre a la vista.
  const saveChip =
    saveState === "offline"
      ? { text: "Sin conexión", tone: "border-warning/40 bg-warning-soft text-warning" }
      : saveState === "saving" || saveState === "pending"
        ? { text: "Guardando…", tone: "" }
        : saveState === "error"
          ? { text: "No se guardó", tone: "border-destructive/40 text-destructive" }
          : { text: `Guardado ${formatClock(savedAt)}`, tone: "border-success/40 bg-success-soft text-success" }
  // Pie fijo: lo que falta y «Finalizar y firmar», también en la tablet y el teléfono. Mientras
  // se guarda o se comprueba, dice por qué aún no se firma: la lista de faltantes podría estar vieja.
  const footerWait =
    signBlockedReason ?? (closingQuery.isSuccess && closingQuery.isFetching ? "Comprobando lo que falta…" : null)
  // El pie es el único lugar de lo que falta para firmar (P10), y «Faltan» es solo lo que frena:
  // motivo, diagnóstico y evolución. Las firmas que esperan no frenan (al cerrar se escribe por
  // qué se sigue sin ellas): van aparte, como aviso (17 nov, ADR 0200). La colegiatura tampoco es
  // una falta: el cierre la pide o pide escribir por qué se firma sin ella. Cada cosa lleva a su lugar.
  const footerMissing: Array<{ key: string; words: string; go: () => void }> =
    !dictation.busy && !footerWait && closingQuery.isSuccess
      ? [
          ...CLOSING_ORDER.filter((requirement) => missing.includes(requirement)).map((requirement) => ({
            key: requirement,
            // El diagnóstico que Clío o el odontograma sugirieron y nadie confirmó se dice así.
            words:
              requirement === "diagnosis" && pendingDiagnoses > 0
                ? pendingDiagnoses === 1
                  ? "diagnóstico sugerido sin confirmar"
                  : `${pendingDiagnoses} diagnósticos sugeridos sin confirmar`
                : CLOSING_SHORT[requirement],
            go: () => requireBlock(requirement),
          })),
        ]
      : []
  // Lo que espera una firma y no frena: un aviso con su acción, aparte de «Faltan».
  const footerNotices: Array<{ key: string; words: string; go: () => void }> =
    !dictation.busy && !footerWait && closingQuery.isSuccess
      ? [
          ...(awaitingSignature.length > 0
            ? [
                {
                  key: "firma",
                  words:
                    awaitingSignature.length === 1
                      ? `la firma de ${signer}`
                      : `${awaitingSignature.length} firmas de ${signer}`,
                  go: () => void signConsentsNow(awaitingSignature[0]!),
                },
              ]
            : []),
          ...(awaitingConfirmation.length > 0
            ? [
                {
                  key: "enlace",
                  words: "confirmar lo que firmó en su enlace",
                  go: () => void signConsentsNow(awaitingConfirmation[0]!),
                },
              ]
            : []),
        ]
      : []
  const footerText = dictation.busy
    ? `Al firmar, ${CLINICAL_NAME} termina de ordenar lo que se dijo`
    : footerWait
      ? footerWait
      : !closingQuery.isSuccess
        ? "Comprobando lo que falta…"
        : "Listo para firmar"

  return (
    <ClioFormProposalsContext.Provider value={clioForms}>
    <div
      className={cn(
        "flex flex-col gap-4 pb-20",
        dictationMobileBarVisible(dictation) && "max-sm:pb-20",
      )}
    >
      <PatientClinicalStrip
        detail={patient}
        health={stripHealth.data?.data ?? null}
        sex={patient.patient.sex}
        onAntecedentes={() => setContextOpen(true)}
        // En la atención se dice también lo que nadie le preguntó de anticoagulantes y huesos.
        medicineClasses={ASKS_MEDICINE_CLASSES[productUi().product]}
        child={isChildAge(ageInYears(patient.patient.birthDate, clinicToday()))}
      />
      {/* Encabezado estándar: el disparador en el teléfono, el nombre, las utilidades y ⋯. Lo demás va en la fila de contexto. */}
      <PageHeader
        title={patient.patient.displayName}
        subtitle={
          <>
            <EncounterBreadcrumb patientId={patientId} patientName={patient.patient.displayName} />
            <span>
              {[
                ageWords(patient.patient.birthDate) || null,
                hcLabel(patient.patient.patientNumber),
                // La hora de la cita no viaja en la atención: se dice que viene de ella y cuándo empezó.
                encounter.appointmentId ? "desde su cita" : null,
                encounter.startedAt ? openSinceWords(encounter.startedAt) : null,
                memberName(encounter.professionalUserId),
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
            <span
              role="status"
              aria-live="polite"
              className={cn("rounded-full border px-3 py-1 text-xs font-medium", saveChip.tone)}
            >
              {saveChip.text}
            </span>
            <Button type="button" size="sm" variant="outline" onClick={() => setContextOpen(true)}>
              Antecedentes y última atención
            </Button>
            {attending ? (
              <DictationHeaderButton
                session={dictation}
                onStart={startDictation}
                onType={() => setDictationTyping(true)}
                onShowSaid={showTranscript}
              />
            ) : null}
            {/* Dónde termina la cabecera: al pasar por arriba, aparece la línea fija del paciente. */}
            <span ref={headerEnd} aria-hidden className="h-px w-px shrink-0" />
          </>
        }
      />
      {pastHeader ? (
        <EncounterPatientLine
          detail={patient}
          health={stripHealth.data?.data ?? null}
          displayName={patient.patient.displayName}
          shortName={shortPatientName(patient.patient)}
          age={age !== "" && Number(age) >= 2 ? `${age} a` : ageWords(patient.patient.birthDate)}
          save={saveChip}
          canDictate={attending && dictation.enabled && dictation.canListen && dictationIdle(dictation)}
          onDictate={() => {
            startDictation()
            dictation.start()
          }}
          dictating={attending && dictation.enabled && dictation.dictating}
          onFinishDictation={finishDictation}
          onAntecedentes={() => setContextOpen(true)}
        />
      ) : null}
      {saveState === "offline" ? (
        <p role="status" className="text-sm text-muted-foreground">
          Sin conexión: lo escrito se queda en la pantalla y se guarda al volver. Mientras tanto no se puede firmar.
        </p>
      ) : null}

      {/* Quien cubre a otro lo lee en la atención: «Atiendes la cita de la Dra. Ana Torres». */}
      <AttendingForNotice
        appointmentId={encounter.appointmentId ?? null}
        encounterProfessionalUserId={encounter.professionalUserId}
      />

      <DeclaredQuestionnaireNotice patientId={patientId} patient={patient} encounterId={encounterId} disabled={locked} />

      {/* Lo que firmó en su enlace se confirma aquí, delante de la persona: arriba al abrir, sin frenar nada. */}
      <LinkSignedNotice
        patientId={patientId}
        encounterId={encounterId}
        disabled={locked}
        onSignAgain={(documentId) => void signAgainHere(documentId)}
        onChanged={async () => {
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: ["consent-needs", patientId, encounterId] }),
            refreshClosing(),
          ])
          await onChanged()
        }}
      />

      {/* La barra de Clío, encima de lo que crece mientras se habla (lo de su salud): el cuadro para
          escribir no se corre con cada pausa (QA del 22 nov, UX-7). */}
      <DictationPanel
        session={dictation}
        onStart={startDictation}
        onFinish={finishDictation}
        onShowTranscript={showTranscript}
        typing={dictationTyping}
        onTypingChange={setDictationTyping}
      />

      {/* Lo que dijo de su salud, también lo que oyó Clío y la alergia dictada (o «niega alergias»), en la
          fila de su tema del aviso: no en una caja aparte (issue 109; mesa del 20 nov 2026). */}
      {attending ? <EncounterHealthReview patientId={patientId} patient={patient} disabled={locked} dictation={dictation} anchorId={`${uid}-salud`} /> : null}

      {canWrite && !attending ? (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border bg-card p-4"
        >
          <p className="text-sm">
            Esta atención la lleva {memberName(encounter.professionalUserId)}. Puedes leerla; para
            continuarla y firmarla, toma el relevo (queda registrado).
          </p>
          <Button type="button" disabled={takingOver} onClick={() => void handleTakeOver()}>
            {takingOver ? "Tomando el relevo…" : "Tomar el relevo"}
          </Button>
        </div>
      ) : null}

      {/* Quien la lee sin llevarla ve lo que se dijo, sin cambiar nada. */}
      {!attending ? <EncounterSaidLink patientId={patientId} encounterId={encounterId} /> : null}

      {childCount > 0 && (
        <p role="status" className="text-sm text-muted-foreground">
          Registrando dato vinculado…
        </p>
      )}
      {saveError && (
        <div role="alert" className="flex flex-wrap items-center gap-2 text-sm text-destructive">
          <span>{saveError}</span>
          {saveState === "error" ? (
            <Button type="button" size="sm" variant="outline" onClick={() => void drain().catch(() => {})}>
              Reintentar
            </Button>
          ) : null}
        </div>
      )}
      {!canWrite && (
        <p className="text-sm text-muted-foreground">
          Solo lectura: no tienes permiso para editar este borrador.
        </p>
      )}

      <MasterDetail
        panelSize="xl"
        // El pie fijo no tapa el último bloque: abajo queda reservado su alto.
        className={canWrite && attending ? "pb-28 sm:pb-20" : undefined}
        panel={
          mode === "panel"
            ? ((journeyItemId ? <DetailPanel {...journeySurface} /> : null) ??
              (contextOpen ? <DetailPanel {...contextSurface} /> : null) ??
              (transcriptOpen && dictation.enabled ? <DetailPanel {...transcriptSurface} /> : null))
            : null
        }
      >
        <div className="flex flex-col gap-4">
          {/* Las fichas que aparecen solas, arriba de Consulta (dibujo 18). Ninguna se exige. */}
          {detail.encounter.status === "borrador" ? (
            <FormOffersBox
              patientId={patientId}
              encounterId={encounterId}
              professionalUserId={detail.encounter.professionalUserId}
              sex={patient.patient.sex ?? null}
              canStart={canWrite && attending && !locked}
              beforeWrite={flush}
              onChanged={handleChildChanged}
            />
          ) : null}

          {block(
            "consulta",
            "Consulta",
            <>
              {/* Lo que propone Clío va arriba, donde se busca, y no debajo de los campos vacíos (QA del 22
                  nov, UX-2): a 390 px queda a la vista al llegar al bloque. */}
              {suggestionsOf("consulta")}
              {/* Por qué viene, en el motivo (la atención agrupada, 17 nov): su cita, lo que contó y la
                  cita que ya tiene. «Usar» llena el motivo solo si está vacío. */}
              {canWrite && attending ? (
                <div id={`${uid}-visita`} className="scroll-mt-4 pb-2">
                  <EncounterVisitStrip
                    past={pastVisit}
                    patientId={patientId}
                    encounterId={encounterId}
                    visit={detail.visit}
                    offeredReason={offeredReason}
                    bookedReason={detail.bookedReason}
                    onUseReason={takeOfferedReason}
                    reasonEmpty={reason.trim() === ""}
                    // Lo que contó antes de venir (entrega 8): sus palabras como motivo, sin teclear y sin pisar nada.
                    visitAnswer={detail.visitAnswer ?? null}
                    patientFirstName={patient.patient.givenNames?.trim().split(/\s+/)[0] ?? null}
                    currentReason={reason}
                    onUseVisitReason={(told) => {
                      if (!locked && reason.trim() === "") editText("reason", told)
                    }}
                    disabled={locked}
                    beforeWrite={flush}
                    onChanged={handleChildChanged}
                    onPendingChange={handlePendingChange}
                  />
                </div>
              ) : null}
              {consultaBody}
            </>,
            // «Es una urgencia» va en el título de Consulta, con o sin su cita (P10).
            canWrite && attending && reason.trim() === "" ? (
              <Button type="button" size="sm" variant="ghost" disabled={locked} onClick={markUrgency}>
                Es una urgencia
              </Button>
            ) : undefined,
          )}

          {showExam
            ? block(
                "examen",
                exam.title,
                <>
                  {examenBody}
                  {suggestionsOf("examen", ["signos"])}
                </>,
              )
            : null}

          {everyday.map((item) =>
            block(
              item.key,
              item.title,
              <>
                {item.content}
                {suggestionsOf(item.key)}
              </>,
            ),
          )}

          <div id={`${uid}-diagnostico`} className="flex scroll-mt-4 flex-col gap-3">
            <EncounterDiagnoses
              patientId={patientId}
              detail={detail}
              disabled={locked}
              beforeWrite={flush}
              onChanged={handleChildChanged}
              onPendingChange={handlePendingChange}
              openSignal={diagnosisAsk}
              prefill={diagnosisPrefill}
              onPrefillUsed={() => setDiagnosisPrefill(null)}
            />
            {suggestionsOf("hallazgos")}
          </div>

          {block(
            "plan",
            productUi().site ? "Plan de tratamiento" : "Plan",
            <>
              {/* Antes de anestesiar: en cuanto algo de hoy usa anestesia local (QA del 16 nov), arriba
                  del plan y antes de «Registrar». */}
              {/* «Volver a la anestesia» trae aquí, con el foco, después de anotar el peso. */}
              <div id={`${uid}-anestesia`} tabIndex={-1} className="outline-none empty:hidden">
                {anesthesiaLine(false)}
              </div>
              <EncounterPlanPanel
                patientId={patientId}
                encounterId={encounterId}
                indicatedItems={detail.indicatedItems}
                attentionItems={attentionItems}
                disabled={locked}
                patientName={patient.patient.displayName}
                beforeWrite={flush}
                onChanged={handleChildChanged}
                onPendingChange={handlePendingChange}
                removableIds={removableIds}
                broughtIds={new Set(detail.plannedItems.map((item) => item.id))}
                indicationDefaults={indicationDefaults}
                showControls={followUps.length > 0}
                visit={detail.visit}
                procedures={detail.procedures}
                past={pastVisit}
                onRegister={(itemId) => setSessionPrefill(itemId)}
                onVoid={(procedureId) => setVoidRequest(procedureId)}
                onConsentFirst={(planItemId, awaiting) => void consentFirst(planItemId, awaiting)}
                onOpenJourney={(itemId) => setJourneyItemId(itemId)}
                onOpenEncounter={(id, title) => setReadEncounter({ id, title })}
              />
              <EncounterProcedures
                patientId={patientId}
                detail={detail}
                disabled={locked}
                beforeWrite={flush}
                onChanged={handleChildChanged}
                onPendingChange={handlePendingChange}
                prefillPlanItemId={sessionPrefill}
                onPrefillUsed={() => setSessionPrefill(null)}
                voidRequestId={voidRequest}
                onVoidRequestUsed={() => setVoidRequest(null)}
                past={pastVisit}
                onConsentFirst={(planItemId, awaiting) => void consentFirst(planItemId, awaiting)}
              />
              {suggestionsOf("procedimientos")}
              {suggestionsOf("plan")}
            </>,
          )}

          {block(
            "documentos",
            "Documentos",
            <>
              <EncounterDocumentsBlock
                patientId={patientId}
                encounterId={encounterId}
                patient={patient}
                detail={detail}
                encounters={encountersQuery.data?.data ?? []}
                attentionItems={attentionItems}
                disabled={locked}
                beforeWrite={flush}
                onChanged={handleChildChanged}
                onPendingChange={handlePendingChange}
                openMenu={false}
              />
              {suggestionsOf("documentos")}
            </>,
          )}

          {block("evolucion", "Evolución e indicaciones", evolucionBody)}

          {showPrognosis ? block("pronostico", "Pronóstico", prognosisBody) : null}

          {shownOptional.map((item) =>
            block(
              item.key,
              item.title,
              <>
                {item.content}
                {suggestionsOf(item.key)}
              </>,
            ),
          )}

          {also.length > 0 && canWrite && attending ? (
            <section
              aria-label="También"
              className="flex flex-wrap items-center gap-2 px-1 text-sm"
            >
              <span className="text-muted-foreground">También:</span>
              {also.map((item) => (
                <Button
                  key={item.key}
                  type="button"
                  size="sm"
                  variant="ghost"
                  aria-label={`Agregar ${item.title}`}
                  onClick={() => {
                    openExtra(item.key)
                    requestAnimationFrame(() => goTo(`${uid}-${item.key}`))
                  }}
                >
                  + {item.title}
                </Button>
              ))}
            </section>
          ) : null}

          <section
            id={closingId}
            aria-label="Cierre de la atención"
            className="flex scroll-mt-4 flex-col gap-4 rounded-sm bg-card p-6"
          >
            {/* Lo que falta para firmar se dice en un solo lugar, el pie fijo, que lleva a cada cosa;
                lo registrado lo cuenta el diálogo de firmar (P10). Aquí queda lo que no es eso: lo
                que se cargará, para quien ve la caja, y anular o descartar. */}
            <h2 className="font-heading text-base font-medium">Cierre de la atención</h2>
            {closingQuery.isError ? (
              <p role="alert" className="text-sm text-destructive">
                No se pudo comprobar lo que falta para cerrar.
              </p>
            ) : null}
            {canReadFinance ? (
              <p className={accountQuery.isSuccess ? "text-sm font-medium" : "text-sm text-muted-foreground"}>
                {accountQuery.isSuccess
                  ? chargeableText
                    ? `Cargos nuevos al cerrar: ${chargeableText}. El cierre vuelve a comprobar lo ya cobrado.`
                    : // Con algo marcado «Hoy» sin registrar, no se da una razón que no es (mesa del 17 nov),
                      // ni se promete un cargo de lo que ya tiene el suyo (QA en pantalla del 17 nov).
                      noNewChargesWords({
                        plannedIds: detail.plannedItems.map((item) => item.id),
                        registeredIds: sessionItemIds,
                        chargedIds: new Set(accountQuery.data?.data.conCargo ?? []),
                        dayWord: pastVisit ? "Ese día" : "Hoy",
                        registeredCount: detail.procedures.filter((proc) => !proc.voidedAt).length,
                        consultation: closingQuery.data?.data.consultation
                          ? `${closingQuery.data.data.consultation.proposed.name} · ${formatMoney(
                              closingQuery.data.data.consultation.proposed.priceCents,
                              closingQuery.data.data.consultation.proposed.currency,
                              activeOrgLocale() ?? "es-PE",
                            )}`
                          : null,
                      })
                  : accountQuery.isError
                    ? "No se pudo consultar la cuenta para estimar los cargos."
                    : "Consultando cargos existentes…"}
              </p>
            ) : null}
            <div className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
              {/* Sin nada registrado se descarta de un toque, sin motivo ni rastro en la Historia (10 nov).
                  Solo vacía de verdad: lo guardado (el servidor) y lo de la página, también lo que aún no
                  se guarda, como un motivo recién escrito; con algo indicado, solo «Anular» (QA del 16 nov, B3d). */}
              {openRef.data?.data?.id === encounterId && openRef.data.data.empty && emptyHere ? (
                <Button
                  type="button"
                  variant="ghost"
                  className="text-destructive"
                  disabled={locked || discard.isPending}
                  onClick={() =>
                    discard.mutate(encounterId, {
                      onSuccess: () => {
                        clearTimer()
                        void navigate({ to: "/patients/$patientId", params: { patientId } })
                      },
                    })
                  }
                >
                  {discard.isPending ? "Descartando…" : "Descartar esta atención"}
                </Button>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  className="text-destructive"
                  disabled={locked}
                  onClick={() => setVoidOpen(true)}
                >
                  Anular esta atención…
                </Button>
              )}
            </div>
            {dictation.busy ? (
              <p className="text-xs text-muted-foreground">
                Al finalizar, {CLINICAL_NAME} termina de ordenar lo que se dijo y te muestra lo que propone antes de firmar.
              </p>
            ) : dictationPending > 0 ? (
              <p className="text-xs text-muted-foreground">
                Si quedan sugerencias sin revisar, te lo pregunta antes de firmar.
              </p>
            ) : null}
          </section>
        </div>
      </MasterDetail>

      {/* Pie fijo: lo que falta y «Finalizar y firmar», en escritorio, tablet y teléfono.
          El botón no se mueve cuando cambia el texto (de «Falta 1…» a «Listo para firmar»): el texto
          ocupa lo que queda y se parte en líneas, sin empujar el botón a otra fila; si el texto crece,
          el botón queda abajo, pegado al borde del pie. */}
      {canWrite && attending ? (
        <div
          ref={closingBar}
          className={cn(
            "sticky bottom-0 z-10 -mx-4 flex items-center gap-3 border-t bg-background/95 px-4 py-3 backdrop-blur sm:mx-0 sm:rounded-xl sm:border",
            // En el teléfono, mientras se dicta, el pie es la barra del dictado (que también firma).
            dictationMobileBarVisible(dictation) && "max-sm:hidden",
          )}
        >
          <span id={`${uid}-footer`} className="min-w-0 flex-1 text-sm text-muted-foreground">
            {footerMissing.length > 0 ? (
              // Cada cosa que falta lleva a su lugar: el campo, el perfil o la firma en la tablet.
              <>
                {footerMissing.length === 1 ? "Falta 1" : `Faltan ${footerMissing.length}`}:{" "}
                {footerMissing.map((item, index) => (
                  <span key={item.key}>
                    {index === 0 ? "" : index === footerMissing.length - 1 ? " y " : ", "}
                    <Button
                      type="button"
                      variant="link"
                      className="h-auto p-0 align-baseline text-sm"
                      disabled={!attending || locked}
                      onClick={item.go}
                    >
                      {item.words}
                    </Button>
                  </span>
                ))}
              </>
            ) : (
              footerText
            )}
            {footerNotices.length > 0 ? (
              // «Aviso, no frena: la firma de Rosa. Si firmas sin ella, escribes por qué.»
              <span className="block text-xs">
                Aviso, no frena:{" "}
                {footerNotices.map((item, index) => (
                  <span key={item.key}>
                    {index === 0 ? "" : " y "}
                    <Button
                      type="button"
                      variant="link"
                      className="h-auto p-0 align-baseline text-xs"
                      disabled={!attending || locked}
                      onClick={item.go}
                    >
                      {item.words}
                    </Button>
                  </span>
                ))}
                . Si firmas sin {footerNotices.length === 1 ? "ella" : "ellas"}, escribes por qué.
              </span>
            ) : null}
          </span>
          <Button
            type="button"
            className="shrink-0 self-end"
            disabled={!canRequestSign}
            aria-describedby={`${uid}-footer`}
            onClick={requestSign}
          >
            Finalizar y firmar
          </Button>
        </div>
      ) : null}

      {mode === "drawer" ? <DetailDrawer open={contextOpen} {...contextSurface} /> : null}
      {mode === "drawer" ? <DetailDrawer open={journeyItemId !== null} {...journeySurface} /> : null}
      {readEncounter ? (
        <EncounterReadDrawer
          patientId={patientId}
          encounterId={readEncounter.id}
          title={readEncounter.title}
          onClose={() => setReadEncounter(null)}
        />
      ) : null}

      {mode === "drawer" && dictation.enabled ? (
        <DetailDrawer open={transcriptOpen} {...transcriptSurface} />
      ) : null}
      <DictationEditDrawer session={dictation} />
      <DictationMobileBar
        session={dictation}
        onShowTranscript={showTranscript}
        onFinish={finishDictation}
        onSign={signFromBar}
      />

      {/* «Completar ahora» del cierre: el formulario se abre al lado y la atención sigue como estaba. */}
      {finalizedBilling ? null : (
        <FormDetail
          patientId={patientId}
          encounterId={encounterId}
          sex={patient.patient.sex ?? null}
          responseId={finishingForm}
          canWrite={canFillFormInAttention(canWrite, !attending, detail.encounter.status, attending)}
          onClose={() => {
            setFinishingForm(null)
            setFormHint(null)
          }}
          onChanged={handleChildChanged}
        />
      )}
      <EncounterClosingDialog
        open={confirmOpen && signingDocs === null}
        form={closingForm}
        signAs={signAs.text}
        who={signer}
        // Se cobra lo que tiene precio, propio o de su línea del presupuesto (`finalizeEncounter`).
        mayCharge={detail.procedures.some(
          (proc) => !proc.voidedAt && proc.serviceId !== null && ((proc.priceCents ?? 0) > 0 || proc.planItemId !== null),
        )}
        consents={unsignedConsents}
        closing={closingQuery.data?.data ?? null}
        materials={closingQuery.data?.data.materials ?? null}
        // La presión alta y la línea de anestesia, las mismas de la atención: avisan y no frenan.
        safety={
          <>
            <VitalsPressureAlert vitals={parsedVitals} ageYears={patientAge} withWeight={!anesthesiaUses.length} />
            {anesthesiaLine(true)}
          </>
        }
        // No frena: quien quiera terminarlo antes de firmar lo abre desde aquí; si no, firma igual.
        onCompleteForm={(formId) => {
          setConfirmOpen(false)
          setFinishingForm(formId)
        }}
        missing={missing}
        onRegister={(requirement) => {
          setConfirmOpen(false)
          requireBlock(requirement)
        }}
        onOpenBlock={(key) => {
          setConfirmOpen(false)
          setContextOpen(false)
          openExtra(key)
          requestAnimationFrame(() => goTo(`${uid}-${key}`))
        }}
        startedAt={encounter.startedAt}
        pending={finalizing}
        canSign={canSign}
        blockedReason={signBlockedReason}
        registration={registrationFields}
        confirmLabel={signIdsRef.current ? signWithDictationLabel(signIdsRef.current.length) : null}
        dictated={confirmWithDictation ? <DictationSignList {...signListProps} /> : null}
        signForms={signForms}
        finishingForms={finishFormsAtSign}
        onFinishFormToggle={(formId, finish) => {
          const form = signForms.find((item) => item.id === formId)
          if (form) setFormsToggled((current) => setFromDefault(current, formId, finishesByDefault(form), finish))
        }}
        formProposals={confirmWithDictation ? (formId) => <DictationSignList {...signListProps} responseId={formId} /> : undefined}
        onSignNow={(need) => void signConsentsNow(need)}
        onPaper={(need) => void openPaper(need)}
        onClose={() => {
          if (!finalizing) setConfirmOpen(false)
        }}
        signatureHint={signatureHint}
        sessionLabel={sessionLabelOf}
        sessionAnswers={sessionAnswers}
        onSessionAnswer={answerSession}
        keepDiagnoses={keepDiagnoses}
        onKeepDiagnosis={keepDiagnosis}
        nextVisit={
          <ClosingNextVisit
            form={closingForm}
            controls={closingControls}
            dictated={dictatedControl(signIdsRef.current)}
            busy={finalizing}
            continuing={continuingVisits}
            afterUnbooked={afterUnbooked}
            canBook={canBook}
          />
        }
      >
        {finalizeDescription}
      </EncounterClosingDialog>
      {product.overlay}
      <PaperSignDrawer
        open={paperDoc !== null}
        document={paperDoc}
        patientId={patientId}
        encounterId={encounterId}
        onClose={() => setPaperDoc(null)}
        onSigned={async () => {
          setPaperDoc(null)
          await Promise.all([
            queryClient.invalidateQueries({ queryKey: ["consent-needs", patientId, encounterId] }),
            queryClient.invalidateQueries({ queryKey: ["consents", patientId] }),
            refreshClosing(),
          ])
          await onChanged()
        }}
      />
      <ConsentSigningScreen
        open={signingDocs !== null}
        documents={signingDocs ?? []}
        patientId={patientId}
        onClose={() => {
          setSigningDocs(null)
          void refreshConsents()
        }}
        onSigned={refreshConsents}
      />

      {/* Cierre de la atención: qué quedó por cobrar y qué no, con su porqué. */}
      <Dialog
        open={finalizedBilling !== null}
        onOpenChange={(next) => {
          if (!next) closeFinalized()
        }}
      >
        <DialogContent showCloseButton={false} aria-label="Atención finalizada">
          <DialogHeader>
            <DialogTitle>Atención finalizada</DialogTitle>
            <DialogDescription>
              {/* «No dejó nada que cobrar» se leía como que no debía nada (QA del 9 nov). */}
              {/* Lo que dice tiene que seguir siendo cierto después de cobrar aquí mismo (entrega 8). */}
              {chargedLines.length === 0
                ? "No se carga nada."
                : finalizedPaidUp
                  ? "Pagado: no debe nada."
                  : "Caja ya lo ve en su lista de por cobrar."}
            </DialogDescription>
          </DialogHeader>
          {/* La ficha se cerró con la firma: lo que quien firma dejó a medias se ve en Documentos, sin otro aviso aquí (revisión final del 15 nov). */}
          {/* Encima del aviso, dentro de él: al cerrarlo el foco vuelve a «Completar». */}
          {finalizedBilling ? (
            <FormDetail
              patientId={patientId}
              encounterId={encounterId}
              sex={patient.patient.sex ?? null}
              responseId={finishingForm}
              canWrite={canWrite}
              dock={false}
              onClose={() => setFinishingForm(null)}
              onChanged={handleChildChanged}
            />
          ) : null}
          {/* La cita reservada para lo que hoy quedó hecho: usarla para lo que sigue o liberarla (M1). */}
          <FinalizedFreedAppointments
            appointments={finalizedFreed}
            // La misma elección de «¿Cuándo vuelve?» (la que el servidor devolvió al firmar): lo que
            // sigue sin cita, todo junto («Usarla para Resina · 15 · Limpieza»).
            next={(() => {
              const open = finalizedNext.filter((session) => session.toBook && !session.booked)
              return open.length > 0
                ? {
                    planItemIds: open.map((session) => session.planItemId),
                    title: open
                      .map((session) => sessionLabelOf({ planItemId: session.planItemId, title: session.title, n: 0, m: 0 }))
                      .join(" · "),
                  }
                : null
            })()}
            canBook={canBook}
            // Su Plan, «Qué sigue» y sus citas cambian: lo de esta persona se vuelve a leer.
            onChanged={(_, how) => {
              // Lo que ya va en esa cita no se ofrece otra vez (revisión antes de entregar).
              if (how === "usada") {
                const used = new Set(
                  finalizedNext.filter((session) => session.toBook && !session.booked).map((session) => session.planItemId),
                )
                if (used.size > 0) setFinalizedNext((current) => current.filter((session) => !used.has(session.planItemId)))
              }
              void queryClient.invalidateQueries({ predicate: (query) => query.queryKey.includes(patientId) })
            }}
          />
          {finalizedNext.length > 0 ? (
            <FinalizedNextSessions
              sessions={finalizedNext}
              labelOf={(session) => sessionLabelOf({ planItemId: session.planItemId, title: session.title, n: 0, m: 0 })}
              listRef={nextSessionsRef}
              canBook={canBook}
              onBook={(ids) => setBookingNext(ids)}
              nameOf={(userId) => members.find((item) => item.userId === userId)?.user.name}
            />
          ) : null}
          {/* Encima del aviso, dentro de él: al cerrarlo el foco vuelve a «Reservar la sesión 2». */}
          {bookingNext ? (
            <BookingHere
              seed={{
                patient: { id: patientId, name: patient.patient.displayName },
                lockedPatient: true,
                planItemIds: bookingNext,
                ...(finalizedNext.find((session) => session.planItemId === bookingNext[0])?.serviceId
                  ? { serviceId: finalizedNext.find((session) => session.planItemId === bookingNext[0])?.serviceId ?? undefined }
                  : {}),
                // La sesión siguiente suele hacerla quien atendió hoy, en la sede de hoy: su columna, que se
                // puede cambiar (mesa del 17 nov).
                ...(encounter.branchId ? { branchId: encounter.branchId } : {}),
                professionalUserId: encounter.professionalUserId,
                professionalLabel: memberName(encounter.professionalUserId),
                keepProfessional: true,
                // La sesión que sigue no es hoy: el buscador empieza mañana (QA del 9 nov
                // proponía «Reservar hoy a las 11:30»); hoy queda a una flecha. Con el control de lo
                // que terminó hoy en la misma cita (la corona y el control de su endodoncia, como en
                // «Qué sigue»), desde que ese control se puede hacer (repaso del 9 nov, N6).
                // Y no antes de lo que su tratamiento deja entre sesiones: la endodoncia con medicación,
                // una semana (QA del 9 nov, repaso 3).
                // Lo aceptado no espera la ventana del control (decisión B3 del 10 nov): el control se
                // suma a la cita solo si su día cae en ella (lo decide el servidor al reservar).
                date: [
                  addDays(zonedDateOf(new Date().toISOString(), activeOrgTimeZone()), 1),
                  gapFrom ?? "",
                ].sort().at(-1)!,
                ...(gapFrom && !finalizedControls?.next?.joinsNext
                  ? {
                      note: `Entre sesiones se espera ${gapWords(
                        finalizedNext.find((session) => session.planItemId === bookingNext[0])?.toBook?.gapDays ?? 7,
                      )}: se busca hora desde ese día.`,
                    }
                  : {}),
                ...(finalizedControls?.next?.joinsNext
                  ? {
                      followUpIds: [finalizedControls.next.id],
                      note: `${finalizedControls.next.title} toca el ${controlDaySaid(
                        new Intl.DateTimeFormat("en-CA", { timeZone: activeOrgTimeZone() }).format(new Date(finalizedControls.next.dueAt)),
                      )}: se suma a esta cita si es desde el ${controlDaySaid(finalizedControls.next.joinsNext.from)}; si no, queda por reservar.`,
                    }
                  : {}),
              }}
              onClose={() => setBookingNext(null)}
              onSaved={(appointment) => {
                // Lo que la cita de verdad lleva (lo que el servidor devolvió), no lo que se pidió.
                const carried = new Map((appointment.sessions ?? []).map((session) => [session.planItemId, session]))
                // Lo que espera a otro tratamiento y se sumó a esta cita ya no está «sin cita» (QA del 10 nov, B3).
                const brought = new Set([
                  ...carried.keys(),
                  ...(appointment.brings ?? []).map((row) => row.planItemId),
                ])
                setFinalizedWaiting((current) => current.filter((row) => !brought.has(row.planItemId)))
                setFinalizedNext((current) =>
                  current.map((session) => {
                    const booked = carried.get(session.planItemId)
                    return booked
                      ? {
                          ...session,
                          booked: {
                            appointmentId: appointment.id,
                            startsAt: appointment.startsAt,
                            professionalUserId: appointment.professionalUserId,
                            professionalName: appointment.professionalName,
                            n: booked.n,
                            m: booked.m,
                          },
                          toBook: null,
                        }
                      : session
                  }),
                )
                // El foco va a lo reservado: el botón que lo abrió ya no está.
                requestAnimationFrame(() => nextSessionsRef.current?.focus())
              }}
            />
          ) : null}
          {chargedLines.length > 0 ? (
            // Lo que se cargó hoy no cambia al cobrar; lo que debe sí: por eso «Se cargó hoy» y no
            // «Quedó por cobrar», que tras un pago parcial decía S/ 450 junto a «Debe S/ 200»
            // (repaso del 9 nov, N2). El único total es «Debe en total», de la cuenta.
            <section className="flex flex-col gap-2" aria-label="Se cargó hoy a su cuenta">
              <h3 className="text-sm font-semibold">Se cargó hoy a su cuenta</h3>
              <ul className="flex flex-col gap-1">
                {chargedLines.map((line) => (
                  <li key={line.procedureId} className="flex items-baseline justify-between gap-3 text-sm">
                    <span>
                      {line.description}
                      {/* Con un adelanto, hoy se carga el resto: se dice lo que costó (QA del 10 nov, M7). */}
                      {line.agreedCents && line.advanceCents && line.currency && orgLocale ? (
                        <span className="block text-muted-foreground">
                          Costó {formatMoney(line.agreedCents, line.currency, orgLocale)} ·{" "}
                          {formatMoney(line.advanceCents, line.currency, orgLocale)} los dejó de adelanto
                        </span>
                      ) : null}
                    </span>
                    <span className="tabular-nums">
                      {line.currency && orgLocale && line.amountCents != null
                        ? formatMoney(line.amountCents, line.currency, orgLocale)
                        : ""}
                    </span>
                  </li>
                ))}
              </ul>
              {finalizedBilling?.currency && orgLocale && chargedLines.length > 1 ? (
                <p className="flex items-baseline justify-between gap-3 border-t pt-2 text-sm font-semibold">
                  <span>Total de hoy</span>
                  <span className="tabular-nums">
                    {moneyTotalsText(
                      finalizedBilling.totals?.length
                        ? finalizedBilling.totals
                        : [{ currency: finalizedBilling.currency, totalCents: finalizedBilling.chargedCents }],
                      (cents, currency) => formatMoney(cents, currency, orgLocale),
                      "",
                    )}
                  </span>
                </p>
              ) : null}
            </section>
          ) : null}
          {/* Lo que debe en total, con lo de antes (la sesión 1 de la endodoncia), y «Cobrar» a
              quien cobra: solo quien ve la caja (QA del 9 nov; el odontólogo no la ve). */}
          {canReadFinance && !accountQuery.isFetching && finalizedOwed.length > 0 && orgLocale ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3 text-sm">
              <span>
                Debe en total{" "}
                <span className="font-semibold tabular-nums">
                  {finalizedOwed
                    .map((row) => formatMoney(row.saldo, row.currency, orgLocale))
                    .join(" y ")}
                </span>
                {owedSameAsToday ? " · lo de hoy" : null}
              </span>
              {/* Secundario: la acción de quien atiende es reservar lo que sigue. */}
              {finalizedCollect.button({ size: "sm", variant: "outline" })}
            </div>
          ) : null}
          {finalizedCollect.surfaces}
          {finalizedControls && (finalizedControls.next || finalizedControls.returnsTo || finalizedControls.fulfilled.length > 0) ? (
            <p className="text-sm">{finalizedControlsWords(finalizedControls)}</p>
          ) : null}
          {/* La corona sin cita mientras la endodoncia pide otra sesión: no se pierde; se reserva cuando
              termine lo de antes (pendiente de la entrega 8). */}
          {finalizedWaiting.length > 0 ? (
            <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
              {finalizedWaiting.map((row) => (
                <li key={row.planItemId}>
                  {`${row.title}${row.place ? ` · ${row.place}` : ""}: aceptada y sin cita. Se reserva al terminar ${row.beforeTitle}; recepción la verá en «Qué sigue».`}
                </li>
              ))}
            </ul>
          ) : null}
          {/* La corona ya reservada mientras la endodoncia pide otra sesión: revisar esa cita (repaso
              del 9 nov). Avisa sin frenar; quien atiende decide si esa cita sirve para la sesión. */}
          {finalizedBookedAfter.length > 0 ? (
            <ul role="status" className="flex flex-col gap-1 text-sm text-warning">
              {finalizedBookedAfter.map((row) => (
                <li key={row.planItemId}>
                  {`«${row.title}» ya tiene cita el ${new Date(row.startsAt)
                    .toLocaleDateString(activeOrgLocale(), {
                      weekday: "short",
                      day: "numeric",
                      month: "short",
                      timeZone: activeOrgTimeZone(),
                    })
                    .replace(/[.,]/g, "")}, ${new Date(row.startsAt).toLocaleTimeString(
                    activeOrgLocale(),
                    {
                      hour: "numeric",
                      minute: "2-digit",
                      timeZone: activeOrgTimeZone(),
                    },
                  )}${row.professionalName ? ` con ${row.professionalName}` : ""}, y «${row.beforeTitle}» aún no termina: revisa esa cita; puede servir para su próxima sesión.`}
                </li>
              ))}
            </ul>
          ) : null}
          {/* Lo que se iba a terminar al firmar y no se pudo: sigue en curso, y se dice por qué. */}
          {finalizedKeptOpen.length > 0 ? (
            <ul role="status" className="flex flex-col gap-1 text-sm text-warning">
              {finalizedKeptOpen.map((item) => (
                <li key={item.planItemId}>
                  «{item.title}» sigue en curso: {item.reason}.
                </li>
              ))}
            </ul>
          ) : null}
          {skippedLines.length > 0 ? (
            <ul className="flex flex-col gap-1 text-sm text-muted-foreground">
              {skippedLines.map((line) => (
                <li key={line.procedureId}>
                  No se cobra «{line.description}»: {skippedReasonLabel(line.reason)}.
                </li>
              ))}
            </ul>
          ) : null}
          {/* Lo que salió de la sede y lo que no había; se corrige aquí mismo. Nunca frena «Listo». */}
          {finalizedMaterials ? (
            <FinalizedMaterialsNote
              patientId={patientId}
              encounterId={encounterId}
              materials={finalizedMaterials}
              corrected={materialsCorrected}
              onCorrect={() => setCorrectingMaterials(true)}
            />
          ) : null}
          {/* Encima del aviso, dentro de él: al cerrarlo el foco vuelve a «Corregir». */}
          <EncounterMaterialsCorrection
            open={correctingMaterials}
            patientId={patientId}
            encounterId={encounterId}
            onClose={() => setCorrectingMaterials(false)}
            onSaved={() => setMaterialsCorrected(true)}
          />
          {/* Mismo paso de cierre: casi siempre la persona sigue ahí y conviene que se lo lleve. */}
          {finalizedBudget && finalizedBudget.itemCount > 0 && canSendBudget && !budgetLater ? (
            <section
              aria-label="Presupuesto listo"
              className="flex flex-col gap-3 rounded-lg border border-primary/40 bg-primary/5 p-3"
            >
              <FinalizedBudgetSummary budget={finalizedBudget} locale={orgLocale} />
              {budgetSent ? (
                <p role="status" className="text-sm font-medium">
                  Enviado. Queda «Entregado · espera respuesta» en su Plan.
                </p>
              ) : (
                <>
                  <h3 className="text-sm font-semibold">¿Enviárselo a {firstNameOf(patient)} ahora?</h3>
                  <div className="flex flex-wrap items-start gap-2">
                    <BudgetSendButton
                      patientId={patientId}
                      budgetId={finalizedBudget.id}
                      onSent={() => setBudgetSent(true)}
                    />
                    <Button type="button" variant="outline" onClick={() => reviewBudget(finalizedBudget.id)}>
                      Revisar antes
                    </Button>
                    <Button
                      type="button"
                      variant="ghost"
                      onClick={() => {
                        // Con una sesión por reservar, «Después» es del presupuesto: el aviso sigue abierto.
                        if (canBook && finalizedNext.some((session) => session.toBook)) setBudgetLater(true)
                        else closeFinalized()
                      }}
                    >
                      Después
                    </Button>
                  </div>
                  <p className="text-xs text-muted-foreground">
                    Si nadie lo envía, mañana aparece en «Te espera» de recepción.
                  </p>
                </>
              )}
            </section>
          ) : null}
          <DialogFooter>
            {/* Mientras falta reservar la sesión, «Listo» no compite con «Reservar la sesión 2». */}
            <Button
              type="button"
              variant={canBook && finalizedNext.some((session) => session.toBook) ? "outline" : "default"}
              onClick={closeFinalized}
            >
              Listo
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Montado solo al abrirse: cada vez lee de nuevo qué se anula. */}
      {voidOpen ? (
        <EncounterVoidDialog
          open
          patientId={patientId}
          encounterId={encounterId}
          onClose={() => setVoidOpen(false)}
          onBeforeVoid={clearTimer}
          onVoided={afterVoid}
        />
      ) : null}

      {profileOpen ? (
        <ProfessionalProfileDrawer
          open
          target="me"
          profile={profileQuery.data?.data ?? null}
          startAtSignature={profileForSignature}
          onClose={() => {
            setProfileOpen(false)
            setProfileForSignature(false)
          }}
          onSaved={() => void refreshClosing()}
        />
      ) : null}
      {unsavedGuard.dialog}
    </div>
    </ClioFormProposalsContext.Provider>
  )
}
