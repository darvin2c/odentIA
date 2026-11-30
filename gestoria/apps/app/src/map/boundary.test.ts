import type { ReactElement } from "react"
import { afterEach, describe, expect, it, vi } from "vitest"
import { closeMap } from "./open"
import { MapBoundary, MapUnavailable } from "./unavailable"

afterEach(() => vi.restoreAllMocks())

describe("un fallo al dibujar el mapa", () => {
  it("deja en su lugar el aviso y la lista, y lo avisa a la pantalla", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const onUnavailable = vi.fn()
    const boundary = new MapBoundary({
      hint: "La lista hace lo mismo.",
      fallback: "la lista",
      onUnavailable,
      children: "el mapa",
    })
    expect(boundary.render()).toBe("el mapa")
    boundary.state = MapBoundary.getDerivedStateFromError()
    boundary.componentDidCatch(new Error("Invalid LatLng object"))
    const shown = boundary.render() as ReactElement<{ hint: string; children: unknown }>
    expect(shown.type).toBe(MapUnavailable)
    expect(shown.props).toMatchObject({ hint: "La lista hace lo mismo.", children: "la lista" })
    expect(onUnavailable).toHaveBeenCalledOnce()
  })

  it("un mapa que falla al cerrarse no tumba la pantalla", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {})
    const destroy = vi.fn(() => {
      throw new Error("sin contexto")
    })
    expect(() => closeMap({ destroy })).not.toThrow()
    expect(destroy).toHaveBeenCalledOnce()
    expect(() => closeMap(null)).not.toThrow()
  })
})
