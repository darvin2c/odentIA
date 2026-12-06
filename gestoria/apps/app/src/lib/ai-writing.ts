import type { Proposal } from "./ai"
import type { Proposed } from "./new-product"

/**
 * La IA escribiendo (lienzo «Catálogo, todos saben lo que falta», tablero 07): la IA responde todo
 * junto, y la pantalla lo llena campo por campo, en el orden en que se ven, apenas llega. Aquí va
 * lo que no es de React: qué pasos hay, cómo se aplica cada uno y cómo se suman las propuestas de
 * una segunda mirada a las que ya estaban.
 */

/** Cada paso es un campo de «Producto nuevo», en el orden de la página. */
export type FillStep =
  | "name"
  | "category"
  | "industry"
  | "description"
  | "colors"
  | `answer:${string}`

/** Los pasos que esta respuesta llena, en el orden de la página. */
export function fillSteps(proposed: Proposed): FillStep[] {
  const steps: FillStep[] = []
  if (proposed.name) steps.push("name")
  if (proposed.category) steps.push("category")
  if (proposed.industry) steps.push("industry")
  if (proposed.description) steps.push("description")
  if (proposed.colors.length) steps.push("colors")
  for (const key of Object.keys(proposed.fields)) steps.push(`answer:${key}`)
  return steps
}

/** Solo lo de un paso: lo demás queda como ausente, para llenar un campo a la vez. */
export function onlyStep(proposed: Proposed, step: FillStep): Proposed {
  return {
    name: step === "name" ? proposed.name : null,
    category: step === "category" ? proposed.category : null,
    industry: step === "industry" ? proposed.industry : null,
    description: step === "description" ? proposed.description : null,
    colors: step === "colors" ? proposed.colors : [],
    fields: step.startsWith("answer:")
      ? Object.fromEntries(
          Object.entries(proposed.fields).filter(([key]) => `answer:${key}` === step),
        )
      : {},
    questions: {},
  }
}

/**
 * Las propuestas de una segunda mirada se suman a las que seguían esperando: lo que la nueva mirada
 * dice de un campo reemplaza lo de antes, y lo que no menciona queda como estaba («Lo que ya estaba
 * queda igual»).
 */
export function mergeProposals(before: Proposal[], now: Proposal[]): Proposal[] {
  const fields = new Set(now.map((p) => p.field))
  return [...before.filter((p) => !fields.has(p.field)), ...now]
}

/** El orden de la ficha: lo primero que se ve, primero. */
const SHEET_ORDER = [
  "name",
  "category",
  "industry",
  "tagline",
  "description",
  "occasions",
  "keywords",
  "color",
  "field",
  "question",
  "group",
  "new_type",
]

/** Las propuestas de la ficha, en el orden en que se llenan. */
export function inSheetOrder<T extends { kind: string }>(proposals: T[]): T[] {
  const at = (kind: string) => {
    const i = SHEET_ORDER.indexOf(kind)
    return i < 0 ? SHEET_ORDER.length : i
  }
  return [...proposals].sort((a, b) => at(a.kind) - at(b.kind))
}

/** Lo que se dice de la tanda: «Ya van 3 de 5.». */
export function progressLine(total: number, left: number) {
  return `Ya van ${Math.max(0, total - left)} de ${total}.`
}
