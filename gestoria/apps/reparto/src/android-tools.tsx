import { API_URL, api } from "@gestoria/sign-in/api"
import { useQuery } from "@tanstack/react-query"
import { useEffect, useState } from "react"

declare global {
  interface Window {
    ReactNativeWebView?: { postMessage(message: string): void }
  }
}

export const native = (type: string, fields: Record<string, unknown> = {}) =>
  window.ReactNativeWebView?.postMessage(JSON.stringify({ type, ...fields }))

export async function forgetNativeNotices() {
  const token = localStorage.getItem("reparto.notice-token")
  if (token) {
    native("disable-notices")
    await api("/api/courier/native-device", { method: "DELETE", body: { token } })
    localStorage.removeItem("reparto.notice-token")
  }
}

export function AndroidTools({ profile = false }: { profile?: boolean }) {
  const android = /Android/i.test(navigator.userAgent)
  const iphone = /iPhone/i.test(navigator.userAgent)
  const [dismissed, setDismissed] = useState(() =>
    Number(localStorage.getItem("reparto.android-offer") ?? 0),
  )
  const [later, setLater] = useState(() => Boolean(localStorage.getItem("reparto.notice-later")))
  const build = Number(/GestoriaReparto\/(\d+)/.exec(navigator.userAgent)?.[1] ?? 0)
  const [status, setStatus] = useState("")
  const [registered, setRegistered] = useState(() =>
    Boolean(localStorage.getItem("reparto.notice-token")),
  )
  const version = useQuery({
    queryKey: ["native-release"],
    enabled: !!window.ReactNativeWebView || android,
    queryFn: async () => {
      const res = await fetch(`${API_URL}/api/courier/app-version`)
      if (!res.ok) throw new Error("No pudimos comprobar la versión.")
      return (await res.json()) as {
        latest: number
        minimum: number
        notices: boolean
        notes: string
        url: string | null
      }
    },
  })
  useEffect(() => {
    if (!window.ReactNativeWebView) return
    if (localStorage.getItem("reparto.notice-token")) native("refresh-notices")
    const receive = (event: Event) => {
      if (
        !(event instanceof MessageEvent) ||
        (event.origin && event.origin !== window.location.origin)
      )
        return
      let data
      try {
        data = JSON.parse(String(event.data))
      } catch {
        return
      }
      if (data.type !== "notice-token" || typeof data.token !== "string") return
      void api<{ active: boolean; device?: string }>("/api/courier/native-device", {
        method: "POST",
        body: { token: data.token },
      })
        .then(({ active, device }) => {
          if (active && device) {
            native("bind-notices", { device })
            localStorage.setItem("reparto.notice-token", data.token)
            setRegistered(true)
          }
        })
        .catch(() => setStatus("No pudimos activar los avisos."))
    }
    document.addEventListener("message", receive)
    return () => document.removeEventListener("message", receive)
  }, [])
  if (!window.ReactNativeWebView) {
    const hide = () => {
      const now = Date.now()
      localStorage.setItem("reparto.android-offer", String(now))
      setDismissed(now)
    }
    if (iphone && (profile || !dismissed))
      return (
        <div className="p-3">
          En iPhone puedes repartir desde la web. Tu tienda ve tus entregas y no recibe tu
          ubicación.{" "}
          {!profile && (
            <button type="button" className="underline" onClick={hide}>
              Entendido
            </button>
          )}
        </div>
      )
    if (android && version.data?.url && (profile || Date.now() - dismissed > 7 * 86400000))
      return (
        <div className="p-3">
          <a className="underline" href="/android">
            Instalar Reparto para compartir mi ubicación
          </a>
          {!profile && (
            <button type="button" className="ml-3 underline" onClick={hide}>
              Ahora no
            </button>
          )}
        </div>
      )
    return null
  }
  return (
    <>
      {version.data?.url && version.data.latest > build && (
        <section className="rounded-lg border p-3">
          <p>
            {version.data.minimum > build
              ? "Tu app es antigua y ya no comparte tu ubicación."
              : "Hay una versión nueva de Reparto."}
          </p>
          <p>{version.data.notes}</p>
          <button type="button" className="min-h-11 underline" onClick={() => native("update")}>
            Actualizar
          </button>
        </section>
      )}
      {version.data?.notices && !registered && (profile || !later) && (
        <div>
          <button
            type="button"
            className="min-h-11 underline"
            onClick={() => native("enable-notices")}
          >
            Activar avisos de entregas
          </button>
          {!profile && (
            <button
              type="button"
              className="ml-3 underline"
              onClick={() => {
                localStorage.setItem("reparto.notice-later", "1")
                setLater(true)
              }}
            >
              Ahora no
            </button>
          )}
        </div>
      )}
      {profile && registered && (
        <button
          type="button"
          onClick={async () => {
            await forgetNativeNotices()
            setRegistered(false)
          }}
        >
          Apagar avisos de entregas
        </button>
      )}
      {status && <p role="status">{status}</p>}
    </>
  )
}
