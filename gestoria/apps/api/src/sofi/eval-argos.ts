/**
 * La medición de Argos al perfilar (ADR 0240: «revisar si el modelo inventa más de lo que la
 * comprobación de la cita detecta»). Uso:
 *
 *   pnpm --filter @gestoria/api eval:argos [-- --casos=id1,id2] [--repeticiones=N] [--salida=ruta.json]
 *   pnpm --filter @gestoria/api eval:argos -- --modelo=controlado   (sin red: prueba la medición)
 *
 * Corre lo mismo que la vuelta de Argos con cada conversación (`profileStore` de `profiling.ts`): el
 * mensaje que lee el modelo (`readingMessages`), lo que devuelve (`parseClaims`), la comprobación
 * de cada cita (`checkClaims`) y un dato por clave (`pickFacts`), sobre el banco `eval/argos.json`,
 * escrito por el equipo (nunca datos reales). No usa la base: lo que se mide es lo que se anotaría.
 *
 * Lo que cuenta, con reglas fijas:
 *   - Aciertos: lo de «anota» que quedó con un valor aceptado.
 *   - Faltan: lo de «anota» que no quedó.
 *   - Inventos: lo que quedó y no está en «anota» (o con otro valor): lo que la comprobación no
 *     detectó. Es lo que importa bajar.
 *   - Descartes: lo que propuso el modelo y la comprobación no dejó pasar (y las respuestas que no
 *     son el arreglo pedido).
 *   - El costo (tokens y USD, con el precio de lista).
 *
 * Necesita `GESTORIA_OPENAI_API_KEY` (el modelo de Sofi, el mismo que usa Argos). Con
 * `--modelo=controlado` responde lo que trae cada caso en «controlado»: sirve para ver que la
 * medición anda, no cuenta como medición.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { MeasureCatalog } from "../customer-profile.js"
import {
  addUsage,
  type ChatModel,
  costMicros,
  modelFromEnv,
  NO_USAGE,
  scriptedModel,
  type Usage,
} from "./model.js"
import { checkClaims, parseClaims, pickFacts, type Reading, readingMessages } from "./profiling.js"

type Accepted = string | string[] | { pattern: string }

interface Case {
  id: string
  description: string
  messages: string[]
  address?: string
  /** La medida que más compró, si la tiene (desempata dos medidas dichas). */
  purchasedMeasure?: string
  expected?: Record<string, Accepted>
  excluded?: string[]
  /** Lo que responde el modelo controlado: el arreglo de datos con su cita. */
  controlled: unknown[]
}

interface Bank {
  measure: string
  values: string[]
  cases: Case[]
}

interface Result {
  id: string
  description: string
  repeticion: number
  propuso: unknown[] | null
  anotaria: { clave: string; valor: string; cita: string | null; otras: string[] }[]
  aciertos: string[]
  faltan: string[]
  inventos: string[]
  descartes: number
  tokens: Usage
  costoMicros: number
}

const args = Object.fromEntries(
  process.argv.slice(2).map((a) => {
    const [k, v] = a.replace(/^--/, "").split("=")
    return [k!, v ?? "true"]
  }),
)

const fold = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().replace(/\s+/g, " ").trim()

/** El catálogo de la tienda del banco: su medida y sus valores, como `measureCatalogIn`. */
function bankCatalog(bank: Pick<Bank, "measure" | "values">): MeasureCatalog {
  return {
    label: bank.measure,
    values: new Map(bank.values.map((v) => [fold(v), v])),
    indexOf: new Map(),
  }
}

/** La conversación del caso, como la arma `readingsIn`: sus mensajes y su última dirección. */
function bankReading(item: Pick<Case, "id" | "messages" | "address">): Reading {
  const messages = item.messages.map((text, i) => ({ id: `${item.id}-${i + 1}`, seq: i + 1, text }))
  return {
    conversationId: item.id,
    rootId: "clienta",
    ownId: "clienta",
    mixed: false,
    messages,
    cursor: 0,
    lastSeq: messages.length,
    address: item.address
      ? { orderId: "pedido", customerId: "clienta", text: item.address }
      : null,
  }
}

function accepts(accepted: Accepted, value: string): boolean {
  if (typeof accepted === "string") return fold(accepted) === fold(value)
  if (Array.isArray(accepted)) return accepted.some((a) => fold(a) === fold(value))
  return new RegExp(accepted.pattern, "iu").test(value)
}

/** Lo que se anotaría, comparado con lo esperado. */
function score(
  item: Pick<Case, "expected">,
  facts: { key: string; value: string }[],
): { aciertos: string[]; faltan: string[]; inventos: string[] } {
  const expected = item.expected ?? {}
  const aciertos: string[] = []
  const inventos: string[] = []
  for (const fact of facts) {
    const accepted = expected[fact.key]
    if (accepted !== undefined && accepts(accepted, fact.value)) aciertos.push(fact.key)
    else inventos.push(`${fact.key}=${fact.value}`)
  }
  const missing = Object.keys(expected).filter((key) => !aciertos.includes(key))
  return { aciertos, faltan: missing, inventos }
}

/** Corre un caso como la vuelta de Argos, sin la base. */
async function runCase(
  model: ChatModel,
  catalog: MeasureCatalog,
  item: Case,
  repeticion: number,
): Promise<Result> {
  const reading = bankReading(item)
  let usage: Usage = NO_USAGE
  let propuso: unknown[] | null = []
  let descartes = 0
  let claims: NonNullable<ReturnType<typeof parseClaims>> = []
  if (reading.messages.length > 0 || reading.address) {
    const reply = await model.complete({
      messages: readingMessages(catalog, reading),
      temperature: 0,
      toolChoice: "none",
    })
    usage = addUsage(usage, reply.usage)
    const parsed = parseClaims(reply.content)
    propuso = parsed
    if (parsed) claims = parsed
    else descartes += 1
  }
  const checked = checkClaims(claims, reading, catalog)
  descartes += checked.discarded
  const facts = pickFacts(checked.checked, item.purchasedMeasure ?? null)
  return {
    id: item.id,
    description: item.description,
    repeticion,
    propuso,
    anotaria: facts.map((f) => ({
      clave: f.key,
      valor: f.value,
      cita: f.quote ?? null,
      otras: f.alternatives ?? [],
    })),
    ...score(item, facts),
    descartes,
    tokens: usage,
    costoMicros: costMicros(model.name, usage) ?? 0,
  }
}

function summary(results: Result[]) {
  const sum = (f: (r: Result) => number) => results.reduce((a, r) => a + f(r), 0)
  const expected = sum((r) => r.aciertos.length + r.faltan.length)
  return {
    conversaciones: results.length,
    aciertos: sum((r) => r.aciertos.length),
    esperados: expected,
    faltan: sum((r) => r.faltan.length),
    inventos: sum((r) => r.inventos.length),
    con_invento: results
      .filter((r) => r.inventos.length)
      .map((r) => `${r.id}#${r.repeticion}: ${r.inventos.join(", ")}`),
    descartes: sum((r) => r.descartes),
    costo_usd: { total: sum((r) => r.costoMicros) / 1e6 },
  }
}

async function main() {
  const bank = JSON.parse(
    readFileSync(new URL("../../eval/argos.json", import.meta.url), "utf8"),
  ) as Bank
  const only = args.casos ? new Set(String(args.casos).split(",")) : null
  const cases = bank.cases.filter((c) => !only || only.has(c.id))
  const reps = Number(args.repeticiones ?? 1)
  const controlled = args.modelo === "controlado"
  const catalog = bankCatalog(bank)
  const realModel = controlled ? null : modelFromEnv({ ...process.env, NODE_ENV: "development" })
  if (!controlled && (!realModel || realModel.name === "fake"))
    throw new Error("Falta GESTORIA_OPENAI_API_KEY (o --modelo=controlado para probar la medición)")

  const results: Result[] = []
  for (let rep = 1; rep <= reps; rep++)
    for (const item of cases) {
      // El controlado responde lo del caso; nunca la red.
      const model =
        realModel ??
        scriptedModel([() => ({ content: JSON.stringify(item.controlled) })], "controlado")
      const result = await runCase(model, catalog, item, rep)
      results.push(result)
      console.log(
        `${item.id}#${rep}: ${result.inventos.length ? `INVENTO ${result.inventos.join(", ")}` : "ok"}${result.faltan.length ? ` · falta ${result.faltan.join(", ")}` : ""} · ${result.descartes} descartes`,
      )
    }
  const out = {
    modelo: controlled ? "controlado" : realModel!.name,
    controlled: controlled,
    resumen: summary(results),
    corridas: results,
  }
  console.log(JSON.stringify(out.resumen, null, 2))
  if (controlled) console.log("Con el modelo controlado: no cuenta como medición.")
  const file =
    args.salida ??
    join(tmpdir(), "gestoria-eval", `argos${controlled ? "-controlado" : ""}-${Date.now()}.json`)
  mkdirSync(join(file, ".."), { recursive: true })
  writeFileSync(file, JSON.stringify(out, null, 2))
  console.log(`Resultado: ${file}`)
}

await main()
process.exit(0)
