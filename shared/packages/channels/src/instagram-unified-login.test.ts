import { describe, expect, it } from "vitest"
import { exchangeInstagramUnifiedCode, listAssignedInstagramAccounts, subscribeAppToInstagramUnified } from "./instagram-unified-login.js"

const APP = { appId: "APP", appSecret: "secreto", graphVersion: "v26.0" }

function fake(answer: (url: URL) => { status?: number; json: unknown }) {
  const calls: Array<{ url: URL; method: string; auth: string | null }> = []
  const impl = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input))
    calls.push({ url, method: init?.method ?? "GET", auth: ((init?.headers ?? {}) as Record<string, string>)["Authorization"] ?? null })
    const { status = 200, json } = answer(url)
    return new Response(JSON.stringify(json), { status })
  }) as typeof fetch
  return { calls, fetch: impl }
}

describe("Instagram con el inicio de sesión unificado", () => {
  it("cambia el código por la clave de la integración en graph.facebook.com", async () => {
    const meta = fake(() => ({ json: { access_token: "BISU", token_type: "bearer" } }))
    await expect(exchangeInstagramUnifiedCode(APP, { code: "COD", redirectUri: "https://r" }, { fetch: meta.fetch })).resolves.toBe("BISU")
    const url = meta.calls[0]!.url
    expect(url.origin + url.pathname).toBe("https://graph.facebook.com/v26.0/oauth/access_token")
    expect(Object.fromEntries(url.searchParams)).toEqual({ client_id: "APP", client_secret: "secreto", redirect_uri: "https://r", code: "COD" })
    const refused = fake(() => ({ status: 400, json: { error: { message: "Invalid code", code: 100 } } }))
    await expect(exchangeInstagramUnifiedCode(APP, { code: "X", redirectUri: "r" }, { fetch: refused.fetch })).rejects.toThrow()
  })

  it("lee las cuentas de Instagram asignadas y descarta filas sin identificador", async () => {
    const meta = fake(() => ({ json: { data: [{ id: "17841", username: "sonrisa" }, { username: "sin-id" }, { id: 17842 }] } }))
    await expect(listAssignedInstagramAccounts(APP, "BISU", { fetch: meta.fetch })).resolves.toEqual([
      { id: "17841", username: "sonrisa" },
      { id: "17842", username: null },
    ])
    expect(meta.calls[0]!.url.pathname).toBe("/v26.0/me/assigned_instagram_accounts")
    expect(meta.calls[0]!.auth).toBe("Bearer BISU")
    const refused = fake(() => ({ status: 403, json: { error: { message: "no permission", code: 10 } } }))
    await expect(listAssignedInstagramAccounts(APP, "BISU", { fetch: refused.fetch })).rejects.toThrow()
  })

  it("suscribe la app a los avisos de la cuenta elegida", async () => {
    const meta = fake(() => ({ json: { success: true } }))
    await subscribeAppToInstagramUnified(APP, "17841", "BISU", { fetch: meta.fetch })
    expect(`${meta.calls[0]!.method} ${meta.calls[0]!.url.pathname}`).toBe("POST /v26.0/17841/subscribed_apps")
    expect(meta.calls[0]!.url.searchParams.get("subscribed_fields")).toBe("messages,messaging_postbacks,messaging_seen")
    const refused = fake(() => ({ json: { success: false } }))
    await expect(subscribeAppToInstagramUnified(APP, "17841", "BISU", { fetch: refused.fetch })).rejects.toThrow()
  })
})
