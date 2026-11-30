/**
 * La descripción de un producto con formato básico (lienzo «Crear productos y promociones»,
 * tablero 03, decisión D23): se guarda como texto con tres marcas simples de CommonMark y nada más:
 * `**negrita**`, `_cursiva_` y `- ` para cada línea de una lista. Hasta 2000 letras, como siempre.
 *
 * Una sola lectura (`parseDescription`) y dos salidas, que son las únicas que se usan:
 * - `descriptionForWhatsApp`: lo que manda Sofi, con el formato de WhatsApp (`*negrita*`, `_cursiva_`).
 * - `descriptionForStorefront`: lo que muestra la vitrina, como bloques de texto. No devuelve HTML:
 *   la pantalla los pinta como texto, así que todo lo que no es una de las tres marcas (`<b>`,
 *   `<script>`, un link, un título) se ve como texto y nunca se ejecuta.
 *
 * Nunca se arma otra salida a mano: Sofi y la vitrina pasan por estas dos.
 */

export const DESCRIPTION_MAX = 2000

/** Un tramo de texto de un párrafo o de un punto de la lista. */
export interface DescriptionSpan {
  text: string
  bold?: true
  italic?: true
}

export type DescriptionBlock =
  | { type: "paragraph"; spans: DescriptionSpan[] }
  | { type: "list"; items: DescriptionSpan[][] }

/**
 * `**x**` o `_x_`: sin espacio pegado a la marca por dentro, y la cursiva no corta una palabra
 * (`foto_1_final` no lleva cursiva).
 */
const INLINE =
  /\*\*(?=\S)([\s\S]+?)(?<=\S)\*\*|(?<![\p{L}\p{N}_])_(?=\S)([\s\S]+?)(?<=\S)_(?![\p{L}\p{N}_])/u

function spansOf(text: string, mark: { bold?: true; italic?: true } = {}): DescriptionSpan[] {
  const out: DescriptionSpan[] = []
  let rest = text
  while (rest) {
    const found = INLINE.exec(rest)
    if (!found) break
    if (found.index > 0) out.push({ text: rest.slice(0, found.index), ...mark })
    const bold = found[1] !== undefined
    out.push(...spansOf(bold ? found[1]! : found[2]!, { ...mark, ...(bold ? { bold: true } : { italic: true }) }))
    rest = rest.slice(found.index + found[0].length)
  }
  if (rest) out.push({ text: rest, ...mark })
  return out
}

const LIST_LINE = /^\s{0,3}-\s+(\S.*)$/

/** Lee el texto guardado: párrafos (separados por una línea en blanco) y listas (líneas con `- `). */
export function parseDescription(text: string): DescriptionBlock[] {
  const blocks: DescriptionBlock[] = []
  let paragraph: string[] = []
  const flush = () => {
    if (paragraph.length === 0) return
    blocks.push({ type: "paragraph", spans: spansOf(paragraph.join("\n")) })
    paragraph = []
  }
  let listOpen = false
  for (const raw of text.replace(/\r\n?/g, "\n").trim().split("\n")) {
    const line = raw.trimEnd()
    const item = LIST_LINE.exec(line)
    if (item) {
      flush()
      const spans = spansOf(item[1]!.trim())
      const last = blocks.at(-1)
      if (listOpen && last?.type === "list") last.items.push(spans)
      else blocks.push({ type: "list", items: [spans] })
      listOpen = true
    } else {
      // Una línea en blanco corta la lista; una línea de texto, también.
      listOpen = false
      if (line.trim() === "") flush()
      else paragraph.push(line)
    }
  }
  flush()
  return blocks
}

/** Lo que muestra la vitrina: bloques de texto con negrita y cursiva; todo lo demás, texto. */
export const descriptionForStorefront = (text: string): DescriptionBlock[] => parseDescription(text)

/** El texto sin marcas (para el título de la página, la búsqueda y lo que se lee de corrido). */
export function plainDescription(text: string): string {
  const flat = (spans: DescriptionSpan[]) => spans.map((s) => s.text).join("")
  return parseDescription(text)
    .map((b) => (b.type === "paragraph" ? flat(b.spans) : b.items.map(flat).join(" ")))
    .join(" ")
    .replace(/\s+/g, " ")
    .trim()
}

/**
 * Lo que manda Sofi por WhatsApp: `*negrita*`, `_cursiva_` y «• » en cada punto de la lista. En
 * WhatsApp no se escapa nada: un `*` o un `_` suelto del texto se quita para que no cambie el
 * formato de lo de al lado.
 */
export function descriptionForWhatsApp(text: string): string {
  const span = (s: DescriptionSpan) => {
    const plain = s.text.replace(/[*_]/g, "")
    if (!plain.trim()) return plain
    const lead = /^\s*/.exec(plain)![0]
    const tail = /\s*$/.exec(plain)![0]
    const core = plain.trim()
    // WhatsApp no da formato si hay un espacio pegado a la marca: los espacios quedan fuera.
    const marked = s.bold && s.italic ? `_*${core}*_` : s.bold ? `*${core}*` : s.italic ? `_${core}_` : core
    return `${lead}${marked}${tail}`
  }
  const line = (spans: DescriptionSpan[]) => spans.map(span).join("")
  return parseDescription(text)
    .map((b) => (b.type === "paragraph" ? line(b.spans) : b.items.map((i) => `• ${line(i)}`).join("\n")))
    .join("\n\n")
}
