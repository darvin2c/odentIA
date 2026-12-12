// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AnnotateCartContext, type CartToAnnotate } from "./inbox-cart"
import type { Chat } from "./inbox-chat"
import { ReviewPaymentContext } from "./inbox-panel"
import { Thread } from "./inbox-thread"
import type { ConversationMessage, ConversationView } from "./lib/sofi"

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({ open: vi.fn() }))
vi.mock("./order/drawer", () => ({ useOrderDrawer: () => ({ open: mocks.open }) }))

beforeEach(() => {
  mocks.open.mockReset()
  // jsdom no trae ResizeObserver, que usa el desplazador de mensajes.
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
})
afterEach(cleanup)

const chat = { id: "c1", channel: "whatsapp", name: "Valeria Soto" } as Chat

function message(over: Partial<ConversationMessage>): ConversationMessage {
  return {
    id: "m1",
    author: "customer",
    text: "(Mandó una foto)",
    createdAt: "2026-12-11T15:00:00.000Z",
    delivery: null,
    needsTemplate: false,
    followUp: null,
    byArgos: false,
    ...over,
  }
}

const order = {
  id: "o1",
  number: "CR-0012",
  state: "to_confirm",
  step: "confirm",
  paymentCollection: "proof",
  totalCents: 12000,
  currency: "PEN",
  test: false,
  balance: { dueCents: 12000, confirmedCents: 0, pendingCents: 0, overCents: 0 },
} as unknown as ConversationView["orders"][number]

function show(
  messages: ConversationMessage[],
  review?: (orderId: string) => void,
  annotate?: (cart: CartToAnnotate) => void,
) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ReviewPaymentContext.Provider value={review ?? null}>
        <AnnotateCartContext.Provider value={annotate ?? null}>
          <Thread
            chat={chat}
            storeId="s1"
            currency="PEN"
            base="/api/stores/s1"
            messages={messages}
            orders={[order]}
            pending={false}
            error={null}
            retry={() => {}}
          />
        </AnnotateCartContext.Provider>
      </ReviewPaymentContext.Provider>
    </QueryClientProvider>,
  )
}

const payment = (over: Partial<NonNullable<ConversationMessage["payment"]>> = {}) => ({
  orderId: "o1",
  orderNumber: "CR-0012",
  paymentId: "p1",
  amountCents: 12000,
  status: "to_confirm" as const,
  canConfirm: true,
  ...over,
})

describe("lo que se hace debajo de un mensaje de la Bandeja", () => {
  it("una captura por confirmar dice el monto y el pedido, y «Confirmar pago» abre ese pago", async () => {
    show([message({ payment: payment() })])
    expect(screen.getByText("por confirmar")).toBeTruthy()
    expect(screen.getByText(/Pago de/).textContent).toContain("S/")
    expect(screen.getByText(/CR-0012/)).toBeTruthy()
    await userEvent.click(screen.getByRole("button", { name: "Confirmar pago" }))
    expect(mocks.open).toHaveBeenCalledWith("o1", "confirm", { payment: "p1" })
  })

  it("en la Bandeja, «Confirmar pago» abre la ficha en ese pedido, no el cajón", async () => {
    const review = vi.fn()
    show([message({ payment: payment() })], review)
    await userEvent.click(screen.getByRole("button", { name: "Confirmar pago" }))
    expect(review).toHaveBeenCalledWith("o1")
    expect(mocks.open).not.toHaveBeenCalled()
  })

  it("sin permiso para confirmar, el hecho sale y el botón no", () => {
    show([message({ payment: payment({ canConfirm: false }) })])
    expect(screen.getByText("por confirmar")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Confirmar pago" })).toBeNull()
  })

  it("un pago confirmado va en gris, con quién y a qué hora, y su pedido a un toque", async () => {
    show([
      message({
        payment: payment({
          status: "confirmed",
          confirmedBy: "Lucía Torres",
          confirmedAt: "2026-12-11T15:30:00.000Z",
        }),
      }),
    ])
    expect(screen.getByText(/Pago confirmado por Lucía Torres · /)).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Confirmar pago" })).toBeNull()
    await userEvent.click(screen.getByRole("button", { name: "Ver pedido CR-0012" }))
    expect(mocks.open).toHaveBeenCalledWith("o1")
  })

  it("sin saber quién lo confirmó, solo dice que está confirmado", () => {
    show([message({ payment: payment({ status: "confirmed" }) })])
    expect(screen.getByText("Pago confirmado")).toBeTruthy()
  })

  it("el pedido que anotó Sofi lleva su número, el total y «Ver pedido»", async () => {
    show([
      message({ id: "m2", author: "sofi", text: "Listo, ya anoté tu pedido.", orders: ["o1"] }),
    ])
    expect(screen.getByText(/lo anotó/)).toBeTruthy()
    expect(screen.getByText("CR-0012")).toBeTruthy()
    await userEvent.click(screen.getByRole("button", { name: "Ver pedido CR-0012" }))
    expect(mocks.open).toHaveBeenCalledWith("o1")
  })

  it("un pedido que ya no está en el chat no dibuja nada", () => {
    show([message({ id: "m3", author: "sofi", text: "Hola", orders: ["otro"] })])
    expect(screen.queryByRole("button", { name: /Ver pedido/ })).toBeNull()
  })

  it("un mensaje de la clienta con pedidos no dice que lo anotó Sofi", () => {
    show([message({ id: "m4", text: "Hola", orders: ["o1"] })])
    expect(screen.queryByText(/lo anotó/)).toBeNull()
  })
})

const cartLines = [
  {
    name: "Zapatilla urbana blanca 38",
    code: "ZAP-38",
    quantity: 1,
    soldOut: false,
    variantId: "v1",
  },
  { name: "Mocasín azul 41", code: "MOC-41", quantity: 1, soldOut: true, variantId: null },
]
const cartBit = { kind: "cart" as const, kept: 1, lines: cartLines }

describe("el carrito de WhatsApp y la ubicación en el hilo", () => {
  it("un carrito sin pedido ofrece «Anotar este carrito» con sus productos y su chat", async () => {
    const annotate = vi.fn()
    show(
      [message({ id: "k1", channel: "whatsapp", whatsapp: cartBit, canAnnotateCart: true })],
      undefined,
      annotate,
    )
    expect(screen.getByText("Carrito de 2 productos")).toBeTruthy()
    await userEvent.click(screen.getByRole("button", { name: "Anotar este carrito" }))
    expect(annotate).toHaveBeenCalledWith({
      messageId: "k1",
      chat: { id: "c1", channel: "whatsapp" },
      lines: cartLines,
    })
  })

  it("sin permiso del servidor o sin ficha en el chat, el botón no sale", () => {
    show([message({ id: "k1", whatsapp: cartBit })], undefined, vi.fn())
    expect(screen.queryByRole("button", { name: "Anotar este carrito" })).toBeNull()
    cleanup()
    show([message({ id: "k1", whatsapp: cartBit, canAnnotateCart: true })])
    expect(screen.queryByRole("button", { name: "Anotar este carrito" })).toBeNull()
  })

  it("anotado, pasa a gris con su pedido y «Ver pedido», sin el botón", async () => {
    show([message({ id: "k1", whatsapp: cartBit, orders: ["o1"] })], undefined, vi.fn())
    expect(screen.getByText(/anotado de este carrito/)).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Anotar este carrito" })).toBeNull()
    await userEvent.click(screen.getByRole("button", { name: "Ver pedido CR-0012" }))
    expect(mocks.open).toHaveBeenCalledWith("o1")
  })

  it("la ubicación guardada en un pedido lo dice en gris; sin pedido, no sale nada", async () => {
    const location = { kind: "location" as const, mapUrl: "https://www.google.com/maps?q=1,2" }
    show([message({ id: "l1", whatsapp: location, orders: ["o1"] })])
    expect(screen.getByText(/Ubicación guardada en/)).toBeTruthy()
    expect(screen.queryByRole("button", { name: /Usar en el pedido/ })).toBeNull()
    await userEvent.click(screen.getByRole("button", { name: "Ver pedido CR-0012" }))
    expect(mocks.open).toHaveBeenCalledWith("o1")
    cleanup()
    show([message({ id: "l1", whatsapp: location })])
    expect(screen.queryByText(/Ubicación guardada/)).toBeNull()
    expect(screen.queryByRole("button", { name: /Ver pedido/ })).toBeNull()
  })
})
