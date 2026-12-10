// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it, vi } from "vitest"
import { ChatQuestions, linesOf, namesOf, type WaitingLine } from "./inbox-questions"

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true
afterEach(cleanup)

const now = new Date().toISOString()
const line: WaitingLine = {
  productId: "p1",
  product: "Zapatilla urbana",
  question: "¿Destiñe al lavarla?",
  ids: ["q1", "q2", "q3"],
  people: 3,
  askers: [
    {
      conversationId: "c1",
      customer: "Mónica Díaz",
      channel: "whatsapp",
      handler: "sofi",
      askedAt: now,
    },
    {
      conversationId: "c2",
      customer: "Luis Paredes",
      channel: "instagram",
      handler: "person",
      askedAt: now,
    },
    { conversationId: "c3", customer: null, channel: "messenger", handler: "sofi", askedAt: now },
  ],
}

describe("lo que Sofi no supo, en el chat", () => {
  it("nombra siempre a cada persona; sin nombre, dice por dónde escribió", () => {
    expect(namesOf(line.askers)).toBe("Mónica Díaz, Luis Paredes y Cliente sin nombre de Messenger")
    expect(namesOf(line.askers.slice(0, 1))).toBe("Mónica Díaz")
  })

  it("cada chat ve solo sus preguntas", () => {
    const other = { ...line, ids: ["q9"], askers: line.askers.slice(1, 2) }
    expect(linesOf([line, other], "c1")).toEqual([line])
    expect(linesOf([line, other], "c2")).toEqual([line, other])
    expect(linesOf([line, other], "c4")).toEqual([])
  })

  it("sobre la caja: la pregunta, el producto y quiénes más la hicieron", async () => {
    const onPick = vi.fn()
    render(<ChatQuestions chatId="c1" lines={[line]} onPick={onPick} />)
    expect(screen.getByRole("region", { name: "Preguntas para ti" })).toBeTruthy()
    expect(screen.getByText("1 pregunta para ti")).toBeTruthy()
    const question = screen.getByRole("button", { name: /¿Destiñe al lavarla\?/ })
    expect(question.textContent).toContain("Zapatilla urbana")
    expect(question.textContent).toContain("también Luis Paredes y Cliente sin nombre de Messenger")
    await userEvent.click(question)
    expect(onPick).toHaveBeenCalledWith(line)
  })
})
