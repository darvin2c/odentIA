import { ApiError } from "@gestoria/sign-in/api"
import { Field, FieldContent, FieldDescription, FieldLabel } from "@odentia/ui"
import { Switch } from "@odentia/ui/components/switch"
import {
  isAppleMobile,
  notificationPermission,
  PushBlockedError,
  pushSupport,
  subscribePermission,
} from "@odentia/ui-patterns"
import { BellRing, Share } from "lucide-react"
import { useCallback, useEffect, useState } from "react"
import { device } from "./lib/notices"

/** Cómo está este celular. */
type DeviceState =
  | "cargando"
  | "apagado"
  | "activado"
  | "bloqueado"
  | "no-compatible"
  | "instalar-en-iphone"
  | "sin-revisar"

/**
 * «Avisos en este celular» (ADR 0247): «Tienda te asignó 3 entregas para mañana», cuando te
 * cambian o te quitan una. Se piden con un toque (el navegador pregunta la primera vez) y se apagan
 * con el mismo. Sin las claves del servidor no se ofrecen: la tarjeta no sale. Vale para todas tus
 * tiendas, solo en este celular.
 */
export function NoticesCard() {
  const [available, setAvailable] = useState(false)
  const [state, setState] = useState<DeviceState>("cargando")
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)

  const read = useCallback(async () => {
    const support = pushSupport()
    if (support !== "listo") return setState(support)
    // Sin claves en el servidor no se ofrece nada ni se pide el permiso del navegador.
    if (!(await device.available())) return setAvailable(false)
    setAvailable(true)
    if (notificationPermission() === "denied") return setState("bloqueado")
    setState((await device.active()) ? "activado" : "apagado")
  }, [])

  useEffect(() => {
    let alive = true
    const load = () =>
      read()
        .then(() => alive && setProblem(null))
        .catch(() => {
          if (!alive) return
          setAvailable(true)
          setState("sin-revisar")
          setProblem("No pudimos revisar tus avisos. Lo intentamos otra vez al volver la conexión.")
        })
    void load()
    const stop = subscribePermission(() => void load())
    const back = () => void load()
    window.addEventListener("online", back)
    return () => {
      alive = false
      stop()
      window.removeEventListener("online", back)
    }
  }, [read])

  // iPhone sin instalar se explica aunque aún no se haya preguntado al servidor.
  if (!available && state !== "instalar-en-iphone") return null

  const turn = async (on: boolean) => {
    setBusy(true)
    setProblem(null)
    try {
      if (!on) {
        await device.disable()
        setState("apagado")
        return
      }
      const result = await device.enable()
      if (result === "granted") setState("activado")
      else if (result === "denied") setState("bloqueado")
      else if (result === "no-disponible") setAvailable(false)
      // `default`: cerró la pregunta sin decidir; queda apagado y puede volver a intentar.
    } catch (error) {
      setProblem(
        error instanceof PushBlockedError
          ? "El navegador no dejó activar los avisos aquí. Pasa en una ventana privada: ábrelo en una ventana normal."
          : error instanceof ApiError && error.status === 409
            ? error.message
            : on
              ? "No pudimos activar los avisos. Revisa la conexión y vuelve a intentar."
              : "No pudimos apagar los avisos. Vuelve a intentar.",
      )
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="flex flex-col gap-3 rounded-xl border bg-card p-4">
      <b className="flex items-center gap-2 text-[15px]">
        <BellRing className="size-4" aria-hidden />
        Avisos en este celular
      </b>
      {state === "instalar-en-iphone" ? (
        <p className="text-sm text-muted-foreground">
          En iPhone los avisos llegan a la app que está en tu pantalla de inicio: en Safari toca
          Compartir{" "}
          <Share
            aria-label="(el cuadrado con la flecha)"
            className="inline size-4 align-text-bottom"
          />{" "}
          y luego «Agregar a inicio». Ábrela desde ese ícono y activa los avisos.
        </p>
      ) : state === "no-compatible" ? (
        <p className="text-sm text-muted-foreground">
          Este navegador no puede mostrar avisos. Prueba con Chrome en Android.
        </p>
      ) : (
        <Field orientation="horizontal">
          <Switch
            id="avisos-reparto"
            checked={state === "activado"}
            disabled={busy || state === "cargando" || state === "bloqueado"}
            onCheckedChange={(on) => void turn(on)}
          />
          <FieldContent>
            <FieldLabel htmlFor="avisos-reparto" className="min-h-11 items-center">
              {state === "activado" ? "Avisos activados" : "Avisarme de mis entregas"}
            </FieldLabel>
            <FieldDescription>
              Te avisamos cuando una tienda te asigna entregas, te cambia una o te la quita. Puedes
              apagarlos cuando quieras.
            </FieldDescription>
          </FieldContent>
        </Field>
      )}
      {state === "bloqueado" ? (
        <p className="text-sm text-muted-foreground">
          {isAppleMobile()
            ? "Este celular los tiene bloqueados. Ábrelos en Ajustes › Notificaciones › gestorIA Reparto."
            : "El navegador los tiene bloqueados. Toca el ícono a la izquierda de la dirección › Notificaciones › Permitir."}
        </p>
      ) : null}
      {problem ? (
        <p role="alert" className="text-sm text-destructive">
          {problem}
        </p>
      ) : null}
    </section>
  )
}
