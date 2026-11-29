import cloudflare from "@astrojs/cloudflare"
import react from "@astrojs/react"
import tailwindcss from "@tailwindcss/vite"
import { defineConfig, envField } from "astro/config"

export default defineConfig({
  output: "server",
  session: false,
  // La clave que comparte con la API (`GESTORIA_STOREFRONT_KEY`): un secreto del Worker.
  env: {
    schema: {
      GESTORIA_STOREFRONT_KEY: envField.string({
        context: "server",
        access: "secret",
        optional: true,
      }),
    },
  },
  adapter: cloudflare({ imageService: "passthrough" }),
  integrations: [react()],
  // Cada tienda entra por su nombre: en local, `<tienda>.localhost`.
  server: { allowedHosts: [".localhost"] },
  vite: { plugins: [tailwindcss()] },
})
