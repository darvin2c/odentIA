import { createHash, randomUUID, sign } from "node:crypto"
import { mkdirSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { z } from "zod"

/**
 * Las actualizaciones por aire de gestorIA Reparto (ADR 0250): el protocolo 1 de `expo-updates`
 * (https://docs.expo.dev/technical-specs/expo-updates-1/), sin EAS ni servicios de Expo.
 *
 * - El flujo «APK de prueba de Reparto» exporta el JavaScript, arma el manifiesto, lo firma con la
 *   llave privada (solo vive en el secreto de GitHub) y lo deja en la publicación `reparto-updates`
 *   del repositorio, que es público. Nadie necesita una llave del bucket.
 * - La API solo contesta «¿hay algo nuevo?»: lee el puntero de esa publicación y sirve tal cual los
 *   bytes firmados. El celular los rechaza si no coinciden con el certificado que trae dentro
 *   (`updates-certificate.pem` de la app) y comprueba la huella SHA-256 de cada archivo, que va en
 *   el manifiesto firmado; los archivos los baja directo de la publicación.
 * - Cada base nativa (`runtimeVersion`, la huella de `expo-updates`) tiene su última
 *   actualización. Un celular solo recibe la de su base; nunca JavaScript para otra.
 */
/** La huella de la base nativa: 40 hexadecimales hoy; se admite algo más por si cambia. */
export const RUNTIME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
/** La llave del certificado de la app (`codeSigningMetadata.keyid`). */
export const KEY_ID = "main"
/** Donde quedan publicadas en producción: las descargas de la publicación `reparto-updates`. */
export const RELEASE_FILES = "https://github.com/darvin2c/odentIA/releases/download/reparto-updates"

/** El nombre del puntero de una base dentro de la publicación. */
export const pointerName = (runtime: string) => `runtime-${runtime}.json`

const publishedSchema = z.object({
  id: z.uuid(),
  runtimeVersion: z.string().regex(RUNTIME),
  /** Los bytes exactos que se firmaron. */
  manifest: z.string().max(256 * 1024),
  signature: z.string().max(2048),
})
export type Published = z.infer<typeof publishedSchema>

/** De dónde lee la API un puntero; null si esa base no tiene ninguno. */
export type UpdateSource = (name: string) => Promise<Uint8Array | null>

/**
 * Lee los punteros de una dirección pública (las descargas de la publicación), con un minuto de
 * memoria para no preguntar en cada apertura.
 */
export function urlSource(base: string, fetcher: typeof fetch = fetch): UpdateSource {
  const cache = new Map<string, { until: number; value: Promise<Uint8Array | null> }>()
  return (name) => {
    const hit = cache.get(name)
    if (hit && hit.until > Date.now()) return hit.value
    const value = fetcher(`${base}/${name}`, { signal: AbortSignal.timeout(5000) }).then(
      async (response) => {
        if (response.status === 404) return null
        if (!response.ok) throw new Error(`La publicación respondió ${response.status}`)
        return new Uint8Array(await response.arrayBuffer())
      },
    )
    // Lo que falla no se guarda: la próxima apertura vuelve a preguntar.
    value.catch(() => cache.delete(name))
    // Cualquiera puede mandar bases inventadas: la memoria no crece sin tope.
    if (cache.size >= 200) cache.clear()
    cache.set(name, { until: Date.now() + 60_000, value })
    return value
  }
}

export type UpdateReply =
  | { status: 204 }
  | { status: 400; message: string }
  | { status: 200; body: string; boundary: string }

/** Lo que el celular pide al abrir: la última actualización de su base, si no la tiene ya. */
export async function updateFor(
  source: UpdateSource | null | undefined,
  headers: { platform?: string; runtime?: string; protocol?: string; current?: string },
): Promise<UpdateReply> {
  if (headers.protocol !== "1") return { status: 400, message: "Protocolo no admitido." }
  if (headers.platform !== "android") return { status: 400, message: "Solo Android." }
  const runtime = headers.runtime ?? ""
  if (!RUNTIME.test(runtime)) return { status: 400, message: "Versión nativa no válida." }
  if (!source) return { status: 204 }
  let published: Published
  let manifest: { id: string; runtimeVersion: string }
  try {
    const bytes = await source(pointerName(runtime))
    if (!bytes) return { status: 204 }
    published = publishedSchema.parse(JSON.parse(new TextDecoder().decode(bytes)))
    manifest = z
      .object({ id: z.string(), runtimeVersion: z.string() })
      .parse(JSON.parse(published.manifest))
  } catch (error) {
    // Sin la publicación o con un puntero dañado, los celulares abren con lo que tienen.
    console.error("gestoria-api: no se pudo leer la actualización por aire", error)
    return { status: 204 }
  }
  // Lo publicado debe ser de esta base: un puntero mal subido no manda JavaScript a otra.
  if (manifest.runtimeVersion !== runtime || manifest.id !== published.id) return { status: 204 }
  if (headers.current?.toLowerCase() === published.id) return { status: 204 }
  const boundary = `reparto-${randomUUID()}`
  const body = [
    `--${boundary}`,
    'content-disposition: form-data; name="manifest"',
    "content-type: application/json; charset=utf-8",
    `expo-signature: ${published.signature}`,
    "",
    published.manifest,
    `--${boundary}`,
    'content-disposition: form-data; name="extensions"',
    "content-type: application/json",
    "",
    JSON.stringify({ assetRequestHeaders: {} }),
    `--${boundary}--`,
    "",
  ].join("\r\n")
  return { status: 200, body, boundary }
}

/* ------------------------------------------------------------------------ publicar */

const CONTENT_TYPES: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  ttf: "font/ttf",
  otf: "font/otf",
  json: "application/json",
}

/** Lo que deja `expo export` en `metadata.json`, solo Android. */
export const exportMetadataSchema = z.object({
  fileMetadata: z.object({
    android: z.object({
      bundle: z.string(),
      assets: z.array(z.object({ path: z.string(), ext: z.string() })),
    }),
  }),
})

export interface UpdateFile {
  hash: string
  bytes: Uint8Array
  contentType: string
}

const hex = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex")
const base64url = (hexHash: string) => Buffer.from(hexHash, "hex").toString("base64url")

/**
 * Arma y firma el manifiesto de una actualización. `read` da los bytes de cada ruta de la
 * exportación; `filesBase` es la dirección pública de donde el celular baja cada archivo.
 */
export function buildUpdate(input: {
  metadata: unknown
  read: (path: string) => Uint8Array
  runtimeVersion: string
  filesBase: string
  privateKey: string
  expoClient?: Record<string, unknown>
  /** La versión que ve la gente (mayor.menor.fix): la app la muestra antes de bajarla. */
  courierVersion?: string
  id?: string
  createdAt?: Date
}): { published: Published; files: UpdateFile[] } {
  if (!RUNTIME.test(input.runtimeVersion))
    throw new Error("La versión nativa no tiene forma válida.")
  const base = new URL(input.filesBase)
  if (
    !["https:", "http:"].includes(base.protocol) ||
    base.search ||
    base.hash ||
    input.filesBase.endsWith("/")
  )
    throw new Error("La dirección de los archivos no es válida.")
  const android = exportMetadataSchema.parse(input.metadata).fileMetadata.android
  const files = new Map<string, UpdateFile>()
  const entry = (path: string, ext: string | null, contentType: string) => {
    const bytes = input.read(path)
    const hash = hex(bytes)
    files.set(hash, { hash, bytes, contentType })
    return {
      hash: base64url(hash),
      key: hash,
      contentType,
      ...(ext ? { fileExtension: `.${ext}` } : {}),
      url: `${input.filesBase}/${hash}`,
    }
  }
  const launchAsset = entry(android.bundle, null, "application/javascript")
  const assets = android.assets.map((asset) =>
    entry(asset.path, asset.ext, CONTENT_TYPES[asset.ext] ?? "application/octet-stream"),
  )
  const id = input.id ?? randomUUID()
  const manifest = JSON.stringify({
    id,
    createdAt: (input.createdAt ?? new Date()).toISOString(),
    runtimeVersion: input.runtimeVersion,
    launchAsset,
    assets,
    metadata: {},
    extra: {
      ...(input.expoClient && { expoClient: input.expoClient }),
      ...(input.courierVersion && { courierVersion: input.courierVersion }),
    },
  })
  const sig = sign("sha256", Buffer.from(manifest), input.privateKey).toString("base64")
  return {
    published: {
      id,
      runtimeVersion: input.runtimeVersion,
      manifest,
      // Diccionario de campos estructurados (RFC 8941), como lo lee expo-updates.
      signature: `sig="${sig}", keyid="${KEY_ID}"`,
    },
    files: [...files.values()],
  }
}

const SEMVER = /^(\d+)\.(\d+)\.(\d+)$/

/** Mayor.menor.fix: ¿`next` es posterior a `previous`? Lo mal escrito se rechaza. */
export function isNewerVersion(next: string, previous: string | null) {
  const parts = (version: string) => {
    const found = SEMVER.exec(version)
    if (!found) throw new Error(`La versión «${version}» no tiene la forma mayor.menor.fix.`)
    return found.slice(1).map(Number)
  }
  const a = parts(next)
  if (previous === null) return true
  const b = parts(previous)
  const at = a.findIndex((value, index) => value !== b[index])
  return at >= 0 && (a[at] ?? 0) > (b[at] ?? 0)
}

/** La versión de un puntero ya publicado; null si es de antes de que viajara en el manifiesto. */
export function publishedVersion(pointer: Uint8Array) {
  const published = publishedSchema.parse(JSON.parse(new TextDecoder().decode(pointer)))
  const manifest = JSON.parse(published.manifest) as { extra?: { courierVersion?: unknown } }
  const version = manifest.extra?.courierVersion
  return typeof version === "string" ? version : null
}

/**
 * Deja la actualización en una carpeta: los archivos por su huella en `files/` y, aparte, el
 * puntero. Quien la sube pone primero los archivos y al final el puntero: nadie ve un manifiesto
 * cuyos archivos todavía no están.
 */
export function writeUpdate(update: ReturnType<typeof buildUpdate>, out: string) {
  mkdirSync(join(out, "files"), { recursive: true })
  for (const file of update.files) writeFileSync(join(out, "files", file.hash), file.bytes)
  writeFileSync(
    join(out, pointerName(update.published.runtimeVersion)),
    JSON.stringify(update.published),
  )
}
