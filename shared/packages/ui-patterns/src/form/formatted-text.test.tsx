// @vitest-environment jsdom

import { FormattedText, FormattedTextEditor } from "@odentia/ui"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { afterEach, beforeAll, describe, expect, it } from "vitest"
import { useAppForm } from "./app-form.js"

afterEach(cleanup)

// ProseMirror mide la selección para llevarla a la vista; jsdom no mide nada.
beforeAll(() => {
  const empty = () =>
    ({
      length: 0,
      item: () => null,
      [Symbol.iterator]: [][Symbol.iterator],
    }) as unknown as DOMRectList
  const rect = () =>
    ({
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: 0,
      bottom: 0,
      width: 0,
      height: 0,
      toJSON: () => ({}),
    }) as DOMRect
  Range.prototype.getClientRects ??= empty
  Range.prototype.getBoundingClientRect ??= rect
  for (const proto of [Text.prototype, Node.prototype] as unknown as {
    getClientRects?: () => DOMRectList
  }[])
    proto.getClientRects ??= empty
  document.elementFromPoint ??= () => null
})

/** El editor baja aparte: mientras, está el campo simple. Se espera a su barra. */
async function ready() {
  await waitFor(() => {
    expect(document.querySelector("[contenteditable=true]")).toBeTruthy()
    expect(document.querySelector("[data-slot=formatted-text-fallback]")).toBeNull()
  })
  return screen.getByRole("toolbar", { name: "Formato" })
}

describe("FormattedText", () => {
  it("pinta negrita, cursiva, tachado y listas, y el HTML como texto", () => {
    const { container } = render(
      <FormattedText
        value={"*Botín* de _taco_ ~viejo~ <script>alert(1)</script>\n\n- uno\n- dos\n\n3. tres"}
      />,
    )
    expect(container.querySelector("strong")?.textContent).toBe("Botín")
    expect(container.querySelector("em")?.textContent).toBe("taco")
    expect(container.querySelector("s")?.textContent).toBe("viejo")
    expect(container.querySelector("script")).toBeNull()
    expect(screen.getByText(/<script>alert\(1\)<\/script>/)).toBeTruthy()
    expect(container.querySelectorAll("ul li")).toHaveLength(2)
    expect(container.querySelector("ol")?.getAttribute("start")).toBe("3")
  })

  it("solo con `links` hay enlaces, y solo https", () => {
    const value = "[ver](https://a.pe) [mal](javascript:alert(1))"
    const plain = render(<FormattedText value={value} />)
    expect(plain.container.querySelector("a")).toBeNull()
    cleanup()
    const linked = render(<FormattedText value={value} links />)
    const anchors = linked.container.querySelectorAll("a")
    expect(anchors).toHaveLength(1)
    expect(anchors[0]?.getAttribute("href")).toBe("https://a.pe")
    expect(anchors[0]?.getAttribute("rel")).toContain("noopener")
  })

  it("un texto vacío no pinta nada", () => {
    const { container } = render(<FormattedText value="   " />)
    expect(container.innerHTML).toBe("")
  })
})

function Controlled({
  initial = "",
  profile,
}: {
  initial?: string
  profile?: "whatsapp" | "list"
}) {
  const [value, setValue] = useState(initial)
  return (
    <>
      <FormattedTextEditor
        value={value}
        onChange={setValue}
        profile={profile}
        aria-label="Descripción"
        maxLength={500}
      />
      <output data-testid="saved">{value}</output>
    </>
  )
}

describe("FormattedTextEditor", () => {
  it("abre lo guardado con su formato, sin asteriscos, y cuenta lo que se ve", async () => {
    render(<Controlled initial={"**Cuero** y _suela_\n\n- uno"} />)
    await ready()
    const box = screen.getByRole("textbox", { name: "Descripción" })
    expect(box.getAttribute("contenteditable")).toBe("true")
    expect(box.querySelector("strong")?.textContent).toBe("Cuero")
    expect(box.textContent).not.toContain("*")
    // «Cuero y suela» (13), el salto entre bloques (1) y «uno» (3).
    expect(
      screen.getByText(
        (_, element) => element?.tagName === "SPAN" && element.textContent === "17 de 500",
      ),
    ).toBeTruthy()
  })

  it("la barra tiene una sola parada de Tab y dice qué formato está puesto", async () => {
    render(<Controlled initial="hola" />)
    const toolbar = await ready()
    const buttons = [...toolbar.querySelectorAll("button")]
    expect(buttons.filter((button) => button.tabIndex === 0)).toHaveLength(1)
    expect(screen.getByRole("button", { name: "Negrita" }).getAttribute("aria-pressed")).toBe(
      "false",
    )
  })

  it("«Lista» convierte el renglón en un punto y se guarda con «- »", async () => {
    const user = userEvent.setup()
    render(<Controlled initial="Paño húmedo" />)
    await ready()
    await user.click(screen.getByRole("button", { name: "Lista" }))
    await waitFor(() => expect(screen.getByTestId("saved").textContent).toBe("- Paño húmedo"))
  })

  it("el perfil de lista solo tiene «Lista»", async () => {
    render(<Controlled initial="- Paño" profile="list" />)
    const toolbar = await ready()
    expect(
      [...toolbar.querySelectorAll("button")].map((button) => button.getAttribute("aria-label")),
    ).toEqual(["Lista"])
  })

  it("un valor que llega de afuera reemplaza lo escrito", async () => {
    function Outside() {
      const [value, setValue] = useState("antes")
      return (
        <>
          <FormattedTextEditor value={value} onChange={setValue} aria-label="Texto" />
          <button type="button" onClick={() => setValue("*después*")}>
            Usar
          </button>
        </>
      )
    }
    const user = userEvent.setup()
    render(<Outside />)
    await ready()
    const box = screen.getByRole("textbox", { name: "Texto" })
    await user.click(screen.getByRole("button", { name: "Usar" }))
    await waitFor(() => expect(box.querySelector("strong")?.textContent).toBe("después"))
  })
})

describe("field.FormattedTextField", () => {
  it("toma el nombre de su etiqueta y su ayuda", async () => {
    function Form() {
      const form = useAppForm({
        defaultValues: { care: "- Paño húmedo" },
        onSubmit: async () => {},
      })
      return (
        <form.AppField name="care">
          {(field) => (
            <field.FormattedTextField
              label="Cómo se limpia"
              description="Cada renglón, un punto."
              profile="list"
              maxLength={500}
            />
          )}
        </form.AppField>
      )
    }
    render(<Form />)
    await ready()
    const box = await screen.findByRole("textbox", { name: "Cómo se limpia" })
    expect(box.getAttribute("aria-describedby")).toBeTruthy()
    expect(document.getElementById(box.getAttribute("aria-describedby")!)?.textContent).toBe(
      "Cada renglón, un punto.",
    )
  })
})
