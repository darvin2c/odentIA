// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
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

function show(messages: ConversationMessage[], review?: (orderId: string) => void) {
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ReviewPaymentContext.Provider value={review ?? null}>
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
})
