/**
 * Lo que dicen las demos del odontograma y del periodontograma sale de las reglas de la app: las
 * siglas, los colores, el diagnóstico propuesto, la captura y la clasificación.
 */
import { findingColor, findingDefinition, validateFinding } from "@odentia/dental"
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
  siteOf,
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
    expect(findingWords(11, "caries").text).toBe("Caries de dentina en incisal")
  })

  it("lo anotado no se contradice: ausente quita lo demás y tocar otra vez lo quita", () => {
    expect(toggleFinding(["caries", "endodoncia"], "ausente")).toEqual(["ausente"])
    expect(toggleFinding(["ausente"], "implante")).toEqual(["implante"])
    expect(toggleFinding(["implante"], "corona")).toEqual(["implante", "corona"])
    expect(toggleFinding(["caries"], "restauracion")).toEqual(["restauracion"])
    expect(toggleFinding(["endodoncia", "corona"], "corona")).toEqual(["endodoncia"])
  })
})

describe("el periodontograma que se escribe", () => {
  const start = (): Capture => ({
    tooth: demoMouth()[2]!,
    cursor: 0,
    minus: false,
    tens: false,
    last: null,
  })
  const type = (capture: Capture, ...keys: CaptureKey[]) => keys.reduce(applyKey, capture)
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
    expect(summarizePeriodontal(teeth, []).worstInterdentalLoss).toMatchObject({
      value: 7,
      toothNumber: 16,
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

  it("S marca el sitio recién escrito y ⌫ borra", () => {
    const typed = type(start(), digit(5), { kind: "suppuration" })
    expect(typed.tooth.suppuration[siteOf(FIELDS[0]!)]).toBe(true)
    const erased = type(start(), digit(5), { kind: "move", to: 0 }, { kind: "back" })
    expect(erased.tooth.probingDepth[siteOf(FIELDS[0]!)]).toBeNull()
  })
})
