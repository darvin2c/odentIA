import { readText } from "@odentia/text-format"
import { cn, FormattedTextEditor } from "@odentia/ui"
import { Check, Plus } from "lucide-react"
import { useProductSheetAi } from "./ai"
import { useProductSheetContext } from "./context"
import { ImproveButton, ImproveResult, useImprove } from "./text"

/*
 * Un texto corto de la ficha («Cómo se limpia», «Cuidado», «Qué trae la caja»; tablero 04, D): solo
 * lista, frases listas y «Mejorar». Sin negrita ni tachado: aquí no hacen falta. Una frase lista se
 * toca y queda como un punto; si ya está, tocarla la quita.
 */

/** Los puntos del texto, uno por renglón, como los lee la vitrina. */
function itemsOf(text: string): string[] {
  return readText(text).flatMap((block) =>
    (block.kind === "list" ? block.items : block.lines).map((line) =>
      line
        .map((node) => ("text" in node ? node.text : ""))
        .join("")
        .trim(),
    ),
  )
}

const same = (a: string, b: string) => a.localeCompare(b, "es", { sensitivity: "base" }) === 0

export function toggleItem(text: string, phrase: string): string {
  const items = itemsOf(text).filter(Boolean)
  const next = items.some((i) => same(i, phrase))
    ? items.filter((i) => !same(i, phrase))
    : [...items, phrase]
  return next.map((i) => `- ${i}`).join("\n")
}

export function ShortText({
  id,
  value,
  onChange,
  phrases = [],
  max = 500,
  label,
  invalid,
}: {
  id: string
  value: string
  onChange: (text: string | null) => void
  phrases?: string[]
  max?: number
  label: string
  invalid?: boolean
}) {
  const { edit, store, sheet } = useProductSheetContext()
  const ia = useProductSheetAi()
  const improve = useImprove(store.id, value, max, { productId: sheet.id })
  const items = itemsOf(value)
  return (
    <div className="flex flex-col gap-2">
      <FormattedTextEditor
        id={id}
        profile="list"
        value={value}
        maxLength={max}
        disabled={!edit}
        placeholder={
          phrases.length ? "Escríbelo o toca una frase." : "Escríbelo como se lo dirías."
        }
        aria-invalid={invalid || undefined}
        tools={
          ia.active ? (
            <ImproveButton
              pending={improve.pending}
              disabled={ia.cap ? !ia.cap.available : false}
              onClick={improve.run}
            />
          ) : undefined
        }
        onChange={(text) => onChange(text.trim() ? text : null)}
      />
      {edit && phrases.length ? (
        <ul aria-label={`Frases listas para «${label}»`} className="flex flex-wrap gap-1.5">
          {phrases.map((phrase) => {
            const on = items.some((i) => same(i, phrase))
            return (
              <li key={phrase}>
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => {
                    const next = toggleItem(value, phrase)
                    onChange(next || null)
                  }}
                  className={cn(
                    "flex h-8 touch:h-11 items-center gap-1 rounded-full border px-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/40",
                    on
                      ? "border-primary bg-primary-soft text-primary-soft-foreground"
                      : "hover:bg-muted",
                  )}
                >
                  {on ? (
                    <Check className="size-3.5" aria-hidden />
                  ) : (
                    <Plus className="size-3.5" aria-hidden />
                  )}
                  {phrase}
                </button>
              </li>
            )
          })}
        </ul>
      ) : null}
      <ImproveResult
        better={improve.better}
        used={improve.used}
        short={improve.short}
        onClear={improve.clear}
        onUse={(text) => onChange(text)}
      />
    </div>
  )
}
