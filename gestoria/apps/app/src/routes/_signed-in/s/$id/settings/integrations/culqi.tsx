import { createFileRoute } from "@tanstack/react-router"
import { CulqiPage } from "../../../../../../culqi"
import { inConfig } from "../../../../../../in-config"

export const Route = createFileRoute("/_signed-in/s/$id/settings/integrations/culqi")({
  component: inConfig(CulqiPage),
})
