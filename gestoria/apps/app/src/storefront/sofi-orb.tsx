import "./sofi-orb.css"
import { useId } from "react"

/** Cómo mira Sofi: atenta (por defecto), feliz (ojos en arco) o decidida (cejas). */
export type SofiMood = "attentive" | "happy" | "determined"

const BODY =
  "M63 6C92.5 6 115 25.6 115 50.5S92.5 95 63 95c-8 0-15.6-1.4-22.4-3.9C33.5 97.3 22.5 104.6 11.3 107c-3.3.7-5.5-2.1-4.1-5 4.7-9.7 7.3-18.2 8.2-25.8C10.7 68.8 8 60 8 50.5 8 25.6 33.5 6 63 6z"

/**
 * Sofi: el globo de chat de vidrio con ojos de la web de gestorIA, del color de la tienda
 * (`--vv-brand`, tablero 16 y decisión 27 del lienzo de pasarelas; en el panel, como la Bandeja, el
 * color de la app). Es solo dibujo: el botón que
 * la lleva dice lo que hace. Cada uno tiene sus propios ids, para que dos en la página no se pisen.
 */
export function SofiOrb({ size = 40, mood = "attentive" }: { size?: number; mood?: SofiMood }) {
  const id = useId().replace(/:/g, "")
  const ref = (name: string) => `url(#${name}${id})`
  const eyes =
    mood === "happy" ? (
      <>
        <path className="sofi-arc" d="M41.5 51q6.5-9 13 0" />
        <path className="sofi-arc" d="M71.5 51q6.5-9 13 0" />
      </>
    ) : (
      <>
        <g className="sofi-eyes">
          <g className="sofi-pupils">
            <ellipse className="sofi-eye" cx="48" cy="48.5" rx="5" ry="7.6" />
            <ellipse className="sofi-eye" cx="78" cy="48.5" rx="5" ry="7.6" />
            <circle cx="49.8" cy="45.2" r="1.6" fill="#fff" opacity=".9" />
            <circle cx="79.8" cy="45.2" r="1.6" fill="#fff" opacity=".9" />
          </g>
        </g>
        {mood === "determined" ? (
          <>
            <path className="sofi-arc" style={{ strokeWidth: 3 }} d="M42 37.2l10 2.2" />
            <path className="sofi-arc" style={{ strokeWidth: 3 }} d="M84 37.2l-10 2.2" />
          </>
        ) : null}
      </>
    )
  return (
    <svg
      className="sofi-orb"
      width={size}
      height={Math.round((size * 116) / 122)}
      viewBox="0 0 122 116"
      aria-hidden
      focusable="false"
    >
      <defs>
        <linearGradient id={`base${id}`} x1=".12" y1="0" x2=".88" y2="1">
          <stop
            offset="0"
            style={{ stopColor: "color-mix(in oklab, var(--vv-brand, var(--primary)) 58%, white)" }}
          />
          <stop
            offset=".42"
            style={{ stopColor: "color-mix(in oklab, var(--vv-brand, var(--primary)) 92%, white)" }}
          />
          <stop
            offset="1"
            style={{ stopColor: "color-mix(in oklab, var(--vv-brand, var(--primary)) 82%, black)" }}
          />
        </linearGradient>
        <radialGradient id={`glow${id}`} cx=".5" cy=".5" r=".5">
          <stop
            offset="0"
            style={{
              stopColor: "color-mix(in oklab, var(--vv-brand, var(--primary)) 38%, #fff4c9)",
              stopOpacity: 0.95,
            }}
          />
          <stop
            offset=".55"
            style={{
              stopColor: "color-mix(in oklab, var(--vv-brand, var(--primary)) 55%, #fff4c9)",
              stopOpacity: 0.45,
            }}
          />
          <stop
            offset="1"
            style={{ stopColor: "var(--vv-brand, var(--primary))", stopOpacity: 0 }}
          />
        </radialGradient>
        <radialGradient id={`deep${id}`} cx=".5" cy=".5" r=".5">
          <stop
            offset="0"
            style={{
              stopColor: "color-mix(in oklab, var(--vv-brand, var(--primary)) 72%, black)",
              stopOpacity: 0.42,
            }}
          />
          <stop
            offset="1"
            style={{
              stopColor: "color-mix(in oklab, var(--vv-brand, var(--primary)) 72%, black)",
              stopOpacity: 0,
            }}
          />
        </radialGradient>
        <linearGradient id={`rim${id}`} x1="0" y1="0" x2=".6" y2="1">
          <stop offset="0" stopColor="#fff" stopOpacity=".95" />
          <stop offset=".5" stopColor="#fff" stopOpacity=".35" />
          <stop offset="1" stopColor="#fff" stopOpacity=".7" />
        </linearGradient>
        <filter id={`b1${id}`} x="-50%" y="-50%" width="200%" height="200%">
          <feGaussianBlur stdDeviation="1.3" />
        </filter>
        <filter id={`b2${id}`} x="-30%" y="-30%" width="160%" height="160%">
          <feGaussianBlur stdDeviation="3" />
        </filter>
        <filter id={`b3${id}`} x="-50%" y="-200%" width="200%" height="500%">
          <feGaussianBlur stdDeviation="3.5" />
        </filter>
        <clipPath id={`clip${id}`}>
          <path d={BODY} />
        </clipPath>
      </defs>
      <ellipse cx="60" cy="109" rx="34" ry="4.5" fill="#000" opacity=".2" filter={ref("b3")} />
      <g className="sofi-body">
        <path d={BODY} fill={ref("base")} />
        <g clipPath={ref("clip")}>
          <ellipse cx="86" cy="78" rx="50" ry="36" fill={ref("glow")} />
          <ellipse cx="42" cy="56" rx="40" ry="34" fill={ref("deep")} />
          <path
            d={BODY}
            fill="none"
            stroke="#fff"
            strokeWidth="7"
            opacity=".6"
            filter={ref("b2")}
          />
          <path
            d="M20 34C31 15 58 7 88 13"
            fill="none"
            stroke="#fff"
            strokeWidth="6"
            strokeLinecap="round"
            opacity=".45"
            filter={ref("b2")}
          />
          <ellipse
            cx="42"
            cy="29"
            rx="9.5"
            ry="5"
            fill="#fff"
            opacity=".96"
            transform="rotate(-20 42 29)"
            filter={ref("b1")}
          />
          <ellipse
            cx="100"
            cy="36"
            rx="2.6"
            ry="8"
            fill="#fff"
            opacity=".4"
            transform="rotate(-24 100 36)"
            filter={ref("b1")}
          />
          <ellipse
            cx="18"
            cy="96"
            rx="5"
            ry="2.4"
            fill="#fff"
            opacity=".4"
            transform="rotate(-48 18 96)"
            filter={ref("b1")}
          />
        </g>
        <path d={BODY} fill="none" stroke={ref("rim")} strokeWidth="1.3" />
        {eyes}
      </g>
    </svg>
  )
}
