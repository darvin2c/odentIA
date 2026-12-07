import { createFileRoute } from "@tanstack/react-router"
import { orderDrawerSearch } from "../../../order/drawer"
import { StoreLayout } from "../../../stores"

// La tienda y sus secciones: el menú del día (Inicio, Despachos, los pedidos, las clientas, el
// catálogo y su producto, Caja, Reportes, Argos), y al pie Configuración y la Ayuda.
// «?order=…&action=…» abre, en cualquier pantalla de la tienda, el cajón «pedido + lo que toca»
// (`order/drawer.tsx`): Pedidos, la página del pedido, Inicio y Despachos lo usan igual.
export const Route = createFileRoute("/_signed-in/s/$id")({
  validateSearch: orderDrawerSearch,
  component: StoreLayout,
})
