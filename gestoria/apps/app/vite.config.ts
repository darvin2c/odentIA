import tailwindcss from "@tailwindcss/vite"
import { redact } from "@tanstack/redact/vite"
import { tanstackStart } from "@tanstack/react-start/plugin/vite"
import viteReact from "@vitejs/plugin-react"
import { defaultClientConditions, defineConfig } from "vite"
import { previewAsFiles } from "./preview-as-files.ts"

/**
 * La app de gestorIA: TanStack Start como las apps de las clínicas (ADR 0258), en modo SPA. Toda
 * la app corre en el navegador: al armarla, Start deja la página de arranque ya escrita
 * (`dist/client/index.html`) y se publica como archivos en Cloudflare Workers (`wrangler.jsonc`,
 * ADR 0203), sin código de la app en ningún servidor. Habla con la cuenta (`VITE_ACCOUNT_URL`) para
 * entrar y con el servidor de gestorIA (`VITE_API_URL`) para lo demás.
 */
export default defineConfig({
  server: {
    port: Number(process.env.PORT) || 5181,
    strictPort: Boolean(process.env.PORT),
  },
  // Los e2e y la QA dejan lo que se publica en otra carpeta (`GESTORIA_APP_CLIENT_DIR`), nunca con
  // `--outDir`: Start escribe la página de arranque con un `vite preview` que lee solo este archivo
  // (con `--outDir` la escribiría con el servidor de otro armado). Lo del servidor queda en
  // `dist/server`, donde encuentra sus dependencias.
  ...(process.env.GESTORIA_APP_CLIENT_DIR
    ? { environments: { client: { build: { outDir: process.env.GESTORIA_APP_CLIENT_DIR } } } }
    : {}),
  plugins: [
    tailwindcss(),
    tanstackStart({
      // Modo SPA: la página de arranque se escribe una vez al armar, en `index.html`, que es la que
      // Cloudflare devuelve en toda dirección que no es un archivo (`single-page-application`).
      spa: { enabled: true, prerender: { outputPath: "/index" } },
    }),
    viteReact(),
    // TanStack Redact: otro runtime de React, más chico, en el navegador (ADR 0258).
    redact({ environments: ["client"] }),
    previewAsFiles(),
  ],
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
