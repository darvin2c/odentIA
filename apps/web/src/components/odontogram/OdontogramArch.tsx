// El odontograma de la app en la web (lienzo del paso 3, tablero «Arch»): la misma herradura con
// encía (`archLayout`), las mismas siluetas, surcos y caras de cada pieza (`tooth-shapes`) y los
// mismos colores de la norma. Es una vista de ejemplo: no guarda nada. Se dibuja como el modo
// «arch» estático de `apps/dental-clinic/src/components/dental/tooth-svg.tsx`.
import { type ArchRows, archLayout, archNeighbor } from "@odentia/dental/odontogram-arch"
import {
  CROWN_SQUARE,
  groovesFor,
  MISSING_TOOTH_LINES,
  silhouetteFor,
  toothTypeOf,
  zonesFor,
} from "@odentia/dental/tooth-shapes"
import { Fragment, type KeyboardEvent, useId, useLayoutEffect, useRef, useState } from "react"
import "./odontogram.css"

/** Los hallazgos que muestra la web de ejemplo, con su dibujo de la norma. */
/**
 * Lo que dibuja el ejemplo: «sigla» es lo que solo lleva su sigla en el recuadro (FFP), con una marca;
 * «implante», visto de arriba, es una corona como cualquiera (el tornillo se ve de frente).
 */
export type ExampleFinding =
  | "caries"
  | "ausente"
  | "corona"
  | "restauracion"
  | "sellante"
  | "saliendo"
  | "sigla"
  | "endodoncia"
  | "implante"

/** Lo que tiene una pieza en el arco: un hallazgo o varios (la corona sobre su endodoncia). */
export type ArchFindings = ExampleFinding | readonly ExampleFinding[]

/** Lo que pinta la cara del centro (oclusal o incisal). */
const CENTRAL: Partial<Record<ExampleFinding, true>> = { caries: true, restauracion: true, sellante: true }

/** Rojo y azul de la norma (NTS 188), los mismos de la app. */
const RED = "#dc2626"
const BLUE = "#2563eb"

/** Dentición permanente, como la ve el odontólogo: la 18 a la izquierda. */
const ADULT: ArchRows = {
  upper: [18, 17, 16, 15, 14, 13, 12, 11, 21, 22, 23, 24, 25, 26, 27, 28],
  lower: [48, 47, 46, 45, 44, 43, 42, 41, 31, 32, 33, 34, 35, 36, 37, 38],
}
/** Los 20 de leche, igual de frente: la 55 a la izquierda. */
const CHILD: ArchRows = {
  upper: [55, 54, 53, 52, 51, 61, 62, 63, 64, 65],
  lower: [85, 84, 83, 82, 81, 71, 72, 73, 74, 75],
}

/** La dentición que se dibuja, como en la app: en la mixta, los de leche en un arco por dentro. */
export type Dentition = "permanente" | "temporal" | "mixta"

/** Las piezas que se dibujan en una dentición: lo que la demo puede tener elegido. */
export function teethOf(dentition: Dentition): number[] {
  return archOf(dentition).rows.flat()
}

/** Las filas de una dentición, de arriba abajo como se ven: las mismas de la vista de frente. */
export function rowsOf(dentition: Dentition): (readonly number[])[] {
  return archOf(dentition).rows
}

function archOf(dentition: Dentition): { outer: ArchRows; inner?: ArchRows; rows: (readonly number[])[] } {
  if (dentition === "temporal") return { outer: CHILD, rows: [CHILD.upper, CHILD.lower] }
  if (dentition === "mixta") return { outer: ADULT, inner: CHILD, rows: [ADULT.upper, CHILD.upper, CHILD.lower, ADULT.lower] }
  return { outer: ADULT, rows: [ADULT.upper, ADULT.lower] }
}

/** Ancho con el que se dibuja en el servidor, antes de medir el contenedor (como la app). */
const FALLBACK_WIDTH = 360
/** Como en la app: crece con su contenedor hasta 520 px. */
const MAX_WIDTH = 520

// Redondeados: el servidor y el navegador no dan los mismos últimos decimales y React avisaría al hidratar.
const round = (value: number) => Math.round(value * 1000) / 1000
const pct = (value: number, total: number) => `${round((value / total) * 100)}%`

/** Una pieza en el modo «arco» de la app: corona sin raíces, sus caras, el símbolo y los surcos. */
function Tooth({ tooth, findings }: { tooth: number; findings?: ArchFindings }) {
  const clipId = `oa-clip-${useId().replace(/:/g, "")}`
  const type = toothTypeOf(tooth)
  const silhouette = silhouetteFor(type)
  const zones = zonesFor(tooth, true)
  // La caries y la restauración del ejemplo son de la cara central (oclusal o incisal).
  const central = zones.find((zone) => zone.surface === "occlusal" || zone.surface === "incisal")
  const list: readonly ExampleFinding[] = findings === undefined ? [] : typeof findings === "string" ? [findings] : findings
  const has = (kind: ExampleFinding) => list.includes(kind)
  const surface = list.find((kind) => CENTRAL[kind])
  const paint = surface === "caries" ? RED : BLUE
  return (
    <svg viewBox="3 0 18 15" className="oa-crown" strokeWidth={0.6} aria-hidden="true">
      <defs>
        <clipPath id={clipId}>
          <path d={silhouette.crown} />
        </clipPath>
      </defs>
      <path d={silhouette.crown} fill="#fff" stroke="#8a97ab" strokeLinejoin="round" />
      <g clipPath={`url(#${clipId})`}>
        {zones.map((zone) => {
          const filled = Boolean(surface) && zone === central
          return (
            <polygon
              key={zone.surface}
              points={zone.points}
              fill={filled ? paint : "#fff"}
              fillOpacity={filled ? 1 : 0.55}
              stroke="none"
            />
          )
        })}
      </g>
      {has("ausente") ? (
        <g stroke={BLUE} fill="none" strokeWidth={1} strokeLinecap="round">
          {MISSING_TOOTH_LINES.map((line) => (
            <line key={`${line.x1}-${line.y1}`} {...line} />
          ))}
        </g>
      ) : null}
      {/* El implante repone la pieza: de arriba se ve como una corona, igual que en la app. */}
      {has("corona") || has("implante") ? <rect {...CROWN_SQUARE} fill="none" stroke={BLUE} strokeWidth={1} /> : null}
      {/* El conducto tratado: la línea vertical sobre la pieza, como en la app. */}
      {has("endodoncia") ? <line x1={12} y1={2.8} x2={12} y2={13.2} stroke={BLUE} strokeWidth={1} /> : null}
      {/* El diente que sale: la flecha en zigzag azul, como en la hoja. */}
      {has("saliendo") ? (
        <polyline points="5,12.5 8,9.5 11,12.5 14,9.5 17,12.5" fill="none" stroke={BLUE} strokeWidth={1} strokeLinejoin="round" />
      ) : null}
      {has("sigla") ? <circle cx={17.5} cy={2.5} r={1.4} fill={BLUE} /> : null}
      {groovesFor(type).map((d) => (
        <path key={d} d={d} fill="none" stroke="#9ca3af" strokeWidth={0.45} opacity={0.7} />
      ))}
    </svg>
  )
}

/** Ancho real del arco: las piezas y los números se calculan para él (como `useArchWidth` de la app). */
function useArchWidth(ref: React.RefObject<HTMLDivElement | null>): number {
  const [width, setWidth] = useState(FALLBACK_WIDTH)
  useLayoutEffect(() => {
    const el = ref.current
    if (!el) return
    const update = () => {
      if (el.clientWidth > 100) setWidth(Math.min(MAX_WIDTH, el.clientWidth))
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    return () => observer.disconnect()
  }, [ref])
  return width
}

/**
 * La herradura del odontograma. Con `onPick` cada pieza es un botón (una sola parada de Tab y las
 * flechas, como en la app); sin él es una imagen con su descripción.
 */
export default function OdontogramArch({
  findings,
  selected = null,
  onPick,
  labelOf,
  description,
  dentition = "permanente",
}: {
  findings: Partial<Record<number, ArchFindings>>
  selected?: number | null
  onPick?: (tooth: number) => void
  /** Lo que dice el lector de pantalla de cada pieza (solo con `onPick`). */
  labelOf?: (tooth: number) => string
  /** Descripción del dibujo cuando no se puede tocar. */
  description?: string
  /** Qué dientes se dibujan; sin decirlo, los 32 permanentes. */
  dentition?: Dentition
}) {
  const ref = useRef<HTMLDivElement | null>(null)
  const hintId = useId()
  const width = useArchWidth(ref)
  const arch = archOf(dentition)
  const layout = archLayout(width, arch.outer, arch.inner)
  const [visited, setVisited] = useState<number | null>(null)
  const interactive = Boolean(onPick)
  const shown = arch.rows.flat()
  const tabStop = (visited !== null && shown.includes(visited) ? visited : null) ?? (selected !== null && shown.includes(selected) ? selected : null) ?? arch.outer.upper[0]

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const el = (event.target as HTMLElement).closest<HTMLElement>("[data-tooth]")
    if (!el) return
    const next = archNeighbor(arch.rows, Number(el.dataset.tooth), event.key)
    if (next === null) return
    event.preventDefault()
    setVisited(next)
    ref.current?.querySelector<HTMLElement>(`[data-tooth="${next}"]`)?.focus()
  }

  const { width: W, height: H } = layout
  return (
    <div className="oa">
      <div
        ref={ref}
        className="oa-arch"
        {...(interactive
          ? { role: "group", "aria-label": "Odontograma", "aria-describedby": hintId, onKeyDown }
          : { role: "img", "aria-label": description ?? "Odontograma" })}
      >
        {interactive ? (
          <span id={hintId} className="sr-only">
            Usa las flechas para moverte entre piezas.
          </span>
        ) : null}
        <svg aria-hidden="true" className="oa-under" viewBox={`0 0 ${W} ${H}`}>
          {/* La encía rosada con su borde, la misma del odontograma de la clínica. */}
          {layout.gums.map((gum) => (
            <g key={gum.d} fill="none" strokeLinecap="round" strokeLinejoin="round">
              <path d={gum.d} stroke="#efb8c2" strokeWidth={round(gum.width + 2)} />
              <path d={gum.d} stroke="#f9dde2" strokeWidth={round(gum.width)} />
            </g>
          ))}
          <line x1={W / 2} x2={W / 2} y1={H / 2 - 0.03 * H} y2={H / 2 + 0.03 * H} stroke="#e2e8f0" />
          <line x1={W / 2 - 0.03 * W} x2={W / 2 + 0.03 * W} y1={H / 2} y2={H / 2} stroke="#e2e8f0" />
        </svg>
        {/* La 18 se ve a la izquierda pero es del lado derecho del paciente. */}
        {(["Derecha", "Izquierda"] as const).map((side, i) => (
          <span key={side} aria-hidden="true" className="oa-side" style={{ left: `${50 + (i === 0 ? -17 : 17)}%` }}>
            {side}
          </span>
        ))}
        {layout.teeth.map((t) => {
          const isSelected = t.tooth === selected
          const crown = <Tooth tooth={t.tooth} findings={findings[t.tooth]} />
          return (
            <Fragment key={t.tooth}>
              <div
                className="oa-slot"
                style={{
                  left: pct(t.x, W),
                  top: pct(t.y, H),
                  width: pct(t.w, W),
                  transform: `translate(-50%, -50%) rotate(${round(t.rotation)}deg)`,
                }}
              >
                {interactive ? (
                  <button
                    type="button"
                    className={`oa-tooth${isSelected ? " on" : ""}`}
                    data-tooth={t.tooth}
                    tabIndex={t.tooth === tabStop ? 0 : -1}
                    aria-pressed={isSelected}
                    aria-label={labelOf?.(t.tooth) ?? `Pieza ${t.tooth}`}
                    onClick={() => onPick?.(t.tooth)}
                    onFocus={() => setVisited(t.tooth)}
                  >
                    {crown}
                  </button>
                ) : (
                  <span className={`oa-tooth${isSelected ? " on" : ""}`}>{crown}</span>
                )}
              </div>
              <span
                aria-hidden="true"
                className={`oa-num${isSelected ? " on" : ""}`}
                style={{ left: pct(t.labelX, W), top: pct(t.labelY, H), fontSize: t.w >= 32 ? 12 : 11 }}
              >
                {t.tooth}
              </span>
            </Fragment>
          )
        })}
      </div>
      <div className="oa-legend">
        <span>
          <i style={{ background: RED }} />
          Patología, mal estado o provisional
        </span>
        <span>
          <i style={{ background: BLUE }} />
          Buen estado o característica no patológica
        </span>
      </div>
    </div>
  )
}
