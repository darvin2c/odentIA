// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { PortalVisit } from "../../lib/portal"
import { bareProduct, declareProduct } from "../../product/product-ui"

declareProduct(bareProduct("dental"))

const send = vi.fn()
const fetchVisit = vi.fn()
vi.mock("../../lib/portal", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../../lib/portal")>()),
  fetchPortalVisit: (...args: unknown[]) => fetchVisit(...args),
  sendPortalVisitApi: (...args: unknown[]) => send(...args),
}))

import { VisitBlock } from "./portal"

const open: PortalVisit = {
  visit: {
    appointmentId: "a1",
    startsAt: "2026-12-20T15:00:00.000Z",
    purpose: null,
    questions: { reason: true, pain: true, more: true } as never,
  },
  sent: null,
  respondent: { name: "Ana Pérez", relationship: "self" },
}
const done: PortalVisit = { ...open, visit: null, sent: { at: "2026-12-10T10:00:00.000Z", own: true } }

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return render(
    <QueryClientProvider client={client}>
      <VisitBlock sessionToken="t" />
    </QueryClientProvider>,
  )
}

describe("«Antes de tu cita» del portal", () => {
  beforeEach(() => {
    send.mockReset()
    fetchVisit.mockReset()
    fetchVisit.mockResolvedValue(open)
  })
  afterEach(cleanup)

  it("sin responder nada se puede enviar: todo es opcional y no manda nada", async () => {
    send.mockResolvedValue(done)
    mount()
    fireEvent.click(await screen.findByRole("button", { name: "Enviar" }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send).toHaveBeenCalledWith("t", {})
  })

  it("el nivel de dolor solo va con «Sí»; al elegir «No» se limpia", async () => {
    send.mockResolvedValue(done)
    mount()
    await screen.findByText("Antes de tu cita")
    expect(screen.queryByText("¿Cuánto? 0 es sin dolor, 10 el peor.")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Sí" }))
    fireEvent.click(await screen.findByRole("button", { name: "7" }))
    fireEvent.click(screen.getByRole("button", { name: "No" }))
    expect(screen.queryByText("¿Cuánto? 0 es sin dolor, 10 el peor.")).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send).toHaveBeenCalledWith("t", { pain: "no" })
  })

  it("con «Sí» y su nivel manda ambos, y el texto va recortado", async () => {
    send.mockResolvedValue(done)
    mount()
    fireEvent.change(await screen.findByLabelText(/¿A qué vienes\?/), { target: { value: "  me duele una muela  " } })
    fireEvent.click(screen.getByRole("button", { name: "Sí" }))
    fireEvent.click(await screen.findByRole("button", { name: "7" }))
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }))
    await waitFor(() => expect(send).toHaveBeenCalledTimes(1))
    expect(send).toHaveBeenCalledWith("t", { reason: "me duele una muela", pain: "si", painLevel: 7 })
  })

  it("lo enviado no se muestra de vuelta: solo se dice que llegó", async () => {
    send.mockResolvedValue(done)
    mount()
    fireEvent.change(await screen.findByLabelText(/¿A qué vienes\?/), { target: { value: "me duele una muela" } })
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }))
    expect(await screen.findByText(/Listo, lo recibimos/)).toBeTruthy()
    expect(screen.queryByText(/me duele una muela/)).toBeNull()
  })

  it("el rechazo del servidor se dice junto al botón y lo escrito se conserva", async () => {
    send.mockRejectedValue(new Error("falló"))
    mount()
    const reason = await screen.findByLabelText(/¿A qué vienes\?/)
    fireEvent.change(reason, { target: { value: "me duele" } })
    fireEvent.click(screen.getByRole("button", { name: "Enviar" }))
    expect(await screen.findByRole("alert")).toBeTruthy()
    expect((screen.getByLabelText(/¿A qué vienes\?/) as HTMLTextAreaElement).value).toBe("me duele")
  })
})
