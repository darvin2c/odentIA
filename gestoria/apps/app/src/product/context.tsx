import { createContext, useContext } from "react"
import type { MovementKind } from "../inventory"
import type { MyStore } from "../lib/api"
import type { Draft, IndustryTemplate, Sheet } from "../lib/product"
import type { ProductSheetStore, SaveStatus } from "./draft"
import type { SheetForm } from "./sheet-form"

/** Lo que comparten las tarjetas de la ficha: la ficha guardada, el borrador y quién la mira. */
export interface Ficha {
  store: MyStore
  sheet: Sheet
  base: Draft
  draft: Draft
  errors: Record<string, string>
  /** Cambia la ficha (`configuracion`): Dueño y Administrador. */
  edit: boolean
  /** Ve lo que costó (`costs.view`): a Ventas ni se le dibuja. */
  costs: boolean
  /** La plantilla del rubro del producto (o la de calzado para nombrar filas y columnas). */
  industry: IndustryTemplate | null
  change: ProductSheetStore["change"]
  /** El formulario de la ficha (`useSheetForm`): sus campos hablan con `ProductSheetStore`. */
  form: SheetForm
  status: SaveStatus
  /** El motivo para bajar el stock (ADR 0206): con él se guarda la cuadrícula. */
  setReason: (reason: string) => void
  /** Cómo se cuentan sus unidades: «pares» y «par», o «unidades». */
  unit: string
  unitOne: string
  /** Abre el formulario de movimiento del kardex (compra, ajuste o corregir costo). */
  openMovement: (kind?: MovementKind) => void
}

export const ProductSheetContext = createContext<Ficha | null>(null)

export function useProductSheetContext(): Ficha {
  const value = useContext(ProductSheetContext)
  if (!value) throw new Error("Fuera de la ficha")
  return value
}
