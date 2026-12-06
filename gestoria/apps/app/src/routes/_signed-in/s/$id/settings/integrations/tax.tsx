import { createFileRoute } from "@tanstack/react-router"
import { inConfig } from "../../../../../../in-config"
import { TaxSettingsPage } from "../../../../../../tax-settings"

export const Route = createFileRoute("/_signed-in/s/$id/settings/integrations/tax")({
  component: inConfig(TaxSettingsPage),
})
