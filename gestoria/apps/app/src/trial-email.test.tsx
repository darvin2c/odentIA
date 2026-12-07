// @vitest-environment jsdom

import { act, cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"
import { TrialEmailForm } from "./trial-email"

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

beforeAll(() => {
  if (!window.matchMedia)
    window.matchMedia = (() => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia
  if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = () => {}
})

afterEach(cleanup)

function show(onSubmit: (email: string) => Promise<void>, pending = false) {
  render(
    <TrialEmailForm
      id="correo"
      help="Culqi lo necesita para cobrar."
      submitLabel="Cobrar la prueba"
      pending={pending}
      onSubmit={onSubmit}
    />,
  )
}

describe("el correo del pago de prueba (Izipay y Culqi)", () => {
  it("sin correo o con uno incompleto lo dice en su campo y no cobra", async () => {
    const charge = vi.fn(async () => {})
    show(charge)
    await userEvent.click(screen.getByRole("button", { name: "Cobrar la prueba" }))
    expect(await screen.findByText(/Escribe un correo completo/)).toBeTruthy()
    expect(
      screen.getByLabelText("Correo para el pago de prueba").getAttribute("aria-invalid"),
    ).toBe("true")
    await userEvent.type(screen.getByLabelText("Correo para el pago de prueba"), "lucia@")
    await userEvent.click(screen.getByRole("button", { name: "Cobrar la prueba" }))
    expect(charge).not.toHaveBeenCalled()
  })

  it("con un correo válido cobra una sola vez, aunque se toque dos veces", async () => {
    let finish: () => void = () => {}
    const charge = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finish = resolve
        }),
    )
    show(charge)
    await userEvent.type(
      screen.getByLabelText("Correo para el pago de prueba"),
      " lucia@tienda.pe ",
    )
    const button = screen.getByRole("button", { name: "Cobrar la prueba" })
    await userEvent.click(button)
    await userEvent.click(button)
    await waitFor(() => expect(charge).toHaveBeenCalledTimes(1))
    expect(charge).toHaveBeenCalledWith("lucia@tienda.pe")
    await act(async () => finish())
  })
})
