import { createFileRoute } from "@tanstack/react-router"
import { DispatchPage } from "../../../../dispatch"
import { dispatchSearch } from "../../../../lib/dispatch"

// Despachos y Caja (entrega 3): qué sale, cuándo y quién lo lleva, y el efectivo del día.
// Despachos: el día (o su semana) y sus filtros en la dirección («?day=…&courier=…&step=…»).
export const Route = createFileRoute("/_signed-in/s/$id/dispatch")({
  validateSearch: dispatchSearch,
  component: DispatchPage,
})
