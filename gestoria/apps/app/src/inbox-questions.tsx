import { toPlain } from "@shared/text-format"
import { Button, toast } from "@shared/ui"
import { useAppForm, useFormSubmit, useFormSubmitError } from "@shared/ui-patterns"
import { useStore } from "@tanstack/react-form"
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query"
import { useState } from "react"
import { z } from "zod"
import { api } from "./lib/api"
import { HOME_KEY } from "./lib/home"
import { ImproveButton, ImproveResult, useImprove } from "./product/text"
import { SofiOrb } from "./storefront/sofi-orb"
import { useStoreContext } from "./stores"

/*
 * «Sofi espera tu respuesta» (lienzo «La ficha del producto y la vitrina», tablero 08): lo que una
 * clienta preguntó y la ficha no dice, arriba en la Bandeja. Se responde ahí mismo, sin ir a buscar
 * el producto: Sofi se lo escribe a la clienta en esa conversación y queda en la ficha para la
 * próxima. Ventas la propone para la ficha; la guarda quien cambia la ficha. Pasadas 2 horas sin
 * respuesta, Sofi le avisa a la clienta que el dato sigue pendiente (lo hace el servidor).
 */

type WaitingLine = {
  productId: string
  product: string
  question: string
  ids: string[]
  people: number
  customer: string | null
  channel: string
  conversationId: string
  askedAt: string
}

const CHANNELS: Record<string, string> = {
  whatsapp: "WhatsApp",
  instagram: "Instagram",
  messenger: "Messenger",
  web: "Tienda en línea",
}

/** «hace 1 min», «hace 3 h», «ayer». */
function since(iso: string): string {
  const minutes = Math.max(1, Math.round((Date.now() - new Date(iso).getTime()) / 60_000))
  if (minutes < 60) return `hace ${minutes} min`
  const hours = Math.round(minutes / 60)
  if (hours < 24) return `hace ${hours} h`
  return hours < 48 ? "ayer" : `hace ${Math.round(hours / 24)} días`
}

export const WAITING_KEY = (storeId: string) => ["sofi-espera", storeId]

export function SofiWaits() {
  const { store } = useStoreContext()
  const waiting = useQuery({
    queryKey: WAITING_KEY(store.id),
    queryFn: () => api<{ lines: WaitingLine[] }>(`/api/stores/${store.id}/questions/waiting`),
    refetchInterval: 15_000,
  })
  const lines = waiting.data?.lines ?? []
  const [first] = lines
  // Una línea a la vista; la respuesta se abre ahí mismo, sin empujar la Bandeja hacia abajo.
  const [open, setOpen] = useState(false)
  if (!first) return null
  return (
    <section
      aria-labelledby="sofi-espera"
      className="mb-3 overflow-hidden rounded-2xl border border-agent-border bg-agent-soft"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5">
        <SofiOrb size={28} />
        <div className="flex min-w-0 flex-1 flex-col">
          <h2 id="sofi-espera" className="text-sm font-semibold">
            Sofi espera tu respuesta
            {lines.length > 1 ? (
              <span className="font-normal text-muted-foreground">
                {" "}
                · 1 de {lines.length}: responde una y sale la siguiente
              </span>
            ) : null}
          </h2>
          <p className="truncate text-sm">
            «{first.question}»{" "}
            <span className="text-muted-foreground">
              · {first.customer?.trim() || "Una clienta"}
              {first.people > 1 ? ` y ${first.people - 1} más` : ""} ·{" "}
              {CHANNELS[first.channel] ?? "Chat"} · {first.product} · {since(first.askedAt)}
            </span>
          </p>
        </div>
        <Button
          size="sm"
          variant={open ? "ghost" : "default"}
          className="min-h-11 sm:min-h-8"
          aria-expanded={open}
          aria-controls={open ? "sofi-espera-respuesta" : undefined}
          onClick={() => setOpen(!open)}
        >
          {open ? "Ocultar" : "Responder"}
        </Button>
      </div>
      {open ? (
        <div id="sofi-espera-respuesta" className="border-t border-agent-border bg-card p-3">
          <AnswerLine key={first.ids.join()} line={first} />
        </div>
      ) : null}
    </section>
  )
}

function AnswerLine({ line }: { line: WaitingLine }) {
  const { store } = useStoreContext()
  const client = useQueryClient()
  const editor = store.permissions.includes("settings")
  const who =
    line.people > 1 ? `las ${line.people} clientas` : line.customer?.trim() || "la clienta"
  const send = useMutation({
    mutationFn: (answer: string) =>
      api<{ told: number }>(`/api/stores/${store.id}/questions/answer`, {
        method: "POST",
        body: { ids: line.ids, answer, save: true, tell: true },
      }),
    onSuccess: async () => {
      toast.success(
        editor
          ? `Respondido. Sofi se lo dice a ${who} y queda en la ficha.`
          : `Respondido. Sofi se lo dice a ${who}; la ficha la guarda el Dueño o un Administrador.`,
      )
      await client.invalidateQueries({ queryKey: WAITING_KEY(store.id) })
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
              profile="list"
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
            ? `Sofi se lo dice a ${who} y lo guarda en ${line.product}: la próxima vez responde sola.`
            : `Sofi se lo dice a ${who}. La ficha la guarda el Dueño o un Administrador.`}
        </p>
      </div>
    </form>
  )
}
