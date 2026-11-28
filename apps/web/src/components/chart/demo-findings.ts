// Los seis hallazgos que se pueden anotar en el odontograma que se toca (páginas del odontograma),
// como los guarda la app: condición, cara, variante y estado. De aquí salen el arco, la vista de
// frente y la hoja de la norma, así las tres dicen lo mismo. Es un ejemplo: no guarda nada.
import { type SheetEntry, sheetAbbreviation } from "@odentia/dental/odontogram-sheet"
import { zonesFor } from "@odentia/dental/tooth-shapes"
import type { ExampleFinding } from "../odontogram/OdontogramArch"

export type DemoKind = Extract<
  ExampleFinding,
  "caries" | "restauracion" | "corona" | "ausente" | "endodoncia" | "implante"
>

interface DemoFinding {
  /** El botón de «¿Qué observas?». */
  button: string
  condition: string
  /** ¿Es de una cara? La del centro: oclusal o incisal. */
  face: boolean
  details: { variant?: string; quality?: "good" }
  /** Lo que dice «Tiene ahora»; `face` es el nombre de la cara. */
  words: (face: string) => string
  /**
   * El código CIE-10 que la app propone para este hallazgo (`findingDiagnosisCode`, en
   * `@odentia/clinical`): solo lo que es una enfermedad o una lesión.
   */
  diagnosis?: string
}

export const DEMO_FINDINGS: Record<DemoKind, DemoFinding> = {
  caries: {
    button: "Caries",
    condition: "caries",
    face: true,
    details: { variant: "dentin" },
    words: (face) => `Caries de dentina en ${face}`,
    diagnosis: "K02.1",
  },
  restauracion: {
    button: "Restauración",
    condition: "definitive_restoration",
    face: true,
    details: { variant: "resin", quality: "good" },
    words: (face) => `Restauración con resina en ${face}`,
  },
  corona: {
    button: "Corona",
    condition: "crown",
    face: false,
    details: { variant: "metal_ceramic", quality: "good" },
    words: () => "Corona metalcerámica",
  },
  ausente: {
    button: "Ausente",
    condition: "missing_tooth",
    face: false,
    details: { variant: "caries_extraction" },
    words: () => "Ausente, extraída por caries",
    diagnosis: "K08.1",
  },
  endodoncia: {
    button: "Endodoncia",
    condition: "root_canal_treatment",
    face: false,
    details: { variant: "root_canal", quality: "good" },
    words: () => "Tratamiento de conducto",
  },
  implante: {
    button: "Implante",
    condition: "implant",
    face: false,
    details: { quality: "good" },
    words: () => "Implante",
  },
}

export const DEMO_KINDS = Object.keys(DEMO_FINDINGS) as DemoKind[]

/** Lo que deja de estar en la pieza al anotar cada hallazgo, para que el ejemplo no se contradiga. */
const REPLACES: Record<DemoKind, readonly DemoKind[]> = {
  caries: ["restauracion", "corona", "ausente", "implante"],
  restauracion: ["caries", "corona", "ausente", "implante"],
  corona: ["caries", "restauracion", "ausente"],
  ausente: ["caries", "restauracion", "corona", "endodoncia", "implante"],
  endodoncia: ["ausente", "implante"],
  implante: ["caries", "restauracion", "ausente", "endodoncia"],
}

/** Tocar un hallazgo lo anota; tocarlo otra vez lo quita. */
export function toggleFinding(current: readonly DemoKind[], kind: DemoKind): DemoKind[] {
  if (current.includes(kind)) return current.filter((each) => each !== kind)
  return [...current.filter((each) => !REPLACES[kind].includes(each)), kind]
}

/** Los hallazgos del ejemplo (Carlos, el paciente de ejemplo de la web). */
export const EXAMPLE_MOUTH: Record<number, DemoKind[]> = {
  11: ["endodoncia", "corona"],
  26: ["restauracion"],
  36: ["caries"],
  46: ["ausente"],
}

const centralZone = (tooth: number) =>
  zonesFor(tooth).find((zone) => zone.surface === "occlusal" || zone.surface === "incisal")!.surface

/** «Tiene ahora» de una pieza, cada hallazgo con su color. */
export function findingWords(tooth: number, kind: DemoKind): { text: string; red: boolean } {
  const face = centralZone(tooth) === "incisal" ? "incisal" : "oclusal"
  return { text: DEMO_FINDINGS[kind].words(face), red: kind === "caries" }
}

/** Los hallazgos de una pieza como los guarda la app. */
export function entriesOfTooth(tooth: number, kinds: readonly DemoKind[]): SheetEntry[] {
  return kinds.map((kind) => {
    const finding = DEMO_FINDINGS[kind]
    return {
      id: `${tooth}-${kind}`,
      toothNumber: tooth,
      condition: finding.condition,
      surface: finding.face ? centralZone(tooth) : null,
      details: finding.details,
    }
  })
}

/** Las siglas de la norma de una pieza («CMC · TC»), las mismas del recuadro de la hoja. */
export function siglasOf(tooth: number, kinds: readonly DemoKind[]): string {
  return entriesOfTooth(tooth, kinds)
    .map((entry) => sheetAbbreviation(entry))
    .filter(Boolean)
    .join(" · ")
}
