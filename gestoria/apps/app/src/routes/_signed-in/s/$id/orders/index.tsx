import { createFileRoute } from "@tanstack/react-router"
import { OrdersPage, ordersSearch } from "../../../../../orders"

// Pedidos: la lista con su etapa y sus filtros en la dirección («?view=to_collect&day=today»), y
// «?my_turn=yes» abre «Te toca». Cada pedido tiene su página.
export const Route = createFileRoute("/_signed-in/s/$id/orders/")({
  validateSearch: ordersSearch,
  component: OrdersPage,
})
