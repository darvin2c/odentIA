import { createFileRoute } from "@tanstack/react-router"
import { inConfig } from "../../../../../../../in-config"
import { WhatsAppPage } from "../../../../../../../whatsapp"

export const Route = createFileRoute("/_signed-in/s/$id/settings/integrations/whatsapp/")({
  component: inConfig(WhatsAppPage),
})
