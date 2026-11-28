// El resumen de la web para asistentes de IA, con la dirección de su dominio (lib/llms.ts).
import type { APIRoute } from "astro"
import { llmsText } from "../lib/llms"

export const GET: APIRoute = ({ site }) => {
  if (!site) throw new Error("La web necesita `site` (astro.config.mjs) para armar /llms.txt")
  return new Response(llmsText(site), {
    headers: {
      "Content-Type": "text/plain; charset=utf-8",
      "Cache-Control": "public, max-age=3600",
    },
  })
}
