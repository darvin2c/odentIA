import { z } from "zod"
import { isSigningSecret } from "./signature.js"

/**
 * Lo que necesita el servidor de gestorIA. Sus nombres llevan `GESTORIA_` para que nunca tome
 * por error la base o la configuración de las clínicas (comparten el `.env` de desarrollo).
 */
/** Un secreto de Standard Webhooks (`whsec_` y al menos 24 bytes en base64), o vacío: apagado. */
const signingSecret = z
  .string()
  .trim()
  .default("")
  .refine(
    (value) => value === "" || isSigningSecret(value),
    "Es whsec_ y al menos 24 bytes en base64",
  )

const schema = z.object({
  /** El dueño de la base `gestoria`: migraciones, la copia de las cuentas y los avisos. */
  GESTORIA_DATABASE_URL: z.string().min(1),
  /** El rol de la aplicación (`gestoria_app`), sujeto a las reglas de cada tienda. */
  GESTORIA_APP_DATABASE_URL: z.string().min(1),
  /** La entrada a la cuenta en el dominio de gestorIA (`https://account.gestoria24.com`): emite el token. */
  GESTORIA_ACCOUNT_URL: z.string().url(),
  /** El secreto de los avisos, el mismo que tiene la cuenta. Vacío: sin avisos ni revisión diaria. */
  GESTORIA_ACCOUNT_EVENTS_SECRET: signingSecret,
  /**
   * El secreto del acuerdo con la administración (B7, ADR 0211), el mismo `GESTORIA_CONTRACT_SECRET`
   * que tiene la API de las clínicas. Vacío: no le avisa ni le pregunta nada (los avisos esperan).
   */
  GESTORIA_CONTRACT_SECRET: signingSecret,
  /** La app (`https://app.gestoria24.com`): el único origen que llama y la base de los enlaces. */
  GESTORIA_WEB_URL: z.string().url(),
  GESTORIA_PORT: z.coerce.number().int().positive().default(3201),
  /** La dirección pública de este servidor (`https://api.gestoria24.com`; `servidor.gestoria24.com` sigue de alias): adonde avisan Meta y los cobros. */
  GESTORIA_API_URL: z.string().url().optional(),
  /**
   * La clave que comparte con la web de las tiendas (`apps/storefront`, la misma
   * `GESTORIA_STOREFRONT_KEY` del Worker): así el tope por IP es el de la clienta. Vacía: el tope
   * cuenta la IP de Cloudflare, una sola para todas las tiendas.
   */
  GESTORIA_STOREFRONT_KEY: z
    .string()
    .trim()
    .default("")
    .refine((value) => value === "" || value.length >= 32, "Al menos 32 caracteres al azar"),
  /**
   * La llave de las credenciales que pone cada tienda (el link de pago), 32 bytes en base64.
   * Vacía: el link de pago no está disponible; lo demás funciona.
   */
  GESTORIA_EMITAY_TEST_KEY: z.string().optional(),
  GESTORIA_EMITAY_LIVE_KEY: z.string().optional(),
  GESTORIA_SECRETS_KEY: z
    .string()
    .trim()
    .default("")
    .refine(
      (value) => value === "" || Buffer.from(value, "base64").length === 32,
      "Son 32 bytes en base64 (openssl rand -base64 32)",
    ),
  /**
   * La aplicación de gestorIA en Mercado Pago (Cobros, tablero 6): la tienda conecta su cuenta
   * entrando a ella (OAuth). Vacías: «Conectar con Mercado Pago» no se ofrece y la tienda conecta con sus claves; lo demás funciona.
   */
  GESTORIA_MERCADOPAGO_CLIENT_ID: z.string().trim().default(""),
  GESTORIA_MERCADOPAGO_CLIENT_SECRET: z.string().trim().default(""),
  /**
   * El modelo de Sofi (B5): por omisión el de las clínicas (`gpt-6-luna`); «fake» responde por
   * reglas sin red (solo en desarrollo). Sin la clave de OpenAI, Sofi no responde.
   */
  GESTORIA_LLM_MODEL: z.string().trim().default(""),
  GESTORIA_OPENAI_API_KEY: z.string().trim().default(""),
  /** Solo si no es la API pública de OpenAI. */
  GESTORIA_OPENAI_BASE_URL: z.string().trim().default(""),
  /**
   * Jev (TypeSafe AI) para «¿Tienen esto?»: clave propia de gestorIA, la misma versión fija que las
   * clínicas (`jev-1.13.0`) y su dirección solo si no es la pública. Sin clave, las fotos de la
   * clienta no se reconocen.
   */
  GESTORIA_JEV_API_KEY: z.string().trim().default(""),
  GESTORIA_JEV_BASE_URL: z.string().trim().default(""),
  GESTORIA_JEV_MODEL: z.string().trim().default("jev-1.13.0"),
  /**
   * Los avisos al celular (push web, RFC 8292): el par de claves VAPID de gestorIA, propio (no el
   * de las clínicas), y a quién escribir si un servicio de push tiene un problema (`mailto:` o
   * `https:`). Vacías: los avisos al celular no se ofrecen y no se envía nada.
   */
  /**
   * La aplicación de gestorIA en Meta (B2): su id, su clave secreta (firma los avisos de WhatsApp),
   * lo que Meta repite al suscribir la dirección de los avisos (`/webhooks/whatsapp`) y la versión
   * del Graph. Vacías: el WhatsApp de las tiendas no se ofrece; lo demás funciona.
   */
  GESTORIA_META_APP_ID: z.string().trim().default(""),
  GESTORIA_META_APP_SECRET: z.string().trim().default(""),
  GESTORIA_META_VERIFY_TOKEN: z.string().trim().default(""),
  /**
   * La configuración de «Conectar con Facebook» (registro insertado de WhatsApp) de la aplicación
   * de gestorIA en Meta: «Facebook Login for Business › Configuraciones». Vacía: no se ofrece el
   * botón y solo se conecta pegando los datos (la tienda demo).
   */
  GESTORIA_META_CONFIG_ID: z
    .string()
    .trim()
    .default("")
    .refine((value) => value === "" || /^\d{5,30}$/.test(value), "Son solo números"),
  /**
   * «Conectar con Instagram» (Instagram Login, sin página): la app de Instagram del caso de uso de
   * Instagram de la aplicación de gestorIA en Meta, con su propio id y su clave secreta (firma los
   * avisos de esas cuentas). La vuelta es `<GESTORIA_API_URL>/oauth/instagram/callback`. Vacías:
   * el botón no se ofrece y Instagram se conecta por Messenger o con la app propia.
   */
  GESTORIA_INSTAGRAM_APP_ID: z.string().trim().default(""),
  GESTORIA_INSTAGRAM_APP_SECRET: z.string().trim().default(""),
  /**
   * «Conectar con Facebook» de Messenger: la configuración de Facebook Login for Business de
   * páginas (y la que además pide publicar, opcional). La vuelta es
   * `<GESTORIA_API_URL>/oauth/facebook-pages/callback`. Vacía: el botón no se ofrece.
   */
  GESTORIA_META_PAGES_CONFIG_ID: z
    .string()
    .trim()
    .default("")
    .refine((value) => value === "" || /^\d{5,30}$/.test(value), "Son solo números"),
  /**
   * «Conectar con Instagram» con el inicio de sesión unificado: la configuración de Facebook Login
   * for Business con la cuenta de Instagram como activo. La vuelta es
   * `<GESTORIA_API_URL>/oauth/instagram/callback`. Si está, se usa en lugar de la app de Instagram.
   */
  GESTORIA_META_INSTAGRAM_CONFIG_ID: z
    .string()
    .trim()
    .default("")
    .refine((value) => value === "" || /^\d{5,30}$/.test(value), "Son solo números"),
  GESTORIA_META_PUBLISH_CONFIG_ID: z
    .string()
    .trim()
    .default("")
    .refine((value) => value === "" || /^\d{5,30}$/.test(value), "Son solo números"),
  /**
   * Los botones de Meta que Meta todavía no aprueba para gestorIA (`whatsapp,messenger,instagram`):
   * la tienda los ve con «Muy pronto», sin poder usarlos, y mientras tanto conecta con su propia
   * app de Meta. Al aprobarse un permiso se quita su chat de la lista, sin desplegar. No toca lo
   * demás: el paso «Conecta tu WhatsApp» y la Bandeja siguen igual. Vacía: ninguno.
   */
  GESTORIA_META_IN_REVIEW: z
    .string()
    .trim()
    .default("")
    .transform((value) =>
      value
        .split(",")
        .map((item) => item.trim())
        .filter(Boolean),
    )
    .pipe(z.array(z.enum(["whatsapp", "instagram", "messenger"]))),
  GESTORIA_META_GRAPH_VERSION: z
    .string()
    .trim()
    .default("v25.0")
    .refine((value) => /^v\d+\.\d+$/.test(value), "Es la versión con su «v»: v25.0"),
  GESTORIA_FCM_SERVICE_ACCOUNT: z.string().trim().default(""),
  GESTORIA_VAPID_PUBLIC_KEY: z.string().trim().default(""),
  GESTORIA_VAPID_PRIVATE_KEY: z.string().trim().default(""),
  GESTORIA_VAPID_SUBJECT: z
    .string()
    .trim()
    .default("")
    .refine(
      (value) => value === "" || /^(mailto:|https:\/\/)/.test(value),
      "Es mailto: o https://",
    ),
  /**
   * Dónde se guardan los archivos (ADR 0236 y 0246): dos buckets privados de gestorIA con la API
   * de S3 (RustFS en local, R2 en producción), nunca los de las clínicas, con un mismo token. El de
   * la tienda (`gestoria`: logo, portada, QR, fotos y videos del producto) y el de las clientas
   * (`gestoria-attachments`: sus fotos en los mensajes y las capturas de sus pagos). Vacías: no se
   * sube nada (lo dice la pantalla) y lo de antes sigue en la base.
   */
  GESTORIA_S3_ENDPOINT: z.string().trim().default(""),
  GESTORIA_S3_REGION: z.string().trim().default("auto"),
  GESTORIA_S3_ACCESS_KEY: z.string().trim().default(""),
  GESTORIA_S3_SECRET_KEY: z.string().trim().default(""),
  GESTORIA_S3_BUCKET: z.string().trim().default("gestoria"),
  GESTORIA_S3_ATTACHMENTS_BUCKET: z.string().trim().default("gestoria-attachments"),
  /**
   * La IA de fotos: su modelo (por omisión el de Sofi, `gpt-6-luna`, con la misma clave; «fake»
   * propone sin red, solo en desarrollo) y cuántas fotos mira por día y tienda.
   */
  GESTORIA_FOTOS_MODEL: z.string().trim().default(""),
  GESTORIA_FOTOS_TOPE_DIA: z.coerce.number().int().min(0).max(100_000).default(200),
})

export type Env = z.infer<typeof schema>

export function readEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const parsed = schema.safeParse(source)
  if (!parsed.success) {
    const problems = parsed.error.issues
      .map((issue) => `${issue.path.join(".")}: ${issue.message}`)
      .join("; ")
    throw new Error(`gestoria-api: falta configuración (${problems})`)
  }
  return parsed.data
}
