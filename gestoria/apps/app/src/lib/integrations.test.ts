import { describe, expect, it } from "vitest"
import {
  GATEWAY_COVERAGE,
  type GatewayRow,
  gatewayShown,
  gatewaySwitchOf,
  integrationAction,
  paymentLinkState,
  paymentLinkSummary,
} from "./integrations"
import type { LinkStatus } from "./payment-methods"

const status: LinkStatus = {
  available: true,
  accountDoor: true,
  connection: null,
  openLinks: 0,
  trial: null,
  method: null,
}
const connection: NonNullable<LinkStatus["connection"]> = {
  provider: "mercadopago",
  via: "keys",
  state: "conectada",
  mode: "test",
  account: null,
  connectedAt: "2026-11-28",
  connectedByName: null,
  expiresAt: null,
}
describe("estados de las conexiones", () => {
  it("sin cuenta no promete conexión aunque el servicio esté disponible", () => {
    expect(paymentLinkState(status)).toBe("Sin conectar")
    expect(paymentLinkState({ ...status, available: false })).toBe("Sin conectar")
  })
  it("distingue prueba de cobro real", () => {
    expect(paymentLinkState({ ...status, connection })).toBe("Modo prueba")
    expect(paymentLinkSummary({ ...status, connection })).toBe(
      "Cobro en línea: Mercado Pago · Conectada · Modo prueba",
    )
    expect(paymentLinkState({ ...status, connection: { ...connection, mode: "live" } })).toBe(
      "Conectado",
    )
    expect(paymentLinkSummary({ ...status, connection: { ...connection, mode: "live" } })).toBe(
      "Cobro en línea: Mercado Pago · Conectada",
    )
  })
  it.each(["vencida", "sin_permiso"] as const)(
    "%s no se presenta conectado, tampoco en prueba",
    (state) => {
      expect(paymentLinkState({ ...status, connection: { ...connection, state } })).toBe("Se cayó")
      expect(paymentLinkSummary({ ...status, connection: { ...connection, state } })).not.toContain(
        "Conectado",
      )
    },
  )
  it.each([
    ["Sin conectar", "Conectar"],
    ["Falta un paso", "Terminar"],
    ["Conectado", "Ver"],
    ["Modo prueba", "Ver"],
    ["Se cayó", "Reconectar"],
    ["Revisar conexión", "Ver"],
  ] as const)("%s ofrece %s", (state, action) => expect(integrationAction(state)).toBe(action))
})

const row = (provider: GatewayRow["provider"], inUse: boolean): GatewayRow => ({
  provider,
  state: "conectada",
  mode: "live",
  account: null,
  hint: "1234",
  inUse,
  trialPaid: true,
})

describe("una sola pasarela a la vista", () => {
  it("con dos conectadas se ve la que está en uso; la otra queda guardada", () => {
    const gateways = [row("culqi", false), row("mercadopago", true)]
    expect(gatewayShown({ inUse: "mercadopago", gateways })?.provider).toBe("mercadopago")
    expect(gatewayShown({ inUse: "culqi", gateways })?.provider).toBe("culqi")
  })
  it("sin ninguna conectada no hay fila", () => {
    expect(gatewayShown({ inUse: null, gateways: [] })).toBeUndefined()
  })
  it("las cuatro dicen dónde cobran, sin lista por país", () => {
    expect(GATEWAY_COVERAGE.mercadopago).toBe(
      "Cobra en Argentina, Brasil, Chile, Colombia, México, Perú y Uruguay.",
    )
    for (const provider of ["culqi", "izipay", "niubiz"] as const)
      expect(GATEWAY_COVERAGE[provider]).toBe("Cobra en Perú.")
  })
})

describe("el aviso de la segunda pasarela", () => {
  const both = (mode: GatewayRow["mode"]) => ({
    inUse: "mercadopago" as const,
    gateways: [row("mercadopago", true), { ...row("culqi", false), mode }],
  })
  it("conectada y cobrando de verdad, sin estar en uso, ofrece el cambio", () => {
    expect(gatewaySwitchOf(both("live"), "culqi")).toEqual({
      kind: "ready",
      current: "mercadopago",
    })
  })
  it("en prueba, dice que sigue la otra", () => {
    expect(gatewaySwitchOf(both("test"), "culqi")).toEqual({ kind: "test", current: "mercadopago" })
  })
  it("la que ya está en uso, la no conectada o la caída no llevan aviso", () => {
    expect(gatewaySwitchOf(both("live"), "mercadopago")).toBeNull()
    expect(gatewaySwitchOf(both("live"), "izipay")).toBeNull()
    const down = {
      inUse: "mercadopago" as const,
      gateways: [row("mercadopago", true), { ...row("culqi", false), state: "vencida" as const }],
    }
    expect(gatewaySwitchOf(down, "culqi")).toBeNull()
    expect(gatewaySwitchOf({ inUse: null, gateways: [] }, "culqi")).toBeNull()
  })
})
