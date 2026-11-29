import { money } from "./lib/store"
import "maplibre-gl/dist/maplibre-gl.css"
import { EmptyState, ErrorState, LoadingState } from "@odentia/ui-patterns"
import { useQuery } from "@tanstack/react-query"
import { Truck } from "lucide-react"
import { LngLatBounds, Map as MapLibre, Marker, setWorkerUrl } from "maplibre-gl"
import worker from "maplibre-gl/dist/maplibre-gl-worker.mjs?url"
import { useEffect, useRef, useState } from "react"
import type { LiveCourier } from "../../api/src/couriers-live"
import { api } from "./lib/api"

setWorkerUrl(worker)
function CourierMap({
  rows,
  selected,
  choose,
}: {
  rows: LiveCourier[]
  selected: string | null
  choose: (id: string) => void
}) {
  const container = useRef<HTMLElement>(null)
  const map = useRef<MapLibre | null>(null)
  const fitted = useRef(false)
  useEffect(() => {
    if (!container.current) return
    try {
      map.current = new MapLibre({
        container: container.current,
        style: "https://tiles.openfreemap.org/styles/positron",
        locale: { "Map.Title": "Mapa de repartidores", "Map.Description": "Mapa de las entregas" },
        center: [-77.03, -12.05],
        zoom: 11,
      })
    } catch {
      return
    }
    return () => {
      map.current?.remove()
      map.current = null
    }
  }, [])
  useEffect(() => {
    const current = map.current
    if (!current) return
    const bounds = new LngLatBounds()
    const pins: Marker[] = []
    for (const row of rows) {
      if (row.id === selected)
        row.stops.forEach((stop, i) => {
          if (!stop.point) return
          const label = document.createElement("span")
          label.textContent = String(i + 1)
          label.className = "rounded-full bg-primary px-2 text-primary-foreground"
          pins.push(new Marker({ element: label }).setLngLat(stop.point).addTo(current))
          bounds.extend(stop.point)
        })
      if (row.lat === null || row.lng === null) continue
      const label = document.createElement("button")
      label.textContent = row.name
      label.type = "button"
      label.onclick = () => choose(row.id)
      label.className = "rounded-full border-2 bg-card px-2 py-1 text-xs font-bold shadow"
      if (row.pausedAt) label.style.borderColor = "#b45309"
      else if (row.recordedAt && Date.now() - Date.parse(row.recordedAt) > 180000)
        label.style.borderStyle = "dashed"
      pins.push(new Marker({ element: label }).setLngLat([row.lng, row.lat]).addTo(current))
      bounds.extend([row.lng, row.lat])
    }
    if (!bounds.isEmpty() && !fitted.current) {
      current.fitBounds(bounds, { padding: 40, maxZoom: 15, duration: 0 })
      fitted.current = true
    }
    return () => {
      for (const pin of pins) pin.remove()
    }
  }, [rows, selected, choose])
  return (
    <section
      ref={container}
      aria-label="Mapa de repartidores"
      className="h-72 overflow-hidden rounded-lg border lg:h-[60vh]"
    />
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
        <CourierMap rows={query.data} selected={selected} choose={choose} />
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
