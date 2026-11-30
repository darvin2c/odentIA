import { type Db, product, type SoldWarranty, storeReturnPolicy } from "@gestoria/db"
import { eq, inArray } from "drizzle-orm"
import { z } from "zod"

/**
 * La garantía, una sola cuenta (lienzo de productos, tablero 04; decisión D5). La tienda pone la suya
 * en Configuración › Cambios y devoluciones y cada producto puede decir «la de la tienda», otra
 * propia o «sin garantía». La que vale para un producto sale de `resolveWarranty`; la que vale para
 * un reclamo es la copiada en la línea vendida (`sale_order_line.warranty`). Sofi, la vitrina, la
 * ficha y la revisión de un reclamo usan las mismas palabras.
 *
 * El plazo va en ISO 8601 (`P30D`, `P18M`), como `durationOfWarranty` de Schema.org: sin inventar
 * otro formato. Un mes cuenta 30 días y un año 365 solo para comparar con los días de un reclamo.
 */

export const DURATION_PATTERN = /^P([1-9][0-9]{0,2})([DWMY])$/

/** Lo más largo que se puede prometer: 10 años. */
const MAX_DAYS = 3650

export const durationInput = z
  .string()
  .regex(DURATION_PATTERN, "Elige un plazo válido")
  .refine((value) => durationDays(value) <= MAX_DAYS, "Hasta 10 años")

type Unit = "D" | "W" | "M" | "Y"

/** Un plazo ISO 8601 en su número y su letra; nulo si no es de los que guarda gestorIA. */
export function parseDuration(iso: string | null): { amount: number; unit: Unit } | null {
  const found = iso ? DURATION_PATTERN.exec(iso) : null
  return found ? { amount: Number(found[1]), unit: found[2] as Unit } : null
}

/** El plazo en días, para comparar con los días desde la entrega. */
export function durationDays(iso: string): number {
  const parsed = parseDuration(iso)
  if (!parsed) return 0
  return parsed.amount * { D: 1, W: 7, M: 30, Y: 365 }[parsed.unit]
}

const UNIT_WORDS: Record<Unit, [string, string]> = {
  D: ["día", "días"],
  W: ["semana", "semanas"],
  M: ["mes", "meses"],
  Y: ["año", "años"],
}

/** «30 días», «3 meses», «1 año», «18 meses». */
export function durationWords(iso: string): string {
  const parsed = parseDuration(iso)
  if (!parsed) return ""
  const [one, many] = UNIT_WORDS[parsed.unit]
  return `${parsed.amount} ${parsed.amount === 1 ? one : many}`
}

/** Lo que dice la garantía de un producto: la suya, la de la tienda, o ninguna. */
export interface ProductWarranty {
  warranty: "store" | "custom" | "none"
  warrantyDuration: string | null
  warrantyCovers: string | null
}

/** Lo que dice la garantía de la tienda. */
export interface StoreWarranty {
  warranty: "custom" | "none"
  warrantyDuration: string | null
  warrantyCovers: string | null
}

/**
 * La garantía que vale: la del producto o, si dice «la de la tienda», la de la tienda. `kind` guarda
 * de dónde salió, para que la ficha diga «la de la tienda» aunque la tienda la cambie después.
 * Nulo: dice «la de la tienda» y la tienda todavía no eligió la suya (`store` nulo): sin dato, no se
 * afirma ninguna.
 */
export function resolveWarranty(
  product: ProductWarranty,
  store: StoreWarranty | null,
): SoldWarranty | null {
  if (product.warranty === "none") return { kind: "none", duration: null, covers: null }
  if (product.warranty === "store" && !store) return null
  const source = product.warranty === "custom" ? product : store!
  const duration = source.warranty === "none" ? null : source.warrantyDuration
  return {
    kind: product.warranty,
    duration,
    covers: duration ? source.warrantyCovers?.trim() || null : null,
  }
}

/** Sin plazo no hay garantía que decir: «sin garantía» y una «de la tienda» sin garantía lo son. */
export const hasWarranty = (
  warranty: SoldWarranty | null,
): warranty is SoldWarranty & { duration: string } => !!warranty?.duration

const FAULT_LEAD = /^(falla|fallas|defecto|defectos)\b/i

/** «Fallas de fábrica. No golpes ni agua.» → lo que sigue a «por» y lo que se dice aparte. */
function splitCovers(covers: string | null): { lead: string | null; rest: string | null } {
  const text = covers?.trim()
  if (!text) return { lead: null, rest: null }
  const end = text.search(/[.!?](\s|$)/)
  const first = (end === -1 ? text : text.slice(0, end)).trim()
  const tail = end === -1 ? "" : text.slice(end + 1).trim()
  if (FAULT_LEAD.test(first))
    return { lead: first.charAt(0).toLowerCase() + first.slice(1), rest: tail || null }
  return { lead: null, rest: text }
}

const sentence = (text: string) => (/[.!?]$/.test(text) ? text : `${text}.`)

/** «18 meses por fallas de fábrica»; «18 meses» sin cobertura; «Sin garantía» si no hay. */
export function warrantyWords(warranty: SoldWarranty | null): string {
  if (!warranty) return "La tienda aún no eligió su garantía"
  if (!hasWarranty(warranty)) return "Sin garantía"
  const duration = durationWords(warranty.duration)
  const { lead, rest } = splitCovers(warranty.covers)
  if (lead) return `${duration} por ${lead}`
  return rest ? `${duration} (${rest.replace(/\.+$/, "")})` : duration
}

/** «30 días, fallas de fábrica»: el plazo y lo que cubre, para la línea de la ficha; nulo sin garantía. */
export function warrantyDetail(warranty: SoldWarranty | null): string | null {
  if (!hasWarranty(warranty)) return null
  return [durationWords(warranty.duration), warranty.covers?.trim().replace(/\.+$/, "")]
    .filter(Boolean)
    .join(", ")
}

/**
 * La línea de la ficha: «La de la tienda (30 días, fallas de fábrica)», «Otra para este producto
 * (18 meses)» o «Sin garantía».
 */
export function warrantyLine(warranty: SoldWarranty | null): string {
  if (!warranty) return "La tienda aún no eligió su garantía"
  const detail = warrantyDetail(warranty)
  if (!detail) return "Sin garantía"
  return warranty?.kind === "store"
    ? `La de la tienda (${detail})`
    : `Otra para este producto (${detail})`
}

/**
 * Lo que Sofi le dice a la clienta: lo que está escrito, tal cual, y nunca otra cosa. Un producto sin
 * garantía lo dice sin prometer nada.
 */
export function sofiWarrantyWords(warranty: SoldWarranty | null): string {
  if (!warranty)
    return "La tienda no ha puesto la garantía de este producto: no prometas ninguna, di que lo consultas con la tienda."
  if (!hasWarranty(warranty)) return "Este producto se vende sin garantía."
  const { lead, rest } = splitCovers(warranty.covers)
  const head = `Sí: ${durationWords(warranty.duration)}${lead ? ` por ${lead}` : ""}.`
  return rest ? `${head} ${sentence(rest)}` : head
}

/** La línea de la vitrina: «Garantía: 18 meses»; nada si el producto no tiene. */
export function storefrontWarranty(warranty: SoldWarranty | null): string | null {
  return hasWarranty(warranty) ? `Garantía: ${durationWords(warranty.duration)}` : null
}

/**
 * La garantía de un reclamo por falla: el plazo que vale, en días, o nulo si lo vendido no tenía
 * garantía. Un pedido anterior a la garantía única no trae copia: quien llama usa la de la tienda.
 */
export function claimDays(warranty: SoldWarranty | null): number | null {
  if (!warranty) return null
  return warranty.duration ? durationDays(warranty.duration) : 0
}

/**
 * La garantía que se propone a una tienda al armar su política (la recomendada). Solo es una
 * sugerencia del formulario: mientras la tienda no guarde la suya, ninguna pantalla afirma garantía.
 */
export const DEFAULT_STORE_WARRANTY: StoreWarranty = {
  warranty: "custom",
  warrantyDuration: "P3M",
  warrantyCovers: "Fallas de fábrica.",
}

/** La garantía que eligió la tienda; nula si todavía no eligió (no se afirma ninguna). */
export async function storeWarrantyIn(tx: Db, storeId: string): Promise<StoreWarranty | null> {
  const [row] = await tx
    .select({
      warranty: storeReturnPolicy.warranty,
      warrantyDuration: storeReturnPolicy.warrantyDuration,
      warrantyCovers: storeReturnPolicy.warrantyCovers,
    })
    .from(storeReturnPolicy)
    .where(eq(storeReturnPolicy.storeId, storeId))
  return row ?? null
}

/**
 * La garantía que vale hoy para cada producto, lista para copiarse en la línea vendida al anotar el
 * pedido: cambiarla después no toca lo ya vendido. Un producto sin dato no aparece: no se copia nada.
 */
export async function warrantiesIn(
  tx: Db,
  storeId: string,
  productIds: string[],
): Promise<Map<string, SoldWarranty>> {
  const ids = [...new Set(productIds)]
  if (ids.length === 0) return new Map()
  const [store, rows] = await Promise.all([
    storeWarrantyIn(tx, storeId),
    tx
      .select({
        id: product.id,
        warranty: product.warranty,
        warrantyDuration: product.warrantyDuration,
        warrantyCovers: product.warrantyCovers,
      })
      .from(product)
      .where(inArray(product.id, ids)),
  ])
  // Sin garantía de la tienda y con «la de la tienda»: no se copia nada (sin dato).
  const resolved = new Map<string, SoldWarranty>()
  for (const row of rows) {
    const warranty = resolveWarranty(row, store)
    if (warranty) resolved.set(row.id, warranty)
  }
  return resolved
}
