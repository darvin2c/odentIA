import viteReact from "@vitejs/plugin-react"
import { defineConfig } from "vitest/config"

/**
 * Las pruebas no cargan el plugin de TanStack Start de `vite.config.ts` (solo arma la app): con él,
 * React quedaba cargado dos veces en las pruebas de pantallas con jsdom.
 */
export default defineConfig({
  plugins: [viteReact()],
  resolve: { dedupe: ["react", "react-dom", "@shared/text-format", "zod"] },
})
