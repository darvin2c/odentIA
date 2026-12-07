// @vitest-environment jsdom
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { toast } from "sonner"
import { afterEach, beforeEach, expect, it } from "vitest"
import { Toaster } from "./sonner"

/** El botón de un aviso («Recargar», «Deshacer») mide 44 px con el dedo: lo dice su clase `touch:`. */
;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true

let host: HTMLDivElement
let root: Root

beforeEach(() => {
  // jsdom no trae `matchMedia`, y Sonner lo usa para el tema.
  window.matchMedia ??= ((query: string) =>
    ({ matches: false, media: query, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }) as unknown as MediaQueryList)
  host = document.createElement("div")
  document.body.append(host)
  root = createRoot(host)
})

afterEach(() => {
  act(() => root.unmount())
  host.remove()
})

it("el botón de un aviso mide 44 px con el dedo", async () => {
  await act(async () => root.render(<Toaster />))
  await act(async () => {
    toast("Hay una versión nueva", { action: { label: "Recargar", onClick: () => {} } })
    await new Promise((resolve) => setTimeout(resolve, 0))
  })
  const button = [...document.querySelectorAll("button")].find((b) => b.textContent === "Recargar")
  expect(button?.className).toContain("touch:h-11!")
})
