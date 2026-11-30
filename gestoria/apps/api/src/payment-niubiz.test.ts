/**
 * Niubiz con el adaptador real contra respuestas controladas (sin cuenta de prueba de Niubiz): el
 * permiso de su API, la sesión de la ventana y la autorización. Las respuestas imitan lo que publica
 * desarrolladores.niubiz.com.pe; no prueba que Niubiz responda así.
 */
import { describe, expect, it } from "vitest"
import { niubizIp, niubizKeysProblem, niubizPurchaseNumber } from "./niubiz-gateway.js"
import {
  NIUBIZ_PURCHASE_NUMBER,
  niubiz,
  niubizAmount,
  niubizCredentialsOf,
  niubizSecret,
} from "./payment-niubiz.js"

function provider(answers: (() => Response | Promise<Response>)[]) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    const next = answers.shift()
    if (!next) throw new Error("sin respuesta")
    return next()
  }) as unknown as typeof fetch
  return { adapter: niubiz(fetcher), calls }
}
const json = (status: number, body: unknown) => () =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })
const text = (status: number, body: string) => () => new Response(body, { status })

const credentials = {
  mode: "test" as const,
  merchantId: "456879852",
  user: "integraciones@tienda.pe",
  password: "clave-de-prueba",
}
const order = {
  transactionToken: "3E5C8A2B1F4D4C0FA1B2C3D4E5F60718",
  purchaseNumber: "123456789012",
  amountCents: 13900,
  currency: "PEN",
}
const authorized = (extra: Record<string, unknown> = {}) =>
  json(200, {
    header: { ecoreTransactionUUID: "x" },
    order: {
      purchaseNumber: "123456789012",
      amount: 139,
      authorizedAmount: 139,
      currency: "PEN",
      transactionId: "993201070000000",
      ...extra,
    },
    dataMap: { STATUS: "Authorized", ACTION_CODE: "000", TRANSACTION_ID: "993201070000000" },
  })

describe("el permiso de la API de Niubiz", () => {
  it("lo pide con usuario y contraseña (Basic) al ambiente de pruebas y lee el permiso en texto", async () => {
    const { adapter, calls } = provider([text(201, "eyJhbGciOiJIUzI1NiJ9.permiso.firma")])
    expect(await adapter.accessToken(credentials)).toEqual({
      kind: "ok",
      token: "eyJhbGciOiJIUzI1NiJ9.permiso.firma",
    })
    expect(calls[0]!.url).toBe("https://apisandbox.vnforappstest.com/api.security/v1/security")
    expect(calls[0]!.init.method).toBe("GET")
    const auth = (calls[0]!.init.headers as Record<string, string>).authorization
    expect(auth).toBe(
      `Basic ${Buffer.from("integraciones@tienda.pe:clave-de-prueba").toString("base64")}`,
    )
  })

  it("de verdad va a producción", async () => {
    const { adapter, calls } = provider([text(201, "eyJhbGciOiJIUzI1NiJ9.permiso.firma")])
    await adapter.accessToken({ ...credentials, mode: "live" })
    expect(calls[0]!.url).toBe("https://apiprod.vnforapps.com/api.security/v1/security")
  })

  it("401 es «sin permiso»; si no responde, lo dice sin decidir nada", async () => {
    expect(await provider([text(401, "Unauthorized")]).adapter.accessToken(credentials)).toEqual({
      kind: "sin_permiso",
    })
    await expect(provider([text(503, "")]).adapter.accessToken(credentials)).rejects.toThrow(
      "Niubiz no respondió",
    )
    await expect(
      provider([
        () => {
          throw new Error("se cortó")
        },
      ]).adapter.accessToken(credentials),
    ).rejects.toThrow("Niubiz no respondió")
  })
})

describe("la sesión de la ventana", () => {
  it("se pide por el monto exacto, con la IP de la clienta y el canal web", async () => {
    const { adapter, calls } = provider([
      json(200, { sessionKey: "a".repeat(64), expirationTime: 1_796_000_000_000 }),
    ])
    expect(
      await adapter.session(credentials, "permiso", { amountCents: 13950, clientIp: "190.12.3.4" }),
    ).toEqual({ kind: "ok", sessionKey: "a".repeat(64) })
    expect(calls[0]!.url).toBe(
      "https://apisandbox.vnforappstest.com/api.ecommerce/v2/ecommerce/token/session/456879852",
    )
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe("permiso")
    const body = JSON.parse(String(calls[0]!.init.body))
    expect(body.channel).toBe("web")
    expect(body.amount).toBe(139.5)
    expect(body.antifraud.clientIp).toBe("190.12.3.4")
  })

  it("401 es «sin permiso» y otro 4xx es un rechazo", async () => {
    expect(
      await provider([json(401, {})]).adapter.session(credentials, "p", {
        amountCents: 100,
        clientIp: "1.1.1.1",
      }),
    ).toEqual({ kind: "sin_permiso" })
    expect(
      await provider([json(400, { errorMessage: "x" })]).adapter.session(credentials, "p", {
        amountCents: 100,
        clientIp: "1.1.1.1",
      }),
    ).toEqual({ kind: "rejected" })
  })
})

describe("la autorización (dinero)", () => {
  it("«Authorized» con 000 da el número de la transacción, el monto y la moneda que dijo Niubiz", async () => {
    const { adapter, calls } = provider([authorized()])
    expect(await adapter.authorize(credentials, "permiso", order)).toEqual({
      kind: "authorized",
      ref: "993201070000000",
      purchaseNumber: "123456789012",
      amountCents: 13900,
      currency: "PEN",
    })
    expect(calls[0]!.url).toBe(
      "https://apisandbox.vnforappstest.com/api.authorization/v3/authorization/ecommerce/456879852",
    )
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({
      channel: "web",
      captureType: "manual",
      countable: true,
      order: {
        tokenId: order.transactionToken,
        purchaseNumber: "123456789012",
        amount: 139,
        currency: "PEN",
      },
    })
  })

  it("devuelve lo que Niubiz autorizó, aunque sea otro monto: lo compara quien lo anota", async () => {
    const result = await provider([authorized({ authorizedAmount: 100 })]).adapter.authorize(
      credentials,
      "p",
      order,
    )
    expect(result).toMatchObject({ kind: "authorized", amountCents: 10000 })
  })

  it("400 «Not Authorized» es un rechazo, con lo que dice Niubiz", async () => {
    const result = await provider([
      json(400, {
        errorCode: 400,
        errorMessage: "Not Authorized",
        data: { STATUS: "Not Authorized", ACTION_DESCRIPTION: "Tarjeta no válida" },
      }),
    ]).adapter.authorize(credentials, "p", order)
    expect(result).toEqual({
      kind: "declined",
      message:
        "Niubiz no aprobó el pago: Tarjeta no válida. Prueba con otra tarjeta u otra forma de pagar.",
    })
  })

  it("lo que no se sabe queda en duda y nunca se reintenta: corte, 504, 5xx, 406 de idempotencia", async () => {
    for (const answer of [
      () => {
        throw new Error("se cortó")
      },
      json(504, {}),
      json(500, {}),
      json(406, { errorMessage: "Too many request with same payload [Idempotent policy]" }),
    ]) {
      const { adapter, calls } = provider([answer, authorized()])
      expect((await adapter.authorize(credentials, "p", order)).kind).toBe("in_doubt")
      expect(calls).toHaveLength(1)
    }
  })

  it("autorizado sin poder leer por cuánto, o con un estado raro, queda en duda", async () => {
    expect(
      (
        await provider([
          authorized({ authorizedAmount: "nada", amount: "nada" }),
        ]).adapter.authorize(credentials, "p", order)
      ).kind,
    ).toBe("in_doubt")
    expect(
      (
        await provider([
          json(200, { order: {}, dataMap: { STATUS: "Pending", ACTION_CODE: "999" } }),
        ]).adapter.authorize(credentials, "p", order)
      ).kind,
    ).toBe("in_doubt")
  })

  it("«Authorized» con otro código de acción no se da por pagado", async () => {
    const result = await provider([
      json(200, {
        order: { amount: 139, currency: "PEN" },
        dataMap: { STATUS: "Authorized", ACTION_CODE: "190" },
      }),
    ]).adapter.authorize(credentials, "p", order)
    expect(result.kind).not.toBe("authorized")
  })
})

describe("los datos de Niubiz", () => {
  it("el usuario y la contraseña van en un solo secreto y se vuelven a leer", () => {
    expect(niubizCredentialsOf(niubizSecret("u@x.pe", "c"), "456879852", "live")).toEqual({
      mode: "live",
      merchantId: "456879852",
      user: "u@x.pe",
      password: "c",
    })
    expect(niubizCredentialsOf("no es json", "456879852", "live")).toBeNull()
  })

  it("el código de comercio son 9 cifras; cada problema va en su campo", () => {
    expect(
      niubizKeysProblem({ mode: "test", merchantId: "12345", user: "", password: "" }),
    ).toEqual({
      merchantId: expect.stringContaining("9 números"),
      user: expect.any(String),
      password: expect.any(String),
    })
    expect(
      niubizKeysProblem({ mode: "test", merchantId: "456879852", user: "api", password: "clave" }),
    ).toBeNull()
  })

  it("el número de compra son 12 cifras y el monto va con dos decimales", () => {
    for (let i = 0; i < 50; i++) expect(niubizPurchaseNumber()).toMatch(NIUBIZ_PURCHASE_NUMBER)
    expect(niubizAmount(13950)).toBe(139.5)
  })

  it("la IP de la vitrina se manda sin su marca; una que no es IP va como local", () => {
    expect(niubizIp("web:190.12.3.4")).toBe("190.12.3.4")
    expect(niubizIp("local")).toBe("127.0.0.1")
  })
})
