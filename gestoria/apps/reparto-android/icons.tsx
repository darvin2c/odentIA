import Svg, { Circle, Path, Rect } from "react-native-svg"

/** Los íconos de línea del lienzo (tablero 12), dibujados con `react-native-svg`. */
const PATHS = {
  tel: ["M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2z"],
  map: ["M9 4 3 6v14l6-2 6 2 6-2V4l-6 2-6-2z", "M9 4v14M15 6v14"],
  cam: ["M4 7h3l2-3h6l2 3h3v12H4z"],
  ok: ["m5 12.5 4.5 4.5L19 7.5"],
  x: ["M6 6l12 12M18 6 6 18"],
  back: ["M15 5l-7 7 7 7"],
  go: ["M9 5l7 7-7 7"],
  hoy: ["M4 7h16M4 12h16M4 17h10"],
  yo: ["M4 21c1-4 4.5-6 8-6s7 2 8 6"],
  qr: ["M14 14h2v2M20 14v6h-4"],
  box: ["M12 3 3 7.5v9L12 21l9-4.5v-9z", "M3 7.5 12 12l9-4.5M12 12v9"],
  nosig: ["M2 20h2M7 20v-4M12 20v-8M17 20V8M3 3l18 18"],
  info: ["M12 11v6M12 7.5v.5"],
  mail: ["m3 7 9 6 9-6"],
  down: ["M12 3v12M7 10l5 5 5-5M5 21h14"],
  clock: ["M12 7v5l3 2"],
  shoe: ["M3 17v-5l4-1 3-5 3 1-1 4 7 3c1.5.6 2 1.5 2 3z"],
  cash: ["M7 10v4M17 10v4"],
  pos: ["M9 7h6M9 12h1M14 12h1M9 16h1M14 16h1"],
  wal: ["M11 18h2"],
  link: [
    "M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1",
    "M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1",
  ],
  bell: ["M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9", "M10.3 21a1.9 1.9 0 0 0 3.4 0"],
  pin: ["M12 22s7-6.2 7-12a7 7 0 1 0-14 0c0 5.8 7 12 7 12z"],
  out: ["M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10"],
  warn: ["M12 4 2.5 20h19z", "M12 10v5M12 17.5v.5"],
  store: ["M4 9 5.5 4h13L20 9M4 9v11h16V9M4 9h16M9 20v-6h6v6"],
} as const

export type IconName = keyof typeof PATHS | "plata"

/** Lo que cada ícono suma además de sus trazos. */
function extra(name: IconName) {
  switch (name) {
    case "cam":
      return <Circle cx={12} cy={13} r={3.5} />
    case "yo":
      return <Circle cx={12} cy={8} r={4} />
    case "qr":
      return (
        <>
          <Rect x={4} y={4} width={6} height={6} />
          <Rect x={14} y={4} width={6} height={6} />
          <Rect x={4} y={14} width={6} height={6} />
        </>
      )
    case "info":
    case "clock":
      return <Circle cx={12} cy={12} r={9} />
    case "mail":
      return <Rect x={3} y={5} width={18} height={14} rx={2} />
    case "plata":
      return (
        <>
          <Rect x={3} y={6} width={18} height={12} rx={2} />
          <Circle cx={12} cy={12} r={2.5} />
        </>
      )
    case "cash":
      return (
        <>
          <Rect x={3} y={6} width={18} height={12} rx={2} />
          <Circle cx={12} cy={12} r={2} />
        </>
      )
    case "pos":
      return <Rect x={6} y={3} width={12} height={18} rx={2} />
    case "wal":
      return <Rect x={7} y={3} width={10} height={18} rx={2} />
    case "pin":
      return <Circle cx={12} cy={10} r={2.5} />
    default:
      return null
  }
}

export function Icon({ name, color, size = 22 }: { name: IconName; color: string; size?: number }) {
  const paths = name === "plata" ? [] : PATHS[name]
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={color}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      accessible={false}
    >
      {paths.map((d) => (
        <Path key={d} d={d} />
      ))}
      {extra(name)}
    </Svg>
  )
}
