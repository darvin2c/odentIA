import { z } from "zod"

const company = z.object({ id: z.string(), reference: z.string().nullable() })
const readiness = z.object({
  ready: z.boolean(),
  checks: z.array(z.object({ code: z.string(), ok: z.boolean(), required: z.boolean() })),
})
const token = z.object({ access_token: z.string(), company: z.string(), livemode: z.boolean() })

export interface IssuerCompany {
  reference: string
  taxId: string
  legalName: string
  address: {
    ubigeo: string
    line: string
    district: string
    province: string
    department: string
  }
}

export class EmitayError extends Error {
  constructor(
    readonly status: number,
    readonly retryAfterSeconds = 0,
  ) {
    super(`Emitay respondió con HTTP ${status}.`)
  }
}

export function emitayPlatform(authorization: string, request: typeof fetch = fetch) {
  async function send(path: string, method: string, payload?: object) {
    const response = await request(new URL(path, "https://api.emitay.com"), {
      method,
      headers: {
        authorization,
        ...(payload ? { "content-type": "application/json" } : {}),
      },
      body: payload ? JSON.stringify(payload) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(15_000),
    })
    if (!response.ok)
      throw new EmitayError(response.status, Number(response.headers.get("retry-after")) || 0)
    return response.json() as Promise<unknown>
  }

  const pathOf = (id: string) => `/platform/companies/${encodeURIComponent(id)}`

  return {
    async findCompany(reference: string) {
      const query = new URLSearchParams({ reference })
      const list = z
        .object({ data: z.array(company) })
        .parse(await send(`/platform/companies?${query}`, "GET"))
      return list.data.find((item) => item.reference === reference)?.id ?? null
    },
    async registerCompany(input: IssuerCompany) {
      const result = company.parse(
        await send("/platform/companies", "POST", {
          reference: input.reference,
          ruc: input.taxId,
          legal_name: input.legalName,
          address: input.address,
        }),
      )
      return result.id
    },
    async putCertificate(id: string, pfx: Uint8Array, password: string) {
      const result = await send(`${pathOf(id)}/certificate`, "PUT", {
        pfx: Buffer.from(pfx).toString("base64"),
        password,
      })
      const company = z
        .object({ certificate: z.object({ not_after: z.iso.datetime() }).optional() })
        .parse(result)
      return company.certificate ? new Date(company.certificate.not_after) : null
    },
    async putSolCredentials(id: string, user: string, password: string) {
      await send(`${pathOf(id)}/sol_credentials`, "PUT", { user, password })
    },
    async readiness(id: string) {
      const result = readiness.parse(await send(`${pathOf(id)}/readiness`, "GET"))
      return {
        configured: result.ready,
        missing: result.checks
          .filter((check) => check.required && !check.ok)
          .map((check) => check.code),
      }
    },
    async createTestToken(id: string) {
      return this.createToken(id, false)
    },
    async createToken(id: string, live: boolean) {
      const result = token.parse(
        await send(`${pathOf(id)}/tokens`, "POST", { mode: live ? "live" : "test" }),
      )
      if (result.livemode !== live || result.company !== id)
        throw new Error("Emitay devolvió un token de otra empresa o de otro modo.")
      return result.access_token
    },
    async goLive(id: string) {
      await send(`${pathOf(id)}/go_live`, "POST")
    },
    async backToTest(id: string) {
      await send(`${pathOf(id)}/back_to_test`, "POST")
    },
  }
}

const document = z.object({
  id: z.string(),
  livemode: z.boolean(),
  full_number: z.string(),
  status: z.enum(["pending", "accepted", "observed", "rejected", "voided"]),
  total: z.string().nullable(),
  issue_date: z.string(),
  sunat: z.object({ code: z.string(), description: z.string(), simulated: z.boolean() }).nullable(),
  void: z.object({ status: z.enum(["pending", "accepted", "rejected"]) }).nullable(),
})

export type IssuerDocument = z.infer<typeof document>

export function emitayDocuments(secret: string, request: typeof fetch = fetch) {
  async function send(path: string, method: string, payload?: object, key?: string) {
    const response = await request(new URL(path, "https://api.emitay.com"), {
      method,
      headers: {
        authorization: `Bearer ${secret}`,
        ...(payload ? { "content-type": "application/json" } : {}),
        ...(key ? { "idempotency-key": key, prefer: "wait=10" } : {}),
      },
      body: payload ? JSON.stringify(payload) : undefined,
      redirect: "error",
      signal: AbortSignal.timeout(25_000),
    })
    if (!response.ok)
      throw new EmitayError(response.status, Number(response.headers.get("retry-after")) || 0)
    return response
  }
  const pathOf = (id: string) => `/v1/documents/${encodeURIComponent(id)}`
  return {
    async issue(kind: "receipt" | "invoice" | "credit_note", payload: object, key: string) {
      const response = await send(`/v1/${kind}s`, "POST", payload, key)
      return document.parse(await response.json())
    },
    async fetch(id: string) {
      return document.parse(await (await send(pathOf(id), "GET")).json())
    },
    async void(id: string, payload: object, key: string) {
      return document.parse(await (await send(`${pathOf(id)}/void`, "POST", payload, key)).json())
    },
    async pdf(id: string) {
      return new Uint8Array(await (await send(`${pathOf(id)}/pdf`, "GET")).arrayBuffer())
    },
    async archive(id: string, type: "xml" | "cdr") {
      try {
        return new Uint8Array(await (await send(`${pathOf(id)}/${type}`, "GET")).arrayBuffer())
      } catch (error) {
        if (type === "cdr" && error instanceof EmitayError && error.status === 404) return null
        throw error
      }
    },
    async email(id: string, to: string, key: string) {
      await send(`${pathOf(id)}/emails`, "POST", { to: [to] }, key)
    },
    async taxpayer(taxId: string) {
      const response = await send(`/v1/taxpayers/${encodeURIComponent(taxId)}`, "GET")
      const result = z
        .object({
          ruc: z.string(),
          name: z.string(),
          address: z.string().nullable(),
          status: z.string(),
          simulated: z.boolean(),
        })
        .parse(await response.json())
      return result.ruc === taxId && !result.simulated ? result : null
    },
  }
}
