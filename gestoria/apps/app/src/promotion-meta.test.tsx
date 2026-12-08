// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const calls: { path: string; method: string }[] = []
let respond: (path: string, method: string) => unknown = () => ({})

vi.mock("./lib/api", () => ({
  api: vi.fn(async (path: string, options?: { method?: string }) => {
    const method = options?.method ?? "GET"
    calls.push({ path, method })
    return respond(path, method)
  }),
}))
vi.mock("./stores", () => ({ useStoreContext: () => ({ store: { id: "s1", currency: "PEN" } }) }))

import { AdPanel, PublishPanel } from "./promotion-meta"

beforeAll(() => {
  if (!window.matchMedia)
    window.matchMedia = (() => ({
      matches: false,
      addEventListener: () => {},
      removeEventListener: () => {},
    })) as unknown as typeof window.matchMedia
  if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = () => {}
})
beforeEach(() => {
  calls.length = 0
})
afterEach(cleanup)

const post = (network: "facebook" | "instagram") => ({
  id: `old-${network}`,
  network,
  state: "published" as const,
  text: "Promo",
  photoIds: [],
  scheduledAt: null,
  publishedAt: null,
  permalink: null,
  error: null,
  insights: null,
  insightsAt: null,
  stats: null,
})

const data = {
  promotion: { id: "pr1", name: "Promo", endsAt: "2999-12-31T00:00:00.000Z", over: false },
  currency: "PEN",
  availability: {
    connected: true,
    facebookPublish: true,
    instagramPublish: true,
    ads: true,
    adAccountId: "act_1",
    missing: [],
  },
  draft: {
    text: "Dos por uno",
    link: "https://tienda.gestoria.pe/promo",
    photos: [{ id: "ph1", productName: "Sandalia", url: null }],
  },
  posts: [post("facebook")],
  ad: null,
  canAdvertise: true,
  openAd: false,
  balance: null,
}

const count = (path: string) => calls.filter((c) => c.path.endsWith(path)).length

describe("publicar en redes", () => {
  it("si una red falla, reintentar manda solo la que falta", async () => {
    let instagramPublishes = 0
    respond = (path) => {
      if (path.endsWith("/posts"))
        return {
          post: { id: calls.filter((c) => c.path.endsWith("/posts")).length === 1 ? "f1" : "i1" },
        }
      if (path.endsWith("/posts/i1/publish") && ++instagramPublishes === 1)
        throw new Error("Instagram no respondió")
      return {}
    }
    const done = vi.fn()
    render(
      <PublishPanel
        data={data}
        storeName="Tienda"
        path="/m"
        busy={false}
        onDone={done}
        onChange={() => {}}
      />,
    )
    await userEvent.click(screen.getByRole("button", { name: "Publicar ahora" }))
    expect(await screen.findByText(/Ya salió en Facebook\. No salió en Instagram/)).toBeTruthy()
    expect(done).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole("button", { name: "Publicar ahora" }))
    await waitFor(() => expect(done).toHaveBeenCalled())
    expect(count("/posts")).toBe(2)
    expect(count("/posts/f1/publish")).toBe(1)
    expect(count("/posts/i1/publish")).toBe(2)
  })

  it("sin texto lo dice en su campo y no manda nada", async () => {
    render(
      <PublishPanel
        data={data}
        storeName="Tienda"
        path="/m"
        busy={false}
        onDone={() => {}}
        onChange={() => {}}
      />,
    )
    await userEvent.clear(screen.getByRole("textbox", { name: "Texto de la publicación" }))
    await userEvent.click(screen.getByRole("button", { name: "Publicar ahora" }))
    expect(await screen.findByText("Escribe el texto de la publicación.")).toBeTruthy()
    expect(calls).toEqual([])
  })
})

describe("crear un anuncio", () => {
  const fill = async () => {
    await userEvent.type(screen.getByLabelText("Presupuesto total"), "60")
  }

  it("si el envío a Meta falla, reintentar no crea otro anuncio", async () => {
    let submits = 0
    respond = (path) => {
      if (path.endsWith("/ads")) return { ad: { id: "a1" } }
      if (path.endsWith("/ads/a1/submit") && ++submits === 1) throw new Error("Meta rechazó")
      return {}
    }
    const done = vi.fn()
    render(
      <AdPanel
        data={data}
        storeName="Tienda"
        currency="PEN"
        path="/m"
        onDone={done}
        onChange={() => {}}
      />,
    )
    await fill()
    await userEvent.click(screen.getByRole("button", { name: "Enviar a Meta" }))
    expect(await screen.findByText("Meta rechazó")).toBeTruthy()
    await userEvent.click(screen.getByRole("button", { name: "Enviar a Meta" }))
    await waitFor(() => expect(done).toHaveBeenCalled())
    expect(count("/ads")).toBe(1)
    expect(count("/ads/a1/submit")).toBe(2)
  })

  it("una edad vacía o con texto se dice en su campo y no manda 0 ni NaN", async () => {
    render(
      <AdPanel
        data={data}
        storeName="Tienda"
        currency="PEN"
        path="/m"
        onDone={() => {}}
        onChange={() => {}}
      />,
    )
    await fill()
    await userEvent.clear(screen.getByLabelText("Edad desde"))
    await userEvent.click(screen.getByRole("button", { name: "Enviar a Meta" }))
    expect(await screen.findAllByText(/Escribe la edad con números/)).not.toHaveLength(0)
    expect(screen.getByLabelText("Edad desde").getAttribute("aria-invalid")).toBe("true")
    await userEvent.type(screen.getByLabelText("Edad desde"), "abc")
    await userEvent.click(screen.getByRole("button", { name: "Enviar a Meta" }))
    expect(calls).toEqual([])
  })

  it("sin presupuesto lo dice en su campo", async () => {
    render(
      <AdPanel
        data={data}
        storeName="Tienda"
        currency="PEN"
        path="/m"
        onDone={() => {}}
        onChange={() => {}}
      />,
    )
    await userEvent.click(screen.getByRole("button", { name: "Guardar sin enviar" }))
    expect(await screen.findByText(/por ejemplo 60.00/)).toBeTruthy()
    expect(calls).toEqual([])
  })
})
