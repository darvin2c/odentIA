import { useEffect, useState } from "react"

/**
 * El contador de una relámpago en la vitrina (lienzo «Crear productos y promociones», tablero 06):
 * parte de la hora del servidor, no de la del celular de la clienta (D14). Lo que cuenta de verdad
 * (el precio, cuántas quedan) lo vuelve a decir el servidor al pedir; esto solo lo muestra.
 */
export interface FlashView {
  endsAt: string
  /** «hoy hasta las 9:00 p. m.»: a la hora de la tienda. */
  endsText: string
  serverNow: string
  /** Cuántas quedan de la oferta (su tope, no el stock); null: sin tope. */
  remaining: number | null
  unitLimit: number | null
}

/**
 * Los milisegundos que faltan, contados desde la hora que dio el servidor. Antes de montar (y en el
 * servidor) es lo que falta a su hora, igual para quien lo arma y quien lo hidrata.
 */
export function useFlashLeft(flash: Pick<FlashView, "endsAt" | "serverNow">): number {
  const end = Date.parse(flash.endsAt)
  const [left, setLeft] = useState(end - Date.parse(flash.serverNow))
  useEffect(() => {
    // La hora del servidor corresponde a este momento: de aquí en adelante corre sola.
    const started = Date.now()
    const base = end - Date.parse(flash.serverNow)
    const tick = () => setLeft(base - (Date.now() - started))
    tick()
    const timer = setInterval(tick, 1000)
    return () => clearInterval(timer)
  }, [end, flash.serverNow])
  return left
}

const two = (n: number) => String(n).padStart(2, "0")

/** «02 : 14 : 36»: horas, minutos y segundos. */
export function clockText(ms: number): string {
  const total = Math.max(0, Math.floor(ms / 1000))
  return `${two(Math.floor(total / 3600))} : ${two(Math.floor((total % 3600) / 60))} : ${two(total % 60)}`
}

/** Horas, minutos y segundos en dos cifras, para dibujarlos en cajas. */
export function clockParts(ms: number): [string, string, string] {
  const total = Math.max(0, Math.floor(ms / 1000))
  return [two(Math.floor(total / 3600)), two(Math.floor((total % 3600) / 60)), two(total % 60)]
}

/** El contador en cajas «02 : 14 : 36»; para leerlo en voz alta dice el tiempo corrido, una vez. */
export function ClockBoxes({
  endsAt,
  left,
  label,
}: {
  endsAt: string
  left: number
  label?: string
}) {
  const [h, m, sec] = clockParts(left)
  return (
    <time dateTime={endsAt} className="sf-clock" aria-label={label ?? clockText(left)}>
      {[h, m, sec].map((part, i) => (
        <span key={["h", "m", "s"][i]} aria-hidden>
          {i > 0 ? <i>:</i> : null}
          <b>{part}</b>
        </span>
      ))}
    </time>
  )
}

/** «Quedan 7 de 20 a este precio», solo si la oferta tiene tope. */
export function remainingText(flash: Pick<FlashView, "remaining" | "unitLimit">): string | null {
  if (flash.remaining === null || flash.unitLimit === null) return null
  return `Quedan ${flash.remaining} de ${flash.unitLimit} a este precio`
}

/** Bajo el precio de un producto en relámpago: el contador, la hora de fin y cuántas quedan. */
export function FlashNote({ flash }: { flash: FlashView }) {
  const left = useFlashLeft(flash)
  const over = left <= 0
  const quota = remainingText(flash)
  return (
    <div className="flash-note" data-over={over || undefined}>
      {over ? (
        <p>
          <b>⚡ La oferta relámpago terminó.</b>{" "}
          <button type="button" className="flash-reload" onClick={() => window.location.reload()}>
            Ver el precio de ahora
          </button>
        </p>
      ) : (
        <>
          <p className="flash-bar">
            <b>⚡ Termina en</b>
            <ClockBoxes endsAt={flash.endsAt} left={left} />
          </p>
          {flash.remaining !== null && flash.unitLimit ? (
            <span className="flash-meter" aria-hidden>
              <i style={{ width: `${Math.round((flash.remaining * 100) / flash.unitLimit)}%` }} />
            </span>
          ) : null}
          <p className="fine">
            {quota ? `${quota} · ` : ""}
            {flash.endsText}
          </p>
        </>
      )}
    </div>
  )
}
