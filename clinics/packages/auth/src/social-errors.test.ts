import { createAppDb } from "@clinics/db"
import { describe, expect, it } from "vitest"
import { createAuth } from "./index.js"

// postgres-js conecta en la primera consulta, y estas peticiones no llegan a ninguna.
const db = createAppDb("postgres://nadie@127.0.0.1:9/sin-base")
const auth = createAuth({
  db,
  ownerDb: db,
  mailer: { send: async () => {} },
  secret: "x".repeat(32),
  baseURL: "https://api.example.test",
  webURL: "https://app.example.test",
  cookieDomain: "example.test",
  trustedOrigins: ["https://app.example.test"],
  googleClientId: "cliente",
  googleClientSecret: "secreto",
})

describe("un acceso con Google que falla vuelve a «Entrar» de la app, nunca a la API", () => {
  it("sin la petición de Google (se perdió o venció), a «Entrar» con el motivo", async () => {
    const response = await auth.handler(new Request("https://api.example.test/api/auth/callback/google?code=x"))
    expect(response.status).toBe(302)
    expect(response.headers.get("location")).toBe("https://app.example.test/login?error=state_not_found")
  })

  it("la página de error de Better Auth también manda a «Entrar» (en producción mandaba a la raíz de la API)", async () => {
    const response = await auth.handler(new Request("https://api.example.test/api/auth/error?error=state_mismatch"))
    expect(response.status).toBe(302)
    expect(response.headers.get("location")).toBe("https://app.example.test/login?error=state_mismatch")
  })
})
