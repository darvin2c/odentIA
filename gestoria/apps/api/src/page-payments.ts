import {
  type Db,
  MAX_PHOTO_BYTES,
  orderPayment,
  orderPaymentCheck,
  type ReceiptType,
} from "@gestoria/db"
import { and, asc, eq } from "drizzle-orm"
import { balanceIn } from "./balance.js"
import { imageType } from "./catalog.js"
import type { Storage } from "./files.js"
import { MediaOff } from "./media.js"
import { addReceiptIn, advanceDue, lockOrder } from "./orders.js"
import { StoreError } from "./stores.js"

/**
 * La captura que la clienta sube en la página de su pedido (lienzo de pasarelas, decisiones 29 y 30;
 * tablero 15). Llega al mismo sitio que la que manda por WhatsApp: un pago «por confirmar» del pedido
 * (`addReceiptIn`), con su imagen en el bucket de las clientas y la misma lectura (`receipt-check.ts`).
 * Un pago manual solo lo confirma una persona: aquí nunca se confirma nada.
 *
 * La página es de la vitrina (`order/:token`): ella resuelve su enlace a la tienda y al pedido y
 * llama a estas funciones con el dueño de la base. A la clienta solo se le dice si su captura parece
 * por menos (`looksLess`), nunca lo leído ni si está repetida.
 */

/** Quien la sube: la clienta, desde la página de su pedido (en la historia, «La clienta»). */
export const PAGE_ACTOR = "pagina:pedido"

/** El tipo de la captura por sus primeros bytes: una imagen o un PDF («%PDF-»). */
export function receiptTypeOf(bytes: Uint8Array): ReceiptType | null {
  const image = imageType(bytes)
  if (image) return image
  const pdf = [0x25, 0x50, 0x44, 0x46, 0x2d]
  return bytes.length > pdf.length && pdf.every((b, i) => bytes[i] === b) ? "application/pdf" : null
}

/**
 * Revisa el archivo antes de abrir la transacción: tamaño, tipo por su contenido y que haya dónde
 * guardarlo. Lo comparten el equipo y la página.
 */
export function receiptFileOf(files: Storage | null | undefined, bytes: Uint8Array) {
  if (bytes.length === 0) throw new StoreError(400, "VALIDATION_ERROR", "Sube la captura")
  if (bytes.length > MAX_PHOTO_BYTES)
    throw new StoreError(400, "PHOTO_TOO_LARGE", "La captura pesa demasiado. Prueba con otra.")
  const type = receiptTypeOf(bytes)
  if (!type)
    throw new StoreError(400, "PHOTO_TYPE", "Sube la captura como foto (JPG, PNG o WebP) o PDF")
  // La captura va al bucket de las clientas (ADR 0246): sin él no se sube y la página lo dice.
  if (!files) throw new MediaOff()
  return { files, bytes, type }
}

/**
 * Lo que paga ahora quien sube la captura: lo que falta del adelanto si se paga al recibir y todavía
 * no salió, o lo que falta cobrar. Lo que ya espera a una persona no se cuenta otra vez.
 */
export async function pageDueIn(
  tx: Db,
  order: Awaited<ReturnType<typeof lockOrder>>,
): Promise<number> {
  const balance = await balanceIn(tx, order)
  if (order.state === "to_pay" && order.paymentCollection === "on_delivery") {
    const advance = advanceDue(order) - balance.confirmedCents - balance.pendingCents
    return Math.max(0, Math.min(advance, balance.dueCents))
  }
  return balance.dueCents
}

/**
 * Sube la captura de la página: queda «pago por confirmar» por lo que paga ahora (`pageDueIn`), con
 * el medio de captura que eligió (o el del pedido). Lo de antes que ya espera a una persona no se
 * pisa: si no falta nada, se dice. Se llama dentro de la transacción del pedido, con el dueño.
 */
export async function addPageProofIn(
  tx: Db,
  storeId: string,
  orderId: string,
  input: { methodId?: string | null },
  file: ReturnType<typeof receiptFileOf>,
) {
  const order = await lockOrder(tx, storeId, orderId)
  if (order.test)
    throw new StoreError(409, "TEST_ORDER", "Es un pedido de prueba: no se paga de verdad.")
  if (order.state === "cancelled" || order.state === "delivered")
    throw new StoreError(409, "ORDER_CLOSED", "Este pedido ya no recibe pagos.")
  const due = await pageDueIn(tx, order)
  if (due === 0 && order.paymentCollection === "on_delivery" && order.state !== "to_confirm")
    throw new StoreError(
      409,
      "NOTHING_DUE",
      "Este pedido se paga al recibir: no hay nada que pagar ahora.",
    )
  if (due === 0)
    throw new StoreError(
      409,
      "NOTHING_DUE",
      "Tu pago ya está anotado: la tienda lo está revisando. Si no llegó, sube otra captura cuando te avisen.",
    )
  await addReceiptIn(
    tx,
    storeId,
    PAGE_ACTOR,
    orderId,
    { amountCents: due, operation: null, methodId: input.methodId ?? null },
    file,
  )
  return { amountCents: due }
}

/** Sube la captura de la página con el dueño de la base (la página no tiene cuenta). */
export async function addPageProof(
  ownerDb: Db,
  files: Storage | null | undefined,
  storeId: string,
  orderId: string,
  input: { methodId?: string | null },
  bytes: Uint8Array,
) {
  const file = receiptFileOf(files, bytes)
  return ownerDb.transaction((raw) =>
    addPageProofIn(raw as unknown as Db, storeId, orderId, input, file),
  )
}

/**
 * Las capturas del pedido como las ve la clienta en la página: en revisión, confirmada o «no llegó»
 * (lo que dijo la tienda), con el monto anotado. `looksLess` dice solo que en la captura parece un
 * monto menor; nunca lo leído, el número de operación ni si se repitió.
 */
export async function pageProofsIn(tx: Db, storeId: string, orderId: string) {
  const rows = await tx
    .select({
      id: orderPayment.id,
      status: orderPayment.status,
      amountCents: orderPayment.amountCents,
      createdAt: orderPayment.createdAt,
      readCents: orderPaymentCheck.amountCents,
      outcome: orderPaymentCheck.outcome,
    })
    .from(orderPayment)
    .leftJoin(orderPaymentCheck, eq(orderPaymentCheck.paymentId, orderPayment.id))
    .where(
      and(
        eq(orderPayment.storeId, storeId),
        eq(orderPayment.orderId, orderId),
        eq(orderPayment.kind, "proof"),
      ),
    )
    .orderBy(asc(orderPayment.createdAt))
  return rows.map((row) => ({
    id: row.id,
    status:
      row.status === "confirmed"
        ? ("confirmed" as const)
        : row.status === "mismatch"
          ? ("not_arrived" as const)
          : ("in_review" as const),
    amountCents: row.amountCents,
    at: row.createdAt,
    looksLess:
      row.status === "to_confirm" &&
      row.outcome === "read" &&
      row.readCents !== null &&
      row.readCents < row.amountCents,
  }))
}
