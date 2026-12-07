import { createFileRoute } from "@tanstack/react-router"
import { BulkLoadPage } from "../../../../../bulk-load"

export const Route = createFileRoute("/_signed-in/s/$id/catalog/import")({
  component: BulkLoadPage,
})
