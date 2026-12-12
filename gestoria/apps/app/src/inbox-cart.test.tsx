// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CartOrderSheet } from "./inbox-cart"

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({ api: vi.fn(), open: vi.fn() }))
vi.mock("./lib/api", async (original) => ({
  ...(await original<typeof import("./lib/api")>()),
  api: mocks.api,
}))
vi.mock("./stores", () => ({
  useStoreContext: () => ({
    store: { id: "s1", currency: "PEN", timeZone: "America/Lima", permissions: ["sales.handle"] },
  }),
}))
vi.mock("./order/drawer", async (original) => ({
  ...(await original<typeof import("./order/drawer")>()),
  useOrderDrawer: () => ({ open: mocks.open }),
}))

const variant = (id: string, productName: string, variantName: string, stock: number) => ({
  id,
  productName,
  variantName,
  sku: id,
  stock,
  listUnitCents: 18900,
  autoUnitCents: 18900,
  floorUnitCents: 18900,
  promotion: null,
  sellsWithoutStock: false,
  status: null,
})

beforeEach(() => {
  if (!window.matchMedia)
    window.matchMedia = (() => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia
  if (!Element.prototype.getAnimations) Element.prototype.getAnimations = () => []
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  mocks.api.mockReset()
  mocks.api.mockImplementation(async (url: string) => {
    if (url.endsWith("/customers/k1"))
      return {
        customer: {
          id: "k1",
          name: "María Torres",
          phones: ["+51987333444"],
          repeat: null,
          addresses: [],
          orders: [],
        },
      }
    if (url.endsWith("/orders/sellable"))
      return {
        variants: [
          variant("v1", "Zapatilla urbana", "blanca 38", 4),
          // Llegó con stock y hoy se agotó: queda por elegir, no se pone.
          variant("v2", "Botín de cuero marrón", "40", 0),
        ],
      }
    if (url.endsWith("/payments-and-delivery")) return { payments: [], deliveries: [] }
    return { quote: null, fields: {}, onDelivery: null }
  })
})
afterEach(cleanup)

describe("«Anotar este carrito»", () => {
  it("abre el pedido de la clienta con lo del carrito, y dice lo que no se puede poner", async () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <CartOrderSheet
          customerId="k1"
          onClose={() => {}}
          cart={{
            messageId: "m1",
            chat: { id: "c1", channel: "whatsapp" },
            lines: [
              {
                name: "Zapatilla urbana blanca 38",
                code: "ZAP-38",
                quantity: 1,
                soldOut: false,
                variantId: "v1",
              },
              {
                name: "Botín de cuero marrón 40",
                code: "BOT-40",
                quantity: 2,
                soldOut: false,
                variantId: "v2",
              },
              { name: null, code: "MOC-41", quantity: 1, soldOut: false, variantId: null },
            ],
          }}
        />
      </QueryClientProvider>,
    )
    expect(await screen.findByText("Nuevo pedido para María Torres")).toBeTruthy()
    expect(
      await screen.findByText(
        /En su carrito: Botín de cuero marrón 40 × 2\. Ya no está a la venta o se agotó/,
      ),
    ).toBeTruthy()
    expect(
      screen.getByText(/En su carrito: código «MOC-41», que no está en tu catálogo\. Ya no está/),
    ).toBeTruthy()
    // Lo que sí se puede vender va puesto: su línea no pide elegir otro.
    expect(screen.getByText("En su carrito: Zapatilla urbana blanca 38.")).toBeTruthy()
  })
})
