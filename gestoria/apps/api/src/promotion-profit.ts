/** Distribuye una sola vez la tarifa de envío cubierta entre las promociones del pedido. */
export function allocateCoveredShipping(
  coveredCents: number,
  salesByPromotion: ReadonlyMap<string, number>,
): Map<string, number> {
  const shares = new Map<string, number>()
  const sales = [...salesByPromotion].filter(([, cents]) => cents > 0)
  const total = sales.reduce((sum, [, cents]) => sum + BigInt(cents), 0n)
  if (total === 0n || coveredCents === 0) return shares
  // En empate, el id mantiene estable a quién se atribuye el último céntimo.
  sales.sort(([a, left], [b, right]) => right - left || a.localeCompare(b))
  let remainder = coveredCents
  for (const [id, cents] of sales) {
    const share = Number((BigInt(coveredCents) * BigInt(cents)) / total)
    shares.set(id, share)
    remainder -= share
  }
  const [largest] = sales[0]!
  shares.set(largest, shares.get(largest)! + remainder)
  return shares
}
