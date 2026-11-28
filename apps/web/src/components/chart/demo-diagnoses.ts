// El título oficial de cada código que propone el odontograma que se toca. Solo en el servidor: la
// isla recibe estos dos, no la lista entera.
import cie10 from "../../lib/guides/cie10-odontologia.json"
import { DEMO_FINDINGS } from "./demo-findings"

const codes = new Set(Object.values(DEMO_FINDINGS).map((finding) => finding.diagnosis))

export const DEMO_DIAGNOSES: Record<string, string> = Object.fromEntries(
  cie10.codes.filter((item) => codes.has(item.code)).map((item) => [item.code, item.title]),
)
