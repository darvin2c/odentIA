import { describe, expect, it } from "vitest"
import { fromUrl, readUrl, toUrl, URL_VALUES } from "./url-params"

describe("los valores de la dirección, en inglés", () => {
  it("cada uno va y vuelve, y ninguno se repite dentro de su tabla", () => {
    for (const [kind, values] of Object.entries(URL_VALUES)) {
      const shown = Object.values(values)
      expect(new Set(shown).size, kind).toBe(shown.length)
      for (const [api, url] of Object.entries(values)) {
        expect(toUrl(kind as keyof typeof URL_VALUES, api)).toBe(url)
        expect(fromUrl(kind as keyof typeof URL_VALUES, url)).toBe(url)
        expect(fromUrl(kind as keyof typeof URL_VALUES, api)).toBe(url)
      }
    }
  })
  it("el de antes, en español, vale; un id o una fecha quedan igual", () => {
    expect(fromUrl("filter", "para_entregar")).toBe("to_deliver")
    expect(fromUrl("filter", "to_deliver")).toBe("to_deliver")
    expect(toUrl("product", "6f1c")).toBe("6f1c")
    expect(readUrl("view", 3)).toBeUndefined()
  })
})
