import { createFileRoute } from "@tanstack/react-router"
import { inConfig } from "../../../../../in-config"
import { DeviceNoticesPage } from "../../../../../notices"

export const Route = createFileRoute("/_signed-in/s/$id/settings/notifications")({
  component: inConfig(DeviceNoticesPage),
})
