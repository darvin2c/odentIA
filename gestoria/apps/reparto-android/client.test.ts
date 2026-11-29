import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { clearIdentity, request, verifyMailLink } from "./client"

vi.mock("./update", () => ({ ACCOUNT: "https://account.test", API: "https://server.test" }))
const send = vi.fn<typeof fetch>()

beforeEach(() => {
  clearIdentity()
  send.mockReset()
  vi.stubGlobal("fetch", send)
})
afterEach(() => vi.unstubAllGlobals())

it("rechaza un enlace de otro dominio sin enviar el token", async () => {
  await expect(
    verifyMailLink("https://otro.test/api/auth/access-link/verify?token=prueba", true),
  ).rejects.toThrow("Copia el enlace")
  expect(send).not.toHaveBeenCalled()
})

it("permite elegir contraseña solo con la sesión de recuperación marcada por la cuenta", async () => {
  const link = "https://account.test/api/auth/access-link/verify?token=prueba"
  for (const pending of [false, true]) {
    send
      .mockResolvedValueOnce(new Response())
      .mockResolvedValueOnce(Response.json({ user: { id: "repartidor" } }))
      .mockResolvedValueOnce(Response.json({ pending }))
    if (pending) await expect(verifyMailLink(link, true)).resolves.toBe("password")
    else await expect(verifyMailLink(link, true)).rejects.toThrow("Pide otro enlace")
  }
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
