// El periodontograma de ejemplo de /periodontograma-digital: una boca sondeada, con bolsas en unas
// pocas piezas, y la 16 sin sondear, para escribirla como en un primer sondaje. Los números y la propuesta salen de las reglas de la
// app (`@odentia/dental/periodontal`); la captura sigue la de la app (`capture-state.ts` de
// dental-clinic) para una sola pieza. Datos inventados.
import {
  emptyPeriodontalTooth,
  type PeriodontalClassificationInputs,
  type PeriodontalToothRecord,
  PROBING_DEPTH_MAX_MM,
  periodontalDentition,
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

/**
 * Sondaje, recesión y sangrado de las piezas que no están sanas, en el orden en que se guardan los
 * sitios. La 11 tiene la encía sobre la corona: su recesión va en negativo.
 */
const OWN: Record<number, { depth?: number[]; recession?: number[]; bleeding?: number[] }> = {
  11: { recession: [0, -1, 0, 0, 0, 0] },
  14: { depth: [6, 3, 5, 4, 2, 4], bleeding: [0, 2] },
  25: { depth: [5, 3, 6, 3, 2, 3], bleeding: [2] },
  26: { depth: [5, 3, 6, 4, 3, 5], recession: [0, 0, 1, 0, 0, 0], bleeding: [0, 2, 5] },
  36: { depth: [5, 2, 4, 3, 2, 3], recession: [1, 0, 0, 0, 0, 0], bleeding: [0] },
}

export function demoMouth(): PeriodontalToothRecord[] {
  return periodontalDentition([]).teeth.map((number) => {
    const tooth = emptyPeriodontalTooth(number)
    if (number === DEMO_TOOTH) return tooth
    const own = OWN[number]
    tooth.probingDepth = [...(own?.depth ?? [3, 2, 3, 3, 2, 3])]
    tooth.recession = [...(own?.recession ?? [0, 0, 0, 0, 0, 0])]
    tooth.bleeding = tooth.bleeding.map((_, site) => own?.bleeding?.includes(site) ?? false)
    return tooth
  })
}

/**
 * Las dos caras de la 16 como se ven en la app: de izquierda a derecha, distal, centro y mesial.
 * `sites` es el sitio donde se guarda cada columna; `typing`, el orden en que se escriben las
 * columnas (por fuera de distal a mesial y por dentro de mesial a distal, como avanza la sonda).
 */
export const FACES = [
  { name: "Por fuera", sites: [2, 1, 0], typing: [0, 1, 2] },
  { name: "Por dentro", sites: [5, 4, 3], typing: [2, 1, 0] },
] as const
export const COLUMNS = ["Distal", "Centro", "Mesial"] as const

export type Row = "depth" | "recession"
export const ROW_WORDS: Record<Row, string> = { depth: "Sondaje", recession: "Recesión" }

/** Un campo de la captura: la cara, la fila (sondaje o recesión) y la columna en pantalla. */
export interface Field {
  face: 0 | 1
  row: Row
  column: number
}

/** El orden en que se escribe: por cada cara, las tres profundidades y luego las tres recesiones. */
export const FIELDS: readonly Field[] = ([0, 1] as const).flatMap((face) =>
  (["depth", "recession"] as const).flatMap((row) =>
    FACES[face].typing.map((column) => ({ face, row, column })),
  ),
)

export const fieldIndex = (face: number, row: Row, column: number): number =>
  FIELDS.findIndex((field) => field.face === face && field.row === row && field.column === column)

export const siteOf = (field: Field): number => FACES[field.face].sites[field.column] ?? 0

/** «por dentro, mesial, sondaje»: cómo se nombra un campo. */
export const fieldWords = (field: Field): string =>
  `${FACES[field.face].name}, ${COLUMNS[field.column]}, ${ROW_WORDS[field.row]}`.toLowerCase()

export interface Capture {
  tooth: PeriodontalToothRecord
  cursor: number
  /** Se pulsó «−»: la próxima recesión va en negativo. */
  minus: boolean
  /** Se pulsó «+»: la próxima cifra suma 10. */
  tens: boolean
  /** El campo que se acaba de escribir: ahí van el sangrado y la supuración. */
  last: number | null
  /** Lo que se le dice al lector de pantalla tras cada tecla. */
  say: string
}

export const startCapture = (): Capture => ({
  tooth: demoMouth().find((tooth) => tooth.toothNumber === DEMO_TOOTH)!,
  cursor: 0,
  minus: false,
  tens: false,
  last: null,
  say: "",
})

export type CaptureKey =
  | { kind: "digit"; value: number }
  | { kind: "minus" | "plus" | "back" | "bleeding" | "suppuration" }
  | { kind: "arrow"; to: "left" | "right" | "up" | "down" }
  | { kind: "move"; to: number }

/** Aplica una tecla, con las reglas de la captura de la app: una cifra, un sitio, y pasa solo. */
export function applyKey(state: Capture, key: CaptureKey): Capture {
  const field = FIELDS[state.cursor]!
  const clean = { ...state, minus: false, tens: false }
  const valueAt = (at: Field) =>
    state.tooth[at.row === "depth" ? "probingDepth" : "recession"][siteOf(at)] ?? null
  const written = (at: Field, value: number | null): PeriodontalToothRecord => {
    const name = at.row === "depth" ? "probingDepth" : "recession"
    const list = [...state.tooth[name]]
    list[siteOf(at)] = value
    return { ...state.tooth, [name]: list }
  }
  const goTo = (cursor: number): Capture => ({
    ...clean,
    cursor,
    last: null,
    say: fieldWords(FIELDS[cursor]!),
  })
  switch (key.kind) {
    case "digit": {
      const magnitude = (state.tens ? 10 : 0) + key.value
      const value = field.row === "recession" && state.minus ? -magnitude : magnitude
      const max = field.row === "depth" ? PROBING_DEPTH_MAX_MM : RECESSION_MAX_MM
      if (value > max || value < RECESSION_MIN_MM)
        return {
          ...clean,
          say:
            field.row === "depth"
              ? `La profundidad va de 0 a ${PROBING_DEPTH_MAX_MM} mm`
              : `La recesión va de ${RECESSION_MIN_MM} a ${RECESSION_MAX_MM} mm`,
        }
      return {
        ...clean,
        tooth: written(field, value),
        last: state.cursor,
        cursor: Math.min(state.cursor + 1, FIELDS.length - 1),
        say: `${fieldWords(field)}: ${value} mm`,
      }
    }
    case "minus":
      if (field.row !== "recession")
        return { ...state, say: "El signo menos va solo en la recesión" }
      return {
        ...state,
        minus: !state.minus,
        say: state.minus ? "Recesión positiva" : "Recesión negativa: escribe el número",
      }
    case "plus":
      return {
        ...state,
        tens: !state.tens,
        say: state.tens ? "Sin sumar 10" : "Más 10: escribe la segunda cifra",
      }
    case "back": {
      // Con un «+10» o un «−» a la espera, solo se cancela: no borra ninguna medida.
      if (state.tens || state.minus) return { ...clean, say: "Cancelado" }
      // Como en la app: recién escrito algo, borra eso; si no, el campo actual o, vacío, el anterior.
      const cursor =
        state.last ?? (valueAt(field) === null && state.cursor > 0 ? state.cursor - 1 : state.cursor)
      const at = FIELDS[cursor]!
      return {
        ...clean,
        tooth: written(at, null),
        cursor,
        last: null,
        say: `${fieldWords(at)}: borrado`,
      }
    }
    case "move":
      return goTo(key.to)
    case "arrow": {
      // Como en la app: ↑ ↓ entre sondaje y recesión; ← → por la fila, sin salirse de ella.
      if (key.to === "up" || key.to === "down")
        return goTo(fieldIndex(field.face, key.to === "up" ? "depth" : "recession", field.column))
      const column = field.column + (key.to === "right" ? 1 : -1)
      if (column < 0 || column >= COLUMNS.length) return state
      return goTo(fieldIndex(field.face, field.row, column))
    }
    case "bleeding":
    case "suppuration": {
      const at = FIELDS[state.last ?? state.cursor]!
      const site = siteOf(at)
      const list = [...state.tooth[key.kind]]
      list[site] = !list[site]
      const word = key.kind === "bleeding" ? "sangra" : "supura"
      return {
        ...state,
        tooth: { ...state.tooth, [key.kind]: list },
        say: `${FACES[at.face].name}, ${COLUMNS[at.column]}: ${list[site] ? word : `no ${word}`}`,
      }
    }
  }
}
