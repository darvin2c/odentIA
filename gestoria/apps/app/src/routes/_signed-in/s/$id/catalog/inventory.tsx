import { createFileRoute } from "@tanstack/react-router"
import { InventoryPage, inventorySearch } from "../../../../../inventory"

// Catálogo › Inventario (lienzo del kardex): lo que vale lo que hay y todos los movimientos.
export const Route = createFileRoute("/_signed-in/s/$id/catalog/inventory")({
  validateSearch: inventorySearch,
  component: InventoryPage,
})
