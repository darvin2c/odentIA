import { createFileRoute } from "@tanstack/react-router"
import { SofiPage, sofiSearch } from "../../../../sofi"

export const Route = createFileRoute("/_signed-in/s/$id/sofi")({
  // «?part=learned» abre «Lo que aprendió» (desde Reportes).
  validateSearch: sofiSearch,
  component: SofiPage,
})
