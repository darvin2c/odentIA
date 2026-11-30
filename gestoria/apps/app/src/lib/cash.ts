/**
 * Lo que la pantalla sabe de Caja (entrega 3 del lienzo «gestorIA como odentIA», tableros 4, 6 y
 * 23): lo cobrado del día por medio, lo que falta cobrar en las entregas del día y el efectivo de
 * cada repartidor, como lo dice el servidor. Las cifras son las de Reportes y Despachos.
 */

export interface CashBox {
  today: string
  day: string
  collected: {
    cents: number
    orders: number
    byMethod: { name: string; typeCode: string; cents: number; orders: number }[]
  }
  due: { orders: number; cents: number }
  /** Cobros con POS del día entregados sin foto del voucher, para revisarlos con el POS. */
  missingVouchers?: {
    id: string
    orderId: string
    number: string
    customerName: string
    amountCents: number
    courierId: string | null
    courierName: string | null
    at: string
  }[]
  toReceive: {
    /** null: lo cobrado en la tienda, sin repartidor. */
    courierId: string | null
    name: string | null
    cents: number
    payments: {
      id: string
      orderId: string
      number: string
      customerName: string
      amountCents: number
      at: string
    }[]
    /** Lo que trae de vuelta (no lo quiso o no pagó): al recibirlo, queda en la tienda. */
    returning: { orderId: string; number: string; customerName: string; reason: string }[]
    /** Lo que cobró ese día con POS y con Yape o Plin (va a la cuenta). */
    posCents: number
    /** Cuántos cobros con POS de ese día quedaron sin foto del voucher. */
    posMissingVoucherCount?: number
    walletCents: number
    /** Las entregas que le quedan ese día. */
    left: number
  }[]
  received: {
    id: string
    courierId: string | null
    courierName: string | null
    expectedCents: number
    receivedCents: number
    differenceCents: number
    posCents: number
    walletCents: number
    returned: { orderId: string; number: string; customerName: string }[]
    note: string | null
    receivedByName: string | null
    receivedAt: string
  }[]
}

export const CASH_KEY = (storeId: string) => ["caja", storeId]

/** «Kevin», o «En la tienda» si se cobró sin repartidor. */
export function fromWhom(name: string | null): string {
  return name ?? "En la tienda"
}
