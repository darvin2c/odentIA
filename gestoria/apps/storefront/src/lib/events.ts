/**
 * Lo que la portada y la página del producto piden al carrito y al chat, que viven aparte. Son
 * `CustomEvent` en `window`:
 *
 * - Quien atiende un pedido (`add`, `chat`, `cart`) llama `event.preventDefault()`: así la página
 *   sabe que alguien se encargó. Sin nadie, lo dice y ofrece el contacto de la tienda: nunca da
 *   por agregado lo que nadie recibió.
 * - El carrito cuenta lo que lleva con `cartState`. La página avisa `ready` al montarse: quien ya
 *   estaba escuchando vuelve a mandar su estado.
 */
export const EVENTS = {
  add: "gestoria:storefront:add",
  chat: "gestoria:storefront:chat",
  cart: "gestoria:storefront:cart",
  cartState: "gestoria:storefront:cart-state",
  ready: "gestoria:storefront:ready",
} as const

export interface AddDetail {
  store: string
  productId: string
  productSlug: string
  productName: string
  variantId: string
  color: string | null
  size: string | null
  quantity: number
  /** El precio que se vio: informa, no manda. Quien arma el pedido cotiza en el servidor. */
  unitCents: number
  currency: string
}

export interface ChatDetail {
  store: string
  /** El producto desde el que escribe; null desde la portada. */
  productId: string | null
  variantId: string | null
  color: string | null
  size: string | null
}

export interface CartDetail {
  store: string
}

export interface CartState {
  store: string
  count: number
  totalCents: number | null
}

export interface Details {
  add: AddDetail
  chat: ChatDetail
  cart: CartDetail
}

/** Pide algo al carrito o al chat. `true` si alguien se encargó. */
export function request<K extends keyof Details>(
  name: K,
  detail: Details[K],
  target: EventTarget = window,
): boolean {
  return !target.dispatchEvent(new CustomEvent(EVENTS[name], { detail, cancelable: true }))
}

/** El estado del carrito de esta tienda; null si lo que llega no se entiende. */
export function cartStateOf(detail: unknown, store: string): CartState | null {
  if (typeof detail !== "object" || detail === null) return null
  const state = detail as Partial<CartState>
  const whole = (n: unknown): n is number => Number.isInteger(n) && (n as number) >= 0
  if (state.store !== store || !whole(state.count)) return null
  return {
    store,
    count: state.count,
    totalCents: whole(state.totalCents) ? state.totalCents : null,
  }
}
