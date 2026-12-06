import { createFileRoute } from "@tanstack/react-router"
import { inConfig } from "../../../../../../in-config"
import { NiubizPage } from "../../../../../../niubiz"

export const Route = createFileRoute("/_signed-in/s/$id/settings/integrations/niubiz")({
  component: inConfig(NiubizPage),
})
