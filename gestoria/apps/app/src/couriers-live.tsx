import "maplibre-gl/dist/maplibre-gl.css"
import { ErrorState, LoadingState, EmptyState } from "@odentia/ui-patterns"
import { useQuery } from "@tanstack/react-query"
import { Truck } from "lucide-react"
import { LngLatBounds, Map, Marker, setWorkerUrl } from "maplibre-gl"
import worker from "maplibre-gl/dist/maplibre-gl-worker.mjs?url"
import { useEffect, useRef } from "react"
import type { LiveCourier } from "../../api/src/couriers-live"
import { api } from "./lib/api"

setWorkerUrl(worker)
function CourierMap({rows}: {rows: LiveCourier[]}) {
  const container = useRef<HTMLDivElement>(null)
  const map = useRef<Map|null>(null)
  const fitted = useRef(false)
  useEffect(()=>{
    if (!container.current) return
    try {map.current=new Map({container:container.current,style:"https://tiles.openfreemap.org/styles/positron",
      center:[-77.03,-12.05],zoom:11})} catch {return}
    return ()=>{map.current?.remove();map.current=null}
  },[])
  useEffect(()=>{
    const current=map.current
    if (!current) return
    const bounds=new LngLatBounds()
    const pins:Marker[]=[]
    for (const row of rows) {
      if (row.lat===null || row.lng===null) continue
      const label=document.createElement("span")
      label.textContent=row.name
      label.className="rounded-full border bg-card px-2 py-1 text-xs font-bold shadow"
      pins.push(new Marker({element:label}).setLngLat([row.lng,row.lat]).addTo(current))
      bounds.extend([row.lng,row.lat])
    }
    if (!bounds.isEmpty() && !fitted.current) {current.fitBounds(bounds,{padding:40,maxZoom:15,duration:0});fitted.current=true}
    return ()=>pins.forEach(pin=>pin.remove())
  },[rows])
  return <div ref={container} aria-label="Mapa de repartidores" className="h-72 overflow-hidden rounded-lg border lg:h-[60vh]" />
}
export default function CouriersLive({storeId,timeZone}:{storeId:string;timeZone:string}) {
  const query=useQuery({queryKey:["couriers-live",storeId],
    queryFn:()=>api<LiveCourier[]>(`/api/stores/${storeId}/dispatch/couriers-live`),refetchInterval:20000,gcTime:0})
  if (query.isError) return <ErrorState error={query.error} onRetry={()=>void query.refetch()} />
  if (!query.data) return <LoadingState message="Buscando repartidores" />
  if (!query.data.length) return <EmptyState icon={Truck} title="Nadie está en la calle con tus pedidos"
    description="Cuando un repartidor salga con un pedido tuyo, aparecerá aquí." />
  const time=(at:string)=>new Intl.DateTimeFormat("es-PE",{timeZone,hour:"numeric",minute:"2-digit"}).format(new Date(at))
  return <section className="grid gap-4 lg:grid-cols-[2fr_1fr]">
    <CourierMap rows={query.data}/>
    <ul className="divide-y">{query.data.map(row=><li key={row.id} className="py-3">
      <h2 className="font-semibold">{row.name}</h2>
      <p>{row.pausedAt ? `En pausa desde ${time(row.pausedAt)}${row.reason==="lunch"?" · Almuerzo":row.reason==="personal"?" · Algo personal":""}` :
      !row.recordedAt ? "No comparte" : Date.now()-Date.parse(row.recordedAt)>180000 ?
      `Sin señal · último punto a las ${time(row.recordedAt)}` : `En camino · visto a las ${time(row.recordedAt)}`}</p>
      <p>{row.remaining} por entregar{row.zones?.length ? " · "+row.zones.join(", ") : ""}</p>
      {row.lat!==null && row.lng!==null && <a className="inline-block py-2 underline" target="_blank" rel="noreferrer"
        href={`https://www.google.com/maps/search/?api=1&query=${row.lat},${row.lng}`}>Abrir en Google Maps</a>}
    </li>)}</ul>
  </section>
}
