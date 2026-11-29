import type { ExpoConfig } from "expo/config"
import { version } from "./package.json"

const preview = process.env.EXPO_PUBLIC_PREVIEW === "1"
const build = Number(
  process.env.ANDROID_VERSION_CODE ?? (preview ? process.env.GITHUB_RUN_NUMBER : undefined) ?? 1,
)
if (!Number.isSafeInteger(build) || build < 1 || build > 2100000000)
  throw new Error("Elige un número de versión de Android entre 1 y 2100000000.")
const play = process.env.EXPO_PUBLIC_DISTRIBUTION === "play"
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
      ["api.gestoria24.com", "servidor.gestoria24.com"].includes(url.hostname)
    )
      throw new Error("Usa solo orígenes HTTPS del entorno de prueba.")
  }
}

const config: ExpoConfig = {
  name: preview ? "Reparto de prueba" : "gestorIA Reparto",
  slug: "gestoria-reparto",
  version: preview ? `${version}-test.${build}.${process.env.GITHUB_SHA?.slice(0, 8)}` : version,
  icon: "./icon.png",
  platforms: ["android"],
  android: {
    package: preview ? "com.gestoria24.reparto.preview" : "com.gestoria24.reparto",
    versionCode: build,
    allowBackup: false,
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
  updates: { enabled: false },
}
export default config
