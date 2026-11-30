import { Image as MovingImage } from "expo-image"
import { useEffect, useRef, useState } from "react"
import { AccessibilityInfo, View } from "react-native"
import Svg, { Defs, RadialGradient, Rect, Stop } from "react-native-svg"
import { Action, T } from "./controls"

/** El ámbar claro sobre la tinta. */
const SLOW_COLOR = "#fde68a"
/** Desde aquí se dice que está tardando y se ofrece volver a intentar. */
export const SLOW_MS = 8_000
/** Cada cuánto vuelve a probar sola la pantalla sin conexión. */
export const RETRY_MS = 8_000

/** «Reducir movimiento» del celular; quieto hasta saberlo. */
export function useStill(): boolean {
  const [still, setStill] = useState(true)
  useEffect(() => {
    let alive = true
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((reduce) => alive && setStill(reduce))
      .catch(() => undefined)
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", (reduce) => setStill(reduce))
    return () => {
      alive = false
      sub.remove()
    }
  }, [])
  return still
}

/** Sofi en su moto (quieta si el celular reduce el movimiento), con un halo sobre la tinta. */
export function Scooter() {
  const still = useStill()
  return (
    <View style={{ alignSelf: "stretch", aspectRatio: 4 / 3 }}>
      <Svg accessible={false} style={{ position: "absolute", top: 0, left: 0, right: 0, bottom: 0 }} width="100%" height="100%">
        <Defs>
          <RadialGradient id="halo" cx="50%" cy="50%" r="50%">
            <Stop offset="0" stopColor="#ffffff" stopOpacity={0.17} />
            <Stop offset="1" stopColor="#ffffff" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect x={0} y={0} width="100%" height="100%" fill="url(#halo)" />
      </Svg>
      <MovingImage
        // Al saber si se reduce el movimiento se vuelve a montar: `autoplay` solo vale al empezar.
        key={still ? "still" : "moving"}
        source={require("./assets/sofi-moto.webp")}
        autoplay={!still}
        contentFit="contain"
        accessible={false}
        style={{ width: "100%", height: "100%" }}
      />
    </View>
  )
}

/** Mientras llega lo del servidor y no hay nada guardado que mostrar. Va sobre fondo de tinta. */
export function Waiting({ onRetry }: { onRetry: () => void }) {
  const [slow, setSlow] = useState(false)
  const [turn, setTurn] = useState(0)
  useEffect(() => {
    setSlow(false)
    const timer = setTimeout(() => setSlow(true), SLOW_MS)
    return () => clearTimeout(timer)
  }, [turn])
  return (
    <View style={{ alignSelf: "stretch", gap: 14 }}>
      <Scooter />
      <View accessibilityLiveRegion="polite" style={{ gap: 6 }}>
        <T size={22} weight={700} color="#ffffff" style={{ textAlign: "center" }}>
          Trayendo tus entregas…
        </T>
        {slow ? (
          <T size={16} color={SLOW_COLOR} style={{ textAlign: "center" }}>
            Está tardando. Revisa tu señal.
          </T>
        ) : null}
      </View>
      {slow ? (
        <Action
          label="Volver a intentar"
          onPress={() => {
            setTurn((value) => value + 1)
            onRetry()
          }}
        />
      ) : null}
    </View>
  )
}

/** Sofi triste, animada: flota, parpadea y se le cae una lágrima (quieta con «reducir movimiento»). */
export function SofiSad({ size = 150 }: { size?: number }) {
  const still = useStill()
  return (
    <MovingImage
      key={still ? "still" : "moving"}
      source={require("./assets/sofi-triste.webp")}
      autoplay={!still}
      contentFit="contain"
      accessible={false}
      style={{ width: size, height: size }}
    />
  )
}

/**
 * No se pudo traer nada: Sofi lo dice, hay un botón y además se vuelve a probar sola (`onAuto`
 * no corta lo que ya está en camino).
 */
export function NoSignal({
  title,
  text,
  onRetry,
  onAuto,
}: {
  title: string
  text: string
  onRetry: () => void | Promise<void>
  onAuto: () => void | Promise<void>
}) {
  const retry = useRef(onAuto)
  retry.current = onAuto
  useEffect(() => {
    const timer = setInterval(() => void retry.current(), RETRY_MS)
    return () => clearInterval(timer)
  }, [])
  return (
    <View style={{ alignSelf: "stretch", alignItems: "center", gap: 14 }}>
      <SofiSad />
      <View accessibilityRole="alert" accessibilityLiveRegion="polite" style={{ gap: 6 }}>
        <T size={24} weight={800} color="#ffffff" style={{ textAlign: "center" }}>
          {title}
        </T>
        <T size={16} color="#c9c9d1" style={{ textAlign: "center" }}>
          {text}
        </T>
      </View>
      <View style={{ alignSelf: "stretch" }}>
        <Action label="Volver a intentar" onPress={onRetry} />
      </View>
    </View>
  )
}
