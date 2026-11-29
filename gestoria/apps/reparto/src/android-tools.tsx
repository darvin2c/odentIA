import { api, API_URL } from "@gestoria/sign-in/api"
import { useQuery } from "@tanstack/react-query"
import { useEffect, useState } from "react"

declare global {
  interface Window { ReactNativeWebView?: { postMessage(message: string): void } }
}

export const native = (type: string, fields: Record<string, unknown> = {}) =>
  window.ReactNativeWebView?.postMessage(JSON.stringify({type, ...fields}))

export async function forgetNativeNotices() {
  const token = localStorage.getItem("reparto.notice-token")
  if (token) {
    native("disable-notices")
    localStorage.removeItem("reparto.notice-token")
    await api("/api/courier/native-device", {method: "DELETE", body: {token}})
  }
}

export function AndroidTools() {
  const build = Number(/GestoriaReparto\/(\d+)/.exec(navigator.userAgent)?.[1] ?? 0)
  const [status, setStatus] = useState("")
  const [registered, setRegistered] = useState(() => Boolean(localStorage.getItem("reparto.notice-token")))
  const version = useQuery({
    queryKey: ["native-release"], enabled: !!window.ReactNativeWebView,
    queryFn: async () => {
      const res = await fetch(`${API_URL}/api/courier/app-version`)
      if (!res.ok) throw new Error("No pudimos comprobar la versión.")
      return await res.json() as {latest: number; minimum: number; notices: boolean; notes: string; url: string | null}
    },
  })
  useEffect(() => {
    if (!window.ReactNativeWebView) return
    if (localStorage.getItem("reparto.notice-token")) native("refresh-notices")
    const receive = (event: Event) => {
      if (!(event instanceof MessageEvent) || (event.origin && event.origin !== window.location.origin)) return
      let data
      try { data = JSON.parse(String(event.data)) } catch { return }
      if (data.type !== "notice-token" || typeof data.token !== "string") return
      void api<{active: boolean}>("/api/courier/native-device", {method: "POST", body: {token: data.token}})
        .then(({active}) => { if (active) {localStorage.setItem("reparto.notice-token", data.token); setRegistered(true)} })
        .catch(() => setStatus("No pudimos activar los avisos."))
    }
    document.addEventListener("message", receive)
    return () => document.removeEventListener("message", receive)
  }, [])
  if (!window.ReactNativeWebView) return null
  return <>
    {version.data?.url && version.data.latest > build && <section className="rounded-lg border p-3">
      <p>{version.data.minimum > build ? "Tu app es antigua y ya no comparte tu ubicación." : "Hay una versión nueva de Reparto."}</p>
      <p>{version.data.notes}</p>
      <button className="min-h-11 underline" onClick={() => native("update")}>Actualizar</button>
    </section>}
    {version.data?.notices && !registered && <button className="min-h-11 underline" onClick={() => native("enable-notices")}>Activar avisos de entregas</button>}
    {status && <p role="status">{status}</p>}
  </>
}
