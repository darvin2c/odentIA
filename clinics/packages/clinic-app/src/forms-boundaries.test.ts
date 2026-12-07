/**
 * Todo formulario de las clínicas (odentIA, latidIA y vistIA) es `useAppForm` (ADR 0113,
 * `docs/decisions/0113-errores-junto-al-campo-con-tanstack-form.md`): lo que falta se dice en su
 * campo, el rechazo del servidor llega a su campo y «Guardar» no se apaga ni se valida con el
 * navegador. Esta prueba recorre los `.tsx` de las apps de las clínicas y de `clinic-app` y falla si
 * aparece un formulario fuera de esa pieza:
 *
 * 1. un `<form` nativo o un `onSubmit=` en un archivo que no usa `useAppForm`;
 * 2. un `<form` nativo sin `noValidate` (el navegador no valida: lo dice el campo);
 * 3. `required` en un `<input>`, `<select>`, `<textarea>`, `Input` o `Textarea` (validación del
 *    navegador; la obligatoriedad se dice con `aria-required` y se valida en el formulario).
 *
 * La web (`clinics/apps/web`, Astro) queda fuera: tiene su propia mecánica con TanStack Form crudo.
 *
 * Lo que todavía no pasó a `useAppForm` está en `PENDING`, con la entrega que lo lleva. La lista
 * solo puede achicarse: cuando un archivo ya cumple, la prueba pide quitarlo.
 */
import { readdirSync, readFileSync } from "node:fs"
import { join, relative } from "node:path"
import { describe, expect, it } from "vitest"

const ROOT = join(import.meta.dirname, "..", "..", "..", "..")

/** Lo que se recorre: las pantallas comunes y las apps de cada producto (y la del panel). */
const SCANNED = [
  "clinics/packages/clinic-app/src",
  "clinics/apps/panel/src",
  "clinics/apps/dental-clinic/src",
  "clinics/apps/medical-clinic/src",
  "clinics/apps/optical-clinic/src",
]

/**
 * Cumplen sin `useAppForm` en su propio archivo: no son un formulario con datos que se escriben
 * aquí, o lo es otra pieza que sí usa `useAppForm`.
 */
const EXEMPT: Record<string, string> = {
  "clinics/packages/clinic-app/src/components/agent/turn-on-drawer.tsx":
    "Confirmación sin datos que se escriban: «Encender» no lleva campos.",
  "clinics/packages/clinic-app/src/components/agent/writing-hours.tsx":
    "El horario lo lleva `useWeeklyTurns` (`useAppForm` dentro de `schedule-editor.tsx`); este archivo solo lo monta en su cajón.",
  "clinics/packages/clinic-app/src/components/public/personal-data-form.tsx":
    "Envoltorio de `RegistrationQuestionnaire`, que es `useAppForm`.",
  "clinics/packages/clinic-app/src/routes/public/registro.tsx":
    "Envoltorio de `RegistrationQuestionnaire`, que es `useAppForm`.",
}

interface Pending {
  file: string
  /** Qué falta y en qué entrega va (filas de la auditoría de formularios). */
  what: string
  /** Lo que sigue a la vista en el archivo mientras no se migra; si ya no está, hay que quitar la fila. */
  still: RegExp
}

const FILES = {
  editor: "clinics/packages/clinic-app/src/components/patient/encounter-editor.tsx",
  anesthesia: "clinics/packages/clinic-app/src/components/patient/encounter-anesthesia.tsx",
  correction: "clinics/packages/clinic-app/src/components/patient/correction-choices.tsx",
  budgetResponse: "clinics/packages/clinic-app/src/components/patient/plan/budget-response.tsx",
  tomography: "clinics/packages/clinic-app/src/components/patient/tomography-upload.tsx",
  newPatient: "clinics/packages/clinic-app/src/components/patient/new-patient-drawer.tsx",
  permissions: "clinics/packages/clinic-app/src/components/patient/message-permissions-section.tsx",
  booking: "clinics/packages/clinic-app/src/components/agenda/booking-drawer.tsx",
  appointment: "clinics/packages/clinic-app/src/components/agenda/appointment-drawer.tsx",
  when: "clinics/packages/clinic-app/src/components/agenda/when.tsx",
  followUp: "clinics/packages/clinic-app/src/components/patient/follow-up-scheduler.tsx",
  choose: "clinics/packages/clinic-app/src/components/public/choose-appointment.tsx",
  responder: "clinics/packages/clinic-app/src/components/public/budget-responder.tsx",
  panel: "clinics/packages/clinic-app/src/components/person/person-panel.tsx",
  thread: "clinics/packages/clinic-app/src/components/inbox/thread-view.tsx",
  brandColor: "clinics/packages/clinic-app/src/components/settings/clinic-brand-color.tsx",
  letterhead: "clinics/packages/clinic-app/src/components/settings/clinic-letterhead.tsx",
  prescriptions: "clinics/apps/optical-clinic/src/product/optical/prescriptions-section.tsx",
  contactRx: "clinics/apps/optical-clinic/src/product/optical/prescription-block.tsx",
  perio: "clinics/apps/dental-clinic/src/components/dental/periodontal/periodontal-capture.tsx",
} as const

const PENDING: Pending[] = [
  // Agenda: B1, B2, B3 y «Programar control» van juntos (comparten `useWhen`).
  { file: FILES.booking, what: "Agenda · B1 Nueva cita: servicios y controles marcados", still: /markedControls/ },
  { file: FILES.appointment, what: "Agenda · B2 Mover cita: «Ya confirmó conmigo el día nuevo»", still: /stillConfirmed/ },
  { file: FILES.when, what: "Agenda · B3 «Cuándo» (`useWhen`)", still: /useState/ },
  { file: FILES.followUp, what: "Agenda · «Programar control»", still: /useWhen/ },
  // Mensajes: B7, B8 y A12 van juntos (Bandeja, entrega ambigua).
  { file: FILES.panel, what: "Mensajes · B7 Respuesta a la persona (borrador a mano)", still: /writePanelDraft/ },
  { file: FILES.thread, what: "Mensajes · B8 Compositor de la Bandeja", still: /onSubmit=/ },
  { file: FILES.permissions, what: "Mensajes · A12 Permisos de mensajes de una persona", still: /useState/ },
  // Reserva pública: B4 y B5 (B6 ya pasó, junto con los formularios simples).
  { file: FILES.choose, what: "Reserva pública · B4 Sede, quién y hora", still: /useState/ },
  { file: FILES.responder, what: "Reserva pública · B5 Responder presupuesto", still: /useState/ },
  // Atención: A1 y A3 juntos; A4-A7 y A13 en otra.
  { file: FILES.editor, what: "Atención · A1 Examen de la atención (autoguardado)", still: /valuesRef/ },
  { file: FILES.editor, what: "Atención · A3 Cierre y firma: respuestas del diálogo", still: /useState<SessionAnswers>/ },
  { file: FILES.anesthesia, what: "Atención · A4 ASA (riesgo anestésico)", still: /setPatientAsaApi|setAsa/ },
  { file: FILES.correction, what: "Atención · A5 «También anular…»", still: /useState/ },
  { file: FILES.budgetResponse, what: "Atención · A6 Respuesta al presupuesto: firma", still: /signedStrokes/ },
  { file: FILES.tomography, what: "Atención · A7 Subir tomografía", still: /onSubmit=/ },
  { file: FILES.newPatient, what: "Atención · A13 Nuevo paciente: responsable y persona elegida", still: /guardianPick/ },
  // Producto y ajustes: C4, C5 y las recetas de vistIA C7, C8 y C10.
  { file: FILES.brandColor, what: "Ajustes · C4 Color de la marca", still: /useState/ },
  { file: FILES.letterhead, what: "Ajustes · C5 Hoja membretada", still: /onSubmit=/ },
  {
    file: FILES.prescriptions,
    what: "vistIA · C7 Receta externa",
    still: /function ExternalPrescriptionDrawer[\s\S]*?useState<PrescriptionKind>/,
  },
  {
    file: FILES.prescriptions,
    what: "vistIA · C10 Emitir de nuevo",
    still: /function IssueAgainDrawer[\s\S]*?useState<LensDrafts>/,
  },
  { file: FILES.contactRx, what: "vistIA · C8 Receta de lentes de contacto", still: /onSubmit=/ },
  // Periodontograma: A15, solo y al final, con su diseño.
  { file: FILES.perio, what: "Periodontograma · A15 Captura a pantalla completa", still: /useToothSaver/ },
]

function sourcesIn(dir: string): string[] {
  const out: string[] = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === "node_modules") continue
      out.push(...sourcesIn(path))
    } else if (/\.tsx$/.test(entry.name) && !/\.(test|stories)\.tsx$/.test(entry.name)) {
      out.push(path)
    }
  }
  return out
}

const files = SCANNED.flatMap((dir) => sourcesIn(join(ROOT, dir))).map((path) => ({
  path: relative(ROOT, path).replaceAll("\\", "/"),
  source: readFileSync(path, "utf8"),
}))

const NATIVE_FORM = /<form[\s>]/
const HANDLER = /onSubmit=/
const NATIVE_REQUIRED = /<(?:input|select|textarea|Input|Textarea)\b[^>]*?\srequired(?:\s|=|\/|>)/

/** El código sin comentarios: lo que dice un comentario («va dentro del `<form>`») no es un formulario. */
function withoutComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/^\s*\/\/.*$/gm, "")
}

/** Lo que de un archivo rompe la regla (sin contar lo exento ni lo pendiente). */
function problems(raw: string): string[] {
  const source = withoutComments(raw)
  const found: string[] = []
  const usesAppForm = /\buseAppForm\b/.test(source)
  const hasForm = NATIVE_FORM.test(source)
  if ((hasForm || HANDLER.test(source)) && !usesAppForm)
    found.push("tiene `<form` u `onSubmit=` y no usa `useAppForm`")
  if (hasForm && !/\bnoValidate\b/.test(source)) found.push("tiene un `<form` nativo sin `noValidate`")
  if (NATIVE_REQUIRED.test(source)) found.push("usa `required` del navegador")
  return found
}

const HOW =
  "Pásalo a `useAppForm` (`shared/packages/ui-patterns/src/form/app-form.tsx`, ADR 0113): campos con `form.AppField`, " +
  "envío con `useFormSurface`/`submitForm` y errores del servidor junto a su campo. Si todavía no puede, anótalo en `PENDING` " +
  "con la entrega que lo lleva (la lista solo se achica)."

describe("formularios de las clínicas", () => {
  it("recorre las apps de las clínicas", () => {
    expect(files.length).toBeGreaterThan(200)
    expect(files.some((file) => file.path.endsWith("components/finance/cash-close-drawer.tsx"))).toBe(true)
  })

  it("ningún formulario queda fuera de useAppForm", () => {
    const pendingFiles = new Set(PENDING.map((item) => item.file))
    const broken = files
      .filter((file) => !(file.path in EXEMPT) && !pendingFiles.has(file.path))
      .flatMap((file) => problems(file.source).map((problem) => `${file.path}: ${problem}`))
    expect(broken, `${HOW}\n${broken.join("\n")}`).toEqual([])
  })

  it("lo pendiente sigue pendiente: lo que ya pasó sale de la lista", () => {
    const bySource = new Map(files.map((file) => [file.path, file.source]))
    const gone: string[] = []
    for (const item of PENDING) {
      const source = bySource.get(item.file)
      if (source === undefined) gone.push(`${item.file}: el archivo ya no existe (${item.what})`)
      else if (!item.still.test(source)) gone.push(`${item.file}: ya no tiene lo pendiente (${item.what})`)
    }
    expect(gone, `Quita estas filas de PENDING: ya pasaron a useAppForm.\n${gone.join("\n")}`).toEqual([])
  })

  it("lo exento sigue existiendo y sigue sin pedir useAppForm", () => {
    const bySource = new Map(files.map((file) => [file.path, file.source]))
    for (const [file, why] of Object.entries(EXEMPT)) {
      const source = bySource.get(file)
      expect(source, `${file} ya no existe: quítalo de EXEMPT (${why})`).toBeDefined()
      // Si ya usa `useAppForm`, no necesita estar exento.
      expect(/\buseAppForm\b/.test(source ?? ""), `${file} ya usa useAppForm: quítalo de EXEMPT`).toBe(false)
    }
  })

  it("la regla detecta lo que dice detectar", () => {
    expect(problems("<form onSubmit={go}>")).toEqual([
      "tiene `<form` u `onSubmit=` y no usa `useAppForm`",
      "tiene un `<form` nativo sin `noValidate`",
    ])
    expect(problems("const form = useAppForm({})\n<form noValidate onSubmit={submit}>")).toEqual([])
    expect(problems("const form = useAppForm({})\n<form.AppField name='a'>{() => null}</form.AppField>")).toEqual([])
    expect(problems("const form = useAppForm({})\n<Input required />")).toEqual(["usa `required` del navegador"])
    expect(problems("<FormDrawer onSubmit={save} />")).toEqual(["tiene `<form` u `onSubmit=` y no usa `useAppForm`"])
  })
})
