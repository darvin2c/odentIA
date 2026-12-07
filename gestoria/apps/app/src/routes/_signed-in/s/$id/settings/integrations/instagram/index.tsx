import { createFileRoute } from "@tanstack/react-router"
import { inConfig } from "../../../../../../../in-config"
import { SocialChannelPage } from "../../../../../../../meta-chats"
import { loginReturnSearch } from "../../../../../../../routing"

export const Route = createFileRoute("/_signed-in/s/$id/settings/integrations/instagram/")({
  // La vuelta de Instagram trae `?finish=<inicio de sesión>` o `?error=<código>`.
  validateSearch: loginReturnSearch,
  component: inConfig(InstagramChannel),
})

function InstagramChannel() {
  return <SocialChannelPage channel="instagram" />
}
