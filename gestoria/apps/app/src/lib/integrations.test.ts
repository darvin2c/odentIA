import { describe, expect, it } from "vitest"
import { integrationAction, paymentLinkState, paymentLinkSummary } from "./integrations"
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
  via: "claves",
  state: "conectada",
  mode: "prueba",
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
      "Link de pago: Mercado Pago · Conectado · Modo prueba",
    )
    expect(paymentLinkState({ ...status, connection: { ...connection, mode: "real" } })).toBe(
      "Conectado",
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
  ] as const)("%s ofrece %s", (state, action) => expect(integrationAction(state)).toBe(action))
})
