import { createFileRoute } from "@tanstack/react-router"
import { inConfig } from "../../../../../../../in-config"
import { WhatsAppProfilePage } from "../../../../../../../whatsapp-settings"

export const Route = createFileRoute("/_signed-in/s/$id/settings/integrations/whatsapp/profile")({
  component: inConfig(WhatsAppProfilePage),
})
