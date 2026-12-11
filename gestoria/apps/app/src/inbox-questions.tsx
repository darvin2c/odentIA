import { toPlain } from "@shared/text-format"
import { Button, toast } from "@shared/ui"
import { useAppForm, useFormSubmit, useFormSubmitError } from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { z } from "zod"
import { api } from "./lib/api"
import { HOME_KEY } from "./lib/home"
import { ImproveButton, ImproveResult, useImprove } from "./product/text"
import { useStoreContext } from "./stores"

/*
 * Lo que Sofi no supo (lienzo «La Bandeja con AI Elements», tablero 06; antes, «La ficha del
 * producto y la vitrina», tablero 08): la pregunta que la ficha del producto no responde queda
 * marcada dentro del chat de cada persona que la hizo, y Sofi sigue atendiendo ese chat. Se
 * responde ahí mismo, sin ir a buscar el producto: Sofi se lo escribe a cada persona, en su chat, y
 * queda en la ficha del producto para la próxima. Ventas la propone para la ficha; la guarda quien
 * cambia la ficha. Pasadas 2 horas sin respuesta, Sofi avisa que el dato sigue pendiente (lo hace
 * el servidor).
 */

export type QuestionAsker = {
  conversationId: string
  customer: string | null
  channel: string
  /** Si lo atiende una persona del equipo, Sofi no le dice la respuesta: se la dices tú. */
  handler: "sofi" | "person"
  askedAt: string
  /** El mensaje en que lo preguntó: ahí va la marca. Null en las de antes. */
  messageId?: string | null
}

export type WaitingLine = {
  productId: string
  product: string
  question: string
  ids: string[]
  people: number
  askers: QuestionAsker[]
}

const CHANNELS: Record<string, string> = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  messenger: "Messenger",
  web: "Tienda en línea",
}

/** Siempre se nombra a quien preguntó; sin nombre, se dice por dónde escribió. */
export function askerName(asker: Pick<QuestionAsker, "customer" | "channel">): string {
  return (
    asker.customer?.trim() || `Cliente sin nombre de ${CHANNELS[asker.channel] ?? asker.channel}`
  )
}

/** «Mónica Díaz», «Mónica Díaz y Luis Paredes», «Mónica Díaz, Luis Paredes y Ana Ruiz». */
export function namesOf(askers: Pick<QuestionAsker, "customer" | "channel">[]): string {
  const names = askers.map(askerName)
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} y ${names.at(-1)}` : (names[0] ?? "")
}

export const WAITING_KEY = (storeId: string) => ["sofi-espera", storeId]

/** Lo que Sofi espera en toda la tienda: la lista marca cada chat y cada chat, sus preguntas. */
export function useWaitingQuestions(storeId: string) {
  const waiting = useQuery({
    queryKey: WAITING_KEY(storeId),
    queryFn: () => api<{ lines: WaitingLine[] }>(`/api/stores/${storeId}/questions/waiting`),
    refetchInterval: 15_000,
  })
  return waiting.data?.lines ?? []
}

/** Las preguntas de un chat, con lo que preguntó esa persona primero. */
export function linesOf(lines: WaitingLine[], chatId: string) {
  return lines.filter((line) => line.askers.some((asker) => asker.conversationId === chatId))
}

/** «N preguntas para ti», sobre la caja del chat (como «temas por atender» en las clínicas). */
export function ChatQuestions({
  chatId,
  lines,
  onPick,
}: {
  chatId: string
  lines: WaitingLine[]
  onPick: (line: WaitingLine) => void
}) {
  // Un atajo corto: lo que explica la pregunta está en su mensaje, en el chat.
  return (
    <section aria-label="Preguntas para ti" className="flex flex-col gap-1">
      {lines.map((line) => {
        const others = line.askers.filter((asker) => asker.conversationId !== chatId)
        return (
          <button
            key={line.ids.join()}
            type="button"
            onClick={() => onPick(line)}
            className="flex min-h-11 w-full items-center gap-2 rounded-xl border border-warning/40 bg-warning/10 px-3 py-1.5 text-left text-[13px] outline-none hover:bg-warning/15 focus-visible:ring-2 focus-visible:ring-ring sm:min-h-9"
          >
            <span aria-hidden className="size-2 shrink-0 rounded-[2px] bg-warning" />
            <span className="min-w-0 flex-1 truncate">
              <b className="font-semibold">Pregunta para ti:</b> «{line.question}» · {line.product}
              {others.length ? (
                <span className="text-muted-foreground"> · también {namesOf(others)}</span>
              ) : null}
            </span>
            <span className="shrink-0 font-medium text-primary">Responder</span>
          </button>
        )
      })}
    </section>
  )
}

/**
 * A quién le escribe Sofi la respuesta: a quien ella atiende. A quien atiende una persona del
 * equipo, Sofi no le escribe (el servidor no le pasa el turno): se le dice tú en su chat.
 */
function ToldBy({ askers }: { askers: QuestionAsker[] }) {
  const sofi = askers.filter((asker) => asker.handler === "sofi")
  const team = askers.filter((asker) => asker.handler === "person")
  return (
    <span className="block text-xs text-muted-foreground">
      {sofi.length ? `Sofi se la envía a ${namesOf(sofi)}, en su chat. ` : null}
      {team.length
        ? `${namesOf(team)} ${team.length > 1 ? "están" : "está"} con el equipo: díselo tú en su chat.`
        : null}
    </span>
  )
}

/** La respuesta para la ficha, en el lugar de la caja del chat mientras se escribe. */
export function AnswerQuestion({
  line,
  asked,
  onClose,
}: {
  line: WaitingLine
  /** El mensaje de esta clienta que la hizo, citado: se sabe a qué se responde. */
  asked?: { who: string; text: string; at: string }
  onClose: () => void
}) {
  return (
    <section
      aria-label={`Respuesta para la ficha de ${line.product}`}
      className="flex flex-col gap-2 rounded-2xl border-2 border-primary/70 bg-background p-3"
    >
      <div className="flex flex-wrap items-start gap-x-3 gap-y-1">
        <p className="min-w-0 flex-1 text-sm">
          <span className="text-muted-foreground">Respuesta para la ficha de </span>
          <b>{line.product}</b>: «{line.question}»
          <ToldBy askers={line.askers} />
        </p>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="min-h-11 sm:min-h-8"
          onClick={onClose}
        >
          Cancelar
        </Button>
      </div>
      {asked ? (
        <blockquote className="border-l-2 border-warning pl-3 text-sm">
          <span className="text-xs text-muted-foreground">
            {asked.who} preguntó a las{" "}
            {new Date(asked.at).toLocaleTimeString("es", { hour: "2-digit", minute: "2-digit" })}
          </span>
          <span className="block text-pretty">«{asked.text}»</span>
        </blockquote>
      ) : null}
      <AnswerLine key={line.ids.join()} line={line} onDone={onClose} />
    </section>
  )
}

function AnswerLine({ line, onDone }: { line: WaitingLine; onDone: () => void }) {
  const { store } = useStoreContext()
  const client = useQueryClient()
  const editor = store.permissions.includes("settings")
  const told = line.askers.filter((asker) => asker.handler === "sofi")
  const said = told.length
    ? `Sofi se lo dice a ${namesOf(told)}`
    : "A quien atiende el equipo se lo dices tú"
  const send = useMutation({
    mutationFn: (answer: string) =>
      api<{ told: number }>(`/api/stores/${store.id}/questions/answer`, {
        method: "POST",
        body: { ids: line.ids, answer, save: true, tell: true },
      }),
    onSuccess: async () => {
      toast.success(
        editor
          ? `Respondido. ${said} y queda en la ficha.`
          : `Respondido. ${said}; la ficha la guarda el Dueño o un Administrador.`,
      )
      await client.invalidateQueries({ queryKey: WAITING_KEY(store.id) })
      onDone()
      void client.invalidateQueries({ queryKey: HOME_KEY(store.id) })
    },
  })
  // Lo que se le dice a la clienta y queda en la ficha: el texto con sus puntos, sin marcas.
  const plain = (text: string) => toPlain(text, { lists: "bullets" }).trim()
  const form = useAppForm({
    defaultValues: { text: "" },
    validators: {
      onSubmit: z.object({ text: z.string() }).superRefine((value, ctx) => {
        const answer = plain(value.text)
        if (!answer)
          ctx.addIssue({ code: "custom", path: ["text"], message: "Escribe la respuesta" })
        else if (answer.length > 1000)
          ctx.addIssue({ code: "custom", path: ["text"], message: "Máximo 1000 caracteres" })
      }),
    },
    onSubmit: async ({ value }) => {
      await send.mutateAsync(plain(value.text))
    },
  })
  const text = useStore(form.store, (state) => state.values.text)
  const improve = useImprove(store.id, text, 500)
  const submit = useFormSubmit(form, { fieldMap: { answer: "text" } })
  const error = useFormSubmitError(form)
  const editorId = `respuesta-${line.ids[0]}`
  return (
    <form noValidate className="flex flex-col gap-3" onSubmit={submit}>
      <div className="flex flex-col gap-2">
        <form.AppField name="text">
          {(field) => (
            <field.FormattedTextField
              id={editorId}
              label="Tu respuesta"
              profile="whatsapp"
              maxLength={500}
              placeholder="Escríbelo como se lo dirías."
              tools={
                editor ? (
                  <ImproveButton pending={improve.pending} onClick={improve.run} />
                ) : undefined
              }
            />
          )}
        </form.AppField>
        <ImproveResult
          better={improve.better}
          short={improve.short}
          onUse={(better) => {
            form.setFieldValue("text", better)
            improve.clear()
          }}
          onClear={improve.clear}
        />
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </div>
      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
        <Button type="submit" className="min-h-11 self-start" disabled={send.isPending}>
          {editor ? "Responder y guardar en la ficha" : "Responder y proponer para la ficha"}
        </Button>
        <p className="text-sm text-muted-foreground">
          {editor
            ? `Queda en la ficha de ${line.product}: la próxima vez Sofi responde sola.`
            : "La ficha la guarda el Dueño o un Administrador."}
        </p>
      </div>
    </form>
  )
}
