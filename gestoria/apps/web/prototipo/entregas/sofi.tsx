import { Badge, Button, cn, Input } from "@odentia/ui"
import { Sparkles } from "lucide-react"
import { useEffect, useId, useState } from "react"
import { type Ajuste, type Entregas, type Respuesta, respuestaSofi } from "./modelo"
import { TIENDAS_ENTREGA, type TiendaId } from "./tiendas"

/**
 * «Así lo dice Sofi»: una clienta pregunta y Sofi responde con lo que está configurado AHORA en
 * Entregas: el precio y la zona, cuándo llega, el envío gratis, el pago al recibir, el viaje
 * fallido, el recojo y la agencia. Cada respuesta dice por qué y deja cambiar el ajuste ahí mismo.
 * Es una vista previa: no se envía nada a nadie.
 */

/** Las ocho preguntas, en tres grupos: una por tema de Entregas. */
const GRUPOS: { nombre: string; desde: number; hasta: number }[] = [
  { nombre: "Precio y llegada", desde: 0, hasta: 3 },
  { nombre: "Pago y si no estás", desde: 3, hasta: 5 },
  { nombre: "Otras formas de recibir", desde: 5, hasta: 8 },
]

interface Mensaje {
  q: string
  r: Respuesta
  /** Lo que dice cambió porque se editó un ajuste. */
  cambio: boolean
}

export function LoQueDiceSofi({
  tienda,
  e,
  onCambiar,
}: {
  tienda: TiendaId
  e: Entregas
  onCambiar: (a: Ajuste) => void
}) {
  const T = TIENDAS_ENTREGA[tienda]
  const [chat, setChat] = useState<Mensaje[]>([])
  const [texto, setTexto] = useState("")
  const [porque, setPorque] = useState<number | null>(null)
  const id = useId()
  // Si cambia un ajuste, Sofi responde con lo de ahora, y se ve cuál respuesta cambió.
  // biome-ignore lint/correctness/useExhaustiveDependencies: se recalcula con lo configurado
  useEffect(() => {
    setChat((c) =>
      c.map((m) => {
        const r = respuestaSofi(tienda, m.q, e)
        return { ...m, r, cambio: m.cambio || r.texto !== m.r.texto }
      }),
    )
  }, [e, tienda])
  const preguntar = (q: string) => {
    if (!q.trim()) return
    setChat((c) => [
      ...c.slice(-4).map((m) => ({ ...m, cambio: false })),
      { q, r: respuestaSofi(tienda, q, e), cambio: false },
    ])
    setPorque(null)
    setTexto("")
  }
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
          Escribe como una clienta de {T.ciudad}. Sofi responde con lo que tienes configurado ahora;
          si cambias un ajuste, la respuesta cambia. Es una vista previa: no se envía nada a nadie.
        </p>
      </div>
      <div className="flex flex-col gap-2.5">
        {GRUPOS.map((g) => (
          <div key={g.nombre} role="group" aria-label={g.nombre} className="flex flex-col gap-1">
            <span className="text-xs font-medium text-muted-foreground">{g.nombre}</span>
            <div className="flex flex-wrap gap-2">
              {T.preguntas.slice(g.desde, g.hasta).map((q) => (
                <Button
                  key={q}
                  variant="outline"
                  size="sm"
                  className="h-auto min-h-11 rounded-full py-1.5 text-left whitespace-normal"
                  onClick={() => preguntar(q)}
                >
                  {q}
                </Button>
              ))}
            </div>
          </div>
        ))}
      </div>
      {chat.length ? (
        <ol className="flex flex-col gap-3" aria-live="polite">
          {chat.map((m, i) => (
            <li key={`${i}-${m.q}`} className="flex flex-col gap-1.5">
              <span className="max-w-[85%] self-end rounded-2xl rounded-br-sm bg-muted px-3 py-2 text-sm">
                {m.q}
              </span>
              <span
                className={cn(
                  "max-w-[85%] self-start rounded-2xl rounded-bl-sm bg-primary/10 px-3 py-2 text-sm transition-shadow",
                  m.cambio && "ring-2 ring-primary/50",
                )}
              >
                {m.cambio ? (
                  <Badge className="mb-1 block w-fit" variant="default">
                    Cambió con lo que guardaste
                  </Badge>
                ) : null}
                {m.r.texto}
              </span>
              <Button
                variant="link"
                size="sm"
                className="-my-2 min-h-11 self-start px-1 text-xs"
                aria-expanded={porque === i}
                onClick={() => setPorque(porque === i ? null : i)}
              >
                Por qué
              </Button>
              {porque === i ? (
                <ul className="flex flex-col gap-1 self-start rounded-md bg-muted/60 px-2 py-1.5 text-xs text-muted-foreground">
                  {m.r.porque.map((p) => (
                    <li key={p.texto}>
                      {p.texto}
                      {p.cambiar ? (
                        <>
                          {" · "}
                          <Button
                            variant="link"
                            size="sm"
                            className="inline-flex h-auto min-h-11 px-1 align-baseline text-xs"
                            onClick={() => onCambiar(p.cambiar!.ajuste)}
                          >
                            Cambiar
                            <span className="sr-only"> {p.cambiar.rotulo}</span>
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
          preguntar(texto)
        }}
      >
        <label htmlFor={`${id}-i`} className="sr-only">
          Lo que pregunta la clienta
        </label>
        <Input
          id={`${id}-i`}
          value={texto}
          onChange={(ev) => setTexto(ev.target.value)}
          placeholder="Escribe una pregunta, como ¿cuánto a…?"
          className="h-11! min-w-0 flex-1"
        />
        <Button type="submit" className="min-h-11" disabled={!texto.trim()}>
          Preguntar
        </Button>
      </form>
    </section>
  )
}
