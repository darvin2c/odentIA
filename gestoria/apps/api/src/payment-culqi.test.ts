/**
 * Culqi con el adaptador real contra respuestas controladas (sin cuenta de prueba de Culqi): el
 * cargo que entró, el que no y el que no se sabe, que no se reintenta; y las llaves que se pegan
 * mal. Las respuestas imitan lo que dice su documentación; no prueba que Culqi responda así: eso
 * falta probarlo con una cuenta de prueba de verdad.
 */
import { describe, expect, it } from "vitest"
import { culqi, culqiKeysProblem, culqiModeOf } from "./payment-culqi.js"
import { culqiMethodsFor } from "./storefront-payment.js"

function provider(answer: () => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return answer()
  }) as unknown as typeof fetch
  return { adapter: culqi(fetcher), calls }
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

const ask = {
  amountCents: 18900,
  currency: "PEN",
  email: "julia@example.com",
  sourceId: "tkn_test_abc123",
  description: "Pedido 1042 · Calzados Rosa",
  metadata: { gestoria_attempt: "a1" },
}

const PK = "pk_test_91e6abcd1234"
const SK = "sk_test_77aa99bb5678"

describe("las llaves de Culqi", () => {
  it("prueba o de verdad lo dice la llave", () => {
    expect(culqiModeOf(SK)).toBe("test")
    expect(culqiModeOf("sk_live_abcdefgh")).toBe("live")
  })

  it("acepta las dos llaves de prueba bien pegadas", () => {
    expect(culqiKeysProblem(PK, SK, "test")).toBeNull()
  })

  it("si pega la pública dos veces, el campo de la secreta lo dice", () => {
    expect(culqiKeysProblem(PK, PK, "test")?.secretKey).toMatch(/otra vez la pública/)
  })

  it("si pega la secreta en la pública, lo dice ahí", () => {
    expect(culqiKeysProblem(SK, SK, "test")?.publicKey).toMatch(/llave secreta/)
  })

  it("no mezcla prueba con de verdad", () => {
    expect(culqiKeysProblem(PK, "sk_live_abcdefgh", "test")?.secretKey).toMatch(/mismo ambiente/)
    expect(culqiKeysProblem(PK, SK, "live")?.secretKey).toMatch(/de producción/)
  })

  it("pide lo que falta", () => {
    const problems = culqiKeysProblem("", "", "test")
    expect(problems?.publicKey).toMatch(/pk_/)
    expect(problems?.secretKey).toMatch(/sk_/)
  })
})

describe("revisar la llave secreta", () => {
  it("pregunta con la llave secreta, sin cambiar nada", async () => {
    const { adapter, calls } = provider(() => json(200, { data: [], paging: {} }))
    expect(await adapter.check(SK)).toBe("ok")
    expect(calls[0]!.url).toBe("https://api.culqi.com/v2/charges?limit=1")
    expect(calls[0]!.init.method).toBeUndefined()
    expect((calls[0]!.init.headers as Record<string, string>).authorization).toBe(`Bearer ${SK}`)
  })

  it("401: Culqi no la reconoce", async () => {
    expect(await provider(() => json(401, { object: "error" })).adapter.check(SK)).toBe(
      "sin_permiso",
    )
  })

  it("si no responde, lo dice sin decidir nada", async () => {
    await expect(provider(() => json(503, {})).adapter.check(SK)).rejects.toMatchObject({
      code: "LINK_PROVIDER",
    })
  })
})

describe("cobrar con Culqi", () => {
  it("entró: con su número, monto y moneda leídos de la respuesta", async () => {
    const { adapter, calls } = provider(() =>
      json(201, {
        object: "charge",
        id: "chr_test_Xyz123",
        amount: 18900,
        currency: "PEN",
        response_code: "venta_exitosa",
      }),
    )
    expect(await adapter.charge(SK, ask)).toEqual({
      kind: "paid",
      ref: "chr_test_Xyz123",
      amountCents: 18900,
      currency: "PEN",
    })
    expect(calls[0]!.url).toBe("https://api.culqi.com/v2/charges")
    expect(JSON.parse(String(calls[0]!.init.body))).toMatchObject({
      amount: 18900,
      currency_code: "PEN",
      email: "julia@example.com",
      source_id: "tkn_test_abc123",
      metadata: { gestoria_attempt: "a1" },
    })
  })

  it("una tarjeta rechazada no cobró: dice lo que Culqi le dice a la clienta", async () => {
    const result = await provider(() =>
      json(402, {
        object: "error",
        type: "card_error",
        user_message: "Tu tarjeta no tiene fondos suficientes.",
      }),
    ).adapter.charge(SK, ask)
    expect(result).toEqual({ kind: "declined", message: "Tu tarjeta no tiene fondos suficientes." })
  })

  it("3DS (200) no cobró: pide otra tarjeta u otra forma", async () => {
    const result = await provider(() => json(200, { action_code: "REVIEW" })).adapter.charge(
      SK,
      ask,
    )
    expect(result.kind).toBe("declined")
  })

  it("se cortó, tardó o un error suyo: no se sabe y no se reintenta", async () => {
    const cut = provider(() => {
      throw new TypeError("fetch failed")
    })
    expect((await cut.adapter.charge(SK, ask)).kind).toBe("in_doubt")
    expect(cut.calls).toHaveLength(1)
    expect((await provider(() => json(503, {})).adapter.charge(SK, ask)).kind).toBe("in_doubt")
  })

  it("un 201 que no se reconoce nunca se da por pagado", async () => {
    expect(
      (await provider(() => json(201, { object: "token", id: "tkn_x" })).adapter.charge(SK, ask))
        .kind,
    ).toBe("in_doubt")
    expect(
      (
        await provider(() =>
          json(201, {
            object: "charge",
            id: "chr_test_A1",
            amount: 18900,
            currency: "PEN",
            outcome: { type: "venta_rechazada" },
          }),
        ).adapter.charge(SK, ask)
      ).kind,
    ).toBe("in_doubt")
  })

  it("si ya no reconoce la llave, avisa para dejar la pasarela «se cayó»", async () => {
    await expect(provider(() => json(401, {})).adapter.charge(SK, ask)).rejects.toMatchObject({
      code: "LINK_REVOKED",
    })
  })
})

describe("las órdenes de Culqi (billeteras, banca móvil, agentes y cuotas)", () => {
  const order = {
    amountCents: 13900,
    currency: "PEN",
    description: "Pedido 1042 · Calzados Rosa",
    orderNumber: "5b0e7a52-9f0d-4c1e-a2a0-6a1d6b52aa01",
    expiresAt: new Date("2026-12-01T00:00:00Z"),
    client: {
      firstName: "Julia",
      lastName: "Ramos",
      email: "julia@example.com",
      phone: "987654321",
    },
    metadata: { gestoria_attempt: "a1" },
  }

  it("crea la orden con su número, monto, vencimiento en segundos y datos de la clienta", async () => {
    const { adapter, calls } = provider(() => json(201, { object: "order", id: "ord_test_A1b2" }))
    expect(await adapter.createOrder!(SK, order)).toEqual({ kind: "created", id: "ord_test_A1b2" })
    expect(calls[0]!.url).toBe("https://api.culqi.com/v2/orders")
    expect(JSON.parse(String(calls[0]!.init.body))).toMatchObject({
      amount: 13900,
      currency_code: "PEN",
      order_number: order.orderNumber,
      expiration_date: String(Math.floor(order.expiresAt.getTime() / 1000)),
      confirm: true,
      client_details: { first_name: "Julia", last_name: "Ramos", email: "julia@example.com" },
    })
  })

  it("si Culqi la rechaza, lo dice; si no responde, avisa sin inventar", async () => {
    expect(
      (
        await provider(() => json(400, { user_message: "Monto inválido" })).adapter.createOrder!(
          SK,
          order,
        )
      ).kind,
    ).toBe("rejected")
    await expect(
      provider(() => json(503, {})).adapter.createOrder!(SK, order),
    ).rejects.toMatchObject({
      code: "LINK_PROVIDER",
    })
  })

  it("lee la orden de Culqi: estado, monto, moneda y número", async () => {
    const { adapter } = provider(() =>
      json(200, {
        id: "ord_test_A1b2",
        state: "paid",
        amount: 13900,
        currency_code: "PEN",
        order_number: order.orderNumber,
      }),
    )
    expect(await adapter.order!(SK, "ord_test_A1b2")).toEqual({
      id: "ord_test_A1b2",
      state: "paid",
      amountCents: 13900,
      currency: "PEN",
      orderNumber: order.orderNumber,
    })
    // Una respuesta de otra orden no se toma por esta.
    expect(
      await provider(() => json(200, { id: "ord_test_OTRA", amount: 1 })).adapter.order!(
        SK,
        "ord_test_A1b2",
      ),
    ).toBeNull()
    expect(await provider(() => json(404, {})).adapter.order!(SK, "ord_test_A1b2")).toBeNull()
  })

  it("anula la orden; si no contesta, dice que no", async () => {
    expect(
      await provider(() => new Response(null, { status: 204 })).adapter.deleteOrder!(
        SK,
        "ord_test_A1b2",
      ),
    ).toBe(true)
    const cut = provider(() => {
      throw new TypeError("fetch failed")
    })
    expect(await cut.adapter.deleteOrder!(SK, "ord_test_A1b2")).toBe(false)
  })
})

describe("qué formas de pago valen para cada monto", () => {
  const all = ["card", "yape", "wallet", "mobile_banking", "agent", "installments"] as const
  it("solo las encendidas, y cada una dentro de los límites que publica Culqi", () => {
    expect(culqiMethodsFor(["card"], 13900, "PEN")).toEqual(["card"])
    expect(culqiMethodsFor(all, 13900, "PEN")).toEqual([...all])
    // Menos de S/ 6: no hay orden, solo tarjeta y Yape.
    expect(culqiMethodsFor(all, 500, "PEN")).toEqual(["card", "yape"])
    // Más de S/ 500: sin billeteras; Cuotéalo desde S/ 100.
    expect(culqiMethodsFor(all, 60000, "PEN")).not.toContain("wallet")
    expect(culqiMethodsFor(all, 9000, "PEN")).not.toContain("installments")
    // En dólares, ni Yape ni billeteras.
    expect(culqiMethodsFor(all, 13900, "USD")).toEqual(["card", "mobile_banking", "agent"])
  })
})
