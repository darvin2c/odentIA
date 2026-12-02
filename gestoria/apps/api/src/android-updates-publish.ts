import { verify, X509Certificate } from "node:crypto"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import {
  buildUpdate,
  isNewerVersion,
  pointerName,
  publishedVersion,
  writeUpdate,
} from "./android-updates.js"

/**
 * Arma y firma una actualización por aire de Reparto (README de la app). Lo corre el flujo de
 * GitHub «APK de prueba de Reparto» con la llave del entorno `android-distribution`, y el ensayo
 * del emulador con una llave temporal. Deja todo en una carpeta; subirlo es del flujo.
 *
 *   tsx src/android-updates-publish.ts <carpeta de expo export> <runtimeVersion> <certificado>
 *     <carpeta de salida> <dirección pública de los archivos>
 *
 * La llave va en `REPARTO_UPDATES_PRIVATE_KEY` (PEM), nunca como argumento.
 */
const [dist, runtimeVersion, certificate, out, filesBase] = process.argv.slice(2)
const privateKey = process.env.REPARTO_UPDATES_PRIVATE_KEY
if (!dist || !runtimeVersion || !certificate || !out || !filesBase || !privateKey)
  throw new Error(
    "Uso: <carpeta> <runtimeVersion> <certificado> <salida> <dirección> con REPARTO_UPDATES_PRIVATE_KEY.",
  )
let expoClient: Record<string, unknown> | undefined
try {
  expoClient = JSON.parse(readFileSync(join(dist, "expoConfig.json"), "utf8"))
} catch {
  expoClient = undefined
}
const { version } = JSON.parse(
  readFileSync(new URL("../../reparto-android/app-version.json", import.meta.url), "utf8"),
) as { version: string }
// Nunca dos publicaciones con el mismo número. El ensayo (http, local) no tiene una anterior.
let previous: string | null = null
if (filesBase.startsWith("https:")) {
  const response = await fetch(`${filesBase}/${pointerName(runtimeVersion)}`, {
    signal: AbortSignal.timeout(15000),
  })
  if (response.ok) previous = publishedVersion(new Uint8Array(await response.arrayBuffer()))
  else if (response.status !== 404)
    throw new Error(`No se pudo leer la publicación anterior (${response.status}).`)
}
if (!isNewerVersion(version, previous))
  throw new Error(
    `Sube la versión en app-version.json: ya se publicó la ${previous} y esta es la ${version}.`,
  )
const update = buildUpdate({
  courierVersion: version,
  metadata: JSON.parse(readFileSync(join(dist, "metadata.json"), "utf8")),
  read: (path) => new Uint8Array(readFileSync(join(dist, path))),
  runtimeVersion,
  filesBase,
  privateKey,
  expoClient,
})
// La firma debe abrir con el certificado que va dentro de la app: una llave equivocada en el
// secreto se detiene aquí, antes de subir nada.
const signature = /sig="([^"]+)"/.exec(update.published.signature)?.[1] ?? ""
const publicKey = new X509Certificate(readFileSync(certificate)).publicKey
if (
  !verify(
    "sha256",
    Buffer.from(update.published.manifest),
    publicKey,
    Buffer.from(signature, "base64"),
  )
)
  throw new Error("La llave de firma no corresponde al certificado de la app.")
writeUpdate(update, out)
console.log(
  `Actualización ${version} (${update.published.id}) lista para la base ${runtimeVersion}.`,
)
