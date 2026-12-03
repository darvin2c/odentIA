import { toPlain } from "@odentia/text-format"

/*
 * Cómo le llega a cada canal el texto de Sofi o del equipo (lienzo «La ficha del producto y la
 * vitrina», tablero 08). Se escribe una vez, con las marcas de WhatsApp; WhatsApp y la tienda en
 * línea lo muestran con su formato. Instagram y Messenger no tienen formato: ahí va limpio, sin
 * ningún signo, con «•» en cada punto y sin lo tachado. Si no entra en un mensaje, se manda en
 * varios seguidos, cortando entre renglones y nunca a mitad de una palabra.
 */

/** El tope de un mensaje de texto: Instagram, 1000 bytes UTF-8; Messenger, 2000 letras. */
const LIMITS = {
  instagram: { size: (text: string) => Buffer.byteLength(text, "utf8"), max: 1000 },
  messenger: { size: (text: string) => [...text].length, max: 2000 },
} as const

export type PlainChannel = keyof typeof LIMITS

export const isPlainChannel = (channel: string): channel is PlainChannel => channel in LIMITS

/** Las partes del mensaje para un canal sin formato. */
export function plainMessages(text: string, channel: PlainChannel): string[] {
  const plain = toPlain(text, { dropStrike: true })
  const { size, max } = LIMITS[channel]
  if (size(plain) <= max) return plain ? [plain] : []
  const parts: string[] = []
  let current = ""
  const push = () => {
    if (current.trim()) parts.push(current.trim())
    current = ""
  }
  // Primero entre párrafos y renglones; un renglón que no entra solo, entre palabras.
  for (const line of plain.split(/(?<=\n)/)) {
    if (size(current + line) <= max) {
      current += line
      continue
    }
    push()
    if (size(line) <= max) {
      current = line
      continue
    }
    for (const word of line.split(/(?<=\s)/)) {
      if (size(current + word) > max) push()
      // Una palabra más larga que el tope (una dirección) se corta donde llegue.
      let rest = word
      while (size(rest) > max) {
        let cut = rest.length
        while (cut > 0 && size(rest.slice(0, cut)) > max) cut--
        parts.push(rest.slice(0, cut))
        rest = rest.slice(cut)
      }
      current += rest
    }
  }
  push()
  return parts
}
