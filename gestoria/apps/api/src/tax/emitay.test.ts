import { describe, expect, it, vi } from "vitest"
import { emitayPlatform } from "./emitay.js"

describe("Empresas gestionadas de Emitay", () => {
  it("envía el certificado y las claves al proveedor sin seguir redirecciones", async () => {
    const request = vi.fn<typeof fetch>().mockImplementation(async () => Response.json({}))
    const platform = emitayPlatform("Bearer pk_test_ejemplo", request)
    await platform.putCertificate("empresa", Uint8Array.of(1, 2, 3), "certificado")
    await platform.putSolCredentials("empresa", "secundario", "clave")
    expect(request.mock.calls.map(([url, init]) => [String(url), init?.body])).toEqual([
      [
        "https://api.emitay.com/platform/companies/empresa/certificate",
        JSON.stringify({ pfx: "AQID", password: "certificado" }),
      ],
      [
        "https://api.emitay.com/platform/companies/empresa/sol_credentials",
        JSON.stringify({ user: "secundario", password: "clave" }),
      ],
    ])
    expect(request.mock.calls.every(([, init]) => init?.redirect === "error")).toBe(true)
  })

  it("rechaza un token real en modo prueba y omite la respuesta del proveedor en errores HTTP", async () => {
    const request = vi.fn<typeof fetch>()
    request.mockResolvedValueOnce(
      Response.json({ access_token: "secreto", company: "empresa", livemode: true }),
    )
    request.mockResolvedValueOnce(Response.json({ detail: "secreto" }, { status: 422 }))
    const platform = emitayPlatform("Bearer pk_test_ejemplo", request)
    await expect(platform.createTestToken("empresa")).rejects.toThrow("otro modo")
    await expect(platform.createTestToken("empresa")).rejects.toThrow(
      "Emitay respondió con HTTP 422.",
    )
  })
})
