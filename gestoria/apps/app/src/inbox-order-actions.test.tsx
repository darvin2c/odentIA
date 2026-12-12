// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { type OrderChat, orderDraftOf } from "./customer-sections"
import { OrderQuickActions, quickActionsOf } from "./inbox-order-actions"
import type { CustomerDetail } from "./lib/customers"
import type { OrderDetail } from "./lib/orders"

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const mocks = vi.hoisted(() => ({
  api: vi.fn(),
  open: vi.fn(),
  order: null as unknown,
  permissions: [] as string[],
  courierMutate: vi.fn(),
}))

vi.mock("./lib/api", () => ({ api: mocks.api }))
vi.mock("./stores", () => ({
  useStoreContext: () => ({
    store: { id: "s1", currency: "PEN", timeZone: "America/Lima", permissions: mocks.permissions },
  }),
}))
vi.mock("./order/drawer", async (original) => ({
  ...(await original<typeof import("./order/drawer")>()),
  useOrder: () => ({ data: mocks.order }),
  useOrderDrawer: () => ({ open: mocks.open }),
}))
vi.mock("./deliveries", async (original) => ({
  ...(await original<typeof import("./deliveries")>()),
  useDeliveryOptions: () => ({
    couriers: [
      { id: "k1", userId: null, name: "Kevin Ramos", team: false },
      { id: null, userId: "u-luis", name: "Luis Torres", team: true },
    ],
    payments: [],
    slots: [],
    isPending: false,
  }),
  useDeliveryAction: () => ({ mutate: mocks.courierMutate, isPending: false, isError: false }),
}))

vi.mock("./parts", async (original) => ({
  ...(await original<typeof import("./parts")>()),
  ReceiptImage: () => <img alt="Captura del pago" src="data:," />,
  ReceiptCheckNote: () => null,
}))

afterEach(cleanup)
beforeEach(() => {
  mocks.api.mockReset()
  mocks.open.mockReset()
  mocks.courierMutate.mockReset()
  mocks.permissions = ["sales.handle", "payments.confirm", "deliveries"]
})

const instagram: OrderChat = { id: "chat-1", channel: "instagram" }
const all = (p: string) => ["sales.handle", "payments.confirm", "deliveries"].includes(p)

/** Un pedido por pagar, con reparto propio: lo que el cajón mira para sus correcciones. */
function orderOf(over: Partial<OrderDetail> = {}): OrderDetail {
  return {
    id: "o1",
    number: "0066",
    state: "to_pay",
    test: false,
    currency: "PEN",
    customerName: "Rocío Salas",
    flashExpired: false,
    deliveryType: "DeliveryModeOwnFleet",
    exchangeOf: null,
    returnable: [],
    courierId: null,
    courierName: null,
    packedAt: null,
    agency: null,
    deliverOn: null,
    payments: [],
    balance: { dueCents: 18900, confirmedCents: 0, pendingCents: 0, overCents: 0 },
    linkConnected: false,
    issuesInvoices: false,
    invoice: null,
    refunds: [],
    moneyIn: false,
    cardInDoubt: null,
    ...over,
  } as unknown as OrderDetail
}

describe("lo que se le hace a un pedido desde el panel del chat", () => {
  it("por pagar: «Confirmar pago» y «Pedirle el pago»; sin repartidor ni cambio todavía", () => {
    const actions = quickActionsOf(orderOf(), all, instagram)
    expect(actions.confirm).toEqual({ paymentId: null })
    expect(actions.askPayment).toBe(true)
    expect(actions.courier).toBeNull()
    expect(actions.returns).toBe(false)
  })

  it("con una captura por confirmar, «Confirmar pago» abre esa", () => {
    const order = orderOf({
      state: "to_confirm",
      payments: [
        { id: "p1", status: "to_confirm", createdAt: "2026-12-11T14:00:00Z" },
      ] as OrderDetail["payments"],
    })
    expect(quickActionsOf(order, all, instagram).confirm).toEqual({ paymentId: "p1" })
    // Ya mandó su captura: no se le vuelve a pedir el pago.
    expect(quickActionsOf(order, all, instagram).askPayment).toBe(false)
  })

  it("una captura por confirmar con el pedido ya por salir también se confirma; la más vieja primero", () => {
    const order = orderOf({
      state: "to_ship",
      balance: { dueCents: 3700 } as OrderDetail["balance"],
      payments: [
        { id: "p2", status: "to_confirm", createdAt: "2026-12-11T15:00:00Z" },
        { id: "p0", status: "confirmed", createdAt: "2026-12-10T15:00:00Z" },
        { id: "p1", status: "to_confirm", createdAt: "2026-12-11T14:00:00Z" },
      ] as OrderDetail["payments"],
    })
    expect(quickActionsOf(order, all, instagram).confirm).toEqual({ paymentId: "p1" })
    // Por salir y sin captura: lo que falta se cobra en la puerta, no hay nada que confirmar.
    expect(quickActionsOf({ ...order, payments: [] }, all, instagram).confirm).toBeNull()
  })

  it("cada botón sigue el permiso que usa el cajón", () => {
    const sales = (p: string) => p === "sales.handle"
    const actions = quickActionsOf(orderOf(), sales, instagram)
    expect(actions.confirm).toBeNull()
    expect(actions.askPayment).toBe(true)
    const shipping = orderOf({
      state: "to_ship",
      balance: { dueCents: 0 } as OrderDetail["balance"],
    })
    expect(quickActionsOf(shipping, sales, instagram).courier).toBeNull()
    expect(quickActionsOf(shipping, all, instagram).courier).toBe("Elegir repartidor")
  })

  it("el repartidor solo con reparto propio: ni recojo ni agencia", () => {
    const shipping = { state: "to_ship", balance: { dueCents: 0 } } as Partial<OrderDetail>
    expect(
      quickActionsOf(orderOf({ ...shipping, courierName: "Kevin Ramos" }), all, instagram).courier,
    ).toBe("Cambiar repartidor")
    for (const deliveryType of ["OnSitePickup", "ParcelService"] as const)
      expect(
        quickActionsOf(orderOf({ ...shipping, deliveryType }), all, instagram).courier,
      ).toBeNull()
  })

  it("entregado y con algo que devolver: «Cambio o devolución»", () => {
    const delivered = orderOf({
      state: "delivered",
      balance: { dueCents: 0 } as OrderDetail["balance"],
      returnable: [{ variantId: "v1", quantity: 1 }],
    })
    expect(quickActionsOf(delivered, all, instagram)).toMatchObject({
      confirm: null,
      askPayment: false,
      courier: null,
      returns: true,
    })
    expect(quickActionsOf({ ...delivered, returnable: [] }, all, instagram).returns).toBe(false)
  })

  it("en el chat de la web no hay cómo escribirle: no se pide el pago", () => {
    expect(quickActionsOf(orderOf(), all, { id: "w", channel: "web" }).askPayment).toBe(false)
  })
})

function renderCard() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <OrderQuickActions orderId="o1" chat={instagram} />
    </QueryClientProvider>,
  )
}

describe("la tarjeta del pedido", () => {
  it("«Pedirle el pago» manda el atajo del chat con el pedido; si falla, lo dice", async () => {
    mocks.order = orderOf()
    mocks.api.mockRejectedValueOnce(new Error("Este chat ya no está abierto"))
    renderCard()
    await userEvent.click(screen.getByRole("button", { name: "Pedirle el pago" }))
    expect(mocks.api).toHaveBeenCalledWith("/api/stores/s1/inbox/chat-1/shortcut", {
      method: "POST",
      body: expect.objectContaining({ kind: "payment", orderId: "o1", id: expect.any(String) }),
    })
    expect((await screen.findByRole("alert")).textContent).toBe("Este chat ya no está abierto")
  })

  const withCapture = () =>
    orderOf({
      state: "to_confirm",
      balance: { dueCents: 0, pendingCents: 12000 } as OrderDetail["balance"],
      payments: [
        {
          id: "p1",
          status: "to_confirm",
          createdAt: "2026-12-11T14:00:00Z",
          amountCents: 12000,
          methodName: "Yape",
          operation: "00123456",
          hasPhoto: true,
          overIfConfirmedCents: 0,
          holder: "Rosa Quispe",
        },
      ] as OrderDetail["payments"],
    })

  it("con una captura por confirmar sale el bloque con todo lo que hay que ver, y nunca «Pedirle el pago»", () => {
    mocks.order = withCapture()
    renderCard()
    const block = screen.getByRole("region", { name: "Pago por confirmar" })
    const text = block.textContent?.replace(/\u00a0/g, " ") ?? ""
    expect(text).toContain("Yape")
    expect(text).toContain("S/ 120")
    expect(text).toContain("00123456")
    expect(text).toContain("Coincide con lo que debe (S/ 120)")
    expect(text).toContain("Mira tu Yape y confirma solo si llegó.")
    // A nombre de quién está el Yape de la tienda: el dato de la tienda, para mirarlo en su app.
    expect(text).toContain("A nombre deRosa Quispe")
    expect(screen.getByRole("img", { name: "Captura del pago" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Pedirle el pago" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Anotar un pago" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Confirmar pago" })).toBeNull()
  })

  it("«Sí, llegó» llama a la misma revisión del cajón", async () => {
    mocks.order = withCapture()
    renderCard()
    await userEvent.click(screen.getByRole("button", { name: /Sí, llegó S\/\s120/ }))
    expect(mocks.courierMutate).toHaveBeenCalledWith(
      {
        path: "payments/p1/review",
        body: { decision: "confirm", notify: true },
        done: "Pago confirmado, con el aviso de Sofi.",
      },
      expect.any(Object),
    )
  })

  it("«Que Sofi le avise» viene marcada; desmarcada, se confirma sin aviso", async () => {
    mocks.order = withCapture()
    renderCard()
    const notice = screen.getByRole("checkbox", { name: /Que Sofi le avise/ })
    expect(notice.getAttribute("aria-checked")).toBe("true")
    await userEvent.click(notice)
    await userEvent.click(screen.getByRole("button", { name: /Sí, llegó S\/\s120/ }))
    expect(mocks.courierMutate).toHaveBeenCalledWith(
      {
        path: "payments/p1/review",
        body: { decision: "confirm", notify: false },
        done: "Pago confirmado.",
      },
      expect.any(Object),
    )
  })

  it("«No coincide» sigue en el cajón, donde se escribe el motivo; una diferencia se dice", async () => {
    const order = withCapture()
    order.payments[0] = { ...order.payments[0], amountCents: 5000 } as OrderDetail["payments"][0]
    mocks.order = order
    renderCard()
    expect(screen.getByRole("region", { name: "Pago por confirmar" }).textContent).toContain(
      "Es una parte",
    )
    await userEvent.click(screen.getByRole("button", { name: "No coincide" }))
    expect(mocks.open).toHaveBeenCalledWith("o1", "confirm", { payment: "p1" })
  })

  it("por pagar y sin captura: «Pedirle el pago» y «Anotar un pago» abre el cajón", async () => {
    mocks.order = orderOf()
    renderCard()
    expect(screen.getByRole("button", { name: "Pedirle el pago" })).toBeTruthy()
    await userEvent.click(screen.getByRole("button", { name: "Anotar un pago" }))
    expect(mocks.open).toHaveBeenCalledWith("o1", "proof")
    expect(screen.queryByRole("region", { name: "Pago por confirmar" })).toBeNull()
  })

  it("«Elegir repartidor» muestra la lista con sus entregas del día y elige con la operación del cajón", async () => {
    mocks.order = orderOf({ state: "to_ship", balance: { dueCents: 0 } as OrderDetail["balance"] })
    mocks.api.mockResolvedValue({
      couriers: [{ id: "k1", dayLoad: 4, absent: false }],
    })
    renderCard()
    await userEvent.click(screen.getByRole("button", { name: "Elegir repartidor" }))
    const kevin = await screen.findByRole("button", { name: /Kevin Ramos.*4 entregas hoy/ })
    expect(screen.getByRole("button", { name: /Luis Torres.*0 entregas hoy/ })).toBeTruthy()
    await userEvent.click(kevin)
    expect(mocks.courierMutate).toHaveBeenCalledWith({
      path: "courier",
      body: { courier: { courierId: "k1" } },
      done: "Listo: lo lleva Kevin Ramos",
    })
    await userEvent.click(screen.getByRole("button", { name: /Luis Torres/ }))
    expect(mocks.courierMutate).toHaveBeenLastCalledWith(
      expect.objectContaining({ body: { courier: { userId: "u-luis" } } }),
    )
  })

  it("un pedido de prueba no tiene botones", () => {
    mocks.order = orderOf({ test: true })
    const { container } = renderCard()
    expect(container.textContent).toBe("")
  })
})

describe("anotarle un pedido desde el chat", () => {
  const customer = {
    id: "c1",
    name: "Rocío Salas",
    phones: ["+51 900 000 001"],
    repeat: {
      number: "0040",
      channel: "other",
      lines: [{ variantId: "v1", quantity: 1, productName: "Botín negro", variantName: "39" }],
      deliveryMethodId: "d1",
      zone: "Cerca",
      address: "Av. Arequipa 100",
      paymentMethodId: "m1",
    },
  } as unknown as CustomerDetail

  it("nace con el canal del chat y ligado a él, nuevo o repetido", () => {
    expect(orderDraftOf(customer, { chat: instagram, fresh: true })).toEqual({
      customer: { id: "c1", name: "Rocío Salas", phone: "+51 900 000 001" },
      channel: "instagram",
      conversationId: "chat-1",
    })
    expect(orderDraftOf(customer, { chat: instagram })).toMatchObject({
      number: "0040",
      channel: "instagram",
      conversationId: "chat-1",
    })
    // Fuera del chat (Clientes), lo de siempre: el canal de su última compra, sin chat.
    expect(orderDraftOf(customer)).toMatchObject({ channel: "other" })
    expect(orderDraftOf(customer)).not.toHaveProperty("conversationId")
    // El chat de la web no es un canal de pedido: «Otro», como lo anota Sofi.
    expect(
      orderDraftOf(customer, { chat: { id: "w", channel: "web" }, fresh: true }),
    ).toMatchObject({
      channel: "other",
      conversationId: "w",
    })
  })
})
