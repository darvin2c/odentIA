import { Button, FormattedTextEditor, Input, toast } from "@odentia/ui"
import { AiSuggestion } from "@odentia/ui-patterns"
import { useMutation } from "@tanstack/react-query"
import { Sparkles } from "lucide-react"
import { useEffect, useId, useState } from "react"
import { improveText } from "../lib/ai"
import { CapNote, TextProposal, useProductSheetAi } from "./ai"
import { useProductSheetContext } from "./context"
import { HowItArrives, HowItArrivesToggle, StrikeNotice } from "./how-it-arrives"
import { FieldProblem, Section } from "./parts"

/**
 * El nombre y la descripción para vender (lienzo «La ficha del producto y la vitrina», tablero
 * 04): la descripción se escribe viendo el formato, sin asteriscos, y al lado se ve cómo llega por
 * WhatsApp, por Instagram y en la tienda en línea. «Mejorar» vive dentro del texto: solo reescribe
 * lo que escribió la persona, sin sumar datos. «Escribir con IA», que es de toda la ficha, va
 * arriba (tablero 05).
 */

export const DESCRIPTION_MAX = 2000

/** «Mejorar» de un texto: lo reescribe sin sumar datos, y la propuesta va debajo. */
export function useImprove(storeId: string, text: string, max?: number) {
  const [better, setBetter] = useState<string | null>(null)
  const [short, setShort] = useState(false)
  const improve = useMutation({
    mutationFn: () => improveText(storeId, text, max),
    onSuccess: (result) => {
      if (result.text && result.text !== text) setBetter(result.text)
      else
        toast(
          result.why
            ? `La IA quería sumar algo que no escribiste (${result.why.toLowerCase()}): queda como estaba.`
            : "Tu texto ya se lee bien: queda como estaba.",
        )
    },
    onError: (error) => toast.error(error.message),
  })
  const words = text.trim().split(/\s+/).filter(Boolean).length
  return {
    better,
    short,
    clear: () => {
      setBetter(null)
      setShort(false)
    },
    pending: improve.isPending,
    // Muy corto: no hay qué ordenar y la IA no agrega datos (tablero 05, «Mejorar» en tres casos).
    run: () => {
      if (words < 3) {
        setBetter(null)
        setShort(true)
        return
      }
      setShort(false)
      improve.mutate()
    },
  }
}

/** El botón «Mejorar» de la barra de un texto. */
export function ImproveButton({
  pending,
  disabled,
  onClick,
}: {
  pending: boolean
  disabled?: boolean
  onClick: () => void
}) {
  return (
    <Button
      type="button"
      size="sm"
      variant="ghost"
      className="touch:h-11 text-primary"
      disabled={disabled || pending}
      onClick={onClick}
    >
      <Sparkles aria-hidden className={pending ? "motion-safe:animate-pulse" : undefined} />
      {pending ? "Mejorando…" : "Mejorar"}
    </Button>
  )
}

/** Lo que devuelve «Mejorar», debajo del texto: «Usar» o «Descartar». */
export function ImproveResult({
  better,
  short,
  onUse,
  onClear,
}: {
  better: string | null
  short: boolean
  onUse: (text: string) => void
  onClear: () => void
}) {
  if (short)
    return (
      <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
        <Sparkles className="size-4 shrink-0 text-primary" aria-hidden />
        Escribe un poco más y te ayudo a ordenarlo.
      </p>
    )
  if (!better) return null
  return (
    <AiSuggestion
      text={better}
      title="Mejor escrito"
      reason="Solo ordena lo que escribiste: no suma datos. Tu clienta lo ve cuando toques «Guardar»."
      onAccept={(text) => {
        onUse(text ?? better)
        onClear()
      }}
      onDiscard={onClear}
    />
  )
}

export function TextCard() {
  const { draft, edit, change, errors, store } = useProductSheetContext()
  const ia = useProductSheetAi()
  const nameId = useId()
  const textId = useId()
  const problemId = useId()
  // El nombre vacío no se guarda: queda lo escrito y se avisa en el campo.
  const [name, setName] = useState(draft.name)
  useEffect(() => setName(draft.name), [draft.name])
  const empty = !name.trim()
  const improve = useImprove(store.id, draft.description)
  const capOff = ia.cap ? !ia.cap.available : false
  const descriptionError = errors.description
  return (
    <Section
      id="texto"
      title="Nombre y descripción"
      note="Esto lo lee tu clienta y lo usa Sofi."
      summary={draft.name}
    >
      <div className="flex flex-col gap-1.5">
        <label htmlFor={nameId} className="text-sm font-medium">
          Nombre
        </label>
        <Input
          id={nameId}
          value={name}
          maxLength={120}
          disabled={!edit}
          aria-invalid={empty || errors.name ? true : undefined}
          onChange={(e) => {
            setName(e.target.value)
            if (e.target.value.trim())
              change("Cambiaste el nombre", (d) => (d.name = e.target.value), { group: "name" })
          }}
        />
        <FieldProblem message={empty ? "Escribe el nombre del producto" : errors.name} />
        <TextProposal field="name" />
      </div>
      <div className="grid min-w-0 gap-4 @4xl/ficha:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={textId} className="text-sm font-medium">
            Descripción para vender
          </label>
          <FormattedTextEditor
            id={textId}
            value={draft.description}
            disabled={!edit}
            maxLength={DESCRIPTION_MAX}
            placeholder="Qué es y para qué sirve. Sofi lo usa al responder."
            aria-invalid={descriptionError ? true : undefined}
            aria-describedby={descriptionError ? problemId : undefined}
            tools={
              ia.active ? (
                <ImproveButton
                  pending={improve.pending}
                  disabled={capOff || !draft.description.trim()}
                  onClick={improve.run}
                />
              ) : undefined
            }
            onChange={(text) =>
              change("Cambiaste la descripción", (d) => (d.description = text), {
                group: "texto",
              })
            }
          />
          <FieldProblem id={problemId} message={descriptionError} />
          {edit ? <StrikeNotice text={draft.description} /> : null}
          <CapNote />
          {improve.better || improve.short ? (
            <ImproveResult
              better={improve.better}
              short={improve.short}
              onClear={improve.clear}
              onUse={(text) => change("Usaste el texto mejorado", (d) => (d.description = text))}
            />
          ) : (
            <TextProposal field="description" block />
          )}
          <HowItArrivesToggle text={draft.description} name={draft.name} />
        </div>
        <div className="hidden min-w-0 flex-col gap-1.5 @4xl/ficha:flex">
          <span className="text-sm font-medium">Cómo llega</span>
          <HowItArrives text={draft.description} name={draft.name} />
        </div>
      </div>
    </Section>
  )
}
