import { createFileRoute } from "@tanstack/react-router"
import { inConfig } from "../../../../../../../in-config"
import { OwnAppPage } from "../../../../../../../meta-chats"

export const Route = createFileRoute("/_signed-in/s/$id/settings/integrations/whatsapp/own-app")({
  component: inConfig(WhatsappOwnApp),
})

function WhatsappOwnApp() {
  return <OwnAppPage channel="whatsapp" />
}
