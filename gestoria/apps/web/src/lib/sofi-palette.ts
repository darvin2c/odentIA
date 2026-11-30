// Los colores de Sofi. El naranja es el de gestorIA; en el seguimiento de una entrega toma el color
// de la tienda y los demás tonos salen de él. Sin DOM ni three.js, así se prueba aparte.

/** Un color para el shader, de 0 a 1 y sin pasar por la corrección de color. */
export type Channels = [number, number, number]

export type SofiPalette = {
  /** El color de la tienda, tal cual: la caja de reparto. */
  color: string
  body: string
  deep: string
  light: string
  /** El rebote de luz del piso, el halo y las líneas de velocidad. */
  bounce: Channels
  rim: Channels
  caustic: Channels
  /** La parte de abajo del estudio que el vidrio refleja. */
  floor: Channels
  /** La película fina del borde: cuánto se tiñe (`tintAmount`) y de qué. */
  tint: Channels
  tintAmount: number
}

export const ORANGE: SofiPalette = {
  color: "#fe4f02",
  body: "#ff5a12",
  deep: "#c23a05",
  light: "#ffc795",
  bounce: [1.0, 0.42, 0.1],
  rim: [1.0, 0.62, 0.42],
  caustic: [1.0, 0.78, 0.45],
  floor: [0.38, 0.17, 0.08],
  tint: [1, 1, 1],
  tintAmount: 0,
}

export function channelsOf(hex: string): Channels {
  const n = Number.parseInt(hex.slice(1), 16)
  return [(n >> 16) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

function hslOf(hex: string): [number, number, number] {
  const [r, g, b] = channelsOf(hex)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  if (!d) return [0, 0, l]
  const s = d / (1 - Math.abs(2 * l - 1))
  const h = max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [h * 60, s, l]
}

function rgbOf(hue: number, s: number, l: number): Channels {
  const h = ((hue % 360) + 360) % 360
  const c = (1 - Math.abs(2 * l - 1)) * s
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1))
  const m = l - c / 2
  const [r, g, b]: Channels =
    h < 60
      ? [c, x, 0]
      : h < 120
        ? [x, c, 0]
        : h < 180
          ? [0, c, x]
          : h < 240
            ? [0, x, c]
            : h < 300
              ? [x, 0, c]
              : [c, 0, x]
  return [r + m, g + m, b + m]
}

function hexOf(channels: Channels): string {
  return `#${channels
    .map((v) =>
      Math.round(Math.min(1, Math.max(0, v)) * 255)
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`
}

/** La paleta de una tienda (`#rrggbb` en minúsculas). Sin color, o con el de gestorIA, el naranja. */
export function sofiPalette(color: string | null): SofiPalette {
  if (!color || color === ORANGE.color) return ORANGE
  const [h, s, l] = hslOf(color)
  // El vidrio va entre claro y oscuro: un color muy hondo o muy pálido se acerca al medio.
  const bodyS = Math.min(1, s * 1.25)
  const bodyL = l + (0.535 - l) * 0.6
  // Un gris o un negro no tiene tono: sus luces tampoco lo inventan.
  const hued = Math.min(1, s * 4)
  return {
    color,
    body: hexOf(rgbOf(h, bodyS, bodyL)),
    deep: hexOf(rgbOf(h - 1, bodyS * 0.95, bodyL * 0.73)),
    light: hexOf(rgbOf(h + 10, hued, 0.79)),
    bounce: rgbOf(h + 3, hued, 0.55),
    rim: rgbOf(h + 3, hued, 0.71),
    caustic: rgbOf(h + 18, hued, 0.725),
    floor: rgbOf(h, 0.65 * hued, 0.23),
    tint: rgbOf(h, hued, 0.6),
    tintAmount: 0.75,
  }
}

/** Las letras de la caja de reparto: las iniciales de las dos primeras palabras de la tienda. */
export function storeInitials(name: string): string {
  return name
    .split(/\s+/)
    .map((word) => /[\p{L}\p{N}]/u.exec(word)?.[0] ?? "")
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toLocaleUpperCase("es")
}
