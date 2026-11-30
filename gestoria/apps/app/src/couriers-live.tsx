import { EmptyState, ErrorState, LoadingState } from "@odentia/ui-patterns"
import { useQuery } from "@tanstack/react-query"
import { Truck } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import type { LiveCourier } from "../../api/src/couriers-live"
import {
  backgroundLoader,
  drawnProvinces,
  useDeliverySetup,
  useShapes,
} from "./delivery-settings/data"
import { api } from "./lib/api"
import { money } from "./lib/store"
import { courierPins } from "./map/courier-pins"
import { closeMap, type Engine, hasWebGL2, hostIn, openMap } from "./map/open"
import type { CourierView } from "./map/types"
import { COURIERS_HINT, MapBoundary, MapUnavailable } from "./map/unavailable"

/**
 * El mapa de «En la calle»: MapLibre y, en un equipo sin WebGL2 o donde no se puede armar, Leaflet
 * sobre los distritos y avenidas de la tienda. Sin ninguno, se dice y queda la lista.
 */
function CourierMap({
  storeId,
  rows,
  selected,
  choose,
}: {
  storeId: string
  rows: LiveCourier[]
  selected: string | null
  choose: (id: string) => void
}) {
  const container = useRef<HTMLDivElement>(null)
  const view = useRef<CourierView | null>(null)
  const fitted = useRef(false)
  // `undefined`: abriéndose; `null`: no se pudo con ninguno.
  const [engine, setEngine] = useState<Engine | null | undefined>(undefined)
  // El equipo le quitó WebGL2 a MapLibre: se vuelve a abrir sin él, con el mismo elegido.
  const [lost, setLost] = useState(false)
  useEffect(() => {
    const el = container.current
    if (!el) return
    let alive = true
    let opened: CourierView | null = null
    const onLost = () => {
      if (!alive) return
      view.current = null
      setEngine(undefined)
      setLost(true)
    }
    void openMap<HTMLDivElement, CourierView>({
      webgl2: lost ? () => false : hasWebGL2,
      maplibre: () =>
        import("./map/courier-maplibre").then(
          (m) => (host: HTMLElement) => m.createCouriers(host, onLost),
        ),
      leaflet: () => import("./map/courier-leaflet").then((m) => m.createCouriers),
      host: hostIn(el),
      alive: () => alive,
    }).then((result) => {
      if (!result) return
      if (result.engine) {
        opened = result.map
        view.current = opened
      }
      setEngine(result.engine)
    })
    return () => {
      alive = false
      view.current = null
      fitted.current = false
      closeMap(opened)
      el.replaceChildren()
    }
  }, [lost])
  useEffect(() => {
    const current = view.current
    if (!engine || !current) return
    const pins = courierPins(rows, selected, choose, Date.now())
    current.show(pins)
    if (pins.length && !fitted.current) {
      current.frame(pins.map((pin) => pin.point))
      fitted.current = true
    }
  }, [engine, rows, selected, choose])
  if (engine === null) return <MapUnavailable className="self-start" hint={COURIERS_HINT} />
  return (
    <section
      aria-label="Mapa de repartidores"
      className="flex min-w-0 flex-col gap-2"
      data-map={engine}
    >
      <div className="relative isolate h-72 overflow-hidden rounded-lg border lg:h-[60vh]">
        <div ref={container} className="size-full" />
        {engine ? null : (
          <div className="absolute inset-0 grid place-items-center">
            <LoadingState message="Abriendo el mapa" />
          </div>
        )}
      </div>
      {engine === "leaflet" ? <OwnBackground storeId={storeId} view={view} /> : null}
    </section>
  )
}

/** Sin mapa de calles: los distritos y avenidas de la tienda, pedidos solo cuando hacen falta. */
function OwnBackground({
  storeId,
  view,
}: {
  storeId: string
  view: { current: CourierView | null }
}) {
  const setup = useDeliverySetup(storeId)
  const codes = drawnProvinces(setup.data?.city ?? null)
  const version = setup.data?.geo.version ?? ""
  const shapes = useShapes(codes, version)
  const lines = useQuery({
    queryKey: ["geo", "fondo", version, ...codes],
    enabled: Boolean(version),
    staleTime: Number.POSITIVE_INFINITY,
    queryFn: backgroundLoader(codes, version),
  })
  useEffect(() => {
    if (shapes.data) view.current?.background(shapes.data, lines.data ?? null)
  }, [view, shapes.data, lines.data])
  const districts = Boolean(shapes.data?.features.length)
  return (
    // Debajo del mapa: encima taparía a un repartidor en el teléfono.
    <p className="text-xs text-muted-foreground">
      Sin el mapa de calles: se ven los repartidores y sus paradas
      {districts ? " sobre tus distritos" : ""}.
    </p>
  )
}

export default function CouriersLive({ storeId, timeZone }: { storeId: string; timeZone: string }) {
  const [selected, choose] = useState<string | null>(null)
  const query = useQuery({
    queryKey: ["couriers-live", storeId],
    queryFn: () => api<LiveCourier[]>(`/api/stores/${storeId}/dispatch/couriers-live`),
    refetchInterval: 20000,
    gcTime: 0,
  })
  if (query.isError) return <ErrorState error={query.error} onRetry={() => void query.refetch()} />
  if (!query.data) return <LoadingState message="Buscando repartidores" />
  if (!query.data.length)
    return (
      <EmptyState
        icon={Truck}
        title="Nadie está en la calle con tus pedidos"
        description="Cuando un repartidor salga con un pedido tuyo, aparecerá aquí."
      />
    )
  const time = (at: string) =>
    new Intl.DateTimeFormat("es-PE", { timeZone, hour: "numeric", minute: "2-digit" }).format(
      new Date(at),
    )
  return (
    <section className="grid gap-4 lg:grid-cols-[2fr_1fr]">
      {query.data.some((row) => row.lat !== null || row.stops.some((stop) => stop.point)) && (
        <MapBoundary hint={COURIERS_HINT} className="self-start">
          <CourierMap storeId={storeId} rows={query.data} selected={selected} choose={choose} />
        </MapBoundary>
      )}
      <ul className="divide-y">
        {query.data.map((row) => (
          <li key={row.id} className="py-3">
            <h2>
              <button
                type="button"
                className="min-h-11 font-semibold underline"
                aria-expanded={selected === row.id}
                onClick={() => choose(selected === row.id ? null : row.id)}
              >
                {row.name}
              </button>
            </h2>
            <p>
              {row.pausedAt
                ? `En pausa desde ${time(row.pausedAt)}${row.reason === "lunch" ? " · Almuerzo" : row.reason === "personal" ? " · Algo personal" : ""}`
                : !row.recordedAt
                  ? "No comparte su ubicación"
                  : Date.now() - Date.parse(row.recordedAt) > 180000
                    ? `Sin señal · último punto a las ${time(row.recordedAt)}`
                    : `En camino · visto a las ${time(row.recordedAt)}`}
            </p>
            <p>
              {row.stops.length} por entregar{" "}
              {row.stops.some((stop) => stop.zone) &&
                " · Zona: " +
                  [...new Set(row.stops.map((stop) => stop.zone).filter(Boolean))].join(", ")}
            </p>
            {row.batteryLow && <p>Batería baja</p>}
            {row.accuracy !== null && row.accuracy >= 100 && (
              <p>Ubicación aproximada · a unos {Math.round(row.accuracy)} m</p>
            )}
            {row.mocked && <p>Android indica que esta ubicación puede no ser real.</p>}
            {selected === row.id && (
              <>
                <ol className="list-decimal pl-6">
                  {row.stops.map((stop) => (
                    <li key={stop.code}>
                      {stop.code} · {stop.name} ·{" "}
                      {stop.charge === "paid"
                        ? "Pagado"
                        : stop.charge === "on_delivery"
                          ? `Cobrar ${money(stop.due, stop.currency)}`
                          : "Falta cobrar"}
                    </li>
                  ))}
                </ol>
                {row.phone && (
                  <a className="mr-3 inline-block py-2 underline" href={`tel:${row.phone}`}>
                    Llamar
                  </a>
                )}
              </>
            )}
            {row.lat !== null && row.lng !== null && (
              <a
                className="inline-block py-2 underline"
                target="_blank"
                rel="noreferrer"
                href={`https://www.google.com/maps/search/?api=1&query=${row.lat},${row.lng}`}
              >
                Abrir en Google Maps
              </a>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
