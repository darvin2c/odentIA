import { Button, cn, FormattedTextEditor, Skeleton } from "@odentia/ui"
import { AiSuggestion, aiSuggestedClass } from "@odentia/ui-patterns"
import { Check, Eye, Sparkles, X } from "lucide-react"
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react"
import { parseDescription } from "../../../api/src/description"
import { usedLine } from "../lib/ai"
import { Description } from "../storefront/product"

/**
 * La IA escribiendo, en pantalla (lienzo «Catálogo, todos saben lo que falta», tablero 07): el
 * campo que la IA va a llenar brilla suave con «✦ La IA está escribiendo…» y se llena ahí mismo;
 * la propuesta de una descripción se ve con su formato, no con asteriscos; y «Mejorar» pasa por el
 * mismo camino: el brillo sobre el texto, la mejora en su lugar con «Usar», «Descartar» y «Ver el
 * mío». Es de gestorIA porque sale de su ficha y de «Producto nuevo»; sobre `Skeleton` de lo común.
 */

/**
 * El brillo de un campo que la IA va a llenar. Cubre el campo sin quitarle el foco: lo que se
 * escribe encima lo apaga (quien lo usa lo deja de pedir cuando el campo ya tiene valor). Con
 * «reducir movimiento» queda quieto y el texto dice lo mismo. El texto es solo para la vista: el
 * lector de pantalla lo oye una vez, en `AiWritingStatus`.
 */
export function AiGlow({
  active,
  label = "La IA está escribiendo…",
  over = false,
  className,
  children,
}: {
  active: boolean
  label?: string
  /** El campo ya tiene texto (el de «Mejorar»): el brillo pasa por encima sin taparlo. */
  over?: boolean
  className?: string
  children: ReactNode
}) {
  return (
    <div className={cn("relative", className)} aria-busy={active || undefined}>
      {children}
      {active ? (
        <div
          aria-hidden
          data-ai-glow
          className="pointer-events-none absolute inset-0 z-10 overflow-hidden rounded-2xl"
        >
          <Skeleton
            className={cn(
              "size-full rounded-2xl motion-reduce:animate-none",
              over ? "bg-agent-soft/50" : "bg-agent-soft/90",
            )}
          />
          <span
            className={cn(
              "absolute flex items-center gap-1.5 text-xs font-medium text-primary-soft-foreground",
              over
                ? "right-2 bottom-2 rounded-full bg-card/90 px-2 py-1 shadow-xs"
                : "inset-y-0 left-3",
            )}
          >
            <Sparkles className="size-3.5 shrink-0" />
            {label}
          </span>
        </div>
      ) : null}
    </div>
  )
}

/**
 * Lo que oye el lector de pantalla, una sola vez: «La IA está escribiendo…» al empezar y «La IA
 * terminó.» al final; no cada brillo.
 */
export function AiWritingStatus({ writing }: { writing: boolean }) {
  const [finished, setFinished] = useState(false)
  const was = useRef(false)
  useEffect(() => {
    if (was.current && !writing) setFinished(true)
    if (writing) setFinished(false)
    was.current = writing
  }, [writing])
  return (
    <p role="status" className="sr-only">
      {writing ? "La IA está escribiendo…" : finished ? "La IA terminó." : ""}
    </p>
  )
}

/** Un texto con formato, como lo ve la clienta: negrita, cursiva y lista, sin asteriscos. */
export function FormattedText({ text, className }: { text: string; className?: string }) {
  const blocks = useMemo(() => parseDescription(text), [text])
  return <Description blocks={blocks} className={cn("text-sm leading-relaxed", className)} />
}

/**
 * La propuesta de una descripción: `AiSuggestion` con el texto ya con su formato. «Cambiar» abre el
 * mismo editor de la ficha sobre la propuesta; nada se guarda antes de «Usar».
 */
export function FormattedProposal({
  text,
  reason,
  title,
  max,
  onAccept,
  onDiscard,
}: {
  text: string
  reason?: ReactNode
  title?: string
  max?: number
  onAccept: (text?: string) => void
  onDiscard: () => void
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(text)
  // Una propuesta nueva reemplaza lo que se estaba cambiando.
  const [shown, setShown] = useState(text)
  if (text !== shown) {
    setShown(text)
    setDraft(text)
    setEditing(false)
  }
  if (editing)
    return (
      // biome-ignore lint/a11y/useSemanticElements: un fieldset trae un ancho mínimo que rompe la fila en el celular.
      <div
        role="group"
        aria-label="Cambiar la propuesta"
        className={cn("flex flex-col gap-2 rounded-2xl border p-3 text-sm", aiSuggestedClass)}
      >
        <FormattedTextEditor
          value={draft}
          maxLength={max}
          aria-label="Cambiar la propuesta"
          onChange={setDraft}
        />
        <div className="flex flex-wrap justify-end gap-2">
          <Button type="button" size="sm" variant="ghost" onClick={onDiscard}>
            <X aria-hidden />
            Descartar
          </Button>
          <Button type="button" size="sm" onClick={() => onAccept(draft)}>
            <Check aria-hidden />
            Usar
          </Button>
        </div>
      </div>
    )
  return (
    <AiSuggestion
      title={title}
      reason={reason}
      onAccept={() => onAccept()}
      onDiscard={onDiscard}
      onChange={() => setEditing(true)}
    >
      <FormattedText text={text} />
    </AiSuggestion>
  )
}

/** Lo que `useImprove` le da a la pieza (ver `product/text.tsx`). */
export interface ImproveState {
  better: string | null
  used: string[]
  short: boolean
  /** La IA respondió sin mejora: por qué quedó como estaba. */
  kept?: string | null
  pending: boolean
  /** Cuál texto se ve: la mejora o el de la persona («Ver el mío»). */
  view: "better" | "mine"
  setView: (view: "better" | "mine") => void
  clear: () => void
  stop: () => void
}

/**
 * «Mejorar», en su lugar (tablero 07): el brillo pasa sobre el texto; la mejora aparece ahí mismo,
 * con lo que usó de la ficha, y «Usar», «Descartar» y «Ver el mío» (vuelve a su texto sin perder la
 * mejora). Sin mejora ni espera, deja ver el editor tal cual.
 */
export function ImproveInPlace({
  improve,
  value,
  seenWhen = "toques «Guardar»",
  onUse,
  children,
}: {
  improve: ImproveState
  /** El texto de la persona, con sus marcas. */
  value: string
  /** «Tu clienta lo ve cuando …» */
  seenWhen?: string
  onUse: (text: string) => void
  /** El editor. */
  children: ReactNode
}) {
  const { better, view } = improve
  return (
    <div className="flex flex-col gap-2">
      <AiWritingStatus writing={improve.pending} />
      {better ? (
        <div
          className={cn("flex flex-col gap-2 rounded-2xl border p-3 text-sm", aiSuggestedClass)}
          data-improve={view}
        >
          <FormattedText text={view === "better" ? better : value} />
          <p className="flex items-start gap-1.5 text-muted-foreground">
            <Sparkles className="mt-0.5 size-3.5 shrink-0 text-primary" aria-hidden />
            <span>
              {view === "mine" ? (
                "Este es el tuyo."
              ) : improve.used.length ? (
                <>
                  {usedLine(improve.used)}. Nada más. Tu clienta lo ve cuando {seenWhen}.
                </>
              ) : (
                <>
                  Solo ordena lo que escribiste: no suma datos. Tu clienta lo ve cuando {seenWhen}.
                </>
              )}
            </span>
          </p>
          <div className="flex flex-wrap justify-end gap-2">
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="touch:h-11"
              onClick={improve.clear}
            >
              <X aria-hidden />
              Descartar
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="touch:h-11"
              onClick={() => improve.setView(view === "better" ? "mine" : "better")}
            >
              <Eye aria-hidden />
              {view === "better" ? "Ver el mío" : "Ver la mejora"}
            </Button>
            <Button
              type="button"
              size="sm"
              className="touch:h-11"
              onClick={() => {
                onUse(better)
                improve.clear()
              }}
            >
              <Check aria-hidden />
              {view === "better" ? "Usar" : "Usar la mejora"}
            </Button>
          </div>
        </div>
      ) : (
        <AiGlow active={improve.pending} over label="La IA está mejorando tu texto…">
          {children}
        </AiGlow>
      )}
      {improve.pending ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <Sparkles className="size-4 shrink-0 text-primary" aria-hidden />
          <span className="min-w-0 flex-1">Puedes seguir con lo demás.</span>
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="touch:h-11"
            onClick={improve.stop}
          >
            Detener
          </Button>
        </p>
      ) : null}
      {improve.short ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Sparkles className="size-4 shrink-0 text-primary" aria-hidden />
          Escribe un poco más y te ayudo a ordenarlo.
        </p>
      ) : null}
      {improve.kept && !improve.pending && !better ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <Sparkles className="size-4 shrink-0 text-primary" aria-hidden />
          {improve.kept}
        </p>
      ) : null}
    </div>
  )
}
