import { createFileRoute } from "@tanstack/react-router"
import { inConfig } from "../../../../../../../in-config"
import { OwnAppPage } from "../../../../../../../meta-chats"

export const Route = createFileRoute("/_signed-in/s/$id/settings/integrations/messenger/own-app")({
  component: inConfig(MessengerOwnApp),
})

function MessengerOwnApp() {
  return <OwnAppPage channel="messenger" />
}
