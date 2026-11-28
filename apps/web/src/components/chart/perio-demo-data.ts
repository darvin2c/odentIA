// El periodontograma de ejemplo de /periodontograma-digital: una boca sondeada, con bolsas en unas
// pocas piezas, y la 16 para escribirla encima. Los números y la propuesta salen de las reglas de la
// app (`@odentia/dental/periodontal`). Datos inventados.
import {
  emptyPeriodontalTooth,
  PERIODONTAL_SITES,
  type PeriodontalClassificationInputs,
  type PeriodontalToothRecord,
  PROBING_DEPTH_MAX_MM,
  RECESSION_MAX_MM,
  RECESSION_MIN_MM,
} from "@odentia/dental/periodontal"

export const DEMO_TOOTH = 16
export const DEMO_AGE = 45
export const DEMO_INPUTS: PeriodontalClassificationInputs = {
  boneLossPercent: 30,
  teethLostToPeriodontitis: 0,
  cigarettesPerDay: 0,
  diabetes: false,
}

const PERMANENT = [
  18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28, 48, 47, 46, 45, 44, 43, 42, 41,
  31, 32, 33, 34, 35, 36, 37, 38,
]

/** Sondaje, recesión y sangrado de las piezas con bolsas, en el orden en que se guardan los sitios. */
const POCKETS: Record<number, { depth: number[]; recession?: number[]; bleeding: number[] }> = {
  16: { depth: [6, 3, 5, 5, 3, 4], recession: [1, 0, 1, 0, 0, 0], bleeding: [0, 2, 3] },
  14: { depth: [6, 3, 5, 4, 2, 4], bleeding: [0, 2] },
  25: { depth: [5, 3, 6, 3, 2, 3], bleeding: [2] },
  26: { depth: [5, 3, 6, 4, 3, 5], recession: [0, 0, 1, 0, 0, 0], bleeding: [0, 2, 5] },
  36: { depth: [5, 2, 4, 3, 2, 3], recession: [1, 0, 0, 0, 0, 0], bleeding: [0] },
}

export function demoMouth(): PeriodontalToothRecord[] {
  return PERMANENT.map((number) => {
    const tooth = emptyPeriodontalTooth(number)
    const own = POCKETS[number]
    tooth.probingDepth = own ? [...own.depth] : [3, 2, 3, 3, 2, 3]
    tooth.recession = own?.recession ? [...own.recession] : PERIODONTAL_SITES.map(() => 0)
    tooth.bleeding = PERIODONTAL_SITES.map((_, site) => own?.bleeding.includes(site) ?? false)
    return tooth
  })
}

/**
 * Las caras de la 16 como se escriben en la app: por fuera de distal a mesial y por dentro de mesial
 * a distal, de izquierda a derecha en pantalla. Cada número es el sitio donde se guarda.
 */
export const FACES = [
  { words: "por fuera", sites: [2, 1, 0], columns: ["Distal", "Centro", "Mesial"] },
  { words: "por dentro", sites: [3, 4, 5], columns: ["Mesial", "Centro", "Distal"] },
] as const

/** Un campo de la captura: la cara, la fila (sondaje o recesión) y la columna. */
export interface Field {
  face: 0 | 1
  row: "depth" | "recession"
  column: 0 | 1 | 2
}

/** El orden en que se escribe: por cada cara, las tres profundidades y luego las tres recesiones. */
export const FIELDS: readonly Field[] = ([0, 1] as const).flatMap((face) =>
  (["depth", "recession"] as const).flatMap((row) =>
    ([0, 1, 2] as const).map((column) => ({ face, row, column })),
  ),
)

export const siteOf = (field: Field): number => FACES[field.face].sites[field.column]

export interface Capture {
  tooth: PeriodontalToothRecord
  cursor: number
  /** Se pulsó «−»: la próxima recesión va en negativo. */
  minus: boolean
  /** Se pulsó «+»: la próxima cifra suma 10. */
  tens: boolean
  /** El campo que se acaba de escribir: ahí van el sangrado y la supuración. */
  last: number | null
}

export type CaptureKey =
  | { kind: "digit"; value: number }
  | { kind: "minus" | "plus" | "back" | "bleeding" | "suppuration" }
  | { kind: "move"; to: number }

/** Aplica una tecla, con las reglas de la captura de la app (una cifra, un sitio, y pasa solo). */
export function applyKey(state: Capture, key: CaptureKey): Capture {
  const field = FIELDS[state.cursor]!
  const clean = { ...state, minus: false, tens: false }
  const written = (cursor: number, value: number | null): PeriodontalToothRecord => {
    const at = FIELDS[cursor]!
    const list = [...(at.row === "depth" ? state.tooth.probingDepth : state.tooth.recession)]
    list[siteOf(at)] = value
    return at.row === "depth"
      ? { ...state.tooth, probingDepth: list }
      : { ...state.tooth, recession: list }
  }
  switch (key.kind) {
    case "digit": {
      const magnitude = (state.tens ? 10 : 0) + key.value
      const value = field.row === "recession" && state.minus ? -magnitude : magnitude
      const max = field.row === "depth" ? PROBING_DEPTH_MAX_MM : RECESSION_MAX_MM
      if (value > max || value < RECESSION_MIN_MM) return clean
      return {
        ...clean,
        tooth: written(state.cursor, value),
        last: state.cursor,
        cursor: Math.min(state.cursor + 1, FIELDS.length - 1),
      }
    }
    case "minus":
      return field.row === "recession" ? { ...state, minus: !state.minus } : state
    case "plus":
      return { ...state, tens: !state.tens }
    case "back": {
      const at = state.tooth[field.row === "depth" ? "probingDepth" : "recession"][siteOf(field)]
      const target = at === null && state.cursor > 0 ? state.cursor - 1 : state.cursor
      return { ...clean, tooth: written(target, null), cursor: target, last: null }
    }
    case "move":
      return { ...clean, cursor: Math.max(0, Math.min(FIELDS.length - 1, key.to)), last: null }
    case "bleeding":
    case "suppuration": {
      const site = siteOf(FIELDS[state.last ?? state.cursor]!)
      const list = [...state.tooth[key.kind]]
      list[site] = !list[site]
      return { ...state, tooth: { ...state.tooth, [key.kind]: list } }
    }
  }
}
