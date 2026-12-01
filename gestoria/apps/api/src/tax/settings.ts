import { type Db, store, taxConnection } from "@gestoria/db"
import { eq, sql } from "drizzle-orm"
import { z } from "zod"
import { districtNameOf, isDistrictCode, provinceOf } from "../geo/geo.js"
import { sealSecret } from "../secrets.js"
import { StoreError } from "../stores.js"
import { emitayPlatform } from "./emitay.js"

export const taxSettingsInput = z.strictObject({
  issueAutomatically: z.boolean().optional(),
  receiptSeries: z
    .string()
    .regex(/^B[A-Z0-9]{3}$/)
    .optional(),
  invoiceSeries: z
    .string()
    .regex(/^F[A-Z0-9]{3}$/)
    .optional(),
  creditReceiptSeries: z
    .string()
    .regex(/^B[A-Z0-9]{3}$/)
    .optional(),
  creditInvoiceSeries: z
    .string()
    .regex(/^F[A-Z0-9]{3}$/)
    .optional(),
})

export const taxCredentialsInput = z.strictObject({
  pfx: z.base64().min(1).max(200_000),
  certificatePassword: z.string().max(200),
  solUser: z.string().trim().min(1).max(50),
  solPassword: z.string().min(1).max(200),
  ubigeo: z.string().regex(/^\d{6}$/),
})

export type TaxPlatform = ReturnType<typeof emitayPlatform>
export interface TaxDeps {
  key: Buffer
  test: TaxPlatform
  live: TaxPlatform | null
}

export async function taxSettings(db: Db, storeId: string) {
  const [row] = await db
    .select({
      liveSince: taxConnection.liveSince,
      enabledSince: taxConnection.enabledSince,
      firstLiveAccepted: taxConnection.firstLiveAccepted,
      issueAutomatically: taxConnection.issueAutomatically,
      receiptSeries: taxConnection.receiptSeries,
      invoiceSeries: taxConnection.invoiceSeries,
      creditReceiptSeries: taxConnection.creditReceiptSeries,
      creditInvoiceSeries: taxConnection.creditInvoiceSeries,
      problem: taxConnection.problem,
      seriesLocked: sql<boolean>`exists (
        select 1 from tax_document d where d.store_id = ${taxConnection.storeId}
        and d.live and d.kind in ('invoice', 'receipt')
        and d.state in ('queued', 'sending', 'pending', 'accepted', 'observed', 'voided')
      )`,
    })
    .from(taxConnection)
    .where(eq(taxConnection.storeId, storeId))
  return (
    row ?? {
      liveSince: null,
      enabledSince: null,
      firstLiveAccepted: false,
      problem: null,
      seriesLocked: false,
      issueAutomatically: true,
      receiptSeries: "B001",
      invoiceSeries: "F001",
      creditReceiptSeries: "BC01",
      creditInvoiceSeries: "FC01",
    }
  )
}

export async function saveTaxSettings(
  db: Db,
  storeId: string,
  input: z.infer<typeof taxSettingsInput>,
) {
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Db
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`tax:${storeId}`}, 0))`)
    const current = await taxSettings(tx, storeId)
    const next = { ...current, ...input }
    const changesSeries =
      next.receiptSeries !== current.receiptSeries ||
      next.invoiceSeries !== current.invoiceSeries ||
      next.creditReceiptSeries !== current.creditReceiptSeries ||
      next.creditInvoiceSeries !== current.creditInvoiceSeries
    if (changesSeries && current.seriesLocked)
      throw new StoreError(
        409,
        "TAX_SERIES_LOCKED",
        "Ya usaste estas series en un comprobante real.",
      )
    if (
      next.receiptSeries === next.creditReceiptSeries ||
      next.invoiceSeries === next.creditInvoiceSeries
    )
      throw new StoreError(
        400,
        "TAX_SERIES",
        "Usa series distintas para ventas y notas de crédito.",
      )
    if (Object.keys(input).length)
      await tx
        .insert(taxConnection)
        .values({ storeId, ...input })
        .onConflictDoUpdate({ target: taxConnection.storeId, set: input })
    return taxSettings(tx, storeId)
  })
}

export async function saveTaxCredentials(
  db: Db,
  deps: TaxDeps,
  storeId: string,
  input: z.infer<typeof taxCredentialsInput>,
) {
  // Un solo aprovisionamiento a la vez. Si el proveedor lo registró y se cortó la respuesta,
  // la segunda vuelta recupera la empresa por la referencia estable de la tienda.
  return db.transaction(async (raw) => {
    const tx = raw as unknown as Db
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`tax:${storeId}`}, 0))`)
    const [shop] = await tx.select().from(store).where(eq(store.id, storeId))
    if (!shop?.taxId || !shop.legalName || !shop.fiscalAddress || shop.country !== "PE")
      throw new StoreError(
        400,
        "TAX_DETAILS",
        "Completa el RUC, la razón social y la dirección fiscal en Datos de la tienda.",
      )
    const [current] = await tx
      .select()
      .from(taxConnection)
      .where(eq(taxConnection.storeId, storeId))
    const province = provinceOf(input.ubigeo)
    if (!province || !isDistrictCode(input.ubigeo))
      throw new StoreError(400, "TAX_ADDRESS", "Revisa el ubigeo del domicilio fiscal.")
    const companyId =
      current?.companyId ??
      (await deps.test.findCompany(storeId)) ??
      (await deps.test.registerCompany({
        reference: storeId,
        taxId: shop.taxId,
        legalName: shop.legalName,
        address: {
          line: shop.fiscalAddress,
          ubigeo: input.ubigeo,
          district: districtNameOf(input.ubigeo),
          province: province.name,
          department: province.department,
        },
      }))
    // Las claves de SUNAT solo se pueden cambiar con la llave live de la plataforma.
    const platform = deps.live
    if (!platform)
      throw new StoreError(
        503,
        "TAX_UNAVAILABLE",
        "Todavía no está disponible la revisión de las claves de SUNAT.",
      )
    await platform.putCertificate(
      companyId,
      Buffer.from(input.pfx, "base64"),
      input.certificatePassword,
    )
    await platform.putSolCredentials(companyId, input.solUser, input.solPassword)
    const result = await platform.readiness(companyId)
    const testToken =
      current?.testToken ??
      sealSecret(deps.key, storeId, await deps.test.createToken(companyId, false))
    const changes: Partial<typeof taxConnection.$inferInsert> = {
      companyId,
      testToken,
      enabledSince: current?.enabledSince ?? new Date(),
      problem: result.configured ? null : "Revisa el certificado y el usuario SOL.",
    }
    if (result.configured && deps.live && !current?.liveSince) {
      await deps.live.goLive(companyId)
      changes.liveToken = sealSecret(
        deps.key,
        storeId,
        await deps.live.createToken(companyId, true),
      )
      changes.liveSince = new Date()
      changes.firstLiveAccepted = false
    }
    await tx
      .insert(taxConnection)
      .values({ storeId, ...changes })
      .onConflictDoUpdate({
        target: taxConnection.storeId,
        set: changes,
      })
    return taxSettings(tx, storeId)
  })
}
