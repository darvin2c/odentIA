import { createFileRoute } from "@tanstack/react-router"
import { DeliveriesPage } from "../../../../../delivery-settings/page"
import { inConfig } from "../../../../../in-config"

export const Route = createFileRoute("/_signed-in/s/$id/settings/delivery")({
  component: inConfig(DeliveriesPage),
})
