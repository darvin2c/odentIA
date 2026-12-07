// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { ApiError } from "../lib/api"
import type { OrderDetail } from "../lib/orders"
import { TaxOrder } from "./tax"

vi.setConfig({ testTimeout: 20_000 })

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

/** Lo que responde el servidor: cada prueba arma su `view` y mira las llamadas que salieron. */
const server = vi.hoisted(() => ({ api: vi.fn() }))

vi.mock("../lib/api", async (original) => ({
  ...(await original<typeof import("../lib/api")>()),
  api: server.api,
}))
vi.mock("../stores", () => ({
  useStoreContext: () => ({
    store: { id: "tienda-1", country: "PE", link: null, permissions: ["sales.handle"] },
  }),
}))
// La tarjeta del pedido es de otra pantalla: aquí solo importa lo que lleva dentro.
vi.mock("./parts", () => ({
  Block: ({ title, children }: { title: string; children: ReactNode }) => (
    <section aria-label={title}>{children}</section>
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

const accepted = {
  id: "doc-1",
  kind: "receipt",
  state: "accepted",
  live: true,
  number: "B001-1",
  problem: null,
  canRetry: false,
  hasPdf: true,
  canRecover: false,
}

const lines = [
  { index: 0, label: "Zapatilla blanca", quantity: 2, unitCents: 5_000 },
  { index: 1, label: "Medias", quantity: 1, unitCents: 1_000 },
]

type View = {
  documents: unknown[]
  enabledSince: string | null
  correction: { kind: "void" | "credit_note"; alreadyPartial: boolean; lines: typeof lines } | null
}

function order(patch: Record<string, unknown> = {}) {
  return {
    id: "pedido-1",
    number: "CR-0147",
    customerName: "Lucía Quispe",
    currency: "PEN",
    totalCents: 80_000,
    state: "paid",
    paid: true,
    test: false,
    invoice: null,
    paymentCollection: "online",
    createdAt: "2026-03-01T10:00:00.000Z",
    ...patch,
  } as unknown as OrderDetail
}

let view: View
/** Las peticiones que salieron (sin la consulta de la lista). */
const posts = () =>
  server.api.mock.calls.filter(([, options]) => (options as { method?: string })?.method === "POST")

beforeEach(() => {
  view = { documents: [], enabledSince: "2026-01-01T00:00:00.000Z", correction: null }
  server.api.mockImplementation(async (_path: string, options?: { method?: string }) =>
    options?.method === "POST" ? { ok: true } : view,
  )
})

afterEach(() => {
  cleanup()
  server.api.mockReset()
})

function show(patch: Record<string, unknown> = {}) {
  return render(
    <QueryClientProvider client={new QueryClient()}>
      <TaxOrder order={order(patch)} />
    </QueryClientProvider>,
  )
}

/** Elige una opción de «Motivo»: la lista nativa de antes o la común de ahora. */
async function chooseReason(option: string, value: string) {
  const control = screen.getByRole("combobox", { name: "Motivo" })
  if (control.tagName === "SELECT") {
    await userEvent.selectOptions(control, value)
    return
  }
  await userEvent.click(control)
  await userEvent.click(await screen.findByRole("option", { name: option }))
}

async function openIssue(label = "Emitir boleta") {
  await userEvent.click(await screen.findByRole("button", { name: label }))
}

describe("Emitir boleta o factura (A8)", () => {
  it("con un total de S/ 700 o menos se emite sin DNI y no manda datos de la clienta", async () => {
    show({ totalCents: 50_000 })
    await openIssue()
    await userEvent.click(screen.getAllByRole("button", { name: "Emitir boleta" }).at(-1) as HTMLElement)
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0]?.[1]).toEqual({ method: "POST", body: {} })
  })

  it("por encima de S/ 700 sin DNI lo dice en el campo y no emite", async () => {
    show()
    await openIssue()
    await userEvent.click(screen.getAllByRole("button", { name: "Emitir boleta" }).at(-1) as HTMLElement)
    expect(posts()).toHaveLength(0)
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "DNI" }).getAttribute("aria-invalid")).toBe("true"),
    )
  })

  it("con DNI pide el nombre de la clienta y manda los dos tal cual", async () => {
    show()
    await openIssue()
    expect(screen.queryByLabelText("Nombre de la clienta")).toBeNull()
    await userEvent.type(screen.getByRole("textbox", { name: "DNI" }), "12345678")
    await userEvent.click(screen.getAllByRole("button", { name: "Emitir boleta" }).at(-1) as HTMLElement)
    expect(posts()).toHaveLength(0)
    await waitFor(() =>
      expect(screen.getByLabelText("Nombre de la clienta").getAttribute("aria-invalid")).toBe("true"),
    )
    await userEvent.type(screen.getByLabelText("Nombre de la clienta"), "Lucía Quispe")
    await userEvent.click(screen.getAllByRole("button", { name: "Emitir boleta" }).at(-1) as HTMLElement)
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0]?.[1]).toEqual({
      method: "POST",
      body: { dni: "12345678", name: "Lucía Quispe" },
    })
  })

  it("un DNI que no tiene 8 dígitos lo dice en su campo", async () => {
    show()
    await openIssue()
    await userEvent.type(screen.getByRole("textbox", { name: "DNI" }), "1234")
    await userEvent.type(screen.getByLabelText("Nombre de la clienta"), "Lucía")
    await userEvent.click(screen.getAllByRole("button", { name: "Emitir boleta" }).at(-1) as HTMLElement)
    expect(posts()).toHaveLength(0)
    await waitFor(() =>
      expect(screen.getByRole("textbox", { name: "DNI" }).getAttribute("aria-invalid")).toBe("true"),
    )
  })

  it("un pedido con factura emite sin pedir DNI", async () => {
    show({ invoice: { status: "requested" } })
    await openIssue("Emitir factura")
    expect(screen.queryByRole("textbox", { name: "DNI" })).toBeNull()
    await userEvent.click(screen.getAllByRole("button", { name: "Emitir factura" }).at(-1) as HTMLElement)
    await waitFor(() => expect(posts()).toHaveLength(1))
  })

  it("un pedido sin pagar lo avisa y manda allowUnpaid (al recibir)", async () => {
    show({ paid: false, paymentCollection: "on_delivery", totalCents: 5_000 })
    await openIssue()
    expect(screen.getByText("Este pedido aún no está pagado.")).toBeTruthy()
    await userEvent.click(screen.getAllByRole("button", { name: "Emitir boleta" }).at(-1) as HTMLElement)
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0]?.[1]).toEqual({ method: "POST", body: { allowUnpaid: true } })
  })

  it("un doble toque no emite dos comprobantes", async () => {
    let finish: () => void = () => {}
    server.api.mockImplementation(async (_path: string, options?: { method?: string }) => {
      if (options?.method !== "POST") return view
      await new Promise<void>((resolve) => {
        finish = resolve
      })
      return { ok: true }
    })
    show({ totalCents: 5_000 })
    await openIssue()
    const button = screen.getAllByRole("button", { name: "Emitir boleta" }).at(-1) as HTMLElement
    await userEvent.click(button)
    await userEvent.click(button)
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()).toHaveLength(1)
    await act(async () => finish())
  })

  it("si el servidor rechaza lo dice una vez, conserva lo escrito y el reintento manda lo mismo", async () => {
    let fail = true
    server.api.mockImplementation(async (_path: string, options?: { method?: string }) => {
      if (options?.method !== "POST") return view
      if (fail) throw new ApiError(409, "BUSY", "SUNAT no responde ahora.")
      return { ok: true }
    })
    show()
    await openIssue()
    await userEvent.type(screen.getByRole("textbox", { name: "DNI" }), "12345678")
    await userEvent.type(screen.getByLabelText("Nombre de la clienta"), "Lucía Quispe")
    await userEvent.click(screen.getAllByRole("button", { name: "Emitir boleta" }).at(-1) as HTMLElement)
    await waitFor(() => expect(screen.getAllByRole("alert")).toHaveLength(1))
    expect(screen.getByRole("alert").textContent).toBe("SUNAT no responde ahora.")
    expect((screen.getByRole("textbox", { name: "DNI" }) as HTMLInputElement).value).toBe("12345678")
    fail = false
    await userEvent.click(screen.getAllByRole("button", { name: "Emitir boleta" }).at(-1) as HTMLElement)
    await waitFor(() => expect(posts()).toHaveLength(2))
    expect(posts()[1]?.[1]).toEqual(posts()[0]?.[1])
  })

  it("al salir bien el DNI y el nombre no se borran", async () => {
    show()
    await openIssue()
    await userEvent.type(screen.getByRole("textbox", { name: "DNI" }), "12345678")
    await userEvent.type(screen.getByLabelText("Nombre de la clienta"), "Lucía Quispe")
    await userEvent.click(screen.getAllByRole("button", { name: "Emitir boleta" }).at(-1) as HTMLElement)
    await waitFor(() => expect(posts()).toHaveLength(1))
    await waitFor(() => expect(screen.queryByRole("textbox", { name: "DNI" })).toBeNull())
    await openIssue()
    expect((screen.getByRole("textbox", { name: "DNI" }) as HTMLInputElement).value).toBe("12345678")
    expect((screen.getByLabelText("Nombre de la clienta") as HTMLInputElement).value).toBe(
      "Lucía Quispe",
    )
  })
})

describe("Nota de crédito y baja (A9)", () => {
  const credit = () => {
    view = {
      documents: [accepted],
      enabledSince: "2026-01-01T00:00:00.000Z",
      correction: { kind: "credit_note", alreadyPartial: false, lines },
    }
  }
  const dialog = () => screen.getByRole("dialog")
  const submit = () => within(dialog()).getByRole("button", { name: "Emitir nota de crédito" })

  it("una nota de crédito total manda el motivo, su código y el detalle impreso", async () => {
    credit()
    show()
    await userEvent.click(await screen.findByRole("button", { name: "Emitir nota de crédito" }))
    await userEvent.type(screen.getByLabelText("Detalle (sale impreso)"), "Talla equivocada")
    await userEvent.click(submit())
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0]).toEqual([
      "/api/stores/tienda-1/orders/pedido-1/tax-documents/correction",
      {
        method: "POST",
        body: { kind: "credit_note", reason: "Talla equivocada", reasonCode: "06" },
      },
    ])
  })

  it("«Anulación de la operación» manda el código 01", async () => {
    credit()
    show()
    await userEvent.click(await screen.findByRole("button", { name: "Emitir nota de crédito" }))
    await chooseReason("Anulación de la operación", "01")
    await userEvent.type(screen.getByLabelText("Detalle (sale impreso)"), "Error de cobro")
    await userEvent.click(submit())
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect((posts()[0]?.[1] as { body: { reasonCode: string } }).body.reasonCode).toBe("01")
  })

  it("una baja pide su motivo y no manda código", async () => {
    view = {
      documents: [accepted],
      enabledSince: "2026-01-01T00:00:00.000Z",
      correction: { kind: "void", alreadyPartial: false, lines },
    }
    show()
    await userEvent.click(await screen.findByRole("button", { name: "Dar de baja" }))
    await userEvent.type(screen.getByLabelText("Motivo"), "Se emitió dos veces")
    await userEvent.click(within(dialog()).getByRole("button", { name: "Dar de baja" }))
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect((posts()[0]?.[1] as { body: unknown }).body).toEqual({
      kind: "void",
      reason: "Se emitió dos veces",
    })
  })

  it("«Devolución parcial» pide lo devuelto y manda solo las filas marcadas", async () => {
    credit()
    show()
    await userEvent.click(await screen.findByRole("button", { name: "Emitir nota de crédito" }))
    await chooseReason("Devolución parcial", "07")
    expect(screen.queryByLabelText("Detalle (sale impreso)")).toBeNull()
    await userEvent.click(screen.getByRole("checkbox", { name: /Zapatilla blanca/ }))
    await userEvent.clear(screen.getByLabelText("Cantidad de Zapatilla blanca"))
    await userEvent.type(screen.getByLabelText("Cantidad de Zapatilla blanca"), "1")
    expect(screen.getByText("La nota sale solo por lo marcado: S/ 50.00.")).toBeTruthy()
    await userEvent.click(within(dialog()).getByRole("button", { name: "Emitir por S/ 50.00" }))
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect((posts()[0]?.[1] as { body: unknown }).body).toEqual({
      kind: "credit_note",
      reason: "Devolución parcial",
      reasonCode: "06",
      items: [{ index: 0, quantity: 1 }],
    })
  })

  it("una nota que ya era parcial sale de una vez con las filas", async () => {
    view = {
      documents: [accepted],
      enabledSince: "2026-01-01T00:00:00.000Z",
      correction: { kind: "credit_note", alreadyPartial: true, lines },
    }
    show()
    await userEvent.click(await screen.findByRole("button", { name: "Emitir nota de crédito" }))
    expect(screen.queryByRole("combobox", { name: "Motivo" })).toBeNull()
    expect(screen.queryByRole("button", { name: "Ahora no" })).toBeNull()
    await userEvent.click(screen.getByRole("checkbox", { name: /Medias/ }))
    await userEvent.click(within(dialog()).getByRole("button", { name: "Emitir por S/ 10.00" }))
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect((posts()[0]?.[1] as { body: { items: unknown } }).body.items).toEqual([
      { index: 1, quantity: 1 },
    ])
  })

  it("«Ahora no» cierra, conserva el motivo escrito y vuelve a abrirse con él", async () => {
    credit()
    show()
    await userEvent.click(await screen.findByRole("button", { name: "Emitir nota de crédito" }))
    await userEvent.type(screen.getByLabelText("Detalle (sale impreso)"), "Talla equivocada")
    await userEvent.click(screen.getByRole("button", { name: "Ahora no" }))
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull())
    await userEvent.click(screen.getByRole("button", { name: "Emitir nota de crédito" }))
    expect((screen.getByLabelText("Detalle (sale impreso)") as HTMLInputElement).value).toBe(
      "Talla equivocada",
    )
    expect(posts()).toHaveLength(0)
  })

  it("un doble toque no emite dos notas de crédito", async () => {
    credit()
    let finish: () => void = () => {}
    server.api.mockImplementation(async (_path: string, options?: { method?: string }) => {
      if (options?.method !== "POST") return view
      await new Promise<void>((resolve) => {
        finish = resolve
      })
      return { ok: true }
    })
    show()
    await userEvent.click(await screen.findByRole("button", { name: "Emitir nota de crédito" }))
    await userEvent.type(screen.getByLabelText("Detalle (sale impreso)"), "Talla equivocada")
    await userEvent.click(submit())
    await userEvent.click(submit())
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()).toHaveLength(1)
    await act(async () => finish())
  })

  it("si el servidor rechaza lo dice una sola vez y el reintento manda lo mismo", async () => {
    credit()
    let fail = true
    server.api.mockImplementation(async (_path: string, options?: { method?: string }) => {
      if (options?.method !== "POST") return view
      if (fail) throw new ApiError(409, "STALE", "La boleta ya tiene una nota.")
      return { ok: true }
    })
    show()
    await userEvent.click(await screen.findByRole("button", { name: "Emitir nota de crédito" }))
    await userEvent.type(screen.getByLabelText("Detalle (sale impreso)"), "Talla equivocada")
    await userEvent.click(submit())
    await waitFor(() => expect(screen.getAllByRole("alert").length).toBeGreaterThan(0))
    expect(screen.getAllByText("La boleta ya tiene una nota.")).toHaveLength(1)
    fail = false
    await userEvent.click(submit())
    await waitFor(() => expect(posts()).toHaveLength(2))
    expect(posts()[1]?.[1]).toEqual(posts()[0]?.[1])
  })

  // Lo nuevo: «Emitir» ya no se apaga por un dato que falta; se dice en su campo.
  it("sin motivo el botón sigue activo y el campo dice lo que falta", async () => {
    credit()
    show()
    await userEvent.click(await screen.findByRole("button", { name: "Emitir nota de crédito" }))
    expect((submit() as HTMLButtonElement).disabled).toBe(false)
    await userEvent.click(submit())
    expect(posts()).toHaveLength(0)
    await waitFor(() =>
      expect(screen.getByLabelText("Detalle (sale impreso)").getAttribute("aria-invalid")).toBe("true"),
    )
    expect(screen.getByText(/Escribe el motivo/)).toBeTruthy()
  })

  it("una devolución parcial sin nada marcado lo dice y una cantidad que no vale, en su fila", async () => {
    credit()
    show()
    await userEvent.click(await screen.findByRole("button", { name: "Emitir nota de crédito" }))
    await chooseReason("Devolución parcial", "07")
    const send = within(dialog()).getByRole("button", { name: "Emitir por S/ 0.00" })
    expect((send as HTMLButtonElement).disabled).toBe(false)
    await userEvent.click(send)
    expect(posts()).toHaveLength(0)
    expect(await screen.findByText(/Marca lo que devolvió/)).toBeTruthy()
    await userEvent.click(screen.getByRole("checkbox", { name: /Zapatilla blanca/ }))
    await userEvent.clear(screen.getByLabelText("Cantidad de Zapatilla blanca"))
    await userEvent.type(screen.getByLabelText("Cantidad de Zapatilla blanca"), "5")
    await userEvent.click(within(dialog()).getByRole("button", { name: /Emitir por/ }))
    expect(posts()).toHaveLength(0)
    await waitFor(() =>
      expect(screen.getByLabelText("Cantidad de Zapatilla blanca").getAttribute("aria-invalid")).toBe(
        "true",
      ),
    )
  })
})
