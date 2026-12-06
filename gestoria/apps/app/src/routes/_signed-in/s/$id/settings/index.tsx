import { createFileRoute } from "@tanstack/react-router"
import { inConfig } from "../../../../../in-config"
import { ConfigHomePage } from "../../../../../settings"

// Configuración (tablero 10): cada apartado con su dirección, en el orden de su menú. Abre con
// «Lo que falta» (lienzo «gestorIA · Configuración, de nuevo», tablero 3).
export const Route = createFileRoute("/_signed-in/s/$id/settings/")({
  component: inConfig(ConfigHomePage),
})
