import type { Auth } from "@clinics/auth"
import type { Db } from "@clinics/db"
import { getPartnerPlan, inviterOfCode, joinPartnerNetwork, partnerSummary, ServiceError } from "@clinics/services"
import { Hono } from "hono"
import { z } from "zod"
import { adminContextOf } from "../lib/admin-context.js"
import { errorBody } from "../lib/error.js"
import { runService, validationError } from "./helpers.js"

/**
 * «Mis ganancias» del partner (`/api/admin/partner`, tras el guard de la
 * administración): solo lo suyo, del partner que pasó el guard.
 */
export function createPartnerRoute(deps: { ownerDb: Db }) {
  const app = new Hono()
  app.get("/summary", (c) =>
    runService(c, 200, async () => {
      const actor = adminContextOf(c)
      if (actor.role !== "partner" || !actor.partner) {
        throw new ServiceError("FORBIDDEN", 403, "«Mis ganancias» es de los partners")
      }
      const sellerId = actor.partner.sellerId
      return deps.ownerDb.transaction((tx) => partnerSummary(tx as Db, sellerId))
    }),
  )
  return app
}

const codeParam = z.string().regex(/^[a-z0-9]{4,20}$/)

/**
 * Entrar a la red con el enlace de un partner (`/api/account/partner`): con la
 * sesión de la cuenta. Queda por activar debajo de quien lo invitó.
 */
export function createPartnerJoinRoute(deps: { auth: Auth; ownerDb: Db }) {
  const app = new Hono()
  app.get("/invite/:code", async (c) => {
    const session = await deps.auth.api.getSession({ headers: c.req.raw.headers })
    if (!session) return c.json(errorBody(c, "UNAUTHORIZED", "Sesión requerida"), 401)
    if (!session.user.emailVerified) return c.json(errorBody(c, "EMAIL_UNVERIFIED", "Verifica tu correo primero"), 403)
    const code = codeParam.safeParse(c.req.param("code"))
    if (!code.success) return c.json({ data: { inviter: null } }, 200)
    const inviter = await inviterOfCode(deps.ownerDb, code.data)
    // Lo que gana, del plan vigente: la invitación no promete un número fijo.
    const plan = await getPartnerPlan(deps.ownerDb)
    return c.json(
      {
        data: {
          inviter: inviter ? inviter.name : null,
          firstPaymentBps: plan.firstPaymentBps,
          monthlyBps: plan.monthlyBps,
        },
      },
      200,
    )
  })
  app.post("/join", async (c) => {
    const session = await deps.auth.api.getSession({ headers: c.req.raw.headers })
    if (!session) return c.json(errorBody(c, "UNAUTHORIZED", "Sesión requerida"), 401)
    if (!session.user.emailVerified) return c.json(errorBody(c, "EMAIL_UNVERIFIED", "Verifica tu correo primero"), 403)
    const parsed = z.object({ code: codeParam }).safeParse(await c.req.json().catch(() => null))
    if (!parsed.success) return validationError(c, parsed.error.issues)
    return runService(c, 200, () =>
      deps.ownerDb.transaction((tx) => joinPartnerNetwork(tx as Db, session.user.id, parsed.data.code)),
    )
  })
  return app
}
