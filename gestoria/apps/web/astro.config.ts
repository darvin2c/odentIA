// La web pública de gestorIA (lienzo B8): páginas armadas una vez al publicar, HTML entero para los
// buscadores y sin código de servidor. Se publica como solo archivos en el Worker `gestoria-sitio`.
import sitemap from "@astrojs/sitemap"
import { defineConfig } from "astro/config"
import { hasPending, PRIVACY, TERMS } from "./src/lib/legal"
import { SITE_URL } from "./src/lib/site"

// Términos y Privacidad quedan fuera del mapa mientras su texto conserve marcas (llevan noindex).
// El seguimiento de una entrega tampoco va: es de cada clienta; ni la página de los correos de
// Reparto, que es de quien abre su enlace (las dos con noindex).
const offMap = new Set(
  [
    ...[TERMS, PRIVACY].filter(hasPending).map((doc) => doc.path),
    "/delivery",
    "/courier/email",
  ].map((path) => new URL(path, SITE_URL).toString()),
)

export default defineConfig({
  site: SITE_URL,
  output: "static",
  trailingSlash: "never",
  // /terminos → terminos.html: el Worker de archivos lo sirve en /terminos, sin barra al final.
  build: { format: "file" },
  // El WhatsApp de ventas llega al armado como `VITE_SALES_WHATSAPP`.
  // three.js (Sofi) va en su propio archivo, que se carga después de la página: pesa ~540 kB.
  vite: { envPrefix: ["PUBLIC_", "VITE_"], build: { chunkSizeWarningLimit: 700 } },
  integrations: [sitemap({ filter: (page) => !offMap.has(page.replace(/\/$/, "")) })],
})
