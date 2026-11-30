import { describe, expect, it } from "vitest"
import {
  accessOutcome,
  emailInToken,
  mustConfirm,
  readMailLink,
  verifyOutcome,
  withSession,
} from "./mail-link"

/** El correo que abre la app (ADR 0252): leer el enlace y entender lo que respondió la cuenta. */

const SITE = "https://gestoria24.com"
const payload = (data: object) =>
  btoa(JSON.stringify(data)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "")
const JWT = `eyJhbGciOiJIUzI1NiJ9.${payload({ email: "kevin@reparto.test" })}.firma_abc-1`
const PASSWORD = "A".repeat(16) + "b1".repeat(8)

describe("el enlace del correo", () => {
  it("lee el token tras # y también tras ? (el intent de «Abrir la app»)", () => {
    expect(readMailLink(`${SITE}/courier/email#verify=${JWT}`, SITE)).toEqual({ kind: "verify", token: JWT })
    expect(readMailLink(`${SITE}/courier/email?password=${PASSWORD}`, SITE)).toEqual({
      kind: "password",
      token: PASSWORD,
    })
  })

  it("solo del sitio esperado, por https y en su página", () => {
    expect(readMailLink(`https://otro.test/courier/email#verify=${JWT}`, SITE)).toBeNull()
    expect(readMailLink(`http://gestoria24.com/courier/email#verify=${JWT}`, SITE)).toBeNull()
    expect(readMailLink(`${SITE}/otra#verify=${JWT}`, SITE)).toBeNull()
    // La versión de prueba sin sitio de ensayo no abre ninguno.
    expect(readMailLink(`${SITE}/courier/email#verify=${JWT}`, null)).toBeNull()
  })

  it("un token cortado, cambiado o doble no se usa", () => {
    expect(readMailLink(`${SITE}/courier/email#verify=solo-una-parte`, SITE)).toBeNull()
    expect(readMailLink(`${SITE}/courier/email#password=corto`, SITE)).toBeNull()
    expect(readMailLink(`${SITE}/courier/email#verify=${JWT}&password=${PASSWORD}`, SITE)).toBeNull()
    expect(readMailLink(`${SITE}/courier/email`, SITE)).toBeNull()
  })
})

describe("lo que respondió la cuenta", () => {
  it("confirmar: entra, ya estaba confirmado, venció o está bloqueada", () => {
    expect(verifyOutcome(200, { status: true, user: { id: "k" } })).toBe("signed_in")
    expect(verifyOutcome(200, { status: true, user: null })).toBe("already")
    expect(verifyOutcome(401, { code: "TOKEN_EXPIRED" })).toBe("expired")
    expect(verifyOutcome(401, { code: "INVALID_TOKEN" })).toBe("expired")
    expect(verifyOutcome(403, { code: "ACCOUNT_BLOCKED" })).toBe("blocked")
    // Muchos intentos o una falla de la cuenta no juzgan el enlace: se puede volver a intentar.
    expect(verifyOutcome(429, { code: "TOO_MANY_REQUESTS" })).toBe("unavailable")
    expect(verifyOutcome(503, null)).toBe("unavailable")
  })

  it("contraseña: un 429 o 5xx en la misma ruta no es «vencido»", () => {
    expect(accessOutcome("https://cuenta.test/api/auth/access-link/verify?token=x", 503)).toBe("unavailable")
    expect(accessOutcome("https://cuenta.test/api/auth/access-link/verify?token=x", 429)).toBe("unavailable")
    expect(accessOutcome("https://app.test/forgot-password?vencido=1", 200)).toBe("expired")
  })

  it("contraseña: la página a la que lleva dice qué pasó", () => {
    expect(accessOutcome("https://app.test/")).toBe("signed_in")
    expect(accessOutcome("https://app.test/two-factor?enlace=1")).toBe("factor")
    expect(accessOutcome("https://app.test/login?bloqueada=1")).toBe("blocked")
    expect(accessOutcome("https://app.test/forgot-password?vencido=1")).toBe("expired")
  })
})

describe("nunca una cuenta ajena sin preguntar", () => {
  it("se confirma si la app no pidió ese correo, o lo pidió para otra cosa", () => {
    expect(mustConfirm(null, "verify", "kevin@reparto.test")).toBe(true)
    expect(mustConfirm({ email: "Kevin@Reparto.test", kind: "verify" }, "verify", "kevin@reparto.test")).toBe(false)
    expect(mustConfirm({ email: "kevin@reparto.test", kind: "password" }, "verify", "kevin@reparto.test")).toBe(true)
    expect(mustConfirm({ email: "kevin@reparto.test", kind: "verify" }, "verify", "otra@x.test")).toBe(true)
  })

  it("con sesión abierta, solo el de confirmar de la misma cuenta se reconoce", () => {
    expect(emailInToken(JWT)).toBe("kevin@reparto.test")
    expect(withSession({ kind: "verify", token: JWT }, "kevin@reparto.test")).toBe("same")
    expect(withSession({ kind: "verify", token: JWT }, "otra@x.test")).toBe("ask")
    expect(withSession({ kind: "password", token: PASSWORD }, "kevin@reparto.test")).toBe("ask")
  })
})
