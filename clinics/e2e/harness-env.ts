import { join, resolve } from "node:path"

/**
 * Runtime efímero de una ejecución E2E e imágenes/constantes del harness.
 *
 * El supervisor (`run.ts`) crea el `HarnessRuntime` con puertos reservados y
 * un directorio privado; `startStack` (`stack.ts`) rellena los endpoints de
 * infraestructura tras arrancar los contenedores. Sin puertos fijos ni
 * valores del entorno dev: todo sale del runtime de esta ejecución.
 */

/** Raíz del repo. */
export const ROOT = resolve(import.meta.dirname, "..", "..")
/** CLI de portless (dependencia del workspace). */
export const PORTLESS_CLI = join(ROOT, "node_modules", "portless", "dist", "cli.js")

/** Runtime de una ejecución: identificadores y puertos propios del run. */
export type HarnessRuntime = {
  runId: string
  stateDir: string
  baseDomain: string
  proxyPort: number
  appPorts: {
    api: number
    panel: number
    platform: number
    admin: number
    latidiaPanel?: number
    latidia?: number
    vistiaPanel?: number
    vistia?: number
  }
  /**
   * El dominio de latidIA en esta ejecución (`latidia.<tld>`; decisión 9 del
   * issue 229). Solo cuando corren sus recorridos: su panel y su app son otro build.
   */
  medicalDomain?: string
  /** El dominio de vistIA (`vistia.<tld>`, ADR 0169), como el de latidIA: solo cuando corren sus recorridos. */
  opticalDomain?: string
  /** El de gestorIA (su entrada a la cuenta y su acuerdo con la administración), solo con un recorrido suyo. */
  gestoriaDomain?: string
  postgres?: { host: string; port: number }
  storage?: { host: string; port: number }
  mailpit?: { host: string; httpPort: number; smtpPort: number }
}

/** Etiqueta común de los contenedores del harness (nunca toca el dev). */
export const E2E_LABEL = "odentia.e2e"
/** Etiqueta con el id de la ejecución (`odentia.e2e.run=<runId>`). */
export const E2E_RUN_LABEL = "odentia.e2e.run"

/** PostgreSQL con pgmq/pg_cron (imagen propia del repo). */
export const PG_IMAGE = "dentalagent-postgres:18.6"
/** RustFS 1.0.1 (S3) publicado y verificado en el runtime local; MinIO ya no publica imagen. */
export const STORAGE_IMAGE =
  "docker.io/rustfs/rustfs@sha256:1803faef57627e2d9c2e7d89d655d712ddded5389040054987163043fecb6a3c"
/** Claves del S3 de la ejecución; el contenedor no se publica fuera de loopback. */
export const STORAGE_ACCESS_KEY = "rustfsadmin"
export const STORAGE_SECRET_KEY = "rustfsadmin"
/** Mailpit publicado y verificado en el runtime local. */
export const MAILPIT_IMAGE =
  "docker.io/axllent/mailpit@sha256:3856f9327f3f228afe8c4ce2dcca3cb2aa00f6ec60b569f36483f7ebb1ff44f7"

export const AVATARS_BUCKET = "dentalagent-e2e"
export const ATTACHMENTS_BUCKET = "dentalagent-e2e-attachments"

/**
 * Variables que nunca deben heredarse del entorno del desarrollador en los
 * hijos del harness (credenciales opcionales de proveedores externos). El
 * supervisor las elimina del env de cada proceso que arranca.
 */
export const E2E_SCRUB_ENV_KEYS: readonly string[] = [
  "GOOGLE_CLIENT_ID",
  "GOOGLE_CLIENT_SECRET",
  "GOOGLE_API_KEY",
  "GEMINI_API_KEY",
  "ANTHROPIC_API_KEY",
  "OPENAI_API_KEY",
  "LLM_OPENAI_API_KEY",
  "LLM_OPENAI_BASE_URL",
  "JEV_API_KEY",
  "JEV_BASE_URL",
  "TRANSCRIBE_MODEL",
  "TRANSCRIBE_API_KEY",
  "TRANSCRIBE_BASE_URL",
]

const requireInfra = (
  runtime: HarnessRuntime,
): {
  postgres: { host: string; port: number }
  storage: { host: string; port: number }
  mailpit: { host: string; httpPort: number; smtpPort: number }
} => {
  const { postgres, storage, mailpit } = runtime
  const faltantes: string[] = []
  if (!postgres) faltantes.push("postgres")
  if (!storage) faltantes.push("storage")
  if (!mailpit) faltantes.push("mailpit")
  if (!postgres || !storage || !mailpit) {
    throw new Error(
      `El entorno E2E está incompleto: falta la infraestructura (${faltantes.join(", ")}). ` +
        `Arranca primero los contenedores con startStack; E2E no utiliza el entorno dev.`,
    )
  }
  return { postgres, storage, mailpit }
}

/** Origen público base (`https://odentia.<TLD>:<proxyPort>`). */
export function baseOrigin(runtime: HarnessRuntime): string {
  return `https://${runtime.baseDomain}:${runtime.proxyPort}`
}

/** URL de la base temporal como owner (migraciones y catálogos). */
export function ownerDatabaseUrl(runtime: HarnessRuntime): string {
  const pg = requireInfra(runtime).postgres
  return `postgres://dentalagent:dentalagent@${pg.host}:${pg.port}/dentalagent`
}

/** URL de la base temporal con el rol de la aplicación. */
export function appDatabaseUrl(runtime: HarnessRuntime): string {
  const pg = requireInfra(runtime).postgres
  return `postgres://dentalagent_app:dentalagent_app@${pg.host}:${pg.port}/dentalagent`
}

/**
 * Env completo y puro de la ejecución: todo sale del runtime, nada del dev.
 * Exige los tres endpoints de infraestructura; lanza error si falta alguno.
 */
export function stackEnv(runtime: HarnessRuntime): Record<string, string> {
  const { postgres, storage, mailpit } = requireInfra(runtime)
  const tld = runtime.baseDomain.replace(/^[^.]+\./, "")
  const base = `https://${runtime.baseDomain}:${runtime.proxyPort}`
  const api = `https://api.${runtime.baseDomain}:${runtime.proxyPort}`
  const panel = `https://app.${runtime.baseDomain}:${runtime.proxyPort}`
  const s3Endpoint = `http://${storage.host}:${storage.port}`
  const portlessStateDir = join(runtime.stateDir, "portless")
  return {
    PORTLESS_STATE_DIR: portlessStateDir,
    PORTLESS_TLD: tld,
    PORTLESS_PORT: String(runtime.proxyPort),
    PORTLESS_HTTPS: "1",
    PORTLESS_WILDCARD: "1",
    DATABASE_URL: `postgres://dentalagent:dentalagent@${postgres.host}:${postgres.port}/dentalagent`,
    APP_DATABASE_URL: `postgres://dentalagent_app:dentalagent_app@${postgres.host}:${postgres.port}/dentalagent`,
    BETTER_AUTH_SECRET: "e2e-only-secret-0123456789abcdef0123456789",
    BETTER_AUTH_URL: api,
    WEB_URL: panel,
    ADMIN_URL: `https://admin.${runtime.baseDomain}:${runtime.proxyPort}`,
    COOKIE_DOMAIN: runtime.baseDomain,
    TRUSTED_ORIGINS: [base, panel, api, `https://*.${runtime.baseDomain}:${runtime.proxyPort}`].join(
      ",",
    ),
    SMTP_HOST: mailpit.host,
    SMTP_PORT: String(mailpit.smtpPort),
    SMTP_USER: "",
    SMTP_PASS: "",
    SMTP_FROM: `odentIA <no-reply@${runtime.baseDomain}>`,
    SUPPORT_INBOX_EMAIL: `soporte@${runtime.baseDomain}`,
    // El correo entrante (soporte@ y los demás buzones) llega firmado como lo firma el worker de
    // Cloudflare; con una clave solo de pruebas, el recorrido lo manda igual.
    INBOUND_EMAIL_SECRET: "e2e-only-inbound-email-secret-0123456789abcdef",
    // Los canales de la administración (ADR 0189) con claves solo de pruebas: los avisos de Meta
    // llegan firmados con ellas y lo que sale va a la Meta de mentira del supervisor
    // (`ADMIN_META_GRAPH_URL`, `meta-graph-stub.ts`).
    ADMIN_META_APP_SECRET: "e2e-only-admin-meta-app-secret-0123456789",
    ADMIN_META_VERIFY_TOKEN: "e2e-only-admin-meta-verify-token",
    ADMIN_WA_PHONE_NUMBER_ID: "100000000000001",
    ADMIN_WA_ACCESS_TOKEN: "e2e-only-admin-wa-token",
    ADMIN_META_PAGE_ID: "200000000000002",
    ADMIN_META_PAGE_ACCESS_TOKEN: "e2e-only-admin-page-token",
    ADMIN_IG_ACCOUNT_ID: "300000000000003",
    S3_ENDPOINT: s3Endpoint,
    S3_REGION: "auto",
    S3_ACCESS_KEY: STORAGE_ACCESS_KEY,
    S3_SECRET_KEY: STORAGE_SECRET_KEY,
    S3_BUCKET: AVATARS_BUCKET,
    S3_ATTACHMENTS_BUCKET: ATTACHMENTS_BUCKET,
    S3_PUBLIC_URL: `${s3Endpoint}/${AVATARS_BUCKET}`,
    SECRETS_KEY: "b895edcf574a7ca79434e50769e9ded6daace1636bc40d71f1310c3f43c5982b",
    CHANNEL_VALIDATE_EXTERNAL: "false",
    // Solo la clave pública (de prueba): la API ofrece los avisos en el equipo y el worker, sin la
    // privada, no envía nada; los recorridos no dependen de los servicios de push reales.
    VAPID_PUBLIC_KEY: "BB0iBDZOVrHVt4bObUS8eMh-r2xVGWcuZTrCesKVj3jhAkjSZjgujkmk-10o-yXgn9SWX-1dKPCrHQP2jEhW3wQ",
    // Sin consultar Have I Been Pwned: las pruebas no dependen de la red ni de sus claves de ejemplo.
    PASSWORD_BREACH_CHECK: "false",
    CHANNEL_SENDER_MODE: "mock",
    LLM_MODEL: "fake",
    // Direcciones de demostración, sin red: la sede (Google) y el paciente (Geoapify).
    GOOGLE_MAPS_API_KEY: "fake",
    GEOAPIFY_API_KEY: "fake",
    // Ventana mínima: ejercita la cola con retardo sin alargar los recorridos.
    AGENT_BURST_WINDOW_SECONDS: "1",
    VITE_API_URL: api,
    VITE_BASE_DOMAIN: runtime.baseDomain,
    VITE_BASE_PORT: String(runtime.proxyPort),
    E2E_SCHEME: "https",
    E2E_BASE_DOMAIN: runtime.baseDomain,
    E2E_PORT: String(runtime.proxyPort),
    E2E_RUN_ID: runtime.runId,
    E2E_STATE_DIR: runtime.stateDir,
    NODE_EXTRA_CA_CERTS: join(portlessStateDir, "ca.pem"),
    MAILPIT_API: `http://${mailpit.host}:${mailpit.httpPort}/api/v1`,
    ...(runtime.medicalDomain
      ? {
          // La misma instalación sirve latidIA en su dominio: la API toma su sesión y CORS de él.
          MEDICAL_DOMAIN: runtime.medicalDomain,
          VITE_DENTAL_DOMAIN: runtime.baseDomain,
          VITE_MEDICAL_DOMAIN: runtime.medicalDomain,
          E2E_MEDICAL_DOMAIN: runtime.medicalDomain,
        }
      : {}),
    ...(runtime.gestoriaDomain
      ? {
          // gestorIA en el suyo: ahí llegan firmados sus avisos (`/api/contract/events`) y la
          // administración arma la dirección de sus tiendas.
          GESTORIA_DOMAIN: runtime.gestoriaDomain,
          VITE_GESTORIA_DOMAIN: runtime.gestoriaDomain,
          E2E_GESTORIA_DOMAIN: runtime.gestoriaDomain,
        }
      : {}),
    ...(runtime.opticalDomain
      ? {
          // Y vistIA en el suyo, igual que latidIA.
          OPTICAL_DOMAIN: runtime.opticalDomain,
          VITE_DENTAL_DOMAIN: runtime.baseDomain,
          VITE_OPTICAL_DOMAIN: runtime.opticalDomain,
          E2E_OPTICAL_DOMAIN: runtime.opticalDomain,
        }
      : {}),
  }
}

/**
 * Lo que cambia en el build del panel y de la app de latidIA: su producto, su
 * dominio y su API (`api.<dominio de latidIA>`), donde vive su sesión.
 */
export function latidiaBuildEnv(runtime: HarnessRuntime): Record<string, string> {
  if (!runtime.medicalDomain) throw new Error("Esta ejecución no levanta latidIA.")
  return {
    VITE_PRODUCT: "medical",
    VITE_BASE_DOMAIN: runtime.medicalDomain,
    VITE_API_URL: `https://api.${runtime.medicalDomain}:${runtime.proxyPort}`,
  }
}

/** Lo mismo para el panel y la app de vistIA (`VITE_PRODUCT=optical`, como en el despliegue). */
export function vistiaBuildEnv(runtime: HarnessRuntime): Record<string, string> {
  if (!runtime.opticalDomain) throw new Error("Esta ejecución no levanta vistIA.")
  return {
    VITE_PRODUCT: "optical",
    VITE_BASE_DOMAIN: runtime.opticalDomain,
    VITE_API_URL: `https://api.${runtime.opticalDomain}:${runtime.proxyPort}`,
  }
}
