import tailwindcss from "@tailwindcss/vite"
import viteReact from "@vitejs/plugin-react"
import { defineConfig } from "vite"

/**
 * gestorIA Reparto (ADR 0247): la app del repartidor, una página que corre toda en el navegador,
 * publicada como archivos en su Worker (`wrangler.jsonc`). Entra con la cuenta (`VITE_ACCOUNT_URL`)
 * y habla con el mismo servidor de gestorIA (`VITE_API_URL`), solo con lo del repartidor.
 */
export default defineConfig({
  server: {
    port: Number(process.env.PORT) || 5182,
    strictPort: Boolean(process.env.PORT),
  },
  plugins: [tailwindcss(), viteReact()],
})
