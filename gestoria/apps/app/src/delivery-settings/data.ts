import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useEffect, useState } from "react"
import { api } from "../lib/api"
import { HOME_KEY } from "../lib/home"
import type { DeliveryMethod, DeliveryZone, OpeningHours, ReadyIn } from "../lib/store"
import type { DeliverySetup, FailedTrip, LngLat, ZoneChange } from "../lib/zones"

/**
 * Lo que la pantalla de Entregas pide y guarda (lienzo «Entregas con un mapa real»). Todas las
 * direcciones de la API de Entregas están aquí, en un solo lugar.
 */

export const SETUP_KEY = (storeId: string) => ["pagos-y-entregas", storeId, "entregas"]
const LISTS_PREFIX = (storeId: string) => ["pagos-y-entregas", storeId]
const PREVIEW_KEY = (storeId: string) => ["entregas-sofi", storeId]

export const PATHS = {
  setup: (id: string) => `/api/stores/${id}/delivery`,
  method: (id: string, methodId?: string) =>
    methodId
      ? `/api/stores/${id}/delivery-methods/${methodId}`
      : `/api/stores/${id}/delivery-methods`,
  zones: (id: string, methodId: string) => `/api/stores/${id}/delivery-methods/${methodId}/zones`,
  slots: (id: string) => `/api/stores/${id}/time-slots`,
  shipFrom: (id: string) => `/api/stores/${id}/delivery/ship-from`,
  proposal: (id: string) => `/api/stores/${id}/delivery/proposal`,
  confirm: (id: string) => `/api/stores/${id}/delivery/proposal/confirm`,
  rules: (id: string) => `/api/stores/${id}/delivery/rules`,
  preview: (id: string) => `/api/stores/${id}/delivery/preview`,
  try: (id: string) => `/api/stores/${id}/delivery/try`,
  districts: (code: string, version: string) =>
    `/api/geo/provinces/${code}/districts?v=${encodeURIComponent(version)}`,
  background: (code: string, version: string) =>
    `/api/geo/provinces/${code}/background?v=${encodeURIComponent(version)}`,
  peru: () => "/api/geo/districts",
}

export interface DistrictFeature {
  type: "Feature"
  /** u: UBIGEO · n: nombre · c: dónde va su nombre · k: su plaza (capital). */
  properties: { u: string; n: string; c: LngLat; k: LngLat }
  geometry: { type: "MultiPolygon"; coordinates: LngLat[][][] }
}
export interface DistrictCollection {
  type: "FeatureCollection"
  features: DistrictFeature[]
}
export interface LineCollection {
  type: "FeatureCollection"
  features: unknown[]
}

export function useDeliverySetup(storeId: string) {
  return useQuery({
    queryKey: SETUP_KEY(storeId),
    queryFn: () => api<DeliverySetup>(PATHS.setup(storeId)),
  })
}

/** Las formas de los distritos de unas provincias: cambian solo con una versión nueva de los datos. */
export function useShapes(codes: string[], version: string) {
  return useQuery({
    queryKey: ["geo", "distritos", version, ...codes],
    enabled: Boolean(version),
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: async (): Promise<DistrictCollection> => {
      const parts = await Promise.all(
        codes.map((code) => api<DistrictCollection>(PATHS.districts(code, version))),
      )
      return { type: "FeatureCollection", features: parts.flatMap((part) => part.features) }
    },
  })
}

/** Las provincias que se dibujan de una ciudad (ninguna si va por anillos). */
export const drawnProvinces = (city: { provinces: { code: string }[]; rings: boolean } | null) =>
  city && !city.rings ? city.provinces.map((p) => p.code) : []

/** El fondo propio del mapa, solo si no llega el de OpenFreeMap. */
export function backgroundLoader(codes: string[], version: string) {
  return async (): Promise<LineCollection | null> => {
    if (codes.length === 0) return null
    const parts = await Promise.all(
      codes.map((code) => api<LineCollection>(PATHS.background(code, version)).catch(() => null)),
    )
    return { type: "FeatureCollection", features: parts.flatMap((part) => part?.features ?? []) }
  }
}

/** Después de guardar: Entregas, lo que falta en Configuración y lo que dice Sofi. */
export function useRefresh(storeId: string) {
  const queryClient = useQueryClient()
  return async () => {
    await queryClient.invalidateQueries({ queryKey: LISTS_PREFIX(storeId) })
    await queryClient.invalidateQueries({ queryKey: ["cobros-al-recibir", storeId] })
    await queryClient.invalidateQueries({ queryKey: ["configuracion-resumen", storeId] })
    await queryClient.invalidateQueries({ queryKey: HOME_KEY(storeId) })
    await queryClient.invalidateQueries({ queryKey: PREVIEW_KEY(storeId) })
  }
}

/** Guarda una forma de entrega entera: nueva (POST) o la que ya está (PATCH). */
export function useSaveMethod(storeId: string) {
  return useMutation({
    mutationFn: ({ id, body }: { id: string | null; body: Record<string, unknown> }) =>
      id
        ? api(PATHS.method(storeId, id), { method: "PATCH", body })
        : api(PATHS.method(storeId), { method: "POST", body }),
  })
}

/** Guarda una sola zona del reparto (o mueve un distrito), sobre lo guardado ahora. */
export function useZoneChange(storeId: string, methodId: string) {
  return useMutation({
    mutationFn: (body: ZoneChange) =>
      api(PATHS.zones(storeId, methodId), { method: "PATCH", body }),
  })
}

export interface ProposedZone extends Omit<DeliveryZone, "priceCents"> {
  priceCents: number | null
  maxKm: number
}
export interface Proposal {
  home: { code: string; name: string } | null
  /** Las franjas que se suman a la tienda (solo si no tiene ninguna). */
  addsSlots: { start: number; end: number }[]
  city: { name: string | null; provinces: { code: string; name: string }[]; rings: boolean }
  rings: boolean
  zones: ProposedZone[]
  outside: { code: string; name: string; km: number }[]
}

/* ------------------------------------------------------------------- lo que dice Sofi */

export type Adjust =
  | { kind: "rules" | "pickup" | "agency" | "slots" }
  | { kind: "zone"; zone: string }
  | { kind: "district"; district: string }

export type Topic =
  | "price"
  | "when"
  | "free"
  | "pay_on_delivery"
  | "not_home"
  | "pickup"
  | "agency"
  | "no_delivery"

export interface Answer {
  question: string
  topic: Topic
  text: string
  why: { text: string; adjust?: Adjust; label?: string }[]
}

export interface Preview {
  samples: { topic: Topic; question: string }[]
  answers: Answer[]
}

/** Lo que se está escribiendo en un cajón: Sofi lo dice como quedaría, sin guardar. */
export interface Draft {
  rules?: {
    failedTrip: FailedTrip
    freeFromCents: number | null
    freeZones: string[]
    payZones: string[]
  }
  pickup?: {
    isActive: boolean
    details: string
    openingHours: OpeningHours[]
    readyIn: ReadyIn | null
    acceptsPayOnDelivery: boolean
  }
  agency?: {
    isActive: boolean
    agencies: string[]
    freight: "on_pickup" | "upfront" | null
    freightCents: number | null
    cost: "free" | "fixed" | "negotiated"
    priceCents: number | null
    eta: string
  }
  slots?: { slots: { start: number; end: number }[]; byZone: Record<string, string[]> }
}

/** El mismo valor, medio segundo después de que deja de cambiar: no pregunta en cada tecla. */
export function useSettled<T>(value: T, ms = 400): T {
  const [settled, setSettled] = useState(value)
  const key = JSON.stringify(value)
  // biome-ignore lint/correctness/useExhaustiveDependencies: cambia cuando cambia su contenido
  useEffect(() => {
    const t = window.setTimeout(() => setSettled(value), ms)
    return () => window.clearTimeout(t)
  }, [key, ms])
  return settled
}

/** Lo que responde Sofi, con lo guardado o con un borrador encima. */
export function usePreview(
  storeId: string,
  input: { questions?: string[]; draft?: Draft },
  enabled = true,
) {
  const settled = useSettled(input)
  return useQuery({
    queryKey: [...PREVIEW_KEY(storeId), JSON.stringify(settled)],
    enabled,
    placeholderData: (previous) => previous,
    queryFn: () => api<Preview>(PATHS.preview(storeId), { method: "POST", body: settled }),
  })
}

export interface TryResult {
  ok: true
  point: LngLat
  opened: boolean
  km: number | null
  district: { code: string; name: string } | null
  corrected: boolean
  elsewhere: string | null
  near: { code: string; name: string } | null
  rings: boolean
  zone: {
    name: string
    index: number
    priceCents: number
    lead: DeliveryZone["lead"]
    cutoff: number | null
    weekdays: number[]
    slots: { start: number; end: number }[]
    payOnDelivery: boolean
    zonePayOnDelivery?: boolean
    freeFromCents: number | null
    dayText: string
  } | null
  onDelivery: {
    ok: boolean
    code: string | null
    rule: string | null
    policyEnabled: boolean
    maxCents: number | null
    onlyReturning: boolean
  }
  notHere: boolean
  offers: { pickup: string | null; agency: string | null }
  googleMaps: string
  currency: string
  slotText: string | null
}

export function tryAddress(
  storeId: string,
  body: { text?: string; point?: LngLat; district?: string },
) {
  return api<TryResult | { ok: false; message: string }>(PATHS.try(storeId), {
    method: "POST",
    body,
  })
}

/** El reparto por zona de la tienda (el primero), el recojo y la agencia. */
export function partsOf(deliveries: DeliveryMethod[]) {
  const fleet =
    deliveries.find((d) => d.type === "DeliveryModeOwnFleet" && d.cost === "by_zone") ??
    deliveries.find((d) => d.type === "DeliveryModeOwnFleet") ??
    null
  const pickup = deliveries.find((d) => d.type === "OnSitePickup") ?? null
  const agency = deliveries.find((d) => d.type === "ParcelService") ?? null
  const others = deliveries.filter((d) => d !== fleet && d !== pickup && d !== agency)
  return { fleet, pickup, agency, others }
}
