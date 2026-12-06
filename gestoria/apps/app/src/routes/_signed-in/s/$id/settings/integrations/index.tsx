import { createFileRoute } from "@tanstack/react-router"
import { inConfig } from "../../../../../../in-config"
import { IntegrationsPage } from "../../../../../../integrations"

export const Route = createFileRoute("/_signed-in/s/$id/settings/integrations/")({
  // `?connect=gateway` abre «Agregar conexión» en «Para cobrar en línea» (lo usa Cobros).
  validateSearch: (s: Record<string, unknown>): { connect?: "gateway" } =>
    s.connect === "gateway" ? { connect: "gateway" } : {},
  component: inConfig(IntegrationsPage),
})
