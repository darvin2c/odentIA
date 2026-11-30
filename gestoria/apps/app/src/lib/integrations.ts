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
  return data.connection.mode === "test" ? "Modo prueba" : "Conectado"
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

/** Las pasarelas con que se cobra el link; gestorIA cobra con una sola a la vez. */
export type GatewayProvider = "mercadopago" | "culqi" | "izipay"

export const GATEWAY_NAMES: Record<GatewayProvider, string> = {
  mercadopago: "Mercado Pago",
  culqi: "Culqi",
  izipay: "Izipay",
}

export const GATEWAYS_KEY = (storeId: string) => ["payment-gateways", storeId]

export interface GatewayRow {
  provider: GatewayProvider
  state: "conectada" | "vencida" | "sin_permiso"
  mode: "test" | "live"
  account: string | null
  hint: string
  inUse: boolean
  trialPaid: boolean
}

export interface GatewaysStatus {
  inUse: GatewayProvider | null
  gateways: GatewayRow[]
}

/** Lo que dice la fila de una pasarela; sin conectar no viene en la lista. */
export function gatewayState(gateway: GatewayRow | undefined): IntegrationState {
  if (!gateway) return "Sin conectar"
  if (gateway.state !== "conectada") return "Se cayó"
  if (gateway.mode === "live") return "Conectado"
  return gateway.trialPaid ? "Modo prueba" : "Falta un paso"
}

/** Lo que se actualiza cuando cambia una pasarela: la lista, cada pantalla y los resúmenes. */
export const GATEWAY_RELATED_KEYS = (storeId: string) => [
  GATEWAYS_KEY(storeId),
  ["culqi", storeId],
  ["izipay", storeId],
  ["link-de-pago", storeId],
  ["configuracion-resumen", storeId],
  ["pagos-y-entregas", storeId],
]
