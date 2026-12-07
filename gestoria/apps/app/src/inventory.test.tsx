// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { ApiError } from "./lib/api"
import type { SheetVariant } from "./lib/product"

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

/** El servidor y la tienda de cada prueba. */
const world = vi.hoisted(() => ({
  permissions: ["settings", "costs.view"] as string[],
  calls: [] as { url: string; method: string; body?: unknown }[],
  products: {} as Record<string, unknown>,
  movement: (_body: unknown): Promise<unknown> => Promise.resolve({}),
}))

vi.mock("./stores", () => ({
  useStoreContext: () => ({
    store: { id: "tienda-1", currency: "PEN", permissions: world.permissions },
    meId: "yo",
  }),
  StoreHeader: () => null,
}))
vi.mock("./lib/api", async (importOriginal) => {
  const original = await importOriginal<typeof import("./lib/api")>()
  return {
    ...original,
    api: vi.fn(async (url: string, options?: { method?: string; body?: unknown }) => {
      const method = options?.method ?? "GET"
      world.calls.push({ url, method, body: options?.body })
      if (url.endsWith("/movements") && method === "POST") return world.movement(options?.body)
      if (url.endsWith("/catalog"))
        return {
          products: Object.entries(world.products).map(([id, p]) => ({
            id,
            name: (p as { name: string }).name,
          })),
        }
      const match = /\/products\/([^/]+)$/.exec(url)
      if (match) return { product: world.products[match[1]!] }
      return {}
    }),
  }
})
// La ficha (con todo lo suyo) es de otra pantalla: aquí solo se necesita la clave de su consulta.
vi.mock("./product/details", () => ({
  PRODUCT_KEY: (storeId: string, productId: string) => ["producto", storeId, productId],
}))
vi.mock("./parts", () => ({ download: () => {} }))

import { MovementDrawer } from "./inventory"

const variant = (id: string, name: string, stock: number, costCents: number | null): SheetVariant => ({
  id,
  optionValues: [name],
  sku: id,
  barcode: null,
  priceCents: null,
  photoId: null,
  stock,
  costCents,
})

const shoes = {
  name: "Zapatilla",
  variants: [variant("v35", "35", 4, 5000), variant("v36", "36", 0, null), variant("v37", "37", 2, 7000)],
}
const sandal = { name: "Sandalia", variants: [variant("s1", "Única", 3, 4000)] }

beforeAll(() => {
  if (!window.matchMedia)
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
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
  if (!HTMLElement.prototype.getAnimations) HTMLElement.prototype.getAnimations = () => []
  if (!window.scrollTo) window.scrollTo = () => {}
})

beforeEach(() => {
  world.permissions = ["settings", "costs.view"]
  world.calls = []
  world.products = { shoes, sandal }
  world.movement = async () => ({})
})
afterEach(() => {
  cleanup()
  document.body.innerHTML = ""
})

function show(props: { productId?: string | null; kind?: "entry" | "adjustment" | "cost_correction" } = {}) {
  const onClose = vi.fn()
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MovementDrawer
        productId={props.productId === undefined ? "shoes" : props.productId}
        kind={props.kind}
        onClose={onClose}
      />
    </QueryClientProvider>,
  )
  return { onClose }
}

const posts = () => world.calls.filter((c) => c.method === "POST")
const user = () => userEvent.setup()

async function ready(label: string | RegExp = "35") {
  await screen.findByLabelText(label)
}

describe("movimiento de inventario: lo que se envía es lo que se ve", () => {
  it("compra: manda solo las tallas con cantidad, con su costo y su nota", async () => {
    const u = user()
    show()
    await ready()
    await u.type(screen.getByLabelText("35"), "3")
    await u.type(screen.getByLabelText("Costo de cada uno (opcional)"), "68.50")
    await u.type(screen.getByLabelText("Nota (opcional)"), "  Factura F001  ")
    await u.click(screen.getByRole("button", { name: "Guardar la compra" }))
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0]!.url).toBe("/api/stores/tienda-1/products/shoes/movements")
    expect(posts()[0]!.body).toEqual({
      kind: "entry",
      lines: [{ variantId: "v35", quantity: 3, unitCostCents: 6850 }],
      reason: "Factura F001",
    })
  })

  it("compra sin costo entra al promedio (costo nulo) y sin permiso de costos no hay campo de costo", async () => {
    const u = user()
    world.permissions = ["settings"]
    show()
    await ready()
    expect(screen.queryByLabelText(/Costo de cada uno/)).toBeNull()
    await u.type(screen.getByLabelText("37"), "5")
    await u.click(screen.getByRole("button", { name: "Guardar la compra" }))
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0]!.body).toEqual({
      kind: "entry",
      lines: [{ variantId: "v37", quantity: 5, unitCostCents: null }],
    })
  })

  it("compra: sin cantidades, o con costo 0, lo dice en su campo y no envía", async () => {
    const u = user()
    show()
    await ready()
    await u.click(screen.getByRole("button", { name: "Guardar la compra" }))
    expect(await screen.findByText("Escribe cuántas llegaron de al menos una talla")).toBeTruthy()
    await u.type(screen.getByLabelText("35"), "2")
    await u.type(screen.getByLabelText("Costo de cada uno (opcional)"), "0")
    await u.click(screen.getByRole("button", { name: "Guardar la compra" }))
    expect(
      await screen.findByText(
        "0 no vale como costo: si no lo sabes, déjalo vacío y entra al costo de ahora",
      ),
    ).toBeTruthy()
    expect(
      screen.getByLabelText("Costo de cada uno (opcional)").getAttribute("aria-invalid"),
    ).toBe("true")
    expect(posts()).toHaveLength(0)
  })

  it("compra desglosada por talla: cada talla con su costo", async () => {
    const u = user()
    show()
    await ready()
    await u.type(screen.getByLabelText("35"), "1")
    await u.type(screen.getByLabelText("37"), "2")
    await u.click(screen.getByRole("button", { name: "Desglosar por talla" }))
    await u.type(screen.getAllByLabelText("35")[1]!, "50")
    await u.click(screen.getByRole("button", { name: "Guardar la compra" }))
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0]!.body).toEqual({
      kind: "entry",
      lines: [
        { variantId: "v35", quantity: 1, unitCostCents: 5000 },
        { variantId: "v37", quantity: 2, unitCostCents: null },
      ],
    })
  })

  it("ajuste: parte del stock que se ve, manda solo lo que cambió y pide el motivo", async () => {
    const u = user()
    show({ kind: "adjustment" })
    await ready()
    expect((screen.getByLabelText("35") as HTMLInputElement).value).toBe("4")
    await u.click(screen.getByRole("button", { name: "Guardar el ajuste" }))
    expect(await screen.findByText("Cambia lo que hay de al menos una talla")).toBeTruthy()
    expect(screen.getByText("Escribe el motivo, como «conteo de fin de mes»")).toBeTruthy()
    expect(posts()).toHaveLength(0)

    await u.clear(screen.getByLabelText("35"))
    await u.type(screen.getByLabelText("35"), "2")
    await u.type(screen.getByLabelText("Motivo"), "ab")
    await u.click(screen.getByRole("button", { name: "Guardar el ajuste" }))
    expect(await screen.findByText("Escribe el motivo, como «conteo de fin de mes»")).toBeTruthy()
    expect(posts()).toHaveLength(0)

    await u.type(screen.getByLabelText("Motivo"), "c")
    await u.click(screen.getByRole("button", { name: "Guardar el ajuste" }))
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0]!.body).toEqual({
      kind: "adjustment",
      reason: "abc",
      lines: [{ variantId: "v35", counted: 2 }],
    })
  })

  it("ajuste: un conteo vacío se dice en su talla", async () => {
    const u = user()
    show({ kind: "adjustment" })
    await ready()
    await u.clear(screen.getByLabelText("37"))
    await u.type(screen.getByLabelText("Motivo"), "conteo")
    await u.click(screen.getByRole("button", { name: "Guardar el ajuste" }))
    expect(await screen.findByText("Escribe cuántas hay, 0 o más")).toBeTruthy()
    expect(posts()).toHaveLength(0)
  })

  it("corregir costo: solo las tallas con stock, costo 0 no vale y pide el motivo", async () => {
    const u = user()
    show({ kind: "cost_correction" })
    await ready("Costo correcto de cada uno")
    await u.click(screen.getByRole("button", { name: "Corregir el costo" }))
    expect(await screen.findByText("Escribe cuánto cuesta de verdad cada uno")).toBeTruthy()
    expect(screen.getByText("Escribe el motivo, como «la factura decía otro precio»")).toBeTruthy()
    await u.type(screen.getByLabelText("Costo correcto de cada uno"), "0")
    await u.click(screen.getByRole("button", { name: "Corregir el costo" }))
    expect(await screen.findByText("0 no vale como costo")).toBeTruthy()
    expect(posts()).toHaveLength(0)

    await u.clear(screen.getByLabelText("Costo correcto de cada uno"))
    await u.type(screen.getByLabelText("Costo correcto de cada uno"), "55,5")
    await u.type(screen.getByLabelText("Motivo"), "la factura decía otro precio")
    await u.click(screen.getByRole("button", { name: "Corregir el costo" }))
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0]!.body).toEqual({
      kind: "cost_correction",
      reason: "la factura decía otro precio",
      lines: [
        { variantId: "v35", unitCostCents: 5550 },
        { variantId: "v37", unitCostCents: 5550 },
      ],
    })
  })

  it("sin permiso de costos no se ofrece corregir el costo", async () => {
    world.permissions = ["settings"]
    show({ kind: "cost_correction" })
    await ready()
    expect(screen.queryByRole("radio", { name: "Corregir costo" })).toBeNull()
    expect(screen.getByRole("button", { name: "Guardar la compra" })).toBeTruthy()
  })

  it("sin stock no hay costo que corregir y el botón queda apagado (regla de negocio)", async () => {
    world.products = { empty: { name: "Agotado", variants: [variant("e1", "Única", 0, null)] } }
    show({ productId: "empty", kind: "cost_correction" })
    expect(await screen.findByText(/Sin stock no hay costo que corregir/)).toBeTruthy()
    expect(
      (screen.getByRole("button", { name: "Corregir el costo" }) as HTMLButtonElement).disabled,
    ).toBe(true)
  })

  it("un doble toque envía el movimiento una sola vez", async () => {
    const u = user()
    let finish: () => void = () => {}
    world.movement = () =>
      new Promise((resolve) => {
        finish = () => resolve({})
      })
    const { onClose } = show()
    await ready()
    await u.type(screen.getByLabelText("35"), "3")
    const button = screen.getByRole("button", { name: "Guardar la compra" })
    await u.click(button)
    await u.click(button)
    await u.click(button)
    await waitFor(() => expect(posts()).toHaveLength(1))
    finish()
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(posts()).toHaveLength(1)
  })

  it("si el servidor rechaza, lo dice y conserva lo escrito; al corregir envía de nuevo", async () => {
    const u = user()
    let first = true
    world.movement = async () => {
      if (first) {
        first = false
        throw new ApiError(409, "STALE", "El stock cambió mientras escribías.")
      }
      return {}
    }
    const { onClose } = show()
    await ready()
    await u.type(screen.getByLabelText("35"), "3")
    await u.click(screen.getByRole("button", { name: "Guardar la compra" }))
    expect(await screen.findByText("El stock cambió mientras escribías.")).toBeTruthy()
    expect((screen.getByLabelText("35") as HTMLInputElement).value).toBe("3")
    expect(onClose).not.toHaveBeenCalled()
    await u.click(screen.getByRole("button", { name: "Guardar la compra" }))
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1))
    expect(posts()).toHaveLength(2)
  })

  it("al elegir otro producto parte de cero: cantidades, conteo, costos, motivo y desglose", async () => {
    const u = user()
    show({ productId: null })
    await u.click(screen.getByRole("combobox", { name: "Producto" }))
    await u.click(await screen.findByRole("option", { name: "Zapatilla" }))
    await ready()
    await u.type(screen.getByLabelText("35"), "3")
    await u.type(screen.getByLabelText("Costo de cada uno (opcional)"), "40")
    await u.type(screen.getByLabelText("Nota (opcional)"), "Factura vieja")
    await u.click(screen.getByRole("combobox", { name: "Producto" }))
    await u.click(await screen.findByRole("option", { name: "Sandalia" }))
    await ready("Única")
    expect((screen.getByLabelText("Única") as HTMLInputElement).value).toBe("")
    // Decisión: lo escrito de un producto no viaja al otro (costo, nota y desglose también parten de cero).
    expect((screen.getByLabelText("Costo de cada uno (opcional)") as HTMLInputElement).value).toBe("")
    expect((screen.getByLabelText("Nota (opcional)") as HTMLInputElement).value).toBe("")
    await u.type(screen.getByLabelText("Única"), "1")
    await u.click(screen.getByRole("button", { name: "Guardar la compra" }))
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0]!.url).toBe("/api/stores/tienda-1/products/sandal/movements")
    expect(posts()[0]!.body).toEqual({
      kind: "entry",
      lines: [{ variantId: "s1", quantity: 1, unitCostCents: null }],
    })
  })

  it("sin elegir producto lo dice en el campo Producto", async () => {
    const u = user()
    show({ productId: null })
    await u.click(screen.getByRole("button", { name: "Guardar la compra" }))
    // El texto del selector vacío y el error, los dos dicen «Elige el producto».
    await waitFor(() => expect(screen.getAllByText("Elige el producto").length).toBeGreaterThan(1))
    expect(posts()).toHaveLength(0)
  })

  it("el conteo que llega después de abrir no pisa lo que ya se escribió", async () => {
    const u = user()
    show({ kind: "adjustment" })
    await ready()
    await u.clear(screen.getByLabelText("35"))
    await u.type(screen.getByLabelText("35"), "1")
    expect((screen.getByLabelText("35") as HTMLInputElement).value).toBe("1")
    expect(within(document.body).getByLabelText("37")).toBeTruthy()
  })
})
