import { type PriceAlert, priceAlert, promotionAlert } from "../../../api/src/precio-aviso"
import { cellKey, type Draft, type DraftPromotion, type Sheet, sameText } from "./ficha"
import { money } from "./tienda"

/**
 * El aviso de un precio bajo el mínimo o bajo el costo en la ficha, mientras se escribe (ADR 0207,
 * decisión del 28 nov). La cuenta es la del servidor (`apps/api/src/precio-aviso.ts`, la misma de
 * `POST /simular`), importada tal cual: aquí solo qué precios mira y cómo se dice. Solo avisa:
 * el precio se guarda igual.
 */

export { type PriceAlert, priceAlert }

/** Contra qué se compara: el mínimo (no en liquidación) y el costo solo si quien mira lo ve. */
export interface Floors {
  minPriceCents: number | null
  costCents: number | null
}

export function floorsOf(draft: Draft, sheet: Sheet, costs: boolean): Floors {
  return {
    minPriceCents: draft.status?.kind === "liquidacion" ? null : draft.minPriceCents,
    costCents: costs ? sheet.lastCostCents : null,
  }
}

/**
 * Los precios de las variantes que alcanza una promoción, del borrador: de todo el producto, de
 * un color (fila) o de una talla (columna). Sin cuadrícula, con las variantes guardadas.
 */
export function coveredPrices(draft: Draft, sheet: Sheet, promo: DraftPromotion): number[] {
  const grid = draft.grid
  const scope = promo.scope
  if (grid && (scope === null || scope.axis !== null)) {
    const prices: number[] = []
    for (const row of grid.rows)
      for (const column of grid.columns) {
        if (scope?.axis === "rows" && !sameText(row.value, scope.value)) continue
        if (scope?.axis === "columns" && !sameText(column.value, scope.value)) continue
        const cell = grid.cells[cellKey(row.id, column.id)]
        if (cell) prices.push(cell.priceCents ?? draft.listPriceCents)
      }
    return prices.length ? prices : [draft.listPriceCents]
  }
  const variants = sheet.variants.filter(
    (v) => !scope || sameText(v.optionValues[scope.index] ?? "", scope.value),
  )
  return variants.length
    ? variants.map((v) => v.priceCents ?? draft.listPriceCents)
    : [draft.listPriceCents]
}

export function promotionAlertOf(
  draft: Draft,
  sheet: Sheet,
  promo: DraftPromotion,
  floors: Floors,
): PriceAlert | null {
  return promotionAlert(promo.percentOff, coveredPrices(draft, sheet, promo), floors)
}

/**
 * El aviso en palabras: el hecho y lo que pasa, sin frenar. `subject` dice de qué precio se
 * habla («Queda», «Con ella, la variante más barata queda»).
 */
export function alertText(alert: PriceAlert, currency: string, subject = "Queda"): string {
  const fmt = (cents: number) => money(cents, currency)
  return alert.kind === "costo"
    ? `${subject} ${fmt(alert.belowCents)} bajo el costo (${fmt(alert.costCents)}): a ese precio vendes a pérdida.`
    : `${subject} ${fmt(alert.belowCents)} bajo el mínimo (${fmt(alert.minPriceCents)}): se vende a ese precio y Sofi no rebaja más.`
}
