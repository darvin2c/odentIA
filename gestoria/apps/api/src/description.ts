/**
 * La descripción de un producto con formato básico. Se guarda como texto con las marcas de
 * WhatsApp (`*negrita*`, `_cursiva_`, `~tachado~`, «- » y «1. »); lo guardado antes con
 * `**negrita**` se lee igual. Hasta 2000 letras.
 *
 * El lector y sus salidas son los comunes (`@odentia/text-format`); aquí quedan los nombres que
 * usan Sofi y la vitrina:
 * - `descriptionForWhatsApp`: lo que manda Sofi, con el formato de WhatsApp.
 * - `descriptionForStorefront`: lo que muestra la vitrina, como bloques de texto. No devuelve HTML:
 *   la pantalla los pinta como texto, así que todo lo que no es una marca (`<b>`, `<script>`, un
 *   link, un título) se ve como texto y nunca se ejecuta.
 * - `plainDescription`: el texto sin marcas, en una línea (título de la página, búsqueda).
 *
 * Nunca se arma otra salida a mano: Sofi y la vitrina pasan por estas.
 */

import {
  readSpans,
  type TextSpan,
  toOneLine,
  toPlain,
  toWhatsApp,
  visibleLength,
} from "@odentia/text-format"
import { z } from "zod"

export const DESCRIPTION_MAX = 2000

/**
 * Un texto con formato y su tope: cuenta lo que se ve, como el contador del editor, no las marcas.
 * El texto guardado, con sus marcas, tiene un techo del doble.
 */
export const formattedText = (max: number) =>
  z
    .string()
    .trim()
    .max(max * 2, `Máximo ${max} letras`)
    .refine((text) => visibleLength(text) <= max, `Máximo ${max} letras`)

export const descriptionText = formattedText(DESCRIPTION_MAX)

/** Un tramo de texto de un párrafo o de un punto de la lista. */
export interface DescriptionSpan {
  text: string
  bold?: true
  italic?: true
  strike?: true
}

export type DescriptionBlock =
  | { type: "paragraph"; spans: DescriptionSpan[] }
  | { type: "list"; items: DescriptionSpan[][]; ordered?: true; start?: number }

const toSpan = ({ href: _href, ...span }: TextSpan): DescriptionSpan => span

/** Junta los tramos seguidos con las mismas marcas. */
function merge(spans: DescriptionSpan[]): DescriptionSpan[] {
  const out: DescriptionSpan[] = []
  for (const span of spans) {
    const last = out.at(-1)
    if (
      last &&
      !last.bold === !span.bold &&
      !last.italic === !span.italic &&
      !last.strike === !span.strike
    )
      last.text += span.text
    else out.push({ ...span })
  }
  return out
}

/** Lee el texto guardado: párrafos (separados por una línea en blanco) y listas. */
export function parseDescription(text: string): DescriptionBlock[] {
  return readSpans(text).map((block): DescriptionBlock => {
    if (block.kind === "paragraph")
      return {
        type: "paragraph",
        spans: merge(
          block.lines.flatMap((line, index) => [
            ...(index ? [{ text: "\n" }] : []),
            ...line.map(toSpan),
          ]),
        ),
      }
    return {
      type: "list",
      items: block.items.map((item) => item.map(toSpan)),
      ...(block.ordered ? { ordered: true as const, start: block.start } : {}),
    }
  })
}

/** Lo que muestra la vitrina: bloques de texto con sus marcas; todo lo demás, texto. */
export const descriptionForStorefront = (text: string): DescriptionBlock[] => parseDescription(text)

/** El texto sin marcas (para el título de la página, la búsqueda y lo que se lee de corrido). */
export const plainDescription = (text: string): string => toOneLine(text)

/** Lo que manda Sofi por WhatsApp: `*negrita*`, `_cursiva_`, `~tachado~` y «• » en cada punto. */
export const descriptionForWhatsApp = (text: string): string => toWhatsApp(text)

/**
 * La descripción para el canal por donde responde Sofi: con el formato de WhatsApp en WhatsApp y
 * la tienda en línea; limpia (sin signos ni lo tachado, «•» en cada punto) en Instagram y Messenger.
 */
export const descriptionForChannel = (text: string, channel: string): string =>
  channel === "instagram" || channel === "messenger"
    ? toPlain(text, { dropStrike: true })
    : toWhatsApp(text)
