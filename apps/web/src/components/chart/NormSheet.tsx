// El gráfico de la norma (NTS 188), con el mismo dibujo que la pantalla y el PDF firmado de la app
// (`@odentia/dental/odontogram-sheet`): un SVG por fila. Sin estado: se arma también en el servidor.
import {
  odontogramSheetScene,
  SHEET_CELL,
  type SheetEntry,
  type SheetShape,
  sheetAbbreviation,
  sheetPoints,
} from "@odentia/dental/odontogram-sheet"
import "./norm-sheet.css"

/** Una primitiva en SVG: lo que no dice relleno ni trazo, no lo pinta (como en la app). */
function Shape({ shape }: { shape: SheetShape }) {
  if (shape.kind === "text")
    return (
      <text
        x={shape.x}
        y={shape.y}
        textAnchor="middle"
        dominantBaseline={shape.baseline === "central" ? "central" : undefined}
        fontSize={shape.size}
        fontWeight={700}
        fill={shape.fill}
      >
        {shape.text}
      </text>
    )
  const paint = {
    fill: shape.fill ?? "none",
    fillOpacity: shape.fillOpacity,
    stroke: shape.stroke,
    strokeWidth: shape.stroke ? shape.strokeWidth : undefined,
    strokeLinecap: shape.cap,
    strokeLinejoin: shape.join,
  }
  switch (shape.kind) {
    case "line":
      return <line x1={shape.x1} y1={shape.y1} x2={shape.x2} y2={shape.y2} {...paint} />
    case "rect":
      return (
        <rect
          x={shape.x}
          y={shape.y}
          width={shape.width}
          height={shape.height}
          rx={shape.rx}
          {...paint}
        />
      )
    case "polygon":
      return <polygon points={sheetPoints(shape.points)} {...paint} />
    case "polyline":
      return <polyline points={sheetPoints(shape.points)} {...paint} />
    case "path":
      return <path d={shape.d} {...paint} />
    case "circle":
      return <circle cx={shape.cx} cy={shape.cy} r={shape.r} {...paint} />
    case "ellipse":
      return <ellipse cx={shape.cx} cy={shape.cy} rx={shape.rx} ry={shape.ry} {...paint} />
  }
}

/** Lo que dice el lector de pantalla: cada pieza con su sigla. */
function spoken(entries: SheetEntry[]): string {
  const byTooth = new Map<number, string[]>()
  for (const entry of entries) {
    const abbr = sheetAbbreviation(entry)
    if (abbr) byTooth.set(entry.toothNumber, [...(byTooth.get(entry.toothNumber) ?? []), abbr])
  }
  const list = [...byTooth].map(([tooth, abbrs]) => `${tooth}: ${abbrs.join(" y ")}`)
  return `Odontograma según la NTS 188${list.length ? `, con las siglas ${list.join("; ")}` : ", sin hallazgos"}.`
}

export default function NormSheet({
  entries,
  selected,
  onPick,
}: {
  entries: SheetEntry[]
  /** La pieza elegida, marcada en el gráfico. */
  selected?: number
  /**
   * Tocar una pieza permanente la elige. Es un atajo con el puntero: con teclado se elige en la lista
   * del panel.
   */
  onPick?: (tooth: number) => void
}) {
  const { rows } = odontogramSheetScene(entries)
  return (
    <div className="ns" role="img" aria-label={spoken(entries)}>
      {rows.map((row) => (
        <svg
          key={row.caption}
          aria-hidden="true"
          viewBox={`-1 -1 ${row.width + 2} ${row.height + 2}`}
          className={row.teeth.length > 12 ? "ns-row" : "ns-row ns-child"}
        >
          {row.shapes.map((shape, i) => (
            // La escena no cambia de orden: su posición es su identidad.
            // biome-ignore lint/suspicious/noArrayIndexKey: lista fija que se pinta en orden
            <Shape key={i} shape={shape} />
          ))}
          {onPick && row.teeth.length > 12
            ? row.teeth.map((tooth, i) => (
                // biome-ignore lint/a11y/noStaticElementInteractions: atajo con el puntero; la lista del panel es la vía accesible.
                <rect
                  key={tooth}
                  data-sheet-tooth={tooth}
                  className={tooth === selected ? "ns-pick on" : "ns-pick"}
                  x={i * SHEET_CELL}
                  y={0}
                  width={SHEET_CELL}
                  height={row.height}
                  rx={10}
                  onClick={() => onPick(tooth)}
                />
              ))
            : null}
        </svg>
      ))}
    </div>
  )
}
