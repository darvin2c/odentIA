import { sha256 } from "@noble/hashes/sha256"
import { bytesToHex } from "@noble/hashes/utils"
import { File, Paths } from "expo-file-system"
import { getContentUriAsync } from "expo-file-system/legacy"
import { startActivityAsync } from "expo-intent-launcher"

const preview = process.env.EXPO_PUBLIC_PREVIEW === "1"
export const ACCOUNT = (preview && process.env.EXPO_PUBLIC_PREVIEW_ACCOUNT) || "https://account.gestoria24.com"
// Todavía `servidor.`: pasa a `api.` cuando el túnel apunte `api.` a gestoria-api; ver ADR 0257.
export const API = (preview && process.env.EXPO_PUBLIC_PREVIEW_API) || "https://servidor.gestoria24.com"
/**
 * El sitio cuyos enlaces de correo abre la app (`/courier/email`, ADR 0252). La versión de prueba
 * no reclama el de producción: solo el de ensayo, si se configuró.
 */
export const SITE = preview
  ? process.env.EXPO_PUBLIC_PREVIEW_SITE || null
  : "https://gestoria24.com"

export interface Release {
  latest: number
  minimum: number
  url: string | null
  sha256: string | null
  notes: string
}

/** El instalador solo recibe el archivo completo cuya huella publicó la API. */
export async function installUpdate(release: Release) {
  if (process.env.EXPO_PUBLIC_DISTRIBUTION === "play")
    throw new Error("Actualiza Reparto desde Google Play.")
  if (!release.url || !release.sha256 || !/^[a-f0-9]{64}$/.test(release.sha256))
    throw new Error("La actualización aún no está disponible.")
  const target = new File(Paths.cache, `reparto-${release.latest}.apk`)
  if (target.exists) target.delete()
  await File.downloadFileAsync(release.url, target)
  const hash = sha256.create()
  const reader = target.open()
  try {
    let remaining = target.size
    while (remaining > 0) {
      const bytes = reader.readBytes(Math.min(remaining, 256 * 1024))
      if (!bytes.length) throw new Error("La descarga quedó incompleta.")
      hash.update(bytes)
      remaining -= bytes.length
    }
  } finally {
    reader.close()
  }
  if (bytesToHex(hash.digest()) !== release.sha256) {
    target.delete()
    throw new Error("La descarga no coincide con la versión publicada.")
  }
  await startActivityAsync("android.intent.action.VIEW", {
    data: await getContentUriAsync(target.uri),
    flags: 1,
    type: "application/vnd.android.package-archive",
  })
}
