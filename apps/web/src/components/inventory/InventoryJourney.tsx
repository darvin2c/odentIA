// «Pruébalo aquí» del inventario: la consulta (o el mostrador), el inventario de la sede y la compra,
// lado a lado; de firmar (o vender) a pagarle al proveedor en seis toques. Avanza cuando la persona
// toca, no solo. Lo que dice es lo que hace la app (packages/services/src/inventory*.ts y
// service-materials.ts): sale primero el lote que vence antes; bajo el mínimo dice «Hace falta N»;
// «Pedir lo que falta» deja un borrador por proveedor al último precio; lo recibido entra con su lote
// al almacén principal y queda por pagar. En angosto se ve un panel por vez. Los datos son de ejemplo
// (inventory-data.ts) y no se guarda nada.
import { useEffect, useRef, useState } from "react"
import type { Journey } from "./inventory-data"
import "./inventory-journey.css"

/** 0 antes, 1 salió del lote, 2 «Te espera», 3 borrador, 4 pedida, 5 llegó, 6 pagada. */
type Stage = 0 | 1 | 2 | 3 | 4 | 5 | 6

/** El paso de la barra (de 0 a 4) en que se está en cada momento. */
const BAR = [0, 0, 1, 2, 3, 4, 4] as const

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
  const root = useRef<HTMLDivElement>(null)
  const moved = useRef(false)

  // El botón tocado desaparece: el foco sigue en la acción siguiente. Corre en cada render y solo
  // actúa después de un toque (`moved`).
  useEffect(() => {
    if (!moved.current) return
    moved.current = false
    root.current?.querySelector<HTMLElement>("[data-next]")?.focus()
  })

  const next = () => {
    moved.current = true
    setRestarted(false)
    setStage((s) => Math.min(s + 1, 6) as Stage)
  }
  const reset = () => {
    moved.current = true
    setStage(0)
    setShort(false)
    setRestarted(true)
  }

  const { desk, unit, buyUnit, minimum, used, lots, newLot, order, steps } = journey
  const [first, second] = lots
  const sede = "Miraflores"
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
        : `Salieron del ${first.code} porque vence antes que el ${second.code}.`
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
    <div className="ij" ref={root}>
      <div className="ij-in">
        <ol className="ij-steps" aria-label="Los pasos">
          {steps.map((label, index) => (
            <li
              key={label}
              className={index === current ? "now" : index < current ? "done" : ""}
              aria-current={index === current ? "step" : undefined}
            >
              <span>
                {index + 1} · {label}
              </span>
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

          <section className={`ij-panel${later("stock")}`} aria-label={`Tu inventario en ${sede}`}>
            <span className="ij-label">Tu inventario · {sede}</span>
            {stage >= 2 && stage < 4 ? (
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

          <section className={`ij-panel ij-buy${later("buy")}`} aria-label="Compras y proveedores">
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

        <p className="ij-says" aria-live="polite">
          {stage === 0 && restarted ? "Volviste al inicio. " : ""}
          {journey.says[stage]}
        </p>

        <div className="ij-foot">
          <span>Montos del ejemplo. No guarda nada.</span>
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
  )
}
