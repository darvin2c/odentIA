/**
 * El formato básico de lo que escribe una persona del equipo en un correo (responder o escribir
 * desde la administración): las marcas de WhatsApp, las mismas del editor de la administración
 * (ADR 0196), más enlaces. Lo lee el lector común (`@odentia/text-format`), con enlaces: aquí
 * quedan los nombres que ya usan el envío (`renderEmail`, HTML y texto plano) y la vista previa
 * de la administración. Lo demás (títulos, tablas, imágenes, código, HTML) sale como texto: nada
 * que escriba alguien se vuelve HTML. Solo enlaces `https:` y `mailto:`.
 */

import { readInline, readText, type TextBlock, type TextInline } from "@odentia/text-format"

export { safeHref } from "@odentia/text-format"

export type MarkdownInline = TextInline
export type MarkdownBlock = TextBlock

/** Las marcas de una línea, con enlaces. */
export const parseInline = (line: string): MarkdownInline[] => readInline(line, { links: true })

/** Los bloques del texto: párrafos (separados por una línea en blanco) y listas. */
export const parseMarkdown = (text: string): MarkdownBlock[] => readText(text, { links: true })

/** El texto plano de una línea: sin marcas; un enlace con su dirección entre paréntesis. */
export function inlineText(nodes: readonly MarkdownInline[]): string {
  return nodes
    .map((node) => {
      if (node.kind === "text") return node.text
      if (node.kind === "link") {
        const shown = node.href.replace(/^mailto:/i, "")
        return node.text === shown ? node.text : `${node.text} (${shown})`
      }
      return inlineText(node.children)
    })
    .join("")
}

/** El texto plano de todo (la versión de texto del correo, la vista corta de la bandeja). */
export function markdownText(blocks: readonly MarkdownBlock[]): string {
  return blocks
    .map((block) =>
      block.kind === "paragraph"
        ? block.lines.map(inlineText).join("\n")
        : block.items
            .map(
              (item, index) =>
                `${block.ordered ? `${block.start + index}.` : "-"} ${inlineText(item)}`,
            )
            .join("\n"),
    )
    .join("\n\n")
}
