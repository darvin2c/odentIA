import { clinicAppAliases } from "@clinics/clinic-app/vite"
import { defineConfig } from "vitest/config"

// Sin los plugins del build (`vite.config.ts`): con ellos, montar una pantalla carga React dos veces.
export default defineConfig({
  resolve: { alias: clinicAppAliases() },
  test: { testTimeout: 20_000 },
})
