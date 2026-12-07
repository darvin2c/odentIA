import { createFileRoute } from "@tanstack/react-router"
import { CustomerPage } from "../../../../../customers"

export const Route = createFileRoute("/_signed-in/s/$id/customers/$customerId")({
  component: CustomerPage,
})
