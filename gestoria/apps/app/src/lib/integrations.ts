import type { LinkStatus } from "./payment-methods"

export type IntegrationState =
  | "Sin conectar"
  | "Falta un paso"
  | "Conectado"
  | "Modo prueba"
  | "Se cayó"
  | "Revisar conexión"
  | "Pronto"

/** Solo los estados confirmados por el servidor; un error de consulta no prueba una caída. */
export function paymentLinkState(data: LinkStatus): IntegrationState {
  if (!data.connection) return "Sin conectar"
  if (data.connection.state !== "conectada") return "Se cayó"
  return data.connection.mode === "test" ? "Modo prueba" : "Conectado"
}

export function paymentLinkSummary(data: LinkStatus): string {
  const state = paymentLinkState(data)
  const said =
    state === "Conectado"
      ? "Conectada"
      : state === "Modo prueba"
        ? "Conectada · Modo prueba"
        : state
  return `Cobro en línea: Mercado Pago · ${said}`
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

/** Las pasarelas con que se cobra en línea; gestorIA cobra con una sola a la vez. */
export type GatewayProvider = "mercadopago" | "culqi" | "izipay" | "niubiz"

export const GATEWAY_NAMES: Record<GatewayProvider, string> = {
  mercadopago: "Mercado Pago",
  culqi: "Culqi",
  izipay: "Izipay",
  niubiz: "Niubiz",
}

/** Dónde cobra cada una; son las mismas para todas las tiendas, sin lista por país. */
export const GATEWAY_COVERAGE: Record<GatewayProvider, string> = {
  mercadopago: "Cobra en Argentina, Brasil, Chile, Colombia, México, Perú y Uruguay.",
  culqi: "Cobra en Perú.",
  izipay: "Cobra en Perú.",
  niubiz: "Cobra en Perú.",
}

/** Con qué cobra cada una (lo que ve la tienda antes de conectarla). */
export const GATEWAY_OFFERS: Record<GatewayProvider, string> = {
  mercadopago: "Tarjeta y Yape",
  culqi: "Tarjeta, Yape, billeteras y más",
  izipay: "Tarjeta, Yape, Plin, QR y más",
  niubiz: "Tarjeta y lo que tu contrato con Niubiz tenga",
}

export const GATEWAYS_KEY = (storeId: string) => ["payment-gateways", storeId]

export type GatewayMethod =
  | "card"
  | "yape"
  | "wallet"
  | "mobile_banking"
  | "agent"
  | "installments"
  | "plin"
  | "apple_pay"

export const GATEWAY_METHOD_LABELS: Record<GatewayMethod, string> = {
  card: "Tarjeta",
  yape: "Yape",
  wallet: "Billeteras con QR",
  mobile_banking: "Banca móvil",
  agent: "Agentes",
  installments: "Cuotas",
  plin: "Plin",
  apple_pay: "Apple Pay",
}

const PROVIDER_OFFERED: Record<GatewayProvider, readonly GatewayMethod[]> = {
  mercadopago: ["card", "yape"],
  culqi: ["card", "yape", "wallet", "mobile_banking", "agent", "installments"],
  izipay: ["card", "yape", "wallet", "plin", "apple_pay"],
  // Niubiz: sus formas las enciende el contrato del comercio; gestorIA solo cuenta la tarjeta.
  niubiz: ["card"],
}

/** Formas encendidas y apagadas de una pasarela, en el orden en que se muestran en Cobros. */
export function gatewayMethodsOf(
  provider: GatewayProvider,
  methods?: readonly GatewayMethod[],
): {
  enabled: { id: GatewayMethod; label: string }[]
  disabled: { id: GatewayMethod; label: string }[]
} {
  const offered = PROVIDER_OFFERED[provider]
  // Mercado Pago en Perú cobra con tarjeta y Yape sin interruptores por forma.
  const activeIds =
    provider === "mercadopago"
      ? offered
      : offered.filter((id) => (methods && methods.length > 0 ? methods : ["card"]).includes(id))
  const activeSet = new Set(activeIds)
  return {
    enabled: offered
      .filter((id) => activeSet.has(id))
      .map((id) => ({ id, label: GATEWAY_METHOD_LABELS[id] })),
    disabled: offered
      .filter((id) => !activeSet.has(id))
      .map((id) => ({ id, label: GATEWAY_METHOD_LABELS[id] })),
  }
}

export function gatewayIntegrationPath(provider: GatewayProvider): string {
  if (provider === "culqi") return "/settings/integrations/culqi"
  if (provider === "izipay") return "/settings/integrations/izipay"
  if (provider === "niubiz") return "/settings/integrations/niubiz"
  return "/settings/integrations/mercado-pago"
}

export interface GatewayRow {
  provider: GatewayProvider
  state: "conectada" | "vencida" | "sin_permiso"
  mode: "test" | "live"
  account: string | null
  hint: string
  inUse: boolean
  methods?: GatewayMethod[]
  trialPaid: boolean
}

export interface GatewaysStatus {
  inUse: GatewayProvider | null
  gateways: GatewayRow[]
}

/**
 * La única pasarela que se ve en Integraciones: la que está en uso. Si hay dos conectadas, la otra
 * queda guardada sin mostrarse y vuelve a salir en «Agregar conexión». Sin ninguna en uso (no
 * debería pasar con una conectada), la primera.
 */
export function gatewayShown(status: GatewaysStatus): GatewayRow | undefined {
  return status.gateways.find((row) => row.provider === status.inUse) ?? status.gateways[0]
}

/**
 * El aviso de la página de una pasarela cuando hay otra en uso: «ready» si esta ya cobra de verdad
 * (se puede cambiar), «test» si sigue en prueba. Sin otra en uso, sin esta conectada o caída, nada.
 */
export function gatewaySwitchOf(
  status: GatewaysStatus,
  provider: GatewayProvider,
): { kind: "ready" | "test"; current: GatewayProvider } | null {
  const row = status.gateways.find((item) => item.provider === provider)
  if (!row || row.state !== "conectada" || !status.inUse || status.inUse === provider) return null
  return { kind: row.mode === "live" ? "ready" : "test", current: status.inUse }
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
  ["niubiz", storeId],
  ["link-de-pago", storeId],
  ["configuracion-resumen", storeId],
  ["pagos-y-entregas", storeId],
]
