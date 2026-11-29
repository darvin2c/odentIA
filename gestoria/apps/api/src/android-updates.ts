import { createHash, randomUUID, sign } from "node:crypto"
import { z } from "zod"
import type { Storage } from "./files.js"

/**
 * Las actualizaciones por aire de gestorIA Reparto: el protocolo 1 de `expo-updates`
 * (https://docs.expo.dev/technical-specs/expo-updates-1/), servido por esta API desde el bucket de
 * la tienda, sin EAS ni servicios de Expo (decisión del dueño).
 *
 * - El flujo «Publicar una actualización de Reparto» exporta el JavaScript, arma el manifiesto, lo
 *   firma con la llave privada (solo vive en el secreto de GitHub) y sube todo aquí. La API nunca
 *   tiene la llave: sirve tal cual los bytes firmados, y el celular los rechaza si no coinciden con
 *   el certificado que trae dentro (`updates-certificate.pem` de la app).
 * - El manifiesto firmado trae la huella SHA-256 de cada archivo: el celular la comprueba al
 *   bajarlo, así que el archivo no necesita su propia firma.
 * - Cada base nativa (`runtimeVersion`, la huella de `expo-updates`) tiene su última
 *   actualización. Un celular solo recibe la de su base; nunca JavaScript para otra.
 * - Lo único que estas rutas leen del bucket está bajo `releases/android/updates/`, con nombres
 *   que la ruta valida por su forma: nunca una clave armada con lo que manda el celular.
 */
export const UPDATES_ROOT = "releases/android/updates"
/** La huella de la base nativa: 40 hexadecimales hoy; se admite algo más por si cambia. */
export const RUNTIME = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/
const HASH = /^[a-f0-9]{64}$/
/** La llave del certificado de la app (`codeSigningMetadata.keyid`). */
export const KEY_ID = "main"

export const currentKey = (runtime: string) => `${UPDATES_ROOT}/runtimes/${runtime}.json`
export const assetKey = (hash: string) => `${UPDATES_ROOT}/assets/${hash}`

const publishedSchema = z.object({
  id: z.uuid(),
  runtimeVersion: z.string().regex(RUNTIME),
  /** Los bytes exactos que se firmaron. */
  manifest: z.string().max(256 * 1024),
  signature: z.string().max(2048),
})
export type Published = z.infer<typeof publishedSchema>

export type UpdateReply =
  | { status: 204 }
  | { status: 400; message: string }
  | { status: 200; body: string; boundary: string }

/** Lo que el celular pide al abrir: la última actualización de su base, si no la tiene ya. */
export async function updateFor(
  storage: Storage | null | undefined,
  headers: { platform?: string; runtime?: string; protocol?: string; current?: string },
): Promise<UpdateReply> {
  if (headers.protocol !== "1") return { status: 400, message: "Protocolo no admitido." }
  if (headers.platform !== "android") return { status: 400, message: "Solo Android." }
  const runtime = headers.runtime ?? ""
  if (!RUNTIME.test(runtime)) return { status: 400, message: "Versión nativa no válida." }
  if (!storage) return { status: 204 }
  const bytes = await storage.get(currentKey(runtime))
  if (!bytes) return { status: 204 }
  let published: Published
  let manifest: { id: string; runtimeVersion: string }
  try {
    published = publishedSchema.parse(JSON.parse(new TextDecoder().decode(bytes)))
    manifest = z
      .object({ id: z.string(), runtimeVersion: z.string() })
      .parse(JSON.parse(published.manifest))
  } catch (error) {
    // Un puntero dañado no tumba la apertura de los celulares: siguen con lo que tienen.
    console.error("gestoria-api: la actualización por aire publicada no se puede leer", error)
    return { status: 204 }
  }
  // Lo publicado debe ser de esta base: una clave mal subida no manda JavaScript a otra.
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

/** Un archivo de una actualización, por su huella. Null si no está o la huella no tiene forma. */
export async function updateAsset(storage: Storage | null | undefined, hash: string) {
  if (!storage || !HASH.test(hash)) return null
  return storage.get(assetKey(hash))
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
 * exportación; `origin` es la dirección pública de esta API (los archivos se bajan de ella).
 */
export function buildUpdate(input: {
  metadata: unknown
  read: (path: string) => Uint8Array
  runtimeVersion: string
  origin: string
  privateKey: string
  expoClient?: Record<string, unknown>
  id?: string
  createdAt?: Date
}): { published: Published; files: UpdateFile[] } {
  if (!RUNTIME.test(input.runtimeVersion))
    throw new Error("La versión nativa no tiene forma válida.")
  const origin = new URL(input.origin)
  if (origin.origin !== input.origin) throw new Error("El origen de la API no es válido.")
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
      url: `${input.origin}/api/courier/updates/assets/${hash}`,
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
    extra: input.expoClient ? { expoClient: input.expoClient } : {},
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

/** Sube primero los archivos y al final el puntero: un celular nunca ve un manifiesto a medias. */
export async function uploadUpdate(storage: Storage, update: ReturnType<typeof buildUpdate>) {
  for (const file of update.files) {
    const key = assetKey(file.hash)
    if (await storage.exists?.(key)) continue
    await storage.put(key, file.bytes, file.contentType)
  }
  await storage.put(
    currentKey(update.published.runtimeVersion),
    new TextEncoder().encode(JSON.stringify(update.published)),
    "application/json",
  )
}
