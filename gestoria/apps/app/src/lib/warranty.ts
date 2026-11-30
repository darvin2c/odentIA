/**
 * La garantía en la pantalla (lienzo de productos, tablero 04; decisión D5). El servidor la resuelve
 * y la dice (`apps/api/src/warranty.ts`); aquí solo se eligen los plazos y se dice lo que se va
 * escribiendo. El plazo va en ISO 8601 (`P30D`, `P18M`, `P1Y`), como `durationOfWarranty` de
 * Schema.org.
 */

/** La garantía de un producto: la de la tienda, una propia o ninguna. */
export interface ProductWarranty {
  kind: "store" | "custom" | "none"
  duration: string | null
  covers: string | null
}

export type DurationUnit = "D" | "M" | "Y"

export const UNIT_OPTIONS: { value: DurationUnit; label: string }[] = [
  { value: "D", label: "días" },
  { value: "M", label: "meses" },
  { value: "Y", label: "años" },
]

/** Los plazos que se eligen de un toque; cualquier otro va en «Otro». */
export const DURATION_PRESETS = [
  { value: "P7D", label: "7 días" },
  { value: "P30D", label: "30 días" },
  { value: "P3M", label: "3 meses" },
  { value: "P6M", label: "6 meses" },
  { value: "P1Y", label: "1 año" },
]

/** Hasta 10 años (lo mismo que acepta el servidor). */
export const MAX_DAYS = 3650

/** Un plazo ISO 8601 en su número y su unidad; las semanas pasan a días. */
export function parseDuration(iso: string | null): { amount: number; unit: DurationUnit } | null {
  const found = iso ? /^P([1-9][0-9]{0,2})([DWMY])$/.exec(iso) : null
  if (!found) return null
  const amount = Number(found[1])
  return found[2] === "W"
    ? { amount: amount * 7, unit: "D" }
    : { amount, unit: found[2] as DurationUnit }
}

export const durationOf = (amount: number, unit: DurationUnit) => `P${amount}${unit}`

/** El plazo en días, para saber si cabe en lo que acepta el servidor. */
export function durationDays(amount: number, unit: DurationUnit): number {
  return amount * { D: 1, M: 30, Y: 365 }[unit]
}

const WORDS: Record<DurationUnit, [string, string]> = {
  D: ["día", "días"],
  M: ["mes", "meses"],
  Y: ["año", "años"],
}

/** «30 días», «3 meses», «1 año», «18 meses». */
export function durationLabel(iso: string | null): string {
  const parsed = parseDuration(iso)
  if (!parsed) return ""
  const [one, many] = WORDS[parsed.unit]
  return `${parsed.amount} ${parsed.amount === 1 ? one : many}`
}

/**
 * La línea de la ficha, con lo que se está eligiendo: «La de la tienda (30 días, fallas de
 * fábrica)», «Otra para este producto (18 meses)» o «Sin garantía». `store` es lo que dice la de la
 * tienda («30 días, fallas de fábrica») o nulo si la tienda no da.
 */
export function warrantyLine(
  warranty: ProductWarranty,
  store: string | null,
  storeChosen = true,
): string {
  if (warranty.kind === "none") return "Sin garantía"
  if (warranty.kind === "store")
    return store
      ? `La de la tienda (${store})`
      : storeChosen
        ? "Sin garantía"
        : "La tienda aún no eligió su garantía"
  const detail = [durationLabel(warranty.duration), warranty.covers?.trim().replace(/\.+$/, "")]
    .filter(Boolean)
    .join(", ")
  return detail ? `Otra para este producto (${detail})` : "Otra para este producto"
}

/** Lo que cambió en el historial, corto: «la de la tienda», «18 meses», «sin garantía». */
export function warrantyShort(value: unknown): string {
  const w = value as Partial<ProductWarranty> | null
  if (!w || w.kind === "none") return "sin garantía"
  if (w.kind === "store") return "la de la tienda"
  return durationLabel(w.duration ?? null) || "otra para este producto"
}

/**
 * Lo que dice la garantía de la tienda («30 días, fallas de fábrica»), a partir de su política de
 * cambios y devoluciones; nulo si la tienda aún no la eligió o no da (no se afirma una garantía que
 * la tienda no escogió).
 */
export function storeWarrantyDetail(
  policy: { warranty: "custom" | "none"; warrantyDuration: string | null; warrantyCovers: string | null },
  saved: boolean,
): string | null {
  if (!saved || policy.warranty !== "custom") return null
  return (
    [durationLabel(policy.warrantyDuration), policy.warrantyCovers?.trim().replace(/\.+$/, "")]
      .filter(Boolean)
      .join(", ") || null
  )
}
