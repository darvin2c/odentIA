import { Badge, Button, FormattedTextEditor, Input, toast } from "@odentia/ui"
import { useMutation } from "@tanstack/react-query"
import { Sparkles, X } from "lucide-react"
import { useEffect, useId, useRef, useState } from "react"
import { type ImproveFrom, improveText, STOPPED_TEXT, usedLine } from "../lib/ai"
import { ApiError } from "../lib/api"
import { CapNote, OccasionProposals, TextProposal, useProductSheetAi } from "./ai"
import { AiGlow, FormattedProposal, ImproveInPlace } from "./ai-writing"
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
/** La frase de venta y «Ideal para» (lienzo «La ficha que vende», D1 y D9): los topes de la base. */
export const TAGLINE_MAX = 140
export const OCCASIONS_MAX = 8
export const OCCASION_MAX = 30

/**
 * «Mejorar» de un texto: lo reescribe y la mejora aparece en su lugar (`ImproveInPlace`). Con
 * `from` (el producto o el borrador), el servidor lee su ficha y la IA puede usar lo que ya dice;
 * la mejora dice cuáles datos usó. La política de cambios no pasa `from`: sin ficha. «Detener»
 * deja de esperar la respuesta.
 */
export function useImprove(storeId: string, text: string, max?: number, from?: ImproveFrom) {
  const [better, setBetter] = useState<string | null>(null)
  const [used, setUsed] = useState<string[]>([])
  const [short, setShort] = useState(false)
  // Sin mejora: lo dice en su lugar (además del aviso), para que se sepa qué pasó.
  const [kept, setKept] = useState<string | null>(null)
  // «Ver el mío» vuelve a su texto sin perder la mejora.
  const [view, setView] = useState<"better" | "mine">("better")
  const cut = useRef<AbortController | null>(null)
  const improve = useMutation({
    mutationFn: () => {
      const controller = new AbortController()
      cut.current = controller
      return improveText(storeId, text, max, from, controller.signal)
    },
    onSuccess: (result) => {
      if (result.text && result.text !== text) {
        setBetter(result.text)
        setUsed(result.used)
        setView("better")
      } else {
        const why = result.why
          ? `La IA quería sumar algo que no escribiste (${result.why.toLowerCase()}): queda como estaba.`
          : "Tu texto ya se lee bien: queda como estaba."
        setKept(why)
        toast(why)
      }
    },
    onError: (error) => {
      if (error instanceof ApiError && error.code === "STOPPED") toast.info(STOPPED_TEXT)
      else toast.error(error.message)
    },
    onSettled: () => {
      cut.current = null
    },
  })
  const words = text.trim().split(/\s+/).filter(Boolean).length
  return {
    better,
    used,
    short,
    kept,
    view,
    setView,
    clear: () => {
      setBetter(null)
      setUsed([])
      setShort(false)
      setKept(null)
      setView("better")
    },
    pending: improve.isPending,
    stop: () => cut.current?.abort(),
    // Muy corto: no hay qué ordenar y la IA no agrega datos (tablero 05, «Mejorar» en tres casos).
    run: () => {
      if (words < 3) {
        setBetter(null)
        setShort(true)
        return
      }
      setShort(false)
      setKept(null)
      setBetter(null)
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

/**
 * Lo que devuelve «Mejorar» debajo de un texto que no tiene su editor a la vista (la respuesta del
 * Buzón): «Usar» o «Descartar», con la mejora con su formato. En la ficha y en «Producto nuevo» la
 * mejora aparece en su lugar (`ImproveInPlace`).
 */
export function ImproveResult({
  better,
  used = [],
  short,
  onUse,
  onClear,
}: {
  better: string | null
  /** Los datos de su ficha que usó: «Usé lo de tu ficha: cuero, calza normal». */
  used?: string[]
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
    <FormattedProposal
      text={better}
      title="Mejor escrito"
      reason={
        used.length ? (
          <>{usedLine(used)}. No suma nada más. Tu clienta lo ve cuando toques «Guardar».</>
        ) : (
          "Solo ordena lo que escribiste: no suma datos. Tu clienta lo ve cuando toques «Guardar»."
        )
      }
      onAccept={(text) => {
        onUse(text ?? better)
        onClear()
      }}
      onDiscard={onClear}
    />
  )
}

export function TextCard() {
  const { draft, edit, change, errors, store, sheet } = useProductSheetContext()
  const ia = useProductSheetAi()
  const nameId = useId()
  const taglineId = useId()
  const textId = useId()
  const problemId = useId()
  // El nombre vacío no se guarda: queda lo escrito y se avisa en el campo.
  const [name, setName] = useState(draft.name)
  useEffect(() => setName(draft.name), [draft.name])
  const empty = !name.trim()
  const improve = useImprove(store.id, draft.description, undefined, { productId: sheet.id })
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
        <AiGlow active={ia.writing("name") && empty}>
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
        </AiGlow>
        <FieldProblem message={empty ? "Escribe el nombre del producto" : errors.name} />
        <TextProposal field="name" />
      </div>
      <div className="flex flex-col gap-1.5">
        <label htmlFor={taglineId} className="text-sm font-medium">
          Frase de venta
        </label>
        <p className="text-xs text-muted-foreground">
          Una línea que va debajo del nombre en la vitrina.
        </p>
        <AiGlow active={ia.writing("tagline") && !draft.tagline.trim()}>
          <Input
            id={taglineId}
            value={draft.tagline}
            maxLength={TAGLINE_MAX}
            disabled={!edit}
            placeholder="El mocasín que te lleva de la oficina a la cena"
            aria-invalid={errors.tagline ? true : undefined}
            onChange={(e) =>
              change("Cambiaste la frase de venta", (d) => (d.tagline = e.target.value), {
                group: "tagline",
              })
            }
          />
        </AiGlow>
        <FieldProblem message={errors.tagline} />
        <TextProposal field="tagline" />
      </div>
      <div className="grid min-w-0 gap-4 @4xl/ficha:grid-cols-[minmax(0,1fr)_minmax(0,22rem)]">
        <div className="flex min-w-0 flex-col gap-1.5">
          <label htmlFor={textId} className="text-sm font-medium">
            Descripción para vender
          </label>
          <ImproveInPlace
            improve={improve}
            value={draft.description}
            onUse={(text) => change("Usaste el texto mejorado", (d) => (d.description = text))}
          >
            <AiGlow active={ia.writing("description") && !draft.description.trim()}>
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
            </AiGlow>
          </ImproveInPlace>
          <FieldProblem id={problemId} message={descriptionError} />
          {edit ? <StrikeNotice text={draft.description} /> : null}
          <CapNote />
          {improve.better ? null : <TextProposal field="description" block />}
          <HowItArrivesToggle text={draft.description} name={draft.name} />
        </div>
        <div className="hidden min-w-0 flex-col gap-1.5 @4xl/ficha:flex">
          <span className="text-sm font-medium">Cómo llega</span>
          <HowItArrives text={draft.description} name={draft.name} />
        </div>
      </div>
      <OccasionsField />
    </Section>
  )
}

/**
 * «Ideal para» (D9): ocasiones cortas, para cualquier tipo de producto. Salen como etiquetas en la
 * vitrina y Sofi las usa al recomendar.
 */
function OccasionsField() {
  const { draft, edit, change, errors } = useProductSheetContext()
  const [word, setWord] = useState("")
  const labelId = useId()
  const full = draft.occasions.length >= OCCASIONS_MAX
  const add = (raw: string) => {
    const w = raw.trim().replace(/\s+/g, " ")
    if (!w || draft.occasions.length >= OCCASIONS_MAX) return
    if (draft.occasions.some((o) => o.localeCompare(w, "es", { sensitivity: "base" }) === 0)) return
    change(`Agregaste «${w}» a «Ideal para»`, (d) => d.occasions.push(w))
  }
  return (
    <div className="flex flex-col gap-1.5">
      <span className="text-sm font-medium" id={labelId}>
        Ideal para
      </span>
      <p className="text-xs text-muted-foreground">
        Ocasiones cortas. Salen como etiquetas en la vitrina y Sofi las usa al recomendar.
      </p>
      {draft.occasions.length ? (
        <ul className="flex flex-wrap gap-1.5 touch:gap-y-3" aria-labelledby={labelId}>
          {draft.occasions.map((o) => (
            <li key={o}>
              <Badge
                variant="secondary"
                className="entra h-7 gap-1 overflow-visible rounded-full pr-1 pl-2.5 text-[13px]"
              >
                {o}
                {edit ? (
                  <button
                    type="button"
                    aria-label={`Quitar «${o}»`}
                    // 20 px se ven; se toca en 44 × 44 px: el área crece hacia su propia etiqueta y
                    // hasta el borde de la siguiente, sin pisarla (en táctil las filas se separan).
                    className="relative flex size-5 items-center justify-center rounded-full after:absolute after:-inset-y-3 after:-right-2.5 after:-left-3.5 hover:bg-foreground/10"
                    onClick={() =>
                      change(
                        `Quitaste «${o}» de «Ideal para»`,
                        (d) => (d.occasions = d.occasions.filter((y) => y !== o)),
                      )
                    }
                  >
                    <X className="size-3" aria-hidden />
                  </button>
                ) : null}
              </Badge>
            </li>
          ))}
        </ul>
      ) : null}
      <OccasionProposals onAdd={add} />
      {edit && !full ? (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            add(word)
            setWord("")
          }}
        >
          <Input
            value={word}
            maxLength={OCCASION_MAX}
            onChange={(e) => setWord(e.target.value)}
            placeholder="Oficina, una cena, regalo… y Enter"
            className="h-9 max-w-sm"
            aria-label="Agregar una ocasión a «Ideal para»"
          />
        </form>
      ) : null}
      <FieldProblem
        message={
          errors.occasions ?? Object.entries(errors).find(([k]) => k.startsWith("occasions."))?.[1]
        }
      />
    </div>
  )
}
