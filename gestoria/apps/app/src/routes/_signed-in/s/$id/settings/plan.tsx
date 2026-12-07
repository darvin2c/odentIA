import { createFileRoute } from "@tanstack/react-router"
import { inConfig } from "../../../../../in-config"
import { PlanPage } from "../../../../../plan"

export const Route = createFileRoute("/_signed-in/s/$id/settings/plan")({
  component: inConfig(PlanPage),
})
