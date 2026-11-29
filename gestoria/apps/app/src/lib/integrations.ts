import type { LinkStatus } from "./payment-methods"

export type IntegrationState =
  | "Sin conectar"
  | "Falta un paso"
  | "Conectado"
  | "Modo prueba"
  | "Se cayó"
  | "Pronto"

/** Solo los estados confirmados por el servidor; un error de consulta no prueba una caída. */
export function paymentLinkState(data: LinkStatus): IntegrationState {
  if (!data.connection) return "Sin conectar"
  if (data.connection.state !== "conectada") return "Se cayó"
  return data.connection.mode === "prueba" ? "Modo prueba" : "Conectado"
}

export function paymentLinkSummary(data: LinkStatus): string {
  const state = paymentLinkState(data)
  return `Link de pago: Mercado Pago · ${state === "Modo prueba" ? "Conectado · Modo prueba" : state}`
}

export function integrationAction(state: IntegrationState): string {
  return state === "Sin conectar"
    ? "Conectar"
    : state === "Falta un paso"
      ? "Terminar"
      : state === "Se cayó"
        ? "Reconectar"
        : "Ver"
}
