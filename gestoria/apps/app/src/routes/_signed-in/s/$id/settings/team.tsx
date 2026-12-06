import { createFileRoute } from "@tanstack/react-router"
import { inConfig } from "../../../../../in-config"
import { TeamPage } from "../../../../../team"

export const Route = createFileRoute("/_signed-in/s/$id/settings/team")({
  component: inConfig(TeamPage),
})
