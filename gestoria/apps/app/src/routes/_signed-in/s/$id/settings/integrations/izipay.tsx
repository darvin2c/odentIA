import { createFileRoute } from "@tanstack/react-router"
import { inConfig } from "../../../../../../in-config"
import { IzipayPage } from "../../../../../../izipay"

export const Route = createFileRoute("/_signed-in/s/$id/settings/integrations/izipay")({
  component: inConfig(IzipayPage),
})
