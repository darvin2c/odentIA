import { describe, expect, it } from "vitest"
import { fromUrl, URL_VALUES } from "./url-params.js"

describe("los valores de la dirección, en inglés", () => {
  it("los mismos que escribe la web", () => {
    expect(URL_VALUES.filter).toEqual({
      abiertos: "open",
      hoy: "today",
      por_confirmar: "to_confirm",
      por_pagar: "to_pay",
      para_entregar: "to_deliver",
      entregados: "delivered",
      anulados: "cancelled",
    })
    expect(URL_VALUES.segment.at_risk).toBe("at_risk")
    expect(URL_VALUES.sort["-spent"]).toBe("-spent")
    expect(URL_VALUES.period.mes).toBe("month")
    expect(URL_VALUES.product).toEqual({ nuevo: "new", suelta: "loose" })
  })
  it("lee el de ahora y el de antes; un id queda igual", () => {
    expect(fromUrl("filter", "to_deliver")).toBe("para_entregar")
    expect(fromUrl("filter", "para_entregar")).toBe("para_entregar")
    expect(fromUrl("product", "loose")).toBe("suelta")
    expect(fromUrl("product", "6f1c")).toBe("6f1c")
    // Los valores de la API que ya están en inglés: el de antes también vale.
    expect(fromUrl("filter", "to_confirm")).toBe("to_confirm")
    expect(fromUrl("filter", "por_pagar")).toBe("to_pay")
    expect(fromUrl("mp", "prueba")).toBe("test")
    expect(fromUrl("mp", "live")).toBe("live")
    expect(fromUrl("segment", "riesgo")).toBe("at_risk")
    expect(fromUrl("segment", "at_risk")).toBe("at_risk")
    expect(fromUrl("promotions", "si")).toBe("yes")
    expect(fromUrl("sort", "-gasto")).toBe("-spent")
  })
})
