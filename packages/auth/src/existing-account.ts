import type { BetterAuthPlugin } from "better-auth"
import {
  APIError,
  createAuthEndpoint,
  createAuthMiddleware,
  sendVerificationEmailFn,
} from "better-auth/api"
import { z } from "zod"

/** El texto que ve quien intenta crear otra cuenta con un correo que ya tiene una. */
export const EXISTING_ACCOUNT_MESSAGE =
  "Ya tienes una cuenta con este correo. Entra con ella o recupera tu contraseña."

/** Cómo está un correo al crear una cuenta: libre, con cuenta o con cuenta sin verificar. */
export type EmailStatus = "free" | "taken" | "unverified"

/**
 * Crear una cuenta con un correo que ya tiene una (lo decidió el dueño el 29 nov 2026).
 *
 * Better Auth, con la verificación de correo obligatoria, responde a ese caso igual que a una
 * cuenta nueva y no envía nada: la pantalla decía «revisa tu correo» y nunca llegaba ninguno.
 * Ahora:
 * - Si la cuenta ya está verificada, lo dice en la pantalla para que entre con ella.
 * - Si la creó antes y nunca la verificó, le vuelve a enviar el enlace de verificación, y la
 *   pantalla de «te enviamos un correo» dice la verdad.
 *
 * - Al salir del campo del correo, la pantalla pregunta cómo está (`/email-status`) y lo dice ahí
 *   mismo, antes de llenar lo demás. Con tope de intentos, para que no sirva para probar correos
 *   en masa.
 *
 * Desviación consciente de la respuesta genérica (que evita revelar qué correos tienen cuenta):
 * el dueño prefiere que la persona sepa qué pasa. El límite de intentos de la cuenta sigue
 * frenando a quien quiera probar correos en masa.
 */
export const existingAccountOnSignUp = () =>
  ({
    id: "existing-account-on-sign-up",
    hooks: {
      before: [
        {
          matcher: (ctx) => ctx.path === "/sign-up/email",
          handler: createAuthMiddleware(async (ctx) => {
            const email = (ctx.body as { email?: unknown } | undefined)?.email
            if (typeof email !== "string" || !email.trim()) return
            const found = await ctx.context.internalAdapter.findUserByEmail(
              email.trim().toLowerCase(),
            )
            if (!found?.user) return
            if (found.user.emailVerified) {
              throw APIError.from("UNPROCESSABLE_ENTITY", {
                code: "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL",
                message: EXISTING_ACCOUNT_MESSAGE,
              })
            }
            // Sin verificar: el mismo correo de verificación de siempre, con la marca de su entrada.
            await sendVerificationEmailFn(ctx, found.user)
          }),
        },
      ],
    },
    endpoints: {
      emailStatus: createAuthEndpoint(
        "/email-status",
        { method: "POST", body: z.object({ email: z.string().trim().email().max(254) }) },
        async (ctx) => {
          const found = await ctx.context.internalAdapter.findUserByEmail(
            ctx.body.email.toLowerCase(),
          )
          const status: EmailStatus = !found?.user
            ? "free"
            : found.user.emailVerified
              ? "taken"
              : "unverified"
          return ctx.json({ status })
        },
      ),
    },
    rateLimit: [{ pathMatcher: (path: string) => path === "/email-status", window: 60, max: 10 }],
  }) satisfies BetterAuthPlugin
