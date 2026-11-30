/**
 * Izipay con el adaptador real contra respuestas controladas (sin cuenta de prueba de Izipay): el
 * permiso de su ventana, la consulta de la orden y la firma de su respuesta y su aviso. Las respuestas
 * imitan su contrato publicado (`api-v1-esp.yaml`); no prueba que Izipay responda así.
 */
import { createHmac } from "node:crypto"
import { describe, expect, it } from "vitest"
import { izipay, izipayAmount, izipaySignatureOk } from "./payment-izipay.js"
import { izipayMethodsFor, izipayNumberFor } from "./storefront-izipay.js"

function provider(answers: ((url: string) => Response)[]) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    const next = answers.shift()
    if (!next) throw new Error("sin respuesta")
    return next(url)
  }) as unknown as typeof fetch
  return { adapter: izipay(fetcher), calls }
}
const json = (status: number, body: unknown) => () =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

const credentials = {
  mode: "test" as const,
  merchantCode: "4001834",
  apiKey: "VErethUtraQuxas57wuMuquprADrAHAb",
}

describe("el permiso de la ventana de Izipay", () => {
  it("lo pide al ambiente de prueba con el código de comercio, la Clave API y el monto con dos decimales", async () => {
    const { adapter, calls } = provider([
      json(200, { code: "00", message: "OK", response: { token: "eyJ.token" } }),
    ])
    expect(
      await adapter.token(credentials, {
        transactionId: "ABC12345",
        orderNumber: "ABC12345",
        amountCents: 13900,
      }),
    ).toEqual({ kind: "ok", token: "eyJ.token" })
    expect(calls[0]!.url).toBe("https://sandbox-api-pw.izipay.pe/security/v1/Token/Generate")
    expect((calls[0]!.init.headers as Record<string, string>).transactionId).toBe("ABC12345")
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      requestSource: "ECOMMERCE",
      merchantCode: "4001834",
      orderNumber: "ABC12345",
      publicKey: credentials.apiKey,
      amount: "139.00",
    })
  })

  it("de verdad va al ambiente de producción", async () => {
    const { adapter, calls } = provider([json(200, { code: "00", response: { token: "t" } })])
    await adapter.token(
      { ...credentials, mode: "live" },
      { transactionId: "ABC12345", orderNumber: "ABC12345", amountCents: 100 },
    )
    expect(calls[0]!.url).toBe("https://api-pw.izipay.pe/security/v1/Token/Generate")
  })

  it("401: no reconoce las claves; otro 4xx es un rechazo; 429 y 5xx avisan sin decidir nada", async () => {
    const ask = { transactionId: "ABC12345", orderNumber: "ABC12345", amountCents: 100 }
    expect((await provider([json(401, {})]).adapter.token(credentials, ask)).kind).toBe(
      "sin_permiso",
    )
    expect(
      (await provider([json(400, { code: "400" })]).adapter.token(credentials, ask)).kind,
    ).toBe("rejected")
    await expect(provider([json(429, {})]).adapter.token(credentials, ask)).rejects.toMatchObject({
      code: "LINK_PROVIDER",
    })
    expect(
      (
        await provider([json(403, { code: "403" })]).adapter.token(credentials, {
          transactionId: "ABC12345",
          orderNumber: "ABC12345",
          amountCents: 100,
        })
      ).kind,
    ).toBe("sin_permiso")
    await expect(
      provider([json(500, {})]).adapter.token(credentials, {
        transactionId: "ABC12345",
        orderNumber: "ABC12345",
        amountCents: 100,
      }),
    ).rejects.toMatchObject({ code: "LINK_PROVIDER" })
  })
})

describe("consultar la orden en Izipay", () => {
  it("pide un permiso y lee su estado, monto, moneda y número", async () => {
    const { adapter, calls } = provider([
      json(200, { code: "00", response: { token: "permiso" } }),
      json(200, {
        code: "00",
        response: {
          order: [
            {
              orderNumber: "ABC12345",
              stateMessage: "Autorizado",
              amount: "139.00",
              currency: "PEN",
              uniqueId: "449858239",
            },
          ],
        },
      }),
    ])
    expect(await adapter.order(credentials, "ABC12345")).toEqual({
      orderNumber: "ABC12345",
      state: "Autorizado",
      amountCents: 13900,
      currency: "PEN",
      ref: "449858239",
    })
    expect(calls[1]!.url).toBe("https://sandbox-api-pw.izipay.pe/orderinfo/v1/Transaction/Search")
    const headers = calls[1]!.init.headers as Record<string, string>
    expect(headers.authorization).toBe("Bearer permiso")
    expect(headers.transactionId).toBe("ABC12345")
    expect(JSON.parse(String(calls[1]!.init.body))).toMatchObject({
      merchantCode: "4001834",
      numberOrden: "ABC12345",
    })
  })

  it("una orden de otro número no se toma por esta", async () => {
    const { adapter } = provider([
      json(200, { code: "00", response: { token: "permiso" } }),
      json(200, {
        response: {
          order: [{ orderNumber: "OTRA12345", stateMessage: "Autorizado", amount: "1.00" }],
        },
      }),
    ])
    expect(await adapter.order(credentials, "ABC12345")).toBeNull()
  })

  it("si Izipay ya no da el permiso, la pasarela se cayó", async () => {
    await expect(
      provider([json(401, {})]).adapter.order(credentials, "ABC12345"),
    ).rejects.toMatchObject({ code: "LINK_REVOKED" })
  })
})

describe("la firma de Izipay", () => {
  const hashKey = "clave-hash-de-la-tienda-1234"
  const payload = '{"code":"00","response":{"order":[{"orderNumber":"ABC12345"}]}}'
  const signature = createHmac("sha256", hashKey).update(payload).digest("base64")

  it("vale con la Clave Hash de la tienda", () => {
    expect(izipaySignatureOk(hashKey, payload, signature)).toBe(true)
  })

  it("no vale con otra clave ni con el contenido cambiado", () => {
    expect(izipaySignatureOk("otra-clave-hash-0000000000", payload, signature)).toBe(false)
    expect(izipaySignatureOk(hashKey, payload.replace("00", "01"), signature)).toBe(false)
    expect(izipaySignatureOk(hashKey, payload, "no-es-base64")).toBe(false)
  })
})

describe("números y formas de pago de Izipay", () => {
  it("el monto va con dos decimales", () => {
    expect(izipayAmount(13900)).toBe("139.00")
    expect(izipayAmount(5)).toBe("0.05")
  })

  it("cada apertura tiene su número, de 15, que empieza con el del intento", () => {
    const attempt = "5b0e7a52-9f0d-4c1e-a2a0-6a1d6b52aa01"
    const one = izipayNumberFor(attempt)
    const two = izipayNumberFor(attempt)
    expect(one).toMatch(/^5B0E7A529[0-9A-F]{6}$/)
    expect(one).not.toBe(two)
  })

  it("solo las encendidas, dentro de los límites que publica Izipay", () => {
    const all = ["card", "yape", "wallet", "plin", "apple_pay"] as const
    expect(izipayMethodsFor(all, 13900, "PEN")).toEqual([...all])
    // Yape hasta S/ 2 000; Plin hasta S/ 5 000.
    expect(izipayMethodsFor(all, 300_000, "PEN")).toEqual(["card", "wallet", "plin", "apple_pay"])
    expect(izipayMethodsFor(all, 600_000, "PEN")).toEqual(["card", "wallet", "apple_pay"])
    expect(izipayMethodsFor(["card"], 13900, "PEN")).toEqual(["card"])
  })
})
