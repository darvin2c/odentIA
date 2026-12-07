import { createFileRoute } from "@tanstack/react-router"
import { OrderPageSkeleton } from "../../../../../components/skeletons/order"
import { OrderPage } from "../../../../../order/page"

export const Route = createFileRoute("/_signed-in/s/$id/orders/$orderId")({
  component: OrderPage,
  pendingComponent: OrderPageSkeleton,
})
