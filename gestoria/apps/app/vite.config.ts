import tailwindcss from "@tailwindcss/vite"
import viteReact from "@vitejs/plugin-react"
import { defaultClientConditions, defineConfig } from "vite"

/**
 * La app de gestorIA: una página que corre toda en el navegador (sin servidor propio), publicada
 * como archivos en Cloudflare Workers (`wrangler.jsonc`, ADR 0203). Habla con la cuenta
 * (`VITE_ACCOUNT_URL`) para entrar y con el servidor de gestorIA (`VITE_API_URL`) para lo demás.
 */
export default defineConfig({
  server: {
    port: Number(process.env.PORT) || 5181,
    strictPort: Boolean(process.env.PORT),
  },
  plugins: [tailwindcss(), viteReact()],
  resolve: {
    // «Quitar el fondo» (`src/lib/background-removal.ts`): ONNX Runtime sin su motor dentro, que pesa más
    // que el tope por archivo del hosting; el motor se baja de su versión fija al pedirlo.
    conditions: ["onnxruntime-web-use-extern-wasm", ...defaultClientConditions],
    // La app usa archivos de la API (`../api/src/description.ts`): lo que ellos importan se resuelve
    // desde la app, porque al armarla solo se instalan las dependencias de la app.
    dedupe: ["@odentia/text-format", "zod"],
  },
  // El worker de «Quitar el fondo» carga ONNX Runtime recién al usarlo: va como módulo.
  worker: { format: "es" },
})
