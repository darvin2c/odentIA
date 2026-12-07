// @vitest-environment jsdom

/**
 * «Ingresar o retirar efectivo» y «Cerrar caja» con dos monedas (formularios simples, C1 y C2):
 * la caja que se elige es un dato del formulario y decide la moneda, la caja y la ventana que viajan
 * al servidor. Un reintento tras un corte (el servidor no se sabe si llegó) manda la misma clave
 * o la misma ventana: no mueve el efectivo ni cierra dos veces.
 */
import { createMemoryHistory, createRootRoute, createRoute, createRouter, Outlet, RouterProvider } from "@tanstack/react-router"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { SideDockProvider, SideDockSlot } from "@shared/ui-patterns"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { setOrgLocale } from "../../lib/locale"
import { PageDraftGuard } from "../../lib/page-draft-guard"
import { bareProduct, declareProduct } from "../../product/product-ui"

vi.mock("../../lib/crm", () => ({ usePermission: () => true, useMemberName: () => () => "Caja" }))

const breakdown = (onHand: number) => ({
  openingCents: onHand,
  cashCollectedCents: 0,
  cashAddedCents: 0,
  cashExpensesCents: 0,
  cashWithdrawnCents: 0,
  cashRefundedCents: 0,
  cashChangeCents: 0,
})
const cashOf = (currency: string, shiftId: string, onHand: number) => ({
  data: {
    branchId: "b1",
    currency,
    timezone: "America/Lima",
    shiftId,
    openedAt: "2026-12-01T13:00:00.000Z",
    cashOnHandCents: onHand,
    breakdown: breakdown(onHand),
    byMethod: [],
    tickets: 0,
    lastClosure: null,
  },
})

/** Lo que el servidor recibió, en orden, y lo que responde la próxima vez. */
const posts: Array<{ path: string; body: Record<string, unknown> }> = []
let nextPostFails = false

vi.mock("../../lib/api", async (original) => ({
  ...(await original<typeof import("../../lib/api")>()),
  apiFetch: async (path: string, init?: RequestInit) => {
    if (init?.method === "POST") {
      posts.push({ path, body: JSON.parse(String(init.body)) })
      if (nextPostFails) {
        nextPostFails = false
        // Sin respuesta: no se sabe si el servidor llegó a aplicarlo.
        throw new TypeError("Failed to fetch")
      }
      if (path === "/api/finance/closures") return { data: { id: "w1", branchId: "b1", currency: "USD", countedCents: 0 } }
      return { data: { id: "m1" } }
    }
    if (path === "/api/org-profile") {
      return {
        data: { currency: "PEN", secondCurrency: "USD", exchangeRate: "3.75", countryCode: "PE", timezone: "America/Lima" },
      }
    }
    if (path.startsWith("/api/finance/cash?")) {
      return path.includes("currency=USD") ? cashOf("USD", "shift-usd", 20_000) : cashOf("PEN", "shift-pen", 50_000)
    }
    return { data: [] }
  },
}))

const { CashCloseDrawer, CashMoveDrawer } = await import("./cash-close-drawer")

declareProduct(bareProduct("dental"))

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

function show(drawer: React.JSX.Element) {
  const root = createRootRoute({
    component: () => (
      <SideDockProvider draftGuard={PageDraftGuard}>
        <Outlet />
        <SideDockSlot />
      </SideDockProvider>
    ),
  })
  const page = createRoute({ getParentRoute: () => root, path: "/finance", component: () => drawer })
  const router = createRouter({
    routeTree: root.addChildren([page]),
    history: createMemoryHistory({ initialEntries: ["/finance"] }),
  })
  return render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

describe("Ingresar o retirar efectivo, con dos cajas", () => {
  const open = () =>
    show(<CashMoveDrawer branchId="b1" currency="PEN" locale="es-PE" open onClose={() => undefined} />)

  it("manda la moneda de la caja elegida y la cantidad de esa caja", async () => {
    open()
    const box = await screen.findByRole("group", { name: "Caja" })
    fireEvent.click(within(box).getByText("Dólares"))
    fireEvent.change(await screen.findByLabelText("Importe"), { target: { value: "10.00" } })
    fireEvent.click(await screen.findByRole("button", { name: /^Ingresar .*10[.,]00/ }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]?.path).toBe("/api/finance/cash/movements")
    expect(posts[0]?.body).toMatchObject({ branchId: "b1", kind: "aporte", amountCents: 1000, currency: "USD" })
  })

  it("el retiro se compara con el efectivo de la caja elegida, no con el de la otra", async () => {
    open()
    const box = await screen.findByRole("group", { name: "Caja" })
    fireEvent.click(within(box).getByText("Dólares"))
    fireEvent.click(await screen.findByRole("radio", { name: "Retirar" }))
    // 300 caben en la caja de soles (500) pero no en la de dólares (200).
    fireEvent.change(await screen.findByLabelText("Importe"), { target: { value: "300.00" } })
    fireEvent.click(await screen.findByRole("button", { name: /^Retirar/ }))
    expect(await screen.findByText(/No puedes retirar más de lo que hay en la caja/)).toBeTruthy()
    expect(posts).toHaveLength(0)
  })

  it("un reintento tras un corte manda la misma clave y la misma caja: no ingresa dos veces", async () => {
    open()
    const box = await screen.findByRole("group", { name: "Caja" })
    fireEvent.click(within(box).getByText("Dólares"))
    fireEvent.change(await screen.findByLabelText("Importe"), { target: { value: "10.00" } })
    nextPostFails = true
    const submit = await screen.findByRole("button", { name: /^Ingresar .*10[.,]00/ })
    fireEvent.click(submit)
    await screen.findByText(/No pudimos confirmar el resultado/)
    // El importe sigue escrito y la caja sigue elegida.
    expect(screen.getByLabelText("Importe")).toHaveProperty("value", "10.00")
    fireEvent.click(await screen.findByRole("button", { name: /^Ingresar .*10[.,]00/ }))
    await waitFor(() => expect(posts).toHaveLength(2))
    expect(posts[1]?.body).toEqual(posts[0]?.body)
    expect(typeof posts[0]?.body.requestId).toBe("string")
  })
})

describe("Cerrar caja, con dos cajas", () => {
  const open = () =>
    show(
      <CashCloseDrawer
        branchId="b1"
        branchName="Sede Centro"
        currency="PEN"
        locale="es-PE"
        timeZone="America/Lima"
        open
        onClose={() => undefined}
        onClosed={() => undefined}
      />,
    )

  it("cada caja guarda lo que se escribió y se cierra con su moneda y su ventana", async () => {
    open()
    const counted = async () => (await screen.findByLabelText("1. Efectivo que contaste")) as HTMLInputElement
    fireEvent.change(await counted(), { target: { value: "500.00" } })
    const box = screen.getByRole("group", { name: "Caja que cierras" })
    fireEvent.click(within(box).getByRole("button", { name: /Dólares/ }))
    await waitFor(() => expect(screen.getByLabelText("1. Efectivo que contaste")).toHaveProperty("value", ""))
    fireEvent.change(await counted(), { target: { value: "200.00" } })
    // Volver a la primera caja trae lo que ya se había escrito en ella.
    fireEvent.click(within(box).getByRole("button", { name: /Soles/ }))
    await waitFor(() => expect(screen.getByLabelText("1. Efectivo que contaste")).toHaveProperty("value", "500.00"))
    fireEvent.click(within(box).getByRole("button", { name: /Dólares/ }))
    await waitFor(() => expect(screen.getByLabelText("1. Efectivo que contaste")).toHaveProperty("value", "200.00"))
    fireEvent.click(screen.getByRole("button", { name: /^Cerrar caja de dólares/i }))
    await waitFor(() => expect(posts).toHaveLength(1))
    expect(posts[0]?.path).toBe("/api/finance/closures")
    expect(posts[0]?.body).toMatchObject({ branchId: "b1", shiftId: "shift-usd", currency: "USD", countedCents: 20_000 })
  })

  it("un reintento tras un corte cierra la misma ventana con los mismos importes", async () => {
    open()
    const box = await screen.findByRole("group", { name: "Caja que cierras" })
    fireEvent.click(within(box).getByRole("button", { name: /Dólares/ }))
    fireEvent.change(await screen.findByLabelText("1. Efectivo que contaste"), { target: { value: "200.00" } })
    nextPostFails = true
    fireEvent.click(screen.getByRole("button", { name: /^Cerrar caja de dólares/i }))
    await screen.findByText(/No pudimos confirmar el resultado/)
    fireEvent.click(screen.getByRole("button", { name: /^Cerrar caja de dólares/i }))
    await waitFor(() => expect(posts).toHaveLength(2))
    expect(posts[1]?.body).toEqual(posts[0]?.body)
    expect(posts[1]?.body).toMatchObject({ shiftId: "shift-usd", currency: "USD" })
  })
})
