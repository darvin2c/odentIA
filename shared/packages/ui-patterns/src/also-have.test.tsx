// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { afterEach, describe, expect, it } from "vitest"
import { AlsoHave, placesCount } from "./also-have.js"
import type { Place } from "./place-switcher.js"

afterEach(() => {
  cleanup()
  document.body.innerHTML = ""
})

const clinic = (id: string, name: string): Place => ({
  id,
  name,
  brand: "odentia",
  role: "Propietaria",
  href: `https://${id}.odentia.test/home`,
})
const pediatria: Place = {
  id: "p",
  name: "Pediatría Los Olivos",
  brand: "latidia",
  role: "Recepción",
  href: "https://olivos.latidia.test/home",
}

describe("AlsoHave", () => {
  it("sin lugares en otras apps no pinta nada: nunca un «También tienes» vacío", () => {
    const { container } = render(<AlsoHave groups={[{ brand: "latidia", places: [] }]} />)
    expect(container.innerHTML).toBe("")
  })

  it("con un solo lugar en una app, la fila es ese lugar y dice que se abre allá", () => {
    render(<AlsoHave groups={[{ brand: "latidia", places: [pediatria] }]} />)
    expect(screen.getByRole("heading", { name: "También tienes" })).toBeTruthy()
    const link = screen.getByRole("link", {
      name: "Pediatría Los Olivos, Consultorio médico, Recepción. Abrir en latidIA",
    })
    expect(link.getAttribute("href")).toBe(pediatria.href)
  })

  it("con varios, la fila dice cuántos y se abre ahí mismo", () => {
    render(
      <AlsoHave
        groups={[{ brand: "odentia", places: [clinic("a", "Sonrisa"), clinic("b", "Norte")] }]}
      />,
    )
    const row = screen.getByRole("button", { name: /odentIA.*2 clínicas dentales/ })
    expect(row.getAttribute("aria-expanded")).toBe("false")
    expect(screen.queryByRole("link", { name: /Sonrisa/ })).toBeNull()
    fireEvent.click(row)
    expect(row.getAttribute("aria-expanded")).toBe("true")
    expect(screen.getByRole("link", { name: /^Sonrisa, Clínica dental, Propietaria/ })).toBeTruthy()
    expect(screen.getByRole("link", { name: /^Norte,/ })).toBeTruthy()
  })

  it("con más que el límite, muestra los primeros y lleva a ver todo en su app", () => {
    const many = ["a", "b", "c", "d"].map((id) => clinic(id, `Clínica ${id}`))
    render(
      <AlsoHave
        limit={2}
        groups={[{ brand: "odentia", places: many, allHref: "https://app.odentia.test/" }]}
      />,
    )
    fireEvent.click(screen.getByRole("button", { name: /4 clínicas dentales/ }))
    expect(screen.getAllByRole("link", { name: /Abrir en odentIA$/ })).toHaveLength(2)
    expect(
      screen
        .getByRole("link", { name: "Ver todo en odentIA · 4 clínicas dentales" })
        .getAttribute("href"),
    ).toBe("https://app.odentia.test/")
  })
})

describe("placesCount", () => {
  it("dice cuántos y qué son, en singular o plural", () => {
    expect(placesCount("gestoria", 1)).toBe("1 tienda")
    expect(placesCount("latidia", 3)).toBe("3 consultorios médicos")
  })
})
