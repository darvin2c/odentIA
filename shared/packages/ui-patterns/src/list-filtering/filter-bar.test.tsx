// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { Calendar } from "./calendar.js"
import { FilterBar } from "./filter-bar.js"
import { setFormatRegion } from "../locale.js"
import { FilterControl, filterSummary } from "./filter-control.js"
import { FILTER_TONE_COLORS, FilterStrip } from "./filter-strip.js"
import { SearchInput } from "./search-input.js"
import { SortMenu } from "./sort-menu.js"

const mocks = vi.hoisted(() => ({
  values: {} as Record<string, string | undefined>,
  setParam: vi.fn(),
  setParams: vi.fn(),
  resetFilters: vi.fn(),
  resizeCallbacks: [] as (() => void)[],
}))

vi.mock("./list-search.js", () => ({
  useListSearch: () => ({
    search: mocks.values,
    get: (key: string) => mocks.values[key],
    setParam: mocks.setParam,
    setParams: mocks.setParams,
    resetFilters: mocks.resetFilters,
  }),
}))

beforeAll(() => {
  if (!window.matchMedia) {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
  }
  window.ResizeObserver = class ResizeObserver {
    constructor(callback: ResizeObserverCallback) {
      // Test seam: el componente solo necesita el aviso, sin entries.
      mocks.resizeCallbacks.push(() => callback([], {} as ResizeObserver))
    }
    observe() {}
    unobserve() {}
    disconnect() {}
  }
  if (!HTMLElement.prototype.getAnimations) HTMLElement.prototype.getAnimations = () => []
  if (!HTMLElement.prototype.scrollIntoView) HTMLElement.prototype.scrollIntoView = () => {}
  if (!window.scrollTo) window.scrollTo = () => {}
})

beforeEach(() => {
  mocks.values = {}
  mocks.setParam.mockReset()
  mocks.setParams.mockReset()
  mocks.resetFilters.mockReset()
  mocks.resizeCallbacks = []
  setRowLayout(1600, 0)
})

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  document.body.innerHTML = ""
})

const statusFilter = {
  type: "multi" as const,
  key: "status",
  label: "Estado",
  options: [
    { value: "ready", label: "Listo" },
    { value: "completed", label: "Completado" },
  ],
}

const largeMultiFilter = {
  type: "multi" as const,
  key: "category",
  label: "Categoría",
  options: Array.from({ length: 8 }, (_, index) => ({
    value: `option-${index + 1}`,
    label: `Opción ${index + 1}`,
  })),
}

const largeSelectFilter = {
  type: "select" as const,
  key: "branch_id",
  label: "Sucursal",
  options: [
    ...Array.from({ length: 7 }, (_, index) => ({
      value: `branch-${index + 1}`,
      label: `Sucursal ${index + 1}`,
    })),
    { value: "south", label: "Sucursal Sur" },
  ],
}

const overflowTotalFilter = {
  type: "number-range" as const,
  key: "total",
  label: "Totales",
  placement: "overflow" as const,
  money: { fractionDigits: 2 },
}

/** La fila de escritorio: la del teléfono también está en el DOM (jsdom no aplica el CSS que la oculta). */
function desktopRow(container: HTMLElement): HTMLElement {
  return container.querySelector<HTMLElement>('[data-filter-row="desktop"]') as HTMLElement
}

function compactRow(container: HTMLElement): HTMLElement {
  return container.querySelector<HTMLElement>('[data-filter-row="mobile"]') as HTMLElement
}

/** Simula el ancho medido del row desktop: jsdom no hace layout. */
function setRowLayout(clientWidth: number, scrollWidth: number) {
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get: () => clientWidth,
  })
  Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
    configurable: true,
    get: () => scrollWidth,
  })
}
/**
 * Ancho simulado a partir del DOM: cada chip suma su estimado y el hook
 * converge como en el navegador. Solo el row desktop mide; el resto es 0.
 */
function setRowLayoutFitted(clientWidth: number) {
  const SEARCH = 160
  const CHIP = 200
  const MORE = 150
  const CLEAR = 120
  const SORT = 80
  const GAP = 8
  Object.defineProperty(HTMLElement.prototype, "clientWidth", {
    configurable: true,
    get: function (this: HTMLElement) {
      return this.hasAttribute("data-filter-row") ? clientWidth : 0
    },
  })
  Object.defineProperty(HTMLElement.prototype, "scrollWidth", {
    configurable: true,
    get: function (this: HTMLElement) {
      if (!this.hasAttribute("data-filter-row")) return 0
      const parts: number[] = []
      for (const child of Array.from(this.children)) {
        const element = child as HTMLElement
        if (element.tagName === "BUTTON") {
          const label = element.getAttribute("aria-label") ?? ""
          parts.push(label.startsWith("Limpiar") ? CLEAR : MORE)
        } else if (element.querySelector('[role="searchbox"]')) {
          parts.push(SEARCH)
        } else if ((element.textContent ?? "").includes("Ordenar")) {
          parts.push(SORT)
        } else {
          parts.push(CHIP)
        }
      }
      return parts.reduce((total, part) => total + part, 0) + GAP * Math.max(0, parts.length - 1)
    },
  })
}

function triggerRowResize() {
  act(() => {
    for (const callback of mocks.resizeCallbacks) callback()
  })
}

describe("filtros de listas", () => {
  it("muestra el valor activo en el chip", () => {
    mocks.values = { status: "ready" }
    render(<FilterControl filter={statusFilter} layout="popover" />)
    expect(screen.getByRole("button", { name: /Estado: Listo/ })).toBeTruthy()
  })

  it("quita solo el filtro activo desde la x del chip", () => {
    mocks.values = { status: "ready" }
    render(<FilterControl filter={statusFilter} layout="popover" />)
    fireEvent.click(screen.getByRole("button", { name: "Limpiar: Estado" }))
    expect(mocks.setParams).toHaveBeenCalledWith({ status: undefined })
  })

  it("une la selección multi con comas", async () => {
    mocks.values = { status: "ready" }
    render(<FilterControl filter={statusFilter} layout="popover" />)
    fireEvent.click(screen.getByRole("button", { name: /Estado: Listo/ }))
    fireEvent.click(await screen.findByText("Completado"))
    expect(mocks.setParam).toHaveBeenCalledWith("status", "ready,completed")
  })

  it("usa un listbox múltiple sin checkboxes y con navegación por flechas", async () => {
    mocks.values = { status: "ready" }
    render(<FilterControl filter={statusFilter} layout="popover" />)
    fireEvent.click(screen.getByRole("button", { name: /Estado: Listo/ }))

    expect(await screen.findByRole("listbox", { name: "Estado" })).toBeTruthy()
    expect(screen.queryByRole("checkbox")).toBeNull()
    expect(screen.queryByRole("searchbox")).toBeNull()
    const ready = screen.getByRole("option", { name: "Listo" })
    const completed = screen.getByRole("option", { name: "Completado" })
    expect(ready.getAttribute("aria-selected")).toBe("true")
    expect(completed.getAttribute("aria-selected")).toBe("false")

    ready.focus()
    fireEvent.keyDown(ready, { key: "ArrowDown" })
    expect(document.activeElement).toBe(completed)
  })

  it("filtra localmente un selector múltiple desde ocho opciones", async () => {
    render(<FilterControl filter={largeMultiFilter} layout="popover" />)
    fireEvent.click(screen.getByRole("button", { name: "Categoría" }))
    const search = await screen.findByRole("searchbox", { name: /Buscar.*Categoría/ })
    fireEvent.change(search, { target: { value: "opcion 8" } })

    expect(screen.queryByRole("option", { name: "Opción 1" })).toBeNull()
    fireEvent.click(screen.getByRole("option", { name: "Opción 8" }))
    expect(mocks.setParam).toHaveBeenCalledWith("category", "option-8")
  })

  it("filtra localmente un selector simple desde ocho opciones", async () => {
    render(<FilterControl filter={largeSelectFilter} layout="popover" />)
    fireEvent.click(screen.getByRole("button", { name: "Sucursal" }))
    const search = await screen.findByRole("searchbox", { name: /Buscar.*Sucursal/ })
    fireEvent.change(search, { target: { value: "sur" } })

    expect(screen.queryByRole("option", { name: "Sucursal 1" })).toBeNull()
    fireEvent.click(screen.getByRole("option", { name: "Sucursal Sur" }))
    expect(mocks.setParam).toHaveBeenCalledWith("branch_id", "south")
  })

  it("en el teléfono cada filtro va con su nombre en la fila, sin un cajón «Filtros»", () => {
    mocks.values = { status: "ready" }
    const { container } = render(
      <FilterBar
        filters={[statusFilter]}
        sortOptions={[{ value: "created_at", label: "Fecha" }]}
      />,
    )
    const compact = within(compactRow(container))
    expect(compact.getByRole("searchbox")).toBeTruthy()
    expect(compact.getByRole("button", { name: "Estado: Listo" })).toBeTruthy()
    expect(compact.getByRole("button", { name: "Ordenar" })).toBeTruthy()
    expect(compact.queryByRole("button", { name: "Filtros" })).toBeNull()

    fireEvent.click(compact.getByRole("button", { name: "Limpiar" }))
    expect(mocks.resetFilters).toHaveBeenCalled()
  })

  it("agrupa filtros secundarios activos en Más filtros", async () => {
    mocks.values = { total_min: "100" }
    setRowLayout(400, 2000)
    render(
      <FilterBar
        filters={[statusFilter, overflowTotalFilter]}
        sortOptions={[{ value: "created_at", label: "Fecha" }]}
      />,
    )

    const moreFilters = screen.getByRole("button", { name: "Más filtros: 1" })
    expect(moreFilters.classList.contains("border-accent")).toBe(true)
    fireEvent.click(moreFilters)

    const drawer = await screen.findByRole("dialog", { name: "Más filtros" })
    expect(within(drawer).getByText("Totales")).toBeTruthy()
  })

  it("prioriza primarias y usa el sitio sobrante para overflow", async () => {
    const filters = [
      {
        type: "select" as const,
        key: "filter_1",
        label: "Filtro 1",
        options: [{ value: "active", label: "Activo" }],
      },
      {
        type: "select" as const,
        key: "filter_2",
        label: "Filtro 2",
        options: [{ value: "active", label: "Activo" }],
      },
      {
        type: "select" as const,
        key: "filter_3",
        label: "Filtro 3",
        placement: "overflow" as const,
        options: [{ value: "active", label: "Activo" }],
      },
      {
        type: "select" as const,
        key: "filter_4",
        label: "Filtro 4",
        placement: "overflow" as const,
        options: [{ value: "active", label: "Activo" }],
      },
    ]
    setRowLayoutFitted(1100)
    const { container } = render(<FilterBar filters={filters} sortOptions={[{ value: "name", label: "Nombre" }]} />)
    const row = within(desktopRow(container))

    expect(row.getByRole("button", { name: "Filtro 2" })).toBeTruthy()
    expect(row.getByRole("button", { name: "Filtro 3" })).toBeTruthy()
    expect(row.queryByRole("button", { name: "Filtro 4" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Más filtros" }))

    const drawer = await screen.findByRole("dialog", { name: "Más filtros" })
    expect(within(drawer).getByText("Filtro 4")).toBeTruthy()
    expect(within(drawer).queryByText("Filtro 3")).toBeNull()
  })

  it("muestra inline todos los filtros cuando hay espacio", () => {
    const filters = Array.from({ length: 4 }, (_, index) => ({
      type: "select" as const,
      key: `filter_${index + 1}`,
      label: `Filtro ${index + 1}`,
      options: [{ value: "active", label: "Activo" }],
    }))
    const { container } = render(<FilterBar filters={filters} sortOptions={[]} />)

    expect(within(desktopRow(container)).getByRole("button", { name: "Filtro 4" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Más filtros" })).toBeNull()
  })

  it("mueve al overflow lo que no cabe y lo devuelve al haber espacio", async () => {
    const filters = Array.from({ length: 4 }, (_, index) => ({
      type: "select" as const,
      key: `filter_${index + 1}`,
      label: `Filtro ${index + 1}`,
      options: [{ value: "active", label: "Activo" }],
    }))
    setRowLayout(400, 2000)
    const { container } = render(<FilterBar filters={filters} sortOptions={[]} />)
    const row = within(desktopRow(container))

    expect(row.queryByRole("button", { name: "Filtro 4" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Más filtros" }))

    const drawer = await screen.findByRole("dialog", { name: "Más filtros" })
    expect(within(drawer).getByText("Filtro 4")).toBeTruthy()
    fireEvent.click(within(drawer).getByRole("button", { name: "Cerrar" }))

    setRowLayout(1600, 0)
    triggerRowResize()
    expect(row.getByRole("button", { name: "Filtro 4" })).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Más filtros" })).toBeNull()
  })

  it("mueve al overflow el último filtro cuando un valor lo hace crecer", () => {
    const filters = Array.from({ length: 4 }, (_, index) => ({
      type: "select" as const,
      key: `filter_${index + 1}`,
      label: `Filtro ${index + 1}`,
      options: [{ value: "active", label: "Activo" }],
    }))
    const { container, rerender } = render(<FilterBar filters={filters} sortOptions={[]} />)
    expect(within(desktopRow(container)).getByRole("button", { name: "Filtro 4" })).toBeTruthy()

    mocks.values = { filter_1: "active" }
    setRowLayout(400, 2000)
    rerender(<FilterBar filters={filters} sortOptions={[]} />)

    expect(within(desktopRow(container)).queryByRole("button", { name: "Filtro 4" })).toBeNull()
    expect(screen.getByRole("button", { name: "Más filtros: 1" })).toBeTruthy()
  })

  it("invierte la dirección al pulsar el sort activo", async () => {
    mocks.values = { sort: "created_at" }
    render(<SortMenu options={[{ value: "created_at", label: "Fecha" }]} />)
    fireEvent.click(screen.getByRole("button", { name: /Fecha/ }))
    const items = await screen.findAllByText("Fecha")
    fireEvent.click(items.at(-1) as HTMLElement)
    await waitFor(() => expect(mocks.setParam).toHaveBeenCalledWith("sort", "-created_at"))
  })

  it("aplica los accesos rápidos del rango de fechas", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-09-10T12:00:00Z"))
    const onSelect = vi.fn()
    render(<Calendar mode="range" selected={{}} onSelect={onSelect} />)
    fireEvent.click(screen.getByRole("button", { name: "Últimos 30 días" }))
    expect(onSelect).toHaveBeenCalledWith({ from: "2026-08-12", to: "2026-09-10" })
  })

  it("«Este mes» llega hasta hoy y «Mes pasado» es el mes entero", () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date("2026-09-10T12:00:00Z"))
    const onSelect = vi.fn()
    render(<Calendar mode="range" selected={{}} onSelect={onSelect} />)
    fireEvent.click(screen.getByRole("button", { name: "Este mes" }))
    expect(onSelect).toHaveBeenLastCalledWith({ from: "2026-09-01", to: "2026-09-10" })
    fireEvent.click(screen.getByRole("button", { name: "Mes pasado" }))
    expect(onSelect).toHaveBeenLastCalledWith({ from: "2026-08-01", to: "2026-08-31" })
  })

  it("plegada, la búsqueda dice «Buscar» para no cortar la ayuda; al abrirse, la ayuda completa", () => {
    const { container } = render(
      <FilterBar filters={[]} sortOptions={[]} searchPlaceholder="Buscar por nombre, teléfono o documento" />,
    )
    const row = within(container.querySelector<HTMLElement>('[data-filter-row="desktop"]') as HTMLElement)
    const search = row.getByRole("searchbox", { name: "Buscar por nombre, teléfono o documento" })
    expect(search.getAttribute("placeholder")).toBe("Buscar")
    fireEvent.focus(search)
    expect(search.getAttribute("placeholder")).toBe("Buscar por nombre, teléfono o documento")
    fireEvent.blur(search)
    expect(search.getAttribute("placeholder")).toBe("Buscar")
    // En la fila compacta (teléfono) el campo no se pliega: muestra la ayuda entera.
    const compact = within(container.querySelector<HTMLElement>('[class~="md:hidden"]') as HTMLElement)
    expect(compact.getByRole("searchbox").getAttribute("placeholder")).toBe("Buscar por nombre, teléfono o documento")
  })

  it("actualiza q con replace tras 300 ms", () => {
    vi.useFakeTimers()
    render(<SearchInput />)
    fireEvent.change(screen.getByRole("searchbox"), { target: { value: "ceviche" } })
    expect(mocks.setParam).not.toHaveBeenCalled()
    act(() => vi.advanceTimersByTime(300))
    expect(mocks.setParam).toHaveBeenCalledWith("q", "ceviche", { replace: true })
  })

  it("un rango de importes usa los decimales de la moneda que dice la app, no siempre dos", () => {
    setFormatRegion({ locale: "en-US" })
    const range = (fractionDigits: number) => ({
      type: "number-range" as const,
      key: "total",
      label: "Totales",
      money: { fractionDigits },
    })
    const get = (key: string) => ({ total_min: "50000", total_max: "125000" })[key]
    // La misma unidad menor: 50 000 pesos sin decimales, 500.00 o 50.000.
    expect(filterSummary(range(0), get)).toBe("50,000 – 125,000")
    expect(filterSummary(range(2), get)).toBe("500.00 – 1,250.00")
    expect(filterSummary(range(3), get)).toBe("50.000 – 125.000")
    // Un rango que no es dinero se muestra tal cual.
    expect(filterSummary({ type: "number-range", key: "total", label: "Totales" }, get)).toBe("50000 – 125000")
    setFormatRegion({})
  })

  it("lo escrito en un rango de importes viaja en la unidad menor de su moneda", () => {
    vi.useFakeTimers()
    const typed = (fractionDigits: number) => {
      mocks.setParams.mockReset()
      const { unmount } = render(
        <FilterControl
          layout="inline"
          filter={{ type: "number-range", key: "total", label: "Totales", money: { fractionDigits } }}
        />,
      )
      fireEvent.change(screen.getByLabelText("Totales Mín"), { target: { value: "1500" } })
      act(() => vi.advanceTimersByTime(300))
      const sent = mocks.setParams.mock.calls.at(-1)?.[0] as Record<string, string | undefined>
      unmount()
      return sent.total_min
    }
    expect(typed(0)).toBe("1500")
    expect(typed(2)).toBe("150000")
    expect(typed(3)).toBe("1500000")
  })
})

const stageFilter = {
  type: "strip" as const,
  key: "etapa",
  label: "Etapa",
  options: [
    { value: "por_confirmar", label: "Pago por confirmar", count: 1, tone: "warning" as const },
    { value: "preparando", label: "Preparando", count: 6, tone: "soft" as const },
    { value: "en_camino", label: "En camino", count: 0, tone: "soft" as const },
    { value: "entregado", label: "Entregado", count: 3, tone: "success" as const },
  ],
}

describe("la tira de un filtro", () => {
  it("cuenta cada opción, suma «Todas» y no ofrece lo que no tiene ninguna", () => {
    render(<FilterStrip filter={stageFilter} />)
    const strip = within(screen.getByRole("group", { name: "Etapa" }))
    const all = strip.getByRole("button", { name: "Todas 10" })
    expect(all.getAttribute("aria-pressed")).toBe("true")
    expect(strip.getByRole("button", { name: "Preparando 6" }).getAttribute("aria-pressed")).toBe("false")
    expect(strip.queryByRole("button", { name: /En camino/ })).toBeNull()
  })

  it("tocar una filtra; tocarla otra vez, o «Todas», lo quita", () => {
    const { rerender } = render(<FilterStrip filter={stageFilter} />)
    fireEvent.click(screen.getByRole("button", { name: "Preparando 6" }))
    expect(mocks.setParam).toHaveBeenLastCalledWith("etapa", "preparando")
    mocks.values = { etapa: "preparando" }
    rerender(<FilterStrip filter={stageFilter} />)
    const chosen = screen.getByRole("button", { name: "Preparando 6" })
    expect(chosen.getAttribute("aria-pressed")).toBe("true")
    // La elegida lleva su «×» a la vista.
    expect(chosen.querySelector("svg")).toBeTruthy()
    fireEvent.click(chosen)
    expect(mocks.setParam).toHaveBeenLastCalledWith("etapa", undefined)
    fireEvent.click(screen.getByRole("button", { name: /Todas/ }))
    expect(mocks.setParam).toHaveBeenLastCalledWith("etapa", undefined)
  })

  it("la elegida se queda aunque ya no tenga ninguna (otro día)", () => {
    mocks.values = { etapa: "en_camino" }
    render(<FilterStrip filter={stageFilter} />)
    expect(screen.getByRole("button", { name: "En camino 0" }).getAttribute("aria-pressed")).toBe("true")
  })

  it("con algo elegido que ya no está, queda «Todas» para quitarlo", () => {
    mocks.values = { etapa: "empacado" }
    render(
      <FilterStrip filter={{ ...stageFilter, options: stageFilter.options.map((option) => ({ ...option, count: 0 })) }} />,
    )
    fireEvent.click(screen.getByRole("button", { name: /Todas/ }))
    expect(mocks.setParam).toHaveBeenLastCalledWith("etapa", undefined)
  })

  it("los colores de cada etapa salen de un solo lugar y son los tokens de estado, no la paleta", () => {
    render(<FilterStrip filter={stageFilter} />)
    const dot = screen.getByRole("button", { name: "Pago por confirmar 1" }).querySelector("span[aria-hidden]")
    expect(dot?.className).toContain(FILTER_TONE_COLORS.warning.dot)
    for (const { dot: fill, soft } of Object.values(FILTER_TONE_COLORS)) {
      expect(`${fill} ${soft}`).not.toMatch(/(red|green|amber|yellow|orange|blue|emerald|rose)-\d/)
      expect(soft).toMatch(/^bg-/)
    }
  })

  it("sin nada que contar no se pinta", () => {
    const { container } = render(
      <FilterStrip filter={{ ...stageFilter, options: stageFilter.options.map((option) => ({ ...option, count: 0 })) }} />,
    )
    expect(container.innerHTML).toBe("")
  })

  it("en el FilterBar va en su fila, no en la de los filtros, y «Limpiar» la cuenta", () => {
    mocks.values = { etapa: "preparando" }
    const { container } = render(<FilterBar filters={[statusFilter, stageFilter]} sortOptions={[]} />)
    expect(within(desktopRow(container)).queryByRole("group", { name: "Etapa" })).toBeNull()
    expect(within(compactRow(container)).queryByRole("group", { name: "Etapa" })).toBeNull()
    expect(screen.getAllByRole("group", { name: "Etapa" })).toHaveLength(1)
    fireEvent.click(within(desktopRow(container)).getByRole("button", { name: "Limpiar" }))
    expect(mocks.resetFilters).toHaveBeenCalled()
  })

  it("con `apart` la pinta la página; el FilterBar igual la cuenta en «Limpiar»", () => {
    mocks.values = { etapa: "preparando" }
    const apart = { ...stageFilter, placement: "apart" as const }
    const { container } = render(<FilterBar filters={[statusFilter, apart]} sortOptions={[]} />)
    expect(screen.queryByRole("group", { name: "Etapa" })).toBeNull()
    expect(within(desktopRow(container)).getByRole("button", { name: "Limpiar" })).toBeTruthy()
  })

  it("sin otra tira, la barra queda como siempre (sin envoltorio)", () => {
    const { container } = render(<FilterBar filters={[statusFilter]} sortOptions={[]} className="mi-barra" />)
    const root = container.firstElementChild as HTMLElement
    expect(root.className).toContain("mi-barra")
    expect(root.querySelector(':scope > [data-filter-row="desktop"]')).toBeTruthy()
  })

  it("el nombre del resumen es el de la opción elegida", () => {
    expect(filterSummary(stageFilter, (key) => (key === "etapa" ? "entregado" : undefined))).toBe("Entregado")
  })
})

describe("con el dedo, 44 px; con el mouse, como siempre", () => {
  it("el buscador, el filtro y su «×», las opciones y «Limpiar»", async () => {
    mocks.values = { status: "ready", q: "ana" }
    const { container } = render(<FilterBar filters={[statusFilter]} sortOptions={[{ value: "fecha", label: "Fecha" }]} />)
    const compact = within(compactRow(container))
    const search = compactRow(container).querySelector('[data-slot="input-group"]') as HTMLElement
    expect(search.className).toMatch(/\bh-9\b/)
    expect(search.className).toContain("touch:h-11")
    const clearOne = compact.getByRole("button", { name: "Limpiar: Estado" })
    expect(clearOne.className).toContain("size-7")
    expect(clearOne.className).toContain("touch:size-11")
    const chip = clearOne.parentElement as HTMLElement
    expect(chip.className).toMatch(/\bh-9\b/)
    expect(chip.className).toContain("touch:h-[46px]")
    expect(compact.getByText("Limpiar").closest("button")?.className).toContain("touch:h-11")
    expect(compact.getByRole("button", { name: "Ordenar" }).className).toContain("touch:h-11")
    fireEvent.click(compact.getByRole("button", { name: /Estado: Listo/ }))
    const option = await screen.findByRole("option", { name: "Completado" })
    expect(option.className).toContain("min-h-9")
    expect(option.className).toContain("touch:min-h-11")
  })
})
