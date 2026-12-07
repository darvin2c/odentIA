// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import type { Promo, PromoPreviewRow } from "./lib/promotions"
import { PromotionForm } from "./promotion-form"

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

/** Lo que responde el servidor: la vista previa y el guardado de cada prueba. */
const server = vi.hoisted(() => ({
  calls: [] as { path: string; method: string; body: Record<string, unknown> }[],
  rows: [] as PromoPreviewRow[],
  save: undefined as undefined | ((call: { path: string; method: string }) => Promise<unknown>),
}))

vi.mock("./lib/api", async (original) => ({
  ...(await original<typeof import("./lib/api")>()),
  api: async (path: string, options?: { method?: string; body?: Record<string, unknown> }) => {
    const call = { path, method: options?.method ?? "GET", body: options?.body ?? {} }
    server.calls.push(call)
    if (path.endsWith("/promotions/preview")) return { products: server.rows }
    if (server.save) return server.save(call)
    return { promotion: { id: "promo-nueva" } }
  },
}))

vi.mock("./catalog", () => ({
  useCatalog: () => ({
    isError: false,
    data: {
      products: [
        {
          id: "zapatilla",
          name: "Zapatilla urbana",
          category: "Calzado",
          listPriceCents: 10_000,
          options: [],
          industry: null,
          photoId: null,
        },
        {
          id: "sandalia",
          name: "Sandalia playa",
          category: "Calzado",
          listPriceCents: 6_000,
          options: [],
          industry: null,
          photoId: null,
        },
      ],
    },
  }),
}))
vi.mock("./parts", () => ({ Photo: () => null }))
vi.mock("./stores", () => ({
  useStoreContext: () => ({
    store: { id: "tienda-1", currency: "PEN", timeZone: "America/Lima", permissions: ["settings"] },
  }),
  // La cabecera de la página: sus dos botones son lo que guarda.
  StoreHeader: (props: {
    title: string
    primary?: { label: string; onClick: () => void }
    secondary?: { label: string; onClick: () => void }
  }) => (
    <header>
      <h1>{props.title}</h1>
      {props.secondary ? (
        <button type="button" onClick={props.secondary.onClick}>
          {props.secondary.label}
        </button>
      ) : null}
      {props.primary ? (
        <button type="button" onClick={props.primary.onClick}>
          {props.primary.label}
        </button>
      ) : null}
    </header>
  ),
}))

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

beforeEach(() => {
  // Lunes 7 de diciembre de 2026, 10:00 en Lima (UTC-5): solo el reloj, no los temporizadores.
  vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-07T15:00:00Z") })
  server.calls = []
  server.rows = []
  server.save = undefined
})
afterEach(() => {
  cleanup()
  vi.useRealTimers()
})

function Wrap({ children }: { children: ReactNode }) {
  return (
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      {children}
    </QueryClientProvider>
  )
}

function show(props: { promo?: Promo | null; productId?: string | null } = {}) {
  const onSaved = vi.fn()
  render(
    <Wrap>
      <PromotionForm
        promo={props.promo ?? null}
        productId={props.productId ?? null}
        onClose={() => {}}
        onSaved={onSaved}
      />
    </Wrap>,
  )
  return { onSaved }
}

const typing = () => userEvent.setup({ advanceTimers: () => {} })

async function pickProduct(name: string) {
  const user = typing()
  if (!screen.queryByLabelText("Buscar producto"))
    await user.click(screen.getByRole("button", { name: /Agregar productos/ }))
  await user.click(screen.getByRole("checkbox", { name }))
}

/** El campo de una etiqueta, esté o no unido a ella por `htmlFor`. */
function inputOf(label: string): HTMLInputElement {
  const found = screen.getByText(label).closest("div")?.querySelector("input")
  if (!found) throw new Error(`No hay campo para «${label}»`)
  return found
}

const saves = () => server.calls.filter((c) => !c.path.endsWith("/preview"))

const existing: Promo = {
  id: "promo-1",
  name: "Cyber",
  kind: "percent",
  value: 20,
  minQuantity: 1,
  startsAt: "2026-12-05T05:00:00.000Z",
  endsAt: "2026-12-10T05:00:00.000Z",
  endedAt: null,
  flash: false,
  unitLimit: null,
  payMinutes: null,
  state: "active",
  serverNow: "2026-12-07T15:00:00.000Z",
  unitsSold: 0,
  remaining: null,
  items: [
    {
      productId: "zapatilla",
      name: "Zapatilla urbana",
      industry: null,
      optionIndex: null,
      optionValue: null,
      photoId: null,
    },
  ],
}

describe("la promoción: lo que se envía", () => {
  it("una promoción nueva manda el cuerpo de siempre y se publica", async () => {
    const user = typing()
    const { onSaved } = show()
    await user.type(screen.getByLabelText("Nombre"), "Cyber zapatillas")
    await pickProduct("Zapatilla urbana")
    await user.click(screen.getByRole("button", { name: "Guardar y publicar" }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith("promo-nueva", true))
    expect(saves()).toEqual([
      {
        path: "/api/stores/tienda-1/promotions",
        method: "POST",
        body: {
          name: "Cyber zapatillas",
          kind: "percent",
          value: 20,
          minQuantity: 1,
          startsAt: "2026-12-07T00:00:00",
          endsAt: "2026-12-14T00:00:00",
          unitLimit: null,
          payMinutes: null,
          items: [{ productId: "zapatilla", optionIndex: null, optionValue: null }],
          moveProductIds: [],
          flash: false,
        },
      },
    ])
  })

  it("«Guardar» guarda sin publicar y el precio especial va en centavos", async () => {
    const user = typing()
    const { onSaved } = show({ productId: "sandalia" })
    await user.type(screen.getByLabelText("Nombre"), "Verano")
    await user.click(screen.getByRole("button", { name: /Precio especial/ }))
    await user.type(inputOf("Precio por unidad"), "49.90")
    await user.click(screen.getByRole("button", { name: "Guardar" }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith("promo-nueva", false))
    expect(saves()[0]?.body).toMatchObject({
      kind: "price",
      value: 4990,
      minQuantity: 1,
      items: [{ productId: "sandalia", optionIndex: null, optionValue: null }],
    })
  })

  it("«Lleva más, paga menos» manda desde cuántas unidades", async () => {
    const user = typing()
    show({ productId: "sandalia" })
    await user.type(screen.getByLabelText("Nombre"), "Docena")
    await user.click(screen.getByRole("button", { name: /Lleva más, paga menos/ }))
    await user.type(inputOf("Precio por unidad"), "40")
    await user.clear(inputOf("Desde cuántas unidades"))
    await user.type(inputOf("Desde cuántas unidades"), "3x")
    await user.click(screen.getByRole("button", { name: "Guardar" }))
    await waitFor(() => expect(saves()).toHaveLength(1))
    expect(saves()[0]?.body).toMatchObject({ kind: "quantity", value: 4000, minQuantity: 3 })
  })

  it("cambiar una promoción que ya empezó no manda su inicio y usa PATCH", async () => {
    const user = typing()
    const { onSaved } = show({ promo: existing })
    expect(screen.getByLabelText("Nombre")).toHaveProperty("value", "Cyber")
    await user.clear(screen.getByLabelText("Nombre"))
    await user.type(screen.getByLabelText("Nombre"), "Cyber 2")
    await user.click(screen.getByRole("button", { name: "Guardar" }))
    await waitFor(() => expect(onSaved).toHaveBeenCalledWith("promo-nueva", false))
    const call = saves()[0]
    expect(call?.method).toBe("PATCH")
    expect(call?.path).toBe("/api/stores/tienda-1/promotions/promo-1")
    expect(call?.body.startsAt).toBeUndefined()
    expect(call?.body).toMatchObject({
      name: "Cyber 2",
      endsAt: "2026-12-10T00:00:00",
      items: [{ productId: "zapatilla", optionIndex: null, optionValue: null }],
      moveProductIds: [],
    })
    expect(call?.body).not.toHaveProperty("flash")
  })

  it("una relámpago nueva empieza en la próxima franja de 15 minutos y manda sus límites", async () => {
    const user = typing()
    show({ productId: "zapatilla" })
    await user.type(screen.getByLabelText("Nombre"), "Hora loca")
    await user.click(screen.getByRole("switch"))
    // Ahora son las 10:00: la próxima franja es las 10:00 (ya está en el borde) del mismo día.
    expect(screen.getByLabelText("Día en que empieza")).toBeTruthy()
    await user.type(screen.getByPlaceholderText("Sin tope"), "12x")
    await user.click(screen.getByRole("button", { name: "1 hora" }))
    await user.click(screen.getByRole("button", { name: "6 h" }))
    await user.click(screen.getByRole("button", { name: "Guardar" }))
    await waitFor(() => expect(saves()).toHaveLength(1))
    expect(saves()[0]?.body).toMatchObject({
      flash: true,
      startsAt: "2026-12-07T10:00:00",
      endsAt: "2026-12-07T16:00:00",
      unitLimit: 12,
      payMinutes: 60,
    })
  })

  it("«Hasta…» parte de lo que proponía la duración", async () => {
    const user = typing()
    show({ productId: "zapatilla" })
    await user.type(screen.getByLabelText("Nombre"), "Hora loca")
    await user.click(screen.getByRole("switch"))
    await user.click(screen.getByRole("button", { name: "Hasta…" }))
    await user.click(screen.getByRole("button", { name: "Guardar" }))
    await waitFor(() => expect(saves()).toHaveLength(1))
    // 10:00 + 3 h (la duración que traía) = 13:00.
    expect(saves()[0]?.body).toMatchObject({
      startsAt: "2026-12-07T10:00:00",
      endsAt: "2026-12-07T13:00:00",
      payMinutes: 30,
    })
  })

  it("una promoción de otro producto en el mismo tiempo se pasa a esta con moveProductIds", async () => {
    const user = typing()
    server.rows = [
      {
        productId: "zapatilla",
        listCents: 10_000,
        priceCents: 8_000,
        varies: false,
        conflict: {
          promotionId: "otra",
          name: "Fin de mes",
          startsAt: "2026-12-01T05:00:00.000Z",
          endsAt: "2026-12-20T05:00:00.000Z",
        },
      },
    ]
    show({ productId: "zapatilla" })
    await user.type(screen.getByLabelText("Nombre"), "Cyber")
    expect(await screen.findByText(/Ya está en «Fin de mes»/)).toBeTruthy()
    await user.click(screen.getByRole("button", { name: "Guardar" }))
    expect(
      await screen.findByText(
        "Hay un producto que ya está en otra promoción: déjalo fuera o pásalo a esta.",
      ),
    ).toBeTruthy()
    expect(saves()).toHaveLength(0)
    await user.click(screen.getByRole("button", { name: "Pasarla a esta" }))
    expect(await screen.findByText(/Sale de «Fin de mes» al guardar/)).toBeTruthy()
    await user.click(screen.getByRole("button", { name: "Guardar" }))
    await waitFor(() => expect(saves()).toHaveLength(1))
    expect(saves()[0]?.body.moveProductIds).toEqual(["zapatilla"])
  })

  it("con «Todo el catálogo», lo que ya está en otra promoción queda fuera", async () => {
    const user = typing()
    server.rows = [
      {
        productId: "sandalia",
        listCents: 6_000,
        priceCents: 4_800,
        varies: false,
        conflict: {
          promotionId: "otra",
          name: "Fin de mes",
          startsAt: "2026-12-01T05:00:00.000Z",
          endsAt: "2026-12-20T05:00:00.000Z",
        },
      },
      {
        productId: "zapatilla",
        listCents: 10_000,
        priceCents: 8_000,
        varies: false,
        conflict: null,
      },
    ]
    show()
    await user.type(screen.getByLabelText("Nombre"), "Todo")
    await user.click(screen.getByRole("button", { name: "Todo el catálogo" }))
    expect(await screen.findByText(/1 producto queda fuera/)).toBeTruthy()
    await user.click(screen.getByRole("button", { name: "Guardar" }))
    await waitFor(() => expect(saves()).toHaveLength(1))
    expect(saves()[0]?.body.items).toEqual([
      { productId: "zapatilla", optionIndex: null, optionValue: null },
    ])
  })
})

describe("la promoción: lo que falta se dice", () => {
  it("sin nombre dice «Escribe el nombre.» y no guarda", async () => {
    const user = typing()
    show({ productId: "zapatilla" })
    await user.click(screen.getByRole("button", { name: "Guardar" }))
    expect(await screen.findByText("Escribe el nombre.")).toBeTruthy()
    expect(saves()).toHaveLength(0)
  })

  it("sin productos dice «Elige al menos un producto.» y no guarda", async () => {
    const user = typing()
    show()
    await user.type(screen.getByLabelText("Nombre"), "Cyber")
    await user.click(screen.getByRole("button", { name: "Guardar" }))
    expect(await screen.findByText("Elige al menos un producto.")).toBeTruthy()
    expect(saves()).toHaveLength(0)
  })

  it("un porcentaje fuera de 1 a 90 o un precio mal escrito se dice y no guarda", async () => {
    const user = typing()
    show({ productId: "zapatilla" })
    await user.type(screen.getByLabelText("Nombre"), "Cyber")
    await user.clear(inputOf("Cuánto menos"))
    await user.type(inputOf("Cuánto menos"), "95")
    await user.click(screen.getByRole("button", { name: "Guardar" }))
    expect(await screen.findByText("Elige entre 1 % y 90 %.")).toBeTruthy()
    await user.click(screen.getByRole("button", { name: /Precio especial/ }))
    await user.type(inputOf("Precio por unidad"), "abc")
    await user.click(screen.getByRole("button", { name: "Guardar" }))
    expect(await screen.findByText("Revisa el precio.")).toBeTruthy()
    expect(saves()).toHaveLength(0)
  })

  it("lo que rechaza el servidor se dice y lo escrito se conserva", async () => {
    const { ApiError } = await import("./lib/api")
    server.save = async () => {
      throw new ApiError(409, "CONFLICT", "Ya hay otra promoción con ese nombre.")
    }
    const user = typing()
    const { onSaved } = show({ productId: "zapatilla" })
    await user.type(screen.getByLabelText("Nombre"), "Cyber")
    await user.click(screen.getByRole("button", { name: "Guardar" }))
    expect(await screen.findByText("Ya hay otra promoción con ese nombre.")).toBeTruthy()
    expect(onSaved).not.toHaveBeenCalled()
    expect(screen.getByLabelText("Nombre")).toHaveProperty("value", "Cyber")
    // El producto elegido sigue en la lista.
    expect(screen.getByRole("button", { name: "Quitar Zapatilla urbana" })).toBeTruthy()
  })
})

describe("la promoción: lo nuevo del formulario", () => {
  it("el nombre y el monto que faltan se dicen en su campo", async () => {
    const user = typing()
    show({ productId: "zapatilla" })
    await user.clear(inputOf("Cuánto menos"))
    await user.click(screen.getByRole("button", { name: "Guardar" }))
    expect(await screen.findByText("Escribe el nombre.")).toBeTruthy()
    expect(screen.getByLabelText("Nombre").getAttribute("aria-invalid")).toBe("true")
    expect(inputOf("Cuánto menos").getAttribute("aria-invalid")).toBe("true")
    expect(inputOf("Cuánto menos").getAttribute("aria-describedby")).toBeTruthy()
    // Al corregir el nombre, su error se va; el del monto sigue hasta corregirlo.
    await user.type(screen.getByLabelText("Nombre"), "Cyber")
    await waitFor(() => expect(screen.queryByText("Escribe el nombre.")).toBeNull())
    expect(screen.getByText("Elige entre 1 % y 90 %.")).toBeTruthy()
  })

  it("el rechazo del servidor llega al campo que señala", async () => {
    const { ApiError } = await import("./lib/api")
    server.save = async () => {
      throw new ApiError(400, "INVALID", "Ese nombre ya existe.", { name: "Ese nombre ya existe." })
    }
    const user = typing()
    show({ productId: "zapatilla" })
    await user.type(screen.getByLabelText("Nombre"), "Cyber")
    await user.click(screen.getByRole("button", { name: "Guardar" }))
    expect(await screen.findByText("Ese nombre ya existe.")).toBeTruthy()
    expect(screen.getByLabelText("Nombre").getAttribute("aria-invalid")).toBe("true")
  })

  it("dos toques seguidos guardan una sola vez", async () => {
    let finish: () => void = () => {}
    server.save = () =>
      new Promise((resolve) => {
        finish = () => resolve({ promotion: { id: "promo-nueva" } })
      })
    const user = typing()
    const { onSaved } = show({ productId: "zapatilla" })
    await user.type(screen.getByLabelText("Nombre"), "Cyber")
    await user.click(screen.getByRole("button", { name: "Guardar" }))
    await user.click(screen.getByRole("button", { name: "Guardando…" }))
    await user.click(screen.getByRole("button", { name: "Guardando…" }))
    await act(async () => finish())
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1))
    expect(saves()).toHaveLength(1)
  })

  it("si la lista de promociones se refresca, lo escrito no se pisa", async () => {
    const user = typing()
    const onSaved = vi.fn()
    const client = new QueryClient()
    const tree = (promo: Promo) => (
      <QueryClientProvider client={client}>
        <PromotionForm promo={promo} productId={null} onClose={() => {}} onSaved={onSaved} />
      </QueryClientProvider>
    )
    const view = render(tree(existing))
    await user.clear(screen.getByLabelText("Nombre"))
    await user.type(screen.getByLabelText("Nombre"), "Mi cambio")
    view.rerender(tree({ ...existing, name: "Cyber (otro)", value: 30 }))
    expect(screen.getByLabelText("Nombre")).toHaveProperty("value", "Mi cambio")
    expect(inputOf("Cuánto menos")).toHaveProperty("value", "20")
  })
})
