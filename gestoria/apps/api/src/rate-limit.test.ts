/** El tope de pedidos en memoria (`rate-limit.ts`): cuenta por clave y vuelve a empezar al pasar la ventana. */
import { describe, expect, it } from "vitest"
import { clientIp, createRateLimit } from "./rate-limit.js"

describe("el tope de pedidos", () => {
  it("deja pasar hasta el tope por clave y vuelve a empezar en la ventana siguiente", () => {
    const limit = createRateLimit({ max: 2, windowMs: 1000 })
    expect([limit.hit("a", 0), limit.hit("a", 10), limit.hit("a", 20)]).toEqual([true, true, false])
    expect(limit.hit("b", 20)).toBe(true)
    expect(limit.hit("a", 1100)).toBe(true)
  })

  it("no crece sin fin: lleno de claves, olvida la más vieja y no las demás", () => {
    const limit = createRateLimit({ max: 1, windowMs: 60_000, maxKeys: 2 })
    limit.hit("a", 0)
    limit.hit("b", 0)
    expect(limit.hit("a", 1)).toBe(false)
    // Llenarla con claves inventadas no le borra el tope a quien ya lo gastó.
    expect(limit.hit("c", 1)).toBe(true)
    expect(limit.hit("b", 2)).toBe(false)
    expect(limit.hit("a", 2)).toBe(true)
  })

  it("toma la IP de Cloudflare o la primera de x-forwarded-for", () => {
    expect(clientIp(new Headers({ "cf-connecting-ip": "203.0.113.9" }))).toBe("203.0.113.9")
    expect(clientIp(new Headers({ "x-forwarded-for": "198.51.100.4, 10.0.0.1" }))).toBe(
      "198.51.100.4",
    )
    expect(clientIp(new Headers())).toBe("local")
  })

  it("la IP que manda la web de las tiendas vale solo con su clave", () => {
    const key = "k".repeat(40)
    const from = (extra: Record<string, string>) =>
      new Headers({ "cf-connecting-ip": "104.28.0.1", "x-storefront-ip": "203.0.113.7", ...extra })
    expect(clientIp(from({ "x-storefront-key": key }), key)).toBe("web:203.0.113.7")
    expect(clientIp(from({ "x-storefront-key": "otra" }), key)).toBe("104.28.0.1")
    expect(clientIp(from({}), key)).toBe("104.28.0.1")
    // Sin clave configurada, nadie puede elegir su IP.
    expect(clientIp(from({ "x-storefront-key": key }), null)).toBe("104.28.0.1")
  })
})
