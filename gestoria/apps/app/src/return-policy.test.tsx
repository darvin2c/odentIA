// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { PolicyScreen, ReturnPolicy, ReturnRule } from "./lib/return-policy"
import { PartDrawer, RuleDrawer } from "./return-policy"

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

/** El servidor de mentira: guarda lo que le llega y responde la pantalla que cada prueba arme. */
const server = vi.hoisted(() => ({
  calls: [] as { url: string; method: string; body: unknown }[],
  rules: [] as unknown[],
  screen: null as unknown,
  reject: null as null | Error,
}))

vi.mock("./lib/api", () => ({
  ApiError: class extends Error {},
  api: vi.fn(async (url: string, options?: { method?: string; body?: unknown }) => {
    server.calls.push({ url, method: options?.method ?? "GET", body: options?.body })
    if (url.endsWith("/preview"))
      return { customer: (server.screen as PolicyScreen).customer, fields: {}, noteProblem: null }
    if (server.reject && options?.method === "PUT") throw server.reject
    if (url.endsWith("/catalog")) return { products: [{ id: "p1", name: "Zapatilla Luna" }] }
    return server.screen
  }),
}))
vi.mock("./stores", () => ({
  useStoreContext: () => ({
    store: { id: "tienda-1", permissions: ["configuracion"], currency: "PEN" },
  }),
  StoreHeader: () => null,
}))

const policy: ReturnPolicy = {
  exchanges: true,
  exchangeDays: 7,
  exchangeCost: "free",
  exchangeFeeCents: 0,
  exchangeFeeAtStore: false,
  freeExchanges: 1,
  priceUp: "any",
  priceDown: "credit",
  returns: true,
  returnDays: 7,
  returnPickup: "customer",
  returnMoney: "credit",
  creditMonths: null,
  refundWhen: "on_review",
  warranty: "none",
  warrantyDuration: null,
  warrantyCovers: null,
  faultOffer: "choice",
  faultShipping: "store",
  faultWhen: "on_review",
  unused: true,
  withTag: false,
  withBox: false,
  byCourier: true,
  atStore: true,
  byAgency: false,
  note: null,
}

const rule = (extra: Partial<ReturnRule>): ReturnRule => ({
  target: "category",
  category: "Zapatillas",
  productId: null,
  groupKey: null,
  kind: "none",
  days: null,
  condition: null,
  ...extra,
})

function screenWith(rules: ReturnRule[]): PolicyScreen {
  const line = (key: "exchange" | "return" | "fault") => ({
    key,
    on: true,
    title: key,
    until: null,
    text: "texto",
    more: null,
  })
  return {
    policy,
    rules,
    adopted: false,
    saved: true,
    reviewed: [],
    recommended: policy,
    suggestions: [],
    categories: [
      { name: "Zapatillas", products: 3 },
      { name: "Sandalias", products: 2 },
    ],
    ways: { courier: true, store: true, parcel: false },
    shippingRange: null,
    currency: "PEN",
    approver: "person",
    customer: {
      headline: null,
      lines: [line("exchange"), line("return"), line("fault")],
      how: "",
      rules: null,
      note: null,
      footer: "",
    },
    noteProblem: null,
    pages: {} as never,
  } as PolicyScreen
}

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
  if (!Element.prototype.getAnimations) Element.prototype.getAnimations = () => []
})

beforeEach(() => {
  server.calls = []
  server.reject = null
})
afterEach(cleanup)

function withClient(node: React.ReactNode) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={client}>{node}</QueryClientProvider>
}

const puts = (suffix: string) =>
  server.calls.filter((c) => c.method === "PUT" && c.url.endsWith(suffix))

describe("«Otro» plazo de días (Cambio y Devolución)", () => {
  for (const [typed, label] of [
    ["0", "0"],
    ["999", "999"],
    ["", "vacío"],
  ] as const) {
    it(`con ${label} lo dice en su campo y no guarda 7 en silencio`, async () => {
      server.screen = screenWith([])
      const onSaved = vi.fn()
      render(
        withClient(
          <PartDrawer
            which="exchange"
            screen={server.screen as PolicyScreen}
            onClose={() => {}}
            onSaved={onSaved}
          />,
        ),
      )
      await userEvent.click(screen.getByRole("radio", { name: "Otro" }))
      const input = screen.getByLabelText("Cuántos días")
      await userEvent.clear(input)
      if (typed) await userEvent.type(input, typed)
      await userEvent.click(screen.getByRole("button", { name: "Guardar" }))
      expect(await screen.findByText(/número entero de 1 a 365/)).toBeTruthy()
      expect(input.getAttribute("aria-invalid")).toBe("true")
      expect(puts("/return-policy")).toHaveLength(0)
      expect(onSaved).not.toHaveBeenCalled()
    })
  }

  it("con un número válido lo guarda tal cual", async () => {
    server.screen = screenWith([])
    render(
      withClient(
        <PartDrawer
          which="exchange"
          screen={server.screen as PolicyScreen}
          onClose={() => {}}
          onSaved={() => {}}
        />,
      ),
    )
    await userEvent.click(screen.getByRole("radio", { name: "Otro" }))
    const input = screen.getByLabelText("Cuántos días")
    await userEvent.clear(input)
    await userEvent.type(input, "45")
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }))
    await waitFor(() => expect(puts("/return-policy")).toHaveLength(1))
    expect((puts("/return-policy")[0]!.body as { policy: ReturnPolicy }).policy.exchangeDays).toBe(
      45,
    )
  })
})

describe("«Productos con otra regla» (cajón de una regla)", () => {
  const open = (rules: ReturnRule[], index: number | null = null) => {
    server.screen = screenWith(rules)
    const onSaved = vi.fn()
    const onClose = vi.fn()
    render(
      withClient(
        <RuleDrawer
          screen={server.screen as PolicyScreen}
          index={index}
          onClose={onClose}
          onSaved={onSaved}
          onEditOther={() => {}}
        />,
      ),
    )
    return { onSaved, onClose }
  }

  it("guarda la lista entera en su orden, con la regla nueva al final y sin productName", async () => {
    const before = [
      rule({ category: "Sandalias", kind: "exchange_only" }),
      rule({
        target: "product",
        category: null,
        productId: "p9",
        productName: "Bota",
        kind: "none",
      }),
    ]
    open(before)
    await userEvent.click(screen.getByRole("radio", { name: /^Zapatillas/ }))
    await userEvent.click(screen.getByRole("radio", { name: /Solo cambio/ }))
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }))
    await waitFor(() => expect(puts("/return-policy/rules")).toHaveLength(1))
    expect(puts("/return-policy/rules")[0]!.body).toEqual({
      rules: [
        {
          target: "category",
          category: "Sandalias",
          productId: null,
          groupKey: null,
          kind: "exchange_only",
          days: null,
          condition: null,
        },
        {
          target: "product",
          category: null,
          productId: "p9",
          groupKey: null,
          kind: "none",
          days: null,
          condition: null,
        },
        {
          target: "category",
          category: "Zapatillas",
          productId: null,
          groupKey: null,
          kind: "exchange_only",
          days: null,
          condition: null,
        },
      ],
    })
  })

  it("sin elegir categoría lo dice en su campo, sin apagar «Guardar», y no envía", async () => {
    open([])
    const save = screen.getByRole("button", { name: "Guardar" })
    expect((save as HTMLButtonElement).disabled).toBe(false)
    await userEvent.click(save)
    expect(await screen.findByText("Elige una categoría.")).toBeTruthy()
    expect(puts("/return-policy/rules")).toHaveLength(0)
  })

  it("con «Otro plazo» sin número válido lo dice en su campo y no envía", async () => {
    open([])
    await userEvent.click(screen.getByRole("radio", { name: /^Zapatillas/ }))
    await userEvent.click(screen.getByRole("radio", { name: /Otro plazo/ }))
    await userEvent.click(screen.getByRole("radio", { name: "Otro" }))
    const input = screen.getByLabelText("Cuántos días")
    await userEvent.clear(input)
    await userEvent.type(input, "0")
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }))
    expect(await screen.findByText(/número entero de 1 a 365/)).toBeTruthy()
    expect(puts("/return-policy/rules")).toHaveLength(0)
  })

  it("si el servidor rechaza, lo dice junto a los botones y conserva lo elegido", async () => {
    open([])
    await userEvent.click(screen.getByRole("radio", { name: /^Zapatillas/ }))
    server.reject = new Error("No se pudo guardar la regla.")
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }))
    expect(await screen.findByText("No se pudo guardar la regla.")).toBeTruthy()
    expect(
      (screen.getByRole("radio", { name: /^Zapatillas/ }) as HTMLElement).getAttribute(
        "aria-checked",
      ),
    ).toBe("true")
  })

  it("una categoría que ya tiene regla avisa «Ya tiene una regla» y no guarda otra", async () => {
    open([rule({ category: "Zapatillas", kind: "exchange_only" })])
    await userEvent.click(screen.getByRole("radio", { name: /^Zapatillas/ }))
    expect(within(screen.getByRole("status")).getByText(/Ya tiene una regla/)).toBeTruthy()
    await userEvent.click(screen.getByRole("button", { name: "Guardar" }))
    await screen.findByText("Ya tiene una regla: edítala.", {
      selector: "[role=alert], [role=alert] *",
    })
    expect(puts("/return-policy/rules")).toHaveLength(0)
  })
})
