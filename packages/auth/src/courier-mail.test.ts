import type { Db } from "@odentia/db"
import type { MailMessage } from "@odentia/mail"
import { describe, expect, it, vi } from "vitest"
import { COURIER_APP_HEADER, courierEmailPage } from "./courier-mail.js"
import { createAuth, LEGAL_VERSION } from "./index.js"
import type { AccountApp } from "./apps.js"

/** `createAuth` entero, con su cableado, sobre una base en memoria en vez de PostgreSQL. */
const base = vi.hoisted(() => ({ tables: {} as Record<string, Record<string, unknown>[]> }))
vi.mock("better-auth/adapters/drizzle", async () => {
  const { memoryAdapter } = await import("better-auth/adapters/memory")
  return { drizzleAdapter: () => memoryAdapter(base.tables) }
})

const PASSWORD = "una-clave-larga-123"
const EMAIL = "kevin@correo.test"

function account(app: AccountApp, domain: string) {
  for (const table of ["user", "session", "account", "verification", "twoFactor", "jwks"])
    base.tables[table] = []
  const sent: MailMessage[] = []
  // Nadie bloqueado: es lo único que estas rutas le preguntan a la conexión del dueño.
  const db = { execute: async () => [] } as unknown as Db
  const auth = createAuth({
    db,
    ownerDb: db,
    mailer: { send: async (message) => void sent.push(message) },
    secret: "secreto-de-prueba-0123456789abcdef",
    baseURL: `https://api.${domain}`,
    webURL: `https://app.${domain}`,
    cookieDomain: domain,
    trustedOrigins: [`https://app.${domain}`],
    googleClientId: "",
    googleClientSecret: "",
    passwordBreachCheck: false,
    app,
  })
  const call = (path: string, init: { body?: unknown; headers?: Record<string, string> } = {}) =>
    auth.handler(
      new Request(`https://api.${domain}/api/auth${path}`, {
        method: init.body ? "POST" : "GET",
        headers: { ...(init.body ? { "content-type": "application/json" } : {}), ...init.headers },
        ...(init.body ? { body: JSON.stringify(init.body) } : {}),
      }),
    )
  const signUp = (headers?: Record<string, string>) =>
    call("/sign-up/email", {
      body: { name: "Kevin Rojas", email: EMAIL, password: PASSWORD, termsVersion: LEGAL_VERSION },
      ...(headers ? { headers } : {}),
    })
  /** El enlace del botón del último correo, como lo trae el texto plano. */
  const last = () => {
    const mail = sent.at(-1)
    if (!mail) throw new Error("No salió ningún correo")
    return { ...mail, link: new URL(mail.text.match(/https:\/\/\S+/)?.[0] ?? "") }
  }
  const tokenOf = (link: URL) => new URLSearchParams(link.hash.slice(1))
  return { sent, call, signUp, last, tokenOf }
}

const COURIER = { [COURIER_APP_HEADER]: "1" }
const gestoria = () => account("gestoria", "gestoria24.test")

describe("los correos pedidos desde gestorIA Reparto (ADR 0252)", () => {
  it("la página sale del dominio de la instancia, y solo en la app que tiene repartidor", () => {
    expect(courierEmailPage("gestoria", "gestoria24.com")).toBe(
      "https://gestoria24.com/courier/email",
    )
    expect(courierEmailPage("gestoria", ".Gestoria24.com ")).toBe(
      "https://gestoria24.com/courier/email",
    )
    expect(courierEmailPage("gestoria", "")).toBeNull()
    for (const app of ["odentia", "latidia", "vistia"] as const)
      expect(courierEmailPage(app, "clinica.test")).toBeNull()
  })

  it("al registrarse, el correo abre la app y su token sirve en `/verify-email`", async () => {
    const auth = gestoria()
    expect((await auth.signUp(COURIER)).status).toBe(200)

    const mail = auth.last()
    expect(mail.link.origin + mail.link.pathname).toBe("https://gestoria24.test/courier/email")
    expect(mail.link.search).toBe("")
    expect(mail.text).toContain("Confirmar y abrir Reparto")
    expect(mail.text).toContain("computadora")
    expect(mail.html).not.toContain("/api/auth/verify-email")
    expect(mail.text).not.toContain("/api/auth/verify-email")

    const verified = await auth.call(`/verify-email?token=${auth.tokenOf(mail.link).get("verify")}`)
    expect(verified.status).toBe(200)
    expect(verified.headers.get("set-cookie")).toContain("session_token=")
    expect(base.tables.user?.[0]?.emailVerified).toBe(true)
  })

  it("al pedir otro correo de confirmación, también", async () => {
    const auth = gestoria()
    await auth.signUp()
    const response = await auth.call("/send-verification-email", {
      body: { email: EMAIL },
      headers: COURIER,
    })
    expect(response.status).toBe(200)
    expect(auth.last().link.pathname).toBe("/courier/email")
    expect(auth.tokenOf(auth.last().link).get("verify")).toMatch(/^[\w-]+\.[\w-]+\.[\w-]+$/)
  })

  it("el enlace de acceso abre la app y su token deja elegir la contraseña", async () => {
    const auth = gestoria()
    await auth.signUp()
    expect(
      (await auth.call("/access-link/request", { body: { email: EMAIL }, headers: COURIER }))
        .status,
    ).toBe(200)

    const mail = auth.last()
    expect(mail.link.origin + mail.link.pathname).toBe("https://gestoria24.test/courier/email")
    expect(mail.text).toContain("Elegir mi contraseña")
    expect(mail.text).toContain("computadora")
    expect(mail.text).not.toContain("/api/auth/access-link/verify")
    const token = auth.tokenOf(mail.link).get("password") ?? ""
    expect(token).toMatch(/^[A-Za-z0-9]{32}$/)

    const entered = await auth.call(`/access-link/verify?token=${token}`)
    expect(entered.status).toBe(302)
    const cookie = entered.headers.get("set-cookie")?.match(/[\w.-]*session_token=[^;]+/)?.[0] ?? ""
    const status = await auth.call("/access-link/status", { headers: { cookie } })
    expect(await status.json()).toEqual({ pending: true, hasPassword: true })
  })

  it.each([
    ["sin el encabezado", undefined],
    ["con otro valor", { [COURIER_APP_HEADER]: "0" }],
  ])("%s, los enlaces van al servidor como siempre", async (_, headers) => {
    const auth = gestoria()
    await auth.signUp(headers)
    expect(auth.last().link.href).toMatch(
      /^https:\/\/api\.gestoria24\.test\/api\/auth\/verify-email\?token=/,
    )
    expect(auth.last().text).toContain("Verificar mi correo")
    await auth.call("/send-verification-email", {
      body: { email: EMAIL },
      ...(headers ? { headers } : {}),
    })
    expect(auth.last().link.pathname).toBe("/api/auth/verify-email")
    await auth.call("/access-link/request", {
      body: { email: EMAIL },
      ...(headers ? { headers } : {}),
    })
    expect(auth.last().link.pathname).toBe("/api/auth/access-link/verify")
  })

  it("la cuenta de las clínicas no cambia aunque llegue el encabezado", async () => {
    const auth = account("odentia", "odentia.test")
    await auth.signUp(COURIER)
    expect(auth.last().link.pathname).toBe("/api/auth/verify-email")
    await auth.call("/send-verification-email", { body: { email: EMAIL }, headers: COURIER })
    expect(auth.last().link.pathname).toBe("/api/auth/verify-email")
    await auth.call("/access-link/request", { body: { email: EMAIL }, headers: COURIER })
    expect(auth.last().link.pathname).toBe("/api/auth/access-link/verify")
    expect(auth.sent.every((mail) => !mail.text.includes("/courier/email"))).toBe(true)
  })

  it("el cambio de correo queda igual, con el encabezado también", async () => {
    const auth = gestoria()
    await auth.signUp(COURIER)
    const verified = await auth.call(
      `/verify-email?token=${auth.tokenOf(auth.last().link).get("verify")}`,
    )
    const cookie =
      verified.headers.get("set-cookie")?.match(/[\w.-]*session_token=[^;]+/)?.[0] ?? ""
    const headers = { ...COURIER, cookie, origin: "https://app.gestoria24.test" }

    const asked = await auth.call("/change-email", {
      body: { newEmail: "otro@correo.test" },
      headers,
    })
    expect(asked.status).toBe(200)
    expect(auth.last().subject).toBe("Autoriza el cambio de correo")
    expect(auth.last().link.pathname).toBe("/api/auth/verify-email")

    await auth.call(`/verify-email${auth.last().link.search}`, { headers })
    expect(auth.last().to).toBe("otro@correo.test")
    expect(auth.last().subject).toBe("Confirma tu nuevo correo")
    expect(auth.last().link.pathname).toBe("/api/auth/verify-email")
  })
})
