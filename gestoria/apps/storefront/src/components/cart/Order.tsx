import { money } from "@gestoria/app/money"
import { clock, type Showcase } from "@gestoria/app/storefront/lib"
import { Clock, MessageCircle } from "lucide-react"
import { useEffect, useState } from "react"
import {
  type Cart,
  type CartOptions,
  type OrderState,
  orderPath,
  type PendingOrder,
} from "../../lib/cart"
import type { CartStore } from "./useCart"

const STATE: Record<OrderState, string> = {
  to_pay: "Por pagar",
  to_confirm: "Pago en revisión",
  to_ship: "Anotado, por salir",
  on_the_way: "En camino",
  delivered: "Entregado",
  cancelled: "Anulado",
}

export function Contact({ store }: { store: Showcase["store"] }) {
  const whatsapp = store.contact.find((c) => c.id === "whatsapp")
  const link = whatsapp ?? store.contact[0]
  if (!link) return null
  return (
    <a className="btn line" href={link.href} target="_blank" rel="noopener noreferrer">
      <MessageCircle className="size-5" aria-hidden />
      {whatsapp ? `Escríbele a ${store.name}` : `Contactar a ${store.name}`}
    </a>
  )
}

/** Lo que falta para que venza lo separado: el único reloj, y al llegar a cero se vuelve a mirar. */
function Hold({
  until,
  canAbandon,
  onExpired,
}: {
  until: number
  canAbandon: boolean
  onExpired: () => void
}) {
  const [now, setNow] = useState(() => Date.now())
  const expired = now >= until
  useEffect(() => {
    if (expired) return
    const id = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(id)
  }, [expired])
  // biome-ignore lint/correctness/useExhaustiveDependencies: se mira una vez al vencer
  useEffect(() => {
    if (expired) onExpired()
  }, [expired])
  return (
    <div className="hold">
      <p>
        <Clock className="mr-1.5 inline size-4 align-[-3px]" aria-hidden />
        {expired ? (
          <b>El separado venció</b>
        ) : (
          <>
            <b>Separado para ti</b> · vence en <span className="cd">{clock(until - now)}</span>
          </>
        )}
      </p>
      <p className="muted">
        {!expired
          ? "Si no se paga a tiempo, se libera."
          : canAbandon
            ? "Deja este pedido para volver a pedir, o escríbele a la tienda."
            : "Escríbele a la tienda."}
      </p>
    </div>
  )
}

export function Pending({
  order,
  data,
  options,
  store,
  cart,
}: {
  order: PendingOrder
  data: Cart
  options: CartOptions
  store: Showcase["store"]
  cart: CartStore
}) {
  const [leaving, setLeaving] = useState(false)
  const until = order.heldUntil ? Date.parse(order.heldUntil) : null
  const [expired, setExpired] = useState(() => until !== null && until <= Date.now())
  const path = orderPath(order.url)
  const online = order.paysOnline && options.payments.some((p) => p.collection === "link")
  const due = order.advanceCents || order.totalCents
  const m = (cents: number) => money(cents, data.currency)
  const busy = cart.busy !== null
  return (
    <>
      <p className="muted">
        Pedido {order.code} · {STATE[order.state]}
      </p>
      {until !== null ? (
        <Hold
          key={order.id}
          until={until}
          canAbandon={order.canAbandon}
          onExpired={() => {
            setExpired(true)
            void cart.refresh()
          }}
        />
      ) : null}
      <ul className="sf-lines">
        {order.lines.map((line) => (
          <li key={`${line.productName}-${line.variantName}-${line.unitCents}`} className="row">
            <span>
              {line.productName}
              <span className="fine">
                {" "}
                {[line.variantName, `× ${line.quantity}`].filter(Boolean).join(" ")}
              </span>
            </span>
            <b>{m(line.unitCents * line.quantity)}</b>
          </li>
        ))}
      </ul>
      <div className="sum">
        <div>
          <span>Envío</span>
          <span>{order.deliveryCents ? m(order.deliveryCents) : "Gratis"}</span>
        </div>
        <div className="t">
          <span>Total</span>
          <b>{m(order.totalCents)}</b>
        </div>
        {order.advanceCents ? (
          <div>
            <span>Adelanto que pagas ahora</span>
            <span>{m(order.advanceCents)}</span>
          </div>
        ) : null}
      </div>
      {cart.problem ? (
        <p className="hint" role="alert">
          {cart.problem.message}
        </p>
      ) : null}
      {path && online && !expired ? (
        // El pago empieza solo con este toque: la página del pedido lo pide al servidor.
        <form method="post" action={path} className="sf-pay">
          <button type="submit" className="btn">
            Pagar ahora · {m(due)}
          </button>
        </form>
      ) : null}
      {path ? (
        <a className="sf-text" href={path}>
          Ver mi pedido
        </a>
      ) : null}
      {!path || !online ? (
        <>
          <p className="muted">
            {order.url
              ? "Coordina el pago con la tienda."
              : "Para pagarlo o cambiarlo, escríbele a la tienda."}
          </p>
          <Contact store={store} />
        </>
      ) : null}
      {!order.canAbandon ? (
        <>
          <p className="fine">Este pedido no se puede dejar desde aquí: escríbele a la tienda.</p>
          {path && online ? <Contact store={store} /> : null}
        </>
      ) : leaving ? (
        <div className="hold" role="group" aria-label="Dejar el pedido">
          <p>
            El pedido {order.code} se anula y lo separado se libera. Tus productos quedan guardados
            en el carrito.
          </p>
          <div className="acts">
            <button
              type="button"
              className="btn sm"
              aria-disabled={busy}
              onClick={() => {
                if (!busy) void cart.abandon(order.id)
              }}
            >
              {cart.busy ?? "Sí, dejarlo"}
            </button>
            <button type="button" className="btn line sm" onClick={() => setLeaving(false)}>
              Seguir con el pedido
            </button>
          </div>
        </div>
      ) : (
        <button type="button" className="sf-text" onClick={() => setLeaving(true)}>
          Dejar este pedido y volver a mi carrito
        </button>
      )}
    </>
  )
}

/** Sus pedidos anteriores, con cómo van. */
export function History({ data }: { data: Cart }) {
  if (!data.orders.length) return null
  return (
    <section aria-label="Tus pedidos">
      <h3>Tus pedidos</h3>
      <ul className="sf-lines">
        {data.orders.slice(0, 5).map((o) => (
          <li key={o.id} className="row">
            <span>
              {o.code}
              <span className="fine"> · {STATE[o.state]}</span>
            </span>
            <b>{money(o.totalCents, data.currency)}</b>
          </li>
        ))}
      </ul>
    </section>
  )
}
