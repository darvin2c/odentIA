/**
 * Jev (TypeSafe AI), el modelo de decisión que usan las clínicas, con la misma versión fija
 * (`jev-1.13.0`). gestorIA no importa el adaptador de las clínicas (ADR 0203): aquí va lo mínimo
 * para «¿Tienen esto?», una pregunta de elegir con una imagen, por `fetch` y sin SDK.
 *
 * - Las imágenes van con el encabezado `TypeSafe-Danger-Zone-Images: true` (la función está en
 *   prueba en su API): solo PNG o JPEG, de 280 a 1568 px por lado.
 * - Sin redirecciones y con tiempo máximo. Elegir es leer: un error de red o un 5xx se reintenta
 *   una vez; una credencial rechazada no.
 * - Se le dan el nombre, la categoría y los colores de cada producto, nunca sus fotos: con las
 *   fotos del catálogo elegía peor (prueba del 27 nov 2026).
 */

export const JEV_MODEL = "jev-1.13.0"

/** Lo que Jev puede mirar: el tamaño y los formatos que acepta su API. */
export const JEV_MIN_SIDE = 280
export const JEV_MAX_SIDE = 1568

export interface JevChoice {
  /** La opción elegida, o null si no respondió con una de las dadas. */
  choice: string | null
  confidence: number | null
}

export interface JevClient {
  name: string
  /** Elige entre `options` (clave → descripción) lo que se ve en la imagen. */
  choose(input: {
    image: { format: "png" | "jpg"; bytes: Uint8Array }
    instructions: string
    options: Record<string, string>
  }): Promise<JevChoice>
}

export class JevError extends Error {
  constructor(
    message: string,
    public readonly status: number | null,
  ) {
    super(message)
    this.name = "JevError"
  }
}

const RETRY_STATUS = new Set([408, 429, 500, 502, 503, 504])

export interface JevOptions {
  apiKey: string
  model?: string
  baseUrl?: string
  timeoutMs?: number
  fetcher?: typeof fetch
}

export function jevClient(options: JevOptions): JevClient {
  const model = options.model?.trim() || JEV_MODEL
  const url = `${(options.baseUrl?.trim() || "https://api.typesafe.ai").replace(/\/+$/, "")}/v1/systemone`
  const fetcher = options.fetcher ?? fetch
  const timeoutMs = options.timeoutMs ?? 20_000

  async function once(body: string, keys: string[]): Promise<JevChoice> {
    const response = await fetcher(url, {
      method: "POST",
      redirect: "error",
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        authorization: `Bearer ${options.apiKey}`,
        "content-type": "application/json",
        "TypeSafe-Danger-Zone-Images": "true",
      },
      body,
    })
    if (!response.ok) throw new JevError(`Jev respondió ${response.status}`, response.status)
    const json = (await response.json()) as {
      answers?: Record<string, { type?: string; choice?: unknown; confidence?: unknown }>
    }
    const answer = json.answers?.producto
    const choice =
      typeof answer?.choice === "string" && keys.includes(answer.choice) ? answer.choice : null
    const confidence = typeof answer?.confidence === "number" ? answer.confidence : null
    return { choice, confidence }
  }

  return {
    name: model,
    async choose(input) {
      const ref = crypto.randomUUID()
      const body = JSON.stringify({
        model,
        state: { foto: ref },
        assets: {
          [ref]: {
            type: "image",
            format: input.image.format,
            data_base64: Buffer.from(input.image.bytes).toString("base64"),
          },
        },
        questions: {
          producto: { type: "choice", instructions: input.instructions, criteria: input.options },
        },
      })
      const keys = Object.keys(input.options)
      try {
        return await once(body, keys)
      } catch (error) {
        const status = error instanceof JevError ? error.status : null
        if (error instanceof JevError && (status === null || !RETRY_STATUS.has(status))) throw error
        return once(body, keys)
      }
    },
  }
}

export interface JevEnv {
  GESTORIA_JEV_API_KEY?: string
  GESTORIA_JEV_BASE_URL?: string
  GESTORIA_JEV_MODEL?: string
}

/** Jev con las variables de gestorIA; sin clave, no hay reconocimiento de fotos. */
export function jevFromEnv(env: JevEnv): JevClient | null {
  const apiKey = env.GESTORIA_JEV_API_KEY?.trim()
  if (!apiKey) return null
  return jevClient({
    apiKey,
    model: env.GESTORIA_JEV_MODEL,
    baseUrl: env.GESTORIA_JEV_BASE_URL,
  })
}
