// @vitest-environment jsdom

/**
 * «Mensajes de la clínica» de una persona (consentimiento): cambiar un interruptor no guarda nada,
 * pide antes «¿Cómo lo pidió?» y recién «Guardar» envía; dejar de recibir todo pide confirmar; y lo que
 * rechaza el servidor se dice junto a «Guardar» sin perder lo elegido.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ApiError } from "../../lib/api"
import { MessagePermissionsSection } from "./message-permissions-section"

const apiFetch = vi.fn()
vi.mock("../../lib/api", async (original) => ({
  ...(await original<typeof import("../../lib/api")>()),
  apiFetch: (...args: unknown[]) => apiFetch(...args),
}))
vi.mock("../../lib/crm", () => ({ useCan: () => () => true }))

const rows = [
  { purpose: "recordatorio", granted: null, source: null, at: null },
  { purpose: "seguimiento", granted: null, source: null, at: null },
  { purpose: "novedades", granted: null, source: null, at: null },
  { purpose: "avisos", granted: null, source: null, at: null },
]

function posts(): Array<Record<string, unknown>> {
  return apiFetch.mock.calls
    .filter(([, init]) => (init as { method?: string } | undefined)?.method === "POST")
    .map(([, init]) => JSON.parse((init as { body: string }).body))
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  render(
    <QueryClientProvider client={client}>
      <MessagePermissionsSection contactId="c1" />
    </QueryClientProvider>,
  )
}

beforeEach(() => {
  apiFetch.mockReset()
  apiFetch.mockImplementation(async (_path: string, init?: { method?: string }) =>
    init?.method === "POST" ? { data: rows.map((row) => (row.purpose === "novedades" ? { ...row, granted: true, source: "telefono", at: "2026-11-18T15:00:00.000Z" } : row)) } : { data: rows },
  )
})
afterEach(cleanup)

describe("permisos de mensajes de una persona", () => {
  it("cambiar el interruptor no guarda: pregunta cómo lo pidió y «Guardar» envía", async () => {
    mount()
    const novedades = await screen.findByRole("switch", { name: "Novedades y promociones" })
    fireEvent.click(novedades)
    expect(await screen.findByText("¿Cómo lo pidió?")).toBeTruthy()
    expect(posts()).toEqual([])
    fireEvent.click(screen.getByRole("radio", { name: "En persona" }))
    fireEvent.click(screen.getByRole("button", { name: "Guardar" }))
    await waitFor(() => expect(posts()).toEqual([{ tipo: "novedades", recibir: true, source: "presencial" }]))
  })

  it("volver el interruptor a como estaba cancela el cambio sin guardar nada", async () => {
    mount()
    const novedades = await screen.findByRole("switch", { name: "Novedades y promociones" })
    fireEvent.click(novedades)
    await screen.findByText("¿Cómo lo pidió?")
    fireEvent.click(novedades)
    await waitFor(() => expect(screen.queryByText("¿Cómo lo pidió?")).toBeNull())
    expect(posts()).toEqual([])
  })

  it("«No quiere ningún mensaje» pide confirmar antes de guardar", async () => {
    mount()
    fireEvent.click(await screen.findByRole("button", { name: "No quiere ningún mensaje de la clínica" }))
    fireEvent.click(await screen.findByRole("button", { name: "Guardar" }))
    await screen.findByText(/no quiere ningún mensaje de la clínica\?/)
    expect(posts()).toEqual([])
    fireEvent.click(screen.getByRole("button", { name: "Sí, no enviarle nada" }))
    await waitFor(() => expect(posts()).toEqual([{ tipo: "ninguno", recibir: false, source: "telefono" }]))
  })

  it("si el servidor rechaza «cómo lo pidió» con el diálogo abierto, el diálogo lo dice", async () => {
    mount()
    fireEvent.click(await screen.findByRole("button", { name: "No quiere ningún mensaje de la clínica" }))
    fireEvent.click(await screen.findByRole("button", { name: "Guardar" }))
    await screen.findByText(/no quiere ningún mensaje de la clínica\?/)
    apiFetch.mockImplementation(async (_path: string, init?: { method?: string }) => {
      if (init?.method !== "POST") return { data: rows }
      throw new ApiError(400, { code: "VALIDATION", message: "Revisa los datos.", fields: { source: "Elige cómo lo pidió." } })
    })
    fireEvent.click(screen.getByRole("button", { name: "Sí, no enviarle nada" }))
    const dialog = await screen.findByRole("alertdialog")
    await waitFor(() => expect(dialog.textContent).toContain("Elige cómo lo pidió."))
  })
})
