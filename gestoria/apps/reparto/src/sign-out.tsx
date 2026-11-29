import { authClient, forgetToken, hasSession } from "@gestoria/sign-in/account"
import { useEffect, useReducer, useState } from "react"
import { forgetNativeNotices, native } from "./android-tools"
import { stopTrip } from "./trip"

const PENDING = "reparto.sign-out-pending"
export function beginAndroidSignOut() {
  localStorage.setItem(PENDING, "1")
  native("disable-notices")
  native("location-stop")
  window.location.replace("/login")
}

export const pendingSignOut = () =>
  Boolean(window.ReactNativeWebView && localStorage.getItem(PENDING))

/** Hasta confirmar la salida, ni recargar ni volver atrás abre los pedidos de la cuenta anterior. */
export function PendingSignOut() {
  const [retry, setRetry] = useReducer((n: number) => n + 1, 0)
  const [waiting, setWaiting] = useState(false)
  useEffect(() => {
    if (retry && !pendingSignOut()) return
    let current = true
    async function finish() {
      setWaiting(false)
      try {
        native("disable-notices")
        native("location-stop")
        if (await hasSession()) {
          await stopTrip()
          await forgetNativeNotices()
          const result = await authClient.signOut()
          if (result.error) throw new Error("Falta confirmar la salida.")
        }
        localStorage.removeItem("reparto.notice-token")
        localStorage.removeItem("reparto.trip-mode")
        forgetToken()
        localStorage.removeItem(PENDING)
        window.location.replace("/login")
      } catch {
        if (current) setWaiting(true)
      }
    }
    void finish()
    const online = () => setRetry()
    window.addEventListener("online", online)
    return () => {
      current = false
      window.removeEventListener("online", online)
    }
  }, [retry])
  return (
    <main className="mx-auto max-w-sm p-6" aria-live="polite">
      <h1 className="text-xl font-semibold">Cerrando tu sesión</h1>
      {waiting && (
        <>
          <p>
            Tu reparto está cerrado en este celular. Falta conexión para confirmar la salida de tu
            cuenta.
          </p>
          <button type="button" className="min-h-11 underline" onClick={() => setRetry()}>
            Volver a intentar
          </button>
        </>
      )}
    </main>
  )
}
