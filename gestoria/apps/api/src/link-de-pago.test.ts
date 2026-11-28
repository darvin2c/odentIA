/**
 * Devolver un pago con Mercado Pago (cambios y devoluciones, dinero), con el adaptador real contra
 * respuestas controladas: lo que hizo, lo que rechazó y lo que no se sabe (se cortó, tardó o un
 * error suyo), que no se vuelve a pedir a ciegas. La clave va en cada pedido para que no devuelva dos
 * veces. No prueba que Mercado Pago responda así: lo que falta probar con una cuenta real lo dice el
 * informe.
 */
import { describe, expect, it } from "vitest"
import { mercadoPago } from "./link-de-pago.js"

function provider(answer: () => Response | Promise<Response>) {
  const calls: { url: string; init: RequestInit }[] = []
  const fetcher = (async (url: string, init: RequestInit) => {
    calls.push({ url, init })
    return answer()
  }) as unknown as typeof fetch
  return { adapter: mercadoPago(fetcher), calls }
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })

const ask = { amountCents: 12900, currency: "PEN", idempotencyKey: "gestoria-devolucion-c1" }

describe("devolver un pago con Mercado Pago", () => {
  it("pide la devolución parcial con su clave y dice su número", async () => {
    const { adapter, calls } = provider(() => json(201, { id: 77001, status: "approved" }))
    expect(await adapter.refund!("token", "pay-1", ask)).toEqual({ kind: "hecha", ref: "77001" })
    expect(calls[0]!.url).toBe("https://api.mercadopago.com/v1/payments/pay-1/refunds")
    const headers = calls[0]!.init.headers as Record<string, string>
    expect(headers["x-idempotency-key"]).toBe("gestoria-devolucion-c1")
    expect(JSON.parse(String(calls[0]!.init.body))).toEqual({ amount: 129 })
  })

  it("en proceso también es hecha: el dinero ya va de vuelta", async () => {
    const { adapter } = provider(() => json(201, { id: 77002, status: "in_process" }))
    expect((await adapter.refund!("token", "pay-1", ask)).kind).toBe("hecha")
  })

  it("rechazada si el proveedor dice que no", async () => {
    expect(
      (await provider(() => json(400, { message: "bad" })).adapter.refund!("t", "p", ask)).kind,
    ).toBe("rechazada")
    expect(
      (
        await provider(() => json(201, { id: 1, status: "rejected" })).adapter.refund!(
          "t",
          "p",
          ask,
        )
      ).kind,
    ).toBe("rechazada")
  })

  it("en duda si se cortó, tardó o respondió con un error suyo: no se sabe si la hizo", async () => {
    const cut = provider(() => {
      throw new TypeError("fetch failed")
    })
    expect((await cut.adapter.refund!("t", "p", ask)).kind).toBe("en_duda")
    expect((await provider(() => json(502, {})).adapter.refund!("t", "p", ask)).kind).toBe(
      "en_duda",
    )
    // Una sola llamada: el adaptador no reintenta.
    expect(cut.calls).toHaveLength(1)
  })

  it("si ya no reconoce el token, avisa para dejar la pasarela sin permiso", async () => {
    await expect(
      provider(() => json(401, {})).adapter.refund!("t", "p", ask),
    ).rejects.toMatchObject({
      code: "LINK_REVOKED",
    })
  })
})
