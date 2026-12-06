// «Pruébalo aquí» del inventario: la consulta (o el mostrador), el inventario de la sede y la compra,
// lado a lado; de firmar (o vender) a pagarle al proveedor en siete momentos. Avanza al bajar la
// página, con la escena quieta en la pantalla (al subir, retrocede), o tocando; nunca solo. Con
// «reducir movimiento», o si la escena no entra en la pantalla, avanza solo tocando.
//
// Lo que dice es lo que hace la app (packages/services/src/inventory*.ts y
// service-materials.ts): sale primero el lote que vence antes; bajo el mínimo dice «Hace falta N»;
// «Pedir lo que falta» deja un borrador por proveedor al último precio; lo recibido entra con su lote
// al almacén principal y queda por pagar. En angosto se ve un panel por vez. Los datos son de ejemplo
// (inventory-data.ts) y no se guarda nada.
import { useEffect, useLayoutEffect, useRef, useState } from "react"
import type { Journey } from "./inventory-data"
import "./inventory-journey.css"

/** 0 antes, 1 salió del lote, 2 «Te espera», 3 borrador, 4 pedida, 5 llegó, 6 pagada. */
type Stage = 0 | 1 | 2 | 3 | 4 | 5 | 6

/** El paso de la barra (de 0 a 4) en que se está en cada momento. */
const BAR = [0, 0, 1, 2, 3, 4, 4] as const
/** A qué momento lleva tocar cada paso de la barra. */
const BAR_START = [0, 2, 3, 4, 5] as const

/** Cuánto se baja para pasar al momento siguiente, en alturas de pantalla: unas tres en total. */
const SCROLL_PER_STAGE = 0.42
/** Lo que se sigue viendo el último momento antes de soltar la escena, en tramos. */
const LAST_HOLD = 0.8

/** La escena enganchada al desplazamiento: cuánto se baja por momento, dónde queda y cuánto mide. */
type Pin = { step: number; top: number; height: number }

const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)

interface Props {
  journey: Journey
  /** La llamada a la acción del sitio, al terminar el recorrido. */
  cta: { href: string; label: string }
}

export default function InventoryJourney({ journey, cta }: Props) {
  const [stage, setStage] = useState<Stage>(0)
  const [short, setShort] = useState(false)
  const [restarted, setRestarted] = useState(false)
  const [pin, setPin] = useState<Pin | null>(null)
  const track = useRef<HTMLDivElement>(null)
  const root = useRef<HTMLDivElement>(null)
  /** El momento al que se llega tocando: al llegar, el foco pasa a su acción. */
  const awaited = useRef<Stage | null>(null)
  /** Al engancharse con la escena ya arriba: dónde estaba lo que sigue, para que no salte. */
  const reading = useRef<{ below: Element; top: number } | null>(null)

  // Se engancha al desplazamiento solo si la escena entra entera en la pantalla y no se pidió menos
  // movimiento. En el celular la barra del navegador cambia el alto al bajar: eso no vuelve a medir.
  useEffect(() => {
    const calm = window.matchMedia("(prefers-reduced-motion: reduce)")
    let width = window.innerWidth
    let view = window.innerHeight
    const measure = () => {
      const height = root.current?.offsetHeight ?? 0
      width = window.innerWidth
      view = window.innerHeight
      const fits = !calm.matches && height > 0 && height + 8 <= view
      // La isla puede armarse cuando quien lee ya pasó de largo (llegó a una pregunta y sube): al
      // alargarse, lo que está mirando se queda donde estaba.
      const scene = track.current
      const below = scene?.closest("section")?.nextElementSibling
      if (scene && below && scene.getBoundingClientRect().bottom < view / 2) {
        reading.current = { below, top: below.getBoundingClientRect().top }
        document.documentElement.style.overflowAnchor = "none"
      }
      setPin(
        fits
          ? {
              step: Math.round(view * SCROLL_PER_STAGE),
              top: Math.round((view - height) / 2),
              height,
            }
          : null,
      )
    }
    const resized = () => {
      if (window.innerWidth !== width || Math.abs(window.innerHeight - view) > 120) measure()
    }
    // Si la escena crece ya enganchada (el botón del final en dos líneas), su borde de abajo, donde está
    // lo que se toca, sigue a la vista.
    const grown = new ResizeObserver(() => {
      const height = root.current?.offsetHeight ?? 0
      setPin((was) =>
        was && height > 0 && height !== was.height
          ? { ...was, height, top: Math.min(Math.round((view - height) / 2), view - height - 4) }
          : was,
      )
    })
    if (root.current) grown.observe(root.current)
    measure()
    calm.addEventListener("change", measure)
    window.addEventListener("resize", resized)
    return () => {
      grown.disconnect()
      calm.removeEventListener("change", measure)
      window.removeEventListener("resize", resized)
    }
  }, [])

  useLayoutEffect(() => {
    const was = reading.current
    if (!was) return
    reading.current = null
    const moved = was.below.getBoundingClientRect().top - was.top
    if (moved) window.scrollBy({ top: moved, behavior: "instant" })
    document.documentElement.style.overflowAnchor = ""
  })

  // El momento sale de cuánto se bajó desde que la escena quedó quieta. Mientras lo está, la cabecera
  // que vuelve al subir no la tapa (inventory-journey.css).
  useEffect(() => {
    if (!pin) return
    let frame = 0
    const read = () => {
      frame = 0
      const box = track.current
      if (!box) return
      const gone = pin.top - box.getBoundingClientRect().top
      const now = Math.max(0, Math.min(6, Math.floor(gone / pin.step))) as Stage
      setStage(now)
      if (now > 0) setRestarted(false)
      const held = gone > 0 && gone < (6 + LAST_HOLD) * pin.step
      document.documentElement.toggleAttribute("data-ij-pinned", held)
    }
    const scrolled = () => {
      frame ||= requestAnimationFrame(read)
    }
    // Quien baja con la rueda o el dedo ya no espera el foco de un toque anterior.
    const byHand = () => {
      awaited.current = null
    }
    read()
    window.addEventListener("scroll", scrolled, { passive: true })
    window.addEventListener("wheel", byHand, { passive: true })
    window.addEventListener("touchmove", byHand, { passive: true })
    return () => {
      cancelAnimationFrame(frame)
      window.removeEventListener("scroll", scrolled)
      window.removeEventListener("wheel", byHand)
      window.removeEventListener("touchmove", byHand)
      document.documentElement.removeAttribute("data-ij-pinned")
    }
  }, [pin])

  // El botón tocado desaparece: el foco sigue en la acción siguiente. Corre en cada render y solo
  // actúa al llegar al momento que se pidió tocando.
  useEffect(() => {
    if (awaited.current !== stage) return
    awaited.current = null
    root.current?.querySelector<HTMLElement>("[data-next]")?.focus({ preventScroll: pin !== null })
  })

  /** Va a un momento: enganchada, bajando la página hasta su tramo; si no, al instante. */
  const goTo = (target: Stage) => {
    const box = track.current
    if (!pin || !box) {
      setStage(target)
      return
    }
    const into = target === 0 ? 0 : (target + 0.35) * pin.step
    window.scrollTo({
      top: window.scrollY + box.getBoundingClientRect().top - pin.top + into,
      behavior: "smooth",
    })
  }
  const next = () => {
    const target = Math.min(stage + 1, 6) as Stage
    awaited.current = target
    setRestarted(false)
    goTo(target)
  }
  const reset = () => {
    awaited.current = 0
    setShort(false)
    setRestarted(true)
    goTo(0)
  }

  const { sede, desk, unit, buyUnit, minimum, used, lots, newLot, order, steps } = journey
  const [first, second] = lots
  const units = (n: number) => `${n} ${n === 1 ? unit.one : unit.many}`
  // Las cifras, de las del ejemplo: lo que sale, lo que falta y lo que llega.
  const start = first.quantity + second.quantity
  const left = start - used
  const missing = minimum - left
  const boxes = Math.ceil(missing / buyUnit.factor)
  const arrived = boxes * buyUnit.factor
  const onHand = stage === 0 ? start : stage >= 5 ? left + arrived : left
  const low = onHand < minimum
  const current = BAR[stage]
  /** El panel que se mira en angosto: la consulta, el inventario o la compra. */
  const active = stage === 0 ? "desk" : stage <= 2 ? "stock" : "buy"
  const later = (panel: "desk" | "stock" | "buy") => (panel === active ? "" : " ij-later")
  const shownLots = [
    {
      ...first,
      quantity: stage === 0 ? first.quantity : first.quantity - used,
      note: `${first.expires} · sale primero`,
      tone: stage === 1 ? " ij-out" : "",
    },
    { ...second, note: second.expires, tone: "" },
    ...(stage >= 5
      ? [
          {
            code: newLot.code,
            quantity: arrived,
            note: `${capital(newLot.expires)} · llegó hoy`,
            tone: " ij-new",
          },
        ]
      : []),
  ]
  const lotNote =
    stage === 0
      ? "Sale primero lo que vence antes. Lo vencido nunca sale."
      : stage >= 5
        ? "El lote nuevo entra con su vencimiento."
        : `${used === 1 ? "Salió" : "Salieron"} del ${first.code} porque vence antes que el ${second.code}.`
  const status = stage === 3 ? "Borrador" : stage === 4 ? "Pedida" : "Llegó completa"
  const orderNote =
    stage === 3
      ? "Cuánto pedir para llegar al mínimo, a quién le compraste y a qué precio."
      : stage === 4
        ? "«Copiar el pedido» te deja el mensaje listo para el proveedor."
        : `Hay ${units(left + arrived)} en ${sede}: lo recibido entra al almacén principal.`
  const buy =
    stage === 3 ? "Confirmar pedido" : stage === 4 ? "Registrar lo que llegó" : "Registrar pago"
  const line = `${boxes} ${boxes === 1 ? buyUnit.one : buyUnit.many}${buyUnit.factor > 1 ? ` de ${buyUnit.factor}` : ""}`

  return (
    <div ref={track} style={pin ? { height: pin.height + (6 + LAST_HOLD) * pin.step } : undefined}>
      <div className="ij" ref={root} style={pin ? { position: "sticky", top: pin.top } : undefined}>
        <div className="ij-in">
          <ol className="ij-steps" aria-label="Los pasos">
            {steps.map((label, index) => (
              <li key={label} className={index === current ? "now" : index < current ? "done" : ""}>
                <button
                  type="button"
                  aria-current={index === current ? "step" : undefined}
                  onClick={() => goTo(BAR_START[index] ?? 0)}
                >
                  <span>
                    {index + 1} · {label}
                  </span>
                </button>
              </li>
            ))}
          </ol>
          {/* En angosto la barra son rayas: el paso en que vas, escrito debajo (el lector ya lo tiene en la lista). */}
          <p className="ij-now" aria-hidden="true">
            0{current + 1} · {steps[current]}
          </p>

          <div className="ij-panels">
            <section className={`ij-panel${later("desk")}`} aria-label={desk.label}>
              <span className="ij-label">{desk.label}</span>
              <b className="ij-title">{desk.who}</b>
              <span className="ij-text">{desk.uses}</span>
              {stage === 0 ? (
                <button type="button" className="ij-btn" data-next onClick={next}>
                  {desk.action}
                </button>
              ) : (
                <div className="ij-box ij-ok">
                  <b>{desk.done}</b>
                  <span>{desk.doneText}</span>
                  <small>{desk.doneNote}</small>
                </div>
              )}
              <div className="ij-short">
                <button
                  type="button"
                  className="ij-soft"
                  aria-expanded={short}
                  onClick={() => setShort(!short)}
                >
                  {desk.shortAsk}
                </button>
                {short ? (
                  <div className="ij-box ij-warn">
                    <b>{desk.shortTitle}</b>
                    <span>{desk.shortText}</span>
                  </div>
                ) : null}
              </div>
            </section>

            <section
              className={`ij-panel${later("stock")}`}
              aria-label={`Tu inventario en ${sede}`}
            >
              <span className="ij-label">Tu inventario · {sede}</span>
              {stage >= 2 && stage < 5 ? (
                <div className="ij-home">
                  <span className="ij-mono">Inicio · Te espera</span>
                  <span>Inventario de {sede}: 1 producto hace falta.</span>
                </div>
              ) : null}
              <div className="ij-product">
                <span>
                  <b>{journey.product}</b>
                  <small>
                    Hay {units(onHand)} · Mínimo {minimum}
                  </small>
                </span>
                {low ? (
                  <span className="ij-chip warn">
                    {minimum - onHand === 1 ? "Hace" : "Hacen"} falta {minimum - onHand}
                  </span>
                ) : null}
              </div>
              <span className="ij-sub">Lotes en {sede}</span>
              <ul className="ij-lots">
                {shownLots.map((lot) => (
                  <li key={lot.code} className={`ij-lot${lot.tone}`}>
                    <span>
                      <b>{lot.code}</b>
                      <small>{lot.note}</small>
                    </span>
                    <b>{units(lot.quantity)}</b>
                  </li>
                ))}
              </ul>
              <span className="ij-hint">{lotNote}</span>
              {stage === 1 || stage === 2 ? (
                <button type="button" className="ij-btn ij-end" data-next onClick={next}>
                  {stage === 1 ? "Ver Inicio" : "Pedir lo que falta"}
                </button>
              ) : null}
            </section>

            <section
              className={`ij-panel ij-buy${later("buy")}`}
              aria-label="Compras y proveedores"
            >
              <span className="ij-label">Compras y proveedores</span>
              {stage < 3 ? (
                <span className="ij-empty">
                  Aún no hay nada que pedir. Cuando algo baje del mínimo, aquí armas el borrador.
                </span>
              ) : (
                <>
                  <div className="ij-order">
                    <b>
                      {order.number} · {order.supplier}
                    </b>
                    <span className={`ij-chip ${stage >= 5 ? "ok" : "soft"}`}>{status}</span>
                  </div>
                  <div className="ij-line">
                    <span className="ij-row">
                      <b>{journey.product}</b>
                      <b>{order.total}</b>
                    </span>
                    <small>
                      {line} · Último precio {order.price} · {order.usage}
                    </small>
                    {stage >= 5 ? (
                      <small className="ij-got">
                        Llegó: lote {newLot.code}, {newLot.expires}
                      </small>
                    ) : null}
                  </div>
                  <span className="ij-hint">{orderNote}</span>
                  <span className="ij-row ij-balance">
                    <span>Saldo con {order.supplier}</span>
                    <b className={stage === 6 ? "paid" : ""}>
                      {stage === 6
                        ? "✓ Al día"
                        : stage === 5
                          ? `Por pagar ${order.total}`
                          : "Nada por pagar todavía"}
                    </b>
                  </span>
                  {stage <= 5 ? (
                    <button type="button" className="ij-btn ij-end" data-next onClick={next}>
                      {buy}
                    </button>
                  ) : null}
                </>
              )}
            </section>
          </div>

          <div className="ij-foot">
            <div className="ij-talk">
              <p className="ij-says" aria-live="polite">
                {stage === 0 && restarted ? "Volviste al inicio. " : ""}
                {journey.says[stage]}
              </p>
              <span className="ij-fine">
                Montos del ejemplo. No guarda nada.
                {pin && stage < 6 ? " Sigue bajando para avanzar." : ""}
              </span>
            </div>
            <span className="ij-actions">
              {stage === 6 ? (
                <a className="btn btn-p" href={cta.href} data-next="">
                  {cta.label}
                </a>
              ) : null}
              {stage > 0 ? (
                <button type="button" className="ij-soft" onClick={reset}>
                  Volver a empezar
                </button>
              ) : null}
            </span>
          </div>
        </div>
      </div>
    </div>
  )
}
