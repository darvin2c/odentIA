import { useCallback, useEffect, useRef, useState } from "react"
import {
  addLine,
  type CartDelivery,
  type CartLineInput,
  type CartView,
  countOf,
  linesOf,
  totalOf,
} from "../../lib/cart"
import { type CartState, EVENTS } from "../../lib/events"

export interface Problem {
  code: string
  message: string
  fields: Record<string, string>
}

const LOST: Problem = {
  code: "UNAVAILABLE",
  message: "No pudimos hablar con la tienda. Revisa tu conexión y vuelve a intentarlo.",
  fields: {},
}

async function ask<T>(path: string, body?: unknown): Promise<T> {
  let response: Response
  let data: { error?: { code?: string; message?: string; fields?: Record<string, string> } }
  try {
    response = await fetch(
      path,
      body === undefined
        ? { cache: "no-store" }
        : {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
          },
    )
    data = await response.json()
  } catch {
    throw LOST
  }
  if (!response.ok)
    throw {
      code: data.error?.code ?? LOST.code,
      message: data.error?.message ?? LOST.message,
      fields: data.error?.fields ?? {},
    } satisfies Problem
  return data as T
}

const available = (view: CartView | null) =>
  // Lo que ya no está en la web no se puede volver a mandar: el servidor rechazaría todo el cambio.
  linesOf(view?.cart ?? null).filter(
    (l) =>
      view!.cart.lines.find((x) => x.variantId === l.variantId)?.problem?.code !== "unavailable",
  )

/**
 * El carrito de este navegador. Los cambios van uno detrás de otro, cada uno sobre la última
 * versión; si algo falla se vuelve a leer, así la pantalla muestra lo que de verdad quedó. Avisa a
 * la página lo que lleva (`cartState`).
 */
export function useCart(link: string) {
  const [view, setView] = useState<CartView | null>(null)
  const [loaded, setLoaded] = useState(false)
  const [busy, setBusy] = useState<string | null>(null)
  const [problem, setProblem] = useState<Problem | null>(null)
  const latest = useRef<CartView | null>(null)
  const queue = useRef<Promise<unknown>>(Promise.resolve())
  const waiting = useRef(0)

  const keep = useCallback((next: CartView | null) => {
    latest.current = next
    setView(next)
    setLoaded(true)
  }, [])

  const read = useCallback(async () => {
    const data = await ask<CartView | { cart: null }>("/api/cart")
    keep(data.cart ? (data as CartView) : null)
  }, [keep])

  const enqueue = useCallback(<T>(job: () => Promise<T>): Promise<T> => {
    const next = queue.current.then(job)
    queue.current = next.catch(() => {})
    return next
  }, [])

  const refresh = useCallback(
    () =>
      enqueue(() =>
        read()
          // Lo que se rechazó sigue dicho; el corte ya pasó.
          .then(() => setProblem((p) => (p?.code === LOST.code ? null : p)))
          .catch((error: Problem) => setProblem(error)),
      ),
    [enqueue, read],
  )

  /** `true` si quedó hecho. Lo que no se pudo queda dicho y no se reintenta solo. */
  const change = useCallback(
    (label: string, job: () => Promise<void>) => {
      waiting.current += 1
      setBusy(label)
      setProblem(null)
      return enqueue(async () => {
        try {
          await job()
          return true
        } catch (error) {
          await read().catch(() => {})
          setProblem(error as Problem)
          return false
        } finally {
          waiting.current -= 1
          if (!waiting.current) setBusy(null)
        }
      })
    },
    [enqueue, read],
  )

  const put = useCallback(
    async (action: string, body: object) => {
      const current = latest.current
      if (!current) throw LOST
      keep(await ask<CartView>(`/api/cart/${action}`, { version: current.cart.version, ...body }))
    },
    [keep],
  )

  const add = useCallback(
    (line: CartLineInput) =>
      change("Agregando a tu carrito…", async () => {
        if (!latest.current) await read()
        if (!latest.current) {
          keep(await ask<CartView>("/api/cart", { lines: [line] }))
          return
        }
        const send = () => put("lines", { lines: addLine(available(latest.current), line) })
        try {
          await send()
        } catch (error) {
          // Un rechazo por versión vieja no cambió nada: se suma sobre la de ahora, una vez.
          if ((error as Problem).code !== "CART_CHANGED") throw error
          await read()
          await send()
        }
      }),
    [change, keep, put, read],
  )

  const edit = useCallback(
    (next: (lines: CartLineInput[]) => CartLineInput[]) =>
      change("Guardando tu carrito…", () =>
        put("lines", { lines: next(available(latest.current)) }),
      ),
    [change, put],
  )

  const saveDelivery = useCallback(
    (delivery: CartDelivery) =>
      change("Calculando el total…", () => put("delivery", delivery)),
    [change, put],
  )

  const order = useCallback(
    (paymentMethodId: string, paysWithCents: number | null) =>
      change("Anotando tu pedido…", () =>
        // D12: el total que ve ahora; si una oferta cambió antes de pedir, el servidor no pide a ciegas.
        put("orders", {
          paymentMethodId,
          paysWithCents,
          seenTotalCents: latest.current?.cart.quote?.totalCents ?? null,
        }),
      ),
    [change, put],
  )

  const abandon = useCallback(
    (orderId: string) =>
      change("Dejando el pedido…", async () => {
        keep(await ask<CartView>("/api/cart/abandon", { orderId }))
      }),
    [change, keep],
  )

  // Al abrir la página y al volver a ella (desde el pago, o desde otra pestaña).
  useEffect(() => {
    void refresh()
    const back = () => {
      if (document.visibilityState === "visible") void refresh()
    }
    window.addEventListener("pageshow", back)
    document.addEventListener("visibilitychange", back)
    return () => {
      window.removeEventListener("pageshow", back)
      document.removeEventListener("visibilitychange", back)
    }
  }, [refresh])

  const count = countOf(view?.cart ?? null)
  const totalCents = totalOf(view?.cart ?? null)
  useEffect(() => {
    if (!loaded) return
    const tell = () =>
      window.dispatchEvent(
        new CustomEvent<CartState>(EVENTS.cartState, {
          detail: { store: link, count, totalCents },
        }),
      )
    const ready = (event: Event) => {
      if ((event as CustomEvent<{ store?: string }>).detail?.store === link) tell()
    }
    window.addEventListener(EVENTS.ready, ready)
    tell()
    return () => window.removeEventListener(EVENTS.ready, ready)
  }, [link, loaded, count, totalCents])

  return {
    view,
    loaded,
    busy,
    problem,
    clearProblem: useCallback(() => setProblem(null), []),
    latest,
    refresh,
    add,
    edit,
    saveDelivery,
    order,
    abandon,
  }
}

export type CartStore = ReturnType<typeof useCart>
