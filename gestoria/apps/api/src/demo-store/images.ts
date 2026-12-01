import { readFileSync } from "node:fs"
import { crc32, deflateSync } from "node:zlib"
import sharp from "sharp"

/**
 * Las imágenes de las tiendas de ejemplo (la de desarrollo y las demos que arma la
 * administración, ADR 0254): PNG hechos aquí, para no guardar imágenes en el repositorio, y las
 * fotos de producto de `seed-photos/`, con su licencia y sus créditos en `CREDITS.txt`.
 */

/**
 * Un PNG hecho aquí, para no guardar imágenes en el repositorio: `rows` son las filas de píxeles
 * sin el byte de filtro; `channels`, 3 (RGB) o 4 (RGBA).
 */
export function pngOf(size: number, channels: 3 | 4, rows: Buffer[]): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, "ascii"), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body) >>> 0)
    return Buffer.concat([length, body, crc])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header.writeUInt8(8, 8) // 8 bits por canal
  header.writeUInt8(channels === 4 ? 6 : 2, 9) // RGBA o RGB
  const pixels = Buffer.concat(rows.map((row) => Buffer.concat([Buffer.from([0]), row])))
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(pixels)),
    chunk("IEND", Buffer.alloc(0)),
  ])
}

/** Una foto de ejemplo: un PNG de un color. */
export function solidPng(rgb: [number, number, number], size = 240): Buffer {
  const row = Buffer.alloc(size * 3)
  for (let x = 0; x < size; x++) row.set(rgb, x * 3)
  return pngOf(
    size,
    3,
    Array.from({ length: size }, () => row),
  )
}

type Rgb = [number, number, number]

/**
 * El logo de ejemplo: un sello redondo de dos colores sobre fondo transparente (PNG RGBA). Sus dos
 * colores son los que «Tu marca» sugiere.
 */
export function badgePng(outer: Rgb, inner: Rgb, size = 640): Buffer {
  const center = size / 2
  const rows = Array.from({ length: size }, (_, y) => {
    const row = Buffer.alloc(size * 4)
    for (let x = 0; x < size; x++) {
      const r = Math.hypot(x + 0.5 - center, y + 0.5 - center) / center
      // Sello: borde de color, un anillo claro y el centro de color.
      const color = r > 1 ? null : r > 0.78 ? outer : r > 0.66 ? inner : r > 0.3 ? outer : inner
      if (color) row.set([...color, 255], x * 4)
    }
    return row
  })
  return pngOf(size, 4, rows)
}

/** Una foto de producto de `seed-photos/` (JPEG), como se guarda en la base antes de su bucket. */
export function demoPhoto(name: string): Buffer {
  return readFileSync(new URL(`../seed-photos/${name}.jpg`, import.meta.url))
}

const escapeXml = (text: string) => text.replace(/[<>&"']/g, (char) => `&#${char.charCodeAt(0)};`)

/**
 * Una captura de Yape de ejemplo, hecha aquí: el monto, a quién y el número de operación. Se ve
 * como una captura y dice que es de la demo: no es un pago.
 */
export async function receiptJpeg(
  amount: string,
  holder: string,
  operation: string,
): Promise<Uint8Array> {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="540" height="960" viewBox="0 0 540 960">
  <rect width="540" height="960" fill="#742284"/>
  <rect x="40" y="200" width="460" height="560" rx="28" fill="#ffffff"/>
  <circle cx="270" cy="200" r="56" fill="#10b981"/>
  <path d="M243 200 l18 18 l36 -38" stroke="#ffffff" stroke-width="12" fill="none" stroke-linecap="round" stroke-linejoin="round"/>
  <text x="270" y="320" font-family="Arial, sans-serif" font-size="30" fill="#374151" text-anchor="middle">¡Yapeaste!</text>
  <text x="270" y="410" font-family="Arial, sans-serif" font-size="72" font-weight="700" fill="#111827" text-anchor="middle">${escapeXml(amount)}</text>
  <text x="270" y="480" font-family="Arial, sans-serif" font-size="28" fill="#374151" text-anchor="middle">${escapeXml(holder)}</text>
  <text x="270" y="560" font-family="Arial, sans-serif" font-size="22" fill="#6b7280" text-anchor="middle">Nro. de operación</text>
  <text x="270" y="600" font-family="Arial, sans-serif" font-size="30" fill="#111827" text-anchor="middle">${escapeXml(operation)}</text>
  <text x="270" y="690" font-family="Arial, sans-serif" font-size="20" fill="#9ca3af" text-anchor="middle">Ejemplo de la demo · no es un pago</text>
</svg>`
  return new Uint8Array(await sharp(Buffer.from(svg)).jpeg({ quality: 82 }).toBuffer())
}

/**
 * Un QR de ejemplo, hecho aquí: los tres cuadros de las esquinas y módulos al azar (siempre los
 * mismos). Se ve como un QR, pero no lleva a ninguna parte.
 */
export function demoQrPng(): Buffer {
  const modules = 29
  const scale = 8
  const quiet = 4
  const size = (modules + quiet * 2) * scale
  let seed = 7
  const random = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed / 2147483648
  }
  const dark: boolean[][] = Array.from({ length: modules }, () =>
    Array.from({ length: modules }, () => random() < 0.48),
  )
  const finder = (top: number, left: number) => {
    for (let y = -1; y <= 7; y++)
      for (let x = -1; x <= 7; x++) {
        const row = top + y
        const col = left + x
        if (row < 0 || col < 0 || row >= modules || col >= modules) continue
        const ring = Math.max(Math.abs(y - 3), Math.abs(x - 3))
        dark[row]![col] = ring !== 2 && ring !== 4
      }
  }
  finder(0, 0)
  finder(0, modules - 7)
  finder(modules - 7, 0)
  const rows: Buffer[] = []
  for (let py = 0; py < size; py++) {
    const row = Buffer.alloc(size + 1, 255)
    row[0] = 0
    const my = Math.floor(py / scale) - quiet
    for (let px = 0; px < size; px++) {
      const mx = Math.floor(px / scale) - quiet
      if (my >= 0 && mx >= 0 && my < modules && mx < modules && dark[my]![mx]) row[1 + px] = 24
    }
    rows.push(row)
  }
  const chunk = (type: string, data: Buffer) => {
    const length = Buffer.alloc(4)
    length.writeUInt32BE(data.length)
    const body = Buffer.concat([Buffer.from(type, "ascii"), data])
    const crc = Buffer.alloc(4)
    crc.writeUInt32BE(crc32(body) >>> 0)
    return Buffer.concat([length, body, crc])
  }
  const header = Buffer.alloc(13)
  header.writeUInt32BE(size, 0)
  header.writeUInt32BE(size, 4)
  header.writeUInt8(8, 8) // 8 bits
  header.writeUInt8(0, 9) // escala de grises
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", header),
    chunk("IDAT", deflateSync(Buffer.concat(rows))),
    chunk("IEND", Buffer.alloc(0)),
  ])
}
