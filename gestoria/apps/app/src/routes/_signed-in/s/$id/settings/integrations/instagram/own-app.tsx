import { createFileRoute } from "@tanstack/react-router"
import { inConfig } from "../../../../../../../in-config"
import { OwnAppPage } from "../../../../../../../meta-chats"

export const Route = createFileRoute("/_signed-in/s/$id/settings/integrations/instagram/own-app")({
  component: inConfig(InstagramOwnApp),
})

function InstagramOwnApp() {
  return <OwnAppPage channel="instagram" />
}
