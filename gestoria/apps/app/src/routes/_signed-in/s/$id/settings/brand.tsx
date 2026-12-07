import { createFileRoute } from "@tanstack/react-router"
import { BrandPage } from "../../../../../brand"
import { inConfig } from "../../../../../in-config"

export const Route = createFileRoute("/_signed-in/s/$id/settings/brand")({
  component: inConfig(BrandPage),
})
