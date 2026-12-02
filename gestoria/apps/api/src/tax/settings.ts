import { type Db, store, taxConnection } from "@gestoria/db"
import { eq, sql } from "drizzle-orm"
import { z } from "zod"
import { districtNameOf, isDistrictCode, provinceOf } from "../geo/geo.js"
import { openSecret, sealSecret } from "../secrets.js"
import { rucProblem } from "../store-rules.js"
import { StoreError } from "../stores.js"
import { emitayDocuments, type emitayPlatform } from "./emitay.js"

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
      certificateExpiresAt: taxConnection.certificateExpiresAt,
      solUser: taxConnection.solUser,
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
      certificateExpiresAt: null,
      solUser: null,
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

export async function runTaxResets(db: Db, deps: TaxDeps) {
  const platform = deps.live
  if (!platform) return
  const rows = await db
    .select({ storeId: taxConnection.storeId })
    .from(taxConnection)
    .where(eq(taxConnection.resetPending, true))
    .limit(5)
  for (const { storeId } of rows) {
    await db
      .transaction(async (raw) => {
        const tx = raw as unknown as Db
        await tx.execute(
          sql`select pg_advisory_xact_lock(hashtextextended(${`tax:${storeId}`}, 0))`,
        )
        const [row] = await tx
          .select()
          .from(taxConnection)
          .where(eq(taxConnection.storeId, storeId))
        if (!row?.resetPending || !row.companyId || row.liveSince) return
        await platform.backToTest(row.companyId)
        await tx
          .update(taxConnection)
          .set({ resetPending: false })
          .where(eq(taxConnection.storeId, storeId))
      })
      .catch(() => {
        // Emitay permite repetir esta operación. Seguimos en prueba hasta poder conciliar el cambio.
      })
  }
}

export async function disconnectTax(db: Db, storeId: string) {
  await db.transaction(async (raw) => {
    const tx = raw as unknown as Db
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`tax:${storeId}`}, 0))`)
    await tx
      .update(taxConnection)
      .set({
        enabledSince: null,
        liveSince: null,
        firstLiveAccepted: false,
        problem: null,
      })
      .where(eq(taxConnection.storeId, storeId))
  })
}

async function managedCompany(tx: Db, deps: TaxDeps, storeId: string, ubigeo: string) {
  const [shop] = await tx.select().from(store).where(eq(store.id, storeId))
  if (!shop?.taxId || !shop.legalName || !shop.fiscalAddress || shop.country !== "PE")
    throw new StoreError(
      400,
      "TAX_DETAILS",
      "Completa el RUC, la razón social y la dirección fiscal en Datos de la tienda.",
    )
  const province = provinceOf(ubigeo)
  if (!province || !isDistrictCode(ubigeo))
    throw new StoreError(400, "TAX_ADDRESS", "Revisa el ubigeo del domicilio fiscal.")
  const [current] = await tx.select().from(taxConnection).where(eq(taxConnection.storeId, storeId))
  const companyId =
    current?.companyId ??
    (await deps.test.findCompany(storeId)) ??
    (await deps.test.registerCompany({
      reference: storeId,
      taxId: shop.taxId,
      legalName: shop.legalName,
      address: {
        line: shop.fiscalAddress,
        ubigeo,
        district: districtNameOf(ubigeo),
        province: province.name,
        department: province.department,
      },
    }))
  const testToken =
    current?.testToken ??
    sealSecret(deps.key, storeId, await deps.test.createToken(companyId, false))
  await tx.insert(taxConnection).values({ storeId, companyId, testToken }).onConflictDoUpdate({
    target: taxConnection.storeId,
    set: { companyId, testToken },
  })
  return { current, companyId, testToken }
}

export const trialTaxInput = z.strictObject({
  ubigeo: z.string().regex(/^\d{6}$/),
  requestId: z.uuid(),
})

export const taxpayerLookupInput = z.strictObject({
  taxId: z
    .string()
    .regex(/^\d{11}$/)
    .refine((value) => !rucProblem(value), "Revisa el RUC."),
})

export async function lookupTaxpayer(
  db: Db,
  deps: TaxDeps | undefined,
  storeId: string,
  taxId: string,
) {
  if (!deps) return null
  const [row] = await db
    .select({
      testToken: taxConnection.testToken,
      liveToken: taxConnection.liveToken,
    })
    .from(taxConnection)
    .where(eq(taxConnection.storeId, storeId))
  const sealed = row?.liveToken ?? row?.testToken
  if (!sealed) return null
  try {
    return await emitayDocuments(openSecret(deps.key, storeId, sealed)).taxpayer(taxId)
  } catch {
    // Si el padrón no está disponible, la clienta puede seguir llenando su factura.
    return null
  }
}

export async function issueTaxTrial(
  db: Db,
  deps: TaxDeps,
  storeId: string,
  input: z.infer<typeof trialTaxInput>,
) {
  const token = await db.transaction(async (raw) => {
    const tx = raw as unknown as Db
    await tx.execute(sql`select pg_advisory_xact_lock(hashtextextended(${`tax:${storeId}`}, 0))`)
    return (await managedCompany(tx, deps, storeId, input.ubigeo)).testToken
  })
  const settings = await taxSettings(db, storeId)
  const issuer = emitayDocuments(openSecret(deps.key, storeId, token))
  const result = await issuer.issue(
    "receipt",
    {
      series: settings.receiptSeries,
      currency: "PEN",
      items: [
        {
          description: "Boleta de prueba",
          quantity: 1,
          unit_price: "10.00",
          price_includes_tax: true,
          tax_affectation: "10",
        },
      ],
    },
    `gestoria-test-${input.requestId}`,
  )
  if (result.livemode)
    throw new StoreError(502, "TAX_MODE", "El emisor no devolvió una boleta de prueba.")
  return { id: result.id, number: result.full_number, state: result.status }
}

export async function taxTrialPdf(db: Db, deps: TaxDeps, storeId: string, id: string) {
  const [connection] = await db
    .select({ token: taxConnection.testToken })
    .from(taxConnection)
    .where(eq(taxConnection.storeId, storeId))
  if (!connection?.token) throw new StoreError(404, "NOT_FOUND", "No encontramos esa prueba.")
  const issuer = emitayDocuments(openSecret(deps.key, storeId, connection.token))
  const document = await issuer.fetch(id)
  if (document.livemode || !["accepted", "observed"].includes(document.status))
    throw new StoreError(404, "NOT_FOUND", "El PDF de la prueba todavía no está disponible.")
  return issuer.pdf(id)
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
    // Las claves de SUNAT solo se pueden cambiar con la llave live de la plataforma.
    const platform = deps.live
    if (!platform)
      throw new StoreError(
        503,
        "TAX_UNAVAILABLE",
        "Todavía no está disponible la revisión de las claves de SUNAT.",
      )
    const { current, companyId, testToken } = await managedCompany(tx, deps, storeId, input.ubigeo)
    if (current?.resetPending) await platform.backToTest(companyId)
    const certificateExpiresAt = await platform.putCertificate(
      companyId,
      Buffer.from(input.pfx, "base64"),
      input.certificatePassword,
    )
    await platform.putSolCredentials(companyId, input.solUser, input.solPassword)
    const result = await platform.readiness(companyId)
    const changes: Partial<typeof taxConnection.$inferInsert> = {
      companyId,
      testToken,
      certificateExpiresAt,
      solUser: input.solUser,
      resetPending: false,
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
