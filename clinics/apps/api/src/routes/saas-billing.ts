/**
 * Facturación SaaS: el backoffice exige rol interno admin y segundo factor.
 * Las rutas de cuenta comprueban membresía y rol de clínica; plan y pagos
 * permanecen disponibles aunque la operación clínica esté restringida.
 */
import type { Auth } from "@clinics/auth"
import { seesBilling } from "@clinics/auth/permissions"
import { type Db, withOrgContext } from "@clinics/db"
import { invitation, member, user } from "@clinics/db/schema/auth"
import { SAAS_ACCOUNT_EXTERNAL_APPS } from "@clinics/db/schema/admin-accounts"
import { SAAS_ACTION_KINDS } from "@clinics/db/schema/saas-billing"
import { SUPPORT_ACCESS_MAX_MINUTES } from "@shared/contract"
import type { Mailer } from "@shared/mail"
import {
  type AdminActor,
  activateSaasSubscription,
  type AppContractSender,
  assignAppAccountPlan,
  deliverAppContractRequests,
  getAppAccountDetail,
  listAppAccounts,
  listAppContractRequests,
  openAppAccountForClient,
  requestAppPersonRemoval,
  requestAppSupportAccess,
  getClinicNotices,
  archiveSaasPlan,
  assertSaasAllowed,
  chooseSaasPlan,
  claimSalesInvitation,
  completeSalesInvitation,
  releaseSalesInvitation,
  claimSaasNoticeMail,
  completeSaasNoticeMail,
  confirmSaasPayment,
  createSaasCharge,
  createSaasPlan,
  decideSaasAccess,
  checkActionPricing,
  currentSaasPeriod,
  previousSaasPeriod,
  requestActionReview,
  SAAS_REVIEW_REASONS,
  decideSaasNegotiation,
  getClinicSaasTerms,
  getSaasAlerts,
  getSaasTermsView,
  listSaasTermsVersions,
  SAAS_TERM_KEYS,
  setSaasTerms,
  getSaasTrialWatch,
  getArgosAllowance,
  getStorageUsage,
  addArgosPack,
  setArgosAutoPack,
  isChargingPeriod,
  listSaasNegotiations,
  planMarginScenario,
  saasTaxOf,
  setSaasSpendCap,
  getOrganizationBillingSummary,
  getSaasConsumption,
  listPendingRecoveries,
  listSaasChargeLines,
  listPeriodActions,
  agendaPendingOf,
  getClinicCostActionDetail,
  getClinicCostMargin,
  getCostMarginOverview,
  listClinicCostActions,
  getSaasReceiptUrl,
  getSaasSubscription,
  getSaasUsage30d,
  listPendingSaasCommissions,
  listPendingSaasPayments,
  listSaasCharges,
  listSaasOverview,
  listSaasPaymentMethods,
  listSaasPayments,
  listClinicPlans,
  listSaasPlans,
  listSaasSellers,
  listSaasSettlements,
  listSaasUnassigned,
  pauseSaasSubscription,
  refundSaasPayment,
  registerManualSaasPayment,
  rejectSaasReceipt,
  resumeSaasSubscription,
  reverseSaasPayment,
  type SaasOperation,
  ServiceError,
  type Storage,
  setSaasDemo,
  settleSaasCommissions,
  startSaasTrial,
  submitSaasReceipt,
  updateSaasPlan,
  upsertSaasPaymentMethod,
  upsertSaasSeller,
  activatePartner,
  archiveRewardLevel,
  getPartnerPlan,
  invalidField,
  listPendingRewards,
  listRewardLevels,
  markRewardDelivered,
  partnerTierRates,
  saveRewardLevel,
  savePartnerPlan,
  voidSaasSettlement,
  writeAdminAudit,
  clinicTwoFactorGate,
} from "@clinics/services"
import { and, eq, sql } from "drizzle-orm"
import { CLINICAL_PRODUCTS, type ClinicalProduct, productWords } from "@clinics/clinical"
import type { Context } from "hono"
import { Hono } from "hono"
import { z } from "zod"
import { adminContextOf } from "../lib/admin-context.js"
import { errorBody } from "../lib/error.js"
import { runService, validationError } from "./helpers.js"

export interface SaasBillingAdminDeps {
  ownerDb: Db
  storage: Storage
  mailer: Mailer
  /** Adónde se le pide algo a una app que es otro sistema (ADR 0214); sin él, sus botones lo dicen. */
  appContractSenders?: AppContractSender[]
}

export interface SaasBillingAccountDeps {
  auth: Auth
  db: Db
  storage: Storage
  /** Para la verificación en dos pasos que pide la clínica (ADR 0107). */
  ownerDb: Db
}

/**
 * Staff del guard (`requireAdminContext` + MFA viva). Todo el namespace
 * `/api/admin/billing` es admin-only: support no ve cobros ni comisiones
 * Las vistas de soporte reciben otro DTO, sin información financiera.
 */
const costActionsQuery = z.object({
  periodo: z.enum(["actual", "anterior"]).default("actual"),
  agente: z.enum(["todo", "sofi", "clio", "argos", "sin_cobro"]).default("todo"),
  profesional: z.string().min(1).max(120).optional(),
  canal: z.string().min(1).max(40).optional(),
  pagina: z.coerce.number().int().min(1).max(10_000).default(1),
})

function requireAdmin(c: Context): AdminActor | null {
  let actor: AdminActor
  try {
    actor = adminContextOf(c)
  } catch {
    return null
  }
  return actor.role === "admin" ? actor : null
}
function forbid(c: Context, message = "No tienes acceso a facturación") {
  return c.json(errorBody(c, "FORBIDDEN", message), 403)
}

const cents = z.number().int().min(0).max(2147483647)
const currency = z.string().regex(/^[A-Z]{3}$/, "Elige la moneda (código de tres letras, como PEN o USD)")
const isoDateTime = z.iso.datetime({ offset: true })
const tierPrices = {
  conversationInformMicros: z.number().int().min(0).max(1_000_000_000).nullish(),
  conversationAgendaMicros: z.number().int().min(0).max(1_000_000_000).nullish(),
  consultationSimpleMicros: z.number().int().min(0).max(1_000_000_000).nullish(),
  consultationStandardMicros: z.number().int().min(0).max(1_000_000_000).nullish(),
  argosPackMicros: z.number().int().min(0).max(1_000_000_000).nullish(),
  storageGbMicros: z.number().int().min(0).max(1_000_000_000).nullish(),
}
/** Un entero del plan con un solo mensaje, el del campo, para cualquier fallo (vacío, decimales o fuera de rango). */
const planInt = (min: number, max: number, message: string) => z.number({ error: message }).int(message).min(min, message).max(max, message)
const planInput = z
  .object({
    code: z.string().trim().min(1, "Escribe el código del plan").max(80, "Escribe como mucho 80 caracteres"),
    name: z.string().trim().min(1, "Escribe el nombre del plan").max(120, "Escribe como mucho 120 caracteres"),
    // El producto del plan (ADR 0093): se elige al crearlo; al editar, solo puede repetirse.
    product: z.enum(CLINICAL_PRODUCTS).optional(),
    // O la app que es otro sistema cuyas cuentas lo usan (gestorIA, ADR 0211); se elige al crearlo.
    app: z.enum(SAAS_ACCOUNT_EXTERNAL_APPS).optional(),
    description: z.string().max(2000).nullish(),
    currency,
    priceCents: cents,
    billingPeriod: z.string().max(40).nullish(),
    sortOrder: z.number().int().min(0).max(100000).optional(),
    creditCents: cents.optional(),
    conversationMicros: z.number().int().min(0).max(1_000_000_000).nullish(),
    consultationMicros: z.number().int().min(0).max(1_000_000_000).nullish(),
    recoveryMicros: z.number().int().min(0).max(1_000_000_000).nullish(),
    // Por tipo, preguntas a Argos y almacenamiento (ADR 0085).
    ...tierPrices,
    // Mensajes de la persona que cubre cada Informa, en sombra (ADR 0105); null = sin tope.
    informMessageLimit: planInt(1, 1000, "Escribe de 1 a 1000 mensajes, o déjalo vacío para no poner tope").nullish(),
    argosIncludedQuestions: planInt(0, 100_000, "Escribe un número entero de 0 a 100000").optional(),
    argosPackQuestions: planInt(1, 10_000, "Escribe un número entero de 1 a 10000").optional(),
    storageIncludedGb: planInt(0, 100_000, "Escribe un número entero de 0 a 100000").optional(),
    fixedPriceTiers: z.array(z.string()).max(20).optional(),
    maxDiscountBps: planInt(0, 9000, "Escribe un porcentaje de 0 a 90").optional(),
    sellerDiscountBps: planInt(0, 9000, "Escribe un porcentaje de 0 a 90").optional(),
    trialCreditCents: cents.optional(),
    trialDays: planInt(1, 365, "Escribe de 1 a 365 días").optional(),
    trialMaxCreditCents: cents.optional(),
    trialMaxDays: planInt(1, 365, "Escribe de 1 a 365 días").optional(),
    isDefault: z.boolean().optional(),
    showOnWeb: z.boolean().optional(),
    guaranteeMonths: planInt(1, 120, "Escribe de 1 a 120 meses, o déjalo vacío").nullish(),
  })
  .strict()

export function createSaasBillingRoute(deps: SaasBillingAdminDeps) {
  const app = new Hono()
  const senders = deps.appContractSenders ?? []

  async function runStaffWrite<T>(
    c: Context,
    status: 200 | 201,
    actor: AdminActor,
    audit: {
      action: string
      organizationId?: string
      entityId?: string | null
      metadata?: Record<string, unknown>
    },
    fn: (tx: Db) => Promise<T>,
    /** ¿Hizo algo? Un reintento que no cambió nada no deja auditoría a nombre de quien llamó. */
    changed: (result: T) => boolean = () => true,
  ) {
    return runService(c, status, () =>
      deps.ownerDb.transaction(async (tx) => {
        const result = await fn(tx)
        if (!changed(result)) return result
        await writeAdminAudit(tx, actor, {
          action: audit.action,
          organizationId: audit.organizationId,
          entityId: audit.entityId,
          metadata: audit.metadata,
        })
        return result
      }),
    )
  }

  app.get("/payments", async (c) => {
    if (!requireAdmin(c)) return forbid(c)
    const parsed = z.object({ organizationId: z.string().min(1) }).safeParse(c.req.query())
    if (!parsed.success) return validationError(c, parsed.error.issues)
    // La administración lee quién rechazó cada comprobante; la clínica, solo el motivo.
    return runService(c, 200, () => listSaasPayments(deps.ownerDb, parsed.data.organizationId, 50, { staffNames: true }))
  })

  // --- Tablero ------------------------------------------------------------------
  app.get("/overview", async (c) => {
    if (!requireAdmin(c)) return forbid(c)
    const parsed = z
      .object({
        status: z
          .enum(["prueba", "activa", "gracia", "restringida", "pausada", "cancelada"])
          .optional(),
        limit: z.coerce.number().int().min(1).max(200).optional(),
      })
      .safeParse(c.req.query())
    if (!parsed.success) return validationError(c, parsed.error.issues)
    const query = parsed.data
    return runService(c, 200, () =>
      listSaasOverview(deps.ownerDb, { status: query.status, limit: query.limit }),
    )
  })

  app.get("/subscriptions/:orgId", async (c) => {
    if (!requireAdmin(c)) return forbid(c)
    const orgId = c.req.param("orgId")
    return runService(c, 200, () => getOrganizationBillingSummary(deps.ownerDb, orgId))
  })

  app.post("/subscriptions/:orgId/demo", async (c) => {
    const actor = requireAdmin(c)
    if (!actor) return forbid(c, "Solo administración cambia el modo demo")
    const parsed = z
      .object({ isDemo: z.boolean() })
      .strict()
      .safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    const orgId = c.req.param("orgId")
    return runStaffWrite(
      c,
      200,
      actor,
      { action: parsed.data.isDemo ? "saas.demo_on" : "saas.demo_off", organizationId: orgId },
      (tx) => setSaasDemo(tx, orgId, actor.userId, parsed.data.isDemo),
    )
  })

  app.post("/subscriptions/:orgId/pause", async (c) => {
    const actor = requireAdmin(c)
    if (!actor) return forbid(c, "Solo administración pausa suscripciones")
    const parsed = z
      .object({ pauseReason: z.string().trim().min(1).max(2000) })
      .strict()
      .safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    const orgId = c.req.param("orgId")
    return runStaffWrite(
      c,
      200,
      actor,
      {
        action: "saas.paused",
        organizationId: orgId,
        metadata: { pauseReason: parsed.data.pauseReason },
      },
      (tx) => pauseSaasSubscription(tx, orgId, actor.userId, parsed.data.pauseReason),
    )
  })

  app.post("/subscriptions/:orgId/resume", async (c) => {
    const actor = requireAdmin(c)
    if (!actor) return forbid(c, "Solo administración reanuda suscripciones")
    const orgId = c.req.param("orgId")
    return runStaffWrite(c, 200, actor, { action: "saas.resumed", organizationId: orgId }, (tx) =>
      resumeSaasSubscription(tx, orgId, actor.userId),
    )
  })
  // Admin asigna plan a una clínica legada (sin fila): la pone en `activa`
  // 30 días, sin deuda retroactiva. Si ya hay fila, solo cambia el plan.
  app.post("/subscriptions/:orgId/activate", async (c) => {
    const actor = requireAdmin(c)
    if (!actor) return forbid(c, "Solo administración asigna planes")
    const parsed = z
      .object({ planCode: z.string().trim().min(1, "Elige el plan").max(80, "Elige un plan de la lista") })
      .strict()
      .safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    const orgId = c.req.param("orgId")
    return runStaffWrite(
      c,
      200,
      actor,
      {
        action: "saas.activated",
        organizationId: orgId,
        metadata: { planCode: parsed.data.planCode },
      },
      (tx) => activateSaasSubscription(tx, orgId, actor.userId, parsed.data.planCode),
    )
  })

  // Clínicas legadas sin fila (exentas hasta que admin asigne plan).
  app.get("/unassigned", async (c) => {
    if (!requireAdmin(c)) return forbid(c)
    const parsed = z
      .object({ limit: z.coerce.number().int().min(1).max(200).optional() })
      .safeParse(c.req.query())
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return runService(c, 200, () => listSaasUnassigned(deps.ownerDb, parsed.data.limit))
  })

  // --- Cuentas de las apps que son otro sistema (gestorIA, ADR 0211) ----------------------
  // Sin clínica: las abre la app por el acuerdo; aquí se les asigna el plan, se ven sus cargos,
  // sus pagos y su soporte. Lo demás del cobro (pausar, cargos, pagos) usa las rutas de siempre
  // con el id de la cuenta.
  app.get("/accounts", async (c) => {
    if (!requireAdmin(c)) return forbid(c)
    return runService(c, 200, () => listAppAccounts(deps.ownerDb))
  })

  app.get("/accounts/:accountId", async (c) => {
    const actor = requireAdmin(c)
    if (!actor) return forbid(c)
    const accountId = c.req.param("accountId")
    return runService(c, 200, async () => {
      const [detail, requests] = await Promise.all([
        getAppAccountDetail(deps.ownerDb, accountId),
        listAppContractRequests(deps.ownerDb, accountId, actor.userId),
      ])
      // Una pestaña abierta antes del despliegue aún valida los valores de la lista en español.
      const current = c.req.query("requestFormat") === "2"
      return {
        ...detail,
        requestFormat: current ? 2 : 1,
        requests: current ? requests : requests.map((request) => ({
          ...request,
          type: (({ "account.open": "cuenta.abrir", "support.enter": "soporte.entrar", "team.remove": "equipo.quitar" }) as Record<string, string>)[request.type] ?? request.type,
          status: ({ pending: "pendiente", done: "hecho", failed: "fallo" } as const)[request.status],
        })),
        // ¿Se le puede pedir algo a su app? Sin su dirección y su secreto, los botones lo dicen.
        canRequest: senders.some((sender) => sender.app === detail.account.app),
      }
    })
  })

  // --- Lo que la administración le pide a la app (ADR 0214) ------------------------------
  // Sale en el momento, sin esperar la respuesta; si no llega, lo reintenta el trabajador.
  const sendNow = () => {
    if (!senders.length) return
    void deliverAppContractRequests(deps.ownerDb, senders).catch((error: unknown) =>
      console.error("api: pedido a una app", error),
    )
  }
  const reason = z
    .string()
    .trim()
    .min(3, "Escribe el motivo (al menos 3 caracteres)")
    .max(500, "Escribe como mucho 500 caracteres")
  const requestInput = z.discriminatedUnion("type", [
    z
      .object({
        type: z.literal(["support.enter", "soporte.entrar"]),
        minutes: z
          .number()
          .int()
          .min(5, `De 5 a ${SUPPORT_ACCESS_MAX_MINUTES} minutos`)
          .max(SUPPORT_ACCESS_MAX_MINUTES, `De 5 a ${SUPPORT_ACCESS_MAX_MINUTES} minutos`),
        reason,
      })
      .strict(),
    z
      .object({
        type: z.literal(["team.remove", "equipo.quitar"]),
        email: z.string().trim().toLowerCase().email("Escribe el correo de su cuenta").max(254),
        reason,
      })
      .strict(),
  ])

  app.post("/accounts/:accountId/requests", async (c) => {
    const actor = requireAdmin(c)
    if (!actor) return forbid(c, "Solo administración le pide algo a una app")
    const parsed = requestInput.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    const accountId = c.req.param("accountId")
    const input = parsed.data
    const support = "minutes" in input
    const response = await runStaffWrite(
      c,
      201,
      actor,
      { action: `saas.account_request.${support ? "support.enter" : "team.remove"}`, organizationId: accountId },
      async (tx) => ({
        id:
          support
            ? await requestAppSupportAccess(tx, senders, actor, accountId, input)
            : await requestAppPersonRemoval(tx, senders, actor, accountId, input),
      }),
    )
    if (response.status === 201) sendNow()
    return response
  })

  app.post("/accounts", async (c) => {
    const actor = requireAdmin(c)
    if (!actor) return forbid(c, "Solo administración abre cuentas")
    const parsed = z
      .object({
        app: z.enum(SAAS_ACCOUNT_EXTERNAL_APPS),
        name: z.string().trim().min(1, "Escribe el nombre").max(80, "Escribe como mucho 80 caracteres"),
        ownerEmail: z.string().trim().toLowerCase().email("Escribe el correo de su cuenta").max(254),
        currency,
        country: z
          .string()
          .trim()
          .toUpperCase()
          .regex(/^[A-Z]{2}$/, "Elige el país (dos letras, como PE)")
          .nullish(),
        planCode: z.string().trim().min(1, "Elige el plan").max(80, "Elige un plan de la lista"),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    const input = { ...parsed.data, country: parsed.data.country ?? null }
    const response = await runService(c, 201, () =>
      deps.ownerDb.transaction(async (tx) => {
        const opened = await openAppAccountForClient(tx, senders, actor, input)
        // La auditoría nombra la cuenta que abrió.
        await writeAdminAudit(tx, actor, {
          action: "saas.account_open",
          organizationId: opened.accountId,
          entityId: opened.requestId,
          metadata: { app: input.app, planCode: input.planCode },
        })
        return opened
      }),
    )
    if (response.status === 201) sendNow()
    return response
  })

  app.post("/accounts/:accountId/plan", async (c) => {
    const actor = requireAdmin(c)
    if (!actor) return forbid(c, "Solo administración asigna planes")
    const parsed = z
      .object({ planCode: z.string().trim().min(1, "Elige el plan").max(80, "Elige un plan de la lista") })
      .strict()
      .safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    const accountId = c.req.param("accountId")
    return runStaffWrite(
      c,
      200,
      actor,
      { action: "saas.account_plan", organizationId: accountId, metadata: { planCode: parsed.data.planCode } },
      (tx) => assignAppAccountPlan(tx, accountId, actor.userId, parsed.data.planCode),
    )
  })

  // --- Planes y métodos ------------------------------------------------------------
  app.get("/plans", async (c) => {
    if (!requireAdmin(c)) return forbid(c)
    const parsed = z
      .object({
        currency: currency.optional(),
        includeInactive: z.enum(["0", "1"]).optional(),
      })
      .safeParse(c.req.query())
    if (!parsed.success) return validationError(c, parsed.error.issues)
    const query = parsed.data
    return runService(c, 200, () =>
      listSaasPlans(deps.ownerDb, {
        currency: query.currency,
        includeInactive: query.includeInactive === "1",
      }),
    )
  })

  app.post("/plans", async (c) => {
    const actor = requireAdmin(c)
    if (!actor) return forbid(c, "Solo administración configura planes")
    const parsed = planInput.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return runStaffWrite(
      c,
      201,
      actor,
      { action: "saas.plan_created", metadata: { code: parsed.data.code } },
      async (tx) => {
        const row = await createSaasPlan(tx, actor.userId, parsed.data)
        return row
      },
    )
  })

  app.patch("/plans/:id", async (c) => {
    const actor = requireAdmin(c)
    if (!actor) return forbid(c, "Solo administración configura planes")
    const parsed = planInput
      .partial()
      .strict()
      .safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return runStaffWrite(
      c,
      200,
      actor,
      { action: "saas.plan_updated", entityId: c.req.param("id") },
      async (tx) => {
        const row = await updateSaasPlan(tx, actor.userId, c.req.param("id"), parsed.data)
        return row
      },
    )
  })

  // O1: la comprobación que el servidor exige al guardar, para verla antes.
  app.post("/plans/check", async (c) => {
    if (!requireAdmin(c)) return forbid(c)
    const parsed = z
      .object({
        currency,
        priceCents: cents,
        creditCents: cents,
        conversationMicros: z.number().int().min(0).nullable(),
        consultationMicros: z.number().int().min(0).nullable(),
        recoveryMicros: z.number().int().min(0).nullable(),
        ...tierPrices,
        fixedPriceTiers: z.array(z.string()).max(20).optional(),
        maxDiscountBps: z.number().int().min(0).max(9000),
      })
      .safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return c.json({
      data: { checks: checkActionPricing(parsed.data), margin: planMarginScenario(parsed.data) },
    })
  })

  // Condiciones comerciales (issue 167, ADR 0074): las frases y los campos los
  // arma el servicio; cada cambio es una versión nueva con su auditoría.
  app.get("/terms", async (c) => {
    if (!requireAdmin(c)) return forbid(c)
    return runService(c, 200, () => getSaasTermsView(deps.ownerDb))
  })

  app.get("/terms/history", async (c) => {
    if (!requireAdmin(c)) return forbid(c)
    return runService(c, 200, () => listSaasTermsVersions(deps.ownerDb))
  })

  app.put("/terms", async (c) => {
    const actor = requireAdmin(c)
    if (!actor) return forbid(c, "Solo administración cambia las condiciones comerciales")
    const parsed = z
      .object({
        values: z.partialRecord(z.enum(SAAS_TERM_KEYS as [string, ...string[]]), z.number().int().min(0).max(1000)),
        basedOn: z.uuid().nullable(),
        reason: z.string().max(500).nullish(),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return runService(c, 200, () =>
      deps.ownerDb.transaction((tx) =>
        setSaasTerms(tx, actor, {
          values: parsed.data.values,
          basedOn: parsed.data.basedOn,
          reason: parsed.data.reason ?? null,
        }),
      ),
    )
  })

  // O3: pruebas por vencer o sin saldo, y el costo y margen de cada clínica (ADR 0085).
  app.get("/trial-watch", async (c) => {
    if (!requireAdmin(c)) return forbid(c)
    return runService(c, 200, () => getSaasTrialWatch(deps.ownerDb))
  })

  // Costo y margen de todas las clínicas activas, con «Para revisar» arriba (tablero O3).
  app.get("/cost-margin", async (c) => {
    if (!requireAdmin(c)) return forbid(c)
    return runService(c, 200, () => getCostMarginOverview(deps.ownerDb))
  })

  // Costo y margen de una clínica, en su mes o el anterior (tablero O2). Solo lo ve odentIA.
  app.get("/cost-margin/:orgId", async (c) => {
    if (!requireAdmin(c)) return forbid(c)
    const periodo = c.req.query("periodo") === "anterior" ? "anterior" : "actual"
    return runService(c, 200, () => getClinicCostMargin(deps.ownerDb, c.req.param("orgId"), { which: periodo }))
  })

  /**
   * Cada acción de la clínica con lo que nos costó (lienzo «Gastos por
   * organización», tablero 2), por agente, profesional o canal y por páginas.
   */
  app.get("/cost-margin/:orgId/actions", async (c) => {
    if (!requireAdmin(c)) return forbid(c)
    const parsed = costActionsQuery.safeParse(c.req.query())
    if (!parsed.success) return validationError(c, parsed.error.issues)
    const query = parsed.data
    return runService(c, 200, () =>
      listClinicCostActions(deps.ownerDb, c.req.param("orgId"), {
        which: query.periodo,
        agent: query.agente,
        professionalId: query.profesional ?? null,
        channel: query.canal ?? null,
        page: query.pagina,
      }),
    )
  })

  // De qué se compone una acción: las pausas, las respuestas o las llamadas de una pregunta (tableros 3 a 5).
  app.get("/cost-margin/:orgId/actions/:key", async (c) => {
    if (!requireAdmin(c)) return forbid(c)
    const key = z.string().regex(/^[aqec]:[0-9a-f-]{36}$/).safeParse(c.req.param("key"))
    if (!key.success) return validationError(c, key.error.issues)
    const which = c.req.query("periodo") === "anterior" ? "anterior" : "actual"
    return runService(c, 200, () => getClinicCostActionDetail(deps.ownerDb, c.req.param("orgId"), { key: key.data, which }))
  })

  app.get("/negotiations", async (c) => {
    if (!requireAdmin(c)) return forbid(c)
    return runService(c, 200, () => listSaasNegotiations(deps.ownerDb, { status: "pendiente" }))
  })

  app.post("/negotiations/:id/decide", async (c) => {
    const actor = requireAdmin(c)
    if (!actor) return forbid(c, "Solo administración aprueba descuentos y pruebas")
    const parsed = z
      .object({ approve: z.boolean() })
      .strict()
      .safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return runStaffWrite(
      c,
      200,
      actor,
      { action: parsed.data.approve ? "saas.negotiation_approved" : "saas.negotiation_rejected", entityId: c.req.param("id") },
      async (tx) => {
        await decideSaasNegotiation(tx, actor, c.req.param("id"), parsed.data.approve)
        return { ok: true }
      },
    )
  })

  app.post("/plans/:id/archive", async (c) => {
    const actor = requireAdmin(c)
    if (!actor) return forbid(c, "Solo administración archiva planes")
    return runStaffWrite(
      c,
      200,
      actor,
      { action: "saas.plan_archived", entityId: c.req.param("id") },
      async (tx) => {
        const row = await archiveSaasPlan(tx, actor.userId, c.req.param("id"))
        return row
      },
    )
  })

  app.get("/methods", async (c) => {
    if (!requireAdmin(c)) return forbid(c)
    const parsed = z
      .object({ includeInactive: z.enum(["0", "1"]).optional() })
      .safeParse(c.req.query())
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return runService(c, 200, () =>
      listSaasPaymentMethods(deps.ownerDb, parsed.data.includeInactive === "1"),
    )
  })

  app.put("/methods", async (c) => {
    const actor = requireAdmin(c)
    if (!actor) return forbid(c, "Solo administración configura medios de pago")
    const parsed = z
      .object({
        code: z.string().trim().min(1, "Escribe el código del medio").max(80, "Escribe el código en 80 caracteres como mucho"),
        name: z.string().trim().min(1, "Escribe el nombre del medio").max(120, "Escribe el nombre en 120 caracteres como mucho"),
        instructions: z.string().max(2000, "Escribe las instrucciones en 2000 caracteres como mucho").nullish(),
        isActive: z.boolean().optional(),
        sortOrder: z.number().int().min(0).max(100000).optional(),
        // «Nuevo medio»: un código ya existente se rechaza (409) en vez de sobrescribirse.
        create: z.boolean().optional(),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return runStaffWrite(
      c,
      200,
      actor,
      { action: "saas.method_saved", metadata: { code: parsed.data.code } },
      async (tx) => {
        const row = await upsertSaasPaymentMethod(tx, actor.userId, parsed.data)
        return row
      },
    )
  })

  // --- Cargos y pagos -----------------------------------------------------------------
  app.post("/charges", async (c) => {
    const actor = requireAdmin(c)
    if (!actor) return forbid(c, "Solo administración crea cargos")
    const parsed = z
      .object({
        organizationId: z.string().min(1),
        planCode: z.string().trim().min(1, "Elige el plan").max(80, "Elige un plan de la lista"),
        periodStart: z.iso.datetime({ offset: true, error: "Elige el inicio del período" }),
        periodEnd: z.iso.datetime({ offset: true, error: "Elige el fin del período" }),
        dueAt: isoDateTime.optional(),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    const body = parsed.data
    return runStaffWrite(
      c,
      201,
      actor,
      {
        action: "saas.charge_created",
        organizationId: body.organizationId,
        metadata: { planCode: body.planCode },
      },
      async (tx) => {
        const row = await createSaasCharge(tx, body.organizationId, actor.userId, {
          planCode: body.planCode,
          periodStart: new Date(body.periodStart),
          periodEnd: new Date(body.periodEnd),
          dueAt: body.dueAt ? new Date(body.dueAt) : undefined,
        })
        return row
      },
    )
  })

  app.get("/charges", async (c) => {
    if (!requireAdmin(c)) return forbid(c)
    const parsed = z
      .object({
        organizationId: z.string().min(1),
        limit: z.coerce.number().int().min(1).max(200).optional(),
      })
      .safeParse(c.req.query())
    if (!parsed.success) return validationError(c, parsed.error.issues)
    const query = parsed.data
    return runService(c, 200, () =>
      listSaasCharges(deps.ownerDb, query.organizationId, query.limit),
    )
  })

  app.get("/payments/pending", async (c) => {
    if (!requireAdmin(c)) return forbid(c)
    const parsed = z
      .object({ limit: z.coerce.number().int().min(1).max(200).optional() })
      .safeParse(c.req.query())
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return runService(c, 200, () => listPendingSaasPayments(deps.ownerDb, parsed.data.limit))
  })

  app.post("/payments/:id/confirm", async (c) => {
    const actor = requireAdmin(c)
    if (!actor) return forbid(c, "Solo administración confirma pagos")
    const parsed = z
      .object({ organizationId: z.string().min(1) })
      .strict()
      .safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return runStaffWrite(
      c,
      200,
      actor,
      { action: "saas.payment_confirmed", organizationId: parsed.data.organizationId },
      async (tx) => {
        const result = await confirmSaasPayment(
          tx,
          parsed.data.organizationId,
          actor.userId,
          c.req.param("id"),
        )
        return result
      },
    )
  })

  app.post("/payments/:id/reverse", async (c) => {
    const actor = requireAdmin(c)
    if (!actor) return forbid(c, "Solo administración reversa pagos")
    const parsed = z
      .object({
        organizationId: z.string().min(1),
        reason: z.string().trim().min(1, "Escribe el motivo").max(2000, "Escribe el motivo en 2000 caracteres como mucho"),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    const body = parsed.data
    return runStaffWrite(
      c,
      200,
      actor,
      {
        action: "saas.payment_reversed",
        organizationId: body.organizationId,
        metadata: { reason: body.reason },
      },
      async (tx) => {
        const result = await reverseSaasPayment(
          tx,
          body.organizationId,
          actor.userId,
          c.req.param("id"),
          body.reason,
        )
        return result
      },
    )
  })

  // «Rechazar» un comprobante pendiente: se cierra con su motivo y no suma al cargo. Lo
  // confirmado se deshace con «Reversar»; esta ruta solo cierra lo pendiente.
  app.post("/payments/:id/reject", async (c) => {
    const actor = requireAdmin(c)
    if (!actor) return forbid(c, "Solo administración rechaza comprobantes")
    const parsed = z
      .object({
        organizationId: z.string().min(1),
        reason: z.string().trim().min(1, "Escribe el motivo").max(500, "Escribe el motivo en 500 caracteres como mucho"),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    const body = parsed.data
    const paymentId = c.req.param("id")
    return runStaffWrite(
      c,
      200,
      actor,
      {
        action: "saas.payment_rejected",
        organizationId: body.organizationId,
        entityId: paymentId,
        metadata: { reason: body.reason },
      },
      (tx) => rejectSaasReceipt(tx, body.organizationId, actor.userId, paymentId, body.reason),
      // Rechazarlo otra vez con el mismo motivo no rechaza nada: la auditoría ya tiene el primero.
      (result) => !result.repeated,
    )
  })

  app.post("/payments/:id/refund", async (c) => {
    const actor = requireAdmin(c)
    if (!actor) return forbid(c, "Solo administración devuelve pagos")
    const parsed = z
      .object({
        organizationId: z.string().min(1),
        reason: z.string().trim().min(1, "Escribe el motivo").max(2000, "Escribe el motivo en 2000 caracteres como mucho"),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    const body = parsed.data
    return runStaffWrite(
      c,
      200,
      actor,
      {
        action: "saas.payment_refunded",
        organizationId: body.organizationId,
        metadata: { reason: body.reason },
      },
      async (tx) => {
        const result = await refundSaasPayment(
          tx,
          body.organizationId,
          actor.userId,
          c.req.param("id"),
          body.reason,
        )
        return result
      },
    )
  })
  // Staff registra un pago recibido (D1, transferencia sin upload del
  // cliente): misma submit+confirm en una tx, una sola auditoría staff.
  app.post("/payments/manual", async (c) => {
    const actor = requireAdmin(c)
    if (!actor) return forbid(c, "Solo administración registra pagos")
    const form = await c.req.formData().catch(() => null)
    if (!form) return c.json(errorBody(c, "VALIDATION", "Adjunta el comprobante"), 400)
    const field = (name: string): string | null => {
      const raw: unknown = form.get(name)
      return typeof raw === "string" ? raw : null
    }
    const organizationId = field("organizationId")
    const chargeId = field("chargeId")
    const methodCode = field("methodCode")
    const amountRaw = field("amountCents")
    const idempotencyKey = field("idempotencyKey")
    const notes = field("notes")
    const paidAtRaw = field("paidAt")
    const file: unknown = form.get("file")
    // Cada dato que falta se dice en su campo (nombres del multipart).
    const missing: Record<string, string> = {}
    if (!organizationId) missing.organizationId = "Elige la clínica"
    if (!chargeId) missing.chargeId = "Elige el cargo"
    if (!methodCode) missing.methodCode = "Elige el medio usado"
    if (!amountRaw) missing.amountCents = "Escribe el importe"
    if (!(file instanceof File)) missing.file = "Adjunta el comprobante recibido"
    if (!organizationId || !chargeId || !methodCode || !amountRaw || !idempotencyKey || !(file instanceof File)) {
      return c.json(errorBody(c, "VALIDATION", "Faltan datos del pago", missing), 400)
    }
    const amountCents = Number(amountRaw)
    if (!Number.isInteger(amountCents) || amountCents <= 0) {
      const message = "El importe debe ser un entero mayor que cero"
      return c.json(errorBody(c, "VALIDATION", message, { amountCents: message }), 400)
    }
    let paidAt: Date | undefined
    if (paidAtRaw) {
      const parsed = new Date(paidAtRaw)
      if (!Number.isFinite(parsed.getTime())) {
        const message = "Elige la fecha de pago"
        return c.json(errorBody(c, "VALIDATION", message, { paidAt: message }), 400)
      }
      paidAt = parsed
    }
    const validMime: readonly string[] = RECEIPT_UPLOAD_MIME
    if (!validMime.includes(file.type)) {
      const message = "El comprobante debe ser PNG, JPG, WebP o PDF"
      return c.json(errorBody(c, "VALIDATION", message, { file: message }), 400)
    }
    if (file.size > RECEIPT_UPLOAD_MAX_BYTES || file.size === 0) {
      const message = "El comprobante debe pesar entre 1 B y 10 MB"
      return c.json(errorBody(c, "VALIDATION", message, { file: message }), 400)
    }
    const bytes = new Uint8Array(await file.arrayBuffer())
    return runStaffWrite(
      c,
      201,
      actor,
      { action: "saas.payment_manual", organizationId, metadata: { amountCents, methodCode } },
      (tx) =>
        registerManualSaasPayment(tx, { storage: deps.storage }, organizationId, actor.userId, {
          chargeId,
          methodCode,
          amountCents,
          receipt: { bytes, contentType: file.type, filename: file.name },
          idempotencyKey,
          notes: notes ?? undefined,
          paidAt,
        }),
    )
  })

  app.get("/payments/receipt", async (c) => {
    if (!requireAdmin(c)) return forbid(c)
    const parsed = z
      .object({ organizationId: z.string().min(1), paymentId: z.string().min(1) })
      .safeParse(c.req.query())
    if (!parsed.success) return validationError(c, parsed.error.issues)
    const query = parsed.data
    return runService(c, 200, () =>
      getSaasReceiptUrl(
        deps.ownerDb,
        { storage: deps.storage },
        query.organizationId,
        query.paymentId,
      ),
    )
  })

  // --- Vendedores y liquidaciones ----------------------------------------------------------
  app.get("/sellers", async (c) => {
    if (!requireAdmin(c)) return forbid(c)
    const parsed = z
      .object({ includeInactive: z.enum(["0", "1"]).optional() })
      .safeParse(c.req.query())
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return runService(c, 200, () =>
      listSaasSellers(deps.ownerDb, parsed.data.includeInactive === "1"),
    )
  })

  app.put("/sellers", async (c) => {
    const actor = requireAdmin(c)
    if (!actor) return forbid(c, "Solo administración gestiona vendedores")
    const parsed = z
      .object({
        userId: z.string().min(1).nullish(),
        displayName: z.string().trim().min(1, "Escribe el nombre del vendedor").max(120, "Escribe el nombre en 120 caracteres como mucho"),
        rateBps: z
          .number({ error: "Escribe el porcentaje" })
          .int("El porcentaje admite hasta dos decimales")
          .min(0, "El porcentaje debe estar entre 0 y 100 %")
          .max(10000, "El porcentaje debe estar entre 0 y 100 %"),
        windowDays: z
          .number({ error: "Escribe la ventana en días" })
          .int("Escribe la ventana en días enteros")
          .min(0, "La ventana debe estar entre 0 y 730 días")
          .max(730, "La ventana debe estar entre 0 y 730 días")
          .optional(),
        isActive: z.boolean().optional(),
        /** Para editar uno que ya existe. */
        id: z.uuid().nullish(),
        /** Correo de su cuenta: con ella entra a «Mis ganancias». */
        email: z.email("Escribe un correo válido").max(320).nullish(),
        /** Quien lo trajo (plan de partners). */
        parentSellerId: z.uuid().nullish(),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    const { email, ...input } = parsed.data
    return runStaffWrite(
      c,
      200,
      actor,
      { action: "saas.seller_saved", metadata: { displayName: input.displayName } },
      async (tx) => {
        let userId = input.userId
        if (email) {
          const [account] = await tx
            .select({ id: user.id })
            .from(user)
            .where(sql`lower(${user.email}) = ${email.trim().toLowerCase()}`)
            .limit(1)
          if (!account) throw invalidField("email", "No hay una cuenta con ese correo: que se registre primero")
          userId = account.id
        }
        return upsertSaasSeller(tx, actor.userId, { ...input, userId })
      },
    )
  })

  /** Activar a quien entró con el enlace de un partner. */
  app.post("/sellers/:id/activate", async (c) => {
    const actor = requireAdmin(c)
    if (!actor) return forbid(c, "Solo administración gestiona partners")
    const id = z.uuid().safeParse(c.req.param("id"))
    if (!id.success) return validationError(c, id.error.issues)
    return runStaffWrite(c, 200, actor, { action: "saas.partner_activated", entityId: id.data }, async (tx) => {
      await activatePartner(tx, id.data)
      return { ok: true }
    })
  })

  /** El plan de partners vigente (comisiones de la red). */
  app.get("/partner-plan", async (c) => {
    if (!requireAdmin(c)) return forbid(c)
    return runService(c, 200, async () => {
      const plan = await getPartnerPlan(deps.ownerDb)
      return { ...plan, rates: partnerTierRates(plan) }
    })
  })

  app.put("/partner-plan", async (c) => {
    const actor = requireAdmin(c)
    if (!actor) return forbid(c, "Solo administración cambia el plan de partners")
    const bps = z.number({ error: "Escribe el porcentaje" }).int("Usa hasta dos decimales").min(0, "Entre 0 y 100 %").max(10000, "Entre 0 y 100 %")
    const parsed = z
      .object({
        firstPaymentBps: bps,
        monthlyBps: bps,
        uplineShareBps: bps,
        uplineLevels: z.number({ error: "Escribe los niveles" }).int("Un número entero").min(0, "De 0 a 10").max(10, "De 0 a 10"),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return runStaffWrite(c, 200, actor, { action: "saas.partner_plan_saved", metadata: parsed.data }, async (tx) => {
      const plan = await savePartnerPlan(tx, actor.userId, parsed.data)
      return { ...plan, rates: partnerTierRates(plan) }
    })
  })

  app.get("/reward-levels", async (c) => {
    if (!requireAdmin(c)) return forbid(c)
    return runService(c, 200, () => listRewardLevels(deps.ownerDb))
  })

  const levelInput = z
    .object({
      name: z.string().trim().min(1, "Escribe el nombre del nivel").max(60, "Hasta 60 letras"),
      gift: z.string().trim().min(1, "Escribe el premio").max(120, "Hasta 120 letras"),
      minBillingCents: z.number({ error: "Escribe la facturación al mes" }).int().min(0, "Escribe la facturación al mes").max(2_000_000_000),
      minClients: z.number().int().min(1, "Desde 1, o vacío si no se pide").max(1_000_000).nullable(),
      minPartners: z.number().int().min(1, "Desde 1, o vacío si no se pide").max(1_000_000).nullable(),
    })
    .strict()

  app.post("/reward-levels", async (c) => {
    const actor = requireAdmin(c)
    if (!actor) return forbid(c, "Solo administración cambia los premios")
    const parsed = levelInput.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return runStaffWrite(c, 201, actor, { action: "saas.reward_level_saved", metadata: { name: parsed.data.name } }, async (tx) => {
      await saveRewardLevel(tx, parsed.data)
      return { ok: true }
    })
  })

  app.put("/reward-levels/:id", async (c) => {
    const actor = requireAdmin(c)
    if (!actor) return forbid(c, "Solo administración cambia los premios")
    const id = z.uuid().safeParse(c.req.param("id"))
    if (!id.success) return validationError(c, id.error.issues)
    const parsed = levelInput.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return runStaffWrite(c, 200, actor, { action: "saas.reward_level_saved", entityId: id.data }, async (tx) => {
      await saveRewardLevel(tx, { ...parsed.data, id: id.data })
      return { ok: true }
    })
  })

  app.delete("/reward-levels/:id", async (c) => {
    const actor = requireAdmin(c)
    if (!actor) return forbid(c, "Solo administración cambia los premios")
    const id = z.uuid().safeParse(c.req.param("id"))
    if (!id.success) return validationError(c, id.error.issues)
    return runStaffWrite(c, 200, actor, { action: "saas.reward_level_archived", entityId: id.data }, async (tx) => {
      await archiveRewardLevel(tx, id.data)
      return { ok: true }
    })
  })

  app.get("/rewards/pending", async (c) => {
    if (!requireAdmin(c)) return forbid(c)
    return runService(c, 200, () => listPendingRewards(deps.ownerDb))
  })

  app.post("/rewards/:id/delivered", async (c) => {
    const actor = requireAdmin(c)
    if (!actor) return forbid(c, "Solo administración marca los premios")
    const id = z.uuid().safeParse(c.req.param("id"))
    if (!id.success) return validationError(c, id.error.issues)
    return runStaffWrite(c, 200, actor, { action: "saas.reward_delivered", entityId: id.data }, async (tx) => {
      await markRewardDelivered(tx, actor.userId, id.data)
      return { ok: true }
    })
  })

  app.get("/commissions/pending", async (c) => {
    if (!requireAdmin(c)) return forbid(c)
    const parsed = z.object({ sellerId: z.string().min(1).optional() }).safeParse(c.req.query())
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return runService(c, 200, () => listPendingSaasCommissions(deps.ownerDb, parsed.data.sellerId))
  })

  app.get("/settlements", async (c) => {
    if (!requireAdmin(c)) return forbid(c)
    const parsed = z
      .object({
        sellerId: z.string().min(1).optional(),
        limit: z.coerce.number().int().min(1).max(200).optional(),
      })
      .safeParse(c.req.query())
    if (!parsed.success) return validationError(c, parsed.error.issues)
    const query = parsed.data
    return runService(c, 200, () => listSaasSettlements(deps.ownerDb, query.sellerId, query.limit))
  })

  // Liquida y envía UN resumen por correo (dedupeKey por liquidación; en
  // repetición no hay `email` y no se reenvía nada).
  app.post("/settlements", async (c) => {
    const actor = requireAdmin(c)
    if (!actor) return forbid(c, "Solo administración liquida comisiones")
    const parsed = z
      .object({
        sellerId: z.string().min(1, "Elige el vendedor"),
        year: z
          .number({ error: "Escribe el año" })
          .int("Escribe el año con cuatro cifras")
          .min(2000, "El año debe estar entre 2000 y 2100")
          .max(2100, "El año debe estar entre 2000 y 2100"),
        month: z
          .number({ error: "Escribe el mes" })
          .int("Escribe el mes con un número del 1 al 12")
          .min(1, "El mes debe estar entre 1 y 12")
          .max(12, "El mes debe estar entre 1 y 12"),
        currency,
        notes: z.string().max(2000).nullish(),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    const body = parsed.data
    try {
      // Negocio + reclamo + auditoría en una sola transacción; el SMTP va
      // después del commit y se cierra como enviado/incierto (sin reintento
      // ciego). La repetición devuelve la liquidación sin `email`: no reenvía.
      const result = await deps.ownerDb.transaction(async (tx) => {
        const settled = await settleSaasCommissions(tx, actor.userId, {
          sellerId: body.sellerId,
          year: body.year,
          month: body.month,
          currency: body.currency,
          notes: body.notes,
        })
        if (settled.email) {
          const claimed = await claimSaasNoticeMail(
            tx,
            settled.email.organizationId,
            settled.email.dedupeKey,
          )
          if (!claimed)
            throw new ServiceError("SAAS_MAIL_CLAIMED", 409, "La liquidación ya fue notificada")
        }
        await writeAdminAudit(tx, actor, {
          action: "saas.settled",
          entityId: settled.settlement.id,
          metadata: {
            sellerId: body.sellerId,
            year: body.year,
            month: body.month,
            totalCents: settled.settlement.totalCents,
          },
        })
        return settled
      })
      if (result.email) {
        try {
          await deps.mailer.send({
            to: result.email.to,
            subject: result.email.subject,
            html: result.email.html,
            text: result.email.text,
          })
          await completeSaasNoticeMail(
            deps.ownerDb,
            result.email.organizationId,
            result.email.dedupeKey,
            true,
          )
        } catch (error) {
          const detail = error instanceof Error ? error.message : "fallo de envío"
          await completeSaasNoticeMail(
            deps.ownerDb,
            result.email.organizationId,
            result.email.dedupeKey,
            false,
            detail,
          )
        }
      }
      return c.json({ data: result.settlement }, 201)
    } catch (e) {
      if (e instanceof ServiceError) {
        return c.json(errorBody(c, e.code, e.message, e.fields), e.status)
      }
      throw e
    }
  })

  app.post("/settlements/:id/void", async (c) => {
    const actor = requireAdmin(c)
    if (!actor) return forbid(c, "Solo administración anula liquidaciones")
    const parsed = z
      .object({ reason: z.string().trim().min(1, "Escribe el motivo").max(2000, "Escribe el motivo en 2000 caracteres como mucho") })
      .strict()
      .safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return runStaffWrite(
      c,
      200,
      actor,
      {
        action: "saas.settlement_voided",
        entityId: c.req.param("id"),
        metadata: { reason: parsed.data.reason },
      },
      async (tx) => {
        await voidSaasSettlement(tx, actor.userId, c.req.param("id"), parsed.data.reason)
        return { ok: true }
      },
    )
  })

  return app
}

// --- Rutas de cuenta (panel): sesión + membresía propias ---------------------------------------

async function accountMember(deps: SaasBillingAccountDeps, c: Context, orgId: string) {
  const session = await deps.auth.api.getSession({ headers: c.req.raw.headers })
  if (!session) return null
  const [membership] = await deps.db
    .select({ role: member.role })
    .from(member)
    .where(and(eq(member.userId, session.user.id), eq(member.organizationId, orgId)))
    .limit(1)
  if (!membership) return null
  return { userId: session.user.id, sessionId: session.session.id, role: membership.role }
}
/**
 * Si la clínica pide verificación en dos pasos (ADR 0107) y esta sesión no la
 * pasó, la respuesta que da toda la app; si no, null. Lo de la facturación con
 * importes y cambios lo pasa, como el resto de lo que administra.
 */
async function twoFactorRefusal(
  deps: SaasBillingAccountDeps,
  c: Context,
  orgId: string,
  membership: { userId: string; sessionId: string },
): Promise<Response | null> {
  const gate = await clinicTwoFactorGate(deps.ownerDb, { orgId, userId: membership.userId, sessionId: membership.sessionId })
  if (gate === "activar") {
    return c.json(errorBody(c, "TWO_FACTOR_REQUIRED", "Esta clínica pide verificación en dos pasos: actívala en Mi perfil"), 403)
  }
  if (gate === "codigo") {
    return c.json(errorBody(c, "TWO_FACTOR_CODE_REQUIRED", "Esta clínica pide el código de tu app de autenticación"), 403)
  }
  return null
}

/**
 * Miembro que ve Facturación (`seesBilling`: owner/admin), o null (sin sesión,
 * sin membresía u otro rol, o sin el código que pide la clínica: ADR 0107).
 */
async function accountOwnerOrAdmin(deps: SaasBillingAccountDeps, c: Context, orgId: string) {
  const membership = await accountMember(deps, c, orgId)
  if (!membership) return null
  if (!seesBilling(membership.role)) return null
  if (await clinicTwoFactorGate(deps.ownerDb, { orgId, userId: membership.userId, sessionId: membership.sessionId })) return null
  return membership
}

/** Lo de cada agente en «Cada acción» (tablero C2). */
const AGENT_KINDS: Record<"sofi" | "clio" | "argos" | "almacenamiento", readonly string[]> = {
  sofi: ["conversacion"],
  clio: ["consulta"],
  argos: ["cita", "preguntas"],
  almacenamiento: ["almacenamiento"],
}

const RECEIPT_UPLOAD_MIME = ["image/png", "image/jpeg", "image/webp", "application/pdf"] as const
const RECEIPT_UPLOAD_MAX_BYTES = 10 * 1024 * 1024

export function createAccountBillingRoute(deps: SaasBillingAccountDeps) {
  const app = new Hono()

  // Estado ligero para el launcher del panel: cualquier miembro, sin
  // importes (el saldo y el uso solo salen por /subscription con owner/admin).
  app.get("/status", async (c) => {
    const orgId = c.req.query("orgId")
    if (!orgId) return c.json(errorBody(c, "VALIDATION", "Falta la organización"), 400)
    const membership = await accountMember(deps, c, orgId)
    if (!membership)
      return c.json(errorBody(c, "FORBIDDEN", "No eres miembro de esta organización"), 403)
    return runService(c, 200, () =>
      withOrgContext(deps.db, orgId, async (tx) => {
        const summary = await getOrganizationBillingSummary(tx, orgId)
        return {
          status: summary.status,
          isDemo: summary.isDemo,
          restricted: summary.restricted,
          restrictReason: summary.restrictReason,
          pauseReason: summary.pauseReason,
          trialEndsAt: summary.trialEndsAt,
          graceEndsAt: summary.graceEndsAt,
          // El día en que pasa a solo lectura: el de la franja, el correo de la víspera y el ciclo.
          readOnlyAt: summary.readOnlyAt,
          currentPeriodEnd: summary.currentPeriodEnd,
          planCode: summary.plan?.code ?? null,
          planName: summary.plan?.name ?? null,
          currency: summary.currency,
        }
      }),
    )
  })

  // Ficha completa con importes: solo owner/admin.
  app.get("/subscription", async (c) => {
    const orgId = c.req.query("orgId")
    if (!orgId) return c.json(errorBody(c, "VALIDATION", "Falta la organización"), 400)
    const membership = await accountMember(deps, c, orgId)
    if (!membership)
      return c.json(errorBody(c, "FORBIDDEN", "No eres miembro de esta organización"), 403)
    if (!seesBilling(membership.role)) {
      return c.json(errorBody(c, "FORBIDDEN", "Solo quien administra ve la facturación"), 403)
    }
    const refusal = await twoFactorRefusal(deps, c, orgId, membership)
    if (refusal) return refusal
    return runService(c, 200, () =>
      withOrgContext(deps.db, orgId, (tx) => getOrganizationBillingSummary(tx, orgId)),
    )
  })

  app.get("/plans", async (c) => {
    const orgId = c.req.query("orgId")
    if (!orgId) return c.json(errorBody(c, "VALIDATION", "Falta la organización"), 400)
    const membership = await accountOwnerOrAdmin(deps, c, orgId)
    if (!membership)
      return c.json(errorBody(c, "FORBIDDEN", "Solo quien administra ve los planes"), 403)
    return runService(c, 200, () => withOrgContext(deps.db, orgId, (tx) => listClinicPlans(tx, orgId)))
  })
  // C2: lo que hicieron los agentes en el tramo que corre, con sus precios (ADR 0031).
  app.get("/consumption", async (c) => {
    const orgId = c.req.query("orgId")
    if (!orgId) return c.json(errorBody(c, "VALIDATION", "Falta la organización"), 400)
    const membership = await accountOwnerOrAdmin(deps, c, orgId)
    if (!membership)
      return c.json(errorBody(c, "FORBIDDEN", "Solo quien administra ve el consumo"), 403)
    return runService(c, 200, () =>
      withOrgContext(deps.db, orgId, async (tx) => {
        const summary = await getOrganizationBillingSummary(tx, orgId)
        const sub = await getSaasSubscription(tx, orgId)
        const terms = await getClinicSaasTerms(tx)
        return {
          ...(await getSaasConsumption(tx, orgId)),
          spendCapCents: sub?.spendCapCents ?? null,
          // Los niveles del medidor: los mismos de los avisos (condiciones comerciales).
          warnPercent: terms.warnPercent,
          alarmPercent: terms.alarmPercent,
          charging: isChargingPeriod(summary.status, summary.isDemo),
          // Preguntas a Argos del mes y lo guardado (ADR 0085).
          argos: await getArgosAllowance(tx, orgId),
          storage: await getStorageUsage(tx, orgId),
          tax: await saasTaxOf(tx, orgId),
        }
      }),
    )
  })

  // Las condiciones comerciales que la clínica lee en Plan y pagos, «Pedir
  // revisión», el presupuesto del mes y Reportes (ADR 0074): las que rigen hoy.
  app.get("/terms", async (c) => {
    const orgId = c.req.query("orgId")
    if (!orgId) return c.json(errorBody(c, "VALIDATION", "Falta la organización"), 400)
    const membership = await accountOwnerOrAdmin(deps, c, orgId)
    if (!membership) return c.json(errorBody(c, "FORBIDDEN", "Solo quien administra ve las condiciones del plan"), 403)
    return runService(c, 200, () => withOrgContext(deps.db, orgId, (tx) => getClinicSaasTerms(tx)))
  })

  // C4: avisos de la prueba, del crédito y del tope; solo owner/admin los ve.
  // La franja de avisos de la clínica (ADR 0065): cualquier miembro; el
  // servicio decide qué ve cada uno según su rol.
  app.get("/notices", async (c) => {
    const orgId = c.req.query("orgId")
    if (!orgId) return c.json(errorBody(c, "VALIDATION", "Falta la organización"), 400)
    const membership = await accountMember(deps, c, orgId)
    if (!membership)
      return c.json(errorBody(c, "FORBIDDEN", "No eres miembro de esta organización"), 403)
    // La franja es de todos; con importes solo para quien pasó la verificación que pide la clínica
    // (ADR 0107). Si falta, sus avisos son los de quien no ve la facturación.
    const gated =
      seesBilling(membership.role) &&
      (await clinicTwoFactorGate(deps.ownerDb, { orgId, userId: membership.userId, sessionId: membership.sessionId })) !== null
    const viewer = gated ? { ...membership, billing: false } : membership
    return runService(c, 200, () => withOrgContext(deps.db, orgId, (tx) => getClinicNotices(tx, orgId, viewer)))
  })

  app.get("/alerts", async (c) => {
    const orgId = c.req.query("orgId")
    if (!orgId) return c.json(errorBody(c, "VALIDATION", "Falta la organización"), 400)
    const membership = await accountMember(deps, c, orgId)
    if (!membership)
      return c.json(errorBody(c, "FORBIDDEN", "No eres miembro de esta organización"), 403)
    if (!seesBilling(membership.role)) return c.json({ data: [] })
    const refusal = await twoFactorRefusal(deps, c, orgId, membership)
    if (refusal) return refusal
    return runService(c, 200, () => withOrgContext(deps.db, orgId, (tx) => getSaasAlerts(tx, orgId)))
  })

  // C5: el presupuesto del mes, por encima del crédito (ADR 0085).
  app.post("/spend-cap", async (c) => {
    const parsed = z
      .object({
        orgId: z.string().min(1),
        capCents: z
          .number("El presupuesto debe ser un importe válido")
          .int("El presupuesto debe ser un importe válido")
          .min(0, "El presupuesto no puede ser negativo")
          .max(2147483647, "El presupuesto es demasiado alto")
          .nullable(),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    const membership = await accountOwnerOrAdmin(deps, c, parsed.data.orgId)
    if (!membership)
      return c.json(errorBody(c, "FORBIDDEN", "Solo quien administra cambia el tope"), 403)
    return runService(c, 200, () =>
      withOrgContext(deps.db, parsed.data.orgId, async (tx) => {
        await setSaasSpendCap(tx, parsed.data.orgId, membership.userId, parsed.data.capCents)
        return { ok: true }
      }),
    )
  })

  // Argos llegó a las preguntas del mes: quien administra suma un paquete (ADR 0085).
  app.post("/argos-pack", async (c) => {
    const parsed = z.object({ orgId: z.string().min(1) }).strict().safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    const membership = await accountOwnerOrAdmin(deps, c, parsed.data.orgId)
    if (!membership) return c.json(errorBody(c, "FORBIDDEN", "Solo quien administra suma preguntas a Argos"), 403)
    return runService(c, 200, () =>
      withOrgContext(deps.db, parsed.data.orgId, (tx) => addArgosPack(tx, parsed.data.orgId, { automatic: false })),
    )
  })

  // «Sumar solas»: al acabar las preguntas, se suma un paquete sin preguntar.
  app.post("/argos-auto-pack", async (c) => {
    const parsed = z.object({ orgId: z.string().min(1), on: z.boolean() }).strict().safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    const membership = await accountOwnerOrAdmin(deps, c, parsed.data.orgId)
    if (!membership) return c.json(errorBody(c, "FORBIDDEN", "Solo quien administra cambia esto"), 403)
    return runService(c, 200, () =>
      withOrgContext(deps.db, parsed.data.orgId, async (tx) => {
        await setArgosAutoPack(tx, parsed.data.orgId, parsed.data.on)
        return getArgosAllowance(tx, parsed.data.orgId)
      }),
    )
  })

  // C3: cada acción del tramo con su estado; las citas que esperan asistencia al final.
  app.get("/actions", async (c) => {
    const orgId = c.req.query("orgId")
    if (!orgId) return c.json(errorBody(c, "VALIDATION", "Falta la organización"), 400)
    const membership = await accountOwnerOrAdmin(deps, c, orgId)
    if (!membership)
      return c.json(errorBody(c, "FORBIDDEN", "Solo quien administra ve el consumo"), 403)
    const parsed = z
      .object({
        orgId: z.string(),
        kind: z.enum(SAAS_ACTION_KINDS).optional(),
        // De quién es (tablero C2): Argos son sus citas recuperadas y sus paquetes de preguntas.
        agente: z.enum(["sofi", "clio", "argos", "almacenamiento"]).optional(),
        state: z.enum(["esperando"]).optional(),
        // El mes anterior también se ve, para pedir revisión de lo ya facturado (decisión 7).
        periodo: z.enum(["actual", "anterior"]).default("actual"),
        limit: z.coerce.number().int().min(1).max(100).default(50),
        offset: z.coerce.number().int().min(0).default(0),
      })
      .safeParse(c.req.query())
    if (!parsed.success) return validationError(c, parsed.error.issues)
    const query = parsed.data
    return runService(c, 200, () =>
      withOrgContext(deps.db, orgId, async (tx) => {
        const current = await currentSaasPeriod(tx, orgId)
        const previous = await previousSaasPeriod(tx, orgId, current)
        // El mes anterior ya cobrado se ve con el crédito que guardó su cargo, no con el del plan de hoy.
        const period =
          query.periodo === "anterior"
            ? { start: previous.start, end: previous.end, credit: "mes" as const, creditCents: previous.creditCents ?? current.creditCents }
            : current
        const pending = query.periodo === "anterior" ? [] : await listPendingRecoveries(tx, orgId)
        // Lo que no se cobra (anulado, dentro de una cita o devuelto) se dice en su fila, no se esconde.
        const rows =
          query.state === "esperando"
            ? pending
            : [...(await listPeriodActions(tx, orgId, period)).reverse(), ...pending].filter(
                (row) => (!query.kind || row.kind === query.kind) && (!query.agente || AGENT_KINDS[query.agente].includes(row.kind)),
              )
        const shown = rows.slice(query.offset, query.offset + query.limit)
        // Si la persona viene a la cita que reservó Sofi, la conversación sube a Agenda: se dice en su fila.
        const agenda = query.periodo === "anterior" ? new Map<string, number | null>() : await agendaPendingOf(tx, orgId, shown)
        return {
          period: { start: period.start, end: period.end, credit: period.credit },
          previous: { start: previous.start, end: previous.end },
          total: rows.length,
          pending: pending.length,
          items: shown.map((row) => (agenda.has(row.id) ? { ...row, agendaPendingMicros: agenda.get(row.id) ?? null } : row)),
        }
      }),
    )
  })

  // «Pedir revisión» de una fila (ADR 0054): solo quien administra, como todo lo del cobro.
  app.post("/actions/:id/review", async (c) => {
    const parsed = z
      .object({
        orgId: z.string().min(1),
        reason: z.enum(SAAS_REVIEW_REASONS, "Elige por qué no debió cobrarse"),
        note: z.string().max(1000, "Lo que cuentas admite hasta 1000 caracteres").nullable().optional(),
        allowRead: z.boolean().optional(),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    const membership = await accountOwnerOrAdmin(deps, c, parsed.data.orgId)
    if (!membership)
      return c.json(errorBody(c, "FORBIDDEN", "Solo quien administra pide revisar un cobro"), 403)
    const roleLabel = membership.role === "owner" ? "Dueño" : "Administración"
    return runService(c, 201, () =>
      withOrgContext(deps.db, parsed.data.orgId, (tx) =>
        requestActionReview(tx, parsed.data.orgId, { userId: membership.userId, roleLabel }, {
          actionId: c.req.param("id"),
          reason: parsed.data.reason,
          note: parsed.data.note ?? null,
          allowRead: parsed.data.allowRead ?? false,
        }),
      ),
    )
  })

  // Medios que configuró administración (con instrucciones reales de pago).
  app.get("/methods", async (c) => {
    const orgId = c.req.query("orgId")
    if (!orgId) return c.json(errorBody(c, "VALIDATION", "Falta la organización"), 400)
    const membership = await accountOwnerOrAdmin(deps, c, orgId)
    if (!membership)
      return c.json(errorBody(c, "FORBIDDEN", "Solo quien administra ve los medios de pago"), 403)
    return runService(c, 200, () =>
      withOrgContext(deps.db, orgId, (tx) => listSaasPaymentMethods(tx, false)),
    )
  })

  app.get("/charges", async (c) => {
    const orgId = c.req.query("orgId")
    if (!orgId) return c.json(errorBody(c, "VALIDATION", "Falta la organización"), 400)
    const membership = await accountOwnerOrAdmin(deps, c, orgId)
    if (!membership)
      return c.json(errorBody(c, "FORBIDDEN", "Solo quien administra ve los cargos"), 403)
    // Cada cargo con sus líneas: la factura suma exactamente lo que se ve (ADR 0031).
    return runService(c, 200, () =>
      withOrgContext(deps.db, orgId, async (tx) => {
        const charges = await listSaasCharges(tx, orgId)
        const lines = await listSaasChargeLines(tx, orgId, charges.map((charge) => charge.id))
        return charges.map((charge) => ({ ...charge, lines: lines.filter((line) => line.chargeId === charge.id) }))
      }),
    )
  })

  app.get("/payments", async (c) => {
    const orgId = c.req.query("orgId")
    if (!orgId) return c.json(errorBody(c, "VALIDATION", "Falta la organización"), 400)
    const membership = await accountOwnerOrAdmin(deps, c, orgId)
    if (!membership)
      return c.json(errorBody(c, "FORBIDDEN", "Solo quien administra ve los pagos"), 403)
    return runService(c, 200, () =>
      withOrgContext(deps.db, orgId, (tx) => listSaasPayments(tx, orgId)),
    )
  })

  app.get("/usage", async (c) => {
    const orgId = c.req.query("orgId")
    if (!orgId) return c.json(errorBody(c, "VALIDATION", "Falta la organización"), 400)
    const membership = await accountOwnerOrAdmin(deps, c, orgId)
    if (!membership)
      return c.json(errorBody(c, "FORBIDDEN", "Solo quien administra ve el uso"), 403)
    return runService(c, 200, () =>
      withOrgContext(deps.db, orgId, (tx) => getSaasUsage30d(tx, orgId)),
    )
  })

  // Elegir/cambiar plan: owner/admin, disponible aun en restricción.
  app.post("/plan", async (c) => {
    const parsed = z
      .object({ orgId: z.string().min(1), planCode: z.string().trim().min(1).max(80) })
      .strict()
      .safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    const body = parsed.data
    const membership = await accountMember(deps, c, body.orgId)
    if (!membership)
      return c.json(errorBody(c, "FORBIDDEN", "No eres miembro de esta organización"), 403)
    if (!seesBilling(membership.role)) {
      return c.json(errorBody(c, "FORBIDDEN", "Solo quien administra puede cambiar el plan"), 403)
    }
    const refusal = await twoFactorRefusal(deps, c, body.orgId, membership)
    if (refusal) return refusal
    return runService(c, 200, () =>
      withOrgContext(deps.db, body.orgId, (tx) =>
        chooseSaasPlan(tx, body.orgId, membership.userId, body.planCode),
      ),
    )
  })

  // Registrar comprobante (multipart): owner/admin, disponible en restricción.
  app.post("/receipts", async (c) => {
    const form = await c.req.formData().catch(() => null)
    if (!form) return c.json(errorBody(c, "VALIDATION", "Adjunta el comprobante"), 400)
    const field = (name: string): string | null => {
      const raw: unknown = form.get(name)
      return typeof raw === "string" ? raw : null
    }
    const orgId = field("orgId")
    const chargeId = field("chargeId")
    const methodCode = field("methodCode")
    const amountRaw = field("amountCents")
    const idempotencyKey = field("idempotencyKey")
    const notes = field("notes")
    const file: unknown = form.get("file")
    if (!orgId || !idempotencyKey) {
      return c.json(errorBody(c, "VALIDATION", "Faltan datos del comprobante"), 400)
    }
    // Lo que falta, junto a su campo (con el nombre del formulario multipart).
    const missing: Record<string, string> = {}
    if (!chargeId) missing.chargeId = "Elige el cargo"
    if (!methodCode) missing.methodCode = "Elige el medio usado"
    if (!amountRaw) missing.amountCents = "Escribe el importe"
    if (!(file instanceof File)) missing.file = "Adjunta el comprobante"
    if (!chargeId || !methodCode || !amountRaw || !(file instanceof File)) {
      return c.json(errorBody(c, "VALIDATION", "Faltan datos del comprobante", missing), 400)
    }
    const amountCents = Number(amountRaw)
    if (!Number.isInteger(amountCents) || amountCents <= 0) {
      const message = "El importe debe ser un entero mayor que cero"
      return c.json(errorBody(c, "VALIDATION", message, { amountCents: message }), 400)
    }
    const validMime: readonly string[] = RECEIPT_UPLOAD_MIME
    if (!validMime.includes(file.type)) {
      const message = "El comprobante debe ser PNG, JPG, WebP o PDF"
      return c.json(errorBody(c, "VALIDATION", message, { file: message }), 400)
    }
    if (file.size > RECEIPT_UPLOAD_MAX_BYTES || file.size === 0) {
      const message = "El comprobante debe pesar entre 1 B y 10 MB"
      return c.json(errorBody(c, "VALIDATION", message, { file: message }), 400)
    }
    const membership = await accountMember(deps, c, orgId)
    if (!membership)
      return c.json(errorBody(c, "FORBIDDEN", "No eres miembro de esta organización"), 403)
    if (!seesBilling(membership.role)) {
      return c.json(errorBody(c, "FORBIDDEN", "Solo quien administra registra comprobantes"), 403)
    }
    const refusal = await twoFactorRefusal(deps, c, orgId, membership)
    if (refusal) return refusal
    const bytes = new Uint8Array(await file.arrayBuffer())
    return runService(c, 201, () =>
      withOrgContext(deps.db, orgId, (tx) =>
        submitSaasReceipt(tx, { storage: deps.storage }, orgId, membership.userId, {
          chargeId,
          methodCode,
          amountCents,
          receipt: { bytes, contentType: file.type, filename: file.name },
          idempotencyKey,
          notes: notes ?? undefined,
        }),
      ),
    )
  })

  app.get("/receipts/:paymentId/url", async (c) => {
    const orgId = c.req.query("orgId")
    if (!orgId) return c.json(errorBody(c, "VALIDATION", "Falta la organización"), 400)
    const membership = await accountOwnerOrAdmin(deps, c, orgId)
    if (!membership)
      return c.json(errorBody(c, "FORBIDDEN", "Solo quien administra ve el comprobante"), 403)
    return runService(c, 200, () =>
      withOrgContext(deps.db, orgId, (tx) =>
        getSaasReceiptUrl(tx, { storage: deps.storage }, orgId, c.req.param("paymentId")),
      ),
    )
  })

  return app
}

/**
 * Guard comercial con db explícita (sin contexto mágico). El padre monta el
 * cierre tras el guard de org, omitiendo GET/HEAD, ayuda y lecturas con flag
 * de usuario:
 * `guarded.use("/ruta/*", (c, next) => requireSaasAccess(deps.db, "operar")(c, next))`.
 * Nunca en `/api/account/billing`, `/api/account/support`, webhooks ni
 * ingesta. El ServiceError (SAAS_RESTRICTED) lo mapea el onError central.
 * Los bloqueos de identidad son independientes de la suscripción.
 */
export function requireSaasAccess(db: Db, operation: SaasOperation) {
  return async (c: Context, next: () => Promise<void>) => {
    const orgId = c.get("orgId") as string | undefined
    if (!orgId) {
      return c.json(errorBody(c, "ORG_REQUIRED", "No hay organización activa"), 403)
    }
    await withOrgContext(db, orgId, (tx) => assertSaasAllowed(tx, orgId, operation))
    await next()
  }
}

export async function readSaasDecision(db: Db, orgId: string, operation: SaasOperation) {
  return withOrgContext(db, orgId, (tx) => decideSaasAccess(tx, orgId, operation))
}

export async function readSaasSubscription(db: Db, orgId: string) {
  return withOrgContext(db, orgId, (tx) => getSaasSubscription(tx, orgId))
}
/**
 * Guard previo al `auth.handler` de Better Auth (el padre lo monta ANTES de
 * `app.on(["GET", "POST"], "/api/auth/*", ...)` porque esas rutas no pasan
 * por `guarded`). Solo inspecciona `POST /api/auth/organization/*`:
 *
 * - Pasan siempre (aun en restricción/pausa comercial): lecturas,
 *   `set-active`, `remove-member`, `leave`, `cancel-invitation`,
 *   `reject-invitation`, `update-member-role` (no suma asientos; permite
 *   recuperar el control), `update` (renombrar no es operar) y `delete`
 *   (darse de baja no se bloquea por deuda). La pausa/bloqueo de SEGURIDAD
 *   se gestiona por identidad: aquí nunca se levanta al pagar.
 * - `invite-member` y `accept-invitation` exigen estar al día comercial
 *   (`SAAS_RESTRICTED`). El plan no limita personas (ADR 0031).
 * - Tras un `create` 2xx, `startSaasTrial` rellena plan/datos en la fila que
 *   ya dejó el trigger `saas_trial_on_org_create` en la misma transacción
 *   (garantía real; databaseHooks no cubre el modelo organization).
 *
 * Recovery (`/reset-password`, `/verify-email`), webhooks e ingesta no se
 * tocan: este middleware no los mira.
 */
/** Cabecera con que el panel manda la invitación de la administración al abrir la clínica. */
export const SALES_INVITATION_HEADER = "x-odentia-invitation"

export interface SaasPreAuthDeps {
  auth: Auth
  ownerDb: Db
  /** El producto del dominio donde se abre la clínica (ADR 0087 y 0093). */
  productOf?: (c: Context) => ClinicalProduct
}
const PRE_AUTH_PREFIX = "/api/auth/organization/"
export function createSaasPreAuthGuard(deps: SaasPreAuthDeps) {
  return async (c: Context, next: () => Promise<void>) => {
    const path = c.req.path
    if (!path.startsWith(PRE_AUTH_PREFIX) || c.req.method !== "POST") return next()
    const tail = path.slice(PRE_AUTH_PREFIX.length)
    if (tail === "invite-member" || tail === "accept-invitation") {
      const body: unknown = await c.req.raw
        .clone()
        .json()
        .catch(() => null)
      const target = await resolvePreAuthTarget(deps.ownerDb, tail, body)
      // Sin sesión no se revela nada comercial: Better Auth denegará solo.
      const session = await deps.auth.api.getSession({ headers: c.req.raw.headers })
      if (!session) return c.json(errorBody(c, "UNAUTHORIZED", "Sesión requerida"), 401)
      if (target && (await preAuthCallerAllowed(deps, session.user, tail, target))) {
        // SAAS_RESTRICTED sube al onError central del padre.
        await decidePreAuthInvite(deps.ownerDb, target.organizationId)
      }
      return next()
    }
    if (tail !== "create") return next()
    // El alta es libre (ADR 0248): cualquiera abre su clínica. Con la invitación de la
    // administración, entra con el plan que se negoció; sin ella, con la prueba del de lista.
    // Un producto sin plan publicado (vistIA todavía) no se frena aquí: su web no invita a
    // crear la cuenta, y los entornos sin planes también abren clínicas en prueba.
    const session = await deps.auth.api.getSession({ headers: c.req.raw.headers })
    if (!session) return next()
    const token = c.req.header(SALES_INVITATION_HEADER)?.trim() || null
    const product = deps.productOf?.(c) ?? "dental"
    let claimed: string | null = null
    if (token) {
      claimed = await deps.ownerDb.transaction((tx) => claimSalesInvitation(tx, token, session.user.email))
    }
    try {
      await next()
    } catch (error) {
      if (claimed) await deps.ownerDb.transaction((tx) => releaseSalesInvitation(tx, claimed)).catch(() => undefined)
      throw error
    }
    const status = c.res.status
    const createdId = status >= 200 && status < 300 ? await readCreatedOrgId(c.res.clone()) : null
    if (!createdId) {
      if (claimed) await deps.ownerDb.transaction((tx) => releaseSalesInvitation(tx, claimed)).catch(() => undefined)
      if (status >= 200 && status < 300) console.error(`saas-billing: create sin id legible; la prueba se asegura al abrir billing`)
      return
    }
    try {
      if (claimed) await deps.ownerDb.transaction((tx) => completeSalesInvitation(tx, claimed, createdId))
      else await startSaasTrial(deps.ownerDb, createdId, { product })
    } catch (e) {
      console.error(`saas-billing: no se pudo iniciar la prueba de ${createdId}`, e)
    }
  }
}
interface PreAuthTarget {
  organizationId: string
  email: string | null
}
async function resolvePreAuthTarget(
  ownerDb: Db,
  tail: string,
  body: unknown,
): Promise<PreAuthTarget | null> {
  if (typeof body !== "object" || body === null) return null
  if (tail === "invite-member") {
    if (!("organizationId" in body)) return null
    const organizationId: unknown = body.organizationId
    if (typeof organizationId !== "string" || !organizationId) return null
    const email: unknown = "email" in body ? body.email : null
    return { organizationId, email: typeof email === "string" && email ? email : null }
  }
  if (!("invitationId" in body)) return null
  const invitationId: unknown = body.invitationId
  if (typeof invitationId !== "string" || !invitationId) return null
  const [row] = await ownerDb
    .select({ organizationId: invitation.organizationId, email: invitation.email })
    .from(invitation)
    .where(eq(invitation.id, invitationId))
    .limit(1)
  if (!row) return null
  return { organizationId: row.organizationId, email: row.email }
}
async function decidePreAuthInvite(ownerDb: Db, organizationId: string): Promise<void> {
  await assertSaasAllowed(ownerDb, organizationId, "operar")
}
/**
 * ¿Se corre el chequeo comercial? Evita el side channel: invitar exige ser
 * owner/admin de la org; aceptar exige ser la cuenta invitada con correo
 * verificado. `false` = pasar sin chequear (Better Auth decide después).
 */
async function preAuthCallerAllowed(
  deps: SaasPreAuthDeps,
  caller: unknown,
  tail: string,
  target: PreAuthTarget,
): Promise<boolean> {
  if (typeof caller !== "object" || caller === null) return false
  if (!("id" in caller) || !("email" in caller)) return false
  const callerId: unknown = caller.id
  const callerEmail: unknown = caller.email
  if (typeof callerId !== "string" || typeof callerEmail !== "string") return false
  if (tail === "accept-invitation") {
    if (!target.email) return false
    if (callerEmail.trim().toLowerCase() !== target.email.trim().toLowerCase()) return false
    if ("emailVerified" in caller && caller.emailVerified !== true) return false
    return true
  }
  const [membership] = await deps.ownerDb
    .select({ role: member.role })
    .from(member)
    .where(and(eq(member.userId, callerId), eq(member.organizationId, target.organizationId)))
    .limit(1)
  return membership?.role === "owner" || membership?.role === "admin"
}
async function readCreatedOrgId(res: Response): Promise<string | null> {
  const body: unknown = await res.json().catch(() => null)
  if (typeof body !== "object" || body === null) return null
  const candidates: unknown[] = [body]
  if ("organization" in body) candidates.push(body.organization)
  if ("data" in body) candidates.push(body.data)
  for (const candidate of candidates) {
    if (typeof candidate !== "object" || candidate === null) continue
    if (!("id" in candidate)) continue
    const id: unknown = candidate.id
    if (typeof id === "string" && id) return id
  }
  return null
}
