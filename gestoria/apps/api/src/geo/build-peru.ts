/**
 * Arma `geo/peru/` con lo que bajó `download-peru.ts`: un archivo por provincia con las formas de sus
 * distritos (simplificadas, con su UBIGEO, el punto de su nombre y su capital), uno con el fondo
 * propio de su ciudad, y el índice con la lista del INEI. Comprueba que cada distrito del INEI de
 * una provincia tenga su forma y su UBIGEO: si falta uno, esa provincia no lleva formas y sus
 * tiendas arman sus zonas por distancia (anillos de km).
 *
 *   node src/geo/build-peru.ts <carpeta de bajar-peru> <inei-2025.json> [otra-lista.csv]
 *
 * `inei-2025.json` es la capa «Distritos_INEI_2025» (1891 distritos, con su UBIGEO del INEI), que
 * publica el PNUD en geosmarthosting.undp.org, pedida sin formas:
 * `…/FeatureServer/0/query?where=1=1&outFields=ubigeo,departamen,provincia,distrito&returnGeometry=false&f=json`.
 * Se le suma Santa Rosa de Loreto (Ley 32403, julio de 2025): son los 1892 del censo de 2025. La
 * otra lista, si va (la de jmcastagnetto/ubigeo-peru-aumentado), solo se cruza para el informe.
 */
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

type Pt = [number, number]
type Ring = Pt[]

interface Member {
  type: string
  role: string
  ref?: number
  lat?: number
  lon?: number
  geometry?: { lat: number; lon: number }[]
}
interface Element {
  type: string
  id: number
  tags?: Record<string, string>
  members?: Member[]
  geometry?: { lat: number; lon: number }[]
  center?: { lat: number; lon: number }
}

/** Lo que se dibuja del fondo alrededor de la capital de cada provincia (como en `download-peru.ts`). */
const CITY_RADIUS_KM = 35

const OUT = join(dirname(fileURLToPath(import.meta.url)), "../../geo/peru")

/** Los nombres que usa gestorIA en Lima y el Callao (`distritos.ts`): como los dice la gente. */
const LIMA_NAMES: Record<string, string> = {
  "150118": "Lurigancho (Chosica)",
  "150120": "Magdalena del Mar",
  "070103": "Carmen de la Legua Reynoso",
}

const key = (p: Pt) => `${p[0].toFixed(7)},${p[1].toFixed(7)}`

/** Une los tramos de una relación en anillos cerrados. */
function ringsOf(ways: { lat: number; lon: number }[][]): Ring[] {
  const segs: Ring[] = ways.map((w) => w.map((g) => [g.lon, g.lat] as Pt))
  const out: Ring[] = []
  while (segs.length) {
    let ring = segs.shift()!
    let guard = 0
    while (key(ring[0]!) !== key(ring[ring.length - 1]!) && guard++ < 20_000) {
      const end = key(ring[ring.length - 1]!)
      let i = segs.findIndex((s) => key(s[0]!) === end)
      if (i >= 0) {
        ring = ring.concat(segs.splice(i, 1)[0]!.slice(1))
        continue
      }
      i = segs.findIndex((s) => key(s[s.length - 1]!) === end)
      if (i >= 0) {
        ring = ring.concat(segs.splice(i, 1)[0]!.reverse().slice(1))
        continue
      }
      break
    }
    if (ring.length >= 4 && key(ring[0]!) === key(ring[ring.length - 1]!)) out.push(ring)
  }
  return out
}

/** Douglas–Peucker. */
function simplify(pts: Pt[], tol: number): Pt[] {
  if (pts.length < 3) return pts
  const keep = new Uint8Array(pts.length)
  keep[0] = keep[pts.length - 1] = 1
  const stack: [number, number][] = [[0, pts.length - 1]]
  while (stack.length) {
    const [a, b] = stack.pop()!
    let max = 0
    let at = -1
    const [x1, y1] = pts[a]!
    const [x2, y2] = pts[b]!
    const dx = x2 - x1
    const dy = y2 - y1
    const len = dx * dx + dy * dy
    for (let i = a + 1; i < b; i++) {
      const [x, y] = pts[i]!
      const t = len ? Math.max(0, Math.min(1, ((x - x1) * dx + (y - y1) * dy) / len)) : 0
      const d = Math.hypot(x - x1 - t * dx, y - y1 - t * dy)
      if (d > max) {
        max = d
        at = i
      }
    }
    if (max > tol) {
      keep[at] = 1
      stack.push([a, at], [at, b])
    }
  }
  return pts.filter((_, i) => keep[i])
}

const area = (r: Ring) => {
  let s = 0
  for (let i = 0; i < r.length - 1; i++) s += r[i]![0] * r[i + 1]![1] - r[i + 1]![0] * r[i]![1]
  return s / 2
}
const round = (r: Pt[], d: number) => r.map(([x, y]) => [+x.toFixed(d), +y.toFixed(d)] as Pt)

function inside(p: Pt, ring: Ring): boolean {
  let c = false
  for (let i = 0, k = ring.length - 1; i < ring.length; k = i++) {
    const [xi, yi] = ring[i]!
    const [xk, yk] = ring[k]!
    if (yi > p[1] !== yk > p[1] && p[0] < ((xk - xi) * (p[1] - yi)) / (yk - yi) + xi) c = !c
  }
  return c
}

function edgeDistance(p: Pt, ring: Ring): number {
  let m = Infinity
  for (let i = 0; i < ring.length - 1; i++) {
    const [x1, y1] = ring[i]!
    const [x2, y2] = ring[i + 1]!
    const dx = x2 - x1
    const dy = y2 - y1
    const len = dx * dx + dy * dy
    const t = len ? Math.max(0, Math.min(1, ((p[0] - x1) * dx + (p[1] - y1) * dy) / len)) : 0
    m = Math.min(m, Math.hypot(p[0] - x1 - t * dx, p[1] - y1 - t * dy))
  }
  return m
}

/** Dónde va el nombre: el punto de adentro más lejos del borde, en una rejilla de 30 × 30. */
function labelPoint(ring: Ring): Pt {
  const xs = ring.map((p) => p[0])
  const ys = ring.map((p) => p[1])
  const [a, b, c, d] = [Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]
  let best: Pt | null = null
  let bestDistance = -1
  for (let i = 1; i < 30; i++)
    for (let k = 1; k < 30; k++) {
      const p: Pt = [a + ((c - a) * i) / 30, b + ((d - b) * k) / 30]
      if (!inside(p, ring)) continue
      const dist = edgeDistance(p, ring)
      if (dist > bestDistance) {
        bestDistance = dist
        best = p
      }
    }
  return best ?? [(a + c) / 2, (b + d) / 2]
}

function bboxOf(rings: Ring[]): [number, number, number, number] {
  let [w, s, e, n] = [Infinity, Infinity, -Infinity, -Infinity]
  for (const r of rings)
    for (const [x, y] of r) {
      w = Math.min(w, x)
      s = Math.min(s, y)
      e = Math.max(e, x)
      n = Math.max(n, y)
    }
  return [w, s, e, n]
}

function titleCase(text: string): string {
  const small = new Set(["de", "del", "la", "las", "los", "el", "y"])
  return text
    .toLocaleLowerCase("es")
    .split(" ")
    .map((w, i) => (i > 0 && small.has(w) ? w : w.charAt(0).toLocaleUpperCase("es") + w.slice(1)))
    .join(" ")
}

function csvRows(text: string): string[][] {
  const rows: string[][] = []
  for (const line of text.split(/\r?\n/)) {
    if (!line.trim()) continue
    const cells: string[] = []
    let cur = ""
    let quoted = false
    for (const ch of line) {
      if (ch === '"') quoted = !quoted
      else if (ch === "," && !quoted) {
        cells.push(cur)
        cur = ""
      } else cur += ch
    }
    cells.push(cur)
    rows.push(cells)
  }
  return rows
}

interface Inei {
  code: string
  department: string
  province: string
  district: string
}

/** Los distritos creados después de la capa del INEI de 2025. */
const NEWER: Inei[] = [
  {
    code: "160405",
    department: "LORETO",
    province: "MARISCAL RAMON CASTILLA",
    district: "SANTA ROSA DE LORETO",
  },
]

function readInei(file: string): Inei[] {
  const { features } = JSON.parse(readFileSync(file, "utf8")) as {
    features: {
      attributes: { ubigeo: string; departamen: string; provincia: string; distrito: string }
    }[]
  }
  const list = features
    .map(({ attributes: a }) => ({
      code: a.ubigeo,
      department: a.departamen,
      province: a.provincia,
      district: a.distrito,
    }))
    .filter((x) => /^\d{6}$/.test(x.code))
  for (const extra of NEWER) if (!list.some((x) => x.code === extra.code)) list.push(extra)
  return list.sort((a, b) => a.code.localeCompare(b.code))
}

interface Feature {
  type: "Feature"
  properties: { u: string; n: string; c: Pt; k: Pt }
  geometry: { type: "MultiPolygon"; coordinates: Pt[][][] }
}

function main() {
  const [osmDir, ineiFile, secondFile] = process.argv.slice(2)
  if (!osmDir || !ineiFile)
    throw new Error("Uso: node src/geo/build-peru.ts <carpeta> <inei-2025.json> [otra-lista.csv]")
  const inei = readInei(ineiFile)
  const report: string[] = []
  report.push(
    `Lista del INEI: ${inei.length} distritos en ${new Set(inei.map((x) => x.code.slice(0, 4))).size} provincias.`,
  )
  if (secondFile) {
    const [head, ...rows] = csvRows(readFileSync(secondFile, "utf8"))
    const at = head!.indexOf("inei")
    const second = new Set(rows.map((r) => r[at] ?? "").filter((c) => /^\d{6}$/.test(c)))
    const onlyFirst = inei.filter((x) => !second.has(x.code)).map((x) => `${x.code} ${x.district}`)
    const onlySecond = [...second].filter((c) => !inei.some((x) => x.code === c))
    report.push(
      `Otra lista: ${second.size} distritos; solo en la del INEI: ${onlyFirst.length} (${onlyFirst.join(", ")}); solo en la otra: ${onlySecond.length} (${onlySecond.join(", ")}).`,
    )
  }
  const ineiByCode = new Map(inei.map((x) => [x.code, x]))

  // Los nombres de los departamentos y las provincias, y los distritos sin UBIGEO.
  const levels = (
    JSON.parse(readFileSync(join(osmDir, "levels.json"), "utf8")) as { elements: Element[] }
  ).elements
  const nameOf = new Map<string, string>()
  const noCode: string[] = []
  for (const e of levels) {
    const code = e.tags?.["pe:ubigeo"]
    const name = (e.tags?.["name:es"] ?? e.tags?.name)?.replace(
      /^(?:Distrito|Provincia|Departamento) (?:de |del )?/i,
      "",
    )
    if (code && name && !nameOf.has(code)) nameOf.set(code, name)
    if (e.tags?.admin_level === "8" && !code) noCode.push(`${e.tags?.name ?? "?"} (r${e.id})`)
  }
  if (noCode.length)
    report.push(`Distritos de OpenStreetMap sin UBIGEO: ${noCode.length} (${noCode.join(", ")}).`)

  const features = new Map<string, Feature>()
  const capitalMissing: string[] = []
  const noShape: string[] = []
  const notInei: string[] = []
  for (const file of readdirSync(osmDir)
    .filter((f) => /^districts-\d\d(\d\d)?\.json$/.test(f))
    .sort()) {
    const { elements } = JSON.parse(readFileSync(join(osmDir, file), "utf8")) as {
      elements: Element[]
    }
    for (const e of elements) {
      if (e.type !== "relation") continue
      const code = e.tags?.["pe:ubigeo"] ?? ""
      if (!/^\d{6}$/.test(code)) continue
      const members = e.members ?? []
      const outer = ringsOf(
        members
          .filter((m) => m.type === "way" && m.role !== "inner" && m.geometry)
          .map((m) => m.geometry!),
      )
      const inner = ringsOf(
        members
          .filter((m) => m.type === "way" && m.role === "inner" && m.geometry)
          .map((m) => m.geometry!),
      )
      if (outer.length === 0) {
        noShape.push(`${code} ${e.tags?.name ?? ""}`)
        continue
      }
      const [w, s, east, n] = bboxOf(outer)
      // Más fino en la ciudad, más grueso en el campo: ~25 m en un distrito de Lima, ~200 m en uno grande.
      const tol = Math.min(0.002, Math.max(0.00022, Math.hypot(east - w, n - s) / 300))
      const polys = outer
        .map((r) => simplify(r, tol))
        .filter((r) => r.length >= 4 && Math.abs(area(r)) > 2e-7)
        .sort((a, b) => Math.abs(area(b)) - Math.abs(area(a)))
      if (polys.length === 0) {
        noShape.push(`${code} ${e.tags?.name ?? ""} (muy chico al simplificar)`)
        continue
      }
      const holes = inner.map((r) => simplify(r, tol)).filter((r) => r.length >= 4)
      const coordinates = polys.map((r) => [
        round(r, 5),
        ...holes.filter((h) => inside(h[0]!, r)).map((h) => round(h, 5)),
      ])
      const label = round([labelPoint(polys[0]!)], 5)[0]!
      const centre = members.find((m) => m.type === "node" && m.role === "admin_centre")
      const capital: Pt =
        centre?.lat !== undefined && centre.lon !== undefined
          ? [+centre.lon.toFixed(5), +centre.lat.toFixed(5)]
          : label
      if (!centre) capitalMissing.push(`${code} ${e.tags?.name ?? ""}`)
      const official = ineiByCode.get(code)
      if (!official) notInei.push(`${code} ${e.tags?.name ?? ""}`)
      // Algunos nombres de OpenStreetMap traen «Distrito de» delante: la clienta dice «Cusco».
      const name = (
        LIMA_NAMES[code] ??
        e.tags?.["name:es"] ??
        e.tags?.name ??
        titleCase(official?.district ?? code)
      ).replace(/^(?:Distrito|Provincia|Departamento) (?:de |del )?/i, "")
      const before = features.get(code)
      const size = polys.reduce((sum, r) => sum + Math.abs(area(r)), 0)
      if (before) {
        const beforeSize = before.geometry.coordinates.reduce(
          (sum, p) => sum + Math.abs(area(p[0]!)),
          0,
        )
        report.push(
          `UBIGEO repetido ${code}: «${before.properties.n}» y «${name}»; queda el más grande.`,
        )
        if (beforeSize >= size) continue
      }
      features.set(code, {
        type: "Feature",
        properties: { u: code, n: name, c: label, k: capital },
        geometry: { type: "MultiPolygon", coordinates },
      })
    }
  }
  if (noShape.length) report.push(`Sin forma: ${noShape.length} (${noShape.join(", ")}).`)
  if (capitalMissing.length)
    report.push(
      `Sin capital (admin_centre), con el punto del nombre en su lugar: ${capitalMissing.length} (${capitalMissing.join(", ")}).`,
    )
  if (notInei.length)
    report.push(
      `En OpenStreetMap y no en la lista del INEI (no se guardan): ${notInei.length} (${notInei.join(", ")}).`,
    )

  // Por provincia: con formas solo si cada distrito del INEI tiene la suya.
  mkdirSync(OUT, { recursive: true })
  const version = new Date().toISOString().slice(0, 10)
  const attribution = `© OpenStreetMap contributors (ODbL). Límites admin_level=8 con pe:ubigeo, bajados con Overpass el ${version}`
  const byProvince = new Map<string, Inei[]>()
  for (const x of inei)
    byProvince.set(x.code.slice(0, 4), [...(byProvince.get(x.code.slice(0, 4)) ?? []), x])
  const provinces: {
    code: string
    name: string
    department: string
    capital: Pt | null
    bbox: [number, number, number, number] | null
    districts: number
    shapes: boolean
  }[] = []
  const incomplete: string[] = []
  for (const [code, list] of [...byProvince.entries()].sort(([a], [b]) => a.localeCompare(b))) {
    const missing = list.filter((x) => !features.has(x.code))
    const mine = list.map((x) => features.get(x.code)).filter((f): f is Feature => Boolean(f))
    const capital = features.get(`${code}01`)?.properties.k ?? mine[0]?.properties.k ?? null
    const shapes = missing.length === 0
    if (!shapes)
      incomplete.push(
        `${code} ${list[0]!.province} (${missing.map((x) => `${x.code} ${x.district}`).join(", ")})`,
      )
    if (shapes) {
      const out = {
        type: "FeatureCollection",
        attribution,
        version,
        features: mine.sort((a, b) => a.properties.u.localeCompare(b.properties.u)),
      }
      writeFileSync(join(OUT, `${code}.json`), JSON.stringify(out))
    }
    provinces.push({
      code,
      name: nameOf.get(code) ?? titleCase(list[0]!.province),
      department: nameOf.get(code.slice(0, 2)) ?? titleCase(list[0]!.department),
      capital,
      bbox: mine.length
        ? (bboxOf(mine.flatMap((f) => f.geometry.coordinates.map((p) => p[0]!))).map(
            (v) => +v.toFixed(4),
          ) as [number, number, number, number])
        : null,
      districts: list.length,
      shapes,
    })
  }
  report.push(
    `Provincias con todas sus formas: ${provinces.filter((p) => p.shapes).length} de ${provinces.length}; distritos con forma: ${features.size}.`,
  )
  if (incomplete.length)
    report.push(`Provincias por distancia (les falta una forma): ${incomplete.join("; ")}.`)

  // El fondo propio de cada ciudad: la costa, los ríos y las avenidas principales.
  for (const file of readdirSync(osmDir)
    .filter((f) => /^background-\d{4}\.json$/.test(f))
    .sort()) {
    const code = file.match(/\d{4}/)![0]
    const { elements } = JSON.parse(readFileSync(join(osmDir, file), "utf8")) as {
      elements: Element[]
    }
    for (const province of provinces.filter((p) => p.code === code && p.capital)) {
      const [lng, lat] = province.capital!
      const dLat = CITY_RADIUS_KM / 110.57
      const dLng = CITY_RADIUS_KM / (111.32 * Math.cos((lat * Math.PI) / 180))
      const inBox = ([x, y]: Pt) =>
        x >= lng - dLng && x <= lng + dLng && y >= lat - dLat && y <= lat + dLat
      const lines: {
        type: "Feature"
        properties: { k: string; h: string | null }
        geometry: { type: "LineString"; coordinates: Pt[] }
      }[] = []
      for (const e of elements) {
        if (e.type !== "way" || !e.geometry) continue
        const pts: Pt[] = e.geometry.map((g) => [g.lon, g.lat])
        if (!pts.some(inBox)) continue
        const kind = e.tags?.natural === "coastline" ? "coast" : e.tags?.waterway ? "river" : "road"
        const length = pts.reduce(
          (sum, p, i) => (i ? sum + Math.hypot(p[0] - pts[i - 1]![0], p[1] - pts[i - 1]![1]) : 0),
          0,
        )
        if (kind === "road" && (e.tags?.highway === "primary" ? length < 0.012 : length < 0.004))
          continue
        const simple = simplify(pts, kind === "road" ? 0.0009 : 0.0004)
        if (simple.length >= 2)
          lines.push({
            type: "Feature",
            properties: { k: kind, h: kind === "road" ? (e.tags?.highway ?? null) : null },
            geometry: { type: "LineString", coordinates: round(simple, 4) },
          })
      }
      writeFileSync(
        join(OUT, `${province.code}-background.json`),
        JSON.stringify({ type: "FeatureCollection", attribution, version, features: lines }),
      )
    }
  }

  // El índice: las provincias y todos los distritos del INEI, con el nombre que se muestra.
  // Con su capital si tiene forma: así se elige un distrito de cualquier ciudad sin bajar su provincia.
  const districts = inei.map((x) => {
    const f = features.get(x.code)
    return {
      u: x.code,
      n: f?.properties.n ?? titleCase(x.district),
      ...(f ? { k: f.properties.k } : {}),
    }
  })
  writeFileSync(
    join(OUT, "index.json"),
    JSON.stringify({ version, attribution, provinces, districts }),
  )
  writeFileSync(
    join(OUT, "inei.csv"),
    `ubigeo,departamento,provincia,distrito\n${inei.map((x) => [x.code, x.department, x.province, x.district].join(",")).join("\n")}\n`,
  )
  console.log(report.join("\n"))
}

main()
