// «Escríbelo aquí» de /periodontograma-digital: la pieza 16 se sondea con el teclado como en la app
// (una cifra, un sitio, y pasa solo) y a la vista cambian la pérdida de inserción, los índices y la
// clasificación propuesta, calculados con las reglas de la app. No guarda nada.
import {
  attachmentLoss,
  periodontalClassificationShort,
  proposePeriodontalClassification,
  summarizePeriodontal,
} from "@odentia/dental/periodontal"
import { type KeyboardEvent, useRef, useState } from "react"
import {
  applyKey,
  type CaptureKey,
  COLUMNS,
  DEMO_AGE,
  DEMO_INPUTS,
  DEMO_TOOTH,
  demoMouth,
  FACES,
  FIELDS,
  fieldIndex,
  fieldWords,
  ROW_WORDS,
  siteOf,
  startCapture,
} from "./perio-demo-data"
import "./perio-capture.css"

const signed = (value: number) => (value < 0 ? `−${-value}` : String(value))
const sentence = (text: string) => text.charAt(0).toUpperCase() + text.slice(1)
const percent = (value: number | null) => (value === null ? "Sin datos" : `${value} %`)

/** La tecla de la captura que corresponde a una del teclado; null si no es suya. */
function keyOf(event: KeyboardEvent): CaptureKey | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null
  if (/^[0-9]$/.test(event.key)) return { kind: "digit", value: Number(event.key) }
  switch (event.key) {
    case "-":
    case "−":
      return { kind: "minus" }
    case "+":
      return { kind: "plus" }
    case "Backspace":
    case "Delete":
      return { kind: "back" }
    case "ArrowLeft":
      return { kind: "arrow", to: "left" }
    case "ArrowRight":
      return { kind: "arrow", to: "right" }
    case "ArrowUp":
      return { kind: "arrow", to: "up" }
    case "ArrowDown":
      return { kind: "arrow", to: "down" }
    case "s":
    case "S":
      return { kind: "bleeding" }
    case "p":
    case "P":
      return { kind: "suppuration" }
    default:
      return null
  }
}

const PAD: Array<{ label: string; key: CaptureKey; name?: string }> = [
  ...[1, 2, 3, 4, 5, 6, 7, 8, 9].map((value) => ({
    label: String(value),
    key: { kind: "digit", value } as CaptureKey,
  })),
  { label: "−", key: { kind: "minus" }, name: "Recesión negativa" },
  { label: "0", key: { kind: "digit", value: 0 } },
  { label: "⌫", key: { kind: "back" }, name: "Borrar" },
  { label: "+10", key: { kind: "plus" }, name: "Sumar 10" },
  { label: "Sangra", key: { kind: "bleeding" } },
  { label: "Supura", key: { kind: "suppuration" } },
]

export default function PerioCapture() {
  const [capture, setCapture] = useState(startCapture)
  const cells = useRef<Array<HTMLButtonElement | null>>([])
  const { tooth, cursor } = capture
  const teeth = demoMouth().map((each) => (each.toothNumber === DEMO_TOOTH ? tooth : each))
  const summary = summarizePeriodontal(teeth, [])
  const proposal = proposePeriodontalClassification(
    teeth,
    [],
    DEMO_INPUTS,
    DEMO_AGE,
    teeth.length,
    null,
  )
  const worst = summary.worstInterdentalLoss

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const key = keyOf(event)
    if (!key) return
    event.preventDefault()
    const next = applyKey(capture, key)
    setCapture(next)
    // El foco sigue al campo que se escribe, como en la app.
    cells.current[next.cursor]?.focus({ preventScroll: true })
  }

  return (
    <div className="pc">
      <div className="pc-grid">
        {/* biome-ignore lint/a11y/noStaticElementInteractions: las teclas llegan desde los campos, que son botones. */}
        <div className="pc-card" onKeyDown={onKeyDown}>
          <b className="pc-title">Pieza {DEMO_TOOTH}</b>
          {FACES.map((face, faceIndex) => (
            <fieldset key={face.name} className="pc-face">
              <legend>{face.name}</legend>
              <span />
              {COLUMNS.map((column) => (
                <span key={column} className="pc-col" aria-hidden="true">
                  {column}
                </span>
              ))}
              {(["depth", "recession"] as const).map((row) => (
                <div key={row} className="pc-row">
                  <span className="pc-k" aria-hidden="true">
                    {ROW_WORDS[row]}
                  </span>
                  {COLUMNS.map((column, columnIndex) => {
                    const index = fieldIndex(faceIndex, row, columnIndex)
                    const field = FIELDS[index]!
                    const site = siteOf(field)
                    const value = (row === "depth" ? tooth.probingDepth : tooth.recession)[site]
                    const bleeds = row === "depth" && tooth.bleeding[site]
                    const pus = row === "depth" && tooth.suppuration[site]
                    const deep = row === "depth" && (value ?? 0) >= 4
                    const said = value == null ? "sin medir" : `${value} mm`
                    return (
                      <button
                        key={column}
                        ref={(element) => {
                          cells.current[index] = element
                        }}
                        type="button"
                        className={`pc-cell${index === cursor ? " on" : ""}${deep ? " deep" : ""}`}
                        tabIndex={index === cursor ? 0 : -1}
                        aria-current={index === cursor ? "true" : undefined}
                        aria-label={`${fieldWords(field)}: ${said}${bleeds ? ", sangra" : ""}${pus ? ", supura" : ""}`}
                        onClick={(event) => {
                          // Safari no enfoca un botón al tocarlo, y el teclado se escribe sobre él.
                          event.currentTarget.focus({ preventScroll: true })
                          setCapture((now) => applyKey(now, { kind: "move", to: index }))
                        }}
                      >
                        {value == null ? "·" : signed(value)}
                        {bleeds ? <i className="pc-bleed" /> : null}
                        {pus ? <i className="pc-pus" /> : null}
                      </button>
                    )
                  })}
                </div>
              ))}
              <div className="pc-row">
                <span className="pc-k">Inserción</span>
                {face.sites.map((site, column) => {
                  const loss = attachmentLoss(
                    tooth.probingDepth[site] ?? null,
                    tooth.recession[site] ?? null,
                  )
                  return (
                    <span key={site} className="pc-loss">
                      <span className="sr-only">
                        Pérdida de inserción, {face.name}, {COLUMNS[column]}:{" "}
                      </span>
                      {loss ?? "·"}
                    </span>
                  )
                })}
              </div>
            </fieldset>
          ))}
          <div className="pc-pad">
            {PAD.map((item) => (
              <button
                key={item.label}
                type="button"
                className="pc-key"
                aria-label={item.name}
                aria-pressed={
                  item.key.kind === "minus"
                    ? capture.minus
                    : item.key.kind === "plus"
                      ? capture.tens
                      : undefined
                }
                onClick={() => setCapture((now) => applyKey(now, item.key))}
              >
                {item.label}
              </button>
            ))}
          </div>
          {/* Lo que hizo la tecla, a la vista: «sangra» o «borrado» no se adivinan. */}
          <p className="pc-say" role="status">
            {capture.say
              ? sentence(capture.say)
              : "La 16 está sin sondear: escribe la primera medida."}
          </p>
          {/* En el teléfono las cuentas quedan debajo del teclado: lo principal, también junto a él. */}
          <p className="pc-live" aria-hidden="true">
            Sangrado {percent(summary.bleedingPercent)} · Bolsas de 4 mm o más:{" "}
            {summary.sitesFrom4mm}
            <b>{periodontalClassificationShort(proposal)}</b>
          </p>
          <p className="pc-help">
            Con el teclado: 0 a 9, la medida; + y la segunda cifra, de 10 a 15; − recesión negativa;
            S sangra; P supura; ⌫ borra; las flechas se mueven.
          </p>
        </div>
        <div className="pc-side">
          <dl className="pc-tiles">
            <div>
              <dt>Sangrado al sondaje</dt>
              <dd>{percent(summary.bleedingPercent)}</dd>
            </div>
            <div>
              <dt>Bolsas de 4 mm o más</dt>
              <dd>{summary.sitesFrom4mm}</dd>
            </div>
            <div>
              <dt>Bolsas de 6 mm o más</dt>
              <dd>{summary.sitesFrom6mm}</dd>
            </div>
            <div>
              <dt>Mayor pérdida de inserción entre dientes</dt>
              <dd>{worst ? `${worst.value} mm` : "Sin datos"}</dd>
              {worst ? <dd className="pc-where">en la {worst.toothNumber}</dd> : null}
            </div>
          </dl>
          <div className="pc-proposal">
            <span className="pc-proposal-k">Lo que propone odentIA</span>
            <b>{periodontalClassificationShort(proposal)}</b>
            <ul>
              {proposal.reasons.map((reason) => (
                <li key={reason}>{reason}</li>
              ))}
            </ul>
            <span className="pc-proposal-note">Tú la confirmas o la cambias.</span>
          </div>
          <button type="button" className="pc-reset" onClick={() => setCapture(startCapture())}>
            Volver al ejemplo
          </button>
          <p className="pc-help">
            Ejemplo con datos inventados: una boca sondeada, {DEMO_AGE} años,{" "}
            {DEMO_INPUTS.boneLossPercent} % de hueso perdido en la radiografía, no fuma y no tiene
            diabetes.
          </p>
        </div>
      </div>
    </div>
  )
}
