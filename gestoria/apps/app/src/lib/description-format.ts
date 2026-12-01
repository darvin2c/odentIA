/**
 * La barra de la descripción («B», «I», «• Lista», tablero 03): pone o quita las tres marcas que
 * entiende la ficha (`**negrita**`, `_cursiva_`, `- ` de lista) sobre lo seleccionado. Solo
 * escribe el texto con marcas; cómo se ve en la vitrina y en WhatsApp lo hace
 * `apps/api/src/description.ts`.
 */

export type DescriptionMark = "bold" | "italic" | "list"

export interface Edit {
  text: string
  /** La selección que queda, para devolverla al campo. */
  start: number
  end: number
}

const WRAP: Record<"bold" | "italic", string> = { bold: "**", italic: "_" }

/** Pone la marca sobre la selección, o la quita si ya la tiene; sin selección, deja la marca abierta. */
export function applyMark(text: string, start: number, end: number, mark: DescriptionMark): Edit {
  if (mark === "list") return toggleList(text, start, end)
  const m = WRAP[mark]
  const before = text.slice(0, start)
  const picked = text.slice(start, end)
  const after = text.slice(end)
  // Ya está marcada por fuera de la selección: se quita.
  if (before.endsWith(m) && after.startsWith(m) && (mark === "bold" || !before.endsWith("**")))
    return {
      text: before.slice(0, -m.length) + picked + after.slice(m.length),
      start: start - m.length,
      end: end - m.length,
    }
  // Ya la lleva dentro: se quita.
  if (picked.length > 2 * m.length && picked.startsWith(m) && picked.endsWith(m))
    return {
      text: before + picked.slice(m.length, -m.length) + after,
      start,
      end: end - 2 * m.length,
    }
  // La marca no pega con espacios por dentro: los espacios de la selección quedan fuera.
  const lead = /^\s*/.exec(picked)![0].length
  const tail = picked.length - picked.trimEnd().length
  const core = picked.slice(lead, picked.length - tail)
  return {
    text: `${before}${picked.slice(0, lead)}${m}${core}${m}${picked.slice(picked.length - tail)}${after}`,
    start: start + lead + m.length,
    end: start + lead + m.length + core.length,
  }
}

function toggleList(text: string, start: number, end: number): Edit {
  const from = text.lastIndexOf("\n", Math.max(0, start - 1)) + 1
  const nextBreak = text.indexOf("\n", end)
  const to = nextBreak === -1 ? text.length : nextBreak
  const lines = text.slice(from, to).split("\n")
  const all = lines.every((l) => /^-\s/.test(l))
  const edited = lines.map((l) => (all ? l.replace(/^-\s+/, "") : /^-\s/.test(l) ? l : `- ${l}`))
  const block = edited.join("\n")
  return { text: text.slice(0, from) + block + text.slice(to), start: from, end: from + block.length }
}
