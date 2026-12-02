import {
  BULLET_LINE,
  NUMBERED_LINE,
  type ReadOptions,
  readText,
  type TextBlock,
  type TextInline,
} from "./read.js"

/*
 * Las salidas del texto con formato. Todas parten de `readText`, así que lo viejo (`**negrita**`)
 * y lo nuevo (`*negrita*`) salen igual:
 *
 * - `toWhatsApp`: las marcas de WhatsApp y «• » en cada punto.
 * - `toPlain`: sin ninguna marca (Instagram, Messenger, el buscador, el título de la página).
 * - `writeText`: lo que se guarda, desde los bloques del editor.
 * - `visibleLength`: lo que cuenta el tope de letras: lo que se ve, sin marcas.
 */

/** Un tramo de texto con sus marcas, ya aplanado. */
export interface TextSpan {
  text: string
  bold?: true
  italic?: true
  strike?: true
  /** Solo con `links`: el texto lleva a esta dirección. */
  href?: string
}

export type SpanBlock =
  | { kind: "paragraph"; lines: TextSpan[][] }
  | { kind: "list"; ordered: boolean; start: number; items: TextSpan[][] }

type Marks = Omit<TextSpan, "text">

/** Aplana el árbol de una línea en tramos con sus marcas. */
export function spansOf(nodes: readonly TextInline[], marks: Marks = {}): TextSpan[] {
  const out: TextSpan[] = []
  for (const node of nodes) {
    if (node.kind === "text") out.push({ text: node.text, ...marks })
    else if (node.kind === "link") out.push({ text: node.text, ...marks, href: node.href })
    else if (node.kind === "strong") out.push(...spansOf(node.children, { ...marks, bold: true }))
    else if (node.kind === "em") out.push(...spansOf(node.children, { ...marks, italic: true }))
    else out.push(...spansOf(node.children, { ...marks, strike: true }))
  }
  return mergeSpans(out)
}

const sameMarks = (a: TextSpan, b: TextSpan) =>
  !a.bold === !b.bold && !a.italic === !b.italic && !a.strike === !b.strike && a.href === b.href

/** Junta los tramos seguidos con las mismas marcas y quita los vacíos. */
export function mergeSpans(spans: readonly TextSpan[]): TextSpan[] {
  const out: TextSpan[] = []
  for (const span of spans) {
    if (!span.text) continue
    const last = out.at(-1)
    if (last && sameMarks(last, span)) last.text += span.text
    else out.push({ ...span })
  }
  return out
}

/** Los bloques con tramos aplanados. */
export function readSpans(text: string | null | undefined, options: ReadOptions = {}): SpanBlock[] {
  return readText(text, options).map((block) =>
    block.kind === "paragraph"
      ? { kind: "paragraph", lines: block.lines.map((line) => spansOf(line)) }
      : {
          kind: "list",
          ordered: block.ordered,
          start: block.start,
          items: block.items.map((item) => spansOf(item)),
        },
  )
}

const MARK_ORDER = [
  ["italic", "_"],
  ["bold", "*"],
  ["strike", "~"],
] as const

/**
 * Escribe una línea con marcas. Los tramos seguidos que comparten una marca van dentro del mismo
 * par (`_*las dos*_`), y los espacios quedan fuera de la marca, porque WhatsApp no da formato si
 * la marca toca un espacio.
 */
function writeLine(
  spans: readonly TextSpan[],
  literal: (text: string) => string,
  level = 0,
): string {
  if (level === MARK_ORDER.length) return spans.map((span) => literal(span.text)).join("")
  const [mark, sign] = MARK_ORDER[level]!
  let out = ""
  let at = 0
  while (at < spans.length) {
    const on = Boolean(spans[at]![mark])
    let end = at
    while (end < spans.length && Boolean(spans[end]![mark]) === on) end++
    const run = spans.slice(at, end)
    const inner = writeLine(run, literal, level + 1)
    if (!on || !inner.trim()) out += inner
    else {
      const lead = /^\s*/.exec(inner)![0]
      const tail = /\s*$/.exec(inner)![0]
      out += `${lead}${sign}${inner.trim()}${sign}${tail}`
    }
    at = end
  }
  return out
}

/** Un renglón de párrafo que se leería como punto de una lista lleva `\` para seguir siendo párrafo. */
const guardLine = (line: string) =>
  BULLET_LINE.test(line)
    ? line.replace(/^(\s*)/, "$1\\")
    : NUMBERED_LINE.test(line)
      ? line.replace(/^(\s*\d+)([.)])/, "$1\\$2")
      : line

interface WriteOptions {
  literal: (text: string) => string
  guard: (line: string) => string
  bullet: string
  /** Lo tachado se quita entero (Instagram y Messenger no lo muestran). */
  dropStrike?: boolean
}

function writeBlocks(blocks: readonly SpanBlock[], options: WriteOptions): string {
  const line = (spans: readonly TextSpan[]) =>
    writeLine(options.dropStrike ? spans.filter((span) => !span.strike) : spans, options.literal)
  return blocks
    .map((block) =>
      block.kind === "paragraph"
        ? block.lines.map((spans) => options.guard(line(spans))).join("\n")
        : block.items
            .map(
              (item, index) =>
                `${block.ordered ? `${block.start + index}.` : options.bullet} ${line(item)}`,
            )
            .join("\n"),
    )
    .join("\n\n")
}

const sameBlocks = (a: readonly SpanBlock[], b: readonly SpanBlock[]) =>
  JSON.stringify(a.map(stripHref)) === JSON.stringify(b.map(stripHref))
const stripHref = (block: SpanBlock): SpanBlock => {
  const clean = (spans: TextSpan[]) => mergeSpans(spans.map(({ href: _href, ...span }) => span))
  return block.kind === "paragraph"
    ? { ...block, lines: block.lines.map(clean) }
    : { ...block, items: block.items.map(clean) }
}

const keep = (text: string) => text

/**
 * Lo que se guarda, desde los bloques del editor: un asterisco para la negrita, «- » y «1. » para
 * las listas. Un signo que la persona escribió como letra y que se leería como marca se guarda con
 * `\` delante, solo cuando hace falta: se prueba leyendo lo escrito otra vez.
 */
export function writeText(blocks: readonly SpanBlock[]): string {
  const clean = normalizeBlocks(blocks)
  const plain = writeBlocks(clean, { literal: keep, guard: guardLine, bullet: "-" })
  if (sameBlocks(readSpans(plain), clean)) return plain
  return writeBlocks(clean, {
    // Solo los signos de las marcas: una barra escrita queda como está (el lector no la toca).
    literal: (text) => text.replace(/([*_~])/g, "\\$1"),
    guard: guardLine,
    bullet: "-",
  })
}

/** Quita lo vacío: renglones en blanco al borde de un párrafo, puntos vacíos, bloques vacíos. */
function normalizeBlocks(blocks: readonly SpanBlock[]): SpanBlock[] {
  const out: SpanBlock[] = []
  for (const block of blocks) {
    if (block.kind === "paragraph") {
      // Un renglón en blanco dentro de un párrafo lo corta en dos, como al leer.
      let lines: TextSpan[][] = []
      const flush = () => {
        if (lines.length) out.push({ kind: "paragraph", lines })
        lines = []
      }
      for (const line of block.lines) {
        const merged = trimLine(mergeSpans(line))
        if (merged.length) lines.push(merged)
        else flush()
      }
      flush()
    } else {
      const items = block.items
        .map((item) => trimLine(mergeSpans(item)))
        .filter((item) => item.length)
      if (items.length)
        out.push({ ...block, start: block.ordered ? Math.max(0, block.start) : 1, items })
    }
  }
  return out
}

/** Sin espacios al borde del renglón (al leer se recortan igual). */
function trimLine(spans: TextSpan[]): TextSpan[] {
  const out = spans.map((span) => ({ ...span }))
  while (out.length && !out[0]!.text.trim()) out.shift()
  while (out.length && !out.at(-1)!.text.trim()) out.pop()
  if (out.length) {
    out[0]!.text = out[0]!.text.trimStart()
    out[out.length - 1]!.text = out.at(-1)!.text.trimEnd()
  }
  return out
}

/*
 * WhatsApp no tiene cómo escapar un signo. Un `*`, `_` o `~` que la persona escribió como letra se
 * conserva si no puede abrir ni cerrar un formato: dentro de una palabra («foto_1_final», «2*3») o
 * solo entre espacios («2 * 3»). Si no, se quita, para que no cambie el formato de lo de al lado.
 */
const LETTER = /[\p{L}\p{N}]/u
const keepLoose = (text: string) =>
  text.replace(/[*_~]/g, (sign, index: number) => {
    const before = text[index - 1] ?? " "
    const after = text[index + 1] ?? " "
    return (LETTER.test(before) && LETTER.test(after)) || (/\s/.test(before) && /\s/.test(after))
      ? sign
      : ""
  })

/** Un enlace, en un canal sin enlaces con texto: «palabras: dirección». */
const linkAsText = (spans: readonly TextSpan[]): TextSpan[] =>
  spans.map((span) => {
    if (!span.href) return span
    const shown = span.href.replace(/^mailto:/i, "")
    const { href: _href, ...rest } = span
    return { ...rest, text: span.text === shown ? shown : `${span.text}: ${shown}` }
  })

const withLinksAsText = (blocks: SpanBlock[]): SpanBlock[] =>
  blocks.map((block) =>
    block.kind === "paragraph"
      ? { ...block, lines: block.lines.map(linkAsText) }
      : { ...block, items: block.items.map(linkAsText) },
  )

/** Lo que sale por WhatsApp: sus marcas, «• » en cada punto y «1. » en una lista numerada. */
export function toWhatsApp(text: string | null | undefined, options: ReadOptions = {}): string {
  return writeBlocks(withLinksAsText(readSpans(text, options)), {
    literal: keepLoose,
    guard: keep,
    bullet: "•",
  })
}

export interface PlainOptions extends ReadOptions {
  /** `"bullets"` (por defecto): cada punto en su renglón con «• » o su número. `"none"`: sin signo. */
  lists?: "bullets" | "none"
  /** Lo tachado se quita entero, como en Instagram y Messenger, que no lo muestran. */
  dropStrike?: boolean
}

/** El texto sin ninguna marca: Instagram, Messenger, el buscador, lo que se lee de corrido. */
export function toPlain(text: string | null | undefined, options: PlainOptions = {}): string {
  const blocks = withLinksAsText(readSpans(text, options))
  const none = options.lists === "none"
  return blocks
    .map((block) => {
      const line = (spans: readonly TextSpan[]) =>
        (options.dropStrike ? spans.filter((span) => !span.strike) : spans)
          .map((span) => span.text)
          .join("")
      if (block.kind === "paragraph")
        return block.lines
          .map(line)
          .filter((l) => l.trim())
          .join("\n")
      return block.items
        .map(line)
        .filter((l) => l.trim())
        .map((l, index) => (none ? l : `${block.ordered ? `${block.start + index}.` : "•"} ${l}`))
        .join("\n")
    })
    .filter((block) => block.trim())
    .join(none ? "\n" : "\n\n")
}

/** Lo que se lee de corrido en una sola línea (el título de la página, la búsqueda, un resumen). */
export const toOneLine = (text: string | null | undefined, options: PlainOptions = {}): string =>
  toPlain(text, { ...options, lists: "none" })
    .replace(/\s+/g, " ")
    .trim()

/**
 * Lo que cuenta el tope de letras de un campo: lo que se ve, sin marcas ni signos de lista. Cuenta
 * letras como las ve la persona (un emoji o una «ñ» son una).
 */
export function visibleLength(text: string | null | undefined): number {
  return countLetters(toPlain(text, { lists: "none" }))
}

const graphemes =
  typeof Intl !== "undefined" && "Segmenter" in Intl
    ? new Intl.Segmenter("es", { granularity: "grapheme" })
    : null

/** Las letras de un texto como las ve la persona: un emoji compuesto cuenta una. */
export function countLetters(text: string): number {
  if (!graphemes) return [...text].length
  let count = 0
  for (const _ of graphemes.segment(text)) count++
  return count
}

export type { TextBlock }
