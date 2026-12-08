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

const view = (
  over: Partial<Parameters<typeof PublishPanel>[0]> = {},
): Parameters<typeof PublishPanel>[0] => ({
  data,
  storeName: "Tienda",
  path: "/m",
  busy: false,
  onDone: () => {},
  onChange: () => {},
  ...over,
})

/** El servidor responde 200 con el estado de cada publicación: `states[red]` es lo que dejó Meta. */
function meta(states: Record<string, (attempt: number) => { state: string; error?: string }>) {
  const attempts: Record<string, number> = {}
  respond = (path) => {
    if (path.endsWith("/posts")) {
      const network = calls.filter((c) => c.path.endsWith("/posts")).length === 1 ? "f" : "i"
      return { post: { id: `${network}1`, state: "draft" } }
    }
    const id = /\/posts\/([fi])1\/publish/.exec(path)?.[1]
    if (id) {
      attempts[id] = (attempts[id] ?? 0) + 1
      const out = states[id]?.(attempts[id])
      return { post: { error: null, ...out } }
    }
    return {}
  }
}

describe("publicar en redes", () => {
  it("si una red falla, reintentar manda solo la que falta y dice que la otra ya salió", async () => {
    meta({
      f: () => ({ state: "published" }),
      i: (n) =>
        n === 1 ? { state: "failed", error: "Instagram no respondió" } : { state: "published" },
    })
    const done = vi.fn()
    render(<PublishPanel {...view({ onDone: done })} />)
    await userEvent.click(screen.getByRole("button", { name: "Publicar ahora" }))
    expect(await screen.findByText(/Instagram: Instagram no respondió/)).toBeTruthy()
    expect(screen.getByText("Ya salió en Facebook: no se vuelve a enviar.")).toBeTruthy()
    expect(done).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole("button", { name: "Publicar ahora" }))
    await waitFor(() => expect(done).toHaveBeenCalled())
    expect(count("/posts")).toBe(2)
    expect(count("/posts/f1/publish")).toBe(1)
    expect(count("/posts/i1/publish")).toBe(2)
  })

  it("un 200 con la publicación «failed» no es un éxito: dice el motivo y se puede reintentar", async () => {
    meta({
      f: (n) =>
        n === 1 ? { state: "failed", error: "Meta rechazó la foto" } : { state: "published" },
      i: () => ({ state: "published" }),
    })
    const done = vi.fn()
    render(<PublishPanel {...view({ onDone: done })} />)
    await userEvent.click(screen.getByRole("button", { name: "Publicar ahora" }))
    expect(await screen.findByText(/Facebook: Meta rechazó la foto/)).toBeTruthy()
    expect(done).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole("button", { name: "Publicar ahora" }))
    await waitFor(() => expect(done).toHaveBeenCalled())
    expect(count("/posts/f1/publish")).toBe(2)
    expect(count("/posts")).toBe(2)
  })

  it("una red en duda no bloquea el éxito de la otra ni impide cerrar", async () => {
    meta({
      f: () => ({ state: "unknown", error: "sin respuesta" }),
      i: () => ({ state: "published" }),
    })
    const done = vi.fn()
    const changed = vi.fn()
    render(<PublishPanel {...view({ onDone: done, onChange: changed })} />)
    await userEvent.click(screen.getByRole("button", { name: "Publicar ahora" }))
    await waitFor(() => expect(done).toHaveBeenCalled())
    expect(changed).toHaveBeenCalled()
  })

  it("una red en duda no se reenvía, y al resolverla en la lista vuelve a poder enviarse", async () => {
    meta({
      f: (n) => (n === 1 ? { state: "unknown" } : { state: "published" }),
      i: () => ({ state: "failed", error: "No salió" }),
    })
    const done = vi.fn()
    const { rerender } = render(<PublishPanel {...view({ onDone: done })} />)
    await userEvent.click(screen.getByRole("button", { name: "Publicar ahora" }))
    expect(await screen.findByText(/Instagram: No salió/)).toBeTruthy()
    expect(screen.getByText(/Facebook está en duda/)).toBeTruthy()
    await userEvent.click(screen.getByRole("button", { name: "Publicar ahora" }))
    await screen.findByText(/Instagram: No salió/)
    expect(count("/posts/f1/publish")).toBe(1)
    // La persona dice en la lista que no salió: Facebook queda en borrador y vuelve a enviarse.
    rerender(
      <PublishPanel
        {...view({
          onDone: done,
          data: { ...data, posts: [{ ...post("facebook"), id: "f1", state: "draft" }] },
        })}
      />,
    )
    expect(screen.queryByText(/Facebook está en duda/)).toBeNull()
    await userEvent.click(screen.getByRole("button", { name: "Publicar ahora" }))
    await waitFor(() => expect(count("/posts/f1/publish")).toBe(2))
  })

  it("pasar a «Programar» después de un éxito parcial no salta en silencio la red que ya salió", async () => {
    meta({ f: () => ({ state: "published" }), i: () => ({ state: "failed", error: "No salió" }) })
    render(<PublishPanel {...view()} />)
    await userEvent.click(screen.getByRole("button", { name: "Publicar ahora" }))
    expect(await screen.findByText("Ya salió en Facebook: no se vuelve a enviar.")).toBeTruthy()
    await userEvent.click(screen.getByRole("button", { name: "Programar…" }))
    expect(screen.getByText("Ya salió en Facebook: no se vuelve a enviar.")).toBeTruthy()
  })

  it("sin texto lo dice en su campo y no manda nada", async () => {
    render(<PublishPanel {...view()} />)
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
      return { ad: { state: "in_review", error: null } }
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

  const panel = (done = () => {}) => (
    <AdPanel
      data={data}
      storeName="Tienda"
      currency="PEN"
      path="/m"
      onDone={done}
      onChange={() => {}}
    />
  )

  it("un 200 con el anuncio «rejected» no es un éxito: dice el motivo y se puede reintentar", async () => {
    let submits = 0
    respond = (path) => {
      if (path.endsWith("/ads")) return { ad: { id: "a1" } }
      return ++submits === 1
        ? { ad: { state: "rejected", error: "Meta rechazó el anuncio (código 100)." } }
        : { ad: { state: "in_review", error: null } }
    }
    const done = vi.fn()
    render(panel(done))
    await fill()
    await userEvent.click(screen.getByRole("button", { name: "Enviar a Meta" }))
    expect(await screen.findByText("Meta rechazó el anuncio (código 100).")).toBeTruthy()
    expect(done).not.toHaveBeenCalled()
    await userEvent.click(screen.getByRole("button", { name: "Enviar a Meta" }))
    await waitFor(() => expect(done).toHaveBeenCalled())
    expect(count("/ads")).toBe(1)
    expect(count("/ads/a1/submit")).toBe(2)
  })

  it("un 200 con el anuncio «unknown» queda en duda y no se reenvía a ciegas", async () => {
    respond = (path) =>
      path.endsWith("/ads")
        ? { ad: { id: "a1" } }
        : { ad: { state: "unknown", error: "Meta no respondió al crear el anuncio." } }
    const done = vi.fn()
    render(panel(done))
    await fill()
    await userEvent.click(screen.getByRole("button", { name: "Enviar a Meta" }))
    expect(await screen.findByText("Meta no respondió al crear el anuncio.")).toBeTruthy()
    await userEvent.click(screen.getByRole("button", { name: "Enviar a Meta" }))
    expect(await screen.findByText(/No sabemos si Meta recibió el anuncio/)).toBeTruthy()
    expect(count("/ads/a1/submit")).toBe(1)
    expect(done).not.toHaveBeenCalled()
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
