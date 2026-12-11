import {
  Button,
  cn,
  FieldGroup,
  FormattedText,
  Input,
  InputGroup,
  InputGroupAddon,
  InputGroupInput,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  toast,
} from "@shared/ui"
import {
  FormDrawer,
  RadioChips,
  submitErrorMessage,
  useAppForm,
  useFormSubmit,
  useFormSubmitError,
  useFormSurface,
} from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { ChevronRight, MessageCircleQuestion, Plus, Settings2, Trash2 } from "lucide-react"
import { useEffect, useId, useRef, useState } from "react"
import { z } from "zod"
import { api } from "../lib/api"
import { DraftGuard } from "../lib/draft-guard"
import { when } from "../lib/orders"
import {
  type IndustryTemplate,
  type IndustryValue,
  type ProductIndustry,
  readNumber,
  type Sheet,
  type SheetQuestion,
  type TemplateField,
  type TemplateFieldType,
} from "../lib/product"
import { DataProposal, IndustryProposal, NewTypeProposal } from "./ai"
import { useProductSheetContext } from "./context"
import { FieldProblem, Section, Sub, useTyped } from "./parts"
import { ShortText } from "./short-text"
import { WarrantyLine } from "./warranty"

/**
 * Los datos del rubro (tablero 10; prototipo `ficha/datos-card.tsx`): lo que sus clientas
 * preguntan, según la plantilla de la tienda, cada uno con «No aplica». Lo que falta nunca frena la
 * venta: dice «Sofi lo necesita». Abajo, las preguntas respondidas y lo que Sofi no supo (tablero
 * 12): Ventas responde y propone; el Dueño o el Administrador lo guardan en la ficha.
 */

export const TEMPLATES_KEY = (storeId: string) => ["plantillas", storeId]
export const PRODUCT_KEY = (storeId: string, productId: string) => ["producto", storeId, productId]

/** Las plantillas de los rubros de la tienda (`GET /plantillas`), para la ficha y el catálogo. */
export function useTemplates(storeId: string) {
  return useQuery({
    queryKey: TEMPLATES_KEY(storeId),
    queryFn: () => api<{ industries: IndustryTemplate[] }>(`/api/stores/${storeId}/templates`),
    staleTime: 60_000,
  })
}

const isEmpty = (v: IndustryValue | null | undefined) =>
  v === undefined ||
  v === null ||
  v === "" ||
  (typeof v === "object" && !("noAplica" in v) && Object.keys(v).length === 0)
const isNotApplicable = (v: IndustryValue | null | undefined) =>
  !!v && typeof v === "object" && "noAplica" in v

/** Un número escrito con su unidad (h, kg, cm): se guarda al leerse. */
function NumberText({
  value,
  unit,
  onChange,
  id,
  label,
  disabled,
  className,
}: {
  value: number | null
  unit?: string
  onChange: (v: number | null) => void
  id?: string
  label?: string
  disabled?: boolean
  className?: string
}) {
  const [text, setText] = useTyped(
    value,
    (v) => (v === null ? "" : String(v).replace(".", ",")),
    readNumber,
  )
  return (
    <InputGroup className={cn("w-32", className)}>
      <InputGroupInput
        id={id}
        aria-label={label}
        inputMode="decimal"
        disabled={disabled}
        value={text}
        className="tabular-nums"
        onChange={(e) => {
          const next = e.target.value.replace(/[^0-9.,]/g, "")
          setText(next)
          if (!next.trim()) onChange(null)
          else {
            const n = readNumber(next)
            if (n !== null) onChange(n)
          }
        }}
      />
      {unit ? <InputGroupAddon align="inline-end">{unit}</InputGroupAddon> : null}
    </InputGroup>
  )
}

/** «MM/AAAA» como se escribe, y se guarda como «AAAA-MM» (ISO 8601). */
function MonthText({
  value,
  onChange,
  id,
  disabled,
}: {
  value: string | null
  onChange: (v: string | null) => void
  id: string
  disabled?: boolean
}) {
  const shown = (v: string | null) => {
    if (!v) return ""
    const [y, m] = v.split("-")
    return `${m}/${y}`
  }
  const [text, setText] = useTyped(value, shown, (t) => {
    const m = /^(\d{1,2})\s*[/.-]\s*(\d{4})$/.exec(t.trim())
    return m ? `${m[2]}-${m[1]?.padStart(2, "0")}` : null
  })
  const [bad, setBad] = useState(false)
  return (
    <div className="flex flex-col gap-1">
      <Input
        id={id}
        className="w-36"
        placeholder="MM/AAAA"
        inputMode="numeric"
        disabled={disabled}
        value={text}
        aria-invalid={bad || undefined}
        onChange={(e) => setText(e.target.value)}
        onBlur={() => {
          const t = text.trim()
          if (!t) {
            setBad(false)
            return onChange(null)
          }
          const m = /^(\d{1,2})\s*[/.-]\s*(\d{4})$/.exec(t)
          const month = Number(m?.[1])
          setBad(!m || month < 1 || month > 12)
          if (m && month >= 1 && month <= 12) onChange(`${m[2]}-${String(month).padStart(2, "0")}`)
        }}
      />
      {bad ? <FieldProblem message="Escríbelo como 06/2028" /> : null}
    </div>
  )
}

function Field({ field }: { field: TemplateField }) {
  const { draft, edit, change, errors } = useProductSheetContext()
  const id = useId()
  const value = draft.industryData[field.key]
  const empty = isEmpty(value)
  const notApplicable = isNotApplicable(value)
  const sizes =
    draft.grid?.columnName !== null && draft.grid ? draft.grid.columns.map((c) => c.value) : []
  const set = (next: IndustryValue | null, group?: string) =>
    change(
      `${field.label}: ${typeof next === "string" ? next || "vacío" : next === null ? "vacío" : "cambió"}`,
      (d) => {
        if (next === null) delete d.industryData[field.key]
        else d.industryData[field.key] = next
      },
      { group },
    )
  const error = errors[`industryData.${field.key}`]

  let control: React.ReactNode = null
  if (notApplicable)
    control = <p className="text-sm text-muted-foreground">No aplica a este producto.</p>
  else if (field.type === "option")
    control = (
      <RadioChips
        aria-labelledby={`${id}-l`}
        value={typeof value === "string" ? value : null}
        options={(field.options ?? []).map((o) => ({ value: o, label: o }))}
        disabled={!edit}
        onChange={(o) => set(o)}
      />
    )
  else if (field.type === "text")
    control = (
      <ShortText
        id={id}
        label={field.label}
        phrases={field.phrases}
        value={typeof value === "string" ? value : ""}
        invalid={Boolean(error)}
        onChange={(text) => set(text, `dato-${field.key}`)}
      />
    )
  else if (field.type === "number")
    control = (
      <NumberText
        id={id}
        unit={field.unit}
        value={typeof value === "number" ? value : null}
        disabled={!edit}
        onChange={(n) => set(n, `dato-${field.key}`)}
      />
    )
  else if (field.type === "date")
    control = (
      <MonthText
        id={id}
        value={typeof value === "string" ? value : null}
        disabled={!edit}
        onChange={(v) => set(v)}
      />
    )
  else if (field.type === "by_size") {
    const map = (value && typeof value === "object" && !notApplicable ? value : {}) as Record<
      string,
      number
    >
    control = sizes.length ? (
      <fieldset
        className="m-0 grid min-w-0 grid-cols-[repeat(auto-fill,minmax(5rem,1fr))] gap-2 border-0 p-0"
        aria-labelledby={`${id}-l`}
      >
        {sizes.map((size) => (
          <div key={size} className="flex flex-col gap-1 text-xs text-muted-foreground">
            <span aria-hidden>{size}</span>
            <NumberText
              className="w-full"
              label={`${field.label} de la ${size}`}
              unit={field.unit}
              value={map[size] ?? null}
              disabled={!edit}
              onChange={(n) => {
                const next = { ...map }
                if (n === null) delete next[size]
                else next[size] = n
                set(Object.keys(next).length ? next : null, `dato-${field.key}`)
              }}
            />
          </div>
        ))}
      </fieldset>
    ) : (
      <p className="text-sm text-muted-foreground">Primero pon sus tallas en «Variantes».</p>
    )
  } else if (field.type === "table") {
    const map = (value && typeof value === "object" && !notApplicable ? value : {}) as Record<
      string,
      (number | null)[]
    >
    const columns = field.columns ?? []
    control = sizes.length ? (
      <fieldset
        className="m-0 min-w-0 overflow-x-auto rounded-xl border p-0"
        aria-labelledby={`${id}-l`}
      >
        <table className="w-full text-sm">
          <thead className="bg-surface-muted text-xs text-muted-foreground">
            <tr>
              <th className="px-3 py-2 text-left font-semibold">Talla</th>
              {columns.map((c) => (
                <th key={c} className="px-3 py-2 text-left font-semibold">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {sizes.map((size) => (
              <tr key={size} className="border-t">
                <th className="px-3 py-1.5 text-left font-medium">{size}</th>
                {columns.map((c, ci) => (
                  <td key={c} className="px-2 py-1.5">
                    <NumberText
                      className="w-24"
                      unit={field.unit}
                      label={`${c} de la ${size}`}
                      value={map[size]?.[ci] ?? null}
                      disabled={!edit}
                      onChange={(n) => {
                        const row = columns.map((_, j) => (j === ci ? n : (map[size]?.[j] ?? null)))
                        const next = { ...map, [size]: row }
                        if (row.every((x) => x === null)) delete next[size]
                        set(Object.keys(next).length ? next : null, `dato-${field.key}`)
                      }}
                    />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </fieldset>
    ) : (
      <p className="text-sm text-muted-foreground">Primero pon sus tallas en «Variantes».</p>
    )
  }

  return (
    <div id={`dato-${field.key}`} className="flex scroll-mt-24 flex-col gap-2 rounded-xl">
      <div className="flex min-h-5 flex-wrap items-center gap-2">
        <label htmlFor={id} id={`${id}-l`} className="text-sm font-medium">
          {field.label}
        </label>
        {edit ? (
          <Button
            size="xs"
            variant="ghost"
            className="ml-auto text-muted-foreground"
            aria-pressed={notApplicable}
            onClick={() => set(notApplicable ? null : { noAplica: true })}
          >
            {notApplicable ? "Sí aplica" : "No aplica"}
          </Button>
        ) : null}
      </div>
      {control}
      <DataProposal
        field={field}
        empty={empty}
        current={
          !empty && (typeof value === "string" || typeof value === "number")
            ? String(value)
            : undefined
        }
      />
      <FieldProblem message={error} />
    </div>
  )
}

interface QuestionRow {
  /** La clave de una pregunta que ya está; sin ella, una nueva de la tienda. */
  key?: string
  label: string
  own: boolean
  removed: boolean
  needed: boolean
  type: TemplateFieldType
  options?: string[]
  unit?: string
}

const sameLabel = (a: string, b: string) => a.localeCompare(b, "es", { sensitivity: "base" }) === 0

/**
 * «Agregar o quitar preguntas» (tablero 06, B y C): cada pregunta con su nombre y «Dejar de
 * pedirlo»; lo demás, plegado en «Personalizar». Cómo se responde no se pregunta: una pregunta
 * nueva se responde con un texto. Siempre dice a cuántos productos toca. Lo que ya se escribió en
 * los productos no se borra.
 */
function TemplateDrawer({
  template,
  onClose,
}: {
  template: IndustryTemplate
  onClose: () => void
}) {
  const { store, sheet } = useProductSheetContext()
  const queryClient = useQueryClient()
  const save = useMutation({
    mutationFn: (fields: unknown[]) =>
      api(`/api/stores/${store.id}/templates/${template.id}`, {
        method: "PATCH",
        body: { fields },
      }),
  })
  const many = `${template.products} ${template.products === 1 ? "producto" : "productos"} de ${template.label}`
  const form = useAppForm({
    defaultValues: {
      rows: template.fields.map<QuestionRow>((f) => ({
        key: f.key,
        label: f.label,
        own: Boolean(f.own),
        removed: false,
        needed: f.needed,
        type: f.type,
      })),
      newLabel: "",
    },
    onSubmit: async ({ value }) => {
      const rows = [...value.rows]
      if (value.newLabel.trim())
        rows.push({
          label: value.newLabel.trim(),
          own: true,
          removed: false,
          needed: false,
          type: "text",
        })
      await save.mutateAsync(
        rows
          .filter((r) => r.key || !r.removed)
          .map((r) =>
            r.key
              ? {
                  key: r.key,
                  needed: r.needed,
                  hidden: r.removed,
                  ...(r.own ? { label: r.label } : {}),
                }
              : {
                  label: r.label,
                  type: r.type,
                  needed: false,
                  ...(r.options ? { options: r.options } : {}),
                  ...(r.unit ? { unit: r.unit } : {}),
                },
          ),
      )
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: TEMPLATES_KEY(store.id) }),
        queryClient.invalidateQueries({ queryKey: PRODUCT_KEY(store.id, sheet.id) }),
      ])
      toast.success(`Preguntas de ${template.label} guardadas`)
      onClose()
    },
  })
  const surface = useFormSurface(form, {
    fieldMap: (key) => (key.startsWith("fields.") ? "newLabel" : undefined),
  })
  const [open, setOpen] = useState<number | null>(null)
  return (
    <FormDrawer
      {...surface}
      open
      title={`Las preguntas de ${template.label}`}
      description={`¿Qué le quieres contar a tu clienta de este producto? ${
        template.products > 1
          ? `Vale para tus ${many}.`
          : `Vale para todos tus productos de ${template.label}.`
      }`}
      onClose={onClose}
      submitLabel="Listo"
    >
      <FieldGroup className="gap-4">
        <form.Subscribe selector={(s) => s.values.rows}>
          {(rows) => {
            const set = (next: QuestionRow[]) => form.setFieldValue("rows", next)
            const move = (i: number, by: number) => {
              const next = [...rows]
              const [row] = next.splice(i, 1)
              next.splice(i + by, 0, row as QuestionRow)
              set(next)
              setOpen(i + by)
            }
            const suggested = template.suggestions.filter(
              (sug) => !rows.some((r) => sameLabel(r.label, sug.label)),
            )
            return (
              <>
                <ul className="flex flex-col divide-y">
                  {rows.map((row, i) => (
                    <li
                      key={row.key ?? `nueva-${row.label}`}
                      className="flex flex-col gap-2 py-3 first:pt-0"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <button
                          type="button"
                          aria-expanded={open === i}
                          disabled={row.removed}
                          onClick={() => setOpen(open === i ? null : i)}
                          className="flex min-h-11 min-w-0 flex-1 items-center gap-1.5 rounded-lg text-left text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring/40 disabled:text-muted-foreground disabled:line-through"
                        >
                          <ChevronRight
                            aria-hidden
                            className={cn(
                              "size-4 shrink-0 transition-transform motion-reduce:transition-none",
                              open === i && "rotate-90",
                            )}
                          />
                          <span className="truncate">{row.label}</span>
                          {row.own && !row.removed ? (
                            <span className="text-xs font-normal text-muted-foreground">
                              Lo agregaste tú
                            </span>
                          ) : null}
                        </button>
                        <Button
                          type="button"
                          size="sm"
                          variant="ghost"
                          className="touch:h-11"
                          onClick={() =>
                            set(rows.map((r, j) => (j === i ? { ...r, removed: !r.removed } : r)))
                          }
                        >
                          {row.removed ? "Volver a pedirlo" : "Dejar de pedirlo"}
                        </Button>
                      </div>
                      {row.removed && row.key ? (
                        <p role="status" className="text-sm text-muted-foreground">
                          Se quita de {many}. Lo que ya escribiste se guarda por si lo vuelves a
                          pedir.
                        </p>
                      ) : null}
                      {open === i && !row.removed ? (
                        <div className="flex flex-col gap-3 rounded-xl bg-muted/50 p-3">
                          <span className="text-xs font-medium text-muted-foreground">
                            Personalizar
                          </span>
                          {row.own ? (
                            <form.AppField name={`rows[${i}].label`}>
                              {(field) => (
                                <field.TextField label="Cambiar el nombre" maxLength={60} />
                              )}
                            </form.AppField>
                          ) : null}
                          <div className="flex flex-wrap items-center gap-2 text-sm">
                            Subir o bajar en la lista
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="touch:h-11"
                              disabled={i === 0}
                              onClick={() => move(i, -1)}
                            >
                              Subir
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              className="touch:h-11"
                              disabled={i === rows.length - 1}
                              onClick={() => move(i, 1)}
                            >
                              Bajar
                            </Button>
                          </div>
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ul>
                {suggested.length ? (
                  <div className="flex flex-col gap-2">
                    <span className="text-sm text-muted-foreground" id="sugeridas-l">
                      Otras cosas que suelen preguntar de {template.label.toLowerCase()} (toca para
                      agregar):
                    </span>
                    <ul aria-labelledby="sugeridas-l" className="flex flex-wrap gap-1.5">
                      {suggested.map((sug) => (
                        <li key={sug.label}>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="touch:h-11 rounded-full"
                            onClick={() =>
                              set([...rows, { ...sug, own: true, removed: false, needed: false }])
                            }
                          >
                            <Plus aria-hidden />
                            {sug.label}
                          </Button>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
              </>
            )
          }}
        </form.Subscribe>
        <form.AppField name="newLabel">
          {(field) => (
            <field.TextField
              label="Agregar otra con mi nombre"
              placeholder="Ej.: ¿Es vegano?"
              description="Tu clienta lo lee como lo escribas. Se responde con un texto."
              maxLength={60}
            />
          )}
        </form.AppField>
      </FieldGroup>
    </FormDrawer>
  )
}

/**
 * La respuesta a una pregunta que Sofi no supo: un formulario por pregunta. Lo escrito queda en
 * `drafts` de la ficha (no se pierde si otra pregunta se contesta y la lista se reordena) y el aviso
 * de salir cuenta lo que falta guardar. Vacía no se envía y lo dice en su caja; el rechazo del
 * servidor sale junto a ella.
 */
function AnswerBox({
  q,
  edit,
  draft,
  onDraft,
  onSend,
}: {
  q: SheetQuestion
  edit: boolean
  draft: string | undefined
  onDraft: (text: string) => void
  onSend: (answer: string) => Promise<void>
}) {
  const form = useAppForm({
    defaultValues: { answer: draft ?? q.answer ?? "" },
    validators: {
      onSubmit: z.object({ answer: z.string().trim().min(1, "Escribe tu respuesta.") }),
    },
    onSubmit: async ({ value }) => {
      await onSend(value.answer.trim())
    },
  })
  const submit = useFormSubmit(form)
  const error = useFormSubmitError(form)
  const sending = useStore(form.store, (state) => state.isSubmitting)
  return (
    <form noValidate className="flex flex-col gap-2" onSubmit={submit}>
      <form.AppField name="answer" listeners={{ onChange: ({ value }) => onDraft(value) }}>
        {(field) => (
          <field.FormattedTextField
            label={`Tu respuesta a «${q.question}»`}
            hideLabel
            profile="whatsapp"
            maxLength={1000}
            placeholder="Tu respuesta. Sofi la usará la próxima vez."
          />
        )}
      </form.AppField>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
      <div className="flex justify-end">
        <Button type="submit" size="sm" disabled={sending}>
          {edit ? "Guardar en la ficha" : "Proponer la respuesta"}
        </Button>
      </div>
    </form>
  )
}

/** Lo que Sofi no supo y las preguntas respondidas de la ficha. */
export function Questions() {
  const { sheet, store, edit } = useProductSheetContext()
  const queryClient = useQueryClient()
  const answers = store.permissions.includes("sales.handle")
  const [adding, setAdding] = useState(false)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const done = (product: Sheet, message: string) => {
    queryClient.setQueryData(PRODUCT_KEY(store.id, sheet.id), { product })
    void queryClient.invalidateQueries({ queryKey: ["historial", store.id, sheet.id] })
    toast.success(message)
  }
  const act = useMutation({
    mutationFn: ({ path, body }: { path: string; body?: unknown; message: string }) =>
      api<{ product: Sheet }>(`/api/stores/${store.id}${path}`, {
        method: "POST",
        body: body ?? {},
      }),
    onSuccess: (result, vars) => done(result.product, vars.message),
    onError: (error) => toast.error(submitErrorMessage(error)),
  })
  // Lo que espera respuesta: lo respondido (también en «Te toca», sin guardar) ya no espera.
  const open = sheet.questions.filter((q) => !q.savedAt && !q.answer)
  const proposed = sheet.questions.filter((q) => !q.savedAt && q.answer && q.saveRequested)
  const saved = sheet.questions.filter((q) => q.savedAt)
  // Una respuesta a medias no se pierde sin avisar: salir pregunta, como en «Te toca».
  const halfWritten = open.filter((q) => (drafts[q.id] ?? "").trim())

  return (
    <>
      <DraftGuard
        dirty={halfWritten.length > 0 && !act.isPending}
        lost={
          halfWritten.length === 1
            ? `Tu respuesta a «${halfWritten[0]!.question}» todavía no se guardó.`
            : "Tus respuestas a lo que Sofi no supo todavía no se guardaron."
        }
      />
      {open.length && (answers || edit) ? (
        <>
          <Sub id="no-supo">Lo que Sofi no supo</Sub>
          <ul className="flex flex-col gap-2">
            {open.map((q) => (
              <li
                key={q.id}
                className="flex flex-col gap-2 rounded-xl border border-warning/40 p-3 text-sm"
              >
                <span className="flex items-start gap-2">
                  <MessageCircleQuestion
                    className="mt-0.5 size-4 shrink-0 text-warning"
                    aria-hidden
                  />
                  <span className="flex min-w-0 flex-col">
                    <span className="font-medium">{q.question}</span>
                    <span className="text-xs text-muted-foreground">
                      {q.askedBy ?? "Sofi"} · {when(q.askedAt)}
                      {q.test ? " · en una prueba" : ""}
                    </span>
                  </span>
                </span>
                {answers || edit ? (
                  <AnswerBox
                    q={q}
                    edit={edit}
                    draft={drafts[q.id]}
                    onDraft={(text) => setDrafts((all) => ({ ...all, [q.id]: text }))}
                    onSend={async (answer) => {
                      // La respuesta se guarda en la ficha que Sofi usa con clientas: solo con el sí de quien la envía.
                      const result = await api<{ product: Sheet }>(
                        `/api/stores/${store.id}/questions/${q.id}/answer`,
                        { method: "POST", body: { answer, save: true } },
                      )
                      done(
                        result.product,
                        edit
                          ? "Guardado en la ficha: Sofi ya lo sabe"
                          : "Propuesta enviada: la guarda el Dueño",
                      )
                    }}
                  />
                ) : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      {proposed.length ? (
        <>
          <Sub>Propuestas para guardar</Sub>
          <ul className="flex flex-col gap-2">
            {proposed.map((q) => (
              <li
                key={q.id}
                className="flex flex-col gap-2 rounded-xl bg-surface-muted px-3 py-2.5 text-sm"
              >
                <span className="font-medium">{q.question}</span>
                <FormattedText value={q.answer} className="space-y-1" />
                <span className="text-xs text-muted-foreground">
                  Propuso {q.answeredBy ?? "alguien del equipo"}
                  {edit ? "" : " · la guarda el Dueño o un Administrador"}
                </span>
                {edit ? (
                  <div className="flex justify-end gap-2">
                    <Button
                      size="sm"
                      disabled={act.isPending}
                      onClick={() =>
                        act.mutate({
                          path: `/questions/${q.id}/save`,
                          message: "Guardado en la ficha: Sofi ya lo sabe",
                        })
                      }
                    >
                      Guardar en la ficha
                    </Button>
                  </div>
                ) : null}
              </li>
            ))}
          </ul>
        </>
      ) : null}
      <Sub
        id="preguntas"
        action={
          edit && !adding ? (
            <Button size="sm" variant="ghost" onClick={() => setAdding(true)}>
              <Plus aria-hidden />
              Pregunta
            </Button>
          ) : null
        }
      >
        Preguntas respondidas
      </Sub>
      {saved.length === 0 && !adding ? (
        <p className="text-sm text-muted-foreground">
          Cuando Sofi no sepa algo, aparece arriba para responderlo, y la respuesta queda aquí.
        </p>
      ) : null}
      <ul className="flex flex-col gap-2">
        {saved.map((q) => (
          <li
            key={q.id}
            className="group flex items-start gap-3 rounded-xl bg-surface-muted px-3 py-2.5 text-sm"
          >
            <MessageCircleQuestion
              className="mt-0.5 size-4 shrink-0 text-muted-foreground"
              aria-hidden
            />
            <span className="flex min-w-0 flex-1 flex-col gap-0.5">
              <span className="font-medium">{q.question}</span>
              <FormattedText value={q.answer} className="space-y-1" />
              <span className="text-xs text-muted-foreground">
                {q.savedBy ?? q.answeredBy ?? "La tienda"} · {q.savedAt ? when(q.savedAt) : ""}
              </span>
            </span>
            {edit ? (
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Sacar de la ficha «${q.question}»`}
                className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100 max-md:opacity-100"
                disabled={act.isPending}
                onClick={() =>
                  act.mutate({
                    path: `/questions/${q.id}/remove`,
                    message: "Sacada de la ficha: Sofi ya no la usa",
                  })
                }
              >
                <Trash2 aria-hidden />
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {adding ? <NewQuestion onClose={() => setAdding(false)} onDone={done} /> : null}
    </>
  )
}

function NewQuestion({
  onClose,
  onDone,
}: {
  onClose: () => void
  onDone: (product: Sheet, message: string) => void
}) {
  const { store, sheet } = useProductSheetContext()
  const add = useMutation({
    mutationFn: (body: { question: string; answer: string }) =>
      api<{ product: Sheet }>(`/api/stores/${store.id}/products/${sheet.id}/questions`, {
        method: "POST",
        body,
      }),
  })
  const form = useAppForm({
    defaultValues: { question: "", answer: "" },
    validators: {
      onSubmit: z.object({
        question: z.string().trim().min(3, "Escribe la pregunta de la clienta"),
        answer: z.string().trim().min(1, "Escribe tu respuesta"),
      }),
    },
    onSubmit: async ({ value }) => {
      const { product } = await add.mutateAsync({
        question: value.question.trim(),
        answer: value.answer.trim(),
      })
      onDone(product, "Respuesta guardada: Sofi la usará la próxima vez")
      onClose()
    },
  })
  const surface = useFormSurface(form)
  return (
    <FormDrawer
      {...surface}
      open
      title="Una pregunta que ya te hacen"
      description="Respóndela una vez y queda en la ficha: Sofi la usa la próxima vez."
      onClose={onClose}
      submitLabel="Guardar la respuesta"
    >
      <FieldGroup className="gap-5">
        <form.AppField name="question">
          {(field) => (
            <field.TextField
              label="La pregunta"
              placeholder="¿Se puede lavar en lavadora?"
              maxLength={300}
              autoFocus
            />
          )}
        </form.AppField>
        <form.AppField name="answer">
          {(field) => <field.TextareaField label="Tu respuesta" rows={3} maxLength={1000} />}
        </form.AppField>
      </FieldGroup>
    </FormDrawer>
  )
}

/**
 * «Otro tipo: ponle nombre» (decisión 1): la tienda crea un tipo suyo («Velas») y queda en su
 * lista, con las preguntas que elija. Si el nombre ya es un tipo, se usa ese.
 */
function NewType({
  onCreated,
  onCancel,
}: {
  onCreated: (id: ProductIndustry, fresh: boolean) => void
  onCancel: () => void
}) {
  const { store } = useProductSheetContext()
  const client = useQueryClient()
  const create = useMutation({
    mutationFn: (value: string) =>
      api<{ id: ProductIndustry; label: string }>(`/api/stores/${store.id}/product-types`, {
        method: "POST",
        body: { name: value },
      }),
  })
  const form = useAppForm({
    defaultValues: { name: "" },
    validators: {
      onSubmit: z.object({ name: z.string().trim().min(1, "Escribe el nombre del tipo") }),
    },
    onSubmit: async ({ value }) => {
      const made = await create.mutateAsync(value.name.trim())
      const before = client.getQueryData<{ industries: IndustryTemplate[] }>(
        TEMPLATES_KEY(store.id),
      )
      const known = before?.industries.find((t) => t.id === made.id)
      await client.invalidateQueries({ queryKey: TEMPLATES_KEY(store.id) })
      onCreated(made.id, !known || known.fields.length === 0)
    },
  })
  const submit = useFormSubmit(form, { fieldMap: () => "name" })
  const error = useFormSubmitError(form)
  return (
    <form noValidate className="flex flex-col gap-1.5" onSubmit={submit}>
      <form.AppField name="name">
        {(field) => (
          <field.TextField
            label="Nombre del tipo"
            maxLength={40}
            autoFocus
            placeholder="Velas"
            inputClassName="max-w-60 touch:h-11"
            description="Queda en tu lista de tipos, con las preguntas que tú elijas."
          />
        )}
      </form.AppField>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" className="touch:h-11" disabled={create.isPending}>
          Usar este tipo
        </Button>
        <Button type="button" size="sm" variant="ghost" className="touch:h-11" onClick={onCancel}>
          Dejar como está
        </Button>
      </div>
      {error ? (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      ) : null}
    </form>
  )
}

/**
 * «Cuéntale a tu clienta» (tablero 06): el tipo en una línea, «Tipo: Calzado · Cambiar», y debajo
 * lo que la ficha pregunta de ese tipo. Para quién es se dice una vez, arriba. Las preguntas se
 * agregan o se quitan con «Agregar o quitar preguntas», al final.
 */
export function DataCard({ templates }: { templates: IndustryTemplate[] }) {
  const { draft, sheet, edit, change, store } = useProductSheetContext()
  const queryClient = useQueryClient()
  const [adjusting, setAdjusting] = useState(false)
  const [choosing, setChoosing] = useState(false)
  const [naming, setNaming] = useState(false)
  const choose = (v: ProductIndustry) => {
    setChoosing(false)
    setNaming(false)
    if (v === draft.industry) return
    change(`Tipo: ${templates.find((t) => t.id === v)?.label ?? v}`, (d) => {
      // Lo del tipo de antes queda guardado sin mostrarse: si vuelve, vuelve con sus datos.
      d.industry = v
    })
  }
  const industry = templates.find((t) => t.id === draft.industry) ?? null
  // Lo que se ve es la plantilla de la tienda de ese tipo; si recién se eligió, la de la tienda.
  const fields = draft.industry === sheet.industry ? sheet.template : (industry?.fields ?? [])
  const filled = fields.filter((f) => !isEmpty(draft.industryData[f.key])).length
  const answered = sheet.questions.filter((q) => q.savedAt).length
  const picking = choosing || !industry
  return (
    <Section
      id="datos"
      title="Cuéntale a tu clienta"
      note="Esto lo lee tu clienta y lo usa Sofi."
      summary={
        industry
          ? `${industry.label} · ${filled} de ${fields.length}${answered ? ` · ${answered} ${answered === 1 ? "pregunta respondida" : "preguntas respondidas"}` : ""}`
          : "Elige el tipo"
      }
      contains={["dato-", "preguntas", "no-supo"]}
    >
      <div className="flex flex-col gap-2">
        <div className="flex min-h-8 flex-wrap items-center gap-x-2 gap-y-1">
          <span className="text-sm font-medium" id="tipo-l">
            Tipo: {industry ? industry.label : "¿cuál es?"}
          </span>
          {edit && industry ? (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="touch:h-11 text-primary"
              aria-expanded={choosing}
              aria-label={choosing ? undefined : "Cambiar el tipo"}
              onClick={() => setChoosing(!choosing)}
            >
              {choosing ? "Dejar como está" : "Cambiar"}
            </Button>
          ) : null}
        </div>
        {picking && edit ? (
          <>
            <RadioChips
              aria-labelledby="tipo-l"
              value={draft.industry}
              options={templates.map((t) => ({ value: t.id, label: t.label }))}
              onChange={(v) => (v ? choose(v as ProductIndustry) : undefined)}
            />
            {naming ? (
              <NewType
                onCancel={() => setNaming(false)}
                onCreated={(id, fresh) => {
                  choose(id)
                  // Un tipo recién creado no tiene preguntas: se eligen ahora (tablero 06, E).
                  if (fresh) setAdjusting(true)
                }}
              />
            ) : (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                className="touch:h-11 self-start text-primary"
                onClick={() => setNaming(true)}
              >
                <Plus aria-hidden />
                Otro tipo: ponle nombre
              </Button>
            )}
            {!industry ? (
              <p className="text-sm text-muted-foreground">
                Sirve para saber qué preguntarte de este producto: cómo calza, la tela, el
                contenido…
              </p>
            ) : null}
          </>
        ) : null}
        <IndustryProposal labelOf={(id) => templates.find((t) => t.id === id)?.label ?? id} />
        {edit && !draft.industry ? (
          <NewTypeProposal
            onCreated={() => {
              // El tipo ya tiene sus preguntas: se abren para ajustarlas (D8).
              void queryClient
                .invalidateQueries({ queryKey: TEMPLATES_KEY(store.id) })
                .then(() => setAdjusting(true))
            }}
          />
        ) : null}
      </div>
      {industry ? (
        <div className="flex flex-col gap-5">
          {fields.map((f) => (
            <Field key={f.key} field={f} />
          ))}
        </div>
      ) : null}
      {edit && industry ? (
        <Button
          type="button"
          variant="outline"
          className="touch:h-11 self-start"
          onClick={() => setAdjusting(true)}
        >
          <Settings2 aria-hidden />
          Agregar o quitar preguntas
        </Button>
      ) : null}
      <WarrantyLine />
      <Questions />
      {adjusting && industry ? (
        <TemplateDrawer template={industry} onClose={() => setAdjusting(false)} />
      ) : null}
    </Section>
  )
}
