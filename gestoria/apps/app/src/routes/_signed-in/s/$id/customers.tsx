import { createFileRoute } from "@tanstack/react-router"
import { CustomersLayout } from "../../../../customers"
import { customerSearch } from "../../../../lib/customers"

// Clientes (entrega 4): la lista y la ficha, cada una en su página. La dirección lleva lo que se
// busca y los filtros de la lista («?q=…&segment=riesgo&measure=38&sort=gasto»): vale también en la
// ficha, para volver a la lista como estaba.
export const Route = createFileRoute("/_signed-in/s/$id/customers")({
  validateSearch: customerSearch,
  component: CustomersLayout,
})
