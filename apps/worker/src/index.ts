import {
  type AgentRuntime,
  asAdminDecider,
  consumeAgentRun,
  createAlreadyTold,
  createDecisionModel,
  createFakeDecisionModel,
  createKairosSeller,
  createKairosWriter,
  decisionKeyStartProblem,
  embedderFromEnv,
  kairosModelNotice,
  platformLlmFromEnv,
  resolveLlmSpec,
} from "@odentia/agent"
import {
  ACCOUNT_APP_INFO,
  type AccountApp,
  appOfProduct,
  emailVerificationUrl,
  REMINDER_VERIFICATION_TTL_SECONDS,
} from "@odentia/auth"
import { configureMetaGraphVersion } from "@odentia/channels"
import { BASE_PRODUCT, CLINICAL_PRODUCTS, type ClinicalProduct, type ProductDomains } from "@odentia/clinical"
import type { AgentRunJob, InboundMessageJob, OutboundMessageJob, QueueMessage } from "@odentia/db"
import { createAppDb, createOwnerDb, type Db } from "@odentia/db"
import { configureMailLinks, createMailer } from "@odentia/mail"
import {
  accountEventSendersFromEnv,
  accountSupportScreen,
  appContractSendersFromEnv,
  adminChannelsFromEnv,
  askGuideForSale,
  clinicHostsFromEnv,
  configureDocumentChecks,
  configureDocumentLogos,
  configurePublicLinks,
  createStorage,
  deliverAccountEvents,
  deliverAppContractRequests,
  ensureSuggestedConsentsEverywhere,
  ensureSuggestedFormsEverywhere,
  type HelpDecider,
  kairosAiUseRecorder,
  mailBrandDomains,
  metaSignupConfigured,
  onDomain,
  type Storage,
  secretsKeyFromEnv,
} from "@odentia/services"
import { sql } from "drizzle-orm"
import { type LifecycleApp, runAccountLifecycleTick } from "./account-lifecycle.js"
import { runAutomationTick } from "./automation.js"
import { runBackupWatchTick } from "./backup-watch.js"
import { clinicHostsQueue } from "./clinic-hosts.js"
import { runContactScreensTick } from "./contact-screens.js"
import { runDemosTick } from "./demos.js"
import { env } from "./env.js"
import { type DemoTaskMessage, processDemoTask } from "./handler.js"
import { runHelpVideosTick } from "./help-videos.js"
import { consumeInbound } from "./inbound.js"
import { kairosQueue } from "./kairos.js"
import { kairosSellsQueue } from "./kairos-vende.js"
import { runLegalNoticesTick } from "./legal-notices.js"
import { tickMailboxes } from "./mailboxes.js"
import { consumeOutbound } from "./outbound.js"
import { runPushTick, webPushSender } from "./push.js"
import { runReportDigestTick } from "./report-digests.js"
import { runSaasBillingTick } from "./saas-billing.js"
import { runSupportNoticesTick } from "./support-notices.js"
import { createTranscriber } from "./transcribe.js"
import { runInstagramTokenTick, runPageTokenTick } from "./meta-pages.js"
import { runOwnAppNumberTick, runOwnAppTokenTick, runSignupTokenTick } from "./whatsapp-tokens.js"

const db: Db = createAppDb(env.APP_DATABASE_URL)
const ownerDb = createOwnerDb(env.DATABASE_URL)
const secretsKey = secretsKeyFromEnv(env.SECRETS_KEY)
// «Su enlace» va en el aviso de la cita y en las plantillas de WhatsApp: con la dirección pública de cada clínica.
// Cada clínica en el dominio de su producto (decisión 9 del issue 229).
const publicLinks = {
  webURL: env.WEB_URL,
  cookieDomain: env.COOKIE_DOMAIN,
  // Uno por producto con dominio propio: el que se agregue tiene que decir el suyo.
  productDomains: {
    medical: env.MEDICAL_DOMAIN || undefined,
    optical: env.OPTICAL_DOMAIN || undefined,
  } satisfies ProductDomains,
}
configurePublicLinks(publicLinks)

/**
 * Los avisos de la cuenta de cada app de clínicas (ADR 0201): con su marca, su panel y su
 * dominio, el de la app donde la persona se registró. gestorIA no está: su aviso lo manda ella.
 */
const lifecycleApps: Partial<Record<AccountApp, LifecycleApp>> = {}
for (const product of CLINICAL_PRODUCTS) {
  const app = appOfProduct(product)
  const brand = ACCOUNT_APP_INFO[app].mailBrand
  const domain =
    product === BASE_PRODUCT ? undefined : (publicLinks.productDomains as Partial<Record<ClinicalProduct, string>>)[product]
  const on = (address: string) => (domain ? onDomain(address, env.COOKIE_DOMAIN, domain) : address)
  const panel = on(env.WEB_URL).replace(/\/+$/, "")
  const authUrl = on(env.BETTER_AUTH_URL)
  lifecycleApps[app] = {
    brand,
    onboardingUrl: `${panel}/onboarding`,
    // Lleva al panel ya adentro, como «Reenviar el enlace» de la pantalla de entrar.
    verificationUrl: (email) =>
      emailVerificationUrl({
        secret: env.BETTER_AUTH_SECRET,
        authUrl,
        email,
        callbackURL: `${panel}/`,
        expiresInSeconds: REMINDER_VERIFICATION_TTL_SECONDS,
      }),
  }
}
configureDocumentChecks(secretsKey)
// La misma versión del Graph de Meta que la API (`META_GRAPH_VERSION`).
configureMetaGraphVersion(env.META_GRAPH_VERSION)
// Términos, Privacidad y Ayuda del pie de cada correo.
// El pie de cada correo lleva la web de su marca: la de latidIA y la de vistIA, en su dominio.
configureMailLinks(env.WEB_URL, {
  ...mailBrandDomains(publicLinks.productDomains),
  ...(env.GESTORIA_DOMAIN ? { gestoria: env.GESTORIA_DOMAIN } : {}),
})
/** El soporte de la cuenta en gestorIA (ADR 0218): la respuesta lleva a su app, con su marca. */
const accountSupportApps = env.GESTORIA_DOMAIN
  ? {
      [accountSupportScreen("gestoria")]: {
        url: onDomain(env.WEB_URL, env.COOKIE_DOMAIN, env.GESTORIA_DOMAIN).replace(/\/+$/, ""),
        brand: "gestoria" as const,
      },
    }
  : {}
const mailer = createMailer({
  host: env.SMTP_HOST,
  port: env.SMTP_PORT,
  user: env.SMTP_USER || undefined,
  pass: env.SMTP_PASS || undefined,
  from: env.SMTP_FROM,
  fromByBrand: {
    ...(env.MEDICAL_SMTP_FROM ? { latidia: env.MEDICAL_SMTP_FROM } : {}),
    ...(env.OPTICAL_SMTP_FROM ? { vistia: env.OPTICAL_SMTP_FROM } : {}),
    ...(env.GESTORIA_SMTP_FROM ? { gestoria: env.GESTORIA_SMTP_FROM } : {}),
  },
})
const storage: Storage = createStorage({
  endpoint: env.S3_ENDPOINT,
  region: env.S3_REGION,
  accessKeyId: env.S3_ACCESS_KEY,
  secretAccessKey: env.S3_SECRET_KEY,
  avatarsBucket: env.S3_BUCKET,
  publicBaseUrl: env.S3_PUBLIC_URL,
  attachmentsBucket: env.S3_ATTACHMENTS_BUCKET,
})
// El logo de cada clínica en sus papeles: se lee del almacenamiento, nunca por HTTP.
configureDocumentLogos(storage)

// Solo los subdominios de clínicas reales llegan a las pantallas (ADR 0193). Sin token ni zonas, no hace nada.
const clinicHosts = clinicHostsFromEnv(env, publicLinks)

const transcribe = createTranscriber(env)

const embedder = embedderFromEnv(env)
// Sin la clave de Jev el agente sigue, pero lo ajeno se cobra: que se vea en el registro (ADR 0047).
const decisionKeyProblem = decisionKeyStartProblem(env)
if (decisionKeyProblem) console.error(`worker: ${decisionKeyProblem}`)
const agentRuntime: AgentRuntime = {
  // Un modelo que no responde abre el caso automático en Soporte de odentIA.
  ownerDb,
  publicUrl: publicLinks,
  // Reenviar un presupuesto lleva su PDF.
  storage,
  ...(embedder ? { embedder } : {}),
  ...(env.AGENT_BURST_WINDOW_SECONDS > 0
    ? {
        burst: {
          quietMs: env.AGENT_BURST_WINDOW_SECONDS * 1000,
          maxWaitMs:
            Math.max(env.AGENT_BURST_WINDOW_SECONDS, env.AGENT_BURST_MAX_WAIT_SECONDS) * 1000,
        },
      }
    : {}),
  platform: platformLlmFromEnv(env),
  decisions: {
    ...(env.JEV_API_KEY
      ? { jev: { apiKey: env.JEV_API_KEY, baseUrl: env.JEV_BASE_URL, model: env.JEV_MODEL } }
      : {}),
    timeoutMs: env.DECISIONS_TIMEOUT_MS,
  },
  secretsKey,
}

const VT_SECONDS = 30
const BATCH = 1

let stopping = false
process.on("SIGINT", () => (stopping = true))
process.on("SIGTERM", () => (stopping = true))

async function readOne<T>(queue: string): Promise<QueueMessage<T> | null> {
  const rows = (await db.execute(
    sql`select msg_id, read_ct, message from pgmq.read(${queue}, ${VT_SECONDS}, ${BATCH})`,
  )) as unknown as { msg_id: number; read_ct: number; message: T }[]
  const first = rows[0]
  return first
    ? { msg_id: Number(first.msg_id), read_ct: Number(first.read_ct), message: first.message }
    : null
}

async function ack(queue: string, msgId: number): Promise<void> {
  await db.execute(sql`select pgmq.delete(${queue}, ${msgId}::bigint)`)
}

interface QueueDef {
  name: string
  poll: () => Promise<boolean>
}

const queues: QueueDef[] = [
  {
    name: "demo_tasks",
    poll: async () => {
      const msg = await readOne<DemoTaskMessage["message"]>("demo_tasks")
      if (!msg) return false
      await processDemoTask(db, { msg_id: msg.msg_id, message: msg.message })
      await ack("demo_tasks", msg.msg_id)
      console.log(`worker: demo_task.done msg_id=${msg.msg_id}`)
      return true
    },
  },
  {
    name: "inbound_messages",
    poll: async () => {
      const msg = await readOne<InboundMessageJob>("inbound_messages")
      if (!msg) return false
      await consumeInbound(
        db,
        {
          storage,
          fetch,
          secretsKey,
          transcribe: transcribe ?? undefined,
          lookupSocialProfiles: env.CHANNEL_SENDER_MODE !== "mock",
          agentBurstWindowSeconds: env.AGENT_BURST_WINDOW_SECONDS,
        },
        msg,
      )
      console.log(`worker: inbound msg_id=${msg.msg_id}`)
      return true
    },
  },
  {
    name: "outbound_messages",
    poll: async () => {
      const msg = await readOne<OutboundMessageJob>("outbound_messages")
      if (!msg) return false
      await consumeOutbound(
        db,
        { storage, fetch, secretsKey, senderMode: env.CHANNEL_SENDER_MODE, mockStatus: env.CHANNEL_MOCK_STATUS, ownerDb },
        msg,
      )
      console.log(`worker: outbound msg_id=${msg.msg_id}`)
      return true
    },
  },
  {
    name: "agent_runs",
    poll: async () => {
      const msg = await readOne<AgentRunJob>("agent_runs")
      if (!msg) return false
      await consumeAgentRun(db, agentRuntime, msg)
      console.log(`worker: agent msg_id=${msg.msg_id}`)
      return true
    },
  },
  {
    name: "automation_ticks",
    poll: () =>
      runAutomationTick({
        appDb: db,
        ownerDb,
        secretsKey,
        publicBaseUrl: env.WEB_URL,
        storage,
        senderMode: env.CHANNEL_SENDER_MODE,
        ...(env.META_APP_ID.trim() ? { metaAppId: env.META_APP_ID.trim() } : {}),
        alreadyTold: createAlreadyTold(db, {
          secretsKey,
          platform: agentRuntime.platform,
          decisions: agentRuntime.decisions,
        }),
        embedder,
      }),
  },
]
let nextMailboxPoll = 0
queues.push({
  name: "mailboxes",
  poll: async () => {
    if (Date.now() < nextMailboxPoll) return false
    nextMailboxPoll = Date.now() + env.MAILBOX_POLL_INTERVAL_MS
    const result = await tickMailboxes({
      db,
      ownerDb,
      secretsKey,
      fetch,
      gmail: {
        clientId: env.GMAIL_CLIENT_ID,
        clientSecret: env.GMAIL_CLIENT_SECRET,
        redirectUri: env.GMAIL_REDIRECT_URI,
      },
      microsoft365: {
        clientId: env.MICROSOFT_MAIL_CLIENT_ID,
        clientSecret: env.MICROSOFT_MAIL_CLIENT_SECRET,
        redirectUri: env.MICROSOFT_MAIL_REDIRECT_URI,
        tenant: env.MICROSOFT_MAIL_TENANT,
      },
    })
    return result.ingested > 0
  },
})

let nextSaasPoll = 0
let nextScreensPoll = 0
let nextAccountPoll = 0
let nextSupportPoll = 0
let nextLegalPoll = 0
let nextDigestPoll = 0
let nextDemoPoll = 0
let nextSuggestedConsentsPoll = 0
let nextHelpVideosPoll = 0
queues.push(
  {
    name: "saas_billing",
    poll: async () => {
      if (Date.now() < nextSaasPoll) return false
      nextSaasPoll = Date.now() + 60_000
      await runSaasBillingTick({ ownerDb, mailer, panelUrl: env.WEB_URL })
      return true
    },
  },
  {
    // Spam y bloqueados (ADR 0054): el bloqueo en WhatsApp y borrar el spam viejo.
    name: "contact_screens",
    poll: async () => {
      if (Date.now() < nextScreensPoll) return false
      nextScreensPoll = Date.now() + 60_000
      const result = await runContactScreensTick({
        appDb: db,
        ownerDb,
        storage,
        fetch,
        secretsKey,
        senderMode: env.CHANNEL_SENDER_MODE,
      })
      return result.blocks > 0 || result.redacted > 0
    },
  },
  {
    // Avisos por correo de los casos de soporte: a soporte y a quien preguntó.
    name: "support_notices",
    poll: async () => {
      if (Date.now() < nextSupportPoll) return false
      nextSupportPoll = Date.now() + 60_000
      const result = await runSupportNoticesTick({
        ownerDb,
        mailer,
        supportInbox: env.SUPPORT_INBOX_EMAIL,
        adminUrl: env.ADMIN_URL,
        webUrl: env.WEB_URL,
        accountApps: accountSupportApps,
      })
      return result.mailed > 0
    },
  },
  {
    // Una plantilla de consentimiento sugerida nueva entra a las clínicas de hoy, con su
    // texto por defecto (ADR 0117); lo que cada una ya tiene no se toca. Al arrancar y cada 6 h.
    name: "suggested_consents",
    poll: async () => {
      if (Date.now() < nextSuggestedConsentsPoll) return false
      nextSuggestedConsentsPoll = Date.now() + 6 * 3_600_000
      const result = await ensureSuggestedConsentsEverywhere(ownerDb, db)
      // Y las fichas de consulta del producto, con la misma regla: las que falten, por clave.
      const forms = await ensureSuggestedFormsEverywhere(ownerDb, db)
      return result.created > 0 || forms.created > 0
    },
  },
  {
    // Los videos de la Ayuda (ADR 0178): la lista de YouTube de cada producto, al arrancar y una vez al día.
    name: "help_videos",
    poll: async () => {
      if (Date.now() < nextHelpVideosPoll) return false
      nextHelpVideosPoll = Date.now() + 24 * 3_600_000
      const playlists = {
        dental: env.HELP_VIDEOS_PLAYLIST || undefined,
        medical: env.MEDICAL_HELP_VIDEOS_PLAYLIST || undefined,
        optical: env.OPTICAL_HELP_VIDEOS_PLAYLIST || undefined,
      }
      const apiKey = env.YOUTUBE_API_KEY || undefined
      const wanted = apiKey ? Object.values(playlists).filter(Boolean).length : 0
      // Sin esperarla: YouTube lento no detiene la ingesta ni el envío. Si un producto no se pudo leer, se reintenta en una hora.
      void runHelpVideosTick(ownerDb, { apiKey, playlists })
        .then((result) => {
          if (Object.keys(result).length < wanted) nextHelpVideosPoll = Date.now() + 3_600_000
        })
        .catch((error: unknown) => {
          nextHelpVideosPoll = Date.now() + 3_600_000
          console.error(`[help_videos] ${error instanceof Error ? error.message : String(error)}`)
        })
      return false
    },
  },
  {
    // Aviso por correo de términos nuevos, antes de que rijan.
    name: "legal_notices",
    poll: async () => {
      if (Date.now() < nextLegalPoll) return false
      nextLegalPoll = Date.now() + 3_600_000
      const result = await runLegalNoticesTick({
        ownerDb,
        mailer,
        webUrl: env.WEB_URL,
        // Quien no está de acuerdo responde al correo: llega a soporte.
        replyTo: env.SUPPORT_INBOX_EMAIL || undefined,
      })
      return result.mailed > 0
    },
  },
  {
    // El resumen del lunes de Reportes: a quien lo prendió, el lunes desde las 8:00 de su clínica.
    name: "report_digests",
    poll: async () => {
      if (Date.now() < nextDigestPoll) return false
      nextDigestPoll = Date.now() + 60_000
      const result = await runReportDigestTick({ ownerDb, appDb: db, mailer, secretsKey })
      return result.mailed > 0
    },
  },
  {
    // Las demos para presentar (ADR 0096): se arman aparte, y cada día de su zona se ponen al día.
    name: "demos",
    poll: async () => {
      if (Date.now() < nextDemoPoll) return false
      nextDemoPoll = Date.now() + 5_000
      const result = await runDemosTick({
        ownerDb,
        secretsKey,
        fetch,
        deleteObject: (key) => storage.deleteAttachment(key),
        clinicHosts,
        appContractSenders: appRequests.senders,
      })
      return result.started || result.advanced > 0 || result.expired > 0
    },
  },
  {
    name: "account_lifecycle",
    poll: async () => {
      if (Date.now() < nextAccountPoll) return false
      nextAccountPoll = Date.now() + 86_400_000
      const result = await runAccountLifecycleTick(ownerDb, {
        notify: { sendReminder: (email, mail) => mailer.send({ to: email, ...mail }) },
        apps: lifecycleApps,
        verificationDays: REMINDER_VERIFICATION_TTL_SECONDS / 86_400,
      })
      for (const error of result.errors) console.error(`worker: account_lifecycle ${error}`)
      return result.reminders > 0 || result.cleaned > 0
    },
  },
)

// Los avisos de la cuenta a las apps que son otro sistema (ADR 0201): los reintenta si la API
// no pudo mandarlos en el momento. Sin la dirección y el secreto de una app, sus avisos esperan.
const accountEvents = accountEventSendersFromEnv(env)
for (const problem of accountEvents.problems) console.warn(`worker: ${problem}`)
if (accountEvents.senders.length > 0)
  queues.push({
    name: "account_events",
    poll: async () => (await deliverAccountEvents(ownerDb, accountEvents.senders)).delivered > 0,
  })

// Lo que la administración le pide a una app que es otro sistema (ADR 0214): lo reintenta si la
// API no pudo mandarlo en el momento. Sin la dirección y el secreto de una app, no se le pide nada.
const appRequests = appContractSendersFromEnv(env)
for (const problem of appRequests.problems) console.warn(`worker: ${problem}`)
if (appRequests.senders.length > 0)
  queues.push({
    name: "app_contract_requests",
    poll: async () =>
      (await deliverAppContractRequests(ownerDb, appRequests.senders)).delivered > 0,
  })

// La regla de hosts permitidos de cada zona de Cloudflare (ADR 0193), al arrancar y cada hora.
if (clinicHosts) queues.push(clinicHostsQueue(ownerDb, clinicHosts))

// La clave de «Conectar con Facebook» vence a los 60 días: se renueva sola (#121).
const metaApp =
  env.META_APP_ID.trim() && env.META_APP_SECRET.trim()
    ? {
        appId: env.META_APP_ID.trim(),
        appSecret: env.META_APP_SECRET.trim(),
        graphVersion: env.META_GRAPH_VERSION,
      }
    : null
if (metaApp) {
  let nextTokenPoll = 0
  queues.push({
    name: "whatsapp_tokens",
    poll: async () => {
      if (Date.now() < nextTokenPoll) return false
      nextTokenPoll = Date.now() + 12 * 3_600_000
      const result = await runSignupTokenTick(ownerDb, db, { app: metaApp, secretsKey, fetch })
      for (const error of result.errors) console.error(`worker: whatsapp_tokens ${error}`)
      return result.renewed > 0
    },
  })
} else if (env.META_APP_ID.trim() || env.META_APP_SECRET.trim()) {
  console.warn(
    "worker: falta META_APP_ID o META_APP_SECRET; la clave de «Conectar con Facebook» no se renovará sola.",
  )
}

// La clave de una conexión con la app propia de la clínica no se renueva sola: se avisa antes de que venza.
let nextOwnAppTokenPoll = 0
queues.push({
  name: "whatsapp_own_app_tokens",
  poll: async () => {
    if (Date.now() < nextOwnAppTokenPoll) return false
    nextOwnAppTokenPoll = Date.now() + 12 * 3_600_000
    const result = await runOwnAppTokenTick(ownerDb, db)
    for (const error of result.errors) console.error(`worker: whatsapp_own_app_tokens ${error}`)
    return false
  },
})

// Con la app propia, Meta no avisa si el número se desconecta: se le pregunta una vez al día.
let nextOwnAppNumberPoll = 0
queues.push({
  name: "whatsapp_own_app_numbers",
  poll: async () => {
    if (Date.now() < nextOwnAppNumberPoll) return false
    nextOwnAppNumberPoll = Date.now() + 24 * 3_600_000
    const result = await runOwnAppNumberTick(ownerDb, db, { secretsKey, fetch })
    for (const error of result.errors) console.error(`worker: whatsapp_own_app_numbers ${error}`)
    return false
  },
})

// Messenger e Instagram conectados con Facebook: una vez al día, si la clave de cada página sigue sirviendo.
let nextPageTokenPoll = 0
queues.push({
  name: "meta_page_tokens",
  poll: async () => {
    if (Date.now() < nextPageTokenPoll) return false
    nextPageTokenPoll = Date.now() + 24 * 3_600_000
    const result = await runPageTokenTick(ownerDb, db, { secretsKey, fetch })
    for (const error of result.errors) console.error(`worker: meta_page_tokens ${error}`)
    // Y la clave de Instagram conectado a mano, que vence a los 60 días.
    const instagram = await runInstagramTokenTick(ownerDb, db, { secretsKey, fetch })
    for (const error of instagram.errors) console.error(`worker: meta_page_tokens ${error}`)
    return false
  },
})

// Avisos en el equipo (push web): «Te espera» con la clínica abierta y el servicio cortado. Sin claves VAPID no se envía.
if (env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && env.VAPID_SUBJECT) {
  const sender = webPushSender({
    publicKey: env.VAPID_PUBLIC_KEY,
    privateKey: env.VAPID_PRIVATE_KEY,
    subject: env.VAPID_SUBJECT,
  })
  let nextPushPoll = 0
  queues.push({
    name: "push_notices",
    poll: async () => {
      if (Date.now() < nextPushPoll) return false
      nextPushPoll = Date.now() + 20_000
      const result = await runPushTick({ ownerDb, appDb: db, sender })
      return result.sent > 0
    },
  })
} else console.log("worker: sin claves VAPID; los avisos en el equipo no se envían")

// Producción: sin un backup verificado en 26 horas, o si el último falló, Soporte recibe el caso.
if (env.NODE_ENV === "production") {
  const watchingSince = new Date()
  let nextBackupPoll = 0
  queues.push({
    name: "backup_watch",
    poll: async () => {
      if (Date.now() < nextBackupPoll) return false
      nextBackupPoll = Date.now() + 3_600_000
      const result = await runBackupWatchTick(ownerDb, { expectedSince: watchingSince })
      if (result.problem) console.error(`worker: backup_watch ${result.problem}`)
      return false
    },
  })
}

// Kairós, el agente del ARM de la administración (ADR 0185): cada 5 minutos sus reglas, los borradores que esperan
// y, una vez al día desde las 07:00 de Lima, los resúmenes de los clientes y el de la semana. Solo prepara: nada
// sale a una clínica sin el sí de una persona. Con el mismo modelo de la plataforma; su gasto es de Sallca.
// Sin la clave del modelo, Kairós redacta con plantillas y lo dice en cada borrador; en producción se avisa una vez.
const kairosPlatform = platformLlmFromEnv(env)
const kairosNotice = kairosModelNotice(kairosPlatform)
if (kairosNotice && env.NODE_ENV === "production") console.warn(`worker: ${kairosNotice}`)
queues.push(
  kairosQueue({
    ownerDb,
    writer: createKairosWriter({ platform: kairosPlatform, onUse: kairosAiUseRecorder(ownerDb) }),
    storage,
    metaSignupAvailable: metaSignupConfigured(env),
  }),
)

// Kairós vende (ADR 0189): responde solo en los chats de la administración a quien todavía no tiene su app y
// agenda la presentación, con el interruptor de Administración prendido; y envía los avisos de lo que agendó.
// Sale por la app de Meta de la administración y, si no hay WhatsApp, por el canal de correo de las conversaciones.
const conversationMailer =
  env.CONVERSATION_SMTP_USER && env.CONVERSATION_SMTP_PASS
    ? createMailer({
        host: env.SMTP_HOST,
        port: env.SMTP_PORT,
        user: env.CONVERSATION_SMTP_USER,
        pass: env.CONVERSATION_SMTP_PASS,
        from: env.SMTP_FROM,
        fromByBrand: {
          ...(env.MEDICAL_SMTP_FROM ? { latidia: env.MEDICAL_SMTP_FROM } : {}),
          ...(env.OPTICAL_SMTP_FROM ? { vistia: env.OPTICAL_SMTP_FROM } : {}),
        },
      })
    : mailer
// Kairós le pregunta a Ariadna (ADR 0194): la guía de la Ayuda con el mismo decisor que la Ayuda de la app (Jev con
// la cuenta de odentIA; con el modelo de demostración, su doble). No redacta: lo cuenta Kairós.
let ariadnaDecider: Promise<HelpDecider | null> | null = null
const ariadnaDeciderOf = (): Promise<HelpDecider | null> => {
  ariadnaDecider ??= kairosPlatform.fake
    ? Promise.resolve(asAdminDecider(createFakeDecisionModel()))
    : agentRuntime.decisions?.jev
      ? createDecisionModel("jev", agentRuntime.decisions, resolveLlmSpec({ fake: true }))
          .then((model) => (model ? asAdminDecider(model) : null))
          .catch(() => null)
      : Promise.resolve(null)
  return ariadnaDecider
}
queues.push(
  kairosSellsQueue({
    ownerDb,
    seller: createKairosSeller({ platform: kairosPlatform, onUse: kairosAiUseRecorder(ownerDb) }),
    guide: {
      ask: async (product, question) =>
        askGuideForSale(product, question, await ariadnaDeciderOf()),
    },
    channels: adminChannelsFromEnv(env),
    // Solo pruebas (e2e): lo que iría a graph.facebook.com va al servidor local que hace de Meta.
    ...(env.ADMIN_META_GRAPH_URL
      ? {
          fetch: ((input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
            const url =
              typeof input === "string" ? input : input instanceof URL ? input.href : input.url
            return fetch(
              url.replace(/^https:\/\/graph\.facebook\.com/, env.ADMIN_META_GRAPH_URL),
              init,
            )
          }) as typeof fetch,
        }
      : {}),
    mailer: conversationMailer,
  }),
)

/** Un ciclo recorre sus colas y toma una tarea de cada una por vuelta. */
async function consume(own: QueueDef[]): Promise<void> {
  while (!stopping) {
    try {
      let worked = false
      for (const queue of own) {
        if (stopping) break
        try {
          // eslint-disable-next-line no-await-in-loop
          worked = (await queue.poll()) || worked
        } catch (error) {
          // Sin ack: el mensaje vuelve a ser visible tras el vt.
          console.error(`worker: error en cola ${queue.name}`, error)
        }
      }
      if (!worked) {
        const idle = Promise.withResolvers<void>()
        setTimeout(idle.resolve, 1_000)
        await idle.promise
      }
    } catch (error) {
      console.error("worker: error en loop", error)
      const backoff = Promise.withResolvers<void>()
      setTimeout(backoff.resolve, 2_000)
      await backoff.promise
    }
  }
}

// Las corridas del agente van en su propio ciclo: duran lo que tarda el modelo y,
// en el mismo ciclo, lo que la persona seguía escribiendo esperaba en la cola sin
// guardarse; la corrida no veía que siguió escribiendo (`personKeptWriting`) y
// respondía a pedazos. En la auditoría del ADR 0104, un tercio de los entrantes
// esperó 5 s o más. Cada cola sigue con un solo lector: una corrida a la vez.
const isAgentRun = (queue: QueueDef) => queue.name === "agent_runs"
// Los avisos en el equipo también: esperan a servicios de push de afuera, y uno lento
// no puede atrasar los mensajes de WhatsApp.
const isPush = (queue: QueueDef) => queue.name === "push_notices"
// Kairós también: su pasada espera al modelo (hasta 20 borradores y 30 resúmenes) y no puede atrasar la ingesta.
const isKairos = (queue: QueueDef) => queue.name === "kairos"
// Kairós que vende, igual: espera al modelo en cada mensaje.
const isKairosSells = (queue: QueueDef) => queue.name === "kairos-vende"
// Los avisos de la cuenta a otras apps (ADR 0201): esperan a otro servidor, que puede estar caído.
const isAccountEvents = (queue: QueueDef) => queue.name === "account_events"
console.log(`worker: consumiendo ${queues.map((q) => q.name).join(", ")}`)
await Promise.all([
  consume(
    queues.filter(
      (queue) =>
        !isAgentRun(queue) &&
        !isPush(queue) &&
        !isKairos(queue) &&
        !isKairosSells(queue) &&
        !isAccountEvents(queue),
    ),
  ),
  consume(queues.filter(isAgentRun)),
  consume(queues.filter(isPush)),
  consume(queues.filter(isKairos)),
  consume(queues.filter(isKairosSells)),
  consume(queues.filter(isAccountEvents)),
])
process.exit(0)
