import type { ClinicalProduct } from "@clinics/clinical"
import type { Db } from "@clinics/db"
import {
  closeMyAccount,
  deliverAccountEvents,
  forgetTrustedBrowsers,
  getMyTwoFactor,
  leaveOrganization,
  listMyAppPlaces,
  listMyInvitations,
  listMyOrganizations,
} from "@clinics/services"
import type { Context } from "hono"
import { Hono } from "hono"
import { z } from "zod"
import type { AppDeps } from "../app.js"
import { errorBody } from "../lib/error.js"
import { runService, validationError } from "./helpers.js"

export interface AccountDeps extends Pick<AppDeps, "auth" | "ownerDb" | "accountEventSenders"> {
  /**
   * Solo lo de la persona (dos pasos y cerrar la cuenta), sin sus clínicas ni sus invitaciones:
   * el dominio de una app que es otro sistema (gestorIA, ADR 0218).
   */
  personOnly?: boolean
  /**
   * En el dominio de otra app: la dirección de una clínica de la persona, que se abre en el
   * dominio de su producto con la misma sesión (el pase, ADR 0215). Con ella existe
   * `GET /clinics`: la cuenta es una sola para todo el grupo (ADR 0255).
   */
  clinicHref?: (slug: string, product: ClinicalProduct) => string
}

/** La app de cada producto clínico, como la nombra el selector de lugares. */
const CLINIC_APP: Record<ClinicalProduct, "odentia" | "latidia" | "vistia"> = {
  dental: "odentia",
  medical: "latidia",
  optical: "vistia",
}

/**
 * Tras cerrar, bloquear o reabrir una cuenta, el aviso a las apps que son otro sistema sale en el momento
 * (ADR 0201), sin esperar la respuesta: si falla, lo reintenta el trabajador.
 */
export function sendAccountEventsNow(deps: Pick<AppDeps, "ownerDb" | "accountEventSenders">): void {
  if (!deps.accountEventSenders?.length) return
  void deliverAccountEvents(deps.ownerDb, deps.accountEventSenders).catch((error: unknown) =>
    console.error("api: aviso de la cuenta a las apps", error),
  )
}

const closeInput = z.object({
  confirm: z.literal(true, { message: "Confirma el cierre de tu cuenta" }),
})

interface AccountSession {
  userId: string
  email: string
}

/**
 * Cuenta propia del panel (`/api/account`; fuera del guard de org porque
 * opera sobre el usuario, no sobre una clínica). Exige sesión en cada
 * llamada; las escrituras las limita el servicio (bloqueados y último
 * propietario protegidos).
 */
export function createAccountRoute(deps: AccountDeps) {
  const app = new Hono()

  function owner<T>(fn: (tx: Db) => Promise<T>): Promise<T> {
    return deps.ownerDb.transaction((tx) => fn(tx as Db))
  }

  async function accountSession(c: Context): Promise<AccountSession | null> {
    const session = await deps.auth.api.getSession({ headers: c.req.raw.headers })
    if (!session) return null
    return { userId: session.user.id, email: session.user.email }
  }

  if (!deps.personOnly) {
    app.get("/invitations/pending", async (c) => {
      const who = await accountSession(c)
      if (!who) return c.json(errorBody(c, "UNAUTHORIZED", "Sesión requerida"), 401)
      return runService(c, 200, () => owner((tx) => listMyInvitations(tx, who.email)))
    })

    app.get("/organizations", async (c) => {
      const who = await accountSession(c)
      if (!who) return c.json(errorBody(c, "UNAUTHORIZED", "Sesión requerida"), 401)
      return runService(c, 200, () => owner((tx) => listMyOrganizations(tx, who.userId)))
    })

    app.post("/organizations/:id/leave", async (c) => {
      const who = await accountSession(c)
      if (!who) return c.json(errorBody(c, "UNAUTHORIZED", "Sesión requerida"), 401)
      return runService(c, 200, () =>
        owner((tx) => leaveOrganization(tx, who.userId, c.req.param("id"))).then(() => ({
          ok: true,
        })),
      )
    })
  }

  // Sus clínicas, vistas desde otra app del grupo («También tienes» en gestorIA): solo el
  // nombre, la app, su rol y la dirección para abrirla allá. Lo de la clínica se hace allá.
  const clinicHref = deps.clinicHref
  if (deps.personOnly && clinicHref) {
    app.get("/clinics", async (c) => {
      const who = await accountSession(c)
      if (!who) return c.json(errorBody(c, "UNAUTHORIZED", "Sesión requerida"), 401)
      return runService(c, 200, async () => {
        const mine = await owner((tx) => listMyOrganizations(tx, who.userId))
        return mine.map((org) => ({
          app: CLINIC_APP[org.product],
          id: org.organizationId,
          name: org.organizationName,
          role: org.roleLabel,
          href: clinicHref(org.slug, org.product),
        }))
      })
    })
  }

  // Los lugares de la persona en las apps que son otro sistema (las tiendas de gestorIA, ADR
  // 0217): la copia que la cuenta guarda de lo que la app avisa. Cada app arma su dirección.
  // Es de la persona: también responde en el dominio de gestorIA.
  app.get("/places", async (c) => {
    const who = await accountSession(c)
    if (!who) return c.json(errorBody(c, "UNAUTHORIZED", "Sesión requerida"), 401)
    return runService(c, 200, () => owner((tx) => listMyAppPlaces(tx, who.userId)))
  })

  // Verificación en dos pasos (ADR 0107): activar, cambiar de teléfono y los
  // códigos son de Better Auth; aquí, lo que Mi perfil dice y olvidar los
  // navegadores recordados.
  app.get("/two-factor", async (c) => {
    const who = await accountSession(c)
    if (!who) return c.json(errorBody(c, "UNAUTHORIZED", "Sesión requerida"), 401)
    return runService(c, 200, async () => {
      const status = await getMyTwoFactor(deps.ownerDb, who.userId)
      if (!deps.personOnly) return status
      // Fuera de las clínicas no se nombra ninguna: se dice cuántas la piden, para que se
      // entienda por qué no se puede desactivar.
      const count = status.requiredBy.length
      const requiredBy =
        count === 0 ? [] : [count === 1 ? "Una de tus clínicas" : `${count} de tus clínicas`]
      return { ...status, requiredBy }
    })
  })

  app.post("/two-factor/forget-browsers", async (c) => {
    const who = await accountSession(c)
    if (!who) return c.json(errorBody(c, "UNAUTHORIZED", "Sesión requerida"), 401)
    return runService(c, 200, async () => ({
      forgotten: await forgetTrustedBrowsers(deps.ownerDb, who.userId),
    }))
  })

  app.post("/close", async (c) => {
    const who = await accountSession(c)
    if (!who) return c.json(errorBody(c, "UNAUTHORIZED", "Sesión requerida"), 401)
    const parsed = closeInput.safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return runService(c, 200, () =>
      owner((tx) => closeMyAccount(tx, who.userId)).then(() => {
        sendAccountEventsNow(deps)
        return { ok: true }
      }),
    )
  })

  return app
}
