/**
 * Baja de OpenStreetMap (Overpass) los distritos del Perú con su UBIGEO y lo que dibuja el fondo
 * propio del mapa (la costa, los ríos y las avenidas principales). No corre en el servidor ni en
 * las pruebas: se corre a mano cuando se quieren datos nuevos, y después `build-peru.ts` arma los
 * archivos de `geo/peru/`.
 *
 *   pnpm --filter @gestoria/api exec tsx src/geo/download-peru.ts <carpeta fuera del repositorio>
 *
 * Pocas consultas y sin apuro (la regla de uso de Overpass): una con los nombres de todo el país,
 * una por departamento con las formas de sus distritos y una chica por provincia con el fondo de su
 * ciudad, de a una, con una pausa entre ellas. Lo ya bajado no se vuelve a pedir.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"

/** Los servidores públicos de Overpass: si uno está saturado, se prueba el otro, de a uno. */
const SERVERS = (
  process.env.OVERPASS_URL ??
  "https://overpass-api.de/api/interpreter,https://overpass.kumi.systems/api/interpreter"
).split(",")
const PAUSE_MS = 8_000
/** Lo que se dibuja del fondo alrededor de la capital de cada provincia (lo usa también `build-peru.ts`). */
const CITY_RADIUS_KM = 35

const PERU = 'area["ISO3166-1"="PE"][admin_level=2]->.pe;'

async function overpass(query: string, maxAttempts = 30): Promise<string> {
  for (let attempt = 1; ; attempt++) {
    const server = SERVERS[(attempt - 1) % SERVERS.length]!
    let status = 0
    try {
      const response = await fetch(server, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          // Un nombre de cliente genérico, como pide Overpass: sin datos de nadie.
          "user-agent": "gestoria-entregas/1.0 (datos de distritos)",
        },
        body: new URLSearchParams({ data: query }),
        signal: AbortSignal.timeout(6 * 60_000),
      })
      if (response.ok) return await response.text()
      status = response.status
      if (![429, 502, 503, 504].includes(status))
        throw new Error(`Overpass respondió ${status}: ${(await response.text()).slice(0, 300)}`)
    } catch (error) {
      if (status && ![429, 502, 503, 504].includes(status)) throw error
    }
    if (attempt >= maxAttempts)
      throw new Error(`Overpass no respondió después de ${maxAttempts} intentos`)
    // Espera más cada vez (hasta 4 minutos): sin apuro y sin pedir dos cosas a la vez.
    const wait = Math.min(240_000, 30_000 * attempt)
    console.log(
      `  ${new URL(server).host} ocupado (${status || "sin respuesta"}); espero ${wait / 1000} s`,
    )
    await new Promise((resolve) => setTimeout(resolve, wait))
  }
}

async function save(dir: string, name: string, query: string, maxAttempts?: number) {
  const file = join(dir, name)
  if (existsSync(file)) return false
  const started = Date.now()
  const text = await overpass(query, maxAttempts)
  JSON.parse(text)
  writeFileSync(file, text)
  console.log(
    `${name}: ${(text.length / 1e6).toFixed(1)} MB en ${((Date.now() - started) / 1000).toFixed(0)} s`,
  )
  return true
}

/** Un recuadro de `km` alrededor de un punto, como lo pide Overpass (sur, oeste, norte, este). */
function boxAround([lng, lat]: [number, number], km: number): string {
  const dLat = km / 110.57
  const dLng = km / (111.32 * Math.cos((lat * Math.PI) / 180))
  return [lat - dLat, lng - dLng, lat + dLat, lng + dLng].map((v) => v.toFixed(4)).join(",")
}

interface Element {
  type: string
  id: number
  tags?: Record<string, string>
  members?: { type: string; role: string; lat?: number; lon?: number }[]
}

/** La capital de cada provincia: el `admin_centre` de su distrito capital (el que termina en 01). */
function capitalsOf(file: string): { code: string; capital: [number, number] }[] {
  const { elements } = JSON.parse(readFileSync(file, "utf8")) as { elements: Element[] }
  const out: { code: string; capital: [number, number] }[] = []
  for (const e of elements) {
    const code = e.tags?.["pe:ubigeo"] ?? ""
    if (!/^\d{4}01$/.test(code)) continue
    const centre = e.members?.find((m) => m.type === "node" && m.role === "admin_centre")
    if (centre?.lat !== undefined && centre.lon !== undefined)
      out.push({ code: code.slice(0, 4), capital: [centre.lon, centre.lat] })
  }
  return out.sort((a, b) => a.code.localeCompare(b.code))
}

async function main() {
  const dir = process.argv[2]
  if (!dir) throw new Error("Uso: node src/geo/download-peru.ts <carpeta> [departamentos primero]")
  mkdirSync(dir, { recursive: true })
  const pause = async (did: boolean) => {
    if (did) await new Promise((resolve) => setTimeout(resolve, PAUSE_MS))
  }
  // Los nombres de los departamentos, las provincias y los distritos (también los que no traen
  // su UBIGEO, para saber cuáles faltan).
  await pause(
    await save(
      dir,
      "levels.json",
      `[out:json][timeout:300];${PERU}rel(area.pe)[boundary=administrative][admin_level~"^(4|6|8)$"];out tags center;`,
    ),
  )
  // Primero las formas de los distritos (lo indispensable); después el fondo de cada ciudad. La
  // etiqueta `pe:ubigeo` es solo del Perú: no hace falta el área del país, que pesa en la consulta.
  // Un departamento que no sale en tres intentos se pide por provincias, más chicas.
  // Los que se piden primero (por ejemplo «15» para Lima), como tercer argumento: «15,04».
  const first = (process.argv[3] ?? "").split(",").filter(Boolean)
  const all = Array.from({ length: 25 }, (_, i) => String(i + 1).padStart(2, "0"))
  const deps = [...first, ...all.filter((d) => !first.includes(d))]
  const districtsQuery = (prefix: string) =>
    `[out:json][timeout:600][maxsize:1073741824];rel[boundary=administrative][admin_level=8]["pe:ubigeo"~"^${prefix}"];out geom;`
  const provincesOf = (dep: string) => {
    const { elements } = JSON.parse(readFileSync(join(dir, "levels.json"), "utf8")) as {
      elements: Element[]
    }
    return [
      ...new Set(
        elements
          .filter((e) => e.tags?.admin_level === "8" && e.tags["pe:ubigeo"]?.startsWith(dep))
          .map((e) => e.tags!["pe:ubigeo"]!.slice(0, 4)),
      ),
    ].sort()
  }
  const files = (dep: string) =>
    existsSync(join(dir, `districts-${dep}.json`))
      ? [`districts-${dep}.json`]
      : provincesOf(dep).map((code) => `districts-${code}.json`)
  for (const dep of deps) {
    if (files(dep).every((f) => existsSync(join(dir, f)))) continue
    try {
      await pause(await save(dir, `districts-${dep}.json`, districtsQuery(dep), 3))
    } catch {
      console.log(`  ${dep}: por provincias`)
      for (const code of provincesOf(dep))
        await pause(await save(dir, `districts-${code}.json`, districtsQuery(code)))
    }
  }
  // El fondo, una consulta chica por provincia: las avenidas y la costa en toda la ciudad; los
  // ríos, solo cerca del centro (en la selva son enormes y no orientan dentro de la ciudad).
  for (const dep of deps)
    for (const { code, capital } of files(dep).flatMap((f) => capitalsOf(join(dir, f)))) {
      const city = boxAround(capital, CITY_RADIUS_KM)
      const centre = boxAround(capital, 12)
      await pause(
        await save(
          dir,
          `background-${code}.json`,
          `[out:json][timeout:180];(way[highway~"^(trunk|primary)$"](${city});way[natural=coastline](${city});way[waterway=river][name](${centre}););out geom;`,
        ),
      )
    }
  console.log("Listo")
}

if (process.argv[1]?.endsWith("download-peru.ts")) await main()
