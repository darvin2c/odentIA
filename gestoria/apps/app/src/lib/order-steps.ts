/**
 * El paso que ve la tienda en cada pedido (lienzo de Pedidos, tablero 5): lo calcula el servidor
 * (`apps/api/src/order-steps.ts`); aquí solo su nombre, su tono y su orden, en un solo lugar para Pedidos,
 * Despachos, Inicio, la ficha de la clienta y la prueba de Sofi. La pantalla no lo calcula.
 */
export type OrderStep =
  | "por_pagar"
  | "por_confirmar"
  | "pagado"
  | "preparando"
  | "por_salir"
  | "en_camino"
  | "entregado"
  | "anulado"
  | "no_entregado"
  /** Del cambio o la devolución con la política: el viaje que recoge y lo que ya volvió. */
  | "por_recoger"
  | "recogido"
  /** No lo quiso recibir o no pagó en la puerta: vuelve con quien lo llevaba y, en Caja, ya está. */
  | "vuelve"
  | "en_tienda"

/** Un paso del camino (sin las salidas): lo que dibujan los pasos a lo ancho. */
export type PathStep = Exclude<OrderStep, "anulado" | "no_entregado">

/** El camino normal, en orden. Las salidas («No se entregó», «Anulado») van aparte. */
export const PATH: PathStep[] = [
  "por_pagar",
  "por_confirmar",
  "pagado",
  "preparando",
  "por_salir",
  "en_camino",
  "entregado",
]

export const STEP: Record<
  OrderStep,
  {
    label: string
    short: string
    tone: "warning" | "soft" | "success" | "secondary" | "outline" | "destructive"
  }
> = {
  por_pagar: { label: "Por pagar", short: "Por pagar", tone: "secondary" },
  por_confirmar: { label: "Pago por confirmar", short: "Por confirmar", tone: "warning" },
  pagado: { label: "Pagado", short: "Pagado", tone: "success" },
  preparando: { label: "Preparando", short: "Preparando", tone: "soft" },
  por_salir: { label: "Por salir", short: "Por salir", tone: "soft" },
  en_camino: { label: "En camino", short: "En camino", tone: "soft" },
  entregado: { label: "Entregado", short: "Entregado", tone: "success" },
  anulado: { label: "Anulado", short: "Anulado", tone: "outline" },
  no_entregado: { label: "No se entregó", short: "No se entregó", tone: "warning" },
  por_recoger: { label: "Por recoger", short: "Por recoger", tone: "soft" },
  recogido: { label: "Recogido", short: "Recogido", tone: "success" },
  vuelve: { label: "Vuelve a la tienda", short: "Vuelve", tone: "destructive" },
  en_tienda: { label: "De vuelta en la tienda", short: "En la tienda", tone: "secondary" },
}
