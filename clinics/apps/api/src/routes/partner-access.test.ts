import type { Db } from "@clinics/db"
import type { Storage } from "@clinics/services"
import type { Context, Next } from "hono"
import { Hono } from "hono"
import { expect, it } from "vitest"
import { PARTNER_PATHS } from "../lib/admin-context.js"
import { createAdminSupportRoute } from "./admin-support.js"
import { createPartnerRoute } from "./partner.js"

/**
 * El partner entra a la administración solo a «Mis ganancias» y a los casos de
 * soporte de sus clientes. Lo demás no existe para él, aunque la ruta solo pida
 * «alguien del equipo».
 */
const allowed = (path: string) => PARTNER_PATHS.some((pattern) => pattern.test(path))

it("el guard deja pasar al partner solo a su sesión, Mis ganancias y los casos de soporte", () => {
  for (const path of [
    "/api/admin/access/session",
    "/api/admin/access/mfa/status",
    "/api/admin/access/challenge/verify",
    "/api/admin/partner/summary",
    "/api/admin/support/cases",
    "/api/admin/support/cases/abc/messages",
  ]) {
    expect(allowed(path), path).toBe(true)
  }
  for (const path of [
    "/api/admin/access/team",
    "/api/admin/access/team/invite",
    "/api/admin/access/audit",
    "/api/admin/access",
    "/api/admin/billing/sellers",
    "/api/admin/support/metrics",
    "/api/admin/support/knowledge",
    "/api/admin/support/messages/many",
    "/api/admin/support/grants/revoke",
    "/api/admin/clients",
    "/api/admin/overview",
    "/api/admin/partnerx",
    "/api/admin/support/casesx",
  ]) {
    expect(allowed(path), path).toBe(false)
  }
})

/** Una base que falla si alguien la toca: estas respuestas salen antes de leerla. */
function untouchable(touched: string[]): Db {
  return new Proxy(
    {},
    {
      get: (_target, key) => {
        touched.push(String(key))
        throw new Error("No debía tocar la base")
      },
    },
  ) as Db
}

function supportAs(actor: Record<string, unknown>) {
  const touched: string[] = []
  const app = new Hono()
  app.use("*", async (c: Context, next: Next) => {
    c.set("adminActor", actor)
    await next()
  })
  app.route(
    "/api/admin/support",
    createAdminSupportRoute({ ownerDb: untouchable(touched), storage: {} as Storage, clinicUrlOf: () => "" }),
  )
  const post = (path: string, body: unknown) =>
    app.request(`/api/admin/support${path}`, {
      method: path.endsWith("guide-gap") ? "PUT" : "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(body),
    })
  return { post, touched }
}

const partner = { userId: "partner-1", role: "partner", partner: { sellerId: "s-1", organizationIds: ["org-1"] } }

it("el partner no reparte casos a otros, no marca la guía ni responde a varios a la vez", async () => {
  const { post, touched } = supportAs(partner)
  const assign = await post("/cases/7c1f4a0e-0000-4000-8000-000000000001/assign", { staffUserId: "otra-persona" })
  expect(assign.status).toBe(403)
  const gap = await post("/cases/7c1f4a0e-0000-4000-8000-000000000001/guide-gap", {})
  expect(gap.status).toBe(403)
  const many = await post("/messages/many", {
    caseIds: ["7c1f4a0e-0000-4000-8000-000000000001"],
    body: "Hola",
    confirmOrganizationIds: ["org-1"],
  })
  expect(many.status).toBe(403)
})

it("«Mis ganancias» es solo del partner", async () => {
  const touched: string[] = []
  const app = new Hono()
  app.use("*", async (c: Context, next: Next) => {
    c.set("adminActor", { userId: "staff-1", role: "admin" })
    await next()
  })
  app.route("/api/admin/partner", createPartnerRoute({ ownerDb: untouchable(touched) }))
  const res = await app.request("/api/admin/partner/summary")
  expect(res.status).toBe(403)
  expect(touched).toEqual([])
})
