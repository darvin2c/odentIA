import { createFileRoute } from "@tanstack/react-router"
import { inConfig } from "../../../../../../../in-config"
import { WhatsAppNoticesPage } from "../../../../../../../whatsapp-settings"

export const Route = createFileRoute("/_signed-in/s/$id/settings/integrations/whatsapp/notices")({
  component: inConfig(WhatsAppNoticesPage),
})
