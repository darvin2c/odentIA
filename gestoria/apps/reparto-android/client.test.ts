import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { account, clearIdentity, redeemMailLink, request } from "./client"

vi.mock("./update", () => ({ ACCOUNT: "https://account.test", API: "https://server.test" }))
const send = vi.fn<typeof fetch>()

beforeEach(() => {
  clearIdentity()
  send.mockReset()
  vi.stubGlobal("fetch", send)
})
afterEach(() => vi.unstubAllGlobals())

const PASSWORD = "A".repeat(32)
/** Una respuesta que llegó tras seguir la redirección de la cuenta. */
const landed = (url: string) => Object.defineProperty(new Response(), "url", { value: url })

it("canjea el enlace solo en la cuenta configurada", async () => {
  send
    .mockResolvedValueOnce(Response.json({ status: true, user: { id: "k" } }))
    .mockResolvedValueOnce(Response.json({ user: { id: "k", email: "k@x.test" } }))
  await expect(redeemMailLink({ kind: "verify", token: "a.b.c" })).resolves.toBe("signed_in")
  expect(send.mock.calls[0]?.[0]).toBe("https://account.test/api/auth/verify-email?token=a.b.c")
})

it("permite elegir contraseña solo con la sesión de recuperación marcada por la cuenta", async () => {
  for (const pending of [false, true]) {
    send
      .mockResolvedValueOnce(landed("https://app.test/"))
      .mockResolvedValueOnce(Response.json({ user: { id: "repartidor" } }))
      .mockResolvedValueOnce(Response.json({ pending }))
    await expect(redeemMailLink({ kind: "password", token: PASSWORD })).resolves.toBe(
      pending ? "signed_in" : "expired",
    )
  }
})

it("distingue la cuenta bloqueada y el enlace vencido", async () => {
  send.mockResolvedValueOnce(landed("https://app.test/login?bloqueada=1"))
  await expect(redeemMailLink({ kind: "password", token: PASSWORD })).resolves.toBe("blocked")
  send.mockResolvedValueOnce(Response.json({ code: "TOKEN_EXPIRED" }, { status: 401 }))
  await expect(redeemMailLink({ kind: "verify", token: "a.b.c" })).resolves.toBe("expired")
  send.mockResolvedValueOnce(Response.json({ status: true, user: null }))
  await expect(redeemMailLink({ kind: "verify", token: "a.b.c" })).resolves.toBe("already")
})

it("pide el correo que abre la app con su encabezado", async () => {
  send.mockResolvedValueOnce(Response.json({ status: true }))
  await account("/access-link/request", { email: "k@x.test" }, true)
  expect(new Headers(send.mock.calls[0]?.[1]?.headers).get("x-courier-app")).toBe("1")
})

it("envía solo el token firmado a gestorIA y conserva la cookie en la cuenta", async () => {
  send
    .mockResolvedValueOnce(Response.json({ token: "autorizado" }))
    .mockResolvedValueOnce(Response.json({ stores: [] }))
  await request("/api/courier/me")
  const [[account, auth], [api, init]] = send.mock.calls
  expect(account).toBe("https://account.test/api/auth/token")
  expect(auth?.credentials).toBe("include")
  expect(api).toBe("https://server.test/api/courier/me")
  expect(init?.credentials).toBe("omit")
  expect(new Headers(init?.headers).get("authorization")).toBe("Bearer autorizado")
})
