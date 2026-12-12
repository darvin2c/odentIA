// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { ApiError } from "../lib/api"
import type { OrderDetail } from "../lib/orders"
import { ConfirmPayment } from "./confirm"

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

/** Lo que responde el servidor al confirmar: lo que cada prueba quiera. */
const confirm = vi.hoisted(() => ({ run: vi.fn() }))

vi.mock("../stores", () => ({
  useStoreContext: () => ({
    store: { id: "tienda-1", permissions: ["payments.confirm"] },
    meId: "yo",
  }),
}))
vi.mock("../deliveries", () => ({
  useDeliveryAction: () => ({ mutateAsync: confirm.run, isPending: false }),
}))
vi.mock("./notice", () => ({
  useNoticePreview: () => ({ data: undefined, isPlaceholderData: false }),
  NoticeField: () => null,
}))
// El cajón del pedido es de otra pantalla: aquí solo se necesita su forma de formulario.
vi.mock("./drawer", async () => {
  const React = await import("react")
  return {
    ORDER_KEY: "pedido",
    useInDrawer: () => ({ done: vi.fn(), setDirty: vi.fn(), back: null, buttons: null }),
    ActionForm: (props: {
      title: string
      children?: ReactNode
      onSubmit: (event: React.FormEvent) => void
      error?: string | null
      submitLabel: string
      secondaryAction?: { label: string; onClick: () => void }
    }) => (
      <form noValidate onSubmit={props.onSubmit} aria-label={props.title}>
        {props.children}
        {props.error ? <p role="alert">{props.error}</p> : null}
        {props.secondaryAction ? (
          <button type="button" onClick={props.secondaryAction.onClick}>
            {props.secondaryAction.label}
          </button>
        ) : null}
        <button type="submit">{props.submitLabel}</button>
      </form>
    ),
  }
})

beforeAll(() => {
  if (!window.matchMedia)
    window.matchMedia = (() => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia
  if (!window.ResizeObserver)
    window.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof window.ResizeObserver
  if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = () => {}
})

afterEach(() => {
  cleanup()
  confirm.run.mockReset()
})

const order = {
  id: "pedido-1",
  number: "CR-0147",
  customerName: "Lucía Quispe",
  currency: "PEN",
  totalCents: 10_000,
  state: "cancelled",
  flashExpired: true,
  flashOver: null,
  paymentCollection: "online",
  balance: { confirmedCents: 0, dueCents: 10_000, paid: false },
  payments: [
    {
      id: "pago-1",
      status: "to_confirm",
      kind: "proof",
      methodName: "Yape",
      amountCents: 10_000,
      overIfConfirmedCents: 0,
      holder: null,
      hasPhoto: false,
      createdByName: "Ana",
      repeated: [],
      check: null,
    },
  ],
} as unknown as OrderDetail

function show() {
  const client = new QueryClient()
  return render(
    <QueryClientProvider client={client}>
      <ConfirmPayment order={order} />
    </QueryClientProvider>,
  )
}

describe("Ver y confirmar un pago de un pedido vencido", () => {
  it("«Devolver»: lo que el servidor rechaza se dice junto a los botones, no se pierde", async () => {
    confirm.run.mockRejectedValue(new ApiError(409, "STALE", "El pago ya lo revisó otra persona."))
    const unhandled = vi.fn()
    process.on("unhandledRejection", unhandled)
    show()
    await userEvent.click(screen.getByRole("button", { name: "Devolver" }))
    const alert = await screen.findByRole("alert")
    expect(alert.textContent).toBe("El pago ya lo revisó otra persona.")
    process.off("unhandledRejection", unhandled)
    expect(unhandled).not.toHaveBeenCalled()
  })

  it("«Devolver» no manda la aceptación del precio vencido", async () => {
    confirm.run.mockResolvedValue({
      order: { balance: { dueCents: 0, paid: false }, events: [] },
    })
    show()
    await userEvent.click(screen.getByRole("button", { name: "Devolver" }))
    await waitFor(() => expect(confirm.run).toHaveBeenCalledTimes(1))
    const body = confirm.run.mock.calls[0]?.[0].body
    expect(body.acceptExpired).toBeUndefined()
  })

  it("«Aceptarlo a ese precio» sí lo manda", async () => {
    confirm.run.mockResolvedValue({
      order: { balance: { dueCents: 0, paid: false }, events: [] },
    })
    show()
    await userEvent.click(screen.getByRole("button", { name: /Aceptarlo a ese precio/ }))
    await waitFor(() => expect(confirm.run).toHaveBeenCalledTimes(1))
    expect(confirm.run.mock.calls[0]?.[0].body.acceptExpired).toBe(true)
  })
})
