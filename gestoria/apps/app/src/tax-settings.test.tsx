// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { ApiError } from "./lib/api"
import { TaxSettingsPage } from "./tax-settings"

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

/** Lo que responde el servidor de la tienda: cada prueba lo ajusta. */
const server = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  calls: [] as { path: string; method: string; body: unknown }[],
  /** Respuesta propia por método y ruta (para fallar a propósito). */
  fail: null as null | ((call: { path: string; method: string; body: unknown }) => unknown),
}))

vi.mock("./lib/api", async (original) => ({
  ...(await original<typeof import("./lib/api")>()),
  api: vi.fn(async (path: string, init: { method?: string; body?: unknown } = {}) => {
    const call = { path, method: init.method ?? "GET", body: init.body }
    server.calls.push(call)
    if (call.method === "GET" && path.endsWith("/settings/tax")) return { ...server.settings }
    if (call.method === "GET" && path.endsWith("/details"))
      return { details: { tax: { taxId: "20123456789", invoiceBlock: null, issuesInvoices: false } } }
    server.fail?.(call)
    if (call.method === "PATCH" && path.endsWith("/settings/tax"))
      server.settings = { ...server.settings, ...(init.body as object) }
    return {}
  }),
}))
vi.mock("./stores", () => ({
  useStoreContext: () => ({
    store: { id: "tienda-1", name: "Tienda", country: "PE", role: "owner", permissions: ["settings"] },
  }),
}))
vi.mock("./integrations-crumb", () => ({ IntegrationsCrumb: () => null }))
vi.mock("@tanstack/react-router", () => ({
  Link: ({ children }: { children: React.ReactNode }) => <a href="/">{children}</a>,
}))

beforeAll(() => {
  window.matchMedia = (() => ({
    matches: true,
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia
  if (!window.ResizeObserver)
    window.ResizeObserver = class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof window.ResizeObserver
  if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = () => {}
})

beforeEach(() => {
  server.calls = []
  server.fail = null
  server.settings = {
    receiptSeries: "B001",
    invoiceSeries: "F001",
    creditReceiptSeries: "BC01",
    creditInvoiceSeries: "FC01",
    issueAutomatically: true,
    available: true,
    enabledSince: null,
    liveSince: null,
    firstLiveAccepted: false,
    certificateExpiresAt: null,
    solUser: null,
    seriesLocked: false,
    problem: null,
  }
})

afterEach(cleanup)

async function open() {
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <TaxSettingsPage />
    </QueryClientProvider>,
  )
  await screen.findByRole("textbox", { name: "Boletas" })
}
const patches = () => server.calls.filter((c) => c.method === "PATCH" && c.path.endsWith("/settings/tax"))
const series = (label: string) => screen.getByRole("textbox", { name: label }) as HTMLInputElement

describe("Numeración y «Cuándo sale»: se guardan solas", () => {
  it("guarda una sola vez al salir del campo, limpia y pasa a mayúsculas", async () => {
    await open()
    const input = series("Boletas")
    await userEvent.clear(input)
    await userEvent.type(input, " b02")
    expect(patches()).toHaveLength(0)
    await userEvent.tab()
    await waitFor(() => expect(patches()).toHaveLength(1))
    expect(patches()[0]?.body).toEqual({ receiptSeries: "B02" })
    // Volver a pasar por el campo sin cambiarlo no guarda otra vez.
    await userEvent.click(series("Boletas"))
    await userEvent.tab()
    await waitFor(() => expect(series("Boletas").value).toBe("B02"))
    expect(patches()).toHaveLength(1)
  })

  it("sin cambios no guarda nada", async () => {
    await open()
    await userEvent.click(series("Facturas"))
    await userEvent.tab()
    expect(patches()).toHaveLength(0)
  })

  it("guarda cada serie en el orden en que se sale de ella", async () => {
    await open()
    await userEvent.clear(series("Boletas"))
    await userEvent.type(series("Boletas"), "B009")
    await userEvent.clear(series("Facturas"))
    await userEvent.type(series("Facturas"), "F009")
    await userEvent.tab()
    await waitFor(() => expect(patches()).toHaveLength(2))
    expect(patches().map((c) => c.body)).toEqual([{ receiptSeries: "B009" }, { invoiceSeries: "F009" }])
  })

  it("con la numeración bloqueada no se edita", async () => {
    server.settings.seriesLocked = true
    await open()
    expect(series("Boletas").disabled).toBe(true)
  })

  it("«Cuándo sale» guarda al tocar y deja elegido lo guardado", async () => {
    await open()
    await userEvent.click(screen.getByRole("radio", { name: "Cuando yo la emita" }))
    await waitFor(() => expect(patches()).toHaveLength(1))
    expect(patches()[0]?.body).toEqual({ issueAutomatically: false })
    await waitFor(() =>
      expect((screen.getByRole("radio", { name: "Cuando yo la emita" }) as HTMLInputElement).checked).toBe(true),
    )
  })

  it("si el servidor rechaza una serie, lo dice en su campo y no la da por guardada", async () => {
    server.fail = (call) => {
      if (call.method === "PATCH")
        throw new ApiError(400, "INVALID", "Revisa los datos.", {
          receiptSeries: "La serie de boletas empieza con B y tiene 4 caracteres.",
        })
    }
    await open()
    await userEvent.clear(series("Boletas"))
    await userEvent.type(series("Boletas"), "X001")
    await userEvent.tab()
    expect(await screen.findByText(/empieza con B y tiene 4 caracteres/)).toBeTruthy()
    expect(series("Boletas").getAttribute("aria-invalid")).toBe("true")
  })
})

function certificate(size = 20, name = "firma.pfx") {
  return new File([new Uint8Array(size).fill(65)], name, { type: "application/x-pkcs12" })
}
const base64Of = (size: number) => btoa("A".repeat(size))
const credentialCalls = () => server.calls.filter((c) => c.path.endsWith("/settings/tax/credentials"))

describe("Tus claves de SUNAT", () => {
  async function fill() {
    await userEvent.upload(screen.getByLabelText("Elegir el certificado"), certificate())
    await userEvent.type(screen.getByLabelText("Contraseña del certificado"), "cert-secreta")
    await userEvent.type(screen.getByLabelText(/Usuario secundario/), "MODDATOS")
    await userEvent.type(screen.getByLabelText(/^Clave/), "sol-secreta")
  }

  it("sin nada no envía; con todo manda el certificado y las claves solo en el cuerpo", async () => {
    await open()
    await userEvent.click(screen.getByRole("button", { name: "Guardar y revisar" }))
    expect(credentialCalls()).toHaveLength(0)
    await fill()
    await userEvent.type(screen.getByLabelText(/Ubigeo fiscal/), "150101")
    // jsdom no reconoce un archivo elegido con `required`: se envía el formulario directo.
    fireEvent.submit(screen.getByRole("button", { name: "Guardar y revisar" }).closest("form") as HTMLFormElement)
    await waitFor(() => expect(credentialCalls()).toHaveLength(1))
    const call = credentialCalls()[0]
    expect(call?.method).toBe("PUT")
    expect(call?.path).toBe("/api/stores/tienda-1/settings/tax/credentials")
    expect(call?.body).toEqual({
      pfx: base64Of(20),
      certificatePassword: "cert-secreta",
      solUser: "MODDATOS",
      solPassword: "sol-secreta",
      ubigeo: "150101",
    })
    // Nada de eso queda en el navegador.
    expect(JSON.stringify({ ...localStorage })).not.toMatch(/secreta|pfx/)
    expect(JSON.stringify({ ...sessionStorage })).not.toMatch(/secreta|pfx/)
    // Tras guardar se limpia el formulario.
    await waitFor(() =>
      expect((screen.getByLabelText(/^Clave/) as HTMLInputElement).value).toBe(""),
    )
    expect(screen.queryByText("firma.pfx")).toBeNull()
  })

  it("lo que falta o no vale se dice en su campo, sin validar con el navegador", async () => {
    await open()
    await userEvent.click(screen.getByRole("button", { name: "Guardar y revisar" }))
    expect(await screen.findByText("Elige un certificado .pfx de hasta 150 kB.")).toBeTruthy()
    expect(screen.getByText("Escribe el usuario secundario.")).toBeTruthy()
    expect(screen.getByText("Escribe la clave.")).toBeTruthy()
    expect(screen.getByText(/Escribe los seis dígitos/)).toBeTruthy()
    expect(screen.getByLabelText("Elegir el certificado").getAttribute("aria-invalid")).toBe("true")
    expect(credentialCalls()).toHaveLength(0)
  })

  it("un certificado de más de 150 kB lo dice en su campo y no se manda", async () => {
    await open()
    await userEvent.upload(screen.getByLabelText("Elegir el certificado"), certificate(150_001, "grande.pfx"))
    await userEvent.type(screen.getByLabelText(/Usuario secundario/), "MODDATOS")
    await userEvent.type(screen.getByLabelText(/^Clave/), "x")
    await userEvent.type(screen.getByLabelText(/Ubigeo fiscal/), "150101")
    await userEvent.click(screen.getByRole("button", { name: "Guardar y revisar" }))
    expect(await screen.findByText(/pesa más de 150 kB/)).toBeTruthy()
    expect(credentialCalls()).toHaveLength(0)
  })

  it("si SUNAT rechaza las claves, lo dice junto a los botones y conserva lo escrito", async () => {
    server.fail = (call) => {
      if (call.method === "PUT")
        throw new ApiError(400, "TAX_CREDENTIALS", "No se pudieron revisar las claves. Revisa el certificado y el usuario SOL.")
    }
    await open()
    await userEvent.upload(screen.getByLabelText("Elegir el certificado"), certificate())
    await userEvent.type(screen.getByLabelText(/Usuario secundario/), "MODDATOS")
    await userEvent.type(screen.getByLabelText(/^Clave/), "sol-secreta")
    await userEvent.type(screen.getByLabelText(/Ubigeo fiscal/), "150101")
    await userEvent.click(screen.getByRole("button", { name: "Guardar y revisar" }))
    const alert = await screen.findByText(/No se pudieron revisar las claves/)
    expect(within(alert.closest("form") as HTMLElement).getByRole("alert")).toBeTruthy()
    expect((screen.getByLabelText(/^Clave/) as HTMLInputElement).value).toBe("sol-secreta")
    expect(JSON.stringify({ ...localStorage, ...sessionStorage })).not.toMatch(/secreta/)
  })
})

