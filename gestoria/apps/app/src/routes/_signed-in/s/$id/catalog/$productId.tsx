import { createFileRoute } from "@tanstack/react-router"
import { ProductPage } from "../../../../../product/product"

export const Route = createFileRoute("/_signed-in/s/$id/catalog/$productId")({
  component: ProductPage,
})
