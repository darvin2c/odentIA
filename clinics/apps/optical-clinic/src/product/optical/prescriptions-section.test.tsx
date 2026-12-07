// @vitest-environment jsdom

/**
 * Lo que el servidor señala de cada dato de una receta sale junto a su campo. `ApiError` guarda esos
 * datos en `shape.fields`; la pantalla los leía de `.fields` y siempre caía al mensaje general.
 */
import { QueryClient, QueryClientProvider } from "@tanstack/react-query"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import type { ComponentProps } from "react"
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest"

const posts: string[] = []

vi.mock("@clinics/clinic-app/lib/crm", () => ({ usePermission: () => true, useMyUserId: () => "u1" }))
vi.mock("@clinics/clinic-app/lib/api", async (original) => {
  const real = await original<typeof import("@clinics/clinic-app/lib/api")>()
  return {
    ...real,
    apiFetch: async (path: string, init?: RequestInit) => {
      if (init?.method === "POST") {
        posts.push(path)
        throw new real.ApiError(400, {
          message: "No se pudo guardar la receta.",
          fields: { prescriberName: "Escribe quién firmó la receta." },
        })
      }
      return { data: { current: {}, items: [] } }
    },
  }
})

const { PrescriptionsSection } = await import("./prescriptions-section")
const { serverFields } = await import("./server-fields")
const { ApiError } = await import("@clinics/clinic-app/lib/api")

beforeAll(() => {
  if (!Element.prototype.getAnimations) Element.prototype.getAnimations = () => []
  window.matchMedia = ((query: string) => ({
    matches: true,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  })) as unknown as typeof window.matchMedia
})
afterEach(cleanup)

describe("serverFields", () => {
  it("lee lo que el servidor dijo de cada dato donde ApiError lo guarda (`shape.fields`)", () => {
    const error = new ApiError(400, { message: "Revisa", fields: { issuedOn: "Falta la fecha." } })
    expect(serverFields(error)).toEqual({ issuedOn: "Falta la fecha." })
  })

  it("sin datos señalados, nada", () => {
    expect(serverFields(new ApiError(500, { message: "Error" }))).toBeUndefined()
    expect(serverFields(new ApiError(400, { fields: {} }))).toBeUndefined()
    expect(serverFields(new TypeError("Failed to fetch"))).toBeUndefined()
    expect(serverFields(null)).toBeUndefined()
  })
})

describe("Receta externa", () => {
  it("el rechazo del servidor sale junto al campo que señala, no solo como mensaje general", async () => {
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <PrescriptionsSection patientId="p1" {...({} as unknown as Omit<ComponentProps<typeof PrescriptionsSection>, "patientId">)} />
      </QueryClientProvider>,
    )
    fireEvent.click(await screen.findByRole("button", { name: "Transcribir receta externa" }))
    fireEvent.click(await screen.findByRole("button", { name: "Guardar receta" }))
    await waitFor(() => expect(posts).toHaveLength(1))
    // Junto a «Quién la firmó», no en el pie del cajón.
    const field = await screen.findByText("Escribe quién firmó la receta.")
    expect(field.closest('[data-slot="field"]')?.textContent).toContain("Quién la firmó")
    // El mensaje general no se repite cuando el motivo ya está en su campo.
    expect(screen.queryByText("No se pudo guardar la receta.")).toBeNull()
  })
})
