import { createFileRoute } from "@tanstack/react-router"
import { inConfig } from "../../../../../in-config"
import { ReturnPolicyPage } from "../../../../../return-policy"

export const Route = createFileRoute("/_signed-in/s/$id/settings/returns")({
  component: inConfig(ReturnPolicyPage),
})
