/**
 * Lo que dicen las demos del odontograma y del periodontograma sale de las reglas de la app: las
 * siglas, los colores, el diagnóstico propuesto, la captura y la clasificación.
 */
import {
  activeFindingsAsOf,
  findingColor,
  findingDefinition,
  validateFinding,
} from "@odentia/dental"
import {
  periodontalClassificationShort,
  proposePeriodontalClassification,
  summarizePeriodontal,
} from "@odentia/dental/periodontal"
import { describe, expect, it } from "vitest"
import cie10 from "../../lib/guides/cie10-odontologia.json"
import {
  DEMO_FINDINGS,
  DEMO_KINDS,
  EXAMPLE_MOUTH,
  entriesOfTooth,
  findingWords,
  siglasOf,
  toggleFinding,
} from "./demo-findings"
import {
  applyKey,
  type Capture,
  type CaptureKey,
  DEMO_AGE,
  DEMO_INPUTS,
  demoMouth,
  FIELDS,
  fieldWords,
  siteOf,
  startCapture,
} from "./perio-demo-data"

describe("el odontograma que se toca", () => {
  it("cada hallazgo es uno que la app acepta, en cualquier pieza", () => {
    for (const tooth of [11, 16, 26, 36, 41, 48])
      for (const kind of DEMO_KINDS)
        for (const entry of entriesOfTooth(tooth, [kind])) {
          expect(findingDefinition(entry.condition), kind).toBeDefined()
          expect(
            validateFinding(
              {
                toothNumber: tooth,
                condition: entry.condition,
                surfaces: entry.surface ? [entry.surface] : undefined,
                details: entry.details,
              },
              { strictVariants: true },
            ),
            `${tooth} ${kind}`,
          ).toEqual([])
        }
  })

  it("las siglas y los colores son los de la norma", () => {
    expect(Object.fromEntries(DEMO_KINDS.map((kind) => [kind, siglasOf(36, [kind])]))).toEqual({
      caries: "CD",
      restauracion: "R",
      corona: "CMC",
      ausente: "DEX",
      endodoncia: "TC",
      implante: "IMP",
    })
    for (const kind of DEMO_KINDS) {
      const [entry] = entriesOfTooth(36, [kind])
      expect(findingColor(entry!), kind).toBe(findingWords(36, kind).red ? "red" : "blue")
    }
    expect(siglasOf(11, EXAMPLE_MOUTH[11]!)).toBe("TC · CMC")
  })

  it("los diagnósticos propuestos están en la lista oficial, y la cara se nombra según la pieza", () => {
    for (const { diagnosis } of Object.values(DEMO_FINDINGS))
      if (diagnosis)
        expect(
          cie10.codes.some((item) => item.code === diagnosis),
          diagnosis,
        ).toBe(true)
    expect(findingWords(36, "caries").text).toBe("Caries de dentina en oclusal")
    expect(findingWords(11, "caries").text).toBe("Caries de dentina en mesial")
  })

  it("anotar uno no quita los demás, como en la app, y tocar otra vez lo quita", () => {
    expect(toggleFinding(["caries"], "restauracion")).toEqual(["caries", "restauracion"])
    expect(toggleFinding(["endodoncia", "corona"], "caries")).toEqual([
      "endodoncia",
      "corona",
      "caries",
    ])
    expect(toggleFinding(["endodoncia", "corona"], "corona")).toEqual(["endodoncia"])
    // Ninguno de los seis reemplaza a otro en la app: solo se juntan en la misma pieza.
    const family = DEMO_KINDS.map((kind) => DEMO_FINDINGS[kind].condition)
    expect(new Set(family).size).toBe(DEMO_KINDS.length)
    const history = DEMO_KINDS.map((kind, index) => ({
      ...entriesOfTooth(36, [kind])[0]!,
      createdAt: new Date(2026, 0, index + 1),
    }))
    expect(activeFindingsAsOf(history as never).length).toBe(DEMO_KINDS.length)
  })
})

describe("el periodontograma que se escribe", () => {
  const start = startCapture
  const type = (capture: Capture, ...keys: CaptureKey[]) => keys.reduce(applyKey, capture)
  const at = (capture: Capture) => fieldWords(FIELDS[capture.cursor]!)
  const digit = (value: number): CaptureKey => ({ kind: "digit", value })

  it("la propuesta del ejemplo sale de las reglas de la app", () => {
    const teeth = demoMouth()
    const proposal = proposePeriodontalClassification(
      teeth,
      [],
      DEMO_INPUTS,
      DEMO_AGE,
      teeth.length,
      null,
    )
    expect(periodontalClassificationShort(proposal)).toBe("Estadio III · Grado B · Localizada")
    // La boca del ejemplo trae una recesión en negativo: la app no tiene nada que avisar.
    expect(proposal.warnings).toEqual([])
    expect(summarizePeriodontal(teeth, []).worstInterdentalLoss).toMatchObject({
      value: 7,
      toothNumber: 26,
    })
  })

  it("cada cifra va a su sitio y pasa sola; «+» suma 10 y «−» solo vale en la recesión", () => {
    expect(start().tooth.toothNumber).toBe(16)
    const typed = type(start(), digit(4), { kind: "plus" }, digit(2), digit(3))
    expect(typed.cursor).toBe(3)
    expect(FIELDS.slice(0, 3).map((field) => typed.tooth.probingDepth[siteOf(field)])).toEqual([
      4, 12, 3,
    ])
    expect(type(start(), { kind: "minus" }).minus).toBe(false)
    const recession = type(typed, { kind: "minus" }, digit(2))
    expect(recession.tooth.recession[siteOf(FIELDS[3]!)]).toBe(-2)
  })

  it("la 16 empieza sin sondear: ⌫ borra lo recién escrito y S marca el sangrado", () => {
    expect(start().tooth.probingDepth.every((depth) => depth === null)).toBe(true)
    const wrong = type(start(), digit(7), digit(8), { kind: "back" }, digit(3))
    expect(FIELDS.slice(0, 2).map((field) => wrong.tooth.probingDepth[siteOf(field)])).toEqual([
      7, 3,
    ])
    const bled = type(start(), digit(7), { kind: "bleeding" })
    expect(bled.tooth.bleeding[siteOf(FIELDS[0]!)]).toBe(true)
    expect(bled.say).toBe("Por fuera, Distal: sangra")
  })

  it("S marca el sitio recién escrito y ⌫ borra", () => {
    const typed = type(start(), digit(5), { kind: "suppuration" })
    expect(typed.tooth.suppuration[siteOf(FIELDS[0]!)]).toBe(true)
    const erased = type(start(), digit(5), { kind: "move", to: 0 }, { kind: "back" })
    expect(erased.tooth.probingDepth[siteOf(FIELDS[0]!)]).toBeNull()
  })

  it("al corregir lo ya escrito, ⌫ borra lo recién escrito y no lo de adelante", () => {
    const written = type(start(), digit(4), digit(3), { kind: "move", to: 0 }, digit(9))
    const erased = type(written, { kind: "back" })
    expect(FIELDS.slice(0, 2).map((field) => erased.tooth.probingDepth[siteOf(field)])).toEqual([
      null, 3,
    ])
  })

  it("la 16 se escribe como en la app: por fuera de distal a mesial y por dentro de mesial a distal", () => {
    // Los sitios en el orden en que se escriben: DV, V, MV y por dentro MP, P, DP.
    const depths = FIELDS.filter((field) => field.row === "depth").map(siteOf)
    expect(depths).toEqual([2, 1, 0, 3, 4, 5])
    expect(at(start())).toBe("por fuera, distal, sondaje")
    expect(at(type(start(), { kind: "move", to: 6 }))).toBe("por dentro, mesial, sondaje")
  })

  it("las flechas van por la fila y entre sondaje y recesión, sin saltar de cara", () => {
    const centre = type(start(), { kind: "arrow", to: "right" })
    expect(at(centre)).toBe("por fuera, centro, sondaje")
    expect(at(type(centre, { kind: "arrow", to: "up" }))).toBe("por fuera, centro, sondaje")
    expect(at(type(centre, { kind: "arrow", to: "down" }))).toBe("por fuera, centro, recesión")
    expect(at(type(start(), { kind: "arrow", to: "left" }))).toBe("por fuera, distal, sondaje")
  })

  it("lo que no cabe se dice, y ⌫ con «+10» a la espera no borra nada", () => {
    const tooBig = type(start(), { kind: "plus" }, digit(6))
    expect(tooBig.say).toBe("La profundidad va de 0 a 15 mm")
    expect(tooBig.tooth).toEqual(start().tooth)
    const cancelled = type(start(), { kind: "plus" }, { kind: "back" })
    expect(cancelled.tens).toBe(false)
    expect(cancelled.tooth).toEqual(start().tooth)
  })
})
