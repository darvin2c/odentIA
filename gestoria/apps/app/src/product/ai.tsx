import { Button, cn } from "@odentia/ui"
import {
  AiQuestion,
  AiSuggestion,
  AiSuggestionBar,
  AiSuggestionChips,
  PageNotice,
} from "@odentia/ui-patterns"
import { useQueryClient } from "@tanstack/react-query"
import { Sparkles } from "lucide-react"
import { createContext, type ReactNode, useContext, useMemo, useState } from "react"
import {
  type Cap,
  type ColorValue,
  keyOf,
  type LastLook,
  type NewTypeValue,
  type Proposal,
  useProductProposals,
  useProductSheetProposals,
} from "../lib/ai"
import type { Sheet, TemplateField } from "../lib/product"
import { useProductSheetContext } from "./context"
import { PRODUCT_KEY } from "./details"
import type { ProductSheetStore } from "./draft"
import { Swatch } from "./parts"

/**
 * Lo que propone la IA en la ficha (prototipo: los ✦ de `product/*.tsx`): cada propuesta junto a su
 * campo, con «Usar», «Cambiar» y «Descartar» (`AiSuggestion` de lo común), «Aplicar todos» arriba y
 * lo que no se ve como pregunta en amarillo. Usar guarda primero lo que la persona tenía sin
 * guardar y después le pide al servidor que lo use: la ficha que vuelve reemplaza la de la
 * pantalla. Quien no cambia el catálogo no ve propuestas.
 */

/**
 * Antes de usar una propuesta, lo que la persona tenía sin guardar se guarda: así la ficha que
 * devuelve el servidor no pisa nada ni queda pisada. Si no se puede guardar (falta el motivo del
 * stock, sin conexión), se dice y no se usa.
 */
async function settled(store: ProductSheetStore) {
  await store.flush()
  for (let i = 0; i < 60 && !store.idle(); i++) {
    await new Promise((resolve) => setTimeout(resolve, 100))
    if (!store.idle()) await store.flush()
  }
  if (!store.idle())
    throw new Error(
      "Primero se tiene que guardar lo que cambiaste (arriba dice qué falta). Después usa la propuesta.",
    )
}

interface ProductSheetAi {
  proposals: Proposal[]
  look: LastLook | null
  cap: Cap | null
  /** Quien cambia el catálogo: ve, usa y pide propuestas. */
  active: boolean
  busy: boolean
  asking: boolean
  ask: () => void
  /** «Detener» mientras estudia: no propone nada. */
  stop: () => void
  /** `onDone`: después de usarla, con la ficha ya al día (un tipo nuevo abre sus preguntas). */
  use: (proposal: Proposal, value?: unknown, onDone?: () => void) => void
  discard: (proposal: Proposal) => void
  applyAll: () => void
  of: (field: string) => Proposal | undefined
}

const IaContext = createContext<ProductSheetAi | null>(null)

export function useProductSheetAi(): ProductSheetAi {
  const value = useContext(IaContext)
  if (!value) throw new Error("Fuera de la ficha")
  return value
}

export function ProductSheetAiProvider({
  storeId,
  productId,
  edit,
  store,
  children,
}: {
  storeId: string
  productId: string
  edit: boolean
  store: ProductSheetStore
  children: ReactNode
}) {
  const queryClient = useQueryClient()
  const query = useProductProposals(storeId, productId)
  const actions = useProductSheetProposals(storeId, productId, {
    beforeUse: () => settled(store),
    onSheet: (sheet: Sheet) =>
      queryClient.setQueryData(PRODUCT_KEY(storeId, productId), { product: sheet }),
  })
  const proposals = edit ? (query.data?.proposals ?? []) : []
  const value = useMemo<ProductSheetAi>(
    () => ({
      proposals,
      look: query.data?.look ?? null,
      cap: query.data?.cap ?? null,
      active: edit,
      busy: actions.use.isPending || actions.discard.isPending || actions.all.isPending,
      asking: actions.look.isPending,
      ask: () => actions.look.mutate(),
      stop: actions.stop,
      use: (proposal, value, onDone) =>
        actions.use.mutate({ id: proposal.id, value }, onDone ? { onSuccess: onDone } : undefined),
      discard: (proposal) => actions.discard.mutate(proposal.id),
      applyAll: () => actions.all.mutate(),
      of: (field) => proposals.find((p) => p.field === field),
    }),
    [proposals, query.data, edit, actions],
  )
  return <IaContext.Provider value={value}>{children}</IaContext.Provider>
}

/**
 * «Escribir con IA» (lienzo de la ficha y la vitrina, tablero 05): de toda la ficha, arriba. Lo que
 * la IA nunca hace se lee antes de tocarlo. Sin fotos, el botón dice qué falta. Sin IA o en el
 * tope, dice por qué. Reemplaza a «Completar».
 */
export function WriteWithAi({ photoCount }: { photoCount: number }) {
  const ia = useProductSheetAi()
  if (!ia.active) return null
  const off = ia.cap && !ia.cap.available
  const noPhotos = photoCount === 0
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-2xl border border-agent-border bg-agent-soft px-3 py-2 text-sm">
      <Sparkles className="size-4 shrink-0 text-primary" aria-hidden />
      <p className="min-w-0 flex-1">
        <span className="font-medium">Escribir con IA.</span>{" "}
        <span className="text-muted-foreground">
          {noPhotos
            ? "Sube al menos una foto para que la IA pueda proponer."
            : off && ia.cap?.message
              ? ia.cap.message
              : "Mira tus fotos y propone lo que falta. Nunca pone precio, tallas, un material que no se ve ni promesas como «impermeable»."}
        </span>
      </p>
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="touch:h-11"
        disabled={ia.asking || !!off || noPhotos}
        onClick={ia.ask}
      >
        <Sparkles aria-hidden className={cn(ia.asking && "motion-safe:animate-pulse")} />
        {ia.asking ? "Mirando las fotos…" : "Escribir"}
      </Button>
    </div>
  )
}

/**
 * Arriba de la ficha: «Escribir con IA» o, si la IA ya propuso, cuántas propuestas esperan. «Usar
 * las N» solo con varias: con una basta su «Usar» (nunca dos botones que hagan lo mismo).
 */
export function IaBar({ photoCount }: { photoCount: number }) {
  const ia = useProductSheetAi()
  const { draft } = useProductSheetContext()
  if (!ia.active) return null
  // Un dato que ya tiene valor no se cambia con «Usar las N»: se ve solo si se borra. Un tipo nuevo
  // se crea solo si la persona lo toca (D8): no entra en la cuenta.
  const usable = ia.proposals.filter(
    (p) =>
      p.kind !== "question" &&
      p.kind !== "new_type" &&
      !(p.kind === "field" && draft.industryData[keyOf(p.field)] !== undefined),
  )
  const questions = ia.proposals.filter((p) => p.kind === "question").length
  const waiting = usable.length + questions
  const summary = (
    <>
      {usable.length
        ? `La IA propone ${usable.length} ${usable.length === 1 ? "cosa" : "cosas"}${
            questions
              ? ` y te pregunta ${questions === 1 ? "una que no ve" : `${questions} que no ve`}`
              : ""
          }`
        : `La IA te pregunta ${questions === 1 ? "una cosa que no ve" : `${questions} cosas que no ve`}`}
      . Cada una está en su casilla; nada llega a tu clienta hasta «Guardar».
    </>
  )
  return (
    <>
      {ia.look?.state === "failed" && ia.look.failure && !ia.look.stopped ? (
        <PageNotice tone="aviso" label="La IA no pudo mirar">
          {ia.look.failure} Puedes seguir a mano.
        </PageNotice>
      ) : null}
      {ia.look?.notice && usable.length ? (
        <PageNotice tone="aviso" label="Ojo con las fotos">
          {ia.look.notice}
        </PageNotice>
      ) : null}
      {usable.length > 1 ? (
        <AiSuggestionBar
          count={usable.length}
          onAcceptAll={ia.applyAll}
          acceptAllLabel={`Usar las ${usable.length}`}
        >
          {summary}
        </AiSuggestionBar>
      ) : waiting ? (
        <p className="flex items-center gap-2 rounded-2xl border border-agent-border bg-agent-soft px-3 py-2 text-sm">
          <Sparkles className="size-4 shrink-0 text-primary" aria-hidden />
          <span className="min-w-0 flex-1">{summary}</span>
        </p>
      ) : (
        <WriteWithAi photoCount={photoCount} />
      )}
    </>
  )
}

/** Lo que dice el tope o la IA apagada, sin frenar nada. */
export function CapNote({ className }: { className?: string }) {
  const ia = useProductSheetAi()
  if (!ia.active || !ia.cap || ia.cap.available || !ia.cap.message) return null
  return <p className={cn("text-xs text-muted-foreground", className)}>{ia.cap.message}</p>
}

/** La propuesta de un texto (nombre, categoría, descripción): «Cambiar» lo edita ahí mismo. */
export function TextProposal({ field, block = false }: { field: string; block?: boolean }) {
  const ia = useProductSheetAi()
  const proposal = ia.of(field)
  if (!proposal || typeof proposal.value !== "string") return null
  const value = proposal.value
  return (
    <AiSuggestion
      text={value}
      reason={proposal.reason}
      layout={block ? "block" : "row"}
      onAccept={(text) => ia.use(proposal, text !== undefined && text !== value ? text : undefined)}
      onDiscard={() => ia.discard(proposal)}
    />
  )
}

/** El tipo propuesto, junto a los tipos: uno fijo o uno de la tienda («Velas», D7). */
export function IndustryProposal({ labelOf }: { labelOf: (id: string) => string }) {
  const ia = useProductSheetAi()
  const proposal = ia.of("industry")
  if (!proposal || typeof proposal.value !== "string") return null
  return (
    <AiSuggestion
      layout="row"
      reason={proposal.reason}
      onAccept={() => ia.use(proposal)}
      onDiscard={() => ia.discard(proposal)}
    >
      Tipo: <span className="font-medium">{labelOf(proposal.value)}</span>
    </AiSuggestion>
  )
}

/**
 * Un tipo nuevo, si ninguno de la tienda encaja (D8): su nombre y lo que suelen preguntar, solo los
 * nombres. «Crear» lo crea con esas preguntas y abre «Las preguntas de …» para ajustarlas.
 */
export function NewTypeProposal({ onCreated }: { onCreated: () => void }) {
  const ia = useProductSheetAi()
  const proposal = ia.of("new_type")
  if (!proposal) return null
  const value = proposal.value as NewTypeValue
  return (
    <AiSuggestion
      title={`Tipo nuevo: ${value.name}`}
      reason={proposal.reason}
      acceptLabel={`Crear «${value.name}»`}
      onAccept={() => ia.use(proposal, undefined, onCreated)}
      onDiscard={() => ia.discard(proposal)}
    >
      <div className="flex flex-col gap-1.5 text-sm">
        <p className="text-muted-foreground">Lo que suelen preguntar:</p>
        <ul className="ml-5 list-disc">
          {value.questions.map((q) => (
            <li key={q.label}>
              {q.label}
              {q.options?.length ? (
                <span className="text-muted-foreground"> ({q.options.join(", ")})</span>
              ) : null}
            </li>
          ))}
        </ul>
        <p className="text-xs text-muted-foreground">
          Solo los nombres de las preguntas. Las respuestas las pones tú.
        </p>
      </div>
    </AiSuggestion>
  )
}

/** Un dato del rubro que la IA vio, o la pregunta en amarillo si no se ve. */
export function DataProposal({ field }: { field: TemplateField }) {
  const ia = useProductSheetAi()
  const seen = ia.of(`field:${field.key}`)
  const asked = ia.of(`question:${field.key}`)
  if (seen)
    return (
      <AiSuggestion
        layout="row"
        reason={seen.reason}
        onAccept={() => ia.use(seen)}
        onDiscard={() => ia.discard(seen)}
      >
        {field.label}: <span className="font-medium">{String(seen.value)}</span>
      </AiSuggestion>
    )
  if (!asked) return null
  // La respuesta va en el campo de arriba, el de siempre: la pregunta solo dice por qué falta.
  return (
    <AiQuestion question={asked.reason} reason="Lo respondes arriba cuando quieras: nada se frena.">
      <Button
        type="button"
        size="xs"
        variant="ghost"
        className="self-start"
        onClick={() => ia.discard(asked)}
      >
        Ahora no
      </Button>
    </AiQuestion>
  )
}

/** Las palabras con que la buscan: una pastilla por palabra; al decidir todas, queda decidido. */
export function KeywordProposals({ onAdd }: { onAdd: (word: string) => void }) {
  return <WordProposals field="keywords" label="Palabras que propone la IA" onAdd={onAdd} />
}

/** «Ideal para» (lienzo «La ficha que vende», D9): una pastilla por ocasión, como las palabras. */
export function OccasionProposals({ onAdd }: { onAdd: (word: string) => void }) {
  return <WordProposals field="occasions" label="Ocasiones que propone la IA" onAdd={onAdd} />
}

function WordProposals({
  field,
  label,
  onAdd,
}: {
  field: "keywords" | "occasions"
  label: string
  onAdd: (word: string) => void
}) {
  const ia = useProductSheetAi()
  const proposal = ia.of(field)
  const [decided, setDecided] = useState<Record<string, boolean>>({})
  if (!proposal || !Array.isArray(proposal.value)) return null
  const words = (proposal.value as string[]).filter((w) => !(w in decided))
  const settle = (next: Record<string, boolean>) => {
    setDecided(next)
    const all = proposal.value as string[]
    if (all.every((w) => w in next)) {
      const kept = all.filter((w) => next[w])
      // Lo que quedó se anota en la propuesta; las palabras ya entraron a la ficha.
      if (kept.length) ia.use(proposal, kept.length === all.length ? undefined : kept)
      else ia.discard(proposal)
    }
  }
  return (
    <AiSuggestionChips
      aria-label={label}
      items={words.map((w) => ({ id: w, label: w }))}
      onAccept={(w) => {
        onAdd(w)
        settle({ ...decided, [w]: true })
      }}
      onDiscard={(w) => settle({ ...decided, [w]: false })}
    />
  )
}

/** Los colores que vio la IA, con su hex y sus fotos: usarlo lo suma a «Variantes». */
export function ColorProposals() {
  const ia = useProductSheetAi()
  const colors = ia.proposals.filter((p) => p.kind === "color")
  if (!colors.length) return null
  return (
    <div className="flex flex-col gap-2">
      {colors.map((proposal) => {
        const color = proposal.value as ColorValue
        return (
          <AiSuggestion
            key={proposal.id}
            layout="row"
            reason={proposal.reason}
            onAccept={() => ia.use(proposal)}
            onDiscard={() => ia.discard(proposal)}
          >
            <span className="inline-flex items-center gap-2">
              <Swatch hex={color.hex} hex2={color.hex2} className="size-5" />
              <span className="font-medium">{color.name}</span>
              {color.photos.length ? (
                <span className="text-xs text-muted-foreground">
                  {color.photos.length} {color.photos.length === 1 ? "foto" : "fotos"}
                </span>
              ) : null}
            </span>
          </AiSuggestion>
        )
      })}
    </div>
  )
}

export { keyOf }
