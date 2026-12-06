// @vitest-environment jsdom
import { act, useState } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { FormattedTextEditor, type FormattedTextEditorProps } from "./formatted-text-editor"

/**
 * El editor mientras baja y si no baja: se ve con su formato, reintenta solo y, si la persona
 * quiere escribir, pasa al campo simple sin perder nada. El editor real (Tiptap) lo prueba
 * `ui-patterns`; aquí un editor de mentira que dice si recibió el foco.
 */
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] })
  host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
  vi.useRealTimers()
})

type Loader = NonNullable<FormattedTextEditorProps["loadEditor"]>
type Core = Awaited<ReturnType<Loader>>["default"]

const Stub: Core = ({ value, takeFocus }) => (
  <div data-testid="core" data-take-focus={String(Boolean(takeFocus))}>
    {value}
  </div>
)

function Harness({ loadEditor }: { loadEditor: Loader }) {
  const [value, setValue] = useState("*Cuero* y _suela_\n\n- uno")
  return (
    <FormattedTextEditor
      id="descripcion"
      aria-label="Descripción"
      value={value}
      onChange={setValue}
      maxLength={500}
      tools={<button type="button">Mejorar</button>}
      loadEditor={loadEditor}
    />
  )
}

const flush = () => act(async () => void (await vi.advanceTimersByTimeAsync(0)))
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const footer = () => host.querySelector("[role=status]")?.textContent ?? ""
const preview = () => host.querySelector<HTMLElement>("[data-slot=formatted-text-preview]")
const never: Loader = () => new Promise(() => {})

describe("FormattedTextEditor mientras baja", () => {
  it("muestra el texto con su formato, la barra apagada y «Preparando el editor…»", async () => {
    await act(async () => root.render(<Harness loadEditor={never} />))
    const box = preview()!
    expect(box.querySelector("strong")?.textContent).toBe("Cuero")
    expect(box.querySelector("em")?.textContent).toBe("suela")
    expect(box.textContent).not.toContain("*")
    expect(box.getAttribute("id")).toBe("descripcion")
    expect(box.getAttribute("aria-label")).toBe("Descripción")
    expect(box.getAttribute("aria-readonly")).toBe("true")
    const toolbar = host.querySelector("[role=toolbar]")!
    const labels = [...toolbar.querySelectorAll("button")].map((b) => b.getAttribute("aria-label") ?? b.textContent)
    expect(labels).toEqual(["Negrita", "Cursiva", "Tachado", "Lista", "Lista numerada", "Deshacer", "Rehacer", "Mejorar"])
    expect(toolbar.querySelector<HTMLButtonElement>("[aria-label=Negrita]")!.disabled).toBe(true)
    expect(footer()).toBe("Preparando el editor…")
    // Cuenta lo que se ve, como el editor: «Cuero y suela» (13) + salto (1) + «uno» (3).
    expect(host.textContent).toContain("17 de 500")
  })

  it("al llegar, entrega el lugar al editor", async () => {
    await act(async () => root.render(<Harness loadEditor={async () => ({ default: Stub })} />))
    await flush()
    expect(host.querySelector("[data-testid=core]")).toBeTruthy()
    expect(preview()).toBeNull()
  })

  it("tocar para escribir pasa al campo simple con las marcas, con su id y su nombre", async () => {
    await act(async () => root.render(<Harness loadEditor={never} />))
    await act(async () => preview()!.focus())
    const field = host.querySelector<HTMLTextAreaElement>("textarea")!
    expect(field.value).toBe("*Cuero* y _suela_\n\n- uno")
    expect(field.id).toBe("descripcion")
    expect(field.getAttribute("aria-label")).toBe("Descripción")
    expect(document.activeElement).toBe(field)
    expect(footer()).toBe("Sin el editor, la negrita va entre asteriscos. Tu clienta la ve en negrita.")
  })

  it("si llega el editor mientras escribía, el foco pasa al editor", async () => {
    let arrive!: (module: { default: Core }) => void
    await act(async () => root.render(<Harness loadEditor={() => new Promise((resolve) => (arrive = resolve))} />))
    await act(async () => preview()!.focus())
    await act(async () => arrive({ default: Stub }))
    expect(host.querySelector("[data-testid=core]")?.getAttribute("data-take-focus")).toBe("true")
  })
})

describe("FormattedTextEditor si no baja", () => {
  it("reintenta solo y avisa; si el siguiente intento baja, llega el editor", async () => {
    const load = vi.fn<Loader>()
    load.mockRejectedValueOnce(new Error("sin señal")).mockResolvedValue({ default: Stub })
    await act(async () => root.render(<Harness loadEditor={load} />))
    await flush()
    expect(footer()).toContain("No cargó el editor. Lo intento de nuevo solo.")
    expect(footer()).toContain("Reintentar")
    await wait(1500)
    expect(load).toHaveBeenCalledTimes(2)
    expect(host.querySelector("[data-testid=core]")).toBeTruthy()
  })

  it("tras tres reintentos deja «Reintentar», que vuelve a pedir el editor", async () => {
    const load = vi.fn<Loader>()
    load.mockRejectedValue(new Error("sin señal"))
    await act(async () => root.render(<Harness loadEditor={load} />))
    await flush()
    for (const delay of [1500, 4000, 9000]) await wait(delay)
    expect(load).toHaveBeenCalledTimes(4)
    await wait(60_000)
    expect(load).toHaveBeenCalledTimes(4)
    expect(footer()).toContain("No cargó el editor.")
    expect(footer()).not.toContain("solo")
    load.mockResolvedValue({ default: Stub })
    const retry = [...host.querySelectorAll("button")].find((b) => b.textContent === "Reintentar")!
    await act(async () => retry.click())
    await flush()
    expect(load).toHaveBeenCalledTimes(5)
    expect(host.querySelector("[data-testid=core]")).toBeTruthy()
  })
})
