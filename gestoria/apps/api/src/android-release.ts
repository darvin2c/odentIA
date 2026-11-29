import type { Storage } from "./files.js"
import { z } from "zod"

const releaseSchema = z.object({
  latest: z.number().int().positive(),
  minimum: z.number().int().positive(),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
  notes: z.string().max(2000),
}).refine((value) => value.minimum <= value.latest)

/** El dueño publica el manifiesto en el bucket después del APK firmado. */
export async function androidRelease(storage?: Storage | null) {
  const empty = { latest: 1, minimum: 1, notes: "", sha256: null, url: null }
  if (!storage) return empty
  const bytes = await storage.get("releases/android/current.json")
  if (!bytes) return empty
  const release = releaseSchema.parse(JSON.parse(new TextDecoder().decode(bytes)))
  const file = `releases/android/reparto-${release.latest}.apk`
  if (!await storage.exists?.(file)) return empty
  const url = await storage.signedUrl(file, 600)
  return { ...release, url }
}
