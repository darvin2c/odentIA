import { accountCopy, type Db, orderInvoice, saleOrder, store } from "@gestoria/db"
import { and, desc, eq, ne, sql } from "drizzle-orm"
import { z } from "zod"
import type { Person } from "./account.js"
import { paymentOwnerOf } from "./attachments.js"
import { balanceIn } from "./balance.js"
import type { Storage } from "./files.js"
import { orderInvoiceKey } from "./keys.js"
import { MediaOff } from "./media.js"
import {
  lockOrder,
  logEvent,
  notifyCustomer,
  orderDetailIn,
  storeRow,
  uuidOr404,
} from "./orders.js"
import { cleanRuc, rucProblem } from "./store-rules.js"
import { hasStoreLinkIn, storefrontOrderUrl } from "./storefront-payment.js"
import { inStore, StoreError } from "./stores.js"

/**
 * La factura de la clienta (lienzo de pasarelas, tablero 14; decisiones 38 a 41). Por defecto es
 * boleta y no se llena nada: la factura es opcional y solo si la tienda la da («Doy factura» en
 * Datos de la tienda › Impuestos). La tienda factura a mano en su sistema: el pedido pagado queda
 * «Falta facturar» en «Te toca», la persona copia los datos, factura y sube el PDF (o dice que ya
 * facturó sin PDF), y a la clienta le queda su aviso. Lo automático, con un facturador conectado en
 * Integraciones, queda para después.
 *
 * Los datos se escriben a mano (el RUC se revisa con su dígito de control, sin consultar a nadie,
 * como el de la tienda). Para no pedirlos otra vez, se prellenan con la última factura de la misma
 * clienta en la misma tienda (nunca entre tiendas); la página pública los recibe tapados en parte
 * (`maskedInvoiceOf`), y lo que la clienta deja vacío al editar se conserva.
 */

const text = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Máximo ${max} caracteres`)
    .transform((value) => value || null)
    .nullish()
    .transform((value) => value ?? null)

/** Lo que se pide para la factura. Vacío: se conserva lo que ya había (o lo de su última factura). */
export const invoiceInput = z.object({
  taxId: z
    .string()
    .max(20, "Un RUC tiene 11 cifras")
    .transform((value) => cleanRuc(value) || null)
    .nullish()
    .transform((value) => value ?? null),
  legalName: text(160),
  taxAddress: text(250),
  email: text(254),
})
export type InvoiceInput = z.infer<typeof invoiceInput>

const EMAIL = /^[^@\s]+@[^@\s]+\.[^@\s]+$/

type InvoiceData = { taxId: string; legalName: string; taxAddress: string; email: string }

function invalid(field: string, message: string): StoreError {
  return new StoreError(400, "VALIDATION_ERROR", message, { [field]: message })
}

/** Lo que queda con lo que se escribió y lo de antes; revisado. */
function invoiceAfter(before: InvoiceData | null, input: InvoiceInput): InvoiceData {
  const taxId = input.taxId ?? before?.taxId ?? null
  if (!taxId) throw invalid("taxId", "Escribe el RUC")
  const problem = rucProblem(taxId)
  if (problem) throw invalid("taxId", problem.replace(/^Tu RUC/, "El RUC"))
  // La razón social y la dirección son de ese RUC: con otro, no se arrastran las de antes.
  const same = before?.taxId === taxId
  const legalName = input.legalName ?? (same ? before?.legalName : null) ?? null
  if (!legalName) throw invalid("legalName", "Escribe la razón social")
  const taxAddress = input.taxAddress ?? (same ? before?.taxAddress : null) ?? null
  if (!taxAddress) throw invalid("taxAddress", "Escribe la dirección fiscal")
  const email = input.email ?? before?.email ?? null
  if (!email) throw invalid("email", "Escribe el correo donde le llega")
  if (!EMAIL.test(email)) throw invalid("email", "Ese correo no parece completo")
  return { taxId, legalName, taxAddress, email }
}

/** Tapa un dato en parte: se reconoce sin quedar entero a la vista («20•••••••86»). */
export function maskOf(value: string, keepStart: number, keepEnd: number): string {
  if (value.length <= keepStart + keepEnd) return "•".repeat(value.length)
  return `${value.slice(0, keepStart)}${"•".repeat(value.length - keepStart - keepEnd)}${value.slice(value.length - keepEnd)}`
}

/** Los datos de una factura como los ve la página pública: tapados en parte, nunca enteros. */
export function maskedInvoiceOf(data: InvoiceData) {
  const [user = "", domain = ""] = data.email.split("@")
  return {
    taxId: maskOf(data.taxId, 2, 2),
    legalName: maskOf(data.legalName, Math.min(4, data.legalName.length), 0),
    taxAddress: maskOf(data.taxAddress, Math.min(6, data.taxAddress.length), 0),
    email: `${maskOf(user, 1, 0)}@${domain}`,
  }
}

/** Si la tienda da factura hoy. */
export async function issuesInvoicesIn(tx: Db, storeId: string): Promise<boolean> {
  const [row] = await tx
    .select({ issues: store.issuesInvoices })
    .from(store)
    .where(eq(store.id, storeId))
  return row?.issues ?? false
}

/** La factura que pidió un pedido, o null (boleta). */
export async function invoiceOfIn(tx: Db, orderId: string) {
  const [row] = await tx.select().from(orderInvoice).where(eq(orderInvoice.orderId, orderId))
  return row ?? null
}

/**
 * La última factura de la misma clienta en la misma tienda, para prellenar (decisión 40). Sin ficha
 * no hay de dónde: nunca se busca por el teléfono.
 */
export async function lastInvoiceOfIn(
  tx: Db,
  storeId: string,
  customerId: string | null,
  exceptOrderId?: string,
) {
  if (!customerId) return null
  const [row] = await tx
    .select()
    .from(orderInvoice)
    .where(
      and(
        eq(orderInvoice.storeId, storeId),
        eq(orderInvoice.customerId, customerId),
        exceptOrderId ? ne(orderInvoice.orderId, exceptOrderId) : undefined,
      ),
    )
    .orderBy(desc(orderInvoice.createdAt))
    .limit(1)
  return row ?? null
}

/**
 * Anota o corrige la factura que pide un pedido: lo usan la página (con `actor` de la página y el
 * dueño de la base) y el equipo (lo que pidió por el chat). Solo si la tienda da factura, mientras
 * el pedido no esté anulado ni ya facturado. Lo vacío se conserva: lo de antes en este pedido o lo
 * de su última factura en la tienda.
 */
export async function saveInvoiceIn(
  tx: Db,
  storeId: string,
  orderId: string,
  actorUserId: string,
  input: InvoiceInput,
  beforeChange?: () => Promise<void>,
) {
  const order = await lockOrder(tx, storeId, orderId)
  await beforeChange?.()
  if (order.test)
    throw new StoreError(409, "TEST_ORDER", "Es un pedido de prueba: no lleva factura.")
  if (order.state === "cancelled") throw new StoreError(409, "ORDER_CLOSED", "El pedido se anuló.")
  if (!(await issuesInvoicesIn(tx, storeId)))
    throw new StoreError(409, "NO_INVOICES", "Esta tienda da boleta: no emite facturas.")
  const current = await invoiceOfIn(tx, orderId)
  if (current?.status === "issued")
    throw new StoreError(409, "INVOICE_ISSUED", "La factura ya se emitió: no se cambia.")
  const before = current ?? (await lastInvoiceOfIn(tx, storeId, order.customerId, orderId))
  const data = invoiceAfter(before, input)
  if (current)
    await tx
      .update(orderInvoice)
      .set({ ...data, updatedAt: new Date() })
      .where(eq(orderInvoice.orderId, orderId))
  else
    await tx.insert(orderInvoice).values({
      orderId,
      storeId,
      customerId: order.customerId,
      ...data,
      requestedBy: actorUserId,
    })
  await logEvent(tx, storeId, orderId, actorUserId, "invoice", {
    step: current ? "changed" : "requested",
    taxId: data.taxId,
  })
  return data
}

/** Vuelve a boleta: quita la factura pedida mientras no se emitió. */
export async function dropInvoiceIn(
  tx: Db,
  storeId: string,
  orderId: string,
  actorUserId: string,
  beforeChange?: () => Promise<void>,
) {
  await lockOrder(tx, storeId, orderId)
  await beforeChange?.()
  const current = await invoiceOfIn(tx, orderId)
  if (!current) return
  if (current.status === "issued")
    throw new StoreError(409, "INVOICE_ISSUED", "La factura ya se emitió: no se cambia.")
  await tx.delete(orderInvoice).where(eq(orderInvoice.orderId, orderId))
  await logEvent(tx, storeId, orderId, actorUserId, "invoice", { step: "dropped" })
}

/** La factura que pide un pedido, para el equipo (`sales.handle`): entera, para copiarla. */
export async function saveInvoice(
  appDb: Db,
  person: Person,
  storeId: string,
  orderId: string,
  input: InvoiceInput | null,
  beforeChange?: () => Promise<void>,
) {
  uuidOr404(orderId)
  return inStore(appDb, person, storeId, "sales.handle", async (tx) => {
    if (input) await saveInvoiceIn(tx, storeId, orderId, person.userId, input, beforeChange)
    else await dropInvoiceIn(tx, storeId, orderId, person.userId, beforeChange)
    return orderDetailIn(tx, storeId, orderId)
  })
}

/** El PDF de la factura: un PDF de verdad (por sus primeros bytes), con el tope de una captura. */
const MAX_INVOICE_BYTES = 2 * 1024 * 1024
const isPdf = (bytes: Uint8Array) =>
  bytes.length > 5 && [0x25, 0x50, 0x44, 0x46, 0x2d].every((b, i) => bytes[i] === b)

/**
 * «Subir factura (PDF)» o «Ya facturé, sin PDF»: la factura queda emitida, a nombre de quien la
 * subió. Solo de un pedido pagado (se factura lo cobrado). El PDF va a la carpeta de la clienta en
 * el bucket de las clientas. Con PDF, a la clienta le queda su aviso (como todos, sin decir que se
 * envió hasta que el canal lo envíe).
 */
export async function issueInvoice(
  appDb: Db,
  files: Storage | null | undefined,
  person: Person,
  storeId: string,
  orderId: string,
  pdf: Uint8Array | null,
  options: { notify?: boolean; beforeIssue?: () => Promise<void>; linkKey?: Buffer | null } = {},
) {
  uuidOr404(orderId)
  if (pdf) {
    if (pdf.length > MAX_INVOICE_BYTES)
      throw new StoreError(400, "PHOTO_TOO_LARGE", "El PDF pesa demasiado: hasta 2 MB.")
    if (!isPdf(pdf)) throw new StoreError(400, "PHOTO_TYPE", "Sube la factura en PDF")
    if (!files) throw new MediaOff()
  }
  return inStore(appDb, person, storeId, "sales.handle", async (tx) => {
    const order = await lockOrder(tx, storeId, orderId)
    const current = await invoiceOfIn(tx, orderId)
    if (!current) throw new StoreError(404, "NOT_FOUND", "Este pedido no pidió factura.")
    if (current.status === "issued")
      throw new StoreError(409, "INVOICE_ISSUED", "La factura ya está anotada. Recarga para verla.")
    if (!(await balanceIn(tx, order)).paid)
      throw new StoreError(409, "NOT_PAID", "Se factura cuando el pedido está pagado.")
    await options.beforeIssue?.()
    const key = pdf
      ? orderInvoiceKey(storeId, paymentOwnerOf(order), orderId, crypto.randomUUID())
      : null
    if (pdf && key && files) await files.put(key, pdf, "application/pdf")
    try {
      await tx
        .update(orderInvoice)
        .set({
          status: "issued",
          pdfKey: key,
          issuedBy: person.userId,
          issuedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(orderInvoice.orderId, orderId))
    } catch (error) {
      if (key && files) await files.remove(key).catch(() => undefined)
      throw error
    }
    await logEvent(tx, storeId, orderId, person.userId, "invoice", {
      step: "issued",
      ...(key ? { pdf: true } : {}),
    })
    if (key && (options.notify ?? true)) {
      const { currency } = await storeRow(tx, storeId)
      const url =
        options.linkKey && (await hasStoreLinkIn(tx, storeId))
          ? await storefrontOrderUrl(tx, storeId, orderId, options.linkKey)
          : null
      await notifyCustomer(tx, order, person.userId, currency, "invoice", {
        text: url
          ? `Ya emitimos la factura de tu pedido ${order.code}. Puedes descargarla aquí: ${url}`
          : `Ya emitimos la factura de tu pedido ${order.code}. ¡Gracias por tu compra!`,
      })
    }
    return orderDetailIn(tx, storeId, orderId)
  })
}

/** El PDF de la factura, con la sesión: lo sirve el servidor a quien atiende el pedido. */
export async function invoicePdf(
  appDb: Db,
  files: Storage | null | undefined,
  person: Person,
  storeId: string,
  orderId: string,
) {
  uuidOr404(orderId)
  const key = await inStore(appDb, person, storeId, "sales.handle", async (tx) => {
    const current = await invoiceOfIn(tx, orderId)
    return current?.pdfKey ?? null
  })
  if (!key) throw new StoreError(404, "NOT_FOUND", "Este pedido no tiene el PDF de su factura.")
  if (!files) throw new MediaOff()
  const bytes = await files.get(key)
  if (!bytes) throw new StoreError(404, "NOT_FOUND", "El PDF ya no está.")
  return bytes
}

/**
 * La factura de un pedido como la ve el equipo en el pedido: entera (para copiarla), quién la emitió
 * y si tiene PDF. Null: boleta.
 */
export async function invoiceViewIn(tx: Db, orderId: string) {
  const [row] = await tx
    .select({
      status: orderInvoice.status,
      taxId: orderInvoice.taxId,
      legalName: orderInvoice.legalName,
      taxAddress: orderInvoice.taxAddress,
      email: orderInvoice.email,
      hasPdf: sql<boolean>`${orderInvoice.pdfKey} is not null`,
      issuedAt: orderInvoice.issuedAt,
      issuedByName: accountCopy.name,
    })
    .from(orderInvoice)
    .leftJoin(accountCopy, eq(accountCopy.userId, orderInvoice.issuedBy))
    .where(eq(orderInvoice.orderId, orderId))
  return row ?? null
}

/**
 * «Falta facturar» (para «Te toca»): los pedidos pagados que pidieron factura y nadie la emitió.
 * Lo de prueba y lo anulado no.
 */
export async function invoicesDueIn(tx: Db, storeId: string, orderId?: string) {
  const rows = await tx.execute<{ id: string; code: string; customer_name: string; total: number }>(
    sql`select o.id, o.code, o.customer_name, o.total_cents as total
      from order_invoice i join sale_order o on o.id = i.order_id
      join order_balance b on b.order_id = o.id
      where i.store_id = ${storeId} and i.status = 'pending' and o.test = false
        and o.state <> 'cancelled' and b.paid
        ${orderId ? sql`and o.id = ${orderId}::uuid` : sql``}
      order by o.number`,
  )
  return [...rows].map((o) => ({
    kind: "invoice" as const,
    when: "today" as const,
    orderId: o.id,
    number: o.code,
    customer: o.customer_name,
    totalCents: Number(o.total),
  }))
}

/**
 * Lo que la página del pedido muestra de la factura (para la vitrina): si la tienda la da, la de
 * este pedido o, si no pidió, lo de su última factura para ofrecerlo; siempre tapado.
 */
export async function pageInvoiceIn(tx: Db, storeId: string, orderId: string) {
  const [order] = await tx
    .select({ customerId: saleOrder.customerId })
    .from(saleOrder)
    .where(and(eq(saleOrder.id, orderId), eq(saleOrder.storeId, storeId)))
  if (!order || !(await issuesInvoicesIn(tx, storeId))) return { offered: false as const }
  const current = await invoiceOfIn(tx, orderId)
  const last = current ? null : await lastInvoiceOfIn(tx, storeId, order.customerId, orderId)
  return {
    offered: true as const,
    /** Lo que pidió en este pedido (tapado) y si ya se emitió; null: boleta. */
    requested: current
      ? {
          ...maskedInvoiceOf(current),
          issued: current.status === "issued",
          hasPdf: current.status === "issued" && Boolean(current.pdfKey),
        }
      : null,
    /** Lo de su última factura en esta tienda, tapado, para «Usar estos datos». */
    saved: last ? maskedInvoiceOf(last) : null,
  }
}
