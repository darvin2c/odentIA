// @vitest-environment jsdom

import { useState } from "react"
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, describe, expect, it } from "vitest"
import { ApiError } from "../lib/api"
import type { Sheet } from "../lib/product"
import { goTo } from "./parts"
import { ProductSheetContext } from "./context"
import { type GridSaved, ProductSheetStore, type SaveApi, useProductSheet } from "./draft"
import { rejectedNote, rejectedTarget, SheetField, setIn, useSheetForm } from "./sheet-form"

declare global {
  var IS_REACT_ACT_ENVIRONMENT: boolean | undefined
}
globalThis.IS_REACT_ACT_ENVIRONMENT = true

/** Una zapatilla blanca en 35 y 36, con 3 de cada una. */
function sheet(stock: { "35": number; "36": number }): Sheet {
  return {
    id: "p-1",
    name: "Zapatilla",
    category: null,
    description: "",
    tagline: null,
    occasions: [],
    code: null,
    listPriceCents: 12900,
    minPriceCents: null,
    options: [
      { name: "Color", values: ["blanca"] },
      { name: "Talla", values: ["35", "36"] },
    ],
    colorOption: 0,
    colors: [{ id: "c-1", value: "blanca", hex: "#ffffff", hex2: null, photoId: null }],
    variants: (["35", "36"] as const).map((size) => ({
      id: `v${size}`,
      optionValues: ["blanca", size],
      sku: size,
      barcode: null,
      priceCents: null,
      photoId: null,
      stock: stock[size],
      costCents: null,
    })),
    photos: [],
    quantityPrices: [],
    promotions: [],
    wholesale: null,
    comboPercentOff: null,
    offers: { delivery: false, discount: false, secondUnit: false, gift: null },
    links: [],
    state: "in_stock",
    status: null,
    statusDays: null,
    statusPerDay: null,
    statusDate: null,
    industry: null,
    industryData: {},
    template: [],
    package: { weightG: null, lengthMm: null, widthMm: null, heightMm: null },
    keywords: [],
    web: { visible: true, slug: null },
    questions: [],
    readiness: {
      level: "lista",
      sellsAlone: true,
      complete: true,
      done: 1,
      total: 1,
      firstLevel: null,
      firstMissing: [],
      items: [],
    },
    fromCents: 12900,
    toCents: 12900,
    costCents: null,
    cost: null,
    warranty: { kind: "store", duration: null, covers: null },
    warrantyStore: "30 días, fallas de fábrica",
    warrantyStoreChosen: true,
    costWarning: null,
    updatedAt: "2026-11-27T00:00:00.000Z",
  }
}

/** Lo que el servidor guardó: la ficha de antes con lo que se le mandó. */
const saved = (patch: Record<string, unknown>): Sheet => ({
  ...sheet({ "35": 3, "36": 3 }),
  ...patch,
  updatedAt: "2026-11-27T00:00:01.000Z",
})

/** Las tres cosas que el adaptador une: el almacén, el formulario y un campo pintado con él. */
function Harness({ store }: { store: ProductSheetStore }) {
  const state = useProductSheet(store)
  const [open, setOpen] = useState(true)
  const form = useSheetForm(store, state.draft, state.errors, state.said)
  return (
    <ProductSheetContext.Provider value={{ form, draft: state.draft } as never}>
      <SheetField name="listPriceCents" label="Precio" id="precio">
        {(control, set) => (
          <input
            {...control.props}
            value={String(state.draft.listPriceCents / 100)}
            onChange={(e) => {
              const cents = Math.round(Number(e.target.value) * 100)
              if (cents > 0) set(cents, "Cambiaste el precio", { group: "precio" })
            }}
          />
        )}
      </SheetField>
      <SheetField name="name" label="Nombre" id="nombre">
        {(control, set) => (
          <input
            {...control.props}
            value={state.draft.name}
            onChange={(e) =>
              set(e.target.value, "Cambiaste el nombre", {
                group: "name",
                send: !!e.target.value.trim(),
              })
            }
          />
        )}
      </SheetField>
      {open ? (
        <SheetField name="web.slug" label="Enlace" id="enlace">
          {(control, set) => (
            <input
              {...control.props}
              value={state.draft.web.slug ?? ""}
              onChange={(e) =>
                set(e.target.value || null, "Cambiaste el enlace", { group: "slug" })
              }
            />
          )}
        </SheetField>
      ) : null}
      <button type="button" onClick={() => setOpen((v) => !v)}>
        Tarjeta
      </button>
      <button type="button" onClick={() => store.undo()}>
        Deshacer
      </button>
      <button
        type="button"
        onClick={() => store.change("Se llena sola", (d) => (d.name = "De la IA"))}
      >
        Propuesta
      </button>
      <output data-testid="formulario">
        {JSON.stringify([form.getFieldValue("listPriceCents"), form.getFieldValue("name")])}
      </output>
    </ProductSheetContext.Provider>
  )
}

function show(api: Partial<SaveApi> = {}) {
  const store = new ProductSheetStore(
    sheet({ "35": 3, "36": 3 }),
    {
      patch: async (body) => saved(body),
      grid: async () => ({ product: sheet({ "35": 3, "36": 3 }) }) satisfies GridSaved,
      load: async () => sheet({ "35": 3, "36": 3 }),
      ...api,
    },
    () => undefined,
    false,
    { typing: () => false },
  )
  render(<Harness store={store} />)
  return store
}

afterEach(() => {
  cleanup()
  localStorage.clear()
})

describe("el formulario de la ficha y su almacén", () => {
  it("un cambio en el campo llega al almacén con su rótulo y su grupo de deshacer", () => {
    const store = show()
    const price = screen.getByRole("textbox", { name: "Precio" })
    fireEvent.change(price, { target: { value: "150" } })
    const { draft, history } = store.getSnapshot()
    expect(draft.listPriceCents).toBe(15000)
    expect(history.undo.at(-1)?.label).toBe("Cambiaste el precio")
    // Lo escrito en el mismo grupo es un solo paso de deshacer.
    expect(history.undo).toHaveLength(1)
    expect(store.pendingCount()).toBe(1)
  })

  it("lo que todavía no vale se queda en el formulario y no llega al almacén", async () => {
    const u = userEvent.setup()
    const store = show()
    await u.clear(screen.getByRole("textbox", { name: "Nombre" }))
    expect(store.getSnapshot().draft.name).toBe("Zapatilla")
    expect(store.pendingCount()).toBe(0)
  })

  it("deshacer vuelve el valor del campo en el formulario", async () => {
    const u = userEvent.setup()
    const store = show()
    const price = screen.getByRole("textbox", { name: "Precio" })
    fireEvent.change(price, { target: { value: "150" } })
    expect(store.getSnapshot().draft.listPriceCents).toBe(15000)
    await u.click(screen.getByRole("button", { name: "Deshacer" }))
    await waitFor(() =>
      expect(JSON.parse(screen.getByTestId("formulario").textContent!)[0]).toBe(12900),
    )
    expect((price as HTMLInputElement).value).toBe("129")
  })

  it("lo que el almacén cambia por su lado (una propuesta de la IA) llega al formulario", async () => {
    const u = userEvent.setup()
    show()
    await u.click(screen.getByRole("button", { name: "Propuesta" }))
    await waitFor(() =>
      expect(JSON.parse(screen.getByTestId("formulario").textContent!)[1]).toBe("De la IA"),
    )
  })

  it("el rechazo del servidor sale en su campo y se va al corregirlo", async () => {
    const u = userEvent.setup()
    const store = show({
      patch: async () => {
        throw new ApiError(422, "INVALID", "No se guardó", {
          "web.slug": "Ese enlace ya lo usa otro producto",
        })
      },
    })
    const slug = screen.getByRole("textbox", { name: "Enlace" })
    await u.type(slug, "zapatilla")
    await store.flush()
    const error = await screen.findByText("Ese enlace ya lo usa otro producto")
    expect(slug.getAttribute("aria-invalid")).toBe("true")
    expect(document.getElementById(slug.getAttribute("aria-describedby")!)).toBe(
      error.closest("[id]"),
    )
    // Corregirlo lo quita del campo.
    await u.type(slug, "-2")
    await waitFor(() => expect(screen.queryByText("Ese enlace ya lo usa otro producto")).toBeNull())
  })

  it("un error ya corregido no vuelve a pintarse sobre el valor corregido", async () => {
    const u = userEvent.setup()
    let calls = 0
    const store = show({
      patch: async () => {
        calls++
        throw new ApiError(
          422,
          "INVALID",
          "No se guardó",
          calls === 1
            ? { "web.slug": "Ese enlace ya lo usa otro producto" }
            : { name: "Ese nombre ya existe" },
        )
      },
    })
    const slug = screen.getByRole("textbox", { name: "Enlace" })
    await u.type(slug, "zapatilla")
    await store.flush()
    await screen.findByText("Ese enlace ya lo usa otro producto")
    await u.type(slug, "-2")
    await waitFor(() => expect(screen.queryByText("Ese enlace ya lo usa otro producto")).toBeNull())
    // Otra respuesta del servidor cambia los errores: el del enlace, ya corregido, no reaparece.
    await u.type(screen.getByRole("textbox", { name: "Nombre" }), "x")
    await store.flush()
    await screen.findByText("Ese nombre ya existe")
    expect(screen.queryByText("Ese enlace ya lo usa otro producto")).toBeNull()
  })

  it("un rechazo nuevo con el mismo texto vuelve a decirse tras volver a escribir", async () => {
    const u = userEvent.setup()
    const store = show({
      patch: async () => {
        throw new ApiError(422, "INVALID", "No se guardó", {
          "web.slug": "Ese enlace ya lo usa otro producto",
        })
      },
    })
    const slug = screen.getByRole("textbox", { name: "Enlace" })
    await u.type(slug, "a")
    await store.flush()
    await screen.findByText("Ese enlace ya lo usa otro producto")
    await u.type(slug, "b")
    await waitFor(() => expect(screen.queryByText("Ese enlace ya lo usa otro producto")).toBeNull())
    await store.flush()
    await screen.findByText("Ese enlace ya lo usa otro producto")
  })

  it("un campo que se monta después del rechazo dice el error vigente", async () => {
    const u = userEvent.setup()
    const store = show({
      patch: async () => {
        throw new ApiError(422, "INVALID", "No se guardó", {
          "web.slug": "Ese enlace ya lo usa otro producto",
        })
      },
    })
    await u.type(screen.getByRole("textbox", { name: "Enlace" }), "a")
    await store.flush()
    await screen.findByText("Ese enlace ya lo usa otro producto")
    // Se cierra la tarjeta y se vuelve a abrir: el error sigue vigente y se pinta otra vez.
    await u.click(screen.getByRole("button", { name: "Tarjeta" }))
    expect(screen.queryByRole("textbox", { name: "Enlace" })).toBeNull()
    await u.click(screen.getByRole("button", { name: "Tarjeta" }))
    await screen.findByText("Ese enlace ya lo usa otro producto")
  })

  it("«Ir al campo» con la tarjeta cerrada espera a que el campo exista y lo enfoca", async () => {
    const u = userEvent.setup()
    show()
    await u.click(screen.getByRole("button", { name: "Tarjeta" }))
    Element.prototype.scrollIntoView = () => undefined
    window.matchMedia = (() => ({ matches: false })) as never
    goTo("enlace")
    // La tarjeta se abre un momento después del aviso.
    setTimeout(() => void u.click(screen.getByRole("button", { name: "Tarjeta" })), 100)
    await waitFor(
      () => expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Enlace" })),
      {
        timeout: 2000,
      },
    )
  })

  it("el stock y la versión siguen siendo del almacén: el campo no guarda por su cuenta", async () => {
    const calls: string[] = []
    const store = show({
      patch: async (body) => {
        calls.push(`patch ${JSON.stringify(body)}`)
        return saved(body)
      },
    })
    const u = userEvent.setup()
    await u.type(screen.getByRole("textbox", { name: "Enlace" }), "z")
    await store.flush()
    expect(calls).toHaveLength(1)
    expect(calls[0]).toContain('"version":"2026-11-27T00:00:00.000Z"')
  })
})

describe("setIn", () => {
  it("pone el valor en su ruta y no inventa lo que no existe", () => {
    const d = { web: { slug: null }, tiers: [{ n: 1 }], status: null as null | { days: number } }
    setIn(d, "web.slug", "a")
    setIn(d, "tiers[0].n", 5)
    setIn(d, "status.days", 3)
    setIn(d, "tiers[4].n", 5)
    expect(d).toEqual({ web: { slug: "a" }, tiers: [{ n: 5 }], status: null })
  })
})

describe("el aviso «No se guardó todo»", () => {
  it("nombra el campo que falló, esté su tarjeta abierta o cerrada", () => {
    const errors = { minPriceCents: "El mínimo no puede ser mayor" }
    expect(rejectedNote("El mínimo no puede ser mayor", errors)).toBe("Revisa el mínimo.")
    expect(rejectedTarget(errors)).toBe("campo-minimo")
  })
  it("dice el mensaje si no es de ningún campo", () => {
    expect(rejectedNote("No se guardó", { minPriceCents: "otro" })).toBe("No se guardó")
    expect(rejectedTarget({ grid: "x" })).toBeNull()
  })
})
