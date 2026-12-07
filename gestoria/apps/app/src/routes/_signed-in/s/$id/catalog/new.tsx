import { createFileRoute } from "@tanstack/react-router"
import { NewProductPage } from "../../../../../new-product"

// «Nuevo producto» (tablero 03) y «Cargar muchos» (ADR 0236): antes de la ficha, que toma cualquier nombre.
export const Route = createFileRoute("/_signed-in/s/$id/catalog/new")({
  validateSearch: (s: Record<string, unknown>): { draft?: string } =>
    typeof s.draft === "string" && s.draft ? { draft: s.draft } : {},
  component: NewProductPage,
})
