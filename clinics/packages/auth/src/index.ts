import { BASE_PRODUCT, brandEmailColors, isClinicalProduct } from "@clinics/clinical"
import type { Db } from "@clinics/db"
import {
  changeEmailConfirmationTemplate,
  changeEmailVerificationTemplate,
  invitationTemplate,
  type Mailer,
  verifyEmailTemplate,
} from "@shared/mail"
import { betterAuth } from "better-auth"
import { APIError } from "better-auth/api"
import { drizzleAdapter } from "better-auth/adapters/drizzle"
import { jwt, organization } from "better-auth/plugins"
import { adminAc, defaultAc, memberAc, ownerAc } from "better-auth/plugins/organization/access"
import { twoFactor } from "better-auth/plugins"
import { sql } from "drizzle-orm"
import { accessLink } from "./access-link.js"
import { existingAccountOnSignUp } from "./existing-account.js"
import { ACCOUNT_APP_INFO, type AccountApp, BASE_ACCOUNT_APP } from "./apps.js"
import {
  courierEmailLink,
  courierEmailPage,
  courierVerifyTemplate,
  fromCourierApp,
} from "./courier-mail.js"
import { forgetAdminDeviceOnSignOut } from "./admin-device.js"
import { type PaseSister, pase } from "./pase.js"
import { keepPushOnPasswordChange } from "./push-session.js"
import { passwordBreachCheck } from "./password-breach.js"
import { AGREEMENT_VERSION } from "./legal.js"
import { legalAcceptance } from "./terms.js"
import { keepTwoFactorWhileRequired } from "./team-two-factor.js"
import { PRODUCT_ROLES } from "./permissions.js"

export interface CreateAuthOptions {
  db: Db
  mailer: Mailer
  secret: string
  baseURL: string
  webURL: string
  cookieDomain: string
  trustedOrigins: string[]
  /** Client ID de Google OAuth; vacío si no hay OAuth configurado. */
  googleClientId: string
  /** Client secret de Google OAuth; vacío si no hay OAuth configurado. */
  googleClientSecret: string
  /** Conexión owner: denial de sesiones con bloqueo global activo. */
  ownerDb: Db
  /** Rechazar contraseñas filtradas (Have I Been Pwned); se apaga en pruebas sin red. */
  passwordBreachCheck?: boolean
  /** Cabecera con la IP de quien pide; vacía, ninguna (ver `clientIpAddress`). */
  clientIpHeader?: string
  /**
   * La app en cuyo dominio va la sesión (decisión 9 del issue 229, ADR 0201): una
   * instancia por dominio, con la misma base y el mismo secreto. Da el nombre de la app
   * (segundo factor), la marca de sus correos y la app que recuerda quien se registra en
   * ella.
   */
  app?: AccountApp
  /**
   * El token firmado (ADR 0201): `/api/auth/token` da a quien entró un JWT de 15 minutos
   * y `/api/auth/jwks` publica la llave para verificarlo, así otra app reconoce a la
   * persona sin leer esta base. Apagado, esas rutas no existen y la sesión no firma nada.
   */
  signedTokens?: boolean
  /**
   * Las instancias de la cuenta de cada dominio (ADR 0215), esta también: el pase lleva la
   * sesión de una a otra al abrir un lugar de otro dominio. Sin ellas, el pase no sale de aquí.
   */
  sisters?: readonly PaseSister[]
  /**
   * Lo que el token firmado suma de la sesión que lo pide (ADR 0219): gestorIA sabe así si esa
   * sesión pasó el código del personal. Lo decide quien crea la cuenta, que conoce la petición;
   * no puede pisar los datos de la persona.
   */
  tokenClaims?: (who: { userId: string; sessionId: string }) => Promise<Record<string, unknown>>
}

/**
 * Lo que lleva el token firmado de otra app (ADR 0201): lo justo para su copia de la cuenta, más
 * lo que sume `tokenClaims` de la sesión (ADR 0219). Lo de la persona va al final: lo sumado
 * nunca lo pisa.
 */
export async function signedTokenPayload(
  who: { id: string; email: string; emailVerified: boolean; name: string; image?: string | null },
  current: { id: string },
  tokenClaims?: CreateAuthOptions["tokenClaims"],
): Promise<Record<string, unknown>> {
  return {
    ...(tokenClaims ? await tokenClaims({ userId: who.id, sessionId: current.id }) : {}),
    email: who.email,
    emailVerified: who.emailVerified,
    name: who.name,
    image: who.image ?? null,
  }
}

/**
 * De dónde toma Better Auth la IP de quien pide: con ella separa el límite de
 * intentos por persona (p. ej. 3 inicios de sesión cada 10 s) y anota la IP de
 * cada sesión.
 *
 * Una sola cabecera, la que el proxy de delante reescribe siempre con la
 * dirección que vio conectar. Cualquier otra la puede escribir el cliente y
 * estrenar un límite en cada intento. Por eso no varias (la que el proxy no
 * reescriba quedaría en manos del cliente) ni la lista por defecto de Better
 * Auth (`x-forwarded-for`, que los proxies alargan con lo que trajo el cliente).
 *
 * Sin cabecera, o si la petición no la trae o trae varias direcciones, Better
 * Auth no conoce la IP y aplica un único límite por ruta para todos: más
 * estricto, nunca sin límite.
 */
export function clientIpAddress(header: string | undefined): { ipAddressHeaders: string[] } {
  return { ipAddressHeaders: header ? [header.toLowerCase()] : [] }
}

/** «Entrar» de la app de esta entrada: ahí vuelven los errores del acceso con Google. */
export function authErrorURL(webURL: string): string {
  return `${webURL.replace(/\/$/, "")}/login`
}

function isChangeEmailToken(token: string): boolean {
  try {
    const payload = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString()) as {
      requestType?: string
    }
    return payload.requestType === "change-email-verification"
  } catch {
    return false
  }
}

/**
 * Un correo de confirmación pedido por la app del repartidor: solo al registrarse o al pedirlo
 * otra vez. El que sale por cambiar el correo (o por cualquier otra ruta) queda como siempre.
 */
function askedByCourierApp(request: Request | undefined): boolean {
  if (!request || !fromCourierApp(request.headers)) return false
  const path = new URL(request.url).pathname
  return path.endsWith("/sign-up/email") || path.endsWith("/send-verification-email")
}

export function createAuth({
  db,
  mailer,
  secret,
  baseURL,
  webURL,
  cookieDomain,
  trustedOrigins,
  googleClientId,
  googleClientSecret,
  ownerDb,
  passwordBreachCheck: breachCheck = true,
  clientIpHeader,
  app = BASE_ACCOUNT_APP,
  signedTokens = false,
  sisters = [],
  tokenClaims,
}: CreateAuthOptions) {
  const { name: appName, mailBrand: brand } = ACCOUNT_APP_INFO[app]
  // Solo la cuenta de gestorIA tiene app del repartidor (ADR 0252).
  const courierPage = courierEmailPage(app, cookieDomain)
  return betterAuth({
    appName,
    secret,
    baseURL,
    // Sin token firmado, sus rutas no existen (Better Auth responde 404).
    ...(signedTokens ? {} : { disabledPaths: ["/token", "/jwks"] }),
    database: drizzleAdapter(db, { provider: "pg" }),
    socialProviders: {
      ...(googleClientId && googleClientSecret
        ? { google: { clientId: googleClientId, clientSecret: googleClientSecret } }
        : {}),
    },
    // Sin `sendResetPassword`: la contraseña olvidada se recupera con el enlace
    // de acceso (`access-link.ts`), que deja a la persona adentro.
    emailAndPassword: {
      enabled: true,
      requireEmailVerification: true,
      revokeSessionsOnPasswordReset: true,
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      sendVerificationEmail: async ({ user, url, token }, request) => {
        const template = isChangeEmailToken(token)
          ? changeEmailVerificationTemplate({ url, brand })
          : courierPage && askedByCourierApp(request)
            ? courierVerifyTemplate({
                firstName: (user as { firstName?: string }).firstName || user.name.split(" ")[0],
                url: courierEmailLink(courierPage, "verify", token),
                brand,
              })
            : verifyEmailTemplate({ url, brand })
        await mailer.send({ to: user.email, ...template })
      },
    },
    user: {
      additionalFields: {
        firstName: { type: "string", required: false, defaultValue: "" },
        lastName: { type: "string", required: false, defaultValue: "" },
        // Lo pone el registro con correo (`legalAcceptance`); la fecha la escribe el servidor.
        termsVersion: { type: "string", required: false },
        termsAcceptedAt: { type: "date", required: false, input: false },
        // Contrato de encargo: solo quien abre una clínica; la clínica lo copia al crearse.
        processingAgreementVersion: { type: "string", required: false },
        processingAgreementAcceptedAt: { type: "date", required: false, input: false },
        // La app de la entrada donde se registró: la pone el servidor (`user.create.before`).
        signupApp: { type: "string", required: false, input: false },
      },
      changeEmail: {
        enabled: true,
        sendChangeEmailConfirmation: async ({ user, newEmail, url }) => {
          const template = changeEmailConfirmationTemplate({ newEmail, url, brand })
          await mailer.send({ to: user.email, ...template })
        },
      },
    },
    advanced: {
      crossSubDomainCookies: { enabled: true, domain: cookieDomain },
      ipAddress: clientIpAddress(clientIpHeader),
    },
    trustedOrigins,
    // Un acceso con Google que falla antes de saber a dónde volver (la petición venció o se
    // perdió) iría a la página de error de Better Auth, que en producción manda a la raíz de la
    // API: la persona veía el JSON de «Recurso no encontrado». Vuelve a «Entrar» de su app,
    // que dice el motivo con `?error=<código>`.
    onAPIError: { errorURL: authErrorURL(webURL) },
    // Denial de sesiones para cuentas con bloqueo global (tabla user_global_block).
    // Sin fallback fail-open: la frontera siempre rechaza closed/blocked.
    databaseHooks: {
      user: {
        create: {
          before: async (data) => {
            const now = new Date()
            return {
              data: {
                ...data,
                signupApp: app,
                ...(typeof data.termsVersion === "string" && data.termsVersion ? { termsAcceptedAt: now } : {}),
                ...(typeof data.processingAgreementVersion === "string" && data.processingAgreementVersion
                  ? { processingAgreementAcceptedAt: now }
                  : {}),
              },
            }
          },
        },
      },
      session: {
        create: {
          before: async (created) => {
            // Despliegue exige migraciones antes del API: sin tolerancias.
            // Un error de infra propaga (no suprime el denial).
            const rows = await ownerDb.execute(
              sql`select 1 from "user_global_block" where "user_id" = ${created.userId} and "active" and ("expires_at" is null or "expires_at" > now()) limit 1`,
            )
            if (Array.isArray(rows) && rows.length > 0) {
              throw APIError.from("FORBIDDEN", { code: "ACCOUNT_BLOCKED", message: "Cuenta bloqueada" })
            }
            return { data: created }
          },
        },
      },
    },
    plugins: [
      // Segundo factor TOTP (estándar Better Auth: sin cripto propia; secreto +
      // códigos de respaldo cifrados en `two_factor`). Lo activa cada persona en
      // Mi perfil y la clínica puede pedirlo a su equipo (ADR 0107); el personal
      // lo enrola en /api/admin/access. Solo TOTP; sin OTP por correo/SMS (sin
      // otpOptions el método `otp` queda inútil). allowPasswordless: las cuentas
      // solo-OAuth (Google) enrolan con sesión fresca verificada en
      // /api/admin/access (regla propia); con credencial siempre exige contraseña.
      twoFactor({ allowPasswordless: true }),
      // Token firmado para otra app (ADR 0201): `sub` es la cuenta y `aud` la app de esta
      // entrada; lleva lo justo para la copia de la cuenta de esa app. Apagado, inerte.
      jwt({
        // El token sale solo de `/api/auth/token`: firmarlo en cada `get-session` costaría las
        // consultas de `tokenClaims` sin que nadie lo lea (gestorIA pide `/token`).
        disableSettingJwtHeader: true,
        jwt: {
          issuer: baseURL,
          audience: app,
          expirationTime: "15m",
          definePayload: ({ user: who, session: current }) => signedTokenPayload(who, current, tokenClaims),
        },
      }),
      keepTwoFactorWhileRequired(ownerDb),
      accessLink({ mailer, webURL, brand, courierPage }),
      pase({
        domain: cookieDomain,
        sisters,
        // Los avisos del equipo van con la sesión (ADR 0215): si la misma persona llega con otra, la siguen.
        onSessionReplaced: async (from, to) => {
          await ownerDb.execute(sql`update push_subscription set session_id = ${to} where session_id = ${from}`)
        },
      }),
      keepPushOnPasswordChange(ownerDb),
      passwordBreachCheck({ enabled: breachCheck }),
      legalAcceptance(),
      // Después de los documentos: con un correo que ya tiene cuenta, lo dice o reenvía el enlace.
      existingAccountOnSignUp(),
      forgetAdminDeviceOnSignOut(ownerDb),
      organization({
        // `permissions.ts` decida por dominio. Sin gestión de miembros ni
        // invitaciones (igual que `member`): solo owner/admin administran,
        // BetterAuth impide la escalada propia y el último owner persiste.
        roles: {
          owner: ownerAc,
          admin: adminAc,
          member: memberAc,
          reception: defaultAc.newRole({
            organization: [],
            member: [],
            invitation: [],
            team: [],
            ac: ["read"],
          }),
          clinician: defaultAc.newRole({
            organization: [],
            member: [],
            invitation: [],
            team: [],
            ac: ["read"],
          }),
          cashier: defaultAc.newRole({
            organization: [],
            member: [],
            invitation: [],
            team: [],
            ac: ["read"],
          }),
          // Ventas y Taller (vistIA, ADR 0171): como los demás roles operativos.
          sales: defaultAc.newRole({
            organization: [],
            member: [],
            invitation: [],
            team: [],
            ac: ["read"],
          }),
          workshop: defaultAc.newRole({
            organization: [],
            member: [],
            invitation: [],
            team: [],
            ac: ["read"],
          }),
        },
        organizationHooks: {
          beforeUpdateOrganization: lockClinicIdentityFields,
          // Ventas y Taller son de vistIA (ADR 0171): en otro producto no se invitan ni se asignan.
          beforeCreateInvitation: async ({ invitation }) => {
            await requireProductRole(ownerDb, invitation.organizationId, invitation.role)
          },
          beforeUpdateMemberRole: async ({ member, newRole }) => {
            await requireProductRole(ownerDb, member.organizationId, newRole)
          },
          // La clínica nace con el contrato de encargo que aceptó quien la abre; si no lo
          // aceptó (entró invitado a otra), se le pide en la clínica al entrar.
          afterCreateOrganization: async ({ organization: org, user }) => {
            if ((user as { processingAgreementVersion?: string | null }).processingAgreementVersion !== AGREEMENT_VERSION) return
            await ownerDb.execute(sql`
              insert into processing_agreement_acceptance (organization_id, version, accepted_by, accepted_at)
              values (${org.id}, ${AGREEMENT_VERSION}, ${user.id}, coalesce(
                (select processing_agreement_accepted_at from "user" where id = ${user.id}), now()))
              on conflict (organization_id, version) do nothing`)
          },
        },
        sendInvitationEmail: async ({ email, inviter, organization: org, invitation }) => {
          const template = invitationTemplate({
            organizationName: org.name,
            inviterName: inviter.user.name,
            url: `${webURL}/accept-invitation/${invitation.id}`,
            brand,
            accent: await clinicMailAccent(ownerDb, org.id),
          })
          await mailer.send({ to: email, ...template })
        },
      }),
    ],
  })
}

/**
 * El color que eligió la clínica para el botón de sus correos al equipo (ADR 0162); sin
 * color, el de la marca. Los correos de la cuenta (verificar, entrar, contraseña) no lo
 * llevan: la persona puede estar en varias clínicas y el remitente es la plataforma.
 */
async function clinicMailAccent(db: Db, orgId: string) {
  const [row] = await db.execute<{ brand_color: string | null }>(
    sql`select brand_color from org_profile where organization_id = ${orgId} limit 1`,
  )
  // La base solo guarda #rrggbb (`org_profile_brand_color_check`).
  return row?.brand_color ? brandEmailColors(row.brand_color) : undefined
}

/**
 * `/api/auth/organization/update` no cambia el logo ni el nombre de la
 * clínica: el logo se sube en «Datos de la clínica» (`/org-profile/logo`, que
 * solo borra dentro de su carpeta) y el nombre visible sale del nombre
 * comercial (ADR 0043). Una dirección de logo guardada a mano podría apuntar
 * al de otra clínica y borrarlo al cambiarlo.
 */
/** Un rol (o varios, separados por coma) que no es del producto de la clínica no se invita ni se asigna. */
export async function requireProductRole(ownerDb: Db, organizationId: string, role: string): Promise<void> {
  const [row] = (await ownerDb.execute(
    sql`select product from org_profile where organization_id = ${organizationId}`,
  )) as unknown as Array<{ product: string }>
  const product = isClinicalProduct(row?.product) ? row.product : BASE_PRODUCT
  const allowed: readonly string[] = PRODUCT_ROLES[product]
  if (role.split(",").some((one) => !allowed.includes(one.trim())))
    throw new APIError("BAD_REQUEST", { message: "Ese rol no está en este producto" })
}

export async function lockClinicIdentityFields({ organization: changes }: { organization: Record<string, unknown> }): Promise<void> {
  if ("logo" in changes || "name" in changes) {
    throw APIError.from("FORBIDDEN", {
      code: "ORGANIZATION_FIELD_LOCKED",
      message: "El logo y el nombre se cambian en «Datos de la clínica»",
    })
  }
}

export type Auth = ReturnType<typeof createAuth>
export type Session = Auth["$Infer"]["Session"]
export { ACCESS_LINK_TTL_SECONDS } from "./access-link.js"
export { PASE_TTL_SECONDS, type PaseSister } from "./pase.js"
export { emailVerificationUrl, REMINDER_VERIFICATION_TTL_SECONDS } from "./email-verification.js"
export { AGREEMENT_VERSION, LEGAL, LEGAL_VERSION } from "./legal.js"
export { termsState } from "./terms.js"
export { COURIER_APP_HEADER } from "./courier-mail.js"
export * from "./permissions.js"
export * from "./apps.js"
export * from "./account-events.js"
export { ADMIN_DEVICE_COOKIE } from "./admin-device.js"
export { SESSION_TWO_FACTOR_PREFIX } from "./team-two-factor.js"
