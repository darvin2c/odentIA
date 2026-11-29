import { brandStyle } from "@gestoria/app/storefront/frames"
import type { Showcase } from "@gestoria/app/storefront/lib"
import { ChevronLeft, X } from "lucide-react"
import { useEffect, useRef, useState } from "react"
import { orderPath } from "../../lib/cart"
import { type AddDetail, type CartDetail, EVENTS } from "../../lib/events"
import { Checkout } from "./Checkout"
import { FreeDeliveryBar, Lines, Summary } from "./Lines"
import { Contact, History, Pending } from "./Order"
import { useCart } from "./useCart"
import "./cart.css"

/** El pago en línea empieza en la página del pedido, con el mismo envío de su botón. */
function startPayment(path: string) {
  const form = document.createElement("form")
  form.method = "post"
  form.action = path
  document.body.append(form)
  form.submit()
  form.remove()
}

/**
 * El carrito y el pago de la tienda: atiende lo que pide la página (`lib/events.ts`: agregar y
 * abrir), le cuenta lo que lleva y lo muestra en una hoja. El chat es otra pieza.
 */
export function CartCheckout({ store }: { store: Showcase["store"] }) {
  const link = store.link ?? ""
  const cart = useCart(link)
  const [open, setOpen] = useState(false)
  const [checkout, setCheckout] = useState(false)
  /** El pedido que acaba de quedar anotado sin nada que pagar ahora. */
  const [done, setDone] = useState<{ id: string; onDelivery: boolean } | null>(null)
  const dialog = useRef<HTMLDialogElement>(null)
  const title = useRef<HTMLHeadingElement>(null)
  const { add, clearProblem, refresh } = cart

  useEffect(() => {
    const mine = <T extends CartDetail>(event: Event) => {
      const detail = (event as CustomEvent<T>).detail
      if (detail?.store !== link) return null
      // Quien lo atiende lo dice, para que la página no avise que no hay carrito.
      event.preventDefault()
      setOpen(true)
      return detail
    }
    const added = (event: Event) => {
      const detail = mine<AddDetail>(event)
      if (!detail) return
      setCheckout(false)
      void add({ variantId: detail.variantId, quantity: detail.quantity })
    }
    const shown = (event: Event) => {
      if (!mine(event)) return
      clearProblem()
      void refresh()
    }
    window.addEventListener(EVENTS.add, added)
    window.addEventListener(EVENTS.cart, shown)
    return () => {
      window.removeEventListener(EVENTS.add, added)
      window.removeEventListener(EVENTS.cart, shown)
    }
  }, [link, add, clearProblem, refresh])

  // El diálogo del navegador encierra el foco, cierra con Escape y lo devuelve al botón de antes.
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    if (open && !element.open) element.showModal()
    if (!open && element.open) element.close()
  }, [open])

  const data = cart.view?.cart ?? null
  const options = cart.view?.options ?? null
  const step = data?.order ? "order" : checkout && data?.lines.length ? "checkout" : "cart"
  // biome-ignore lint/correctness/useExhaustiveDependencies: al cambiar de paso, a su título
  useEffect(() => {
    if (open) title.current?.focus()
  }, [step])

  const placed = (paymentMethodId: string) => {
    setCheckout(false)
    const now = cart.latest.current
    const method = now?.options.payments.find((p) => p.id === paymentMethodId)
    const path = orderPath(now?.cart.order?.url ?? null)
    if (method?.collection === "link" && path) return startPayment(path)
    const created = now?.cart.orders[0]
    if (created && !now?.cart.order)
      setDone({ id: created.id, onDelivery: method?.collection === "on_delivery" })
  }

  const last = data?.orders[0]
  const again = last?.state === "cancelled" && Boolean(data?.lines.length)
  const confirmed =
    data && !data.order && !data.lines.length && last && last.id === done?.id ? last : null

  return (
    <dialog
      ref={dialog}
      className="vv sf-cart"
      style={brandStyle(store.color)}
      aria-labelledby="sf-cart-title"
      onClose={() => setOpen(false)}
      onClick={(e) => {
        // Un toque en el fondo oscuro (el diálogo mismo, fuera de su contenido) lo cierra.
        if (e.target === e.currentTarget) setOpen(false)
      }}
    >
      <div className="sf-cart-box">
        <header className="sf-cart-head">
          {step === "checkout" ? (
            <button
              type="button"
              className="icon-btn"
              aria-label="Volver al carrito"
              onClick={() => {
                clearProblem()
                setCheckout(false)
              }}
            >
              <ChevronLeft className="size-5" aria-hidden />
            </button>
          ) : null}
          <h2 id="sf-cart-title" ref={title} tabIndex={-1}>
            {step === "order"
              ? "Tu pedido"
              : step === "checkout"
                ? "Entrega y pago"
                : "Tu carrito"}
          </h2>
          <button
            type="button"
            className="icon-btn"
            aria-label="Cerrar"
            onClick={() => setOpen(false)}
          >
            <X className="size-5" aria-hidden />
          </button>
        </header>
        <div className="sf-cart-body">
          <p className="sr-only" role="status">
            {cart.busy ?? ""}
          </p>
          {!cart.loaded ? (
            cart.problem ? (
              <>
                <p className="hint" role="alert">
                  {cart.problem.message}
                </p>
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    clearProblem()
                    void refresh()
                  }}
                >
                  Volver a intentar
                </button>
                <Contact store={store} />
              </>
            ) : (
              <p className="muted">Cargando tu carrito…</p>
            )
          ) : data?.order && options ? (
            <Pending
              key={data.order.id}
              order={data.order}
              data={data}
              options={options}
              store={store}
              cart={cart}
            />
          ) : data && options && step === "checkout" ? (
            <Checkout link={link} data={data} options={options} cart={cart} onPlaced={placed} />
          ) : data?.lines.length ? (
            <>
              {again ? (
                <div className="hold">
                  <p>
                    <b>El pedido {last!.code} se anuló</b>
                  </p>
                  <p className="muted">Tus productos siguen aquí.</p>
                </div>
              ) : null}
              <Lines data={data} cart={cart} />
              <FreeDeliveryBar data={data} />
              <Summary data={data} />
              {cart.busy ? <p className="muted">{cart.busy}</p> : null}
              {cart.problem ? (
                <p className="hint" role="alert">
                  {cart.problem.message}
                </p>
              ) : null}
              <button
                type="button"
                className="btn"
                aria-disabled={cart.busy !== null}
                onClick={() => {
                  if (cart.busy) return
                  clearProblem()
                  setCheckout(true)
                }}
              >
                {again ? "Volver a pedir" : "Elegir entrega y pago"}
              </button>
              <button type="button" className="sf-text" onClick={() => setOpen(false)}>
                Seguir mirando
              </button>
              <p className="fine">Tu carrito queda guardado en este navegador.</p>
            </>
          ) : (
            <>
              {confirmed ? (
                <div className="hold" role="status">
                  <p>
                    <b>Tu pedido {confirmed.code} quedó anotado</b>
                  </p>
                  {done?.onDelivery ? <p className="muted">Pagas al recibir.</p> : null}
                </div>
              ) : null}
              {cart.busy ? (
                <p className="muted">{cart.busy}</p>
              ) : confirmed ? null : (
                <p className="muted">Tu carrito está vacío.</p>
              )}
              {cart.problem ? (
                <p className="hint" role="alert">
                  {cart.problem.message}
                </p>
              ) : null}
              {data ? <History data={data} /> : null}
              {data?.orders.length ? <Contact store={store} /> : null}
              <button type="button" className="btn" onClick={() => setOpen(false)}>
                Seguir mirando
              </button>
            </>
          )}
        </div>
      </div>
    </dialog>
  )
}
