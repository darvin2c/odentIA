/**
 * Los tres niveles de lo que falta (lienzo «Catálogo: lo que falta», tableros 03 y 11). La cuenta la
 * hace el servidor (`readinessOf`, `apps/api/src/industries.ts`) y llega en la ficha, el catálogo y
 * «Producto nuevo» (`POST …/product-drafts/readiness`); aquí solo hay textos y formato, nunca reglas.
 */

export type ReadinessLevelNumber = 1 | 2 | 3

export const READINESS_LEVEL_TITLES: Record<ReadinessLevelNumber, string> = {
  1: "Para venderlo",
  2: "Para que Sofi no te pregunte",
  3: "Para que venda mejor",
}

export interface LevelItem {
  id: string
  label: string
  ok: boolean
  level: ReadinessLevelNumber
  /** Una frase corta debajo del nombre. */
  note?: string
}

/** Lo que se dice debajo de algunas cosas que faltan; la cuenta de qué falta es del servidor. */
export const READINESS_NOTES: Record<string, string> = {
  stock: "Sin esto se crea igual, como agotado",
  min: "Sin él, Sofi no rebaja",
}

/** «Tallas» → «tallas»: para decirlo dentro de una frase. */
export const lowerFirst = (text: string) => text.charAt(0).toLowerCase() + text.slice(1)

/** «a, b y c»; con más de `max`, «a, b y 2 más». */
export function listWords(labels: string[], max = 3): string {
  const words = labels.map(lowerFirst)
  if (words.length <= 1) return words.join("")
  if (words.length > max) return `${words.slice(0, max - 1).join(", ")} y ${words.length - (max - 1)} más`
  return `${words.slice(0, -1).join(", ")} y ${words[words.length - 1]}`
}

/** Lo que falta de cada nivel, de más a menos urgente. */
export function levelsOf(items: LevelItem[]) {
  return ([1, 2, 3] as const).map((level) => ({
    level,
    title: READINESS_LEVEL_TITLES[level],
    missing: items.filter((i) => i.level === level && !i.ok),
    done: items.filter((i) => i.level === level && i.ok),
  }))
}

/**
 * El encabezado de la ficha: «✓ Para venderlo · Para que Sofi no te pregunte: tallas y la foto
 * del negro». Dice el primer nivel que falta; lo de abajo no se lista aquí, está en el detalle.
 */
export function headlineOf(items: LevelItem[]): { ok: boolean; text: string } {
  const [one, two, three] = levelsOf(items)
  if (one!.missing.length)
    return { ok: false, text: `${one!.title}: ${listWords(one!.missing.map((i) => i.label))}` }
  if (two!.missing.length)
    return {
      ok: false,
      text: `✓ ${one!.title} · ${two!.title}: ${listWords(two!.missing.map((i) => i.label))}`,
    }
  if (three!.missing.length)
    return {
      ok: true,
      text: `✓ ${one!.title} · ✓ ${two!.title} · ${three!.title}: ${listWords(three!.missing.map((i) => i.label))}`,
    }
  return { ok: true, text: "✓ Lo sabe todo" }
}
