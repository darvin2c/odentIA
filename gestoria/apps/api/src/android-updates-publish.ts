import { verify, X509Certificate } from "node:crypto"
import { readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { z } from "zod"
import { buildUpdate, uploadUpdate } from "./android-updates.js"
import { bucketsFromEnv } from "./files.js"

/**
 * Publica una actualización por aire de Reparto (README de la app). Lo corre el flujo de GitHub
 * «APK de prueba de Reparto» con la llave del entorno `android-distribution`, y el ensayo del
 * emulador contra su bucket de prueba.
 *
 *   tsx src/android-updates-publish.ts latest-apk <salida.apk>
 *   tsx src/android-updates-publish.ts publish <carpeta de expo export> <runtimeVersion> <certificado>
 *
 * Variables: `GESTORIA_S3_*` (el bucket de la tienda), `REPARTO_UPDATES_PRIVATE_KEY` (PEM) y
 * `REPARTO_UPDATES_ORIGIN` (la API pública; por defecto la de producción).
 */
const [command, ...args] = process.argv.slice(2)
const buckets = bucketsFromEnv(process.env)
if (!buckets) throw new Error("Faltan las variables GESTORIA_S3_* del bucket.")
const storage = buckets.store

if (command === "latest-apk") {
  // El APK que hoy se ofrece en gestoria24.com/android: su base es la que recibe el JavaScript.
  const bytes = await storage.get("releases/android/current.json")
  if (!bytes) throw new Error("Todavía no hay un APK publicado.")
  const { latest } = z
    .object({ latest: z.number().int().positive() })
    .parse(JSON.parse(new TextDecoder().decode(bytes)))
  const apk = await storage.get(`releases/android/reparto-${latest}.apk`)
  if (!apk) throw new Error(`Falta releases/android/reparto-${latest}.apk en el bucket.`)
  writeFileSync(args[0]!, apk)
  console.log(`APK publicado: versión ${latest}.`)
} else if (command === "publish") {
  const [dist, runtimeVersion, certificate] = args
  const privateKey = process.env.REPARTO_UPDATES_PRIVATE_KEY
  if (!dist || !runtimeVersion || !certificate || !privateKey)
    throw new Error(
      "Uso: publish <carpeta> <runtimeVersion> <certificado> con REPARTO_UPDATES_PRIVATE_KEY.",
    )
  const read = (path: string) => new Uint8Array(readFileSync(join(dist, path)))
  let expoClient: Record<string, unknown> | undefined
  try {
    expoClient = JSON.parse(readFileSync(join(dist, "expoConfig.json"), "utf8"))
  } catch {
    expoClient = undefined
  }
  const update = buildUpdate({
    metadata: JSON.parse(readFileSync(join(dist, "metadata.json"), "utf8")),
    read,
    runtimeVersion,
    origin: process.env.REPARTO_UPDATES_ORIGIN || "https://servidor.gestoria24.com",
    privateKey,
    expoClient,
  })
  // Antes de subir: la firma debe abrir con el certificado que va dentro de la app. Una llave
  // equivocada en el secreto se detiene aquí y no deja nada a medias en el bucket.
  const signature = /sig="([^"]+)"/.exec(update.published.signature)![1]!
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
  await uploadUpdate(storage, update)
  console.log(`Actualización ${update.published.id} publicada para la base ${runtimeVersion}.`)
} else {
  throw new Error("Usa latest-apk o publish.")
}
