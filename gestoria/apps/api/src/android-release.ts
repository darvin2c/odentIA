import { z } from "zod"
import type { Storage } from "./files.js"

const releaseSchema = z
  .object({
    latest: z.number().int().positive(),
    minimum: z.number().int().positive(),
    sha256: z.string().regex(/^[a-f0-9]{64}$/),
    notes: z.string().max(2000),
  })
  .refine((value) => value.minimum <= value.latest)

/** El dueño publica el manifiesto en el bucket después del APK firmado. */
async function readRelease(storage?: Storage | null) {
  const empty = { latest: 1, minimum: 1, notes: "", sha256: null, url: null }
  if (!storage) return empty
  const bytes = await storage.get("releases/android/current.json")
  if (!bytes) return empty
  const release = releaseSchema.parse(JSON.parse(new TextDecoder().decode(bytes)))
  const file = `releases/android/reparto-${release.latest}.apk`
  if (!(await storage.exists?.(file))) return empty
  const url = await storage.signedUrl(file, 600)
  return { ...release, url }
}

const releases = new WeakMap<Storage, { until: number; value: ReturnType<typeof readRelease> }>()
/** Un mismo manifiesto para los celulares. El enlace firmado dura más que esta caché. */
export function androidRelease(storage?: Storage | null) {
  if (!storage) return readRelease()
  const cached = releases.get(storage)
  if (cached && cached.until > Date.now()) return cached.value
  const value = readRelease(storage).catch((error) => {
    releases.delete(storage)
    throw error
  })
  releases.set(storage, { until: Date.now() + 30000, value })
  return value
}
