import type { ExpoConfig } from "expo/config"
import { version } from "./package.json"

const preview = process.env.EXPO_PUBLIC_PREVIEW === "1"
const build = Number(
  process.env.ANDROID_VERSION_CODE ?? (preview ? process.env.GITHUB_RUN_NUMBER : undefined) ?? 1,
)
if (!Number.isSafeInteger(build) || build < 1 || build > 2100000000)
  throw new Error("Elige un número de versión de Android entre 1 y 2100000000.")
const play = process.env.EXPO_PUBLIC_DISTRIBUTION === "play"
// La misma API que usa la app (`update.ts`): de ahí baja también las actualizaciones por aire.
// Todavía `servidor.`: pasa a `api.` cuando el túnel apunte `api.` a gestoria-api; ver ADR 0257.
const api = (preview && process.env.EXPO_PUBLIC_PREVIEW_API) || "https://servidor.gestoria24.com"
// Solo el ensayo de CI firma con una llave temporal del corredor; lo demás, con la del dueño.
const certificate =
  preview && process.env.UPDATES_TEST_CERTIFICATE
    ? process.env.UPDATES_TEST_CERTIFICATE
    : "./updates-certificate.pem"
if (preview) {
  const account = process.env.EXPO_PUBLIC_PREVIEW_ACCOUNT
  const api = process.env.EXPO_PUBLIC_PREVIEW_API
  if (!account || !api) throw new Error("Configura la cuenta y el servidor de ensayo.")
  for (const address of [account, api]) {
    if (!address) continue
    const url = new URL(address)
    if (
      (url.protocol !== "https:" &&
        !(url.protocol === "http:" && url.hostname === "127.0.0.1" && process.env.CI === "1")) ||
      url.origin !== address ||
      url.hostname.endsWith(".") ||
      url.username !== "" ||
      url.password !== "" ||
      ["account.gestoria24.com", "api.gestoria24.com", "servidor.gestoria24.com"].includes(url.hostname)
    )
      throw new Error("Usa solo orígenes HTTPS del entorno de prueba.")
  }
}

/**
 * El correo de la cuenta abre la app (ADR 0252): `https://gestoria24.com/courier/email` es un App
 * Link verificado con `/.well-known/assetlinks.json`. La de prueba no reclama el dominio de
 * producción: solo el sitio de ensayo, si se configuró.
 */
const site = preview ? process.env.EXPO_PUBLIC_PREVIEW_SITE : "https://gestoria24.com"
const mailHost = site ? new URL(site).host : null
if (preview && mailHost && /(^|\.)gestoria24\.com$/.test(mailHost))
  throw new Error("La versión de prueba no puede abrir los correos de producción.")

const config: ExpoConfig = {
  name: preview ? "Reparto de prueba" : "gestorIA Reparto",
  slug: "gestoria-reparto",
  version: preview ? `${version}-test.${build}.${process.env.GITHUB_SHA?.slice(0, 8)}` : version,
  icon: "./icon.png",
  platforms: ["android"],
  // De noche, oscuro: sigue al celular (tablero 12).
  userInterfaceStyle: "automatic",
  android: {
    package: preview ? "com.gestoria24.reparto.preview" : "com.gestoria24.reparto",
    versionCode: build,
    allowBackup: false,
    adaptiveIcon: { foregroundImage: "./icon-foreground.png", backgroundColor: "#111113" },
    intentFilters: mailHost
      ? [
          {
            action: "VIEW",
            autoVerify: true,
            data: [{ scheme: "https", host: mailHost, pathPrefix: "/courier/email" }],
            category: ["BROWSABLE", "DEFAULT"],
          },
        ]
      : [],
    googleServicesFile: process.env.GOOGLE_SERVICES_JSON,
    permissions: play ? ["CAMERA"] : ["CAMERA", "REQUEST_INSTALL_PACKAGES"],
    blockedPermissions: play ? ["android.permission.REQUEST_INSTALL_PACKAGES"] : [],
  },
  plugins: [
    [
      "expo-location",
      { isAndroidBackgroundLocationEnabled: true, isAndroidForegroundServiceEnabled: true },
    ],
    "expo-notifications",
    "expo-image-picker",
    "expo-secure-store",
  ],
  // La base nativa se identifica por su huella: un cambio de módulos, permisos o plugins da otra,
  // y la API solo le manda JavaScript publicado para esa misma huella.
  runtimeVersion: { policy: "fingerprint" },
  // Actualizaciones por aire (README): se bajan solas al abrir y se aplican al volver a abrir la
  // app, nunca a media entrega (`fallbackToCacheTimeout: 0` abre siempre lo que ya tiene). Lo no
  // firmado con el certificado de la app se rechaza. Google Play queda fuera hasta estudiarlo.
  updates: {
    enabled: !play,
    url: `${api}/api/courier/updates`,
    checkAutomatically: "ON_LOAD",
    fallbackToCacheTimeout: 0,
    codeSigningCertificate: certificate,
    codeSigningMetadata: { keyid: "main", alg: "rsa-v1_5-sha256" },
  },
}
export default config
