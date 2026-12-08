// @vitest-environment jsdom

import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

const navigate = vi.fn(async () => {})
vi.mock("@tanstack/react-router", () => ({ useNavigate: () => navigate }))
vi.mock("@tanstack/react-query", async (original) => ({
  ...(await original<typeof import("@tanstack/react-query")>()),
  useQueryClient: () => ({ invalidateQueries: async () => {} }),
  useQuery: () => ({ data: undefined, isError: false, isFetching: false }),
}))
vi.mock("./lib/account", () => ({
  authClient: { useSession: () => ({ data: { user: {} } }), updateUser: vi.fn(async () => ({})) },
  forgetToken: () => {},
}))
vi.mock("./account-chrome", () => ({
  AccountChrome: ({ children }: { children: unknown }) => children,
  useAdminAccess: () => ({ data: undefined }),
}))
vi.mock("./stores", () => ({ useMe: () => ({}) }))
const apiCalls: { path: string; body?: unknown }[] = []
let apiRespond: () => unknown = () => ({ store: { id: "tienda-1" } })
vi.mock("./lib/api", async (original) => ({
  ...(await original<typeof import("./lib/api")>()),
  api: vi.fn(async (path: string, init?: { body?: unknown }) => {
    apiCalls.push({ path, body: init?.body })
    return apiRespond()
  }),
}))

import { NewStoreWizard } from "./create-store"
import { ApiError } from "./lib/api"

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
  window.localStorage.clear()
  apiCalls.length = 0
  navigate.mockClear()
  apiRespond = () => ({ store: { id: "tienda-1" } })
})
afterEach(cleanup)

const me = {
  person: { userId: "u1", email: "c@x.pe", name: "Carmen Huanca" },
  stores: [],
  invitations: [],
}
const onStep = (n: number) =>
  waitFor(() => expect(screen.getAllByText(new RegExp(`Paso ${n} de 3`)).length).toBeGreaterThan(0))
const show = () => render(<NewStoreWizard me={me as never} />)

describe("Crea tu tienda", () => {
  it("sin nombre lo dice en su campo y no pasa de paso", async () => {
    show()
    await userEvent.click(screen.getByRole("button", { name: "Continuar" }))
    expect(await screen.findByText("Escribe el nombre de tu tienda")).toBeTruthy()
    expect(screen.getByLabelText("Nombre de tu tienda").getAttribute("aria-invalid")).toBe("true")
    expect(screen.queryAllByText(/Paso 2 de 3/)).toHaveLength(0)
  })

  it("el nombre propone la dirección y el borrador se guarda con su formato", async () => {
    show()
    await userEvent.type(screen.getByLabelText("Nombre de tu tienda"), "Tortas Carmen")
    await userEvent.click(screen.getByRole("button", { name: "Continuar" }))
    await onStep(2)
    expect(screen.getByLabelText("Dirección web de tu tienda")).toHaveProperty(
      "value",
      "tortascarmen",
    )
    const saved = JSON.parse(window.localStorage.getItem("gestoria.crear-tienda.u1") ?? "{}")
    expect(saved).toMatchObject({
      step: 1,
      name: "Tortas Carmen",
      link: "tortascarmen",
      country: "PE",
      currency: "PEN",
    })
  })

  it("si alguien tomó la dirección al crear, vuelve al paso 2 con el aviso", async () => {
    show()
    await userEvent.type(screen.getByLabelText("Nombre de tu tienda"), "Tortas Carmen")
    await userEvent.click(screen.getByRole("button", { name: "Continuar" }))
    await onStep(2)
    await userEvent.click(screen.getByRole("button", { name: "Continuar" }))
    await onStep(3)
    apiRespond = () => {
      throw new ApiError(409, "LINK_TAKEN", "Ya existe")
    }
    await userEvent.click(screen.getByRole("button", { name: "Crear mi tienda" }))
    expect(await screen.findByText(/Alguien tomó «tortascarmen»/)).toBeTruthy()
    await onStep(2)
  })

  it("si falla al crear lo dice junto al botón y el reintento no pierde lo escrito", async () => {
    show()
    await userEvent.type(screen.getByLabelText("Nombre de tu tienda"), "Tortas Carmen")
    await userEvent.click(screen.getByRole("button", { name: "Continuar" }))
    await onStep(2)
    await userEvent.click(screen.getByRole("button", { name: "Continuar" }))
    await onStep(3)
    apiRespond = () => {
      throw new ApiError(500, "X", "boom")
    }
    await userEvent.click(screen.getByRole("button", { name: "Crear mi tienda" }))
    expect(await screen.findByText(/No se pudo crear tu tienda/)).toBeTruthy()
    apiRespond = () => ({ store: { id: "tienda-1" } })
    await userEvent.click(screen.getByRole("button", { name: "Reintentar" }))
    await waitFor(() => expect(navigate).toHaveBeenCalled())
    expect(apiCalls.at(-1)?.body).toMatchObject({
      name: "Tortas Carmen",
      link: "tortascarmen",
      country: "PE",
      currency: "PEN",
    })
  })

  it("«Empezar de nuevo» conserva el nombre y los apellidos que la persona corrigió", async () => {
    window.localStorage.setItem(
      "gestoria.crear-tienda.u2",
      JSON.stringify({
        step: 1,
        name: "Tortas",
        link: "tortas",
        linkEdited: false,
        country: "PE",
        currency: "PEN",
        currencyEdited: false,
        firstName: "A",
        lastName: "B",
      }),
    )
    render(
      <NewStoreWizard
        me={{ ...me, person: { userId: "u2", email: "c@x.pe", name: "" } } as never}
      />,
    )
    await onStep(2)
    await userEvent.click(screen.getByRole("button", { name: /1\. Tienda/ }))
    await onStep(1)
    await userEvent.clear(screen.getByLabelText("Tu nombre"))
    await userEvent.type(screen.getByLabelText("Tu nombre"), "Ana")
    await userEvent.click(screen.getByRole("button", { name: "Continuar" }))
    await onStep(2)
    await userEvent.click(screen.getByRole("button", { name: "Empezar de nuevo" }))
    await onStep(1)
    expect(screen.getByLabelText("Tu nombre")).toHaveProperty("value", "Ana")
    expect(screen.getByLabelText("Nombre de tu tienda")).toHaveProperty("value", "")
  })
})
