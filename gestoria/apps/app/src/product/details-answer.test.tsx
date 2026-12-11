// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { ApiError } from "../lib/api"
import type { Sheet, SheetQuestion } from "../lib/product"

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const world = vi.hoisted(() => ({
  edit: true,
  questions: [] as SheetQuestion[],
  calls: [] as { url: string; method: string; body?: unknown }[],
  answer: (_body: unknown): Promise<unknown> => Promise.resolve({}),
  toasts: [] as string[],
  guard: { dirty: false, lost: null as string | null },
}))

vi.mock("../lib/api", async (importOriginal) => {
  const original = await importOriginal<typeof import("../lib/api")>()
  return {
    ...original,
    api: vi.fn(async (url: string, options?: { method?: string; body?: unknown }) => {
      world.calls.push({ url, method: options?.method ?? "GET", body: options?.body })
      if (url.includes("/questions/") && url.endsWith("/answer")) return world.answer(options?.body)
      return {}
    }),
  }
})
vi.mock("@shared/ui", async (importOriginal) => {
  const original = await importOriginal<typeof import("@shared/ui")>()
  return {
    ...original,
    toast: Object.assign((m: string) => world.toasts.push(m), {
      success: (m: string) => world.toasts.push(m),
      error: (m: string) => world.toasts.push(`error: ${m}`),
    }),
  }
})
vi.mock("./context", () => ({
  useProductSheetContext: () => ({
    sheet: { id: "p1", questions: world.questions },
    store: { id: "tienda-1", permissions: ["sales.handle", "configuracion"] },
    edit: world.edit,
  }),
}))
// El aviso de salir es del router: aquí se mira solo lo que le dice la pantalla.
vi.mock("../lib/draft-guard", () => ({
  DraftGuard: (props: { dirty: boolean; lost?: string | null }) => {
    world.guard = { dirty: props.dirty, lost: props.lost ?? null }
    return <div data-testid="guard" data-dirty={String(props.dirty)} />
  },
}))
vi.mock("./ai", () => ({
  DataProposal: () => null,
  IndustryProposal: () => null,
  NewTypeProposal: () => null,
}))
vi.mock("./warranty", () => ({ WarrantyLine: () => null }))
vi.mock("./short-text", () => ({ ShortText: () => null }))

import { Questions } from "./details"

const question = (id: string, text: string): SheetQuestion => ({
  id,
  question: text,
  conversationId: null,
  askedBy: "Sofi",
  askedAt: "2026-12-01T10:00:00Z",
  answer: null,
  answeredBy: null,
  answeredAt: null,
  saveRequested: false,
  savedBy: null,
  savedAt: null,
})

beforeAll(() => {
  if (!window.matchMedia)
    window.matchMedia = ((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia
  if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = () => {}
})

beforeEach(() => {
  world.edit = true
  world.calls = []
  world.toasts = []
  world.questions = [question("q1", "¿Es apta para lluvia?"), question("q2", "¿Viene en caja?")]
  world.answer = async () => ({ product: { id: "p1", questions: [] } })
})
afterEach(cleanup)

function show() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(
    <QueryClientProvider client={client}>
      <Questions />
    </QueryClientProvider>,
  )
  return view
}
// El campo es el editor con formato: baja aparte, así que se espera a que esté (no al campo simple).
// ProseMirror (el editor con formato) mide la selección; jsdom no mide nada.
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

const box = async (text: string) => {
  const name = `Tu respuesta a «${text}»`
  // Con toda la batería corriendo, el editor puede tardar más que el segundo por defecto.
  return waitFor(
    () => {
      const field = screen.getByRole("textbox", { name })
      expect(field.getAttribute("contenteditable")).toBe("true")
      return field
    },
    { timeout: 8000 },
  )
}
const answers = () => world.calls.filter((c) => c.url.endsWith("/answer"))

describe("«Lo que Sofi no supo»: responder desde la ficha", () => {
  it("guarda la respuesta en la ficha con save:true y lo dice", async () => {
    const u = userEvent.setup()
    show()
    await u.type(await box("¿Es apta para lluvia?"), "  Sí, es impermeable  ")
    await u.click(screen.getAllByRole("button", { name: "Guardar en la ficha" })[0]!)
    await waitFor(() => expect(answers()).toHaveLength(1))
    expect(answers()[0]!.url).toBe("/api/stores/tienda-1/questions/q1/answer")
    expect(answers()[0]!.body).toEqual({ answer: "Sí, es impermeable", save: true })
    await waitFor(() => expect(world.toasts).toContain("Guardado en la ficha: Sofi ya lo sabe"))
  })

  it("quien no cambia la ficha propone: el rótulo y el aviso son otros", async () => {
    const u = userEvent.setup()
    world.edit = false
    show()
    await u.type(await box("¿Viene en caja?"), "Sí")
    await u.click(screen.getAllByRole("button", { name: "Proponer la respuesta" })[1]!)
    await waitFor(() => expect(answers()).toHaveLength(1))
    expect(answers()[0]!.body).toEqual({ answer: "Sí", save: true })
    await waitFor(() => expect(world.toasts).toContain("Propuesta enviada: la guarda el Dueño"))
  })

  it("nunca envía sola: escribir no manda nada", async () => {
    const u = userEvent.setup()
    show()
    await u.type(await box("¿Es apta para lluvia?"), "Sí")
    expect(answers()).toHaveLength(0)
  })

  it("sin respuesta no envía; el aviso de salir solo cuenta lo escrito, por pregunta", async () => {
    const u = userEvent.setup()
    show()
    expect(screen.getByTestId("guard").dataset.dirty).toBe("false")
    await u.type(await box("¿Es apta para lluvia?"), "Sí")
    await waitFor(() => expect(screen.getByTestId("guard").dataset.dirty).toBe("true"))
    expect(world.guard.lost).toBe("Tu respuesta a «¿Es apta para lluvia?» todavía no se guardó.")
    await u.type(await box("¿Viene en caja?"), "No")
    await waitFor(() =>
      expect(world.guard.lost).toBe(
        "Tus respuestas a lo que Sofi no supo todavía no se guardaron.",
      ),
    )
    expect(answers()).toHaveLength(0)
  })

  it("lo escrito a una pregunta no se pierde cuando otra se contesta", async () => {
    const u = userEvent.setup()
    show()
    await u.type(await box("¿Viene en caja?"), "Borrador")
    await u.type(await box("¿Es apta para lluvia?"), "Sí")
    await u.click(screen.getAllByRole("button", { name: "Guardar en la ficha" })[0]!)
    await waitFor(() => expect(answers()).toHaveLength(1))
    expect((await box("¿Viene en caja?")).textContent).toBe("Borrador")
  })
})

describe("«Lo que Sofi no supo»: lo que falla se dice en su campo", () => {
  it("una respuesta vacía lo dice bajo su caja y no envía", async () => {
    const u = userEvent.setup()
    show()
    await u.click(screen.getAllByRole("button", { name: "Guardar en la ficha" })[0]!)
    expect(await screen.findByText("Escribe tu respuesta.")).toBeTruthy()
    expect((await box("¿Es apta para lluvia?")).getAttribute("aria-invalid")).toBe("true")
    expect(answers()).toHaveLength(0)
  })

  it("si el servidor la rechaza, lo dice junto a la respuesta y conserva lo escrito", async () => {
    const u = userEvent.setup()
    world.answer = async () => {
      throw new ApiError(400, "INVALID", "La respuesta no puede decir precios.", {
        answer: "La respuesta no puede decir precios.",
      })
    }
    show()
    await u.type(await box("¿Es apta para lluvia?"), "Cuesta 50")
    await u.click(screen.getAllByRole("button", { name: "Guardar en la ficha" })[0]!)
    expect(await screen.findByText("La respuesta no puede decir precios.")).toBeTruthy()
    expect((await box("¿Es apta para lluvia?")).textContent).toBe("Cuesta 50")
    expect(world.toasts.some((t) => t.startsWith("error"))).toBe(false)
  })

  it("un doble toque envía una sola vez", async () => {
    const u = userEvent.setup()
    let finish: () => void = () => {}
    world.answer = () =>
      new Promise((resolve) => {
        finish = () => resolve({ product: { id: "p1", questions: [] } })
      })
    show()
    await u.type(await box("¿Es apta para lluvia?"), "Sí")
    const button = screen.getAllByRole("button", { name: "Guardar en la ficha" })[0]!
    await u.click(button)
    await u.click(button)
    await waitFor(() => expect(answers()).toHaveLength(1))
    finish()
    await waitFor(() => expect(world.toasts).toContain("Guardado en la ficha: Sofi ya lo sabe"))
    expect(answers()).toHaveLength(1)
  })
})
