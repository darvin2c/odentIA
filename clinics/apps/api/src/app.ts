import type { KairosWriter, PlatformDecisions, PlatformLlm } from "@clinics/agent"
import type { AccountApp, Auth } from "@clinics/auth"
import { BASE_PRODUCT, type ClinicalProduct, configureZodMessages, type DomainProduct, type ProductDomains, TAX_CATEGORIES } from "@clinics/clinical"
import { type Db, withOrgContext } from "@clinics/db"
import { message } from "@clinics/db/schema/crm"
import { auditEvent, branch, orgProfile } from "@clinics/db/schema/org"
import type { Mailer } from "@shared/mail"
import {
  accountSupportScreen,
  type AdminChannels,
  brandMailbox,
  CLINIC_LOGO_MAX_BYTES,
  CLINIC_LOGO_MIME_EXT,
  type ClinicHosts,
  CONVERSATION_STATE_ACTIONS,
  clinicLogoColors,
  clinicLogoFolder,
  configureDocumentChecks,
  configureDocumentLogos,
  configurePublicLinks,
  createBranch,
  ensureClinicConsents,
  ensureClinicSpecialties,
  exchangeRateAuthor,
  getAgentConfig,
  getBackofficeOverview,
  getBackofficeToday,
  getClinicLogo,
  getCurrencyUsage,
  getOrganizationBillingSummary,
  type InstagramLoginConfig,
  initialOrgRegion,
  invalidField,
  type MailboxEnv,
  isOnDomain,
  type MetaPagesApp,
  onDomain,
  productOfHost,
  type AccountEventSender,
  type AppContractSender,
  RESERVED_ORG_SLUGS,
  refreshSuggestedNotice,
  regionPresetForCountry,
  type SearchEmbedder,
  ServiceError,
  type Storage,
  saveOrgProfile,
  setBranchActive,
  setClinicBrandColor,
  setClinicLogo,
  setOrgDiagnosisSystem,
  setOrgExchangeRate,
  setUpNewClinic,
  startSaasTrial,
  syncClinicHosts,
  trustedOriginsOn,
  updateBranch,
  updateOrgRegion,
} from "@clinics/services"
import { and, eq, getTableColumns, gt, inArray, sql } from "drizzle-orm"
import { type Context, Hono } from "hono"
import { cors } from "hono/cors"
import { requestId } from "hono/request-id"
import { streamSSE } from "hono/streaming"
import { z } from "zod"
import { adminContextOf, requireAdminContext, visitCountryOf } from "./lib/admin-context.js"
import { canAccess, canAccessAny, orgContextOf, requireOrgContext, requireSession } from "./lib/context.js"
import { errorBody } from "./lib/error.js"
import { createOrgEventsHub, type NotifyPayload } from "./lib/org-events.js"
import { lockedRecordGuard } from "./lib/record-lock.js"
import { searchFromHeader } from "./lib/search-header.js"
import { withVisitCountry } from "./lib/visit.js"
import {
  auditDenied,
  createSupportSessionRoute,
  supportFileSecret,
  supportGuard,
  supportOrgContext,
  supportSessionGate,
  supportSessionOf,
} from "./lib/support-session.js"
import { createAccountRoute } from "./routes/account.js"
import { ACCOUNT_REVIEW_PATH, type AccountReviewDeps, answerAccountReview } from "./routes/account-review.js"
import { type AppContractDeps, answerAppContract, isContractPath } from "./routes/app-contract.js"
import { createAccountSupportRoute } from "./routes/account-support.js"
import { type AddressProviders, createAddressRoute } from "./routes/address.js"
import { createAdminChatsRoute } from "./routes/admin-chats.js"
import { createAdminClientsRoute } from "./routes/admin-clients.js"
import { createAdminConsumerComplaintsRoute } from "./routes/admin-consumer-complaints.js"
import {
  createAccountAdminAccessRoute,
  createAdminCoreRoute,
  createAdminFactorBoundary,
} from "./routes/admin-core.js"
import { createAdminDemosRoute } from "./routes/admin-demos.js"
import { createAdminWaitlistRoute } from "./routes/admin-waitlist.js"
import { createAdminImportsRoute } from "./routes/admin-imports.js"
import { createAdminInboxRoute } from "./routes/admin-inbox.js"
import { createAdminKairosRoute } from "./routes/admin-kairos.js"
import { createAdminMetaWebhookRoute } from "./routes/admin-meta-webhook.js"
import { createAdminOrganizationsRoute } from "./routes/admin-organizations.js"
import { createAdminReportsRoute } from "./routes/admin-reports.js"
import { createAdminSupportRoute } from "./routes/admin-support.js"
import { createPartnerJoinRoute, createPartnerRoute } from "./routes/partner.js"
import { createAgentRoute } from "./routes/agent.js"
import { createAgentAdminRoute } from "./routes/agent-admin.js"
import { createAgentKnowledgeRoute } from "./routes/agent-knowledge.js"
import { createAgentLearningRoute } from "./routes/agent-learning.js"
import { createAgentOpsRoute } from "./routes/agent-ops.js"
import { createAgendaRoute, createAppointmentsRoute } from "./routes/appointments.js"
import { createPublicAutomationsRoute } from "./routes/automations.js"
import { createCalendarFeedRoute, createPublicCalendarRoute } from "./routes/calendar-feeds.js"
import { createClinicalFormsRoute } from "./routes/clinical-forms.js"
import { createCommissionsRoute } from "./routes/commissions.js"
import { createConnectionsRoute } from "./routes/connections.js"
import { createContactsRoute } from "./routes/contacts.js"
import { createConversationsRoute } from "./routes/conversations.js"
import { createCrmWorkspaceRoute } from "./routes/crm-workspace.js"
import { createDataProtectionRoute } from "./routes/data-protection.js"
import { createDiagnosisCodesRoute } from "./routes/diagnosis-codes.js"
import { createFinanceRoute } from "./routes/finance.js"
import { createFinancialDocumentsRoute } from "./routes/financial-documents.js"
import { createHelpRoute } from "./routes/help.js"
import { runService, validationError } from "./routes/helpers.js"
import { createInboundEmailRoute } from "./routes/inbound-email.js"
import { createInventoryRoute } from "./routes/inventory.js"
import { createLegalRoute } from "./routes/legal.js"
import { createLetterheadRoute } from "./routes/letterhead.js"
import { createMailboxesRoute } from "./routes/mailboxes.js"
import { createMetaPagesRoute } from "./routes/meta-pages.js"
import { createOpportunitiesRoute } from "./routes/opportunities.js"
import { createOrdersRoute } from "./routes/orders.js"
import { createPatientRegistrationRoute } from "./routes/patient-registration.js"
import { createPatientsRoute } from "./routes/patients.js"
import { createPaymentMethodsRoute } from "./routes/payment-methods.js"
import { createPeopleRoute } from "./routes/people.js"
import { createPipelinesRoute } from "./routes/pipelines.js"
import { createPortalRoute } from "./routes/portal.js"
import { createPromotionsRoute } from "./routes/promotions.js"
import { createPublicAppearanceRoute } from "./routes/public-appearance.js"
import { createPublicBookingRoute } from "./routes/public-booking.js"
import { createPublicConsumerComplaintsRoute } from "./routes/public-consumer-complaints.js"
import { createPublicDocumentsRoute } from "./routes/public-documents.js"
import { createPublicWebsiteRoute, LEGACY_PUBLIC_WEBSITE_PATH } from "./routes/public-website.js"
import {
  createPublicPatientRegistrationRoute,
  type RegistrationRemoteAddress,
} from "./routes/public-patient-registration.js"
import { createPublicPortalRoute } from "./routes/public-portal.js"
import { createPublicSignUpRoute } from "./routes/public-sign-up.js"
import { createPushRoute } from "./routes/push.js"
import { createPublicReportDigestRoute } from "./routes/report-digest-public.js"
import { createReportsRoute } from "./routes/reports.js"
import {
  createAccountBillingRoute,
  createSaasBillingRoute,
  createSaasPreAuthGuard,
  requireSaasAccess,
} from "./routes/saas-billing.js"
import { createSearchRoute } from "./routes/search.js"
import { createServicesRoute } from "./routes/services.js"
import { createTasksRoute } from "./routes/tasks.js"
import { createTeamTwoFactorRoute } from "./routes/team-two-factor.js"
import { createWebchatAdminRoute, createWebchatPublicRoute } from "./routes/webchat.js"
import { createWebhooksRoute } from "./routes/webhooks.js"
import { createWhatsAppSignupRoute, type MetaSignupConfig } from "./routes/whatsapp-signup.js"
import { createWorkspaceRoute } from "./routes/workspace.js"

/** La entrada a la cuenta de una app que es otro sistema, en su dominio (ADR 0201). */
export interface ExternalAppEntry {
  app: AccountApp
  domain: string
  /** Su Better Auth, con la marca de sus correos. */
  auth: Auth
  /** Sus pantallas: las únicas que pueden llamar a su entrada desde el navegador. */
  trustedOrigins: string[]
}

export interface AppDeps {
  auth: Auth
  db: Db
  /**
   * Rol owner: webhooks y operaciones internas explícitamente autorizadas.
   * Las rutas clínicas siguen usando db + withOrgContext, nunca esta conexión.
   */
  ownerDb: Db
  /** La clave pública VAPID de los avisos en el equipo; sin ella no se ofrecen. */
  vapidPublicKey?: string
  /** Clave AES-256-GCM para configs de conexión (SECRETS_KEY). */
  secretsKey: Buffer
  storage: Storage
  /** CHANNEL_VALIDATE_EXTERNAL !== 'false': validar contra el proveedor real. */
  validateExternal: boolean
  /** Base pública del API para webhookUrl (BETTER_AUTH_URL). */
  webhookBaseUrl: string
  trustedOrigins: string[]
  cookieDomain: string
  /**
   * El dominio de cada otro producto (latidIA: `MEDICAL_DOMAIN`; decisión 9 del
   * issue 229). Sin él, todo va en el de odentIA (`cookieDomain`).
   */
  productDomains?: ProductDomains
  /** La sesión de cada otro producto: la instancia de Better Auth de su dominio. */
  productAuth?: Partial<Record<DomainProduct, Auth>>
  /**
   * Las apps que son otro sistema (gestorIA, ADR 0201), con su dominio y su entrada a la
   * cuenta. En su dominio solo responde esa entrada: nada de las clínicas existe ahí.
   */
  externalApps?: ExternalAppEntry[]
  /** Adónde y con qué secreto se avisa a cada una lo que pasa con la cuenta (ADR 0201). */
  accountEventSenders?: AccountEventSender[]
  /** La revisión diaria de su copia de las cuentas; por omisión, la de esta base (pruebas sin base). */
  reviewAccounts?: AccountReviewDeps["reviewAccounts"]
  /** Con qué secreto firma cada una lo que le dice a la administración (el acuerdo, ADR 0211). */
  appContractPeers?: AppContractDeps["appContractPeers"]
  /** Adónde y con qué secreto la administración les pide algo (ADR 0214); sin él, no se pide. */
  appContractSenders?: AppContractSender[]
  webURL: string
  adminURL: string
  mailer: Mailer
  /** Correo de odentIA que recibe el aviso de cada hoja del Libro de Reclamaciones (COMPLAINTS_EMAIL). */
  complaintsEmail?: string | undefined
  /**
   * Las conversaciones de la administración («Escribir», las respuestas a un correo y lo
   * que se aprueba de Kairós) por su propio canal (CONVERSATION_SMTP_*). Sin él, `mailer`.
   */
  conversationMailer?: Mailer
  /** La conexión LISTEN que comparten todos los streams del proceso (postgres.js crudo). */
  listenUrl: string
  registrationRemoteAddress?: RegistrationRemoteAddress
  /** Cuenta de odentIA en el proveedor del modelo (LLM_*); la organización no elige ni trae la suya. */
  llm?: PlatformLlm
  /** Credenciales de plataforma de los modelos de decisión (JEV_*). */
  decisions?: PlatformDecisions
  /**
   * Kairós, el agente del ARM de la administración, con el modelo de la plataforma
   * (`createKairosWriter`). Sin él, sus rutas usan el doble determinista (sin gasto).
   */
  kairos?: KairosWriter
  /** El secreto con que el worker de correo de Cloudflare firma lo que llega (INBOUND_EMAIL_SECRET). Sin él, 503. */
  inboundEmailSecret?: string | undefined
  /** Quien vectoriza para la búsqueda por significado (EMBEDDINGS_*); sin él, por palabras. */
  embedder?: SearchEmbedder
  /** Quién sugiere direcciones (issue 36): Google para la sede, Geoapify para el paciente. */
  addressProviders?: AddressProviders
  /** Búsquedas de Geoapify al día para todo odentIA: la administración lo ve en su Inicio. */
  geoapifyDailyLimit?: number
  /** Producción: sin un backup verificado en 26 horas, el Inicio de la administración avisa. */
  expectBackups?: boolean
  mailbox?: MailboxEnv
  /** La app de odentIA en Meta (META_*): «Conectar con Facebook» de WhatsApp. Sin ella no hay botón. */
  metaSignup?: MetaSignupConfig | undefined
  /** «Conectar con Facebook» de Messenger e Instagram (META_PAGES_*): sin ella, solo «con tu propia app». */
  metaPages?: MetaPagesApp | undefined
  /** «Conectar con Instagram» (META_INSTAGRAM_*): sin ella, Instagram se conecta con Facebook. */
  instagramLogin?: InstagramLoginConfig | undefined
  /** Solo pruebas: cómo habla con Meta el botón de páginas. */
  metaPagesFetch?: typeof fetch | undefined
  /**
   * La app de Meta de la administración (ADMIN_META_*, ADMIN_WA_*, ADMIN_IG_*):
   * WhatsApp, Messenger e Instagram de Sallca. Sin ella no hay dirección de avisos
   * y «Escribir» sigue con wa.me.
   */
  adminChannels?: AdminChannels | undefined
  /** Solo pruebas (e2e): cómo hablan con Meta los canales de la administración. */
  adminChannelsFetch?: typeof fetch | undefined
  /**
   * La lista de hosts permitidos de cada zona de Cloudflare (CLOUDFLARE_WAF_TOKEN y los
   * ids de zona; ADR 0193). Sin ella, crear o borrar una clínica no la toca.
   */
  clinicHosts?: ClinicHosts | null
}

// Lo que dice una regla sin mensaje propio, en el español de la interfaz: el
// error de un dato se pinta junto a su campo (`fields`), nunca en inglés.
configureZodMessages()

// La dirección tiene la forma de la del paciente (issue 36); la valida el servicio según el país.
const branchInput = z.object({
  name: z.string().min(1).max(120),
  addressLine1: z.string().max(300).nullish(),
  city: z.string().max(100).nullish(),
  district: z.string().max(100).nullish(),
  region: z.string().max(100).nullish(),
  postalCode: z.string().max(20).nullish(),
  country: z.string().length(2).nullish(),
  googlePlaceId: z.string().max(300).nullish(),
  phone: z.string().max(30).nullish(),
  email: z.string().email().nullish(),
  // `null` = hereda la zona horaria de la organización (columna nullable).
  timezone: z.string().max(60).nullish(),
})

const branchPatch = branchInput.partial()

const taxRateInput = z
  .object({ category: z.enum(TAX_CATEGORIES), rateBps: z.number().int().min(0).max(10_000) })
  .strict()

const orgProfileInput = z.object({
  // Obligatoria al crear la clínica; después, ausente queda como estaba.
  legalName: z.string().trim().min(1, "Escribe la razón social").max(200).optional(),
  // El nombre que ve la persona en todo (decisión 19): obligatorio; ausente, queda como estaba.
  tradeName: z
    .string()
    .trim()
    .min(1, "Escribe el nombre comercial: así te verán tus pacientes")
    .max(200)
    .optional(),
  fiscalDocType: z.string().max(20).nullish(),
  fiscalDocNumber: z.string().max(20).nullish(),
  fiscalAddress: z.string().max(300).nullish(),
  // Teléfono para urgencias (ADR 0050), en E.164 como lo entrega el campo de teléfono.
  emergencyPhone: z
    .string()
    .regex(/^\+[1-9]\d{7,14}$/, "Ingresa el teléfono con su código de país, empezando por «+»")
    .nullish(),
  countryCode: z.string().length(2).optional(),
  currency: z.string().length(3).optional(),
  timezone: z.string().max(60).optional(),
  locale: z.string().max(100).optional(),
  receiptWidth: z.enum(["58", "80"]).optional(),
  sheetSize: z.enum(["A4", "Letter"]).optional(),
  ticketFooter: z.string().trim().min(1).max(280).optional(),
  applyCountryPreset: z.boolean().optional(),
  // La otra moneda y el «Cambio de hoy»: `null` deja de cobrar en ella; lo valida el servicio.
  secondCurrency: z.string().max(3).nullable().optional(),
  exchangeRate: z.string().max(40).nullable().optional(),
  // Impuestos de lo cobrado (ADR 0083): lo valida el servicio con las reglas del país.
  taxes: z
    .object({
      legalForm: z.string().max(40).nullish(),
      servicios: taxRateInput.nullish(),
      productos: taxRateInput.nullish(),
    })
    .strict()
    .optional(),
})

/** Lo que se imprime: se edita en «Medios de pago y ticket», aparte de los datos de la clínica. */
const orgPrintingInput = z.object({
  // Todo opcional: cada formulario guarda lo suyo; lo que llega se valida con su mensaje.
  receiptWidth: z.enum(["58", "80"], "Elige el ancho del ticket: 58 u 80 mm").optional(),
  sheetSize: z.enum(["A4", "Letter"], "Elige el tamaño de hoja: A4 o Carta").optional(),
  ticketFooter: z
    .string()
    .trim()
    .min(1, "Escribe la frase al pie del ticket")
    .max(280, "La frase al pie admite hasta 280 caracteres")
    .optional(),
  // Las condiciones del presupuesto: vacías, esa sección no sale en la hoja.
  budgetValidDays: z
    .number("Escribe los días de vigencia")
    .int("Escribe los días de vigencia en un número entero")
    .min(1, "La vigencia es de 1 a 365 días")
    .max(365, "La vigencia es de 1 a 365 días")
    .optional(),
  budgetPaymentTerms: z.string().trim().max(2000, "Escribe como mucho 2000 caracteres.").nullish(),
  budgetChangeTerms: z.string().trim().max(2000, "Escribe como mucho 2000 caracteres.").nullish(),
})

type AuditRow = typeof auditEvent.$inferSelect

/**
 * Reconstruye el payload SSE desde una fila de audit_event (replay).
 * Nunca expone contenido: solo referencias (mismo invariante que NOTIFY).
 */
async function toReplayPayload(
  db: Db,
  orgId: string,
  event: AuditRow,
): Promise<NotifyPayload | null> {
  const at = event.createdAt.toISOString()
  if (event.action === "message.created" || event.action === "message.updated") {
    if (!event.entityId) return null
    const found = await withOrgContext(db, orgId, (tx) =>
      tx
        .select({ conversationId: message.conversationId })
        .from(message)
        .where(and(eq(message.id, event.entityId as string), eq(message.organizationId, orgId)))
        .limit(1),
    )
    const conversationId = found[0]?.conversationId
    if (!conversationId) return null
    return { orgId, kind: event.action, conversationId, messageId: event.entityId, at }
  }
  // Cerrar, reabrir, tomar o devolver también cambian la conversación: se avisan igual.
  if ((CONVERSATION_STATE_ACTIONS as readonly string[]).includes(event.action)) {
    if (!event.entityId) return null
    return { orgId, kind: "conversation.updated", conversationId: event.entityId, at }
  }
  return null
}

/**
 * Los tramos de la dirección, decodificados uno a uno. Un `%` mal escrito (`%E0%A4%A`) queda como
 * llegó, igual que el parámetro de la ruta: así no lanza dentro del manejador de errores, que
 * respondería un 500 sin cuerpo.
 */
function pathSegments(path: string): string[] {
  return path.split("/").map((segment) => {
    try {
      return decodeURIComponent(segment)
    } catch {
      return segment
    }
  })
}

/** Error 22P02 de uuid cuyo valor inválido viene de la dirección pedida (no del cuerpo). */
export function idMalformadoEnLaDireccion(err: unknown, path: string): boolean {
  let actual: unknown = err
  for (let i = 0; i < 4 && actual && typeof actual === "object"; i++) {
    const { code, message, cause } = actual as {
      code?: unknown
      message?: unknown
      cause?: unknown
    }
    if (code === "22P02" && typeof message === "string") {
      const valor = /type uuid: "(.*)"/s.exec(message)?.[1]
      if (valor && /^[^/]+$/.test(valor)) return pathSegments(path).includes(valor)
    }
    actual = cause
  }
  return false
}

export function createApp(deps: AppDeps) {
  const { auth, db } = deps
  // Una sola escucha de eventos para todos los streams de este proceso.
  const orgEvents = createOrgEventsHub(deps.listenUrl)
  // «Su enlace» de cada persona vive en el subdominio de su clínica: los
  // mensajes y las plantillas de WhatsApp que lo llevan leen esta dirección.
  configurePublicLinks({
    webURL: deps.webURL,
    cookieDomain: deps.cookieDomain,
    ...(deps.productDomains ? { productDomains: deps.productDomains } : {}),
  })
  configureDocumentChecks(deps.secretsKey)
  configureDocumentLogos(deps.storage)
  // Cada producto en su dominio: odentIA en `cookieDomain` y latidIA en el suyo.
  const domains: Partial<Record<ClinicalProduct, string>> = {
    dental: deps.cookieDomain,
    ...deps.productDomains,
  }
  const adminOrigin = new URL(deps.adminURL).origin
  // Los orígenes de confianza de odentIA y, llevados a su dominio, los de cada otro producto (sin la administración).
  const trustedOrigins = [
    ...deps.trustedOrigins,
    ...Object.values(deps.productDomains ?? {}).flatMap((domain) =>
      domain ? trustedOriginsOn(deps.trustedOrigins, deps.cookieDomain, domain, [adminOrigin]) : [],
    ),
  ]
  // El puerto es opcional: prod sirve en 443 (sin puerto en Origin) y el
  // harness e2e expone el proxy en :4463.
  const tenantOrigins = Object.values(domains).flatMap((domain) =>
    domain
      ? [
          new RegExp(
            `^https://[a-z0-9-]+\\.${domain.replace(/^\./, "").replaceAll(".", "\\.")}(:\\d+)?$`,
          ),
        ]
      : [],
  )
  /**
   * El producto del dominio de la petición: el de la clínica que nace ahí y el
   * de una solicitud de Fundadores (entrega 3 del issue 229). Fuera de los
   * dominios conocidos, odentIA.
   */
  const productOfRequest = (c: Context): ClinicalProduct =>
    productOfHost(new URL(c.req.url).hostname, domains) ?? BASE_PRODUCT
  /** El panel de un producto: el de odentIA llevado a su dominio. Sin ese dominio, el de odentIA. */
  const panelUrlOf = (product: ClinicalProduct): string => {
    const domain = domains[product]
    return domain ? onDomain(deps.webURL, deps.cookieDomain, domain) : deps.webURL
  }
  /**
   * La web de un producto (ADR 0046): el dominio raíz en producción y, en local, www. con el
   * puerto del proxy. Sale del panel llevado a su dominio.
   */
  const siteUrlOf = (product: ClinicalProduct): string => {
    const site = new URL(panelUrlOf(product))
    const domain = site.hostname.replace(/^app\./, "")
    site.hostname = domain.endsWith(".localhost") ? `www.${domain}` : domain
    return site.origin
  }
  /**
   * hola@ de la marca (ADR 0186): recibe el aviso de cada cliente nuevo y las respuestas a la
   * confirmación y a la invitación, y entra al ARM; desde ahí se responde con quien escribe.
   */
  const holaOf = (product: ClinicalProduct): string => brandMailbox(product, "hola").address
  /** La sesión del dominio de la petición: el inicio, el registro y la salida ponen la cookie en el suyo. */
  const authOf = (c: Context): Auth => {
    const product = productOfRequest(c)
    return (product === BASE_PRODUCT ? undefined : deps.productAuth?.[product]) || auth
  }

  /** Lo que se responde ante un error: el de un servicio con su motivo, lo demás como interno. */
  function answerError(err: Error, c: Context) {
    if (err instanceof ServiceError)
      return c.json(errorBody(c, err.code, err.message, err.fields), err.status)
    // Un id con forma de otra cosa en la dirección (`/patients/HTTP`) no existe: lo dice
    // Postgres al comparar con una columna uuid. Se responde 404 para toda ruta, no una a una.
    if (idMalformadoEnLaDireccion(err, c.req.path))
      return c.json(errorBody(c, "NOT_FOUND", "Recurso no encontrado"), 404)
    console.error(err)
    return c.json(errorBody(c, "INTERNAL", "Error interno"), 500)
  }

  /** Las rutas de la cuenta que existen también en el dominio de una app que es otro sistema. */
  const isExternalAccountPath = (path: string) =>
    path === "/api/uploads/avatar" || path === "/api/account" || path.startsWith("/api/account/")

  /**
   * Enlace a la administración desde otra app del grupo (p. ej. gestorIA → administración, con
   * el pase de ADR 0215 si está en otro dominio). Solo se entrega a personal activo.
   */
  function externalAdminUrl(fromDomain: string): string | undefined {
    const target = deps.adminURL
    if (!target) return undefined
    const baseAuth = typeof deps.auth.options?.baseURL === "string" ? deps.auth.options.baseURL : ""
    if (!baseAuth) return target
    try {
      const targetHost = new URL(target).hostname.toLowerCase()
      const cleanFrom = fromDomain.trim().toLowerCase().replace(/^\./, "")
      if (targetHost === cleanFrom || targetHost.endsWith(`.${cleanFrom}`)) return target
      const pase = new URL(`${baseAuth.replace(/\/$/, "")}/api/auth/pase/ir`)
      pase.searchParams.set("desde", cleanFrom)
      pase.searchParams.set("next", target)
      return pase.href
    } catch {
      return target
    }
  }

  /**
   * Una clínica de la persona vista desde otra app del grupo (ADR 0255): se abre en el dominio
   * de su producto con el pase de ADR 0215, que trae la sesión del dominio de esa app.
   */
  function externalClinicHref(fromDomain: string) {
    const port = new URL(deps.adminURL).port
    const suffix = port ? `:${port}` : ""
    const from = fromDomain.trim().toLowerCase().replace(/^\./, "")
    return (slug: string, product: ClinicalProduct): string => {
      const domain = (domains[product] ?? deps.cookieDomain).replace(/^\./, "")
      const pase = new URL(`https://api.${domain}${suffix}/api/auth/pase/ir`)
      pase.searchParams.set("desde", from)
      pase.searchParams.set("next", `https://${slug}.${domain}${suffix}/home`)
      return pase.href
    }
  }

  /**
   * Lo de la cuenta que la app de otro sistema sirve en su dominio (ADR 0218): los dos pasos,
   * cerrar la cuenta, la foto, los casos de soporte de la cuenta y si es personal activo (para
   * ofrecerle «Administración»). Con la sesión de su entrada y solo desde sus pantallas: una
   * escritura que no viene de ellas no se acepta.
   */
  function externalAccountRoutes(entry: ExternalAppEntry): Hono {
    const routes = new Hono()
    routes.onError(answerError)
    routes.use("*", async (c, next) => {
      const method = c.req.method
      if (method === "GET" || method === "HEAD" || method === "OPTIONS") return next()
      if (!entry.trustedOrigins.includes(c.req.header("origin") ?? ""))
        return c.json(errorBody(c, "FORBIDDEN", "Origen no permitido"), 403)
      return next()
    })
    routes.use("/api/uploads/*", requireSession({ auth: entry.auth }))
    routes.post("/api/uploads/avatar", uploadAvatar)
    routes.route(
      "/api/account/admin-access",
      createAccountAdminAccessRoute({
        auth: entry.auth,
        ownerDb: deps.ownerDb,
        adminUrl: externalAdminUrl(entry.domain),
      }),
    )
    routes.route(
      "/api/account/support",
      createAccountSupportRoute({
        ...deps,
        auth: entry.auth,
        accountCasesOnly: true,
        screen: accountSupportScreen(entry.app),
      }),
    )
    routes.route(
      "/api/account",
      createAccountRoute({
        ...deps,
        auth: entry.auth,
        personOnly: true,
        clinicHref: externalClinicHref(entry.domain),
      }),
    )
    routes.all("*", (c) => c.json(errorBody(c, "NOT_FOUND", "Recurso de cuenta no encontrado"), 404))
    return routes
  }

  const AVATAR_MIME: Record<string, string> = {
    "image/png": "png",
    "image/jpeg": "jpg",
    "image/webp": "webp",
  }
  const AVATAR_MAX_BYTES = 2 * 1024 * 1024

  /** La foto de la persona: la sube ya encuadrada y reemplaza la anterior. Pide la sesión antes. */
  async function uploadAvatar(c: Context) {
    const form = await c.req.formData().catch(() => null)
    const file = form?.get("file")
    if (!(file instanceof File)) {
      return c.json(
        errorBody(c, "VALIDATION", "Adjunta un archivo", { file: "Adjunta un archivo" }),
        400,
      )
    }
    const ext = AVATAR_MIME[file.type]
    if (!ext) {
      return c.json(
        errorBody(c, "VALIDATION", "Solo se admiten PNG, JPG o WebP", {
          file: "Solo se admiten PNG, JPG o WebP",
        }),
        400,
      )
    }
    if (file.size > AVATAR_MAX_BYTES) {
      return c.json(
        errorBody(c, "VALIDATION", "La imagen no puede superar 2 MB", {
          file: "La imagen no puede superar 2 MB",
        }),
        400,
      )
    }
    const userId = c.get("userId") as string
    const previousImage = c.get("userImage") as string | null
    const { url } = await deps.storage.putAvatar({
      userId,
      body: Buffer.from(await file.arrayBuffer()),
      contentType: file.type,
      ext,
    })
    if (previousImage) {
      await deps.storage.deleteByUrl(previousImage, userId).catch(() => {})
    }
    return c.json({ data: { url } }, 201)
  }

  const app = new Hono()

  app.use("*", requestId())
  // El dominio de una app que es otro sistema (ADR 0201): ahí solo responde su entrada a la
  // cuenta, sin las rutas de organizaciones (que son clínicas). Nada de las clínicas existe
  // en ese dominio, ni cae en el producto base: lo demás responde 404.
  for (const entry of deps.externalApps ?? []) {
    const entryCors = cors({
      origin: (origin) => (entry.trustedOrigins.includes(origin) ? origin : ""),
      credentials: true,
      maxAge: 7200,
    })
    const entryAuth = entry.auth
    // El segundo factor del personal se cuida igual que en las clínicas (ADR 0089).
    const factorBoundary = createAdminFactorBoundary({ auth: entryAuth, ownerDb: deps.ownerDb })
    const personAccount = externalAccountRoutes(entry)
    app.use("*", async (c, next) => {
      if (!isOnDomain(c.req.url, entry.domain)) return next()
      const path = c.req.path
      // Mi perfil y Soporte de la cuenta en la app (ADR 0218): solo lo de la persona, con la
      // sesión de su dominio. Nada de sus clínicas.
      if (isExternalAccountPath(path))
        return entryCors(c, async () => {
          c.res = await personAccount.fetch(c.req.raw)
        })
      // La revisión diaria de su copia de las cuentas: de servidor a servidor, firmada con el
      // secreto de sus avisos. Existe aunque gestorIA no esté configurada del todo.
      if (path === ACCOUNT_REVIEW_PATH) return answerAccountReview(c, entry.app, deps)
      // El acuerdo con la administración (ADR 0211): también de servidor a servidor y firmado,
      // con su propio secreto. Sin él, no existe.
      if (isContractPath(path)) return answerAppContract(c, entry.app, deps)
      if (!path.startsWith("/api/auth/") || path.startsWith("/api/auth/organization/"))
        return c.json(errorBody(c, "NOT_FOUND", "Recurso no encontrado"), 404)
      return entryCors(c, async () => {
        const blocked = await factorBoundary(c, async () => {
          // El token firmado dice si esta sesión pasó el código del personal, solo desde el
          // país donde se puso (ADR 0219): el país de la petición viaja hasta él.
          c.res = await withVisitCountry(visitCountryOf(c), () => entryAuth.handler(c.req.raw))
        })
        if (blocked) c.res = blocked
      })
    })
  }
  // Lo buscado llega en una cabecera, no en la dirección (QA de la ficha del 10 nov, M4).
  app.use("*", searchFromHeader())
  app.use(
    "*",
    cors({
      origin: (origin) =>
        trustedOrigins.includes(origin) || tenantOrigins.some((pattern) => pattern.test(origin))
          ? origin
          : "",
      credentials: true,
      // El nombre de un archivo que se descarga (un CSV de Reportes, un papel en PDF) lo dice el servidor.
      exposeHeaders: ["Content-Disposition"],
      // La pantalla está en otro origen: sin esto el navegador repite la consulta
      // previa (OPTIONS) cada pocos segundos y cada pedido cuesta dos viajes.
      // Chrome no guarda más de 2 horas.
      maxAge: 7200,
    }),
  )

  // Soporte mirando una clínica (ADR 0184): desde su app, nada escribe, tampoco en las rutas de
  // la cuenta, el acceso o el correo, que no pasan por los frenos de la clínica.
  app.use("/api/*", async (c, next) => {
    const method = c.req.method
    if (method === "GET" || method === "HEAD" || method === "OPTIONS") return next()
    if (c.req.path.startsWith("/api/support-session/") || c.req.path.startsWith("/api/admin/")) return next()
    const origin = c.req.header("origin") ?? ""
    // La administración no es la app de una clínica: su personal sigue trabajando aunque
    // tenga abierta, en otra pestaña, una clínica para mirar.
    if (origin === adminOrigin) return next()
    if (!(trustedOrigins.includes(origin) || tenantOrigins.some((pattern) => pattern.test(origin)))) return next()
    if (!c.req.header("cookie")?.includes("odentia_soporte=")) return next()
    const support = await supportSessionGate(c, deps.ownerDb)
    if (support === null) {
      const session = supportSessionOf(c)
      if (session) await auditDenied(deps.ownerDb, session)
      return c.json(errorBody(c, "SUPPORT_READ_ONLY", "Soporte solo mira: no puede cambiar nada"), 403)
    }
    return next()
  })

  // Una página de una clínica no puede usar la cookie compartida para operar
  // el backoffice. SSR solo reenvía cookies para lecturas sin Origin.
  app.use("/api/admin/*", async (c, next) => {
    const origin = c.req.header("origin")
    const readOnly = c.req.method === "GET" || c.req.method === "HEAD"
    if ((origin && origin !== adminOrigin) || (!readOnly && origin !== adminOrigin)) {
      return c.json(
        errorBody(c, "ADMIN_ORIGIN_REQUIRED", "Abre esta operación desde la administración"),
        403,
      )
    }
    c.header("Cache-Control", "no-store")
    await next()
  })

  app.onError(answerError)
  app.notFound((c) => c.json(errorBody(c, "NOT_FOUND", "Recurso no encontrado"), 404))

  app.get("/health", async (c) => {
    const start = performance.now()
    await db.execute(sql`select 1`)
    // Lo que tarda la base, aparte del viaje: separa el servidor de la distancia hasta él.
    c.header("Server-Timing", `db;dur=${(performance.now() - start).toFixed(1)}`)
    return c.json({ ok: true })
  })

  // Solo los subdominios de clínicas reales llegan a las pantallas (ADR 0193): abrir,
  // renombrar o borrar una clínica pone al día la regla de Cloudflare antes de responder.
  // Un fallo queda en el registro y la clínica sigue; lo repite la reconciliación del worker.
  app.use("/api/auth/organization/:change{create|update|delete}", async (c, next) => {
    await next()
    if (c.res.status >= 200 && c.res.status < 300) await syncClinicHosts(deps.ownerDb, deps.clinicHosts)
  })

  // Subdominios reservados: nunca son slugs de tenant (la lista vive en services).
  const RESERVED_SLUGS = RESERVED_ORG_SLUGS
  app.use("/api/auth/organization/create", async (c, next) => {
    if (c.req.method !== "POST") return next()
    const body = (await c.req.raw
      .clone()
      .json()
      .catch(() => null)) as { slug?: unknown } | null
    const slug = typeof body?.slug === "string" ? body.slug : ""
    if (RESERVED_SLUGS[slug]) {
      return c.json(errorBody(c, "RESERVED_SLUG", "Ese subdominio está reservado"), 400)
    }
    return next()
  })

  app.use(
    "/api/auth/organization/*",
    createSaasPreAuthGuard({ ...deps, productOf: productOfRequest }),
  )
  app.use("/api/auth/*", createAdminFactorBoundary(deps))

  // Better Auth: montado ANTES de los guards.
  app.on(["GET", "POST"], "/api/auth/*", (c) => authOf(c).handler(c.req.raw))

  app.use("/api/admin/*", requireAdminContext(deps))
  // Lo mismo con el alta asistida y las demos (ADR 0193), después de cada intento del
  // personal y no solo del que sale bien: una clínica creada cuyo correo no salió responde 502.
  for (const path of ["/api/admin/organizations/assisted", "/api/admin/clients/:id/assisted", "/api/admin/demos", "/api/admin/demos/:id"])
    app.use(path, async (c, next) => {
      await next()
      if (c.req.method === "POST" || c.req.method === "DELETE") await syncClinicHosts(deps.ownerDb, deps.clinicHosts)
    })
  app.route("/api/admin/access", createAdminCoreRoute(deps))
  app.route(
    "/api/admin/organizations",
    createAdminOrganizationsRoute({
      ...deps,
      panelUrlOf,
      getBillingSummary: getOrganizationBillingSummary,
      startTrial: startSaasTrial,
    }),
  )
  app.route("/api/admin/billing", createSaasBillingRoute(deps))
  app.route("/api/admin/demos", createAdminDemosRoute(deps))
  app.route("/api/admin/imports", createAdminImportsRoute({ ...deps, panelUrlOf }))
  app.route("/api/admin/partner", createPartnerRoute(deps))
  app.route(
    "/api/admin/support",
    createAdminSupportRoute({
      ...deps,
      // La app de la clínica vive junto al panel de su producto: `app.odentia32.com` →
      // `<slug>.odentia32.com` (en local, con el prefijo de la rama y el puerto del proxy).
      clinicUrlOf: (slug, product, path) => {
        const panel = new URL(panelUrlOf(product))
        return `${panel.protocol}//${slug}.${panel.host.replace(/(^|\.)app\./, "$1")}${path}`
      },
    }),
  )
  app.route("/api/admin/consumer-complaints", createAdminConsumerComplaintsRoute(deps))
  app.route(
    "/api/admin/waitlist",
    createAdminWaitlistRoute({
      ownerDb: deps.ownerDb,
      mailer: deps.mailer,
      panelUrlOf,
      replyToOf: holaOf,
    }),
  )
  // El ARM (ADR 0185): clientes desde el primer contacto, Kairós y sus reportes.
  app.route(
    "/api/admin/clients",
    createAdminClientsRoute({
      ownerDb: deps.ownerDb,
      mailer: deps.mailer,
      ...(deps.conversationMailer ? { conversationMailer: deps.conversationMailer } : {}),
      invitationReplyToOf: holaOf,
      storage: deps.storage,
      panelUrlOf,
      ...(deps.kairos ? { kairos: deps.kairos } : {}),
      getBillingSummary: getOrganizationBillingSummary,
      startTrial: startSaasTrial,
      metaSignupAvailable: Boolean(deps.metaSignup),
    }),
  )
  // WhatsApp, Instagram y Messenger de la administración (ADR 0189).
  app.route(
    "/api/admin/chats",
    createAdminChatsRoute({
      ownerDb: deps.ownerDb,
      channels: deps.adminChannels,
      storage: deps.storage,
      ...(deps.adminChannelsFetch ? { fetch: deps.adminChannelsFetch } : {}),
    }),
  )
  // La Bandeja (ADR 0196): lo que nos escriben por fuera de la app, solo Administración.
  app.route("/api/admin/inbox", createAdminInboxRoute({ ownerDb: deps.ownerDb }))
  app.route(
    "/api/admin/kairos",
    createAdminKairosRoute({
      ownerDb: deps.ownerDb,
      mailer: deps.mailer,
      ...(deps.conversationMailer ? { conversationMailer: deps.conversationMailer } : {}),
      ...(deps.kairos ? { kairos: deps.kairos } : {}),
      metaSignupAvailable: Boolean(deps.metaSignup),
      channels: deps.adminChannels,
      ...(deps.adminChannelsFetch ? { fetch: deps.adminChannelsFetch } : {}),
    }),
  )
  app.route("/api/admin/reports", createAdminReportsRoute({ ownerDb: deps.ownerDb }))
  app.get("/api/admin/overview", (c) =>
    runService(c, 200, () =>
      deps.ownerDb.transaction((tx) =>
        getBackofficeOverview(tx, adminContextOf(c), {
          ...(deps.addressProviders?.paciente && deps.geoapifyDailyLimit
            ? { geoapifyDailyLimit: deps.geoapifyDailyLimit }
            : {}),
          expectBackups: deps.expectBackups === true,
        }),
      ),
    ),
  )
  // Inicio fila por fila (administración y soporte): prospectos, casos que nos esperan,
  // seguimientos de hoy y propietarias sin aceptar. Solo lee; lo que no ve soporte lo quita el servicio.
  app.get("/api/admin/overview/today", (c) =>
    runService(c, 200, () => deps.ownerDb.transaction((tx) => getBackofficeToday(tx, adminContextOf(c)))),
  )
  app.all("/api/admin/*", (c) =>
    c.json(errorBody(c, "NOT_FOUND", "Recurso administrativo no encontrado"), 404),
  )
  app.route("/api/account/admin-access", createAccountAdminAccessRoute(deps))
  app.route("/api/account/partner", createPartnerJoinRoute(deps))
  app.route("/api/account/billing", createAccountBillingRoute(deps))
  app.route("/api/account/support", createAccountSupportRoute(deps))
  app.route("/api/account", createAccountRoute(deps))
  app.all("/api/account/*", (c) =>
    c.json(errorBody(c, "NOT_FOUND", "Recurso de cuenta no encontrado"), 404),
  )

  // El color de la marca de cada clínica, para pintar su app y sus páginas públicas (ADR 0162).
  app.route("/api/public/appearance", createPublicAppearanceRoute({ db: deps.db }))
  app.route(
    "/api/public/patient-registration",
    createPublicPatientRegistrationRoute({
      db: deps.db,
      remoteAddress: deps.registrationRemoteAddress,
    }),
  )
  app.route(
    "/api/public/portal",
    createPublicPortalRoute({
      db,
      ownerDb: deps.ownerDb,
      storage: deps.storage,
      webURL: deps.webURL,
      // La dirección de quien entra, como en las otras rutas públicas: cada persona tiene su límite de intentos.
      ...(deps.registrationRemoteAddress ? { remoteAddress: deps.registrationRemoteAddress } : {}),
    }),
  )
  // Oferta de prueba y versión de los documentos, para la pantalla de crear cuenta.
  app.route(
    "/api/public/sign-up",
    createPublicSignUpRoute({ ownerDb: deps.ownerDb, productOf: productOfRequest }),
  )
  // La web: los precios que publica, la invitación de la administración y el correo de las guías (ADR 0248).
  const publicWebsite = createPublicWebsiteRoute({
    ownerDb: deps.ownerDb,
    mailer: deps.mailer,
    remoteAddress: deps.registrationRemoteAddress,
    replyToOf: holaOf,
    productOf: productOfRequest,
    siteUrlOf,
    panelUrlOf,
  })
  app.route("/api/public/website", publicWebsite)
  // La dirección de antes, solo para la web y el panel ya publicados mientras sale este despliegue;
  // se quita en el cambio siguiente. Es la misma ruta: el tope de correos vale para las dos.
  app.route(LEGACY_PUBLIC_WEBSITE_PATH, publicWebsite)
  // Libro de Reclamaciones de odentIA.
  app.route(
    "/api/public/libro-de-reclamaciones",
    createPublicConsumerComplaintsRoute({
      ownerDb: deps.ownerDb,
      mailer: deps.mailer,
      complaintsEmail: deps.complaintsEmail,
      adminURL: deps.adminURL,
      remoteAddress: deps.registrationRemoteAddress,
    }),
  )
  app.route(
    "/api/public/automations",
    createPublicAutomationsRoute({ db, ownerDb: deps.ownerDb, secretsKey: deps.secretsKey }),
  )
  app.route(
    "/api/public/report-digest",
    createPublicReportDigestRoute({ db, secretsKey: deps.secretsKey }),
  )
  app.route(
    "/api/public/documents",
    createPublicDocumentsRoute({
      db,
      secretsKey: deps.secretsKey,
      remoteAddress: deps.registrationRemoteAddress,
    }),
  )
  app.route(
    "/api/public/calendar",
    createPublicCalendarRoute({
      db,
      ownerDb: deps.ownerDb,
      ...(deps.registrationRemoteAddress ? { remoteAddress: deps.registrationRemoteAddress } : {}),
    }),
  )
  app.route(
    "/api/public/booking",
    createPublicBookingRoute({
      db: deps.db,
      secretsKey: deps.secretsKey,
      storage: deps.storage,
      remoteAddress: deps.registrationRemoteAddress,
      addressProvider: deps.addressProviders?.paciente ?? null,
    }),
  )
  app.route(
    "/api/webchat",
    createWebchatPublicRoute({
      ownerDb: deps.ownerDb,
      db,
      secretsKey: deps.secretsKey,
      ...(deps.registrationRemoteAddress ? { remoteAddress: deps.registrationRemoteAddress } : {}),
    }),
  )
  app.route(
    "/api/mail",
    createMailboxesRoute({
      auth,
      db,
      ownerDb: deps.ownerDb,
      secretsKey: deps.secretsKey,
      webUrl: deps.webURL,
      mailbox: deps.mailbox ?? {},
    }),
  )
  app.route(
    "/api/meta-pages",
    createMetaPagesRoute({
      auth,
      db,
      ownerDb: deps.ownerDb,
      secretsKey: deps.secretsKey,
      webUrl: deps.webURL,
      app: deps.metaPages,
      instagram: deps.instagramLogin,
      ...(deps.metaPagesFetch ? { fetch: deps.metaPagesFetch } : {}),
    }),
  )

  // Rutas de usuario (sin contexto de organización).
  const userScoped = new Hono()
  // Este `use("*")` corre en todo /api/*. Con la cookie de soporte no hay sesión de la
  // clínica: soporte sigue a las rutas de la clínica (con sus frenos) o a nada.
  userScoped.use("*", async (c, next) => {
    const support = await supportSessionGate(c, deps.ownerDb)
    if (support) return support
    if (support === null) {
      if (c.req.method !== "GET" && c.req.method !== "HEAD") {
        const session = supportSessionOf(c)
        if (session) await auditDenied(deps.ownerDb, session)
        return c.json(errorBody(c, "SUPPORT_READ_ONLY", "Soporte solo mira: no puede cambiar nada"), 403)
      }
      return next()
    }
    return requireSession(deps)(c, next)
  })

  userScoped.post("/uploads/avatar", uploadAvatar)

  // Lo que se propone al elegir país: moneda, formato, zona y papel. Es dato
  // de referencia, no de una organización: el alta lo consulta antes de que
  // la clínica exista, por eso solo exige sesión.
  userScoped.get("/org-profile/region-defaults", (c) => {
    const parsed = z
      .object({ countryCode: z.string().regex(/^[A-Za-z]{2}$/) })
      .safeParse(c.req.query())
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return c.json({ data: regionPresetForCountry(parsed.data.countryCode) })
  })

  // Webhooks de proveedor ANTES que los routers con guards: el use("*") de
  // userScoped/guarded también casa /api/webhooks/* y respondería 401.
  // La app de Meta de la administración: otra app y otra clave que la de las clínicas.
  app.route(
    "/api/webhooks/meta/admin",
    createAdminMetaWebhookRoute({
      ownerDb: deps.ownerDb,
      storage: deps.storage,
      channels: deps.adminChannels,
      ...(deps.adminChannelsFetch ? { fetch: deps.adminChannelsFetch } : {}),
    }),
  )
  app.route(
    "/api/webhooks",
    createWebhooksRoute({
      ownerDb: deps.ownerDb,
      db: deps.db,
      secretsKey: deps.secretsKey,
      metaApp: deps.metaSignup
        ? {
            appSecret: deps.metaSignup.appSecret,
            verifyToken: deps.metaSignup.webhookVerifyToken,
            ...(deps.instagramLogin ? { instagramAppSecret: deps.instagramLogin.appSecret } : {}),
          }
        : undefined,
    }),
  )

  // Lo que llega de una máquina, fuera de `/api/admin/*` (sin cookie ni Origin) y antes de `userScoped`, cuyo
  // use("*") respondería 401: el correo entrante firmado (HMAC).
  app.route(
    "/api/inbound",
    createInboundEmailRoute({
      ownerDb: deps.ownerDb,
      storage: deps.storage,
      secret: deps.inboundEmailSecret ?? null,
    }),
  )
  app.all("/api/inbound/*", (c) => c.json(errorBody(c, "NOT_FOUND", "Recurso no encontrado"), 404))
  // Soporte mirando una clínica con su permiso: canjear el pase, salir y sus archivos.
  const supportSecret = supportFileSecret(deps.secretsKey)
  app.route(
    "/api/support-session",
    createSupportSessionRoute({
      ownerDb: deps.ownerDb,
      storage: deps.storage,
      secret: supportSecret,
      cookieDomainOf: (c) => domains[productOfRequest(c)] ?? deps.cookieDomain,
      // Los mismos orígenes que CORS deja llamar con credenciales.
      isClinicOrigin: (origin) => trustedOrigins.includes(origin) || tenantOrigins.some((pattern) => pattern.test(origin)),
      sessionUserOf: async (c) => (await authOf(c).api.getSession({ headers: c.req.raw.headers }))?.user.id ?? null,
    }),
  )

  app.route("/api", userScoped)

  // Guards para el resto de /api/*.
  const guarded = new Hono()
  // Los webhooks del proveedor viven bajo /api/webhooks pero son públicos
  // (firma HMAC/secret-token): `use("*")` también los alcanza, se salta aquí.
  const isWebhook = (c: Context) =>
    c.req.path.startsWith("/api/webhooks/") || c.req.path.startsWith("/webhooks/")
  guarded.use("*", async (c, next) => {
    if (isWebhook(c)) return next()
    // Con la cookie de soporte, el pedido es de soporte en solo lectura o de nadie.
    const support = await supportSessionGate(c, deps.ownerDb)
    if (support) return support
    if (support === null) return next()
    return requireSession(deps)(c, next)
  })
  guarded.use("*", async (c, next) => {
    if (isWebhook(c)) return next()
    const support = supportSessionOf(c)
    if (support) return (await supportOrgContext(c, db, support, deps.ownerDb)) ?? next()
    return requireOrgContext(deps)(c, next)
  })
  // Soporte solo mira: nada que no sea leer, la base en solo lectura y sin descargas.
  guarded.use("*", supportGuard(supportSecret, deps.ownerDb))
  // La historia bloqueada (ADR 0080) en toda ruta que nombra a la ficha o a la
  // persona en la consulta o en el cuerpo, no solo en su dirección.
  const lockGuard = lockedRecordGuard(db)
  guarded.use("*", async (c, next) => {
    if (isWebhook(c)) return next()
    return lockGuard(c, next)
  })
  guarded.use("*", async (c, next) => {
    if (
      isWebhook(c) ||
      c.req.method === "GET" ||
      c.req.method === "HEAD" ||
      c.req.path.startsWith("/api/help/") ||
      // Apagar los avisos en este equipo (también al cerrar sesión) vale siempre.
      (c.req.method === "DELETE" && c.req.path === "/api/push/subscriptions")
    )
      return next()
    return requireSaasAccess(db, "operar")(c, next)
  })

  guarded.get("/org-profile", async (c) => {
    const { orgId } = orgContextOf(c)
    const row = await withOrgContext(db, orgId, async (tx) => {
      const [found] = await tx
        .select()
        .from(orgProfile)
        .where(eq(orgProfile.organizationId, orgId))
        .limit(1)
      // El logo de la clínica viaja con sus datos: se sube en «Datos de la clínica». El nombre de su
      // agente de recepción también: todas las pantallas lo dicen y vale solo para esta clínica.
      return found
        ? {
            ...found,
            logo: await getClinicLogo(tx, orgId),
            receptionName: (await getAgentConfig(tx, orgId)).personaName,
            exchangeRateByName: await exchangeRateAuthor(tx, found),
          }
        : null
    })
    return c.json({ data: row })
  })

  // El logo de la clínica (decisión 19): imagen pública, en el bucket de avatares.
  guarded.put("/org-profile/logo", async (c) => {
    const { orgId, userId, memberRole } = orgContextOf(c)
    if (!canAccess(memberRole, "settings.write")) {
      return c.json(errorBody(c, "FORBIDDEN", "No tienes permiso para cambiar el logo"), 403)
    }
    const form = await c.req.formData().catch(() => null)
    const file = form?.get("file")
    if (!(file instanceof File))
      return c.json(
        errorBody(c, "VALIDATION", "Adjunta la imagen del logo", {
          file: "Adjunta la imagen del logo",
        }),
        400,
      )
    const ext = CLINIC_LOGO_MIME_EXT[file.type]
    if (!ext)
      return c.json(
        errorBody(c, "VALIDATION", "El logo debe ser PNG, JPG o WebP", {
          file: "El logo debe ser PNG, JPG o WebP",
        }),
        400,
      )
    if (file.size > CLINIC_LOGO_MAX_BYTES)
      return c.json(
        errorBody(c, "VALIDATION", "El logo no puede superar 2 MB", {
          file: "El logo no puede superar 2 MB",
        }),
        400,
      )
    // Va a la carpeta de la clínica dentro del bucket público de imágenes.
    const { url } = await deps.storage.putAvatar({
      userId: clinicLogoFolder(orgId),
      body: Buffer.from(await file.arrayBuffer()),
      contentType: file.type,
      ext,
    })
    return runService(c, 200, async () => {
      const saved = await withOrgContext(db, orgId, (tx) => setClinicLogo(tx, orgId, userId, url))
      if (saved.previous)
        await deps.storage.deleteByUrl(saved.previous, clinicLogoFolder(orgId)).catch(() => {})
      return { logo: saved.logo }
    })
  })

  guarded.delete("/org-profile/logo", async (c) => {
    const { orgId, userId, memberRole } = orgContextOf(c)
    if (!canAccess(memberRole, "settings.write")) {
      return c.json(errorBody(c, "FORBIDDEN", "No tienes permiso para cambiar el logo"), 403)
    }
    return runService(c, 200, async () => {
      const saved = await withOrgContext(db, orgId, (tx) => setClinicLogo(tx, orgId, userId, null))
      if (saved.previous)
        await deps.storage.deleteByUrl(saved.previous, clinicLogoFolder(orgId)).catch(() => {})
      return { logo: null }
    })
  })

  // El color de la marca (ADR 0162): se guarda solo, como el logo, porque cambia al
  // instante lo que ven los pacientes. Quitarlo vuelve al color del producto.
  guarded.put("/org-profile/brand-color", async (c) => {
    const { orgId, userId, memberRole } = orgContextOf(c)
    if (!canAccess(memberRole, "settings.write")) {
      return c.json(errorBody(c, "FORBIDDEN", "No tienes permiso para cambiar el color de la marca"), 403)
    }
    const parsed = z
      .object({ color: z.string().max(16) })
      .strict()
      .safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return runService(c, 200, () =>
      withOrgContext(db, orgId, (tx) => setClinicBrandColor(tx, orgId, userId, parsed.data.color)),
    )
  })

  guarded.delete("/org-profile/brand-color", async (c) => {
    const { orgId, userId, memberRole } = orgContextOf(c)
    if (!canAccess(memberRole, "settings.write")) {
      return c.json(errorBody(c, "FORBIDDEN", "No tienes permiso para cambiar el color de la marca"), 403)
    }
    return runService(c, 200, () =>
      withOrgContext(db, orgId, (tx) => setClinicBrandColor(tx, orgId, userId, null)),
    )
  })

  // La hoja membretada de la clínica (ADR 0182): se sube, se ajusta y se quita aparte.
  guarded.route("/org-profile/letterhead", createLetterheadRoute({ db, storage: deps.storage }))

  // «De tu logo»: los colores del logo ya subido, para elegir sin saber el código.
  guarded.get("/org-profile/logo-colors", async (c) => {
    const { orgId, memberRole } = orgContextOf(c)
    if (!canAccess(memberRole, "settings.write")) {
      return c.json(errorBody(c, "FORBIDDEN", "No tienes permiso para cambiar el color de la marca"), 403)
    }
    const colors = await withOrgContext(db, orgId, (tx) => clinicLogoColors(tx, orgId))
    return c.json({ data: { colors } })
  })

  guarded.put("/org-profile", async (c) => {
    const { orgId, userId, memberRole } = orgContextOf(c)
    if (!canAccess(memberRole, "settings.write")) {
      return c.json(errorBody(c, "FORBIDDEN", "No tienes permiso para editar el perfil"), 403)
    }
    const parsed = orgProfileInput.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    const input = parsed.data

    // La misma operación que la carga de la configuración desde la administración.
    return runService(c, 200, () =>
      withOrgContext(db, orgId, (tx) => saveOrgProfile(tx, orgId, userId, input, productOfRequest(c))),
    )
  })

  // El «Cambio de hoy»: lo escribe quien configura y también quien cobra. La otra moneda
  // se activa y se quita solo en «Datos de la clínica», con su permiso (arriba).
  guarded.put("/org-profile/exchange-rate", async (c) => {
    const { orgId, userId, memberRole } = orgContextOf(c)
    if (!canAccessAny(memberRole, ["settings.write", "finance.write"])) {
      return c.json(errorBody(c, "FORBIDDEN", "No tienes permiso para cambiar el cambio de hoy"), 403)
    }
    const parsed = z
      .object({ exchangeRate: z.string("Escribe el cambio de hoy").max(40) })
      .strict()
      .safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return runService(c, 200, () =>
      withOrgContext(db, orgId, (tx) =>
        setOrgExchangeRate(tx, orgId, userId, { exchangeRate: parsed.data.exchangeRate }),
      ),
    )
  })

  // Lo que la clínica ya tiene en otra moneda: se dice antes de activarla o quitarla.
  guarded.get("/org-profile/currency-usage", async (c) => {
    const { orgId, memberRole } = orgContextOf(c)
    if (!canAccess(memberRole, "settings.write")) {
      return c.json(errorBody(c, "FORBIDDEN", "No tienes permiso para ver esto"), 403)
    }
    const parsed = z
      .object({ currency: z.string().regex(/^[A-Z]{3}$/, "Elige la moneda de la lista") })
      .safeParse(c.req.query())
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return runService(c, 200, () =>
      withOrgContext(db, orgId, (tx) => getCurrencyUsage(tx, orgId, parsed.data.currency)),
    )
  })

  // Lista de diagnósticos de la clínica (decisión 26): los nuevos se eligen en ella; nada se reescribe.
  guarded.put("/org-profile/diagnosis-system", async (c) => {
    const { orgId, userId, memberRole } = orgContextOf(c)
    if (!canAccess(memberRole, "settings.write")) {
      return c.json(
        errorBody(c, "FORBIDDEN", "No tienes permiso para cambiar la lista de diagnósticos"),
        403,
      )
    }
    const parsed = z
      .object({ diagnosisSystem: z.string().min(1).max(20) })
      .strict()
      .safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return runService(c, 200, () =>
      withOrgContext(db, orgId, (tx) =>
        setOrgDiagnosisSystem(tx, orgId, userId, parsed.data.diagnosisSystem),
      ),
    )
  })

  // Ancho del ticket, tamaño de hoja y frase al pie: no tocan la región ni la identidad.
  guarded.put("/org-profile/printing", async (c) => {
    const { orgId, userId, memberRole } = orgContextOf(c)
    if (!canAccess(memberRole, "settings.write")) {
      return c.json(errorBody(c, "FORBIDDEN", "No tienes permiso para cambiar el ticket"), 403)
    }
    const parsed = orgPrintingInput.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return runService(c, 200, () =>
      withOrgContext(db, orgId, (tx) => updateOrgRegion(tx, orgId, userId, parsed.data)),
    )
  })

  guarded.get("/branches", async (c) => {
    const { orgId } = orgContextOf(c)
    const rows = await withOrgContext(db, orgId, (tx) =>
      tx
        .select({
          ...getTableColumns(branch),
          // Las citas de hoy de cada sede: sin una sede elegida, la pantalla abre la que tiene más.
          // Por rango del día (usa el índice), con la zona de la sede o, sin ella, la de la clínica.
          // Con la tabla escrita: dentro de la subconsulta, «id» sin tabla sería el de la cita.
          todayAppointments: sql<number>`(select count(*)::int from appointment a
            cross join lateral (select coalesce("branch"."timezone", (select op.timezone from org_profile op where op.organization_id = "branch"."organization_id"), 'UTC') as tz) z
            where a.organization_id = "branch"."organization_id" and a.branch_id = "branch"."id" and not a.is_test
              and a.status in ('programada','confirmada','atendida')
              and a.starts_at >= ((now() at time zone z.tz)::date::timestamp at time zone z.tz)
              and a.starts_at < (((now() at time zone z.tz)::date + 1)::timestamp at time zone z.tz))`,
        })
        .from(branch)
        .where(eq(branch.organizationId, orgId))
        .orderBy(branch.name),
    )
    return c.json({ data: rows })
  })

  guarded.post("/branches", async (c) => {
    const { orgId, userId, memberRole } = orgContextOf(c)
    if (!canAccess(memberRole, "settings.write")) {
      return c.json(errorBody(c, "FORBIDDEN", "No tienes permiso para crear sedes"), 403)
    }
    const parsed = branchInput.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return runService(c, 201, () =>
      withOrgContext(db, orgId, (tx) => createBranch(tx, orgId, userId, parsed.data)),
    )
  })

  guarded.patch("/branches/:id", async (c) => {
    const { orgId, userId, memberRole } = orgContextOf(c)
    if (!canAccess(memberRole, "settings.write")) {
      return c.json(errorBody(c, "FORBIDDEN", "No tienes permiso para editar sedes"), 403)
    }
    const id = c.req.param("id")
    const parsed = branchPatch.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return runService(c, 200, () =>
      withOrgContext(db, orgId, (tx) => updateBranch(tx, orgId, userId, id, parsed.data)),
    )
  })

  guarded.delete("/branches/:id", async (c) => {
    const { orgId, userId, memberRole } = orgContextOf(c)
    if (!canAccess(memberRole, "settings.write")) {
      return c.json(errorBody(c, "FORBIDDEN", "No tienes permiso para desactivar sedes"), 403)
    }
    return runService(c, 200, () =>
      withOrgContext(db, orgId, (tx) =>
        setBranchActive(tx, orgId, userId, c.req.param("id"), false),
      ),
    )
  })

  // Una sede desactivada vuelve con sus citas, horarios y unidades dentales.
  guarded.post("/branches/:id/reactivate", async (c) => {
    const { orgId, userId, memberRole } = orgContextOf(c)
    if (!canAccess(memberRole, "settings.write")) {
      return c.json(errorBody(c, "FORBIDDEN", "No tienes permiso para reactivar sedes"), 403)
    }
    return runService(c, 200, () =>
      withOrgContext(db, orgId, (tx) =>
        setBranchActive(tx, orgId, userId, c.req.param("id"), true),
      ),
    )
  })

  guarded.get("/notifications/stream", async (c) => {
    // Soporte no es del equipo: sin flujo de avisos (204 detiene la reconexión del navegador).
    if (supportSessionOf(c)) return c.body(null, 204)
    const { orgId } = orgContextOf(c)
    const lastEventId = c.req.header("last-event-id")

    return streamSSE(c, async (stream) => {
      // Replay: solo si llega Last-Event-ID; si no, estrictamente en vivo.
      if (lastEventId) {
        const missed = await withOrgContext(db, orgId, (tx) =>
          tx
            .select()
            .from(auditEvent)
            .where(
              and(
                eq(auditEvent.organizationId, orgId),
                inArray(auditEvent.action, [
                  "message.created",
                  "message.updated",
                  ...CONVERSATION_STATE_ACTIONS,
                ]),
                gt(auditEvent.createdAt, new Date(lastEventId)),
              ),
            )
            .orderBy(auditEvent.createdAt),
        )
        for (const event of missed) {
          const replay = await toReplayPayload(db, orgId, event)
          if (!replay) continue
          await stream.writeSSE({
            id: event.createdAt.toISOString(),
            event: replay.kind,
            data: JSON.stringify(replay),
          })
        }
      }

      // NOTIFY nunca lleva datos clínicos: solo orgId/kind/taskId/at.
      const stopListening = await orgEvents.subscribe(orgId, (payload) => {
        void stream
          .writeSSE({ id: payload.at, event: payload.kind, data: JSON.stringify(payload) })
          .catch(() => undefined)
      })

      const heartbeat = setInterval(() => {
        void stream.writeSSE({ event: "ping", data: "" }).catch(() => undefined)
      }, 15_000)

      // Mantener el stream abierto hasta abort; cleanup en un solo handler.
      const done = Promise.withResolvers<void>()
      stream.onAbort(() => {
        clearInterval(heartbeat)
        stopListening()
        done.resolve()
      })
      await done.promise
    })
  })

  const crmDeps = {
    db: deps.db,
    secretsKey: deps.secretsKey,
    storage: deps.storage,
    validateExternal: deps.validateExternal,
    webhookBaseUrl: deps.webhookBaseUrl,
    ...(deps.metaSignup ? { metaAppId: deps.metaSignup.appId, metaGraphVersion: deps.metaSignup.graphVersion } : {}),
  }
  guarded.route(
    "/",
    createPatientRegistrationRoute({
      ...crmDeps,
      cookieDomain: deps.cookieDomain,
      webURL: deps.webURL,
    }),
  )
  guarded.route(
    "/team/two-factor",
    createTeamTwoFactorRoute({ ownerDb: deps.ownerDb, mailer: deps.mailer, panelUrlOf }),
  )
  guarded.route("/conversations", createConversationsRoute(crmDeps))
  guarded.route("/contacts", createContactsRoute(crmDeps))
  guarded.route("/crm", createCrmWorkspaceRoute(crmDeps))
  guarded.route("/patients", createFinancialDocumentsRoute(crmDeps))
  const llm: PlatformLlm = deps.llm ?? { fake: true }
  guarded.route("/patients", createPatientsRoute({ ...crmDeps, llm }))
  guarded.route("/people", createPeopleRoute(crmDeps))
  guarded.route("/data-protection", createDataProtectionRoute(crmDeps))
  guarded.route("/services", createServicesRoute(crmDeps))
  guarded.route("/org/payment-methods", createPaymentMethodsRoute(crmDeps))
  guarded.route("/promotions", createPromotionsRoute(crmDeps))
  guarded.route("/commissions", createCommissionsRoute(crmDeps))
  guarded.route("/diagnosis-codes", createDiagnosisCodesRoute(crmDeps))
  guarded.route(
    "/address",
    createAddressRoute({ db: deps.db, providers: deps.addressProviders ?? {} }),
  )
  guarded.route("/pipelines", createPipelinesRoute(crmDeps))
  guarded.route("/channels/connections", createConnectionsRoute({ ...crmDeps, accountsDb: deps.ownerDb }))
  guarded.route(
    "/channels/whatsapp/signup",
    createWhatsAppSignupRoute({ ...crmDeps, meta: deps.metaSignup }),
  )
  guarded.route("/agent", createAgentRoute({ ...crmDeps, llm, ownerDb: deps.ownerDb }))
  guarded.route("/tasks", createTasksRoute(crmDeps))
  guarded.route("/agenda/calendar", createCalendarFeedRoute(crmDeps))
  guarded.route("/agenda", createAgendaRoute(crmDeps))
  guarded.route("/search", createSearchRoute({ ...crmDeps, embedder: deps.embedder }))
  guarded.route("/appointments", createAppointmentsRoute(crmDeps))
  guarded.route("/workspace", createWorkspaceRoute(crmDeps))
  guarded.route("/push", createPushRoute({ ...crmDeps, vapidPublicKey: deps.vapidPublicKey }))
  guarded.route("/legal", createLegalRoute(crmDeps))
  guarded.route("/reports", createReportsRoute({ ...crmDeps, llm, decisions: deps.decisions }))
  guarded.route("/inventory", createInventoryRoute(crmDeps))
  guarded.route("/orders", createOrdersRoute(crmDeps))
  guarded.route("/opportunities", createOpportunitiesRoute(crmDeps))
  guarded.route(
    "/help",
    createHelpRoute({ ...crmDeps, appVersion: process.env["APP_VERSION"] ?? null, llm, decisions: deps.decisions, ownerDb: deps.ownerDb }),
  )
  guarded.route(
    "/agent/admin",
    createAgentAdminRoute({ ...crmDeps, llm, decisions: deps.decisions }),
  )
  guarded.route("/agent/knowledge", createAgentKnowledgeRoute(crmDeps))
  guarded.route(
    "/agent/learning",
    createAgentLearningRoute({ ...crmDeps, llm, ownerDb: deps.ownerDb, decisions: deps.decisions }),
  )
  guarded.route(
    "/agent",
    createAgentOpsRoute({
      ...crmDeps,
      llm,
      ownerDb: deps.ownerDb,
      decisions: deps.decisions,
      embedder: deps.embedder,
    }),
  )
  guarded.route("/finance", createFinanceRoute(crmDeps))
  guarded.route("/clinical-forms", createClinicalFormsRoute(crmDeps))
  guarded.route(
    "/portal",
    createPortalRoute({ db, webURL: deps.webURL }),
  )
  guarded.route("/channels/webchat", createWebchatAdminRoute(crmDeps))
  app.route("/api", guarded)
  return app
}
