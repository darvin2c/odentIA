import { clinicAppAliases } from "@clinics/clinic-app/vite"
import { defineConfig } from "vitest/config"

/**
 * Las pruebas de la app de vistIA no arman el servidor de Start: solo los alias de las pantallas
 * comunes (como en `@clinics/clinic-app`). Las de pantalla (`.test.tsx`) piden jsdom en su cabecera.
 */
export default defineConfig({
  resolve: { alias: clinicAppAliases() },
  test: { testTimeout: 20_000 },
})
