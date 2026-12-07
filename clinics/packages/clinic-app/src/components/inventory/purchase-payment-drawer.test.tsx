// @vitest-environment jsdom

/**
 * «Registrar pago» de una compra con otra moneda en la clínica (formularios simples, C3): «Pagas con»
 * decide qué moneda sale y qué se manda al servidor (lo que salió y en qué moneda). Un reintento tras
 * un corte manda la misma clave del cajón y lo mismo que se vio al abrir: no paga dos veces.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from "@tanstack/react-router"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { SideDockProvider, SideDockSlot } from "@shared/ui-patterns"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { PurchaseOrderDetail } from "../../lib/inventory"
import { setOrgLocale } from "../../lib/locale"
import { PageDraftGuard } from "../../lib/page-draft-guard"
import { bareProduct, declareProduct } from "../../product/product-ui"

vi.mock("../../lib/crm", () => ({ usePermission: () => true, useMemberName: () => () => "Caja" }))

const posts: Array<{ path: string; body: Record<string, unknown> }> = []
let nextPostFails = false

vi.mock("../../lib/api", async (original) => ({
  ...(await original<typeof import("../../lib/api")>()),
  apiFetch: async (path: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      posts.push({ path, body: JSON.parse(String(init.body)) })
      if (nextPostFails) {
        nextPostFails = false
        // Sin respuesta: no se sabe si el servidor llegó a registrar el pago.
        throw new TypeError("Failed to fetch")
      }
      return {
        data: {
          balance: { dueCents: 0, paidCents: 10_000, orderedCents: 10_000 },
        },
      }
    }
    if (path === "/api/org-profile") {
      return {
        data: { currency: "PEN", secondCurrency: "USD", exchangeRate: "3.75", countryCode: "PE", timezone: "America/Lima" },
      }
    }
    if (path.startsWith("/api/org/payment-methods")) return { data: [{ id: "m1", name: "Transferencia", typeCode: "30" }] }
    if (path.endsWith("/lookalikes")) return { data: [] }
    return { data: [] }
  },
}))

const { PurchasePaymentDrawer } = await import("./purchase-payment-drawer")

declareProduct(bareProduct("dental"))

const order = {
  id: "o1",
  orderNumber: 7,
  label: "OC-0007",
  status: "recibida",
  currency: "PEN",
  supplierName: "Dental Sur",
  supplierCreditCents: 0,
  totalCents: 10_000,
  payments: [],
  balance: {
    orderId: "o1",
    orderNumber: 7,
    supplierId: "s1",
    supplierName: "Dental Sur",
    status: "recibida",
    currency: "PEN",
    branchId: "b1",
    branchName: "Sede Centro",
    orderedCents: 10_000,
    receivedCents: 10_000,
    cashCents: 0,
    creditCents: 0,
    paidCents: 0,
    dueCents: 10_000,
    aheadCents: 0,
    firstReceivedAt: null,
    createdAt: "2026-12-01T10:00:00.000Z",
  },
} as unknown as PurchaseOrderDetail

beforeAll(() => {
  setOrgLocale("es-PE", "America/Lima")
  if (!Element.prototype.getAnimations) Element.prototype.getAnimations = () => []
  window.matchMedia = ((query: string) => ({
    matches: true,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
})

beforeEach(() => {
  posts.length = 0
  nextPostFails = false
})
afterEach(cleanup)

function open() {
  const root = createRootRoute({
    component: () => (
      <SideDockProvider draftGuard={PageDraftGuard}>
        <Outlet />
        <SideDockSlot />
      </SideDockProvider>
    ),
  })
  const page = createRoute({
    getParentRoute: () => root,
    path: "/inventory",
    component: () => <PurchasePaymentDrawer order={order} locale="es-PE" timeZone="America/Lima" open onClose={() => undefined} />,
  })
  const router = createRouter({
    routeTree: root.addChildren([page]),
    history: createMemoryHistory({ initialEntries: ["/inventory"] }),
  })
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

const submitButton = () => screen.findByRole("button", { name: /^Registrar pago de/ })

describe("Registrar pago de una compra, con otra moneda", () => {
  it("pagando en la moneda de la compra no manda nada de la otra moneda", async () => {
    open()
    await screen.findByRole("group", { name: "Pagas con" })
    fireEvent.click(await screen.findByRole("button", { name: "Transferencia" }))
    fireEvent.click(await submitButton())
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]?.path).toBe("/api/finance/purchases/o1/payments")
    expect(posts[0]?.body).toMatchObject({ amountCents: 10_000, expectedDueCents: 10_000, expectedPaidCents: 0 })
    expect(posts[0]?.body).not.toHaveProperty("tenderCents")
    expect(posts[0]?.body).not.toHaveProperty("tenderCurrency")
  })

  it("«Pagas con» dólares pide lo que salió y lo manda con su moneda", async () => {
    open()
    const pays = await screen.findByRole("group", { name: "Pagas con" })
    fireEvent.click(within(pays).getByText("Dólares"))
    fireEvent.change(await screen.findByLabelText("Lo que salió"), { target: { value: "26.67" } })
    fireEvent.click(await screen.findByRole("button", { name: "Transferencia" }))
    fireEvent.click(await submitButton())
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]?.body).toMatchObject({ amountCents: 10_000, tenderCents: 2_667, tenderCurrency: "USD" })
  })

  it("sin escribir lo que salió, lo dice en su campo y no paga", async () => {
    open()
    const pays = await screen.findByRole("group", { name: "Pagas con" })
    fireEvent.click(within(pays).getByText("Dólares"))
    fireEvent.click(await screen.findByRole("button", { name: "Transferencia" }))
    fireEvent.click(await submitButton())
    expect(await screen.findByText("Escribe lo que salió.")).toBeTruthy()
    expect(posts).toHaveLength(0)
  })

  it("un reintento tras un corte manda la misma clave y lo mismo: no paga dos veces", async () => {
    open()
    const pays = await screen.findByRole("group", { name: "Pagas con" })
    fireEvent.click(within(pays).getByText("Dólares"))
    fireEvent.change(await screen.findByLabelText("Lo que salió"), { target: { value: "26.67" } })
    fireEvent.click(await screen.findByRole("button", { name: "Transferencia" }))
    nextPostFails = true
    fireEvent.click(await submitButton())
    await screen.findByText(/No pudimos confirmar el resultado/)
    // Lo escrito sigue en su sitio.
    expect(screen.getByLabelText("Lo que salió")).toHaveProperty("value", "26.67")
    fireEvent.click(await submitButton())
    await waitFor(() => expect(posts).toHaveLength(2))
    expect(posts[1]?.body).toEqual(posts[0]?.body)
    expect(typeof posts[0]?.body.requestId).toBe("string")
    expect(posts[0]?.body).toMatchObject({ expectedDueCents: 10_000, expectedPaidCents: 0 })
  })
})
