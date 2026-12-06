// @vitest-environment jsdom

/**
 * Lo que no salió del periodontograma: si cae el internet y el wifi sigue, el navegador no manda
 * «online» (QA del 28 nov), así que se reintenta solo; y mientras algo no esté guardado, cerrar o
 * recargar la pestaña avisa. Nada se guarda en el equipo.
 */
import { ApiError } from "@clinics/clinic-app/lib/api"
import { emptyPeriodontalTooth } from "@clinics/dental"
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { createMemoryHistory, createRootRoute, createRouter, RouterProvider } from "@tanstack/react-router"
import { act } from "react"
import { createRoot, type Root } from "react-dom/client"
import { afterEach, beforeEach, expect, it, vi } from "vitest"
import { type PeriodontalChart, toothSaveBody } from "../../../lib/dental/periodontal"
import { PeriodontalCapture } from "./periodontal-capture"

const save = vi.hoisted(() => vi.fn())
vi.mock("../../../lib/dental/periodontal", async (original) => ({
  ...(await original<typeof import("../../../lib/dental/periodontal")>()),
  savePeriodontalTooth: save,
}))

const chart = {
  id: "c1",
  expectedTeeth: [17, 16],
  implantTeeth: [],
  teeth: [emptyPeriodontalTooth(17), emptyPeriodontalTooth(16)],
} as unknown as PeriodontalChart

/** Si el navegador preguntaría al recargar o cerrar la pestaña. */
function asksBeforeUnload(): boolean {
  const event = new Event("beforeunload", { cancelable: true })
  window.dispatchEvent(event)
  return event.defaultPrevented
}

// Sin biblioteca de pruebas en la app: se monta con React y se mira el documento.
let mounted: Root | null = null
const wait = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)))
const says = (words: string) => document.body.textContent?.includes(words) ?? false

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true)
  vi.useFakeTimers()
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} })
  // jsdom no anima: el área con desplazamiento lo pregunta.
  Element.prototype.getAnimations = () => []
})
afterEach(() => {
  act(() => mounted?.unmount())
  document.body.innerHTML = ""
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** Monta el sondaje y devuelve el primer campo de la 17. */
async function mountCapture(): Promise<Element> {
  const root = createRootRoute({ component: () => <PeriodontalCapture patientId="p1" chart={chart} open onClose={() => {}} /> })
  const router = createRouter({ routeTree: root, history: createMemoryHistory({ initialEntries: ["/"] }) })
  const host = document.body.appendChild(document.createElement("div"))
  mounted = createRoot(host)
  await act(async () =>
    mounted!.render(
      <QueryClientProvider client={new QueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>,
    ),
  )
  await wait(100)
  return document.querySelector('[aria-label="Pieza 17, por fuera, distal, profundidad"]')!
}

it("lo que no salió se reintenta solo, sin el evento «online», y avisa al recargar mientras falte", async () => {
  let internet = false
  save.mockImplementation(async (_patient: string, _chart: string, toothNumber: number, body: object) => {
    if (!internet) throw new TypeError("Failed to fetch")
    return { data: { ...emptyPeriodontalTooth(toothNumber), ...body } }
  })
  const field = await mountCapture()
  expect(asksBeforeUnload()).toBe(false)

  await act(async () => void field.dispatchEvent(new KeyboardEvent("keydown", { key: "4", bubbles: true })))
  // Ya antes de que salga el primer intento, recargar perdería la cifra.
  expect(asksBeforeUnload()).toBe(true)
  await wait(1000)
  expect(says("Sin conexión: se guarda al volver")).toBe(true)
  expect(asksBeforeUnload()).toBe(true)

  // Sigue sin salir: vuelve a intentarlo y no lo da por guardado.
  const tries = save.mock.calls.length
  await wait(11_000)
  expect(save.mock.calls.length).toBeGreaterThan(tries)
  expect(says("Sin conexión: se guarda al volver")).toBe(true)

  internet = true
  await wait(6000)
  expect(says("Sin conexión")).toBe(false)
  expect(says("Guardado")).toBe(true)
  expect(asksBeforeUnload()).toBe(false)
  const sent = save.mock.calls.length
  await wait(15_000)
  expect(save.mock.calls.length).toBe(sent)
})

it("si se corta la respuesta y se sigue sondeando la misma pieza, no se toma por otra pestaña", async () => {
  // El servidor de mentira guarda como el de verdad: solo acepta lo que parte de lo guardado o ya es eso.
  let stored = JSON.stringify(toothSaveBody(emptyPeriodontalTooth(17)))
  let loseResponse = true
  save.mockImplementation(async (_patient: string, _chart: string, toothNumber: number, { base, ...sent }: { base: object }) => {
    const next = JSON.stringify(sent)
    if (stored !== JSON.stringify(base) && stored !== next) {
      throw new ApiError(409, { code: "STALE_DRAFT", message: "otra pestaña la guardó" })
    }
    stored = next
    if (loseResponse) {
      loseResponse = false
      throw new TypeError("Failed to fetch")
    }
    return { data: { ...emptyPeriodontalTooth(toothNumber), ...sent } }
  })
  const field = await mountCapture()
  const press = (key: string) => act(async () => void field.dispatchEvent(new KeyboardEvent("keydown", { key, bubbles: true })))

  await press("4")
  await wait(1000)
  expect(says("Sin conexión: se guarda al volver")).toBe(true)
  // La segunda cifra, antes del reintento: lo guardado ya no es la base que esta pantalla conoce.
  await press("5")
  await wait(12_000)
  expect(says("otra pestaña")).toBe(false)
  expect(says("Guardado")).toBe(true)
  expect(JSON.parse(stored).probingDepth.filter((value: number | null) => value !== null).sort()).toEqual([4, 5])
})
