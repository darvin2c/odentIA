import type { ReadOptions } from "./read.js"
import { mergeSpans, readSpans, type SpanBlock, type TextSpan, writeText } from "./write.js"

/*
 * El puente con el editor (Tiptap, sobre ProseMirror): lo guardado pasa a su documento y su
 * documento vuelve a texto con marcas. Solo JSON, sin importar el editor: lo prueba Node y el
 * editor se puede cambiar sin tocar lo guardado.
 *
 * Nombres de los nodos y marcas de Tiptap: `doc`, `paragraph`, `text`, `hardBreak`, `bulletList`,
 * `orderedList` (con `attrs.start`), `listItem`; marcas `bold`, `italic`, `strike`. Lo que no
 * conoce (un título pegado, una cita) vuelve como texto.
 */

export interface DocMark {
  type: string
  attrs?: Record<string, unknown>
}

export interface DocNode {
  type: string
  text?: string
  marks?: DocMark[]
  attrs?: Record<string, unknown>
  content?: DocNode[]
}

function inlineNodes(lines: readonly TextSpan[][]): DocNode[] {
  return lines.flatMap((line, index) => [
    ...(index ? [{ type: "hardBreak" }] : []),
    ...line.map((span) => {
      const marks: DocMark[] = []
      if (span.bold) marks.push({ type: "bold" })
      if (span.italic) marks.push({ type: "italic" })
      if (span.strike) marks.push({ type: "strike" })
      return { type: "text", text: span.text, ...(marks.length ? { marks } : {}) }
    }),
  ])
}

const paragraph = (lines: readonly TextSpan[][]): DocNode => {
  const content = inlineNodes(lines)
  return content.length ? { type: "paragraph", content } : { type: "paragraph" }
}

/** Lo guardado (viejo o nuevo) → documento del editor. */
export function toDoc(text: string | null | undefined, options: ReadOptions = {}): DocNode {
  const content = readSpans(text, options).map((block): DocNode => {
    if (block.kind === "paragraph") return paragraph(block.lines)
    return {
      type: block.ordered ? "orderedList" : "bulletList",
      ...(block.ordered && block.start !== 1 ? { attrs: { start: block.start } } : {}),
      content: block.items.map((item) => ({ type: "listItem", content: [paragraph([item])] })),
    }
  })
  return { type: "doc", content: content.length ? content : [{ type: "paragraph" }] }
}

/** Los renglones de un nodo: cada `hardBreak` o cada párrafo de adentro abre uno nuevo. */
function linesOf(node: DocNode): TextSpan[][] {
  const lines: TextSpan[][] = [[]]
  const walk = (child: DocNode) => {
    if (child.type === "hardBreak") lines.push([])
    else if (child.type === "text") {
      const has = (type: string) => (child.marks ?? []).some((mark) => mark.type === type)
      lines.at(-1)!.push({
        text: child.text ?? "",
        ...(has("bold") ? { bold: true as const } : {}),
        ...(has("italic") ? { italic: true as const } : {}),
        ...(has("strike") ? { strike: true as const } : {}),
      })
    } else {
      const block = child.type !== "text" && Array.isArray(child.content) && child.type !== "doc"
      if (block && lines.at(-1)!.length) lines.push([])
      for (const grand of child.content ?? []) walk(grand)
    }
  }
  for (const child of node.content ?? []) walk(child)
  return lines.map((line) => mergeSpans(line))
}

/** Documento del editor → bloques. */
export function fromDoc(doc: DocNode): SpanBlock[] {
  const blocks: SpanBlock[] = []
  for (const node of doc.content ?? []) {
    if (node.type === "bulletList" || node.type === "orderedList") {
      const ordered = node.type === "orderedList"
      const start = ordered ? Number(node.attrs?.start ?? 1) || 1 : 1
      // Un punto con dos renglones (Mayús + Enter) se guarda en uno: la lista no tiene renglones dentro.
      const items = (node.content ?? []).map((item) =>
        mergeSpans(
          linesOf(item).flatMap((line, index) => (index ? [{ text: " " }, ...line] : line)),
        ),
      )
      blocks.push({ kind: "list", ordered, start, items })
    } else {
      blocks.push({ kind: "paragraph", lines: linesOf(node) })
    }
  }
  return blocks
}

/** Documento del editor → lo que se guarda. */
export const docToText = (doc: DocNode): string => writeText(fromDoc(doc))
