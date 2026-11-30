import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { hasWebGL2, openMap } from "./open"

/** Un equipo de mentira: qué responde el navegador al pedir WebGL2. */
function browser(context: () => unknown) {
  const asked: string[] = []
  return {
    asked,
    doc: {
      createElement: () => ({
        getContext: (kind: string) => {
          asked.push(kind)
          return context()
        },
      }),
    } as unknown as Document,
  }
}

describe("hasWebGL2", () => {
  it("lo detecta y suelta el contexto que pidió para preguntar", () => {
    const loseContext = vi.fn()
    const { doc, asked } = browser(() => ({ getExtension: () => ({ loseContext }) }))
    expect(hasWebGL2(doc)).toBe(true)
    expect(asked).toEqual(["webgl2"])
    expect(loseContext).toHaveBeenCalledOnce()
  })

  it("dice que no en un equipo sin WebGL2 o que revienta al pedirlo", () => {
    expect(hasWebGL2(browser(() => null).doc)).toBe(false)
    expect(
      hasWebGL2(
        browser(() => {
          throw new Error("bloqueado")
        }).doc,
      ),
    ).toBe(false)
  })
})

describe("openMap", () => {
  beforeEach(() => vi.spyOn(console, "warn").mockImplementation(() => {}))
  afterEach(() => vi.restoreAllMocks())

  function setup() {
    const hosts: { remove: ReturnType<typeof vi.fn> }[] = []
    return {
      hosts,
      host: () => {
        const host = { remove: vi.fn() }
        hosts.push(host)
        return host
      },
      maplibre: vi.fn(async () => (): string => "mapa maplibre"),
      leaflet: vi.fn(async () => (): string => "mapa leaflet"),
      alive: () => true,
      webgl2: () => true,
    }
  }

  it("con WebGL2 abre MapLibre y no baja Leaflet", async () => {
    const o = setup()
    expect(await openMap(o)).toEqual({ engine: "maplibre", map: "mapa maplibre" })
    expect(o.leaflet).not.toHaveBeenCalled()
  })

  it("sin WebGL2 abre Leaflet sin bajar siquiera MapLibre", async () => {
    const o = { ...setup(), webgl2: () => false }
    expect(await openMap(o)).toEqual({ engine: "leaflet", map: "mapa leaflet" })
    expect(o.maplibre).not.toHaveBeenCalled()
  })

  it("si el archivo de MapLibre no llega o no carga, abre Leaflet", async () => {
    const o = setup()
    o.maplibre.mockRejectedValue(new TypeError("Failed to fetch dynamically imported module"))
    expect(await openMap(o)).toEqual({ engine: "leaflet", map: "mapa leaflet" })
    expect(o.hosts).toHaveLength(1)
  })

  it("si MapLibre no se puede armar, quita su caja y abre Leaflet en otra", async () => {
    const o = setup()
    o.maplibre.mockResolvedValue(() => {
      throw new Error("Failed to initialize WebGL")
    })
    expect(await openMap(o)).toEqual({ engine: "leaflet", map: "mapa leaflet" })
    expect(o.hosts).toHaveLength(2)
    expect(o.hosts[0]!.remove).toHaveBeenCalledOnce()
    expect(o.hosts[1]!.remove).not.toHaveBeenCalled()
  })

  it("sin ningún motor lo dice, sin dejar cajas puestas", async () => {
    const o = setup()
    o.maplibre.mockRejectedValue(new Error("sin red"))
    o.leaflet.mockResolvedValue(() => {
      throw new Error("tampoco")
    })
    expect(await openMap(o)).toEqual({ engine: null })
    expect(o.hosts[0]!.remove).toHaveBeenCalledOnce()
  })

  it("si la pantalla se cerró mientras bajaba, no arma nada", async () => {
    let open = true
    const o = { ...setup(), alive: () => open }
    const create = vi.fn(() => "tarde")
    o.maplibre.mockImplementation(async () => {
      open = false
      return create
    })
    expect(await openMap(o)).toBeNull()
    expect(create).not.toHaveBeenCalled()
    expect(o.hosts).toHaveLength(0)
  })

  it("si se cerró y además falló, no prueba el siguiente", async () => {
    let open = true
    const o = { ...setup(), alive: () => open }
    o.maplibre.mockImplementation(async () => {
      open = false
      throw new Error("sin red")
    })
    expect(await openMap(o)).toBeNull()
    expect(o.leaflet).not.toHaveBeenCalled()
  })
})

describe("cada motor en su pedazo", () => {
  const sources = import.meta.glob(["../**/*.{ts,tsx}", "!../**/*.test.*"], {
    query: "?raw",
    import: "default",
    eager: true,
  }) as Record<string, string>
  /** Los archivos que importan el módulo al cargarse (no solo sus tipos ni al pedirlo). */
  const importers = (module: RegExp) =>
    Object.entries(sources)
      .filter(([, text]) =>
        [...text.matchAll(/^import\s+(?!type\b)(?:[^"']*?from\s+)?["']([^"']+)["']/gm)].some(
          (found) => module.test(found[1]!),
        ),
      )
      .map(([file]) => file.replace(/^.*\//, ""))
      .sort()

  // Un `import` fijo en la pantalla tumbaría la pantalla entera donde el motor no carga.
  it("MapLibre solo lo importan sus adaptadores, que se piden al abrir el mapa", () => {
    expect(importers(/^maplibre-gl/)).toEqual([
      "courier-maplibre.ts",
      "delivery-maplibre.ts",
      "maplibre.ts",
    ])
    expect(importers(/^\..*\/(courier-maplibre|delivery-maplibre|maplibre)$/)).toEqual([
      "courier-maplibre.ts",
      "delivery-maplibre.ts",
    ])
  })

  it("Leaflet, igual", () => {
    expect(importers(/^leaflet/)).toEqual(["leaflet.ts"])
    expect(importers(/^\..*\/(courier-leaflet|delivery-leaflet|leaflet)$/)).toEqual([
      "courier-leaflet.ts",
      "delivery-leaflet.ts",
    ])
  })
})
