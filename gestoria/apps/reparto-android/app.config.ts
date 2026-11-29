import type { ExpoConfig } from "expo/config"
import { version } from "./package.json"

const preview = process.env.EXPO_PUBLIC_PREVIEW === "1"
const build = preview ? Number(process.env.GITHUB_RUN_NUMBER) : 1
if (preview) {
  const site = process.env.EXPO_PUBLIC_PREVIEW_SITE
  const api = process.env.EXPO_PUBLIC_PREVIEW_API
  if (!!site !== !!api) throw new Error("Configura juntas las dos direcciones de prueba.")
  for (const address of [site, api]) {
    if (!address) continue
    const url = new URL(address)
    if (
      url.protocol !== "https:" ||
      url.origin !== address ||
      url.hostname.endsWith(".") ||
      ["reparto.gestoria24.com", "servidor.gestoria24.com"].includes(url.hostname)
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
    googleServicesFile: process.env.GOOGLE_SERVICES_JSON,
    permissions: ["CAMERA", "REQUEST_INSTALL_PACKAGES"],
  },
  plugins: [
    [
      "expo-location",
      { isAndroidBackgroundLocationEnabled: true, isAndroidForegroundServiceEnabled: true },
    ],
    "expo-notifications",
    "expo-secure-store",
  ],
  updates: { enabled: false },
}
export default config
