import type { IndustryValue } from "@gestoria/db"
import { toPlain } from "@odentia/text-format"
import type { TemplateField } from "./industries.js"
import { valueText } from "./sofi/product-sheet.js"

/*
 * Lo que la tienda escribió del producto, en la vitrina (lienzo «La ficha del producto y la
 * vitrina», tablero 07): cada dato en un solo lugar.
 *
 * - Cómo calza: una línea bajo las tallas, donde se decide.
 * - La guía de tallas: una tabla, en la hoja que abre «Guía de tallas» junto a las tallas.
 * - Cuidados: «Cómo se limpia» o «Cuidado», cada renglón un punto.
 * - Detalles: lo demás que la tienda llenó, también lo que agregó con su nombre.
 *
 * Una sección sin nada no sale; lo que dice «No aplica», tampoco.
 */

/** Los datos de cómo calza: van bajo las tallas. */
const FIT_KEYS = new Set(["horma", "ancho", "calce"])
/** Los cuidados: van en «Cuidados». */
const CARE_KEYS = new Set(["limpia", "cuidado"])

export interface SizeGuide {
  /** Las tallas, en el orden del producto. */
  sizes: string[]
  /** Una fila por medida («Plantilla», «Pecho», «Largo»), con su unidad. */
  rows: { label: string; unit: string | null; values: (number | null)[] }[]
}

export interface ShowcaseSections {
  fit: string | null
  sizeGuide: SizeGuide | null
  care: string[]
  details: { label: string; value: string }[]
}

/** «Calza normal: pide tu talla de siempre.» y «Pie ancho: una talla más.», como se decide. */
function fitLine(field: TemplateField, value: string): string {
  if (field.key === "horma") {
    if (value === "Normal") return "Calza normal: pide tu talla de siempre."
    if (value === "Chico") return "Calza chico: pide una talla más."
    if (value === "Grande") return "Calza grande: pide una talla menos."
  }
  if (field.key === "ancho")
    return value === "Una talla más"
      ? "Pie ancho: una talla más."
      : "Pie ancho: tu talla de siempre."
  return `${field.label}: ${value.toLowerCase()}.`
}

const shortLabel = (label: string) =>
  label.replace(/^Largo de la plantilla$/, "Plantilla").replace(/ de la prenda por talla$/, "")

export function showcaseSections(
  template: TemplateField[],
  data: Record<string, IndustryValue>,
  sizes: string[],
): ShowcaseSections {
  const fit: string[] = []
  const care: string[] = []
  const details: { label: string; value: string }[] = []
  const rows: SizeGuide["rows"] = []
  for (const field of template) {
    const raw = data[field.key]
    if (raw === undefined || raw === null) continue
    if (typeof raw === "object" && "noAplica" in raw) continue
    if (field.type === "by_size" && typeof raw === "object" && !Array.isArray(raw)) {
      const map = raw as Record<string, number>
      if (sizes.some((s) => typeof map[s] === "number"))
        rows.push({
          label: shortLabel(field.label),
          unit: field.unit ?? null,
          values: sizes.map((s) => (typeof map[s] === "number" ? map[s] : null)),
        })
      continue
    }
    if (field.type === "table" && typeof raw === "object" && !Array.isArray(raw)) {
      const map = raw as Record<string, (number | null)[]>
      ;(field.columns ?? []).forEach((column, i) => {
        const values = sizes.map((s) => {
          const cell = map[s]?.[i]
          return typeof cell === "number" ? cell : null
        })
        if (values.some((v) => v !== null))
          rows.push({ label: column, unit: field.unit ?? null, values })
      })
      continue
    }
    const value = valueText(field, raw)
    if (!value?.trim()) continue
    if (FIT_KEYS.has(field.key) && field.type === "option") fit.push(fitLine(field, value))
    else if (CARE_KEYS.has(field.key) && field.type === "text")
      care.push(
        ...toPlain(value, { lists: "none", dropStrike: false })
          .split("\n")
          .map((line) => line.trim())
          .filter(Boolean),
      )
    else if (field.type === "text")
      details.push({
        label: field.label,
        value: toPlain(value, { lists: "none" }).replace(/\n+/g, " · "),
      })
    else details.push({ label: field.label, value })
  }
  return {
    fit: fit.length ? fit.join(" ") : null,
    sizeGuide: rows.length && sizes.length ? { sizes, rows } : null,
    care,
    details,
  }
}
