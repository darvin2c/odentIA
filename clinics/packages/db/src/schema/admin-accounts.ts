import { sql } from "drizzle-orm"
import {
  type AnyPgColumn,
  bigint,
  boolean,
  char,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core"
import { organization, user } from "./auth.js"
import { adminSchema } from "./schemas.js"

/**
 * La cuenta de cliente (ADR 0210, paso 3 del lienzo A): a quién le cobra y le da soporte la
 * administración, en cualquier app del grupo. No es la cuenta de la persona (`auth.user`).
 * La suscripción, los cargos, los pagos, lo que se cuenta para cobrar y los casos de
 * soporte cuelgan de ella; sus columnas se siguen llamando `organization_id`.
 *
 * - Una clínica es una cuenta con el mismo id que su organización (`id = organization_id`):
 *   la crea la base al crear la clínica (`saas_account_on_org_create`) y se va con ella.
 *   Su app es la de su producto, que no cambia (ADR 0087): no se guarda dos veces.
 * - Una cuenta de una app que es otro sistema (gestorIA) no tiene organización: guarda su
 *   app y su referencia en ese sistema (`external_ref`, la tienda), una cuenta por cada una.
 *   Su id nunca es el de una clínica, porque toda clínica ya tiene la suya con ese id: la
 *   RLS de la clínica (`organization_id` = la clínica de la sesión) nunca la alcanza.
 *
 * Solo la conexión propietaria la lee y la escribe (sin `GRANT`): las claves foráneas de las
 * tablas de la clínica la comprueban con el dueño de la tabla, sin dársela al rol app.
 */
/**
 * Las apps que son otro sistema y pueden tener cuentas sin clínica (las de `ACCOUNT_APPS` cuyo
 * `ACCOUNT_APP_INFO.product` es nulo; `apps.test.ts` de `@odentia/auth` exige que coincidan).
 * Una cuenta de odentIA, latidIA o vistIA siempre es una clínica.
 */
export const SAAS_ACCOUNT_EXTERNAL_APPS = ["gestoria"] as const
export type SaasAccountExternalApp = (typeof SAAS_ACCOUNT_EXTERNAL_APPS)[number]

export function isSaasAccountExternalApp(value: unknown): value is SaasAccountExternalApp {
  return typeof value === "string" && (SAAS_ACCOUNT_EXTERNAL_APPS as readonly string[]).includes(value)
}

export const saasAccount = adminSchema.table(
  "saas_account",
  {
    id: text("id").primaryKey(),
    organizationId: text("organization_id"),
    app: text("app"),
    externalRef: text("external_ref"),
    /**
     * Lo que la app dice de una cuenta suya (`account.opened`, ADR 0211): su nombre, su país
     * (ISO 3166-1 alfa-2) y su dueño (el id de la persona en la cuenta única, sin clave foránea:
     * es lo que dijo la app, y la cuenta de la persona vive aparte). Nulos en una clínica, que
     * los tiene en su organización. `synced_at` es la hora del último aviso aplicado: uno más
     * viejo que llega tarde no la pisa.
     */
    name: text("name"),
    country: char("country", { length: 2 }),
    ownerUserId: text("owner_user_id"),
    syncedAt: timestamp("synced_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    foreignKey({
      name: "saas_account_organization_id_fkey",
      columns: [table.organizationId],
      foreignColumns: [organization.id],
    }).onDelete("cascade"),
    uniqueIndex("saas_account_organization_uidx").on(table.organizationId),
    uniqueIndex("saas_account_external_uidx").on(table.app, table.externalRef),
    check(
      "saas_account_kind_check",
      sql`(organization_id IS NOT NULL AND id = organization_id AND app IS NULL AND external_ref IS NULL)
        OR (organization_id IS NULL AND app IN (${sql.raw(SAAS_ACCOUNT_EXTERNAL_APPS.map((app) => `'${app}'`).join(","))})
          AND external_ref IS NOT NULL AND length(trim(external_ref)) BETWEEN 1 AND 200)`,
    ),
    check(
      "saas_account_app_data_check",
      sql`CASE WHEN organization_id IS NOT NULL THEN name IS NULL AND country IS NULL AND owner_user_id IS NULL AND synced_at IS NULL
        ELSE (name IS NULL OR length(trim(name)) BETWEEN 1 AND 200) AND (country IS NULL OR country ~ '^[A-Z]{2}$') END`,
    ),
  ],
)

/**
 * Los avisos que una app ya le dio a la administración (ADR 0211): la clave de cada uno
 * (`webhook-id`) por app. El efecto y esta fila se escriben en la misma transacción, así que un
 * aviso repetido con la misma clave se reconoce y no se cuenta dos veces. Solo se agrega; sin
 * `GRANT`: lo escribe la conexión propietaria al recibir el aviso.
 */
export const appContractMessage = adminSchema.table(
  "app_contract_message",
  {
    app: text("app").notNull(),
    id: text("id").notNull(),
    type: text("type").notNull(),
    /** La cuenta a la que se aplicó. */
    accountId: text("account_id").references(() => saasAccount.id, { onDelete: "cascade" }),
    receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: "app_contract_message_pkey", columns: [table.app, table.id] }),
    check("app_contract_message_id_check", sql`length(${table.id}) BETWEEN 1 AND 200`),
  ],
)

/** Lo que la administración le pide a una app (los `type` de `adminRequest` de `@odentia/contract`). */
export const APP_CONTRACT_REQUEST_TYPES = [
  "account.open",
  "support.enter",
  "team.remove",
  "demo.build",
  "demo.delete",
] as const
export type AppContractRequestType = (typeof APP_CONTRACT_REQUEST_TYPES)[number]
/** Pendiente hasta que la app responde; hecho o falló es lo que respondió (no cambia después). */
export const APP_CONTRACT_REQUEST_STATUSES = ["pending", "done", "failed"] as const
export type AppContractRequestStatus = (typeof APP_CONTRACT_REQUEST_STATUSES)[number]

/**
 * Lo que la administración le pide a una app que es otro sistema (ADR 0214): la bandeja de
 * salida de esos pedidos. Se escribe en la transacción de quien lo pide y lo envía la API en el
 * momento o el trabajador después, como los avisos de la cuenta: su `id` es su clave
 * (`webhook-id`) y no cambia al reintentar, así que la app reconoce un repetido. Los de una misma
 * cuenta salen en orden. Sin `GRANT`: solo la conexión propietaria.
 */
export const appContractRequest = adminSchema.table(
  "app_contract_request",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    app: text("app").notNull(),
    accountId: text("account_id")
      .notNull()
      .references(() => saasAccount.id, { onDelete: "cascade" }),
    legacyType: text("type").default(sql`NULL`).notNull(),
    type: text("request_type").$type<AppContractRequestType>().notNull(),
    /** El pedido tal cual sale (su cuerpo firmado). */
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    /** Quién del equipo lo pidió. */
    requestedBy: text("requested_by")
      .notNull()
      .references(() => user.id),
    legacyStatus: text("status").notNull().default("pendiente"),
    status: text("request_status").$type<AppContractRequestStatus>().notNull().default("pending"),
    /** Lo que dijo la app al responder (por qué falló, o qué hizo). */
    resultMessage: text("result_message"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at", { withTimezone: true }).notNull().defaultNow(),
    lastError: text("last_error"),
    doneAt: timestamp("done_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    check(
      "app_contract_request_app_check",
      sql`${table.app} IN (${sql.raw(SAAS_ACCOUNT_EXTERNAL_APPS.map((app) => `'${app}'`).join(","))})`,
    ),
    check(
      "app_contract_request_type_check",
      // Los pedidos de demo nacieron después de los nombres en español: su columna de antes lleva el mismo nombre.
      sql`${table.legacyType} IN ('cuenta.abrir','soporte.entrar','equipo.quitar','demo.build','demo.delete')`,
    ),
    check(
      "app_contract_request_request_type_check",
      sql`${table.type} IN (${sql.raw(APP_CONTRACT_REQUEST_TYPES.map((type) => `'${type}'`).join(","))})`,
    ),
    check(
      "app_contract_request_status_check",
      sql`${table.legacyStatus} IN ('pendiente','hecho','fallo') AND (${table.legacyStatus} = 'pendiente') = (${table.doneAt} IS NULL)`,
    ),
    check(
      "app_contract_request_request_status_check",
      sql`${table.status} IN (${sql.raw(APP_CONTRACT_REQUEST_STATUSES.map((status) => `'${status}'`).join(","))}) AND (${table.status} = 'pending') = (${table.doneAt} IS NULL)`,
    ),
    index("app_contract_request_pending_idx")
      .on(table.app, table.nextAttemptAt)
      .where(sql`status = 'pendiente'`),
    index("app_contract_request_due_idx").on(table.app, table.nextAttemptAt).where(sql`request_status = 'pending'`),
    index("app_contract_request_account_idx").on(table.accountId, table.createdAt),
  ],
)

const externalAppCheck = (column: AnyPgColumn) =>
  sql`${column} IN (${sql.raw(SAAS_ACCOUNT_EXTERNAL_APPS.map((app) => `'${app}'`).join(","))})`

/** Cómo se decidió una pregunta de una app a la Ayuda y qué decidió (los de `helpAskAnswer` del acuerdo). */
export const APP_HELP_ASK_VIA = ["jev", "respaldo"] as const
export const APP_HELP_ASK_VERDICTS = ["seguro", "duda", "ninguna", "datos", "redactada"] as const

/**
 * Una pregunta de una app que es otro sistema a la Ayuda (`CONTRACT_PATHS.help`): como
 * `help_ask` de las clínicas, sin el texto de la pregunta ni la guía, solo la app, cómo se decidió
 * y qué, y lo que dijo la persona de la respuesta («¿Te sirvió?», «Ninguna es lo que busco»). Se
 * reserva antes de decidir (el tope diario de cada app) y se completa al responder; si algo falla
 * en medio, queda contada y sin respuesta. Sin `GRANT`: la escribe la conexión propietaria al
 * responder el acuerdo.
 */
export const appHelpAsk = adminSchema.table(
  "app_help_ask",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    app: text("app").notNull(),
    via: text("via"),
    verdict: text("verdict"),
    /** «¿Te sirvió?» en el panel de la app: un sí o un no sobre la respuesta, sin texto. */
    helpful: boolean("helpful"),
    /** En la duda, la persona tocó «Ninguna es lo que busco». */
    noneFits: boolean("none_fits").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("app_help_ask_app_date_idx").on(table.app, table.createdAt),
    check("app_help_ask_app_check", externalAppCheck(table.app)),
    check(
      "app_help_ask_via_check",
      sql`${table.via} IS NULL OR ${table.via} IN (${sql.raw(APP_HELP_ASK_VIA.map((via) => `'${via}'`).join(","))})`,
    ),
    check(
      "app_help_ask_verdict_check",
      sql`${table.verdict} IS NULL OR ${table.verdict} IN (${sql.raw(APP_HELP_ASK_VERDICTS.map((verdict) => `'${verdict}'`).join(","))})`,
    ),
  ],
)

/** Para qué usó odentIA un modelo en nombre de una app (hoy, solo la Ayuda). */
export const APP_AI_USAGE_ORIGINS = ["ayuda"] as const
export type AppAiUsageOrigin = (typeof APP_AI_USAGE_ORIGINS)[number]

/**
 * Lo que odentIA paga a los proveedores de modelos por lo que le pide una app que es otro sistema
 * (ADR 0031): como `ai_usage` de una clínica, pero por app y sin cuenta, porque la pregunta no dice
 * de qué tienda es. Una fila por proveedor y modelo de cada operación; solo se agrega. Los tokens
 * son nulos si el proveedor no los entregó, y el costo, en millonésimas de USD, si además no hay
 * precio conocido: nunca se estima. Sin `GRANT`.
 */
export const appAiUsage = adminSchema.table(
  "app_ai_usage",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    app: text("app").notNull(),
    origin: text("origin").$type<AppAiUsageOrigin>().notNull(),
    provider: text("provider").notNull(),
    model: text("model").notNull(),
    calls: integer("calls").notNull().default(1),
    inputTokens: integer("input_tokens"),
    cachedInputTokens: integer("cached_input_tokens"),
    cacheWriteTokens: integer("cache_write_tokens"),
    outputTokens: integer("output_tokens"),
    audioSeconds: integer("audio_seconds"),
    costMicros: bigint("cost_micros", { mode: "number" }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    index("app_ai_usage_app_date_idx").on(table.app, table.createdAt),
    check("app_ai_usage_app_check", externalAppCheck(table.app)),
    check(
      "app_ai_usage_origin_check",
      sql`${table.origin} IN (${sql.raw(APP_AI_USAGE_ORIGINS.map((origin) => `'${origin}'`).join(","))})`,
    ),
    check("app_ai_usage_calls_check", sql`${table.calls} >= 1`),
    check("app_ai_usage_cost_check", sql`${table.costMicros} IS NULL OR ${table.costMicros} >= 0`),
  ],
)

/** La columna `organization_id` de una tabla del cobro o del soporte: la cuenta que paga o pregunta. */
export function accountFk(name: string) {
  return text(name)
    .notNull()
    .references(() => saasAccount.id)
}
