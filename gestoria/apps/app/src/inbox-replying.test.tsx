// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ReplyingTo, replyExtras } from "./inbox-replying"

afterEach(cleanup)

const marked = { messageId: "m1", text: "¿La zapatilla blanca es de cuero?" }

/** La Bandeja: la casilla arranca marcada y lo que se envía sale de `replyExtras`. */
function Harness({
  teachable,
  channel = "whatsapp" as const,
}: {
  teachable: boolean
  channel?: "whatsapp" | "instagram"
}) {
  const [teach, setTeach] = useState(true)
  return (
    <>
      <ReplyingTo
        name="Carla"
        channel={channel}
        replying={marked}
        teachable={teachable}
        teach={teach}
        onTeach={setTeach}
        onRemove={() => {}}
      />
      <output data-testid="sent">{JSON.stringify(replyExtras(marked, teachable, teach))}</output>
    </>
  )
}

describe("«Que Sofi lo sepa para todas» al responder", () => {
  it("en lo que Sofi no supo y con permiso, la casilla aparece marcada y la respuesta le enseña a Sofi", () => {
    render(<Harness teachable />)
    expect(screen.getByText("Respondes a Carla")).toBeTruthy()
    const box = screen.getByRole("checkbox", { name: /Que Sofi lo sepa para todas/ })
    expect(box.getAttribute("aria-checked")).toBe("true")
    expect(JSON.parse(screen.getByTestId("sent").textContent!)).toEqual({
      replyTo: "m1",
      teachSofi: true,
    })
  })

  it("desmarcarla responde solo a ella: cita el mensaje y no le enseña a Sofi", async () => {
    render(<Harness teachable />)
    await userEvent.click(screen.getByRole("checkbox", { name: /Que Sofi lo sepa para todas/ }))
    expect(
      screen.getByRole("checkbox", { name: /Que Sofi lo sepa/ }).getAttribute("aria-checked"),
    ).toBe("false")
    expect(JSON.parse(screen.getByTestId("sent").textContent!)).toEqual({ replyTo: "m1" })
  })

  it("sin permiso de Configuración o en otro tema no hay casilla y nunca se le enseña a Sofi", () => {
    render(<Harness teachable={false} />)
    expect(screen.queryByRole("checkbox")).toBeNull()
    expect(JSON.parse(screen.getByTestId("sent").textContent!)).toEqual({ replyTo: "m1" })
  })

  it("fuera de WhatsApp dice que la cita no se ve; «Quitar» deja de responder a ese mensaje", async () => {
    const onRemove = vi.fn()
    render(
      <ReplyingTo
        name={null}
        channel="instagram"
        replying={marked}
        teachable={false}
        teach
        onTeach={() => {}}
        onRemove={onRemove}
      />,
    )
    expect(screen.getByText("Respondes a la clienta")).toBeTruthy()
    expect(screen.getByText(/Instagram no muestra la cita/)).toBeTruthy()
    await userEvent.click(screen.getByRole("button", { name: "Quitar" }))
    expect(onRemove).toHaveBeenCalledOnce()
    expect(replyExtras(null, true, true)).toEqual({})
  })
})
