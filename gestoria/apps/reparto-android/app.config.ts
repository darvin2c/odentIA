import type { ExpoConfig } from "expo/config"

const config: ExpoConfig = {
  name: "gestorIA Reparto",
  slug: "gestoria-reparto",
  version: "1.0.0",
  icon: "./icon.png",
  platforms: ["android"],
  android: {
    package: "com.gestoria24.reparto",
    versionCode: 1,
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
