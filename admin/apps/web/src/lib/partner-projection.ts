/**
 * La cuenta de ejemplo de «Mis ganancias»: cuánto ganaría un partner mes a mes si vende
 * `sellsPerMonth` clientes cada mes y trae `recruits` partners que venden `RECRUIT_SELLS`
 * al mes. Solo cuenta a los partners que trae directamente (primer nivel) para que sea simple.
 * Todo en centavos y en basis points (10000 = 100 %); no promete nada, solo ilustra.
 */
export const RECRUIT_SELLS_PER_MONTH = 2

export interface ProjectionInput {
  priceCents: number
  sellsPerMonth: number
  recruits: number
  /** Porcentaje del primer pago que gana quien vende, en bps. */
  firstPaymentBps: number
  /** Tasas por nivel en bps: [quien vende cada mes, primer nivel, ...]. */
  rates: number[]
  months?: number
}

export interface ProjectionMonth {
  month: number
  ownCents: number
  teamCents: number
  totalCents: number
}

export interface Projection {
  months: ProjectionMonth[]
  yearCents: number
}

export function projectEarnings(input: ProjectionInput): Projection {
  const { priceCents: price, sellsPerMonth: sells, recruits, firstPaymentBps, rates } = input
  const monthly = (rates[0] ?? 0) / 10000
  const level1 = (rates[1] ?? 0) / 10000
  const first = firstPaymentBps / 10000
  const count = input.months ?? 12
  const months: ProjectionMonth[] = []
  for (let month = 1; month <= count; month++) {
    const ownClients = sells * month
    const ownCents = Math.round(sells * price * first + (ownClients - sells) * price * monthly)
    // Quienes traes empiezan a vender el mes siguiente.
    const teamClients = recruits * RECRUIT_SELLS_PER_MONTH * (month - 1)
    const teamCents = Math.round(Math.max(0, teamClients - recruits * RECRUIT_SELLS_PER_MONTH) * price * level1)
    months.push({ month, ownCents, teamCents, totalCents: ownCents + teamCents })
  }
  return { months, yearCents: months.reduce((sum, item) => sum + item.totalCents, 0) }
}

/** El dinero como se dice en pantalla: «USD 1 500», «USD 11.80». */
export function usd(cents: number): string {
  const whole = cents % 100 === 0
  const number = new Intl.NumberFormat("es-PE", {
    minimumFractionDigits: whole ? 0 : 2,
    maximumFractionDigits: whole ? 0 : 2,
  }).format(cents / 100)
  return `USD ${number}`
}
