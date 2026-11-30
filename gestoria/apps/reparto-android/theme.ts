import { useColorScheme } from "react-native"

/**
 * El estilo «Tinta» del lienzo de Reparto (tablero 12): cabecera de tinta, naranja vivo solo para la
 * acción principal (con letra de tinta) y una sola letra, Geist, en las pantallas de trabajo. La
 * cursiva (Instrument Serif) va solo al entrar y en la bienvenida. De noche sigue al celular.
 */

export const INK = "#111113"
export const ORANGE = "#FE4F02"
/** El color de una tienda sin «Tu marca»: el de gestorIA. */
export const BRAND = ORANGE

export interface Palette {
  dark: boolean
  bg: string
  card: string
  text: string
  muted: string
  line: string
  /** La cabecera y la franja: tinta en los dos modos. */
  ink: string
  onInk: string
  onInkMuted: string
  /** Lo elegido (forma de pago, monto, motivo, paquete marcado). */
  chosen: string
  chosenLine: string
  chosenText: string
  link: string
  ok: string
  okBg: string
  amber: string
  amberBg: string
  bad: string
  badBg: string
  /** El botón apagado: dice qué falta, abajo. */
  off: string
  offText: string
  /** El botón de tinta (en la noche, claro). */
  solid: string
  onSolid: string
}

const LIGHT: Palette = {
  dark: false,
  bg: "#f3f3f4",
  card: "#ffffff",
  text: INK,
  muted: "#55555c",
  line: "rgba(17,17,19,0.16)",
  ink: INK,
  onInk: "#ffffff",
  onInkMuted: "#c9c9d1",
  chosen: "#fff1ea",
  chosenLine: "#CF3C00",
  chosenText: INK,
  link: "#CF3C00",
  ok: "#0b6b3d",
  okBg: "#dcf6e7",
  amber: "#92400e",
  amberBg: "#fef3c7",
  bad: "#b3261e",
  badBg: "#fde8e6",
  off: "#e4e4e7",
  offText: "#55555c",
  solid: INK,
  onSolid: "#ffffff",
}

const DARK: Palette = {
  dark: true,
  bg: "#0a0a0c",
  card: "#1b1b1e",
  text: "#f6f6f7",
  muted: "#a9a9b2",
  line: "rgba(255,255,255,0.18)",
  ink: INK,
  onInk: "#ffffff",
  onInkMuted: "#c9c9d1",
  chosen: "#3a1d0f",
  chosenLine: "#ff7a3d",
  chosenText: "#ffffff",
  link: "#ff7a3d",
  ok: "#4ade80",
  okBg: "#0f2e1d",
  amber: "#fbbf24",
  amberBg: "#33250a",
  bad: "#ff8a80",
  badBg: "#3a1512",
  off: "#26262a",
  offText: "#a9a9b2",
  solid: "#f6f6f7",
  onSolid: INK,
}

export function useTheme(): Palette {
  return useColorScheme() === "dark" ? DARK : LIGHT
}

/** La franja de arriba según la ubicación: compartiendo, en pausa o apagada. */
export const BAND = {
  on: { bg: "#1f2a22", text: "#b6f2cf", dot: "#34d399", button: "#b6f2cf" },
  paused: { bg: "#33250a", text: "#fde68a", dot: "#fbbf24", button: "#fde68a" },
  off: { bg: "#26262a", text: "#d4d4d8", dot: "#71717a", button: "#e4e4e7" },
} as const

type Weight = 400 | 500 | 600 | 700 | 800

/** Sin las letras (no cargaron), se usa la del sistema con su grosor. */
let fontsReady = true
export function setFontsReady(ready: boolean) {
  fontsReady = ready
}

export function font(weight: Weight = 400) {
  return fontsReady ? { fontFamily: `Geist-${weight}` } : { fontWeight: String(weight) as "400" }
}
export function mono() {
  return fontsReady ? { fontFamily: "GeistMono-600" } : { fontFamily: "monospace" }
}
/** La cursiva de la marca: solo al entrar y en la bienvenida. */
export function serif() {
  return fontsReady ? { fontFamily: "Serif-Italic" } : { fontStyle: "italic" as const }
}

/** «CR» de «Calzados Rosa»: las iniciales que acompañan su color. */
export function initials(name: string): string {
  const words = name.trim().split(/\s+/).filter(Boolean)
  return ((words[0]?.[0] ?? "") + (words[1]?.[0] ?? "")).toUpperCase() || "·"
}
