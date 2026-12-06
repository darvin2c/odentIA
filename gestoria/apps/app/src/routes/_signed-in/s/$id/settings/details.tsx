import { createFileRoute } from "@tanstack/react-router"
import { inConfig } from "../../../../../in-config"
import { StoreDataPage } from "../../../../../settings"

export const Route = createFileRoute("/_signed-in/s/$id/settings/details")({
  component: inConfig(StoreDataPage),
})
