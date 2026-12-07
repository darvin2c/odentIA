import { createFileRoute } from "@tanstack/react-router"
import { inConfig } from "../../../../../in-config"
import { PaymentMethodsPage } from "../../../../../payment-methods"

export const Route = createFileRoute("/_signed-in/s/$id/settings/payment-methods")({
  component: inConfig(PaymentMethodsPage),
})
