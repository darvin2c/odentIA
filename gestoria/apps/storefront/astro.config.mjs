import cloudflare from "@astrojs/cloudflare"
import react from "@astrojs/react"
import tailwindcss from "@tailwindcss/vite"
import { defineConfig } from "astro/config"

export default defineConfig({
  output: "server",
  session: false,
  adapter: cloudflare({ imageService: "passthrough" }),
  integrations: [react()],
  // Cada tienda entra por su nombre: en local, `<tienda>.localhost`.
  server: { allowedHosts: [".localhost"] },
  vite: { plugins: [tailwindcss()] },
})
