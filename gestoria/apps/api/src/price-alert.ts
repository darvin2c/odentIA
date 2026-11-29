/**
 * El aviso de un precio que pone la tienda (ADR 0207, decisión del 28 nov): una promoción (de todo
 * el producto, de un color o de una talla), el precio por cantidad, el de revendedora o el de una
 * variante pueden quedar bajo el mínimo o bajo el costo, y se guardan igual. El mínimo es el piso
 * de lo que negocia Sofi (`floorUnitCents` de `pricing.ts`); lo que la tienda pone a propósito solo
 * se avisa, sin frenar ni pedir pasos.
 *
 * Es la única cuenta del aviso: la usan el servidor (`pricing.ts`, `POST /simular`) y la ficha
 * (`apps/app/src/product/`), que lo importa de aquí para avisar mientras se escribe. Por eso no
 * importa nada: corre igual en el navegador.
 */

export type PriceAlert =
  /** Bajo lo que costó: solo con el costo, que llega solo a quien tiene `costs.view`. */
  | { kind: "costo"; belowCents: number; costCents: number }
  /** Bajo el mínimo: Sofi vende a ese precio y no rebaja más. */
  | { kind: "minimo"; belowCents: number; minPriceCents: number }

/**
 * Si un precio unitario queda bajo el costo o bajo el mínimo; null si no. Bajo los dos, dice el
 * costo (vender a pérdida pesa más). Sin costo (`costCents` null: quien mira no ve costos o no hay
 * entradas con costo) nunca dice «costo», así el aviso no deja adivinar lo que costó. En
 * liquidación no hay mínimo: se pasa `minPriceCents` null.
 */
export function priceAlert(
  unitCents: number,
  floors: { minPriceCents: number | null; costCents: number | null },
): PriceAlert | null {
  const { minPriceCents, costCents } = floors
  if (costCents !== null && unitCents < costCents)
    return { kind: "costo", belowCents: costCents - unitCents, costCents }
  if (minPriceCents !== null && unitCents < minPriceCents)
    return { kind: "minimo", belowCents: minPriceCents - unitCents, minPriceCents }
  return null
}

/** Un precio con un porcentaje menos (la promoción, el combo), redondeado a la unidad menor. */
export function percentOffCents(listUnitCents: number, percent: number): number {
  return Math.round((listUnitCents * (100 - percent)) / 100)
}

/**
 * El aviso de una promoción: el de la variante que queda más barata con ella (las que alcanza
 * son de todo el producto, de su color o de su talla). Si no alcanza a ninguna, no avisa.
 */
export function promotionAlert(
  percentOff: number,
  coveredUnitCents: number[],
  floors: { minPriceCents: number | null; costCents: number | null },
): PriceAlert | null {
  if (coveredUnitCents.length === 0) return null
  return priceAlert(percentOffCents(Math.min(...coveredUnitCents), percentOff), floors)
}
