import { toast } from "@shared/ui"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { createContext, useEffect } from "react"
import { type OrderChat, orderDraftOf } from "./customer-sections"
import { api } from "./lib/api"
import { CUSTOMER_KEY, type CustomerDetail } from "./lib/customers"
import type { WhatsAppBit } from "./lib/sofi"
import { useOrderDrawer } from "./order/drawer"
import { NewOrderSheet } from "./orders"
import { useStoreContext } from "./stores"

type CartLines = Extract<WhatsAppBit, { kind: "cart" }>["lines"]

/** El carrito de WhatsApp que se quiere anotar: su mensaje, su chat y lo que pidió. */
export interface CartToAnnotate {
  messageId: string
  chat: OrderChat
  lines: CartLines
}

/**
 * «Anotar este carrito» bajo un carrito de WhatsApp (lienzo de la Bandeja, tablero «Enlace»). Lo da
 * la Bandeja solo si el chat tiene su ficha; sin proveedor, el botón no sale.
 */
export const AnnotateCartContext = createContext<((cart: CartToAnnotate) => void) | null>(null)

/** Lo que pidió en una línea, como se ve en el formulario («Zapatilla urbana blanca 38 × 2»). */
function lineText(line: CartLines[number]) {
  const name = line.name ?? `código «${line.code}», que no está en tu catálogo`
  return `${name}${line.quantity > 1 ? ` × ${line.quantity}` : ""}`
}

/**
 * «Anotarle un pedido» (el mismo formulario de la ficha) con lo del carrito ya puesto: nace con el
 * canal del chat, ligado a él y al mensaje del carrito. Lo que no está en el catálogo o ya no se
 * puede vender queda por elegir, con lo que pidió a la vista: nunca se quita en silencio.
 */
export function CartOrderSheet({
  customerId,
  cart,
  onClose,
}: {
  customerId: string
  cart: CartToAnnotate
  onClose: () => void
}) {
  const { store } = useStoreContext()
  const queryClient = useQueryClient()
  const drawer = useOrderDrawer()
  const customer = useQuery({
    queryKey: CUSTOMER_KEY(store.id, customerId),
    queryFn: async () =>
      (await api<{ customer: CustomerDetail }>(`/api/stores/${store.id}/customers/${customerId}`))
        .customer,
  })
  const failed = customer.isError
  useEffect(() => {
    if (!failed) return
    toast.error("No se pudo traer su ficha. Vuelve a intentarlo.")
    onClose()
  }, [failed, onClose])
  if (!customer.data) return null
  return (
    <NewOrderSheet
      dock={false}
      draft={{
        ...orderDraftOf(customer.data, { chat: cart.chat, fresh: true }),
        lines: cart.lines.map((line) => ({
          variantId: line.variantId ?? "",
          quantity: line.quantity,
          text: lineText(line),
        })),
        cartMessageId: cart.messageId,
      }}
      onClose={onClose}
      onCreated={(orderId) => {
        // El chat pasa a decir «anotado de este carrito».
        void queryClient.invalidateQueries({ queryKey: ["inbox-thread", store.id] })
        onClose()
        drawer.open(orderId)
      }}
    />
  )
}
