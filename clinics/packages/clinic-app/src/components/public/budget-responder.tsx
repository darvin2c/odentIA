import { type PatientGuide, sumAcceptedByCurrency } from "@clinics/clinical"
import { Checkbox, FieldLegend, FieldSet, RadioGroup, RadioGroupItem } from "@shared/ui"
import { SubmitButton, useAppForm } from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { Check, ChevronDown, Minus } from "lucide-react"
import { type ReactNode, useEffect, useRef, useState } from "react"
import {
  formatPortalDate,
  formatPortalMoney,
  type PortalBudget,
  portalTotalsText,
} from "../../lib/portal"
import { appWords } from "../../lib/product-words"

export type BudgetDecision = "aceptado" | "rechazado" | "pospuesto"

export interface BudgetAnswer {
  optionId: string | null
  decisions: Array<{ planItemId: string; decision: BudgetDecision }>
}

/** «19 de noviembre»: la fecha civil tal cual, sin que la zona la mueva de día. */
function civilDay(value: string, locale: string | null): string {
  const date = new Date(`${value}T12:00:00Z`)
  if (!Number.isFinite(date.getTime())) return value
  return date.toLocaleDateString(locale?.trim() || undefined, {
    day: "numeric",
    month: "long",
    year: "numeric",
    timeZone: "UTC",
  })
}

/** Plegado accesible y nativo, con su alto táctil: se abre con Enter o tocándolo. */
function Fold({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details className="group rounded-xl border bg-card text-sm">
      <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 font-medium [&::-webkit-details-marker]:hidden">
        {title}
        <ChevronDown
          aria-hidden
          className="size-4 shrink-0 transition-transform group-open:rotate-180 motion-reduce:transition-none"
        />
      </summary>
      <div className="flex flex-col gap-2 px-3 pb-3 text-muted-foreground">{children}</div>
    </details>
  )
}

function Text({ children }: { children: string }) {
  return <p className="whitespace-pre-wrap">{children}</p>
}

/** Lo que dice cada línea de cómo se hace; sin explicación no hay nada que desplegar. */
function lineGuideRows(guide: PatientGuide | null | undefined): Array<[string, string]> {
  if (!guide) return []
  const visits = [
    guide.visits ? `${guide.visits} ${guide.visits === "1" ? "visita" : "visitas"}` : null,
    guide.visitLength,
  ]
    .filter(Boolean)
    .join(" de ")
  const rows: Array<[string, string | undefined]> = [
    ["Visitas", visits || undefined],
    ["Cómo se hace", guide.how],
    ["Incluye", guide.includes],
    ["No incluye", guide.excludes],
    ["Después", guide.aftercare],
  ]
  return rows.filter((row): row is [string, string] => Boolean(row[1]))
}

/** Lo que ya se hizo o se está haciendo: no se deja para después. */
const executed = (status: string) => status === "realizado" || status === "en_curso"

/**
 * El nombre de una línea con su pieza (odentIA; sin pieza, solo el nombre), como en su PDF: con dos
 * caminos, «Resina… · Corona…» no decía qué era cada línea (QA del 27 nov, verificador 8).
 */
const lineName = (item: { title: string; toothNumber: number | null }) =>
  item.toothNumber != null && !new RegExp(`(?<!\\d)${item.toothNumber}(?!\\d)`).test(item.title)
    ? `${item.title} · pieza ${item.toothNumber}`
    : item.title

/** «Opción A» en medio de una frase: «la opción A», con su letra como se llama. */
const midLabel = (label: string) => label.charAt(0).toLocaleLowerCase("es") + label.slice(1)

/**
 * «Ver y responder» (tablero 3): el presupuesto como lo ve la persona, en «Su
 * enlace» y en el portal. Cada línea se marca para aceptarla; lo que no marca
 * queda «para después». Con varias opciones elige una y, dentro de ella, puede
 * dejar algo para después. Los totales son los del servidor: aquí solo se
 * suma lo marcado para decir «Aceptas S/ 360 de S/ 540». Lo que explica (lo
 * encontrado, lo propuesto, cómo se hace) sale solo si llega: sin explicación
 * se ve con su nombre y su precio.
 */
export function BudgetResponder({
  budget,
  pending,
  error,
  onAnswer,
}: {
  budget: PortalBudget
  pending: boolean
  error: string | null
  onAnswer: (answer: BudgetAnswer) => void
}) {
  const several = budget.options.length > 1
  const chosen = budget.options.find((option) => option.decision === "elegida") ?? null
  // Va elegida de antemano solo la que su odontólogo marcó como recomendada: si nadie marcó
  // ninguna, elige la persona (revisión del 26 nov). Con una sola opción no hay nada que elegir.
  const recommended = budget.options.find((option) => option.isRecommended) ?? null
  // Lo que la persona decide es un formulario: la opción elegida y las líneas que deja para después.
  // Por omisión todo va marcado: lo habitual es aceptar lo que propone su odontólogo.
  const [defaults] = useState<{ pickedOptionId: string | null; unchecked: string[] }>(() => ({
    pickedOptionId: chosen?.id ?? (several ? (recommended?.id ?? null) : null),
    unchecked: [],
  }))
  const form = useAppForm({ defaultValues: defaults })
  const pickedOptionId = useStore(form.store, (state) => state.values.pickedOptionId)
  const uncheckedIds = useStore(form.store, (state) => state.values.unchecked)
  const unchecked = new Set(uncheckedIds)
  const setPickedOptionId = (next: string | null) => form.setFieldValue("pickedOptionId", next)
  const setUnchecked = (next: Set<string>) => form.setFieldValue("unchecked", [...next])
  const viewedOption =
    chosen ??
    budget.options.find((option) => option.id === pickedOptionId) ??
    (several ? null : (budget.options[0] ?? null))
  // Con varias y ninguna elegida todavía, no se muestran líneas: serían las de todas mezcladas.
  const choosing = several && !viewedOption
  const lines = viewedOption
    ? budget.items.filter((item) => item.optionId === viewedOption.id)
    : choosing
      ? []
      : budget.items
  const open = (decision: string) => decision !== "aceptado" && decision !== "rechazado"
  const accepted = (planItemId: string, decision: string) =>
    open(decision) ? !unchecked.has(planItemId) : decision === "aceptado"
  // Con dos monedas en el presupuesto, cada línea dice la suya; con una, la dice el total.
  const twoCurrencies = new Set(budget.items.map((item) => item.currency)).size > 1
  // Lo marcado, con la misma regla del servidor; sin nada marcado, cero en su moneda.
  const acceptedText = portalTotalsText(
    {
      totals: sumAcceptedByCurrency(
        lines.map((item) => ({
          lineTotalCents: item.lineTotalCents,
          decision: accepted(item.planItemId, item.decision) ? "aceptado" : null,
          currency: item.currency,
        })),
      ),
      totalCents: 0,
    },
    budget,
  )
  const totalText = portalTotalsText(several && viewedOption ? viewedOption : budget, budget)
  const anyOpen = (choosing ? budget.items : lines).some((item) => open(item.decision))
  const hasSessions = lines.some((item) => item.billingMode === "session")
  // Sin elegir opción, todo queda para después: cada tratamiento una vez, sin camino elegido. Solo
  // aceptar pide elegir una (revisión de código del 26 nov), como lo responde el servidor.
  // Lo que ya se hizo («realizado», «en curso») no se deja para después: queda fuera (QA del 26 nov).
  const postponedItems = [
    ...new Map(budget.items.filter((item) => open(item.decision) && !executed(item.itemStatus)).map((item) => [item.planItemId, item])).values(),
  ]
  // Un envío a la vez: la marca es síncrona, así un segundo toque antes de que el padre pinte `pending` no
  // manda otra respuesta. Se suelta cuando el padre termina (con éxito o con su error).
  const sent = useRef(false)
  // biome-ignore lint/correctness/useExhaustiveDependencies: se suelta al terminar el envío del padre o al llegar su error.
  useEffect(() => {
    if (!pending) sent.current = false
  }, [pending, error])
  const answer = () => {
    if (pending || sent.current) return
    sent.current = true
    sendAnswer()
  }
  const sendAnswer = () =>
    onAnswer(
      choosing
        ? { optionId: null, decisions: postponedItems.map((item) => ({ planItemId: item.planItemId, decision: "pospuesto" as const })) }
        : {
            optionId: several ? (viewedOption?.id ?? null) : null,
            decisions: lines
              .filter((item) => open(item.decision) && !(executed(item.itemStatus) && unchecked.has(item.planItemId)))
              .map((item) => ({
                planItemId: item.planItemId,
                decision: unchecked.has(item.planItemId) ? "pospuesto" : "aceptado",
              })),
          },
    )
  const noneMarked = lines
    .filter((item) => open(item.decision))
    .every((item) => unchecked.has(item.planItemId))
  const label = choosing
    ? "Lo dejo para después"
    : several && !chosen && viewedOption
      ? `Elijo la ${midLabel(viewedOption.label)}`
      : noneMarked
        ? "Lo dejo para después"
        : "Acepto lo marcado"

  // Lo que se reparte en el tiempo o avisa, una vez por tratamiento que lo traiga.
  const guided = lines.filter((item) => item.patientGuide)
  const schedules = guided.filter((item) => item.patientGuide?.schedule?.length)
  const warnings = guided.filter((item) => item.patientGuide?.warnings)
  const excludes = guided.filter((item) => item.patientGuide?.excludes)
  const terms = budget.terms

  return (
    <div className="flex flex-col gap-4">
      {/* Quién: lo dice la cabecera de cada página, con el nombre de la clínica. */}
      {budget.validUntil ? (
        <p className="text-sm text-muted-foreground">
          Vigente hasta el {civilDay(budget.validUntil, budget.locale)}
        </p>
      ) : null}
      {budget.findings ? (
        <section aria-label="Lo que encontramos" className="flex flex-col gap-1 text-sm">
          <h3 className="font-semibold">Lo que encontramos</h3>
          <Text>{budget.findings}</Text>
        </section>
      ) : null}
      {budget.proposal || guided.length > 0 ? (
        <h3 className="text-sm font-semibold">Lo que te proponemos</h3>
      ) : null}
      {budget.proposal ? <p className="text-sm whitespace-pre-wrap">{budget.proposal}</p> : null}

      {several && !chosen ? (
        <FieldSet className="gap-2">
          <FieldLegend className="mb-2 text-sm font-semibold">Elige una</FieldLegend>
          <RadioGroup
            value={pickedOptionId ?? ""}
            onValueChange={(value) => {
              setPickedOptionId(typeof value === "string" && value ? value : null)
              setUnchecked(new Set())
            }}
          >
            {budget.options.map((option) => (
              <label
                key={option.id}
                htmlFor={`opcion-${option.id}`}
                className="flex min-h-11 cursor-pointer items-start gap-3 rounded-xl border bg-card p-3 text-sm has-[[data-checked]]:border-primary has-[[data-checked]]:bg-primary-soft"
              >
                <RadioGroupItem id={`opcion-${option.id}`} value={option.id} className="mt-0.5" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="font-semibold">
                    {option.name?.trim() || option.label} · {portalTotalsText(option, budget)}
                  </span>
                  {option.isRecommended ? (
                    <span className="text-muted-foreground">La recomienda tu {appWords().clinician.one}</span>
                  ) : null}
                  {/* Cada línea en su renglón: seguidas con «·», a 390 px no se veía dónde acababa una
                      (verificador 2 del 27 nov). Dentro de la etiqueta va con roles, no con <ul>. */}
                  <span
                    role="list"
                    aria-label={`${option.name?.trim() || option.label}: lo que incluye`}
                    className="flex flex-col text-muted-foreground"
                  >
                    {budget.items
                      .filter((item) => item.optionId === option.id)
                      .map((item) => (
                        <span key={item.planItemId} role="listitem">
                          {lineName(item)}
                        </span>
                      ))}
                  </span>
                  {option.pros ? <span className="mt-1">A favor: {option.pros}</span> : null}
                  {option.cons ? <span className="mt-1">A considerar: {option.cons}</span> : null}
                </span>
              </label>
            ))}
          </RadioGroup>
          <p className="text-sm text-muted-foreground">
            Dentro de la opción, puedes dejar algo para después.
          </p>
        </FieldSet>
      ) : several && viewedOption ? (
        <p className="text-sm font-semibold">Elegiste la {viewedOption.label.toLowerCase()}</p>
      ) : null}

      {choosing ? null : (
        <ul className="flex flex-col divide-y rounded-2xl border bg-card">
          {lines.map((item) => {
            const id = `linea-${item.planItemId}`
            const isOpen = open(item.decision)
            const checked = accepted(item.planItemId, item.decision)
            const detail = [
              item.billingMode === "session"
                ? item.sessionsPlanned === 1
                  ? "1 sesión"
                  : item.sessionsPlanned
                    ? `${item.sessionsPlanned} sesiones`
                    : "Se paga en cada visita"
                : null,
              item.promotionName ? `Promoción: ${item.promotionName}` : null,
              !checked
                ? item.decision === "rechazado"
                  ? "No lo aceptaste"
                  : "Lo dejo para después"
                : null,
            ]
              .filter(Boolean)
              .join(" · ")
            const guideRows = lineGuideRows(item.patientGuide)
            return (
              <li key={item.planItemId} className="flex flex-col p-3 text-sm">
                <div className="flex items-center gap-3">
                  {isOpen ? (
                    <Checkbox
                      id={id}
                      checked={checked}
                      disabled={pending}
                      onCheckedChange={(next) => {
                        const copy = new Set(unchecked)
                        if (next === true) copy.delete(item.planItemId)
                        else copy.add(item.planItemId)
                        setUnchecked(copy)
                      }}
                    />
                  ) : checked ? (
                    <Check className="size-4 text-success" aria-label="Aceptado" />
                  ) : (
                    <Minus className="size-4 text-muted-foreground" aria-label="No aceptado" />
                  )}
                  <label
                    htmlFor={isOpen ? id : undefined}
                    className="flex min-h-11 min-w-0 flex-1 cursor-pointer flex-col justify-center"
                  >
                    <span className="font-medium">{lineName(item)}</span>
                    {detail ? <span className="text-muted-foreground">{detail}</span> : null}
                  </label>
                  <span className="whitespace-nowrap font-medium tabular-nums">
                    {formatPortalMoney(
                      item.lineTotalCents,
                      item.currency,
                      budget.locale,
                      !twoCurrencies,
                    )}
                  </span>
                </div>
                {guideRows.length > 0 ? (
                  // Fuera de la etiqueta de la casilla: tocarlo no marca ni desmarca.
                  <details className="group mt-1 pl-7">
                    <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1 text-primary [&::-webkit-details-marker]:hidden">
                      Cómo es este tratamiento
                      <ChevronDown
                        aria-hidden
                        className="size-4 transition-transform group-open:rotate-180 motion-reduce:transition-none"
                      />
                    </summary>
                    <dl className="flex flex-col gap-1.5 pb-1 text-muted-foreground">
                      {guideRows.map(([term, text]) => (
                        <div key={term}>
                          <dt className="font-medium text-foreground">{term}</dt>
                          <dd className="whitespace-pre-wrap">{text}</dd>
                        </div>
                      ))}
                    </dl>
                  </details>
                ) : null}
              </li>
            )
          })}
        </ul>
      )}

      {choosing ? null : (
        <p className="text-sm font-semibold" aria-live="polite">
          Aceptas {acceptedText} de {totalText}
        </p>
      )}
      {hasSessions ? (
        <p className="text-sm text-muted-foreground">
          No lo pagas todo desde el primer día: lo que se cobra por visita se paga en cada visita.
        </p>
      ) : null}

      {excludes.length > 0 ? (
        <Fold title="Qué no incluye">
          {excludes.map((item) => (
            <p key={item.planItemId}>
              <span className="font-medium text-foreground">{item.title}:</span>{" "}
              {item.patientGuide?.excludes}
            </p>
          ))}
        </Fold>
      ) : null}
      {schedules.length > 0 ? (
        <Fold title="Calendario">
          {schedules.map((item) => (
            <div key={item.planItemId}>
              <p className="font-medium text-foreground">{item.title}</p>
              <ul>
                {item.patientGuide?.schedule?.map((step) => (
                  <li key={`${step.when}-${step.what}`}>
                    {step.when}: {step.what}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </Fold>
      ) : null}
      {warnings.length > 0 ? (
        <Fold title="Señales de alarma">
          {warnings.map((item) => (
            <p key={item.planItemId} className="whitespace-pre-wrap">
              <span className="font-medium text-foreground">{item.title}:</span>{" "}
              {item.patientGuide?.warnings}
            </p>
          ))}
        </Fold>
      ) : null}
      {terms?.payment || terms?.change ? (
        <Fold title="Condiciones">
          {terms.payment ? (
            <div>
              <p className="font-medium text-foreground">Cómo se paga</p>
              <Text>{terms.payment}</Text>
            </div>
          ) : null}
          {terms.change ? (
            <div>
              <p className="font-medium text-foreground">Si el importe cambia</p>
              <Text>{terms.change}</Text>
            </div>
          ) : null}
        </Fold>
      ) : null}

      {budget.decidedAt ? (
        <p className="text-sm text-muted-foreground">
          Respondido el {formatPortalDate(budget.decidedAt, { locale: budget.locale })}
          {budget.acceptedByName ? ` por ${budget.acceptedByName}` : ""}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      {anyOpen ? (
        <SubmitButton
          type="button"
          className="min-h-11 w-full"
          pending={pending}
          onClick={answer}
        >
          {label}
        </SubmitButton>
      ) : null}
    </div>
  )
}
