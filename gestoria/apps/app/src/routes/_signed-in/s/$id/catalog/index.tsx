import { createFileRoute } from "@tanstack/react-router"
import { CatalogPage } from "../../../../../catalog"

export const Route = createFileRoute("/_signed-in/s/$id/catalog/")({ component: CatalogPage })
