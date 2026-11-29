import { api } from "@gestoria/sign-in/api"
import { useQuery } from "@tanstack/react-query"
import { useEffect, useRef, useState } from "react"
import { native } from "./android-tools"
import type { CourierDay } from "./lib/api"

type Mode = "other" | "ask" | "off" | "on" | "paused"
const BUILD = Number(/GestoriaReparto\/(\d+)/.exec(navigator.userAgent)?.[1] ?? 0)
const MODE = "reparto.trip-mode"
function deviceId() {
  const saved = localStorage.getItem("reparto.device")
  if (saved) return saved
  const id = crypto.randomUUID()
  localStorage.setItem("reparto.device", id)
  return id
}
async function change(action: "start" | "refresh" | "end" | "pause" | "resume", reason = "none") {
  return api<{ active: boolean; token?: string; expires?: string; stores?: string[] }>(
    "/api/courier/trip",
    { method: "POST", body: { action, device: deviceId(), version: BUILD, reason } },
  )
}
export async function stopTrip() {
  if (!window.ReactNativeWebView) return
  native("location-stop")
  localStorage.removeItem(MODE)
  await change("end")
}

export function TripBanner({ days }: { days: CourierDay[] }) {
  const stores = days
    .filter((d) => d.orders.some((o) => o.step === "on_the_way" && o.trip !== "agency"))
    .map((d) => d.store.name)
  const names = stores.join(" y ")
  const [online, setOnline] = useState(navigator.onLine)
  useEffect(() => {
    const update = () => setOnline(navigator.onLine)
    window.addEventListener("online", update)
    window.addEventListener("offline", update)
    return () => {
      window.removeEventListener("online", update)
      window.removeEventListener("offline", update)
    }
  }, [])
  const [mode, setMode] = useState<Mode>(() => (localStorage.getItem(MODE) as Mode) || "ask")
  const [confirm, setConfirm] = useState(false)
  const [reason, setReason] = useState("none")
  const [error, setError] = useState("")
  const [busy, setBusy] = useState(false)
  const prev = useRef(names)
  const confirmed = days.some((d) => d.orders.some((o) => o.step === "on_the_way"))
  const state = useQuery({
    queryKey: ["trip-state", window.ReactNativeWebView ? deviceId() : null],
    enabled: !!window.ReactNativeWebView && confirmed,
    queryFn: () => api<{ mode: Mode }>(`/api/courier/trip/status?device=${deviceId()}`),
    refetchInterval: 20000,
    refetchOnMount: "always",
  })
  useEffect(() => {
    if (state.data?.mode === "other" || (mode === "on" && state.data?.mode === "off")) {
      native("location-stop")
      save(state.data.mode)
    }
  }, [state.dataUpdatedAt])
  useEffect(() => {
    if (mode === "on" && state.data?.mode === "on" && window.ReactNativeWebView)
      native("location-check")
  }, [mode, state.dataUpdatedAt])
  function save(next: Mode) {
    localStorage.setItem(MODE, next)
    setMode(next)
  }
  async function start(refresh = false) {
    setBusy(true)
    setError("")
    try {
      const trip = await change(refresh ? "refresh" : mode === "paused" ? "resume" : "start")
      if (trip.active) {
        native("location-start", trip)
        save("on")
      } else
        setError("Tu salida está pendiente. Podrás activar la ubicación cuando llegue a la tienda.")
    } catch {
      native("location-stop")
      save("off")
      setError("No pudimos activar tu ubicación. Tus entregas siguen disponibles.")
    } finally {
      setBusy(false)
    }
  }
  useEffect(() => {
    if (!window.ReactNativeWebView) return
    function receive(event: Event) {
      if (!(event instanceof MessageEvent) || (event.origin && event.origin !== location.origin))
        return
      let data
      try {
        data = JSON.parse(String(event.data))
      } catch {
        return
      }
      if (data.type === "location-permission") {
        if (data.granted) void start()
        else save("off")
      }
      if (data.type === "location-missing" && mode === "on" && state.data?.mode === "on") {
        native("interrupted")
        void start(true)
      }
      if (data.type === "location-failed") {
        save("off")
        setError("Tu celular dejó de compartir. Puedes volver a activarlo.")
      }
    }
    document.addEventListener("message", receive)
    return () => document.removeEventListener("message", receive)
  })
  useEffect(() => {
    if (!window.ReactNativeWebView || names === prev.current) return
    prev.current = names
    if (!names && (mode === "on" || mode === "paused")) {
      void stopTrip().catch(() => undefined)
      setMode("ask")
    } else if (names && mode === "on") void start(true)
  }, [names, mode])
  if (!window.ReactNativeWebView || !names) return null
  return (
    <section aria-live="polite" className="border-b bg-card px-4 py-2 text-sm">
      {mode === "on" ? (
        <>
          <p>
            {online
              ? `${names} ve dónde estás hasta tu última entrega.`
              : "Sin señal. La tienda ve tu último punto."}
          </p>
          {confirm ? (
            <>
              <p>¿Pausar tu ubicación? La tienda verá tu último punto y la hora.</p>
              <label>
                Motivo{" "}
                <select value={reason} onChange={(e) => setReason(e.target.value)}>
                  <option value="none">Prefiero no decir</option>
                  <option value="lunch">Almuerzo</option>
                  <option value="personal">Algo personal</option>
                </select>
              </label>
              <button
                type="button"
                className="min-h-11 px-2 underline"
                onClick={async () => {
                  native("location-stop", { paused: true })
                  save("paused")
                  setConfirm(false)
                  try {
                    await change("pause", reason)
                  } catch {
                    setError("Dejaste de enviar puntos. Sin señal, la tienda aún no ve la pausa.")
                  }
                }}
              >
                Confirmar pausa
              </button>
              <button type="button" onClick={() => setConfirm(false)}>
                Seguir compartiendo
              </button>
            </>
          ) : (
            <button type="button" className="min-h-11 underline" onClick={() => setConfirm(true)}>
              Pausar
            </button>
          )}
        </>
      ) : (
        <>
          <p>
            {mode === "paused"
              ? "Tu ubicación está en pausa."
              : mode === "other"
                ? "Compartes desde otro celular."
                : mode === "off"
                  ? "No compartes tu ubicación."
                  : `Mientras llevas sus pedidos, ${names} puede ver tu ubicación. Puedes pausarla cuando quieras.`}
          </p>
          <button
            type="button"
            className="min-h-11 underline"
            disabled={busy}
            onClick={() => native("location-permission")}
          >
            {mode === "paused" ? "Reanudar" : "Activar ubicación"}
          </button>
          {mode === "ask" && (
            <button type="button" className="min-h-11 px-3" onClick={() => save("off")}>
              Ahora no
            </button>
          )}
        </>
      )}
      {error && <p role="status">{error}</p>}
    </section>
  )
}
