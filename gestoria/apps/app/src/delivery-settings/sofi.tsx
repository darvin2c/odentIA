import { Badge, Button, cn, Input } from "@odentia/ui"
import { Sparkles } from "lucide-react"
import { useEffect, useId, useRef, useState } from "react"
import { useStoreContext } from "../stores"
import { type Adjust, type Answer, type Topic, usePreview } from "./data"

/**
 * «Así lo dice Sofi» (lienzo «Entregas con un mapa real», tablero 10; decisión 20): una clienta
 * pregunta y Sofi responde con lo configurado AHORA en Entregas, en los ocho temas. Cada respuesta
 * dice por qué y trae «Cambiar» al ajuste que la produjo; si cambias un ajuste, la respuesta cambia y
 * se marca. Lo calcula el servidor con la misma cuenta de su herramienta (`ver_envio`): es una
 * vista previa y no se envía nada a nadie; en el chat, Sofi lo dice con sus palabras.
 */

const GROUPS: { name: string; topics: Topic[] }[] = [
  { name: "Precio y llegada", topics: ["price", "when", "free"] },
  { name: "Pago y si no estás", topics: ["pay_on_delivery", "not_home"] },
  { name: "Otras formas de recibir", topics: ["pickup", "agency", "no_delivery"] },
]

interface Shown {
  question: string
  answer: Answer | null
  /** Lo que dice cambió porque se guardó un ajuste. */
  changed: boolean
}

export function SofiSays({
  cityName,
  onChange,
}: {
  cityName: string | null
  onChange: (adjust: Adjust) => void
}) {
  const { store } = useStoreContext()
  const [chat, setChat] = useState<Shown[]>([])
  const [text, setText] = useState("")
  const [why, setWhy] = useState<number | null>(null)
  const id = useId()
  const samples = usePreview(store.id, {})
  const questions = chat.map((m) => m.question)
  const answers = usePreview(store.id, { questions }, questions.length > 0)
  const lastSeen = useRef<Map<string, string>>(new Map())
  // Si cambia un ajuste, Sofi responde con lo de ahora, y se ve cuál respuesta cambió.
  useEffect(() => {
    const list = answers.data?.answers
    if (!list) return
    setChat((current) =>
      current.map((m) => {
        const a = list.find((x) => x.question === m.question) ?? null
        if (!a) return m
        const before = lastSeen.current.get(m.question)
        lastSeen.current.set(m.question, a.text)
        return {
          ...m,
          answer: a,
          changed: m.changed || (before !== undefined && before !== a.text),
        }
      }),
    )
  }, [answers.data])
  const ask = (q: string) => {
    const question = q.trim()
    if (!question) return
    setChat((c) => [
      ...c
        .filter((m) => m.question !== question)
        .slice(-4)
        .map((m) => ({ ...m, changed: false })),
      { question, answer: null, changed: false },
    ])
    setWhy(null)
    setText("")
  }
  const byTopic = (topic: Topic) => samples.data?.samples.find((s) => s.topic === topic)?.question
  return (
    <section
      id="asi-lo-dice-sofi"
      tabIndex={-1}
      aria-labelledby={`${id}-t`}
      className="elevated flex flex-col gap-3 rounded-xl border bg-card p-4 outline-none focus-visible:ring-3 focus-visible:ring-ring/40 sm:p-5"
    >
      <div className="flex flex-col gap-0.5">
        <h2 id={`${id}-t`} className="flex items-center gap-2 text-base font-semibold">
          <Sparkles aria-hidden className="size-4 text-primary" />
          Así lo dice Sofi
        </h2>
        <p className="text-sm text-muted-foreground">
          Escribe como una clienta{cityName ? ` de ${cityName}` : ""}. Sofi responde con lo que
          tienes configurado ahora; si cambias un ajuste, la respuesta cambia. Es una vista previa:
          no se envía nada a nadie.
        </p>
      </div>
      <div className="flex flex-col gap-2.5">
        {GROUPS.map((g) => (
          <fieldset key={g.name} className="m-0 flex min-w-0 flex-col gap-1 border-0 p-0">
            <legend className="mb-1 text-xs font-medium text-muted-foreground">{g.name}</legend>
            <div className="flex flex-wrap gap-2">
              {g.topics.map((topic) => {
                const q = byTopic(topic)
                return q ? (
                  <Button
                    key={topic}
                    variant="outline"
                    size="sm"
                    className="h-auto min-h-11 rounded-full py-1.5 text-left whitespace-normal"
                    onClick={() => ask(q)}
                  >
                    {q}
                  </Button>
                ) : null
              })}
            </div>
          </fieldset>
        ))}
      </div>
      {chat.length ? (
        <ol className="flex flex-col gap-3" aria-live="polite">
          {chat.map((m, i) => (
            <li key={m.question} className="flex flex-col gap-1.5">
              <span className="max-w-[85%] self-end rounded-2xl rounded-br-sm bg-muted px-3 py-2 text-sm">
                {m.question}
              </span>
              <span
                className={cn(
                  "max-w-[85%] self-start rounded-2xl rounded-bl-sm bg-primary/10 px-3 py-2 text-sm transition-shadow",
                  m.changed && "ring-2 ring-primary/50",
                )}
              >
                {m.changed ? (
                  <Badge className="mb-1 block w-fit" variant="default">
                    Cambió con lo que guardaste
                  </Badge>
                ) : null}
                {m.answer
                  ? m.answer.text
                  : answers.isError
                    ? "No pudimos preguntarle a Sofi ahora."
                    : "…"}
              </span>
              {m.answer ? (
                <Button
                  variant="link"
                  size="sm"
                  className="-my-2 min-h-11 self-start px-1 text-xs"
                  aria-expanded={why === i}
                  onClick={() => setWhy(why === i ? null : i)}
                >
                  Por qué
                </Button>
              ) : null}
              {why === i && m.answer ? (
                <ul className="flex flex-col gap-1 self-start rounded-md bg-muted/60 px-2 py-1.5 text-xs text-muted-foreground">
                  {m.answer.why.map((r) => (
                    <li key={r.text}>
                      {r.text}
                      {r.adjust ? (
                        <>
                          {" · "}
                          <Button
                            variant="link"
                            size="sm"
                            className="-my-3.5 inline-flex h-auto min-h-11 px-1 align-baseline text-xs"
                            onClick={() => r.adjust && onChange(r.adjust)}
                          >
                            Cambiar
                            <span className="sr-only"> {r.label ?? ""}</span>
                          </Button>
                        </>
                      ) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
        </ol>
      ) : null}
      <form
        className="flex gap-2"
        onSubmit={(ev) => {
          ev.preventDefault()
          ask(text)
        }}
      >
        <label htmlFor={`${id}-i`} className="sr-only">
          Lo que pregunta la clienta
        </label>
        <Input
          id={`${id}-i`}
          value={text}
          maxLength={200}
          onChange={(ev) => setText(ev.target.value)}
          placeholder="Escribe una pregunta"
          className="h-11! min-w-0 flex-1"
        />
        <Button type="submit" className="min-h-11" disabled={!text.trim()}>
          Preguntar
        </Button>
      </form>
    </section>
  )
}
