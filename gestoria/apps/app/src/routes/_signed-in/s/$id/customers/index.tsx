import { createFileRoute } from "@tanstack/react-router"
import { CustomersIndex } from "../../../../../customers"

export const Route = createFileRoute("/_signed-in/s/$id/customers/")({ component: CustomersIndex })
