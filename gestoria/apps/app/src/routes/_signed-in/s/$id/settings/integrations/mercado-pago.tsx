import { createFileRoute } from "@tanstack/react-router"
import { inConfig } from "../../../../../../in-config"
import { MercadoPagoPage } from "../../../../../../mercado-pago"

export const Route = createFileRoute("/_signed-in/s/$id/settings/integrations/mercado-pago")({
  component: inConfig(MercadoPagoPage),
})
