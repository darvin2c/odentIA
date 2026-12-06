import type { Auth } from "@odentia/auth"
import type { Db } from "@odentia/db"
import type { Mailer } from "@odentia/mail"
import type { Storage } from "@odentia/services"
import { describe, expect, it, vi } from "vitest"

vi.mock("@odentia/services", async (original) => ({
  ...(await original<typeof import("@odentia/services")>()),
  listMyOrganizations: vi.fn(async () => [
    { organizationId: "o1", organizationName: "Clínica Sonrisa", slug: "sonrisa", product: "dental", roleLabel: "Propietaria" },
    { organizationId: "o2", organizationName: "Pediatría Los Olivos", slug: "olivos", product: "medical", roleLabel: "Recepción" },
  ]),
}))

const { createApp } = await import("./app.js")

const signedIn = {
  handler: async () => new Response("gestorIA"),
  api: { getSession: async () => ({ user: { id: "u1", email: "rosa@example.test" } }) },
} as unknown as Auth

const app = createApp({
  auth: { handler: async () => new Response("odentIA"), api: { getSession: async () => null } } as unknown as Auth,
  externalApps: [
    { app: "gestoria", domain: "gestoria.test", auth: signedIn, trustedOrigins: ["https://app.gestoria.test"] },
  ],
  productDomains: { medical: "latidia.test", optical: "vistia.test" },
  db: {} as Db,
  ownerDb: { transaction: (fn: (tx: unknown) => unknown) => fn({}) } as unknown as Db,
  secretsKey: Buffer.alloc(32),
  storage: {} as Storage,
  validateExternal: false,
  webhookBaseUrl: "https://api.odentia.test",
  trustedOrigins: ["https://app.odentia.test", "https://admin.odentia.test"],
  cookieDomain: "odentia.test",
  webURL: "https://app.odentia.test",
  adminURL: "https://admin.odentia.test",
  mailer: { send: async () => {} } as unknown as Mailer,
  listenUrl: "postgres://localhost:5432/dentalagent",
})

describe("las clínicas de la persona en el dominio de gestorIA (ADR 0255)", () => {
  it("dice el nombre, la app, el rol y cómo abrirla allá con la misma sesión", async () => {
    const response = await app.request("https://api.gestoria.test/api/account/clinics")
    expect(response.status).toBe(200)
    const { data } = (await response.json()) as { data: Array<Record<string, string>> }
    expect(data.map(({ app: brand, id, name, role }) => ({ brand, id, name, role }))).toEqual([
      { brand: "odentia", id: "o1", name: "Clínica Sonrisa", role: "Propietaria" },
      { brand: "latidia", id: "o2", name: "Pediatría Los Olivos", role: "Recepción" },
    ])
    // Cada una pasa por el pase de la API de su dominio, que trae la sesión de gestorIA.
    const latidia = new URL(data[1]?.href ?? "")
    expect(`${latidia.origin}${latidia.pathname}`).toBe("https://api.latidia.test/api/auth/pase/ir")
    expect(latidia.searchParams.get("desde")).toBe("gestoria.test")
    expect(latidia.searchParams.get("next")).toBe("https://olivos.latidia.test/home")
    expect(new URL(data[0]?.href ?? "").searchParams.get("next")).toBe("https://sonrisa.odentia.test/home")
  })

  it("en el dominio de las clínicas no existe: allá está la lista completa", async () => {
    expect((await app.request("https://api.odentia.test/api/account/clinics")).status).toBe(404)
  })
})
