// El odontograma que se toca (páginas del odontograma): se elige una pieza, se anota lo que se
// observa y queda dibujado en el arco y de frente; en la página de la norma (`norm`), también en el
// gráfico de la NTS 188. Los dibujos y las siglas son los de la app. Es un ejemplo: no guarda nada.
import { useEffect, useId, useRef, useState } from "react"
import OdontogramArch, { rowsOf } from "../odontogram/OdontogramArch"
import OdontogramFront, { ToothPortrait } from "../odontogram/OdontogramFront"
import {
  DEMO_FINDINGS,
  DEMO_KINDS,
  type DemoKind,
  EXAMPLE_MOUTH,
  entriesOfTooth,
  findingWords,
  siglasOf,
  toggleFinding,
} from "./demo-findings"
import NormSheet from "./NormSheet"
import "./tooth-demo.css"

const TEETH = rowsOf("permanente").flat()
type View = "boca" | "norma"
const VIEWS: Array<[View, string]> = [
  ["boca", "En la herradura"],
  ["norma", "Ver como la norma"],
]

export default function ToothDemo({
  names,
  diagnoses,
  norm = false,
}: {
  /** El nombre de cada pieza (se arma en el servidor). */
  names: Record<number, string>
  /** El título de cada código CIE-10 que se propone. */
  diagnoses: Record<string, string>
  /** La página de la norma: con «Ver como la norma» y las siglas. */
  norm?: boolean
}) {
  const [mouth, setMouth] = useState<Record<number, DemoKind[]>>(EXAMPLE_MOUTH)
  const [tooth, setTooth] = useState(36)
  const [view, setView] = useState<View>(norm ? "norma" : "boca")
  const selectId = useId()
  // Antes de cargar, lo elegido no llegaría al dibujo: la lista y los botones esperan.
  const [ready, setReady] = useState(false)
  useEffect(() => setReady(true), [])
  const sheetRef = useRef<HTMLDivElement | null>(null)

  const kinds = mouth[tooth] ?? []
  const entriesOf = (n: number) => entriesOfTooth(n, mouth[n] ?? [])
  const labelOf = (n: number) => {
    const has = (mouth[n] ?? []).map((kind) => findingWords(n, kind).text)
    return `Pieza ${n}, ${names[n] ?? ""}: ${has.length ? has.join(", ") : "sin hallazgos"}`
  }
  const diagnosed = kinds.flatMap((kind) => {
    const code = DEMO_FINDINGS[kind].diagnosis
    return code ? [`${code} · ${diagnoses[code] ?? ""}`] : []
  })

  // En el teléfono el gráfico de la norma se desliza: se deja a la vista la columna de la pieza elegida.
  // biome-ignore lint/correctness/useExhaustiveDependencies: solo al cambiar de pieza o de vista.
  useEffect(() => {
    const box = sheetRef.current
    if (!box || box.scrollWidth <= box.clientWidth) return
    const row = rowsOf("permanente").find((teeth) => teeth.includes(tooth))
    if (!row) return
    box.scrollLeft =
      ((row.indexOf(tooth) + 0.5) / row.length) * box.scrollWidth - box.clientWidth / 2
  }, [tooth, view])

  return (
    <div className="td">
      {norm ? (
        <fieldset className="td-views" aria-label="Vista">
          {VIEWS.map(([value, label]) => (
            <button
              key={value}
              type="button"
              className="td-pill"
              aria-pressed={view === value}
              onClick={() => setView(value)}
            >
              {label}
            </button>
          ))}
        </fieldset>
      ) : null}
      <div className="td-grid">
        <div className="td-board">
          {view === "boca" ? (
            <>
              <span className="td-cap">De arriba · las caras</span>
              <OdontogramArch
                findings={mouth}
                selected={tooth}
                onPick={setTooth}
                labelOf={labelOf}
              />
              <span className="td-cap">De frente · cada pieza con su raíz</span>
              <OdontogramFront
                rows={rowsOf("permanente")}
                entriesOf={entriesOf}
                selected={tooth}
                onPick={setTooth}
                labelOf={labelOf}
              />
            </>
          ) : (
            <>
              <b className="td-title">Odontograma según la NTS 188</b>
              <section
                className="td-sheet"
                ref={sheetRef}
                // biome-ignore lint/a11y/noNoninteractiveTabindex: se desliza también con el teclado.
                tabIndex={0}
                aria-label="El gráfico de la norma; se desliza de lado"
              >
                <div className="td-sheet-in">
                  <NormSheet
                    entries={TEETH.flatMap(entriesOf)}
                    selected={tooth}
                    onPick={setTooth}
                  />
                </div>
              </section>
              <span className="td-swipe">Desliza para ver toda la boca.</span>
            </>
          )}
        </div>
        {/* La pieza y las opciones van juntas: en el teléfono quedan abajo, a la vista, mientras se toca el dibujo. */}
        <fieldset className="td-ask" disabled={!ready}>
          <legend>¿Qué observas?</legend>
          <label className="td-pick" htmlFor={selectId}>
            Pieza
            <select
              id={selectId}
              value={tooth}
              onChange={(event) => setTooth(Number(event.target.value))}
            >
              {TEETH.map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </label>
          <div className="td-options">
            {DEMO_KINDS.map((kind) => (
              <button
                key={kind}
                type="button"
                className="td-option"
                aria-pressed={kinds.includes(kind)}
                onClick={() =>
                  setMouth((now) => ({ ...now, [tooth]: toggleFinding(now[tooth] ?? [], kind) }))
                }
              >
                {DEMO_FINDINGS[kind].button}
              </button>
            ))}
          </div>
        </fieldset>
        <div className="td-panel">
          <b className="td-name">{names[tooth]}</b>
          <ToothPortrait tooth={tooth} entries={entriesOf(tooth)} />
          <div className="td-now" aria-live="polite">
            <span className="td-k">Tiene ahora</span>
            <span className="td-chips">
              {kinds.length ? (
                kinds.map((kind) => {
                  const { text, red } = findingWords(tooth, kind)
                  return (
                    <span key={kind} className={red ? "td-chip red" : "td-chip blue"}>
                      {text}
                    </span>
                  )
                })
              ) : (
                <span className="td-chip">Sin hallazgos</span>
              )}
            </span>
            {norm ? (
              <span className="td-sigla">
                <span className="td-k">Sigla</span>
                <b>{siglasOf(tooth, kinds) || "—"}</b>
              </span>
            ) : null}
            {diagnosed.length ? (
              <span className="td-dx">
                <span className="td-k">Diagnóstico propuesto</span>
                {diagnosed.map((line) => (
                  <span key={line}>{line}</span>
                ))}
                <span className="td-dx-note">«Presuntivo hasta que lo confirmes.»</span>
              </span>
            ) : null}
          </div>
          <button type="button" className="td-reset" onClick={() => setMouth(EXAMPLE_MOUTH)}>
            Volver al ejemplo
          </button>
          <span className="td-note">
            {view === "norma"
              ? "Toca una pieza del gráfico o elígela en la lista."
              : "Toca una pieza."}{" "}
            Ejemplo con datos inventados: no se guarda nada.
          </span>
        </div>
      </div>
    </div>
  )
}
