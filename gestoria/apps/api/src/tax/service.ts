import {
  type Db,
  orderBalance,
  orderInvoice,
  saleOrder,
  saleOrderLine,
  taxConnection,
  taxDocument,
} from "@gestoria/db"
import { and, asc, eq, inArray, lte, sql } from "drizzle-orm"
import { z } from "zod"
import { paymentOwnerOf } from "../attachments.js"
import type { Storage } from "../files.js"
import { invoiceOfIn } from "../invoices.js"
import { orderInvoiceKey, taxArchiveKey } from "../keys.js"
import { lockOrder, notifyCustomer } from "../orders.js"
import { openSecret } from "../secrets.js"
import { storefrontOrderUrl } from "../storefront-payment.js"
import { StoreError } from "../stores.js"
import { dayIn } from "../time.js"
import { EmitayError, emitayDocuments } from "./emitay.js"
import type { TaxDeps } from "./settings.js"

const noSale = () =>
  new StoreError(409, "TAX_NOT_READY", "Este pedido todavía no puede emitir un comprobante.")
const cents = (value: number) => (value / 100).toFixed(2)

export const saleInput = z
  .strictObject({
    allowUnpaid: z.boolean().optional(),
    dni: z
      .string()
      .regex(/^\d{8}$/)
      .optional(),
    name: z.string().trim().min(1).max(200).optional(),
    retryRejected: z.boolean().optional(),
  })
  .refine((input) => Boolean(input.dni) === Boolean(input.name), "Completa el DNI y el nombre.")

type SaleOptions = z.infer<typeof saleInput>
const PROVIDER_VALIDATION = "Emitay pidió corregir los datos del comprobante."

export async function queueSale(
  db: Db,
  storeId: string,
  orderId: string,
  automatic = false,
  options: SaleOptions = {},
) {
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Db
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`tax:${storeId}`}, 0))`)
    const order = await lockOrder(tx, storeId, orderId)
    const [connection] = await tx
      .select()
      .from(taxConnection)
      .where(eq(taxConnection.storeId, storeId))
    if (
      !connection?.enabledSince ||
      !connection.testToken ||
      order.createdAt < connection.enabledSince ||
      order.test ||
      order.state === "cancelled" ||
      order.currency !== "PEN" ||
      (automatic && !connection.issueAutomatically)
    )
      throw noSale()
    const [balance] = await tx
      .select({ paid: orderBalance.paid })
      .from(orderBalance)
      .where(and(eq(orderBalance.storeId, storeId), eq(orderBalance.orderId, orderId)))
    const beforePayment =
      !automatic && options.allowUnpaid && order.paymentCollection === "on_delivery"
    if ((!balance?.paid && !beforePayment) || order.totalCents <= 0) throw noSale()
    const invoice = await invoiceOfIn(tx, orderId)
    if (invoice?.status === "issued") throw noSale()
    const live = Boolean(connection.liveSince && order.createdAt >= connection.liveSince)
    const [previous] = await tx
      .select()
      .from(taxDocument)
      .where(
        and(eq(taxDocument.orderId, orderId), inArray(taxDocument.kind, ["invoice", "receipt"])),
      )
      .orderBy(sql`${taxDocument.createdAt} desc`)
      .limit(1)
    const repair =
      previous?.state === "blocked" &&
      !previous.remoteId &&
      (previous.attempts === 0 || previous.problem === PROVIDER_VALIDATION)
    const reissue =
      options.retryRejected && previous?.state === "rejected" && previous.live === live
    if (previous && (automatic || (!repair && !reissue))) return previous.id
    if (live && !connection.firstLiveAccepted) {
      const [inFlight] = await tx
        .select({ id: taxDocument.id })
        .from(taxDocument)
        .where(
          and(
            eq(taxDocument.storeId, storeId),
            eq(taxDocument.live, true),
            previous ? sql`${taxDocument.id} <> ${previous.id}` : undefined,
            sql`${taxDocument.createdAt} >= ${connection.liveSince!.toISOString()}::timestamptz`,
            inArray(taxDocument.state, ["queued", "sending", "pending", "blocked"]),
          ),
        )
        .limit(1)
      if (inFlight) throw noSale()
    }
    const saleKind = invoice ? "invoice" : "receipt"
    const lines = await tx
      .select()
      .from(saleOrderLine)
      .where(eq(saleOrderLine.orderId, orderId))
      .orderBy(asc(saleOrderLine.position))
    const taxable =
      order.taxRegime === "rer" || order.taxRegime === "rmt" || order.taxRegime === "general"
    const tax_affectation = taxable ? "10" : "30"
    const items = lines
      .filter((line) => line.unitCents > 0)
      .map((line) => ({
        description: [line.productName, line.variantName].filter(Boolean).join(" · ").slice(0, 500),
        quantity: line.quantity,
        unit_price: cents(line.unitCents),
        price_includes_tax: true,
        tax_affectation,
      }))
    if (order.deliveryCents > 0)
      items.push({
        description: "Envío",
        quantity: 1,
        unit_price: cents(order.deliveryCents),
        price_includes_tax: true,
        tax_affectation,
      })
    const total = lines.reduce(
      (sum, line) => sum + line.unitCents * line.quantity,
      order.deliveryCents,
    )
    const problem =
      invoice && !taxable
        ? "Revisa el régimen de este pedido antes de facturar."
        : !items.length || total !== order.totalCents
          ? "Los importes del pedido no cuadran con el total cobrado."
          : !invoice && order.totalCents > 70_000 && !options.dni
            ? "Completa el DNI y el nombre para emitir esta boleta."
            : null
    const payload = {
      series: invoice ? connection.invoiceSeries : connection.receiptSeries,
      currency: order.currency,
      items,
      ...(invoice
        ? {
            customer: {
              document_type: "6",
              document_number: invoice.taxId,
              name: invoice.legalName,
              email: invoice.email,
            },
          }
        : options.dni && options.name
          ? {
              customer: { document_type: "1", document_number: options.dni, name: options.name },
            }
          : {}),
    }
    if (previous && repair) {
      if (previous.live !== live) throw noSale()
      await tx
        .update(taxDocument)
        .set({
          payload,
          kind: saleKind,
          totalCents: order.totalCents,
          retryAt: new Date(),
          state: problem ? "blocked" : "queued",
          problem,
          attempts: 0,
        })
        .where(eq(taxDocument.id, previous.id))
      return previous.id
    }
    const [saved] = await tx
      .insert(taxDocument)
      .values({
        storeId,
        orderId,
        kind: saleKind,
        live,
        payload,
        totalCents: order.totalCents,
        state: problem ? "blocked" : "queued",
        problem,
      })
      .returning({ id: taxDocument.id })
    return saved?.id
  })
}

export async function queuePaidSales(db: Db) {
  const rows = await db.execute<{ store_id: string; id: string }>(sql`
    select o.store_id, o.id from sale_order o
    join tax_connection c on c.store_id = o.store_id
    join order_balance b on b.order_id = o.id and b.store_id = o.store_id
    where c.issue_automatically and c.test_token is not null and o.created_at >= c.enabled_since
      and o.state <> 'cancelled' and not o.test and b.paid and o.total_cents > 0 and o.currency = 'PEN'
      and not exists (select 1 from tax_document d where d.order_id = o.id)
      and not exists (select 1 from order_invoice i where i.order_id = o.id and i.status = 'issued')
      and (c.first_live_accepted or c.live_since is null or o.created_at < c.live_since or not exists (
        select 1 from tax_document d where d.store_id = o.store_id and d.live and d.created_at >= c.live_since
          and d.state in ('queued', 'sending', 'pending', 'blocked')
      ))
    order by o.created_at limit 30
  `)
  for (const row of rows) {
    await queueSale(db, row.store_id, row.id, true).catch((error: unknown) => {
      if (!(error instanceof StoreError)) throw error
    })
  }
}

export const correctionInput = z.strictObject({
  kind: z.enum(["void", "credit_note"]),
  reason: z.string().trim().min(3).max(100),
})

function correctionKind(state: string, hasPdf: boolean, issued: string) {
  const elapsed = (Date.parse(dayIn("America/Lima")) - Date.parse(issued)) / 86_400_000
  return state === "delivered" || hasPdf || elapsed > 7 ? "credit_note" : "void"
}

export async function queueCorrection(
  db: Db,
  storeId: string,
  orderId: string,
  input: z.infer<typeof correctionInput>,
) {
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Db
    const order = await lockOrder(tx, storeId, orderId)
    const [original] = await tx
      .select()
      .from(taxDocument)
      .where(
        and(
          eq(taxDocument.orderId, orderId),
          eq(taxDocument.live, true),
          inArray(taxDocument.kind, ["receipt", "invoice"]),
          inArray(taxDocument.state, ["accepted", "observed"]),
        ),
      )
      .limit(1)
    const [connection] = await tx
      .select()
      .from(taxConnection)
      .where(eq(taxConnection.storeId, storeId))
    if (!original?.remoteId || !original.number || !original.issueDate || !connection?.liveToken)
      throw noSale()
    const kind = correctionKind(order.state, Boolean(original.pdfKey), original.issueDate)
    if (input.kind !== kind)
      throw new StoreError(
        409,
        "TAX_CORRECTION_KIND",
        kind === "void" ? "Corresponde pedir la baja." : "Corresponde una nota de crédito.",
      )
    const [series, number] = original.number.split("-")
    if (!series || !number) throw noSale()
    const payload =
      kind === "void"
        ? { remoteId: original.remoteId, reason: input.reason }
        : {
            ...original.payload,
            series:
              original.kind === "invoice"
                ? connection.creditInvoiceSeries
                : connection.creditReceiptSeries,
            reason_code: "01",
            reason_description: input.reason,
            affected_document: { series, number: Number(number) },
          }
    const [saved] = await tx
      .insert(taxDocument)
      .values({
        storeId,
        orderId,
        live: true,
        kind,
        payload,
        parentId: original.id,
        totalCents: original.totalCents,
      })
      .onConflictDoNothing()
      .returning({ id: taxDocument.id })
    if (!saved)
      throw new StoreError(
        409,
        "TAX_CORRECTION_EXISTS",
        "Ya hay una corrección para este comprobante.",
      )
    return saved.id
  })
}

export async function taxDocumentsOf(db: Db, storeId: string, orderId: string) {
  return db
    .select({
      id: taxDocument.id,
      kind: taxDocument.kind,
      state: taxDocument.state,
      live: taxDocument.live,
      number: taxDocument.number,
      problem: taxDocument.problem,
      hasPdf: sql<boolean>`${taxDocument.pdfKey} is not null`,
      issueDate: taxDocument.issueDate,
      emailState: taxDocument.emailState,
      canRetry: sql<boolean>`${taxDocument.state} = 'blocked' and ${taxDocument.remoteId} is null
      and (${taxDocument.attempts} = 0 or ${taxDocument.problem} = ${PROVIDER_VALIDATION})`,
    })
    .from(taxDocument)
    .where(and(eq(taxDocument.storeId, storeId), eq(taxDocument.orderId, orderId)))
    .orderBy(asc(taxDocument.createdAt))
}

export async function correctionOf(db: Db, storeId: string, orderId: string) {
  const documents = await taxDocumentsOf(db, storeId, orderId)
  if (
    documents.some(
      (doc) => (doc.kind === "void" || doc.kind === "credit_note") && doc.state !== "rejected",
    )
  )
    return null
  const original = documents.find(
    (doc) => doc.live && (doc.state === "accepted" || doc.state === "observed"),
  )
  if (!original?.issueDate) return null
  const [order] = await db
    .select({ state: saleOrder.state })
    .from(saleOrder)
    .where(and(eq(saleOrder.storeId, storeId), eq(saleOrder.id, orderId)))
  return order ? correctionKind(order.state, original.hasPdf, original.issueDate) : null
}

export async function salePdfKey(db: Db, storeId: string, orderId: string) {
  const [row] = await db
    .select({ key: taxDocument.pdfKey, kind: taxDocument.kind })
    .from(taxDocument)
    .where(
      and(
        eq(taxDocument.storeId, storeId),
        eq(taxDocument.orderId, orderId),
        eq(taxDocument.live, true),
        inArray(taxDocument.kind, ["invoice", "receipt"]),
        inArray(taxDocument.state, ["accepted", "observed"]),
      ),
    )
    .limit(1)
  return row?.key ? row : null
}

export async function runTaxDocuments(
  db: Db,
  deps: TaxDeps,
  files: Storage | null,
  issuerOf = emitayDocuments,
) {
  const rows = await db
    .select()
    .from(taxDocument)
    .where(
      and(
        inArray(taxDocument.state, ["queued", "sending", "pending"]),
        lte(taxDocument.retryAt, new Date()),
      ),
    )
    .orderBy(asc(taxDocument.retryAt))
    .limit(12)
  for (const row of rows) {
    const [claim] = await db
      .update(taxDocument)
      .set({
        retryAt: new Date(Date.now() + 180_000),
        attempts: row.attempts + 1,
        state: row.remoteId ? "pending" : "sending",
      })
      .where(
        and(
          eq(taxDocument.id, row.id),
          eq(taxDocument.attempts, row.attempts),
          lte(taxDocument.retryAt, new Date()),
        ),
      )
      .returning()
    if (!claim) continue
    const update = (patch: Partial<typeof taxDocument.$inferInsert>) =>
      db
        .update(taxDocument)
        .set(patch)
        .where(and(eq(taxDocument.id, row.id), eq(taxDocument.attempts, claim.attempts)))
    const [connection] = await db
      .select()
      .from(taxConnection)
      .where(eq(taxConnection.storeId, row.storeId))
    const sealed = row.live ? connection?.liveToken : connection?.testToken
    if (!sealed) {
      await update({ state: "blocked", problem: "Revisa las claves en Boletas y facturas." })
      continue
    }
    try {
      const issuer = issuerOf(openSecret(deps.key, row.storeId, sealed))
      const key = `gestoria-${row.id}`
      const result = row.remoteId
        ? await issuer.fetch(row.remoteId)
        : row.kind === "void"
          ? await issuer.void(String(row.payload.remoteId), { reason: row.payload.reason }, key)
          : await issuer.issue(row.kind, row.payload, key)
      const state =
        row.kind === "void"
          ? result.status === "voided"
            ? "accepted"
            : result.void?.status === "rejected"
              ? "rejected"
              : "pending"
          : result.status
      if (
        result.livemode !== row.live ||
        (row.live && result.sunat?.simulated) ||
        (row.kind !== "void" && result.total !== cents(row.totalCents))
      ) {
        await update({
          state: "blocked",
          remoteId: result.id,
          problem: "Revisa el modo o importe informado por el emisor.",
        })
        continue
      }
      const problem =
        state === "rejected" ? (result.sunat?.description ?? "SUNAT rechazó el comprobante.") : null
      let pdfKey = row.pdfKey
      let xmlKey = row.xmlKey
      let cdrKey = row.cdrKey
      let emailState = row.emailState
      if (
        (state === "accepted" || state === "observed") &&
        row.live &&
        row.kind !== "void" &&
        files
      ) {
        const [order] = await db.select().from(saleOrder).where(eq(saleOrder.id, row.orderId))
        const pdf = await issuer.pdf(result.id)
        if (order && Buffer.from(pdf.subarray(0, 5)).toString() === "%PDF-") {
          const owner = paymentOwnerOf(order)
          pdfKey = orderInvoiceKey(row.storeId, owner, row.orderId, row.id)
          await files.put(pdfKey, pdf, "application/pdf")
          const [xml, cdr] = await Promise.all([
            issuer.archive(result.id, "xml"),
            issuer.archive(result.id, "cdr"),
          ])
          if (xml) {
            xmlKey = taxArchiveKey(row.storeId, owner, row.orderId, row.id, "xml")
            await files.put(xmlKey, xml, "application/xml")
          }
          if (cdr) {
            cdrKey = taxArchiveKey(row.storeId, owner, row.orderId, row.id, "cdr")
            await files.put(cdrKey, cdr, "application/zip")
          }
        }
      }
      if ((state === "accepted" || state === "observed") && row.live && row.kind === "invoice") {
        const invoice = await invoiceOfIn(db, row.orderId)
        if (invoice?.email) {
          try {
            await issuer.email(result.id, invoice.email, `${key}-email`)
            emailState = "queued"
          } catch (error) {
            if (!(error instanceof EmitayError) || error.status >= 500 || error.status === 429)
              throw error
            emailState = "failed"
          }
        }
      }
      await db.transaction(async (raw) => {
        const tx = raw as unknown as Db
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${`tax:${row.storeId}`}, 0))`,
        )
        const [saved] = await tx
          .update(taxDocument)
          .set({
            state,
            remoteId: result.id,
            number: result.full_number,
            issueDate: result.issue_date,
            problem,
            pdfKey,
            xmlKey,
            cdrKey,
            emailState,
          })
          .where(and(eq(taxDocument.id, row.id), eq(taxDocument.attempts, claim.attempts)))
          .returning({ id: taxDocument.id })
        if (!saved) return
        const sale = row.kind === "receipt" || row.kind === "invoice"
        if (row.live && sale && !connection?.firstLiveAccepted && connection?.liveSince) {
          const scope = and(
            eq(taxConnection.storeId, row.storeId),
            eq(taxConnection.liveSince, connection.liveSince),
          )
          if (state === "accepted" || state === "observed") {
            await tx.update(taxConnection).set({ firstLiveAccepted: true }).where(scope)
          } else if (state === "rejected") {
            await tx
              .update(taxConnection)
              .set({
                liveSince: null,
                liveToken: null,
                problem: `SUNAT rechazó el primer comprobante real. ${problem ?? "Revisa los datos antes de volver a emitir."}`,
              })
              .where(scope)
          }
        }
        if ((state === "accepted" || state === "observed") && row.parentId) {
          await tx
            .update(taxDocument)
            .set({ state: "voided" })
            .where(and(eq(taxDocument.id, row.parentId), eq(taxDocument.storeId, row.storeId)))
        }
        if (!pdfKey || !sale || !row.live) return
        const order = await lockOrder(tx, row.storeId, row.orderId)
        if (row.kind === "invoice") {
          await tx
            .update(orderInvoice)
            .set({
              status: "issued",
              pdfKey,
              issuedAt: new Date(),
              issuedBy: "tax-issuer",
              updatedAt: new Date(),
            })
            .where(and(eq(orderInvoice.orderId, row.orderId), eq(orderInvoice.status, "pending")))
        }
        const [link] = await tx.execute(
          sql`select 1 from store_link where store_id = ${row.storeId} and current`,
        )
        if (link) {
          const url = await storefrontOrderUrl(tx, row.storeId, row.orderId, deps.key)
          const label = row.kind === "invoice" ? "factura" : "boleta"
          await notifyCustomer(tx, order, null, order.currency ?? "PEN", "invoice", {
            text: `Ya está lista la ${label} ${result.full_number} de tu pedido ${order.code}. Puedes descargarla aquí: ${url}`,
          })
        }
      })
    } catch (error) {
      if (error instanceof EmitayError && error.status === 429 && error.retryAfterSeconds > 0) {
        await update({
          retryAt: new Date(Date.now() + Math.max(15, error.retryAfterSeconds) * 1_000),
        })
      }
      if (
        error instanceof EmitayError &&
        error.status >= 400 &&
        error.status < 500 &&
        error.status !== 429
      ) {
        await update({
          state: "blocked",
          problem:
            error.status === 422
              ? PROVIDER_VALIDATION
              : "El emisor no pudo tramitar el comprobante. Revisa sus datos.",
        })
      }
    }
  }
}
