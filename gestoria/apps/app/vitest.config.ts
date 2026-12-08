import viteReact from "@vitejs/plugin-react"
import { defineConfig } from "vitest/config"

/**
 * Las pruebas no cargan el plugin de TanStack Start de `vite.config.ts` (solo arma la app): con él,
 * React quedaba cargado dos veces en las pruebas de pantallas con jsdom.
 */
export default defineConfig({
  plugins: [viteReact()],
  resolve: { dedupe: ["react", "react-dom", "@shared/text-format", "zod"] },
  // Como las pantallas de las clínicas: con el CI cargado, una prueba de pantalla con varios toques
  // pasaba los 5 s por defecto (inventory.test.tsx tarda 1 s aquí y se cortaba allá).
  test: { testTimeout: 20_000 },
})
