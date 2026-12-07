import { createFileRoute } from "@tanstack/react-router"
import { MercadoPagoReturnPage } from "../../../mercadopago-callback"
import { plainSearch } from "../../../routing"

// La vuelta de Mercado Pago al conectar la pasarela (Integraciones): su dirección es fija.
export const Route = createFileRoute("/_signed-in/mercadopago/callback")({
  validateSearch: plainSearch,
  component: MercadoPagoReturnPage,
})
