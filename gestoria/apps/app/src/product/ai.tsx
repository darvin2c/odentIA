import { Badge, Button, cn } from "@shared/ui"
import {
  AiQuestion,
  AiSuggestion,
  AiSuggestionBar,
  AiSuggestionChips,
  PageNotice,
  useAppForm,
  useFormSubmit,
} from "@shared/ui-patterns"
import { useQueryClient } from "@tanstack/react-query"
import { Sparkles } from "lucide-react"
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import {
  addHint,
  type Cap,
  type ColorValue,
  keyOf,
  type LastLook,
  type NewTypeValue,
  noteHints,
  type Proposal,
  useProductProposals,
  useProductSheetProposals,
} from "../lib/ai"
import { inSheetOrder } from "../lib/ai-writing"
import type { Sheet, TemplateField } from "../lib/product"
import { AiWritingStatus, FormattedProposal } from "./ai-writing"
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
  /**
   * La IA va a llenar este campo (`name`, `tagline`, `description`…): mira las fotos o su
   * respuesta ya llegó y se va mostrando campo por campo. El campo brilla si además está vacío.
   */
  writing: (field: string) => boolean
  /** `note`: lo que la tienda le cuenta a la IA; se guarda en el producto para la próxima vez. */
  /** Sin nada: solo las fotos nuevas (la mirada sola). `all`: un botón tocado. `note`: con la caja. */
  ask: (ask?: { note?: string; all?: boolean }) => void
  /** «Detener» mientras estudia: no propone nada. */
  stop: () => void
  /** `onDone`: después de usarla, con la ficha ya al día (un tipo nuevo abre sus preguntas). */
  use: (proposal: Proposal, value?: unknown, onDone?: () => void) => void
  discard: (proposal: Proposal) => void
  /** «Usar las N»: solo las propuestas que la pantalla muestra. */
  applyAll: (ids: string[]) => void
  of: (field: string) => Proposal | undefined
}

/** Lo que tarda cada campo en llenarse después del anterior cuando la respuesta llega junta. */
const REVEAL_MS = 350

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
  const all = edit ? (query.data?.proposals ?? []) : []
  // Lo que acaba de llegar de una mirada se muestra campo por campo, en el orden de la ficha, y no
  // todo de golpe. Lo que ya estaba (un borrador de ayer) se ve entero apenas se abre.
  const [hidden, setHidden] = useState<string[]>([])
  const known = useRef<Set<string>>(new Set())
  useEffect(() => {
    for (const p of all) known.current.add(p.id)
  }, [all])
  useEffect(() => {
    if (!hidden.length) return
    const timer = setTimeout(() => setHidden((now) => now.slice(1)), REVEAL_MS)
    return () => clearTimeout(timer)
  }, [hidden])
  const proposals = useMemo(() => all.filter((p) => !hidden.includes(p.id)), [all, hidden])
  const filling = useMemo(() => all.filter((p) => hidden.includes(p.id)), [all, hidden])
  const value = useMemo<ProductSheetAi>(
    () => ({
      proposals,
      writing: (field) => actions.look.isPending || filling.some((p) => p.field === field),
      look: query.data?.look ?? null,
      cap: query.data?.cap ?? null,
      active: edit,
      busy: actions.use.isPending || actions.discard.isPending || actions.all.isPending,
      asking: actions.look.isPending,
      ask: (ask) =>
        actions.look.mutate(ask, {
          // La nota vuelve con la ficha: la caja se prellena la próxima vez.
          onSuccess: (data) => {
            setHidden(
              inSheetOrder(data.proposals.filter((p) => !known.current.has(p.id))).map((p) => p.id),
            )
            const note = ask?.note
            if (note !== undefined)
              queryClient.setQueryData(
                PRODUCT_KEY(storeId, productId),
                (old: { product: Sheet } | undefined) =>
                  old ? { ...old, product: { ...old.product, aiNote: note || null } } : old,
              )
          },
        }),
      stop: actions.stop,
      use: (proposal, value, onDone) =>
        actions.use.mutate({ id: proposal.id, value }, onDone ? { onSuccess: onDone } : undefined),
      discard: (proposal) => actions.discard.mutate(proposal.id),
      applyAll: (ids) => actions.all.mutate(ids),
      of: (field) => proposals.find((p) => p.field === field),
    }),
    [proposals, filling, query.data, edit, actions, queryClient, storeId, productId],
  )
  return <IaContext.Provider value={value}>{children}</IaContext.Provider>
}

/** «Lo dijiste tú»: la propuesta sale de lo que la tienda le contó a la IA, no de las fotos. */
export function SourceMark({ proposal }: { proposal: Proposal }) {
  if (proposal.source !== "note") return null
  return (
    <Badge variant="secondary" className="ml-1.5 align-middle">
      Lo dijiste tú
    </Badge>
  )
}

/** El «porque» de una propuesta, con su marca si salió de lo que contó la tienda. */
function WhyLine({ proposal }: { proposal: Proposal }) {
  return (
    <>
      {proposal.reason}
      <SourceMark proposal={proposal} />
    </>
  )
}

/**
 * La caja «¿Algo que la IA deba saber?»: se abre con lo último guardado en el producto (cada vez
 * parte de ahí) y los botones «+ pista» escriben en el mismo campo.
 */
function AiNoteForm({
  saved,
  hints,
  blocked,
  onAsk,
  onClose,
}: {
  saved: string
  hints: string[]
  blocked: boolean
  onAsk: (note: string) => void
  onClose: () => void
}) {
  const form = useAppForm({
    defaultValues: { note: saved },
    onSubmit: ({ value }) => {
      onAsk(value.note.trim())
      onClose()
    },
  })
  const submit = useFormSubmit(form)
  return (
    <form noValidate className="flex flex-col gap-3" onSubmit={submit}>
      <form.AppField name="note">
        {(field) => (
          <field.TextareaField
            label="¿Algo que la IA deba saber?"
            autoFocus
            rows={3}
            maxLength={500}
            placeholder="cuero legítimo, horma ancha, hecho en Trujillo"
            description="Si la dejas vacía, escribe solo con tus fotos. Lo que escribas queda guardado para la próxima vez."
          />
        )}
      </form.AppField>
      {hints.length ? (
        <ul aria-label="Lo que le falta a este producto" className="flex flex-wrap gap-1.5">
          {hints.map((label) => (
            <li key={label}>
              <Button
                type="button"
                size="xs"
                variant="outline"
                className="touch:h-11"
                aria-label={`Agregar «${label}» a la nota`}
                onClick={() =>
                  form.setFieldValue("note", addHint(form.getFieldValue("note"), label))
                }
              >
                + {label}
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="flex flex-wrap justify-end gap-2">
        <Button type="button" size="sm" variant="ghost" className="touch:h-11" onClick={onClose}>
          Cancelar
        </Button>
        <Button type="submit" size="sm" className="touch:h-11" disabled={blocked}>
          <Sparkles aria-hidden />
          Escribir con esto
        </Button>
      </div>
    </form>
  )
}

/**
 * «Escribir con IA» y, con la ficha ya escrita, «Escribir de nuevo con IA» (lienzo «Catálogo, todos
 * saben lo que falta», tableros 07 y 08): de toda la ficha, siempre a la vista. Al tocarlo se abre
 * una caja opcional, «¿Algo que la IA deba saber?», que se guarda en el producto; sus botones
 * rápidos son lo que le falta al producto (nunca precio, tallas ni stock). Lo que la IA nunca hace
 * se lee antes de tocarlo. Sin fotos, el botón dice qué falta. Sin IA o en el tope, dice por qué.
 */
export function WriteWithAi({ photoCount }: { photoCount: number }) {
  const ia = useProductSheetAi()
  const { sheet, draft } = useProductSheetContext()
  const [open, setOpen] = useState(false)
  if (!ia.active) return null
  const off = ia.cap && !ia.cap.available
  const noPhotos = photoCount === 0
  const rewrite = !!draft.description.trim() || !!draft.tagline.trim()
  const hints = noteHints(sheet).slice(0, 6)
  const blocked = ia.asking || !!off || noPhotos
  return (
    <div className="flex flex-col gap-3 rounded-2xl border border-agent-border bg-agent-soft px-3 py-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <Sparkles className="size-4 shrink-0 text-primary" aria-hidden />
        <p className="min-w-0 flex-1">
          <span className="font-medium">
            {rewrite ? "Escribir de nuevo con IA." : "Escribir con IA."}
          </span>{" "}
          <span className="text-muted-foreground">
            {noPhotos
              ? "Sube al menos una foto para que la IA pueda proponer."
              : off && ia.cap?.message
                ? ia.cap.message
                : rewrite
                  ? "Mira tus fotos y lo que le cuentes, y propone cada cosa junto a lo tuyo."
                  : "Mira tus fotos y propone lo que falta. Nunca pone precio, tallas, un material que no se ve ni promesas como «impermeable»."}
          </span>
        </p>
        {open ? null : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className="touch:h-11"
            disabled={blocked}
            // La primera vez (ficha sin escribir) mira directo, sin abrir la caja: la caja es de
            // «Escribir de nuevo con IA», donde hay algo que contarle (tablero 08, paso 1).
            onClick={() => (rewrite ? setOpen(true) : ia.ask({ all: true }))}
          >
            <Sparkles aria-hidden className={cn(ia.asking && "motion-safe:animate-pulse")} />
            {ia.asking ? "Mirando las fotos…" : rewrite ? "Escribir de nuevo" : "Escribir"}
          </Button>
        )}
      </div>
      {open ? (
        <AiNoteForm
          saved={sheet.aiNote ?? ""}
          hints={hints}
          blocked={blocked}
          onAsk={(note) => ia.ask({ note })}
          onClose={() => setOpen(false)}
        />
      ) : null}
    </div>
  )
}

/**
 * Arriba de la ficha: cuántas propuestas esperan y «Escribir con IA» / «Escribir de nuevo con IA»,
 * siempre a la vista. «Usar las N» solo con varias: con una basta su «Usar» (nunca dos botones
 * que hagan lo mismo), y usa solo las que se ven.
 */
export function IaBar({ photoCount }: { photoCount: number }) {
  const ia = useProductSheetAi()
  if (!ia.active) return null
  // Un tipo nuevo se crea solo si la persona lo toca (D8): no entra en la cuenta. Un dato que ya
  // tiene valor se ve junto a lo tuyo, con su «Usar»: sí entra.
  const usable = ia.proposals.filter((p) => p.kind !== "question" && p.kind !== "new_type")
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
          onAcceptAll={() => ia.applyAll(usable.map((p) => p.id))}
          acceptAllLabel={`Usar las ${usable.length}`}
        >
          {summary}
        </AiSuggestionBar>
      ) : waiting ? (
        <p className="flex items-center gap-2 rounded-2xl border border-agent-border bg-agent-soft px-3 py-2 text-sm">
          <Sparkles className="size-4 shrink-0 text-primary" aria-hidden />
          <span className="min-w-0 flex-1">{summary}</span>
        </p>
      ) : null}
      <AiWritingStatus writing={ia.asking} />
      <WriteWithAi photoCount={photoCount} />
    </>
  )
}

/** Lo que dice el tope o la IA apagada, sin frenar nada. */
export function CapNote({ className }: { className?: string }) {
  const ia = useProductSheetAi()
  if (!ia.active || !ia.cap || ia.cap.available || !ia.cap.message) return null
  return <p className={cn("text-xs text-muted-foreground", className)}>{ia.cap.message}</p>
}

/** El tope de la descripción (`DESCRIPTION_MAX` de `text.tsx`, que importa este archivo). */
const DESCRIPTION_LIMIT = 2000

/** La propuesta de un texto (nombre, categoría, descripción): «Cambiar» lo edita ahí mismo. */
export function TextProposal({ field, block = false }: { field: string; block?: boolean }) {
  const ia = useProductSheetAi()
  const proposal = ia.of(field)
  if (!proposal || typeof proposal.value !== "string") return null
  const value = proposal.value
  // La descripción se ve con su formato (negrita, cursiva, lista), no con asteriscos.
  if (proposal.kind === "description")
    return (
      <FormattedProposal
        text={value}
        reason={<WhyLine proposal={proposal} />}
        max={DESCRIPTION_LIMIT}
        onAccept={(text) =>
          ia.use(proposal, text !== undefined && text !== value ? text : undefined)
        }
        onDiscard={() => ia.discard(proposal)}
      />
    )
  return (
    <AiSuggestion
      text={value}
      reason={<WhyLine proposal={proposal} />}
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
      reason={<WhyLine proposal={proposal} />}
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
export function DataProposal({
  field,
  current,
  empty,
}: {
  field: TemplateField
  /** Lo que la tienda ya tiene en este dato; con él, la propuesta se ve junto a lo suyo. */
  current?: string
  empty: boolean
}) {
  const ia = useProductSheetAi()
  const seen = ia.of(`field:${field.key}`)
  const asked = ia.of(`question:${field.key}`)
  if (seen && (empty || current !== undefined))
    return (
      <AiSuggestion
        layout="row"
        reason={<WhyLine proposal={seen} />}
        onAccept={() => ia.use(seen)}
        onDiscard={() => ia.discard(seen)}
      >
        {empty ? (
          <>
            {field.label}: <span className="font-medium">{String(seen.value)}</span>
          </>
        ) : (
          <dl className="flex flex-col gap-0.5">
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-muted-foreground">Lo tuyo</dt>
              <dd>{current}</dd>
            </div>
            <div className="flex flex-wrap gap-x-2">
              <dt className="font-medium text-primary-soft-foreground">Propuesta</dt>
              <dd className="font-medium">{String(seen.value)}</dd>
            </div>
          </dl>
        )}
      </AiSuggestion>
    )
  if (!asked || !empty) return null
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
